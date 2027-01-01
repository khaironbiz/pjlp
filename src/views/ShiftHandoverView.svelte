<script>
  import {
    getCachedInstitutionProfileSync,
    isUserPjlpCoordinator,
    normalizePjlpCoordinator
  } from '../services/adminService.js';
  import { userHasAnyRole } from '../services/authService.js';
  import {
    computeBriefingMetrics,
    getBriefingDocId,
    queryShiftBriefings,
    saveShiftHandover,
    verifyShiftByCoordinator
  } from '../services/briefingService.js';
  import {
    getFacilityIssueStatusMeta,
    queryFacilityIssues
  } from '../services/facilityIssueService.js';
  import {
    INCIDENT_STATUSES,
    getIncidentStatusMeta,
    queryShiftIncidents,
    updateShiftIncident
  } from '../services/incidentService.js';
  import {
    getInspectionsForShift,
    queryFieldInspections
  } from '../services/inspectionService.js';
  import { getDynamicPjlpServiceRoles, getDynamicRoleMeta } from '../services/roleService.js';
  import { copyToClipboard } from '../utils/exporters.js';
  import { formatDateID, formatPct, getShiftLabel } from '../utils/format.js';

  let {
    selectedDate,
    selectedShift,
    briefing = null,
    currentUser,
    units = [],
    institutionProfile = null,
    onBriefingUpdated,
    callbacks
  } = $props();

  let prof = $derived(institutionProfile || getCachedInstitutionProfileSync());
  let coordConfig = $derived(normalizePjlpCoordinator(prof?.pjlpCoordinator));
  let isCoordinator = $derived(isUserPjlpCoordinator(currentUser, prof));
  let isAdmin = $derived(currentUser?.role === 'admin');
  let isSupervisor = $derived(userHasAnyRole(currentUser, ['supervisor', 'admin']));
  let isKaruOnly = $derived(
    currentUser?.role === 'karu' && !userHasAnyRole(currentUser, ['supervisor', 'admin', 'manajemen'])
  );
  let canViewExecutiveRecap = $derived(userHasAnyRole(currentUser, ['manajemen', 'admin']));
  let canVerifyCoordinator = $derived(isCoordinator || isAdmin);
  let dynamicRoles = $derived(getDynamicPjlpServiceRoles());

  let loading = $state(true);
  let activeBriefing = $state(null);
  let visibleInspections = $state([]);
  let visibleIncidents = $state([]);
  let visibleFacility = $state([]);

  let receiverName = $state('');
  let handoverNote = $state('');
  let coordinatorNote = $state('');
  let savingHandover = $state(false);
  let verifyingCoord = $state(false);

  let showMonthlyExecutive = $state(false);
  let monthlyLoading = $state(false);
  let monthlyData = $state(null);

  $effect(() => {
    activeBriefing = briefing;
    receiverName = briefing?.handoverValidation?.receiverName || '';
    handoverNote = briefing?.handoverNote || '';
    coordinatorNote = briefing?.handoverValidation?.coordinatorNote || '';
  });

  $effect(() => {
    const dt = selectedDate;
    const sh = selectedShift;
    const karuOnly = isKaruOnly;
    const allowedUnitSet = new Set(currentUser?.units || []);
    const briefingId = getBriefingDocId(dt, sh);

    let cancelled = false;
    loading = true;
    showMonthlyExecutive = false;
    monthlyData = null;

    Promise.all([
      getInspectionsForShift(dt, sh),
      queryShiftIncidents({ briefingId }).catch(() => []),
      queryFacilityIssues({ status: 'ACTIVE' }).catch(() => [])
    ])
      .then(([allInspections, allIncidents, allActiveFacility]) => {
        if (cancelled) return;
        visibleInspections = karuOnly
          ? (allInspections || []).filter((i) => allowedUnitSet.has(i.unitId))
          : allInspections || [];
        visibleIncidents = karuOnly
          ? (allIncidents || []).filter((i) => allowedUnitSet.has(i.unitId))
          : allIncidents || [];
        visibleFacility = karuOnly
          ? (allActiveFacility || []).filter((f) => allowedUnitSet.has(f.unitId))
          : allActiveFacility || [];
      })
      .finally(() => {
        if (!cancelled) loading = false;
      });

    return () => {
      cancelled = true;
    };
  });

  function computePerRoleAverage(inspections = []) {
    const result = {};
    for (const r of dynamicRoles) {
      let sum = 0;
      let count = 0;
      let criticals = 0;
      for (const insp of inspections || []) {
        const ev = insp?.serviceEvaluations?.[r.roleId];
        if (!ev || !ev.applicable) continue;
        criticals += Number(ev.criticalIssuesCount || 0);
        if (ev.scorePct !== null && ev.scorePct !== undefined) {
          sum += Number(ev.scorePct);
          count += 1;
        }
      }
      result[r.roleId] = {
        roleId: r.roleId,
        label: r.label,
        roomsCount: count,
        avgScorePct: count > 0 ? Math.round((sum / count) * 10) / 10 : null,
        criticals
      };
    }
    return result;
  }

  let m = $derived(computeBriefingMetrics(activeBriefing?.personnelChecks || []));
  let roleAverages = $derived(computePerRoleAverage(visibleInspections));
  let completedCount = $derived(visibleInspections.filter((i) => i.status === 'completed').length);
  let karuApprovedCount = $derived(
    visibleInspections.filter((i) => i.validation?.status === 'approved').length
  );
  let isShiftLocked = $derived(Boolean(activeBriefing?.handoverValidation?.locked));

  let monthlySummary = $derived.by(() => {
    if (!monthlyData) return null;
    const { inspections, briefings, year, month } = monthlyData;
    const roleAvgs = computePerRoleAverage(inspections);

    const byUnit = new Map();
    for (const insp of inspections) {
      const cur = byUnit.get(insp.unitId) || {
        unitId: insp.unitId,
        unitName: insp.unitName || insp.unitId,
        count: 0,
        scoreSum: 0,
        scoreCount: 0,
        criticals: 0,
        approved: 0
      };
      cur.count += 1;
      cur.criticals += Number(insp.totalCriticalIssues || 0);
      if (insp.validation?.status === 'approved') cur.approved += 1;
      if (insp.overallScorePct !== null && insp.overallScorePct !== undefined) {
        cur.scoreSum += Number(insp.overallScorePct);
        cur.scoreCount += 1;
      }
      byUnit.set(insp.unitId, cur);
    }
    const unitRanking = [...byUnit.values()]
      .map((u) => ({
        ...u,
        avgScore: u.scoreCount > 0 ? Math.round((u.scoreSum / u.scoreCount) * 10) / 10 : null
      }))
      .sort((a, b) => (b.avgScore ?? -1) - (a.avgScore ?? -1));

    const bySpv = new Map();
    for (const insp of inspections) {
      const uid = insp.inspector?.uid || 'unknown';
      const cur = bySpv.get(uid) || {
        uid,
        name: insp.inspector?.name || 'Supervisor',
        total: 0,
        completed: 0
      };
      cur.total += 1;
      if (insp.status === 'completed') cur.completed += 1;
      bySpv.set(uid, cur);
    }
    const spvList = [...bySpv.values()].sort((a, b) => b.completed - a.completed);
    return { year, month, inspections, briefings, roleAvgs, unitRanking, spvList };
  });

  async function toggleExecutiveMonthly() {
    showMonthlyExecutive = !showMonthlyExecutive;
    if (showMonthlyExecutive && !monthlyData) {
      monthlyLoading = true;
      const [yStr, mStr] = String(selectedDate).split('-');
      const year = Number(yStr);
      const month = Number(mStr);
      try {
        const [mInspections, mBriefings] = await Promise.all([
          queryFieldInspections({ year, month }).catch(() => []),
          queryShiftBriefings({ year, month }).catch(() => [])
        ]);
        monthlyData = { year, month, inspections: mInspections, briefings: mBriefings };
      } finally {
        monthlyLoading = false;
      }
    }
  }

  async function handleCopyWa() {
    const openIncidents = visibleIncidents.filter((i) => i.status !== 'Closed');
    const lines = [
      `*LAPORAN AKHIR SHIFT SUPERVISOR PJLP*`,
      `Tanggal : ${formatDateID(selectedDate)}`,
      `Shift   : ${getShiftLabel(selectedShift)}`,
      `Tim SPV : ${(activeBriefing?.supervisorsOnDuty || []).map((s) => s.name).join(', ') || '-'}`,
      ``,
      `*1. BRIEFING AWAL SHIFT*`,
      `• Kehadiran: ${formatPct(m.pctKehadiran)} (${m.totalHadir + m.totalTerlambat}/${m.totalScheduled || m.totalPresent} org${m.totalBackup > 0 ? `, +${m.totalBackup} backup` : ''})`,
      `• Tepat Waktu: ${formatPct(m.pctTepatWaktu)} | Grooming Rapi: ${formatPct(m.pctGrooming)} | Atribut Lengkap: ${formatPct(m.pctAtribut)}`,
      ``,
      `*2. INSPEKSI LAPANGAN (${completedCount}/${visibleInspections.length} lokasi selesai, ${karuApprovedCount} terverifikasi Ka.Ru)*`
    ];
    for (const r of dynamicRoles) {
      const ra = roleAverages[r.roleId];
      if (ra && ra.roomsCount > 0) {
        lines.push(
          `• ${ra.label}: ${formatPct(ra.avgScorePct)} (${ra.roomsCount} ruangan${ra.criticals > 0 ? `, ${ra.criticals} kritis` : ''})`
        );
      }
    }
    lines.push(``);
    lines.push(`*3. KOMPLAIN & SARPRAS AKTIF*`);
    lines.push(`• Komplain Shift Ini: ${visibleIncidents.length} (${openIncidents.length} masih open/progress)`);
    lines.push(`• Kerusakan Sarpras Aktif: ${visibleFacility.length} tiket`);
    if (activeBriefing?.handoverNote) {
      lines.push(``);
      lines.push(`*4. CATATAN HANDOVER*`);
      lines.push(activeBriefing.handoverNote);
    }
    if (activeBriefing?.handoverValidation?.receiverName) {
      lines.push(`Penerima Shift Berikutnya: ${activeBriefing.handoverValidation.receiverName}`);
    }
    if (coordConfig.name) {
      lines.push(`Koordinator PJLP: ${coordConfig.name}`);
    }

    const ok = await copyToClipboard(lines.join('\n'));
    callbacks.onToast(
      ok
        ? 'Ringkasan Laporan Akhir Shift disalin ke clipboard (siap tempel WA).'
        : 'Gagal menyalin teks.',
      ok ? 'success' : 'error'
    );
  }

  async function handleIncidentStatusChange(incId, nextStatus) {
    try {
      await updateShiftIncident(incId, { status: nextStatus }, currentUser);
      visibleIncidents = visibleIncidents.map((x) =>
        x.incidentId === incId ? { ...x, status: nextStatus } : x
      );
      callbacks.onToast(`Status komplain diperbarui ke "${nextStatus}".`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memperbarui status komplain.', 'error');
    }
  }

  async function handleSaveHandover(submitShift) {
    savingHandover = true;
    try {
      const updated = await saveShiftHandover(
        selectedDate,
        selectedShift,
        { handoverNote, receiverName, submitShift, units },
        currentUser
      );
      activeBriefing = updated;
      onBriefingUpdated?.(updated);
      callbacks.onToast(
        submitShift
          ? 'Laporan Akhir Shift berhasil disubmit.'
          : 'Catatan handover shift berhasil disimpan.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan handover shift.', 'error');
    } finally {
      savingHandover = false;
    }
  }

  async function handleVerifyCoordinator(locked) {
    verifyingCoord = true;
    try {
      const updated = await verifyShiftByCoordinator(
        selectedDate,
        selectedShift,
        { coordinatorNote, locked, units },
        currentUser
      );
      activeBriefing = updated;
      onBriefingUpdated?.(updated);
      callbacks.onToast(
        locked
          ? 'Laporan Akhir Shift diverifikasi & dikunci.'
          : 'Kunci Laporan Akhir Shift dibuka kembali.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(
        err?.message || (locked ? 'Gagal memverifikasi Laporan Akhir Shift.' : 'Gagal membuka kunci shift.'),
        'error'
      );
    } finally {
      verifyingCoord = false;
    }
  }
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">
    Memuat rangkuman Laporan Akhir Shift...
  </div>
{:else}
  <div class="space-y-4">
    <!-- Banner Peran & Aksi Ekspor -->
    <div class="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <h3 class="text-sm sm:text-base font-bold text-slate-900">
            {isKaruOnly ? 'Ringkasan Parsial Ruangan Anda (Ka.Ru)' : 'Laporan Akhir Shift Gabungan & Handover'}
          </h3>
          {#if isShiftLocked}
            <span class="badge-green">🔒 Terverifikasi Koordinator PJLP</span>
          {:else if activeBriefing?.status === 'submitted'}
            <span class="badge-yellow">Menunggu Verifikasi Koordinator</span>
          {:else}
            <span class="badge-slate">Berjalan</span>
          {/if}
        </div>
        <p class="text-xs text-slate-500">
          {formatDateID(selectedDate)} • {getShiftLabel(selectedShift)}
          {#if coordConfig.name} • Koordinator PJLP: <strong>{coordConfig.name}</strong>{/if}
        </p>
      </div>
      <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto no-print">
        {#if canViewExecutiveRecap}
          <button
            type="button"
            onclick={toggleExecutiveMonthly}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs font-semibold text-indigo-800 border-indigo-200 bg-indigo-50"
          >
            {showMonthlyExecutive ? 'Tutup Rekap Bulanan' : '📊 Rekap Bulanan & Kinerja'}
          </button>
        {/if}
        <button
          type="button"
          onclick={handleCopyWa}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs font-semibold"
        >
          Salin Format WA
        </button>
        <button
          type="button"
          onclick={() => window.print()}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs font-semibold"
        >
          Cetak / PDF
        </button>
      </div>
    </div>

    <!-- Executive Monthly Recap -->
    {#if showMonthlyExecutive && canViewExecutiveRecap}
      {#if monthlyLoading || !monthlySummary}
        <div class="card p-4 text-center text-xs text-slate-500">
          Memuat rekap bulanan eksekutif...
        </div>
      {:else}
        <div class="card p-4 border-indigo-200 bg-indigo-50/30 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 pb-2.5">
            <div>
              <h3 class="text-sm font-bold text-indigo-950">
                Dashboard Eksekutif Bulanan ({String(monthlySummary.month).padStart(2, '0')}/{monthlySummary.year})
              </h3>
              <p class="text-xs text-slate-600">
                {monthlySummary.briefings.length} shift briefing • {monthlySummary.inspections.length} inspeksi ruangan tercatat
              </p>
            </div>
            <span class="inline-flex items-center rounded-full bg-indigo-100 text-indigo-800 px-2.5 py-0.5 text-[11px] font-semibold">
              {isCoordinator ? 'Koordinator PJLP' : 'Executive Read-Only'}
            </span>
          </div>

          <div class="space-y-1.5">
            <div class="text-xs font-bold text-slate-800">
              Rata-rata Skor Kualitas Pelayanan per Jenis PJLP (Sesuai Ploting Ruangan)
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {#each dynamicRoles as r (r.roleId)}
                <div class="rounded-lg border border-slate-200 bg-white p-2.5">
                  <div class="text-[11px] font-semibold text-slate-600">{r.label}</div>
                  <div
                    class="text-base font-bold {(monthlySummary.roleAvgs[r.roleId]?.avgScorePct ?? null) === null
                      ? 'text-slate-400'
                      : monthlySummary.roleAvgs[r.roleId].avgScorePct >= 90
                        ? 'text-emerald-700'
                        : 'text-amber-600'} mt-0.5"
                  >
                    {monthlySummary.roleAvgs[r.roleId]?.avgScorePct !== null &&
                    monthlySummary.roleAvgs[r.roleId]?.avgScorePct !== undefined
                      ? formatPct(monthlySummary.roleAvgs[r.roleId].avgScorePct)
                      : '-'}
                  </div>
                  <div class="text-[10px] text-slate-500">
                    {monthlySummary.roleAvgs[r.roleId]?.roomsCount || 0} inspeksi
                    {#if (monthlySummary.roleAvgs[r.roleId]?.criticals || 0) > 0}
                      • {monthlySummary.roleAvgs[r.roleId].criticals} kritis
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div class="text-xs font-bold text-slate-800">
                Peringkat Antar Ruangan ({monthlySummary.unitRanking.length})
              </div>
              {#if monthlySummary.unitRanking.length === 0}
                <p class="text-xs text-slate-400">Belum ada data inspeksi bulan ini.</p>
              {:else}
                <div class="space-y-1.5 max-h-64 overflow-y-auto">
                  {#each monthlySummary.unitRanking as u, idx (u.unitId)}
                    <div class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                      <div class="min-w-0 truncate">
                        <span class="font-bold text-slate-400 mr-1">#{idx + 1}</span>
                        <span class="font-semibold text-slate-800">{u.unitName}</span>
                        <span class="text-[10px] text-slate-500 ml-1">({u.count}x • {u.approved} acc Ka.Ru)</span>
                      </div>
                      <div
                        class="shrink-0 font-bold {u.avgScore === null
                          ? 'text-slate-400'
                          : u.avgScore >= 90
                            ? 'text-emerald-700'
                            : 'text-amber-700'}"
                      >
                        {u.avgScore !== null ? formatPct(u.avgScore) : '-'}
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>

            <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div class="text-xs font-bold text-slate-800">
                Kinerja Inspeksi Tim Supervisor ({monthlySummary.spvList.length})
              </div>
              {#if monthlySummary.spvList.length === 0}
                <p class="text-xs text-slate-400">Belum ada aktivitas inspeksi bulan ini.</p>
              {:else}
                <div class="space-y-1.5 max-h-64 overflow-y-auto">
                  {#each monthlySummary.spvList as s (s.uid)}
                    <div class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                      <div class="min-w-0 truncate font-semibold text-slate-800">{s.name}</div>
                      <div class="shrink-0 text-[11px] text-slate-600">
                        <strong class="text-teal-700">{s.completed}/{s.total}</strong> selesai ({s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0}%)
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </div>
        </div>
      {/if}
    {/if}

    <!-- Ringkasan KPI Shift -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Briefing (Hadir / Rapi)</div>
        <div class="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
          {formatPct(m.pctKehadiran)} / {formatPct(m.pctGrooming)}
        </div>
        <div class="text-[11px] text-slate-500">Atribut: {formatPct(m.pctAtribut)}</div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Inspeksi Lapangan</div>
        <div class="text-base sm:text-lg font-bold text-teal-700 mt-0.5">
          {completedCount} / {visibleInspections.length}
        </div>
        <div class="text-[11px] text-slate-500">{karuApprovedCount} ruangan acc Ka.Ru</div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Komplain Shift Ini</div>
        <div
          class="text-base sm:text-lg font-bold {visibleIncidents.some((i) => i.status !== 'Closed')
            ? 'text-rose-700'
            : 'text-emerald-700'} mt-0.5"
        >
          {visibleIncidents.length}
        </div>
        <div class="text-[11px] text-slate-500">
          {visibleIncidents.filter((i) => i.status !== 'Closed').length} masih open/progress
        </div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] text-slate-500">Sarpras Aktif</div>
        <div
          class="text-base sm:text-lg font-bold {visibleFacility.length > 0
            ? 'text-amber-700'
            : 'text-emerald-700'} mt-0.5"
        >
          {visibleFacility.length}
        </div>
        <div class="text-[11px] text-slate-500">Tiket kerusakan terbuka</div>
      </div>
    </div>

    <!-- Skor Kualitas per Jenis PJLP -->
    <div class="card p-4 space-y-2.5">
      <h4 class="text-sm font-bold text-slate-800">
        Rata-rata Skor Kualitas Pelayanan Shift Ini (Sesuai Ploting Ruangan)
      </h4>
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {#each dynamicRoles as r (r.roleId)}
          <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 space-y-1">
            <span class="inline-flex items-center rounded border px-1.5 py-0.2 text-[10px] font-bold {getDynamicRoleMeta(r.roleId).badgeClass}">
              {getDynamicRoleMeta(r.roleId).label}
            </span>
            <div
              class="text-lg font-bold {(roleAverages[r.roleId]?.avgScorePct ?? null) === null
                ? 'text-slate-400'
                : roleAverages[r.roleId].avgScorePct >= 90
                  ? 'text-emerald-700'
                  : 'text-amber-600'}"
            >
              {roleAverages[r.roleId]?.avgScorePct !== null &&
              roleAverages[r.roleId]?.avgScorePct !== undefined
                ? formatPct(roleAverages[r.roleId].avgScorePct)
                : '-'}
            </div>
            <div class="text-[10px] text-slate-500">
              {roleAverages[r.roleId]?.roomsCount || 0} ruangan
              {#if (roleAverages[r.roleId]?.criticals || 0) > 0}
                • <span class="text-rose-700 font-semibold">{roleAverages[r.roleId].criticals} kritis</span>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </div>

    <!-- Rincian Inspeksi per Ruangan -->
    <div class="card p-4 space-y-3">
      <h4 class="text-sm font-bold text-slate-800">
        Rincian Inspeksi &amp; Status Verifikasi Ka.Ru ({visibleInspections.length} Ruangan)
      </h4>
      {#if visibleInspections.length === 0}
        <p class="text-xs text-slate-500">
          Belum ada hasil inspeksi lapangan yang tersimpan pada shift ini.
        </p>
      {:else}
        <div class="space-y-2 sm:hidden">
          {#each visibleInspections as i (i.inspectionId || i.unitId)}
            <div class="rounded-lg border border-slate-200 p-3 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-900">{i.unitName}</span>
                <span class="text-xs font-bold {i.overallScorePct >= 90 ? 'text-emerald-700' : 'text-amber-700'}">
                  {i.overallScorePct !== null && i.overallScorePct !== undefined
                    ? formatPct(i.overallScorePct)
                    : '-'}
                </span>
              </div>
              <div class="text-[11px] text-slate-500">
                SPV: {i.inspector?.name || '-'} • Kritis: {Number(i.totalCriticalIssues || 0)}
              </div>
              <div class="flex flex-wrap gap-1 pt-0.5">
                <span class={i.status === 'completed' ? 'badge-green' : 'badge-yellow'}>
                  {i.status === 'completed' ? 'Selesai' : 'Draft'}
                </span>
                <span class={i.validation?.status === 'approved' ? 'badge-green' : 'badge-slate'}>
                  {i.validation?.status === 'approved'
                    ? `✓ Ka.Ru (${i.validation.approvedByName || ''})`
                    : 'Menunggu Ka.Ru'}
                </span>
              </div>
            </div>
          {/each}
        </div>

        <div class="hidden sm:block overflow-x-auto">
          <table class="w-full text-xs text-left border-collapse">
            <thead>
              <tr class="border-b border-slate-200 text-slate-500">
                <th class="py-2 pr-3 font-semibold">Ruangan</th>
                <th class="py-2 pr-3 font-semibold">Supervisor</th>
                <th class="py-2 pr-3 font-semibold text-right">Skor</th>
                <th class="py-2 pr-3 font-semibold text-center">Kritis</th>
                <th class="py-2 pr-3 font-semibold">Status Inspeksi</th>
                <th class="py-2 font-semibold">Verifikasi Ka.Ru</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              {#each visibleInspections as i (i.inspectionId || i.unitId)}
                <tr>
                  <td class="py-2 pr-3 font-semibold text-slate-800">{i.unitName}</td>
                  <td class="py-2 pr-3 text-slate-600">{i.inspector?.name || '-'}</td>
                  <td
                    class="py-2 pr-3 text-right font-bold {i.overallScorePct >= 90
                      ? 'text-emerald-700'
                      : 'text-amber-700'}"
                  >
                    {i.overallScorePct !== null && i.overallScorePct !== undefined
                      ? formatPct(i.overallScorePct)
                      : '-'}
                  </td>
                  <td
                    class="py-2 pr-3 text-center {Number(i.totalCriticalIssues || 0) > 0
                      ? 'text-rose-700 font-bold'
                      : 'text-slate-500'}"
                  >
                    {Number(i.totalCriticalIssues || 0)}
                  </td>
                  <td class="py-2 pr-3">
                    <span class={i.status === 'completed' ? 'badge-green' : 'badge-yellow'}>
                      {i.status === 'completed' ? 'Selesai' : 'Draft'}
                    </span>
                  </td>
                  <td class="py-2">
                    <span class={i.validation?.status === 'approved' ? 'badge-green' : 'badge-slate'}>
                      {i.validation?.status === 'approved'
                        ? `✓ ${i.validation.approvedByName || 'Disetujui'}`
                        : 'Menunggu Ka.Ru'}
                    </span>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    <!-- Komplain & Sarpras -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div class="card p-4 space-y-2.5">
        <h4 class="text-sm font-bold text-slate-800">Komplain / Insiden Shift Ini ({visibleIncidents.length})</h4>
        {#if visibleIncidents.length === 0}
          <p class="text-xs text-slate-500">✓ Tidak ada komplain/insiden tercatat pada shift ini.</p>
        {:else}
          {#each visibleIncidents as inc (inc.incidentId)}
            <div class="rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 space-y-1">
              <div class="flex flex-wrap items-center justify-between gap-1">
                <span class="text-xs font-bold text-slate-800">{inc.unitName} • {inc.category}</span>
                <span class={getIncidentStatusMeta(inc.status).badgeClass}>
                  {getIncidentStatusMeta(inc.status).label}
                </span>
              </div>
              <p class="text-xs text-slate-700">{inc.detail}</p>
              {#if inc.action}
                <p class="text-[11px] text-slate-500">Tindak lanjut: {inc.action}</p>
              {/if}
              {#if isSupervisor || canVerifyCoordinator}
                <div class="pt-1 no-print">
                  <select
                    value={inc.status}
                    onchange={(e) => handleIncidentStatusChange(inc.incidentId, e.currentTarget.value)}
                    class="input-field py-1 px-2 text-[11px] w-full sm:w-40"
                  >
                    {#each INCIDENT_STATUSES as s (s.id)}
                      <option value={s.id}>{s.label}</option>
                    {/each}
                  </select>
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      </div>

      <div class="card p-4 space-y-2.5">
        <h4 class="text-sm font-bold text-slate-800">Tiket Kerusakan Sarpras Aktif ({visibleFacility.length})</h4>
        {#if visibleFacility.length === 0}
          <p class="text-xs text-slate-500">✓ Tidak ada tiket kerusakan sarpras yang masih terbuka.</p>
        {:else}
          {#each visibleFacility.slice(0, 10) as fi (fi.issueId)}
            <div class="rounded-lg border border-slate-200 bg-slate-50/50 p-2.5 space-y-1">
              <div class="flex flex-wrap items-center justify-between gap-1">
                <span class="text-xs font-bold text-slate-800">{fi.unitName} — {fi.locationName}</span>
                <span class={getFacilityIssueStatusMeta(fi.status).badgeClass}>
                  {getFacilityIssueStatusMeta(fi.status).label}
                </span>
              </div>
              <p class="text-xs text-slate-700">{fi.description}</p>
              <div class="text-[10px] text-slate-400">
                {fi.category} • Urgensi: {fi.urgency} • {fi.date}
              </div>
            </div>
          {/each}
        {/if}
      </div>
    </div>

    <!-- Panel Handover Supervisor -->
    {#if !isKaruOnly}
      <div class="card p-4 space-y-3">
        <h4 class="text-sm font-bold text-slate-800">Catatan Handover &amp; Serah Terima Shift</h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="ho-receiver" class="label-field">Nama Supervisor Penerima Shift Berikutnya</label>
            <input
              id="ho-receiver"
              type="text"
              bind:value={receiverName}
              disabled={!isSupervisor || (isShiftLocked && !isAdmin)}
              class="input-field"
              placeholder="Contoh: Ns. Andi Pratama"
            />
          </div>
          <div>
            <div class="label-field">Penandatangan Koordinator PJLP (Otomatis dari Pengaturan)</div>
            <input
              type="text"
              class="input-field bg-slate-50"
              disabled
              value={coordConfig.name
                ? `${coordConfig.name}${coordConfig.nip ? ` (NIP: ${coordConfig.nip})` : ''}`
                : 'Belum ditetapkan di Admin → Perusahaan & Logo'}
            />
          </div>
        </div>
        <div>
          <label for="ho-note" class="label-field">Catatan Handover untuk Shift Berikutnya</label>
          <textarea
            id="ho-note"
            rows="3"
            bind:value={handoverNote}
            disabled={!isSupervisor || (isShiftLocked && !isAdmin)}
            class="input-field text-xs"
            placeholder="Tulis hal prioritas, temuan open, atau pesan koordinasi untuk tim supervisor shift berikutnya..."
          ></textarea>
        </div>
        {#if isSupervisor && (!isShiftLocked || isAdmin)}
          <div class="flex flex-col sm:flex-row justify-end gap-2 no-print">
            <button
              type="button"
              disabled={savingHandover}
              onclick={() => handleSaveHandover(false)}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs font-semibold"
            >
              Simpan Catatan Handover
            </button>
            <button
              type="button"
              disabled={savingHandover}
              onclick={() => handleSaveHandover(true)}
              class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs font-semibold"
            >
              {savingHandover ? 'Menyimpan...' : '✓ Submit Laporan Akhir Shift'}
            </button>
          </div>
        {/if}
      </div>
    {/if}

    <!-- Panel Verifikasi Koordinator PJLP -->
    {#if !isKaruOnly && (canVerifyCoordinator || activeBriefing?.handoverValidation?.coordinatorNote || isShiftLocked)}
      <div class="card p-4 border-indigo-200 bg-indigo-50/40 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 class="text-sm font-bold text-indigo-950">
              Verifikasi Laporan Akhir Shift — {coordConfig.title || 'Koordinator PJLP'}
            </h4>
            <p class="text-xs text-slate-600">
              Hanya dapat dilakukan oleh akun <strong>Koordinator PJLP Aktif</strong> (ditetapkan di Admin) atau Administrator.
            </p>
          </div>
          <span class={isShiftLocked ? 'badge-green' : 'badge-yellow'}>
            {isShiftLocked
              ? `✓ Diverifikasi oleh ${activeBriefing.handoverValidation.closedByCoordinatorName || 'Koordinator PJLP'}`
              : 'Menunggu Verifikasi'}
          </span>
        </div>
        <div>
          <label for="coord-verify-note" class="label-field">Catatan / Arahan Koordinator PJLP</label>
          <textarea
            id="coord-verify-note"
            rows="2"
            bind:value={coordinatorNote}
            disabled={!canVerifyCoordinator}
            class="input-field text-xs"
            placeholder="Catatan evaluasi atau arahan tindak lanjut lintas ruangan..."
          ></textarea>
        </div>
        {#if canVerifyCoordinator}
          <div class="flex flex-col sm:flex-row gap-2 no-print">
            <button
              type="button"
              disabled={verifyingCoord}
              onclick={() => handleVerifyCoordinator(true)}
              class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs font-semibold"
            >
              ✓ Verifikasi &amp; Kunci Laporan Akhir Shift
            </button>
            {#if isShiftLocked}
              <button
                type="button"
                disabled={verifyingCoord}
                onclick={() => handleVerifyCoordinator(false)}
                class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs text-amber-800 border-amber-300"
              >
                Buka Kunci Shift
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}
