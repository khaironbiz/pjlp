<script>
  import { untrack } from 'svelte';
  import { formatUnitLocation } from '../../data/defaultUnits.js';
  import { getRawShiftBriefingsByDate } from '../../services/briefingService.js';
  import { getInspectionsByDate } from '../../services/inspectionService.js';
  import { getRosterByDate, normalizeShiftSlots } from '../../services/rosterService.js';
  import { buildMissingReminderWhatsAppText, copyToClipboard } from '../../utils/exporters.js';
  import { formatDateID, formatPct, getTodayISO } from '../../utils/format.js';

  let { state: appState, callbacks } = $props();

  const SHIFT_META = [
    { code: 'P', label: 'Pagi (P)', short: 'Pagi' },
    { code: 'S', label: 'Siang (S)', short: 'Siang' },
    { code: 'M', label: 'Malam (M)', short: 'Malam' }
  ];

  let monitorDate = $state(getTodayISO());
  let monitorInstallationId = $state('ALL');
  let monitorReminderShift = $state('ALL');

  let loading = $state(true);
  let loadError = $state('');
  let dayInspections = $state([]);
  let dayBriefings = $state({ P: null, S: null, M: null });
  let dayRoster = $state(null);

  let activeInstallations = $derived(
    (appState.installations || []).filter((i) => i.active !== false)
  );
  let instMap = $derived(
    Object.fromEntries((appState.installations || []).map((i) => [i.installationId, i]))
  );
  let activeUnits = $derived.by(() => {
    const all = (appState.units || []).filter((u) => u.active !== false);
    return all.filter((u) => {
      if (monitorInstallationId === 'ALL') return true;
      if (monitorInstallationId === 'NONE') return !u.installationId;
      return u.installationId === monitorInstallationId;
    });
  });

  async function loadMonitoring() {
    loading = true;
    loadError = '';
    try {
      const [inspectionsForDate, briefingsForDate, rosterDoc] = await Promise.all([
        getInspectionsByDate(monitorDate),
        getRawShiftBriefingsByDate(monitorDate),
        getRosterByDate(monitorDate)
      ]);
      dayInspections = inspectionsForDate || [];
      dayBriefings = briefingsForDate || { P: null, S: null, M: null };
      dayRoster = rosterDoc || null;
    } catch (err) {
      loadError = err?.message || 'Gagal memuat data monitoring.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void monitorDate;
    untrack(() => loadMonitoring());
  });

  function getBriefingStatusInfo(doc) {
    if (!doc) {
      return { label: 'Belum Briefing', badgeClass: 'badge-red', stage: 'briefing' };
    }
    if (doc.handoverValidation?.locked || doc.status === 'verified') {
      return { label: 'Terkunci Koordinator', badgeClass: 'badge-green', stage: 'handover' };
    }
    if (doc.status === 'submitted' || doc.handoverValidation?.submittedAt) {
      return {
        label: 'Handover Terkirim',
        badgeClass:
          'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold',
        stage: 'handover'
      };
    }
    return { label: 'Briefing Terisi', badgeClass: 'badge-yellow', stage: 'briefing' };
  }

  let computed = $derived.by(() => {
    const scheduledByShift = {
      P: normalizeShiftSlots(dayRoster?.shifts?.P).map((s) => s.name).filter(Boolean).join(', '),
      S: normalizeShiftSlots(dayRoster?.shifts?.S).map((s) => s.name).filter(Boolean).join(', '),
      M: normalizeShiftSlots(dayRoster?.shifts?.M).map((s) => s.name).filter(Boolean).join(', ')
    };

    const inspectionMap = {};
    for (const insp of dayInspections) {
      const key = `${insp.unitId}_${insp.shiftCode}`;
      if (!inspectionMap[key]) inspectionMap[key] = insp;
    }

    const missingByShift = { P: [], S: [], M: [] };
    const draftByShift = { P: [], S: [], M: [] };
    const completedCountByShift = { P: 0, S: 0, M: 0 };
    const lockedCountByShift = { P: 0, S: 0, M: 0 };

    let totalCompleted = 0;
    let totalDraft = 0;
    let totalLocked = 0;
    let totalMissing = 0;

    for (const u of activeUnits) {
      for (const code of ['P', 'S', 'M']) {
        const insp = inspectionMap[`${u.unitId}_${code}`];
        if (!insp) {
          missingByShift[code].push(u);
          totalMissing += 1;
        } else if (insp.validation?.locked) {
          totalCompleted += 1;
          totalLocked += 1;
          completedCountByShift[code] += 1;
          lockedCountByShift[code] += 1;
        } else if (insp.status === 'completed') {
          totalCompleted += 1;
          completedCountByShift[code] += 1;
        } else {
          draftByShift[code].push(u);
          totalDraft += 1;
        }
      }
    }

    const briefingStatusByShift = {
      P: getBriefingStatusInfo(dayBriefings?.P).label,
      S: getBriefingStatusInfo(dayBriefings?.S).label,
      M: getBriefingStatusInfo(dayBriefings?.M).label
    };

    const shiftCards = SHIFT_META.map((sh) => {
      const bDoc = dayBriefings?.[sh.code] || null;
      const info = getBriefingStatusInfo(bDoc);
      return {
        ...sh,
        info,
        spvRoster: scheduledByShift[sh.code],
        spvActive: (bDoc?.supervisorsOnDuty || []).map((s) => s.name).filter(Boolean).join(', '),
        metrics: bDoc?.metrics || null,
        completedCount: completedCountByShift[sh.code],
        lockedCount: lockedCountByShift[sh.code]
      };
    });

    const unitRows = activeUnits.map((u) => {
      const locText = formatUnitLocation(u);
      const instName = u.installationId && instMap[u.installationId] ? instMap[u.installationId].name : '';
      const cells = SHIFT_META.map((sh) => {
        const insp = inspectionMap[`${u.unitId}_${sh.code}`] || null;
        if (!insp) {
          return { ...sh, insp: null };
        }
        const isLocked = Boolean(insp.validation?.locked);
        const isCompleted = isLocked || insp.status === 'completed';
        const badgeClass = isLocked
          ? 'badge-green'
          : isCompleted
            ? 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold'
            : 'badge-yellow';
        const cardBorder = isLocked
          ? 'border-emerald-200 bg-emerald-50/40'
          : isCompleted
            ? 'border-sky-200 bg-sky-50/40'
            : 'border-amber-200 bg-amber-50/40';
        const statusText = isLocked ? 'Kunci Ka.Ru' : isCompleted ? 'Selesai' : 'Draft';
        const scoreLabel =
          insp.overallScorePct !== null && insp.overallScorePct !== undefined
            ? formatPct(insp.overallScorePct)
            : '';
        return {
          ...sh,
          insp,
          isLocked,
          isCompleted,
          badgeClass,
          cardBorder,
          statusText,
          scoreLabel,
          criticalCount: Number(insp.totalCriticalIssues || 0),
          inspectorName: insp.inspector?.name || '-'
        };
      });
      return { u, locText, instName, cells };
    });

    const totalExpected = activeUnits.length * 3;
    const compliancePct = totalExpected > 0 ? Math.round((totalCompleted / totalExpected) * 100) : 0;

    return {
      scheduledByShift,
      missingByShift,
      draftByShift,
      briefingStatusByShift,
      shiftCards,
      unitRows,
      totalCompleted,
      totalDraft,
      totalLocked,
      totalMissing,
      totalExpected,
      compliancePct
    };
  });

  async function handleCopyReminderWa() {
    const text = buildMissingReminderWhatsAppText({
      date: monitorDate,
      shiftCode: monitorReminderShift,
      missingByShift: computed.missingByShift,
      draftByShift: computed.draftByShift,
      briefingStatusByShift: computed.briefingStatusByShift,
      scheduledByShift: computed.scheduledByShift
    });
    const ok = await copyToClipboard(text);
    callbacks.onToast(
      ok ? 'Pesan pengingat WA (v2) berhasil disalin!' : 'Gagal menyalin teks pengingat.',
      ok ? 'success' : 'error'
    );
  }

  function openShiftOps(shiftCode, stage = 'inspection') {
    callbacks.onNavigate('shift_ops', {
      date: monitorDate,
      shiftCode,
      stage
    });
  }
</script>

<div class="space-y-4">
  <!-- Filter & Aksi -->
  <div class="card p-4 space-y-3">
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
      <div>
        <label class="label-field" for="mon-date">Tanggal Monitoring</label>
        <input id="mon-date" type="date" class="input-field w-full" bind:value={monitorDate} />
      </div>
      <div>
        <label class="label-field" for="mon-installation">Instalasi</label>
        <select id="mon-installation" class="input-field w-full" bind:value={monitorInstallationId}>
          <option value="ALL">Semua Instalasi</option>
          {#each activeInstallations as i (i.installationId)}
            <option value={i.installationId}>{i.name}</option>
          {/each}
          <option value="NONE">Belum Ada Instalasi</option>
        </select>
      </div>
      <div>
        <label class="label-field" for="mon-shift">Shift Pengingat WA</label>
        <select id="mon-shift" class="input-field w-full" bind:value={monitorReminderShift}>
          <option value="ALL">Semua Shift</option>
          <option value="P">Pagi (P)</option>
          <option value="S">Siang (S)</option>
          <option value="M">Malam (M)</option>
        </select>
      </div>
      <div>
        <button
          type="button"
          onclick={handleCopyReminderWa}
          class="btn-primary w-full py-2.5 touch-manipulation text-xs sm:text-sm"
        >
          Salin Pengingat WA
        </button>
      </div>
    </div>
  </div>

  {#if loading}
    <div class="card p-6 text-center text-sm text-slate-500">
      Memuat matriks kepatuhan operasional shift (v2)...
    </div>
  {:else if loadError}
    <div class="card p-6 text-sm text-rose-700">{loadError}</div>
  {:else}
    <!-- Ringkasan Status Shift v2 -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {#each computed.shiftCards as sc (sc.code)}
        <div class="card p-3.5 flex flex-col justify-between gap-2.5">
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold uppercase tracking-wide text-slate-700">Shift {sc.label}</span>
              <span class={sc.info.badgeClass}>{sc.info.label}</span>
            </div>
            <div class="text-[11px] text-slate-500">
              {#if sc.spvRoster}
                <div>Roster: <span class="font-medium text-slate-700">{sc.spvRoster}</span></div>
              {/if}
              {#if sc.spvActive}
                <div>Aktif v2: <span class="font-medium text-teal-700">{sc.spvActive}</span></div>
              {/if}
              {#if !sc.spvRoster && !sc.spvActive}
                <div>Belum ada supervisor tercatat.</div>
              {/if}
            </div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] pt-1 border-t border-slate-100">
              <span>Inspeksi: <strong class="text-teal-700">{sc.completedCount}/{activeUnits.length}</strong></span>
              <span>Kunci Ka.Ru: <strong class="text-emerald-700">{sc.lockedCount}</strong></span>
              {#if sc.metrics && sc.metrics.totalScheduled > 0}
                <span>Hadir: <strong>{formatPct(sc.metrics.pctKehadiran)}</strong></span>
              {/if}
            </div>
          </div>
          <button
            type="button"
            onclick={() => openShiftOps(sc.code, sc.info.stage)}
            class="btn-secondary w-full py-2 text-xs touch-manipulation"
          >
            Buka Operasional Shift {sc.code} →
          </button>
        </div>
      {/each}
    </div>

    <!-- Ringkasan KPI Inspeksi -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Ruangan Aktif</div>
        <div class="text-2xl font-bold text-slate-800 mt-1">{activeUnits.length}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Selesai Inspeksi</div>
        <div class="text-2xl font-bold text-teal-700 mt-1">
          {computed.totalCompleted} / {computed.totalExpected}
        </div>
        <div class="text-[11px] text-slate-500 mt-0.5">
          {computed.compliancePct}%{computed.totalDraft > 0 ? ` • ${computed.totalDraft} draft` : ''}
        </div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Disetujui Ka.Ru</div>
        <div class="text-2xl font-bold text-emerald-700 mt-1">{computed.totalLocked}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Belum Diinspeksi</div>
        <div class="text-2xl font-bold text-rose-700 mt-1">{computed.totalMissing}</div>
      </div>
    </div>

    <!-- Matriks Kepatuhan Laporan (v2) -->
    <div class="card p-4 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 class="text-sm font-bold text-slate-800">
            Matriks Kepatuhan Inspeksi (v2) — {formatDateID(monitorDate)}
          </h3>
          <p class="text-[11px] text-slate-500">
            Ketuk sel ruangan untuk langsung membuka Operasional Shift terkait.
          </p>
        </div>
        <div class="flex flex-wrap gap-1.5 text-[11px]">
          <span class="badge-green">Kunci Ka.Ru</span>
          <span class="inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold">Selesai</span>
          <span class="badge-yellow">Draft</span>
          <span class="badge-red">Belum</span>
        </div>
      </div>

      {#if computed.unitRows.length === 0}
        <div class="py-8 text-center text-sm text-slate-500">
          Tidak ada ruangan aktif pada filter instalasi ini.
        </div>
      {:else}
        <!-- Mobile Card List -->
        <div class="space-y-2.5 md:hidden">
          {#each computed.unitRows as row (row.u.unitId)}
            <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div>
                <div class="text-sm font-bold text-slate-800">{row.u.name}</div>
                <div class="text-[11px] text-slate-500">
                  {#if row.instName}
                    <span class="text-teal-700 font-medium">{row.instName}</span>
                  {/if}
                  {#if row.instName && row.locText} • {/if}
                  {#if row.locText}
                    {row.locText}
                  {:else if !row.instName && row.u.group}
                    {row.u.group}
                  {/if}
                </div>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                {#each row.cells as cell (cell.code)}
                  {#if !cell.insp}
                    <button
                      type="button"
                      onclick={() => openShiftOps(cell.code, 'inspection')}
                      class="w-full rounded-xl border border-rose-200 bg-rose-50/70 px-2 py-2.5 text-center touch-manipulation active:scale-[0.99] transition"
                    >
                      <div class="text-[10px] font-bold uppercase text-slate-500">{cell.short} ({cell.code})</div>
                      <div class="mt-1"><span class="badge-red">Belum</span></div>
                    </button>
                  {:else}
                    <button
                      type="button"
                      onclick={() => openShiftOps(cell.code, 'inspection')}
                      class="w-full rounded-xl border {cell.cardBorder} px-2 py-2 text-center touch-manipulation active:scale-[0.99] transition"
                    >
                      <div class="text-[10px] font-bold uppercase text-slate-500">{cell.short} ({cell.code})</div>
                      <div class="mt-1"><span class={cell.badgeClass}>{cell.statusText}</span></div>
                      {#if cell.scoreLabel}
                        <div class="text-[11px] font-bold text-slate-700 mt-1">
                          {cell.scoreLabel}
                          {#if cell.criticalCount > 0}
                            <span class="text-rose-600"> • {cell.criticalCount}!</span>
                          {/if}
                        </div>
                      {/if}
                      <div class="text-[10px] text-slate-500 truncate mt-0.5">{cell.inspectorName}</div>
                    </button>
                  {/if}
                {/each}
              </div>
            </div>
          {/each}
        </div>

        <!-- Desktop Table -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Ruangan</th>
                {#each SHIFT_META as sh (sh.code)}
                  <th class="py-2 px-2 text-center">
                    {sh.label}
                    {#if computed.scheduledByShift[sh.code]}
                      <div class="text-[10px] font-semibold text-teal-700 normal-case">
                        Jaga: {computed.scheduledByShift[sh.code]}
                      </div>
                    {/if}
                  </th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each computed.unitRows as row (row.u.unitId)}
                <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                  <td class="py-2.5 px-2 font-semibold text-slate-800">
                    {row.u.name}
                    <div class="text-[11px] font-normal text-slate-400">
                      {#if row.instName}
                        <span class="text-teal-700 font-medium">{row.instName}</span>
                      {/if}
                      {#if row.instName && row.locText} • {/if}
                      {#if row.locText}
                        {row.locText}
                      {:else if !row.instName && row.u.group}
                        {row.u.group}
                      {/if}
                    </div>
                  </td>
                  {#each row.cells as cell (cell.code)}
                    <td class="py-2.5 px-2 text-center">
                      {#if !cell.insp}
                        <button
                          type="button"
                          onclick={() => openShiftOps(cell.code, 'inspection')}
                          class="badge-red hover:opacity-80 cursor-pointer"
                          title="Buka Operasional Shift {cell.short} untuk inspeksi {row.u.name}"
                        >
                          Belum
                        </button>
                      {:else}
                        <button
                          type="button"
                          onclick={() => openShiftOps(cell.code, 'inspection')}
                          class="{cell.badgeClass} hover:opacity-80 cursor-pointer"
                          title="Diinspeksi oleh {cell.inspectorName}{cell.scoreLabel ? ` • Skor ${cell.scoreLabel}` : ''}"
                        >
                          {cell.statusText}{cell.scoreLabel ? ` • ${cell.scoreLabel}` : ''}
                        </button>
                        <div class="text-[10px] text-slate-500 mt-0.5 truncate max-w-[140px] mx-auto">
                          {cell.inspectorName}
                          {#if cell.criticalCount > 0}
                            • <span class="font-semibold text-rose-600">{cell.criticalCount} kritis</span>
                          {/if}
                        </div>
                      {/if}
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
</div>
