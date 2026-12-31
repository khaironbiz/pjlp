import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes
} from 'firebase/storage';
import { db, isFirebaseConfigured, storage } from '../firebase.js';

const LOCAL_FILES_KEY = 'pjlp_local_files_v1';

// In-memory cache: fileId -> active display URL
const fileUrlCache = new Map();

function readLocalFilesMap() {
  try {
    const raw = localStorage.getItem(LOCAL_FILES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalFilesMap(map) {
  try {
    localStorage.setItem(LOCAL_FILES_KEY, JSON.stringify(map));
  } catch {
    // Abaikan jika localStorage penuh
  }
}

function sanitizeSegment(str, fallback = 'umum') {
  const clean = String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '_');
  return clean || fallback;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca data gambar.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

/**
 * Kompresi gambar di browser menjadi JPEG Blob agar hemat kuota Firebase Storage & cepat diunggah.
 */
export function compressImageToBlob(file, maxWidth = 960, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file foto.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('File bukan gambar yang valid.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.round(img.width * scale);
        const height = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Gagal mengompresi gambar.'));
              return;
            }
            resolve({
              blob,
              width,
              height,
              mimeType: 'image/jpeg'
            });
          },
          'image/jpeg',
          quality
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Unggah file ke Firebase Storage lalu simpan metadata & URL-nya di koleksi Firestore `files`.
 * Koleksi lain (mis. `shift_reports`) cukup menyimpan `fileId` yang dikembalikan fungsi ini.
 */
export async function uploadFile(fileInput, metadata = {}, currentUser = null) {
  const isRawBlob = fileInput instanceof Blob && !(fileInput instanceof File);
  let blob = fileInput;
  let width = metadata.width || null;
  let height = metadata.height || null;
  let mimeType = fileInput?.type || metadata.mimeType || '';
  const originalName = metadata.originalName || (fileInput instanceof File ? fileInput.name : 'foto.jpg');
  const looksLikeImage =
    String(mimeType).startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(originalName) ||
    (!mimeType && fileInput instanceof File);

  if (!isRawBlob && looksLikeImage) {
    const compressed = await compressImageToBlob(fileInput, 960, 0.72);
    blob = compressed.blob;
    width = compressed.width;
    height = compressed.height;
    mimeType = compressed.mimeType;
  }
  if (!mimeType) mimeType = 'image/jpeg';

  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  if (metadata.date && /^\d{4}-\d{2}-\d{2}$/.test(metadata.date)) {
    const [yStr, mStr] = metadata.date.split('-');
    year = Number(yStr);
    month = Number(mStr);
  }
  const monthPad = String(month).padStart(2, '0');
  const unitSegment = sanitizeSegment(metadata.unitId, 'umum');
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';

  const uploadedBy = currentUser
    ? {
        uid: currentUser.uid,
        name: currentUser.displayName || currentUser.username || ''
      }
    : null;

  if (isFirebaseConfigured && db) {
    const fileDocRef = doc(collection(db, 'files'));
    const fileId = fileDocRef.id;
    const fileName = `${fileId}.${ext}`;
    const storagePath = `files/${year}/${monthPad}/${unitSegment}/${fileName}`;

    let url = '';
    let storageProvider = 'firebase_storage';
    let finalStoragePath = storagePath;
    let finalSizeBytes = blob.size || 0;

    if (storage) {
      try {
        const storageRef = ref(storage, storagePath);
        await uploadBytes(storageRef, blob, {
          contentType: mimeType,
          customMetadata: {
            fileId,
            module: String(metadata.module || 'general'),
            unitId: String(metadata.unitId || ''),
            uploadedByUid: String(currentUser?.uid || '')
          }
        });
        url = await getDownloadURL(storageRef);
      } catch (storageErr) {
        console.warn('[fileService] Upload Firebase Storage gagal, fallback ke Firestore inline:', storageErr);
        // Fallback aman: kompresi lebih ringkas sebagai Base64 agar tetap di bawah batas 1 MB Firestore
        if (!isRawBlob && looksLikeImage) {
          const compact = await compressImageToBlob(fileInput, 800, 0.62);
          blob = compact.blob;
          width = compact.width;
          height = compact.height;
          mimeType = compact.mimeType;
          finalSizeBytes = blob.size || 0;
        }
        if (finalSizeBytes > 650 * 1024) {
          throw new Error(
            storageErr?.message || 'Gagal mengunggah ke Storage dan ukuran foto terlalu besar untuk disimpan.'
          );
        }
        url = await blobToDataUrl(blob);
        storageProvider = 'firestore_inline';
        finalStoragePath = null;
      }
    } else {
      url = await blobToDataUrl(blob);
      storageProvider = 'firestore_inline';
      finalStoragePath = null;
    }

    const fileRecord = {
      id: fileId,
      url,
      storageProvider,
      storagePath: finalStoragePath,
      fileName,
      originalName,
      mimeType,
      sizeBytes: finalSizeBytes,
      width,
      height,
      module: metadata.module || 'general',
      entityId: metadata.entityId || null,
      unitId: metadata.unitId || null,
      year,
      month,
      archived: false,
      archivedAt: null,
      uploadedBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    await setDoc(fileDocRef, fileRecord);
    fileUrlCache.set(fileId, url);

    return {
      fileId,
      url,
      storagePath: finalStoragePath,
      sizeBytes: finalSizeBytes
    };
  }

  // Fallback mode lokal (tanpa Firebase)
  const fileId = `local_file_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dataUrl = await blobToDataUrl(blob);
  const localMap = readLocalFilesMap();
  localMap[fileId] = {
    id: fileId,
    url: dataUrl,
    storageProvider: 'local_storage',
    storagePath: null,
    fileName: `${fileId}.${ext}`,
    originalName,
    mimeType,
    sizeBytes: blob.size || 0,
    width,
    height,
    module: metadata.module || 'general',
    entityId: metadata.entityId || null,
    unitId: metadata.unitId || null,
    year,
    month,
    archived: false,
    archivedAt: null,
    uploadedBy,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  writeLocalFilesMap(localMap);
  fileUrlCache.set(fileId, dataUrl);

  return {
    fileId,
    url: dataUrl,
    storagePath: null,
    sizeBytes: blob.size || 0
  };
}

/**
 * Ambil URL yang sudah tersimpan di cache memori secara sinkron.
 */
export function getCachedFileUrl(fileId) {
  if (!fileId) return '';
  return fileUrlCache.get(fileId) || '';
}

/**
 * Ambil URL aktif file dari koleksi `files` berdasarkan `fileId`.
 */
export async function getFileUrl(fileId) {
  if (!fileId) return '';
  if (fileUrlCache.has(fileId)) {
    return fileUrlCache.get(fileId);
  }

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'files', fileId));
      if (!snap.exists()) return '';
      const url = snap.data()?.url || '';
      if (url) fileUrlCache.set(fileId, url);
      return url;
    } catch {
      return '';
    }
  }

  const localMap = readLocalFilesMap();
  const url = localMap[fileId]?.url || '';
  if (url) fileUrlCache.set(fileId, url);
  return url;
}

/**
 * Resolve banyak `fileId` sekaligus secara paralel. Mengembalikan object `{ [fileId]: url }`.
 */
export async function resolveFileUrls(fileIds = []) {
  const uniqueIds = [...new Set((fileIds || []).filter(Boolean))];
  const result = {};
  if (uniqueIds.length === 0) return result;

  await Promise.all(
    uniqueIds.map(async (id) => {
      result[id] = await getFileUrl(id);
    })
  );
  return result;
}

/**
 * Tautkan dokumen `files/{fileId}` dengan `entityId` (mis. `reportId`) saat entitas utama disimpan.
 */
export async function attachFilesToEntity(fileIds = [], entityId) {
  const uniqueIds = [...new Set((fileIds || []).filter(Boolean))];
  if (uniqueIds.length === 0 || !entityId) return;

  if (isFirebaseConfigured && db) {
    await Promise.all(
      uniqueIds.map(async (fileId) => {
        try {
          await updateDoc(doc(db, 'files', fileId), {
            entityId,
            updatedAt: serverTimestamp()
          });
        } catch {
          // Abaikan jika dokumen file tidak ditemukan atau user bukan pemilik
        }
      })
    );
    return;
  }

  const localMap = readLocalFilesMap();
  let changed = false;
  for (const fileId of uniqueIds) {
    if (localMap[fileId]) {
      localMap[fileId].entityId = entityId;
      localMap[fileId].updatedAt = new Date().toISOString();
      changed = true;
    }
  }
  if (changed) writeLocalFilesMap(localMap);
}

/**
 * Hapus file dari Firebase Storage (jika masih berada di Firebase Storage) dan hapus dokumen di koleksi `files`.
 */
export async function deleteFileRecord(fileId) {
  if (!fileId) return;
  fileUrlCache.delete(fileId);

  if (isFirebaseConfigured && db) {
    try {
      const fileDocRef = doc(db, 'files', fileId);
      const snap = await getDoc(fileDocRef);
      if (snap.exists()) {
        const data = snap.data();
        if (storage && data?.storageProvider === 'firebase_storage' && data?.storagePath) {
          try {
            await deleteObject(ref(storage, data.storagePath));
          } catch (err) {
            // Abaikan jika file sudah tidak ada di Storage
            if (err?.code !== 'storage/object-not-found') {
              console.warn('Gagal menghapus file di Storage:', err);
            }
          }
        }
        await deleteDoc(fileDocRef);
      }
    } catch (err) {
      console.warn('Gagal menghapus metadata file:', err);
    }
    return;
  }

  const localMap = readLocalFilesMap();
  if (localMap[fileId]) {
    delete localMap[fileId];
    writeLocalFilesMap(localMap);
  }
}
