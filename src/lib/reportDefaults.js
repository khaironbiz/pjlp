import {
  DEFAULT_SHIFT_SCHEDULES,
  getCurrentShiftForTime
} from '../services/adminService.js';
import { getCurrentTimeHHMM, getShiftLabel } from '../utils/format.js';

export const FINDING_CATEGORIES = [
  'Komplain Pasien',
  'Fasilitas / Alat',
  'Kebersihan',
  'Keamanan',
  'SDM / Disiplin',
  'Lainnya'
];

export const CHECKLIST_STATUSES = [
  { value: 'Baik', short: 'Baik', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'Perlu Perhatian', short: 'Perhatian', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { value: 'Rusak / Gangguan', short: 'Rusak', activeClass: 'bg-rose-600 text-white border-rose-600' }
];

export function getDraftStorageKey(uid) {
  return `pjlp_autosave_draft_${uid || 'anon'}`;
}

export function readLocalDraft(uid) {
  try {
    const raw = localStorage.getItem(getDraftStorageKey(uid));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeLocalDraft(uid, report) {
  try {
    localStorage.setItem(
      getDraftStorageKey(uid),
      JSON.stringify({ savedAt: new Date().toISOString(), report })
    );
  } catch {
    // Abaikan jika storage penuh
  }
}

export function clearLocalDraft(uid) {
  try {
    localStorage.removeItem(getDraftStorageKey(uid));
  } catch {
    // Abaikan
  }
}

export function createEmptyReport(unitConfig, currentUser, shiftSchedules = DEFAULT_SHIFT_SCHEDULES) {
  const unit = unitConfig || {
    unitId: 'igd',
    name: 'IGD',
    sdmCategories: [
      { id: 'asper', label: 'SDM Asper' },
      { id: 'cleaner', label: 'SDM Cleaner' },
      { id: 'keamanan', label: 'SDM Keamanan' },
      { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)' }
    ],
    checklistItems: []
  };

  const currentShift = getCurrentShiftForTime(shiftSchedules);

  return {
    id: null,
    date: currentShift.date,
    shiftCode: currentShift.shiftCode,
    shift: getShiftLabel(currentShift.shiftCode),
    unitId: unit.unitId,
    unit: unit.name,
    reportTime: getCurrentTimeHHMM(),
    supervisor: {
      uid: currentUser?.uid || '',
      name: currentUser?.displayName || currentUser?.username || '',
      nip: currentUser?.nip || ''
    },
    conditions: {
      cleanliness: 'Bersih',
      facility: 'Tidak Ada Kerusakan',
      security: 'Aman'
    },
    sdm: (unit.sdmCategories || []).map((c) => ({
      id: c.id,
      label: c.label,
      total: 0,
      rapi: 0,
      lengkap: 0,
      note: ''
    })),
    briefing: {
      hadir: 0,
      terlambat: 0,
      absen: 0,
      note: ''
    },
    checklist: (unit.checklistItems || []).map((c) => ({
      id: c.id,
      label: c.label,
      status: 'Baik',
      note: ''
    })),
    findings: [],
    handover: '',
    validation: {
      receiverName: '',
      managerName: '',
      approvedByUid: null,
      approvedAt: null,
      locked: false
    }
  };
}
