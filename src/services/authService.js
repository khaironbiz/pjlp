import {
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword
} from 'firebase/auth';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { AUTH_EMAIL_DOMAIN, auth, db, isFirebaseConfigured } from '../firebase.js';
import { DEFAULT_UNITS } from '../data/defaultUnits.js';
import { getCachedRolesList, roleHasPermission } from './roleService.js';
import { normalizeWhatsAppNumber } from '../utils/format.js';

const LOCAL_USERS_KEY = 'pjlp_local_users_v1';
const LOCAL_SESSION_KEY = 'pjlp_local_session_v1';
const ACTIVE_ROLE_PREFIX = 'pjlp_active_role_';

export const ALL_ROLES = [
  'supervisor',
  'cleaner',
  'asper',
  'pramu_saji',
  'porter',
  'keamanan',
  'karu',
  'manajemen',
  'admin'
];
export const DEFAULT_ADMIN_USERNAME = import.meta.env.DEV ? 'admin' : '';
export const DEFAULT_ADMIN_PASSWORD = import.meta.env.DEV ? 'melayanidenganmulia' : '';

export function normalizeUserRoles(user) {
  const raw = Array.isArray(user?.roles) && user.roles.length > 0
    ? user.roles
    : user?.role
      ? [user.role]
      : ['supervisor'];
  const cleaned = [...new Set(raw.map((r) => String(r || '').trim().toLowerCase()).filter(Boolean))];
  return cleaned.length > 0 ? cleaned : ['supervisor'];
}

export function userHasAnyRole(user, allowedRoles) {
  const roles = normalizeUserRoles(user);
  return allowedRoles.some((r) => roles.includes(r));
}

export function normalizeManagedRoles(user) {
  if (!user || !Array.isArray(user.managedRoles)) return [];
  return [
    ...new Set(
      user.managedRoles
        .map((r) => String(r || '').trim().toLowerCase())
        .filter(Boolean)
    )
  ];
}

export function canManageRole(user, roleId) {
  if (!user || user.active === false) return false;
  const roles = normalizeUserRoles(user);
  if (roles.includes('admin')) return true;
  if (!roles.includes('manajemen')) return false;
  const target = String(roleId || '').trim().toLowerCase();
  if (!target) return false;
  // Strict / fail-closed: jika managedRoles kosong, belum punya akses ke role mana pun
  return normalizeManagedRoles(user).includes(target);
}

export function getManagedRolesMessage(roleLabel) {
  return `Akun Manajemen Anda belum memiliki akses untuk mengelola role ${roleLabel}. Hubungi Admin untuk menambahkan role tersebut pada profil Anda.`;
}

export function isGuestUser(user) {
  if (!user) return false;
  const roles = normalizeUserRoles(user);
  return (
    user.role === 'guest' ||
    (roles.length === 1 && roles[0] === 'guest') ||
    user.approvalStatus === 'pending' ||
    user.approvalStatus === 'rejected'
  );
}

export function getSavedActiveRole(uid, roles) {
  try {
    const saved = sessionStorage.getItem(`${ACTIVE_ROLE_PREFIX}${uid}`);
    if (saved && roles.includes(saved)) return saved;
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
  return roles[0];
}

export function saveActiveRole(uid, role) {
  try {
    sessionStorage.setItem(`${ACTIVE_ROLE_PREFIX}${uid}`, role);
  } catch {
    // Abaikan
  }
}

function getDefaultLocalUsers() {
  if (!import.meta.env.DEV) {
    return [];
  }
  const allUnitIds = DEFAULT_UNITS.map((u) => u.unitId);
  return [
    {
      uid: 'local-admin-1',
      username: DEFAULT_ADMIN_USERNAME,
      password: DEFAULT_ADMIN_PASSWORD,
      displayName: 'Administrator Sistem',
      nip: '198501012010011001',
      role: 'admin',
      units: allUnitIds,
      active: true,
      updatedAt: new Date().toISOString()
    },
    {
      uid: 'local-spv-igd',
      username: 'spv.igd',
      password: 'spv123',
      displayName: 'Ns. Budi Santoso',
      nip: '199001012015011001',
      role: 'supervisor',
      units: ['igd', 'icu'],
      active: true,
      updatedAt: new Date().toISOString()
    },
    {
      uid: 'local-karu-igd',
      username: 'karu.igd',
      password: 'karu123',
      displayName: 'Ns. Siti Rahmawati',
      nip: '198705122012012002',
      role: 'karu',
      units: ['igd', 'icu'],
      active: true,
      updatedAt: new Date().toISOString()
    },
    {
      uid: 'local-manajemen',
      username: 'manajemen',
      password: 'manajemen123',
      displayName: 'dr. Hendra Wijaya, MARS',
      nip: '198003152008011005',
      role: 'manajemen',
      units: allUnitIds,
      active: true,
      updatedAt: new Date().toISOString()
    }
  ];
}

function readLocalUsers() {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    if (!raw) {
      const seeded = getDefaultLocalUsers();
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const seeded = getDefaultLocalUsers();
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    return parsed;
  } catch {
    return getDefaultLocalUsers();
  }
}

function writeLocalUsers(users) {
  localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
}

function sanitizeUserForSession(u) {
  if (!u) return null;
  const { password: _pwd, ...safe } = u;
  const roles = normalizeUserRoles(safe);
  return {
    ...safe,
    roles,
    role: getSavedActiveRole(safe.uid, roles)
  };
}

export function usernameToEmail(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  return `${clean}@${AUTH_EMAIL_DOMAIN}`;
}

export function getAvailableRoleIds(includeInactive = false) {
  return getCachedRolesList()
    .filter((r) => includeInactive || r.active !== false)
    .map((r) => r.roleId);
}

export function isFullAccessRole(role) {
  return roleHasPermission(role, 'allUnits');
}

export function canAccessUnit(user, unitId) {
  if (!user || !user.active) return false;
  if (isFullAccessRole(user.role)) return true;
  return Array.isArray(user.units) && user.units.includes(unitId);
}

export function canCreateReport(user) {
  return Boolean(user && user.active && roleHasPermission(user.role, 'createReport'));
}

export function canAccessSupervisorReport(user) {
  return Boolean(user && user.active && ['supervisor', 'admin'].includes(user.role));
}

export function canViewReportRecap(user) {
  if (!user || !user.active) return false;
  return (
    canAccessSupervisorReport(user) ||
    isFullAccessRole(user.role) ||
    roleHasPermission(user.role, 'lockReport') ||
    roleHasPermission(user.role, 'viewAllSupervisors')
  );
}

export function canEditReport(user, report) {
  if (!user || !user.active || !report) return false;
  if (user.role === 'admin') return true;
  if (roleHasPermission(user.role, 'editAnyReport')) {
    return canAccessUnit(user, report.unitId);
  }
  if (roleHasPermission(user.role, 'editOwnReport')) {
    return (
      canAccessUnit(user, report.unitId) &&
      report.supervisor?.uid === user.uid &&
      !report.validation?.locked
    );
  }
  return false;
}

export function canLockReport(user, report) {
  if (!user || !user.active || !report) return false;
  if (!roleHasPermission(user.role, 'lockReport')) return false;
  if (isFullAccessRole(user.role)) return true;
  return canAccessUnit(user, report.unitId);
}

export function canBulkLockReports(user) {
  return Boolean(user && user.active && roleHasPermission(user.role, 'lockReport'));
}

export function canDeleteReport(user) {
  return Boolean(user && user.active && roleHasPermission(user.role, 'deleteReport'));
}

export function canManageRoster(user, roleId = null) {
  if (!user || !user.active) return false;
  if (roleHasPermission(user.role, 'manageRoster')) return true;
  if (userHasAnyRole(user, ['manajemen'])) {
    if (roleId) return canManageRole(user, roleId);
    return normalizeManagedRoles(user).length > 0;
  }
  return false;
}

export function canViewAllSupervisors(user) {
  return Boolean(user && user.active && roleHasPermission(user.role, 'viewAllSupervisors'));
}

export function canAccessAdminPanel(user) {
  return Boolean(user && user.active && roleHasPermission(user.role, 'accessAdminPanel'));
}

const localListeners = new Set();
let registrationInProgress = false;

export function setRegistrationInProgress(flag) {
  registrationInProgress = Boolean(flag);
}

function notifyLocalListeners(user) {
  for (const cb of localListeners) {
    cb(user);
  }
}

export function notifyLocalSession(user) {
  const safeUser = user ? sanitizeUserForSession(user) : null;
  if (safeUser) {
    localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safeUser));
  } else {
    localStorage.removeItem(LOCAL_SESSION_KEY);
  }
  notifyLocalListeners(safeUser);
  return safeUser;
}

export async function refreshCurrentUserProfile(currentUser) {
  if (!currentUser?.uid) return null;
  if (isFirebaseConfigured && auth?.currentUser && db) {
    const res = await resolveOrClaimUserProfile(auth.currentUser);
    if (res.status === 'ok') return res.user;
    return null;
  }
  const users = readLocalUsers();
  const fresh = users.find((u) => u.uid === currentUser.uid && u.active !== false);
  if (!fresh) return null;
  const safe = sanitizeUserForSession(fresh);
  localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safe));
  return safe;
}

async function resolveOrClaimUserProfile(fbUser) {
  const userRef = doc(db, 'users', fbUser.uid);
  const snap = await getDoc(userRef);

  if (snap.exists()) {
    const profile = snap.data();
    const isActive = profile.active !== false && profile.active !== 'false';
    if (!isActive) {
      return { status: 'inactive' };
    }
    const roles = normalizeUserRoles(profile);
    return {
      status: 'ok',
      user: {
        uid: fbUser.uid,
        email: profile.email || fbUser.email || '',
        ...profile,
        roles,
        managedRoles: roles.includes('manajemen') ? normalizeManagedRoles(profile) : [],
        isShiftWorker: profile.isShiftWorker !== false,
        role: getSavedActiveRole(fbUser.uid, roles),
        active: true
      }
    };
  }

  // Cek apakah email sudah didaftarkan oleh Admin di user_invites/{email}
  const emailLower = String(fbUser.email || '').trim().toLowerCase();
  if (emailLower) {
    try {
      const inviteRef = doc(db, 'user_invites', emailLower);
      const inviteSnap = await getDoc(inviteRef);
      if (inviteSnap.exists()) {
        const invite = inviteSnap.data();
        const isActive = invite.active !== false && invite.active !== 'false';
        if (!isActive) {
          return { status: 'inactive' };
        }
        const roles = normalizeUserRoles(invite);
        const managedRoles = roles.includes('manajemen') ? normalizeManagedRoles(invite) : [];
        const newProfile = {
          username: invite.username || emailLower.split('@')[0],
          email: emailLower,
          displayName: invite.displayName || fbUser.displayName || emailLower,
          nip: invite.nip || '',
          ...(invite.birthDate ? { birthDate: invite.birthDate } : {}),
          ...(invite.whatsapp ? { whatsapp: invite.whatsapp } : {}),
          role: roles[0],
          roles,
          ...(managedRoles.length > 0 ? { managedRoles } : {}),
          units: Array.isArray(invite.units) ? invite.units : [],
          active: true,
          updatedAt: serverTimestamp()
        };
        await setDoc(userRef, newProfile);
        return {
          status: 'ok',
          user: {
            uid: fbUser.uid,
            ...newProfile,
            role: getSavedActiveRole(fbUser.uid, roles)
          }
        };
      }
    } catch (err) {
      console.error('Gagal memeriksa undangan email:', err);
    }
  }

  return { status: 'missing', uid: fbUser.uid, email: fbUser.email || '' };
}

export function subscribeAuth(callback) {
  if (isFirebaseConfigured && auth && db) {
    return onAuthStateChanged(auth, async (fbUser) => {
      if (registrationInProgress) {
        return;
      }
      if (!fbUser) {
        callback(null);
        return;
      }
      try {
        const res = await resolveOrClaimUserProfile(fbUser);
        if (res.status !== 'ok') {
          await signOut(auth);
          callback(null);
          return;
        }
        callback(res.user);
      } catch (err) {
        console.error('Gagal membaca profil pengguna:', err);
        callback(null);
      }
    });
  }

  // Local mode
  localListeners.add(callback);
  try {
    const raw = localStorage.getItem(LOCAL_SESSION_KEY);
    if (raw) {
      const session = JSON.parse(raw);
      const users = readLocalUsers();
      const fresh = users.find((u) => u.uid === session.uid && u.active);
      callback(fresh ? sanitizeUserForSession(fresh) : null);
    } else {
      callback(null);
    }
  } catch {
    callback(null);
  }
  return () => localListeners.delete(callback);
}

function translateFirebaseAuthError(code) {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Username atau password salah. Silakan periksa kembali.';
    case 'auth/too-many-requests':
      return 'Terlalu banyak percobaan login. Silakan tunggu beberapa menit lalu coba lagi.';
    case 'auth/network-request-failed':
      return 'Koneksi internet bermasalah. Periksa jaringan Anda.';
    case 'auth/user-disabled':
      return 'Akun ini telah dinonaktifkan oleh Admin.';
    case 'auth/popup-closed-by-user':
      return 'Jendela login Google ditutup sebelum selesai.';
    case 'auth/popup-blocked':
      return 'Popup login Google diblokir browser. Izinkan popup lalu coba lagi.';
    case 'auth/cancelled-popup-request':
      return 'Permintaan popup login Google dibatalkan karena ada jendela login lain yang masih terbuka.';
    case 'auth/operation-not-allowed':
      return 'Login dengan Google belum diaktifkan. Hubungi Administrator.';
    case 'auth/unauthorized-domain':
      return `Domain "${typeof window !== 'undefined' ? window.location.hostname : 'ini'}" belum diizinkan untuk login. Hubungi Administrator.`;
    case 'auth/firebase-app-check-token-is-invalid':
      return 'Verifikasi keamanan sistem gagal. Silakan muat ulang halaman atau hubungi Administrator.';
    default:
      return import.meta.env.DEV && code
        ? `Gagal login (${code}). Pastikan akun, domain, dan kredensial Anda benar.`
        : 'Gagal login. Pastikan akun dan kredensial Anda benar.';
  }
}

export async function loginWithUsername(username, password) {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (!cleanUser || !cleanPass) {
    throw new Error('Username dan password wajib diisi.');
  }

  if (isFirebaseConfigured && auth && db) {
    try {
      const email = usernameToEmail(cleanUser);
      const cred = await signInWithEmailAndPassword(auth, email, cleanPass);
      const res = await resolveOrClaimUserProfile(cred.user);
      if (res.status === 'missing') {
        await signOut(auth);
        throw new Error(
          `Login Auth berhasil, tetapi profil pengguna belum terdaftar. Minta Admin menambahkan email ${cred.user.email} di menu Kelola User.`
        );
      }
      if (res.status === 'inactive') {
        await signOut(auth);
        throw new Error('Akun Anda sedang nonaktif (active: false). Hubungi Admin.');
      }
      return res.user;
    } catch (err) {
      if (err?.code?.startsWith('auth/')) {
        throw new Error(translateFirebaseAuthError(err.code));
      }
      throw err;
    }
  }

  // Local mode
  const users = readLocalUsers();
  const matched = users.find(
    (u) =>
      (String(u.username || '').toLowerCase() === cleanUser ||
        String(u.email || '').toLowerCase() === cleanUser) &&
      u.password === cleanPass
  );
  if (!matched) {
    throw new Error('Username atau password salah. Silakan periksa kembali.');
  }
  if (!matched.active) {
    throw new Error('Akun ini dinonaktifkan oleh Admin.');
  }
  const safeUser = sanitizeUserForSession(matched);
  localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safeUser));
  notifyLocalListeners(safeUser);
  return safeUser;
}

export async function loginWithGoogle() {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error('Login dengan Google hanya tersedia pada mode online.');
  }
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(auth, provider);
    const res = await resolveOrClaimUserProfile(cred.user);
    if (res.status === 'missing') {
      const email = cred.user.email || '';
      await signOut(auth);
      throw new Error(
        `Email Google (${email}) belum terdaftar di sistem. Minta Admin menambahkan email ini melalui menu Kelola Ruangan & User.`
      );
    }
    if (res.status === 'inactive') {
      await signOut(auth);
      throw new Error('Akun Anda sedang nonaktif (active: false). Hubungi Admin.');
    }
    return res.user;
  } catch (err) {
    if (import.meta.env.DEV) {
      console.error('[Google Login Error]', err?.code, err?.message, err);
    }
    if (err?.code?.startsWith('auth/')) {
      throw new Error(translateFirebaseAuthError(err.code));
    }
    throw err;
  }
}

export async function logout() {
  if (isFirebaseConfigured && auth) {
    await signOut(auth);
    return;
  }
  localStorage.removeItem(LOCAL_SESSION_KEY);
  notifyLocalListeners(null);
}

export async function changeCurrentPassword(newPassword, currentUser) {
  if (!newPassword || newPassword.length < 8) {
    throw new Error('Password baru minimal 8 karakter.');
  }
  if (isFirebaseConfigured && auth?.currentUser) {
    try {
      await updatePassword(auth.currentUser, newPassword);
      return;
    } catch (err) {
      if (err?.code === 'auth/requires-recent-login') {
        throw new Error('Demi keamanan, silakan keluar (logout) lalu login ulang sebelum mengganti password.');
      }
      if (err?.code === 'auth/weak-password') {
        throw new Error('Password terlalu lemah. Gunakan minimal 8 karakter dengan kombinasi huruf dan angka.');
      }
      throw err;
    }
  }
  const users = readLocalUsers();
  const idx = users.findIndex((u) => u.uid === currentUser?.uid);
  if (idx === -1) throw new Error('Pengguna tidak ditemukan.');
  users[idx].password = newPassword;
  users[idx].updatedAt = new Date().toISOString();
  writeLocalUsers(users);
}

const USERS_CACHE_TTL_MS = 2 * 60 * 1000; // 2 menit (cache penuh admin)
export const USERS_DIRECTORY_DOC_ID = 'users_directory';
export const USERS_DIR_CACHE_KEY = 'pjlp_users_directory_cache_v1';
const USERS_DIR_CACHE_TTL_MS = 10 * 60 * 1000; // 10 menit (direktori ringan)

let cachedAllUsers = null;
let cachedAllUsersAt = 0;
let cachedActiveUsers = null;
let cachedActiveUsersAt = 0;

export function buildDirectoryEntry(u) {
  if (!u || !u.uid) return null;
  const roles = normalizeUserRoles(u);
  const managedRoles = roles.includes('manajemen') ? normalizeManagedRoles(u) : [];
  return {
    uid: String(u.uid),
    displayName: String(u.displayName || '').trim(),
    username: String(u.username || '').trim(),
    role: roles[0],
    roles,
    ...(managedRoles.length > 0 ? { managedRoles } : {}),
    isShiftWorker: u.isShiftWorker !== false && u.isShiftWorker !== 'false',
    units: Array.isArray(u.units) ? u.units.filter(Boolean).map(String) : [],
    active: u.active !== false && u.active !== 'false'
  };
}

export function normalizeDirectoryItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawItems) {
    if (!item || item.isInvite) continue;
    if (item.active === false || item.active === 'false') continue;
    if (isGuestUser(item)) continue;
    const entry = buildDirectoryEntry(item);
    if (!entry || seen.has(entry.uid)) continue;
    seen.add(entry.uid);
    out.push(entry);
  }
  return out.sort((a, b) =>
    String(a.displayName || a.username || '').localeCompare(
      String(b.displayName || b.username || ''),
      'id'
    )
  );
}

function readDirectoryCache() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(USERS_DIR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    if (Date.now() - Number(parsed.cachedAt || 0) > USERS_DIR_CACHE_TTL_MS) return null;
    return parsed.items;
  } catch {
    return null;
  }
}

function writeDirectoryCache(items) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      USERS_DIR_CACHE_KEY,
      JSON.stringify({ cachedAt: Date.now(), items })
    );
  } catch {
    // Abaikan bila storage penuh / tidak tersedia
  }
}

function clearDirectoryCache() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(USERS_DIR_CACHE_KEY);
  } catch {
    // Abaikan
  }
}

export function invalidateUsersCache() {
  cachedAllUsers = null;
  cachedAllUsersAt = 0;
  cachedActiveUsers = null;
  cachedActiveUsersAt = 0;
  clearDirectoryCache();
}

function filterActiveUsersFromList(list) {
  return normalizeDirectoryItems(list);
}

export async function rebuildUsersDirectory() {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(collection(db, 'users'));
    const rawList = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
    const items = normalizeDirectoryItems(rawList);
    await setDoc(doc(db, 'app_settings', USERS_DIRECTORY_DOC_ID), {
      version: 1,
      count: items.length,
      items,
      updatedAt: new Date().toISOString(),
      serverUpdatedAt: serverTimestamp()
    });
    cachedActiveUsers = items;
    cachedActiveUsersAt = Date.now();
    writeDirectoryCache(items);
    return { count: items.length, items };
  }

  const localItems = normalizeDirectoryItems(readLocalUsers().map(sanitizeUserForSession));
  cachedActiveUsers = localItems;
  cachedActiveUsersAt = Date.now();
  writeDirectoryCache(localItems);
  return { count: localItems.length, items: localItems };
}

export async function listActiveUsers({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh) {
    if (cachedActiveUsers && now - cachedActiveUsersAt < USERS_DIR_CACHE_TTL_MS) {
      return cachedActiveUsers;
    }
    if (cachedAllUsers && now - cachedAllUsersAt < USERS_CACHE_TTL_MS) {
      cachedActiveUsers = filterActiveUsersFromList(cachedAllUsers);
      cachedActiveUsersAt = now;
      return cachedActiveUsers;
    }
    const stored = readDirectoryCache();
    if (stored) {
      cachedActiveUsers = stored;
      cachedActiveUsersAt = now;
      return stored;
    }
  }
  if (isFirebaseConfigured && db) {
    // 1 read: gunakan dokumen ringkasan direktori pegawai bila tersedia
    try {
      const dirSnap = await getDoc(doc(db, 'app_settings', USERS_DIRECTORY_DOC_ID));
      if (dirSnap.exists() && Array.isArray(dirSnap.data()?.items)) {
        const items = normalizeDirectoryItems(dirSnap.data().items);
        cachedActiveUsers = items;
        cachedActiveUsersAt = now;
        writeDirectoryCache(items);
        return items;
      }
    } catch {
      // Lanjutkan ke fallback koleksi users bila pembacaan direktori gagal
    }

    // Fallback aman bila dokumen app_settings/users_directory belum dibangun Admin
    const snap = await getDocs(collection(db, 'users'));
    const list = normalizeDirectoryItems(
      snap.docs.map((d) => ({ uid: d.id, ...d.data() }))
    );
    cachedActiveUsers = list;
    cachedActiveUsersAt = now;
    return list;
  }
  const localList = normalizeDirectoryItems(readLocalUsers().map(sanitizeUserForSession));
  cachedActiveUsers = localList;
  cachedActiveUsersAt = now;
  writeDirectoryCache(localList);
  return localList;
}

export async function listUsers({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedAllUsers && now - cachedAllUsersAt < USERS_CACHE_TTL_MS) {
    return cachedAllUsers;
  }
  if (isFirebaseConfigured && db) {
    const [usersSnap, invitesSnap] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'user_invites'))
    ]);
    const activeUsers = usersSnap.docs.map((d) => {
      const data = d.data();
      const roles = normalizeUserRoles(data);
      return {
        uid: d.id,
        isInvite: false,
        ...data,
        roles,
        role: roles[0]
      };
    });
    const existingEmails = new Set(
      activeUsers.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)
    );
    const pendingInvites = invitesSnap.docs
      .map((d) => {
        const data = d.data();
        const roles = normalizeUserRoles(data);
        return {
          uid: `invite:${d.id}`,
          inviteId: d.id,
          email: d.id,
          isInvite: true,
          ...data,
          roles,
          role: roles[0]
        };
      })
      .filter((inv) => !existingEmails.has(String(inv.email || '').trim().toLowerCase()));

    const combined = [...activeUsers, ...pendingInvites];
    cachedAllUsers = combined;
    cachedAllUsersAt = now;
    cachedActiveUsers = filterActiveUsersFromList(combined);
    cachedActiveUsersAt = now;
    return combined;
  }
  const localCombined = readLocalUsers().map(sanitizeUserForSession);
  cachedAllUsers = localCombined;
  cachedAllUsersAt = now;
  cachedActiveUsers = filterActiveUsersFromList(localCombined);
  cachedActiveUsersAt = now;
  return localCombined;
}

export async function saveUserProfile(userPayload, { skipDirectorySync = false } = {}) {
  const cleanEmail = String(userPayload.email || '').trim().toLowerCase();
  const cleanNip = String(userPayload.nip || '').trim();
  const cleanBirthDate = String(userPayload.birthDate || '').trim();
  const cleanWhatsapp = normalizeWhatsAppNumber(userPayload.whatsapp);
  const cleanUsername =
    String(userPayload.username || '').trim().toLowerCase() ||
    (cleanEmail ? cleanEmail.split('@')[0] : '');
  const roles = normalizeUserRoles({ roles: userPayload.roles, role: userPayload.role });
  const managedRoles = roles.includes('manajemen')
    ? normalizeManagedRoles({ managedRoles: userPayload.managedRoles })
    : [];

  if (!cleanUsername && !cleanEmail) throw new Error('Email atau Username wajib diisi.');
  if (!userPayload.displayName?.trim()) throw new Error('Nama lengkap wajib diisi.');
  if (!roles.length) throw new Error('Pilih minimal satu role untuk pengguna.');

  // Validasi anti-duplikat Email & NIP di seluruh pengguna
  const allExisting = await listUsers();
  const currentUid = userPayload.uid || '';
  const currentEmailLower = String(userPayload.originalEmail || '').trim().toLowerCase();

  const isSameRecord = (u) => {
    if (currentUid && u.uid === currentUid) return true;
    if (currentEmailLower && String(u.email || '').trim().toLowerCase() === currentEmailLower) return true;
    return false;
  };

  if (cleanEmail) {
    const dupEmail = allExisting.find(
      (u) => !isSameRecord(u) && String(u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (dupEmail) {
      throw new Error(
        `Email "${cleanEmail}" sudah terdaftar atas nama ${dupEmail.displayName || dupEmail.username}. Email tidak boleh duplikat.`
      );
    }
  }

  if (cleanNip) {
    const dupNip = allExisting.find(
      (u) => !isSameRecord(u) && String(u.nip || '').trim() === cleanNip
    );
    if (dupNip) {
      throw new Error(
        `NIP "${cleanNip}" sudah terdaftar atas nama ${dupNip.displayName || dupNip.username}. NIP tidak boleh duplikat.`
      );
    }
  }

  if (isFirebaseConfigured && db) {
    const data = {
      username: cleanUsername,
      email: cleanEmail,
      displayName: userPayload.displayName.trim(),
      nip: cleanNip,
      ...(userPayload.birthDate !== undefined ? { birthDate: cleanBirthDate } : {}),
      ...(userPayload.whatsapp !== undefined ? { whatsapp: cleanWhatsapp } : {}),
      role: roles[0],
      roles,
      managedRoles,
      ...(userPayload.isShiftWorker !== undefined ? { isShiftWorker: userPayload.isShiftWorker !== false } : {}),
      units: Array.isArray(userPayload.units) ? userPayload.units : [],
      active: userPayload.active !== false,
      updatedAt: serverTimestamp()
    };

    const isEditingRealUser =
      Boolean(userPayload.uid) && !String(userPayload.uid).startsWith('invite:');

    if (isEditingRealUser) {
      await setDoc(doc(db, 'users', userPayload.uid), data, { merge: true });
      if (cleanEmail) {
        await setDoc(doc(db, 'user_invites', cleanEmail), data, { merge: true });
      }
      if (currentEmailLower && currentEmailLower !== cleanEmail) {
        try {
          await deleteDoc(doc(db, 'user_invites', currentEmailLower));
        } catch {
          // Abaikan
        }
      }
      invalidateUsersCache();
      if (!skipDirectorySync) {
        rebuildUsersDirectory().catch(() => {});
      }
      return { uid: userPayload.uid, ...data };
    }

    // User baru / edit undangan: simpan berdasarkan Email Google di user_invites/{email}
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Masukkan Email Google yang valid (contoh: nama@gmail.com) agar user dapat langsung login dengan Google.');
    }
    await setDoc(doc(db, 'user_invites', cleanEmail), data, { merge: true });
    if (currentEmailLower && currentEmailLower !== cleanEmail) {
      try {
        await deleteDoc(doc(db, 'user_invites', currentEmailLower));
      } catch {
        // Abaikan
      }
    }
    invalidateUsersCache();
    return { uid: `invite:${cleanEmail}`, inviteId: cleanEmail, isInvite: true, ...data };
  }

  const users = readLocalUsers();
  const existingIdx = users.findIndex(
    (u) => u.uid === userPayload.uid || u.username.toLowerCase() === cleanUsername
  );

  if (existingIdx >= 0) {
    users[existingIdx] = {
      ...users[existingIdx],
      username: cleanUsername,
      email: cleanEmail,
      displayName: userPayload.displayName.trim(),
      nip: cleanNip,
      ...(userPayload.birthDate !== undefined ? { birthDate: cleanBirthDate } : {}),
      ...(userPayload.whatsapp !== undefined ? { whatsapp: cleanWhatsapp } : {}),
      role: roles[0],
      roles,
      managedRoles,
      ...(userPayload.isShiftWorker !== undefined ? { isShiftWorker: userPayload.isShiftWorker !== false } : {}),
      units: Array.isArray(userPayload.units) ? userPayload.units : [],
      active: userPayload.active !== false,
      ...(userPayload.password ? { password: userPayload.password } : {}),
      updatedAt: new Date().toISOString()
    };
    writeLocalUsers(users);
    invalidateUsersCache();
    return sanitizeUserForSession(users[existingIdx]);
  }

  if (!userPayload.password || userPayload.password.length < 6) {
    throw new Error('Password awal wajib diisi minimal 6 karakter untuk akun baru.');
  }
  const newUser = {
    uid: `local-${Date.now()}`,
    username: cleanUsername,
    email: cleanEmail,
    password: userPayload.password,
    displayName: userPayload.displayName.trim(),
    nip: cleanNip,
    birthDate: cleanBirthDate,
    whatsapp: cleanWhatsapp,
    role: roles[0],
    roles,
    managedRoles,
    isShiftWorker: userPayload.isShiftWorker !== false,
    units: Array.isArray(userPayload.units) ? userPayload.units : [],
    active: userPayload.active !== false,
    updatedAt: new Date().toISOString()
  };
  users.push(newUser);
  writeLocalUsers(users);
  invalidateUsersCache();
  return sanitizeUserForSession(newUser);
}

export async function deleteUserProfile(targetUser, currentUser) {
  if (!targetUser) return;
  if (targetUser.uid === currentUser?.uid) {
    throw new Error('Tidak dapat menghapus akun yang sedang Anda gunakan.');
  }

  if (isFirebaseConfigured && db) {
    const emailLower = String(targetUser.email || targetUser.inviteId || '').trim().toLowerCase();
    if (targetUser.isInvite && emailLower) {
      await deleteDoc(doc(db, 'user_invites', emailLower));
      invalidateUsersCache();
      return;
    }
    if (targetUser.uid && !String(targetUser.uid).startsWith('invite:')) {
      await deleteDoc(doc(db, 'users', targetUser.uid));
    }
    if (emailLower) {
      try {
        await deleteDoc(doc(db, 'user_invites', emailLower));
      } catch {
        // Abaikan jika tidak ada dokumen invite
      }
    }
    invalidateUsersCache();
    rebuildUsersDirectory().catch(() => {});
    return;
  }

  const users = readLocalUsers().filter((u) => u.uid !== targetUser.uid);
  writeLocalUsers(users);
  invalidateUsersCache();
}

export async function sendUserPasswordReset(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Email pengguna tidak valid.');
  }
  if (isFirebaseConfigured && auth) {
    await sendPasswordResetEmail(auth, cleanEmail);
    return { mode: 'firebase', email: cleanEmail };
  }
  return { mode: 'local', email: cleanEmail };
}
