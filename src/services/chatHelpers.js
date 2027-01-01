export const CHAT_MAX_FILE_BYTES = 30 * 1024 * 1024; // 30 MB

export const CHAT_ALLOWED_TYPES = {
  'image/jpeg': { category: 'image', exts: ['jpg', 'jpeg'] },
  'image/png': { category: 'image', exts: ['png'] },
  'image/webp': { category: 'image', exts: ['webp'] },
  'application/pdf': { category: 'pdf', exts: ['pdf'] },
  'application/msword': { category: 'word', exts: ['doc'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    category: 'word',
    exts: ['docx']
  },
  'application/vnd.ms-excel': { category: 'excel', exts: ['xls'] },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    category: 'excel',
    exts: ['xlsx']
  },
  'application/vnd.ms-powerpoint': { category: 'ppt', exts: ['ppt'] },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    category: 'ppt',
    exts: ['pptx']
  }
};

const EXT_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

export const CHAT_ACCEPT_ATTR =
  '.jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx';

/**
 * Validasi tipe dan ukuran file lampiran chat (maks. 30 MB).
 * @param {File | { name?: string, type?: string, size?: number }} file
 */
export function validateChatFile(file) {
  if (!file) {
    return { ok: false, error: 'File tidak ditemukan.' };
  }
  const size = Number(file.size || 0);
  if (size <= 0) {
    return { ok: false, error: 'File kosong atau tidak valid.' };
  }
  if (size > CHAT_MAX_FILE_BYTES) {
    return {
      ok: false,
      error: `Ukuran file melebihi batas maksimal 30 MB (ukuran: ${formatFileSize(size)}).`
    };
  }

  const name = String(file.name || '').trim();
  const extMatch = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';

  const rawMime = String(file.type || '').toLowerCase().trim();
  const resolvedMime =
    CHAT_ALLOWED_TYPES[rawMime] ? rawMime : EXT_TO_MIME[ext] || '';

  const meta = CHAT_ALLOWED_TYPES[resolvedMime];
  if (!meta) {
    return {
      ok: false,
      error:
        'Format file ditolak. Hanya foto (JPG, PNG, WEBP), PDF, Word (DOC/DOCX), Excel (XLS/XLSX), dan PowerPoint (PPT/PPTX) yang diizinkan.'
    };
  }

  return {
    ok: true,
    error: '',
    category: meta.category,
    mimeType: resolvedMime,
    ext: ext || meta.exts[0]
  };
}

export function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeStorageFileName(fileName = 'file') {
  const clean = String(fileName || 'file')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return clean.slice(0, 120) || 'file';
}

export function normalizeEmail(email = '') {
  return String(email || '').trim().toLowerCase();
}

export function emailToLookupKey(email = '') {
  const normalized = normalizeEmail(email);
  if (!normalized || !normalized.includes('@')) return '';
  return normalized
    .replace(/\./g, ',')
    .replace(/[#$[\]/]/g, '_');
}

export function makeDirectChatId(uidA, uidB) {
  const sorted = [String(uidA || '').trim(), String(uidB || '').trim()].sort();
  return `dm_${sorted[0]}__${sorted[1]}`;
}

export function makeRoomChatId(unitId) {
  const safe = String(unitId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return `room_${safe}`;
}

export function getFileCategoryLabel(category) {
  switch (category) {
    case 'image':
      return 'Foto';
    case 'pdf':
      return 'PDF';
    case 'word':
      return 'Word';
    case 'excel':
      return 'Excel';
    case 'ppt':
      return 'PowerPoint';
    default:
      return 'Dokumen';
  }
}

export function formatChatTime(timestamp) {
  const ts = Number(timestamp || 0);
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (isToday) return `${hh}:${mm}`;

  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo} ${hh}:${mm}`;
}

export function formatLastSeen(presence) {
  if (!presence) return 'Offline';
  if (presence.online) return 'Online';
  const ts = Number(presence.lastSeen || 0);
  if (!ts) return 'Offline';
  return `Terakhir dilihat ${formatChatTime(ts)}`;
}
