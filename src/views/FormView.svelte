<script>
  import { onMount, untrack } from 'svelte';
  import { formatUnitLocation } from '../data/defaultUnits.js';
  import {
    CHECKLIST_STATUSES,
    FINDING_CATEGORIES,
    clearLocalDraft,
    createEmptyReport,
    readLocalDraft,
    writeLocalDraft
  } from '../lib/reportDefaults.js';
  import { computePlanMetrics, queryDailyActivityPlans } from '../services/activityService.js';
  import {
    DEFAULT_SHIFT_SCHEDULES,
    SHIFT_INPUT_GRACE_HOURS,
    getCurrentShiftForTime,
    getShiftInputWindow,
    getShiftSchedules
  } from '../services/adminService.js';
  import {
    canCreateReport,
    canEditReport,
    isFullAccessRole,
    userHasAnyRole
  } from '../services/authService.js';
  import {
    deleteFileRecord,
    getCachedFileUrl,
    resolveFileUrls,
    uploadFile
  } from '../services/fileService.js';
  import {
    getLatestReportForUnit,
    getSubmittedUnitsForDateShift,
    saveShiftReport
  } from '../services/reportService.js';
  import {
    addDaysISO,
    getNextShiftReceiverFromRoster,
    getRosterByDate,
    getUserScheduledShifts
  } from '../services/rosterService.js';
  import { confirmDialog, successAlert } from '../utils/dialog.js';
  import { buildWhatsAppText, copyToClipboard } from '../utils/exporters.js';
  import {
    SHIFT_OPTIONS,
    escapeHtml,
    formatDateID,
    formatPct,
    getCurrentTimeHHMM,
    getShiftLabel,
    getTodayISO
  } from '../utils/format.js';
  import {
    checkSdmAnomalyWarnings,
    clampNonNegativeInt,
    computeReportMetrics,
    normalizeSdmRow
  } from '../utils/kpi.js';

  let { state: appState, callbacks } = $props();

  function buildInitialReport() {
    const user = appState.currentUser;
    const active = (appState.units || []).filter((u) => u.active !== false);
    const allowed = isFullAccessRole(user?.role)
      ? active
      : active.filter((u) => (user?.units || []).includes(u.unitId));
    const base = appState.draftReport
      ? structuredClone($state.snapshot(appState.draftReport))
      : createEmptyReport(allowed[0] || active[0], user, appState.shiftSchedules || DEFAULT_SHIFT_SCHEDULES);
    base.sdm = (base.sdm || []).map((row) => normalizeSdmRow(row));
    base.conditions = base.conditions || {
      cleanliness: 'Bersih',
      facility: 'Tidak Ada Kerusakan',
      security: 'Aman'
    };
    base.briefing = base.briefing || { hadir: 0, terlambat: 0, absen: 0, note: '' };
    base.checklist = base.checklist || [];
    base.findings = base.findings || [];
    base.validation = base.validation || {
      receiverName: '',
      managerName: '',
      approvedByUid: null,
      approvedAt: null,
      locked: false
    };
    return base;
  }

  let report = $state(untrack(() => buildInitialReport()));
  let shiftSchedules = $state(untrack(() => appState.shiftSchedules || DEFAULT_SHIFT_SCHEDULES));
  let shiftSchedulesLoaded = false;

  let autosaveTime = $state('');
  let savedLocalDraft = $state(null);
  let latestUnitReport = $state(null);
  let pjlpShiftPlans = $state([]);
  let rosterReceiverHint = $state(false);

  let rosterLoaded = $state(false);
  let rosterMyShifts = $state([]);
  let rosterMyRoomIds = $state([]);
  let submittedUnitsSet = $state(new Set());
  let overnightYesterdayM = $state(null);
  let shiftWindow = $state({ valid: false, isOpen: true });

  let saving = $state(false);
  let uploadingPhotoIdx = $state(null);
  let resolvedPhotoUrls = $state({});

  let currentUser = $derived(appState.currentUser);
  let users = $derived(appState.users || []);
  let installations = $derived(appState.installations || []);
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));
  let allowedUnits = $derived(
    isFullAccessRole(currentUser?.role)
      ? activeUnits
      : activeUnits.filter((u) => (currentUser?.units || []).includes(u.unitId))
  );
  let isAdmin = $derived(currentUser?.role === 'admin');
  let isEditingExisting = $derived(Boolean(report.id));
  let readOnly = $derived(
    isEditingExisting ? !canEditReport(currentUser, report) : !canCreateReport(currentUser)
  );

  let metrics = $derived(computeReportMetrics(report));
  let sdmWarnings = $derived(checkSdmAnomalyWarnings(report.sdm));

  let isNonAdminNew = $derived(!isAdmin && !readOnly && !isEditingExisting);
  let isOnDuty = $derived(rosterMyShifts.includes(report.shiftCode));
  let isScheduledOnDate = $derived(isAdmin || isOnDuty);
  let isNoRosterShiftsOnDate = $derived(isNonAdminNew && rosterLoaded && rosterMyShifts.length === 0);
  let isNotScheduledForSelectedShift = $derived(
    !isAdmin && !readOnly && rosterLoaded && rosterMyShifts.length > 0 && !isOnDuty
  );
  let isOutsideShiftWindow = $derived(
    !isAdmin && !readOnly && rosterLoaded && isOnDuty && shiftWindow?.valid && !shiftWindow.isOpen
  );
  let isMissingDutyRooms = $derived(
    isNonAdminNew && rosterLoaded && isOnDuty && rosterMyRoomIds.length === 0
  );

  let saveDisabled = $derived(
    saving ||
      isNoRosterShiftsOnDate ||
      isNotScheduledForSelectedShift ||
      isMissingDutyRooms ||
      isOutsideShiftWindow
  );

  let saveButtonLabel = $derived.by(() => {
    if (saving) return 'Menyimpan...';
    if (isNoRosterShiftsOnDate || isNotScheduledForSelectedShift) return 'Tidak Terjadwal Jaga';
    if (isMissingDutyRooms) return 'Pilih Ruangan di Roster Dulu';
    if (isOutsideShiftWindow) {
      return shiftWindow.status === 'before'
        ? `Mulai Pukul ${shiftWindow.startTime}`
        : 'Waktu Input Berakhir';
    }
    return 'Simpan Laporan';
  });

  let shiftOptionsToShow = $derived.by(() => {
    if (isNonAdminNew && rosterLoaded) {
      return rosterMyShifts;
    }
    if (!isAdmin && isEditingExisting && rosterMyShifts.includes(report.shiftCode)) {
      return rosterMyShifts;
    }
    return SHIFT_OPTIONS.map((s) => s.code);
  });

  let unitGroups = $derived.by(() => {
    const list =
      isNonAdminNew && rosterLoaded && isOnDuty
        ? rosterMyRoomIds.map((id) => activeUnits.find((u) => u.unitId === id)).filter(Boolean)
        : allowedUnits;
    const map = new Map();
    for (const u of list) {
      const loc = formatUnitLocation(u) || 'Lokasi belum diatur';
      if (!map.has(loc)) map.set(loc, []);
      map.get(loc).push(u);
    }
    return [...map.entries()].map(([label, items]) => ({ label, items }));
  });

  let unitNameMap = $derived(Object.fromEntries(activeUnits.map((u) => [u.unitId, u.name])));

  let shiftScheduleCards = $derived(
    ['P', 'S', 'M'].map((code) => {
      const sched = shiftSchedules[code] || DEFAULT_SHIFT_SCHEDULES[code];
      const w = getShiftInputWindow(report.date || getTodayISO(), code, shiftSchedules);
      return {
        code,
        label: sched.label,
        start: sched.start,
        end: sched.end,
        isSel: code === report.shiftCode && isScheduledOnDate,
        deadlineLabel: w.valid ? `${w.deadlineTime}${w.deadlineCrossesDay ? ' (+1 hr)' : ''}` : '-'
      };
    })
  );

  let openPrevFindings = $derived(
    (latestUnitReport?.findings || []).filter((f) => f.status !== 'Closed')
  );
  let hasPrevHandover = $derived(Boolean(String(latestUnitReport?.handover || '').trim()));

  let supervisorOptions = $derived.by(() => {
    const list = users
      .filter((u) => userHasAnyRole(u, ['supervisor']))
      .map((u) => u.displayName || u.username || '')
      .filter(Boolean);
    const cur = String(report.validation?.receiverName || '').trim();
    if (cur && !list.includes(cur)) {
      return [cur, ...list];
    }
    return list;
  });

  let managerOptions = $derived.by(() => {
    const list = users
      .filter((u) => userHasAnyRole(u, ['karu', 'manajemen']))
      .map((u) => {
        const roles = Array.isArray(u.roles) ? u.roles : [u.role];
        const roleLabel =
          roles.includes('karu') && roles.includes('manajemen')
            ? 'Ka.Ru / Manajemen'
            : roles.includes('karu')
              ? 'Ka.Ru'
              : 'Manajemen';
        return {
          name: u.displayName || u.username || '',
          roleLabel
        };
      })
      .filter((u) => u.name);
    const cur = String(report.validation?.managerName || '').trim();
    if (cur && !list.some((m) => m.name === cur)) {
      return [{ name: cur, roleLabel: '' }, ...list];
    }
    return list;
  });

  function getUnitMeta(u) {
    const inst = installations.find((i) => i.installationId === u.installationId);
    return inst ? inst.name : u.group || '-';
  }

  function formatShiftOptionLabel(code) {
    const sched = shiftSchedules[code] || DEFAULT_SHIFT_SCHEDULES[code];
    return `${getShiftLabel(code)} (${sched.start}–${sched.end})`;
  }

  function syncDraft(persistLocal = true) {
    const snapshot = $state.snapshot(report);
    snapshot.metrics = computeReportMetrics(snapshot);
    callbacks.onDraftChange(snapshot);
    if (persistLocal && !readOnly && !snapshot.id) {
      writeLocalDraft(currentUser?.uid, snapshot);
      autosaveTime = getCurrentTimeHHMM();
    }
  }

  function applySdmValue(idx, field, nextVal) {
    const val = clampNonNegativeInt(nextVal);
    if (field === 'total') {
      const prevTotal = report.sdm[idx].total;
      report.sdm[idx].total = val;
      if (report.sdm[idx].rapi === prevTotal) report.sdm[idx].rapi = val;
      else if (report.sdm[idx].rapi > val) report.sdm[idx].rapi = val;
      if (report.sdm[idx].lengkap === prevTotal) report.sdm[idx].lengkap = val;
      else if (report.sdm[idx].lengkap > val) report.sdm[idx].lengkap = val;
    } else {
      report.sdm[idx][field] = Math.min(val, report.sdm[idx].total);
    }
    syncDraft();
  }

  function stepSdm(idx, field, delta) {
    const cur = report.sdm[idx][field] || 0;
    applySdmValue(idx, field, Math.max(0, cur + delta));
  }

  function setChecklistStatus(idx, status) {
    report.checklist[idx].status = status;
    syncDraft();
  }

  function setBriefingField(field, val) {
    report.briefing[field] = clampNonNegativeInt(val);
    syncDraft();
  }

  function setAllBriefingHadir() {
    const m = computeReportMetrics(report);
    report.briefing.hadir = m.totalSDM;
    report.briefing.terlambat = 0;
    report.briefing.absen = 0;
    syncDraft();
  }

  function addFinding() {
    report.findings.push({
      id: `f_${Date.now()}`,
      time: getCurrentTimeHHMM(),
      category: 'Komplain Pasien',
      detail: '',
      action: '',
      status: 'Open / Eskalasi',
      pic: ''
    });
    syncDraft();
  }

  function removeFinding(idx) {
    report.findings.splice(idx, 1);
    syncDraft();
  }

  function getFindingPhotoUrl(f) {
    if (f.photoFileId) {
      return resolvedPhotoUrls[f.photoFileId] || getCachedFileUrl(f.photoFileId) || f.photoDataUrl || '';
    }
    return f.photoDataUrl || '';
  }

  async function resolveAllFindingPhotos() {
    const uncached = (report.findings || [])
      .map((f) => f.photoFileId)
      .filter((id) => id && !getCachedFileUrl(id) && !resolvedPhotoUrls[id]);
    if (uncached.length === 0) return;
    try {
      const urlMap = await resolveFileUrls(uncached);
      resolvedPhotoUrls = { ...resolvedPhotoUrls, ...urlMap };
    } catch {
      // Abaikan
    }
  }

  async function handleFindingPhotoUpload(idx, e) {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadingPhotoIdx = idx;
    try {
      const oldFileId = report.findings[idx].photoFileId;
      const uploaded = await uploadFile(
        file,
        {
          module: 'shift_report_finding',
          entityId: report.id || null,
          unitId: report.unitId,
          date: report.date,
          originalName: file.name
        },
        currentUser
      );
      report.findings[idx].photoFileId = uploaded.fileId;
      delete report.findings[idx].photoDataUrl;
      if (uploaded.url) {
        resolvedPhotoUrls = { ...resolvedPhotoUrls, [uploaded.fileId]: uploaded.url };
      } else {
        await resolveAllFindingPhotos();
      }
      if (oldFileId && oldFileId !== uploaded.fileId) {
        deleteFileRecord(oldFileId).catch(() => {});
      }
      syncDraft();
      callbacks.onToast('Foto bukti berhasil diunggah & disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
    } finally {
      uploadingPhotoIdx = null;
      e.target.value = '';
    }
  }

  function removeFindingPhoto(idx) {
    const oldFileId = report.findings[idx].photoFileId;
    report.findings[idx].photoFileId = '';
    delete report.findings[idx].photoDataUrl;
    syncDraft();
    if (oldFileId) {
      deleteFileRecord(oldFileId).catch(() => {});
    }
  }

  function copyPrevSdm() {
    if (!latestUnitReport?.sdm) return;
    const prevById = Object.fromEntries(latestUnitReport.sdm.map((r) => [r.id, r]));
    report.sdm = report.sdm.map((row) => {
      const prev = prevById[row.id];
      const total = prev ? clampNonNegativeInt(prev.total) : row.total;
      return {
        ...row,
        total,
        rapi: total,
        lengkap: total,
        note: ''
      };
    });
    syncDraft();
    callbacks.onToast('Jumlah SDM disalin dari shift terakhir. Sesuaikan bila ada anomali.', 'success');
  }

  function switchReportUnit(newUnit) {
    if (!newUnit) return;
    report.unitId = newUnit.unitId;
    report.unit = newUnit.name;
    report.checklist = (newUnit.checklistItems || []).map((c) => ({
      id: c.id,
      label: c.label,
      status: 'Baik',
      note: ''
    }));
    report.sdm = (newUnit.sdmCategories || []).map((c) => ({
      id: c.id,
      label: c.label,
      total: 0,
      rapi: 0,
      lengkap: 0,
      note: ''
    }));
    syncDraft();
    loadPreviousUnitContext();
    loadPjlpShiftSummary();
  }

  function handleUnitChange(e) {
    const newUnit = activeUnits.find((u) => u.unitId === e.target.value);
    if (!newUnit) return;
    switchReportUnit(newUnit);
    refreshDutyRoomsBanner();
  }

  function handleDutyRoomClick(targetUnitId) {
    if (!targetUnitId || targetUnitId === report.unitId) return;
    const newUnit = activeUnits.find((u) => u.unitId === targetUnitId);
    if (!newUnit) return;
    switchReportUnit(newUnit);
    refreshDutyRoomsBanner();
  }

  function handleDateChange() {
    syncDraft();
    autoFillReceiverFromRoster(true);
    refreshDutyRoomsBanner();
    loadPjlpShiftSummary();
  }

  function handleShiftChange() {
    report.shift = getShiftLabel(report.shiftCode);
    syncDraft();
    autoFillReceiverFromRoster(true);
    refreshDutyRoomsBanner();
    loadPjlpShiftSummary();
  }

  function switchToYesterdayM() {
    if (!overnightYesterdayM) return;
    report.date = overnightYesterdayM.dateISO;
    report.shiftCode = 'M';
    report.shift = getShiftLabel('M');
    syncDraft();
    autoFillReceiverFromRoster(true);
    refreshDutyRoomsBanner();
    loadPjlpShiftSummary();
  }

  function restoreDraft() {
    if (!savedLocalDraft?.report) return;
    const restored = structuredClone($state.snapshot(savedLocalDraft.report));
    restored.sdm = (restored.sdm || []).map((row) => normalizeSdmRow(row));
    report = restored;
    savedLocalDraft = null;
    syncDraft(false);
    resolveAllFindingPhotos();
    loadPreviousUnitContext();
    loadPjlpShiftSummary();
    refreshDutyRoomsBanner();
    callbacks.onToast('Draft berhasil dipulihkan.', 'success');
  }

  function discardDraft() {
    clearLocalDraft(currentUser?.uid);
    savedLocalDraft = null;
  }

  async function loadPreviousUnitContext() {
    latestUnitReport = null;
    if (!report.unitId) return;
    try {
      latestUnitReport = await getLatestReportForUnit(report.unitId, report.id, currentUser);
    } catch {
      latestUnitReport = null;
    }
  }

  async function loadPjlpShiftSummary() {
    pjlpShiftPlans = [];
    if (!report.date) return;
    try {
      const allDayPlans = await queryDailyActivityPlans({ date: report.date });
      pjlpShiftPlans = allDayPlans.filter(
        (p) => p.roleId !== 'supervisor' && (!report.shiftCode || p.shiftCode === report.shiftCode)
      );
    } catch {
      pjlpShiftPlans = [];
    }
  }

  async function autoFillReceiverFromRoster(force = false) {
    if (readOnly) return;
    if (!force && report.validation?.receiverName) return;
    try {
      const nextSpv = await getNextShiftReceiverFromRoster(report.date, report.shiftCode);
      if (nextSpv?.name) {
        report.validation.receiverName = nextSpv.name;
        rosterReceiverHint = true;
        syncDraft();
      } else {
        rosterReceiverHint = false;
      }
    } catch {
      rosterReceiverHint = false;
    }
  }

  async function refreshDutyRoomsBanner() {
    try {
      if (!shiftSchedulesLoaded) {
        shiftSchedules = await getShiftSchedules();
        shiftSchedulesLoaded = true;
      }

      const rosterDoc = await getRosterByDate(report.date);
      const myShifts = getUserScheduledShifts(rosterDoc, currentUser?.uid);
      rosterMyShifts = myShifts;
      overnightYesterdayM = null;

      if (isNonAdminNew && myShifts.length === 0) {
        rosterMyRoomIds = [];
        shiftWindow = { valid: false, isOpen: false };
        if (report.date === getTodayISO()) {
          const yesterdayISO = addDaysISO(report.date, -1);
          const yesterdayRoster = await getRosterByDate(yesterdayISO).catch(() => null);
          const yesterdayShifts = getUserScheduledShifts(yesterdayRoster, currentUser?.uid);
          const yesterdayMWin = yesterdayShifts.includes('M')
            ? getShiftInputWindow(yesterdayISO, 'M', shiftSchedules)
            : null;
          if (yesterdayMWin?.valid && yesterdayMWin.isOpen) {
            overnightYesterdayM = { dateISO: yesterdayISO, deadlineTime: yesterdayMWin.deadlineTime };
          }
        }
        rosterLoaded = true;
        return;
      }

      if (isNonAdminNew && myShifts.length > 0 && !myShifts.includes(report.shiftCode)) {
        const currentByTime = getCurrentShiftForTime(shiftSchedules);
        const preferredShift = myShifts.includes(currentByTime.shiftCode)
          ? currentByTime.shiftCode
          : myShifts.find((code) => getShiftInputWindow(report.date, code, shiftSchedules).isOpen) ||
            myShifts[0];
        report.shiftCode = preferredShift;
        report.shift = getShiftLabel(preferredShift);
        syncDraft();
        autoFillReceiverFromRoster(true);
      }

      const win = getShiftInputWindow(report.date, report.shiftCode, shiftSchedules);
      shiftWindow = win;

      const onDutyNow = myShifts.includes(report.shiftCode);
      if (!onDutyNow) {
        rosterMyRoomIds = [];
        rosterLoaded = true;
        return;
      }

      const shiftMap = rosterDoc?.assignments?.[report.shiftCode] || {};
      const myRoomIds = Object.entries(shiftMap)
        .filter(([, owner]) => owner?.uid === currentUser?.uid)
        .map(([unitId]) => unitId);
      rosterMyRoomIds = myRoomIds;

      if (isNonAdminNew && myRoomIds.length > 0 && !myRoomIds.includes(report.unitId)) {
        const firstAssigned = activeUnits.find((u) => u.unitId === myRoomIds[0]);
        if (firstAssigned) {
          switchReportUnit(firstAssigned);
        }
      }

      if (myRoomIds.length > 0) {
        submittedUnitsSet = await getSubmittedUnitsForDateShift(
          report.date,
          report.shiftCode,
          currentUser
        ).catch(() => new Set());
      } else {
        submittedUnitsSet = new Set();
      }

      rosterLoaded = true;
    } catch {
      rosterLoaded = true;
    }
  }

  async function handleResetForm() {
    const okReset = await confirmDialog({
      title: 'Reset Form?',
      text: 'Reset seluruh isian form ke kosong?',
      confirmText: 'Ya, Reset',
      icon: 'warning',
      danger: true
    });
    if (!okReset) return;
    clearLocalDraft(currentUser?.uid);
    const currentUnitCfg = allowedUnits.find((u) => u.unitId === report.unitId) || allowedUnits[0];
    const fresh = createEmptyReport(currentUnitCfg, currentUser, shiftSchedules);
    fresh.sdm = (fresh.sdm || []).map((row) => normalizeSdmRow(row));
    report = fresh;
    savedLocalDraft = null;
    autosaveTime = '';
    callbacks.onDraftChange(structuredClone(fresh));
    loadPreviousUnitContext();
    refreshDutyRoomsBanner();
  }

  async function handleCopyWa() {
    const ok = await copyToClipboard(buildWhatsAppText($state.snapshot(report)));
    callbacks.onToast(
      ok ? 'Ringkasan WhatsApp berhasil disalin!' : 'Gagal menyalin teks.',
      ok ? 'success' : 'error'
    );
  }

  function handleGoPreview() {
    syncDraft();
    callbacks.onNavigate('preview');
  }

  function handleBackToLaporan() {
    syncDraft();
    callbacks.onNavigate('history', { subTab: 'reports' });
  }

  async function handleSaveReport() {
    const warnings = checkSdmAnomalyWarnings(report.sdm);
    if (warnings.length > 0) {
      const proceed = await confirmDialog({
        title: 'Perhatian Anomali SDM',
        html: `
          <div class="text-left text-sm space-y-2">
            <ul class="list-disc pl-5 text-xs text-slate-700 space-y-0.5">
              ${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
            </ul>
            <p class="text-xs text-slate-600">Tetap simpan laporan tanpa melengkapi keterangan anomali?</p>
          </div>
        `,
        confirmText: 'Tetap Simpan',
        icon: 'warning'
      });
      if (!proceed) return;
    }

    saving = true;
    try {
      const saved = await saveShiftReport($state.snapshot(report), currentUser);
      clearLocalDraft(currentUser?.uid);
      savedLocalDraft = null;
      const cloned = structuredClone(saved);
      cloned.sdm = (cloned.sdm || []).map((row) => normalizeSdmRow(row));
      report = cloned;
      callbacks.onDraftChange(saved);
      callbacks.onReportSaved(saved);
      await successAlert({
        title: 'Laporan Berhasil Disimpan!',
        html: `
          <div class="text-sm text-slate-700 space-y-1">
            <p>Laporan shift untuk <strong>${escapeHtml(saved.unit || saved.unitId)}</strong> telah tersimpan.</p>
            <p class="text-xs text-slate-500">${escapeHtml(formatDateID(saved.date))} • Shift ${escapeHtml(saved.shift || saved.shiftCode)}</p>
          </div>
        `,
        confirmText: 'OK'
      });
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan laporan.', 'error');
    } finally {
      saving = false;
      await refreshDutyRoomsBanner();
    }
  }

  onMount(() => {
    syncDraft(false);
    resolveAllFindingPhotos();

    // Cek Auto-Save Draft di HP (khusus laporan baru yang masih kosong)
    if (!readOnly && !isEditingExisting) {
      const saved = readLocalDraft(currentUser?.uid);
      const curM = computeReportMetrics(report);
      const isCurrentBlank =
        curM.totalSDM === 0 && !report.handover && (report.findings || []).length === 0;
      if (saved?.report && isCurrentBlank) {
        const savedM = computeReportMetrics(saved.report);
        const hasSavedData =
          savedM.totalSDM > 0 ||
          Boolean(saved.report.handover) ||
          (saved.report.findings || []).length > 0;
        if (hasSavedData) {
          savedLocalDraft = saved;
        }
      }
    }

    loadPreviousUnitContext();
    loadPjlpShiftSummary();
    autoFillReceiverFromRoster(false);
    refreshDutyRoomsBanner();
  });
</script>

<div class="space-y-4 pb-24 sm:pb-6">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <button
      type="button"
      onclick={handleBackToLaporan}
      class="btn-secondary text-xs sm:text-sm py-2.5 touch-manipulation"
    >
      &larr; Kembali ke Laporan
    </button>
    <h2 class="text-sm sm:text-base font-bold text-slate-800">
      {readOnly ? 'Detail Laporan Shift' : report.id ? 'Edit Laporan Shift' : 'Input Laporan Shift'}
    </h2>
  </div>

  {#if readOnly}
    <div class="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
      <strong>Mode Baca Saja:</strong>
      {report.validation?.locked
        ? 'Laporan ini telah dikunci/disetujui oleh Ka.Ru atau Admin.'
        : 'Role Anda (Manajemen) hanya memiliki akses baca.'}
    </div>
  {/if}

  <!-- Live KPI Header (Compact di HP) -->
  <div class="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-3">
    <div class="card p-2.5 sm:p-3.5 text-center sm:text-left">
      <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Total SDM</div>
      <div class="text-lg sm:text-2xl font-bold text-slate-800 mt-0.5">{metrics.totalSDM}</div>
    </div>
    <div class="card p-2.5 sm:p-3.5 text-center sm:text-left">
      <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Grooming</div>
      <div class="text-lg sm:text-2xl font-bold text-teal-700 mt-0.5">{formatPct(metrics.pctRapi)}</div>
    </div>
    <div class="card p-2.5 sm:p-3.5 text-center sm:text-left">
      <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Atribut</div>
      <div class="text-lg sm:text-2xl font-bold text-indigo-700 mt-0.5">{formatPct(metrics.pctLengkap)}</div>
    </div>
    <div class="card p-2.5 sm:p-3.5 text-center sm:text-left col-span-2 sm:col-span-1">
      <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Briefing Tepat</div>
      <div class="text-lg sm:text-2xl font-bold text-emerald-700 mt-0.5">{formatPct(metrics.pctBriefing)}</div>
    </div>
    <div class="card p-2.5 sm:p-3.5 text-center sm:text-left col-span-1">
      <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Temuan</div>
      <div class="text-lg sm:text-2xl font-bold text-rose-700 mt-0.5">{metrics.openFindings}/{metrics.totalFindings}</div>
    </div>
  </div>

  {#if metrics.openFindings > 0}
    <div class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800">
      Terdapat {metrics.openFindings} temuan belum selesai (Open / In Progress) yang perlu menjadi perhatian handover shift berikutnya.
    </div>
  {/if}

  <!-- Info Jam Kerja Shift -->
  <div class="card p-3 sm:p-3.5 bg-slate-50/80 border-slate-200 space-y-2 text-xs">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="font-bold text-slate-800">
        Jam Kerja Shift
        <span class="font-normal text-slate-500">
          • Input laporan mulai jam masuk s/d {SHIFT_INPUT_GRACE_HOURS} jam setelah keluar shift
        </span>
      </div>
      <div>
        {#if !isAdmin && !isScheduledOnDate}
          <span class="badge-slate">Tidak terjadwal pada tanggal ini</span>
        {:else if shiftWindow?.valid}
          {#if shiftWindow.isOpen}
            <span class="badge-green">
              Input Dibuka: {shiftWindow.startTime}–{shiftWindow.deadlineTime}{shiftWindow.deadlineCrossesDay ? ' (+1 hr)' : ''}
            </span>
          {:else if shiftWindow.status === 'before'}
            <span class="badge-yellow">
              Belum Dibuka (Mulai {shiftWindow.startTime}){isAdmin ? ' • Admin Bebas' : ''}
            </span>
          {:else}
            <span class="badge-red">
              Waktu Input Berakhir (Batas {shiftWindow.deadlineTime}{shiftWindow.deadlineCrossesDay ? ' (+1 hr)' : ''}){isAdmin ? ' • Admin Bebas' : ''}
            </span>
          {/if}
        {/if}
      </div>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {#each shiftScheduleCards as card (card.code)}
        <div
          class="rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 {card.isSel
            ? 'border-teal-500 bg-teal-50/70 text-teal-950'
            : 'border-slate-200 bg-white text-slate-700'}"
        >
          <div>
            <span class="font-bold">{card.label}</span>
            <span class="ml-1 font-mono text-[11px]">{card.start}–{card.end}</span>
          </div>
          <span class="text-[11px] {card.isSel ? 'text-teal-800 font-semibold' : 'text-slate-500'}">
            s/d {card.deadlineLabel}
          </span>
        </div>
      {/each}
    </div>
  </div>

  <!-- Banner Ruangan Supervisi -->
  {#if rosterLoaded && isOnDuty}
    <div class="rounded-xl bg-teal-50 border border-teal-200 px-3.5 py-2.5 text-xs text-teal-900 space-y-2">
      {#if rosterMyRoomIds.length === 0}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>
            Anda terjadwal jaga <strong>Shift {report.shift}</strong> ({formatDateID(report.date)}), namun belum memilih ruangan supervisi.
          </span>
          <button
            type="button"
            onclick={() => callbacks.onNavigate('roster')}
            class="btn-primary text-xs px-3 py-1.5 touch-manipulation"
          >
            Pilih Ruangan di Roster
          </button>
        </div>
      {:else}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Ruangan Supervisi Anda ({report.shift}):</strong>
            <span class="badge-green ml-1">
              {rosterMyRoomIds.filter((id) => submittedUnitsSet.has(id)).length}/{rosterMyRoomIds.length} selesai
            </span>
          </span>
          <button
            type="button"
            onclick={() => callbacks.onNavigate('roster')}
            class="btn-secondary text-xs px-2.5 py-1 touch-manipulation"
          >
            Ubah Pilihan
          </button>
        </div>
        <div class="flex flex-wrap gap-1.5">
          {#each rosterMyRoomIds as uid (uid)}
            <button
              type="button"
              onclick={() => handleDutyRoomClick(uid)}
              class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors touch-manipulation {uid === report.unitId
                ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                : submittedUnitsSet.has(uid)
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  : 'bg-white text-slate-700 border-slate-300 hover:border-teal-500'}"
            >
              <span>{submittedUnitsSet.has(uid) ? '✓' : '○'}</span>
              <span>{unitNameMap[uid] || uid}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <!-- Banner Blokir Roster -->
  {#if isNoRosterShiftsOnDate}
    <div class="rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-3 text-xs sm:text-sm text-rose-800 flex flex-wrap items-center justify-between gap-2">
      <div>
        <strong>Akses Input Dibatasi:</strong> Anda tidak terjadwal jaga di Roster pada tanggal <strong>{formatDateID(report.date)}</strong>. Hanya petugas yang berjaga di roster (atau Admin) yang dapat menginput laporan.
      </div>
      <div class="flex flex-wrap items-center gap-2">
        {#if overnightYesterdayM}
          <button
            type="button"
            onclick={switchToYesterdayM}
            class="btn-primary text-xs px-3 py-1.5 shrink-0 touch-manipulation"
          >
            Isi Shift Malam {formatDateID(overnightYesterdayM.dateISO)} (s/d {overnightYesterdayM.deadlineTime})
          </button>
        {/if}
        <button
          type="button"
          onclick={() => callbacks.onNavigate('roster')}
          class="btn-secondary text-xs px-3 py-1.5 shrink-0 touch-manipulation"
        >
          Lihat Roster Jaga
        </button>
      </div>
    </div>
  {:else if isNotScheduledForSelectedShift}
    <div class="rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-3 text-xs sm:text-sm text-rose-800 flex flex-wrap items-center justify-between gap-2">
      <div>
        <strong>Akses Input Dibatasi:</strong> Anda tidak terjadwal jaga di Roster pada tanggal <strong>{formatDateID(report.date)}</strong> shift <strong>{report.shift}</strong>. Hanya petugas yang berjaga di roster (atau Admin) yang dapat menginput laporan.
      </div>
      <button
        type="button"
        onclick={() => callbacks.onNavigate('roster')}
        class="btn-secondary text-xs px-3 py-1.5 shrink-0 touch-manipulation"
      >
        Lihat Roster Jaga
      </button>
    </div>
  {/if}

  <!-- Banner Jendela Waktu Shift -->
  {#if isOutsideShiftWindow}
    <div
      class="rounded-xl border px-3.5 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2 {shiftWindow.status === 'before'
        ? 'bg-amber-50 border-amber-300 text-amber-900'
        : 'bg-rose-50 border-rose-300 text-rose-800'}"
    >
      <div>
        <strong>{shiftWindow.status === 'before' ? 'Belum Masuk Waktu Input:' : 'Waktu Input Laporan Berakhir:'}</strong>
        {#if shiftWindow.status === 'before'}
          Laporan Shift <strong>{shiftWindow.label}</strong> ({shiftWindow.startTime}–{shiftWindow.endTime}) tanggal <strong>{formatDateID(report.date)}</strong> baru dapat diinput mulai pukul <strong>{shiftWindow.startTime}</strong> sampai <strong>{shiftWindow.deadlineCrossesDay ? `${shiftWindow.deadlineTime} (${formatDateID(shiftWindow.deadlineDateISO)})` : shiftWindow.deadlineTime}</strong> ({SHIFT_INPUT_GRACE_HOURS} jam setelah keluar shift).
        {:else}
          Batas input laporan Shift <strong>{shiftWindow.label}</strong> ({shiftWindow.startTime}–{shiftWindow.endTime}) tanggal <strong>{formatDateID(report.date)}</strong> adalah pukul <strong>{shiftWindow.deadlineCrossesDay ? `${shiftWindow.deadlineTime} (${formatDateID(shiftWindow.deadlineDateISO)})` : shiftWindow.deadlineTime}</strong> ({SHIFT_INPUT_GRACE_HOURS} jam setelah keluar shift).
        {/if}
      </div>
    </div>
  {/if}

  <!-- Banner Pulihkan Draft Lokal -->
  {#if savedLocalDraft}
    <div class="rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
      <span>
        Ditemukan draft otomatis ({savedLocalDraft.report?.unit || savedLocalDraft.report?.unitId}, tersimpan pukul {savedLocalDraft.savedAt
          ? new Date(savedLocalDraft.savedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          : ''}).
      </span>
      <div class="flex gap-1.5">
        <button type="button" onclick={restoreDraft} class="btn-primary text-xs px-3 py-1.5 touch-manipulation">
          Pulihkan Draft
        </button>
        <button type="button" onclick={discardDraft} class="btn-secondary text-xs px-2.5 py-1.5 touch-manipulation">
          Abaikan
        </button>
      </div>
    </div>
  {/if}

  <!-- Kartu Handover Shift Sebelumnya -->
  {#if latestUnitReport && (hasPrevHandover || openPrevFindings.length > 0)}
    <div class="card p-3.5 border-amber-200 bg-amber-50/50 space-y-2 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-1 border-b border-amber-200 pb-1.5">
        <span class="font-bold text-amber-900">
          Handover Shift Sebelumnya — {latestUnitReport.unit || latestUnitReport.unitId}
        </span>
        <span class="text-[11px] text-amber-700">
          {formatDateID(latestUnitReport.date)} • {latestUnitReport.shift} ({latestUnitReport.supervisor?.name || '-'})
        </span>
      </div>
      {#if hasPrevHandover}
        <div class="text-slate-800 whitespace-pre-line">
          <strong>Catatan:</strong> {latestUnitReport.handover}
        </div>
      {/if}
      {#if openPrevFindings.length > 0}
        <div class="space-y-1">
          <div class="font-semibold text-rose-700">Temuan Belum Selesai ({openPrevFindings.length}):</div>
          <ul class="list-disc pl-4 space-y-0.5 text-slate-700">
            {#each openPrevFindings as pf, i (pf.id || i)}
              <li>
                <strong>[{pf.status}]</strong> {pf.category}: {pf.detail}
                {#if pf.pic}<em>(PIC: {pf.pic})</em>{/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>
  {/if}

  <!-- Ringkasan Laporan Petugas PJLP -->
  {#if pjlpShiftPlans.length > 0}
    <div class="card p-3.5 border-teal-200 bg-teal-50/40 space-y-2 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="font-bold text-teal-900">
            Ringkasan Laporan Petugas PJLP — {formatDateID(report.date)} (Shift {report.shiftCode || '-'})
          </span>
          <span class="ml-1 text-teal-700">
            • {pjlpShiftPlans.length} petugas tercatat ({pjlpShiftPlans.filter((p) => p.status === 'submitted' || p.status === 'approved').length} terkirim/disetujui)
          </span>
        </div>
        <button
          type="button"
          onclick={() => callbacks.onNavigate('history', { subTab: 'pjlp_activities' })}
          class="text-teal-700 font-semibold hover:underline"
        >
          Lihat &amp; Verifikasi →
        </button>
      </div>
      <div class="flex flex-wrap gap-1.5">
        {#each pjlpShiftPlans.slice(0, 12) as p (p.id || p.planId)}
          <span
            class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] {p.status === 'approved'
              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
              : p.status === 'submitted'
                ? 'bg-sky-100 text-sky-800 border-sky-200'
                : 'bg-white text-slate-700 border-slate-200'}"
          >
            <strong class="uppercase">{p.roleId}</strong>: {p.userName || '-'}
            <span class="font-mono">({computePlanMetrics(p).achievementPct}%)</span>
          </span>
        {/each}
      </div>
    </div>
  {/if}

  <!-- Bagian A -->
  <section class="card p-3.5 sm:p-5 space-y-3.5">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
      <div>
        <h2 class="text-sm sm:text-base font-bold text-slate-800">A. Identitas Shift & Kondisi Umum</h2>
        <p class="text-xs text-slate-500 mt-0.5">
          Supervisor: <span class="font-semibold text-slate-700">{report.supervisor?.name || currentUser?.displayName || currentUser?.username}</span>
        </p>
      </div>
      <div class="flex items-center gap-1.5">
        {#if autosaveTime}
          <span class="text-[10px] font-medium text-slate-400">Draft tersimpan otomatis {autosaveTime}</span>
        {/if}
        {#if isEditingExisting}
          <span class="badge-slate text-[11px]">Edit: {report.id}</span>
        {:else}
          <span class="badge-green text-[11px]">Laporan Baru</span>
        {/if}
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <div>
        <label class="label-field" for="field-unit">Ruangan / Unit</label>
        <select
          id="field-unit"
          class="input-field"
          value={report.unitId}
          onchange={handleUnitChange}
          disabled={readOnly || isNoRosterShiftsOnDate || isMissingDutyRooms}
        >
          {#if isNoRosterShiftsOnDate}
            <option value="">-- Tidak terjadwal di Roster --</option>
          {:else if isMissingDutyRooms}
            <option value="">-- Belum ada ruangan dipilih di Roster Jaga --</option>
          {:else}
            {#each unitGroups as grp (grp.label)}
              <optgroup label={grp.label}>
                {#each grp.items as u (u.unitId)}
                  <option value={u.unitId}>{u.name} ({getUnitMeta(u)})</option>
                {/each}
              </optgroup>
            {/each}
          {/if}
        </select>
      </div>

      <div class="grid grid-cols-2 gap-2.5 sm:contents">
        <div>
          <label class="label-field" for="field-date">Tanggal Shift</label>
          <input
            id="field-date"
            type="date"
            class="input-field"
            bind:value={report.date}
            oninput={handleDateChange}
            disabled={readOnly}
          />
        </div>
        <div>
          <label class="label-field" for="field-shift">Shift</label>
          <select
            id="field-shift"
            class="input-field"
            bind:value={report.shiftCode}
            onchange={handleShiftChange}
            disabled={readOnly || isNoRosterShiftsOnDate}
          >
            {#if isNoRosterShiftsOnDate}
              <option value="">-- Tidak terjadwal shift di Roster --</option>
            {:else}
              {#each shiftOptionsToShow as code (code)}
                <option value={code}>{formatShiftOptionLabel(code)}</option>
              {/each}
            {/if}
          </select>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5 sm:contents">
        <div>
          <label class="label-field" for="field-time">Waktu Lapor</label>
          <input
            id="field-time"
            type="time"
            class="input-field"
            bind:value={report.reportTime}
            oninput={() => syncDraft()}
            disabled={readOnly}
          />
        </div>
        <div class="sm:hidden">
          <label class="label-field" for="field-clean-m">Kebersihan</label>
          <select
            id="field-clean-m"
            class="input-field"
            bind:value={report.conditions.cleanliness}
            onchange={() => syncDraft()}
            disabled={readOnly}
          >
            {#each ['Bersih', 'Cukup Bersih', 'Kurang Bersih'] as v (v)}
              <option value={v}>{v}</option>
            {/each}
          </select>
        </div>
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div class="hidden sm:block">
        <label class="label-field" for="field-clean">Kebersihan Umum</label>
        <select
          id="field-clean"
          class="input-field"
          bind:value={report.conditions.cleanliness}
          onchange={() => syncDraft()}
          disabled={readOnly}
        >
          {#each ['Bersih', 'Cukup Bersih', 'Kurang Bersih'] as v (v)}
            <option value={v}>{v}</option>
          {/each}
        </select>
      </div>
      <div class="grid grid-cols-2 gap-2.5 sm:contents">
        <div>
          <label class="label-field" for="field-facility">Fasilitas</label>
          <select
            id="field-facility"
            class="input-field"
            bind:value={report.conditions.facility}
            onchange={() => syncDraft()}
            disabled={readOnly}
          >
            {#each ['Tidak Ada Kerusakan', 'Kerusakan Ringan', 'Kerusakan Berat'] as v (v)}
              <option value={v}>{v}</option>
            {/each}
          </select>
        </div>
        <div>
          <label class="label-field" for="field-security">Keamanan</label>
          <select
            id="field-security"
            class="input-field"
            bind:value={report.conditions.security}
            onchange={() => syncDraft()}
            disabled={readOnly}
          >
            {#each ['Aman', 'Perlu Perhatian', 'Terjadi Gangguan'] as v (v)}
              <option value={v}>{v}</option>
            {/each}
          </select>
        </div>
      </div>
    </div>
  </section>

  <!-- Bagian B -->
  <section class="card p-3.5 sm:p-5 space-y-3">
    <div class="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
      <div>
        <h2 class="text-sm sm:text-base font-bold text-slate-800">B. Kepatuhan SDM (Grooming & Atribut)</h2>
        <p class="text-xs text-slate-500 mt-1">
          <strong>Legenda:</strong> Asper = Asisten Perawat • Cleaner = Kebersihan • Keamanan = Satpam • Non-Asper = Porter, Pramusaji & staf penunjang lain.
        </p>
      </div>
      {#if !readOnly && latestUnitReport}
        <button
          type="button"
          onclick={copyPrevSdm}
          class="btn-secondary text-xs px-2.5 py-1.5 shrink-0 touch-manipulation"
        >
          Salin SDM Shift Terakhir
        </button>
      {/if}
    </div>

    {#if sdmWarnings.length > 0}
      <div class="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800">
        <div class="font-semibold mb-1">Perhatian — Keterangan Anomali SDM belum diisi:</div>
        <ul class="list-disc pl-4 space-y-0.5">
          {#each sdmWarnings as w, i (i)}
            <li>{w}</li>
          {/each}
        </ul>
      </div>
    {/if}

    <div class="space-y-2.5">
      {#each report.sdm as row, idx (row.id || idx)}
        <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-3.5 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-bold text-slate-800">{row.label}</div>
            <div class="flex items-center gap-1.5">
              <span
                class="text-[11px] font-semibold px-2 py-0.5 rounded-full {row.total - row.rapi > 0
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-slate-100 text-slate-500'}"
              >
                Tdk Rapi: {row.total - row.rapi}
              </span>
              <span
                class="text-[11px] font-semibold px-2 py-0.5 rounded-full {row.total - row.lengkap > 0
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-slate-100 text-slate-500'}"
              >
                Tdk Lkp: {row.total - row.lengkap}
              </span>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-12 gap-2.5 items-end">
            {#each [
              { field: 'total', title: 'Total SDM', max: null },
              { field: 'rapi', title: 'Grooming Rapi', max: row.total },
              { field: 'lengkap', title: 'Atribut Lengkap', max: row.total }
            ] as f (f.field)}
              <div class="lg:col-span-2">
                <label class="block text-[11px] font-semibold text-slate-600 mb-1" for="sdm-{idx}-{f.field}">
                  {f.title}
                </label>
                <div class="flex items-center gap-1">
                  {#if !readOnly}
                    <button
                      type="button"
                      class="stepper-btn touch-manipulation"
                      aria-label="Kurangi {f.title}"
                      onclick={() => stepSdm(idx, f.field, -1)}
                    >
                      −
                    </button>
                  {/if}
                  <input
                    id="sdm-{idx}-{f.field}"
                    type="number"
                    inputmode="numeric"
                    min="0"
                    max={f.max !== null ? f.max : undefined}
                    class="input-field text-center font-semibold px-1.5"
                    value={row[f.field]}
                    oninput={(e) => applySdmValue(idx, f.field, e.currentTarget.value)}
                    disabled={readOnly}
                  />
                  {#if !readOnly}
                    <button
                      type="button"
                      class="stepper-btn touch-manipulation"
                      aria-label="Tambah {f.title}"
                      onclick={() => stepSdm(idx, f.field, 1)}
                    >
                      +
                    </button>
                  {/if}
                </div>
              </div>
            {/each}

            <div class="sm:col-span-3 lg:col-span-6">
              <label class="block text-[11px] font-semibold text-slate-600 mb-1" for="sdm-note-{idx}">
                Keterangan Anomali
              </label>
              <input
                id="sdm-note-{idx}"
                type="text"
                class="input-field {(row.total - row.rapi > 0 || row.total - row.lengkap > 0) && !String(row.note || '').trim()
                  ? 'border-amber-400 bg-amber-50/40'
                  : ''}"
                placeholder="Nama staf & jenis kekurangan (jika ada)..."
                bind:value={row.note}
                oninput={() => syncDraft()}
                disabled={readOnly}
              />
            </div>
          </div>
        </div>
      {/each}
    </div>
  </section>

  <!-- Bagian C -->
  <section class="card p-3.5 sm:p-5 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
      <h2 class="text-sm sm:text-base font-bold text-slate-800">C. Kehadiran Briefing Shift</h2>
      <div class="flex items-center gap-2">
        {#if !readOnly}
          <button
            type="button"
            onclick={setAllBriefingHadir}
            class="text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg px-2.5 py-1.5 touch-manipulation"
          >
            Semua Hadir
          </button>
        {/if}
        <span class={metrics.briefingMatch ? 'badge-green' : 'badge-red'}>
          {metrics.briefingMatch
            ? `Cocok (${metrics.briefingTotal}/${metrics.totalSDM})`
            : `Cek ulang (${metrics.briefingTotal} ≠ ${metrics.totalSDM})`}
        </span>
      </div>
    </div>

    <div class="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
      <div>
        <label class="label-field" for="brief-hadir">Hadir</label>
        <input
          id="brief-hadir"
          type="number"
          inputmode="numeric"
          min="0"
          class="input-field text-center font-semibold"
          value={report.briefing.hadir}
          oninput={(e) => setBriefingField('hadir', e.currentTarget.value)}
          disabled={readOnly}
        />
      </div>
      <div>
        <label class="label-field" for="brief-terlambat">Terlambat</label>
        <input
          id="brief-terlambat"
          type="number"
          inputmode="numeric"
          min="0"
          class="input-field text-center font-semibold"
          value={report.briefing.terlambat}
          oninput={(e) => setBriefingField('terlambat', e.currentTarget.value)}
          disabled={readOnly}
        />
      </div>
      <div>
        <label class="label-field" for="brief-absen">Absen</label>
        <input
          id="brief-absen"
          type="number"
          inputmode="numeric"
          min="0"
          class="input-field text-center font-semibold"
          value={report.briefing.absen}
          oninput={(e) => setBriefingField('absen', e.currentTarget.value)}
          disabled={readOnly}
        />
      </div>
      <div class="col-span-3 sm:col-span-1">
        <label class="label-field" for="brief-note">Catatan Briefing</label>
        <input
          id="brief-note"
          type="text"
          class="input-field"
          placeholder="Nama staf terlambat/absen & alasan"
          bind:value={report.briefing.note}
          oninput={() => syncDraft()}
          disabled={readOnly}
        />
      </div>
    </div>
  </section>

  <!-- Bagian D -->
  <section class="card p-3.5 sm:p-5 space-y-3">
    <div class="border-b border-slate-100 pb-2.5">
      <h2 class="text-sm sm:text-base font-bold text-slate-800">D. Ceklis Kritis ({report.unit})</h2>
      <p class="text-xs text-slate-500 mt-0.5">Ketuk status kondisi pada setiap item ceklis ruangan.</p>
    </div>
    <div class="space-y-2.5">
      {#each report.checklist as item, idx (item.id || idx)}
        <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5 md:space-y-0 md:grid md:grid-cols-12 md:gap-3 md:items-center">
          <div class="md:col-span-5 text-sm font-medium text-slate-800 leading-snug">{item.label}</div>
          <div class="md:col-span-4 grid grid-cols-3 gap-1.5" role="group" aria-label="Status {item.label}">
            {#each CHECKLIST_STATUSES as st (st.value)}
              <button
                type="button"
                onclick={() => setChecklistStatus(idx, st.value)}
                disabled={readOnly}
                class="rounded-lg border px-2 py-2 text-xs font-semibold transition-colors touch-manipulation {item.status === st.value
                  ? st.activeClass
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'}"
              >
                {st.short}
              </button>
            {/each}
          </div>
          <div class="md:col-span-3">
            <input
              type="text"
              class="input-field"
              placeholder="Catatan (opsional)"
              bind:value={item.note}
              oninput={() => syncDraft()}
              disabled={readOnly}
            />
          </div>
        </div>
      {/each}
    </div>
  </section>

  <!-- Bagian E -->
  <section class="card p-3.5 sm:p-5 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
      <div>
        <h2 class="text-sm sm:text-base font-bold text-slate-800">E. Temuan & Komplain (5W1H)</h2>
        <p class="text-xs text-rose-600 font-medium mt-0.5">
          Zero Patient PII: Dilarang menulis nama pasien, No. RM, atau NIK.
        </p>
      </div>
      {#if !readOnly}
        <button
          type="button"
          onclick={addFinding}
          class="btn-secondary text-xs w-full sm:w-auto py-2.5 sm:py-2 touch-manipulation"
        >
          + Tambah Temuan
        </button>
      {/if}
    </div>

    <div class="space-y-3">
      {#if report.findings.length === 0}
        <div class="text-sm text-slate-500 text-center py-4 border border-dashed border-slate-300 rounded-xl">
          Belum ada temuan atau komplain pada shift ini.
        </div>
      {:else}
        {#each report.findings as f, idx (f.id || idx)}
          <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-slate-600 uppercase">Temuan #{idx + 1}</span>
              {#if !readOnly}
                <button
                  type="button"
                  onclick={() => removeFinding(idx)}
                  class="text-xs font-semibold text-rose-600 hover:text-rose-800 px-2 py-1 rounded hover:bg-rose-50 touch-manipulation"
                >
                  Hapus
                </button>
              {/if}
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div>
                <label class="label-field" for="f-time-{idx}">Waktu</label>
                <input
                  id="f-time-{idx}"
                  type="time"
                  class="input-field"
                  bind:value={f.time}
                  oninput={() => syncDraft()}
                  disabled={readOnly}
                />
              </div>
              <div class="col-span-1">
                <label class="label-field" for="f-status-{idx}">Status</label>
                <select
                  id="f-status-{idx}"
                  class="input-field"
                  bind:value={f.status}
                  onchange={() => syncDraft()}
                  disabled={readOnly}
                >
                  {#each ['Open / Eskalasi', 'In Progress', 'Closed'] as s (s)}
                    <option value={s}>{s}</option>
                  {/each}
                </select>
              </div>
              <div class="col-span-2 sm:col-span-1">
                <label class="label-field" for="f-cat-{idx}">Kategori</label>
                <select
                  id="f-cat-{idx}"
                  class="input-field"
                  bind:value={f.category}
                  onchange={() => syncDraft()}
                  disabled={readOnly}
                >
                  {#each FINDING_CATEGORIES as c (c)}
                    <option value={c}>{c}</option>
                  {/each}
                </select>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label class="label-field" for="f-detail-{idx}">Kronologi 5W1H (Tanpa PII Pasien)</label>
                <textarea
                  id="f-detail-{idx}"
                  rows="2"
                  class="input-field"
                  placeholder="Kronologi singkat tanpa nama pasien, No. RM, atau NIK..."
                  bind:value={f.detail}
                  oninput={() => syncDraft()}
                  disabled={readOnly}
                ></textarea>
              </div>
              <div>
                <label class="label-field" for="f-action-{idx}">Tindak Lanjut</label>
                <textarea
                  id="f-action-{idx}"
                  rows="2"
                  class="input-field"
                  placeholder="Tindakan yang sudah dilakukan / eskalasi..."
                  bind:value={f.action}
                  oninput={() => syncDraft()}
                  disabled={readOnly}
                ></textarea>
              </div>
            </div>

            <div>
              <label class="label-field" for="f-pic-{idx}">PIC / Penanggung Jawab</label>
              <input
                id="f-pic-{idx}"
                type="text"
                class="input-field"
                placeholder="Contoh: Ka.Ru IGD / IPSRS / Humas"
                bind:value={f.pic}
                oninput={() => syncDraft()}
                disabled={readOnly}
              />
            </div>

            <div class="pt-1 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="label-field mb-0">Foto Bukti Temuan (Opsional, Kamera HP)</span>
                {#if !readOnly}
                  <div class="flex items-center gap-2">
                    <label class="btn-secondary text-xs px-2.5 py-1.5 cursor-pointer touch-manipulation">
                      <span>
                        {#if uploadingPhotoIdx === idx}
                          Mengunggah...
                        {:else if f.photoFileId || f.photoDataUrl}
                          Ganti Foto
                        {:else}
                          Ambil / Pilih Foto
                        {/if}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        class="hidden"
                        disabled={uploadingPhotoIdx === idx}
                        onchange={(e) => handleFindingPhotoUpload(idx, e)}
                      />
                    </label>
                    {#if f.photoFileId || f.photoDataUrl}
                      <button
                        type="button"
                        onclick={() => removeFindingPhoto(idx)}
                        class="text-xs font-semibold text-rose-600 hover:underline touch-manipulation"
                      >
                        Hapus Foto
                      </button>
                    {/if}
                  </div>
                {/if}
              </div>

              {#if getFindingPhotoUrl(f)}
                <img
                  src={getFindingPhotoUrl(f)}
                  alt="Bukti temuan #{idx + 1}"
                  class="max-h-44 rounded-lg border border-slate-200 object-contain bg-white"
                />
              {:else if f.photoFileId}
                <div class="text-xs text-slate-500 italic">Memuat foto bukti...</div>
              {/if}
            </div>
          </div>
        {/each}
      {/if}
    </div>
  </section>

  <!-- Bagian F -->
  <section class="card p-3.5 sm:p-5 space-y-3.5">
    <h2 class="text-sm sm:text-base font-bold text-slate-800 border-b border-slate-100 pb-2.5">
      F. Handover & Pengesahan
    </h2>
    <div>
      <label class="label-field" for="field-handover">Catatan Handover Shift Berikutnya</label>
      <textarea
        id="field-handover"
        rows="3"
        class="input-field"
        placeholder="Tuliskan hal penting yang perlu dipantau shift berikutnya..."
        bind:value={report.handover}
        oninput={() => syncDraft()}
        disabled={readOnly}
      ></textarea>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <div class="flex items-center justify-between gap-2 mb-1">
          <label class="label-field mb-0" for="field-receiver">
            Nama Penerima Shift Berikutnya (Supervisor)
          </label>
          {#if rosterReceiverHint}
            <span class="text-[10px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full">
              Dari Roster
            </span>
          {/if}
        </div>
        <select
          id="field-receiver"
          class="input-field"
          bind:value={report.validation.receiverName}
          onchange={() => syncDraft()}
          disabled={readOnly}
        >
          <option value="">-- Pilih Supervisor Penerima Shift --</option>
          {#each supervisorOptions as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
      </div>

      <div>
        <label class="label-field" for="field-manager">Nama Kepala Ruangan / Manajemen</label>
        <select
          id="field-manager"
          class="input-field"
          bind:value={report.validation.managerName}
          onchange={() => syncDraft()}
          disabled={readOnly}
        >
          <option value="">-- Pilih Kepala Ruangan / Manajemen --</option>
          {#each managerOptions as m (m.name)}
            <option value={m.name}>{m.roleLabel ? `${m.name} (${m.roleLabel})` : m.name}</option>
          {/each}
        </select>
      </div>
    </div>
  </section>

  <!-- Responsive Sticky Bottom Action Bar -->
  <div class="fixed bottom-0 left-0 right-0 sm:static bg-white/95 backdrop-blur border-t sm:border border-slate-200 sm:rounded-xl p-3 sm:p-4 shadow-lg sm:shadow-sm z-20">
    <div class="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
      {#if !readOnly}
        <button
          type="button"
          onclick={handleSaveReport}
          disabled={saveDisabled}
          class="btn-primary w-full sm:w-auto sm:order-2 px-5 py-2.5 touch-manipulation"
        >
          {saveButtonLabel}
        </button>
      {/if}
      <div class="grid {readOnly ? 'grid-cols-2' : 'grid-cols-3'} sm:flex gap-2 sm:order-1">
        {#if !readOnly}
          <button
            type="button"
            onclick={handleResetForm}
            class="btn-secondary text-xs sm:text-sm px-2 sm:px-3.5 py-2.5 sm:py-2 touch-manipulation"
          >
            Reset
          </button>
        {/if}
        <button
          type="button"
          onclick={handleCopyWa}
          class="btn-secondary text-xs sm:text-sm px-2 sm:px-3.5 py-2.5 sm:py-2 touch-manipulation"
        >
          Salin WA
        </button>
        <button
          type="button"
          onclick={handleGoPreview}
          class="btn-secondary text-xs sm:text-sm px-2 sm:px-3.5 py-2.5 sm:py-2 touch-manipulation"
        >
          Pratinjau
        </button>
      </div>
    </div>
  </div>
</div>
