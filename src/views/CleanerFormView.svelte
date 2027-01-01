<script>
  import { untrack } from 'svelte';
  import CleanerPlacementPickerModal from '../components/CleanerPlacementPickerModal.svelte';
  import {
    CLEANER_LOCATION_TYPES,
    FACILITY_ISSUE_CATEGORIES,
    FACILITY_ISSUE_URGENCIES,
    buildTemplateCleanerLocations,
    formatUnitLocation,
    getDynamicLocationConfig,
    normalizeBuildingId,
    normalizeFloor
  } from '../data/defaultUnits.js';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    getRoleShiftSchedules,
    getShiftsForRole,
    recordAuditLog
  } from '../services/adminService.js';
  import {
    getCleanerPlacement,
    getLatestCleanerPlacement,
    getPlacementStatusMeta,
    proposeCleanerPlacement
  } from '../services/cleanerPlacementService.js';
  import {
    computeCleanerReportSummary,
    getCleanerReportById,
    getCleanerReportDocId,
    queryCleanerReports,
    saveCleanerReport
  } from '../services/cleanerReportService.js';
  import {
    createFacilityIssue,
    getActiveFacilityIssuesForLocation,
    getFacilityIssueStatusMeta
  } from '../services/facilityIssueService.js';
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

  let { state: appState, callbacks, options = {} } = $props();

  let currentUser = $derived(appState.currentUser);
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));
  let userUnitIds = $derived(Array.isArray(currentUser?.units) ? currentUser.units : []);
  let prioritizedUnits = $derived(
    userUnitIds.length > 0
      ? [
          ...activeUnits.filter((u) => userUnitIds.includes(u.unitId)),
          ...activeUnits.filter((u) => !userUnitIds.includes(u.unitId))
        ]
      : activeUnits
  );

  function groupUnitsByLocation(unitsList) {
    const locCfg = getDynamicLocationConfig();
    const bOrderMap = new Map(locCfg.buildings.map((b, i) => [b.id, i]));
    const fOrderMap = new Map(locCfg.floors.map((f, i) => [f.code, i]));
    const groups = new Map();
    for (const u of unitsList || []) {
      const bId = normalizeBuildingId(u?.building);
      const fCode = normalizeFloor(u?.floor);
      const hasLoc = Boolean(bId && fCode);
      const bIdx = hasLoc ? (bOrderMap.has(bId) ? bOrderMap.get(bId) : 900) : 999;
      const fIdx = hasLoc ? (fOrderMap.has(fCode) ? fOrderMap.get(fCode) : 900) : 999;
      const key = hasLoc
        ? `${String(bIdx).padStart(4, '0')}|${bId}|${String(fIdx).padStart(4, '0')}|${fCode}`
        : '9999|zz|9999|zz';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(u);
    }
    return [...groups.keys()].sort().map((key) => {
      const list = groups.get(key);
      return {
        label: key.startsWith('9999|') ? 'Lokasi belum diatur' : formatUnitLocation(list[0]),
        units: list
      };
    });
  }

  let groupedUnits = $derived(groupUnitsByLocation(prioritizedUnits));

  // Read one-shot context on mount
  const initVals = untrack(() => {
    const ctx = appState.cleanerDraftContext || {};
    if (appState.cleanerDraftContext) {
      appState.cleanerDraftContext = null;
    }
    return {
      mode: options.mode || ctx.mode || 'checklist',
      date: options.date || ctx.date || getTodayISO(),
      shiftCode: options.shiftCode || ctx.shiftCode || 'P',
      unitId: options.unitId || ctx.unitId || ''
    };
  });

  let mode = $state(initVals.mode); // 'checklist' | 'issue'
  let date = $state(initVals.date);
  let shiftCode = $state(initVals.shiftCode);
  let unitId = $state(initVals.unitId);

  let shiftsCfg = $state(DEFAULT_ROLE_SHIFT_LIST);
  let scheduledShifts = $state([]);
  let zoneFilter = $state('ALL');
  let statusFilter = $state('ALL');
  let expandedLocId = $state('');
  let existingReport = $state(null);
  let locations = $state([]);
  let suppliesStatus = $state('Cukup');
  let suppliesNeeded = $state('');
  let handoverNote = $state('');
  let uploadingLocId = $state('');
  let saving = $state(false);
  let loadingChecklist = $state(true);
  let photoUrlMap = $state({});

  // Penempatan harian cleaner
  const todayISO = getTodayISO();
  let currentPlacement = $state(null);
  let latestPlacement = $state(null);
  let dayReportsByUnit = $state({});
  let placementModalOpen = $state(false);
  let placementModalSaving = $state(false);

  let currentPlacementMeta = $derived(
    currentPlacement ? getPlacementStatusMeta(currentPlacement.status) : null
  );
  let lastCleanerUnitIds = $derived(
    Array.isArray(latestPlacement?.unitIds) && latestPlacement.unitIds.length > 0
      ? latestPlacement.unitIds
      : userUnitIds
  );

  async function loadPlacementContext() {
    if (!currentUser?.uid || !date || !shiftCode) return;
    const [yStr, mStr] = date.split('-');
    const [pl, latest, monthReps] = await Promise.all([
      getCleanerPlacement({ date, shiftCode, cleanerUid: currentUser.uid }).catch(() => null),
      getLatestCleanerPlacement(currentUser.uid, date).catch(() => null),
      queryCleanerReports({
        year: Number(yStr),
        month: Number(mStr),
        uid: currentUser.uid
      }).catch(() => [])
    ]);
    currentPlacement = pl || null;
    latestPlacement = latest || null;
    const map = {};
    for (const r of monthReps || []) {
      if (r.date === date && String(r.shiftCode || '').toUpperCase() === String(shiftCode).toUpperCase()) {
        map[r.unitId] = r;
      }
    }
    dayReportsByUnit = map;
  }

  function placementChipStatus(uId) {
    const rep = dayReportsByUnit[uId];
    if (!rep) return '';
    if (rep.status === 'approved') return '✓';
    if (rep.status === 'submitted') return '• Terkirim';
    if (rep.status === 'revision') return '! Revisi';
    return '• Draft';
  }

  async function selectPlacementRoom(targetUnitId) {
    if (!targetUnitId || targetUnitId === unitId) return;
    unitId = targetUnitId;
    await loadChecklistData({ detectRosterShift: false });
  }

  async function handleSavePlacementFromForm({ unitIds, note }) {
    placementModalSaving = true;
    try {
      const shiftMeta = shiftsCfg.find((s) => s.code === shiftCode);
      const saved = await proposeCleanerPlacement(
        {
          date,
          shiftCode,
          shiftLabel: shiftMeta ? `${shiftMeta.label} (${shiftMeta.code})` : `Shift ${shiftCode}`,
          unitIds,
          allUnits: activeUnits,
          note
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'PROPOSE_CLEANER_PLACEMENT',
          target: saved.placementId,
          detail: `Mengajukan penempatan (${unitIds.length} ruangan, ${date} shift ${shiftCode})`
        },
        currentUser
      );
      placementModalOpen = false;
      await loadPlacementContext();
      if (unitIds.length > 0 && !unitIds.includes(unitId)) {
        unitId = unitIds[0];
        await loadChecklistData({ detectRosterShift: false });
      }
      callbacks.onToast(
        'Penempatan hari ini diajukan! Anda tetap bisa langsung mengisi checklist di ruangan tersebut.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengajukan penempatan.', 'error');
    } finally {
      placementModalSaving = false;
    }
  }

  // Issue form state
  let issueUnitId = $state(initVals.unitId);
  let issueLocationId = $state('');
  let issueCustomLoc = $state('');
  let issueSpot = $state('');
  let issueCategory = $state(FACILITY_ISSUE_CATEGORIES[0]);
  let issueUrgency = $state('Sedang');
  let issueDesc = $state('');
  let issuePhotoFileIds = $state([]);
  let issueSourceReportId = $state(null);
  let issueUploading = $state(false);
  let issueSubmitting = $state(false);
  let activeIssuesWarning = $state([]);

  function getUnitById(id) {
    return activeUnits.find((u) => u.unitId === id) || prioritizedUnits[0] || null;
  }

  let selectedUnit = $derived(getUnitById(unitId));
  let issueSelectedUnit = $derived(getUnitById(issueUnitId));

  let issueLocOptions = $derived.by(() => {
    const mapped = Array.isArray(issueSelectedUnit?.cleanerLocations)
      ? issueSelectedUnit.cleanerLocations.filter((l) => l.active !== false)
      : [];
    return mapped.length > 0
      ? mapped
      : buildTemplateCleanerLocations(issueSelectedUnit?.unitId || 'unit');
  });

  function buildLocationsDraftFromUnit(unit, existing = null) {
    const mappedLocs = Array.isArray(unit?.cleanerLocations)
      ? unit.cleanerLocations.filter((l) => l.active !== false)
      : [];
    const sourceLocs =
      mappedLocs.length > 0 ? mappedLocs : buildTemplateCleanerLocations(unit?.unitId || 'unit');

    const existingById = Object.fromEntries(
      (existing?.locations || []).map((l) => [l.locationId, l])
    );

    return sourceLocs.map((loc) => {
      const prev = existingById[loc.locationId];
      const prevChecksById = Object.fromEntries((prev?.checks || []).map((c) => [c.id, c]));
      const checks = (loc.checkItems || []).map((item) => {
        const savedChk = prevChecksById[item.id];
        return {
          id: item.id,
          label: item.label,
          status:
            savedChk?.status === 'ok' || savedChk?.status === 'issue' ? savedChk.status : 'pending',
          note: savedChk?.note || ''
        };
      });
      const hasIssue = checks.some((c) => c.status === 'issue');
      const allChecked = checks.length > 0 && checks.every((c) => c.status !== 'pending');
      return {
        locationId: loc.locationId,
        locationName: loc.name,
        locationType: loc.locationType || 'umum',
        zoneGroup: loc.zoneGroup || '',
        checkedAt: prev?.checkedAt || null,
        status: hasIssue ? 'issue' : allChecked ? 'clean' : 'pending',
        checks,
        photoFileIds: Array.isArray(prev?.photoFileIds) ? [...prev.photoFileIds] : []
      };
    });
  }

  function getShiftLabel(code) {
    const found = shiftsCfg.find((s) => s.code === code);
    return found ? `${found.label} (${found.code})` : code;
  }

  function reportStatusBadge(status) {
    switch (status) {
      case 'approved':
        return { label: '✓ Disetujui & Terkunci', cls: 'badge-green text-[11px]' };
      case 'revision':
        return { label: '⚠ Perlu Revisi', cls: 'badge-red text-[11px]' };
      case 'submitted':
        return {
          label: 'Terkirim • Menunggu Verifikasi',
          cls: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold'
        };
      case 'draft':
        return { label: 'Draft Tersimpan', cls: 'badge-yellow text-[11px]' };
      default:
        return { label: 'Belum Disimpan', cls: 'badge-slate text-[11px]' };
    }
  }

  function locationTypeLabel(typeId) {
    return CLEANER_LOCATION_TYPES.find((t) => t.id === typeId)?.label || 'Area';
  }

  async function hydratePhotoUrls(fileIds = []) {
    const missing = fileIds.filter((fid) => fid && !photoUrlMap[fid]);
    if (missing.length === 0) return;
    const next = { ...photoUrlMap };
    await Promise.all(
      missing.map(async (fid) => {
        const cached = getCachedFileUrl(fid);
        next[fid] = cached || (await getFileUrl(fid).catch(() => ''));
      })
    );
    photoUrlMap = next;
  }

  async function loadChecklistData({ detectRosterShift = false } = {}) {
    if (!currentUser?.uid) return;
    loadingChecklist = true;
    try {
      const [allScheds, rosterDoc] = await Promise.all([
        getRoleShiftSchedules().catch(() => null),
        getRosterByDate(date, 'cleaner').catch(() => null)
      ]);
      shiftsCfg = getShiftsForRole('cleaner', allScheds);
      scheduledShifts = getUserScheduledShifts(rosterDoc, currentUser.uid);

      if (detectRosterShift && scheduledShifts.length > 0 && !options.shiftCode && !initCtx.shiftCode) {
        shiftCode = scheduledShifts[0];
      }
      if (!shiftsCfg.some((s) => s.code === shiftCode)) {
        shiftCode = shiftsCfg[0]?.code || 'P';
      }

      const unit = getUnitById(unitId);
      if (unit) {
        unitId = unit.unitId;
        if (!issueUnitId) issueUnitId = unit.unitId;
      }

      const docId = getCleanerReportDocId(unitId, date, shiftCode, currentUser.uid);
      const [existing] = await Promise.all([
        getCleanerReportById(docId),
        loadPlacementContext()
      ]);
      existingReport = existing;
      locations = buildLocationsDraftFromUnit(unit, existing);
      suppliesStatus = existing?.supplies?.status || 'Cukup';
      suppliesNeeded = existing?.supplies?.neededItems || '';
      handoverNote = existing?.handoverNote || '';
      zoneFilter = 'ALL';
      statusFilter = 'ALL';
      expandedLocId = locations[0]?.locationId || '';

      const allPhotoIds = locations.flatMap((l) => l.photoFileIds || []);
      if (allPhotoIds.length > 0) {
        await hydratePhotoUrls(allPhotoIds);
      }
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat form laporan cleaner.', 'error');
    } finally {
      loadingChecklist = false;
    }
  }

  async function refreshActiveIssueWarning() {
    if (!issueUnitId || !issueLocationId || issueLocationId === '__OTHER__') {
      activeIssuesWarning = [];
      return;
    }
    activeIssuesWarning = await getActiveFacilityIssuesForLocation(
      issueUnitId,
      issueLocationId
    ).catch(() => []);
  }

  // Initial load once
  let didInit = false;
  $effect(() => {
    if (didInit || !currentUser?.uid) return;
    didInit = true;
    if (!unitId && prioritizedUnits[0]?.unitId) {
      unitId = prioritizedUnits[0].unitId;
    }
    if (!issueUnitId && unitId) {
      issueUnitId = unitId;
    }
    loadChecklistData({ detectRosterShift: true });
  });

  $effect(() => {
    if (!issueLocationId && issueLocOptions.length > 0) {
      issueLocationId = issueLocOptions[0].locationId;
    }
  });

  let isMappedByAdmin = $derived(
    Array.isArray(selectedUnit?.cleanerLocations) &&
      selectedUnit.cleanerLocations.some((l) => l.active !== false)
  );
  let isLocked = $derived(Boolean(existingReport?.verification?.locked));
  let isRevision = $derived(existingReport?.status === 'revision');
  let summary = $derived(computeCleanerReportSummary(locations));
  let uniqueZones = $derived([...new Set(locations.map((l) => l.zoneGroup).filter(Boolean))]);
  let visibleLocations = $derived(
    locations.filter((loc) => {
      if (zoneFilter !== 'ALL' && loc.zoneGroup !== zoneFilter) return false;
      if (statusFilter === 'pending' && loc.status !== 'pending') return false;
      if (statusFilter === 'issue' && loc.status !== 'issue') return false;
      if (statusFilter === 'clean' && loc.status !== 'clean') return false;
      return true;
    })
  );
  let issueSummaryList = $derived.by(() => {
    const out = [];
    for (const loc of locations) {
      for (const chk of loc.checks || []) {
        if (chk.status === 'issue') {
          out.push({
            locationId: loc.locationId,
            locationName: loc.locationName,
            checkLabel: chk.label,
            note: chk.note || ''
          });
        }
      }
    }
    return out;
  });

  async function switchMode(nextMode) {
    mode = nextMode;
    if (nextMode === 'issue') {
      if (!issueUnitId) issueUnitId = unitId;
      await refreshActiveIssueWarning();
    }
  }

  function markAllLocationsOk() {
    if (isLocked) return;
    const nowIso = new Date().toISOString();
    locations = locations.map((loc) => {
      const checks = (loc.checks || []).map((c) =>
        c.status === 'pending' ? { ...c, status: 'ok' } : c
      );
      const hasIssue = checks.some((c) => c.status === 'issue');
      return {
        ...loc,
        checks,
        status: hasIssue ? 'issue' : 'clean',
        checkedAt: loc.checkedAt || nowIso
      };
    });
    callbacks.onToast('Semua parameter yang belum dicek ditandai Baik.', 'success');
  }

  function markLocationQuickOk(locId, e) {
    e?.stopPropagation();
    if (isLocked) return;
    const nowIso = new Date().toISOString();
    locations = locations.map((loc) =>
      loc.locationId === locId
        ? {
            ...loc,
            checks: (loc.checks || []).map((c) => ({ ...c, status: 'ok', note: '' })),
            status: 'clean',
            checkedAt: nowIso
          }
        : loc
    );
  }

  function setCheckStatus(locId, chkId, nextStatus) {
    if (isLocked) return;
    const nowIso = new Date().toISOString();
    locations = locations.map((loc) => {
      if (loc.locationId !== locId) return loc;
      const checks = (loc.checks || []).map((c) =>
        c.id === chkId
          ? { ...c, status: nextStatus, note: nextStatus === 'ok' ? '' : c.note }
          : c
      );
      const hasIssue = checks.some((c) => c.status === 'issue');
      const allDone = checks.every((c) => c.status !== 'pending');
      return {
        ...loc,
        checks,
        status: hasIssue ? 'issue' : allDone ? 'clean' : 'pending',
        checkedAt: allDone ? nowIso : loc.checkedAt
      };
    });
  }

  async function escalateToFacilityIssue(loc, chk) {
    issueUnitId = unitId;
    issueLocationId = loc.locationId;
    issueCustomLoc = '';
    issueSpot = chk.label;
    issueDesc = chk.note || `${chk.label} bermasalah di ${loc.locationName}`;
    issuePhotoFileIds = [...(loc.photoFileIds || [])].slice(0, 3);
    issueSourceReportId = getCleanerReportDocId(unitId, date, shiftCode, currentUser.uid);
    mode = 'issue';
    await hydratePhotoUrls(issuePhotoFileIds);
    await refreshActiveIssueWarning();
  }

  async function handleLocPhotoUpload(locId, e) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    uploadingLocId = locId;
    try {
      const uploaded = await uploadFile(
        file,
        {
          module: 'cleaner_report',
          unitId,
          date,
          entityId: locId
        },
        currentUser
      );
      photoUrlMap = { ...photoUrlMap, [uploaded.fileId]: uploaded.url };
      locations = locations.map((loc) =>
        loc.locationId === locId
          ? { ...loc, photoFileIds: [...(loc.photoFileIds || []), uploaded.fileId].slice(0, 4) }
          : loc
      );
      callbacks.onToast('Foto bukti berhasil diunggah.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
    } finally {
      uploadingLocId = '';
    }
  }

  function removeLocPhoto(locId, fileId) {
    locations = locations.map((loc) =>
      loc.locationId === locId
        ? { ...loc, photoFileIds: (loc.photoFileIds || []).filter((id) => id !== fileId) }
        : loc
    );
    if (fileId) {
      deleteFileRecord(fileId).catch(() => {});
    }
  }

  async function handleSaveReport(targetStatus) {
    if (targetStatus === 'submitted' && summary.checkedLocations === 0) {
      callbacks.onToast('Minimal selesaikan checklist pada 1 lokasi sebelum mengirim laporan.', 'error');
      return;
    }
    if (targetStatus === 'submitted' && summary.checkedLocations < summary.totalLocations) {
      const ok = await confirmDialog({
        title: 'Belum Semua Lokasi Dicek',
        text: `Baru ${summary.checkedLocations} dari ${summary.totalLocations} lokasi yang selesai dicek. Tetap kirim laporan sekarang?`,
        confirmText: 'Ya, Kirim Laporan',
        cancelText: 'Lengkapi Dulu'
      });
      if (!ok) return;
    }

    saving = true;
    try {
      const saved = await saveCleanerReport(
        {
          date,
          shiftCode,
          shiftLabel: getShiftLabel(shiftCode),
          unitId,
          unitName: selectedUnit?.name || unitId,
          zoneGroup: zoneFilter,
          locations,
          supplies: {
            status: suppliesStatus,
            neededItems: suppliesNeeded
          },
          handoverNote,
          status: targetStatus
        },
        currentUser
      );
      existingReport = saved;
      const allSavedPhotoIds = (saved.locations || []).flatMap((l) => l.photoFileIds || []);
      if (allSavedPhotoIds.length > 0) {
        attachFilesToEntity(allSavedPhotoIds, saved.reportId).catch(() => {});
      }
      await recordAuditLog(
        {
          action: targetStatus === 'submitted' ? 'SUBMIT_CLEANER_REPORT' : 'SAVE_CLEANER_DRAFT',
          target: saved.reportId,
          detail: `${saved.unitName} | ${saved.date} Shift ${saved.shiftCode} (${saved.summary.completionPct}%)`
        },
        currentUser
      );
      callbacks.onToast(
        targetStatus === 'submitted'
          ? 'Laporan kebersihan berhasil dikirim untuk verifikasi.'
          : 'Draft laporan kebersihan tersimpan.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan laporan kebersihan.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleIssueUnitChange() {
    const u = getUnitById(issueUnitId);
    const locs =
      Array.isArray(u?.cleanerLocations) && u.cleanerLocations.some((l) => l.active !== false)
        ? u.cleanerLocations.filter((l) => l.active !== false)
        : buildTemplateCleanerLocations(u?.unitId || 'unit');
    issueLocationId = locs[0]?.locationId || '__OTHER__';
    await refreshActiveIssueWarning();
  }

  async function handleIssuePhotoUpload(e) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    issueUploading = true;
    try {
      const uploaded = await uploadFile(
        file,
        {
          module: 'facility_issue',
          unitId: issueUnitId,
          date,
          entityId: issueLocationId
        },
        currentUser
      );
      photoUrlMap = { ...photoUrlMap, [uploaded.fileId]: uploaded.url };
      issuePhotoFileIds = [...issuePhotoFileIds, uploaded.fileId].slice(0, 3);
      callbacks.onToast('Foto kerusakan berhasil diunggah.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
    } finally {
      issueUploading = false;
    }
  }

  function removeIssuePhoto(fileId) {
    issuePhotoFileIds = issuePhotoFileIds.filter((id) => id !== fileId);
    if (fileId) {
      deleteFileRecord(fileId).catch(() => {});
    }
  }

  function resetIssueForm() {
    issueSpot = '';
    issueDesc = '';
    issuePhotoFileIds = [];
    issueSourceReportId = null;
  }

  async function handleIssueSubmit(e) {
    e.preventDefault();
    const matchedLoc = issueLocOptions.find((l) => l.locationId === issueLocationId);
    const locationName =
      issueLocationId === '__OTHER__' ? issueCustomLoc.trim() : matchedLoc?.name || '';
    if (!locationName) {
      callbacks.onToast('Lokasi kerusakan wajib diisi.', 'error');
      return;
    }
    if (!issueDesc.trim()) {
      callbacks.onToast('Deskripsi kerusakan wajib diisi.', 'error');
      return;
    }

    issueSubmitting = true;
    try {
      const created = await createFacilityIssue(
        {
          date,
          shiftCode,
          unitId: issueUnitId,
          unitName: issueSelectedUnit?.name || issueUnitId,
          locationId: issueLocationId === '__OTHER__' ? '' : issueLocationId,
          locationName,
          spotDetail: issueSpot,
          category: issueCategory,
          urgency: issueUrgency,
          description: issueDesc,
          photoFileIds: issuePhotoFileIds,
          sourceReportId: issueSourceReportId
        },
        currentUser
      );
      if (created.photoFileIds?.length > 0) {
        attachFilesToEntity(created.photoFileIds, created.issueId).catch(() => {});
      }
      await recordAuditLog(
        {
          action: 'CREATE_FACILITY_ISSUE',
          target: created.issueId,
          detail: `${created.unitName} - ${created.locationName} (${created.category} / ${created.urgency})`
        },
        currentUser
      );
      resetIssueForm();
      await refreshActiveIssueWarning();
      callbacks.onToast('Laporan kerusakan fasilitas berhasil dikirim.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengirim laporan kerusakan.', 'error');
    } finally {
      issueSubmitting = false;
    }
  }
</script>

<div class="space-y-4">
  <!-- Header & Mode Tabs -->
  <div class="card p-3.5 sm:p-4">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div>
        <h2 class="text-base sm:text-lg font-bold text-slate-800">Input Laporan Cleaner</h2>
        <p class="text-xs text-slate-500 mt-0.5">
          Checklist kebersihan per sub-ruangan (location) &amp; pelaporan kerusakan fasilitas.
        </p>
      </div>
      <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
        <button
          type="button"
          onclick={() => switchMode('checklist')}
          class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-2 px-3.5 rounded-lg text-xs font-semibold {mode === 'checklist'
            ? 'btn-primary'
            : 'btn-secondary'}"
        >
          1. Checklist Kebersihan
        </button>
        <button
          type="button"
          onclick={() => switchMode('issue')}
          class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-2 px-3.5 rounded-lg text-xs font-semibold {mode === 'issue'
            ? 'btn-primary'
            : 'btn-secondary'}"
        >
          2. Lapor Kerusakan Fasilitas
        </button>
        <button
          type="button"
          onclick={() => callbacks.onNavigate('cleaner_history')}
          class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-2 px-3.5 rounded-lg text-xs font-semibold btn-secondary"
        >
          Riwayat &amp; Kinerja Saya →
        </button>
      </div>
    </div>
  </div>

  <!-- Body -->
  {#if mode === 'checklist'}
    {#if loadingChecklist}
      <div class="card p-6 text-center text-sm text-slate-500">
        Memuat data lokasi &amp; laporan cleaner...
      </div>
    {:else}
      <div class="space-y-4">
        <!-- Strip Penempatan Hari Ini -->
        <div class="card p-3.5 bg-teal-50/50 border-teal-200 space-y-2">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-bold text-teal-900">Penempatan Tugas ({formatDateID(date)})</span>
              {#if currentPlacementMeta}
                <span class="inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold {currentPlacementMeta.badgeClass}">
                  {currentPlacementMeta.label}
                </span>
              {:else}
                <span class="inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 border-slate-200">
                  Belum Ada Penempatan
                </span>
              {/if}
            </div>
            {#if date === todayISO && currentPlacement?.status !== 'approved'}
              <button
                type="button"
                onclick={() => (placementModalOpen = true)}
                class="w-full sm:w-auto rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 sm:py-1.5 text-xs font-semibold touch-manipulation"
              >
                {!currentPlacement
                  ? '+ Ajukan Penempatan Saya Hari Ini'
                  : currentPlacement.status === 'assigned'
                    ? '+ Tambah Ruangan (Backup)'
                    : 'Ubah Penempatan Hari Ini'}
              </button>
            {/if}
          </div>

          {#if currentPlacement && (currentPlacement.units || []).length > 0}
            {#if currentPlacement.status === 'proposed'}
              <div class="text-[11px] text-amber-800">
                Menunggu persetujuan Manajemen/Supervisor — Anda tetap dapat langsung melakukan checklist di ruangan berikut:
              </div>
            {/if}
            <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap pb-0.5">
              {#each currentPlacement.units as u (u.unitId)}
                <button
                  type="button"
                  onclick={() => selectPlacementRoom(u.unitId)}
                  class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 sm:py-1.5 text-xs font-semibold transition-colors {unitId === u.unitId
                    ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-teal-50'}"
                >
                  {u.unitName}
                  {#if placementChipStatus(u.unitId)}
                    <span class="ml-1 text-[10px] opacity-90">{placementChipStatus(u.unitId)}</span>
                  {/if}
                </button>
              {/each}
            </div>
          {:else}
            <div class="text-xs text-slate-600">
              Ajukan ruangan yang Anda kerjakan hari ini agar muncul sebagai pintasan cepat di sini, atau langsung pilih ruangan di bawah.
            </div>
          {/if}
        </div>

        <!-- A. Identitas & Penugasan -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-bold uppercase tracking-wide text-slate-700">A. Informasi Tugas</span>
              <span class={reportStatusBadge(existingReport?.status).cls}>
                {reportStatusBadge(existingReport?.status).label}
              </span>
            </div>
            {#if scheduledShifts.length > 0}
              <span class="badge-green text-[11px]">Terjadwal Roster: {scheduledShifts.join(', ')}</span>
            {:else}
              <span class="badge-slate text-[11px]">Mode Input Langsung</span>
            {/if}
          </div>

          {#if isRevision}
            <div class="rounded-xl bg-rose-50 border border-rose-300 p-3 text-xs text-rose-800">
              <strong>Perlu Revisi dari {existingReport?.verification?.verifiedByName || 'Supervisor'}:</strong>
              {existingReport?.verification?.note || 'Mohon periksa kembali hasil checklist lalu kirim ulang.'}
            </div>
          {/if}

          {#if isLocked}
            <div class="rounded-xl bg-teal-50 border border-teal-200 p-3 text-xs text-teal-900">
              <strong>Laporan sudah disetujui &amp; dikunci</strong> oleh <strong>{existingReport?.verification?.verifiedByName || 'Verifikator'}</strong>.
              {#if existingReport?.verification?.note}
                <div class="mt-0.5">Catatan: {existingReport.verification.note}</div>
              {/if}
            </div>
          {/if}

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="label-field" for="cl-date">Tanggal</label>
              <input
                id="cl-date"
                type="date"
                bind:value={date}
                onchange={() => {
                  expandedLocId = '';
                  loadChecklistData({ detectRosterShift: true });
                }}
                class="input-field"
              />
            </div>
            <div>
              <label class="label-field" for="cl-shift">Shift</label>
              <select
                id="cl-shift"
                bind:value={shiftCode}
                onchange={() => {
                  expandedLocId = '';
                  loadChecklistData({ detectRosterShift: false });
                }}
                class="input-field"
              >
                {#each shiftsCfg as s (s.code)}
                  <option value={s.code}>{s.label} ({s.start}–{s.end})</option>
                {/each}
              </select>
            </div>
            <div>
              <label class="label-field" for="cl-unit">Ruangan / Unit Tugas</label>
              <select
                id="cl-unit"
                bind:value={unitId}
                onchange={() => {
                  expandedLocId = '';
                  loadChecklistData({ detectRosterShift: false });
                }}
                class="input-field"
              >
                {#each groupedUnits as grp (grp.label)}
                  <optgroup label={grp.label}>
                    {#each grp.units as u (u.unitId)}
                      <option value={u.unitId}>
                        {u.name}{userUnitIds.includes(u.unitId) ? ' ★' : ''} ({(u.cleanerLocations || []).filter((l) => l.active !== false).length} zona)
                      </option>
                    {/each}
                  </optgroup>
                {/each}
              </select>
            </div>
          </div>

          {#if !isMappedByAdmin}
            <div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800">
              Admin belum me-mapping sub-ruangan khusus untuk <strong>{selectedUnit?.name || '-'}</strong>.
              Menampilkan <strong>template zona standar</strong> agar Anda tetap bisa melapor. Admin dapat menyesuaikannya di <em>Master Ruangan → Zona Cleaner</em>.
            </div>
          {/if}
        </div>

        <!-- B. Progress Bar & Filter Zona -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div class="text-sm font-bold text-slate-800">
                B. Checklist Kebersihan — {selectedUnit?.name || '-'}
              </div>
              <div class="text-xs text-slate-500 mt-0.5">
                Selesai dicek: <strong class="text-teal-700">{summary.checkedLocations} / {summary.totalLocations} lokasi ({summary.completionPct}%)</strong>
                • Bersih: <strong class="text-emerald-700">{summary.cleanLocations}</strong>
                • Ada Temuan: <strong class={summary.issueLocations > 0 ? 'text-rose-700' : 'text-slate-600'}>{summary.issueLocations}</strong>
              </div>
            </div>
            {#if !isLocked}
              <button
                type="button"
                onclick={markAllLocationsOk}
                class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs font-semibold text-emerald-800 border-emerald-300 bg-emerald-50/70"
              >
                ✓ Tandai Semua Lokasi Baik
              </button>
            {/if}
          </div>

          <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              class="h-full rounded-full transition-all duration-300 {summary.completionPct === 100
                ? 'bg-emerald-500'
                : 'bg-teal-600'}"
              style="width: {summary.completionPct}%"
            ></div>
          </div>

          <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
            {#if uniqueZones.length > 0}
              <button
                type="button"
                onclick={() => (zoneFilter = 'ALL')}
                class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {zoneFilter === 'ALL'
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700'}"
              >
                Semua Zona ({locations.length})
              </button>
              {#each uniqueZones as z (z)}
                <button
                  type="button"
                  onclick={() => (zoneFilter = z)}
                  class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {zoneFilter === z
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 text-slate-700'}"
                >
                  {z}
                </button>
              {/each}
            {/if}
            <button
              type="button"
              onclick={() => (statusFilter = 'ALL')}
              class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {statusFilter === 'ALL'
                ? 'bg-slate-800 text-white'
                : 'bg-slate-100 text-slate-700'}"
            >
              Semua Status
            </button>
            <button
              type="button"
              onclick={() => (statusFilter = 'pending')}
              class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {statusFilter === 'pending'
                ? 'bg-amber-600 text-white'
                : 'bg-slate-100 text-slate-700'}"
            >
              Belum Dicek
            </button>
            <button
              type="button"
              onclick={() => (statusFilter = 'issue')}
              class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {statusFilter === 'issue'
                ? 'bg-rose-600 text-white'
                : 'bg-slate-100 text-slate-700'}"
            >
              Ada Temuan ({summary.issueLocations})
            </button>
          </div>
        </div>

        <!-- Daftar Kartu Sub-Ruangan -->
        <div class="space-y-3">
          {#if visibleLocations.length === 0}
            <div class="card p-6 text-center text-sm text-slate-500">
              Tidak ada lokasi yang cocok dengan filter.
            </div>
          {:else}
            {#each visibleLocations as loc (loc.locationId)}
              <div
                class="card border {loc.status === 'issue'
                  ? 'border-rose-300 bg-rose-50/15'
                  : loc.status === 'clean'
                    ? 'border-emerald-300 bg-emerald-50/15'
                    : 'border-slate-200 bg-white'} overflow-hidden"
              >
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  onclick={() =>
                    (expandedLocId = expandedLocId === loc.locationId ? '' : loc.locationId)}
                  class="p-3.5 flex items-start justify-between gap-2 cursor-pointer touch-manipulation"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="text-sm font-bold text-slate-800">{loc.locationName}</span>
                      {#if loc.zoneGroup}
                        <span class="badge-slate text-[10px]">{loc.zoneGroup}</span>
                      {/if}
                      {#if loc.status === 'issue'}
                        <span class="badge-red text-[10px]">⚠ Ada Temuan</span>
                      {:else if loc.status === 'clean'}
                        <span class="badge-green text-[10px]">✓ Bersih</span>
                      {:else}
                        <span class="badge-yellow text-[10px]">
                          Belum Selesai ({(loc.checks || []).filter((c) => c.status !== 'pending').length}/{(loc.checks || []).length})
                        </span>
                      {/if}
                    </div>
                    <div class="text-[11px] text-slate-500 mt-0.5">
                      {locationTypeLabel(loc.locationType)} • {(loc.checks || []).filter((c) => c.status !== 'pending').length}/{(loc.checks || []).length} parameter dicek
                      {#if (loc.photoFileIds || []).length > 0} • 📷 {loc.photoFileIds.length} foto{/if}
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    {#if !isLocked && loc.status !== 'clean'}
                      <button
                        type="button"
                        onclick={(e) => markLocationQuickOk(loc.locationId, e)}
                        class="btn-secondary touch-manipulation text-[11px] px-2.5 py-1.5 text-emerald-800 border-emerald-300 bg-emerald-50"
                      >
                        Semua Baik ✓
                      </button>
                    {/if}
                    <span class="text-slate-400 text-xs font-bold px-1">
                      {expandedLocId === loc.locationId ? '▲' : '▼'}
                    </span>
                  </div>
                </div>

                {#if expandedLocId === loc.locationId}
                  <div class="border-t border-slate-200/80 p-3.5 bg-white space-y-3">
                    <div class="divide-y divide-slate-100">
                      {#each loc.checks || [] as chk (chk.id)}
                        <div class="py-2.5 first:pt-0 last:pb-0 space-y-2">
                          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div class="text-sm font-medium text-slate-800">{chk.label}</div>
                            <div class="grid grid-cols-2 sm:flex gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isLocked}
                                onclick={() => setCheckStatus(loc.locationId, chk.id, 'ok')}
                                class="touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold border transition-colors {chk.status === 'ok'
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'}"
                              >
                                ✓ Baik / Bersih
                              </button>
                              <button
                                type="button"
                                disabled={isLocked}
                                onclick={() => setCheckStatus(loc.locationId, chk.id, 'issue')}
                                class="touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold border transition-colors {chk.status === 'issue'
                                  ? 'bg-rose-600 text-white border-rose-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-rose-50'}"
                              >
                                ⚠ Bermasalah
                              </button>
                            </div>
                          </div>

                          {#if chk.status === 'issue'}
                            <div class="bg-rose-50/70 border border-rose-200 rounded-xl p-2.5 space-y-2">
                              <input
                                type="text"
                                bind:value={chk.note}
                                disabled={isLocked}
                                class="input-field bg-white"
                                placeholder="Jelaskan kondisi bermasalah (cth: plafon rembes, lantai licin, bau pesing)..."
                              />
                              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <span class="text-[11px] text-rose-700">
                                  Jika ini kerusakan fisik/fasilitas, Anda bisa langsung laporkan ke IPSRS:
                                </span>
                                <button
                                  type="button"
                                  onclick={() => escalateToFacilityIssue(loc, chk)}
                                  class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1 px-3 text-xs font-semibold text-rose-800 border-rose-300 bg-white"
                                >
                                  🔧 Buat Laporan Kerusakan Fasilitas →
                                </button>
                              </div>
                            </div>
                          {/if}
                        </div>
                      {/each}
                    </div>

                    <!-- Foto Bukti Lokasi -->
                    <div class="pt-2 border-t border-slate-100 space-y-2">
                      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span class="text-xs font-semibold text-slate-700">
                          Foto Bukti Lokasi (Opsional, maks. 4 foto)
                        </span>
                        {#if !isLocked && (loc.photoFileIds || []).length < 4}
                          <label class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs text-center cursor-pointer relative overflow-hidden">
                            {uploadingLocId === loc.locationId ? 'Mengunggah foto...' : '📷 Ambil / Pilih Foto'}
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingLocId === loc.locationId}
                              onchange={(e) => handleLocPhotoUpload(loc.locationId, e)}
                              class="sr-only"
                            />
                          </label>
                        {/if}
                      </div>
                      {#if (loc.photoFileIds || []).length > 0}
                        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {#each loc.photoFileIds as fid (fid)}
                            <div class="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-video">
                              {#if photoUrlMap[fid] || getCachedFileUrl(fid)}
                                <img
                                  src={photoUrlMap[fid] || getCachedFileUrl(fid)}
                                  alt="Foto bukti"
                                  class="w-full h-full object-cover"
                                />
                              {:else}
                                <div class="w-full h-full flex items-center justify-center text-[11px] text-slate-400">
                                  Memuat foto...
                                </div>
                              {/if}
                              {#if !isLocked}
                                <button
                                  type="button"
                                  onclick={() => removeLocPhoto(loc.locationId, fid)}
                                  class="absolute top-1 right-1 bg-rose-600 text-white rounded-full w-6 h-6 text-xs font-bold shadow"
                                  title="Hapus foto"
                                >
                                  ×
                                </button>
                              {/if}
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  </div>
                {/if}
              </div>
            {/each}
          {/if}
        </div>

        <!-- Ringkasan Temuan Otomatis -->
        {#if issueSummaryList.length > 0}
          <div class="card p-4 border-rose-200 bg-rose-50/40 space-y-2">
            <div class="text-xs font-bold uppercase tracking-wide text-rose-800">
              Ringkasan Temuan Bermasalah ({issueSummaryList.length})
            </div>
            <ul class="space-y-1 text-xs text-rose-900 list-disc pl-4">
              {#each issueSummaryList as it, idx (`${it.locationId}-${idx}`)}
                <li>
                  <strong>{it.locationName} — {it.checkLabel}:</strong> {it.note || 'Belum ada keterangan'}
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        <!-- C. Alat, Chemical & Handover -->
        <div class="card p-4 space-y-3">
          <div class="text-xs font-bold uppercase tracking-wide text-slate-700 border-b border-slate-100 pb-2">
            C. Status Alat, Chemical &amp; Catatan Handover
          </div>
          <div>
            <div class="label-field">Status Stok Alat &amp; Chemical</div>
            <div class="grid grid-cols-3 gap-2">
              {#each ['Cukup', 'Hampir Habis', 'Perlu Refill'] as st (st)}
                <button
                  type="button"
                  disabled={isLocked}
                  onclick={() => {
                    suppliesStatus = st;
                    if (st === 'Cukup') suppliesNeeded = '';
                  }}
                  class="touch-manipulation py-2.5 px-2 rounded-lg text-xs font-semibold border text-center {suppliesStatus === st
                    ? st === 'Cukup'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-slate-700 border-slate-300'}"
                >
                  {st}
                </button>
              {/each}
            </div>
          </div>

          {#if suppliesStatus !== 'Cukup'}
            <div>
              <label class="label-field" for="cl-supplies-needed">
                Rincian Alat / Chemical yang Dibutuhkan
              </label>
              <input
                id="cl-supplies-needed"
                type="text"
                bind:value={suppliesNeeded}
                disabled={isLocked}
                class="input-field"
                placeholder="Contoh: Plastik kuning, sabun cuci tangan, tisu toilet, disinfektan"
              />
            </div>
          {/if}

          <div>
            <label class="label-field" for="cl-handover-note">
              Catatan Handover Shift Berikutnya (Opsional)
            </label>
            <textarea
              id="cl-handover-note"
              rows="2"
              bind:value={handoverNote}
              disabled={isLocked}
              class="input-field"
              placeholder="Catatan kebersihan untuk shift berikutnya (jangan cantumkan nama/RM pasien)..."
            ></textarea>
          </div>

          {#if !isLocked}
            <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={saving}
                onclick={() => handleSaveReport('draft')}
                class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold"
              >
                Simpan Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onclick={() => handleSaveReport('submitted')}
                class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-6 text-sm font-semibold"
              >
                {saving ? 'Menyimpan...' : 'Kirim Laporan Kebersihan'}
              </button>
            </div>
          {/if}
        </div>
      </div>
    {/if}
  {:else}
    <!-- Mode 2: Form Kerusakan Fasilitas -->
    <form class="card p-4 space-y-4" onsubmit={handleIssueSubmit}>
      <div class="border-b border-slate-100 pb-2.5">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="badge-red text-[11px]">🔧 Laporan Kerusakan Fasilitas</span>
          <span class="text-xs text-slate-500">{formatDateID(date)} • Shift {shiftCode}</span>
        </div>
        <p class="text-xs text-slate-600 mt-1">
          Laporkan kerusakan fisik/fasilitas (keran bocor, plafon rembes, lampu mati, kunci rusak, dll.) beserta lokasi jelasnya agar segera ditindaklanjuti Supervisor &amp; IPSRS.
        </p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="label-field" for="fi-unit">Ruangan / Unit</label>
          <select
            id="fi-unit"
            bind:value={issueUnitId}
            onchange={handleIssueUnitChange}
            class="input-field"
          >
            {#each groupedUnits as grp (grp.label)}
              <optgroup label={grp.label}>
                {#each grp.units as u (u.unitId)}
                  <option value={u.unitId}>{u.name}</option>
                {/each}
              </optgroup>
            {/each}
          </select>
        </div>
        <div>
          <label class="label-field" for="fi-location">Lokasi / Sub-Ruangan</label>
          <select
            id="fi-location"
            bind:value={issueLocationId}
            onchange={refreshActiveIssueWarning}
            class="input-field"
          >
            {#each issueLocOptions as l (l.locationId)}
              <option value={l.locationId}>
                {l.name}{l.zoneGroup ? ` (${l.zoneGroup})` : ''}
              </option>
            {/each}
            <option value="__OTHER__">+ Lokasi Lainnya (Tulis Manual)</option>
          </select>
        </div>
      </div>

      {#if issueLocationId === '__OTHER__'}
        <div>
          <label class="label-field" for="fi-custom-loc">Nama Lokasi Lainnya</label>
          <input
            id="fi-custom-loc"
            type="text"
            required
            bind:value={issueCustomLoc}
            class="input-field"
            placeholder="Contoh: Tangga Darurat Lt.2 / Area Parkir IGD"
          />
        </div>
      {/if}

      {#if activeIssuesWarning.length > 0}
        <div class="rounded-xl bg-amber-50 border border-amber-300 p-3 space-y-1.5 text-xs text-amber-900">
          <div class="font-bold">
            ⚠ Sudah ada {activeIssuesWarning.length} laporan kerusakan aktif di lokasi ini:
          </div>
          <ul class="list-disc pl-4 space-y-0.5">
            {#each activeIssuesWarning.slice(0, 3) as it (it.issueId)}
              <li>
                <strong>{it.category}</strong> ({getFacilityIssueStatusMeta(it.status).label}): {it.description}
              </li>
            {/each}
          </ul>
          <div class="text-[11px] text-amber-800">
            Pastikan kerusakan yang akan Anda laporkan berbeda agar tidak terjadi laporan ganda.
          </div>
        </div>
      {/if}

      <div>
        <label class="label-field" for="fi-spot">Titik Spesifik Kerusakan (Opsional)</label>
        <input
          id="fi-spot"
          type="text"
          bind:value={issueSpot}
          class="input-field"
          placeholder="Contoh: Wastafel sebelah kiri, Pintu bilik 2, Lampu sudut utara"
        />
      </div>

      <div>
        <div class="label-field">Kategori Kerusakan</div>
        <div class="flex flex-wrap gap-1.5">
          {#each FACILITY_ISSUE_CATEGORIES as cat (cat)}
            <button
              type="button"
              onclick={() => (issueCategory = cat)}
              class="touch-manipulation py-2 px-3 rounded-lg text-xs font-semibold border {issueCategory === cat
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-300'}"
            >
              {cat}
            </button>
          {/each}
        </div>
      </div>

      <div>
        <div class="label-field">Tingkat Urgensi</div>
        <div class="grid grid-cols-3 gap-2">
          {#each FACILITY_ISSUE_URGENCIES as u (u.id)}
            <button
              type="button"
              onclick={() => (issueUrgency = u.id)}
              class="touch-manipulation py-2.5 px-2 rounded-lg text-xs font-semibold border text-center {issueUrgency === u.id
                ? u.id === 'Darurat'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : u.id === 'Sedang'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-300'}"
            >
              {u.label}
            </button>
          {/each}
        </div>
      </div>

      <div>
        <label class="label-field" for="fi-desc">Deskripsi Kerusakan</label>
        <textarea
          id="fi-desc"
          rows="3"
          required
          bind:value={issueDesc}
          class="input-field"
          placeholder="Jelaskan kerusakan secara singkat & jelas (dilarang mencantumkan nama/RM pasien)..."
        ></textarea>
      </div>

      <div class="space-y-2">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span class="label-field mb-0">Foto Bukti Kerusakan (Opsional, maks. 3 foto)</span>
          {#if issuePhotoFileIds.length < 3}
            <label class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs text-center cursor-pointer relative overflow-hidden">
              {issueUploading ? 'Mengunggah foto...' : '📷 Ambil / Pilih Foto Kerusakan'}
              <input
                type="file"
                accept="image/*"
                disabled={issueUploading}
                onchange={handleIssuePhotoUpload}
                class="sr-only"
              />
            </label>
          {/if}
        </div>
        {#if issuePhotoFileIds.length > 0}
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {#each issuePhotoFileIds as fid (fid)}
              <div class="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-video">
                {#if photoUrlMap[fid] || getCachedFileUrl(fid)}
                  <img
                    src={photoUrlMap[fid] || getCachedFileUrl(fid)}
                    alt="Foto kerusakan"
                    class="w-full h-full object-cover"
                  />
                {:else}
                  <div class="w-full h-full flex items-center justify-center text-[11px] text-slate-400">
                    Memuat foto...
                  </div>
                {/if}
                <button
                  type="button"
                  onclick={() => removeIssuePhoto(fid)}
                  class="absolute top-1 right-1 bg-rose-600 text-white rounded-full w-6 h-6 text-xs font-bold shadow"
                >
                  ×
                </button>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button
          type="button"
          onclick={resetIssueForm}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-4 text-sm"
        >
          Bersihkan Form
        </button>
        <button
          type="submit"
          disabled={issueSubmitting}
          class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-6 text-sm font-semibold"
        >
          {issueSubmitting ? 'Mengirim...' : 'Kirim Laporan Kerusakan'}
        </button>
      </div>
    </form>
  {/if}
</div>

<CleanerPlacementPickerModal
  bind:open={placementModalOpen}
  title={currentPlacement?.status === 'assigned'
    ? 'Ajukan Tambahan Ruangan (Backup)'
    : 'Penempatan Saya Hari Ini'}
  subtitle={`${formatDateID(date)} • Shift ${shiftCode}`}
  units={activeUnits}
  initialSelectedIds={currentPlacement?.unitIds || []}
  lockedUnitIds={currentPlacement?.baseAssignedUnitIds || []}
  initialNote={currentPlacement?.note || ''}
  confirmLabel={currentPlacement?.status === 'assigned'
    ? 'Ajukan Tambahan Ruangan'
    : 'Ajukan Penempatan Hari Ini'}
  showUseLastButton={!currentPlacement && lastCleanerUnitIds.length > 0}
  lastUnitIds={lastCleanerUnitIds}
  saving={placementModalSaving}
  onSave={handleSavePlacementFromForm}
/>
