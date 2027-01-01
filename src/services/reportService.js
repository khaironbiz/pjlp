import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import {
  DEFAULT_UNITS,
  normalizeBuildingId,
  normalizeFloor,
  normalizeStaffingPlot
} from '../data/defaultUnits.js';
import { computeReportMetrics, normalizeSdmRow } from '../utils/kpi.js';
import { formatDateID, getShiftLabel, getTodayISO } from '../utils/format.js';
import { getShiftInputWindow, getShiftSchedules } from './adminService.js';
import { isFullAccessRole } from './authService.js';
import { attachFilesToEntity } from './fileService.js';
import { getRosterByDate, getUserScheduledShifts } from './rosterService.js';
import { getDynamicPjlpServiceRoles } from './roleService.js';

const LOCAL_UNITS_KEY = 'pjlp_local_units_v1';
const LOCAL_REPORTS_KEY = 'pjlp_local_reports_v1';

function buildSeedReports() {
  const today = getTodayISO();
  const [yStr, mStr] = today.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const prevMonth = month > 1 ? month - 1 : 12;
  const prevYear = month > 1 ? year : year - 1;
  const prevDate = `${prevYear}-${String(prevMonth).padStart(2, '0')}-15`;

  const samples = [
    {
      id: `igd_${today}_P`,
      date: today,
      year,
      month,
      shift: 'Pagi (P)',
      shiftCode: 'P',
      unitId: 'igd',
      unit: 'IGD',
      reportTime: '14:10',
      supervisor: {
        uid: 'local-spv-igd',
        name: 'Ns. Budi Santoso',
        nip: '199001012015011001'
      },
      conditions: {
        cleanliness: 'Bersih',
        facility: 'Tidak Ada Kerusakan',
        security: 'Aman'
      },
      sdm: [
        { id: 'asper', label: 'SDM Asper', total: 4, rapi: 4, lengkap: 4, note: '' },
        { id: 'cleaner', label: 'SDM Cleaner', total: 3, rapi: 3, lengkap: 2, note: '1 petugas belum memakai ID card' },
        { id: 'keamanan', label: 'SDM Keamanan', total: 2, rapi: 2, lengkap: 2, note: '' },
        { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)', total: 2, rapi: 2, lengkap: 2, note: '' }
      ],
      briefing: { hadir: 10, terlambat: 1, absen: 0, note: '1 cleaner terlambat 5 menit (kendala hujan)' },
      checklist: DEFAULT_UNITS[0].checklistItems.map((c) => ({ ...c, status: 'Baik', note: '' })),
      findings: [
        {
          id: 'f_seed_1',
          time: '10:30',
          category: 'Fasilitas / Alat',
          detail: 'Lampu ruang triase berkedip sejak pukul 10.15.',
          action: 'Sudah dilaporkan ke IPSRS, penggantian lampu terjadwal sore ini.',
          status: 'In Progress',
          pic: 'IPSRS'
        }
      ],
      handover: 'Pantau penggantian lampu ruang triase oleh IPSRS dan cek ulang atribut cleaner shift siang.',
      validation: {
        receiverName: 'Ns. Andi Pratama',
        managerName: 'Ns. Siti Rahmawati',
        approvedByUid: null,
        approvedAt: null,
        locked: false
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: `icu_${today}_P`,
      date: today,
      year,
      month,
      shift: 'Pagi (P)',
      shiftCode: 'P',
      unitId: 'icu',
      unit: 'ICU',
      reportTime: '14:15',
      supervisor: {
        uid: 'local-admin-1',
        name: 'Administrator Sistem',
        nip: '198501012010011001'
      },
      conditions: {
        cleanliness: 'Bersih',
        facility: 'Tidak Ada Kerusakan',
        security: 'Aman'
      },
      sdm: [
        { id: 'asper', label: 'SDM Asper', total: 5, rapi: 5, lengkap: 5, note: '' },
        { id: 'cleaner', label: 'SDM Cleaner', total: 2, rapi: 2, lengkap: 2, note: '' },
        { id: 'keamanan', label: 'SDM Keamanan', total: 1, rapi: 1, lengkap: 1, note: '' },
        { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)', total: 1, rapi: 1, lengkap: 1, note: '' }
      ],
      briefing: { hadir: 9, terlambat: 0, absen: 0, note: '' },
      checklist: DEFAULT_UNITS[1].checklistItems.map((c) => ({ ...c, status: 'Baik', note: '' })),
      findings: [],
      handover: 'Kondisi ICU kondusif, seluruh alat dan stok APD lengkap.',
      validation: {
        receiverName: 'Ns. Dewi Lestari',
        managerName: 'Ns. Siti Rahmawati',
        approvedByUid: 'local-karu-igd',
        approvedAt: new Date().toISOString(),
        locked: true
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: `lab_${prevDate}_S`,
      date: prevDate,
      year: prevYear,
      month: prevMonth,
      shift: 'Siang (S)',
      shiftCode: 'S',
      unitId: 'lab',
      unit: 'Laboratorium',
      reportTime: '20:45',
      supervisor: {
        uid: 'local-admin-1',
        name: 'Administrator Sistem',
        nip: '198501012010011001'
      },
      conditions: {
        cleanliness: 'Bersih',
        facility: 'Tidak Ada Kerusakan',
        security: 'Aman'
      },
      sdm: [
        { id: 'asper', label: 'SDM Asper', total: 2, rapi: 2, lengkap: 2, note: '' },
        { id: 'cleaner', label: 'SDM Cleaner', total: 2, rapi: 1, lengkap: 2, note: '1 cleaner sepatu belum sesuai standar' },
        { id: 'keamanan', label: 'SDM Keamanan', total: 1, rapi: 1, lengkap: 1, note: '' },
        { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)', total: 2, rapi: 2, lengkap: 2, note: '' }
      ],
      briefing: { hadir: 6, terlambat: 1, absen: 0, note: '1 porter terlambat dari pengantaran sampel' },
      checklist: DEFAULT_UNITS[8].checklistItems.map((c) => ({ ...c, status: 'Baik', note: '' })),
      findings: [
        {
          id: 'f_seed_2',
          time: '16:20',
          category: 'Kebersihan',
          detail: 'Tumpahan cairan non-infeksius di lorong pengambilan sampel.',
          action: 'Sudah dibersihkan dan dipasang tanda lantai basah.',
          status: 'Closed',
          pic: 'Koordinator Cleaning'
        }
      ],
      handover: 'Lanjutkan monitoring suhu kulkas reagen setiap 4 jam.',
      validation: {
        receiverName: 'Raka Putra',
        managerName: 'dr. Rina Marlina',
        approvedByUid: 'local-admin-1',
        approvedAt: new Date().toISOString(),
        locked: true
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  return samples.map((s) => ({
    ...s,
    metrics: computeReportMetrics(s)
  }));
}

function readLocalUnits() {
  try {
    const raw = localStorage.getItem(LOCAL_UNITS_KEY);
    if (!raw) {
      localStorage.setItem(LOCAL_UNITS_KEY, JSON.stringify(DEFAULT_UNITS));
      return structuredClone(DEFAULT_UNITS);
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(LOCAL_UNITS_KEY, JSON.stringify(DEFAULT_UNITS));
      return structuredClone(DEFAULT_UNITS);
    }
    return parsed;
  } catch {
    return structuredClone(DEFAULT_UNITS);
  }
}

function writeLocalUnits(units) {
  localStorage.setItem(LOCAL_UNITS_KEY, JSON.stringify(units));
}

function readLocalReports() {
  try {
    const raw = localStorage.getItem(LOCAL_REPORTS_KEY);
    if (!raw) {
      const seeded = buildSeedReports();
      localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalReports(reports) {
  localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(reports));
}

export async function getUnitConfigs() {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(collection(db, 'unit_configs'));
    if (snap.empty) {
      return structuredClone(DEFAULT_UNITS);
    }
    return snap.docs
      .map((d) => ({ unitId: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }
  return readLocalUnits();
}

export async function seedDefaultUnitsToFirestore() {
  if (!isFirebaseConfigured || !db) {
    const existing = readLocalUnits();
    const existingIds = new Set(existing.map((u) => u.unitId));
    const toAdd = DEFAULT_UNITS.filter((u) => !existingIds.has(u.unitId));
    const merged = [...existing, ...structuredClone(toAdd)];
    if (toAdd.length > 0) {
      writeLocalUnits(merged);
    }
    return {
      units: merged,
      addedCount: toAdd.length,
      skippedCount: DEFAULT_UNITS.length - toAdd.length
    };
  }
  const existingSnap = await getDocs(collection(db, 'unit_configs'));
  const existingIds = new Set(existingSnap.docs.map((d) => d.id));
  let addedCount = 0;
  for (const unit of DEFAULT_UNITS) {
    if (existingIds.has(unit.unitId)) continue;
    await setDoc(doc(db, 'unit_configs', unit.unitId), {
      ...unit,
      updatedAt: serverTimestamp()
    });
    addedCount += 1;
  }
  const units = await getUnitConfigs();
  return {
    units,
    addedCount,
    skippedCount: DEFAULT_UNITS.length - addedCount
  };
}

export function normalizeCleanerLocations(rawLocations, unitId = 'unit') {
  const cleanUnit = String(unitId || 'unit').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'unit';
  if (!Array.isArray(rawLocations)) return [];
  const usedIds = new Set();
  return rawLocations
    .map((loc, idx) => {
      const name = String(loc?.name || '').trim();
      if (!name) return null;
      let rawId = String(loc?.locationId || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      if (!rawId) {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || `loc-${idx + 1}`;
        rawId = `${cleanUnit}-${slug}`;
      }
      let uniqueId = rawId;
      let suffix = 2;
      while (usedIds.has(uniqueId)) {
        uniqueId = `${rawId}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(uniqueId);
      const rawChecks = Array.isArray(loc?.checkItems) ? loc.checkItems : [];
      const checkItems = rawChecks
        .map((c, cIdx) => {
          const label = String(c?.label || c || '').trim();
          if (!label) return null;
          const cid = String(c?.id || label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28) || `chk_${cIdx + 1}`).trim();
          return { id: cid, label };
        })
        .filter(Boolean);
      return {
        locationId: uniqueId,
        name,
        locationType: String(loc?.locationType || 'umum').trim(),
        zoneGroup: String(loc?.zoneGroup || '').trim(),
        order: Number.isFinite(Number(loc?.order)) ? Number(loc.order) : idx + 1,
        active: loc?.active !== false,
        checkItems:
          checkItems.length > 0
            ? checkItems
            : [
                { id: 'lantai', label: 'Kondisi Lantai' },
                { id: 'dinding', label: 'Kondisi Dinding' },
                { id: 'langit_langit', label: 'Kondisi Langit-langit' },
                { id: 'aroma', label: 'Aroma / Bau' }
              ]
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);
}

export async function saveUnitConfig(unitConfig) {
  const cleanId = String(unitConfig.unitId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-');
  if (!cleanId) throw new Error('ID Ruangan wajib diisi (huruf/angka/tanda hubung).');
  if (!unitConfig.name?.trim()) throw new Error('Nama ruangan wajib diisi.');

  const payload = {
    unitId: cleanId,
    name: unitConfig.name.trim(),
    group: String(unitConfig.group || 'Pelayanan Umum').trim(),
    installationId: String(unitConfig.installationId || '').trim(),
    building: normalizeBuildingId(unitConfig.building),
    floor: normalizeFloor(unitConfig.floor) || null,
    active: unitConfig.active !== false,
    sdmCategories: Array.isArray(unitConfig.sdmCategories) && unitConfig.sdmCategories.length > 0
      ? unitConfig.sdmCategories
      : DEFAULT_UNITS[0].sdmCategories,
    checklistItems: Array.isArray(unitConfig.checklistItems) ? unitConfig.checklistItems : [],
    staffingPlot: normalizeStaffingPlot(unitConfig.staffingPlot, getDynamicPjlpServiceRoles())
  };
  if (Array.isArray(unitConfig.cleanerLocations)) {
    payload.cleanerLocations = normalizeCleanerLocations(unitConfig.cleanerLocations, cleanId);
  }

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'unit_configs', cleanId),
      { ...payload, updatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  const units = readLocalUnits();
  const idx = units.findIndex((u) => u.unitId === cleanId);
  if (idx >= 0) {
    units[idx] = { ...units[idx], ...payload, updatedAt: new Date().toISOString() };
  } else {
    units.push({ ...payload, updatedAt: new Date().toISOString() });
  }
  writeLocalUnits(units);
  return payload;
}

export async function saveUnitCleanerLocations(unitId, rawLocations) {
  const cleanId = String(unitId || '').trim().toLowerCase();
  if (!cleanId) throw new Error('ID Ruangan tidak valid.');
  const normalized = normalizeCleanerLocations(rawLocations, cleanId);

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'unit_configs', cleanId),
      { cleanerLocations: normalized, updatedAt: serverTimestamp() },
      { merge: true }
    );
    return normalized;
  }

  const units = readLocalUnits();
  const idx = units.findIndex((u) => u.unitId === cleanId);
  if (idx >= 0) {
    units[idx] = {
      ...units[idx],
      cleanerLocations: normalized,
      updatedAt: new Date().toISOString()
    };
    writeLocalUnits(units);
  }
  return normalized;
}

export async function toggleUnitActive(unitId, active) {
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'unit_configs', unitId), {
      active: Boolean(active),
      updatedAt: serverTimestamp()
    });
    return;
  }
  const units = readLocalUnits();
  const idx = units.findIndex((u) => u.unitId === unitId);
  if (idx >= 0) {
    units[idx].active = Boolean(active);
    units[idx].updatedAt = new Date().toISOString();
    writeLocalUnits(units);
  }
}

export async function saveShiftReport(reportInput, currentUser) {
  if (!currentUser) throw new Error('Anda harus login untuk menyimpan laporan.');
  if (!reportInput.date) throw new Error('Tanggal laporan wajib diisi.');
  if (!reportInput.unitId) throw new Error('Ruangan wajib dipilih.');
  if (!reportInput.shiftCode) throw new Error('Shift wajib dipilih.');

  // Validasi Roster Jaga & Penugasan Ruangan: selain Admin, hanya user yang terjadwal jaga di roster
  // DAN sudah mengambil penugasan ruangan tersebut pada shift hari itu yang boleh input laporan
  if (currentUser.role !== 'admin') {
    const rosterDoc = await getRosterByDate(reportInput.date);
    const scheduledShifts = getUserScheduledShifts(rosterDoc, currentUser.uid);
    if (!scheduledShifts.includes(reportInput.shiftCode)) {
      throw new Error(
        `Anda tidak terjadwal jaga di Roster pada tanggal ${formatDateID(reportInput.date)} shift ${getShiftLabel(reportInput.shiftCode)}. Hanya petugas yang berjaga di roster (atau Admin) yang dapat menginput laporan.`
      );
    }
    const shiftAssignments = rosterDoc?.assignments?.[reportInput.shiftCode] || {};
    const assignedOwner = shiftAssignments[reportInput.unitId];
    if (!assignedOwner || assignedOwner.uid !== currentUser.uid) {
      throw new Error(
        `Ruangan "${reportInput.unit || reportInput.unitId}" belum masuk dalam penugasan supervisi Anda pada tanggal ${formatDateID(reportInput.date)} shift ${getShiftLabel(reportInput.shiftCode)}. Silakan centang ruangan tersebut di menu Roster Jaga terlebih dahulu.`
      );
    }

    // Validasi Jam Kerja Shift: input mulai jam masuk shift sampai 2 jam setelah keluar shift
    const shiftSchedules = await getShiftSchedules();
    const win = getShiftInputWindow(reportInput.date, reportInput.shiftCode, shiftSchedules);
    if (win.valid && !win.isOpen) {
      const deadlineStr = win.deadlineCrossesDay
        ? `${win.deadlineTime} (${formatDateID(win.deadlineDateISO)})`
        : win.deadlineTime;
      if (win.status === 'before') {
        throw new Error(
          `Belum masuk waktu input laporan! Shift ${win.label} (${win.startTime}–${win.endTime}) tanggal ${formatDateID(reportInput.date)} baru dapat diinput mulai pukul ${win.startTime} sampai ${deadlineStr} (2 jam setelah keluar shift).`
        );
      }
      throw new Error(
        `Waktu input laporan telah berakhir! Batas input untuk Shift ${win.label} (${win.startTime}–${win.endTime}) tanggal ${formatDateID(reportInput.date)} adalah pukul ${deadlineStr} (2 jam setelah keluar shift).`
      );
    }
  }

  const [yStr, mStr] = reportInput.date.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const normalizedSdm = (reportInput.sdm || []).map(normalizeSdmRow);

  const supervisorObj = reportInput.supervisor?.uid
    ? reportInput.supervisor
    : {
        uid: currentUser.uid,
        name: reportInput.supervisor?.name || currentUser.displayName || currentUser.username,
        nip: reportInput.supervisor?.nip || currentUser.nip || ''
      };

  // Validasi anti-duplikat berdasarkan: ruangan (unitId), tanggal (date), shift (shiftCode), dan pembuat laporan (supervisor.uid)
  const existingSameScope = await queryShiftReports(
    { unitId: reportInput.unitId, year, month },
    currentUser
  );
  const duplicate = existingSameScope.find(
    (r) =>
      r.id !== reportInput.id &&
      r.unitId === reportInput.unitId &&
      r.date === reportInput.date &&
      r.shiftCode === reportInput.shiftCode &&
      r.supervisor?.uid === supervisorObj.uid
  );
  if (duplicate) {
    throw new Error(
      `Laporan duplikat! Laporan untuk ruangan ${reportInput.unit || reportInput.unitId}, tanggal ${formatDateID(reportInput.date)}, shift ${getShiftLabel(reportInput.shiftCode)} oleh ${supervisorObj.name} sudah ada. Silakan edit dari menu Riwayat.`
    );
  }

  const reportId =
    reportInput.id ||
    `${reportInput.unitId}_${reportInput.date}_${reportInput.shiftCode}_${supervisorObj.uid}`;

  const baseDoc = {
    id: reportId,
    date: reportInput.date,
    year,
    month,
    shift: getShiftLabel(reportInput.shiftCode),
    shiftCode: reportInput.shiftCode,
    unitId: reportInput.unitId,
    unit: reportInput.unit || reportInput.unitId,
    reportTime: reportInput.reportTime || '',
    supervisor: supervisorObj,
    conditions: {
      cleanliness: reportInput.conditions?.cleanliness || 'Bersih',
      facility: reportInput.conditions?.facility || 'Tidak Ada Kerusakan',
      security: reportInput.conditions?.security || 'Aman'
    },
    sdm: normalizedSdm,
    briefing: {
      hadir: Number(reportInput.briefing?.hadir) || 0,
      terlambat: Number(reportInput.briefing?.terlambat) || 0,
      absen: Number(reportInput.briefing?.absen) || 0,
      note: String(reportInput.briefing?.note || '').trim()
    },
    checklist: Array.isArray(reportInput.checklist) ? reportInput.checklist : [],
    findings: Array.isArray(reportInput.findings)
      ? reportInput.findings.map((f) => {
          const cleanFinding = { ...f };
          if (cleanFinding.photoFileId) {
            delete cleanFinding.photoDataUrl;
          }
          return cleanFinding;
        })
      : [],
    handover: String(reportInput.handover || '').trim(),
    validation: {
      receiverName: String(reportInput.validation?.receiverName || '').trim(),
      managerName: String(reportInput.validation?.managerName || '').trim(),
      approvedByUid: reportInput.validation?.approvedByUid || null,
      approvedAt: reportInput.validation?.approvedAt || null,
      locked: Boolean(reportInput.validation?.locked)
    }
  };

  baseDoc.metrics = computeReportMetrics(baseDoc);

  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_reports', reportId);
    const firestoreData = {
      ...baseDoc,
      updatedAt: serverTimestamp(),
      ...(reportInput.createdAt ? {} : { createdAt: serverTimestamp() })
    };
    await setDoc(ref, firestoreData, { merge: true });
    const linkedFileIds = baseDoc.findings.map((f) => f.photoFileId).filter(Boolean);
    if (linkedFileIds.length > 0) {
      attachFilesToEntity(linkedFileIds, reportId).catch(() => {});
    }
    return baseDoc;
  }

  const reports = readLocalReports();
  const idx = reports.findIndex((r) => r.id === reportId);
  const nowIso = new Date().toISOString();
  const saved = {
    ...baseDoc,
    createdAt: idx >= 0 ? reports[idx].createdAt : nowIso,
    updatedAt: nowIso
  };
  if (idx >= 0) {
    reports[idx] = saved;
  } else {
    reports.unshift(saved);
  }
  writeLocalReports(reports);
  const linkedFileIds = baseDoc.findings.map((f) => f.photoFileId).filter(Boolean);
  if (linkedFileIds.length > 0) {
    attachFilesToEntity(linkedFileIds, reportId).catch(() => {});
  }
  return saved;
}

export async function queryShiftReports({ unitId = 'ALL', year = null, month = null } = {}, currentUser) {
  if (!currentUser) return [];

  if (isFirebaseConfigured && db) {
    const colRef = collection(db, 'shift_reports');
    const constraints = [];

    if (unitId && unitId !== 'ALL') {
      constraints.push(where('unitId', '==', unitId));
    }
    if (year) {
      constraints.push(where('year', '==', Number(year)));
    }
    if (month) {
      constraints.push(where('month', '==', Number(month)));
    }
    constraints.push(orderBy('date', 'desc'));

    const q = query(colRef, ...constraints);
    const snap = await getDocs(q);
    let results = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    if (!isFullAccessRole(currentUser.role)) {
      const allowed = new Set(currentUser.units || []);
      results = results.filter(
        (r) => allowed.has(r.unitId) || r.supervisor?.uid === currentUser.uid
      );
    }
    return results;
  }

  // Local mode
  let reports = readLocalReports();
  if (!isFullAccessRole(currentUser.role)) {
    const allowed = new Set(currentUser.units || []);
    reports = reports.filter(
      (r) => allowed.has(r.unitId) || r.supervisor?.uid === currentUser.uid
    );
  }
  if (unitId && unitId !== 'ALL') {
    reports = reports.filter((r) => r.unitId === unitId);
  }
  if (year) {
    reports = reports.filter((r) => Number(r.year) === Number(year));
  }
  if (month) {
    reports = reports.filter((r) => Number(r.month) === Number(month));
  }
  return reports.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export async function queryShiftReportsByDate(dateISO, currentUser) {
  if (!currentUser || !dateISO) return [];

  if (isFirebaseConfigured && db) {
    const q = query(collection(db, 'shift_reports'), where('date', '==', dateISO));
    const snap = await getDocs(q);
    let results = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!isFullAccessRole(currentUser.role)) {
      const allowed = new Set(currentUser.units || []);
      results = results.filter(
        (r) => allowed.has(r.unitId) || r.supervisor?.uid === currentUser.uid
      );
    }
    return results;
  }

  let reports = readLocalReports().filter((r) => r.date === dateISO);
  if (!isFullAccessRole(currentUser.role)) {
    const allowed = new Set(currentUser.units || []);
    reports = reports.filter(
      (r) => allowed.has(r.unitId) || r.supervisor?.uid === currentUser.uid
    );
  }
  return reports;
}

const SHIFT_RANK = { P: 1, S: 2, M: 3 };

export async function getLatestReportForUnit(unitId, excludeReportId, currentUser) {
  if (!unitId || !currentUser) return null;
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;

  let candidates = await queryShiftReports({ unitId, year: y, month: m }, currentUser);
  if (excludeReportId) {
    candidates = candidates.filter((r) => r.id !== excludeReportId);
  }
  if (candidates.length === 0) {
    const prevM = m === 1 ? 12 : m - 1;
    const prevY = m === 1 ? y - 1 : y;
    candidates = await queryShiftReports({ unitId, year: prevY, month: prevM }, currentUser);
    if (excludeReportId) {
      candidates = candidates.filter((r) => r.id !== excludeReportId);
    }
  }
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const cmp = String(b.date).localeCompare(String(a.date));
    if (cmp !== 0) return cmp;
    return (SHIFT_RANK[b.shiftCode] || 0) - (SHIFT_RANK[a.shiftCode] || 0);
  });
  return candidates[0];
}

export async function getSubmittedUnitsForDateShift(date, shiftCode, currentUser) {
  if (!date || !shiftCode || !currentUser) return new Set();
  const [yStr, mStr] = date.split('-');
  const reports = await queryShiftReports(
    { unitId: 'ALL', year: Number(yStr), month: Number(mStr) },
    currentUser
  );
  const doneSet = new Set();
  for (const r of reports) {
    if (r.date === date && r.shiftCode === shiftCode) {
      doneSet.add(r.unitId);
    }
  }
  return doneSet;
}

export async function setReportLockStatus(reportId, locked, currentUser) {
  const nowIso = new Date().toISOString();
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'shift_reports', reportId), {
      'validation.locked': Boolean(locked),
      'validation.approvedByUid': locked ? currentUser.uid : null,
      'validation.approvedAt': locked ? serverTimestamp() : null,
      updatedAt: serverTimestamp()
    });
    return;
  }
  const reports = readLocalReports();
  const idx = reports.findIndex((r) => r.id === reportId);
  if (idx >= 0) {
    reports[idx].validation = {
      ...(reports[idx].validation || {}),
      locked: Boolean(locked),
      approvedByUid: locked ? currentUser.uid : null,
      approvedAt: locked ? nowIso : null
    };
    reports[idx].updatedAt = nowIso;
    writeLocalReports(reports);
  }
}

export async function bulkLockReports(reportIds, locked, currentUser) {
  let count = 0;
  for (const id of reportIds) {
    await setReportLockStatus(id, locked, currentUser);
    count += 1;
  }
  return count;
}

export async function deleteShiftReport(reportId) {
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'shift_reports', reportId));
    return;
  }
  const reports = readLocalReports().filter((r) => r.id !== reportId);
  writeLocalReports(reports);
}
