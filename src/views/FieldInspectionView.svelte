<script>
  import { untrack } from 'svelte';
  import {
    FACILITY_ISSUE_CATEGORIES,
    FACILITY_ISSUE_URGENCIES,
    formatBuildingLabel,
    formatFloorLabel,
    formatUnitLocation,
    getActivePlottedRolesForUnit,
    getBuildingOptions,
    getFloorOptions,
    normalizeBuildingId,
    normalizeFloor
  } from '../data/defaultUnits.js';
  import { userHasAnyRole } from '../services/authService.js';
  import { getBriefingDocId } from '../services/briefingService.js';
  import {
    queryCleanerReports,
    verifyCleanerReport
  } from '../services/cleanerReportService.js';
  import {
    createFacilityIssue,
    getFacilityIssueStatusMeta,
    queryFacilityIssues
  } from '../services/facilityIssueService.js';
  import {
    deleteFileRecord,
    getCachedFileUrl,
    resolveFileUrls,
    uploadFile
  } from '../services/fileService.js';
  import {
    INCIDENT_STATUSES,
    getIncidentStatusMeta,
    queryShiftIncidents,
    updateShiftIncident
  } from '../services/incidentService.js';
  import {
    computeInspectionMetrics,
    getFieldInspection,
    getInspectionsForShift,
    normalizeInspectionWithInstruments,
    saveFieldInspection,
    verifyFieldInspectionByKaru
  } from '../services/inspectionService.js';
  import { getAllInstruments } from '../services/instrumentService.js';
  import { getDynamicPjlpServiceRoles, getDynamicRoleMeta } from '../services/roleService.js';
  import { getRosterByDate, normalizeShiftSlots } from '../services/rosterService.js';
  import { confirmDialog } from '../utils/dialog.js';
  import { formatPct, getShiftLabel } from '../utils/format.js';

  let {
    selectedDate,
    selectedShift,
    currentUser,
    units = [],
    refreshKey = 0,
    callbacks
  } = $props();

  let loadingTracker = $state(true);
  let loadingUnitForm = $state(false);
  let loadError = $state('');

  let instrumentsMap = $state({});
  let inspectionsByUnit = $state(new Map());
  let rosterAssignedUnitIds = $state(new Set());
  let incidentsCountByUnit = $state(new Map());

  let selectedUnitId = $state(null);
  let activeDraft = $state(null);
  let expandedRoleId = $state('');
  let unitCleanerReports = $state([]);
  let unitFacilityIssues = $state([]);
  let unitIncidents = $state([]);
  let resolvedPhotoUrls = $state({});

  let showAddFacilityForm = $state(false);
  let facCategory = $state(FACILITY_ISSUE_CATEGORIES[0] || 'Lainnya');
  let facUrgency = $state('Sedang');
  let facSpot = $state('');
  let facDesc = $state('');
  let submittingFac = $state(false);

  let karuVerifyNote = $state('');
  let isSaving = $state(false);

  // Cascading selector state: Gedung -> Lantai -> Ruangan (Override Manual)
  let overrideBuilding = $state('');
  let overrideFloor = $state('');
  let overrideUnitId = $state('');

  // Filter daftar lokasi shift: Gedung -> Lantai
  let listBuildingFilter = $state('ALL');
  let listFloorFilter = $state('ALL');

  let canInspect = $derived(userHasAnyRole(currentUser, ['supervisor', 'admin']));
  let isKaruUser = $derived(userHasAnyRole(currentUser, ['karu']));
  let isKaruOnly = $derived(
    currentUser?.role === 'karu' && !userHasAnyRole(currentUser, ['supervisor', 'admin', 'manajemen'])
  );
  let activeUnits = $derived((units || []).filter((u) => u.active !== false));
  let dynamicRoles = $derived(getDynamicPjlpServiceRoles());

  function sortUnitsByLocation(list) {
    const allBuildings = getBuildingOptions({ includeInactive: true });
    const allFloors = getFloorOptions({ includeInactive: true });
    const bOrderMap = new Map(allBuildings.map((b, i) => [b.id, i]));
    const fOrderMap = new Map(allFloors.map((f, i) => [f.code, i]));
    return (list || []).slice().sort((a, b) => {
      const aB = normalizeBuildingId(a.building);
      const bB = normalizeBuildingId(b.building);
      const aBIdx = aB ? (bOrderMap.has(aB) ? bOrderMap.get(aB) : 900) : 999;
      const bBIdx = bB ? (bOrderMap.has(bB) ? bOrderMap.get(bB) : 900) : 999;
      if (aBIdx !== bBIdx) return aBIdx - bBIdx;
      if (aB !== bB) return aB.localeCompare(bB, 'id');

      const aF = normalizeFloor(a.floor);
      const bF = normalizeFloor(b.floor);
      const aFIdx = aF ? (fOrderMap.has(aF) ? fOrderMap.get(aF) : 900) : 999;
      const bFIdx = bF ? (fOrderMap.has(bF) ? fOrderMap.get(bF) : 900) : 999;
      if (aFIdx !== bFIdx) return aFIdx - bFIdx;
      if (aF !== bF) return aF.localeCompare(bF, 'id');

      return String(a.name || '').localeCompare(String(b.name || ''), 'id');
    });
  }

  function buildLocationHierarchy(unitList) {
    const allBuildings = getBuildingOptions({ includeInactive: true });
    const allFloors = getFloorOptions({ includeInactive: true });
    const bCounts = {};
    let missingCount = 0;
    (unitList || []).forEach((u) => {
      const bId = normalizeBuildingId(u.building);
      const fCode = normalizeFloor(u.floor);
      if (!bId || !fCode) {
        missingCount += 1;
      } else {
        bCounts[bId] = (bCounts[bId] || 0) + 1;
      }
    });

    const knownB = new Set();
    const buildings = allBuildings
      .filter((b) => {
        knownB.add(b.id);
        return (bCounts[b.id] || 0) > 0;
      })
      .map((b) => ({ id: b.id, label: b.label, active: b.active, count: bCounts[b.id] || 0 }));
    Object.keys(bCounts).forEach((bId) => {
      if (!knownB.has(bId)) {
        buildings.push({ id: bId, label: formatBuildingLabel(bId), active: true, count: bCounts[bId] });
      }
    });

    const getFloorsForBuilding = (buildingId) => {
      const targetB = normalizeBuildingId(buildingId);
      if (!targetB) return [];
      const fCounts = {};
      (unitList || []).forEach((u) => {
        if (normalizeBuildingId(u.building) !== targetB) return;
        const fCode = normalizeFloor(u.floor);
        if (fCode) fCounts[fCode] = (fCounts[fCode] || 0) + 1;
      });
      const knownF = new Set();
      const floors = allFloors
        .filter((f) => {
          knownF.add(f.code);
          return (fCounts[f.code] || 0) > 0;
        })
        .map((f) => ({ code: f.code, label: f.label, active: f.active, count: fCounts[f.code] || 0 }));
      Object.keys(fCounts).forEach((fCode) => {
        if (!knownF.has(fCode)) {
          floors.push({ code: fCode, label: formatFloorLabel(fCode), active: true, count: fCounts[fCode] });
        }
      });
      return floors;
    };

    return { buildings, missingCount, getFloorsForBuilding };
  }

  let visibleUnits = $derived.by(() => {
    let list;
    if (isKaruOnly) {
      const allowed = new Set(currentUser?.units || []);
      list = activeUnits.filter((u) => allowed.has(u.unitId));
    } else if (userHasAnyRole(currentUser, ['admin', 'manajemen'])) {
      list = activeUnits;
    } else {
      const preferredIds = new Set([
        ...rosterAssignedUnitIds,
        ...(currentUser?.units || []),
        ...inspectionsByUnit.keys()
      ]);
      const filtered = activeUnits.filter((u) => preferredIds.has(u.unitId));
      list = filtered.length > 0 ? filtered : activeUnits;
    }
    return sortUnitsByLocation(list);
  });

  let trackerStats = $derived.by(() => {
    const completedCount = visibleUnits.filter(
      (u) => inspectionsByUnit.get(u.unitId)?.status === 'completed'
    ).length;
    const karuApprovedCount = visibleUnits.filter(
      (u) => inspectionsByUnit.get(u.unitId)?.validation?.status === 'approved'
    ).length;
    const scoredList = visibleUnits
      .map((u) => inspectionsByUnit.get(u.unitId)?.overallScorePct)
      .filter((v) => v !== null && v !== undefined);
    const avgScore =
      scoredList.length > 0
        ? Math.round((scoredList.reduce((a, b) => a + b, 0) / scoredList.length) * 10) / 10
        : null;
    const totalCritical = visibleUnits.reduce(
      (sum, u) => sum + Number(inspectionsByUnit.get(u.unitId)?.totalCriticalIssues || 0),
      0
    );
    return { completedCount, karuApprovedCount, avgScore, totalCritical };
  });

  // Override manual cascading
  let sortedActiveUnits = $derived(sortUnitsByLocation(activeUnits));
  let overrideHierarchy = $derived(buildLocationHierarchy(sortedActiveUnits));
  let overrideHasBuilding = $derived(Boolean(overrideBuilding) && overrideBuilding !== 'NONE');
  let overrideFloors = $derived(
    overrideHasBuilding ? overrideHierarchy.getFloorsForBuilding(overrideBuilding) : []
  );
  let overrideCanPickUnit = $derived(
    overrideBuilding === 'NONE' || (overrideHasBuilding && Boolean(overrideFloor))
  );
  let overrideUnits = $derived.by(() => {
    if (!overrideCanPickUnit) return [];
    return sortedActiveUnits.filter((u) => {
      const bId = normalizeBuildingId(u.building);
      const fCode = normalizeFloor(u.floor);
      if (overrideBuilding === 'NONE') return !bId || !fCode;
      return (
        bId === normalizeBuildingId(overrideBuilding) &&
        fCode === normalizeFloor(overrideFloor)
      );
    });
  });

  // Filter daftar lokasi shift
  let listHierarchy = $derived(buildLocationHierarchy(visibleUnits));
  let listCanPickFloor = $derived(listBuildingFilter !== 'ALL' && listBuildingFilter !== 'NONE');
  let listFloors = $derived(
    listCanPickFloor ? listHierarchy.getFloorsForBuilding(listBuildingFilter) : []
  );
  let listBuildingUnitCount = $derived(
    listCanPickFloor
      ? visibleUnits.filter(
          (u) => normalizeBuildingId(u.building) === normalizeBuildingId(listBuildingFilter)
        ).length
      : visibleUnits.length
  );
  let isListFiltered = $derived(listBuildingFilter !== 'ALL' || listFloorFilter !== 'ALL');
  let filteredVisibleUnits = $derived(
    visibleUnits.filter((u) => {
      const bId = normalizeBuildingId(u.building);
      const fCode = normalizeFloor(u.floor);
      if (listBuildingFilter === 'NONE') return !bId || !fCode;
      if (listBuildingFilter !== 'ALL') {
        if (bId !== normalizeBuildingId(listBuildingFilter)) return false;
        if (listFloorFilter !== 'ALL' && fCode !== normalizeFloor(listFloorFilter)) return false;
      }
      return true;
    })
  );

  // Enriched tracker cards (avoids {@const} in {#each})
  let trackerCards = $derived(
    filteredVisibleUnits.map((u) => {
      const docObj = inspectionsByUnit.get(u.unitId);
      const plotted = getActivePlottedRolesForUnit(u, dynamicRoles).map((rId) => getDynamicRoleMeta(rId));
      const isRoster = rosterAssignedUnitIds.has(u.unitId);
      const unitIncCount = incidentsCountByUnit.get(u.unitId) || 0;
      const locLabel = formatUnitLocation(u);
      const btnLabel = !canInspect
        ? 'Lihat Detail'
        : !docObj
          ? 'Mulai Inspeksi'
          : docObj.validation?.locked && currentUser?.role !== 'admin'
            ? 'Lihat (Terkunci)'
            : docObj.status === 'completed'
              ? 'Lihat / Edit'
              : 'Lanjutkan Draft';
      return { u, docObj, plotted, isRoster, unitIncCount, locLabel, btnLabel };
    })
  );

  // Active unit form derived values
  let activeUnit = $derived(
    activeUnits.find((u) => u.unitId === selectedUnitId) ||
      units.find((u) => u.unitId === selectedUnitId) ||
      null
  );
  let draftMetrics = $derived(
    activeDraft ? computeInspectionMetrics(activeDraft.serviceEvaluations, instrumentsMap) : null
  );
  let isLocked = $derived(Boolean(activeDraft?.validation?.locked));
  let readOnly = $derived(!canInspect || (isLocked && currentUser?.role !== 'admin'));
  let canVerifyKaru = $derived(
    Boolean(activeDraft) &&
      (currentUser?.role === 'admin' ||
        (isKaruUser && (currentUser?.units || []).includes(activeDraft.unitId)))
  );
  let applicableRoles = $derived(
    activeDraft
      ? dynamicRoles.filter((r) => activeDraft.serviceEvaluations?.[r.roleId]?.applicable)
      : []
  );
  let nonApplicableRoles = $derived(
    activeDraft
      ? dynamicRoles.filter((r) => !activeDraft.serviceEvaluations?.[r.roleId]?.applicable)
      : []
  );

  async function loadTrackerData() {
    loadingTracker = true;
    loadError = '';
    selectedUnitId = null;
    activeDraft = null;
    try {
      const [instMap, shiftInspections, supervisorRoster, shiftIncidents] = await Promise.all([
        getAllInstruments(),
        getInspectionsForShift(selectedDate, selectedShift),
        getRosterByDate(selectedDate, 'supervisor').catch(() => null),
        queryShiftIncidents({ briefingId: getBriefingDocId(selectedDate, selectedShift) }).catch(() => [])
      ]);

      instrumentsMap = instMap || {};
      inspectionsByUnit = new Map((shiftInspections || []).map((i) => [i.unitId, i]));

      const incMap = new Map();
      for (const inc of shiftIncidents || []) {
        incMap.set(inc.unitId, (incMap.get(inc.unitId) || 0) + 1);
      }
      incidentsCountByUnit = incMap;

      const assigned = new Set();
      const shiftAssign = supervisorRoster?.assignments?.[selectedShift];
      if (shiftAssign && typeof shiftAssign === 'object') {
        for (const [uId, rawSlot] of Object.entries(shiftAssign)) {
          const slots = normalizeShiftSlots(rawSlot);
          if (slots.some((s) => s.uid === currentUser?.uid)) {
            assigned.add(uId);
          }
        }
      }
      rosterAssignedUnitIds = assigned;
    } catch (err) {
      loadError = err?.message || 'Gagal memuat daftar lokasi & instrumen inspeksi.';
    } finally {
      loadingTracker = false;
    }
  }

  $effect(() => {
    // Track date, shift, and refreshKey
    void selectedDate;
    void selectedShift;
    void refreshKey;
    untrack(() => loadTrackerData());
  });

  async function openUnitInspection(unitId, assignmentSource = 'roster') {
    const unit = activeUnits.find((u) => u.unitId === unitId) || units.find((u) => u.unitId === unitId);
    if (!unit) {
      callbacks.onToast('Ruangan tidak ditemukan.', 'error');
      return;
    }
    selectedUnitId = unit.unitId;
    showAddFacilityForm = false;
    loadingUnitForm = true;
    try {
      const [existingDoc, cleanerRows, facilityRows, incidentRows] = await Promise.all([
        getFieldInspection(unit.unitId, selectedDate, selectedShift),
        queryCleanerReports({ date: selectedDate, unitId: unit.unitId }).catch(() => []),
        queryFacilityIssues({ unitId: unit.unitId, status: 'ACTIVE' }).catch(() => []),
        queryShiftIncidents({ unitId: unit.unitId }).catch(() => [])
      ]);

      unitCleanerReports = (cleanerRows || []).filter((r) => r.shiftCode === selectedShift);
      unitFacilityIssues = facilityRows || [];
      const curBriefingId = getBriefingDocId(selectedDate, selectedShift);
      unitIncidents = (incidentRows || []).filter(
        (inc) => inc.briefingId === curBriefingId || inc.status !== 'Closed'
      );

      const source =
        existingDoc?.assignmentSource ||
        (rosterAssignedUnitIds.has(unit.unitId) ? 'roster' : assignmentSource);

      const normalized = normalizeInspectionWithInstruments(
        existingDoc,
        unit,
        selectedDate,
        selectedShift,
        instrumentsMap,
        currentUser,
        source
      );
      activeDraft = normalized;
      karuVerifyNote = normalized.validation?.karuNote || '';

      const photoIds = [];
      for (const r of dynamicRoles) {
        for (const it of normalized.serviceEvaluations?.[r.roleId]?.items || []) {
          if (Array.isArray(it.photoFileIds)) photoIds.push(...it.photoFileIds);
        }
      }
      if (photoIds.length > 0) {
        const urlMap = await resolveFileUrls(photoIds).catch(() => ({}));
        resolvedPhotoUrls = { ...resolvedPhotoUrls, ...urlMap };
      }

      const firstApplicable = dynamicRoles.find(
        (r) => normalized.serviceEvaluations?.[r.roleId]?.applicable
      );
      expandedRoleId = firstApplicable?.roleId || '';
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat form inspeksi.', 'error');
      selectedUnitId = null;
      activeDraft = null;
    } finally {
      loadingUnitForm = false;
    }
  }

  function handleOverrideOpen() {
    if (!overrideBuilding) {
      callbacks.onToast('Pilih gedung terlebih dahulu.', 'warning');
      return;
    }
    if (overrideBuilding !== 'NONE' && !overrideFloor) {
      callbacks.onToast('Pilih lantai terlebih dahulu.', 'warning');
      return;
    }
    if (!overrideUnitId) {
      callbacks.onToast('Pilih ruangan terlebih dahulu.', 'warning');
      return;
    }
    openUnitInspection(overrideUnitId, 'manual_override');
  }

  function resetListFilter() {
    listBuildingFilter = 'ALL';
    listFloorFilter = 'ALL';
  }

  function getEvalItem(roleId, itemId) {
    const items = activeDraft?.serviceEvaluations?.[roleId]?.items || [];
    return items.find((i) => i.id === itemId) || { id: itemId, status: 'pending', note: '', photoFileIds: [] };
  }

  function getPhotoUrl(fid) {
    return resolvedPhotoUrls[fid] || getCachedFileUrl(fid) || '';
  }

  function markAllRoleOk(roleId) {
    const ev = activeDraft?.serviceEvaluations?.[roleId];
    if (!ev) return;
    ev.items = (ev.items || []).map((it) => ({ ...it, status: 'ok' }));
  }

  function markGroupOk(roleId, groupId) {
    const instDoc = instrumentsMap[roleId];
    const grp = (instDoc?.groups || []).find((g) => g.groupId === groupId);
    const ids = new Set((grp?.items || []).map((i) => i.id));
    const ev = activeDraft?.serviceEvaluations?.[roleId];
    if (!ev) return;
    ev.items = (ev.items || []).map((it) => (ids.has(it.id) ? { ...it, status: 'ok' } : it));
  }

  function addRoleToInspection(roleId) {
    if (!activeDraft?.serviceEvaluations?.[roleId]) return;
    activeDraft.serviceEvaluations[roleId].applicable = true;
    expandedRoleId = roleId;
  }

  function removeRoleFromInspection(roleId) {
    if (!activeDraft?.serviceEvaluations?.[roleId]) return;
    activeDraft.serviceEvaluations[roleId].applicable = false;
    expandedRoleId = '';
  }

  function setItemStatus(roleId, itemId, status) {
    const ev = activeDraft?.serviceEvaluations?.[roleId];
    if (!ev) return;
    const target = (ev.items || []).find((i) => i.id === itemId);
    if (target) target.status = status;
  }

  function setItemNote(roleId, itemId, value) {
    const ev = activeDraft?.serviceEvaluations?.[roleId];
    if (!ev) return;
    const target = (ev.items || []).find((i) => i.id === itemId);
    if (target) target.note = value;
  }

  async function handleItemPhotoUpload(roleId, itemId, e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const target = (activeDraft?.serviceEvaluations?.[roleId]?.items || []).find((i) => i.id === itemId);
    if (!target) return;
    try {
      callbacks.onToast('Mengompres & mengunggah foto bukti...', 'info');
      const uploaded = await uploadFile(
        file,
        { entityType: 'field_inspection', entityId: activeDraft.inspectionId, unitId: activeDraft.unitId },
        currentUser
      );
      if (uploaded?.fileId) {
        target.photoFileIds = [...(target.photoFileIds || []), uploaded.fileId].slice(0, 3);
        if (uploaded.url) {
          resolvedPhotoUrls = { ...resolvedPhotoUrls, [uploaded.fileId]: uploaded.url };
        } else {
          const urlMap = await resolveFileUrls([uploaded.fileId]).catch(() => ({}));
          resolvedPhotoUrls = { ...resolvedPhotoUrls, ...urlMap };
        }
        callbacks.onToast('Foto bukti berhasil diunggah.', 'success');
      }
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
    } finally {
      e.target.value = '';
    }
  }

  function removeItemPhoto(roleId, itemId, fileId) {
    const target = (activeDraft?.serviceEvaluations?.[roleId]?.items || []).find((i) => i.id === itemId);
    if (!target) return;
    target.photoFileIds = (target.photoFileIds || []).filter((id) => id !== fileId);
    deleteFileRecord(fileId).catch(() => {});
  }

  async function handleVerifyCleaner(crId) {
    try {
      await verifyCleanerReport(
        crId,
        { status: 'approved', note: 'Diverifikasi saat inspeksi lapangan' },
        currentUser
      );
      unitCleanerReports = unitCleanerReports.map((cr) =>
        cr.reportId === crId
          ? { ...cr, verification: { ...(cr.verification || {}), status: 'approved' } }
          : cr
      );
      const linked = activeDraft.serviceEvaluations?.cleaner?.linkedCleanerReportIds || [];
      if (!linked.includes(crId)) {
        activeDraft.serviceEvaluations.cleaner.linkedCleanerReportIds = [...linked, crId];
      }
      callbacks.onToast('Laporan mandiri cleaner berhasil diverifikasi.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memverifikasi laporan cleaner.', 'error');
    }
  }

  async function handleSubmitFacilityIssue() {
    const spot = facSpot.trim();
    const description = facDesc.trim();
    if (!spot || !description) {
      callbacks.onToast('Titik lokasi dan deskripsi kerusakan wajib diisi.', 'warning');
      return;
    }
    submittingFac = true;
    try {
      const created = await createFacilityIssue(
        {
          date: selectedDate,
          shiftCode: selectedShift,
          unitId: activeDraft.unitId,
          unitName: activeDraft.unitName,
          locationName: spot,
          spotDetail: spot,
          category: facCategory,
          urgency: facUrgency,
          description,
          sourceReportId: activeDraft.inspectionId
        },
        currentUser
      );
      unitFacilityIssues = [created, ...unitFacilityIssues];
      activeDraft.facilitySummary = {
        condition: 'Ada Kerusakan',
        linkedIssueIds: [...(activeDraft.facilitySummary?.linkedIssueIds || []), created.issueId],
        note: activeDraft.facilitySummary?.note || ''
      };
      facSpot = '';
      facDesc = '';
      showAddFacilityForm = false;
      callbacks.onToast('Tiket kerusakan sarpras berhasil disimpan ke facility_issues.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan laporan sarpras.', 'error');
    } finally {
      submittingFac = false;
    }
  }

  async function handleUpdateIncidentStatus(incId, nextStatus) {
    try {
      await updateShiftIncident(incId, { status: nextStatus }, currentUser);
      unitIncidents = unitIncidents.map((x) =>
        x.incidentId === incId ? { ...x, status: nextStatus } : x
      );
      callbacks.onToast(`Status komplain diperbarui ke "${nextStatus}".`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memperbarui status komplain.', 'error');
    }
  }

  async function handleSaveInspection(targetStatus) {
    if (!activeDraft) return;
    if (targetStatus === 'completed') {
      const m = computeInspectionMetrics(activeDraft.serviceEvaluations, instrumentsMap);
      const unanswered = m.totalItems - m.answeredItems;
      if (unanswered > 0) {
        const ok = await confirmDialog({
          title: `${unanswered} Butir Belum Dinilai`,
          text: 'Masih ada butir instrumen yang belum dipilih statusnya. Tetap selesaikan inspeksi ruangan ini?',
          confirmText: 'Ya, Selesaikan',
          cancelText: 'Lengkapi Dulu',
          icon: 'warning'
        });
        if (!ok) return;
      }
    }
    activeDraft.facilitySummary = {
      condition: unitFacilityIssues.length > 0 ? 'Ada Kerusakan' : 'Baik / Tidak Ada Kerusakan',
      linkedIssueIds: unitFacilityIssues.map((f) => f.issueId),
      note: activeDraft.facilitySummary?.note || ''
    };
    activeDraft.status = targetStatus;
    isSaving = true;
    try {
      const saved = await saveFieldInspection($state.snapshot(activeDraft), instrumentsMap, currentUser);
      activeDraft = saved;
      const nextMap = new Map(inspectionsByUnit);
      nextMap.set(saved.unitId, saved);
      inspectionsByUnit = nextMap;
      callbacks.onToast(
        targetStatus === 'completed'
          ? `Inspeksi ${saved.unitName} berhasil diselesaikan.`
          : `Draft inspeksi ${saved.unitName} berhasil disimpan.`,
        'success'
      );
      if (targetStatus === 'completed') {
        selectedUnitId = null;
        activeDraft = null;
      }
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan inspeksi.', 'error');
    } finally {
      isSaving = false;
    }
  }

  async function handleKaruVerify(approved) {
    if (!activeDraft) return;
    try {
      const updated = await verifyFieldInspectionByKaru(
        activeDraft.inspectionId,
        { approved, karuNote: karuVerifyNote, locked: approved },
        currentUser
      );
      activeDraft.validation = updated.validation;
      const nextMap = new Map(inspectionsByUnit);
      nextMap.set(activeDraft.unitId, $state.snapshot(activeDraft));
      inspectionsByUnit = nextMap;
      callbacks.onToast(
        approved
          ? `Laporan ruangan ${activeDraft.unitName} disetujui & dikunci.`
          : `Kunci laporan ${activeDraft.unitName} dibuka kembali.`,
        'success'
      );
    } catch (err) {
      callbacks.onToast(
        err?.message || (approved ? 'Gagal memverifikasi laporan ruangan.' : 'Gagal membuka kunci ruangan.'),
        'error'
      );
    }
  }
</script>

{#if loadingTracker}
  <div class="card p-6 text-center text-sm text-slate-500">
    Memuat daftar lokasi &amp; instrumen inspeksi...
  </div>
{:else if loadError}
  <div class="card p-6 text-sm text-rose-700">
    Gagal memuat Tahap 2 (Inspeksi Lapangan): {loadError}
  </div>
{:else if loadingUnitForm}
  <div class="card p-6 text-center text-sm text-slate-500">
    Memuat form inspeksi {activeUnit?.name || selectedUnitId}...
  </div>
{:else if activeDraft && draftMetrics}
  <!-- Form Inspeksi per Ruangan -->
  <div class="space-y-4">
    <!-- Header Inspeksi Lokasi -->
    <div class="card p-4 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div class="space-y-1">
          <button
            type="button"
            onclick={() => {
              selectedUnitId = null;
              activeDraft = null;
            }}
            class="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 touch-manipulation py-1"
          >
            ← Kembali ke Daftar Lokasi
          </button>
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-base font-bold text-slate-900">{activeDraft.unitName}</h3>
            {#if activeUnit && formatUnitLocation(activeUnit)}
              <span class="inline-flex items-center rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {formatUnitLocation(activeUnit)}
              </span>
            {/if}
            <span class={activeDraft.status === 'completed' ? 'badge-green' : 'badge-yellow'}>
              {activeDraft.status === 'completed' ? '✓ Selesai' : 'Draft'}
            </span>
            {#if isLocked}
              <span class="inline-flex items-center rounded-full bg-indigo-100 text-indigo-800 px-2 py-0.5 text-[11px] font-semibold">
                🔒 Terkunci Ka.Ru
              </span>
            {/if}
          </div>
        </div>

        <div class="grid grid-cols-3 gap-2 text-center w-full sm:w-auto">
          <div class="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5">
            <div class="text-[10px] text-slate-500">Skor</div>
            <div
              class="text-sm font-bold {draftMetrics.overallScorePct === null
                ? 'text-slate-400'
                : draftMetrics.overallScorePct >= 90
                  ? 'text-emerald-700'
                  : 'text-amber-600'}"
            >
              {draftMetrics.overallScorePct !== null ? formatPct(draftMetrics.overallScorePct) : '-'}
            </div>
          </div>
          <div class="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5">
            <div class="text-[10px] text-slate-500">Progres</div>
            <div class="text-sm font-bold text-teal-700">{draftMetrics.completionPct}%</div>
          </div>
          <div class="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5">
            <div class="text-[10px] text-slate-500">Kritis</div>
            <div class="text-sm font-bold {draftMetrics.totalCriticalIssues > 0 ? 'text-rose-700' : 'text-emerald-700'}">
              {draftMetrics.totalCriticalIssues}
            </div>
          </div>
        </div>
      </div>

      {#if activeDraft.validation?.karuNote}
        <div class="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
          <strong>Catatan Ka.Ru ({activeDraft.validation.approvedByName || 'Ka.Ru'}):</strong>
          {activeDraft.validation.karuNote}
        </div>
      {/if}
    </div>

    <!-- Komplain / Insiden Terkait Ruangan Ini -->
    {#if unitIncidents.length > 0}
      <div class="card p-4 border-rose-200 bg-rose-50/30 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-sm font-bold text-rose-900">
            Komplain / Insiden di {activeDraft.unitName} ({unitIncidents.length})
          </h4>
          <span class="text-[11px] text-rose-700">Tercatat pada shift ini / masih terbuka</span>
        </div>
        <div class="space-y-2">
          {#each unitIncidents as inc (inc.incidentId)}
            <div class="rounded-lg border border-rose-200 bg-white p-3 space-y-1.5">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div class="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <span>{inc.category}</span>
                  <span class="text-slate-400">•</span>
                  <span class="text-slate-600">{inc.date} {inc.time || ''}</span>
                  {#if inc.spotDetail}
                    <span class="text-slate-500">({inc.spotDetail})</span>
                  {/if}
                </div>
                <span class={getIncidentStatusMeta(inc.status).badgeClass}>
                  {getIncidentStatusMeta(inc.status).label}
                </span>
              </div>
              <p class="text-xs text-slate-700 leading-relaxed">{inc.detail}</p>
              {#if inc.action}
                <p class="text-[11px] text-slate-600">
                  <strong>Tindak lanjut:</strong> {inc.action}
                </p>
              {/if}
              {#if !readOnly || canVerifyKaru}
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <select
                    class="input-field py-1.5 px-2 text-xs w-full sm:w-44 touch-manipulation"
                    value={inc.status}
                    onchange={(e) => handleUpdateIncidentStatus(inc.incidentId, e.currentTarget.value)}
                  >
                    {#each INCIDENT_STATUSES as s (s.id)}
                      <option value={s.id}>{s.label}</option>
                    {/each}
                  </select>
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Penilaian Kualitas Pelayanan per Jenis PJLP -->
    <div class="space-y-2.5">
      {#if applicableRoles.length === 0}
        <div class="card p-5 text-center text-xs text-slate-500">
          Belum ada jenis tenaga PJLP yang diplot di ruangan ini. Tambahkan melalui tombol di bawah atau atur di Master Ruangan.
        </div>
      {:else}
        {#each applicableRoles as roleMeta (roleMeta.roleId)}
          <div class="card overflow-hidden border-slate-200">
            <button
              type="button"
              onclick={() => (expandedRoleId = expandedRoleId === roleMeta.roleId ? '' : roleMeta.roleId)}
              class="w-full text-left px-4 py-3.5 flex items-center justify-between gap-2 touch-manipulation hover:bg-slate-50/70 transition"
            >
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold {roleMeta.badgeClass}">
                    {roleMeta.label}
                  </span>
                  {#if draftMetrics.perRole[roleMeta.roleId]?.scorePct !== null && draftMetrics.perRole[roleMeta.roleId]?.scorePct !== undefined}
                    <span
                      class="text-xs font-bold {draftMetrics.perRole[roleMeta.roleId].scorePct >= 90
                        ? 'text-emerald-700'
                        : 'text-amber-700'}"
                    >
                      {formatPct(draftMetrics.perRole[roleMeta.roleId].scorePct)}
                    </span>
                  {:else}
                    <span class="text-xs text-slate-400">Belum dinilai</span>
                  {/if}
                  {#if (draftMetrics.perRole[roleMeta.roleId]?.criticalIssuesCount || 0) > 0}
                    <span class="badge-red">{draftMetrics.perRole[roleMeta.roleId].criticalIssuesCount} kritis</span>
                  {/if}
                </div>
                <div class="text-[11px] text-slate-500 flex flex-wrap gap-x-2">
                  <span>Sesuai: <strong class="text-emerald-700">{draftMetrics.perRole[roleMeta.roleId]?.okCount || 0}</strong></span>
                  <span>
                    Kurang:
                    <strong class={(draftMetrics.perRole[roleMeta.roleId]?.issueCount || 0) > 0 ? 'text-rose-700' : 'text-slate-700'}>
                      {draftMetrics.perRole[roleMeta.roleId]?.issueCount || 0}
                    </strong>
                  </span>
                  <span>N/A: <strong>{draftMetrics.perRole[roleMeta.roleId]?.naCount || 0}</strong></span>
                  <span>Sisa: <strong>{draftMetrics.perRole[roleMeta.roleId]?.pendingCount || 0}</strong></span>
                </div>
              </div>
              <span class="text-slate-400 text-sm font-bold shrink-0 px-1">
                {expandedRoleId === roleMeta.roleId ? '▲' : '▼'}
              </span>
            </button>

            {#if expandedRoleId === roleMeta.roleId}
              <div class="border-t border-slate-100 p-3.5 sm:p-4 space-y-4 bg-slate-50/40">
                {#if !readOnly}
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onclick={() => markAllRoleOk(roleMeta.roleId)}
                      class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5 text-emerald-800 border-emerald-200 bg-emerald-50 hover:bg-emerald-100"
                    >
                      ✓ Tandai Semua {roleMeta.shortLabel} Sesuai
                    </button>
                    {#if !activeDraft.serviceEvaluations[roleMeta.roleId]?.plottedDefault}
                      <button
                        type="button"
                        onclick={() => removeRoleFromInspection(roleMeta.roleId)}
                        class="text-xs text-rose-600 hover:underline touch-manipulation py-1"
                      >
                        Hapus dari inspeksi ini
                      </button>
                    {/if}
                  </div>
                {/if}

                <!-- Panel Spot-Check Laporan Mandiri Cleaner -->
                {#if roleMeta.roleId === 'cleaner'}
                  <div class="rounded-xl border border-teal-200 bg-teal-50/50 p-3 space-y-2">
                    <div class="text-xs font-bold text-teal-900">
                      Spot-Check Laporan Mandiri Cleaner Shift Ini ({unitCleanerReports.length})
                    </div>
                    {#if unitCleanerReports.length === 0}
                      <p class="text-[11px] text-slate-500">
                        Belum ada laporan mandiri cleaner pada ruangan &amp; shift ini.
                      </p>
                    {:else}
                      {#each unitCleanerReports as cr (cr.reportId)}
                        <div class="rounded-lg border border-teal-200/80 bg-white p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div class="text-xs space-y-0.5">
                            <div class="font-semibold text-slate-800">
                              {cr.cleaner?.name || 'Cleaner'} • Progres {Number(cr.summary?.completionPct || 0)}%
                            </div>
                            <div class="text-[11px] text-slate-500">
                              {Number(cr.summary?.cleanLocations || 0)} zona bersih • {Number(cr.summary?.issueLocations || 0)} zona kendala
                              {#if (cr.verification?.status || 'pending') === 'approved'}
                                <span class="badge-green ml-1">✓ Terverifikasi</span>
                              {:else}
                                <span class="badge-yellow ml-1">Menunggu Verifikasi</span>
                              {/if}
                            </div>
                          </div>
                          {#if !readOnly && (cr.verification?.status || 'pending') !== 'approved'}
                            <button
                              type="button"
                              onclick={() => handleVerifyCleaner(cr.reportId)}
                              class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5 text-emerald-800 border-emerald-200 bg-emerald-50"
                            >
                              ✓ Verifikasi Sesuai
                            </button>
                          {/if}
                        </div>
                      {/each}
                    {/if}
                  </div>
                {/if}

                <!-- Kelompok & Butir Instrumen -->
                {#each instrumentsMap[roleMeta.roleId]?.groups || [] as grp (grp.groupId)}
                  {#if (grp.items || []).filter((i) => i.active !== false).length > 0}
                    <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
                      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                        <h4 class="text-xs font-bold text-slate-800">{grp.title}</h4>
                        {#if !readOnly}
                          <button
                            type="button"
                            onclick={() => markGroupOk(roleMeta.roleId, grp.groupId)}
                            class="text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 touch-manipulation py-1 px-2 rounded bg-emerald-50 border border-emerald-200"
                          >
                            Semua Sesuai ✓
                          </button>
                        {/if}
                      </div>

                      <div class="space-y-2.5">
                        {#each (grp.items || []).filter((i) => i.active !== false) as it (it.id)}
                          <div
                            class="rounded-lg border {getEvalItem(roleMeta.roleId, it.id).status === 'issue'
                              ? 'border-rose-300 bg-rose-50/40'
                              : 'border-slate-100 bg-slate-50/40'} p-2.5 space-y-2"
                          >
                            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div class="text-xs text-slate-800 leading-snug flex-1">
                                {it.label}
                                {#if it.critical}
                                  <span class="ml-1 inline-flex items-center rounded bg-rose-100 text-rose-700 px-1.5 py-0.2 text-[10px] font-bold">
                                    Kritis
                                  </span>
                                {/if}
                              </div>
                              <div class="grid grid-cols-3 gap-1.5 shrink-0 w-full sm:w-auto">
                                <button
                                  type="button"
                                  disabled={readOnly}
                                  onclick={() => setItemStatus(roleMeta.roleId, it.id, 'ok')}
                                  class="touch-manipulation rounded-lg border px-2.5 py-2 sm:py-1.5 text-xs font-semibold transition {getEvalItem(roleMeta.roleId, it.id).status === 'ok'
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'} {readOnly ? 'opacity-70 pointer-events-none' : ''}"
                                >
                                  Sesuai
                                </button>
                                <button
                                  type="button"
                                  disabled={readOnly}
                                  onclick={() => setItemStatus(roleMeta.roleId, it.id, 'issue')}
                                  class="touch-manipulation rounded-lg border px-2.5 py-2 sm:py-1.5 text-xs font-semibold transition {getEvalItem(roleMeta.roleId, it.id).status === 'issue'
                                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-rose-50'} {readOnly ? 'opacity-70 pointer-events-none' : ''}"
                                >
                                  Kurang
                                </button>
                                <button
                                  type="button"
                                  disabled={readOnly}
                                  onclick={() => setItemStatus(roleMeta.roleId, it.id, 'na')}
                                  class="touch-manipulation rounded-lg border px-2.5 py-2 sm:py-1.5 text-xs font-semibold transition {getEvalItem(roleMeta.roleId, it.id).status === 'na'
                                    ? 'bg-slate-600 text-white border-slate-600 shadow-sm'
                                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'} {readOnly ? 'opacity-70 pointer-events-none' : ''}"
                                >
                                  N/A
                                </button>
                              </div>
                            </div>

                            {#if getEvalItem(roleMeta.roleId, it.id).status === 'issue' || getEvalItem(roleMeta.roleId, it.id).note || (getEvalItem(roleMeta.roleId, it.id).photoFileIds || []).length > 0}
                              <div class="space-y-2 pt-1">
                                <textarea
                                  rows="2"
                                  class="input-field text-xs"
                                  placeholder="Jelaskan temuan & tindak lanjut cepat di lapangan (wajib untuk status Kurang)..."
                                  value={getEvalItem(roleMeta.roleId, it.id).note || ''}
                                  oninput={(e) => setItemNote(roleMeta.roleId, it.id, e.currentTarget.value)}
                                  disabled={readOnly}
                                ></textarea>
                                <div class="flex flex-wrap items-center gap-2">
                                  {#each getEvalItem(roleMeta.roleId, it.id).photoFileIds || [] as fid (fid)}
                                    <div class="relative w-14 h-14 rounded-lg border border-slate-200 overflow-hidden bg-slate-100">
                                      {#if getPhotoUrl(fid)}
                                        <img src={getPhotoUrl(fid)} alt="Bukti" class="w-full h-full object-cover" />
                                      {:else}
                                        <div class="w-full h-full flex items-center justify-center text-[10px] text-slate-400">Foto</div>
                                      {/if}
                                      {#if !readOnly}
                                        <button
                                          type="button"
                                          onclick={() => removeItemPhoto(roleMeta.roleId, it.id, fid)}
                                          class="absolute top-0 right-0 bg-rose-600 text-white text-[10px] px-1 rounded-bl"
                                        >
                                          ×
                                        </button>
                                      {/if}
                                    </div>
                                  {/each}
                                  {#if !readOnly && (getEvalItem(roleMeta.roleId, it.id).photoFileIds || []).length < 3}
                                    <label class="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-700 cursor-pointer touch-manipulation hover:bg-slate-50">
                                      <span>📷 Foto Bukti</span>
                                      <input
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        class="hidden"
                                        onchange={(e) => handleItemPhotoUpload(roleMeta.roleId, it.id, e)}
                                      />
                                    </label>
                                  {/if}
                                </div>
                              </div>
                            {/if}
                          </div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      {/if}

      <!-- Opsi Tambah Penilaian Jenis Tenaga Insidental -->
      {#if !readOnly && nonApplicableRoles.length > 0}
        <div class="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3 flex flex-wrap items-center gap-2">
          <span class="text-[11px] text-slate-500">Tambah penilaian insidental di ruangan ini:</span>
          {#each nonApplicableRoles as r (r.roleId)}
            <button
              type="button"
              onclick={() => addRoleToInspection(r.roleId)}
              class="btn-secondary touch-manipulation text-[11px] px-2.5 py-1.5"
            >
              + {r.label}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Kondisi Sarana & Prasarana Ruangan -->
    <div class="card p-4 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h4 class="text-sm font-bold text-slate-800">Kondisi Sarana &amp; Prasarana ({activeDraft.unitName})</h4>
          <p class="text-xs text-slate-500">
            Terhubung langsung ke tiket <code>facility_issues</code> (termasuk kerusakan terbuka dari shift sebelumnya).
          </p>
        </div>
        {#if !readOnly}
          <button
            type="button"
            onclick={() => (showAddFacilityForm = !showAddFacilityForm)}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs text-rose-700 border-rose-200 bg-rose-50 hover:bg-rose-100"
          >
            {showAddFacilityForm ? 'Tutup Form Sarpras' : '+ Lapor Kerusakan Sarpras'}
          </button>
        {/if}
      </div>

      {#if showAddFacilityForm && !readOnly}
        <div class="rounded-xl border border-rose-200 bg-rose-50/40 p-3.5 space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label class="label-field" for="fac-cat">Kategori Kerusakan</label>
              <select id="fac-cat" class="input-field touch-manipulation" bind:value={facCategory}>
                {#each FACILITY_ISSUE_CATEGORIES as c (c)}
                  <option value={c}>{c}</option>
                {/each}
              </select>
            </div>
            <div>
              <label class="label-field" for="fac-urg">Tingkat Urgensi</label>
              <select id="fac-urg" class="input-field touch-manipulation" bind:value={facUrgency}>
                {#each FACILITY_ISSUE_URGENCIES as u (u.id)}
                  <option value={u.id}>{u.label}</option>
                {/each}
              </select>
            </div>
            <div>
              <label class="label-field" for="fac-spot">Titik / Sub-Lokasi <span class="text-rose-600">*</span></label>
              <input
                id="fac-spot"
                type="text"
                class="input-field"
                placeholder="Contoh: Toilet Pasien / Ruang Triase"
                bind:value={facSpot}
              />
            </div>
          </div>
          <div>
            <label class="label-field" for="fac-desc">Deskripsi Kerusakan <span class="text-rose-600">*</span></label>
            <textarea
              id="fac-desc"
              rows="2"
              class="input-field text-xs"
              placeholder="Jelaskan kondisi kerusakan sarana/prasarana..."
              bind:value={facDesc}
            ></textarea>
          </div>
          <button
            type="button"
            disabled={submittingFac}
            onclick={handleSubmitFacilityIssue}
            class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
          >
            {submittingFac ? 'Menyimpan...' : 'Simpan Tiket Kerusakan Sarpras'}
          </button>
        </div>
      {/if}

      <div class="space-y-2">
        {#if unitFacilityIssues.length === 0}
          <div class="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
            ✓ Tidak ada laporan kerusakan sarana &amp; prasarana aktif di ruangan ini.
          </div>
        {:else}
          {#each unitFacilityIssues as fi (fi.issueId)}
            <div class="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-1">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div class="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <span>{fi.locationName || fi.spotDetail || activeDraft.unitName}</span>
                  <span class="text-slate-400">•</span>
                  <span class="text-slate-600">{fi.category}</span>
                  <span class={fi.urgency === 'Darurat' ? 'badge-red' : fi.urgency === 'Sedang' ? 'badge-yellow' : 'badge-slate'}>
                    {fi.urgency}
                  </span>
                </div>
                <span class={getFacilityIssueStatusMeta(fi.status).badgeClass}>
                  {getFacilityIssueStatusMeta(fi.status).label}
                </span>
              </div>
              <p class="text-xs text-slate-700">{fi.description}</p>
              <div class="text-[10px] text-slate-400">
                Dilaporkan {fi.date} oleh {fi.reportedBy?.name || 'Petugas'}
              </div>
            </div>
          {/each}
        {/if}
      </div>

      <div>
        <label for="insp-unit-handover" class="label-field">
          Ringkasan Kondisi Sarpras &amp; Catatan Handover Ruangan
        </label>
        <textarea
          id="insp-unit-handover"
          rows="2"
          class="input-field text-xs"
          placeholder="Catatan tindak lanjut khusus untuk ruangan ini (terlihat oleh Ka.Ru & shift berikutnya)..."
          bind:value={activeDraft.unitHandoverNote}
          disabled={readOnly}
        ></textarea>
      </div>
    </div>

    <!-- Panel Verifikasi Parsial Kepala Ruangan -->
    {#if canVerifyKaru}
      <div class="card p-4 border-indigo-200 bg-indigo-50/40 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 class="text-sm font-bold text-indigo-900">Verifikasi Kepala Ruangan — {activeDraft.unitName}</h4>
            <p class="text-xs text-slate-600">
              Verifikasi ini bersifat parsial khusus ruangan <strong>{activeDraft.unitName}</strong> dan tidak memengaruhi ruangan lain.
            </p>
          </div>
          <span class={isLocked ? 'badge-green' : 'badge-yellow'}>
            {isLocked ? '✓ Terverifikasi & Terkunci' : 'Menunggu Verifikasi Ka.Ru'}
          </span>
        </div>
        <div>
          <label for="karu-verify-note" class="label-field">Catatan / Masukan Ka.Ru (Opsional)</label>
          <textarea
            id="karu-verify-note"
            rows="2"
            class="input-field text-xs"
            placeholder="Contoh: Kebersihan toilet pasien mohon dipantau ulang di shift berikutnya..."
            bind:value={karuVerifyNote}
          ></textarea>
        </div>
        <div class="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onclick={() => handleKaruVerify(true)}
            class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs font-semibold"
          >
            ✓ Setujui &amp; Kunci Laporan {activeDraft.unitName}
          </button>
          {#if isLocked}
            <button
              type="button"
              onclick={() => handleKaruVerify(false)}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs text-amber-800 border-amber-300"
            >
              Buka Kunci Ruangan
            </button>
          {/if}
        </div>
      </div>
    {/if}

    <!-- Tombol Simpan Bertahap Mobile-First -->
    {#if !readOnly}
      <div class="card p-4 flex flex-col sm:flex-row sm:items-center justify-end gap-2.5">
        <button
          type="button"
          disabled={isSaving}
          onclick={() => handleSaveInspection('draft')}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs sm:text-sm font-semibold"
        >
          {isSaving ? 'Menyimpan...' : 'Simpan Draft'}
        </button>
        <button
          type="button"
          disabled={isSaving}
          onclick={() => handleSaveInspection('completed')}
          class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs sm:text-sm font-semibold"
        >
          {isSaving ? 'Menyimpan...' : '✓ Selesaikan Inspeksi Lokasi Ini'}
        </button>
      </div>
    {/if}
  </div>
{:else}
  <!-- Tracker Daftar Lokasi Shift -->
  <div class="space-y-4">
    <!-- Ringkasan Progres Inspeksi -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      <div class="card p-3">
        <div class="text-[11px] font-medium text-slate-500">Progres Lokasi</div>
        <div class="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
          {trackerStats.completedCount} / {visibleUnits.length}
        </div>
        <div class="text-[11px] text-slate-500 mt-0.5">Lokasi selesai diinspeksi</div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] font-medium text-slate-500">Rata-rata Skor</div>
        <div
          class="text-lg sm:text-xl font-bold {trackerStats.avgScore === null
            ? 'text-slate-400'
            : trackerStats.avgScore >= 90
              ? 'text-emerald-700'
              : 'text-amber-600'} mt-0.5"
        >
          {trackerStats.avgScore !== null ? formatPct(trackerStats.avgScore) : '-'}
        </div>
        <div class="text-[11px] text-slate-500 mt-0.5">Kualitas layanan PJLP</div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] font-medium text-slate-500">Temuan Kritis</div>
        <div class="text-lg sm:text-xl font-bold {trackerStats.totalCritical > 0 ? 'text-rose-700' : 'text-emerald-700'} mt-0.5">
          {trackerStats.totalCritical}
        </div>
        <div class="text-[11px] text-slate-500 mt-0.5">Butir kritis berstatus Kurang</div>
      </div>
      <div class="card p-3">
        <div class="text-[11px] font-medium text-slate-500">Verifikasi Ka.Ru</div>
        <div class="text-lg sm:text-xl font-bold text-teal-700 mt-0.5">
          {trackerStats.karuApprovedCount} / {visibleUnits.length}
        </div>
        <div class="text-[11px] text-slate-500 mt-0.5">Ruangan disetujui Ka.Ru</div>
      </div>
    </div>

    <!-- Mode Override Pilih Lokasi Manual -->
    {#if canInspect}
      <div class="card p-4 space-y-3">
        <div>
          <h3 class="text-sm font-bold text-slate-800">Pilih Lokasi Inspeksi Tambahan (Override Manual)</h3>
          <p class="text-xs text-slate-500">
            Pilih berurutan dari Gedung, Lantai, lalu Ruangan untuk mulai inspeksi lokasi di luar roster.
          </p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label for="insp-override-building" class="block text-[11px] font-semibold text-slate-600 mb-1">
              1. Pilih Gedung
            </label>
            <select
              id="insp-override-building"
              class="input-field py-2.5 sm:py-2 text-base sm:text-xs w-full touch-manipulation"
              bind:value={overrideBuilding}
              onchange={() => {
                overrideFloor = '';
                overrideUnitId = '';
              }}
            >
              <option value="">-- Pilih Gedung --</option>
              {#each overrideHierarchy.buildings as b (b.id)}
                <option value={b.id}>{b.label} ({b.count})</option>
              {/each}
              {#if overrideHierarchy.missingCount > 0}
                <option value="NONE">Belum Ada Gedung/Lantai ({overrideHierarchy.missingCount})</option>
              {/if}
            </select>
          </div>
          <div>
            <label for="insp-override-floor" class="block text-[11px] font-semibold text-slate-600 mb-1">
              2. Pilih Lantai
            </label>
            <select
              id="insp-override-floor"
              class="input-field py-2.5 sm:py-2 text-base sm:text-xs w-full touch-manipulation {!overrideHasBuilding ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}"
              bind:value={overrideFloor}
              onchange={() => (overrideUnitId = '')}
              disabled={!overrideHasBuilding}
            >
              {#if !overrideBuilding}
                <option value="">Pilih gedung dahulu</option>
              {:else if overrideBuilding === 'NONE'}
                <option value="">Tidak ada lantai</option>
              {:else}
                <option value="">-- Pilih Lantai --</option>
                {#each overrideFloors as f (f.code)}
                  <option value={f.code}>{f.label} ({f.count})</option>
                {/each}
              {/if}
            </select>
          </div>
          <div>
            <label for="insp-override-unit" class="block text-[11px] font-semibold text-slate-600 mb-1">
              3. Pilih Ruangan
            </label>
            <select
              id="insp-override-unit"
              class="input-field py-2.5 sm:py-2 text-base sm:text-xs w-full touch-manipulation {!overrideCanPickUnit ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}"
              bind:value={overrideUnitId}
              disabled={!overrideCanPickUnit}
            >
              {#if !overrideCanPickUnit}
                <option value="">{!overrideBuilding ? 'Pilih gedung & lantai dahulu' : 'Pilih lantai dahulu'}</option>
              {:else}
                <option value="">-- Pilih Ruangan ({overrideUnits.length}) --</option>
                {#each overrideUnits as u (u.unitId)}
                  <option value={u.unitId}>{u.name}</option>
                {/each}
              {/if}
            </select>
          </div>
        </div>
        <div class="flex justify-end">
          <button
            type="button"
            onclick={handleOverrideOpen}
            class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold"
          >
            + Mulai Inspeksi Lokasi
          </button>
        </div>
      </div>
    {/if}

    <!-- Daftar Lokasi Penugasan -->
    <div class="space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm font-bold text-slate-800">
          Daftar Lokasi Shift {getShiftLabel(selectedShift)} ({isListFiltered ? `${filteredVisibleUnits.length} / ` : ''}{visibleUnits.length} Ruangan)
        </h3>
        {#if isListFiltered}
          <button
            type="button"
            onclick={resetListFilter}
            class="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline touch-manipulation py-1"
          >
            Reset Filter
          </button>
        {/if}
      </div>

      {#if visibleUnits.length > 1}
        <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label for="insp-list-filter-building" class="block text-[11px] font-semibold text-slate-600 mb-1">
              1. Filter Gedung
            </label>
            <select
              id="insp-list-filter-building"
              class="input-field py-2.5 sm:py-1.5 text-base sm:text-xs w-full touch-manipulation"
              bind:value={listBuildingFilter}
              onchange={() => (listFloorFilter = 'ALL')}
            >
              <option value="ALL">Semua Gedung ({visibleUnits.length})</option>
              {#each listHierarchy.buildings as b (b.id)}
                <option value={b.id}>{b.label} ({b.count})</option>
              {/each}
              {#if listHierarchy.missingCount > 0}
                <option value="NONE">Belum Ada Gedung/Lantai ({listHierarchy.missingCount})</option>
              {/if}
            </select>
          </div>
          <div>
            <label for="insp-list-filter-floor" class="block text-[11px] font-semibold text-slate-600 mb-1">
              2. Filter Lantai
            </label>
            <select
              id="insp-list-filter-floor"
              class="input-field py-2.5 sm:py-1.5 text-base sm:text-xs w-full touch-manipulation {!listCanPickFloor ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}"
              bind:value={listFloorFilter}
              disabled={!listCanPickFloor}
            >
              {#if !listCanPickFloor}
                <option value="ALL">Pilih gedung terlebih dahulu</option>
              {:else}
                <option value="ALL">Semua Lantai ({listBuildingUnitCount})</option>
                {#each listFloors as f (f.code)}
                  <option value={f.code}>{f.label} ({f.count})</option>
                {/each}
              {/if}
            </select>
          </div>
        </div>
      {/if}

      {#if trackerCards.length === 0}
        <div class="card p-6 text-center text-sm text-slate-500 space-y-2">
          <div>
            {visibleUnits.length === 0
              ? 'Belum ada ruangan aktif yang tersedia.'
              : 'Tidak ada ruangan pada Gedung/Lantai yang dipilih.'}
          </div>
          {#if isListFiltered}
            <button
              type="button"
              onclick={resetListFilter}
              class="btn-secondary touch-manipulation text-xs py-2 px-3"
            >
              Reset Filter
            </button>
          {/if}
        </div>
      {:else}
        {#each trackerCards as card (card.u.unitId)}
          <div
            class="card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 {card.docObj?.status === 'completed'
              ? 'border-emerald-200'
              : 'border-slate-200'}"
          >
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-sm font-bold text-slate-900">{card.u.name}</span>
                {#if card.locLabel}
                  <span class="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {card.locLabel}
                  </span>
                {/if}
                {#if card.isRoster}
                  <span class="inline-flex items-center rounded bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                    Roster Anda
                  </span>
                {/if}
                {#if !card.docObj}
                  <span class="badge-slate">Belum Diinspeksi</span>
                {:else if card.docObj.status === 'completed'}
                  <span class="badge-green">✓ Selesai</span>
                {:else}
                  <span class="badge-yellow">Draft ({Number(card.docObj.completionPct || 0)}%)</span>
                {/if}
                {#if card.docObj?.validation?.status === 'approved'}
                  <span class="inline-flex items-center rounded-full bg-indigo-100 text-indigo-800 px-2 py-0.5 text-[10px] font-semibold">
                    ✓ Terverifikasi Ka.Ru
                  </span>
                {/if}
                {#if card.unitIncCount > 0}
                  <span class="badge-red">{card.unitIncCount} komplain</span>
                {/if}
                {#if card.docObj?.inspector?.uid && card.docObj.inspector.uid !== currentUser?.uid}
                  <span class="inline-flex items-center rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                    Oleh: {card.docObj.inspector.name}
                  </span>
                {/if}
              </div>

              <div class="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                <span class="font-medium text-slate-400">Ploting:</span>
                {#if card.plotted.length > 0}
                  {#each card.plotted as rm (rm.roleId)}
                    <span class="inline-flex items-center rounded border px-1.5 py-0.2 text-[10px] font-medium {rm.badgeClass}">
                      {rm.shortLabel}
                    </span>
                  {/each}
                {:else}
                  <span class="italic text-amber-600">Belum diplot</span>
                {/if}
                {#if card.docObj && card.docObj.overallScorePct !== null && card.docObj.overallScorePct !== undefined}
                  <span
                    class="ml-1 font-semibold {card.docObj.overallScorePct >= 90
                      ? 'text-emerald-700'
                      : 'text-amber-700'}"
                  >
                    • Skor: {formatPct(card.docObj.overallScorePct)}
                  </span>
                {/if}
                {#if Number(card.docObj?.totalCriticalIssues || 0) > 0}
                  <span class="font-semibold text-rose-700">
                    • {card.docObj.totalCriticalIssues} kritis
                  </span>
                {/if}
              </div>
            </div>

            <button
              type="button"
              onclick={() => openUnitInspection(card.u.unitId, card.isRoster ? 'roster' : 'manual_override')}
              class="{card.docObj ? 'btn-secondary' : 'btn-primary'} touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs font-semibold shrink-0"
            >
              {card.btnLabel}
            </button>
          </div>
        {/each}
      {/if}
    </div>
  </div>
{/if}
