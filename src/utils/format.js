export const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
];

export const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des'
];

export const SHIFT_OPTIONS = [
  { code: 'P', label: 'Pagi (P)' },
  { code: 'S', label: 'Siang (S)' },
  { code: 'M', label: 'Malam (M)' }
];

export function getShiftLabel(code) {
  const found = SHIFT_OPTIONS.find((s) => s.code === code);
  return found ? found.label : code || '-';
}

export function getMonthNameID(monthNumber) {
  const idx = Number(monthNumber) - 1;
  return MONTH_NAMES_ID[idx] || '-';
}

export function formatDateID(isoDate) {
  if (!isoDate) return '-';
  const parts = String(isoDate).split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  const monthName = MONTH_NAMES_ID[Number(m) - 1] || m;
  return `${Number(d)} ${monthName} ${y}`;
}

export function formatPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,0%';
  return `${num.toFixed(1).replace('.', ',')}%`;
}

export function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentTimeHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeText(str) {
  if (str === null || str === undefined) return '';
  return String(str).trim();
}

export function normalizeWhatsAppNumber(raw) {
  return String(raw || '').replace(/\D/g, '');
}

export function getWhatsAppUrl(raw) {
  const digits = normalizeWhatsAppNumber(raw);
  if (!digits) return '';
  const intl = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('8')
      ? `62${digits}`
      : digits;
  return `https://wa.me/${intl}`;
}

export function getStatusBadgeClass(status) {
  if (status === 'Closed' || status === 'Baik' || status === 'Bersih' || status === 'Aman' || status === 'Tidak Ada Kerusakan') {
    return 'badge-green';
  }
  if (status === 'In Progress' || status === 'Perlu Perhatian' || status === 'Cukup Bersih' || status === 'Kerusakan Ringan') {
    return 'badge-yellow';
  }
  return 'badge-red';
}
