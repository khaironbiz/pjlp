import { describe, expect, it } from 'vitest';
import {
  buildHashRoute,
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

    // Multi-role user with cleaner in roles[] can access cleaner tabs
    expect(isTabAllowed('cleaner_form', multiRoleCleaner)).toBe(true);
    expect(isTabAllowed('cleaner_history', multiRoleCleaner)).toBe(true);
    expect(getVisibleTabs(multiRoleCleaner).map((t) => t.id)).toContain('cleaner_form');
  });
});
