import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';

const LOCAL_ROLES_KEY = 'pjlp_local_roles_v1';

export const PERMISSION_DEFINITIONS = [
  { key: 'allUnits', label: 'Akses Semua Ruangan', desc: 'Melihat laporan & rekap lintas seluruh ruangan' },
  { key: 'createReport', label: 'Buat Laporan Shift', desc: 'Mengisi dan menyimpan laporan shift baru' },
  { key: 'editOwnReport', label: 'Edit Laporan Sendiri', desc: 'Mengedit laporan miliknya sendiri sebelum dikunci' },
  { key: 'editAnyReport', label: 'Edit Semua Laporan Unit', desc: 'Mengedit laporan supervisor lain pada ruangan aksesnya' },
  { key: 'lockReport', label: 'Setujui & Kunci Laporan', desc: 'Menyetujui, mengunci, atau membuka kunci laporan' },
  { key: 'deleteReport', label: 'Hapus Laporan Permanen', desc: 'Menghapus laporan shift dari riwayat' },
  { key: 'viewAllSupervisors', label: 'Lihat Semua Supervisor', desc: 'Melihat riwayat penugasan & jam kerja semua supervisor' },
  { key: 'manageRoster', label: 'Kelola Roster Jaga', desc: 'Menyusun, mengubah, dan menghapus jadwal roster jaga' },
  { key: 'accessAdminPanel', label: 'Akses Panel Admin', desc: 'Mengakses menu Kelola Ruangan, Instalasi, User & Role' }
];

export const DEFAULT_PJLP_SERVICE_ROLE_IDS = ['cleaner', 'keamanan', 'asper', 'porter', 'pramu_saji'];

const ROLE_BADGE_PALETTE = {
  cleaner: 'bg-teal-50 text-teal-700 border-teal-200',
  keamanan: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  asper: 'bg-sky-50 text-sky-700 border-sky-200',
  porter: 'bg-amber-50 text-amber-700 border-amber-200',
  pramu_saji: 'bg-rose-50 text-rose-700 border-rose-200'
};

const CUSTOM_BADGE_ROTATION = [
  'bg-violet-50 text-violet-700 border-violet-200',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-cyan-50 text-cyan-700 border-cyan-200',
  'bg-orange-50 text-orange-700 border-orange-200',
  'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200'
];

function getBadgeClassForRoleId(roleId) {
  if (ROLE_BADGE_PALETTE[roleId]) return ROLE_BADGE_PALETTE[roleId];
  let hash = 0;
  for (let i = 0; i < roleId.length; i += 1) {
    hash = (hash * 31 + roleId.charCodeAt(i)) >>> 0;
  }
  return CUSTOM_BADGE_ROTATION[hash % CUSTOM_BADGE_ROTATION.length];
}

export const ROSTER_ROLES = [
  { roleId: 'supervisor', label: 'Supervisor', shortLabel: 'Supervisor' },
  { roleId: 'cleaner', label: 'Cleaner', shortLabel: 'Cleaner' },
  { roleId: 'asper', label: 'Asper', shortLabel: 'Asper' },
  { roleId: 'pramu_saji', label: 'Pramu Saji', shortLabel: 'Pramu Saji' },
  { roleId: 'porter', label: 'Porter', shortLabel: 'Porter' },
  { roleId: 'keamanan', label: 'Keamanan', shortLabel: 'Keamanan' }
];

export const DEFAULT_ROLES = [
  {
    roleId: 'admin',
    name: 'Administrator',
    description: 'Akses penuh seluruh ruangan, master data, pengguna, role, dan pengaturan sistem.',
    system: true,
    active: true,
    permissions: {
      allUnits: true,
      createReport: true,
      editOwnReport: true,
      editAnyReport: true,
      lockReport: true,
      deleteReport: true,
      viewAllSupervisors: true,
      manageRoster: true,
      accessAdminPanel: true
    }
  },
  {
    roleId: 'karu',
    name: 'Kepala Ruangan (Ka.Ru)',
    description: 'Mengelola roster, meninjau, menyetujui, dan mengunci laporan pada ruangan yang ditugaskan.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: true,
      editOwnReport: true,
      editAnyReport: true,
      lockReport: true,
      deleteReport: false,
      viewAllSupervisors: true,
      manageRoster: true,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'manajemen',
    name: 'Manajemen',
    description: 'Memantau seluruh ruangan secara read-only, melihat perbandingan kinerja dan rekap rumah sakit.',
    system: true,
    active: true,
    permissions: {
      allUnits: true,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: true,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'supervisor',
    name: 'Supervisor Shift',
    description: 'Membuat dan mengedit laporan shift miliknya sendiri sesuai jadwal roster dan penugasan ruangan.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: true,
      editOwnReport: true,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'cleaner',
    name: 'Cleaner',
    description: 'Petugas kebersihan yang dijadwalkan pada modul Roster Cleaner.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'asper',
    name: 'Asper',
    description: 'Asisten Perawat yang dijadwalkan pada modul Roster Asper.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'pramu_saji',
    name: 'Pramu Saji',
    description: 'Petugas pramu saji yang dijadwalkan pada modul Roster Pramu Saji.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'porter',
    name: 'Porter',
    description: 'Petugas porter yang dijadwalkan pada modul Roster Porter.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'keamanan',
    name: 'Keamanan',
    description: 'Petugas keamanan yang dijadwalkan pada modul Roster Keamanan.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  },
  {
    roleId: 'guest',
    name: 'Guest (Menunggu Validasi)',
    description: 'Pengguna baru hasil registrasi token yang menunggu persetujuan Admin. Hanya dapat melihat halaman selamat datang.',
    system: true,
    active: true,
    permissions: {
      allUnits: false,
      createReport: false,
      editOwnReport: false,
      editAnyReport: false,
      lockReport: false,
      deleteReport: false,
      viewAllSupervisors: false,
      manageRoster: false,
      accessAdminPanel: false
    }
  }
];

let cachedRolesMap = Object.fromEntries(
  DEFAULT_ROLES.map((r) => [
    r.roleId,
    {
      ...structuredClone(r),
      isPjlpService: DEFAULT_PJLP_SERVICE_ROLE_IDS.includes(r.roleId)
    }
  ])
);

function normalizePermissions(rawPerms, fallbackPerms = {}) {
  const out = {};
  for (const def of PERMISSION_DEFINITIONS) {
    out[def.key] = Boolean(rawPerms?.[def.key] ?? fallbackPerms?.[def.key] ?? false);
  }
  return out;
}

function normalizeRoleRecord(raw) {
  const roleId = String(raw?.roleId || '').trim().toLowerCase();
  const defaultMatch = DEFAULT_ROLES.find((d) => d.roleId === roleId);
  const isAdmin = roleId === 'admin';
  const perms = isAdmin
    ? normalizePermissions(DEFAULT_ROLES[0].permissions)
    : normalizePermissions(raw?.permissions, defaultMatch?.permissions);
  const defaultIsPjlp = DEFAULT_PJLP_SERVICE_ROLE_IDS.includes(roleId);
  return {
    roleId,
    name: String(raw?.name || defaultMatch?.name || roleId.toUpperCase()).trim(),
    description: String(raw?.description ?? defaultMatch?.description ?? '').trim(),
    system: Boolean(raw?.system ?? defaultMatch?.system ?? false),
    active: isAdmin ? true : raw?.active !== false,
    isPjlpService: isAdmin ? false : Boolean(raw?.isPjlpService ?? defaultMatch?.isPjlpService ?? defaultIsPjlp),
    permissions: perms,
    updatedAt: raw?.updatedAt || null
  };
}

export function setCachedRoles(rolesList) {
  const next = Object.fromEntries(DEFAULT_ROLES.map((r) => [r.roleId, normalizeRoleRecord(r)]));
  for (const r of rolesList || []) {
    if (!r?.roleId) continue;
    const norm = normalizeRoleRecord(r);
    next[norm.roleId] = norm;
  }
  cachedRolesMap = next;
}

export function getCachedRolesList() {
  return Object.values(cachedRolesMap).sort((a, b) => {
    if (a.system !== b.system) return a.system ? -1 : 1;
    return a.name.localeCompare(b.name, 'id');
  });
}

export function getDynamicPjlpServiceRoles() {
  const list = getCachedRolesList().filter(
    (r) => r.active !== false && Boolean(r.isPjlpService)
  );
  // Urutkan 5 role bawaan dulu sesuai urutan operasional, lalu role kustom baru secara alfabetis
  list.sort((a, b) => {
    const idxA = DEFAULT_PJLP_SERVICE_ROLE_IDS.indexOf(a.roleId);
    const idxB = DEFAULT_PJLP_SERVICE_ROLE_IDS.indexOf(b.roleId);
    if (idxA >= 0 && idxB >= 0) return idxA - idxB;
    if (idxA >= 0) return -1;
    if (idxB >= 0) return 1;
    return a.name.localeCompare(b.name, 'id');
  });
  return list.map((r) => ({
    roleId: r.roleId,
    label: r.name,
    shortLabel: r.name,
    badgeClass: getBadgeClassForRoleId(r.roleId)
  }));
}

export function getDynamicPjlpRoleIds() {
  return getDynamicPjlpServiceRoles().map((r) => r.roleId);
}

export function getDynamicRoleMeta(roleId) {
  const clean = String(roleId || '').trim().toLowerCase();
  const cfg = cachedRolesMap[clean];
  if (cfg) {
    return {
      roleId: cfg.roleId,
      label: cfg.name,
      shortLabel: cfg.name,
      badgeClass: getBadgeClassForRoleId(cfg.roleId)
    };
  }
  return {
    roleId: clean,
    label: clean ? clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '-',
    shortLabel: clean ? clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '-',
    badgeClass: getBadgeClassForRoleId(clean || 'other')
  };
}

export function getRoleConfig(roleId) {
  const key = String(roleId || '').trim().toLowerCase();
  return cachedRolesMap[key] || null;
}

export function roleHasPermission(roleId, permKey) {
  const cfg = getRoleConfig(roleId);
  if (!cfg || cfg.active === false) return false;
  if (cfg.roleId === 'admin') return true;
  return Boolean(cfg.permissions?.[permKey]);
}

function readLocalRoles() {
  try {
    const raw = localStorage.getItem(LOCAL_ROLES_KEY);
    if (!raw) {
      localStorage.setItem(LOCAL_ROLES_KEY, JSON.stringify(DEFAULT_ROLES));
      return structuredClone(DEFAULT_ROLES);
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(LOCAL_ROLES_KEY, JSON.stringify(DEFAULT_ROLES));
      return structuredClone(DEFAULT_ROLES);
    }
    return parsed.map(normalizeRoleRecord);
  } catch {
    return structuredClone(DEFAULT_ROLES);
  }
}

function writeLocalRoles(list) {
  localStorage.setItem(LOCAL_ROLES_KEY, JSON.stringify(list));
}

export async function getRoles() {
  let list = [];
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDocs(collection(db, 'roles'));
      if (snap.empty) {
        list = structuredClone(DEFAULT_ROLES);
      } else {
        const fetched = snap.docs.map((d) => normalizeRoleRecord({ roleId: d.id, ...d.data() }));
        const map = new Map(DEFAULT_ROLES.map((r) => [r.roleId, structuredClone(r)]));
        for (const item of fetched) {
          map.set(item.roleId, item);
        }
        list = Array.from(map.values());
      }
    } catch (err) {
      console.warn('Gagal memuat daftar role dari Firestore, menggunakan default:', err);
      list = structuredClone(DEFAULT_ROLES);
    }
  } else {
    list = readLocalRoles();
  }

  setCachedRoles(list);
  return getCachedRolesList();
}

export async function seedDefaultRolesToFirestore() {
  if (!isFirebaseConfigured || !db) {
    writeLocalRoles(DEFAULT_ROLES);
    setCachedRoles(DEFAULT_ROLES);
    return getCachedRolesList();
  }
  for (const r of DEFAULT_ROLES) {
    await setDoc(
      doc(db, 'roles', r.roleId),
      { ...r, updatedAt: serverTimestamp() },
      { merge: true }
    );
  }
  return getRoles();
}

export async function saveRoleConfig(input) {
  const cleanId = String(input.roleId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

  if (!cleanId) throw new Error('ID Role wajib diisi (huruf kecil/angka/underscore).');
  if (!input.name?.trim()) throw new Error('Nama role wajib diisi.');

  const isSystem = DEFAULT_ROLES.some((d) => d.roleId === cleanId) || Boolean(input.system);
  const isAdmin = cleanId === 'admin';
  const defaultIsPjlp = DEFAULT_PJLP_SERVICE_ROLE_IDS.includes(cleanId);
  const payload = {
    roleId: cleanId,
    name: input.name.trim(),
    description: String(input.description || '').trim(),
    system: isSystem,
    active: isAdmin ? true : input.active !== false,
    isPjlpService: isAdmin ? false : Boolean(input.isPjlpService ?? defaultIsPjlp),
    permissions: isAdmin
      ? normalizePermissions(DEFAULT_ROLES[0].permissions)
      : normalizePermissions(input.permissions)
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'roles', cleanId),
      { ...payload, updatedAt: serverTimestamp() },
      { merge: true }
    );
    cachedRolesMap[cleanId] = normalizeRoleRecord(payload);
    return payload;
  }

  const list = readLocalRoles();
  const idx = list.findIndex((r) => r.roleId === cleanId);
  const record = { ...payload, updatedAt: new Date().toISOString() };
  if (idx >= 0) {
    list[idx] = record;
  } else {
    list.push(record);
  }
  writeLocalRoles(list);
  setCachedRoles(list);
  return record;
}

export async function toggleRoleActive(roleId, active) {
  const cleanId = String(roleId || '').trim().toLowerCase();
  if (cleanId === 'admin') {
    throw new Error('Role Admin tidak dapat dinonaktifkan.');
  }
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'roles', cleanId), {
      active: Boolean(active),
      updatedAt: serverTimestamp()
    });
    if (cachedRolesMap[cleanId]) cachedRolesMap[cleanId].active = Boolean(active);
    return;
  }
  const list = readLocalRoles();
  const idx = list.findIndex((r) => r.roleId === cleanId);
  if (idx >= 0) {
    list[idx].active = Boolean(active);
    list[idx].updatedAt = new Date().toISOString();
    writeLocalRoles(list);
    setCachedRoles(list);
  }
}

export async function deleteRoleConfig(roleId) {
  const cleanId = String(roleId || '').trim().toLowerCase();
  if (DEFAULT_ROLES.some((d) => d.roleId === cleanId)) {
    throw new Error('Role bawaan sistem tidak dapat dihapus.');
  }
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'roles', cleanId));
    delete cachedRolesMap[cleanId];
    return;
  }
  const list = readLocalRoles().filter((r) => r.roleId !== cleanId);
  writeLocalRoles(list);
  setCachedRoles(list);
}
