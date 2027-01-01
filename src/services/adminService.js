import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import {
  DEFAULT_LOCATION_CONFIG,
  normalizeLocationConfig,
  setDynamicLocationConfig
} from '../data/defaultUnits.js';
import { ROSTER_ROLES } from './roleService.js';

const LOCAL_ANNOUNCEMENT_KEY = 'pjlp_local_announcement_v1';
const LOCAL_AUDIT_KEY = 'pjlp_local_audit_logs_v1';
const LOCAL_BACKUP_HISTORY_KEY = 'pjlp_local_backup_history_v1';
const LOCAL_SHIFT_SCHEDULE_KEY = 'pjlp_local_shift_schedules_v1';
const LOCAL_ROLE_SHIFT_SCHEDULES_KEY = 'pjlp_local_role_shift_schedules_v1';
const LOCAL_INSTITUTION_PROFILE_KEY = 'pjlp_local_institution_profile_v1';
const LOCAL_HOLIDAYS_KEY = 'pjlp_local_holidays_v1';
const LOCAL_LOCATION_CONFIG_KEY = 'pjlp_local_location_config_v1';

export const DEFAULT_INSTITUTION_PROFILE = {
  appName: 'Sistem Manajemen Kinerja PJLP',
  institutionName: 'Rumah Sakit Pusat Otak Nasional',
  unitSubtitle: 'Sistem Pelaporan Operasional Multi-Ruangan PJLP',
  logoUrl: '',
  address: '',
  contact: '',
  signatoryTitle: 'Koordinator / Ka.Ru',
  signatoryName: '',
  signatoryNip: '',
  printFooterNote: '',
  pjlpCoordinator: {
    uid: '',
    name: '',
    nip: '',
    title: 'Koordinator PJLP',
    delegateUid: '',
    delegateName: ''
  }
};

export function normalizePjlpCoordinator(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    uid: String(src.uid || '').trim(),
    name: String(src.name || '').trim(),
    nip: String(src.nip || '').trim(),
    title: String(src.title || '').trim() || 'Koordinator PJLP',
    delegateUid: String(src.delegateUid || '').trim(),
    delegateName: String(src.delegateName || '').trim()
  };
}

export function isUserPjlpCoordinator(user, profile = null) {
  if (!user?.uid) return false;
  const roles = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [user.role];
  if (!roles.includes('manajemen')) return false;
  const prof = profile || getCachedInstitutionProfileSync();
  const coord = normalizePjlpCoordinator(prof?.pjlpCoordinator);
  return Boolean(
    (coord.uid && coord.uid === user.uid) ||
      (coord.delegateUid && coord.delegateUid === user.uid)
  );
}

let cachedClientIp = null;

export async function getClientIpAddress() {
  if (cachedClientIp) return cachedClientIp;
  const endpoints = [
    'https://api.ipify.org?format=json',
    'https://api64.ipify.org?format=json'
  ];
  for (const url of endpoints) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const res = await fetch(url, {
        method: 'GET',
        signal: controller?.signal,
        cache: 'no-store'
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        const ip = String(data?.ip || '').trim();
        if (ip) {
          cachedClientIp = ip;
          return ip;
        }
      }
    } catch {
      if (timer) clearTimeout(timer);
    }
  }
  const host = typeof window !== 'undefined' ? window.location?.hostname : '';
  return host ? `${host} (Lokal)` : 'Tidak terdeteksi';
}

export const DEFAULT_SHIFT_SCHEDULES = {
  P: { code: 'P', label: 'Pagi (P)', start: '07:00', end: '14:00', breakMinutes: 60 },
  S: { code: 'S', label: 'Siang (S)', start: '14:00', end: '21:00', breakMinutes: 60 },
  M: { code: 'M', label: 'Malam (M)', start: '21:00', end: '07:00', breakMinutes: 60 }
};

export const DEFAULT_ROLE_SHIFT_LIST = [
  { code: 'P', label: 'Pagi (P)', start: '07:00', end: '14:00', breakMinutes: 60 },
  { code: 'S', label: 'Siang (S)', start: '14:00', end: '21:00', breakMinutes: 60 },
  { code: 'M', label: 'Malam (M)', start: '21:00', end: '07:00', breakMinutes: 60 }
];

export function normalizeShiftCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 12);
}

export function normalizeRoleShiftList(rawList, fallbackList = DEFAULT_ROLE_SHIFT_LIST) {
  const source = Array.isArray(rawList)
    ? rawList
    : rawList && typeof rawList === 'object'
      ? Object.values(rawList)
      : [];

  const seen = new Set();
  const out = [];
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const code = normalizeShiftCode(item.code);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const defMatch = DEFAULT_SHIFT_SCHEDULES[code];
    const start = /^\d{2}:\d{2}$/.test(String(item.start || ''))
      ? String(item.start)
      : defMatch?.start || '07:00';
    const end = /^\d{2}:\d{2}$/.test(String(item.end || ''))
      ? String(item.end)
      : defMatch?.end || '14:00';
    const label = String(item.label || defMatch?.label || `Shift ${code}`).trim();
    const breakMinutes = Math.max(0, Math.min(480, parseInt(item.breakMinutes, 10) || 0));
    out.push({ code, label, start, end, breakMinutes });
  }

  if (out.length > 0) return out;
  return fallbackList.map((s) => ({ ...s }));
}

export const SHIFT_INPUT_GRACE_HOURS = 2;

function parseTimeToMinutes(hhmm) {
  const parts = String(hhmm || '00:00').split(':').map(Number);
  const h = Number.isFinite(parts[0]) ? parts[0] : 0;
  const m = Number.isFinite(parts[1]) ? parts[1] : 0;
  return h * 60 + m;
}

function formatLocalHHMM(dt) {
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}

function formatLocalDateISO(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getShiftInputWindow(dateISO, shiftCode, shiftSchedules = DEFAULT_SHIFT_SCHEDULES, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateISO || '')) || !['P', 'S', 'M'].includes(shiftCode)) {
    return { valid: false, isOpen: false, status: 'invalid' };
  }

  const sched = shiftSchedules?.[shiftCode] || DEFAULT_SHIFT_SCHEDULES[shiftCode];
  const [y, m, d] = dateISO.split('-').map(Number);
  const [sh, sm] = String(sched.start || '07:00').split(':').map(Number);
  const [eh, em] = String(sched.end || '14:00').split(':').map(Number);

  const startHour = Number.isFinite(sh) ? sh : 0;
  const startMin = Number.isFinite(sm) ? sm : 0;
  const endHour = Number.isFinite(eh) ? eh : 0;
  const endMin = Number.isFinite(em) ? em : 0;

  const shiftStart = new Date(y, m - 1, d, startHour, startMin, 0, 0);
  const crossesMidnight = endHour * 60 + endMin <= startHour * 60 + startMin;
  const shiftEnd = new Date(y, m - 1, d + (crossesMidnight ? 1 : 0), endHour, endMin, 0, 0);
  const deadline = new Date(shiftEnd.getTime() + SHIFT_INPUT_GRACE_HOURS * 60 * 60 * 1000);

  const nowMs = now.getTime();
  let status = 'open';
  if (nowMs < shiftStart.getTime()) {
    status = 'before';
  } else if (nowMs > deadline.getTime()) {
    status = 'after';
  }

  const endDateISO = formatLocalDateISO(shiftEnd);
  const deadlineDateISO = formatLocalDateISO(deadline);

  return {
    valid: true,
    isOpen: status === 'open',
    status,
    shiftCode,
    label: sched.label || DEFAULT_SHIFT_SCHEDULES[shiftCode].label,
    startTime: sched.start,
    endTime: sched.end,
    deadlineTime: formatLocalHHMM(deadline),
    crossesMidnight,
    deadlineCrossesDay: deadlineDateISO !== dateISO,
    startDateISO: dateISO,
    endDateISO,
    deadlineDateISO,
    shiftStart,
    shiftEnd,
    deadline,
    graceHours: SHIFT_INPUT_GRACE_HOURS
  };
}

export function getCurrentShiftForTime(shiftSchedules = DEFAULT_SHIFT_SCHEDULES, now = new Date()) {
  const todayISO = formatLocalDateISO(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  for (const code of ['P', 'S', 'M']) {
    const sched = shiftSchedules?.[code] || DEFAULT_SHIFT_SCHEDULES[code];
    const startMin = parseTimeToMinutes(sched.start);
    const endMin = parseTimeToMinutes(sched.end);

    if (startMin < endMin) {
      if (nowMin >= startMin && nowMin < endMin) {
        return { date: todayISO, shiftCode: code };
      }
    } else {
      // Shift lintas tengah malam (mis. 21:00 - 07:00)
      if (nowMin >= startMin) {
        return { date: todayISO, shiftCode: code };
      }
      if (nowMin < endMin) {
        const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        return { date: formatLocalDateISO(yesterday), shiftCode: code };
      }
    }
  }

  for (const code of ['P', 'S', 'M']) {
    const win = getShiftInputWindow(todayISO, code, shiftSchedules, now);
    if (win.valid && win.isOpen) {
      return { date: todayISO, shiftCode: code };
    }
  }

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayISO = formatLocalDateISO(yesterday);
  const prevMWin = getShiftInputWindow(yesterdayISO, 'M', shiftSchedules, now);
  if (prevMWin.valid && prevMWin.isOpen) {
    return { date: yesterdayISO, shiftCode: 'M' };
  }

  return { date: todayISO, shiftCode: 'P' };
}

export function computeShiftDurations(scheduleItem) {
  const startMin = parseTimeToMinutes(scheduleItem?.start || '07:00');
  const endMin = parseTimeToMinutes(scheduleItem?.end || '14:00');
  let grossMin = endMin - startMin;
  if (grossMin <= 0) grossMin += 24 * 60; // Shift lintas tengah malam (mis. 21:00 - 07:00)
  const breakMin = Math.max(0, Number(scheduleItem?.breakMinutes) || 0);
  const effectiveMin = Math.max(0, grossMin - breakMin);
  return {
    grossMinutes: grossMin,
    breakMinutes: breakMin,
    effectiveMinutes: effectiveMin,
    grossHours: Number((grossMin / 60).toFixed(2)),
    breakHours: Number((breakMin / 60).toFixed(2)),
    effectiveHours: Number((effectiveMin / 60).toFixed(2))
  };
}

export function formatHoursID(hours) {
  const n = Number(hours) || 0;
  return `${n.toFixed(1).replace('.', ',')} jam`;
}

export async function getShiftSchedules() {
  const mergeWithDefault = (raw) => {
    const out = {};
    for (const code of ['P', 'S', 'M']) {
      out[code] = {
        ...DEFAULT_SHIFT_SCHEDULES[code],
        ...(raw?.[code] || {}),
        code,
        breakMinutes: Math.max(0, Number(raw?.[code]?.breakMinutes ?? DEFAULT_SHIFT_SCHEDULES[code].breakMinutes) || 0)
      };
    }
    return out;
  };

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'shift_schedules'));
      return mergeWithDefault(snap.exists() ? snap.data() : null);
    } catch {
      return mergeWithDefault(null);
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_SHIFT_SCHEDULE_KEY);
    return mergeWithDefault(raw ? JSON.parse(raw) : null);
  } catch {
    return mergeWithDefault(null);
  }
}

export async function saveShiftSchedules(schedules, currentUser) {
  const payload = {};
  for (const code of ['P', 'S', 'M']) {
    const item = schedules?.[code] || DEFAULT_SHIFT_SCHEDULES[code];
    payload[code] = {
      code,
      label: DEFAULT_SHIFT_SCHEDULES[code].label,
      start: String(item.start || DEFAULT_SHIFT_SCHEDULES[code].start),
      end: String(item.end || DEFAULT_SHIFT_SCHEDULES[code].end),
      breakMinutes: Math.max(0, parseInt(item.breakMinutes, 10) || 0)
    };
  }
  payload.updatedBy = currentUser?.displayName || currentUser?.username || 'Admin';
  payload.updatedAt = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'shift_schedules'),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  localStorage.setItem(LOCAL_SHIFT_SCHEDULE_KEY, JSON.stringify(payload));
  return payload;
}

export async function getRoleShiftSchedules() {
  const legacySupervisor = await getShiftSchedules();
  const legacySupList = ['P', 'S', 'M'].map((code) => ({
    code,
    label: legacySupervisor[code]?.label || DEFAULT_SHIFT_SCHEDULES[code].label,
    start: legacySupervisor[code]?.start || DEFAULT_SHIFT_SCHEDULES[code].start,
    end: legacySupervisor[code]?.end || DEFAULT_SHIFT_SCHEDULES[code].end,
    breakMinutes: legacySupervisor[code]?.breakMinutes ?? DEFAULT_SHIFT_SCHEDULES[code].breakMinutes
  }));

  let storedByRole = {};
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'role_shift_schedules'));
      if (snap.exists()) {
        storedByRole = snap.data()?.byRole || {};
      }
    } catch {
      storedByRole = {};
    }
  } else {
    try {
      const raw = localStorage.getItem(LOCAL_ROLE_SHIFT_SCHEDULES_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      storedByRole = parsed?.byRole || parsed || {};
    } catch {
      storedByRole = {};
    }
  }

  const result = {};
  for (const r of ROSTER_ROLES) {
    const fallback = r.roleId === 'supervisor' ? legacySupList : DEFAULT_ROLE_SHIFT_LIST;
    result[r.roleId] = storedByRole[r.roleId]
      ? normalizeRoleShiftList(storedByRole[r.roleId], fallback)
      : fallback.map((s) => ({ ...s }));
  }

  for (const [roleKey, rawShifts] of Object.entries(storedByRole)) {
    if (!result[roleKey] && Array.isArray(rawShifts) && rawShifts.length > 0) {
      result[roleKey] = normalizeRoleShiftList(rawShifts, DEFAULT_ROLE_SHIFT_LIST);
    }
  }

  return result;
}

export function getShiftsForRole(roleId, roleShiftSchedulesMap = {}) {
  const key = String(roleId || 'supervisor').trim().toLowerCase();
  const list = roleShiftSchedulesMap?.[key];
  return normalizeRoleShiftList(list, DEFAULT_ROLE_SHIFT_LIST);
}

export async function saveRoleShiftSchedules(roleId, shiftsList, currentUser) {
  const cleanRoleId = String(roleId || 'supervisor').trim().toLowerCase();
  if (!cleanRoleId) throw new Error('Role wajib ditentukan.');

  const normalized = normalizeRoleShiftList(shiftsList, []);
  if (normalized.length === 0) {
    throw new Error('Minimal harus ada 1 shift untuk role ini.');
  }

  const currentMap = await getRoleShiftSchedules();
  const nextByRole = {
    ...currentMap,
    [cleanRoleId]: normalized
  };

  const meta = {
    byRole: nextByRole,
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'role_shift_schedules'),
      { ...meta, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
  } else {
    localStorage.setItem(LOCAL_ROLE_SHIFT_SCHEDULES_KEY, JSON.stringify(meta));
  }

  // Sinkronkan P/S/M milik supervisor ke dokumen legacy shift_schedules agar form laporan tetap konsisten
  if (cleanRoleId === 'supervisor') {
    const legacyPatch = {};
    for (const code of ['P', 'S', 'M']) {
      const found = normalized.find((s) => s.code === code);
      if (found) {
        legacyPatch[code] = {
          start: found.start,
          end: found.end,
          breakMinutes: found.breakMinutes
        };
      }
    }
    if (Object.keys(legacyPatch).length > 0) {
      await saveShiftSchedules(legacyPatch, currentUser);
    }
  }

  return normalized;
}

export async function saveAllRoleShiftSchedules(byRoleInput, currentUser) {
  if (!byRoleInput || typeof byRoleInput !== 'object') return;
  const currentMap = await getRoleShiftSchedules();
  const nextByRole = { ...currentMap };
  for (const [roleId, list] of Object.entries(byRoleInput)) {
    const cleanId = String(roleId || '').trim().toLowerCase();
    if (!cleanId) continue;
    nextByRole[cleanId] = normalizeRoleShiftList(list, DEFAULT_ROLE_SHIFT_LIST);
  }
  const meta = {
    byRole: nextByRole,
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };
  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'role_shift_schedules'),
      { ...meta, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
  } else {
    localStorage.setItem(LOCAL_ROLE_SHIFT_SCHEDULES_KEY, JSON.stringify(meta));
  }
}

export async function getAnnouncement() {
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'announcement'));
      if (!snap.exists()) return { active: false, message: '', level: 'info' };
      return snap.data();
    } catch {
      return { active: false, message: '', level: 'info' };
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_ANNOUNCEMENT_KEY);
    return raw ? JSON.parse(raw) : { active: false, message: '', level: 'info' };
  } catch {
    return { active: false, message: '', level: 'info' };
  }
}

export async function saveAnnouncement({ active, message, level = 'info' }, currentUser) {
  const payload = {
    active: Boolean(active) && Boolean(String(message || '').trim()),
    message: String(message || '').trim(),
    level: ['info', 'warning', 'danger'].includes(level) ? level : 'info',
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'announcement'),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  localStorage.setItem(LOCAL_ANNOUNCEMENT_KEY, JSON.stringify(payload));
  return payload;
}

export async function recordAuditLog({ action, target, detail = '', ipAddress = '' }, currentUser) {
  if (!currentUser) return;
  const entry = {
    action: String(action || 'UPDATE'),
    target: String(target || '-'),
    detail: String(detail || ''),
    actorUid: currentUser.uid || '',
    actorName: currentUser.displayName || currentUser.username || '-',
    actorRole: currentUser.role || '-',
    ...(ipAddress ? { ipAddress: String(ipAddress) } : {}),
    timestamp: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    try {
      await addDoc(collection(db, 'audit_logs'), {
        ...entry,
        createdAt: serverTimestamp()
      });
      invalidateAuditLogsCache();
    } catch (err) {
      console.warn('Gagal mencatat audit log:', err);
    }
    return;
  }

  try {
    const raw = localStorage.getItem(LOCAL_AUDIT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    list.unshift({ id: `log_${Date.now()}`, ...entry });
    localStorage.setItem(LOCAL_AUDIT_KEY, JSON.stringify(list.slice(0, 200)));
    invalidateAuditLogsCache();
  } catch {
    // Abaikan
  }
}

const SETTINGS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 menit
const AUDIT_CACHE_TTL_MS = 60 * 1000; // 1 menit
const settingsCache = new Map();

function getCachedSetting(key) {
  const entry = settingsCache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at >= SETTINGS_CACHE_TTL_MS) {
    settingsCache.delete(key);
    return undefined;
  }
  return entry.data;
}

function setCachedSetting(key, data) {
  settingsCache.set(key, { data, at: Date.now() });
}

function invalidateSettingCache(key) {
  settingsCache.delete(key);
}

let cachedAuditLogs = null;
let cachedAuditLogsLimit = 0;
let cachedAuditLogsAt = 0;

export function invalidateAuditLogsCache() {
  cachedAuditLogs = null;
  cachedAuditLogsLimit = 0;
  cachedAuditLogsAt = 0;
}

export async function getAuditLogs(maxItems = 50, { forceRefresh = false } = {}) {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedAuditLogs &&
    cachedAuditLogsLimit >= maxItems &&
    now - cachedAuditLogsAt < AUDIT_CACHE_TTL_MS
  ) {
    return cachedAuditLogs.slice(0, maxItems);
  }
  if (isFirebaseConfigured && db) {
    const q = query(
      collection(db, 'audit_logs'),
      orderBy('timestamp', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    cachedAuditLogs = list;
    cachedAuditLogsLimit = maxItems;
    cachedAuditLogsAt = now;
    return list;
  }
  try {
    const raw = localStorage.getItem(LOCAL_AUDIT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const sliced = list.slice(0, maxItems);
    cachedAuditLogs = sliced;
    cachedAuditLogsLimit = maxItems;
    cachedAuditLogsAt = now;
    return sliced;
  } catch {
    return [];
  }
}

export async function recordBackupRestoreHistory(
  { type = 'backup', format = 'JSON', target = '-', detail = '', ipAddress = '' },
  currentUser
) {
  if (!currentUser) return null;
  const resolvedIp = ipAddress || (await getClientIpAddress());
  const normalizedType = String(type).toLowerCase() === 'restore' ? 'restore' : 'backup';
  const entry = {
    id: `bh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: normalizedType,
    format: String(format || 'JSON').toUpperCase(),
    target: String(target || '-'),
    detail: String(detail || ''),
    actorUid: currentUser.uid || '',
    actorName: currentUser.displayName || currentUser.username || '-',
    actorRole: currentUser.role || '-',
    ipAddress: String(resolvedIp || '-'),
    timestamp: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    try {
      const ref = doc(db, 'app_settings', 'backup_history');
      const snap = await getDoc(ref);
      const existing = snap.exists() && Array.isArray(snap.data()?.items) ? snap.data().items : [];
      const updated = [entry, ...existing].slice(0, 200);
      await setDoc(
        ref,
        {
          items: updated,
          updatedBy: entry.actorName,
          updatedAt: entry.timestamp,
          serverUpdatedAt: serverTimestamp()
        },
        { merge: true }
      );
      setCachedSetting('backup_history', updated);
    } catch (err) {
      console.warn('Gagal menyimpan riwayat backup/restore:', err);
    }
    return entry;
  }

  try {
    const raw = localStorage.getItem(LOCAL_BACKUP_HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const updated = [entry, ...(Array.isArray(list) ? list : [])].slice(0, 200);
    localStorage.setItem(LOCAL_BACKUP_HISTORY_KEY, JSON.stringify(updated));
    setCachedSetting('backup_history', updated);
  } catch {
    // Abaikan
  }
  return entry;
}

export async function getBackupRestoreHistory(maxItems = 100, { forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = getCachedSetting('backup_history');
    if (Array.isArray(cached)) {
      return cached.slice(0, maxItems);
    }
  }

  let storedItems = [];

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'backup_history'));
      if (snap.exists() && Array.isArray(snap.data()?.items)) {
        storedItems = snap.data().items;
      }
    } catch {
      storedItems = [];
    }
  } else {
    try {
      const raw = localStorage.getItem(LOCAL_BACKUP_HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      storedItems = Array.isArray(parsed) ? parsed : [];
    } catch {
      storedItems = [];
    }
  }

  // Hemat read: hanya baca 1 dokumen app_settings/backup_history.
  // Fallback ke audit_logs(50) HANYA jika backup_history masih kosong sama sekali.
  if (storedItems.length === 0) {
    try {
      const logs = await getAuditLogs(50);
      storedItems = logs
        .filter((l) => ['BACKUP_JSON', 'BACKUP_CSV', 'RESTORE_JSON'].includes(l.action))
        .map((l) => ({
          id: `legacy_${l.id || l.timestamp}`,
          type: l.action === 'RESTORE_JSON' ? 'restore' : 'backup',
          format: l.action === 'BACKUP_CSV' ? 'CSV' : 'JSON',
          target: l.target || '-',
          detail: l.detail || '',
          actorUid: l.actorUid || '',
          actorName: l.actorName || '-',
          actorRole: l.actorRole || '-',
          ipAddress: l.ipAddress || '-',
          timestamp: l.timestamp || ''
        }));
    } catch {
      storedItems = [];
    }
  }

  storedItems.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
  setCachedSetting('backup_history', storedItems);
  return storedItems.slice(0, maxItems);
}

export function getCachedInstitutionProfileSync() {
  const mem = getCachedSetting('institution_profile');
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(LOCAL_INSTITUTION_PROFILE_KEY);
    if (raw) {
      return { ...DEFAULT_INSTITUTION_PROFILE, ...JSON.parse(raw) };
    }
  } catch {
    // Abaikan
  }
  return { ...DEFAULT_INSTITUTION_PROFILE };
}

export function compressLogoImageToDataUrl(file, maxSize = 256) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('File logo tidak ditemukan.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file logo.'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('File logo bukan gambar yang valid.'));
      img.onload = () => {
        const ratio = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || maxSize) * ratio));
        const height = Math.max(1, Math.round((img.height || maxSize) * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        // Gunakan PNG agar transparansi logo tetap terjaga; fallback ke WebP jika terlalu besar
        let dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.length > 260_000) {
          dataUrl = canvas.toDataURL('image/webp', 0.85);
        }
        if (dataUrl.length > 350_000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        }
        resolve(dataUrl);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export async function getInstitutionProfile({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = getCachedSetting('institution_profile');
    if (cached) return cached;
  }
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'institution_profile'));
      const val = snap.exists()
        ? { ...DEFAULT_INSTITUTION_PROFILE, ...snap.data() }
        : { ...DEFAULT_INSTITUTION_PROFILE };
      setCachedSetting('institution_profile', val);
      try {
        localStorage.setItem(LOCAL_INSTITUTION_PROFILE_KEY, JSON.stringify(val));
      } catch {
        // Abaikan jika localStorage penuh
      }
      return val;
    } catch {
      return getCachedInstitutionProfileSync();
    }
  }
  const val = getCachedInstitutionProfileSync();
  setCachedSetting('institution_profile', val);
  return val;
}

export async function saveInstitutionProfile(profile, currentUser) {
  const payload = {
    appName: String(profile?.appName || '').trim() || DEFAULT_INSTITUTION_PROFILE.appName,
    institutionName: String(profile?.institutionName || '').trim() || DEFAULT_INSTITUTION_PROFILE.institutionName,
    unitSubtitle: String(profile?.unitSubtitle || '').trim() || DEFAULT_INSTITUTION_PROFILE.unitSubtitle,
    logoUrl: String(profile?.logoUrl || '').trim(),
    address: String(profile?.address || '').trim(),
    contact: String(profile?.contact || '').trim(),
    signatoryTitle: String(profile?.signatoryTitle || '').trim() || DEFAULT_INSTITUTION_PROFILE.signatoryTitle,
    signatoryName: String(profile?.signatoryName || '').trim(),
    signatoryNip: String(profile?.signatoryNip || '').trim(),
    printFooterNote: String(profile?.printFooterNote || '').trim(),
    pjlpCoordinator: normalizePjlpCoordinator(profile?.pjlpCoordinator),
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'institution_profile'),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    setCachedSetting('institution_profile', payload);
    try {
      localStorage.setItem(LOCAL_INSTITUTION_PROFILE_KEY, JSON.stringify(payload));
    } catch {
      // Abaikan
    }
    return payload;
  }

  localStorage.setItem(LOCAL_INSTITUTION_PROFILE_KEY, JSON.stringify(payload));
  setCachedSetting('institution_profile', payload);
  return payload;
}

export async function getLocationConfig({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = getCachedSetting('location_config');
    if (cached) {
      setDynamicLocationConfig(cached);
      return cached;
    }
  }
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'location_config'));
      const val = normalizeLocationConfig(snap.exists() ? snap.data() : DEFAULT_LOCATION_CONFIG);
      setDynamicLocationConfig(val);
      setCachedSetting('location_config', val);
      try {
        localStorage.setItem(LOCAL_LOCATION_CONFIG_KEY, JSON.stringify(val));
      } catch {
        // Abaikan
      }
      return val;
    } catch {
      const fallback = normalizeLocationConfig(DEFAULT_LOCATION_CONFIG);
      setDynamicLocationConfig(fallback);
      return fallback;
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_LOCATION_CONFIG_KEY);
    const val = normalizeLocationConfig(raw ? JSON.parse(raw) : DEFAULT_LOCATION_CONFIG);
    setDynamicLocationConfig(val);
    setCachedSetting('location_config', val);
    return val;
  } catch {
    const fallback = normalizeLocationConfig(DEFAULT_LOCATION_CONFIG);
    setDynamicLocationConfig(fallback);
    return fallback;
  }
}

export async function saveLocationConfig(config, currentUser) {
  const normalized = normalizeLocationConfig(config);
  const payload = {
    buildings: normalized.buildings,
    floors: normalized.floors,
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'location_config'),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
  } else {
    localStorage.setItem(LOCAL_LOCATION_CONFIG_KEY, JSON.stringify(payload));
  }

  setDynamicLocationConfig(normalized);
  setCachedSetting('location_config', normalized);
  return normalized;
}

export function getDefaultIndonesiaHolidays(year) {
  const y = Number(year) || new Date().getFullYear();
  return [
    { date: `${y}-01-01`, name: 'Tahun Baru Masehi', type: 'nasional' },
    { date: `${y}-05-01`, name: 'Hari Buruh Internasional', type: 'nasional' },
    { date: `${y}-06-01`, name: 'Hari Lahir Pancasila', type: 'nasional' },
    { date: `${y}-08-17`, name: 'Hari Kemerdekaan RI', type: 'nasional' },
    { date: `${y}-12-25`, name: 'Hari Raya Natal', type: 'nasional' }
  ];
}

function normalizeHolidaysList(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  const byDate = new Map();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const date = String(item.date || '').trim();
    const name = String(item.name || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) continue;
    const type = ['nasional', 'cuti_bersama', 'instansi'].includes(item.type) ? item.type : 'nasional';
    byDate.set(date, { date, name, type });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export async function getHolidays({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = getCachedSetting('holidays');
    if (Array.isArray(cached)) return cached;
  }
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'app_settings', 'holidays'));
      const val = snap.exists() ? normalizeHolidaysList(snap.data()?.items) : [];
      setCachedSetting('holidays', val);
      return val;
    } catch {
      return [];
    }
  }
  try {
    const raw = localStorage.getItem(LOCAL_HOLIDAYS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const val = normalizeHolidaysList(Array.isArray(parsed) ? parsed : parsed?.items);
    setCachedSetting('holidays', val);
    return val;
  } catch {
    return [];
  }
}

export async function saveHolidays(items, currentUser) {
  const normalized = normalizeHolidaysList(items);
  const payload = {
    items: normalized,
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };
  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'app_settings', 'holidays'),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    setCachedSetting('holidays', normalized);
    return normalized;
  }
  localStorage.setItem(LOCAL_HOLIDAYS_KEY, JSON.stringify(payload));
  setCachedSetting('holidays', normalized);
  return normalized;
}

export async function getExtraBackupCollections() {
  const result = {
    role_tasks: [],
    daily_activity_plans: [],
    registration_tokens: [],
    cleaner_reports: [],
    cleaner_placements: [],
    asper_placements: [],
    asper_reports: [],
    facility_issues: [],
    shift_briefings: [],
    field_inspections: [],
    shift_incidents: [],
    inspection_instruments: []
  };

  if (isFirebaseConfigured && db) {
    const [apSnap, arSnap] = await Promise.all([
      getDocs(collection(db, 'asper_placements')).catch(() => null),
      getDocs(collection(db, 'asper_reports')).catch(() => null)
    ]);
    if (apSnap) result.asper_placements = apSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (arSnap) result.asper_reports = arSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } else {
    for (const [field, key] of [
      ['asper_placements', 'pjlp_local_asper_placements_v1'],
      ['asper_reports', 'pjlp_local_asper_reports_v1']
    ]) {
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || '{}') || {};
        result[field] = Object.entries(parsed).map(([id, val]) => ({ id, ...(val || {}) }));
      } catch {
        result[field] = [];
      }
    }
  }

  if (isFirebaseConfigured && db) {
    const [rtSnap, dapSnap, tokSnap, crSnap, cpSnap, fiSnap, sbSnap, finspSnap, siSnap, instSnap] = await Promise.all([
      getDocs(collection(db, 'role_tasks')).catch(() => null),
      getDocs(collection(db, 'daily_activity_plans')).catch(() => null),
      getDocs(collection(db, 'registration_tokens')).catch(() => null),
      getDocs(collection(db, 'cleaner_reports')).catch(() => null),
      getDocs(collection(db, 'cleaner_placements')).catch(() => null),
      getDocs(collection(db, 'facility_issues')).catch(() => null),
      getDocs(collection(db, 'shift_briefings')).catch(() => null),
      getDocs(collection(db, 'field_inspections')).catch(() => null),
      getDocs(collection(db, 'shift_incidents')).catch(() => null),
      getDocs(collection(db, 'inspection_instruments')).catch(() => null)
    ]);
    if (rtSnap) result.role_tasks = rtSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (dapSnap) result.daily_activity_plans = dapSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (tokSnap) result.registration_tokens = tokSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (crSnap) result.cleaner_reports = crSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (cpSnap) result.cleaner_placements = cpSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (fiSnap) result.facility_issues = fiSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (sbSnap) result.shift_briefings = sbSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (finspSnap) result.field_inspections = finspSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (siSnap) result.shift_incidents = siSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (instSnap) result.inspection_instruments = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return result;
  }

  try {
    const rawTasks = localStorage.getItem('pjlp_local_role_tasks_v1');
    const parsedTasks = rawTasks ? JSON.parse(rawTasks) : {};
    result.role_tasks = Object.entries(parsedTasks || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.role_tasks = [];
  }
  try {
    const rawPlans = localStorage.getItem('pjlp_local_daily_plans_v1');
    const parsedPlans = rawPlans ? JSON.parse(rawPlans) : {};
    result.daily_activity_plans = Object.entries(parsedPlans || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.daily_activity_plans = [];
  }
  try {
    const rawToks = localStorage.getItem('pjlp_local_reg_tokens_v1');
    const parsedToks = rawToks ? JSON.parse(rawToks) : [];
    result.registration_tokens = Array.isArray(parsedToks) ? parsedToks : [];
  } catch {
    result.registration_tokens = [];
  }
  try {
    const rawCr = localStorage.getItem('pjlp_local_cleaner_reports_v1');
    const parsedCr = rawCr ? JSON.parse(rawCr) : {};
    result.cleaner_reports = Object.entries(parsedCr || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.cleaner_reports = [];
  }
  try {
    const rawCp = localStorage.getItem('pjlp_local_cleaner_placements_v1');
    const parsedCp = rawCp ? JSON.parse(rawCp) : {};
    result.cleaner_placements = Object.entries(parsedCp || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.cleaner_placements = [];
  }
  try {
    const rawFi = localStorage.getItem('pjlp_local_facility_issues_v1');
    const parsedFi = rawFi ? JSON.parse(rawFi) : {};
    result.facility_issues = Object.entries(parsedFi || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.facility_issues = [];
  }
  try {
    const rawSb = localStorage.getItem('pjlp_local_briefings_v1');
    const parsedSb = rawSb ? JSON.parse(rawSb) : {};
    result.shift_briefings = Object.entries(parsedSb || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.shift_briefings = [];
  }
  try {
    const rawFinsp = localStorage.getItem('pjlp_local_field_inspections_v1');
    const parsedFinsp = rawFinsp ? JSON.parse(rawFinsp) : {};
    result.field_inspections = Object.entries(parsedFinsp || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.field_inspections = [];
  }
  try {
    const rawSi = localStorage.getItem('pjlp_local_shift_incidents_v1');
    const parsedSi = rawSi ? JSON.parse(rawSi) : {};
    result.shift_incidents = Object.entries(parsedSi || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.shift_incidents = [];
  }
  try {
    const rawInst = localStorage.getItem('pjlp_local_instruments_v1');
    const parsedInst = rawInst ? JSON.parse(rawInst) : {};
    result.inspection_instruments = Object.entries(parsedInst || {}).map(([id, val]) => ({ id, ...(val || {}) }));
  } catch {
    result.inspection_instruments = [];
  }
  return result;
}

export async function restoreSystemBackup(payload, currentUser, helpers = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Format file backup JSON tidak valid.');
  }

  const summary = {
    roles: 0,
    installations: 0,
    units: 0,
    reports: 0,
    rosters: 0,
    roleTasks: 0,
    dailyPlans: 0,
    cleanerReports: 0,
    cleanerPlacements: 0,
    facilityIssues: 0,
    shiftBriefings: 0,
    fieldInspections: 0,
    shiftIncidents: 0,
    inspectionInstruments: 0,
    tokens: 0,
    settings: 0
  };

  if (Array.isArray(payload.roles) && typeof helpers.saveRoleConfig === 'function') {
    for (const r of payload.roles) {
      if (!r?.roleId || !r?.name) continue;
      await helpers.saveRoleConfig(r);
      summary.roles += 1;
    }
  }

  if (Array.isArray(payload.installations) && typeof helpers.saveInstallation === 'function') {
    for (const inst of payload.installations) {
      if (!inst?.installationId || !inst?.name) continue;
      await helpers.saveInstallation(inst);
      summary.installations += 1;
    }
  }

  if (Array.isArray(payload.units) && typeof helpers.saveUnitConfig === 'function') {
    for (const u of payload.units) {
      if (!u?.unitId || !u?.name) continue;
      await helpers.saveUnitConfig(u);
      summary.units += 1;
    }
  }

  if (Array.isArray(payload.shift_reports)) {
    if (isFirebaseConfigured && db) {
      for (const r of payload.shift_reports) {
        if (!r?.id || !r?.date || !r?.unitId) continue;
        const { createdAt: _c, updatedAt: _u, ...clean } = r;
        await setDoc(
          doc(db, 'shift_reports', r.id),
          { ...clean, updatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.reports += 1;
      }
    } else {
      const LOCAL_REPORTS_KEY = 'pjlp_local_reports_v1';
      let existing = [];
      try {
        const raw = localStorage.getItem(LOCAL_REPORTS_KEY);
        existing = raw ? JSON.parse(raw) : [];
      } catch {
        existing = [];
      }
      const byId = new Map(existing.map((r) => [r.id, r]));
      for (const r of payload.shift_reports) {
        if (!r?.id || !r?.date || !r?.unitId) continue;
        byId.set(r.id, r);
        summary.reports += 1;
      }
      localStorage.setItem(LOCAL_REPORTS_KEY, JSON.stringify(Array.from(byId.values())));
    }
  }

  if (payload.shift_rosters && typeof helpers.restoreRostersMap === 'function') {
    summary.rosters = await helpers.restoreRostersMap(payload.shift_rosters);
  }

  if (Array.isArray(payload.role_tasks) && payload.role_tasks.length > 0) {
    if (isFirebaseConfigured && db) {
      for (const rt of payload.role_tasks) {
        const docId = rt?.roleId || rt?.id;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, ...clean } = rt;
        await setDoc(
          doc(db, 'role_tasks', docId),
          { ...clean, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.roleTasks += 1;
      }
    } else {
      const key = 'pjlp_local_role_tasks_v1';
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(key) || '{}') || {};
      } catch {
        map = {};
      }
      for (const rt of payload.role_tasks) {
        const docId = rt?.roleId || rt?.id;
        if (!docId) continue;
        map[docId] = rt;
        summary.roleTasks += 1;
      }
      localStorage.setItem(key, JSON.stringify(map));
    }
  }

  if (Array.isArray(payload.daily_activity_plans) && payload.daily_activity_plans.length > 0) {
    if (isFirebaseConfigured && db) {
      for (const plan of payload.daily_activity_plans) {
        const docId = plan?.id || plan?.planId;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, ...clean } = plan;
        await setDoc(
          doc(db, 'daily_activity_plans', docId),
          { ...clean, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.dailyPlans += 1;
      }
    } else {
      const key = 'pjlp_local_daily_plans_v1';
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(key) || '{}') || {};
      } catch {
        map = {};
      }
      for (const plan of payload.daily_activity_plans) {
        const docId = plan?.id || plan?.planId;
        if (!docId) continue;
        map[docId] = plan;
        summary.dailyPlans += 1;
      }
      localStorage.setItem(key, JSON.stringify(map));
    }
  }

  if (Array.isArray(payload.cleaner_reports) && payload.cleaner_reports.length > 0) {
    if (isFirebaseConfigured && db) {
      for (const cr of payload.cleaner_reports) {
        const docId = cr?.id || cr?.reportId;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, ...clean } = cr;
        await setDoc(
          doc(db, 'cleaner_reports', docId),
          { ...clean, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.cleanerReports = (summary.cleanerReports || 0) + 1;
      }
    } else {
      const key = 'pjlp_local_cleaner_reports_v1';
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(key) || '{}') || {};
      } catch {
        map = {};
      }
      for (const cr of payload.cleaner_reports) {
        const docId = cr?.id || cr?.reportId;
        if (!docId) continue;
        map[docId] = cr;
        summary.cleanerReports = (summary.cleanerReports || 0) + 1;
      }
      localStorage.setItem(key, JSON.stringify(map));
    }
  }

  if (Array.isArray(payload.cleaner_placements) && payload.cleaner_placements.length > 0) {
    if (isFirebaseConfigured && db) {
      for (const cp of payload.cleaner_placements) {
        const docId = cp?.id || cp?.placementId;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, ...clean } = cp;
        await setDoc(
          doc(db, 'cleaner_placements', docId),
          { ...clean, placementId: docId, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.cleanerPlacements = (summary.cleanerPlacements || 0) + 1;
      }
    } else {
      const key = 'pjlp_local_cleaner_placements_v1';
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(key) || '{}') || {};
      } catch {
        map = {};
      }
      for (const cp of payload.cleaner_placements) {
        const docId = cp?.id || cp?.placementId;
        if (!docId) continue;
        map[docId] = cp;
        summary.cleanerPlacements = (summary.cleanerPlacements || 0) + 1;
      }
      localStorage.setItem(key, JSON.stringify(map));
    }
  }

  for (const [field, colName, localKey, summaryKey, idKey] of [
    ['asper_placements', 'asper_placements', 'pjlp_local_asper_placements_v1', 'asperPlacements', 'placementId'],
    ['asper_reports', 'asper_reports', 'pjlp_local_asper_reports_v1', 'asperReports', 'reportId']
  ]) {
    const rows = payload[field];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    if (isFirebaseConfigured && db) {
      for (const row of rows) {
        const docId = row?.id || row?.[idKey];
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, ...clean } = row;
        await setDoc(
          doc(db, colName, docId),
          { ...clean, [idKey]: docId, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary[summaryKey] = (summary[summaryKey] || 0) + 1;
      }
    } else {
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(localKey) || '{}') || {};
      } catch {
        map = {};
      }
      for (const row of rows) {
        const docId = row?.id || row?.[idKey];
        if (!docId) continue;
        map[docId] = row;
        summary[summaryKey] = (summary[summaryKey] || 0) + 1;
      }
      localStorage.setItem(localKey, JSON.stringify(map));
    }
  }

  if (Array.isArray(payload.facility_issues) && payload.facility_issues.length > 0) {
    if (isFirebaseConfigured && db) {
      for (const fi of payload.facility_issues) {
        const docId = fi?.id || fi?.issueId;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, serverCreatedAt: _sc, ...clean } = fi;
        await setDoc(
          doc(db, 'facility_issues', docId),
          { ...clean, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.facilityIssues = (summary.facilityIssues || 0) + 1;
      }
    } else {
      const key = 'pjlp_local_facility_issues_v1';
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(key) || '{}') || {};
      } catch {
        map = {};
      }
      for (const fi of payload.facility_issues) {
        const docId = fi?.id || fi?.issueId;
        if (!docId) continue;
        map[docId] = fi;
        summary.facilityIssues = (summary.facilityIssues || 0) + 1;
      }
      localStorage.setItem(key, JSON.stringify(map));
    }
  }

  if (Array.isArray(payload.registration_tokens) && payload.registration_tokens.length > 0) {
    if (isFirebaseConfigured && db) {
      for (const tok of payload.registration_tokens) {
        const docId = tok?.token || tok?.tokenId || tok?.id;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, serverCreatedAt: _sc, ...clean } = tok;
        await setDoc(
          doc(db, 'registration_tokens', docId),
          { ...clean, token: clean.token || docId, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary.tokens += 1;
      }
    } else {
      const key = 'pjlp_local_reg_tokens_v1';
      let existing = [];
      try {
        existing = JSON.parse(localStorage.getItem(key) || '[]') || [];
      } catch {
        existing = [];
      }
      const byId = new Map(existing.map((t) => [t.token || t.tokenId || t.id, t]));
      for (const tok of payload.registration_tokens) {
        const docId = tok?.token || tok?.tokenId || tok?.id;
        if (!docId) continue;
        byId.set(docId, { ...tok, token: tok.token || docId });
        summary.tokens += 1;
      }
      localStorage.setItem(key, JSON.stringify(Array.from(byId.values())));
    }
  }

  const v2Collections = [
    {
      payloadKey: 'shift_briefings',
      collectionName: 'shift_briefings',
      localKey: 'pjlp_local_briefings_v1',
      idField: 'briefingId',
      summaryKey: 'shiftBriefings'
    },
    {
      payloadKey: 'field_inspections',
      collectionName: 'field_inspections',
      localKey: 'pjlp_local_field_inspections_v1',
      idField: 'inspectionId',
      summaryKey: 'fieldInspections'
    },
    {
      payloadKey: 'shift_incidents',
      collectionName: 'shift_incidents',
      localKey: 'pjlp_local_shift_incidents_v1',
      idField: 'incidentId',
      summaryKey: 'shiftIncidents'
    },
    {
      payloadKey: 'inspection_instruments',
      collectionName: 'inspection_instruments',
      localKey: 'pjlp_local_instruments_v1',
      idField: 'roleId',
      summaryKey: 'inspectionInstruments'
    }
  ];

  for (const cfg of v2Collections) {
    const rows = payload[cfg.payloadKey];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    if (isFirebaseConfigured && db) {
      for (const item of rows) {
        const docId = item?.[cfg.idField] || item?.id;
        if (!docId) continue;
        const { id: _id, serverUpdatedAt: _su, serverCreatedAt: _sc, ...clean } = item;
        await setDoc(
          doc(db, cfg.collectionName, docId),
          { ...clean, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        summary[cfg.summaryKey] += 1;
      }
    } else {
      let map = {};
      try {
        map = JSON.parse(localStorage.getItem(cfg.localKey) || '{}') || {};
      } catch {
        map = {};
      }
      for (const item of rows) {
        const docId = item?.[cfg.idField] || item?.id;
        if (!docId) continue;
        map[docId] = item;
        summary[cfg.summaryKey] += 1;
      }
      localStorage.setItem(cfg.localKey, JSON.stringify(map));
    }
  }

  const settings = payload.app_settings || {};
  if (settings.shift_schedules) {
    await saveShiftSchedules(settings.shift_schedules, currentUser);
    summary.settings += 1;
  }
  if (settings.role_shift_schedules) {
    await saveAllRoleShiftSchedules(settings.role_shift_schedules, currentUser);
    summary.settings += 1;
  }
  if (settings.announcement) {
    await saveAnnouncement(settings.announcement, currentUser);
    summary.settings += 1;
  }
  if (settings.institution_profile) {
    await saveInstitutionProfile(settings.institution_profile, currentUser);
    summary.settings += 1;
  }
  if (settings.location_config) {
    await saveLocationConfig(settings.location_config, currentUser);
    summary.settings += 1;
  }
  if (Array.isArray(settings.holidays)) {
    await saveHolidays(settings.holidays, currentUser);
    summary.settings += 1;
  }

  return summary;
}
