import { describe, expect, it } from 'vitest';
import {
  buildDirectoryEntry,
  normalizeDirectoryItems
} from '../src/services/authService.js';

describe('users directory optimization helpers', () => {
  it('buildDirectoryEntry keeps only lightweight non-sensitive fields', () => {
    const entry = buildDirectoryEntry({
      uid: 'u-1',
      displayName: 'Budi Santoso',
      username: 'budi',
      email: 'budi@example.com',
      nip: '19900101',
      birthDate: '1990-01-01',
      whatsapp: '6281234567890',
      password: 'secret',
      roles: ['cleaner', 'porter'],
      units: ['igd', ''],
      active: true
    });

    expect(entry).toEqual({
      uid: 'u-1',
      displayName: 'Budi Santoso',
      username: 'budi',
      role: 'cleaner',
      roles: ['cleaner', 'porter'],
      isShiftWorker: true,
      units: ['igd'],
      active: true
    });
    expect(entry.email).toBeUndefined();
    expect(entry.nip).toBeUndefined();
    expect(entry.birthDate).toBeUndefined();
    expect(entry.whatsapp).toBeUndefined();
    expect(entry.password).toBeUndefined();
  });

  it('normalizeDirectoryItems filters inactive/guest/invite, deduplicates, and sorts', () => {
    const result = normalizeDirectoryItems([
      { uid: 'u-3', displayName: 'Zaki', role: 'cleaner', active: true },
      { uid: 'u-1', displayName: 'Andi', role: 'asper', active: true },
      { uid: 'u-1', displayName: 'Andi Duplicate', role: 'asper', active: true },
      { uid: 'u-inactive', displayName: 'Nonaktif', role: 'cleaner', active: false },
      { uid: 'u-guest', displayName: 'Guest User', role: 'guest', approvalStatus: 'pending', active: true },
      { uid: 'invite:x@y.com', displayName: 'Invite', isInvite: true, role: 'cleaner', active: true }
    ]);

    expect(result.map((u) => u.uid)).toEqual(['u-1', 'u-3']);
    expect(result[0].displayName).toBe('Andi');
    expect(result[1].displayName).toBe('Zaki');
  });
});
