import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import {
  computeInstrumentScore,
  flattenActiveInstrumentItems
} from '../data/defaultInstruments.js';
import { getActivePlottedRolesForUnit } from '../data/defaultUnits.js';
import { getDynamicPjlpRoleIds, getDynamicPjlpServiceRoles } from './roleService.js';
import { getBriefingDocId } from './briefingService.js';
import { attachFilesToEntity } from './fileService.js';

const LOCAL_INSPECTIONS_KEY = 'pjlp_local_field_inspections_v1';

function readLocalInspections() {
  try {
    const raw = localStorage.getItem(LOCAL_INSPECTIONS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalInspections(map) {
  try {
    localStorage.setItem(LOCAL_INSPECTIONS_KEY, JSON.stringify(map));
  } catch {
    // Abaikan jika storage penuh
  }
}

export function getInspectionDocId(unitId, date, shiftCode) {
  const cleanUnit = String(unitId || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  return `${cleanUnit}_${cleanDate}_${cleanShift}`;
}

export function computeInspectionMetrics(serviceEvaluations = {}, instrumentsMap = {}) {
  let sumScores = 0;
  let scoredRoles = 0;
  let totalCriticalIssues = 0;
  let totalIssues = 0;
  let totalItems = 0;
  let answeredItems = 0;
  const perRole = {};
  const roleIds = new Set([
    ...getDynamicPjlpRoleIds(),
    ...Object.keys(serviceEvaluations || {})
  ]);

  for (const roleId of roleIds) {
    const ev = serviceEvaluations?.[roleId];
    const instDoc = instrumentsMap?.[roleId];
    if (!ev || !ev.applicable) {
      perRole[roleId] = {
        applicable: false,
        scorePct: null,
        totalItems: 0,
        okCount: 0,
        issueCount: 0,
        naCount: 0,
        pendingCount: 0,
        criticalIssuesCount: 0
      };
      continue;
    }

    const stats = instDoc
      ? computeInstrumentScore(instDoc, ev.items || [])
      : {
          totalItems: (ev.items || []).length,
          okCount: (ev.items || []).filter((i) => i.status === 'ok').length,
          issueCount: (ev.items || []).filter((i) => i.status === 'issue').length,
          naCount: (ev.items || []).filter((i) => i.status === 'na').length,
          pendingCount: (ev.items || []).filter((i) => !i.status || i.status === 'pending').length,
          criticalIssuesCount: Number(ev.criticalIssuesCount || 0),
          scorePct: ev.scorePct ?? null
        };

    perRole[roleId] = { applicable: true, ...stats };
    totalCriticalIssues += stats.criticalIssuesCount;
    totalIssues += stats.issueCount;
    totalItems += stats.totalItems;
    answeredItems += stats.okCount + stats.issueCount + stats.naCount;
    if (stats.scorePct !== null && stats.scorePct !== undefined) {
      sumScores += stats.scorePct;
      scoredRoles += 1;
    }
  }

  const overallScorePct = scoredRoles > 0 ? Math.round((sumScores / scoredRoles) * 10) / 10 : null;
  const completionPct = totalItems > 0 ? Math.round((answeredItems / totalItems) * 100) : 0;

  return {
    perRole,
    overallScorePct,
    totalCriticalIssues,
    totalIssues,
    totalItems,
    answeredItems,
    completionPct
  };
}

export function buildInitialInspection(
  unit,
  date,
  shiftCode,
  instrumentsMap = {},
  currentUser = null,
  assignmentSource = 'roster'
) {
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  const [yStr, mStr] = cleanDate.split('-');
  const dynamicRoles = getDynamicPjlpServiceRoles();
  const plottedRoles = new Set(getActivePlottedRolesForUnit(unit, dynamicRoles));
  const serviceEvaluations = {};

  for (const roleObj of dynamicRoles) {
    const roleId = roleObj.roleId;
    const instDoc = instrumentsMap?.[roleId];
    const activeItems = flattenActiveInstrumentItems(instDoc);
    const applicable = plottedRoles.has(roleId);
    serviceEvaluations[roleId] = {
      applicable,
      plottedDefault: applicable,
      instrumentVersion: Number(instDoc?.version || 1),
      linkedCleanerReportIds: [],
      scorePct: null,
      criticalIssuesCount: 0,
      items: activeItems.map((it) => ({
        id: it.id,
        status: 'pending',
        note: '',
        photoFileIds: []
      }))
    };
  }

  const nowIso = new Date().toISOString();
  const metrics = computeInspectionMetrics(serviceEvaluations, instrumentsMap);

  return {
    inspectionId: getInspectionDocId(unit.unitId, cleanDate, cleanShift),
    briefingId: getBriefingDocId(cleanDate, cleanShift),
    date: cleanDate,
    year: Number(yStr) || new Date().getFullYear(),
    month: Number(mStr) || new Date().getMonth() + 1,
    shiftCode: cleanShift,
    unitId: unit.unitId,
    unitName: unit.name || unit.unitId.toUpperCase(),
    buildingId: unit.building || '',
    floor: unit.floor || '',
    inspector: currentUser
      ? {
          uid: currentUser.uid,
          name: currentUser.displayName || currentUser.username || 'Supervisor'
        }
      : { uid: '', name: '' },
    assignmentSource,
    startedAt: nowIso,
    completedAt: null,
    status: 'draft',
    serviceEvaluations,
    facilitySummary: {
      condition: 'Baik / Tidak Ada Kerusakan',
      linkedIssueIds: [],
      note: ''
    },
    unitHandoverNote: '',
    overallScorePct: metrics.overallScorePct,
    totalCriticalIssues: metrics.totalCriticalIssues,
    totalIssues: metrics.totalIssues,
    completionPct: metrics.completionPct,
    validation: {
      status: 'pending_karu',
      karuNote: '',
      approvedByUid: null,
      approvedByName: null,
      approvedAt: null,
      locked: false
    },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export function normalizeInspectionWithInstruments(existing, unit, date, shiftCode, instrumentsMap = {}, currentUser = null, assignmentSource = 'roster') {
  const base = buildInitialInspection(unit, date, shiftCode, instrumentsMap, currentUser, assignmentSource);
  if (!existing) return base;

  const serviceEvaluations = {};
  const roleIds = new Set([
    ...getDynamicPjlpRoleIds(),
    ...Object.keys(existing.serviceEvaluations || {})
  ]);
  for (const roleId of roleIds) {
    const baseEval = base.serviceEvaluations[roleId];
    const exEval = existing.serviceEvaluations?.[roleId];
    if (!baseEval && !exEval) continue;
    if (!exEval) {
      serviceEvaluations[roleId] = baseEval;
      continue;
    }
    const exItemMap = new Map((exEval.items || []).map((i) => [i.id, i]));
    const mergedItems = (baseEval?.items || exEval.items || []).map((defItem) => {
      const prev = exItemMap.get(defItem.id);
      if (!prev) return defItem;
      return {
        id: defItem.id,
        status: ['ok', 'issue', 'na', 'pending'].includes(prev.status) ? prev.status : 'pending',
        note: String(prev.note || '').trim(),
        photoFileIds: Array.isArray(prev.photoFileIds) ? prev.photoFileIds.filter(Boolean).slice(0, 3) : []
      };
    });
    serviceEvaluations[roleId] = {
      ...(baseEval || {}),
      ...exEval,
      applicable: Boolean(exEval.applicable),
      items: mergedItems
    };
  }

  const metrics = computeInspectionMetrics(serviceEvaluations, instrumentsMap);
  for (const roleId of Object.keys(serviceEvaluations)) {
    serviceEvaluations[roleId].scorePct = metrics.perRole[roleId]?.scorePct ?? null;
    serviceEvaluations[roleId].criticalIssuesCount = metrics.perRole[roleId]?.criticalIssuesCount || 0;
  }

  return {
    ...base,
    ...existing,
    inspectionId: base.inspectionId,
    briefingId: base.briefingId,
    serviceEvaluations,
    facilitySummary: {
      ...base.facilitySummary,
      ...(existing.facilitySummary || {})
    },
    validation: {
      ...base.validation,
      ...(existing.validation || {})
    },
    overallScorePct: metrics.overallScorePct,
    totalCriticalIssues: metrics.totalCriticalIssues,
    totalIssues: metrics.totalIssues,
    completionPct: metrics.completionPct
  };
}

export async function getFieldInspection(unitId, date, shiftCode) {
  const inspectionId = getInspectionDocId(unitId, date, shiftCode);
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'field_inspections', inspectionId));
      return snap.exists() ? { inspectionId: snap.id, ...snap.data() } : null;
    } catch {
      const localMap = readLocalInspections();
      return localMap[inspectionId] || null;
    }
  }
  const localMap = readLocalInspections();
  return localMap[inspectionId] || null;
}

export async function getInspectionsForShift(date, shiftCode) {
  const briefingId = getBriefingDocId(date, shiftCode);
  if (isFirebaseConfigured && db) {
    try {
      const q = query(collection(db, 'field_inspections'), where('briefingId', '==', briefingId));
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({ inspectionId: d.id, ...d.data() }));
    } catch {
      const localMap = readLocalInspections();
      return Object.values(localMap).filter((x) => x.briefingId === briefingId);
    }
  }
  const localMap = readLocalInspections();
  return Object.values(localMap).filter((x) => x.briefingId === briefingId);
}

export async function getInspectionsByDate(date) {
  const cleanDate = String(date || '').trim();
  if (!cleanDate) return [];
  const perShift = await Promise.all(
    ['P', 'S', 'M'].map((code) => getInspectionsForShift(cleanDate, code).catch(() => []))
  );
  return perShift.flat();
}

export async function saveFieldInspection(inspectionInput, instrumentsMap = {}, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyimpan hasil inspeksi.');
  const unitId = String(inspectionInput?.unitId || '').trim().toLowerCase();
  const date = String(inspectionInput?.date || '').trim();
  const shiftCode = String(inspectionInput?.shiftCode || 'P').trim().toUpperCase();
  if (!unitId || !date) throw new Error('Data ruangan atau tanggal inspeksi tidak valid.');

  const inspectionId = getInspectionDocId(unitId, date, shiftCode);
  const existing = await getFieldInspection(unitId, date, shiftCode);
  if (existing?.validation?.locked && currentUser.role !== 'admin') {
    throw new Error('Laporan inspeksi ruangan ini sudah diverifikasi dan dikunci oleh Ka.Ru.');
  }

  const metrics = computeInspectionMetrics(inspectionInput.serviceEvaluations || {}, instrumentsMap);
  const serviceEvaluations = {};
  const allPhotoFileIds = [];
  const roleIds = new Set([
    ...getDynamicPjlpRoleIds(),
    ...Object.keys(inspectionInput.serviceEvaluations || {})
  ]);

  for (const roleId of roleIds) {
    const ev = inspectionInput.serviceEvaluations?.[roleId];
    const items = Array.isArray(ev?.items)
      ? ev.items.map((it) => {
          const photos = Array.isArray(it.photoFileIds) ? it.photoFileIds.filter(Boolean).slice(0, 3) : [];
          allPhotoFileIds.push(...photos);
          return {
            id: String(it.id || ''),
            status: ['ok', 'issue', 'na', 'pending'].includes(it.status) ? it.status : 'pending',
            note: String(it.note || '').trim().slice(0, 400),
            photoFileIds: photos
          };
        })
      : [];
    serviceEvaluations[roleId] = {
      applicable: Boolean(ev?.applicable),
      plottedDefault: Boolean(ev?.plottedDefault),
      instrumentVersion: Number(ev?.instrumentVersion || instrumentsMap?.[roleId]?.version || 1),
      linkedCleanerReportIds: Array.isArray(ev?.linkedCleanerReportIds)
        ? ev.linkedCleanerReportIds.filter(Boolean)
        : [],
      scorePct: metrics.perRole[roleId]?.scorePct ?? null,
      criticalIssuesCount: metrics.perRole[roleId]?.criticalIssuesCount || 0,
      items
    };
  }

  const nowIso = new Date().toISOString();
  const nextStatus = inspectionInput.status === 'completed' ? 'completed' : 'draft';
  const [yStr, mStr] = date.split('-');

  const payload = {
    inspectionId,
    briefingId: getBriefingDocId(date, shiftCode),
    date,
    year: Number(yStr) || new Date().getFullYear(),
    month: Number(mStr) || new Date().getMonth() + 1,
    shiftCode,
    unitId,
    unitName: String(inspectionInput.unitName || unitId.toUpperCase()).trim(),
    buildingId: String(inspectionInput.buildingId || '').trim(),
    floor: String(inspectionInput.floor || '').trim(),
    inspector: {
      uid: existing?.inspector?.uid || currentUser.uid,
      name: existing?.inspector?.name || currentUser.displayName || currentUser.username || 'Supervisor'
    },
    lastEditedBy: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || 'Supervisor'
    },
    assignmentSource: inspectionInput.assignmentSource || existing?.assignmentSource || 'manual_override',
    startedAt: existing?.startedAt || inspectionInput.startedAt || nowIso,
    completedAt: nextStatus === 'completed' ? existing?.completedAt || nowIso : null,
    status: nextStatus,
    serviceEvaluations,
    facilitySummary: {
      condition: String(inspectionInput.facilitySummary?.condition || 'Baik / Tidak Ada Kerusakan').trim(),
      linkedIssueIds: Array.isArray(inspectionInput.facilitySummary?.linkedIssueIds)
        ? [...new Set(inspectionInput.facilitySummary.linkedIssueIds.filter(Boolean))]
        : [],
      note: String(inspectionInput.facilitySummary?.note || '').trim().slice(0, 500)
    },
    unitHandoverNote: String(inspectionInput.unitHandoverNote || '').trim().slice(0, 600),
    overallScorePct: metrics.overallScorePct,
    totalCriticalIssues: metrics.totalCriticalIssues,
    totalIssues: metrics.totalIssues,
    completionPct: metrics.completionPct,
    validation: existing?.validation || {
      status: 'pending_karu',
      karuNote: '',
      approvedByUid: null,
      approvedByName: null,
      approvedAt: null,
      locked: false
    },
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'field_inspections', inspectionId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    if (allPhotoFileIds.length > 0) {
      await attachFilesToEntity(allPhotoFileIds, inspectionId).catch(() => {});
    }
  }

  const localMap = readLocalInspections();
  localMap[inspectionId] = payload;
  writeLocalInspections(localMap);
  return payload;
}

export async function verifyFieldInspectionByKaru(
  inspectionId,
  { approved = true, karuNote = '', locked = true },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk memverifikasi laporan.');
  const nowIso = new Date().toISOString();
  const validation = {
    status: approved ? 'approved' : 'revision_requested',
    karuNote: String(karuNote || '').trim().slice(0, 600),
    approvedByUid: approved ? currentUser.uid : null,
    approvedByName: approved ? currentUser.displayName || currentUser.username || 'Ka.Ru' : null,
    approvedAt: approved ? nowIso : null,
    locked: Boolean(approved && locked)
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'field_inspections', inspectionId),
      { validation, updatedAt: nowIso, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
  }

  const localMap = readLocalInspections();
  if (localMap[inspectionId]) {
    localMap[inspectionId] = { ...localMap[inspectionId], validation, updatedAt: nowIso };
    writeLocalInspections(localMap);
    return localMap[inspectionId];
  }
  return { inspectionId, validation, updatedAt: nowIso };
}

export async function queryFieldInspections({ year = null, month = null, unitId = 'ALL', inspectorUid = '' } = {}) {
  let rows = [];
  if (isFirebaseConfigured && db) {
    try {
      const constraints = [];
      if (unitId && unitId !== 'ALL') constraints.push(where('unitId', '==', unitId));
      if (year) constraints.push(where('year', '==', Number(year)));
      if (month) constraints.push(where('month', '==', Number(month)));
      if (inspectorUid) constraints.push(where('inspector.uid', '==', inspectorUid));
      const q = constraints.length > 0
        ? query(collection(db, 'field_inspections'), ...constraints)
        : collection(db, 'field_inspections');
      const snap = await getDocs(q);
      rows = snap.docs.map((d) => ({ inspectionId: d.id, ...d.data() }));
    } catch {
      rows = Object.values(readLocalInspections());
    }
  } else {
    rows = Object.values(readLocalInspections());
  }

  return rows
    .filter((r) => {
      if (year && Number(r.year) !== Number(year)) return false;
      if (month && Number(r.month) !== Number(month)) return false;
      if (unitId && unitId !== 'ALL' && r.unitId !== unitId) return false;
      if (inspectorUid && r.inspector?.uid !== inspectorUid) return false;
      return true;
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}
