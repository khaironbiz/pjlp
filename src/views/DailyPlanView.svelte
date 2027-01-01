<script>
  import QtyStepper from '../components/ui/QtyStepper.svelte';
  import { recordAuditLog } from '../services/adminService.js';
  import {
    computePlanMetrics,
    getRoleExtraFields,
    getUserRecentActivityPlans,
    saveDailyActivityPlan
  } from '../services/activityService.js';
  import {
    attachFilesToEntity,
    deleteFileRecord,
    getCachedFileUrl,
    getFileUrl,
    uploadFile
  } from '../services/fileService.js';
  import { formatDateID } from '../utils/format.js';

  let {
    currentUser,
    roleId,
    roleLabel,
    dateISO,
    confirmedShifts = [],
    roleTasks = [],
    existingPlansByShift = {},
    onPlanSaved = () => {},
    onToast = () => {}
  } = $props();

  let activeTasks = $derived(
    (Array.isArray(roleTasks) ? roleTasks : []).filter((t) => t.active !== false)
  );
  let roleExtraDefs = $derived(getRoleExtraFields(roleId));

  let plansMap = $state({});
  let selectedShiftCode = $state('');
  let activeMode = $state('plan'); // 'plan' | 'realization'
  let showHistory = $state(false);
  let recentHistory = $state(null);
  let loadingHistory = $state(false);

  // Per-shift draft states
  let planRows = $state([]);
  let planNote = $state('');
  let realizationNote = $state('');
  let roleExtras = $state({});
  let photoState = $state({ fileId: '', url: '', base64: '', name: '' });
  let savingPlan = $state(false);
  let savingReal = $state(false);
  let uploadingPhoto = $state(false);

  function getInitialModeForShift(plan) {
    if (!plan) return 'plan';
    if (['draft_realization', 'submitted', 'approved', 'revision'].includes(plan.status)) {
      return 'realization';
    }
    return 'plan';
  }

  $effect(() => {
    plansMap = { ...(existingPlansByShift || {}) };
  });

  $effect(() => {
    if (!Array.isArray(confirmedShifts) || confirmedShifts.length === 0) return;
    if (!selectedShiftCode || !confirmedShifts.some((s) => s.code === selectedShiftCode)) {
      selectedShiftCode = confirmedShifts[0].code;
    }
  });

  let activeShift = $derived(
    confirmedShifts.find((s) => s.code === selectedShiftCode) || confirmedShifts[0] || null
  );
  let existingPlan = $derived(activeShift ? plansMap[activeShift.code] || null : null);
  let isApproved = $derived(existingPlan?.status === 'approved');
  let isRevision = $derived(existingPlan?.status === 'revision');

  // Hydrate form state whenever shift, existingPlan, or activeTasks changes
  $effect(() => {
    const plan = existingPlan;
    const tasks = activeTasks;
    const savedById = Object.fromEntries((plan?.items || []).map((it) => [it.taskId, it]));

    planRows = tasks.map((t) => {
      const saved = savedById[t.taskId];
      return {
        ...t,
        checked: Boolean(saved?.checked),
        plannedQty: saved?.plannedQty || t.defaultQty || 1,
        actualQty: saved?.actualQty !== undefined ? Number(saved.actualQty) : 0
      };
    });
    planNote = plan?.note || '';
    realizationNote = plan?.realizationNote || '';
    roleExtras = { ...(plan?.roleExtras || {}) };
    activeMode = getInitialModeForShift(plan);

    const existingFileId = plan?.photoFileId || '';
    const cachedUrl = existingFileId ? getCachedFileUrl(existingFileId) : '';
    photoState = {
      fileId: existingFileId,
      url: cachedUrl || plan?.photoBase64 || '',
      base64: existingFileId ? '' : plan?.photoBase64 || '',
      name: plan?.photoName || ''
    };
    if (existingFileId && !cachedUrl) {
      getFileUrl(existingFileId)
        .then((resolvedUrl) => {
          if (resolvedUrl && photoState.fileId === existingFileId) {
            photoState = { ...photoState, url: resolvedUrl };
          }
        })
        .catch(() => {});
    }
  });

  let plannedRows = $derived(planRows.filter((r) => r.checked));
  let selectedCount = $derived(plannedRows.length);
  let totalPlannedQty = $derived(
    plannedRows.reduce((sum, r) => sum + (Number(r.plannedQty) || 0), 0)
  );
  let totalActualQty = $derived(
    plannedRows.reduce((sum, r) => sum + (Number(r.actualQty) || 0), 0)
  );
  let achievementPct = $derived(
    totalPlannedQty > 0 ? Math.min(200, Math.round((totalActualQty / totalPlannedQty) * 100)) : 0
  );
  let savedTimeStr = $derived(
    existingPlan?.updatedAt
      ? new Date(existingPlan.updatedAt).toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit'
        })
      : ''
  );

  function statusBadgeMeta(status) {
    switch (status) {
      case 'approved':
        return { label: '✓ Disetujui', cls: 'badge-green text-[11px]' };
      case 'revision':
        return { label: '⚠ Perlu Revisi', cls: 'badge-red text-[11px]' };
      case 'submitted':
        return {
          label: 'Terkirim • Menunggu Verifikasi',
          cls: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold'
        };
      case 'draft_realization':
        return { label: 'Draft Realisasi', cls: 'badge-yellow text-[11px]' };
      case 'planned':
        return { label: 'Perencanaan Tersimpan • Belum Realisasi', cls: 'badge-yellow text-[11px]' };
      default:
        return { label: 'Belum Disimpan', cls: 'badge-slate text-[11px]' };
    }
  }

  async function toggleHistory() {
    showHistory = !showHistory;
    if (showHistory && !recentHistory && currentUser?.uid) {
      loadingHistory = true;
      try {
        recentHistory = await getUserRecentActivityPlans(currentUser.uid, 10);
      } catch {
        recentHistory = [];
      } finally {
        loadingHistory = false;
      }
    }
  }

  function selectAllRoutine() {
    planRows = planRows.map((r) => (r.category === 'Rutin' ? { ...r, checked: true } : r));
  }

  function clearAllPlan() {
    planRows = planRows.map((r) => ({ ...r, checked: false }));
  }

  function matchTargetRealization() {
    planRows = planRows.map((r) => (r.checked ? { ...r, actualQty: r.plannedQty } : r));
    onToast('Realisasi disamakan dengan target.', 'success');
  }

  async function handleSavePlan(e) {
    e.preventDefault();
    if (!activeShift) return;
    const items = planRows
      .filter((r) => r.checked)
      .map((r) => ({
        taskId: r.taskId,
        title: r.title,
        unitLabel: r.unitLabel,
        category: r.category,
        plannedQty: Math.max(1, parseInt(r.plannedQty, 10) || r.defaultQty || 1),
        actualQty: Math.max(0, parseInt(r.actualQty, 10) || 0),
        checked: true
      }));

    if (items.length === 0) {
      onToast('Centang minimal 1 kegiatan untuk disimpan.', 'warning');
      return;
    }

    savingPlan = true;
    try {
      const saved = await saveDailyActivityPlan(
        {
          date: dateISO,
          roleId,
          shiftCode: activeShift.code,
          shiftLabel: activeShift.label,
          shiftStart: activeShift.start,
          shiftEnd: activeShift.end,
          items,
          note: planNote,
          realizationNote: existingPlan?.realizationNote || '',
          roleExtras: existingPlan?.roleExtras || {},
          photoFileId: existingPlan?.photoFileId || '',
          photoBase64: existingPlan?.photoBase64 || '',
          photoName: existingPlan?.photoName || '',
          status: existingPlan?.status === 'draft_realization' ? 'draft_realization' : 'planned'
        },
        currentUser
      );
      plansMap = { ...plansMap, [activeShift.code]: saved };
      recentHistory = null;
      await recordAuditLog(
        {
          action: 'SAVE_DAILY_ACTIVITY_PLAN',
          target: `${roleId}:${dateISO}:${activeShift.code}`,
          detail: `${saved.totalTasks} kegiatan (target Qty: ${saved.totalPlannedQty})`
        },
        currentUser
      );
      onToast(`Perencanaan kegiatan shift ${activeShift.label} berhasil disimpan.`, 'success');
      onPlanSaved(saved);
    } catch (err) {
      onToast(err?.message || 'Gagal menyimpan perencanaan kegiatan.', 'error');
    } finally {
      savingPlan = false;
    }
  }

  async function handlePhotoUpload(e) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    const prevFileId = photoState.fileId;
    uploadingPhoto = true;
    try {
      const uploaded = await uploadFile(
        file,
        {
          module: 'daily_activity_plan',
          date: dateISO,
          unitId: roleId,
          entityId: existingPlan?.planId || null
        },
        currentUser
      );
      if (prevFileId && prevFileId !== uploaded.fileId) {
        deleteFileRecord(prevFileId).catch(() => {});
      }
      photoState = {
        fileId: uploaded.fileId,
        url: uploaded.url,
        base64: '',
        name: String(file.name || 'bukti.jpg').slice(0, 120)
      };
      onToast('Foto bukti berhasil diunggah.', 'success');
    } catch (err) {
      onToast(err?.message || 'Gagal mengunggah foto bukti.', 'error');
    } finally {
      uploadingPhoto = false;
    }
  }

  function removePhoto() {
    if (photoState.fileId) {
      deleteFileRecord(photoState.fileId).catch(() => {});
    }
    photoState = { fileId: '', url: '', base64: '', name: '' };
  }

  async function persistRealization(targetStatus) {
    if (!activeShift) return;
    savingReal = true;
    try {
      const items = plannedRows.map((r) => ({
        taskId: r.taskId,
        title: r.title,
        unitLabel: r.unitLabel,
        category: r.category,
        plannedQty: r.plannedQty,
        actualQty: Math.max(0, parseInt(r.actualQty, 10) || 0),
        checked: true
      }));

      const saved = await saveDailyActivityPlan(
        {
          date: dateISO,
          roleId,
          shiftCode: activeShift.code,
          shiftLabel: activeShift.label,
          shiftStart: activeShift.start,
          shiftEnd: activeShift.end,
          items,
          note: existingPlan?.note || '',
          realizationNote,
          roleExtras,
          photoFileId: photoState.fileId || '',
          photoBase64: photoState.fileId ? '' : photoState.base64 || '',
          photoName: photoState.name || '',
          status: targetStatus
        },
        currentUser
      );
      if (saved.photoFileId) {
        attachFilesToEntity([saved.photoFileId], saved.planId).catch(() => {});
      }
      plansMap = { ...plansMap, [activeShift.code]: saved };
      recentHistory = null;
      await recordAuditLog(
        {
          action:
            targetStatus === 'submitted'
              ? 'SUBMIT_DAILY_ACTIVITY_REPORT'
              : 'SAVE_DAILY_ACTIVITY_DRAFT',
          target: `${roleId}:${dateISO}:${activeShift.code}`,
          detail: `Realisasi ${saved.totalActualQty}/${saved.totalPlannedQty} (${saved.achievementPct}%)`
        },
        currentUser
      );
      onToast(
        targetStatus === 'submitted'
          ? `Laporan akhir shift ${activeShift.label} berhasil dikirim (Capaian ${saved.achievementPct}%).`
          : `Draft realisasi shift ${activeShift.label} berhasil disimpan.`,
        'success'
      );
      onPlanSaved(saved);
    } catch (err) {
      onToast(err?.message || 'Gagal menyimpan realisasi kegiatan.', 'error');
    } finally {
      savingReal = false;
    }
  }
</script>

{#if Array.isArray(confirmedShifts) && confirmedShifts.length > 0 && activeShift}
  <div
    class="card p-3.5 sm:p-4 border-2 {isApproved
      ? 'border-teal-500 bg-teal-50/20'
      : isRevision
        ? 'border-rose-400 bg-rose-50/20'
        : 'border-emerald-500 bg-emerald-50/30'} space-y-3 no-print"
  >
    <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-emerald-200 pb-2.5">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="badge-green">✓ Hadir Terkonfirmasi</span>
          <span class={statusBadgeMeta(existingPlan?.status).cls}>
            {statusBadgeMeta(existingPlan?.status).label}
          </span>
          {#if savedTimeStr}
            <span class="text-[11px] text-slate-500">Update {savedTimeStr}</span>
          {/if}
        </div>
        <h3 class="text-sm sm:text-base font-bold text-slate-800 mt-1">
          Laporan Kegiatan Harian ({roleLabel}) — {formatDateID(dateISO)}
        </h3>
        <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">
          Shift <strong>{activeShift.label} ({activeShift.start}–{activeShift.end})</strong>.
          Isi <strong>Perencanaan</strong> di awal shift, lalu lengkapi <strong>Realisasi &amp; Kirim Laporan</strong> di akhir shift.
        </p>
      </div>
      {#if confirmedShifts.length > 1}
        <select
          bind:value={selectedShiftCode}
          class="input-field w-full sm:w-52 py-2 text-base sm:text-xs font-semibold shrink-0"
        >
          {#each confirmedShifts as s (s.code)}
            <option value={s.code}>{s.label} ({s.start}–{s.end})</option>
          {/each}
        </select>
      {/if}
    </div>

    {#if isRevision}
      <div class="rounded-xl bg-rose-50 border border-rose-300 p-3 text-xs text-rose-800">
        <strong>Perlu Revisi dari {existingPlan.verifiedByName || 'Verifikator'}:</strong>
        {existingPlan.verificationNote || 'Mohon periksa kembali realisasi kegiatan dan kirim ulang.'}
      </div>
    {/if}

    {#if isApproved}
      <div class="rounded-xl bg-teal-50 border border-teal-200 p-3 text-xs text-teal-900">
        <strong>Laporan telah disetujui</strong> oleh <strong>{existingPlan.verifiedByName || 'Atasan'}</strong>
        {#if existingPlan.verifiedAt}
          pada {new Date(existingPlan.verifiedAt).toLocaleString('id-ID')}
        {/if}.
        {#if existingPlan.verificationNote}
          <div class="mt-0.5 text-teal-800">Catatan: {existingPlan.verificationNote}</div>
        {/if}
      </div>
    {/if}

    {#if existingPlan?.status === 'planned' && activeMode === 'plan'}
      <div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
        <span>Perencanaan sudah tersimpan. Jangan lupa isi <strong>Realisasi Akhir Shift</strong> sebelum pulang.</span>
        <button
          type="button"
          onclick={() => (activeMode = 'realization')}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs shrink-0"
        >
          Isi Realisasi Sekarang →
        </button>
      </div>
    {/if}

    <!-- Mode Switcher -->
    <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
      <button
        type="button"
        onclick={() => (activeMode = 'plan')}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3 text-xs rounded-lg font-semibold {activeMode === 'plan'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        1. Perencanaan ({selectedCount})
      </button>
      <button
        type="button"
        onclick={() => (activeMode = 'realization')}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3 text-xs rounded-lg font-semibold {activeMode === 'realization'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        2. Realisasi &amp; Laporan Akhir Shift {existingPlan ? `(${achievementPct}%)` : ''}
      </button>
      <button
        type="button"
        onclick={toggleHistory}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3 text-xs rounded-lg font-semibold btn-secondary ml-auto"
      >
        {showHistory ? 'Tutup Riwayat Saya' : 'Riwayat Laporan Saya'}
      </button>
    </div>

    <!-- Riwayat Pribadi -->
    {#if showHistory}
      {#if loadingHistory}
        <div class="text-xs text-slate-500 py-3 text-center">Memuat riwayat laporan saya...</div>
      {:else if !recentHistory || recentHistory.length === 0}
        <div class="text-xs text-slate-500 py-3 text-center">Belum ada riwayat laporan kegiatan.</div>
      {:else}
        <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {#each recentHistory as p (p.planId)}
            <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
              <div class="min-w-0">
                <div class="font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                  <span>{formatDateID(p.date)}</span>
                  <span class="badge-slate">{p.shiftLabel || p.shiftCode}</span>
                  <span class={statusBadgeMeta(p.status).cls}>{statusBadgeMeta(p.status).label}</span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  {computePlanMetrics(p).totalTasks} kegiatan • Target: <strong>{computePlanMetrics(p).totalPlannedQty}</strong>
                  {#if computePlanMetrics(p).hasRealization}
                    • Realisasi: <strong>{computePlanMetrics(p).totalActualQty}</strong> (<strong class="text-teal-700">{computePlanMetrics(p).achievementPct}%</strong>)
                  {/if}
                  {#if p.verifiedByName} • Verifikator: {p.verifiedByName}{/if}
                </div>
                {#if p.status === 'revision' && p.verificationNote}
                  <div class="text-[11px] text-rose-700 mt-0.5">Catatan Revisi: {p.verificationNote}</div>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}

    <!-- Body Form -->
    {#if activeTasks.length === 0}
      <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed">
        Belum ada master <strong>Uraian Tugas</strong> untuk role <strong>{roleLabel}</strong>.
        Silakan minta Admin untuk menambahkan Uraian Tugas pada menu <em>Master Users → Uraian Tugas</em>.
      </div>
    {:else if activeMode === 'plan'}
      <form class="space-y-3" onsubmit={handleSavePlan}>
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="text-slate-700 bg-white/80 rounded-lg px-3 py-2 border border-emerald-200/70">
            Dipilih: <strong class="text-emerald-800">{selectedCount}</strong> kegiatan •
            Total target Qty: <strong class="text-emerald-800">{totalPlannedQty}</strong>
          </div>
          {#if !isApproved}
            <div class="grid grid-cols-2 sm:flex items-center gap-2">
              <button
                type="button"
                onclick={selectAllRoutine}
                class="btn-secondary touch-manipulation text-xs py-2 sm:py-1.5 px-3"
              >
                Pilih Semua Rutin
              </button>
              <button
                type="button"
                onclick={clearAllPlan}
                class="btn-secondary touch-manipulation text-xs py-2 sm:py-1.5 px-3"
              >
                Bersihkan
              </button>
            </div>
          {/if}
        </div>

        <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {#each planRows as t, idx (t.taskId)}
            <div
              class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 transition-colors {t.checked
                ? 'bg-emerald-50/50'
                : 'bg-white hover:bg-slate-50'}"
            >
              <label class="flex items-start gap-3 flex-1 min-w-0 cursor-pointer touch-manipulation">
                <input
                  type="checkbox"
                  bind:checked={t.checked}
                  disabled={isApproved}
                  class="mt-0.5 rounded text-emerald-600 w-5 h-5 shrink-0 touch-manipulation"
                />
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-medium text-slate-800 leading-snug">
                    <span class="text-slate-400 font-mono text-xs mr-1">{idx + 1}.</span>
                    {t.title}
                  </div>
                  <div class="mt-1 flex flex-wrap items-center gap-1.5">
                    <span class="{t.category === 'Rutin' ? 'badge-green' : 'badge-yellow'} text-[10px]">
                      {t.category}
                    </span>
                    <span class="text-[11px] text-slate-400">Satuan: {t.unitLabel}</span>
                  </div>
                </div>
              </label>

              <div class="flex items-center justify-between sm:justify-end gap-2 pl-8 sm:pl-0 shrink-0">
                <span class="text-xs font-semibold text-slate-500">Target:</span>
                <QtyStepper
                  bind:value={t.plannedQty}
                  min={1}
                  max={999}
                  unitLabel={t.unitLabel}
                  disabled={!t.checked || isApproved}
                  ariaLabel="Target {t.title}"
                />
              </div>
            </div>
          {/each}
        </div>

        <div>
          <label class="label-field" for="plan-note-input">Catatan Perencanaan (Opsional)</label>
          <input
            id="plan-note-input"
            type="text"
            bind:value={planNote}
            disabled={isApproved}
            class="input-field"
            placeholder="Contoh: Fokus pasien bed 1–6 / koordinasi perawat jaga..."
          />
        </div>

        {#if !isApproved}
          <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
            <button
              type="submit"
              disabled={savingPlan}
              class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold"
            >
              {savingPlan ? 'Menyimpan...' : existingPlan ? 'Perbarui Perencanaan' : 'Simpan Perencanaan'}
            </button>
          </div>
        {/if}
      </form>
    {:else if !existingPlan || plannedRows.length === 0}
      <div class="rounded-xl bg-white border border-slate-200 p-4 text-center space-y-2.5">
        <p class="text-xs sm:text-sm text-slate-600">
          Anda belum menyimpan <strong>Perencanaan Kegiatan</strong> untuk shift ini. Simpan perencanaan terlebih dahulu sebelum mengisi realisasi.
        </p>
        <button
          type="button"
          onclick={() => (activeMode = 'plan')}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 text-xs"
        >
          ← Isi Perencanaan Dulu
        </button>
      </div>
    {:else}
      <form
        class="space-y-3"
        onsubmit={(e) => {
          e.preventDefault();
          persistRealization('submitted');
        }}
      >
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="text-slate-700 bg-white/90 rounded-lg px-3 py-2 border border-teal-200 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Target: <strong class="text-slate-800">{totalPlannedQty}</strong></span>
            <span>Realisasi: <strong class="text-teal-800">{totalActualQty}</strong></span>
            <span>Capaian: <strong class="text-teal-700">{achievementPct}%</strong></span>
          </div>
          {#if !isApproved}
            <button
              type="button"
              onclick={matchTargetRealization}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs font-semibold"
            >
              ✓ Samakan Realisasi = Target
            </button>
          {/if}
        </div>

        <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {#each plannedRows as t, idx (t.taskId)}
            <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium text-slate-800 leading-snug">
                  <span class="text-slate-400 font-mono text-xs mr-1">{idx + 1}.</span>
                  {t.title}
                </div>
                <div class="mt-0.5 text-[11px] text-slate-500">
                  Target: <strong>{t.plannedQty} {t.unitLabel}</strong>
                </div>
              </div>
              <div class="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                <span class="text-xs font-semibold text-teal-700">Realisasi:</span>
                <QtyStepper
                  bind:value={t.actualQty}
                  min={0}
                  max={999}
                  unitLabel={t.unitLabel}
                  disabled={isApproved}
                  ariaLabel="Realisasi {t.title}"
                />
              </div>
            </div>
          {/each}
        </div>

        {#if roleExtraDefs.length > 0}
          <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
            <div class="text-xs font-bold uppercase tracking-wide text-teal-800">
              Detail Khusus {roleLabel}
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {#each roleExtraDefs as f (f.key)}
                <div>
                  <label class="label-field" for="extra-{f.key}">{f.label}</label>
                  {#if f.type === 'select'}
                    <select
                      id="extra-{f.key}"
                      bind:value={roleExtras[f.key]}
                      disabled={isApproved}
                      class="input-field"
                    >
                      <option value="">-- Pilih --</option>
                      {#each f.options as opt (opt)}
                        <option value={opt}>{opt}</option>
                      {/each}
                    </select>
                  {:else}
                    <input
                      id="extra-{f.key}"
                      type="text"
                      bind:value={roleExtras[f.key]}
                      disabled={isApproved}
                      placeholder={f.placeholder || ''}
                      class="input-field"
                    />
                  {/if}
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="label-field" for="real-note-input">Catatan Realisasi / Kendala (Opsional)</label>
            <textarea
              id="real-note-input"
              rows="2"
              bind:value={realizationNote}
              disabled={isApproved}
              class="input-field"
              placeholder="Contoh: Semua target tercapai / kendala di lapangan..."
            ></textarea>
          </div>
          <div class="space-y-2">
            <label class="label-field" for="real-photo-input">Foto Bukti Kegiatan (Opsional)</label>
            {#if !isApproved}
              <input
                id="real-photo-input"
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploadingPhoto}
                onchange={handlePhotoUpload}
                class="block w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
              />
            {/if}
            {#if uploadingPhoto}
              <div class="text-xs text-teal-700">Mengunggah foto bukti...</div>
            {:else if photoState.url || photoState.base64 || photoState.fileId}
              <div class="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
                {#if photoState.url || photoState.base64}
                  <img
                    src={photoState.url || photoState.base64}
                    alt="Bukti kegiatan"
                    class="w-16 h-16 object-cover rounded border border-slate-200 shrink-0"
                  />
                {:else}
                  <div class="w-16 h-16 rounded border border-slate-200 bg-slate-100 flex items-center justify-center text-[10px] text-slate-400 shrink-0">
                    Memuat...
                  </div>
                {/if}
                <div class="min-w-0 flex-1 text-xs">
                  <div class="font-medium text-slate-700 truncate">{photoState.name || 'bukti.jpg'}</div>
                  {#if !isApproved}
                    <button
                      type="button"
                      onclick={removePhoto}
                      class="text-rose-600 font-semibold hover:underline mt-1 touch-manipulation"
                    >
                      Hapus Foto
                    </button>
                  {/if}
                </div>
              </div>
            {:else}
              <div class="text-[11px] text-slate-400">Belum ada foto bukti diunggah.</div>
            {/if}
          </div>
        </div>

        {#if !isApproved}
          <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={savingReal || uploadingPhoto}
              onclick={() => persistRealization('draft_realization')}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-4 text-sm font-semibold"
            >
              Simpan Draft
            </button>
            <button
              type="submit"
              disabled={savingReal || uploadingPhoto}
              class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold"
            >
              {savingReal ? 'Mengirim...' : 'Kirim Laporan Akhir Shift'}
            </button>
          </div>
        {/if}
      </form>
    {/if}
  </div>
{/if}
