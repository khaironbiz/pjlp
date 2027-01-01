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
import { normalizeRosterRoleId } from './rosterService.js';

const LOCAL_ROLE_TASKS_KEY = 'pjlp_local_role_tasks_v1';
const LOCAL_DAILY_PLANS_KEY = 'pjlp_local_daily_plans_v1';

export const SAMPLE_ROLE_TASKS = {
  asper: [
    { taskId: 'asper-1', title: 'Membantu personal hygiene pasien (mandi, oral hygiene, ganti linen)', unitLabel: 'pasien', category: 'Rutin', defaultQty: 5, active: true, order: 1 },
    { taskId: 'asper-2', title: 'Membantu mobilisasi / alih baring pasien', unitLabel: 'pasien', category: 'Rutin', defaultQty: 5, active: true, order: 2 },
    { taskId: 'asper-3', title: 'Membantu pemberian makan & minum pasien', unitLabel: 'pasien', category: 'Rutin', defaultQty: 5, active: true, order: 3 },
    { taskId: 'asper-4', title: 'Menyiapkan & merapikan tempat tidur pasien (bed making)', unitLabel: 'bed', category: 'Rutin', defaultQty: 6, active: true, order: 4 },
    { taskId: 'asper-5', title: 'Membantu mengantar pasien ke unit penunjang (radiologi/lab/fisioterapi)', unitLabel: 'kali', category: 'Rutin', defaultQty: 3, active: true, order: 5 },
    { taskId: 'asper-6', title: 'Membersihkan & menyiapkan alat medis non-kritikal', unitLabel: 'set', category: 'Rutin', defaultQty: 4, active: true, order: 6 }
  ],
  cleaner: [
    { taskId: 'cleaner-1', title: 'Pembersihan lantai & koridor ruangan (sweeping & mopping)', unitLabel: 'area', category: 'Rutin', defaultQty: 3, active: true, order: 1 },
    { taskId: 'cleaner-2', title: 'Pembersihan & disinfeksi toilet pasien/petugas', unitLabel: 'unit', category: 'Rutin', defaultQty: 4, active: true, order: 2 },
    { taskId: 'cleaner-3', title: 'Pengangkutan sampah medis & non-medis ke TPS', unitLabel: 'kali', category: 'Rutin', defaultQty: 2, active: true, order: 3 }
  ],
  porter: [
    { taskId: 'porter-1', title: 'Antar-jemput pasien antar unit/instalasi', unitLabel: 'pasien', category: 'Rutin', defaultQty: 6, active: true, order: 1 },
    { taskId: 'porter-2', title: 'Pengantaran sampel laboratorium / berkas rekam medis', unitLabel: 'kali', category: 'Rutin', defaultQty: 5, active: true, order: 2 },
    { taskId: 'porter-3', title: 'Distribusi tabung oksigen / logistik ruangan', unitLabel: 'kali', category: 'Rutin', defaultQty: 3, active: true, order: 3 }
  ],
  pramu_saji: [
    { taskId: 'pramu-1', title: 'Distribusi makanan pasien sesuai diet', unitLabel: 'pasien', category: 'Rutin', defaultQty: 15, active: true, order: 1 },
    { taskId: 'pramu-2', title: 'Pengambilan & pembersihan alat makan pasien', unitLabel: 'set', category: 'Rutin', defaultQty: 15, active: true, order: 2 }
  ],
  keamanan: [
    { taskId: 'keamanan-1', title: 'Patroli keamanan area gedung & rawat inap', unitLabel: 'kali', category: 'Rutin', defaultQty: 4, active: true, order: 1 },
    { taskId: 'keamanan-2', title: 'Pengaturan jam besuk & ketertiban pengunjung', unitLabel: 'sesi', category: 'Rutin', defaultQty: 2, active: true, order: 2 }
  ],
  supervisor: [
    { taskId: 'spv-1', title: 'Keliling supervisi ruangan & cek kepatuhan SOP', unitLabel: 'ruangan', category: 'Rutin', defaultQty: 5, active: true, order: 1 },
    { taskId: 'spv-2', title: 'Verifikasi kehadiran & kelengkapan SDM shift', unitLabel: 'sesi', category: 'Rutin', defaultQty: 1, active: true, order: 2 }
  ]
};

function readLocalMap(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(key, map) {
  localStorage.setItem(key, JSON.stringify(map));
}

export function normalizeRoleTaskItem(raw, idx = 0) {
  const title = String(raw?.title || '').trim();
  const taskId =
    String(raw?.taskId || '').trim() ||
    `task-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
  const unitLabel = String(raw?.unitLabel || 'kali').trim() || 'kali';
  const category = raw?.category === 'Tambahan' ? 'Tambahan' : 'Rutin';
  const defaultQty = Math.max(1, parseInt(raw?.defaultQty, 10) || 1);
  return {
    taskId,
    title,
    unitLabel,
    category,
    defaultQty,
    active: raw?.active !== false,
    order: Number.isFinite(Number(raw?.order)) ? Number(raw.order) : idx + 1
  };
}

const ROLE_TASKS_CACHE_TTL_MS = 5 * 60 * 1000;
const roleTasksCache = new Map();

export async function getRoleTasks(roleId, { forceRefresh = false } = {}) {
  const cleanRole = normalizeRosterRoleId(roleId);
  const cached = roleTasksCache.get(cleanRole);
  if (!forceRefresh && cached && Date.now() - cached.at < ROLE_TASKS_CACHE_TTL_MS) {
    return cached.data;
  }
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'role_tasks', cleanRole));
      if (!snap.exists()) {
        roleTasksCache.set(cleanRole, { data: [], at: Date.now() });
        return [];
      }
      const data = snap.data();
      const list = (Array.isArray(data?.tasks) ? data.tasks : [])
        .map((t, i) => normalizeRoleTaskItem(t, i))
        .filter((t) => t.title)
        .sort((a, b) => a.order - b.order);
      roleTasksCache.set(cleanRole, { data: list, at: Date.now() });
      return list;
    } catch {
      return [];
    }
  }
  const all = readLocalMap(LOCAL_ROLE_TASKS_KEY);
  const entry = all[cleanRole];
  const list = (Array.isArray(entry?.tasks) ? entry.tasks : [])
    .map((t, i) => normalizeRoleTaskItem(t, i))
    .filter((t) => t.title)
    .sort((a, b) => a.order - b.order);
  roleTasksCache.set(cleanRole, { data: list, at: Date.now() });
  return list;
}

export async function saveRoleTasks(roleId, tasksList, currentUser) {
  const cleanRole = normalizeRosterRoleId(roleId);
  const normalized = (Array.isArray(tasksList) ? tasksList : [])
    .map((t, i) => normalizeRoleTaskItem({ ...t, order: i + 1 }, i))
    .filter((t) => t.title);

  const payload = {
    roleId: cleanRole,
    tasks: normalized,
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'role_tasks', cleanRole),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    roleTasksCache.set(cleanRole, { data: normalized, at: Date.now() });
    return normalized;
  }

  const all = readLocalMap(LOCAL_ROLE_TASKS_KEY);
  all[cleanRole] = payload;
  writeLocalMap(LOCAL_ROLE_TASKS_KEY, all);
  roleTasksCache.set(cleanRole, { data: normalized, at: Date.now() });
  return normalized;
}

export function getDailyPlanDocId(date, roleId, shiftCode, uid) {
  const cleanRole = normalizeRosterRoleId(roleId);
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  return `${cleanRole}__${date}__${cleanShift}__${uid}`;
}

export async function getDailyActivityPlan({ date, roleId, shiftCode, uid }) {
  if (!date || !roleId || !shiftCode || !uid) return null;
  const docId = getDailyPlanDocId(date, roleId, shiftCode, uid);
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'daily_activity_plans', docId));
      return snap.exists() ? { planId: docId, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  return all[docId] ? { planId: docId, ...all[docId] } : null;
}

export async function getDailyActivityPlansForUserDate({ date, roleId, uid }) {
  if (!date || !roleId || !uid) return {};
  const cleanRole = normalizeRosterRoleId(roleId);
  if (isFirebaseConfigured && db) {
    try {
      const q = query(
        collection(db, 'daily_activity_plans'),
        where('date', '==', date),
        where('roleId', '==', cleanRole),
        where('uid', '==', uid)
      );
      const snap = await getDocs(q);
      const map = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        if (data?.shiftCode) {
          map[data.shiftCode] = { planId: d.id, ...data };
        }
      });
      return map;
    } catch {
      return {};
    }
  }
  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  const map = {};
  for (const [id, data] of Object.entries(all)) {
    if (data?.date === date && data?.roleId === cleanRole && data?.uid === uid && data?.shiftCode) {
      map[data.shiftCode] = { planId: id, ...data };
    }
  }
  return map;
}

export const ROLE_EXTRA_FIELDS = {
  cleaner: [
    { key: 'workArea', label: 'Area / Ruangan Dibersihkan', type: 'text', placeholder: 'Contoh: Koridor Lt.2, Toilet IGD, Ruang Rawat A' },
    { key: 'supplyStatus', label: 'Status Alat & Chemical', type: 'select', options: ['Cukup', 'Hampir Habis', 'Perlu Refill'] }
  ],
  asper: [
    { key: 'workUnit', label: 'Ruangan / Unit Tugas', type: 'text', placeholder: 'Contoh: Rawat Inap Lt.4 / ICU' },
    { key: 'nurseCoordination', label: 'Catatan Koordinasi Perawat', type: 'text', placeholder: 'Contoh: Serah terima pasien bed 1–6 lancar' }
  ],
  pramu_saji: [
    { key: 'mealSessions', label: 'Sesi Distribusi Makanan', type: 'select', options: ['Pagi & Snack Pagi', 'Siang & Snack Sore', 'Sore / Malam', 'Semua Sesi'] },
    { key: 'dietNote', label: 'Catatan Ketepatan Diet / Komplain', type: 'text', placeholder: 'Contoh: Semua diet sesuai etiket, tidak ada komplain' }
  ],
  porter: [
    { key: 'serviceFocus', label: 'Fokus Layanan Pengantaran', type: 'select', options: ['Antar Pasien & Penunjang', 'Berkas & Sampel Lab', 'Logistik & Linen', 'Semua Layanan'] },
    { key: 'routeNote', label: 'Kendala Jalur / Lift / Respon', type: 'text', placeholder: 'Contoh: Lift pasien B sempat antre 10 menit' }
  ],
  keamanan: [
    { key: 'guardPost', label: 'Pos / Area Jaga', type: 'text', placeholder: 'Contoh: Pos Lobby Utama & IGD' },
    { key: 'incidentNote', label: 'Log Insiden / Temuan Keamanan', type: 'text', placeholder: 'Contoh: Situasi kondusif, tidak ada insiden' }
  ],
  supervisor: [
    { key: 'supervisionArea', label: 'Area Supervisi', type: 'text', placeholder: 'Contoh: Instalasi Rawat Inap & IGD' },
    { key: 'supervisionNote', label: 'Catatan Evaluasi Shift', type: 'text', placeholder: 'Contoh: Seluruh tim hadir lengkap' }
  ]
};

export function getRoleExtraFields(roleId) {
  const clean = normalizeRosterRoleId(roleId);
  return ROLE_EXTRA_FIELDS[clean] || [];
}

export async function compressEvidencePhoto(file, maxDim = 1024, quality = 0.72) {
  if (!file) return null;
  if (!String(file.type || '').startsWith('image/')) {
    throw new Error('File bukti harus berupa gambar (JPG/PNG/WebP).');
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gambar tidak valid atau rusak.'));
    el.src = dataUrl;
  });

  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    if (width >= height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, width, height);
  const compressed = canvas.toDataURL('image/jpeg', quality);
  return {
    base64: compressed,
    name: String(file.name || 'bukti.jpg').slice(0, 120)
  };
}

export function computePlanMetrics(plan) {
  const items = Array.isArray(plan?.items) ? plan.items : [];
  const totalTasks = items.length;
  const totalPlannedQty = items.reduce((sum, it) => sum + Math.max(0, Number(it.plannedQty) || 0), 0);
  const totalActualQty = items.reduce((sum, it) => sum + Math.max(0, Number(it.actualQty) || 0), 0);
  const hasRealization =
    plan?.status === 'draft_realization' ||
    plan?.status === 'submitted' ||
    plan?.status === 'approved' ||
    plan?.status === 'revision' ||
    totalActualQty > 0;
  const achievementPct =
    totalPlannedQty > 0 ? Math.min(200, Math.round((totalActualQty / totalPlannedQty) * 100)) : 0;
  return {
    totalTasks,
    totalPlannedQty,
    totalActualQty,
    hasRealization,
    achievementPct
  };
}

export async function saveDailyActivityPlan(
  {
    date,
    roleId,
    shiftCode,
    shiftLabel = '',
    shiftStart = '',
    shiftEnd = '',
    items = [],
    note = '',
    realizationNote = '',
    roleExtras = {},
    photoFileId = '',
    photoBase64 = '',
    photoName = '',
    status = 'planned'
  },
  currentUser
) {
  if (!date || !roleId || !shiftCode) {
    throw new Error('Tanggal, role, dan shift wajib ditentukan.');
  }
  if (!currentUser?.uid) {
    throw new Error('Pengguna tidak valid.');
  }

  const cleanRole = normalizeRosterRoleId(roleId);
  const cleanShift = String(shiftCode).trim().toUpperCase();
  const docId = getDailyPlanDocId(date, cleanRole, cleanShift, currentUser.uid);

  const normalizedItems = (Array.isArray(items) ? items : [])
    .filter((it) => it && it.checked)
    .map((it) => ({
      taskId: String(it.taskId || ''),
      title: String(it.title || '').trim(),
      unitLabel: String(it.unitLabel || 'kali').trim() || 'kali',
      category: it.category === 'Tambahan' ? 'Tambahan' : 'Rutin',
      plannedQty: Math.max(1, parseInt(it.plannedQty, 10) || 1),
      actualQty: Math.max(0, parseInt(it.actualQty, 10) || 0),
      checked: true
    }))
    .filter((it) => it.title);

  if (normalizedItems.length === 0) {
    throw new Error('Pilih minimal 1 kegiatan rutin dengan qty minimal 1.');
  }

  const validStatuses = ['planned', 'draft_realization', 'submitted'];
  const cleanStatus = validStatuses.includes(status) ? status : 'planned';

  const cleanExtras = {};
  if (roleExtras && typeof roleExtras === 'object') {
    for (const [k, v] of Object.entries(roleExtras)) {
      cleanExtras[k] = String(v || '').trim().slice(0, 300);
    }
  }

  const totalPlannedQty = normalizedItems.reduce((sum, it) => sum + (Number(it.plannedQty) || 0), 0);
  const totalActualQty = normalizedItems.reduce((sum, it) => sum + (Number(it.actualQty) || 0), 0);
  const achievementPct =
    totalPlannedQty > 0 ? Math.min(200, Math.round((totalActualQty / totalPlannedQty) * 100)) : 0;

  const nowIso = new Date().toISOString();
  const payload = {
    planId: docId,
    date,
    roleId: cleanRole,
    shiftCode: cleanShift,
    shiftLabel: String(shiftLabel || cleanShift).trim(),
    shiftStart: String(shiftStart || '').trim(),
    shiftEnd: String(shiftEnd || '').trim(),
    uid: currentUser.uid,
    userName: currentUser.displayName || currentUser.username || 'Petugas',
    items: normalizedItems,
    totalTasks: normalizedItems.length,
    totalQty: totalPlannedQty,
    totalPlannedQty,
    totalActualQty,
    achievementPct,
    note: String(note || '').trim().slice(0, 500),
    realizationNote: String(realizationNote || '').trim().slice(0, 600),
    roleExtras: cleanExtras,
    photoFileId: String(photoFileId || '').trim(),
    photoBase64: photoFileId ? '' : String(photoBase64 || ''),
    photoName: String(photoName || '').slice(0, 120),
    status: cleanStatus,
    ...(cleanStatus === 'submitted' ? { submittedAt: nowIso } : {}),
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'daily_activity_plans', docId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  const prev = all[docId] || {};
  all[docId] = {
    createdAt: prev.createdAt || nowIso,
    ...prev,
    ...payload
  };
  writeLocalMap(LOCAL_DAILY_PLANS_KEY, all);
  return all[docId];
}

export async function verifyDailyActivityPlan(planId, { status, note = '' }, currentUser) {
  if (!planId) throw new Error('ID laporan kegiatan tidak valid.');
  if (!['approved', 'revision'].includes(status)) {
    throw new Error('Status verifikasi harus approved atau revision.');
  }
  const nowIso = new Date().toISOString();
  const patch = {
    status,
    verifiedByUid: currentUser?.uid || '',
    verifiedByName: currentUser?.displayName || currentUser?.username || 'Verifikator',
    verifiedByRole: currentUser?.role || '',
    verifiedAt: nowIso,
    verificationNote: String(note || '').trim().slice(0, 400),
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'daily_activity_plans', planId),
      { ...patch, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return patch;
  }

  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  if (all[planId]) {
    all[planId] = { ...all[planId], ...patch };
    writeLocalMap(LOCAL_DAILY_PLANS_KEY, all);
  }
  return patch;
}

export async function queryDailyActivityPlans({
  date = '',
  year = null,
  month = null,
  roleId = 'ALL',
  uid = '',
  status = 'ALL'
} = {}) {
  let rows = [];

  if (isFirebaseConfigured && db) {
    try {
      let q;
      if (date) {
        q = query(collection(db, 'daily_activity_plans'), where('date', '==', date));
      } else if (year && month) {
        const mStr = String(month).padStart(2, '0');
        const startISO = `${year}-${mStr}-01`;
        const endISO = `${year}-${mStr}-31`;
        q = query(
          collection(db, 'daily_activity_plans'),
          where('date', '>=', startISO),
          where('date', '<=', endISO)
        );
      } else if (uid) {
        q = query(collection(db, 'daily_activity_plans'), where('uid', '==', uid));
      } else {
        q = collection(db, 'daily_activity_plans');
      }
      const snap = await getDocs(q);
      rows = snap.docs.map((d) => ({ planId: d.id, ...d.data() }));
    } catch {
      rows = [];
    }
  } else {
    const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
    rows = Object.entries(all).map(([id, data]) => ({ planId: id, ...data }));
  }

  return rows
    .filter((r) => {
      if (date && r.date !== date) return false;
      if (!date && year && month) {
        const prefix = `${year}-${String(month).padStart(2, '0')}`;
        if (!String(r.date || '').startsWith(prefix)) return false;
      }
      if (roleId && roleId !== 'ALL' && r.roleId !== normalizeRosterRoleId(roleId)) return false;
      if (uid && r.uid !== uid) return false;
      if (status && status !== 'ALL' && r.status !== status) return false;
      return true;
    })
    .sort((a, b) => {
      const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
}

export async function getUserRecentActivityPlans(uid, maxItems = 15) {
  if (!uid) return [];
  const all = await queryDailyActivityPlans({ uid });
  return all.slice(0, maxItems);
}
