<script>
  import { untrack } from 'svelte';
  import {
    DEFAULT_ATRIBUT_ISSUE_TAGS,
    DEFAULT_GROOMING_ISSUE_TAGS
  } from '../data/defaultInstruments.js';
  import { formatUnitLocation } from '../data/defaultUnits.js';
  import { getCurrentShiftForTime, isUserPjlpCoordinator } from '../services/adminService.js';
  import { userHasAnyRole } from '../services/authService.js';
  import {
    computeBriefingMetrics,
    getShiftBriefing,
    saveBriefingMeta,
    savePersonnelCheck
  } from '../services/briefingService.js';
  import {
    INCIDENT_CATEGORIES,
    INCIDENT_STATUSES,
    createShiftIncident
  } from '../services/incidentService.js';
  import { getDynamicPjlpServiceRoles, getDynamicRoleMeta } from '../services/roleService.js';
  import {
    SHIFT_OPTIONS,
    formatDateID,
    formatPct,
    getCurrentTimeHHMM,
    getShiftLabel,
    getTodayISO
  } from '../utils/format.js';
  import FieldInspectionView from './FieldInspectionView.svelte';
  import ShiftHandoverView from './ShiftHandoverView.svelte';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let units = $derived(appState.units || []);
  let shiftSchedules = $derived(appState.shiftSchedules);
  let institutionProfile = $derived(appState.institutionProfile);

  let canEditBriefing = $derived(userHasAnyRole(currentUser, ['supervisor', 'admin']));
  let canLogIncident = $derived(
    userHasAnyRole(currentUser, ['supervisor', 'karu', 'admin']) ||
      isUserPjlpCoordinator(currentUser, institutionProfile)
  );
  let isKaruOnly = $derived(
    currentUser?.role === 'karu' && !userHasAnyRole(currentUser, ['supervisor', 'admin', 'manajemen'])
  );
  let dynamicRoles = $derived(getDynamicPjlpServiceRoles());

  const initVals = untrack(() => {
    const info = getCurrentShiftForTime(appState.shiftSchedules);
    const karuOnly =
      appState.currentUser?.role === 'karu' &&
      !userHasAnyRole(appState.currentUser, ['supervisor', 'admin', 'manajemen']);
    const roles = getDynamicPjlpServiceRoles();
    return {
      date: appState.shiftOpsDate || info?.date || getTodayISO(),
      shift: appState.shiftOpsShift || info?.shiftCode || 'P',
      stage: appState.shiftOpsStage || (karuOnly ? 'inspection' : 'briefing'),
      expanded: roles[0]?.roleId || 'cleaner'
    };
  });

  let selectedDate = $state(initVals.date);
  let selectedShift = $state(initVals.shift);
  let activeStage = $state(initVals.stage);
  let expandedRoleId = $state(initVals.expanded);
  let showFlowGuide = $state(false);

  const SUPERVISOR_FLOW_STEPS = [
    {
      step: 1,
      stage: 'briefing',
      title: 'Briefing Awal Shift',
      desc: 'Cek kehadiran, atribut, & grooming per jenis PJLP secara kolektif multi-supervisor.',
      badge: 'Tahap 1 • Kolektif',
      branch: 'Bisa diisi bersama lintas SPV',
      color: 'bg-teal-600 text-white',
      border: 'border-teal-200 bg-white'
    },
    {
      step: 2,
      stage: 'inspection',
      title: 'Inspeksi Lapangan',
      desc: 'Berpencar menilai ruangan tugas sesuai klaim roster & menindaklanjuti komplain.',
      badge: 'Tahap 2 • Per Ruangan',
      branch: 'Verifikasi parsial oleh Ka.Ru',
      color: 'bg-amber-500 text-white',
      border: 'border-amber-200 bg-white'
    },
    {
      step: 3,
      stage: 'handover',
      title: 'Akhir Shift & Handover',
      desc: 'Rekap otomatis Tahap 1 + 2, carry-over insiden terbuka, & serah terima shift.',
      badge: 'Tahap 3 • Gabungan',
      branch: 'Cetak PDF A4 / Salin WA',
      color: 'bg-sky-600 text-white',
      border: 'border-sky-200 bg-white'
    },
    {
      step: 4,
      stage: null,
      title: 'Verifikasi & Kunci',
      desc: 'Ka.Ru memverifikasi ruangan masing-masing; Koordinator PJLP / Admin mengunci handover.',
      badge: 'Finalisasi',
      branch: 'Tercatat di Riwayat & KPI',
      color: 'bg-emerald-600 text-white',
      border: 'border-emerald-200 bg-emerald-50/40'
    }
  ];

  let loading = $state(true);
  let loadError = $state('');
  let briefing = $state(null);
  let savingRoleId = $state(null);
  let savingMeta = $state(false);
  let stageRefreshKey = $state(0);
  let CleanerPlacementViewComp = $state(null);
  let AsperPlacementViewComp = $state(null);

  $effect(() => {
    if (activeStage === 'asper_placements' && !AsperPlacementViewComp) {
      import('./AsperPlacementView.svelte').then((mod) => {
        AsperPlacementViewComp = mod.default;
      });
    }
  });

  $effect(() => {
    if (activeStage === 'cleaner_placements' && !CleanerPlacementViewComp) {
      import('./CleanerPlacementView.svelte').then((mod) => {
        CleanerPlacementViewComp = mod.default;
      });
    }
  });

  // Quick incident form state
  let showQuickIncidentForm = $state(false);
  let qincUnit = $state('');
  let qincCat = $state(INCIDENT_CATEGORIES[0] || 'Lainnya');
  let qincTime = $state(getCurrentTimeHHMM());
  let qincSpot = $state('');
  let qincRole = $state('');
  let qincStatus = $state(INCIDENT_STATUSES[0]?.id || 'Open / Eskalasi');
  let qincDetail = $state('');
  let qincAction = $state('');
  let qincPic = $state('');
  let submittingQuickInc = $state(false);

  let briefingMetrics = $derived(
    briefing ? computeBriefingMetrics(briefing.personnelChecks || []) : null
  );
  let isBriefingLocked = $derived(Boolean(briefing?.handoverValidation?.locked));
  let briefingReadOnly = $derived(
    !canEditBriefing || (isBriefingLocked && currentUser?.role !== 'admin')
  );

  let selectableIncidentUnitGroups = $derived.by(() => {
    const active = (units || []).filter((u) => u.active !== false);
    const list = isKaruOnly
      ? active.filter((u) => (currentUser?.units || []).includes(u.unitId))
      : active;
    const map = new Map();
    for (const u of list) {
      const loc = formatUnitLocation(u) || 'Lokasi belum diatur';
      if (!map.has(loc)) map.set(loc, []);
      map.get(loc).push(u);
    }
    return [...map.entries()].map(([label, items]) => ({ label, items }));
  });

  function formatShortTime(isoStr) {
    if (!isoStr) return '';
    try {
      const dt = new Date(isoStr);
      if (Number.isNaN(dt.getTime())) return '';
      return dt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  async function loadBriefing() {
    appState.shiftOpsDate = selectedDate;
    appState.shiftOpsShift = selectedShift;
    appState.shiftOpsStage = activeStage;

    loading = true;
    loadError = '';
    try {
      briefing = await getShiftBriefing(selectedDate, selectedShift, units);
    } catch (err) {
      loadError = err?.message || 'Terjadi kesalahan saat memuat briefing.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void selectedDate;
    void selectedShift;
    untrack(() => loadBriefing());
  });

  function handleStageChange(stage) {
    activeStage = stage;
    appState.shiftOpsStage = stage;
  }

  function handleRefresh() {
    stageRefreshKey += 1;
    loadBriefing();
  }

  function mutateRoleRow(roleId, updater) {
    const row = (briefing?.personnelChecks || []).find((r) => r.roleId === roleId);
    if (!row) return;
    updater(row);
    const present = Number(row.hadir || 0) + Number(row.terlambat || 0) + Number(row.backup || 0);
    row.groomingRapi = Math.min(Math.max(0, Number(row.groomingRapi || 0)), present);
    row.atributLengkap = Math.min(Math.max(0, Number(row.atributLengkap || 0)), present);
    briefing.metrics = computeBriefingMetrics(briefing.personnelChecks);
  }

  function markRoleAllOk(roleId) {
    mutateRoleRow(roleId, (row) => {
      const target = Number(row.scheduled || 0);
      if (target > 0) {
        row.hadir = target;
        row.terlambat = 0;
        row.absen = 0;
      }
      const present = Number(row.hadir || 0) + Number(row.terlambat || 0) + Number(row.backup || 0);
      row.groomingRapi = present;
      row.atributLengkap = present;
      row.groomingIssues = [];
      row.atributIssues = [];
    });
  }

  function setRoleNumericField(roleId, field, nextRaw) {
    const val = Math.max(0, Math.min(999, Math.round(Number(nextRaw) || 0)));
    mutateRoleRow(roleId, (row) => {
      row[field] = val;
      if (field === 'scheduled') {
        if (row.rosterScheduled > 0 && val === row.rosterScheduled) {
          row.scheduledSource = 'roster';
        } else if (row.plotScheduled > 0 && val === row.plotScheduled) {
          row.scheduledSource = 'ploting';
        } else {
          row.scheduledSource = 'manual_override';
        }
      }
    });
  }

  function stepRoleField(roleId, field, delta) {
    const row = (briefing?.personnelChecks || []).find((r) => r.roleId === roleId);
    if (!row) return;
    setRoleNumericField(roleId, field, Number(row[field] || 0) + delta);
  }

  function toggleRoleTag(roleId, group, tagId) {
    mutateRoleRow(roleId, (row) => {
      const list = Array.isArray(row[group]) ? [...row[group]] : [];
      const idx = list.indexOf(tagId);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(tagId);
      row[group] = list;
    });
  }

  async function handleSaveBriefingMeta() {
    if (!briefing) return;
    savingMeta = true;
    try {
      briefing = await saveBriefingMeta(
        selectedDate,
        selectedShift,
        { briefingTime: briefing.briefingTime || '', briefingNote: briefing.briefingNote || '', units },
        currentUser
      );
      callbacks.onToast('Informasi briefing berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan info briefing.', 'error');
    } finally {
      savingMeta = false;
    }
  }

  async function handleSaveRole(roleId) {
    const row = (briefing?.personnelChecks || []).find((r) => r.roleId === roleId);
    if (!row) return;
    savingRoleId = roleId;
    try {
      briefing = await savePersonnelCheck(
        selectedDate,
        selectedShift,
        $state.snapshot(row),
        {
          units,
          briefingTime: briefing.briefingTime || '',
          briefingNote: briefing.briefingNote || ''
        },
        currentUser
      );
      callbacks.onToast(`Pemeriksaan ${row.roleLabel} berhasil disimpan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan pemeriksaan briefing.', 'error');
    } finally {
      savingRoleId = null;
    }
  }

  async function handleSubmitQuickIncident() {
    if (!qincUnit) {
      callbacks.onToast('Pilih ruangan/lokasi kejadian terlebih dahulu.', 'warning');
      return;
    }
    const detail = qincDetail.trim();
    if (!detail) {
      callbacks.onToast('Kronologi singkat komplain/insiden wajib diisi.', 'warning');
      return;
    }

    const unitObj = units.find((u) => u.unitId === qincUnit);
    submittingQuickInc = true;
    try {
      await createShiftIncident(
        {
          date: selectedDate,
          shiftCode: selectedShift,
          unitId: qincUnit,
          unitName: unitObj?.name || qincUnit.toUpperCase(),
          spotDetail: qincSpot,
          time: qincTime || getCurrentTimeHHMM(),
          category: qincCat,
          relatedRoleId: qincRole,
          detail,
          action: qincAction,
          status: qincStatus,
          pic: qincPic
        },
        currentUser
      );
      showQuickIncidentForm = false;
      qincUnit = '';
      qincSpot = '';
      qincRole = '';
      qincDetail = '';
      qincAction = '';
      qincPic = '';
      qincTime = getCurrentTimeHHMM();
      stageRefreshKey += 1;
      callbacks.onToast(`Komplain di ${unitObj?.name || qincUnit} berhasil dicatat.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mencatat komplain/insiden.', 'error');
    } finally {
      submittingQuickInc = false;
    }
  }

  function getRowPresent(row) {
    return Number(row.hadir || 0) + Number(row.terlambat || 0) + Number(row.backup || 0);
  }

  function getRowCountDiff(row) {
    return (
      Number(row.hadir || 0) +
      Number(row.terlambat || 0) +
      Number(row.absen || 0) -
      Number(row.scheduled || 0)
    );
  }
</script>

<div class="space-y-4">
  <!-- Header & Selector Tanggal / Shift -->
  <div class="card p-4 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
      <div>
        <h2 class="text-base sm:text-lg font-bold text-slate-900">
          Operasional Shift Supervisor (Alur 3 Tahap)
        </h2>
        <p class="text-xs text-slate-500">
          {formatDateID(selectedDate)} • {getShiftLabel(selectedShift)}
        </p>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-2 w-full sm:w-auto">
        <input
          type="date"
          class="input-field py-2 text-xs sm:text-sm"
          bind:value={selectedDate}
        />
        <select
          class="input-field py-2 text-xs sm:text-sm touch-manipulation"
          bind:value={selectedShift}
        >
          {#each SHIFT_OPTIONS as s (s.code)}
            <option value={s.code}>{s.label}</option>
          {/each}
        </select>
        <button
          type="button"
          onclick={handleRefresh}
          class="btn-secondary touch-manipulation py-2 text-xs font-semibold"
        >
          Muat Ulang
        </button>
        <button
          type="button"
          onclick={() => (showFlowGuide = !showFlowGuide)}
          aria-expanded={showFlowGuide}
          class="btn-secondary touch-manipulation py-2 text-xs font-semibold no-print {showFlowGuide
            ? 'border-teal-500 text-teal-700 bg-teal-50'
            : ''}"
        >
          {showFlowGuide ? 'Sembunyikan Alur' : 'Lihat Alur Laporan'}
        </button>
      </div>
    </div>

    <!-- Diagram Alur Interaktif 3 Tahap (Default tersembunyi, buka lewat tombol Lihat Alur Laporan) -->
    {#if showFlowGuide}
      <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 sm:p-4 space-y-3 no-print">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs font-bold uppercase tracking-wide text-slate-700">
            Alur Pembuatan Laporan Supervisor (3 Tahap)
          </div>
          <span class="text-[11px] text-slate-500">Ketuk Tahap 1–3 untuk langsung berpindah</span>
        </div>

        <div class="flex flex-col sm:flex-row items-stretch gap-2">
          {#each SUPERVISOR_FLOW_STEPS as item, idx (item.step)}
            {#if item.stage}
              <button
                type="button"
                onclick={() => handleStageChange(item.stage)}
                class="flex-1 min-w-0 text-left rounded-xl border p-3 flex flex-col justify-between gap-1.5 shadow-sm transition touch-manipulation {item.border} {activeStage === item.stage
                  ? 'ring-2 ring-teal-500 border-teal-500'
                  : 'hover:border-teal-300'}"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <div class="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-xs font-bold {item.color}">
                      {item.step}
                    </div>
                    <div class="text-xs font-bold text-slate-800 leading-tight">{item.title}</div>
                  </div>
                  {#if activeStage === item.stage}
                    <span class="inline-flex rounded-full bg-teal-600 text-white px-2 py-0.5 text-[10px] font-bold shrink-0">
                      Aktif
                    </span>
                  {/if}
                </div>
                <p class="text-[11px] text-slate-600 leading-snug">{item.desc}</p>
                <div class="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1">
                  <span class="text-[10px] font-semibold text-teal-700">{item.badge}</span>
                  <span class="text-[10px] text-slate-400">{item.branch}</span>
                </div>
              </button>
            {:else}
              <div class="flex-1 min-w-0 rounded-xl border p-3 flex flex-col justify-between gap-1.5 shadow-sm {item.border}">
                <div class="flex items-center gap-2">
                  <div class="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-xs font-bold {item.color}">
                    {item.step}
                  </div>
                  <div class="text-xs font-bold text-slate-800 leading-tight">{item.title}</div>
                </div>
                <p class="text-[11px] text-slate-600 leading-snug">{item.desc}</p>
                <div class="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1">
                  <span class="text-[10px] font-semibold text-emerald-700">{item.badge}</span>
                  <span class="text-[10px] text-slate-400">{item.branch}</span>
                </div>
              </div>
            {/if}

            {#if idx < SUPERVISOR_FLOW_STEPS.length - 1}
              <div class="flex items-center justify-center text-slate-400 shrink-0" aria-hidden="true">
                <svg class="w-4 h-4 sm:hidden" viewBox="0 0 20 20" fill="currentColor">
                  <path fill-rule="evenodd" d="M10 3a.75.75 0 01.75.75v9.69l3.22-3.22a.75.75 0 111.06 1.06l-4.5 4.5a.75.75 0 01-1.06 0l-4.5-4.5a.75.75 0 111.06-1.06l3.22 3.22V3.75A.75.75 0 0110 3z" clip-rule="evenodd" />
                </svg>
                <svg class="w-4 h-4 hidden sm:block" viewBox="0 0 20 20" fill="currentColor">
                  <path fill-rule="evenodd" d="M3 10a.75.75 0 01.75-.75h9.69l-3.22-3.22a.75.75 0 111.06-1.06l4.5 4.5a.75.75 0 010 1.06l-4.5 4.5a.75.75 0 11-1.06-1.06l3.22-3.22H3.75A.75.75 0 013 10z" clip-rule="evenodd" />
                </svg>
              </div>
            {/if}
          {/each}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-200/80 text-[11px] text-slate-600">
          <div class="flex items-start gap-1.5">
            <span class="font-bold text-teal-700 shrink-0">•</span>
            <span><strong>Multi-Supervisor:</strong> Beberapa supervisor dalam 1 shift berkolaborasi mengisi Tahap 1 &amp; berbagi ruangan di Tahap 2.</span>
          </div>
          <div class="flex items-start gap-1.5">
            <span class="font-bold text-amber-600 shrink-0">•</span>
            <span><strong>Klaim Ruangan:</strong> Pastikan ruangan supervisi sudah dipilih di menu <strong>Roster</strong> (1 ruangan = 1 supervisor).</span>
          </div>
          <div class="flex items-start gap-1.5">
            <span class="font-bold text-rose-600 shrink-0">•</span>
            <span><strong>Komplain / Insiden:</strong> Dapat dicatat kapan saja via tombol <strong>+ Catat Komplain / Insiden</strong> dan otomatis masuk rekap Tahap 3.</span>
          </div>
        </div>
      </div>
    {/if}

    <!-- Navigasi 3 Tahap (Horizontal Scroll Mobile-First) + Tombol Cepat Komplain -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 pb-0.5 border-t border-slate-100">
      <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap -mx-1 px-1">
        <button
          type="button"
          onclick={() => handleStageChange('briefing')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 text-xs font-semibold transition {activeStage === 'briefing'
            ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
        >
          1. Briefing Awal Shift
        </button>
        <button
          type="button"
          onclick={() => handleStageChange('inspection')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 text-xs font-semibold transition {activeStage === 'inspection'
            ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
        >
          2. Inspeksi Lapangan
        </button>
        <button
          type="button"
          onclick={() => handleStageChange('handover')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 text-xs font-semibold transition {activeStage === 'handover'
            ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
        >
          3. Akhir Shift &amp; Handover
        </button>
        <button
          type="button"
          onclick={() => handleStageChange('cleaner_placements')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 text-xs font-semibold transition {activeStage === 'cleaner_placements'
            ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
        >
          Penempatan Cleaner
        </button>
        <button
          type="button"
          onclick={() => handleStageChange('asper_placements')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 text-xs font-semibold transition {activeStage === 'asper_placements'
            ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
        >
          Penempatan Asper
        </button>
      </div>

      {#if canLogIncident}
        <button
          type="button"
          onclick={() => {
            showQuickIncidentForm = !showQuickIncidentForm;
            if (showQuickIncidentForm) qincTime = getCurrentTimeHHMM();
          }}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs font-semibold text-rose-700 border-rose-200 bg-rose-50 hover:bg-rose-100 shrink-0 no-print"
        >
          {showQuickIncidentForm ? 'Tutup Form Komplain' : '+ Catat Komplain / Insiden'}
        </button>
      {/if}
    </div>
  </div>

  <!-- Panel Quick Incident -->
  {#if showQuickIncidentForm && canLogIncident}
    <div class="card p-4 border-rose-200 bg-rose-50/40 space-y-3 no-print">
      <div class="flex items-center justify-between gap-2 border-b border-rose-100 pb-2">
        <div>
          <h3 class="text-sm font-bold text-rose-900">
            Catat Komplain / Insiden 5W1H (Kapan Saja Sepanjang Shift)
          </h3>
          <p class="text-[11px] text-rose-700">
            Dapat diisi sebelum, saat, maupun sesudah inspeksi. Otomatis tampil di ruangan terkait &amp; dapat dilihat Ka.Ru.
            <strong>Larangan Privasi:</strong> Jangan tulis nama pasien, No. RM, atau NIK.
          </p>
        </div>
        <button
          type="button"
          onclick={() => (showQuickIncidentForm = false)}
          class="text-xs font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 touch-manipulation"
        >
          Tutup ✕
        </button>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label class="label-field" for="qinc-unit">
            Lokasi / Ruangan Kejadian <span class="text-rose-600">*</span>
          </label>
          <select id="qinc-unit" class="input-field touch-manipulation" bind:value={qincUnit}>
            <option value="">-- Pilih Ruangan --</option>
            {#each selectableIncidentUnitGroups as grp (grp.label)}
              <optgroup label={grp.label}>
                {#each grp.items as u (u.unitId)}
                  <option value={u.unitId}>{u.name}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
        </div>
        <div>
          <label class="label-field" for="qinc-cat">Kategori Komplain / Insiden</label>
          <select id="qinc-cat" class="input-field touch-manipulation" bind:value={qincCat}>
            {#each INCIDENT_CATEGORIES as c (c)}
              <option value={c}>{c}</option>
            {/each}
          </select>
        </div>
        <div>
          <label class="label-field" for="qinc-time">Waktu Kejadian</label>
          <input id="qinc-time" type="time" class="input-field" bind:value={qincTime} />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label class="label-field" for="qinc-spot">Titik / Sub-Lokasi (Opsional)</label>
          <input
            id="qinc-spot"
            type="text"
            class="input-field"
            placeholder="Contoh: Ruang Tunggu / Toilet Lt.1"
            bind:value={qincSpot}
          />
        </div>
        <div>
          <label class="label-field" for="qinc-role">Jenis PJLP Terkait (Opsional)</label>
          <select id="qinc-role" class="input-field touch-manipulation" bind:value={qincRole}>
            <option value="">-- Umum / Tidak Spesifik --</option>
            {#each dynamicRoles as r (r.roleId)}
              <option value={r.roleId}>{r.label}</option>
            {/each}
          </select>
        </div>
        <div>
          <label class="label-field" for="qinc-status">Status Awal</label>
          <select id="qinc-status" class="input-field touch-manipulation" bind:value={qincStatus}>
            {#each INCIDENT_STATUSES as s (s.id)}
              <option value={s.id}>{s.label}</option>
            {/each}
          </select>
        </div>
      </div>

      <div>
        <label class="label-field" for="qinc-detail">
          Kronologi Singkat (Tanpa Identitas Pasien) <span class="text-rose-600">*</span>
        </label>
        <textarea
          id="qinc-detail"
          rows="2"
          class="input-field text-xs"
          placeholder="Jelaskan kronologi kejadian tanpa mencantumkan nama pasien, No. RM, atau NIK..."
          bind:value={qincDetail}
        ></textarea>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label class="label-field" for="qinc-action">Tindak Lanjut Sementara</label>
          <input
            id="qinc-action"
            type="text"
            class="input-field"
            placeholder="Contoh: Klarifikasi langsung & pembersihan ulang segera"
            bind:value={qincAction}
          />
        </div>
        <div>
          <label class="label-field" for="qinc-pic">PIC / Eskalasi</label>
          <input
            id="qinc-pic"
            type="text"
            class="input-field"
            placeholder="Contoh: Ka.Ru / Koordinator PJLP / IPSRS"
            bind:value={qincPic}
          />
        </div>
      </div>

      <div class="flex flex-col sm:flex-row justify-end gap-2">
        <button
          type="button"
          disabled={submittingQuickInc}
          onclick={handleSubmitQuickIncident}
          class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs font-semibold"
        >
          {submittingQuickInc ? 'Menyimpan...' : 'Simpan Komplain / Insiden'}
        </button>
      </div>
    </div>
  {/if}

  <!-- Konten Tahap Aktif -->
  {#if loading}
    <div class="card p-6 text-center text-sm text-slate-500">
      Memuat data operasional shift ({formatDateID(selectedDate)} • {getShiftLabel(selectedShift)})...
    </div>
  {:else if loadError}
    <div class="card p-6 text-sm text-rose-700">
      Gagal memuat data briefing: {loadError}
    </div>
  {:else if activeStage === 'briefing' && briefing && briefingMetrics}
    <div class="space-y-4">
      {#if isBriefingLocked}
        <div class="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Shift Terkunci:</strong> Laporan shift ini telah diverifikasi oleh {briefing.handoverValidation?.closedByCoordinatorName || 'Koordinator PJLP'}.
          </span>
        </div>
      {/if}

      {#if !canEditBriefing}
        <div class="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
          <strong>Mode Baca:</strong> Anda sedang melihat hasil Briefing Awal Shift ({getShiftLabel(selectedShift)}). Pengisian dilakukan oleh Supervisor shift bertugas.
        </div>
      {:else}
        <div class="rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-900 leading-relaxed">
          <strong>Mode Kolaboratif Multi-Supervisor:</strong> Setiap kategori jenis pegawai dapat disimpan terpisah oleh supervisor yang memeriksanya tanpa saling menimpa. Target personil otomatis mengambil dari Roster / Ploting (jika ada) dan <strong>selalu dapat di-override (tulis paksa)</strong>.
        </div>
      {/if}

      <!-- Live KPI Summary -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="card p-3">
          <div class="text-[11px] font-medium text-slate-500">Kehadiran Total</div>
          <div class="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
            {formatPct(briefingMetrics.pctKehadiran)}
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            {briefingMetrics.totalHadir + briefingMetrics.totalTerlambat} / {briefingMetrics.totalScheduled || briefingMetrics.totalHadir + briefingMetrics.totalTerlambat + briefingMetrics.totalAbsen} orang
            {#if briefingMetrics.totalBackup > 0}
              <span class="text-sky-700 font-semibold">(+{briefingMetrics.totalBackup} backup)</span>
            {/if}
          </div>
        </div>
        <div class="card p-3">
          <div class="text-[11px] font-medium text-slate-500">Tepat Waktu Briefing</div>
          <div class="text-lg sm:text-xl font-bold text-teal-700 mt-0.5">
            {formatPct(briefingMetrics.pctTepatWaktu)}
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            {briefingMetrics.totalHadir} tepat • {briefingMetrics.totalTerlambat} telat • {briefingMetrics.totalAbsen} absen
          </div>
        </div>
        <div class="card p-3">
          <div class="text-[11px] font-medium text-slate-500">Grooming Rapi</div>
          <div
            class="text-lg sm:text-xl font-bold {briefingMetrics.pctGrooming >= 95 || briefingMetrics.totalPresent === 0
              ? 'text-emerald-700'
              : 'text-amber-600'} mt-0.5"
          >
            {formatPct(briefingMetrics.pctGrooming)}
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            {briefingMetrics.totalRapi} / {briefingMetrics.totalPresent} hadir
          </div>
        </div>
        <div class="card p-3">
          <div class="text-[11px] font-medium text-slate-500">Atribut Lengkap</div>
          <div
            class="text-lg sm:text-xl font-bold {briefingMetrics.pctAtribut >= 95 || briefingMetrics.totalPresent === 0
              ? 'text-emerald-700'
              : 'text-amber-600'} mt-0.5"
          >
            {formatPct(briefingMetrics.pctAtribut)}
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            {briefingMetrics.totalLengkap} / {briefingMetrics.totalPresent} hadir
          </div>
        </div>
      </div>

      <!-- Info Jam Briefing, Tim Supervisor & Catatan Umum -->
      <div class="card p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-slate-800">
            Informasi Briefing Shift ({briefingMetrics.checkedRolesCount}/{briefingMetrics.totalRolesCount} jenis pegawai diperiksa)
          </h3>
          <div class="flex flex-wrap items-center gap-1.5">
            {#if (briefing.supervisorsOnDuty || []).length === 0}
              <span class="text-[11px] text-slate-400 italic">Belum ada supervisor yang menyimpan</span>
            {:else}
              {#each briefing.supervisorsOnDuty as s (s.uid || s.name)}
                <span class="inline-flex items-center rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                  {s.name}
                </span>
              {/each}
            {/if}
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div class="sm:col-span-3">
            <label for="brf-time" class="label-field">Jam Mulai Briefing</label>
            <input
              id="brf-time"
              type="time"
              class="input-field"
              bind:value={briefing.briefingTime}
              disabled={briefingReadOnly}
            />
          </div>
          <div class="sm:col-span-6">
            <label for="brf-note" class="label-field">Arahan / Catatan Umum Briefing (Opsional)</label>
            <input
              id="brf-note"
              type="text"
              class="input-field"
              placeholder="Contoh: Pengingat fokus kebersihan toilet & kesiagaan IGD..."
              bind:value={briefing.briefingNote}
              disabled={briefingReadOnly}
            />
          </div>
          <div class="sm:col-span-3">
            {#if !briefingReadOnly}
              <button
                type="button"
                disabled={savingMeta}
                onclick={handleSaveBriefingMeta}
                class="btn-secondary touch-manipulation w-full py-2.5 sm:py-2 text-xs font-semibold"
              >
                {savingMeta ? 'Menyimpan...' : 'Simpan Info Briefing'}
              </button>
            {/if}
          </div>
        </div>
      </div>

      <!-- Daftar Pemeriksaan per Jenis Pegawai -->
      <div class="space-y-2.5">
        {#each briefing.personnelChecks || [] as row (row.roleId)}
          <div class="card overflow-hidden {row.checkedBy?.uid ? 'border-teal-200' : 'border-slate-200'}">
            <button
              type="button"
              onclick={() => (expandedRoleId = expandedRoleId === row.roleId ? '' : row.roleId)}
              class="w-full text-left px-4 py-3.5 flex items-center justify-between gap-2 touch-manipulation hover:bg-slate-50/70 transition"
            >
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold {getDynamicRoleMeta(row.roleId).badgeClass}">
                    {getDynamicRoleMeta(row.roleId).label}
                  </span>
                  {#if row.scheduledSource === 'roster'}
                    <span class="inline-flex items-center rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">Roster</span>
                  {:else if row.scheduledSource === 'ploting'}
                    <span class="inline-flex items-center rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">Ploting</span>
                  {:else}
                    <span class="inline-flex items-center rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Tulis Paksa</span>
                  {/if}
                  {#if row.checkedBy?.uid}
                    <span class="badge-green">
                      ✓ Diperiksa ({row.checkedBy.name}{formatShortTime(row.checkedAt) ? ` • ${formatShortTime(row.checkedAt)}` : ''})
                    </span>
                  {:else}
                    <span class="badge-slate">Belum diperiksa</span>
                  {/if}
                </div>
                <div class="text-xs text-slate-600 flex flex-wrap gap-x-2.5 gap-y-0.5">
                  <span>Target: <strong>{row.scheduled}</strong></span>
                  <span>
                    Hadir: <strong>{getRowPresent(row)}</strong>{row.terlambat > 0 ? ` (${row.terlambat} telat)` : ''}
                  </span>
                  <span>
                    Rapi:
                    <strong class={Math.max(0, getRowPresent(row) - Number(row.groomingRapi || 0)) > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                      {row.groomingRapi}/{getRowPresent(row)}
                    </strong>
                  </span>
                  <span>
                    Atribut:
                    <strong class={Math.max(0, getRowPresent(row) - Number(row.atributLengkap || 0)) > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                      {row.atributLengkap}/{getRowPresent(row)}
                    </strong>
                  </span>
                </div>
              </div>
              <span class="text-slate-400 text-sm font-bold shrink-0 px-1">
                {expandedRoleId === row.roleId ? '▲' : '▼'}
              </span>
            </button>

            {#if expandedRoleId === row.roleId}
              <div class="border-t border-slate-100 p-4 space-y-4 bg-slate-50/40">
                {#if !briefingReadOnly}
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="text-[11px] text-slate-500">
                      Info referensi: Roster = <strong>{row.rosterScheduled}</strong> • Ploting Ruangan = <strong>{row.plotScheduled}</strong>
                    </div>
                    <button
                      type="button"
                      onclick={() => markRoleAllOk(row.roleId)}
                      class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5 text-emerald-800 border-emerald-200 bg-emerald-50 hover:bg-emerald-100"
                    >
                      ✓ Semua Hadir, Rapi &amp; Lengkap
                    </button>
                  </div>
                {/if}

                <!-- 1. Pemeriksaan Jumlah Personil -->
                <div class="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <div class="text-xs font-bold text-slate-800">1. Pemeriksaan Jumlah Personil</div>
                    {#if row.scheduled > 0}
                      {#if getRowCountDiff(row) === 0}
                        <span class="badge-green">Cocok dengan target ({row.scheduled})</span>
                      {:else}
                        <span class="badge-yellow">
                          Selisih {getRowCountDiff(row) > 0 ? `+${getRowCountDiff(row)}` : getRowCountDiff(row)} dari target ({row.scheduled})
                        </span>
                      {/if}
                    {:else}
                      <span class="text-[11px] text-slate-400">Isi target (tulis paksa) bila roster kosong</span>
                    {/if}
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    {#each [
                      { field: 'scheduled', label: 'Target (Bisa Tulis Paksa)', accent: 'bg-amber-50/50 border-amber-300' },
                      { field: 'hadir', label: 'Hadir Tepat Waktu', accent: '' },
                      { field: 'terlambat', label: 'Terlambat', accent: '' },
                      { field: 'absen', label: 'Absen / Izin', accent: '' },
                      { field: 'backup', label: 'Pengganti / Backup', accent: '' }
                    ] as ctl (ctl.field)}
                      <div class="space-y-1">
                        <label for="brf-{row.roleId}-{ctl.field}" class="block text-[11px] font-semibold text-slate-600">
                          {ctl.label}
                        </label>
                        <div class="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={briefingReadOnly}
                            onclick={() => stepRoleField(row.roleId, ctl.field, -1)}
                            aria-label="Kurangi {ctl.label}"
                            class="stepper-btn shrink-0 touch-manipulation {briefingReadOnly ? 'opacity-40 pointer-events-none' : ''}"
                          >
                            −
                          </button>
                          <input
                            id="brf-{row.roleId}-{ctl.field}"
                            type="number"
                            min="0"
                            max="999"
                            inputmode="numeric"
                            class="input-field text-center font-bold px-1.5 py-2 {ctl.accent}"
                            value={Number(row[ctl.field] || 0)}
                            onchange={(e) => setRoleNumericField(row.roleId, ctl.field, e.currentTarget.value)}
                            disabled={briefingReadOnly}
                          />
                          <button
                            type="button"
                            disabled={briefingReadOnly}
                            onclick={() => stepRoleField(row.roleId, ctl.field, 1)}
                            aria-label="Tambah {ctl.label}"
                            class="stepper-btn shrink-0 touch-manipulation {briefingReadOnly ? 'opacity-40 pointer-events-none' : ''}"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    {/each}
                  </div>
                </div>

                <!-- 2. Kualitas Grooming & 3. Kelengkapan Atribut -->
                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <!-- Grooming -->
                  <div
                    class="rounded-xl border {Math.max(0, getRowPresent(row) - Number(row.groomingRapi || 0)) > 0
                      ? 'border-amber-300 bg-amber-50/30'
                      : 'border-slate-200 bg-white'} p-3.5 space-y-3"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <div class="text-xs font-bold text-slate-800">2. Kualitas Grooming</div>
                      <span
                        class="text-xs font-semibold {Math.max(0, getRowPresent(row) - Number(row.groomingRapi || 0)) > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'}"
                      >
                        {Math.max(0, getRowPresent(row) - Number(row.groomingRapi || 0)) > 0
                          ? `${Math.max(0, getRowPresent(row) - Number(row.groomingRapi || 0))} tidak rapi`
                          : 'Semua rapi'}
                      </span>
                    </div>

                    <div class="space-y-1">
                      <label for="brf-{row.roleId}-groomingRapi" class="block text-[11px] font-semibold text-slate-600">
                        Jumlah Grooming Rapi (maks. {getRowPresent(row)})
                      </label>
                      <div class="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={briefingReadOnly}
                          onclick={() => stepRoleField(row.roleId, 'groomingRapi', -1)}
                          aria-label="Kurangi Jumlah Grooming Rapi"
                          class="stepper-btn shrink-0 touch-manipulation {briefingReadOnly ? 'opacity-40 pointer-events-none' : ''}"
                        >
                          −
                        </button>
                        <input
                          id="brf-{row.roleId}-groomingRapi"
                          type="number"
                          min="0"
                          max={getRowPresent(row)}
                          inputmode="numeric"
                          class="input-field text-center font-bold px-1.5 py-2"
                          value={Number(row.groomingRapi || 0)}
                          onchange={(e) => setRoleNumericField(row.roleId, 'groomingRapi', e.currentTarget.value)}
                          disabled={briefingReadOnly}
                        />
                        <button
                          type="button"
                          disabled={briefingReadOnly}
                          onclick={() => stepRoleField(row.roleId, 'groomingRapi', 1)}
                          aria-label="Tambah Jumlah Grooming Rapi"
                          class="stepper-btn shrink-0 touch-manipulation {briefingReadOnly ? 'opacity-40 pointer-events-none' : ''}"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {#if Math.max(0, getRowPresent(row) - Number(row.groomingRapi || 0)) > 0 || (row.groomingIssues || []).length > 0 || row.groomingNote}
                      <div class="space-y-2 pt-1">
                        <div class="text-[11px] font-semibold text-amber-800">Pilih temuan grooming (opsional):</div>
                        <div class="flex flex-wrap gap-1.5">
                          {#each DEFAULT_GROOMING_ISSUE_TAGS as tag (tag.id)}
                            <button
                              type="button"
                              disabled={briefingReadOnly}
                              onclick={() => toggleRoleTag(row.roleId, 'groomingIssues', tag.id)}
                              class="touch-manipulation rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition {(row.groomingIssues || []).includes(tag.id)
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'} {briefingReadOnly ? 'opacity-60 pointer-events-none' : ''}"
                            >
                              {tag.label}
                            </button>
                          {/each}
                        </div>
                        <textarea
                          rows="2"
                          class="input-field text-xs"
                          placeholder="Catat nama staf / area & temuan grooming untuk pembinaan..."
                          bind:value={row.groomingNote}
                          disabled={briefingReadOnly}
                        ></textarea>
                      </div>
                    {/if}
                  </div>

                  <!-- Atribut -->
                  <div
                    class="rounded-xl border {Math.max(0, getRowPresent(row) - Number(row.atributLengkap || 0)) > 0
                      ? 'border-amber-300 bg-amber-50/30'
                      : 'border-slate-200 bg-white'} p-3.5 space-y-3"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <div class="text-xs font-bold text-slate-800">3. Kelengkapan Atribut</div>
                      <span
                        class="text-xs font-semibold {Math.max(0, getRowPresent(row) - Number(row.atributLengkap || 0)) > 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'}"
                      >
                        {Math.max(0, getRowPresent(row) - Number(row.atributLengkap || 0)) > 0
                          ? `${Math.max(0, getRowPresent(row) - Number(row.atributLengkap || 0))} tidak lengkap`
                          : 'Semua lengkap'}
                      </span>
                    </div>

                    <div class="space-y-1">
                      <label for="brf-{row.roleId}-atributLengkap" class="block text-[11px] font-semibold text-slate-600">
                        Jumlah Atribut Lengkap (maks. {getRowPresent(row)})
                      </label>
                      <div class="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={briefingReadOnly}
                          onclick={() => stepRoleField(row.roleId, 'atributLengkap', -1)}
                          aria-label="Kurangi Jumlah Atribut Lengkap"
                          class="stepper-btn shrink-0 touch-manipulation {briefingReadOnly ? 'opacity-40 pointer-events-none' : ''}"
                        >
                          −
                        </button>
                        <input
                          id="brf-{row.roleId}-atributLengkap"
                          type="number"
                          min="0"
                          max={getRowPresent(row)}
                          inputmode="numeric"
                          class="input-field text-center font-bold px-1.5 py-2"
                          value={Number(row.atributLengkap || 0)}
                          onchange={(e) => setRoleNumericField(row.roleId, 'atributLengkap', e.currentTarget.value)}
                          disabled={briefingReadOnly}
                        />
                        <button
                          type="button"
                          disabled={briefingReadOnly}
                          onclick={() => stepRoleField(row.roleId, 'atributLengkap', 1)}
                          aria-label="Tambah Jumlah Atribut Lengkap"
                          class="stepper-btn shrink-0 touch-manipulation {briefingReadOnly ? 'opacity-40 pointer-events-none' : ''}"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {#if Math.max(0, getRowPresent(row) - Number(row.atributLengkap || 0)) > 0 || (row.atributIssues || []).length > 0 || row.atributNote}
                      <div class="space-y-2 pt-1">
                        <div class="text-[11px] font-semibold text-amber-800">Pilih kekurangan atribut (opsional):</div>
                        <div class="flex flex-wrap gap-1.5">
                          {#each DEFAULT_ATRIBUT_ISSUE_TAGS as tag (tag.id)}
                            <button
                              type="button"
                              disabled={briefingReadOnly}
                              onclick={() => toggleRoleTag(row.roleId, 'atributIssues', tag.id)}
                              class="touch-manipulation rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition {(row.atributIssues || []).includes(tag.id)
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'} {briefingReadOnly ? 'opacity-60 pointer-events-none' : ''}"
                            >
                              {tag.label}
                            </button>
                          {/each}
                        </div>
                        <textarea
                          rows="2"
                          class="input-field text-xs"
                          placeholder="Catat nama staf / area & atribut yang kurang..."
                          bind:value={row.atributNote}
                          disabled={briefingReadOnly}
                        ></textarea>
                      </div>
                    {/if}
                  </div>
                </div>

                {#if !briefingReadOnly}
                  <div class="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={savingRoleId === row.roleId}
                      onclick={() => handleSaveRole(row.roleId)}
                      class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs sm:text-sm"
                    >
                      {savingRoleId === row.roleId
                        ? 'Menyimpan...'
                        : `Simpan Pemeriksaan ${getDynamicRoleMeta(row.roleId).label}`}
                    </button>
                  </div>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {:else if activeStage === 'inspection'}
    <FieldInspectionView
      {selectedDate}
      {selectedShift}
      {currentUser}
      {units}
      refreshKey={stageRefreshKey}
      {callbacks}
    />
  {:else if activeStage === 'handover'}
    {#key `${selectedDate}:${selectedShift}:${stageRefreshKey}`}
      <ShiftHandoverView
        {selectedDate}
        {selectedShift}
        {briefing}
        {currentUser}
        {units}
        {institutionProfile}
        onBriefingUpdated={(next) => {
          briefing = next;
        }}
        {callbacks}
      />
    {/key}
  {:else if activeStage === 'cleaner_placements'}
    {#if CleanerPlacementViewComp}
      {#key `${selectedDate}:${selectedShift}:${stageRefreshKey}`}
        <CleanerPlacementViewComp
          state={appState}
          {callbacks}
          initialDate={selectedDate}
          initialShift={selectedShift}
        />
      {/key}
    {:else}
      <div class="card p-8 text-center text-sm text-slate-500">
        Memuat modul Penempatan Harian Cleaner...
      </div>
    {/if}
  {:else if activeStage === 'asper_placements'}
    {#if AsperPlacementViewComp}
      {#key `${selectedDate}:${selectedShift}:${stageRefreshKey}`}
        <AsperPlacementViewComp
          state={appState}
          {callbacks}
          initialDate={selectedDate}
          initialShift={selectedShift}
        />
      {/key}
    {:else}
      <div class="card p-8 text-center text-sm text-slate-500">
        Memuat modul Penempatan Harian Asper...
      </div>
    {/if}
  {/if}
</div>
