import { describe, expect, it } from 'vitest';
import {
  buildDirectoryEntry,
  canManageRole,
  canManageRoster,
  getManagedRolesMessage,
  normalizeManagedRoles
} from '../src/services/authService.js';

describe('manajemen managedRoles helpers', () => {
  it('normalizeManagedRoles cleans duplicates, casing, and whitespace', () => {
    expect(
      normalizeManagedRoles({
        roles: ['manajemen'],
        managedRoles: ['Asper', ' pramu_saji ', 'asper', '', null]
      })
    ).toEqual(['asper', 'pramu_saji']);
    expect(normalizeManagedRoles({ roles: ['manajemen'] })).toEqual([]);
  });

  it('canManageRole enforces strict fail-closed access for manajemen', () => {
    const khairon = {
      uid: 'u-khairon',
      roles: ['manajemen'],
      role: 'manajemen',
      managedRoles: ['asper', 'pramu_saji'],
      active: true
    };
    const emptyManajemen = {
      uid: 'u-empty',
      roles: ['manajemen'],
      role: 'manajemen',
      managedRoles: [],
      active: true
    };
    const admin = {
      uid: 'u-admin',
      roles: ['admin'],
      role: 'admin',
      active: true
    };

    expect(canManageRole(khairon, 'asper')).toBe(true);
    expect(canManageRole(khairon, 'pramu_saji')).toBe(true);
    expect(canManageRole(khairon, 'cleaner')).toBe(false);
    expect(canManageRole(khairon, 'porter')).toBe(false);

    expect(canManageRole(emptyManajemen, 'asper')).toBe(false);
    expect(canManageRole(emptyManajemen, 'cleaner')).toBe(false);

    expect(canManageRole(admin, 'cleaner')).toBe(true);
    expect(canManageRole(admin, 'asper')).toBe(true);
    expect(canManageRole({ ...khairon, active: false }, 'asper')).toBe(false);
  });

  it('canManageRoster checks specific roleId for manajemen', () => {
    const khairon = {
      uid: 'u-khairon',
      roles: ['manajemen'],
      role: 'manajemen',
      managedRoles: ['asper', 'pramu_saji'],
      active: true
    };
    const emptyManajemen = {
      uid: 'u-empty',
      roles: ['manajemen'],
      role: 'manajemen',
      managedRoles: [],
      active: true
    };

    expect(canManageRoster(khairon, 'asper')).toBe(true);
    expect(canManageRoster(khairon, 'pramu_saji')).toBe(true);
    expect(canManageRoster(khairon, 'cleaner')).toBe(false);
    expect(canManageRoster(khairon)).toBe(true);

    expect(canManageRoster(emptyManajemen, 'asper')).toBe(false);
    expect(canManageRoster(emptyManajemen)).toBe(false);
  });

  it('buildDirectoryEntry includes managedRoles only for manajemen users', () => {
    const mgt = buildDirectoryEntry({
      uid: 'u-1',
      displayName: 'Khairon',
      username: 'khairon',
      roles: ['manajemen'],
      managedRoles: ['asper', 'pramu_saji'],
      units: [],
      active: true
    });
    const cleaner = buildDirectoryEntry({
      uid: 'u-2',
      displayName: 'Andi',
      username: 'andi',
      roles: ['cleaner'],
      managedRoles: ['asper'],
      units: ['igd'],
      active: true
    });

    expect(mgt.managedRoles).toEqual(['asper', 'pramu_saji']);
    expect(cleaner.managedRoles).toBeUndefined();
  });

  it('getManagedRolesMessage directs user to contact Admin', () => {
    expect(getManagedRolesMessage('Cleaner')).toContain('Admin');
    expect(getManagedRolesMessage('Cleaner')).toContain('Cleaner');
  });
});
