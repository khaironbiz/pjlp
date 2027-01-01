import { describe, expect, it } from 'vitest';
import {
  buildHashRoute,
  canAccessShiftOps,
  getDefaultTabForUser,
  getVisibleTabs,
  isTabAllowed,
  parseHashRoute,
  resolveAdminTarget
} from '../src/lib/router.svelte.js';

describe('Hash Router & RBAC Guards (router.svelte.js)', () => {
  it('parses and builds hash routes accurately', () => {
    expect(parseHashRoute('#/roster')).toEqual({ tab: 'roster', subTab: '' });
    expect(parseHashRoute('#/admin_users/tokens')).toEqual({ tab: 'admin_users', subTab: 'tokens' });
    expect(parseHashRoute('#/unknown_tab')).toBeNull();
    expect(parseHashRoute('')).toBeNull();

    expect(buildHashRoute('roster')).toBe('#/roster');
    expect(buildHashRoute('admin_users', 'tokens')).toBe('#/admin_users/tokens');
  });

  it('resolves legacy admin subTabs to the right admin section', () => {
    expect(resolveAdminTarget('dashboard')).toEqual({ tab: 'admin_dashboard', subTab: 'dashboard' });
    expect(resolveAdminTarget('instruments')).toEqual({ tab: 'admin_rooms', subTab: 'instruments' });
    expect(resolveAdminTarget('tokens')).toEqual({ tab: 'admin_users', subTab: 'tokens' });
    expect(resolveAdminTarget('backup')).toEqual({ tab: 'admin_data', subTab: 'backup' });
    expect(resolveAdminTarget('system')).toEqual({ tab: 'admin_data', subTab: 'shifts' });
  });

  it('enforces role-based tab guards including multi-role cleaner access', () => {
    const admin = { uid: 'a1', role: 'admin', roles: ['admin'], active: true };
    const supervisor = { uid: 's1', role: 'supervisor', roles: ['supervisor'], active: true };
    const cleaner = { uid: 'c1', role: 'cleaner', roles: ['cleaner'], active: true };
    const multiRoleCleaner = { uid: 'm1', role: 'porter', roles: ['porter', 'cleaner'], active: true };

    expect(getDefaultTabForUser(admin)).toBe('admin_dashboard');
    expect(getDefaultTabForUser(supervisor)).toBe('shift_ops');
    expect(getDefaultTabForUser(cleaner)).toBe('roster');

    expect(isTabAllowed('admin_users', admin)).toBe(true);
    expect(isTabAllowed('admin_users', supervisor)).toBe(false);
    expect(isTabAllowed('shift_ops', supervisor)).toBe(true);
    expect(isTabAllowed('shift_ops', cleaner)).toBe(false);
    expect(isTabAllowed('profile', admin)).toBe(true);
    expect(isTabAllowed('profile', supervisor)).toBe(true);
    expect(isTabAllowed('profile', cleaner)).toBe(true);
    expect(parseHashRoute('#/profile')).toEqual({ tab: 'profile', subTab: '' });

    // Multi-role: menu cleaner hanya tampil saat role aktif = cleaner
    expect(isTabAllowed('cleaner_form', multiRoleCleaner)).toBe(false);
    expect(getVisibleTabs(multiRoleCleaner).map((t) => t.id)).not.toContain('cleaner_form');
    const asCleaner = { ...multiRoleCleaner, role: 'cleaner' };
    expect(isTabAllowed('cleaner_form', asCleaner)).toBe(true);
    expect(isTabAllowed('cleaner_history', asCleaner)).toBe(true);
    expect(getVisibleTabs(asCleaner).map((t) => t.id)).toContain('cleaner_form');

    // Asper + Cleaner: menu mengikuti role aktif
    const asperCleaner = { uid: 'x1', role: 'asper', roles: ['cleaner', 'asper'], active: true };
    const asperIds = getVisibleTabs(asperCleaner).map((t) => t.id);
    expect(asperIds).toContain('asper_report');
    expect(asperIds).not.toContain('cleaner_form');
    const cleanerIds = getVisibleTabs({ ...asperCleaner, role: 'cleaner' }).map((t) => t.id);
    expect(cleanerIds).toContain('cleaner_form');
    expect(cleanerIds).not.toContain('asper_report');
  });

  it('restricts shift_ops for manajemen unless PJLP coordinator or managing supervisor', () => {
    const mgtBiasa = {
      uid: 'm-biasa',
      role: 'manajemen',
      roles: ['manajemen'],
      managedRoles: ['asper', 'pramu_saji'],
      active: true
    };
    const mgtSpv = {
      uid: 'm-spv',
      role: 'manajemen',
      roles: ['manajemen'],
      managedRoles: ['supervisor'],
      active: true
    };
    const instWithCoord = {
      pjlpCoordinator: { uid: 'm-coord', name: 'Koordinator PJLP', delegateUid: 'm-del' }
    };
    const mgtCoord = {
      uid: 'm-coord',
      role: 'manajemen',
      roles: ['manajemen'],
      managedRoles: [],
      active: true
    };

    expect(getDefaultTabForUser(mgtBiasa, instWithCoord)).toBe('history');
    expect(canAccessShiftOps(mgtBiasa, instWithCoord)).toBe(false);
    expect(isTabAllowed('shift_ops', mgtBiasa, instWithCoord)).toBe(false);
    expect(getVisibleTabs(mgtBiasa, 0, instWithCoord).map((t) => t.id)).not.toContain('shift_ops');
    expect(getVisibleTabs(mgtBiasa, 0, instWithCoord).map((t) => t.id)).toContain('history');

    expect(canAccessShiftOps(mgtSpv, instWithCoord)).toBe(true);
    expect(getDefaultTabForUser(mgtSpv, instWithCoord)).toBe('history');
    expect(getVisibleTabs(mgtSpv, 0, instWithCoord).map((t) => t.id)).toContain('shift_ops');

    expect(canAccessShiftOps(mgtCoord, instWithCoord)).toBe(true);
    expect(getDefaultTabForUser(mgtCoord, instWithCoord)).toBe('history');
    expect(getVisibleTabs(mgtCoord, 0, instWithCoord).map((t) => t.id)).toContain('shift_ops');
  });
});
