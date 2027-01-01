import Swal from 'sweetalert2';
import { escapeHtml } from './format.js';

export async function successAlert({
  title = 'Berhasil!',
  text = '',
  html = '',
  confirmText = 'OK'
} = {}) {
  await Swal.fire({
    title,
    ...(html ? { html } : { text }),
    icon: 'success',
    confirmButtonText: confirmText,
    confirmButtonColor: '#0d9488',
    customClass: {
      popup: 'w-[94vw] max-w-md rounded-2xl',
      actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
      confirmButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation'
    }
  });
}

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
    cancelButtonColor: '#64748b',
    customClass: {
      popup: 'w-[94vw] max-w-md rounded-2xl',
      actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
      confirmButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation',
      cancelButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation'
    }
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
    cancelButtonColor: '#64748b',
    customClass: {
      popup: 'w-[94vw] max-w-md rounded-2xl',
      actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
      confirmButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation',
      cancelButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation'
    }
  });
  if (!res.isConfirmed) return null;
  return String(res.value || '');
}

export async function attendanceConfirmationDialog({
  dateLabel = '',
  roleLabel = '',
  shiftLabel = '',
  startTime = '-',
  endTime = '-'
} = {}) {
  const res = await Swal.fire({
    title: 'Konfirmasi Kehadiran Shift',
    icon: 'question',
    html: `
      <div class="text-left space-y-2.5 text-sm text-slate-700">
        <p>Hari ini (<strong>${escapeHtml(dateLabel)}</strong>) Anda terjadwal sebagai <strong class="uppercase">${escapeHtml(roleLabel)}</strong>:</p>
        <div class="rounded-xl bg-teal-50 border border-teal-200 p-3 space-y-1.5 text-slate-800">
          <div class="flex justify-between gap-2"><span class="text-slate-500">Shift</span> <strong class="text-right">${escapeHtml(shiftLabel)}</strong></div>
          <div class="flex justify-between gap-2"><span class="text-slate-500">Masuk jam</span> <strong class="font-mono">${escapeHtml(startTime)}</strong></div>
          <div class="flex justify-between gap-2"><span class="text-slate-500">Keluar jam</span> <strong class="font-mono">${escapeHtml(endTime)}</strong></div>
        </div>
        <p class="text-xs text-slate-500">Silakan konfirmasi kehadiran Anda agar status pada roster diperbarui.</p>
      </div>
    `,
    showConfirmButton: true,
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: 'Hadir (Konfirmasi)',
    denyButtonText: 'Tidak Hadir',
    cancelButtonText: 'Nanti Saja',
    confirmButtonColor: '#0d9488',
    denyButtonColor: '#e11d48',
    cancelButtonColor: '#64748b',
    reverseButtons: false,
    customClass: {
      popup: 'w-[94vw] max-w-md rounded-2xl',
      actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
      confirmButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation',
      denyButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation',
      cancelButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation'
    }
  });

  if (res.isConfirmed) {
    return { action: 'confirmed', reason: '' };
  }

  if (res.isDenied) {
    const reason = await promptDialog({
      title: 'Konfirmasi Tidak Hadir',
      text: `Anda memilih tidak hadir pada ${shiftLabel} (${startTime}–${endTime}). Masukkan alasan (opsional) agar Admin/Ka.Ru dapat memantau:`,
      inputPlaceholder: 'Contoh: Sakit / Izin keluarga / Tukar shift...',
      confirmText: 'Simpan Status Tidak Hadir',
      cancelText: 'Batal',
      icon: 'warning',
      danger: true
    });
    if (reason === null) {
      return { action: 'dismissed', reason: '' };
    }
    return { action: 'declined', reason };
  }

  return { action: 'dismissed', reason: '' };
}

export function generateVerificationCode(digits = 4) {
  const len = Math.max(4, Math.min(8, Number(digits) || 4));
  const min = 10 ** (len - 1);
  const span = 9 * min;
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return String(min + (buf[0] % span));
  }
  return String(min + Math.floor(Math.random() * span));
}

export async function numericChallengeDialog({
  title = 'Verifikasi Tindakan',
  messageHtml = '',
  confirmText = 'Lanjutkan',
  cancelText = 'Batal',
  icon = 'warning',
  danger = false,
  digits = 4
} = {}) {
  const code = generateVerificationCode(digits);
  const spacedCode = code.split('').join(' ');

  const res = await Swal.fire({
    title,
    icon,
    html: `
      <div class="text-left space-y-3 text-sm text-slate-700">
        ${messageHtml}
        <div class="rounded-xl bg-slate-100 border border-slate-300 p-3 text-center">
          <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Masukkan ${digits} angka berikut untuk konfirmasi
          </div>
          <div class="mt-1 font-mono text-2xl font-extrabold tracking-[0.35em] text-slate-900 select-none">
            ${escapeHtml(spacedCode)}
          </div>
        </div>
      </div>
    `,
    input: 'text',
    inputPlaceholder: `Ketik ${digits} angka di atas...`,
    inputAttributes: {
      inputmode: 'numeric',
      pattern: '[0-9]*',
      maxlength: String(digits),
      autocomplete: 'off',
      autocorrect: 'off',
      spellcheck: 'false'
    },
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    reverseButtons: true,
    confirmButtonColor: danger ? '#e11d48' : '#0d9488',
    cancelButtonColor: '#64748b',
    preConfirm: (rawVal) => {
      const cleaned = String(rawVal || '').replace(/\s+/g, '');
      if (cleaned !== code) {
        Swal.showValidationMessage(`Kode tidak sesuai. Ketik persis ${digits} angka di atas.`);
        return false;
      }
      return true;
    },
    customClass: {
      popup: 'w-[94vw] max-w-md rounded-2xl',
      input: 'text-center font-mono text-lg tracking-[0.25em] py-2.5',
      actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
      confirmButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation',
      cancelButton: 'w-full sm:w-auto m-0 py-3 sm:py-2.5 touch-manipulation'
    }
  });

  return Boolean(res.isConfirmed);
}
