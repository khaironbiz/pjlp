import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updatePassword
} from 'firebase/auth';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import { AUTH_EMAIL_DOMAIN, auth, db, isFirebaseConfigured } from '../firebase.js';
import { DEFAULT_UNITS } from '../data/defaultUnits.js';

const LOCAL_USERS_KEY = 'pjlp_local_users_v1';
const LOCAL_SESSION_KEY = 'pjlp_local_session_v1';

export const DEFAULT_ADMIN_USERNAME = 'admin';
export const DEFAULT_ADMIN_PASSWORD = 'melayanidenganmulia';

function getDefaultLocalUsers() {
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
  return safe;
}

export function usernameToEmail(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  return `${clean}@${AUTH_EMAIL_DOMAIN}`;
}

export function isFullAccessRole(role) {
  return role === 'admin' || role === 'manajemen';
}

export function canAccessUnit(user, unitId) {
  if (!user || !user.active) return false;
  if (isFullAccessRole(user.role)) return true;
  return Array.isArray(user.units) && user.units.includes(unitId);
}

export function canCreateReport(user) {
  return Boolean(user && user.active && ['supervisor', 'karu', 'admin'].includes(user.role));
}

export function canEditReport(user, report) {
  if (!user || !user.active || !report) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'karu') return canAccessUnit(user, report.unitId);
  if (user.role === 'supervisor') {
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
  if (user.role === 'admin') return true;
  if (user.role === 'karu') return canAccessUnit(user, report.unitId);
  return false;
}

export function canDeleteReport(user) {
  return Boolean(user && user.active && user.role === 'admin');
}

const localListeners = new Set();

function notifyLocalListeners(user) {
  for (const cb of localListeners) {
    cb(user);
  }
}

export function subscribeAuth(callback) {
  if (isFirebaseConfigured && auth && db) {
    return onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        callback(null);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'users', fbUser.uid));
        if (!snap.exists()) {
          await signOut(auth);
          callback(null);
          return;
        }
        const profile = snap.data();
        const isActive = profile.active !== false && profile.active !== 'false';
        if (!isActive) {
          await signOut(auth);
          callback(null);
          return;
        }
        callback({
          uid: fbUser.uid,
          email: fbUser.email,
          ...profile,
          role: String(profile.role || 'supervisor').trim().toLowerCase(),
          active: true
        });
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
    default:
      return 'Gagal login. Pastikan username dan password benar.';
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
      const snap = await getDoc(doc(db, 'users', cred.user.uid));
      if (!snap.exists()) {
        const missingUid = cred.user.uid;
        await signOut(auth);
        throw new Error(
          `Login Auth berhasil, tetapi profil pengguna belum ada di Firestore (/users/${missingUid}). Buat dokumen di koleksi "users" dengan Document ID: ${missingUid}`
        );
      }
      const profile = snap.data();
      const isActive = profile.active !== false && profile.active !== 'false';
      if (!isActive) {
        await signOut(auth);
        throw new Error('Akun Anda sedang nonaktif (active: false). Hubungi Admin.');
      }
      return {
        uid: cred.user.uid,
        email: cred.user.email,
        ...profile,
        role: String(profile.role || 'supervisor').trim().toLowerCase(),
        active: true
      };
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
    (u) => u.username.toLowerCase() === cleanUser && u.password === cleanPass
  );
  if (!matched) {
    throw new Error('Username atau password salah. Default admin: admin / melayanidenganmulia');
  }
  if (!matched.active) {
    throw new Error('Akun ini dinonaktifkan oleh Admin.');
  }
  const safeUser = sanitizeUserForSession(matched);
  localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safeUser));
  notifyLocalListeners(safeUser);
  return safeUser;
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
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Password baru minimal 6 karakter.');
  }
  if (isFirebaseConfigured && auth?.currentUser) {
    await updatePassword(auth.currentUser, newPassword);
    return;
  }
  const users = readLocalUsers();
  const idx = users.findIndex((u) => u.uid === currentUser?.uid);
  if (idx === -1) throw new Error('Pengguna tidak ditemukan.');
  users[idx].password = newPassword;
  users[idx].updatedAt = new Date().toISOString();
  writeLocalUsers(users);
}

export async function listUsers() {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  }
  return readLocalUsers().map(sanitizeUserForSession);
}

export async function saveUserProfile(userPayload) {
  const cleanUsername = String(userPayload.username || '').trim().toLowerCase();
  if (!cleanUsername) throw new Error('Username wajib diisi.');
  if (!userPayload.displayName?.trim()) throw new Error('Nama lengkap wajib diisi.');

  if (isFirebaseConfigured && db) {
    const uid = userPayload.uid || cleanUsername;
    const data = {
      username: cleanUsername,
      displayName: userPayload.displayName.trim(),
      nip: String(userPayload.nip || '').trim(),
      role: userPayload.role || 'supervisor',
      units: Array.isArray(userPayload.units) ? userPayload.units : [],
      active: userPayload.active !== false,
      updatedAt: serverTimestamp()
    };
    await setDoc(doc(db, 'users', uid), data, { merge: true });
    return { uid, ...data };
  }

  const users = readLocalUsers();
  const existingIdx = users.findIndex(
    (u) => u.uid === userPayload.uid || u.username.toLowerCase() === cleanUsername
  );

  if (existingIdx >= 0) {
    users[existingIdx] = {
      ...users[existingIdx],
      username: cleanUsername,
      displayName: userPayload.displayName.trim(),
      nip: String(userPayload.nip || '').trim(),
      role: userPayload.role || 'supervisor',
      units: Array.isArray(userPayload.units) ? userPayload.units : [],
      active: userPayload.active !== false,
      ...(userPayload.password ? { password: userPayload.password } : {}),
      updatedAt: new Date().toISOString()
    };
    writeLocalUsers(users);
    return sanitizeUserForSession(users[existingIdx]);
  }

  if (!userPayload.password || userPayload.password.length < 6) {
    throw new Error('Password awal wajib diisi minimal 6 karakter untuk akun baru.');
  }
  const newUser = {
    uid: `local-${Date.now()}`,
    username: cleanUsername,
    password: userPayload.password,
    displayName: userPayload.displayName.trim(),
    nip: String(userPayload.nip || '').trim(),
    role: userPayload.role || 'supervisor',
    units: Array.isArray(userPayload.units) ? userPayload.units : [],
    active: userPayload.active !== false,
    updatedAt: new Date().toISOString()
  };
  users.push(newUser);
  writeLocalUsers(users);
  return sanitizeUserForSession(newUser);
}
