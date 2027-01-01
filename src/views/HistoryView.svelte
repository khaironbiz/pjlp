<script>
  import Swal from 'sweetalert2';
  import Modal from '../components/ui/Modal.svelte';
  import {
    computePlanMetrics,
    getRoleExtraFields,
    queryDailyActivityPlans,
    verifyDailyActivityPlan
  } from '../services/activityService.js';
  import { recordAuditLog } from '../services/adminService.js';
  import { userHasAnyRole } from '../services/authService.js';
  import { getFileUrl } from '../services/fileService.js';
  import { ROSTER_ROLES } from '../services/roleService.js';
  import { confirmDialog } from '../utils/dialog.js';
  import { downloadDailyPlansCsv } from '../utils/exporters.js';
  import { MONTH_NAMES_ID, formatDateID } from '../utils/format.js';
  import CleanerHistoryView from './CleanerHistoryView.svelte';
  import ReportView from './ReportView.svelte';

  let { state: appState, callbacks } = $props();

  const now = new Date();
  const curYear = now.getFullYear();
  const yearOpts = [curYear - 1, curYear, curYear + 1];
  const roleLabelMap = Object.fromEntries(ROSTER_ROLES.map((r) => [r.roleId, r.label]));

  let activeSubTab = $state('shift_recap');
  $effect(() => {
    if (['shift_recap', 'pjlp_activities', 'cleaner_monitoring'].includes(appState.historySubTab)) {
      activeSubTab = appState.historySubTab;
    }
  });

  function selectSubTab(sub) {
    activeSubTab = sub;
    appState.historySubTab = sub;
  }

  let canVerify = $derived(userHasAnyRole(appState.currentUser, ['admin', 'karu', 'supervisor']));

  // State tab Kegiatan PJLP
  let pjlpYear = $state(curYear);
  let pjlpMonth = $state(now.getMonth() + 1);
  let pjlpRole = $state('ALL');
  let pjlpStatus = $state('ALL');
  let pjlpSearch = $state('');
  let pjlpPlans = $state([]);
  let pjlpLoading = $state(false);

  // Modal Detail Kegiatan PJLP
  let detailOpen = $state(false);
  let detailPlan = $state(null);
  let detailPhotoUrl = $state('');

  async function loadPjlpData() {
    pjlpLoading = true;
    try {
      pjlpPlans = await queryDailyActivityPlans({ year: pjlpYear, month: pjlpMonth });
    } catch {
      pjlpPlans = [];
    } finally {
      pjlpLoading = false;
    }
  }

  $effect(() => {
    if (activeSubTab !== 'pjlp_activities') return;
    void pjlpYear;
    void pjlpMonth;
    loadPjlpData();
  });

  let filteredPjlp = $derived.by(() => {
    const q = pjlpSearch.trim().toLowerCase();
    return pjlpPlans.filter((p) => {
      if (pjlpRole !== 'ALL' && p.roleId !== pjlpRole) return false;
      if (pjlpStatus !== 'ALL' && p.status !== pjlpStatus) return false;
      if (q) {
        const hay = `${p.userName || ''} ${p.roleId || ''} ${p.note || ''} ${p.realizationNote || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  let pjlpKpi = $derived.by(() => {
    const totalCount = filteredPjlp.length;
    const submittedCount = filteredPjlp.filter((p) => p.status === 'submitted').length;
    const approvedCount = filteredPjlp.filter((p) => p.status === 'approved').length;
    const withReal = filteredPjlp.map((p) => computePlanMetrics(p)).filter((m) => m.hasRealization);
    const avgPct =
      withReal.length > 0
        ? Math.round(withReal.reduce((s, m) => s + m.achievementPct, 0) / withReal.length)
        : 0;
    return { totalCount, submittedCount, approvedCount, avgPct };
  });

  function statusBadgeMeta(status) {
    switch (status) {
      case 'approved':
        return { label: '✓ Disetujui', cls: 'badge-green' };
      case 'revision':
        return { label: '⚠ Revisi', cls: 'badge-red' };
      case 'submitted':
        return {
          label: 'Menunggu Verifikasi',
          cls: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold'
        };
      case 'draft_realization':
        return { label: 'Draft Realisasi', cls: 'badge-yellow' };
      default:
        return { label: 'Perencanaan', cls: 'badge-slate' };
    }
  }

  async function openDetail(plan) {
    detailPlan = plan;
    detailPhotoUrl = '';
    detailOpen = true;
    if (plan.photoFileId) {
      detailPhotoUrl = await getFileUrl(plan.photoFileId).catch(() => '');
    } else if (plan.photoBase64) {
      detailPhotoUrl = plan.photoBase64;
    }
  }

  async function handleApprovePlan(plan) {
    const ok = await confirmDialog({
      title: 'Setujui Laporan Kegiatan?',
      text: `Setujui laporan ${plan.userName} (${formatDateID(plan.date)} — ${plan.shiftLabel || plan.shiftCode})?`,
      confirmText: 'Ya, Setujui',
      icon: 'question'
    });
    if (!ok) return;
    try {
      const patch = await verifyDailyActivityPlan(
        plan.planId,
        { status: 'approved', note: '' },
        appState.currentUser
      );
      pjlpPlans = pjlpPlans.map((item) =>
        item.planId === plan.planId ? { ...item, ...patch } : item
      );
      await recordAuditLog(
        { action: 'APPROVE_DAILY_ACTIVITY', target: plan.planId, detail: `${plan.userName} (${plan.date})` },
        appState.currentUser
      );
      callbacks.onToast(`Laporan ${plan.userName} disetujui.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyetujui laporan.', 'error');
    }
  }

  async function handleRevisionPlan(plan) {
    const res = await Swal.fire({
      title: 'Minta Revisi Laporan',
      input: 'textarea',
      inputLabel: `Catatan revisi untuk ${plan.userName}`,
      inputPlaceholder: 'Contoh: Mohon lengkapi realisasi Qty atau unggah foto bukti...',
      showCancelButton: true,
      confirmButtonText: 'Kirim Permintaan Revisi',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#e11d48',
      customClass: {
        popup: 'w-[94vw] max-w-md rounded-2xl',
        actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
        confirmButton: 'w-full sm:w-auto m-0 py-2.5 touch-manipulation',
        cancelButton: 'w-full sm:w-auto m-0 py-2.5 touch-manipulation'
      }
    });
    if (!res.isConfirmed) return;
    try {
      const patch = await verifyDailyActivityPlan(
        plan.planId,
        { status: 'revision', note: res.value || 'Mohon lengkapi realisasi kegiatan.' },
        appState.currentUser
      );
      pjlpPlans = pjlpPlans.map((item) =>
        item.planId === plan.planId ? { ...item, ...patch } : item
      );
      await recordAuditLog(
        { action: 'REVISION_DAILY_ACTIVITY', target: plan.planId, detail: `${plan.userName}: ${res.value || ''}` },
        appState.currentUser
      );
      callbacks.onToast(`Permintaan revisi dikirim ke ${plan.userName}.`, 'warning');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengirim permintaan revisi.', 'error');
    }
  }

  function handleExportCsv() {
    downloadDailyPlansCsv(
      filteredPjlp,
      `rekap-kegiatan-pjlp_${pjlpYear}-${String(pjlpMonth).padStart(2, '0')}.csv`
    );
    callbacks.onToast(`${filteredPjlp.length} baris rekap kegiatan PJLP diunduh (CSV).`, 'success');
  }
</script>

<div class="space-y-4">
  <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 no-print">
    <div class="card p-1.5 flex items-center gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap w-full sm:w-fit">
      <button
        type="button"
        onclick={() => selectSubTab('shift_recap')}
        class="whitespace-nowrap shrink-0 py-2.5 touch-manipulation text-xs {activeSubTab === 'shift_recap'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        Rekap Shift (Bulanan &amp; Tahunan)
      </button>
      <button
        type="button"
        onclick={() => selectSubTab('pjlp_activities')}
        class="whitespace-nowrap shrink-0 py-2.5 touch-manipulation text-xs {activeSubTab === 'pjlp_activities'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        Kegiatan PJLP
      </button>
      <button
        type="button"
        onclick={() => selectSubTab('cleaner_monitoring')}
        class="whitespace-nowrap shrink-0 py-2.5 touch-manipulation text-xs {activeSubTab === 'cleaner_monitoring'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        Laporan &amp; Kinerja Cleaner
      </button>
    </div>
  </div>

  {#if activeSubTab === 'shift_recap'}
    <ReportView state={appState} {callbacks} />
  {:else if activeSubTab === 'cleaner_monitoring'}
    <CleanerHistoryView state={appState} {callbacks} isPersonalOnly={false} initialSubTab="reports" />
  {:else}
    <div class="space-y-4">
      <div class="card p-4 space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div>
            <h2 class="text-sm sm:text-base font-bold text-slate-800">
              Rekap &amp; Verifikasi Laporan Kegiatan PJLP
            </h2>
            <p class="text-xs text-slate-500">
              Pantau target vs realisasi harian per role (Cleaner, Asper, Pramu Saji, Porter, Keamanan, Supervisor).
            </p>
          </div>
          <div class="flex flex-wrap gap-2 w-full sm:w-auto">
            <button
              type="button"
              onclick={handleExportCsv}
              class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs py-2.5 sm:py-1.5 px-3"
            >
              Unduh CSV
            </button>
            <button
              type="button"
              onclick={loadPjlpData}
              class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs py-2.5 sm:py-1.5 px-3"
            >
              Muat Ulang
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-12 gap-2">
          <select bind:value={pjlpMonth} class="input-field sm:col-span-2">
            {#each MONTH_NAMES_ID as mName, idx (mName)}
              <option value={idx + 1}>{mName}</option>
            {/each}
          </select>
          <select bind:value={pjlpYear} class="input-field sm:col-span-2">
            {#each yearOpts as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
          <select bind:value={pjlpRole} class="input-field sm:col-span-3">
            <option value="ALL">Semua Role</option>
            {#each ROSTER_ROLES as r (r.roleId)}
              <option value={r.roleId}>{r.label}</option>
            {/each}
          </select>
          <select bind:value={pjlpStatus} class="input-field sm:col-span-2">
            <option value="ALL">Semua Status</option>
            <option value="submitted">Menunggu Verifikasi</option>
            <option value="approved">Disetujui</option>
            <option value="revision">Perlu Revisi</option>
            <option value="draft_realization">Draft Realisasi</option>
            <option value="planned">Perencanaan</option>
          </select>
          <input
            type="search"
            bind:value={pjlpSearch}
            class="input-field col-span-2 sm:col-span-3"
            placeholder="Cari nama petugas..."
          />
        </div>
      </div>

      <!-- KPI Strip -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="card p-3">
          <div class="text-[11px] uppercase font-semibold text-slate-500">Total Laporan</div>
          <div class="text-xl font-extrabold text-slate-800 mt-0.5">{pjlpKpi.totalCount}</div>
        </div>
        <div class="card p-3">
          <div class="text-[11px] uppercase font-semibold text-slate-500">Menunggu Verifikasi</div>
          <div class="text-xl font-extrabold text-sky-700 mt-0.5">{pjlpKpi.submittedCount}</div>
        </div>
        <div class="card p-3">
          <div class="text-[11px] uppercase font-semibold text-slate-500">Disetujui</div>
          <div class="text-xl font-extrabold text-emerald-700 mt-0.5">{pjlpKpi.approvedCount}</div>
        </div>
        <div class="card p-3">
          <div class="text-[11px] uppercase font-semibold text-slate-500">Rata-rata Capaian</div>
          <div class="text-xl font-extrabold text-teal-700 mt-0.5">{pjlpKpi.avgPct}%</div>
        </div>
      </div>

      {#if pjlpLoading}
        <div class="card p-6 text-center text-sm text-slate-500">
          Memuat laporan kegiatan PJLP...
        </div>
      {:else if filteredPjlp.length === 0}
        <div class="card p-6 text-center text-sm text-slate-500">
          Belum ada laporan kegiatan PJLP untuk periode &amp; filter ini.
        </div>
      {:else}
        <!-- Mobile Cards -->
        <div class="md:hidden space-y-2.5">
          {#each filteredPjlp as p (p.planId)}
            <div class="card p-3.5 space-y-2 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-slate-800">
                  {formatDateID(p.date)} • {p.shiftLabel || p.shiftCode}
                </span>
                <span class={statusBadgeMeta(p.status).cls}>{statusBadgeMeta(p.status).label}</span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-semibold text-slate-800">{p.userName || '-'}</span>
                <span class="badge-slate">{roleLabelMap[p.roleId] || String(p.roleId || '').toUpperCase()}</span>
                {#if p.photoFileId || p.photoBase64}
                  <span class="badge-green text-[10px]">📷 Foto</span>
                {/if}
              </div>
              <div class="text-slate-600">
                {computePlanMetrics(p).totalTasks} kegiatan • Target: <strong>{computePlanMetrics(p).totalPlannedQty}</strong> • Realisasi: <strong>{computePlanMetrics(p).totalActualQty}</strong>
                (<strong class="text-teal-700">{computePlanMetrics(p).achievementPct}%</strong>)
              </div>
              {#if p.verifiedByName}
                <div class="text-[11px] text-slate-500">Verifikator: {p.verifiedByName}</div>
              {/if}
              <div class="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onclick={() => openDetail(p)}
                  class="btn-secondary touch-manipulation flex-1 py-2 text-xs"
                >
                  Detail
                </button>
                {#if canVerify && p.status !== 'approved'}
                  <button
                    type="button"
                    onclick={() => handleApprovePlan(p)}
                    class="btn-primary touch-manipulation flex-1 py-2 text-xs"
                  >
                    Setujui
                  </button>
                  <button
                    type="button"
                    onclick={() => handleRevisionPlan(p)}
                    class="btn-danger touch-manipulation flex-1 py-2 text-xs"
                  >
                    Revisi
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        </div>

        <!-- Desktop Table -->
        <div class="hidden md:block card p-3 overflow-x-auto">
          <table class="w-full text-xs">
            <thead>
              <tr class="border-b border-slate-200 uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Tanggal &amp; Shift</th>
                <th class="py-2 px-2 text-left">Petugas &amp; Role</th>
                <th class="py-2 px-2 text-center">Target / Realisasi</th>
                <th class="py-2 px-2 text-center">Capaian</th>
                <th class="py-2 px-2 text-center">Status</th>
                <th class="py-2 px-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {#each filteredPjlp as p (p.planId)}
                <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                  <td class="py-2.5 px-2 whitespace-nowrap">
                    <div class="font-semibold text-slate-800">{formatDateID(p.date)}</div>
                    <div class="text-[11px] text-slate-500">{p.shiftLabel || p.shiftCode}</div>
                  </td>
                  <td class="py-2.5 px-2">
                    <div class="font-semibold text-slate-800">{p.userName || '-'}</div>
                    <div class="flex items-center gap-1 mt-0.5">
                      <span class="badge-slate text-[10px]">
                        {roleLabelMap[p.roleId] || String(p.roleId || '').toUpperCase()}
                      </span>
                      {#if p.photoFileId || p.photoBase64}
                        <span class="badge-green text-[10px]">📷 Foto</span>
                      {/if}
                    </div>
                  </td>
                  <td class="py-2.5 px-2 text-center whitespace-nowrap">
                    <strong>{computePlanMetrics(p).totalActualQty}</strong> / {computePlanMetrics(p).totalPlannedQty}
                    <div class="text-[10px] text-slate-400">{computePlanMetrics(p).totalTasks} kegiatan</div>
                  </td>
                  <td class="py-2.5 px-2 text-center">
                    <span
                      class="font-bold {computePlanMetrics(p).achievementPct >= 80
                        ? 'text-emerald-700'
                        : computePlanMetrics(p).achievementPct >= 50
                          ? 'text-amber-700'
                          : 'text-slate-600'}"
                    >
                      {computePlanMetrics(p).achievementPct}%
                    </span>
                  </td>
                  <td class="py-2.5 px-2 text-center">
                    <span class={statusBadgeMeta(p.status).cls}>{statusBadgeMeta(p.status).label}</span>
                    {#if p.verifiedByName}
                      <div class="text-[10px] text-slate-400 mt-0.5">{p.verifiedByName}</div>
                    {/if}
                  </td>
                  <td class="py-2.5 px-2 text-right whitespace-nowrap">
                    <div class="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onclick={() => openDetail(p)}
                        class="btn-secondary text-xs px-2.5 py-1"
                      >
                        Detail
                      </button>
                      {#if canVerify && p.status !== 'approved'}
                        <button
                          type="button"
                          onclick={() => handleApprovePlan(p)}
                          class="btn-primary text-xs px-2.5 py-1"
                        >
                          Setujui
                        </button>
                        <button
                          type="button"
                          onclick={() => handleRevisionPlan(p)}
                          class="btn-danger text-xs px-2.5 py-1"
                        >
                          Revisi
                        </button>
                      {/if}
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
</div>

<Modal
  bind:open={detailOpen}
  title={detailPlan ? `Detail Laporan — ${detailPlan.userName || '-'}` : 'Detail Laporan'}
  subtitle={detailPlan ? `${formatDateID(detailPlan.date)} • ${detailPlan.shiftLabel || detailPlan.shiftCode}` : ''}
>
  {#if detailPlan}
    <div class="text-xs space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div class="text-slate-500">
          Role: <strong class="uppercase">{detailPlan.roleId || '-'}</strong> • Capaian:
          <strong class="text-teal-700">
            {computePlanMetrics(detailPlan).achievementPct}% ({computePlanMetrics(detailPlan).totalActualQty}/{computePlanMetrics(detailPlan).totalPlannedQty})
          </strong>
        </div>
        <span class={statusBadgeMeta(detailPlan.status).cls}>
          {statusBadgeMeta(detailPlan.status).label}
        </span>
      </div>

      <div class="overflow-x-auto border border-slate-200 rounded-lg">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b border-slate-200">
            <tr>
              <th class="py-1.5 px-2 text-left">Kegiatan</th>
              <th class="py-1.5 px-2 text-center">Target</th>
              <th class="py-1.5 px-2 text-center">Realisasi</th>
            </tr>
          </thead>
          <tbody>
            {#each detailPlan.items || [] as it, idx (it.taskId || idx)}
              <tr class="border-b border-slate-100">
                <td class="py-1.5 px-2">{it.title}</td>
                <td class="py-1.5 px-2 text-center whitespace-nowrap">
                  {it.plannedQty} {it.unitLabel || ''}
                </td>
                <td class="py-1.5 px-2 text-center whitespace-nowrap font-bold text-teal-800">
                  {it.actualQty || 0} {it.unitLabel || ''}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      {#if getRoleExtraFields(detailPlan.roleId).some((f) => detailPlan.roleExtras?.[f.key])}
        <div class="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1">
          {#each getRoleExtraFields(detailPlan.roleId) as f (f.key)}
            {#if detailPlan.roleExtras?.[f.key]}
              <div>
                <span class="text-slate-500">{f.label}:</span>
                <strong>{detailPlan.roleExtras[f.key]}</strong>
              </div>
            {/if}
          {/each}
        </div>
      {/if}

      {#if detailPlan.note}
        <div><span class="text-slate-500">Catatan Perencanaan:</span> {detailPlan.note}</div>
      {/if}
      {#if detailPlan.realizationNote}
        <div><span class="text-slate-500">Catatan Realisasi:</span> {detailPlan.realizationNote}</div>
      {/if}
      {#if detailPlan.verificationNote}
        <div class="rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-900">
          <strong>Catatan Verifikasi ({detailPlan.verifiedByName || '-'}):</strong>
          {detailPlan.verificationNote}
        </div>
      {/if}
      {#if detailPhotoUrl}
        <div class="space-y-1">
          <div class="font-semibold text-slate-700">Foto Bukti Kegiatan:</div>
          <img
            src={detailPhotoUrl}
            alt="Bukti kegiatan"
            class="w-full max-h-72 object-contain rounded-lg border border-slate-200 bg-slate-50"
          />
        </div>
      {/if}
    </div>
  {/if}
</Modal>
