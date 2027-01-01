import { describe, expect, it } from 'vitest';
import {
  CHAT_MAX_FILE_BYTES,
  emailToLookupKey,
  formatFileSize,
  makeDirectChatId,
  makeRoomChatId,
  sanitizeStorageFileName,
  validateChatFile
} from '../src/services/chatHelpers.js';

describe('chatHelpers', () => {
  it('accepts valid image, pdf, word, excel, and ppt files under 30MB', () => {
    const cases = [
      { name: 'foto.jpg', type: 'image/jpeg', size: 1024, cat: 'image' },
      { name: 'gambar.png', type: 'image/png', size: 2048, cat: 'image' },
      { name: 'banner.webp', type: 'image/webp', size: 4096, cat: 'image' },
      { name: 'laporan.pdf', type: 'application/pdf', size: 50000, cat: 'pdf' },
      {
        name: 'surat.docx',
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 12000,
        cat: 'word'
      },
      { name: 'rekap.xls', type: 'application/vnd.ms-excel', size: 10000, cat: 'excel' },
      {
        name: 'presentasi.pptx',
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size: 30000,
        cat: 'ppt'
      }
    ];
    for (const c of cases) {
      const res = validateChatFile(c);
      expect(res.ok).toBe(true);
      expect(res.category).toBe(c.cat);
    }
  });

  it('rejects unsupported file types', () => {
    const zip = validateChatFile({ name: 'arsip.zip', type: 'application/zip', size: 1024 });
    const exe = validateChatFile({ name: 'app.exe', type: 'application/x-msdownload', size: 1024 });
    const mp4 = validateChatFile({ name: 'video.mp4', type: 'video/mp4', size: 1024 });
    expect(zip.ok).toBe(false);
    expect(exe.ok).toBe(false);
    expect(mp4.ok).toBe(false);
  });

  it('rejects files larger than 30MB', () => {
    const over = validateChatFile({
      name: 'besar.pdf',
      type: 'application/pdf',
      size: CHAT_MAX_FILE_BYTES + 1
    });
    expect(over.ok).toBe(false);
    expect(over.error).toContain('30 MB');
  });

  it('creates deterministic direct and room chat IDs', () => {
    expect(makeDirectChatId('uidB', 'uidA')).toBe(makeDirectChatId('uidA', 'uidB'));
    expect(makeRoomChatId('IGD Lantai 1')).toBe('room_igd_lantai_1');
  });

  it('normalizes email lookup keys safely', () => {
    expect(emailToLookupKey(' Budi.Santoso@RSPON.go.id ')).toBe('budi,santoso@rspon,go,id');
    expect(emailToLookupKey('bukan-email')).toBe('');
  });

  it('formats sizes and sanitizes filenames', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(sanitizeStorageFileName('Laporan Shift (1).pdf')).toBe('Laporan_Shift_1_.pdf');
  });
});
