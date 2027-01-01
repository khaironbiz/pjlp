import { doc, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { normalizeWhatsAppNumber } from '../utils/format.js';
import { invalidateUsersCache } from './authService.js';
import {
  getUserDocuments,
  removeUserStorageDocument,
  uploadUserStorageDocument
} from './userDocumentService.js';

const LOCAL_USERS_KEY = 'pjlp_local_users_v1';
const LOCAL_SESSION_KEY = 'pjlp_local_session_v1';

export const GENDER_OPTIONS = ['Laki-laki', 'Perempuan'];

export const EDUCATION_LEVELS = [
  'SD',
  'SMP',
  'SMA/SMK',
  'D1',
  'D2',
  'D3',
  'D4',
  'S1',
  'S2',
  'S3',
  'Profesi'
];

export const MARITAL_STATUS_OPTIONS = [
  'Belum Menikah',
  'Menikah',
  'Cerai Hidup',
  'Cerai Mati'
];

const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

function readLocalUsersRaw() {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLocalUsersRaw(users) {
  localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
}

function syncLocalSessionUser(updatedUser) {
  try {
    const raw = localStorage.getItem(LOCAL_SESSION_KEY);
    if (!raw) return;
    const session = JSON.parse(raw);
    if (session?.uid === updatedUser?.uid) {
      const { password: _pwd, ...safe } = updatedUser;
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify({ ...session, ...safe }));
    }
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
}

export function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase();
}

export function validateUsername(username) {
  const clean = normalizeUsername(username);
  if (!clean) {
    return { valid: false, message: 'Username wajib diisi.', value: clean };
  }
  if (!USERNAME_REGEX.test(clean)) {
    return {
      valid: false,
      message: 'Username hanya boleh berisi huruf kecil, angka, titik (.), garis bawah (_), atau strip (-), panjang 3–32 karakter.',
      value: clean
    };
  }
  return { valid: true, message: '', value: clean };
}

export function splitDisplayName(displayName) {
  const clean = String(displayName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return { firstName: '', lastName: '' };
  const parts = clean.split(' ');
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' ')
  };
}

export function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

export function getProfileCompleteness(user) {
  const u = user || {};
  const fallbackNames = !u.firstName && u.displayName ? splitDisplayName(u.displayName) : null;
  const firstName = String(u.firstName || fallbackNames?.firstName || '').trim();
  const lastName = String(u.lastName || fallbackNames?.lastName || '').trim();
  const items = [
    { key: 'firstName', label: 'Nama Depan', done: Boolean(firstName) },
    { key: 'lastName', label: 'Nama Belakang', done: Boolean(lastName) },
    { key: 'username', label: 'Username', done: Boolean(String(u.username || '').trim()) },
    { key: 'whatsapp', label: 'No. HP / WhatsApp', done: Boolean(String(u.whatsapp || '').trim()) },
    { key: 'gender', label: 'Gender', done: Boolean(String(u.gender || '').trim()) },
    { key: 'birthDate', label: 'Tanggal Lahir', done: Boolean(String(u.birthDate || '').trim()) },
    { key: 'educationLevel', label: 'Level Pendidikan', done: Boolean(String(u.educationLevel || '').trim()) },
    { key: 'maritalStatus', label: 'Status Menikah', done: Boolean(String(u.maritalStatus || '').trim()) },
    { key: 'photoUrl', label: 'Pass Foto', done: Boolean(String(u.photoUrl || '').trim()) }
  ];
  const completedCount = items.filter((item) => item.done).length;
  const totalCount = items.length;
  return {
    items,
    completedCount,
    totalCount,
    isComplete: completedCount === totalCount,
    percent: Math.round((completedCount / totalCount) * 100)
  };
}

export function validateProfilePayload(payload) {
  const firstName = String(payload?.firstName || '').trim();
  const lastName = String(payload?.lastName || '').trim();
  const usernameCheck = validateUsername(payload?.username);
  const whatsapp = normalizeWhatsAppNumber(payload?.whatsapp || '');
  const gender = String(payload?.gender || '').trim();
  const birthDate = String(payload?.birthDate || '').trim();
  const educationLevel = String(payload?.educationLevel || '').trim();
  const maritalStatus = String(payload?.maritalStatus || '').trim();

  if (!firstName) {
    throw new Error('Nama Depan wajib diisi.');
  }
  if (!usernameCheck.valid) {
    throw new Error(usernameCheck.message);
  }
  if (!whatsapp || whatsapp.length < 9 || whatsapp.length > 15) {
    throw new Error('Nomor HP / WhatsApp wajib diisi dengan nomor valid (9–15 digit).');
  }
  if (!gender || !GENDER_OPTIONS.includes(gender)) {
    throw new Error('Gender wajib dipilih.');
  }
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    throw new Error('Tanggal Lahir wajib diisi dengan format yang valid.');
  }
  const birthMs = Date.parse(`${birthDate}T00:00:00`);
  if (!Number.isFinite(birthMs) || birthMs > Date.now()) {
    throw new Error('Tanggal Lahir tidak boleh di masa depan.');
  }
  if (educationLevel && !EDUCATION_LEVELS.includes(educationLevel)) {
    throw new Error('Level Pendidikan tidak valid.');
  }
  if (maritalStatus && !MARITAL_STATUS_OPTIONS.includes(maritalStatus)) {
    throw new Error('Status Menikah tidak valid.');
  }

  const displayName = [firstName, lastName].filter(Boolean).join(' ');

  return {
    firstName,
    lastName,
    displayName,
    username: usernameCheck.value,
    whatsapp,
    gender,
    birthDate,
    educationLevel,
    maritalStatus
  };
}

/**
 * Perbarui profil milik pengguna sendiri.
 * Menggunakan transaksi Firestore pada indeks `usernames/{username}` untuk mencegah duplikasi username global.
 */
export async function updateOwnProfile(uid, payload, currentUser = null) {
  if (!uid) throw new Error('UID pengguna tidak valid.');
  const validated = validateProfilePayload(payload);
  const oldUsername = normalizeUsername(currentUser?.username);
  const newUsername = validated.username;
  const nowIso = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    const userRef = doc(db, 'users', uid);

    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error('Dokumen profil pengguna tidak ditemukan.');
      }

      const existingData = userSnap.data() || {};
      const existingUsername = normalizeUsername(existingData.username || oldUsername);

      if (newUsername && newUsername !== existingUsername) {
        const newUsernameRef = doc(db, 'usernames', newUsername);
        const newUsernameSnap = await tx.get(newUsernameRef);
        if (newUsernameSnap.exists() && newUsernameSnap.data()?.uid !== uid) {
          throw new Error(`Username "${newUsername}" sudah digunakan pegawai lain. Pilih username lain.`);
        }
        tx.set(newUsernameRef, {
          uid,
          updatedAt: nowIso
        });
        if (existingUsername) {
          const oldUsernameRef = doc(db, 'usernames', existingUsername);
          const oldUsernameSnap = await tx.get(oldUsernameRef);
          if (oldUsernameSnap.exists() && oldUsernameSnap.data()?.uid === uid) {
            tx.delete(oldUsernameRef);
          }
        }
      } else if (newUsername) {
        // Pastikan indeks username milik sendiri ikut terdaftar untuk user lama
        const currentUsernameRef = doc(db, 'usernames', newUsername);
        const currentUsernameSnap = await tx.get(currentUsernameRef);
        if (!currentUsernameSnap.exists()) {
          tx.set(currentUsernameRef, {
            uid,
            updatedAt: nowIso
          });
        } else if (currentUsernameSnap.data()?.uid !== uid) {
          throw new Error(`Username "${newUsername}" sudah digunakan pegawai lain. Pilih username lain.`);
        }
      }

      tx.update(userRef, {
        ...validated,
        updatedAt: nowIso,
        serverUpdatedAt: serverTimestamp()
      });
    });

    invalidateUsersCache();
    return {
      ...currentUser,
      ...validated,
      updatedAt: nowIso
    };
  }

  // Fallback mode lokal
  const users = readLocalUsersRaw();
  const duplicate = users.find(
    (u) => u.uid !== uid && normalizeUsername(u.username) === newUsername
  );
  if (duplicate) {
    throw new Error(`Username "${newUsername}" sudah digunakan pegawai lain. Pilih username lain.`);
  }
  const idx = users.findIndex((u) => u.uid === uid);
  if (idx === -1) {
    throw new Error('Pengguna tidak ditemukan pada penyimpanan lokal.');
  }
  const updated = {
    ...users[idx],
    ...validated,
    updatedAt: nowIso
  };
  users[idx] = updated;
  writeLocalUsersRaw(users);
  syncLocalSessionUser(updated);
  invalidateUsersCache();
  return updated;
}

/**
 * Unggah pass foto ke `user_documents/{uid}.foto` (Firebase Storage) lalu sinkronkan `users/{uid}.photoUrl`.
 */
export async function uploadProfilePhoto(uid, file, existingDocRecord = null) {
  if (!uid) throw new Error('UID pengguna tidak valid.');
  if (!file) throw new Error('Pilih file gambar pass foto terlebih dahulu.');

  const docData = await uploadUserStorageDocument(uid, 'foto', file, existingDocRecord);
  const photoUrl = String(docData?.foto?.url || '').trim();
  const nowIso = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'users', uid), {
      photoUrl,
      updatedAt: nowIso,
      serverUpdatedAt: serverTimestamp()
    });
    invalidateUsersCache();
  } else {
    const users = readLocalUsersRaw();
    const idx = users.findIndex((u) => u.uid === uid);
    if (idx >= 0) {
      users[idx] = { ...users[idx], photoUrl, updatedAt: nowIso };
      writeLocalUsersRaw(users);
      syncLocalSessionUser(users[idx]);
    }
    invalidateUsersCache();
  }

  return {
    photoUrl,
    fotoRecord: docData?.foto || null,
    userDocs: docData
  };
}

/**
 * Hapus pass foto dari Storage, `user_documents/{uid}.foto`, dan `users/{uid}.photoUrl`.
 */
export async function removeProfilePhoto(uid, existingDocRecord = null) {
  if (!uid) throw new Error('UID pengguna tidak valid.');

  const docData = await removeUserStorageDocument(uid, 'foto', existingDocRecord);
  const nowIso = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'users', uid), {
      photoUrl: '',
      updatedAt: nowIso,
      serverUpdatedAt: serverTimestamp()
    });
    invalidateUsersCache();
  } else {
    const users = readLocalUsersRaw();
    const idx = users.findIndex((u) => u.uid === uid);
    if (idx >= 0) {
      users[idx] = { ...users[idx], photoUrl: '', updatedAt: nowIso };
      writeLocalUsersRaw(users);
      syncLocalSessionUser(users[idx]);
    }
    invalidateUsersCache();
  }

  return {
    photoUrl: '',
    userDocs: docData
  };
}

/**
 * Muat `user_documents/{uid}.foto` untuk sinkronisasi pass foto saat user lama belum punya `photoUrl` di `users/{uid}`.
 */
export async function fetchExistingProfilePhotoDoc(uid) {
  if (!uid) return null;
  try {
    return await getUserDocuments(uid);
  } catch {
    return null;
  }
}
