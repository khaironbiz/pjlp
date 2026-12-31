import Swal from 'sweetalert2';

export async function confirmDialog({
  title = 'Konfirmasi',
  text = '',
  html = '',
  confirmText = 'Ya, Lanjutkan',
  cancelText = 'Batal',
  icon = 'question',
  danger = false
} = {}) {
  const res = await Swal.fire({
    title,
    ...(html ? { html } : { text }),
    icon,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    reverseButtons: true,
    focusCancel: danger,
    confirmButtonColor: danger ? '#e11d48' : '#0d9488',
    cancelButtonColor: '#64748b'
  });
  return Boolean(res.isConfirmed);
}

export async function promptDialog({
  title = 'Masukkan Keterangan',
  text = '',
  inputPlaceholder = 'Tulis di sini (opsional)...',
  inputValue = '',
  confirmText = 'Simpan',
  cancelText = 'Batal',
  icon = 'warning',
  danger = false
} = {}) {
  const res = await Swal.fire({
    title,
    text,
    icon,
    input: 'text',
    inputValue,
    inputPlaceholder,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    reverseButtons: true,
    confirmButtonColor: danger ? '#e11d48' : '#0d9488',
    cancelButtonColor: '#64748b'
  });
  if (!res.isConfirmed) return null;
  return String(res.value || '');
}
