<script>
  import { recordAuditLog } from '../../services/adminService.js';
  import { getLeaveBadgeClass } from '../../services/leaveService.js';
  import {
    deleteRosterDate,
    normalizeShiftSlots,
    saveRosterDate
  } from '../../services/rosterService.js';
  import { confirmDialog } from '../../utils/dialog.js';
  import { copyToClipboard } from '../../utils/exporters.js';
  import { formatDateID, getMonthNameID, getTodayISO } from '../../utils/format.js';
  import {
    downloadRosterCsv,
    formatConfirmationTime,
    getDaysInMonth
  } from './rosterHelpers.js';

  let {
    currentUser,
    canEdit = false,
    rosterRole,
    roleMeta,
    roleUsers = [],
    year,
    month,
    activeShifts = [],
    rosterMap = {},
    holidays = [],
    userNameByUid = {},
    unitNamesMap = {},
    onDateMonthChange = () => {},
    onRosterSaved = () => {},
    onRosterDeleted = () => {},
    callbacks
  } = $props();

  const todayISO = getTodayISO();

  let editDate = $state(todayISO);
  let formNote = $state('');
  let selectedByShift = $state({});
  let saving = $state(false);
  let formEl = $state(null);

  let days = $derived(getDaysInMonth(year, month));
  let isSupervisorRole = $derived(rosterRole === 'supervisor');

  let gridColsClass = $derived(
    activeShifts.length === 1
      ? 'grid-cols-1'
      : activeShifts.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : 'grid-cols-1 md:grid-cols-3'
  );

  let editingDoc = $derived(rosterMap[editDate] || null);
  let editHoliday = $derived((holidays || []).find((h) => h.date === editDate) || null);

  function syncFormFromEditDate() {
    const doc = rosterMap[editDate] || null;
    formNote = doc?.note || '';
    const nextMap = {};
    for (const sh of activeShifts) {
      nextMap[sh.code] = normalizeShiftSlots(doc?.shifts?.[sh.code]).map((s) => s.uid);
    }
    selectedByShift = nextMap;
  }

  $effect(() => {
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    if (!editDate.startsWith(monthPrefix)) {
      editDate = `${monthPrefix}-01`;
    }
  });

  $effect(() => {
    void editDate;
    void rosterMap;
    void activeShifts;
    syncFormFromEditDate();
  });

  function resolveSlotNames(rawSlot) {
    return normalizeShiftSlots(rawSlot)
      .map((s) => userNameByUid[s.uid] || s.name || '')
      .filter(Boolean);
  }

  function buildSlotDisplayItems(rawSlot, shiftAssignments = null, shiftConfirmations = null, isToday = false, dateLeaves = null) {
    const slots = normalizeShiftSlots(rawSlot);
    const roomsByOwnerKey = {};
    if (shiftAssignments) {
      for (const [unitId, owner] of Object.entries(shiftAssignments)) {
        const keys = [owner?.uid, owner?.name].filter(Boolean);
        for (const k of keys) {
          if (!roomsByOwnerKey[k]) roomsByOwnerKey[k] = [];
          roomsByOwnerKey[k].push(unitNamesMap[unitId] || unitId);
        }
      }
    }
    return slots.map((slot) => {
      const displayName = userNameByUid[slot.uid] || slot.name || slot.uid;
      const rooms = roomsByOwnerKey[slot.uid] || roomsByOwnerKey[displayName] || [];
      const conf = shiftConfirmations?.[slot.uid] || null;
      const leave = dateLeaves?.[slot.uid] || null;
      return {
        uid: slot.uid,
        displayName,
        swappedFrom: slot.swappedFrom || null,
        leave,
        rooms,
        conf,
        confTime: formatConfirmationTime(conf?.confirmedAt),
        showPending: isToday && !conf?.status
      };
    });
  }

  let dayEntries = $derived(
    days.map((d) => {
      const r = rosterMap[d.iso] || null;
      const isToday = d.iso === todayISO;
      const hol = (holidays || []).find((h) => h.date === d.iso) || null;
      const shiftCols = activeShifts.map((sh) => ({
        code: sh.code,
        label: sh.label,
        items: buildSlotDisplayItems(
          r?.shifts?.[sh.code],
          isSupervisorRole ? r?.assignments?.[sh.code] : null,
          r?.confirmations?.[sh.code] || null,
          isToday,
          r?.leaves || null
        )
      }));
      return { d, r, isToday, hol, shiftCols };
    })
  );

  function toggleStaffInShift(shiftCode, uid) {
    const cur = selectedByShift[shiftCode] || [];
    const next = cur.includes(uid) ? cur.filter((id) => id !== uid) : [...cur, uid];
    selectedByShift = { ...selectedByShift, [shiftCode]: next };
  }

  function handleEditDateInput(e) {
    const val = e.currentTarget.value;
    if (!val) return;
    editDate = val;
    const [yy, mm] = val.split('-').map(Number);
    if (yy !== year || mm !== month) {
      onDateMonthChange(yy, mm);
    }
  }

  function handleEditRowClick(dateIso) {
    editDate = dateIso;
    formEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function handleSaveRoster(e) {
    e.preventDefault();
    saving = true;
    const shifts = {};
    for (const sh of activeShifts) {
      const uids = selectedByShift[sh.code] || [];
      shifts[sh.code] = uids.map((uid) => ({
        uid,
        name: userNameByUid[uid] || uid
      }));
    }
    try {
      const saved = await saveRosterDate(
        { date: editDate, shifts, note: formNote, roleId: rosterRole },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'SAVE_ROSTER',
          target: `${rosterRole}:${editDate}`,
          detail: activeShifts
            .map((sh) => `${sh.code}: ${(shifts[sh.code] || []).map((x) => x.name).join(', ') || '-'}`)
            .join(' | ')
        },
        currentUser
      );
      onRosterSaved(editDate, saved);
      callbacks.onToast(`Roster ${roleMeta.label} tanggal ${formatDateID(editDate)} tersimpan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan roster.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleDeleteRoster() {
    const okDelete = await confirmDialog({
      title: 'Hapus Jadwal Roster?',
      text: `Hapus jadwal Roster ${roleMeta.label} tanggal ${formatDateID(editDate)}?`,
      confirmText: 'Ya, Hapus',
      icon: 'warning',
      danger: true
    });
    if (!okDelete) return;
    try {
      await deleteRosterDate(editDate, rosterRole);
      await recordAuditLog(
        { action: 'DELETE_ROSTER', target: `${rosterRole}:${editDate}` },
        currentUser
      );
      onRosterDeleted(editDate);
      callbacks.onToast('Jadwal roster dihapus.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus roster.', 'error');
    }
  }

  async function handleCopyWa() {
    const filledDays = days.filter((d) => {
      const r = rosterMap[d.iso];
      return r && activeShifts.some((sh) => normalizeShiftSlots(r.shifts?.[sh.code]).length > 0);
    });
    const lines = [
      `*ROSTER JAGA ${roleMeta.label.toUpperCase()} — ${getMonthNameID(month).toUpperCase()} ${year}*`,
      ''
    ];
    if (filledDays.length === 0) {
      lines.push('Belum ada jadwal yang diisi untuk bulan ini.');
    } else {
      for (const d of filledDays) {
        const r = rosterMap[d.iso];
        lines.push(`*${d.iso}* (${d.dayName})`);
        for (const sh of activeShifts) {
          lines.push(`${sh.code}: ${resolveSlotNames(r.shifts?.[sh.code]).join(', ') || '-'}`);
        }
        lines.push('');
      }
    }
    const ok = await copyToClipboard(lines.join('\n').trim());
    callbacks.onToast(
      ok ? 'Roster WA berhasil disalin!' : 'Gagal menyalin roster.',
      ok ? 'success' : 'error'
    );
  }

  function handleDownloadCsv() {
    downloadRosterCsv(days, rosterMap, year, month, resolveSlotNames, roleMeta, activeShifts);
    callbacks.onToast('File CSV roster berhasil diunduh.', 'success');
  }
</script>

<div class="space-y-4">
  {#if canEdit}
    <div bind:this={formEl} class="card p-4 space-y-3 border-teal-200 bg-teal-50/30">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-teal-100 pb-2">
        <div>
          <h3 class="text-sm font-bold text-slate-800">
            Atur Roster Jaga {roleMeta.label} Harian (Multi-Petugas per Shift)
          </h3>
          <p class="text-xs text-slate-500">
            Centang satu atau beberapa petugas <strong>{roleMeta.label}</strong> yang bertugas pada masing-masing shift.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="badge-green">{formatDateID(editDate)}</span>
          {#if editHoliday}
            <span class="badge-red" title="Hari Libur">Libur: {editHoliday.name}</span>
          {/if}
        </div>
      </div>

      {#if roleUsers.length === 0}
        <div class="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
          Belum ada pengguna dengan role <strong>{roleMeta.label}</strong> (<code>{roleMeta.roleId}</code>). Tambahkan atau tetapkan role tersebut ke akun user di menu <strong>Master Users → Users</strong> terlebih dahulu.
        </div>
      {/if}

      <form onsubmit={handleSaveRoster} class="space-y-3">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="label-field" for="rst-date">Tanggal Jaga</label>
            <input
              id="rst-date"
              type="date"
              required
              class="input-field"
              value={editDate}
              onchange={handleEditDateInput}
            />
          </div>
          <div>
            <label class="label-field" for="rst-note">Catatan (Opsional)</label>
            <input
              id="rst-note"
              type="text"
              class="input-field"
              placeholder="Contoh: Tukar jaga / Libur nasional..."
              bind:value={formNote}
            />
          </div>
        </div>

        <div class="grid {gridColsClass} gap-3">
          {#each activeShifts as sh (sh.code)}
            <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <span class="text-xs font-bold uppercase text-slate-700">{sh.label}</span>
                  <div class="text-[10px] text-slate-400">{sh.start}–{sh.end}</div>
                </div>
                <span class="badge-slate text-[10px] shrink-0">
                  {(selectedByShift[sh.code] || []).length} jaga
                </span>
              </div>
              <div class="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                {#if roleUsers.length === 0}
                  <p class="text-xs text-slate-400">Belum ada user role {roleMeta.label}.</p>
                {:else}
                  {#each roleUsers as s (s.uid)}
                    <label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-1 hover:text-teal-800 touch-manipulation">
                      <input
                        type="checkbox"
                        class="rounded text-teal-600 w-5 h-5 sm:w-4 sm:h-4 shrink-0"
                        checked={(selectedByShift[sh.code] || []).includes(s.uid)}
                        onchange={() => toggleStaffInShift(sh.code, s.uid)}
                      />
                      <span class="truncate">{s.name}</span>
                    </label>
                  {/each}
                {/if}
              </div>
            </div>
          {/each}
        </div>

        <div class="flex flex-col sm:flex-row sm:justify-end gap-2">
          {#if editingDoc}
            <button
              type="button"
              onclick={handleDeleteRoster}
              class="btn-danger touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm px-4"
            >
              Hapus Jadwal Tanggal Ini
            </button>
          {/if}
          <button
            type="submit"
            disabled={saving}
            class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs sm:text-sm px-5"
          >
            {saving ? 'Menyimpan...' : `Simpan Jadwal ${roleMeta.label}`}
          </button>
        </div>
      </form>
    </div>
  {/if}

  <!-- Daftar Bulanan Berdasarkan Tanggal Jaga -->
  <div class="card p-4 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <h3 class="text-sm font-bold text-slate-800">
        Jadwal Jaga {roleMeta.label} — {getMonthNameID(month)} {year}
      </h3>
      <div class="grid grid-cols-2 sm:flex gap-2">
        <button
          type="button"
          onclick={handleCopyWa}
          class="btn-secondary touch-manipulation py-2 sm:py-1.5 text-xs"
        >
          Salin Roster WA
        </button>
        <button
          type="button"
          onclick={handleDownloadCsv}
          class="btn-secondary touch-manipulation py-2 sm:py-1.5 text-xs"
        >
          Unduh CSV
        </button>
      </div>
    </div>

    <!-- Card List Mobile -->
    <div class="md:hidden divide-y divide-slate-100 -mx-1">
      {#each dayEntries as entry (entry.d.iso)}
        <div
          class="px-2.5 py-3 space-y-2 {entry.isToday
            ? 'bg-teal-50/70 border-l-4 border-teal-500'
            : entry.d.isWeekend
              ? 'bg-slate-50/80'
              : 'bg-white'}"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-xs font-bold {entry.d.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                {entry.d.iso}
              </span>
              <span class="text-xs {entry.d.isWeekend ? 'text-rose-500 font-semibold' : 'text-slate-400'}">
                ({entry.d.dayName})
              </span>
              {#if entry.isToday}
                <span class="badge-green text-[10px]">Hari ini</span>
              {/if}
              {#if entry.hol}
                <span class="badge-red text-[10px]">{entry.hol.name}</span>
              {/if}
            </div>
            {#if canEdit}
              <button
                type="button"
                onclick={() => handleEditRowClick(entry.d.iso)}
                class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5"
              >
                Atur
              </button>
            {/if}
          </div>

          <div class="space-y-1.5">
            {#each entry.shiftCols as col (col.code)}
              <div class="flex items-start gap-2 text-xs">
                <span class="font-semibold text-slate-500 w-16 shrink-0 pt-0.5">{col.label}</span>
                <div class="flex-1 min-w-0">
                  {#if col.items.length === 0}
                    <span class="text-slate-300">-</span>
                  {:else}
                    <div class="flex flex-col gap-1">
                      {#each col.items as slot (slot.uid)}
                        <div>
                          <div class="flex flex-wrap items-center gap-1">
                            <span class="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">
                              {slot.displayName}
                            </span>
                            {#if slot.swappedFrom}
                              <span
                                title={`Hasil tukar dari ${slot.swappedFrom.name || '-'}`}
                                class="inline-flex items-center rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 px-1.5 py-0.5 text-[10px] font-semibold"
                              >
                                ⇄ Tukar
                              </span>
                            {/if}
                            {#if slot.leave}
                              <span
                                title={`${slot.leave.label || 'Cuti'}${slot.leave.isHospitalized ? ' (Dirawat)' : ''}: ${slot.leave.startDate} s.d. ${slot.leave.endDate}`}
                                class="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-bold {getLeaveBadgeClass(slot.leave.leaveType)}"
                              >
                                {slot.leave.shortLabel || 'CT'}
                              </span>
                            {/if}
                            {#if slot.conf?.status === 'confirmed'}
                              <span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                                ✓ Hadir{slot.confTime ? ` (${slot.confTime})` : ''}
                              </span>
                            {:else if slot.conf?.status === 'declined'}
                              <span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold">
                                ✗ Tidak Hadir
                              </span>
                            {:else if slot.showPending}
                              <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">
                                Belum Konfirmasi
                              </span>
                            {/if}
                          </div>
                          {#if slot.conf?.status === 'declined' && slot.conf?.reason}
                            <div class="text-[10px] text-rose-700 italic mt-0.5">Alasan: {slot.conf.reason}</div>
                          {/if}
                          {#if slot.rooms.length > 0}
                            <div class="text-[10px] text-teal-700 mt-0.5">{slot.rooms.join(', ')}</div>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
              </div>
            {/each}
          </div>

          {#if entry.r?.note}
            <div class="text-[11px] text-slate-500">Catatan: {entry.r.note}</div>
          {/if}
        </div>
      {/each}
    </div>

    <!-- Tabel Desktop -->
    <div class="hidden md:block overflow-x-auto">
      <table class="w-full text-xs sm:text-sm">
        <thead>
          <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
            <th class="py-2 px-2 text-left">Tanggal</th>
            {#each activeShifts as sh (sh.code)}
              <th class="py-2 px-2 text-left">{sh.label}</th>
            {/each}
            <th class="py-2 px-2 text-left">Catatan</th>
            {#if canEdit}
              <th class="py-2 px-2 text-right">Aksi</th>
            {/if}
          </tr>
        </thead>
        <tbody>
          {#each dayEntries as entry (entry.d.iso)}
            <tr
              class="border-b border-slate-100 hover:bg-teal-50/40 {entry.isToday
                ? 'bg-teal-50/70'
                : entry.d.isWeekend
                  ? 'bg-slate-50/80'
                  : ''}"
            >
              <td class="py-2 px-2 whitespace-nowrap font-medium {entry.d.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                <span class="font-mono text-xs">{entry.d.iso}</span>
                <span class="text-[11px] ml-1 {entry.d.isWeekend ? 'text-rose-500' : 'text-slate-400'}">
                  ({entry.d.dayName})
                </span>
                {#if entry.isToday}
                  <span class="badge-green ml-1 text-[10px]">Hari ini</span>
                {/if}
              </td>
              {#each entry.shiftCols as col (col.code)}
                <td class="py-2 px-2 align-top">
                  {#if col.items.length === 0}
                    <span class="text-slate-300">-</span>
                  {:else}
                    <div class="flex flex-col gap-1.5">
                      {#each col.items as slot (slot.uid)}
                        <div>
                          <div class="flex flex-wrap items-center gap-1">
                            <span class="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">
                              {slot.displayName}
                            </span>
                            {#if slot.swappedFrom}
                              <span
                                title={`Hasil tukar dari ${slot.swappedFrom.name || '-'}`}
                                class="inline-flex items-center rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 px-1.5 py-0.5 text-[10px] font-semibold"
                              >
                                ⇄ Tukar
                              </span>
                            {/if}
                            {#if slot.leave}
                              <span
                                title={`${slot.leave.label || 'Cuti'}${slot.leave.isHospitalized ? ' (Dirawat)' : ''}: ${slot.leave.startDate} s.d. ${slot.leave.endDate}`}
                                class="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-bold {getLeaveBadgeClass(slot.leave.leaveType)}"
                              >
                                {slot.leave.shortLabel || 'CT'}
                              </span>
                            {/if}
                            {#if slot.conf?.status === 'confirmed'}
                              <span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                                ✓ Hadir{slot.confTime ? ` (${slot.confTime})` : ''}
                              </span>
                            {:else if slot.conf?.status === 'declined'}
                              <span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold">
                                ✗ Tidak Hadir
                              </span>
                            {:else if slot.showPending}
                              <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">
                                Belum Konfirmasi
                              </span>
                            {/if}
                          </div>
                          {#if slot.conf?.status === 'declined' && slot.conf?.reason}
                            <div class="text-[10px] text-rose-700 italic mt-0.5 pl-0.5">Alasan: {slot.conf.reason}</div>
                          {/if}
                          {#if slot.rooms.length > 0}
                            <div class="text-[10px] text-teal-700 mt-0.5 pl-0.5">{slot.rooms.join(', ')}</div>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  {/if}
                </td>
              {/each}
              <td class="py-2 px-2 text-xs text-slate-500">{entry.r?.note || ''}</td>
              {#if canEdit}
                <td class="py-2 px-2 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onclick={() => handleEditRowClick(entry.d.iso)}
                    class="btn-secondary text-xs px-2.5 py-1"
                  >
                    Atur
                  </button>
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
</div>
