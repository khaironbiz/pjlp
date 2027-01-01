import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { storage } from '../firebase.js';
import { sanitizeStorageFileName, validateChatFile } from './chatHelpers.js';

/**
 * Unggah lampiran chat ke Firebase Storage (`chat_files/{chatId}/{messageId}/{fileName}`).
 * Validasi tipe dan batas 30 MB dilakukan sebelum upload dimulai.
 */
export function uploadChatAttachment({
  chatId,
  messageId,
  file,
  uploadedByUid,
  onProgress
}) {
  return new Promise((resolve, reject) => {
    const check = validateChatFile(file);
    if (!check.ok) {
      reject(new Error(check.error));
      return;
    }
    if (!storage) {
      reject(new Error('Firebase Storage belum terkonfigurasi.'));
      return;
    }
    const safeName = sanitizeStorageFileName(file.name);
    const storagePath = `chat_files/${chatId}/${messageId}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, storagePath);

    const task = uploadBytesResumable(storageRef, file, {
      contentType: check.mimeType,
      customMetadata: {
        uploadedByUid: String(uploadedByUid || ''),
        originalName: String(file.name || safeName)
      }
    });

    task.on(
      'state_changed',
      (snap) => {
        if (typeof onProgress === 'function' && snap.totalBytes > 0) {
          onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (err) => {
        reject(err);
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve({
            url,
            storagePath,
            fileName: String(file.name || safeName),
            mimeType: check.mimeType,
            size: Number(file.size || 0),
            category: check.category
          });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}
