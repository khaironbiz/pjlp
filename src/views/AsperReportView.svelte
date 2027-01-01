<script>
  import { untrack } from 'svelte';
  import CleanerPlacementPickerModal from '../components/CleanerPlacementPickerModal.svelte';
  import QtyStepper from '../components/ui/QtyStepper.svelte';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    getRoleShiftSchedules,
    getShiftsForRole,
    recordAuditLog
  } from '../services/adminService.js';
  import { getRoleTasks } from '../services/activityService.js';
  import {
    deleteAsperPlacement,
    getAsperPlacement,
    getLatestAsperPlacement,
    getPlacementStatusMeta,
    proposeAsperPlacement
  } from '../services/asperPlacementService.js';
  import {
    buildAsperReportItems,
    computeAsperReportSummary,
    getAsperReportById,
    getAsperReportDocId,
    getAsperReportStatusMeta,
    queryAsperReports,
    saveAsperReport
  } from '../services/asperReportService.js';
  import {
    attachFilesToEntity,
    deleteFileRecord,
    getCachedFileUrl,
    getFileUrl,
    uploadFile
  } from '../services/fileService.js';
  import { getRosterByDate, getUserScheduledShifts } from '../services/rosterService.js';
  import { confirmDialog } from '../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../utils/format.js';

  let { state: appState, callbacks } = $props();

  const todayISO = getTodayISO();
  let currentUser = $derived(appState.currentUser);
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));
  let userUnitIds = $derived(Array.isArray(currentUser?.units) ? currentUser.units : []);

  let shiftCode = $state('P');
  let shiftsCfg = $state(DEFAULT_ROLE_SHIFT_LIST);
  let scheduledShifts = $state([]);
  let loading = $state(true);
  let saving = $state(false);
  let uploading = $state(false);

  let placement = $state(null);
  let latestPlacement = $state(null);
  let report = $state(null);
  let history = $state([]);
  let items = $state([]);
  let coordinationNote = $state('');
  let handoverNote = $state('');
  let photoFileIds = $state([]);
  let photoUrlMap = $state({});
  let noTasks = $state(false);

  let placementModalOpen = $state(false);
  let placementSaving = $state(false);

  let activeShiftMeta = $derived(
    shiftsCfg.find((s) => s.code === shiftCode) || { code: shiftCode, label: `Shift ${shiftCode}` }
  );
  let placementMeta = $derived(placement ? getPlacementStatusMeta(placement.status) : null);
  let reportMeta = $derived(report ? getAsperReportStatusMeta(report.status) : null);
  let isLocked = $derived(Boolean(report?.verification?.locked));
  let summary = $derived(computeAsperReportSummary(items));
  let lastUnitIds = $derived(
    Array.isArray(latestPlacement?.unitIds) && latestPlacement.unitIds.length > 0
      ? latestPlacement.unitIds
      : userUnitIds
  );
  let canCancelPlacement = $derived(
    Boolean(
      placement &&
        placement.status === 'proposed' &&
        placement.source === 'asper_proposed' &&
        !report
    )
  );

  async function hydratePhotoUrls(ids) {
    const next = { ...photoUrlMap };
    await Promise.all(
      (ids || []).map(async (fid) => {
        if (next[fid]) return;
        next[fid] = getCachedFileUrl(fid) || (await getFileUrl(fid).catch(() => ''));
      })
    );
    photoUrlMap = next;
  }

  async function detectShift() {
    if (!currentUser?.uid) return;
    try {
      const [schedMap, roster] = await Promise.all([
        getRoleShiftSchedules().catch(() => ({})),
        getRosterByDate(todayISO, 'asper').catch(() => null)
      ]);
      shiftsCfg = getShiftsForRole('asper', schedMap);
      scheduledShifts = getUserScheduledShifts(roster, currentUser.uid);
      if (scheduledShifts.length > 0 && !scheduledShifts.includes(shiftCode)) {
        shiftCode = scheduledShifts[0];
      }
    } catch {
      /* gunakan shift default */
    }
  }

  async function loadData() {
    if (!currentUser?.uid) return;
    loading = true;
    try {
      const [pl, latest, rep, tasks, monthReports] = await Promise.all([
        getAsperPlacement({ date: todayISO, shiftCode, asperUid: currentUser.uid }),
        getLatestAsperPlacement(currentUser.uid, todayISO).catch(() => null),
        getAsperReportById(getAsperReportDocId(todayISO, shiftCode, currentUser.uid)),
        getRoleTasks('asper').catch(() => []),
        queryAsperReports({
          uid: currentUser.uid,
          year: Number(todayISO.slice(0, 4)),
          month: Number(todayISO.slice(5, 7))
        }).catch(() => [])
      ]);
      placement = pl;
      latestPlacement = latest;
      report = rep;
      history = monthReports.slice(0, 10);
      noTasks = tasks.length === 0;
      items = buildAsperReportItems(tasks, rep?.items || []);
      coordinationNote = rep?.coordinationNote || '';
      handoverNote = rep?.handoverNote || '';
      photoFileIds = Array.isArray(rep?.photoFileIds) ? [...rep.photoFileIds] : [];
      await hydratePhotoUrls(photoFileIds);
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat data penempatan Asper.', 'error');
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    untrack(() => detectShift());
  });

  $effect(() => {
    void shiftCode;
    void currentUser?.uid;
    untrack(() => loadData());
  });

  async function handleSavePlacement({ unitIds, note }) {
    placementSaving = true;
    try {
      await proposeAsperPlacement(
        {
          date: todayISO,
          shiftCode,
          shiftLabel: activeShiftMeta.label,
          unitIds,
          allUnits: activeUnits,
          note
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'PROPOSE_ASPER_PLACEMENT',
          target: `${todayISO}__${shiftCode}`,
          detail: `Ajukan ${unitIds.length} ruangan`
        },
        currentUser
      ).catch(() => {});
      placementModalOpen = false;
      callbacks.onToast('Penempatan diajukan. Anda sudah bisa mengisi laporan harian.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengajukan penempatan.', 'error');
    } finally {
      placementSaving = false;
    }
  }

  async function handleCancelPlacement() {
    const ok = await confirmDialog({
      title: 'Batalkan Pengajuan?',
      text: 'Pengajuan penempatan hari ini akan dihapus.',
      confirmText: 'Ya, Batalkan'
    });
    if (!ok) return;
    try {
      await deleteAsperPlacement(placement.placementId);
      callbacks.onToast('Pengajuan dibatalkan.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal membatalkan pengajuan.', 'error');
    }
  }

  function toggleItem(it) {
    if (isLocked) return;
    it.checked = !it.checked;
    if (it.checked && it.actualQty === 0) it.actualQty = it.plannedQty;
  }

  function fillActualEqualsPlanned() {
    if (isLocked) return;
    for (const it of items) if (it.checked) it.actualQty = it.plannedQty;
  }

  function selectAllRoutine() {
    if (isLocked) return;
    for (const it of items) {
      if (it.category === 'Rutin') {
        it.checked = true;
        if (it.actualQty === 0) it.actualQty = it.plannedQty;
      }
    }
  }

  async function handlePhotoUpload(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file || photoFileIds.length >= 3) return;
    uploading = true;
    try {
      const uploaded = await uploadFile(
        file,
        {
          module: 'asper_report',
          unitId: placement?.unitIds?.[0] || 'asper',
          date: todayISO,
          entityId: getAsperReportDocId(todayISO, shiftCode, currentUser.uid)
        },
        currentUser
      );
      photoUrlMap = { ...photoUrlMap, [uploaded.fileId]: uploaded.url };
      photoFileIds = [...photoFileIds, uploaded.fileId].slice(0, 3);
      callbacks.onToast('Foto bukti berhasil diunggah.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
    } finally {
      uploading = false;
    }
  }

  async function removePhoto(fid) {
    photoFileIds = photoFileIds.filter((id) => id !== fid);
    await deleteFileRecord(fid).catch(() => {});
  }

  async function handleSave(status) {
    if (!placement) return;
    if (status === 'submitted') {
      const ok = await confirmDialog({
        title: 'Kirim Laporan Harian?',
        text: 'Laporan akan dikirim ke Supervisor / Ka.Ru / Manajemen untuk diverifikasi.',
        confirmText: 'Ya, Kirim'
      });
      if (!ok) return;
    }
    saving = true;
    try {
      const saved = await saveAsperReport(
        {
          date: todayISO,
          shiftCode,
          shiftLabel: activeShiftMeta.label,
          placement: $state.snapshot(placement),
          items: $state.snapshot(items),
          coordinationNote,
          handoverNote,
          photoFileIds: $state.snapshot(photoFileIds),
          status
        },
        currentUser
      );
      await attachFilesToEntity(saved.photoFileIds, saved.reportId).catch(() => {});
      await recordAuditLog(
        {
          action: status === 'submitted' ? 'SUBMIT_ASPER_REPORT' : 'SAVE_ASPER_REPORT_DRAFT',
          target: saved.reportId,
          detail: `Capaian ${saved.summary.achievementPct}%`
        },
        currentUser
      ).catch(() => {});
      callbacks.onToast(
        status === 'submitted' ? 'Laporan harian berhasil dikirim.' : 'Draft laporan tersimpan.',
        'success'
      );
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan laporan.', 'error');
    } finally {
      saving = false;
    }
  }
</script>

<div class="space-y-4">
  <div class="card p-4 space-y-3">
    <div>
      <h2 class="text-base sm:text-lg font-bold text-slate-900">Penempatan &amp; Laporan Harian Asper</h2>
      <p class="text-xs text-slate-500">{formatDateID(todayISO)}</p>
    </div>
    <div>
      <label for="asper-shift-select" class="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
      <select id="asper-shift-select" bind:value={shiftCode} class="input-field sm:max-w-xs">
        {#each shiftsCfg as s (s.code)}
          <option value={s.code}>
            {scheduledShifts.includes(s.code) ? '★ ' : ''}{s.label}
          </option>
        {/each}
      </select>
    </div>
  </div>

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">Memuat data...</div>
  {:else}
    <!-- Langkah 1: Penempatan -->
    <div class="card p-4 space-y-3">
      <div class="flex items-start justify-between gap-2">
        <h3 class="text-sm font-bold text-slate-900">1. Penempatan Hari Ini</h3>
        {#if placementMeta}
          <span class="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {placementMeta.badgeClass}">
            {placementMeta.label}
          </span>
        {/if}
      </div>

      {#if !placement}
        <div class="rounded-xl border border-dashed border-sky-300 bg-sky-50 p-4 text-sm text-sky-900">
          Belum ada penempatan untuk shift ini. Ajukan ruangan tempat Anda bertugas, lalu isi laporan harian.
        </div>
        <button
          type="button"
          onclick={() => (placementModalOpen = true)}
          class="w-full sm:w-auto rounded-lg bg-sky-700 hover:bg-sky-800 text-white px-4 py-3 text-sm font-semibold touch-manipulation"
        >
          Ajukan Penempatan Saya Hari Ini
        </button>
      {:else}
        <div class="flex flex-wrap gap-1.5">
          {#each placement.units || [] as u (u.unitId)}
            <span class="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800">
              {u.unitName}
              {#if u.addedBy === 'asper' && (placement.baseAssignedUnitIds || []).length > 0}
                <span class="text-[10px] text-amber-700">(Tambahan)</span>
              {/if}
            </span>
          {/each}
        </div>
        {#if placement.note}
          <p class="text-xs text-slate-600">Catatan: {placement.note}</p>
        {/if}
        {#if placement.status === 'proposed'}
          <p class="text-xs text-amber-700">
            Menunggu persetujuan. Anda tetap dapat mengisi laporan harian di bawah.
          </p>
        {/if}
        {#if placement.status === 'rejected'}
          <div class="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
            Ditolak: {placement.reviewNote || '-'}
          </div>
        {/if}
        {#if placement.status !== 'approved'}
          <div class="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onclick={() => (placementModalOpen = true)}
              class="w-full sm:w-auto rounded-lg border border-sky-600 text-sky-800 hover:bg-sky-50 px-4 py-2.5 text-sm font-semibold touch-manipulation"
            >
              {placement.status === 'assigned'
                ? 'Tambah Ruangan (Backup)'
                : placement.status === 'rejected'
                  ? 'Ajukan Ulang'
                  : 'Ubah Pilihan Ruangan'}
            </button>
            {#if canCancelPlacement}
              <button
                type="button"
                onclick={handleCancelPlacement}
                class="w-full sm:w-auto rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 px-4 py-2.5 text-sm font-semibold touch-manipulation"
              >
                Batalkan Pengajuan
              </button>
            {/if}
          </div>
        {/if}
      {/if}
    </div>

    <!-- Langkah 2: Laporan -->
    <div class="card p-4 space-y-4">
      <div class="flex items-start justify-between gap-2">
        <h3 class="text-sm font-bold text-slate-900">2. Laporan Harian Penempatan</h3>
        {#if reportMeta}
          <span class="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {reportMeta.badgeClass}">
            {reportMeta.label}
          </span>
        {/if}
      </div>

      {#if !placement || (placement.unitIds || []).length === 0}
        <div class="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-500">
          Laporan dapat diisi setelah penempatan dibuat.
        </div>
      {:else}
        {#if report?.status === 'revision'}
          <div class="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
            <span class="font-semibold">Catatan revisi ({report.verification?.verifiedByName || '-'}):</span>
            {report.verification?.note || '-'}
          </div>
        {/if}
        {#if isLocked}
          <div class="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
            Laporan disetujui oleh {report.verification?.verifiedByName || '-'} dan terkunci.
          </div>
        {/if}

        {#if noTasks}
          <div class="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
            Master uraian tugas Asper masih kosong. Minta Admin mengisi menu Master Users → Uraian Tugas.
          </div>
        {:else}
          <div class="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onclick={selectAllRoutine}
              disabled={isLocked}
              class="w-full sm:w-auto rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 px-3 py-2.5 text-xs font-semibold text-slate-700 touch-manipulation"
            >
              Pilih Semua Rutin
            </button>
            <button
              type="button"
              onclick={fillActualEqualsPlanned}
              disabled={isLocked}
              class="w-full sm:w-auto rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 px-3 py-2.5 text-xs font-semibold text-slate-700 touch-manipulation"
            >
              ✓ Samakan Realisasi = Target
            </button>
          </div>

          <div class="space-y-2">
            {#each items as it (it.taskId)}
              <div
                class="rounded-xl border p-3 space-y-2 {it.checked
                  ? 'border-sky-300 bg-sky-50/50'
                  : 'border-slate-200 bg-white'}"
              >
                <label class="flex items-start gap-3 cursor-pointer touch-manipulation">
                  <input
                    type="checkbox"
                    checked={it.checked}
                    disabled={isLocked}
                    onchange={() => toggleItem(it)}
                    class="w-5 h-5 mt-0.5 rounded border-slate-300 text-sky-700 shrink-0"
                  />
                  <span class="min-w-0 flex-1 text-sm font-semibold text-slate-800">
                    {it.title}
                    <span class="ml-1 text-[10px] font-medium text-slate-400">{it.category}</span>
                  </span>
                </label>
                {#if it.checked}
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-8">
                    <div>
                      <div class="text-[11px] font-semibold text-slate-500 mb-1">Target</div>
                      <QtyStepper
                        bind:value={it.plannedQty}
                        unitLabel={it.unitLabel}
                        disabled={isLocked}
                        ariaLabel="Target {it.title}"
                      />
                    </div>
                    <div>
                      <div class="text-[11px] font-semibold text-slate-500 mb-1">Realisasi</div>
                      <QtyStepper
                        bind:value={it.actualQty}
                        unitLabel={it.unitLabel}
                        disabled={isLocked}
                        ariaLabel="Realisasi {it.title}"
                      />
                    </div>
                  </div>
                {/if}
              </div>
            {/each}
          </div>

          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
            <span>Kegiatan: <b>{summary.totalTasks}</b></span>
            <span>Target: <b>{summary.totalPlannedQty}</b></span>
            <span>Realisasi: <b>{summary.totalActualQty}</b></span>
            <span>Capaian: <b>{summary.achievementPct}%</b></span>
          </div>
        {/if}

        <div>
          <label for="asper-coord-note" class="block text-xs font-semibold text-slate-700 mb-1">
            Catatan Koordinasi Perawat
          </label>
          <input
            id="asper-coord-note"
            type="text"
            maxlength="400"
            bind:value={coordinationNote}
            disabled={isLocked}
            placeholder="Contoh: Serah terima pasien bed 1–6 lancar"
            class="input-field"
          />
        </div>
        <div>
          <label for="asper-handover-note" class="block text-xs font-semibold text-slate-700 mb-1">
            Catatan Handover / Kendala
          </label>
          <textarea
            id="asper-handover-note"
            rows="3"
            maxlength="600"
            bind:value={handoverNote}
            disabled={isLocked}
            placeholder="Tanpa identitas pasien (nama / No. RM)."
            class="input-field"
          ></textarea>
        </div>

        <div class="space-y-2">
          <div class="text-xs font-semibold text-slate-700">Foto Bukti (opsional, maks. 3)</div>
          <div class="flex flex-wrap gap-2">
            {#each photoFileIds as fid (fid)}
              <div class="relative w-20 h-20 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                {#if photoUrlMap[fid]}
                  <img src={photoUrlMap[fid]} alt="Foto bukti" class="w-full h-full object-cover" />
                {/if}
                {#if !isLocked}
                  <button
                    type="button"
                    onclick={() => removePhoto(fid)}
                    aria-label="Hapus foto"
                    class="absolute top-0.5 right-0.5 w-6 h-6 rounded-full bg-rose-600 text-white text-xs font-bold touch-manipulation"
                  >
                    ×
                  </button>
                {/if}
              </div>
            {/each}
            {#if !isLocked && photoFileIds.length < 3}
              <label
                class="w-20 h-20 rounded-lg border-2 border-dashed border-slate-300 flex items-center justify-center text-[11px] font-semibold text-slate-500 text-center cursor-pointer touch-manipulation"
              >
                {uploading ? 'Mengunggah...' : '+ Foto'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  class="hidden"
                  disabled={uploading}
                  onchange={handlePhotoUpload}
                />
              </label>
            {/if}
          </div>
        </div>

        {#if !isLocked}
          <div class="flex flex-col sm:flex-row sm:justify-end gap-2 pt-1">
            <button
              type="button"
              onclick={() => handleSave('draft')}
              disabled={saving}
              class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 px-5 py-3 text-sm font-semibold text-slate-700 touch-manipulation"
            >
              Simpan Draft
            </button>
            <button
              type="button"
              onclick={() => handleSave('submitted')}
              disabled={saving}
              class="w-full sm:w-auto rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-60 px-5 py-3 text-sm font-semibold text-white touch-manipulation"
            >
              {saving ? 'Menyimpan...' : report?.status === 'revision' ? 'Kirim Ulang Laporan' : 'Kirim Laporan'}
            </button>
          </div>
        {/if}
      {/if}
    </div>

    <!-- Riwayat -->
    <div class="card p-4 space-y-2">
      <h3 class="text-sm font-bold text-slate-900">Riwayat Laporan Bulan Ini</h3>
      {#if history.length === 0}
        <p class="text-xs text-slate-400">Belum ada laporan bulan ini.</p>
      {:else}
        {#each history as r (r.reportId)}
          <div class="rounded-xl border border-slate-200 p-3 flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="text-sm font-semibold text-slate-800">
                {formatDateID(r.date)} • {r.shiftLabel || r.shiftCode}
              </div>
              <div class="text-xs text-slate-500 truncate">
                {(r.units || []).map((u) => u.unitName).join(', ')} • Capaian {r.summary?.achievementPct ?? 0}%
              </div>
            </div>
            <span class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold {getAsperReportStatusMeta(r.status).badgeClass}">
              {getAsperReportStatusMeta(r.status).label}
            </span>
          </div>
        {/each}
      {/if}
    </div>
  {/if}
</div>

<CleanerPlacementPickerModal
  bind:open={placementModalOpen}
  title={placement?.status === 'assigned' ? 'Tambah Ruangan Penempatan' : 'Ajukan Penempatan Saya Hari Ini'}
  subtitle={`${formatDateID(todayISO)} • ${activeShiftMeta.label}`}
  units={activeUnits}
  initialSelectedIds={placement?.unitIds || []}
  lockedUnitIds={placement?.baseAssignedUnitIds || []}
  initialNote={placement?.note || ''}
  notePlaceholder="Contoh: Membantu rawat inap Lt.4 karena rekan izin..."
  confirmLabel="Ajukan Penempatan"
  showUseLastButton={!placement && lastUnitIds.length > 0}
  {lastUnitIds}
  saving={placementSaving}
  onSave={handleSavePlacement}
/>
