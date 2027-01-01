import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { getDynamicPjlpServiceRoles } from './roleService.js';
import { computeTotalPlottedQuotaByShift } from '../data/defaultUnits.js';
import { getRosterByDate, normalizeShiftSlots } from './rosterService.js';
import { getCurrentTimeHHMM, getShiftLabel } from '../utils/format.js';

const LOCAL_BRIEFINGS_KEY = 'pjlp_local_briefings_v1';

function readLocalBriefings() {
  try {
    const raw = localStorage.getItem(LOCAL_BRIEFINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalBriefings(map) {
  try {
    localStorage.setItem(LOCAL_BRIEFINGS_KEY, JSON.stringify(map));
  } catch {
    // Abaikan jika storage penuh
  }
}

export function getBriefingDocId(date, shiftCode) {
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  return `${cleanDate}_${cleanShift}`;
}

function clampInt(v, max = 999) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(max, Math.round(n));
}

export async function computeRosterScheduledByRole(date, shiftCode) {
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  const counts = {};
  const dynamicRoles = getDynamicPjlpServiceRoles();
  await Promise.all(
    dynamicRoles.map(async (r) => {
      try {
        const rosterDoc = await getRosterByDate(date, r.roleId);
        const shiftAssign = rosterDoc?.assignments?.[cleanShift];
        if (!shiftAssign || typeof shiftAssign !== 'object') {
          counts[r.roleId] = 0;
          return;
        }
        const uniqueUids = new Set();
        for (const rawSlot of Object.values(shiftAssign)) {
          const slots = normalizeShiftSlots(rawSlot);
          for (const s of slots) {
            if (s.uid) uniqueUids.add(s.uid);
          }
        }
        counts[r.roleId] = uniqueUids.size;
      } catch {
        counts[r.roleId] = 0;
      }
    })
  );
  return counts;
}

export function normalizePersonnelCheckRow(raw, roleMeta, defaultRoster = 0, defaultPlot = 0) {
  const rosterScheduled = clampInt(raw?.rosterScheduled ?? defaultRoster);
  const plotScheduled = clampInt(raw?.plotScheduled ?? defaultPlot);

  let scheduledSource = raw?.scheduledSource || '';
  let scheduled = raw?.scheduled;
  if (scheduled === undefined || scheduled === null || scheduled === '') {
    if (rosterScheduled > 0) {
      scheduled = rosterScheduled;
      scheduledSource = 'roster';
    } else if (plotScheduled > 0) {
      scheduled = plotScheduled;
      scheduledSource = 'ploting';
    } else {
      scheduled = 0;
      scheduledSource = 'manual_override';
    }
  } else {
    scheduled = clampInt(scheduled);
    if (!['roster', 'ploting', 'manual_override'].includes(scheduledSource)) {
      if (rosterScheduled > 0 && scheduled === rosterScheduled) {
        scheduledSource = 'roster';
      } else if (plotScheduled > 0 && scheduled === plotScheduled) {
        scheduledSource = 'ploting';
      } else {
        scheduledSource = 'manual_override';
      }
    }
  }

  const hadir = clampInt(raw?.hadir);
  const terlambat = clampInt(raw?.terlambat);
  const absen = clampInt(raw?.absen);
  const backup = clampInt(raw?.backup);
  const totalPresent = hadir + terlambat + backup;

  const groomingRapi = Math.min(clampInt(raw?.groomingRapi), totalPresent);
  const atributLengkap = Math.min(clampInt(raw?.atributLengkap), totalPresent);

  return {
    roleId: roleMeta.roleId,
    roleLabel: roleMeta.label,
    rosterScheduled,
    plotScheduled,
    scheduled,
    scheduledSource,
    hadir,
    terlambat,
    absen,
    backup,
    groomingRapi,
    groomingIssues: Array.isArray(raw?.groomingIssues) ? raw.groomingIssues.filter(Boolean) : [],
    groomingNote: String(raw?.groomingNote || '').trim().slice(0, 400),
    atributLengkap,
    atributIssues: Array.isArray(raw?.atributIssues) ? raw.atributIssues.filter(Boolean) : [],
    atributNote: String(raw?.atributNote || '').trim().slice(0, 400),
    checkedBy: raw?.checkedBy?.uid
      ? { uid: String(raw.checkedBy.uid), name: String(raw.checkedBy.name || '') }
      : null,
    checkedAt: raw?.checkedAt || null
  };
}

export function computeBriefingMetrics(personnelChecks = []) {
  let totalScheduled = 0;
  let totalHadir = 0;
  let totalTerlambat = 0;
  let totalAbsen = 0;
  let totalBackup = 0;
  let totalPresent = 0;
  let totalRapi = 0;
  let totalLengkap = 0;
  let checkedRolesCount = 0;

  for (const row of personnelChecks || []) {
    const sch = clampInt(row.scheduled);
    const h = clampInt(row.hadir);
    const t = clampInt(row.terlambat);
    const a = clampInt(row.absen);
    const b = clampInt(row.backup);
    const present = h + t + b;

    totalScheduled += sch;
    totalHadir += h;
    totalTerlambat += t;
    totalAbsen += a;
    totalBackup += b;
    totalPresent += present;
    totalRapi += Math.min(clampInt(row.groomingRapi), present);
    totalLengkap += Math.min(clampInt(row.atributLengkap), present);
    if (row.checkedBy?.uid) checkedRolesCount += 1;
  }

  const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);
  const denomKehadiran = totalScheduled > 0 ? totalScheduled : totalHadir + totalTerlambat + totalAbsen;

  return {
    totalScheduled,
    totalHadir,
    totalTerlambat,
    totalAbsen,
    totalBackup,
    totalPresent,
    totalRapi,
    totalLengkap,
    checkedRolesCount,
    totalRolesCount: (personnelChecks || []).length || getDynamicPjlpServiceRoles().length,
    pctKehadiran: pct(totalHadir + totalTerlambat, denomKehadiran),
    pctTepatWaktu: pct(totalHadir, denomKehadiran),
    pctGrooming: pct(totalRapi, totalPresent),
    pctAtribut: pct(totalLengkap, totalPresent)
  };
}

export function buildEmptyBriefing(date, shiftCode, units = [], rosterCounts = {}) {
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  const [yStr, mStr] = cleanDate.split('-');
  const dynamicRoles = getDynamicPjlpServiceRoles();
  const plotTotals = computeTotalPlottedQuotaByShift(units, cleanShift, dynamicRoles);

  const personnelChecks = dynamicRoles.map((r) =>
    normalizePersonnelCheckRow(null, r, rosterCounts[r.roleId] || 0, plotTotals[r.roleId] || 0)
  );

  return {
    briefingId: getBriefingDocId(cleanDate, cleanShift),
    date: cleanDate,
    year: Number(yStr) || new Date().getFullYear(),
    month: Number(mStr) || new Date().getMonth() + 1,
    shiftCode: cleanShift,
    shiftLabel: getShiftLabel(cleanShift),
    briefingTime: getCurrentTimeHHMM(),
    briefingNote: '',
    supervisorsOnDuty: [],
    personnelChecks,
    metrics: computeBriefingMetrics(personnelChecks),
    handoverNote: '',
    status: 'draft',
    handoverValidation: {
      receiverUid: null,
      receiverName: '',
      submittedAt: null,
      closedByCoordinatorUid: null,
      closedByCoordinatorName: null,
      closedAt: null,
      coordinatorNote: '',
      locked: false
    },
    createdAt: null,
    updatedAt: null
  };
}

function mergeBriefingWithDefaults(raw, date, shiftCode, units = [], rosterCounts = {}) {
  const base = buildEmptyBriefing(date, shiftCode, units, rosterCounts);
  if (!raw) return base;

  const dynamicRoles = getDynamicPjlpServiceRoles();
  const plotTotals = computeTotalPlottedQuotaByShift(units, shiftCode, dynamicRoles);
  const existingMap = new Map((raw.personnelChecks || []).map((r) => [r.roleId, r]));
  const personnelChecks = dynamicRoles.map((meta) =>
    normalizePersonnelCheckRow(
      existingMap.get(meta.roleId),
      meta,
      rosterCounts[meta.roleId] || 0,
      plotTotals[meta.roleId] || 0
    )
  );

  return {
    ...base,
    ...raw,
    briefingId: base.briefingId,
    personnelChecks,
    metrics: computeBriefingMetrics(personnelChecks),
    supervisorsOnDuty: Array.isArray(raw.supervisorsOnDuty) ? raw.supervisorsOnDuty : [],
    handoverValidation: {
      ...base.handoverValidation,
      ...(raw.handoverValidation || {})
    }
  };
}

export async function getShiftBriefing(date, shiftCode, units = []) {
  const briefingId = getBriefingDocId(date, shiftCode);
  const rosterCounts = await computeRosterScheduledByRole(date, shiftCode);

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'shift_briefings', briefingId));
      const raw = snap.exists() ? snap.data() : null;
      return mergeBriefingWithDefaults(raw, date, shiftCode, units, rosterCounts);
    } catch {
      const localMap = readLocalBriefings();
      return mergeBriefingWithDefaults(localMap[briefingId] || null, date, shiftCode, units, rosterCounts);
    }
  }

  const localMap = readLocalBriefings();
  return mergeBriefingWithDefaults(localMap[briefingId] || null, date, shiftCode, units, rosterCounts);
}

/**
 * Ambil dokumen mentah shift_briefings untuk seluruh shift (P, S, M) pada 1 tanggal.
 * Mengembalikan null untuk shift yang belum pernah memulai briefing.
 */
export async function getRawShiftBriefingsByDate(date) {
  const cleanDate = String(date || '').trim();
  const result = { P: null, S: null, M: null };
  if (!cleanDate) return result;

  const localMap = readLocalBriefings();
  await Promise.all(
    ['P', 'S', 'M'].map(async (code) => {
      const briefingId = getBriefingDocId(cleanDate, code);
      if (isFirebaseConfigured && db) {
        try {
          const snap = await getDoc(doc(db, 'shift_briefings', briefingId));
          result[code] = snap.exists() ? { briefingId: snap.id, ...snap.data() } : null;
          return;
        } catch {
          result[code] = localMap[briefingId] || null;
          return;
        }
      }
      result[code] = localMap[briefingId] || null;
    })
  );
  return result;
}

function upsertSupervisorOnDuty(list, currentUser, nowIso) {
  const arr = Array.isArray(list) ? [...list] : [];
  const uid = String(currentUser?.uid || '');
  if (!uid) return arr;
  const idx = arr.findIndex((s) => s?.uid === uid);
  const name = currentUser.displayName || currentUser.username || 'Supervisor';
  if (idx >= 0) {
    arr[idx] = { ...arr[idx], name };
  } else {
    arr.push({ uid, name, joinedAt: nowIso });
  }
  return arr;
}

/**
 * Simpan parsial 1 kategori jenis pegawai (aman untuk multi-supervisor bersamaan via Firestore Transaction).
 */
export async function savePersonnelCheck(
  date,
  shiftCode,
  roleCheckInput,
  { units = [], briefingTime = '', briefingNote = '' } = {},
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyimpan briefing.');
  const dynamicRoles = getDynamicPjlpServiceRoles();
  const roleMeta = dynamicRoles.find((r) => r.roleId === roleCheckInput?.roleId);
  if (!roleMeta) throw new Error('Jenis pegawai tidak valid.');

  const briefingId = getBriefingDocId(date, shiftCode);
  const rosterCounts = await computeRosterScheduledByRole(date, shiftCode);
  const plotTotals = computeTotalPlottedQuotaByShift(units, shiftCode, dynamicRoles);
  const nowIso = new Date().toISOString();

  const applyMerge = (existingRaw) => {
    if (existingRaw?.handoverValidation?.locked && currentUser.role !== 'admin') {
      throw new Error('Laporan shift ini sudah dikunci oleh Koordinator PJLP sehingga tidak dapat diubah.');
    }
    const merged = mergeBriefingWithDefaults(existingRaw, date, shiftCode, units, rosterCounts);
    const updatedRow = normalizePersonnelCheckRow(
      {
        ...roleCheckInput,
        checkedBy: {
          uid: currentUser.uid,
          name: currentUser.displayName || currentUser.username || 'Supervisor'
        },
        checkedAt: nowIso
      },
      roleMeta,
      rosterCounts[roleMeta.roleId] || 0,
      plotTotals[roleMeta.roleId] || 0
    );

    const nextChecks = merged.personnelChecks.map((row) =>
      row.roleId === roleMeta.roleId ? updatedRow : row
    );
    const nextMetrics = computeBriefingMetrics(nextChecks);
    const nextSupervisors = upsertSupervisorOnDuty(merged.supervisorsOnDuty, currentUser, nowIso);

    return {
      ...merged,
      briefingTime: briefingTime || merged.briefingTime || getCurrentTimeHHMM(),
      briefingNote: briefingNote !== undefined ? String(briefingNote).trim().slice(0, 600) : merged.briefingNote,
      supervisorsOnDuty: nextSupervisors,
      personnelChecks: nextChecks,
      metrics: nextMetrics,
      status: nextMetrics.checkedRolesCount > 0 ? 'in_progress' : merged.status,
      createdAt: merged.createdAt || nowIso,
      updatedAt: nowIso
    };
  };

  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_briefings', briefingId);
    const saved = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const nextDoc = applyMerge(snap.exists() ? snap.data() : null);
      tx.set(ref, { ...nextDoc, serverUpdatedAt: serverTimestamp() }, { merge: true });
      return nextDoc;
    });
    const localMap = readLocalBriefings();
    localMap[briefingId] = saved;
    writeLocalBriefings(localMap);
    return saved;
  }

  const localMap = readLocalBriefings();
  const saved = applyMerge(localMap[briefingId] || null);
  localMap[briefingId] = saved;
  writeLocalBriefings(localMap);
  return saved;
}

export async function saveBriefingMeta(date, shiftCode, { briefingTime, briefingNote, units = [] }, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyimpan catatan briefing.');
  const briefingId = getBriefingDocId(date, shiftCode);
  const rosterCounts = await computeRosterScheduledByRole(date, shiftCode);
  const nowIso = new Date().toISOString();

  const applyMerge = (existingRaw) => {
    if (existingRaw?.handoverValidation?.locked && currentUser.role !== 'admin') {
      throw new Error('Laporan shift ini sudah dikunci sehingga tidak dapat diubah.');
    }
    const merged = mergeBriefingWithDefaults(existingRaw, date, shiftCode, units, rosterCounts);
    return {
      ...merged,
      briefingTime: String(briefingTime || merged.briefingTime || getCurrentTimeHHMM()).trim(),
      briefingNote: String(briefingNote ?? merged.briefingNote ?? '').trim().slice(0, 600),
      supervisorsOnDuty: upsertSupervisorOnDuty(merged.supervisorsOnDuty, currentUser, nowIso),
      createdAt: merged.createdAt || nowIso,
      updatedAt: nowIso
    };
  };

  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_briefings', briefingId);
    const saved = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const nextDoc = applyMerge(snap.exists() ? snap.data() : null);
      tx.set(ref, { ...nextDoc, serverUpdatedAt: serverTimestamp() }, { merge: true });
      return nextDoc;
    });
    const localMap = readLocalBriefings();
    localMap[briefingId] = saved;
    writeLocalBriefings(localMap);
    return saved;
  }

  const localMap = readLocalBriefings();
  const saved = applyMerge(localMap[briefingId] || null);
  localMap[briefingId] = saved;
  writeLocalBriefings(localMap);
  return saved;
}

export async function queryShiftBriefings({ year, month } = {}) {
  const y = Number(year);
  const m = month !== undefined && month !== null ? Number(month) : null;

  if (isFirebaseConfigured && db) {
    const constraints = [];
    if (Number.isFinite(y) && y > 0) constraints.push(where('year', '==', y));
    if (Number.isFinite(m) && m > 0) constraints.push(where('month', '==', m));
    const q = query(collection(db, 'shift_briefings'), ...constraints);
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ briefingId: d.id, ...d.data() }))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  const localMap = readLocalBriefings();
  return Object.values(localMap)
    .filter((b) => (!y || Number(b.year) === y) && (!m || Number(b.month) === m))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

export async function saveShiftHandover(
  date,
  shiftCode,
  { handoverNote = '', receiverName = '', submitShift = false, units = [] },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyimpan handover shift.');
  const briefingId = getBriefingDocId(date, shiftCode);
  const rosterCounts = await computeRosterScheduledByRole(date, shiftCode);
  const nowIso = new Date().toISOString();

  const applyMerge = (existingRaw) => {
    if (existingRaw?.handoverValidation?.locked && currentUser.role !== 'admin') {
      throw new Error('Laporan akhir shift ini sudah dikunci oleh Koordinator PJLP.');
    }
    const merged = mergeBriefingWithDefaults(existingRaw, date, shiftCode, units, rosterCounts);
    return {
      ...merged,
      handoverNote: String(handoverNote || '').trim().slice(0, 1200),
      supervisorsOnDuty: upsertSupervisorOnDuty(merged.supervisorsOnDuty, currentUser, nowIso),
      status: submitShift ? 'submitted' : merged.status === 'draft' ? 'in_progress' : merged.status,
      handoverValidation: {
        ...merged.handoverValidation,
        receiverName: String(receiverName || '').trim().slice(0, 120),
        submittedAt: submitShift ? nowIso : merged.handoverValidation?.submittedAt || null
      },
      createdAt: merged.createdAt || nowIso,
      updatedAt: nowIso
    };
  };

  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_briefings', briefingId);
    const saved = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const nextDoc = applyMerge(snap.exists() ? snap.data() : null);
      tx.set(ref, { ...nextDoc, serverUpdatedAt: serverTimestamp() }, { merge: true });
      return nextDoc;
    });
    const localMap = readLocalBriefings();
    localMap[briefingId] = saved;
    writeLocalBriefings(localMap);
    return saved;
  }

  const localMap = readLocalBriefings();
  const saved = applyMerge(localMap[briefingId] || null);
  localMap[briefingId] = saved;
  writeLocalBriefings(localMap);
  return saved;
}

export async function verifyShiftByCoordinator(
  date,
  shiftCode,
  { coordinatorNote = '', locked = true, units = [] },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk memverifikasi laporan akhir shift.');
  const briefingId = getBriefingDocId(date, shiftCode);
  const rosterCounts = await computeRosterScheduledByRole(date, shiftCode);
  const nowIso = new Date().toISOString();

  const applyMerge = (existingRaw) => {
    const merged = mergeBriefingWithDefaults(existingRaw, date, shiftCode, units, rosterCounts);
    return {
      ...merged,
      status: locked ? 'verified' : 'submitted',
      handoverValidation: {
        ...merged.handoverValidation,
        coordinatorNote: String(coordinatorNote || '').trim().slice(0, 800),
        closedByCoordinatorUid: locked ? currentUser.uid : null,
        closedByCoordinatorName: locked
          ? currentUser.displayName || currentUser.username || 'Koordinator PJLP'
          : null,
        closedAt: locked ? nowIso : null,
        locked: Boolean(locked)
      },
      createdAt: merged.createdAt || nowIso,
      updatedAt: nowIso
    };
  };

  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_briefings', briefingId);
    const saved = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const nextDoc = applyMerge(snap.exists() ? snap.data() : null);
      tx.set(ref, { ...nextDoc, serverUpdatedAt: serverTimestamp() }, { merge: true });
      return nextDoc;
    });
    const localMap = readLocalBriefings();
    localMap[briefingId] = saved;
    writeLocalBriefings(localMap);
    return saved;
  }

  const localMap = readLocalBriefings();
  const saved = applyMerge(localMap[briefingId] || null);
  localMap[briefingId] = saved;
  writeLocalBriefings(localMap);
  return saved;
}
