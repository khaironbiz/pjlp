import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import {
  getDownloadURL,
  ref as storageRef,
  uploadBytes
} from 'firebase/storage';
import { db, isFirebaseConfigured, storage } from '../firebase.js';
import { getHolidays, recordAuditLog } from './adminService.js';
import { canManageRole, normalizeUserRoles, userHasAnyRole } from './authService.js';
import { addDaysISO, getRosterDocId, normalizeRosterRoleId } from './rosterService.js';

export const LOCAL_LEAVE_CONFIG_KEY = 'pjlp_local_leave_config_v1';
export const LOCAL_LEAVE_REQUESTS_KEY = 'pjlp_local_leave_requests_v1';
export const MAX_LEAVE_PROOF_BYTES = 5 * 1024 * 1024;
export const ALLOWED_LEAVE_PROOF_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
];

export const DEFAULT_LEAVE_CONFIG = {
  annual: {
    code: 'annual',
    label: 'Cuti Tahunan',
    shortLabel: 'CT',
    maxValue: 12,
    unit: 'day',
    isAnnualQuota: true,
    hospitalizedEnabled: false,
    hospitalizedMaxValue: 0,
    hospitalizedUnit: 'month',
    requiresProof: false,
    active: true,
    description: 'Hak cuti tahunan maksimal 12 hari per tahun kalender.'
  },
  sick: {
    code: 'sick',
    label: 'Cuti Sakit',
    shortLabel: 'CS',
    maxValue: 2,
    unit: 'day',
    isAnnualQuota: false,
    hospitalizedEnabled: true,
    hospitalizedMaxValue: 2,
    hospitalizedUnit: 'month',
    requiresProof: false,
    active: true,
    description: 'Maksimal 2 hari; jika dirawat inap wajib melampirkan bukti dirawat (maks. 2 bulan).'
  },
  maternity: {
    code: 'maternity',
    label: 'Cuti Melahirkan',
    shortLabel: 'CM',
    maxValue: 3,
    unit: 'month',
    isAnnualQuota: false,
    hospitalizedEnabled: false,
    hospitalizedMaxValue: 0,
    hospitalizedUnit: 'month',
    requiresProof: false,
    active: true,
    description: 'Maksimal 3 bulan kalender (contoh: 10 Jan s.d. 10 Apr).'
  },
  important: {
    code: 'important',
    label: 'Cuti Alasan Penting',
    shortLabel: 'CAP',
    maxValue: 5,
    unit: 'day',
    isAnnualQuota: false,
    hospitalizedEnabled: false,
    hospitalizedMaxValue: 0,
    hospitalizedUnit: 'month',
    requiresProof: false,
    active: true,
    description: 'Maksimal 5 hari per pengajuan untuk keperluan penting/mendesak.'
  }
};

export const LEAVE_TYPE_ORDER = ['annual', 'sick', 'maternity', 'important'];

export const LEAVE_STATUS_META = {
  pending: {
    label: 'Menunggu Persetujuan',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  },
  approved: {
    label: 'Disetujui',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  },
  rejected: {
    label: 'Ditolak',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
  },
  cancelled: {
    label: 'Dibatalkan',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200'
  }
};

export function getLeaveStatusMeta(status) {
  return LEAVE_STATUS_META[status] || LEAVE_STATUS_META.pending;
}

export function getLeaveBadgeClass(leaveType) {
  switch (String(leaveType || '').toLowerCase()) {
    case 'annual':
      return 'bg-sky-100 text-sky-800 border-sky-300';
    case 'sick':
      return 'bg-rose-100 text-rose-800 border-rose-300';
    case 'maternity':
      return 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300';
    case 'important':
      return 'bg-amber-100 text-amber-800 border-amber-300';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-300';
  }
}

export function normalizeLeaveConfig(raw) {
  const src = raw?.types && typeof raw.types === 'object' ? raw.types : raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const code of LEAVE_TYPE_ORDER) {
    const def = DEFAULT_LEAVE_CONFIG[code];
    const item = src[code] && typeof src[code] === 'object' ? src[code] : {};
    const maxValue = Number(item.maxValue);
    const hospMax = Number(item.hospitalizedMaxValue);
    out[code] = {
      ...def,
      code,
      label: String(item.label || def.label).trim() || def.label,
      shortLabel: String(item.shortLabel || def.shortLabel).trim().toUpperCase() || def.shortLabel,
      maxValue: Number.isFinite(maxValue) && maxValue > 0 ? Math.floor(maxValue) : def.maxValue,
      unit: item.unit === 'month' || item.unit === 'day' ? item.unit : def.unit,
      isAnnualQuota: typeof item.isAnnualQuota === 'boolean' ? item.isAnnualQuota : def.isAnnualQuota,
      hospitalizedEnabled:
        typeof item.hospitalizedEnabled === 'boolean' ? item.hospitalizedEnabled : def.hospitalizedEnabled,
      hospitalizedMaxValue:
        Number.isFinite(hospMax) && hospMax > 0 ? Math.floor(hospMax) : def.hospitalizedMaxValue,
      hospitalizedUnit:
        item.hospitalizedUnit === 'month' || item.hospitalizedUnit === 'day'
          ? item.hospitalizedUnit
          : def.hospitalizedUnit,
      requiresProof: typeof item.requiresProof === 'boolean' ? item.requiresProof : def.requiresProof,
      active: item.active !== false,
      description: String(item.description ?? def.description).trim()
    };
  }
  return out;
}

export function readLocalLeaveConfig() {
  try {
    const raw = localStorage.getItem(LOCAL_LEAVE_CONFIG_KEY);
    return normalizeLeaveConfig(raw ? JSON.parse(raw) : DEFAULT_LEAVE_CONFIG);
  } catch {
    return normalizeLeaveConfig(DEFAULT_LEAVE_CONFIG);
  }
}

export function writeLocalLeaveConfig(config) {
  localStorage.setItem(LOCAL_LEAVE_CONFIG_KEY, JSON.stringify(normalizeLeaveConfig(config)));
}

export function readLocalLeaveRequests() {
  try {
    const raw = localStorage.getItem(LOCAL_LEAVE_REQUESTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalLeaveRequests(items) {
  localStorage.setItem(LOCAL_LEAVE_REQUESTS_KEY, JSON.stringify(Array.isArray(items) ? items : []));
}

export async function getLeaveConfig() {
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'leave_config'));
      if (snap.exists()) {
        const normalized = normalizeLeaveConfig(snap.data());
        return normalized;
      }
      return normalizeLeaveConfig(DEFAULT_LEAVE_CONFIG);
    } catch {
      return readLocalLeaveConfig();
    }
  }
  return readLocalLeaveConfig();
}

export async function saveLeaveConfig(config, currentUser) {
  const normalized = normalizeLeaveConfig(config);
  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'leave_config'),
      {
        types: normalized,
        updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
        updatedAt: new Date().toISOString(),
        serverUpdatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } else {
    writeLocalLeaveConfig(normalized);
  }

  await recordAuditLog(
    {
      action: 'SAVE_LEAVE_CONFIG',
      target: 'app_settings/leave_config',
      detail: LEAVE_TYPE_ORDER.map((k) => {
        const c = normalized[k];
        const u = c.unit === 'month' ? 'bln' : 'hr';
        const hosp = c.hospitalizedEnabled ? ` (dirawat maks ${c.hospitalizedMaxValue} ${c.hospitalizedUnit === 'month' ? 'bln' : 'hr'})` : '';
        return `${c.shortLabel}: ${c.maxValue} ${u}${hosp}`;
      }).join(' | ')
    },
    currentUser
  ).catch(() => {});

  return normalized;
}

// ==================== FUNGSI TANGGAL & DURASI (MURNI) ====================

function parseISODateUTC(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return { y, m, d, dt };
}

function formatISODateUTC(dt) {
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isValidISODate(isoDate) {
  return Boolean(parseISODateUTC(isoDate));
}

/**
 * Tambah N bulan kalender dari startDate (inklusif sesuai aturan user:
 * contoh 2027-01-10 + 3 bulan = 2027-04-10; tanggal akhir bulan menyesuaikan).
 */
export function addMonthsISO(isoDate, monthsToAdd) {
  const parsed = parseISODateUTC(isoDate);
  if (!parsed) return '';
  const totalMonths = (parsed.m - 1) + Number(monthsToAdd || 0);
  const targetYear = parsed.y + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12; // 0-indexed
  const lastDayOfTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(parsed.d, lastDayOfTarget);
  return formatISODateUTC(new Date(Date.UTC(targetYear, targetMonth, targetDay)));
}

export function isWeekendISO(isoDate) {
  const parsed = parseISODateUTC(isoDate);
  if (!parsed) return false;
  const dayOfWeek = parsed.dt.getUTCDay(); // 0 = Minggu, 6 = Sabtu
  return dayOfWeek === 0 || dayOfWeek === 6;
}

export function enumerateDatesISO(startDate, endDate, maxCount = 400) {
  if (!isValidISODate(startDate) || !isValidISODate(endDate) || endDate < startDate) {
    return [];
  }
  const out = [];
  let cursor = startDate;
  while (cursor <= endDate && out.length < maxCount) {
    out.push(cursor);
    cursor = addDaysISO(cursor, 1);
  }
  return out;
}

export function normalizeHolidayDateSet(holidays = []) {
  const set = new Set();
  for (const h of holidays || []) {
    const d = typeof h === 'string' ? h : h?.date;
    if (d && isValidISODate(d)) set.add(String(d).trim());
  }
  return set;
}

/**
 * Hitung durasi cuti:
 * - Pegawai Shift (isShiftWorker = true): semua hari kalender (termasuk Sabtu/Minggu/tanggal merah).
 * - Pegawai Non-Shift (isShiftWorker = false): kecualikan Sabtu, Minggu, dan tanggal merah.
 */
export function calculateLeaveDuration({
  startDate,
  endDate,
  isShiftWorker = true,
  holidays = []
} = {}) {
  const dates = enumerateDatesISO(startDate, endDate);
  if (dates.length === 0) {
    return {
      calendarDays: 0,
      countedDays: 0,
      excludedWeekendDays: 0,
      excludedHolidayDays: 0,
      dates: []
    };
  }

  if (isShiftWorker) {
    return {
      calendarDays: dates.length,
      countedDays: dates.length,
      excludedWeekendDays: 0,
      excludedHolidayDays: 0,
      dates
    };
  }

  const holidaySet = normalizeHolidayDateSet(holidays);
  let excludedWeekendDays = 0;
  let excludedHolidayDays = 0;
  let countedDays = 0;

  for (const iso of dates) {
    if (isWeekendISO(iso)) {
      excludedWeekendDays += 1;
    } else if (holidaySet.has(iso)) {
      excludedHolidayDays += 1;
    } else {
      countedDays += 1;
    }
  }

  return {
    calendarDays: dates.length,
    countedDays,
    excludedWeekendDays,
    excludedHolidayDays,
    dates
  };
}

export function hasLeaveOverlap(startA, endA, startB, endB) {
  if (!startA || !endA || !startB || !endB) return false;
  return startA <= endB && startB <= endA;
}

export function getAnnualLeaveUsedDays(existingRequests = [], uid, year, excludeRequestId = '') {
  const targetYear = Number(year);
  return (existingRequests || [])
    .filter(
      (r) =>
        r &&
        r.uid === uid &&
        r.id !== excludeRequestId &&
        r.leaveType === 'annual' &&
        Number(r.year) === targetYear &&
        (r.status === 'pending' || r.status === 'approved')
    )
    .reduce((sum, r) => sum + Number(r.durationDays || 0), 0);
}

/**
 * Resolve batas aktif untuk tipe cuti tertentu (termasuk cabang rawat inap).
 */
export function resolveLeaveRule(leaveConfig, leaveType, isHospitalized = false) {
  const cfg = normalizeLeaveConfig(leaveConfig);
  const rule = cfg[leaveType];
  if (!rule) return null;
  if (leaveType === 'sick' && isHospitalized && rule.hospitalizedEnabled) {
    return {
      ...rule,
      effectiveMaxValue: rule.hospitalizedMaxValue,
      effectiveUnit: rule.hospitalizedUnit,
      effectiveRequiresProof: true
    };
  }
  return {
    ...rule,
    effectiveMaxValue: rule.maxValue,
    effectiveUnit: rule.unit,
    effectiveRequiresProof: Boolean(rule.requiresProof)
  };
}

/**
 * Validasi pengajuan cuti (fungsi murni untuk Vitest & UI/Service).
 */
export function validateLeaveRequest({
  uid,
  leaveType,
  startDate,
  endDate,
  isHospitalized = false,
  proofFile = null,
  reason = '',
  isShiftWorker = true,
  units = [],
  holidays = [],
  leaveConfig = DEFAULT_LEAVE_CONFIG,
  existingRequests = [],
  requirePlacement = true,
  excludeRequestId = ''
} = {}) {
  if (!uid) {
    return { ok: false, error: 'Pegawai belum dipilih.' };
  }

  const rule = resolveLeaveRule(leaveConfig, leaveType, isHospitalized);
  if (!rule) {
    return { ok: false, error: 'Jenis cuti tidak valid.' };
  }
  if (!rule.active) {
    return { ok: false, error: `${rule.label} sedang dinonaktifkan pada Master Cuti.` };
  }

  const normalizedUnits = Array.isArray(units) ? units.filter(Boolean) : [];
  if (requirePlacement && normalizedUnits.length === 0) {
    return {
      ok: false,
      error:
        'Pegawai belum memiliki ruangan penempatan. Hubungi Admin untuk mengatur penempatan pegawai terlebih dahulu.'
    };
  }

  if (!isValidISODate(startDate) || !isValidISODate(endDate)) {
    return { ok: false, error: 'Tanggal mulai dan selesai harus berupa tanggal yang valid.' };
  }
  if (endDate < startDate) {
    return { ok: false, error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' };
  }

  const duration = calculateLeaveDuration({
    startDate,
    endDate,
    isShiftWorker: Boolean(isShiftWorker),
    holidays
  });

  if (duration.countedDays <= 0) {
    return {
      ok: false,
      error:
        'Rentang tanggal yang dipilih tidak memiliki hari kerja efektif (seluruhnya hari libur/akhir pekan bagi pegawai Non-Shift).'
    };
  }

  // Cek batas maksimal durasi
  if (rule.effectiveUnit === 'month') {
    const maxEndDate = addMonthsISO(startDate, rule.effectiveMaxValue);
    if (endDate > maxEndDate) {
      return {
        ok: false,
        error: `${rule.label}${isHospitalized ? ' (Dirawat)' : ''} maksimal ${rule.effectiveMaxValue} bulan kalender (paling lambat s.d. ${maxEndDate}).`
      };
    }
  } else {
    if (duration.countedDays > rule.effectiveMaxValue) {
      const modeText = isShiftWorker ? 'hari kalender' : 'hari kerja (tidak termasuk Sabtu/Minggu/tanggal merah)';
      return {
        ok: false,
        error: `${rule.label} maksimal ${rule.effectiveMaxValue} ${modeText}. Pengajuan ini terhitung ${duration.countedDays} hari.`
      };
    }
  }

  // Cek kuota cuti tahunan
  const year = Number(startDate.slice(0, 4));
  if (rule.isAnnualQuota) {
    const endYear = Number(endDate.slice(0, 4));
    if (endYear !== year) {
      return {
        ok: false,
        error: 'Cuti Tahunan lintas tahun harus diajukan terpisah per tahun kalender.'
      };
    }
    const usedDays = getAnnualLeaveUsedDays(existingRequests, uid, year, excludeRequestId);
    const remaining = Math.max(0, rule.effectiveMaxValue - usedDays);
    if (usedDays + duration.countedDays > rule.effectiveMaxValue) {
      return {
        ok: false,
        error: `Sisa kuota ${rule.label} tahun ${year} tidak mencukupi (terpakai/diajukan: ${usedDays} hari, sisa: ${remaining} hari, diminta: ${duration.countedDays} hari).`
      };
    }
  }

  // Wajib bukti dirawat untuk cuti sakit rawat inap (atau bila Master Cuti mewajibkan)
  if (rule.effectiveRequiresProof && !proofFile?.url && !proofFile?.name) {
    return {
      ok: false,
      error:
        leaveType === 'sick' && isHospitalized
          ? 'Cuti Sakit rawat inap wajib melampirkan bukti dirawat (foto/PDF).'
          : `Pengajuan ${rule.label} wajib melampirkan dokumen bukti pendukung.`
    };
  }

  // Cek bentrok dengan cuti aktif lain milik pegawai yang sama
  const overlap = (existingRequests || []).find(
    (r) =>
      r &&
      r.uid === uid &&
      r.id !== excludeRequestId &&
      (r.status === 'pending' || r.status === 'approved') &&
      hasLeaveOverlap(startDate, endDate, r.startDate, r.endDate)
  );
  if (overlap) {
    return {
      ok: false,
      error: `Tanggal cuti bentrok dengan pengajuan ${overlap.leaveLabel || overlap.leaveType} (${overlap.startDate} s.d. ${overlap.endDate}).`
    };
  }

  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    return { ok: false, error: 'Keterangan / alasan cuti wajib diisi.' };
  }

  return {
    ok: true,
    rule,
    duration,
    year,
    maxEndDate:
      rule.effectiveUnit === 'month' ? addMonthsISO(startDate, rule.effectiveMaxValue) : ''
  };
}

/**
 * Cek hak persetujuan cuti:
 * - Admin: semua pengajuan
 * - Manajemen Role: sesuai managedRoles (canManageRole)
 * - Kepala Ruangan (Ka.Ru): pegawai harus punya penempatan (units) yang beririsan dengan units Ka.Ru
 */
export function canApproveLeaveRequest(approver, request, employeeUnitsOverride = null) {
  if (!approver || approver.active === false || !request) return false;
  if (request.status && request.status !== 'pending') return false;
  // Tidak boleh menyetujui pengajuan diri sendiri kecuali Admin
  const roles = normalizeUserRoles(approver);
  if (roles.includes('admin')) return true;
  if (request.uid === approver.uid) return false;

  if (canManageRole(approver, request.roleId)) {
    return true;
  }

  if (userHasAnyRole(approver, ['karu'])) {
    const approverUnits = Array.isArray(approver.units) ? approver.units.filter(Boolean) : [];
    const empUnits = Array.isArray(employeeUnitsOverride)
      ? employeeUnitsOverride.filter(Boolean)
      : Array.isArray(request.units)
        ? request.units.filter(Boolean)
        : [];
    if (empUnits.length === 0 || approverUnits.length === 0) return false;
    return empUnits.some((u) => approverUnits.includes(u));
  }

  return false;
}

// ==================== UPLOAD BUKTI CUTI ====================

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file lampiran.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadLeaveProofFile(file, uid) {
  if (!file) return null;
  if (!ALLOWED_LEAVE_PROOF_TYPES.includes(file.type)) {
    throw new Error('Format file bukti harus JPG, PNG, WebP, atau PDF.');
  }
  if (file.size > MAX_LEAVE_PROOF_BYTES) {
    throw new Error('Ukuran file bukti maksimal 5 MB.');
  }

  const safeName = String(file.name || 'bukti')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  const path = `leave_docs/${uid}/${Date.now()}_${safeName}`;

  if (isFirebaseConfigured && storage) {
    const refObj = storageRef(storage, path);
    await uploadBytes(refObj, file, {
      contentType: file.type,
      customMetadata: { uploadedByUid: uid }
    });
    const url = await getDownloadURL(refObj);
    return {
      name: file.name,
      url,
      storagePath: path,
      contentType: file.type,
      size: file.size
    };
  }

  const dataUrl = await readFileAsDataUrl(file);
  return {
    name: file.name,
    url: dataUrl,
    storagePath: path,
    contentType: file.type,
    size: file.size
  };
}

// ==================== SINKRONISASI KETERANGAN CUTI KE ROSTER ====================

async function syncLeaveToRosters(leaveDoc) {
  const roleId = normalizeRosterRoleId(leaveDoc.roleId || 'supervisor');
  const dates = enumerateDatesISO(leaveDoc.startDate, leaveDoc.endDate);
  if (dates.length === 0) return;

  const badgePayload = {
    leaveId: leaveDoc.id,
    leaveType: leaveDoc.leaveType,
    label: leaveDoc.leaveLabel,
    shortLabel: leaveDoc.shortLabel,
    isHospitalized: Boolean(leaveDoc.isHospitalized),
    startDate: leaveDoc.startDate,
    endDate: leaveDoc.endDate,
    note: leaveDoc.reason || ''
  };

  if (isFirebaseConfigured && db) {
    // Firestore writeBatch max 500 ops
    const chunks = [];
    for (let i = 0; i < dates.length; i += 400) {
      chunks.push(dates.slice(i, i + 400));
    }
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      for (const iso of chunk) {
        const [y, m] = iso.split('-').map(Number);
        const docId = getRosterDocId(iso, roleId);
        const ref = doc(db, 'shift_rosters', docId);
        batch.set(
          ref,
          {
            date: iso,
            roleId,
            year: y,
            month: m,
            leaves: {
              [leaveDoc.uid]: badgePayload
            },
            updatedAt: new Date().toISOString(),
            serverUpdatedAt: serverTimestamp()
          },
          { merge: true }
        );
      }
      await batch.commit();
    }
    return;
  }

  // Fallback localStorage
  try {
    const raw = localStorage.getItem('pjlp_local_rosters_v1');
    const map = raw ? JSON.parse(raw) : {};
    for (const iso of dates) {
      const docId = getRosterDocId(iso, roleId);
      const [y, m] = iso.split('-').map(Number);
      const existing = map[docId] || { date: iso, roleId, year: y, month: m, shifts: {} };
      map[docId] = {
        ...existing,
        leaves: {
          ...(existing.leaves || {}),
          [leaveDoc.uid]: badgePayload
        },
        updatedAt: new Date().toISOString()
      };
    }
    localStorage.setItem('pjlp_local_rosters_v1', JSON.stringify(map));
  } catch {
    // Abaikan error localStorage
  }
}

async function removeLeaveFromRosters(leaveDoc) {
  const roleId = normalizeRosterRoleId(leaveDoc.roleId || 'supervisor');
  const dates = enumerateDatesISO(leaveDoc.startDate, leaveDoc.endDate);
  if (dates.length === 0) return;

  if (isFirebaseConfigured && db) {
    const chunks = [];
    for (let i = 0; i < dates.length; i += 400) {
      chunks.push(dates.slice(i, i + 400));
    }
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      for (const iso of chunk) {
        const docId = getRosterDocId(iso, roleId);
        const ref = doc(db, 'shift_rosters', docId);
        batch.update(ref, {
          [`leaves.${leaveDoc.uid}`]: deleteField(),
          updatedAt: new Date().toISOString(),
          serverUpdatedAt: serverTimestamp()
        });
      }
      try {
        await batch.commit();
      } catch {
        // Dokumen tanggal tertentu mungkin tidak ada — abaikan
      }
    }
    return;
  }

  try {
    const raw = localStorage.getItem('pjlp_local_rosters_v1');
    const map = raw ? JSON.parse(raw) : {};
    for (const iso of dates) {
      const docId = getRosterDocId(iso, roleId);
      if (map[docId]?.leaves?.[leaveDoc.uid]) {
        const nextLeaves = { ...map[docId].leaves };
        delete nextLeaves[leaveDoc.uid];
        map[docId] = { ...map[docId], leaves: nextLeaves };
      }
    }
    localStorage.setItem('pjlp_local_rosters_v1', JSON.stringify(map));
  } catch {
    // Abaikan
  }
}

// ==================== CRUD PENGAJUAN CUTI ====================

export async function listLeaveRequests({
  uid = '',
  roleId = '',
  year = null,
  status = ''
} = {}) {
  let list = [];
  if (isFirebaseConfigured && db) {
    try {
      const constraints = [];
      if (uid) constraints.push(where('uid', '==', uid));
      else if (roleId) constraints.push(where('roleId', '==', normalizeRosterRoleId(roleId)));
      if (year) constraints.push(where('year', '==', Number(year)));
      const q = constraints.length
        ? query(collection(db, 'leave_requests'), ...constraints)
        : collection(db, 'leave_requests');
      const snap = await getDocs(q);
      list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {
      const snap = await getDocs(collection(db, 'leave_requests'));
      list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }
  } else {
    list = readLocalLeaveRequests();
  }

  return list
    .filter((r) => {
      if (uid && r.uid !== uid) return false;
      if (roleId && normalizeRosterRoleId(r.roleId) !== normalizeRosterRoleId(roleId)) return false;
      if (year && Number(r.year) !== Number(year)) return false;
      if (status && r.status !== status) return false;
      return true;
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function createLeaveRequest({
  employee,
  roleId,
  leaveType,
  startDate,
  endDate,
  isHospitalized = false,
  proofFile = null,
  reason = '',
  currentUser
}) {
  const [leaveConfig, holidays, existing] = await Promise.all([
    getLeaveConfig(),
    getHolidays(),
    listLeaveRequests({ uid: employee.uid })
  ]);

  const isShiftWorker = employee.isShiftWorker !== false;
  const units = Array.isArray(employee.units) ? employee.units.filter(Boolean) : [];

  const check = validateLeaveRequest({
    uid: employee.uid,
    leaveType,
    startDate,
    endDate,
    isHospitalized: Boolean(isHospitalized),
    proofFile,
    reason,
    isShiftWorker,
    units,
    holidays,
    leaveConfig,
    existingRequests: existing,
    requirePlacement: true
  });
  if (!check.ok) {
    throw new Error(check.error);
  }

  let uploadedProof = proofFile;
  if (proofFile && typeof File !== 'undefined' && proofFile instanceof File) {
    uploadedProof = await uploadLeaveProofFile(proofFile, employee.uid);
  }

  const nowIso = new Date().toISOString();
  const payload = {
    uid: employee.uid,
    employeeName: employee.displayName || employee.username || employee.uid,
    roleId: normalizeRosterRoleId(roleId || employee.role || 'cleaner'),
    units,
    isShiftWorker,
    year: check.year,
    leaveType,
    leaveLabel: check.rule.label,
    shortLabel: check.rule.shortLabel,
    startDate,
    endDate,
    durationDays: check.duration.countedDays,
    calendarDays: check.duration.calendarDays,
    excludedWeekendDays: check.duration.excludedWeekendDays,
    excludedHolidayDays: check.duration.excludedHolidayDays,
    isHospitalized: Boolean(leaveType === 'sick' && isHospitalized),
    proofFile: uploadedProof
      ? {
          name: uploadedProof.name || '',
          url: uploadedProof.url || '',
          storagePath: uploadedProof.storagePath || '',
          contentType: uploadedProof.contentType || '',
          size: Number(uploadedProof.size || 0)
        }
      : null,
    reason: String(reason || '').trim(),
    source: 'self',
    status: 'pending',
    decision: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  let created;
  if (isFirebaseConfigured && db) {
    const ref = await addDoc(collection(db, 'leave_requests'), {
      ...payload,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp()
    });
    created = { id: ref.id, ...payload };
  } else {
    const id = `leave_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    created = { id, ...payload };
    writeLocalLeaveRequests([created, ...readLocalLeaveRequests()]);
  }

  await recordAuditLog(
    {
      action: 'CREATE_LEAVE_REQUEST',
      target: `${payload.employeeName} (${payload.shortLabel})`,
      detail: `${startDate} s.d. ${endDate} · ${payload.durationDays} hari${payload.isHospitalized ? ' (Dirawat)' : ''}`
    },
    currentUser || employee
  ).catch(() => {});

  return created;
}

export async function decideLeaveRequest({
  request,
  decision, // 'approved' | 'rejected'
  note = '',
  approver,
  employeeUnitsOverride = null
}) {
  if (!request?.id) throw new Error('Data pengajuan cuti tidak valid.');
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new Error('Keputusan harus Disetujui atau Ditolak.');
  }
  if (!canApproveLeaveRequest(approver, request, employeeUnitsOverride)) {
    throw new Error('Anda tidak memiliki kewenangan untuk memproses pengajuan cuti ini.');
  }
  if (decision === 'rejected' && !String(note || '').trim()) {
    throw new Error('Alasan penolakan wajib diisi.');
  }

  const nowIso = new Date().toISOString();
  const decisionObj = {
    by: {
      uid: approver.uid,
      name: approver.displayName || approver.username || approver.uid,
      role: approver.role || 'admin'
    },
    note: String(note || '').trim(),
    decidedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'leave_requests', request.id), {
      status: decision,
      decision: decisionObj,
      updatedAt: nowIso,
      serverUpdatedAt: serverTimestamp()
    });
  } else {
    const items = readLocalLeaveRequests().map((item) =>
      item.id === request.id
        ? { ...item, status: decision, decision: decisionObj, updatedAt: nowIso }
        : item
    );
    writeLocalLeaveRequests(items);
  }

  const updated = { ...request, status: decision, decision: decisionObj, updatedAt: nowIso };
  if (decision === 'approved') {
    await syncLeaveToRosters(updated);
  }

  await recordAuditLog(
    {
      action: decision === 'approved' ? 'APPROVE_LEAVE_REQUEST' : 'REJECT_LEAVE_REQUEST',
      target: `${request.employeeName} (${request.shortLabel})`,
      detail: `${request.startDate} s.d. ${request.endDate}${decisionObj.note ? ` · ${decisionObj.note}` : ''}`
    },
    approver
  ).catch(() => {});

  return updated;
}

export async function cancelLeaveRequest(request, currentUser) {
  if (!request?.id) throw new Error('Data pengajuan cuti tidak valid.');
  const isAdmin = userHasAnyRole(currentUser, ['admin']);
  if (request.uid !== currentUser?.uid && !isAdmin) {
    throw new Error('Anda hanya dapat membatalkan pengajuan cuti milik sendiri.');
  }
  if (!isAdmin && request.status !== 'pending') {
    throw new Error('Hanya pengajuan berstatus Menunggu yang dapat dibatalkan.');
  }

  const nowIso = new Date().toISOString();
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'leave_requests', request.id), {
      status: 'cancelled',
      updatedAt: nowIso,
      serverUpdatedAt: serverTimestamp()
    });
  } else {
    const items = readLocalLeaveRequests().map((item) =>
      item.id === request.id ? { ...item, status: 'cancelled', updatedAt: nowIso } : item
    );
    writeLocalLeaveRequests(items);
  }

  if (request.status === 'approved') {
    await removeLeaveFromRosters(request);
  }

  await recordAuditLog(
    {
      action: 'CANCEL_LEAVE_REQUEST',
      target: `${request.employeeName} (${request.shortLabel})`,
      detail: `${request.startDate} s.d. ${request.endDate}`
    },
    currentUser
  ).catch(() => {});
}

export async function adminBatchCreateLeaves({
  employees = [],
  roleId,
  leaveType,
  startDate,
  endDate,
  isHospitalized = false,
  proofFile = null,
  reason = '',
  adminUser
}) {
  if (!userHasAnyRole(adminUser, ['admin'])) {
    throw new Error('Hanya Admin yang dapat menginput daftar cuti secara langsung.');
  }
  if (!Array.isArray(employees) || employees.length === 0) {
    throw new Error('Pilih minimal satu pegawai.');
  }

  const [leaveConfig, holidays, allExisting] = await Promise.all([
    getLeaveConfig(),
    getHolidays(),
    listLeaveRequests({})
  ]);

  const created = [];
  const errors = [];

  for (const emp of employees) {
    const empRole = normalizeRosterRoleId(roleId || emp.role || 'cleaner');
    const isShiftWorker = emp.isShiftWorker !== false;
    const units = Array.isArray(emp.units) ? emp.units.filter(Boolean) : [];
    const empExisting = [...allExisting, ...created].filter((r) => r.uid === emp.uid);

    const check = validateLeaveRequest({
      uid: emp.uid,
      leaveType,
      startDate,
      endDate,
      isHospitalized: Boolean(isHospitalized),
      proofFile: proofFile || (isHospitalized ? { name: 'input_admin' } : null),
      reason: reason || 'Input langsung oleh Admin',
      isShiftWorker,
      units,
      holidays,
      leaveConfig,
      existingRequests: empExisting,
      requirePlacement: false
    });

    if (!check.ok) {
      errors.push(`${emp.displayName || emp.username}: ${check.error}`);
      continue;
    }

    let uploadedProof = null;
    if (proofFile && typeof File !== 'undefined' && proofFile instanceof File) {
      uploadedProof = await uploadLeaveProofFile(proofFile, emp.uid);
    } else if (proofFile?.url) {
      uploadedProof = proofFile;
    }

    const nowIso = new Date().toISOString();
    const payload = {
      uid: emp.uid,
      employeeName: emp.displayName || emp.username || emp.uid,
      roleId: empRole,
      units,
      isShiftWorker,
      year: check.year,
      leaveType,
      leaveLabel: check.rule.label,
      shortLabel: check.rule.shortLabel,
      startDate,
      endDate,
      durationDays: check.duration.countedDays,
      calendarDays: check.duration.calendarDays,
      excludedWeekendDays: check.duration.excludedWeekendDays,
      excludedHolidayDays: check.duration.excludedHolidayDays,
      isHospitalized: Boolean(leaveType === 'sick' && isHospitalized),
      proofFile: uploadedProof
        ? {
            name: uploadedProof.name || '',
            url: uploadedProof.url || '',
            storagePath: uploadedProof.storagePath || '',
            contentType: uploadedProof.contentType || '',
            size: Number(uploadedProof.size || 0)
          }
        : null,
      reason: String(reason || 'Input langsung oleh Admin').trim(),
      source: 'admin_direct',
      status: 'approved',
      decision: {
        by: {
          uid: adminUser.uid,
          name: adminUser.displayName || adminUser.username || 'Admin',
          role: 'admin'
        },
        note: 'Input langsung oleh Admin',
        decidedAt: nowIso
      },
      createdAt: nowIso,
      updatedAt: nowIso
    };

    let saved;
    if (isFirebaseConfigured && db) {
      const ref = await addDoc(collection(db, 'leave_requests'), {
        ...payload,
        serverCreatedAt: serverTimestamp(),
        serverUpdatedAt: serverTimestamp()
      });
      saved = { id: ref.id, ...payload };
    } else {
      const id = `leave_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      saved = { id, ...payload };
      writeLocalLeaveRequests([saved, ...readLocalLeaveRequests()]);
    }

    await syncLeaveToRosters(saved);
    created.push(saved);
  }

  if (created.length > 0) {
    await recordAuditLog(
      {
        action: 'ADMIN_CREATE_LEAVE',
        target: `${created.length} pegawai (${created[0].shortLabel})`,
        detail: `${startDate} s.d. ${endDate} · ${created.map((c) => c.employeeName).join(', ')}`
      },
      adminUser
    ).catch(() => {});
  }

  return { created, errors };
}

export async function deleteLeaveRequest(request, adminUser) {
  if (!userHasAnyRole(adminUser, ['admin'])) {
    throw new Error('Hanya Admin yang dapat menghapus data cuti.');
  }
  if (!request?.id) return;

  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'leave_requests', request.id));
  } else {
    writeLocalLeaveRequests(readLocalLeaveRequests().filter((r) => r.id !== request.id));
  }

  if (request.status === 'approved') {
    await removeLeaveFromRosters(request);
  }

  await recordAuditLog(
    {
      action: 'DELETE_LEAVE_REQUEST',
      target: `${request.employeeName} (${request.shortLabel})`,
      detail: `${request.startDate} s.d. ${request.endDate}`
    },
    adminUser
  ).catch(() => {});
}
