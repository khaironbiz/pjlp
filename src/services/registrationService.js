import { createUserWithEmailAndPassword, deleteUser, signOut } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../firebase.js';
import { invalidateUsersCache, setRegistrationInProgress } from './authService.js';
import { getCachedRolesList, getRoleConfig } from './roleService.js';
import { normalizeWhatsAppNumber } from '../utils/format.js';

const LOCAL_TOKENS_KEY = 'pjlp_local_reg_tokens_v1';
const LOCAL_USERS_KEY = 'pjlp_local_users_v1';
const LOCAL_SESSION_KEY = 'pjlp_local_session_v1';

function readLocalTokens() {
  try {
    const raw = localStorage.getItem(LOCAL_TOKENS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalTokens(tokens) {
  localStorage.setItem(LOCAL_TOKENS_KEY, JSON.stringify(tokens));
}

function readLocalUsersRaw() {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalUsersRaw(users) {
  localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
}

export function generateRandomTokenCode(prefix = 'REG') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < bytes.length; i += 1) {
    code += chars[bytes[i] % chars.length];
  }
  return `${prefix}-${code.slice(0, 4)}-${code.slice(4)}`;
}

export function buildRegistrationUrl(tokenCode) {
  const clean = String(tokenCode || '').trim();
  if (!clean || typeof window === 'undefined') return '';
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?register=${encodeURIComponent(clean)}`;
}

export function getRoleDisplayName(roleId, rolesList = []) {
  const cleanId = String(roleId || '').trim().toLowerCase();
  if (!cleanId) return '-';
  const fromList = (rolesList || []).find((r) => r.roleId === cleanId);
  if (fromList?.name) return fromList.name;
  const cached = getRoleConfig(cleanId);
  if (cached?.name) return cached.name;
  return cleanId.replace(/_/g, ' ').toUpperCase();
}

export function toMillis(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  if (val instanceof Date) return val.getTime();
  return 0;
}

export function getTokenStatus(token, nowMs = Date.now()) {
  if (!token) return { code: 'invalid', label: 'Tidak Valid', valid: false };
  if (token.active === false) {
    return { code: 'inactive', label: 'Nonaktif', valid: false };
  }
  const expMs = toMillis(token.expiresAt);
  if (expMs > 0 && nowMs > expMs) {
    return { code: 'expired', label: 'Expired', valid: false };
  }
  const quota = Math.max(0, Number(token.quota) || 0);
  const used = Math.max(0, Number(token.usedCount) || 0);
  if (quota > 0 && used >= quota) {
    return { code: 'full', label: 'Kuota Penuh', valid: false };
  }
  return { code: 'active', label: 'Aktif', valid: true };
}

export function formatElapsedDaysHours(registeredAt, nowMs = Date.now()) {
  const startMs = toMillis(registeredAt);
  if (!startMs) {
    return {
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      label: '0 hari 0 jam',
      detailLabel: '0 menit 0 detik'
    };
  }
  const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return {
    days,
    hours,
    minutes,
    seconds,
    label: `${days} hari ${hours} jam`,
    detailLabel: `${minutes} menit ${seconds} detik`
  };
}

export function formatDateTimeID(val) {
  const ms = toMillis(val);
  if (!ms) return '-';
  const dt = new Date(ms);
  return dt.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export async function listRegistrationTokens() {
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, 'registration_tokens'), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ token: d.id, ...d.data() }));
  }
  return readLocalTokens().sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
}

export async function getRegistrationToken(tokenCode) {
  const clean = String(tokenCode || '').trim().toUpperCase();
  if (!clean) return null;

  if (isFirebaseConfigured && db) {
    const snap = await getDoc(doc(db, 'registration_tokens', clean));
    if (!snap.exists()) return null;
    return { token: snap.id, ...snap.data() };
  }

  const list = readLocalTokens();
  return list.find((t) => String(t.token || '').toUpperCase() === clean) || null;
}

export async function createRegistrationToken(
  { roleId, roleName, quota, expiresAt, note = '' },
  currentUser
) {
  const cleanRoleId = String(roleId || '').trim().toLowerCase();
  if (!cleanRoleId || cleanRoleId === 'guest') {
    throw new Error('Pilih role tujuan yang valid.');
  }
  const numQuota = parseInt(quota, 10);
  if (!Number.isFinite(numQuota) || numQuota < 1) {
    throw new Error('Kuota pendaftar minimal 1 orang.');
  }
  const expMs = toMillis(expiresAt);
  if (!expMs || expMs <= Date.now()) {
    throw new Error('Waktu expired harus lebih besar dari waktu saat ini.');
  }

  const tokenCode = generateRandomTokenCode('REG');
  const resolvedRoleName = roleName || getRoleDisplayName(cleanRoleId, getCachedRolesList());
  const nowIso = new Date().toISOString();
  const payload = {
    token: tokenCode,
    roleId: cleanRoleId,
    roleName: resolvedRoleName,
    quota: numQuota,
    usedCount: 0,
    expiresAt: new Date(expMs).toISOString(),
    note: String(note || '').trim(),
    active: true,
    registrationUrl: buildRegistrationUrl(tokenCode),
    createdByUid: currentUser?.uid || '',
    createdByName: currentUser?.displayName || currentUser?.username || 'Admin',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(doc(db, 'registration_tokens', tokenCode), {
      ...payload,
      expiresAtTimestamp: Timestamp.fromMillis(expMs),
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp()
    });
    return payload;
  }

  const list = readLocalTokens();
  list.unshift(payload);
  writeLocalTokens(list);
  return payload;
}

export async function toggleRegistrationTokenActive(tokenCode, active) {
  const clean = String(tokenCode || '').trim().toUpperCase();
  if (!clean) return;
  const nowIso = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'registration_tokens', clean), {
      active: Boolean(active),
      updatedAt: nowIso,
      serverUpdatedAt: serverTimestamp()
    });
    return;
  }

  const list = readLocalTokens();
  const idx = list.findIndex((t) => String(t.token || '').toUpperCase() === clean);
  if (idx >= 0) {
    list[idx].active = Boolean(active);
    list[idx].updatedAt = nowIso;
    writeLocalTokens(list);
  }
}

export async function deleteRegistrationToken(tokenCode) {
  const clean = String(tokenCode || '').trim().toUpperCase();
  if (!clean) return;

  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'registration_tokens', clean));
    return;
  }

  const list = readLocalTokens().filter((t) => String(t.token || '').toUpperCase() !== clean);
  writeLocalTokens(list);
}

function translateRegisterFirebaseError(code) {
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Email ini sudah terdaftar. Silakan login atau gunakan email lain.';
    case 'auth/invalid-email':
      return 'Format email tidak valid.';
    case 'auth/weak-password':
      return 'Password terlalu lemah. Gunakan minimal 6 karakter.';
    case 'auth/operation-not-allowed':
      return 'Registrasi Email/Password belum diaktifkan di Firebase Console (Authentication → Sign-in method).';
    case 'auth/network-request-failed':
      return 'Koneksi internet bermasalah. Periksa jaringan Anda.';
    default:
      return 'Gagal mendaftarkan akun. Silakan periksa kembali data Anda.';
  }
}

export async function registerUserWithToken({
  tokenCode,
  firstName,
  lastName = '',
  nip = '',
  gender,
  birthDate,
  whatsapp,
  email,
  password
}) {
  const cleanToken = String(tokenCode || '').trim().toUpperCase();
  const cleanFirst = String(firstName || '').trim();
  const cleanLast = String(lastName || '').trim();
  const cleanNip = String(nip || '').trim();
  const cleanGender = String(gender || '').trim();
  const cleanBirthDate = String(birthDate || '').trim();
  const cleanWhatsapp = normalizeWhatsAppNumber(whatsapp);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (!cleanToken) throw new Error('Token registrasi tidak ditemukan.');
  if (!cleanFirst) throw new Error('Nama Depan wajib diisi.');
  if (!cleanGender) throw new Error('Gender wajib dipilih.');
  if (!cleanBirthDate || !/^\d{4}-\d{2}-\d{2}$/.test(cleanBirthDate)) {
    throw new Error('Tanggal Lahir wajib diisi dengan format yang valid.');
  }
  const birthMs = Date.parse(`${cleanBirthDate}T00:00:00`);
  if (!Number.isFinite(birthMs) || birthMs > Date.now()) {
    throw new Error('Tanggal Lahir tidak valid.');
  }
  if (!cleanWhatsapp || cleanWhatsapp.length < 9 || cleanWhatsapp.length > 15) {
    throw new Error('Nomor WhatsApp wajib diisi dengan nomor yang valid (9–15 digit).');
  }
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Email valid wajib diisi.');
  if (!cleanPass || cleanPass.length < 6) throw new Error('Password wajib diisi minimal 6 karakter.');

  const tokenDoc = await getRegistrationToken(cleanToken);
  const status = getTokenStatus(tokenDoc);
  if (!status.valid) {
    if (status.code === 'expired') {
      throw new Error('Token registrasi sudah kedaluwarsa (expired). Hubungi Admin untuk token baru.');
    }
    if (status.code === 'full') {
      throw new Error('Kuota registrasi untuk token ini sudah penuh. Hubungi Admin.');
    }
    if (status.code === 'inactive') {
      throw new Error('Token registrasi sudah dinonaktifkan oleh Admin.');
    }
    throw new Error('Token registrasi tidak valid atau tidak ditemukan.');
  }

  const displayName = [cleanFirst, cleanLast].filter(Boolean).join(' ');
  const username = cleanEmail.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const nowIso = new Date().toISOString();

  const userProfile = {
    username,
    email: cleanEmail,
    firstName: cleanFirst,
    lastName: cleanLast,
    displayName,
    nip: cleanNip,
    gender: cleanGender,
    birthDate: cleanBirthDate,
    whatsapp: cleanWhatsapp,
    role: 'guest',
    roles: ['guest'],
    requestedRole: tokenDoc.roleId,
    requestedRoleName: tokenDoc.roleName || getRoleDisplayName(tokenDoc.roleId),
    registrationTokenId: cleanToken,
    approvalStatus: 'pending',
    registeredAt: nowIso,
    units: [],
    active: true,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && auth && db) {
    let cred = null;
    setRegistrationInProgress(true);
    try {
      try {
        cred = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPass);
      } catch (err) {
        if (err?.code?.startsWith('auth/')) {
          throw new Error(translateRegisterFirebaseError(err.code));
        }
        throw err;
      }

      try {
        await setDoc(doc(db, 'users', cred.user.uid), {
          ...userProfile,
          serverRegisteredAt: serverTimestamp(),
          serverUpdatedAt: serverTimestamp()
        });

        await updateDoc(doc(db, 'registration_tokens', cleanToken), {
          usedCount: increment(1),
          updatedAt: nowIso
        });

        return { uid: cred.user.uid, ...userProfile };
      } catch (err) {
        // Rollback akun Auth & session jika penulisan Firestore gagal agar email tidak tersangkut already-in-use
        try {
          if (cred?.user) {
            await deleteUser(cred.user);
          }
        } catch {
          // Abaikan jika gagal hapus user Auth, lanjutkan signOut
        }
        try {
          await signOut(auth);
        } catch {
          // Abaikan
        }
        throw new Error(
          err?.message || 'Gagal menyimpan data registrasi. Pastikan Firestore Rules sudah diperbarui.'
        );
      }
    } finally {
      setRegistrationInProgress(false);
    }
  }

  // Local Mode
  const users = readLocalUsersRaw();
  if (users.some((u) => String(u.email || '').trim().toLowerCase() === cleanEmail)) {
    throw new Error(`Email "${cleanEmail}" sudah terdaftar. Silakan login atau gunakan email lain.`);
  }
  if (cleanNip && users.some((u) => String(u.nip || '').trim() === cleanNip)) {
    throw new Error(`NIP "${cleanNip}" sudah terdaftar atas nama pengguna lain.`);
  }

  const newUser = {
    uid: `local-guest-${Date.now()}`,
    password: cleanPass,
    ...userProfile
  };
  users.push(newUser);
  writeLocalUsersRaw(users);

  // Increment token usedCount
  const tokens = readLocalTokens();
  const tIdx = tokens.findIndex((t) => String(t.token || '').toUpperCase() === cleanToken);
  if (tIdx >= 0) {
    tokens[tIdx].usedCount = (Number(tokens[tIdx].usedCount) || 0) + 1;
    tokens[tIdx].updatedAt = nowIso;
    writeLocalTokens(tokens);
  }

  // Auto-login as guest in local mode
  const { password: _pwd, ...safeUser } = newUser;
  localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(safeUser));
  return safeUser;
}

export async function approveGuestRegistration(
  targetUser,
  { approvedRole, units = [] },
  currentUser
) {
  if (!targetUser?.uid) throw new Error('Data pendaftar tidak valid.');
  const finalRole = String(approvedRole || targetUser.requestedRole || '').trim().toLowerCase();
  if (!finalRole || finalRole === 'guest') {
    throw new Error('Role tujuan validasi tidak valid.');
  }

  const nowIso = new Date().toISOString();
  const patch = {
    role: finalRole,
    roles: [finalRole],
    units: Array.isArray(units) ? units : [],
    approvalStatus: 'approved',
    approvedAt: nowIso,
    approvedByUid: currentUser?.uid || '',
    approvedByName: currentUser?.displayName || currentUser?.username || 'Admin',
    active: true,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'users', targetUser.uid),
      { ...patch, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    invalidateUsersCache();
    return { ...targetUser, ...patch };
  }

  const users = readLocalUsersRaw();
  const idx = users.findIndex((u) => u.uid === targetUser.uid);
  if (idx < 0) throw new Error('Pengguna tidak ditemukan.');
  users[idx] = { ...users[idx], ...patch };
  writeLocalUsersRaw(users);
  invalidateUsersCache();
  return users[idx];
}

export async function rejectGuestRegistration(targetUser, reason = '', currentUser) {
  if (!targetUser?.uid) throw new Error('Data pendaftar tidak valid.');
  const nowIso = new Date().toISOString();
  const patch = {
    role: 'guest',
    roles: ['guest'],
    approvalStatus: 'rejected',
    rejectionReason: String(reason || '').trim(),
    rejectedAt: nowIso,
    rejectedByUid: currentUser?.uid || '',
    rejectedByName: currentUser?.displayName || currentUser?.username || 'Admin',
    active: true,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'users', targetUser.uid),
      { ...patch, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    invalidateUsersCache();
    return { ...targetUser, ...patch };
  }

  const users = readLocalUsersRaw();
  const idx = users.findIndex((u) => u.uid === targetUser.uid);
  if (idx < 0) throw new Error('Pengguna tidak ditemukan.');
  users[idx] = { ...users[idx], ...patch };
  writeLocalUsersRaw(users);
  invalidateUsersCache();
  return users[idx];
}
