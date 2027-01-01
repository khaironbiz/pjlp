<script>
  import { untrack } from 'svelte';
  import CleanerPlacementPickerModal from '../components/CleanerPlacementPickerModal.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    getRoleShiftSchedules,
    getShiftsForRole,
    recordAuditLog
  } from '../services/adminService.js';
  import {
    assignAsperPlacement,
    computeAsperPlacementSummary,
    deleteAsperPlacement,
    formatAsperPlacementsWhatsApp,
    getAsperPlacementsByDate,
    getPlacementStatusMeta,
    getTomorrowDateISO,
    reviewAsperPlacement
  } from '../services/asperPlacementService.js';
  import {
    getAsperReportStatusMeta,
    queryAsperReports,
    verifyAsperReport
  } from '../services/asperReportService.js';
  import {
    canManageRole,
    getManagedRolesMessage,
    userHasAnyRole
  } from '../services/authService.js';
  import { getCachedFileUrl, getFileUrl } from '../services/fileService.js';
  import { getRosterByDate, normalizeShiftSlots } from '../services/rosterService.js';
  import { confirmDialog, promptDialog } from '../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../utils/format.js';

  let { state: appState, callbacks, initialDate = '', initialShift = '' } = $props();

  const todayISO = getTodayISO();
  const tomorrowISO = getTomorrowDateISO(todayISO);

  let currentUser = $derived(appState.currentUser);
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));
  let asperUsers = $derived(
    (appState.users || [])
      .filter((u) => u.active !== false && userHasAnyRole(u, ['asper']))
      .map((u) => ({
        uid: u.uid,
        name: u.displayName || u.username || u.uid,
        nip: u.nip || ''
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
  );
  let isManajemenOnly = $derived(
    userHasAnyRole(currentUser, ['manajemen']) &&
      !userHasAnyRole(currentUser, ['admin'])
  );
  let canManageAsper = $derived(canManageRole(currentUser, 'asper'));
  let canManage = $derived(canManageAsper);
  let canReview = $derived(
    canManageAsper || userHasAnyRole(currentUser, ['supervisor', 'karu'])
  );

  let selectedDate = $state(untrack(() => initialDate || todayISO));
  let selectedShift = $state(untrack(() => initialShift || 'P'));
  let shiftsCfg = $state(DEFAULT_ROLE_SHIFT_LIST);
  let placements = $state([]);
  let reports = $state([]);
  let scheduledUids = $state([]);
  let loading = $state(true);
  let busy = $state(false);

  let modalOpen = $state(false);
  let editingPlacement = $state(null);
  let modalSaving = $state(false);

  let reviewOpen = $state(false);
  let reviewReport = $state(null);
  let reviewPlacement = $state(null);
  let reviewPhotoUrls = $state({});
  let reviewNote = $state('');
  let alsoApprovePlacement = $state(true);

  let activeShiftMeta = $derived(
    shiftsCfg.find((s) => s.code === selectedShift) || {
      code: selectedShift,
      label: `Shift ${selectedShift}`
    }
  );
  let scheduledSet = $derived(new Set(scheduledUids));
  let asperOptions = $derived(
    asperUsers
      .map((a) => ({ ...a, scheduled: scheduledSet.has(a.uid) }))
      .sort((a, b) =>
        a.scheduled !== b.scheduled ? (a.scheduled ? -1 : 1) : a.name.localeCompare(b.name, 'id')
      )
  );
  let stats = $derived(computeAsperPlacementSummary({ placements, reports }));
  let proposedList = $derived(placements.filter((p) => p.status === 'proposed'));
  let unplacedScheduled = $derived(
    asperUsers.filter(
      (a) => scheduledSet.has(a.uid) && !placements.some((p) => p.asper?.uid === a.uid)
    )
  );

  async function loadData() {
    loading = true;
    try {
      const [schedMap, list, reps, roster] = await Promise.all([
        getRoleShiftSchedules().catch(() => ({})),
        getAsperPlacementsByDate(selectedDate, selectedShift),
        queryAsperReports({ date: selectedDate, shiftCode: selectedShift }).catch(() => []),
        getRosterByDate(selectedDate, 'asper').catch(() => null)
      ]);
      shiftsCfg = getShiftsForRole('asper', schedMap);
      placements = list;
      reports = reps;
      scheduledUids = roster?.shifts
        ? normalizeShiftSlots(roster.shifts[selectedShift]).map((s) => s.uid).filter(Boolean)
        : [];
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat penempatan Asper.', 'error');
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void selectedDate;
    void selectedShift;
    untrack(() => loadData());
  });

  function openAssign(placement = null) {
    editingPlacement = placement;
    modalOpen = true;
  }

  async function handleSaveAssign({ cleanerUid, unitIds, note }) {
    const asper = asperUsers.find((a) => a.uid === (editingPlacement?.asper?.uid || cleanerUid));
    if (!asper) {
      callbacks.onToast('Petugas Asper tidak ditemukan.', 'error');
      return;
    }
    modalSaving = true;
    try {
      await assignAsperPlacement(
        {
          date: selectedDate,
          shiftCode: selectedShift,
          shiftLabel: activeShiftMeta.label,
          asper,
          unitIds,
          allUnits: activeUnits,
          note
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'ASSIGN_ASPER_PLACEMENT',
          target: `${selectedDate}__${selectedShift}__${asper.uid}`,
          detail: `${asper.name}: ${unitIds.length} ruangan`
        },
        currentUser
      ).catch(() => {});
      modalOpen = false;
      callbacks.onToast('Penempatan Asper tersimpan.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan penempatan.', 'error');
    } finally {
      modalSaving = false;
    }
  }

  async function handleApprove(p) {
    busy = true;
    try {
      await reviewAsperPlacement({ placementId: p.placementId, decision: 'approved' }, currentUser);
      await recordAuditLog(
        { action: 'APPROVE_ASPER_PLACEMENT', target: p.placementId, detail: p.asper?.name || '' },
        currentUser
      ).catch(() => {});
      callbacks.onToast('Penempatan disetujui.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyetujui.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleReject(p) {
    const reason = await promptDialog({
      title: 'Tolak Penempatan',
      text: `Alasan penolakan untuk ${p.asper?.name || 'Asper'} (wajib diisi).`,
      inputPlaceholder: 'Tulis alasan penolakan...',
      danger: true
    });
    if (reason === null) return;
    if (!reason.trim()) {
      callbacks.onToast('Alasan penolakan wajib diisi.', 'error');
      return;
    }
    busy = true;
    try {
      await reviewAsperPlacement(
        { placementId: p.placementId, decision: 'rejected', reviewNote: reason },
        currentUser
      );
      await recordAuditLog(
        { action: 'REJECT_ASPER_PLACEMENT', target: p.placementId, detail: reason },
        currentUser
      ).catch(() => {});
      callbacks.onToast('Penempatan ditolak.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menolak.', 'error');
    } finally {
      busy = false;
    }
  }

  async function handleDelete(p) {
    const ok = await confirmDialog({
      title: 'Hapus Penempatan?',
      text: `Penempatan ${p.asper?.name || ''} akan dihapus.`,
      confirmText: 'Ya, Hapus'
    });
    if (!ok) return;
    try {
      await deleteAsperPlacement(p.placementId);
      await recordAuditLog(
        { action: 'DELETE_ASPER_PLACEMENT', target: p.placementId, detail: p.asper?.name || '' },
        currentUser
      ).catch(() => {});
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus.', 'error');
    }
  }

  async function copyWhatsApp() {
    const text = formatAsperPlacementsWhatsApp({
      date: formatDateID(selectedDate),
      shiftLabel: activeShiftMeta.label,
      placements
    });
    try {
      await navigator.clipboard.writeText(text);
      callbacks.onToast('Rekap WA disalin.', 'success');
    } catch {
      callbacks.onToast('Gagal menyalin ke clipboard.', 'error');
    }
  }

  function getReportFor(p) {
    return stats.perPlacement.get(p.placementId) || null;
  }

  async function openReview(p) {
    const rep = getReportFor(p);
    if (!rep) return;
    reviewReport = rep;
    reviewPlacement = p;
    reviewNote = '';
    alsoApprovePlacement = p.status === 'proposed';
    reviewPhotoUrls = {};
    reviewOpen = true;
    const next = {};
    await Promise.all(
      (rep.photoFileIds || []).map(async (fid) => {
        next[fid] = getCachedFileUrl(fid) || (await getFileUrl(fid).catch(() => ''));
      })
    );
    reviewPhotoUrls = next;
  }

  async function submitReview(decision) {
    if (!reviewReport) return;
    if (decision === 'revision' && !reviewNote.trim()) {
      callbacks.onToast('Catatan revisi wajib diisi.', 'error');
      return;
    }
    busy = true;
    try {
      await verifyAsperReport(reviewReport.reportId, { decision, note: reviewNote }, currentUser);
      if (decision === 'approved' && alsoApprovePlacement && reviewPlacement?.status === 'proposed') {
        await reviewAsperPlacement(
          { placementId: reviewPlacement.placementId, decision: 'approved' },
          currentUser
        ).catch(() => {});
      }
      await recordAuditLog(
        {
          action: decision === 'approved' ? 'APPROVE_ASPER_REPORT' : 'REVISION_ASPER_REPORT',
          target: reviewReport.reportId,
          detail: reviewNote.trim()
        },
        currentUser
      ).catch(() => {});
      callbacks.onToast(
        decision === 'approved' ? 'Laporan disetujui & dikunci.' : 'Revisi diminta.',
        'success'
      );
      reviewOpen = false;
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memverifikasi laporan.', 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-4">
  {#if isManajemenOnly && !canManageAsper}
    <div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
      {getManagedRolesMessage('Asper')}
    </div>
  {/if}
  <!-- Kontrol -->
  <div class="card p-4 space-y-3">
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label for="asp-date" class="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
        <input id="asp-date" type="date" bind:value={selectedDate} class="input-field" />
        <div class="flex gap-1.5 mt-1.5">
          <button
            type="button"
            onclick={() => (selectedDate = todayISO)}
            class="rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-semibold touch-manipulation"
          >
            Hari Ini
          </button>
          <button
            type="button"
            onclick={() => (selectedDate = tomorrowISO)}
            class="rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-semibold touch-manipulation"
          >
            Besok
          </button>
        </div>
      </div>
      <div>
        <label for="asp-shift" class="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
        <select id="asp-shift" bind:value={selectedShift} class="input-field">
          {#each shiftsCfg as s (s.code)}
            <option value={s.code}>{s.label}</option>
          {/each}
        </select>
      </div>
      <div class="flex flex-col gap-2 justify-end">
        {#if canManage}
          <button
            type="button"
            onclick={() => openAssign(null)}
            class="w-full rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-4 py-3 text-sm font-semibold touch-manipulation"
          >
            + Beri Tugas Penempatan
          </button>
        {/if}
        <button
          type="button"
          onclick={copyWhatsApp}
          class="w-full rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 touch-manipulation"
        >
          Salin Rekap WA
        </button>
      </div>
    </div>
  </div>

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">Memuat penempatan Asper...</div>
  {:else}
    <!-- KPI -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Asper Terjadwal</div>
        <div class="text-xl font-bold text-slate-900">
          {scheduledUids.length}
          <span class="text-xs font-medium text-slate-400">/ {stats.total} ditempatkan</span>
        </div>
      </div>
      <div class="card p-3 {stats.proposed > 0 ? 'border-amber-300 bg-amber-50/60' : ''}">
        <div class="text-[11px] text-slate-500">Menunggu Persetujuan</div>
        <div class="text-xl font-bold text-slate-900">{stats.proposed}</div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Laporan Terkirim</div>
        <div class="text-xl font-bold text-slate-900">
          {stats.reported}<span class="text-xs font-medium text-slate-400"> / {stats.total}</span>
        </div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Laporan Disetujui</div>
        <div class="text-xl font-bold text-slate-900">{stats.verified}</div>
      </div>
    </div>

    {#if unplacedScheduled.length > 0}
      <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
        <span class="font-semibold">Terjadwal tetapi belum ada penempatan:</span>
        {unplacedScheduled.map((a) => a.name).join(', ')}
      </div>
    {/if}

    <!-- Daftar -->
    {#if placements.length === 0}
      <div class="card p-8 text-center text-sm text-slate-500">
        Belum ada penempatan Asper pada tanggal &amp; shift ini.
      </div>
    {:else}
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {#each placements as p (p.placementId)}
          <div class="card p-4 space-y-2.5 {p.status === 'proposed' ? 'border-amber-300' : ''}">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="text-sm font-bold text-slate-900 truncate">
                  {scheduledSet.has(p.asper?.uid) ? '★ ' : ''}{p.asper?.name}
                </div>
                <div class="text-[11px] text-slate-500">
                  {(p.units || []).length} ruangan •
                  {p.source === 'asper_proposed' ? 'Diajukan Asper' : 'Ditugaskan Manajemen'}
                </div>
              </div>
              <span class="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {getPlacementStatusMeta(p.status).badgeClass}">
                {getPlacementStatusMeta(p.status).shortLabel}
              </span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              {#each p.units || [] as u (u.unitId)}
                <span class="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-800">
                  {u.unitName}
                </span>
              {/each}
            </div>
            {#if p.note}
              <p class="text-xs text-slate-600">Catatan: {p.note}</p>
            {/if}
            {#if p.status === 'rejected' && p.reviewNote}
              <p class="text-xs text-rose-700">Ditolak: {p.reviewNote}</p>
            {/if}

            <div class="flex items-center gap-2 text-xs">
              <span class="text-slate-500">Laporan:</span>
              {#if getReportFor(p)}
                <span class="rounded-full border px-2 py-0.5 text-[10px] font-semibold {getAsperReportStatusMeta(getReportFor(p).status).badgeClass}">
                  {getAsperReportStatusMeta(getReportFor(p).status).label}
                </span>
                <span class="text-slate-500">Capaian {getReportFor(p).summary?.achievementPct ?? 0}%</span>
              {:else}
                <span class="text-slate-400">Belum ada</span>
              {/if}
            </div>

            <div class="flex flex-col sm:flex-row flex-wrap gap-2 pt-1">
              {#if canReview && getReportFor(p) && getReportFor(p).status !== 'draft'}
                <button
                  type="button"
                  onclick={() => openReview(p)}
                  class="w-full sm:w-auto rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-3 py-2.5 text-xs font-semibold touch-manipulation"
                >
                  Tinjau Laporan
                </button>
              {/if}
              {#if canReview && p.status === 'proposed'}
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => handleApprove(p)}
                  class="w-full sm:w-auto rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-3 py-2.5 text-xs font-semibold touch-manipulation"
                >
                  Setujui
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => handleReject(p)}
                  class="w-full sm:w-auto rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 px-3 py-2.5 text-xs font-semibold touch-manipulation"
                >
                  Tolak
                </button>
              {/if}
              {#if canManage}
                <button
                  type="button"
                  onclick={() => openAssign(p)}
                  class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 touch-manipulation"
                >
                  {p.status === 'proposed' ? 'Ubah & Setujui' : 'Edit'}
                </button>
                <button
                  type="button"
                  onclick={() => handleDelete(p)}
                  class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-600 touch-manipulation"
                >
                  Hapus
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
    {#if proposedList.length > 0}
      <p class="text-[11px] text-slate-500">
        Pengajuan Asper tetap dapat mengisi laporan sebelum disetujui.
      </p>
    {/if}
  {/if}
</div>

<!-- Modal Penugasan -->
<CleanerPlacementPickerModal
  bind:open={modalOpen}
  title={editingPlacement ? 'Edit Penempatan Asper' : 'Beri Tugas Penempatan Asper'}
  subtitle={`${formatDateID(selectedDate)} • ${activeShiftMeta.label}`}
  units={activeUnits}
  staffLabel="Asper"
  showCleanerSelect={true}
  cleanerOptions={asperOptions}
  initialCleanerUid={editingPlacement?.asper?.uid || ''}
  cleanerSelectDisabled={Boolean(editingPlacement)}
  initialSelectedIds={editingPlacement?.unitIds || []}
  initialNote={editingPlacement?.note || ''}
  confirmLabel={editingPlacement?.status === 'proposed' ? 'Simpan & Setujui' : 'Simpan Penugasan'}
  saving={modalSaving}
  onSave={handleSaveAssign}
/>

<!-- Modal Tinjau Laporan -->
<Modal
  bind:open={reviewOpen}
  title="Tinjau Laporan Harian Asper"
  subtitle={reviewReport
    ? `${reviewReport.asper?.name} • ${formatDateID(reviewReport.date)} • ${reviewReport.shiftLabel || reviewReport.shiftCode}`
    : ''}
  maxWidth="max-w-2xl"
>
  {#if reviewReport}
    <div class="space-y-3">
      <div class="flex flex-wrap gap-1.5">
        {#each reviewReport.units || [] as u (u.unitId)}
          <span class="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold">
            {u.unitName}
          </span>
        {/each}
      </div>
      <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs flex flex-wrap gap-x-4 gap-y-1">
        <span>Kegiatan: <b>{reviewReport.summary?.totalTasks ?? 0}</b></span>
        <span>Target: <b>{reviewReport.summary?.totalPlannedQty ?? 0}</b></span>
        <span>Realisasi: <b>{reviewReport.summary?.totalActualQty ?? 0}</b></span>
        <span>Capaian: <b>{reviewReport.summary?.achievementPct ?? 0}%</b></span>
      </div>
      <ul class="space-y-1.5">
        {#each (reviewReport.items || []).filter((it) => it.checked) as it (it.taskId)}
          <li class="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-xs">
            <span class="min-w-0 text-slate-800">{it.title}</span>
            <span class="shrink-0 font-mono text-slate-600">
              {it.actualQty}/{it.plannedQty} {it.unitLabel}
            </span>
          </li>
        {/each}
      </ul>
      {#if reviewReport.coordinationNote}
        <p class="text-xs text-slate-700"><b>Koordinasi Perawat:</b> {reviewReport.coordinationNote}</p>
      {/if}
      {#if reviewReport.handoverNote}
        <p class="text-xs text-slate-700"><b>Handover / Kendala:</b> {reviewReport.handoverNote}</p>
      {/if}
      {#if (reviewReport.photoFileIds || []).length > 0}
        <div class="flex flex-wrap gap-2">
          {#each reviewReport.photoFileIds as fid (fid)}
            {#if reviewPhotoUrls[fid]}
              <a href={reviewPhotoUrls[fid]} target="_blank" rel="noopener">
                <img src={reviewPhotoUrls[fid]} alt="Foto bukti" class="w-20 h-20 rounded-lg object-cover border border-slate-200" />
              </a>
            {/if}
          {/each}
        </div>
      {/if}

      {#if canReview && !reviewReport.verification?.locked}
        {#if reviewPlacement?.status === 'proposed'}
          <label class="flex items-center gap-2.5 text-xs text-slate-700 touch-manipulation">
            <input type="checkbox" bind:checked={alsoApprovePlacement} class="w-5 h-5 rounded border-slate-300" />
            Sekalian setujui penempatan harian Asper ini
          </label>
        {/if}
        <div>
          <label for="asp-review-note" class="block text-xs font-semibold text-slate-700 mb-1">
            Catatan (wajib untuk revisi)
          </label>
          <textarea id="asp-review-note" rows="2" maxlength="400" bind:value={reviewNote} class="input-field"></textarea>
        </div>
      {:else if reviewReport.verification?.locked}
        <p class="text-xs text-emerald-700">
          Disetujui oleh {reviewReport.verification?.verifiedByName}.
        </p>
      {/if}
    </div>
  {/if}

  {#snippet footer()}
    <button
      type="button"
      onclick={() => (reviewOpen = false)}
      class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 touch-manipulation"
    >
      Tutup
    </button>
    {#if canReview && reviewReport && !reviewReport.verification?.locked}
      <button
        type="button"
        disabled={busy}
        onclick={() => submitReview('revision')}
        class="w-full sm:w-auto rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-60 px-4 py-2.5 text-sm font-semibold touch-manipulation"
      >
        Minta Revisi
      </button>
      <button
        type="button"
        disabled={busy}
        onclick={() => submitReview('approved')}
        class="w-full sm:w-auto rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-5 py-2.5 text-sm font-semibold touch-manipulation"
      >
        Setujui &amp; Kunci
      </button>
    {/if}
  {/snippet}
</Modal>
