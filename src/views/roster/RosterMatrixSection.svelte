<script>
  import { untrack } from 'svelte';
  import {
    computeShiftDurations,
    formatHoursID,
    recordAuditLog
  } from '../../services/adminService.js';
  import { getLeaveBadgeClass } from '../../services/leaveService.js';
  import { saveRosterDatesBatch } from '../../services/rosterService.js';
  import { confirmDialog, numericChallengeDialog } from '../../utils/dialog.js';
  import { escapeHtml, formatDateID, getMonthNameID, getTodayISO } from '../../utils/format.js';
  import {
    MULTI_SHIFT_PREFIX,
    applyCustomUserOrder,
    applyMatrixChangesToRosterDoc,
    buildCopiedPeriodOverrides,
    decodeMatrixCellValue,
    detectNightToMorningWarnings,
    encodeMatrixCellValue,
    formatMatrixCellLabel,
    getDaysInMonth,
    getMatrixCellColorClass,
    getMonthPeriods,
    getNextCycledShiftValue,
    getPeriodIndexForDay,
    getUserShiftCodesForDate,
    moveUidBeforeTarget,
    readSavedOrderForRole,
    shiftUidInOrder,
    writeSavedOrderForRole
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
    onBatchSaved = () => {},
    callbacks
  } = $props();

  const todayISO = getTodayISO();
  const [todayY, todayM, todayD] = todayISO.split('-').map(Number);

  let periodIndex = $state(
    untrack(() => (year === todayY && month === todayM ? getPeriodIndexForDay(todayD) : 0))
  );
  let searchQuery = $state('');
  let selectedUids = $state([]);
  let pickerUid = $state('');
  let customOrderUids = $state(untrack(() => readSavedOrderForRole(rosterRole)));
  let draggedUid = $state('');
  let dragOverUid = $state('');
  let onlyDirtyUsers = $state(false);
  let editUnlocked = $state(false);
  let quickClickMode = $state(false);
  let draftOverrides = $state({});
  let saving = $state(false);
  let showMobileDailyRecap = $state(false);
  let currentPage = $state(1);
  let pageSize = $state(20);

  let isEditActive = $derived(canEdit && editUnlocked);

  let allDays = $derived(getDaysInMonth(year, month));
  let periods = $derived(getMonthPeriods(year, month));
  let activePeriod = $derived(periods[periodIndex] || periods[0]);
  let periodDays = $derived(activePeriod?.days || []);
  let prevPeriod = $derived(periodIndex > 0 ? periods[periodIndex - 1] : null);

  let shiftCodes = $derived(activeShifts.map((sh) => sh.code));
  let shiftIndexByCode = $derived(
    Object.fromEntries(activeShifts.map((sh, idx) => [sh.code, idx]))
  );
  let shiftDurationByCode = $derived(
    Object.fromEntries(activeShifts.map((sh) => [sh.code, computeShiftDurations(sh)]))
  );
  let holidayByDate = $derived(
    Object.fromEntries((holidays || []).map((h) => [h.date, h]))
  );

  // Reset pilihan pegawai & muat urutan kustom saat role berubah
  $effect(() => {
    const role = rosterRole;
    untrack(() => {
      selectedUids = [];
      pickerUid = '';
      onlyDirtyUsers = false;
      customOrderUids = readSavedOrderForRole(role);
      draggedUid = '';
      dragOverUid = '';
    });
  });

  // Reset draft & kunci kembali saat role / bulan / tahun berubah
  $effect(() => {
    void rosterRole;
    void year;
    void month;
    untrack(() => {
      draftOverrides = {};
      editUnlocked = false;
      quickClickMode = false;
      onlyDirtyUsers = false;
      periodIndex = year === todayY && month === todayM ? getPeriodIndexForDay(todayD) : 0;
    });
  });

  // Baseline cell value per user x tanggal dari rosterMap
  let baselineMap = $derived.by(() => {
    const out = {};
    for (const staff of roleUsers) {
      for (const d of allDays) {
        const codes = getUserShiftCodesForDate(rosterMap[d.iso], staff.uid, shiftCodes);
        out[`${staff.uid}__${d.iso}`] = encodeMatrixCellValue(codes);
      }
    }
    return out;
  });

  function getCellValue(uid, iso) {
    const key = `${uid}__${iso}`;
    if (key in draftOverrides) return draftOverrides[key];
    return baselineMap[key] || '';
  }

  function setCellValue(uid, iso, nextVal) {
    if (!isEditActive) return;
    const key = `${uid}__${iso}`;
    const base = baselineMap[key] || '';
    if (nextVal === base) {
      if (key in draftOverrides) {
        const copy = { ...draftOverrides };
        delete copy[key];
        draftOverrides = copy;
      }
      return;
    }
    draftOverrides = { ...draftOverrides, [key]: nextVal };
  }

  function handleQuickCellClick(uid, iso) {
    if (!isEditActive) return;
    const cur = getCellValue(uid, iso);
    const next = getNextCycledShiftValue(cur, shiftCodes);
    setCellValue(uid, iso, next);
  }

  async function handleUnlockEdit() {
    if (!canEdit || editUnlocked) return;
    const verified = await numericChallengeDialog({
      title: 'Buka Mode Edit Jadwal?',
      icon: 'warning',
      confirmText: 'Buka Mode Edit',
      messageHtml: `
        <p>Apakah Anda yakin ingin menggunakan fitur <strong>perubahan jadwal matriks</strong> untuk
          <strong>${escapeHtml(roleMeta.label)}</strong> (${escapeHtml(getMonthNameID(month))} ${year})?</p>
        <p class="text-xs text-slate-500">Perubahan jadwal akan memengaruhi jadwal jaga aktif petugas dan tampilan My Roster setelah disimpan.</p>
      `
    });
    if (!verified) return;
    editUnlocked = true;
    callbacks.onToast('Mode edit Matriks 10 Hari dibuka. Klik Simpan Perubahan setelah selesai.', 'info');
  }

  async function handleLockEdit() {
    if (!editUnlocked) return;
    if (dirtyCells.length > 0) {
      const ok = await confirmDialog({
        title: 'Kunci Kembali & Batalkan Draft?',
        text: `Masih ada ${dirtyCells.length} perubahan sel pada ${dirtyDates.length} tanggal yang belum disimpan. Mengunci kembali akan membatalkan draft tersebut.`,
        confirmText: 'Ya, Kunci & Batalkan Draft',
        icon: 'warning',
        danger: true
      });
      if (!ok) return;
      draftOverrides = {};
    }
    editUnlocked = false;
    quickClickMode = false;
  }

  // Hitung tanggal, user & sel yang berubah
  let dirtyCells = $derived(Object.keys(draftOverrides));
  let dirtyDateSet = $derived.by(() => {
    const set = new Set();
    for (const key of dirtyCells) {
      const idx = key.lastIndexOf('__');
      if (idx !== -1) set.add(key.slice(idx + 2));
    }
    return set;
  });
  let dirtyUidSet = $derived.by(() => {
    const set = new Set();
    for (const key of dirtyCells) {
      const idx = key.lastIndexOf('__');
      if (idx !== -1) set.add(key.slice(0, idx));
    }
    return set;
  });
  let dirtyDates = $derived(Array.from(dirtyDateSet).sort());
  let dirtyCountByPeriod = $derived(
    periods.map((p) => p.days.filter((d) => dirtyDateSet.has(d.iso)).length)
  );

  $effect(() => {
    if (dirtyUidSet.size === 0 && onlyDirtyUsers) {
      onlyDirtyUsers = false;
    }
  });

  let orderedRoleUsers = $derived(applyCustomUserOrder(roleUsers, customOrderUids));

  let selectedUsers = $derived.by(() => {
    if (selectedUids.length === 0) return [];
    const byUid = Object.fromEntries(orderedRoleUsers.map((u) => [u.uid, u]));
    return selectedUids.map((uid) => byUid[uid]).filter(Boolean);
  });

  let availableUsersToAdd = $derived(
    orderedRoleUsers.filter((u) => !selectedUids.includes(u.uid))
  );

  let isSubsetSelected = $derived(selectedUsers.length > 0);
  let hasCustomOrder = $derived(!isSubsetSelected && customOrderUids.length > 0);

  let filteredUsers = $derived.by(() => {
    let base = isSubsetSelected ? selectedUsers : orderedRoleUsers;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter((u) => u.name.toLowerCase().includes(q));
    }
    if (onlyDirtyUsers && dirtyUidSet.size > 0) {
      base = base.filter((u) => dirtyUidSet.has(u.uid));
    }
    return base;
  });

  // Reset paginasi saat filter / role / bulan berubah
  $effect(() => {
    void rosterRole;
    void year;
    void month;
    void searchQuery;
    void onlyDirtyUsers;
    void selectedUids;
    void pageSize;
    untrack(() => {
      currentPage = 1;
    });
  });

  let effectivePageSize = $derived(pageSize <= 0 ? Math.max(1, filteredUsers.length) : pageSize);
  let totalPages = $derived(Math.max(1, Math.ceil(filteredUsers.length / effectivePageSize)));
  let safePage = $derived(Math.min(Math.max(1, currentPage), totalPages));
  let pageStartIdx = $derived((safePage - 1) * effectivePageSize);
  let pagedUsers = $derived(
    filteredUsers.slice(pageStartIdx, pageStartIdx + effectivePageSize)
  );

  function handleMoveUser(uid, delta) {
    if (isSubsetSelected) {
      selectedUids = shiftUidInOrder(selectedUids, uid, delta);
      return;
    }
    const baseUids = orderedRoleUsers.map((u) => u.uid);
    const next = shiftUidInOrder(baseUids, uid, delta);
    customOrderUids = next;
    writeSavedOrderForRole(rosterRole, next);
  }

  function handleResetOrderAZ() {
    customOrderUids = [];
    writeSavedOrderForRole(rosterRole, []);
  }

  function handleRowDragStart(uid, e) {
    draggedUid = uid;
    if (e?.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', uid);
    }
  }

  function handleRowDragOver(targetUid, e) {
    if (!draggedUid || draggedUid === targetUid) return;
    e.preventDefault();
    if (e?.dataTransfer) e.dataTransfer.dropEffect = 'move';
    dragOverUid = targetUid;
  }

  function handleRowDrop(targetUid, e) {
    e.preventDefault();
    const srcUid = draggedUid || e?.dataTransfer?.getData('text/plain') || '';
    draggedUid = '';
    dragOverUid = '';
    if (!srcUid || srcUid === targetUid) return;
    if (isSubsetSelected) {
      selectedUids = moveUidBeforeTarget(selectedUids, srcUid, targetUid);
      return;
    }
    const baseUids = orderedRoleUsers.map((u) => u.uid);
    const next = moveUidBeforeTarget(baseUids, srcUid, targetUid);
    customOrderUids = next;
    writeSavedOrderForRole(rosterRole, next);
  }

  function handleRowDragEnd() {
    draggedUid = '';
    dragOverUid = '';
  }

  function handleAddSelectedUser(e) {
    const uid = e.currentTarget.value;
    pickerUid = '';
    if (!uid || selectedUids.includes(uid)) return;
    selectedUids = [...selectedUids, uid];
  }

  function handleRemoveSelectedUser(uid) {
    selectedUids = selectedUids.filter((id) => id !== uid);
  }

  function handleResetSelectedUsers() {
    selectedUids = [];
    pickerUid = '';
  }

  // Baris tampilan per user pada halaman aktif (rekap 1 bulan penuh live + soft warning M->P)
  let displayRows = $derived.by(() => {
    return pagedUsers.map((staff) => {
      const counts = Object.fromEntries(shiftCodes.map((c) => [c, 0]));
      let totalShifts = 0;
      let effectiveHours = 0;

      for (const d of allDays) {
        const codes = decodeMatrixCellValue(getCellValue(staff.uid, d.iso));
        for (const c of codes) {
          if (c in counts) counts[c] += 1;
          totalShifts += 1;
          effectiveHours += shiftDurationByCode[c]?.effectiveHours || 0;
        }
      }

      const mToPWarnings = detectNightToMorningWarnings(allDays, (iso) =>
        getCellValue(staff.uid, iso)
      );

      const cells = periodDays.map((d) => {
        const key = `${staff.uid}__${d.iso}`;
        const value = getCellValue(staff.uid, d.iso);
        const isDirty = key in draftOverrides;
        const isMulti = value.startsWith(MULTI_SHIFT_PREFIX);
        const hasMtoPWarning = mToPWarnings.has(d.iso);
        const leave = rosterMap[d.iso]?.leaves?.[staff.uid] || null;
        return {
          iso: d.iso,
          day: d.day,
          dayName: d.dayName,
          isWeekend: d.isWeekend,
          isToday: d.iso === todayISO,
          holiday: holidayByDate[d.iso] || null,
          leave,
          value,
          label: formatMatrixCellLabel(value),
          isDirty,
          isMulti,
          hasMtoPWarning,
          colorClass: getMatrixCellColorClass(value, shiftIndexByCode)
        };
      });

      const countSummary = shiftCodes.map((c) => `${c}:${counts[c] || 0}`).join(' ');

      return {
        uid: staff.uid,
        name: staff.name,
        totalShifts,
        effectiveHours,
        countSummary,
        cells
      };
    });
  });

  // Total peringatan M -> P di periode aktif
  let activePeriodWarningCount = $derived.by(() => {
    let total = 0;
    for (const row of displayRows) {
      for (const cell of row.cells) {
        if (cell.hasMtoPWarning) total += 1;
      }
    }
    return total;
  });

  // Rekap jumlah petugas per shift di setiap tanggal periode aktif (dari semua roleUsers, bukan hanya yang terfilter search)
  let dailyRecap = $derived.by(() => {
    return periodDays.map((d) => {
      const perShift = Object.fromEntries(shiftCodes.map((c) => [c, 0]));
      for (const staff of roleUsers) {
        const codes = decodeMatrixCellValue(getCellValue(staff.uid, d.iso));
        for (const c of codes) {
          if (c in perShift) perShift[c] += 1;
        }
      }
      const hasZeroShift = shiftCodes.some((c) => (perShift[c] || 0) === 0);
      return {
        iso: d.iso,
        day: d.day,
        dayName: d.dayName,
        isWeekend: d.isWeekend,
        perShift,
        hasZeroShift
      };
    });
  });

  async function handleCopyFromPreviousPeriod() {
    if (!isEditActive || !prevPeriod) return;
    const targetUsers = isSubsetSelected ? selectedUsers : roleUsers;
    const scopeText = isSubsetSelected
      ? `hanya untuk ${targetUsers.length} pegawai terpilih`
      : `untuk semua ${targetUsers.length} petugas`;
    const ok = await confirmDialog({
      title: `Salin Pola dari ${prevPeriod.label}?`,
      text: `Jadwal ${scopeText} pada ${activePeriod.label} (10 hari pertama) akan diisi mengikuti pola ${prevPeriod.label} sebagai draft. Anda masih dapat mengubahnya sebelum klik Simpan.`,
      confirmText: 'Ya, Salin ke Draft',
      icon: 'question'
    });
    if (!ok) return;

    const copied = buildCopiedPeriodOverrides({
      prevPeriodDays: prevPeriod.days,
      targetPeriodDays: periodDays,
      roleUsers: targetUsers,
      getSourceCellValue: (uid, iso) => getCellValue(uid, iso)
    });

    const nextDraft = { ...draftOverrides };
    let changed = 0;
    for (const [key, val] of Object.entries(copied)) {
      const base = baselineMap[key] || '';
      if (val === base) {
        delete nextDraft[key];
      } else {
        nextDraft[key] = val;
        changed += 1;
      }
    }
    draftOverrides = nextDraft;
    callbacks.onToast(
      changed > 0
        ? `Pola ${prevPeriod.label} disalin ke draft (${changed} sel berubah). Klik Simpan Perubahan untuk menerapkan.`
        : `Pola ${activePeriod.label} sudah sama dengan ${prevPeriod.label}.`,
      'info'
    );
  }

  async function handleResetDraft() {
    if (dirtyCells.length === 0) return;
    const ok = await confirmDialog({
      title: 'Batalkan Perubahan Draft?',
      text: `${dirtyCells.length} perubahan sel pada ${dirtyDates.length} tanggal belum disimpan akan dikembalikan ke data tersimpan.`,
      confirmText: 'Ya, Reset',
      icon: 'warning',
      danger: true
    });
    if (!ok) return;
    draftOverrides = {};
    callbacks.onToast('Draft perubahan dibatalkan.', 'info');
  }

  async function handleSaveBatch() {
    if (!isEditActive || dirtyDates.length === 0 || saving) return;

    // Bangun ringkasan perubahan untuk modal verifikasi ekstra ketat
    const changeItems = dirtyCells
      .map((key) => {
        const sep = key.lastIndexOf('__');
        const uid = key.slice(0, sep);
        const iso = key.slice(sep + 2);
        const name = userNameByUid[uid] || roleUsers.find((u) => u.uid === uid)?.name || uid;
        const beforeLabel = formatMatrixCellLabel(baselineMap[key] || '');
        const afterLabel = formatMatrixCellLabel(draftOverrides[key] || '');
        return { iso, name, beforeLabel, afterLabel };
      })
      .sort((a, b) => a.iso.localeCompare(b.iso) || a.name.localeCompare(b.name, 'id'));

    const MAX_PREVIEW = 10;
    const previewHtml = changeItems
      .slice(0, MAX_PREVIEW)
      .map(
        (c) =>
          `<li class="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-b-0">
            <span class="truncate"><strong>${escapeHtml(c.name)}</strong> <span class="text-slate-500">(${escapeHtml(formatDateID(c.iso))})</span></span>
            <span class="font-mono text-xs shrink-0 font-bold text-teal-800">${escapeHtml(c.beforeLabel)} → ${escapeHtml(c.afterLabel)}</span>
          </li>`
      )
      .join('');
    const moreHtml =
      changeItems.length > MAX_PREVIEW
        ? `<div class="text-[11px] text-slate-500 pt-1">...dan ${changeItems.length - MAX_PREVIEW} perubahan sel lainnya.</div>`
        : '';

    const verifiedSave = await numericChallengeDialog({
      title: 'Konfirmasi Simpan Perubahan Jadwal',
      icon: 'warning',
      confirmText: `Simpan (${dirtyDates.length} Tgl)`,
      messageHtml: `
        <p>Anda akan menyimpan <strong>${dirtyCells.length} perubahan sel</strong> pada <strong>${dirtyDates.length} tanggal</strong> untuk <strong>${escapeHtml(roleMeta.label)}</strong>:</p>
        <div class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 max-h-40 overflow-y-auto text-xs">
          <ul>${previewHtml}</ul>
          ${moreHtml}
        </div>
      `
    });
    if (!verifiedSave) return;

    saving = true;
    try {
      const entries = dirtyDates.map((dateIso) => {
        const cellValueByUid = {};
        for (const staff of roleUsers) {
          cellValueByUid[staff.uid] = getCellValue(staff.uid, dateIso);
        }
        return applyMatrixChangesToRosterDoc({
          existingDoc: rosterMap[dateIso] || null,
          date: dateIso,
          roleId: rosterRole,
          shiftCodes,
          roleUsers,
          userNameByUid,
          cellValueByUid
        });
      });

      const savedByDate = await saveRosterDatesBatch(entries, currentUser);

      await recordAuditLog(
        {
          action: 'SAVE_ROSTER_MATRIX',
          target: `${rosterRole}:${year}-${String(month).padStart(2, '0')}`,
          detail: `Simpan batch matriks (${dirtyDates.length} tanggal, ${dirtyCells.length} sel): ${dirtyDates.join(', ')}`
        },
        currentUser
      );

      onBatchSaved(savedByDate);
      draftOverrides = {};
      callbacks.onToast(
        `Jadwal matriks ${roleMeta.label} (${dirtyDates.length} tanggal) berhasil disimpan.`,
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan jadwal matriks.', 'error');
    } finally {
      saving = false;
    }
  }
</script>

<div class="space-y-4">
  <!-- Header & Navigasi 3 Periode (10 Hari) -->
  <div class="card p-4 space-y-3 border-teal-200 bg-white">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div>
        <h3 class="text-sm font-bold text-slate-800">
          Matriks Jadwal Dinas {roleMeta.label} — {getMonthNameID(month)} {year}
        </h3>
        <p class="text-xs text-slate-500">
          {#if isEditActive}
            Mode edit aktif. Pilih jenis shift per user pada tiap tanggal lalu klik Simpan Perubahan.
          {:else if canEdit}
            Tampilan terkunci untuk mencegah salah klik. Klik "Buka Mode Edit Jadwal" untuk mengubah shift.
          {:else}
            Mode baca saja (hanya Admin / Ka.Ru yang dapat mengubah jadwal).
          {/if}
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        {#if canEdit && !editUnlocked}
          <button
            type="button"
            onclick={handleUnlockEdit}
            class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs px-4"
          >
            🔒 Buka Mode Edit Jadwal
          </button>
        {:else if isEditActive}
          <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-900 px-2.5 py-1 text-xs font-bold">
            🔓 Mode Edit Aktif
          </span>
          {#if dirtyDates.length > 0}
            <span class="inline-flex items-center rounded-full bg-teal-100 text-teal-800 px-2.5 py-1 text-xs font-bold">
              {dirtyCells.length} sel diubah ({dirtyDates.length} tgl)
            </span>
          {/if}
          <button
            type="button"
            onclick={handleLockEdit}
            class="btn-secondary touch-manipulation py-2 sm:py-1.5 text-xs px-3"
          >
            🔒 Kunci Kembali
          </button>
        {/if}
      </div>
    </div>

    <!-- Segmented Control 3 Periode (10 Hari) -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1">
      <div class="flex items-center gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap pb-0.5">
        <button
          type="button"
          disabled={periodIndex === 0}
          onclick={() => (periodIndex = Math.max(0, periodIndex - 1))}
          aria-label="Periode sebelumnya"
          class="shrink-0 touch-manipulation rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          ◀
        </button>
        {#each periods as p (p.id)}
          <button
            type="button"
            onclick={() => (periodIndex = p.index)}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 {p.index === periodIndex
              ? 'bg-teal-700 text-white shadow-sm'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            <span>{p.label}</span>
            <span class="text-[10px] {p.index === periodIndex ? 'text-teal-100' : 'text-slate-400'}">
              ({p.days.length}h)
            </span>
            {#if dirtyCountByPeriod[p.index] > 0}
              <span
                class="inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold {p.index === periodIndex
                  ? 'bg-white text-teal-800'
                  : 'bg-teal-600 text-white'}"
              >
                {dirtyCountByPeriod[p.index]}
              </span>
            {/if}
          </button>
        {/each}
        <button
          type="button"
          disabled={periodIndex === periods.length - 1}
          onclick={() => (periodIndex = Math.min(periods.length - 1, periodIndex + 1))}
          aria-label="Periode berikutnya"
          class="shrink-0 touch-manipulation rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          ▶
        </button>
      </div>

      <!-- Filter Nama + Aksi Bantu -->
      <div class="flex flex-col sm:flex-row sm:items-center gap-2">
        <input
          type="search"
          class="input-field w-full sm:w-52"
          placeholder={`Cari nama ${roleMeta.label}...`}
          bind:value={searchQuery}
        />

        {#if isEditActive}
          <!-- Toggle Mode Input (Desktop Only) -->
          <div class="hidden md:flex items-center rounded-lg border border-slate-300 bg-slate-50 p-0.5 shrink-0">
            <button
              type="button"
              onclick={() => (quickClickMode = false)}
              class="px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors {!quickClickMode
                ? 'bg-white text-teal-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-800'}"
            >
              Dropdown
            </button>
            <button
              type="button"
              onclick={() => (quickClickMode = true)}
              title="1 klik pada sel untuk memutar shift (- → P → S → M)"
              class="px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors {quickClickMode
                ? 'bg-white text-teal-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-800'}"
            >
              Klik Cepat
            </button>
          </div>

          {#if prevPeriod}
            <button
              type="button"
              onclick={handleCopyFromPreviousPeriod}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs whitespace-nowrap"
            >
              Salin dari {prevPeriod.label}
            </button>
          {/if}
        {/if}
      </div>
    </div>

    <!-- Pilih Pegawai (Default All + Kolom Tambah Pegawai) -->
    {#if roleUsers.length > 0}
      <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-bold text-slate-700">Pegawai Ditampilkan:</span>
            <span
              class="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold {isSubsetSelected
                ? 'bg-teal-100 text-teal-800'
                : 'bg-slate-200 text-slate-700'}"
            >
              {#if isSubsetSelected}
                Menampilkan {selectedUsers.length} dari {roleUsers.length} {roleMeta.label}
              {:else}
                Semua ({roleUsers.length} {roleMeta.label})
              {/if}
            </span>
            {#if isEditActive && dirtyUidSet.size > 0}
              <button
                type="button"
                onclick={() => (onlyDirtyUsers = !onlyDirtyUsers)}
                class="touch-manipulation rounded-full px-2.5 py-1 text-[11px] font-semibold border transition-colors {onlyDirtyUsers
                  ? 'bg-amber-500 border-amber-600 text-white'
                  : 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'}"
              >
                {onlyDirtyUsers ? '✓ ' : ''}Hanya yang diubah ({dirtyUidSet.size})
              </button>
            {/if}
          </div>

          <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              aria-label="Tambah pegawai ke matriks"
              class="input-field w-full sm:w-64"
              bind:value={pickerUid}
              onchange={handleAddSelectedUser}
              disabled={availableUsersToAdd.length === 0}
            >
              <option value="">
                {availableUsersToAdd.length === 0
                  ? 'Semua pegawai sudah dipilih'
                  : `+ Tambah pegawai ${roleMeta.label}...`}
              </option>
              {#each availableUsersToAdd as u (u.uid)}
                <option value={u.uid}>{u.name}</option>
              {/each}
            </select>

            {#if isSubsetSelected}
              <button
                type="button"
                onclick={handleResetSelectedUsers}
                class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs whitespace-nowrap"
              >
                Semua Pegawai (All)
              </button>
            {:else if hasCustomOrder}
              <button
                type="button"
                onclick={handleResetOrderAZ}
                class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs whitespace-nowrap"
              >
                Reset Urutan A–Z
              </button>
            {/if}
          </div>
        </div>

        {#if isSubsetSelected}
          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            {#each selectedUsers as u (u.uid)}
              <span
                class="inline-flex items-center gap-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-900 pl-3 pr-1.5 py-1 text-xs font-medium"
              >
                <span>{u.name}</span>
                <button
                  type="button"
                  onclick={() => handleRemoveSelectedUser(u.uid)}
                  aria-label={`Hapus ${u.name} dari pilihan`}
                  class="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-200/70 hover:bg-rose-200 hover:text-rose-800 text-teal-900 font-bold text-xs touch-manipulation"
                >
                  ×
                </button>
              </span>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Legenda & Info Soft Warning -->
    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 border-t border-slate-100 pt-2.5">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-semibold text-slate-700">Kode Shift:</span>
        <span class="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-500">
          - Libur
        </span>
        {#each activeShifts as sh (sh.code)}
          <span class="inline-flex items-center rounded border px-2 py-0.5 {getMatrixCellColorClass(sh.code, shiftIndexByCode)}">
            {sh.code} = {sh.label}
          </span>
        {/each}
      </div>
      {#if activePeriodWarningCount > 0}
        <span class="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 font-semibold">
          ⚠ {activePeriodWarningCount} jadwal Malam → Pagi (tanpa jeda istirahat)
        </span>
      {/if}
    </div>
  </div>

  {#if roleUsers.length === 0}
    <div class="card p-6 text-center text-sm text-amber-800 bg-amber-50 border-amber-200">
      Belum ada pengguna aktif dengan role <strong>{roleMeta.label}</strong> (<code>{roleMeta.roleId}</code>).
      Tambahkan user pada menu <strong>Master Users → Users</strong> terlebih dahulu.
    </div>
  {:else if displayRows.length === 0}
    <div class="card p-6 text-center text-sm text-slate-500">
      Tidak ada petugas yang cocok dengan pencarian "<strong>{searchQuery}</strong>".
    </div>
  {:else}
    <!-- MOBILE VIEW (Card per User, Grid 2 Kolom x 10 Hari, Tanpa Horizontal Scroll) -->
    <div class="md:hidden space-y-3">
      <!-- Ringkasan Kecukupan Petugas per Tanggal (Collapsible di Mobile) -->
      <div class="card p-3 bg-slate-50 border-slate-200 space-y-2">
        <button
          type="button"
          onclick={() => (showMobileDailyRecap = !showMobileDailyRecap)}
          class="w-full flex items-center justify-between text-xs font-bold text-slate-700 touch-manipulation py-1"
        >
          <span>Rekap Jumlah Petugas per Tanggal ({activePeriod.label})</span>
          <span class="text-teal-700">{showMobileDailyRecap ? 'Sembunyikan ▲' : 'Lihat ▼'}</span>
        </button>
        {#if showMobileDailyRecap}
          <div class="grid grid-cols-2 gap-2 pt-1">
            {#each dailyRecap as dr (dr.iso)}
              <div
                class="rounded-lg border p-2 text-xs {dr.hasZeroShift
                  ? 'border-amber-300 bg-amber-50/70'
                  : 'border-slate-200 bg-white'}"
              >
                <div class="font-bold {dr.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                  Tgl {dr.day} <span class="font-normal text-slate-500">({dr.dayName})</span>
                </div>
                <div class="flex flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[11px]">
                  {#each activeShifts as sh (sh.code)}
                    <span class={(dr.perShift[sh.code] || 0) === 0 ? 'text-amber-700 font-bold' : 'text-slate-600'}>
                      {sh.code}:{dr.perShift[sh.code] || 0}
                    </span>
                  {/each}
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Card per User -->
      {#each displayRows as row, rowIdx (row.uid)}
        <div class="card p-3.5 space-y-3">
          <div class="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
            <div class="min-w-0">
              <div class="text-sm font-bold text-slate-800 truncate">{row.name}</div>
              <div class="text-[11px] text-slate-500 mt-0.5">
                Sebulan: <strong>{row.totalShifts} shift</strong> ({row.countSummary}) · Efektif
                <strong class="text-teal-700">{formatHoursID(row.effectiveHours)}</strong>
              </div>
            </div>
            {#if filteredUsers.length > 1 && !searchQuery.trim() && !onlyDirtyUsers}
              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={pageStartIdx + rowIdx === 0}
                  onclick={() => handleMoveUser(row.uid, -1)}
                  aria-label={`Geser ${row.name} ke atas`}
                  class="touch-manipulation rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-30"
                >
                  ▲
                </button>
                <button
                  type="button"
                  disabled={pageStartIdx + rowIdx === filteredUsers.length - 1}
                  onclick={() => handleMoveUser(row.uid, 1)}
                  aria-label={`Geser ${row.name} ke bawah`}
                  class="touch-manipulation rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-30"
                >
                  ▼
                </button>
              </div>
            {/if}
          </div>

          <div class="grid grid-cols-2 gap-2">
            {#each row.cells as cell (cell.iso)}
              <div
                class="rounded-lg border p-2 space-y-1 {cell.isDirty
                  ? 'border-teal-500 ring-1 ring-teal-300 bg-teal-50/30'
                  : cell.isToday
                    ? 'border-teal-300 bg-teal-50/40'
                    : cell.isWeekend
                      ? 'border-slate-200 bg-slate-50/70'
                      : 'border-slate-200 bg-white'}"
              >
                <div class="flex items-center justify-between gap-1 text-[11px]">
                  <span class="font-bold {cell.isWeekend ? 'text-rose-700' : 'text-slate-700'}">
                    {String(cell.day).padStart(2, '0')} {cell.dayName}
                  </span>
                  <div class="flex items-center gap-1">
                    {#if cell.leave}
                      <span
                        class="rounded border px-1 text-[9px] font-bold {getLeaveBadgeClass(cell.leave.leaveType)}"
                        title={`${cell.leave.label || 'Cuti'}${cell.leave.isHospitalized ? ' (Dirawat)' : ''}: ${cell.leave.startDate} s.d. ${cell.leave.endDate}`}
                      >
                        {cell.leave.shortLabel || 'CT'}
                      </span>
                    {/if}
                    {#if cell.holiday}
                      <span class="rounded bg-rose-100 text-rose-700 px-1 text-[9px] font-bold" title={cell.holiday.name}>
                        Libur
                      </span>
                    {/if}
                    {#if cell.hasMtoPWarning}
                      <span
                        class="text-amber-600 font-bold text-xs"
                        title="Peringatan: Shift Malam diikuti langsung Shift Pagi"
                      >
                        ⚠
                      </span>
                    {/if}
                  </div>
                </div>

                {#if isEditActive}
                  <select
                    aria-label={`Shift ${row.name} tanggal ${cell.iso}`}
                    value={cell.value}
                    onchange={(e) => setCellValue(row.uid, cell.iso, e.currentTarget.value)}
                    class="w-full rounded-md border px-2 py-2 text-base sm:text-sm touch-manipulation {cell.colorClass}"
                  >
                    <option value="">- Libur</option>
                    {#if cell.isMulti}
                      <option value={cell.value}>{cell.label} (Multi)</option>
                    {/if}
                    {#each activeShifts as sh (sh.code)}
                      <option value={sh.code}>{sh.code} - {sh.label}</option>
                    {/each}
                  </select>
                {:else}
                  <div class="rounded-md border px-2 py-1.5 text-center text-xs {cell.colorClass}">
                    {cell.label}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/each}
    </div>

    <!-- DESKTOP VIEW (Tabel Matriks Nama x 10 Hari dengan Kolom Nama Sticky) -->
    <div class="hidden md:block card p-0 overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-xs border-collapse">
          <thead>
            <tr class="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th class="sticky left-0 z-20 bg-slate-50 py-2.5 px-3 text-left min-w-[210px] border-r border-slate-200">
                <div>Nama {roleMeta.label}</div>
                <div class="text-[10px] font-normal text-slate-400">Rekap 1 bulan penuh (live)</div>
              </th>
              {#each periodDays as d (d.iso)}
                <th
                  class="py-2 px-1.5 text-center min-w-[76px] border-r border-slate-100 {d.iso === todayISO
                    ? 'bg-teal-100/70 text-teal-900'
                    : d.isWeekend
                      ? 'bg-rose-50/70 text-rose-700'
                      : ''}"
                >
                  <div class="font-bold text-sm leading-tight">{String(d.day).padStart(2, '0')}</div>
                  <div class="text-[10px] font-semibold opacity-80">{d.dayName}</div>
                  {#if holidayByDate[d.iso]}
                    <div
                      class="mt-0.5 inline-block max-w-[68px] truncate rounded bg-rose-100 text-rose-700 px-1 text-[9px] font-semibold"
                      title={holidayByDate[d.iso].name}
                    >
                      {holidayByDate[d.iso].name}
                    </div>
                  {/if}
                </th>
              {/each}
            </tr>
          </thead>

          <tbody>
            {#each displayRows as row, rowIdx (row.uid)}
              <tr
                draggable={displayRows.length > 1 && !searchQuery.trim() && !onlyDirtyUsers}
                ondragstart={(e) => handleRowDragStart(row.uid, e)}
                ondragover={(e) => handleRowDragOver(row.uid, e)}
                ondrop={(e) => handleRowDrop(row.uid, e)}
                ondragend={handleRowDragEnd}
                class="border-b border-slate-100 hover:bg-slate-50/60 {dragOverUid === row.uid
                  ? 'border-t-2 border-t-teal-500 bg-teal-50/40'
                  : ''} {draggedUid === row.uid ? 'opacity-50' : ''}"
              >
                <td class="sticky left-0 z-10 bg-white py-2 px-2.5 border-r border-slate-200 align-middle">
                  <div class="flex items-center justify-between gap-1.5">
                    <div class="flex items-center gap-1.5 min-w-0">
                      {#if displayRows.length > 1 && !searchQuery.trim() && !onlyDirtyUsers}
                        <span
                          class="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 select-none text-xs leading-none shrink-0"
                          title="Tarik untuk memindahkan urutan"
                        >
                          ⋮⋮
                        </span>
                      {/if}
                      <div class="min-w-0">
                        <div class="font-semibold text-slate-800 truncate max-w-[175px]" title={row.name}>
                          {row.name}
                        </div>
                        <div class="text-[10px] text-slate-500 mt-0.5 flex flex-wrap gap-x-1.5">
                          <span><strong>{row.totalShifts}</strong> shift</span>
                          <span class="text-slate-400">({row.countSummary})</span>
                          <span class="text-teal-700 font-semibold">{formatHoursID(row.effectiveHours)}</span>
                        </div>
                      </div>
                    </div>
                    {#if filteredUsers.length > 1 && !searchQuery.trim() && !onlyDirtyUsers}
                      <div class="flex flex-col gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={pageStartIdx + rowIdx === 0}
                          onclick={() => handleMoveUser(row.uid, -1)}
                          title="Geser ke atas"
                          aria-label={`Geser ${row.name} ke atas`}
                          class="rounded border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-300 px-1 py-0 text-[9px] leading-tight text-slate-600 disabled:opacity-25"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          disabled={pageStartIdx + rowIdx === filteredUsers.length - 1}
                          onclick={() => handleMoveUser(row.uid, 1)}
                          title="Geser ke bawah"
                          aria-label={`Geser ${row.name} ke bawah`}
                          class="rounded border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-300 px-1 py-0 text-[9px] leading-tight text-slate-600 disabled:opacity-25"
                        >
                          ▼
                        </button>
                      </div>
                    {/if}
                  </div>
                </td>

                {#each row.cells as cell (cell.iso)}
                  <td
                    class="p-1.5 text-center border-r border-slate-100 align-middle {cell.isToday
                      ? 'bg-teal-50/40'
                      : cell.isWeekend
                        ? 'bg-rose-50/30'
                        : ''}"
                  >
                    <div class="relative flex items-center justify-center">
                      {#if !isEditActive}
                        <span
                          class="inline-flex items-center justify-center w-full rounded-md border py-1.5 text-xs {cell.colorClass}"
                        >
                          {cell.label}
                        </span>
                      {:else if quickClickMode}
                        <button
                          type="button"
                          onclick={() => handleQuickCellClick(row.uid, cell.iso)}
                          title={`Klik untuk ganti shift (${row.name} — ${cell.iso})`}
                          class="w-full rounded-md border py-1.5 px-1 text-xs cursor-pointer transition-all hover:brightness-95 {cell.colorClass} {cell.isDirty
                            ? 'ring-2 ring-teal-500'
                            : ''}"
                        >
                          {cell.label}
                        </button>
                      {:else}
                        <select
                          aria-label={`Shift ${row.name} tanggal ${cell.iso}`}
                          value={cell.value}
                          onchange={(e) => setCellValue(row.uid, cell.iso, e.currentTarget.value)}
                          class="w-full rounded-md border py-1.5 px-1 text-xs text-center cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-500 {cell.colorClass} {cell.isDirty
                            ? 'ring-2 ring-teal-500'
                            : ''}"
                        >
                          <option value="">-</option>
                          {#if cell.isMulti}
                            <option value={cell.value}>{cell.label}</option>
                          {/if}
                          {#each activeShifts as sh (sh.code)}
                            <option value={sh.code}>{sh.code}</option>
                          {/each}
                        </select>
                      {/if}

                      {#if cell.hasMtoPWarning}
                        <span
                          class="absolute -top-1.5 -right-1 inline-flex items-center justify-center rounded-full bg-amber-400 text-amber-950 w-4 h-4 text-[10px] font-bold shadow-sm pointer-events-none"
                          title="Peringatan: Shift Malam diikuti langsung Shift Pagi"
                        >
                          !
                        </span>
                      {/if}
                      {#if cell.leave}
                        <span
                          class="mt-0.5 inline-flex items-center justify-center rounded border px-1 py-0 text-[9px] font-bold leading-tight {getLeaveBadgeClass(cell.leave.leaveType)}"
                          title={`${cell.leave.label || 'Cuti'}${cell.leave.isHospitalized ? ' (Dirawat)' : ''}: ${cell.leave.startDate} s.d. ${cell.leave.endDate}`}
                        >
                          {cell.leave.shortLabel || 'CT'}
                        </span>
                      {/if}
                    </div>
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>

          <!-- Footer Rekap Jumlah Petugas per Tanggal -->
          <tfoot>
            <tr class="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-700">
              <td class="sticky left-0 z-10 bg-slate-50 py-2.5 px-3 border-r border-slate-200">
                <div>Total Petugas / Shift</div>
                <div class="text-[10px] font-normal text-slate-400">Kuning jika shift masih 0</div>
              </td>
              {#each dailyRecap as dr (dr.iso)}
                <td
                  class="py-2 px-1 text-center border-r border-slate-200 align-top {dr.hasZeroShift
                    ? 'bg-amber-50/70'
                    : ''}"
                >
                  <div class="flex flex-col gap-0.5 text-[10px] leading-tight">
                    {#each activeShifts as sh (sh.code)}
                      <span
                        class={(dr.perShift[sh.code] || 0) === 0
                          ? 'text-amber-700 font-bold'
                          : 'text-slate-600'}
                      >
                        {sh.code}: {dr.perShift[sh.code] || 0}
                      </span>
                    {/each}
                  </div>
                </td>
              {/each}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>

    <!-- Kontrol Paginasi Matriks Jadwal -->
    {#if filteredUsers.length > 20}
      <div class="card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
        <div class="flex flex-wrap items-center gap-2">
          <span>
            Pegawai <strong>{pageStartIdx + 1}–{Math.min(pageStartIdx + effectivePageSize, filteredUsers.length)}</strong>
            dari <strong>{filteredUsers.length}</strong>
          </span>
          <select
            aria-label="Jumlah pegawai per halaman"
            class="input-field py-1.5 sm:py-1 text-xs w-auto"
            bind:value={pageSize}
          >
            <option value={20}>20 / hal</option>
            <option value={40}>40 / hal</option>
            <option value={60}>60 / hal</option>
            <option value={0}>Semua</option>
          </select>
        </div>
        {#if totalPages > 1}
          <div class="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={safePage <= 1}
              onclick={() => (currentPage = safePage - 1)}
              class="btn-secondary touch-manipulation flex-1 sm:flex-none py-2.5 sm:py-1.5 px-3 text-xs disabled:opacity-40"
            >
              Sebelumnya
            </button>
            <span class="whitespace-nowrap px-1 font-semibold text-slate-700">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onclick={() => (currentPage = safePage + 1)}
              class="btn-secondary touch-manipulation flex-1 sm:flex-none py-2.5 sm:py-1.5 px-3 text-xs disabled:opacity-40"
            >
              Berikutnya
            </button>
          </div>
        {/if}
      </div>
    {/if}

    <!-- Action Bar Simpan Batch & Reset -->
    {#if isEditActive}
      <div class="card p-3.5 bg-teal-50/60 border-teal-200 sticky bottom-2 z-20 shadow-md">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="text-xs text-slate-700">
            {#if dirtyDates.length > 0}
              Ada <strong>{dirtyCells.length} perubahan sel</strong> pada
              <strong>{dirtyDates.length} tanggal</strong> yang belum disimpan.
            {:else}
              Belum ada perubahan draft. Ubah shift pada sel di atas, lalu klik Simpan.
            {/if}
          </div>
          <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={dirtyCells.length === 0 || saving}
              onclick={handleResetDraft}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm px-4 disabled:opacity-50"
            >
              Reset Draft
            </button>
            <button
              type="button"
              disabled={dirtyDates.length === 0 || saving}
              onclick={handleSaveBatch}
              class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs sm:text-sm px-5 disabled:opacity-50"
            >
              {saving
                ? 'Menyimpan...'
                : dirtyDates.length > 0
                  ? `Simpan Perubahan (${dirtyDates.length} Tgl)`
                  : 'Simpan Perubahan'}
            </button>
          </div>
        </div>
      </div>
    {/if}
  {/if}
</div>
