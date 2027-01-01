import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { normalizeShiftSlots } from './rosterService.js';

const LOCAL_CLEANER_REPORTS_KEY = 'pjlp_local_cleaner_reports_v1';

function readLocalMap() {
  try {
    const raw = localStorage.getItem(LOCAL_CLEANER_REPORTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(map) {
  localStorage.setItem(LOCAL_CLEANER_REPORTS_KEY, JSON.stringify(map));
}

export function getCleanerReportDocId(unitId, date, shiftCode, uid) {
  const cleanUnit = String(unitId || 'unit').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  return `${cleanUnit}__${date}__${cleanShift}__${uid}`;
}

export function computeCleanerReportSummary(locations = []) {
  const list = Array.isArray(locations) ? locations : [];
  const totalLocations = list.length;
  let checkedLocations = 0;
  let cleanLocations = 0;
  let issueLocations = 0;
  let totalChecks = 0;
  let okChecks = 0;
  let issueChecks = 0;

  for (const loc of list) {
    const checks = Array.isArray(loc?.checks) ? loc.checks : [];
    totalChecks += checks.length;
    const locOk = checks.filter((c) => c?.status === 'ok').length;
    const locIssue = checks.filter((c) => c?.status === 'issue').length;
    okChecks += locOk;
    issueChecks += locIssue;

    if (checks.length > 0 && locOk + locIssue === checks.length) {
      checkedLocations += 1;
      if (locIssue > 0) {
        issueLocations += 1;
      } else {
        cleanLocations += 1;
      }
    } else if (locIssue > 0) {
      issueLocations += 1;
    }
  }

  const completionPct =
    totalLocations > 0 ? Math.round((checkedLocations / totalLocations) * 100) : 0;

  return {
    totalLocations,
    checkedLocations,
    cleanLocations,
    issueLocations,
    totalChecks,
    okChecks,
    issueChecks,
    completionPct
  };
}

export async function getCleanerReportById(reportId) {
  if (!reportId) return null;
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'cleaner_reports', reportId));
      return snap.exists() ? { reportId: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalMap();
  return all[reportId] ? { reportId, ...all[reportId] } : null;
}

export async function saveCleanerReport(reportInput, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyimpan laporan.');
  const date = String(reportInput?.date || '').trim();
  const unitId = String(reportInput?.unitId || '').trim().toLowerCase();
  const shiftCode = String(reportInput?.shiftCode || '').trim().toUpperCase();
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Tanggal laporan tidak valid.');
  if (!unitId) throw new Error('Ruangan / Unit wajib dipilih.');
  if (!shiftCode) throw new Error('Shift wajib dipilih.');

  const cleanerUid = reportInput?.cleaner?.uid || currentUser.uid;
  const reportId = reportInput?.reportId || getCleanerReportDocId(unitId, date, shiftCode, cleanerUid);

  const existing = await getCleanerReportById(reportId);
  if (existing?.verification?.locked && currentUser.role !== 'admin') {
    throw new Error('Laporan ini sudah disetujui dan dikunci sehingga tidak dapat diubah.');
  }

  const [yearStr, monthStr] = date.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  const normalizedLocations = (Array.isArray(reportInput?.locations) ? reportInput.locations : []).map((loc) => {
    const checks = (Array.isArray(loc?.checks) ? loc.checks : []).map((c) => ({
      id: String(c?.id || ''),
      label: String(c?.label || '').trim(),
      status: c?.status === 'ok' || c?.status === 'issue' ? c.status : 'pending',
      note: String(c?.note || '').trim().slice(0, 300)
    }));
    const hasIssue = checks.some((c) => c.status === 'issue');
    const allChecked = checks.length > 0 && checks.every((c) => c.status === 'ok' || c.status === 'issue');
    return {
      locationId: String(loc?.locationId || ''),
      locationName: String(loc?.locationName || '').trim(),
      locationType: String(loc?.locationType || 'umum'),
      zoneGroup: String(loc?.zoneGroup || '').trim(),
      checkedAt: loc?.checkedAt || (allChecked ? new Date().toISOString() : null),
      status: hasIssue ? 'issue' : allChecked ? 'clean' : 'pending',
      checks,
      photoFileIds: Array.isArray(loc?.photoFileIds) ? loc.photoFileIds.filter(Boolean).slice(0, 4) : []
    };
  });

  const summary = computeCleanerReportSummary(normalizedLocations);
  const desiredStatus = reportInput?.status === 'submitted' ? 'submitted' : 'draft';
  const nowIso = new Date().toISOString();

  const prevVerification = existing?.verification || {
    locked: false,
    verifiedByUid: null,
    verifiedByName: null,
    verifiedByRole: null,
    verifiedAt: null,
    note: ''
  };

  const payload = {
    reportId,
    date,
    year,
    month,
    shiftCode,
    shiftLabel: String(reportInput?.shiftLabel || shiftCode).trim(),
    unitId,
    unitName: String(reportInput?.unitName || unitId.toUpperCase()).trim(),
    zoneGroup: String(reportInput?.zoneGroup || 'ALL').trim(),
    cleaner: {
      uid: cleanerUid,
      name: String(reportInput?.cleaner?.name || currentUser.displayName || currentUser.username || 'Cleaner').trim(),
      nip: String(reportInput?.cleaner?.nip || currentUser.nip || '').trim()
    },
    locations: normalizedLocations,
    supplies: {
      status: String(reportInput?.supplies?.status || 'Cukup').trim(),
      neededItems: String(reportInput?.supplies?.neededItems || '').trim().slice(0, 400)
    },
    handoverNote: String(reportInput?.handoverNote || '').trim().slice(0, 600),
    summary,
    status: desiredStatus,
    hadRevision: Boolean(existing?.hadRevision || existing?.status === 'revision'),
    verification: prevVerification,
    submittedAt: desiredStatus === 'submitted' ? nowIso : existing?.submittedAt || null,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'cleaner_reports', reportId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  const all = readLocalMap();
  all[reportId] = payload;
  writeLocalMap(all);
  return payload;
}

export async function verifyCleanerReport(reportId, { status, note = '' }, currentUser) {
  if (!reportId) throw new Error('ID laporan cleaner tidak valid.');
  if (!['approved', 'revision'].includes(status)) {
    throw new Error('Status verifikasi harus approved atau revision.');
  }
  const nowIso = new Date().toISOString();
  const locked = status === 'approved';
  const patch = {
    status,
    ...(status === 'revision' ? { hadRevision: true } : {}),
    verification: {
      locked,
      verifiedByUid: currentUser?.uid || null,
      verifiedByName: currentUser?.displayName || currentUser?.username || 'Verifikator',
      verifiedByRole: currentUser?.role || '',
      verifiedAt: nowIso,
      note: String(note || '').trim().slice(0, 400)
    },
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'cleaner_reports', reportId),
      { ...patch, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return patch;
  }

  const all = readLocalMap();
  if (all[reportId]) {
    all[reportId] = { ...all[reportId], ...patch };
    writeLocalMap(all);
  }
  return patch;
}

export async function deleteCleanerReport(reportId) {
  if (!reportId) return;
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'cleaner_reports', reportId));
    return;
  }
  const all = readLocalMap();
  delete all[reportId];
  writeLocalMap(all);
}

export async function queryCleanerReports({
  date = '',
  year = null,
  month = null,
  unitId = 'ALL',
  uid = '',
  status = 'ALL'
} = {}) {
  let rows = [];

  if (isFirebaseConfigured && db) {
    try {
      let q;
      if (date) {
        q = query(collection(db, 'cleaner_reports'), where('date', '==', date));
      } else if (year && month && unitId && unitId !== 'ALL') {
        q = query(
          collection(db, 'cleaner_reports'),
          where('unitId', '==', unitId),
          where('year', '==', Number(year)),
          where('month', '==', Number(month))
        );
      } else if (year && month) {
        q = query(
          collection(db, 'cleaner_reports'),
          where('year', '==', Number(year)),
          where('month', '==', Number(month))
        );
      } else if (year) {
        q = query(collection(db, 'cleaner_reports'), where('year', '==', Number(year)));
      } else if (uid) {
        q = query(collection(db, 'cleaner_reports'), where('cleaner.uid', '==', uid));
      } else {
        q = collection(db, 'cleaner_reports');
      }
      const snap = await getDocs(q);
      rows = snap.docs.map((d) => ({ reportId: d.id, ...d.data() }));
    } catch {
      rows = [];
    }
  } else {
    const all = readLocalMap();
    rows = Object.entries(all).map(([id, data]) => ({ reportId: id, ...data }));
  }

  return rows
    .filter((r) => {
      if (date && r.date !== date) return false;
      if (!date && year && Number(r.year) !== Number(year)) return false;
      if (!date && month && Number(r.month) !== Number(month)) return false;
      if (unitId && unitId !== 'ALL' && r.unitId !== unitId) return false;
      if (uid && r.cleaner?.uid !== uid) return false;
      if (status && status !== 'ALL' && r.status !== status) return false;
      return true;
    })
    .sort((a, b) => {
      const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
}

export function getPerformanceGrade(score) {
  const s = Number(score) || 0;
  if (s >= 90) return { label: 'Sangat Baik', badgeClass: 'badge-green' };
  if (s >= 75) return { label: 'Baik', badgeClass: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold' };
  if (s >= 60) return { label: 'Cukup', badgeClass: 'badge-yellow' };
  return { label: 'Perlu Pembinaan', badgeClass: 'badge-red' };
}

/**
 * Menghitung Rekap & KPI Kinerja Cleaner (per petugas, per ruangan, dan tren harian).
 * Bobot Skor Kinerja (0-100):
 * - 40% Rata-rata Kelengkapan Zona (%)
 * - 30% Kepatuhan Pelaporan vs Jadwal Roster (%) — fallback 100% jika roster belum diisi
 * - 30% Kualitas Mutu / Approval Tanpa Revisi (%)
 */
export function computeCleanerPerformanceRecap({
  reports = [],
  issues = [],
  rosterMap = {},
  users = [],
  unitId = 'ALL'
} = {}) {
  const filteredReports = (Array.isArray(reports) ? reports : []).filter((r) => {
    if (unitId && unitId !== 'ALL' && r.unitId !== unitId) return false;
    return true;
  });

  const filteredIssues = (Array.isArray(issues) ? issues : []).filter((it) => {
    if (unitId && unitId !== 'ALL' && it.unitId !== unitId) return false;
    return true;
  });

  // Hitung jadwal shift per cleaner dari rosterMap (jika tersedia)
  const scheduledShiftsByUid = {};
  const userNameByUid = {};
  for (const u of users || []) {
    if (u?.uid) {
      userNameByUid[u.uid] = u.displayName || u.username || u.uid;
    }
  }
  for (const [, docData] of Object.entries(rosterMap || {})) {
    const shiftsObj = docData?.shifts || {};
    for (const [, rawSlot] of Object.entries(shiftsObj)) {
      const slots = normalizeShiftSlots(rawSlot);
      for (const s of slots) {
        if (!s?.uid) continue;
        scheduledShiftsByUid[s.uid] = (scheduledShiftsByUid[s.uid] || 0) + 1;
        if (!userNameByUid[s.uid] && s.name) {
          userNameByUid[s.uid] = s.name;
        }
      }
    }
  }

  const cleanerMap = new Map();
  const unitMap = new Map();
  const dailyMap = new Map();

  const ensureCleaner = (uid, name) => {
    if (!cleanerMap.has(uid)) {
      cleanerMap.set(uid, {
        uid,
        name: name || userNameByUid[uid] || 'Petugas Cleaner',
        totalScheduledShifts: scheduledShiftsByUid[uid] || 0,
        totalReports: 0,
        submittedReports: 0,
        approvedCount: 0,
        firstPassApprovedCount: 0,
        revisionCount: 0,
        draftCount: 0,
        completionSum: 0,
        issueLocationsCount: 0,
        issuesReported: 0,
        unitsSet: new Set()
      });
    }
    const rec = cleanerMap.get(uid);
    if (name && (!rec.name || rec.name === 'Petugas Cleaner')) rec.name = name;
    return rec;
  };

  // Masukkan cleaner yang terjadwal di roster bulan ini (hanya jika filter unit ALL)
  if (!unitId || unitId === 'ALL') {
    for (const [uid, cnt] of Object.entries(scheduledShiftsByUid)) {
      const rec = ensureCleaner(uid, userNameByUid[uid]);
      rec.totalScheduledShifts = cnt;
    }
  }

  for (const r of filteredReports) {
    const uid = r.cleaner?.uid || 'unknown';
    const rec = ensureCleaner(uid, r.cleaner?.name);
    const pct = Number(r.summary?.completionPct ?? computeCleanerReportSummary(r.locations).completionPct) || 0;
    const issueLocs = Number(r.summary?.issueLocations || 0);

    rec.totalReports += 1;
    rec.completionSum += pct;
    rec.issueLocationsCount += issueLocs;
    if (r.unitName || r.unitId) rec.unitsSet.add(r.unitName || r.unitId);

    if (r.status === 'draft') {
      rec.draftCount += 1;
    } else {
      rec.submittedReports += 1;
      if (r.status === 'approved') {
        rec.approvedCount += 1;
        if (!r.hadRevision) rec.firstPassApprovedCount += 1;
      } else if (r.status === 'revision') {
        rec.revisionCount += 1;
      }
    }

    // Agregasi per unit
    const uKey = r.unitId || 'unknown';
    if (!unitMap.has(uKey)) {
      unitMap.set(uKey, {
        unitId: uKey,
        unitName: r.unitName || uKey.toUpperCase(),
        totalReports: 0,
        approvedCount: 0,
        completionSum: 0,
        issueLocationsCount: 0,
        openFacilityIssues: 0,
        totalFacilityIssues: 0
      });
    }
    const uRec = unitMap.get(uKey);
    uRec.totalReports += 1;
    uRec.completionSum += pct;
    uRec.issueLocationsCount += issueLocs;
    if (r.status === 'approved') uRec.approvedCount += 1;

    // Tren harian
    const dKey = r.date || '';
    if (dKey) {
      if (!dailyMap.has(dKey)) {
        dailyMap.set(dKey, { date: dKey, reportsCount: 0, completionSum: 0, issueLocations: 0 });
      }
      const dRec = dailyMap.get(dKey);
      dRec.reportsCount += 1;
      dRec.completionSum += pct;
      dRec.issueLocations += issueLocs;
    }
  }

  for (const it of filteredIssues) {
    const uid = it.reportedBy?.uid;
    if (uid && cleanerMap.has(uid)) {
      cleanerMap.get(uid).issuesReported += 1;
    }
    const uKey = it.unitId || 'unknown';
    if (unitMap.has(uKey)) {
      const uRec = unitMap.get(uKey);
      uRec.totalFacilityIssues += 1;
      if (it.status !== 'resolved') uRec.openFacilityIssues += 1;
    }
  }

  const byCleaner = [...cleanerMap.values()]
    .map((rec) => {
      const avgCompletionPct =
        rec.totalReports > 0 ? Math.round(rec.completionSum / rec.totalReports) : 0;
      const compliancePct =
        rec.totalScheduledShifts > 0
          ? Math.min(100, Math.round((rec.submittedReports / rec.totalScheduledShifts) * 100))
          : rec.submittedReports > 0
            ? 100
            : 0;
      const verifiedTotal = rec.approvedCount + rec.revisionCount;
      const approvalRatePct =
        verifiedTotal > 0
          ? Math.round((rec.firstPassApprovedCount / verifiedTotal) * 100)
          : rec.submittedReports > 0
            ? 85
            : 0;

      const score =
        rec.totalReports === 0 && rec.totalScheduledShifts === 0
          ? 0
          : Math.round(avgCompletionPct * 0.4 + compliancePct * 0.3 + approvalRatePct * 0.3);

      return {
        uid: rec.uid,
        name: rec.name,
        totalScheduledShifts: rec.totalScheduledShifts,
        totalReports: rec.totalReports,
        submittedReports: rec.submittedReports,
        approvedCount: rec.approvedCount,
        revisionCount: rec.revisionCount,
        draftCount: rec.draftCount,
        avgCompletionPct,
        compliancePct,
        approvalRatePct,
        issueLocationsCount: rec.issueLocationsCount,
        issuesReported: rec.issuesReported,
        units: [...rec.unitsSet],
        score,
        grade: getPerformanceGrade(score)
      };
    })
    .sort((a, b) => b.score - a.score || b.submittedReports - a.submittedReports);

  const byUnit = [...unitMap.values()]
    .map((u) => ({
      unitId: u.unitId,
      unitName: u.unitName,
      totalReports: u.totalReports,
      approvedCount: u.approvedCount,
      avgCompletionPct: u.totalReports > 0 ? Math.round(u.completionSum / u.totalReports) : 0,
      issueLocationsCount: u.issueLocationsCount,
      openFacilityIssues: u.openFacilityIssues,
      totalFacilityIssues: u.totalFacilityIssues
    }))
    .sort((a, b) => b.avgCompletionPct - a.avgCompletionPct);

  const dailyTrend = [...dailyMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      reportsCount: d.reportsCount,
      avgCompletionPct: d.reportsCount > 0 ? Math.round(d.completionSum / d.reportsCount) : 0,
      issueLocations: d.issueLocations
    }));

  const totalReports = filteredReports.length;
  const submittedReports = filteredReports.filter((r) => r.status !== 'draft').length;
  const approvedReports = filteredReports.filter((r) => r.status === 'approved').length;
  const revisionReports = filteredReports.filter((r) => r.status === 'revision').length;
  const avgCompletionPct =
    totalReports > 0
      ? Math.round(
          filteredReports.reduce((sum, r) => sum + (Number(r.summary?.completionPct) || 0), 0) /
            totalReports
        )
      : 0;
  const verifiedAll = approvedReports + revisionReports;
  const approvalRatePct = verifiedAll > 0 ? Math.round((approvedReports / verifiedAll) * 100) : 0;
  const avgScore =
    byCleaner.length > 0
      ? Math.round(byCleaner.reduce((sum, c) => sum + c.score, 0) / byCleaner.length)
      : 0;

  return {
    overall: {
      totalReports,
      submittedReports,
      approvedReports,
      revisionReports,
      avgCompletionPct,
      approvalRatePct,
      totalIssuesReported: filteredIssues.length,
      openIssuesCount: filteredIssues.filter((i) => i.status !== 'resolved').length,
      resolvedIssuesCount: filteredIssues.filter((i) => i.status === 'resolved').length,
      cleanerCount: byCleaner.length,
      avgScore
    },
    byCleaner,
    byUnit,
    dailyTrend
  };
}
