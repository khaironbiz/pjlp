import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, isFirebaseConfigured, storage } from '../firebase.js';
import { compressImageToBlob } from './fileService.js';

const LOCAL_USER_DOCS_KEY = 'pjlp_local_user_docs_v1';
const MAX_STORAGE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_BASE64_BYTES = 260 * 1024; // ~260 KB agar aman di dalam 1 dokumen Firestore

function readLocalDocsMap() {
  try {
    const raw = localStorage.getItem(LOCAL_USER_DOCS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalDocsMap(map) {
  try {
    localStorage.setItem(LOCAL_USER_DOCS_KEY, JSON.stringify(map));
  } catch {
    throw new Error('Penyimpanan lokal browser penuh. Coba gunakan gambar dengan ukuran lebih kecil.');
  }
}

function fileOrBlobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

/**
 * Kompresi gambar ke Base64 JPEG (untuk KTP & opsional scan NPWP yang disimpan di Firestore).
 * Otomatis menurunkan kualitas/dimensi jika hasil Base64 masih melebihi batas aman Firestore.
 */
export async function compressImageToBase64(file, initialMaxWidth = 840, initialQuality = 0.65) {
  if (!file) throw new Error('File tidak ditemukan.');
  if (!String(file.type || '').startsWith('image/')) {
    throw new Error('File harus berupa gambar (JPG, PNG, atau WEBP).');
  }

  const attempts = [
    { maxWidth: initialMaxWidth, quality: initialQuality },
    { maxWidth: 680, quality: 0.55 },
    { maxWidth: 540, quality: 0.45 },
    { maxWidth: 420, quality: 0.38 }
  ];

  let lastResult = null;
  for (const cfg of attempts) {
    const compressed = await compressImageToBlob(file, cfg.maxWidth, cfg.quality);
    const base64 = await fileOrBlobToDataUrl(compressed.blob);
    lastResult = {
      base64,
      mimeType: compressed.mimeType,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.blob.size,
      base64Length: base64.length,
      originalName: file.name || 'dokumen.jpg'
    };
    if (base64.length <= MAX_BASE64_BYTES) {
      return lastResult;
    }
  }

  return lastResult;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function getDocumentCompleteness(docData) {
  const d = docData || {};
  const items = [
    { key: 'ktp', label: 'File KTP', done: Boolean(d.ktp?.base64) },
    { key: 'foto', label: 'File Foto', done: Boolean(d.foto?.url) },
    { key: 'ijazah', label: 'Ijazah', done: Boolean(d.ijazah?.url) },
    { key: 'npwp', label: 'NPWP', done: Boolean(d.npwp?.number || d.npwp?.base64) },
    { key: 'bpjs', label: 'Kartu BPJS', done: Boolean(d.bpjs?.url) }
  ];
  const completedCount = items.filter((i) => i.done).length;
  return {
    items,
    completedCount,
    totalCount: items.length,
    isComplete: completedCount === items.length,
    percent: Math.round((completedCount / items.length) * 100)
  };
}

export async function getUserDocuments(uid) {
  if (!uid) return null;

  if (isFirebaseConfigured && db) {
    const snap = await getDoc(doc(db, 'user_documents', uid));
    return snap.exists() ? { uid, ...snap.data() } : null;
  }

  const localMap = readLocalDocsMap();
  return localMap[uid] ? { uid, ...localMap[uid] } : null;
}

async function patchUserDocumentRecord(uid, patch) {
  const nowIso = new Date().toISOString();
  const payload = {
    uid,
    ...patch,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'user_documents', uid),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return getUserDocuments(uid);
  }

  const localMap = readLocalDocsMap();
  localMap[uid] = { ...(localMap[uid] || {}), ...payload };
  writeLocalDocsMap(localMap);
  return { uid, ...localMap[uid] };
}

/**
 * Simpan File KTP ke Firestore dalam bentuk Base64 terkompresi (aturan keamanan data).
 */
export async function saveKtpBase64(uid, file) {
  if (!uid) throw new Error('UID pengguna tidak valid.');
  const compressed = await compressImageToBase64(file, 840, 0.65);
  const nowIso = new Date().toISOString();
  return patchUserDocumentRecord(uid, {
    ktp: {
      storageType: 'firestore_base64',
      base64: compressed.base64,
      mimeType: compressed.mimeType,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.sizeBytes,
      originalName: compressed.originalName,
      updatedAt: nowIso
    }
  });
}

/**
 * Simpan NPWP ke Database (Firestore): nomor NPWP + opsional foto/scan NPWP Base64 terkompresi.
 */
export async function saveNpwpDatabase(uid, { number, file = null, existingNpwp = null }) {
  if (!uid) throw new Error('UID pengguna tidak valid.');
  const cleanNumber = String(number || '').trim();
  if (!cleanNumber && !file && !existingNpwp?.base64) {
    throw new Error('Masukkan nomor NPWP atau unggah foto kartu NPWP.');
  }

  const nowIso = new Date().toISOString();
  let nextNpwp = {
    storageType: 'firestore_database',
    number: cleanNumber,
    base64: existingNpwp?.base64 || '',
    mimeType: existingNpwp?.mimeType || '',
    sizeBytes: existingNpwp?.sizeBytes || 0,
    originalName: existingNpwp?.originalName || '',
    updatedAt: nowIso
  };

  if (file) {
    const compressed = await compressImageToBase64(file, 840, 0.65);
    nextNpwp = {
      ...nextNpwp,
      base64: compressed.base64,
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
      originalName: compressed.originalName
    };
  }

  return patchUserDocumentRecord(uid, { npwp: nextNpwp });
}

/**
 * Unggah berkas (foto | ijazah | bpjs) ke Firebase Storage dan simpan referensinya di `user_documents/{uid}`.
 */
export async function uploadUserStorageDocument(uid, docKey, file, existingRecord = null) {
  if (!uid) throw new Error('UID pengguna tidak valid.');
  if (!['foto', 'ijazah', 'bpjs'].includes(docKey)) {
    throw new Error('Jenis berkas storage tidak valid.');
  }
  if (!file) throw new Error('Pilih file terlebih dahulu.');

  const isFoto = docKey === 'foto';
  const rawType = String(file.type || '').toLowerCase();
  const isImage = rawType.startsWith('image/');
  const isPdf = rawType === 'application/pdf';

  if (isFoto && !isImage) {
    throw new Error('File Foto harus berupa gambar (JPG, PNG, atau WEBP).');
  }
  if (!isFoto && !isImage && !isPdf) {
    throw new Error('File harus berupa gambar (JPG, PNG, WEBP) atau PDF.');
  }

  let uploadBlob = file;
  let mimeType = rawType || 'application/octet-stream';
  let ext = isPdf ? 'pdf' : 'jpg';

  if (isImage) {
    const compressed = await compressImageToBlob(file, isFoto ? 720 : 1280, isFoto ? 0.78 : 0.75);
    uploadBlob = compressed.blob;
    mimeType = compressed.mimeType;
    ext = 'jpg';
  }

  if (uploadBlob.size > MAX_STORAGE_FILE_BYTES) {
    throw new Error('Ukuran file maksimal 5 MB.');
  }

  const nowIso = new Date().toISOString();

  if (isFirebaseConfigured && db && storage) {
    const fileName = `${docKey}_${Date.now()}.${ext}`;
    const storagePath = `user_docs/${uid}/${fileName}`;
    const storageRef = ref(storage, storagePath);

    await uploadBytes(storageRef, uploadBlob, {
      contentType: mimeType,
      customMetadata: {
        uid,
        docKey,
        originalName: file.name || fileName
      }
    });

    const url = await getDownloadURL(storageRef);

    // Hapus file lama di Storage jika ada
    if (existingRecord?.storagePath && existingRecord.storagePath !== storagePath) {
      try {
        await deleteObject(ref(storage, existingRecord.storagePath));
      } catch (err) {
        if (err?.code !== 'storage/object-not-found') {
          console.warn('Gagal menghapus file lama di Storage:', err);
        }
      }
    }

    return patchUserDocumentRecord(uid, {
      [docKey]: {
        storageType: 'firebase_storage',
        url,
        storagePath,
        mimeType,
        sizeBytes: uploadBlob.size,
        originalName: file.name || fileName,
        updatedAt: nowIso
      }
    });
  }

  // Fallback mode lokal
  const dataUrl = await fileOrBlobToDataUrl(uploadBlob);
  return patchUserDocumentRecord(uid, {
    [docKey]: {
      storageType: 'local_storage',
      url: dataUrl,
      storagePath: null,
      mimeType,
      sizeBytes: uploadBlob.size,
      originalName: file.name || `${docKey}.${ext}`,
      updatedAt: nowIso
    }
  });
}

/**
 * Hapus berkas storage (foto | ijazah | bpjs) dari Firebase Storage dan kosongkan metadata pada `user_documents/{uid}`.
 */
export async function removeUserStorageDocument(uid, docKey, existingRecord = null) {
  if (!uid) throw new Error('UID pengguna tidak valid.');
  if (!['foto', 'ijazah', 'bpjs'].includes(docKey)) {
    throw new Error('Jenis berkas storage tidak valid.');
  }

  if (isFirebaseConfigured && db && storage && existingRecord?.storagePath) {
    try {
      await deleteObject(ref(storage, existingRecord.storagePath));
    } catch (err) {
      if (err?.code !== 'storage/object-not-found') {
        console.warn('Gagal menghapus file di Storage:', err);
      }
    }
  }

  return patchUserDocumentRecord(uid, {
    [docKey]: null
  });
}
