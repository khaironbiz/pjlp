import { describe, expect, it } from 'vitest';
import {
  EDUCATION_LEVELS,
  GENDER_OPTIONS,
  MARITAL_STATUS_OPTIONS,
  getInitials,
  getProfileCompleteness,
  normalizeUsername,
  splitDisplayName,
  validateProfilePayload,
  validateUsername
} from '../src/services/profileService.js';

describe('profileService helpers', () => {
  it('validates and normalizes usernames properly', () => {
    expect(normalizeUsername('  Budi.Santoso_1 ')).toBe('budi.santoso_1');
    expect(validateUsername('budi.santoso_1').valid).toBe(true);
    expect(validateUsername('ab').valid).toBe(false);
    expect(validateUsername('budi santoso').valid).toBe(false);
    expect(validateUsername('budi@mail.com').valid).toBe(false);
    expect(validateUsername('').valid).toBe(false);
  });

  it('splits display names and builds initials accurately', () => {
    expect(splitDisplayName('Budi Santoso Wijaya')).toEqual({
      firstName: 'Budi',
      lastName: 'Santoso Wijaya'
    });
    expect(splitDisplayName('Siti')).toEqual({ firstName: 'Siti', lastName: '' });
    expect(splitDisplayName('')).toEqual({ firstName: '', lastName: '' });

    expect(getInitials('Budi Santoso')).toBe('BS');
    expect(getInitials('Siti')).toBe('SI');
    expect(getInitials('')).toBe('?');
  });

  it('computes 9-field profile completeness accurately', () => {
    const emptyComp = getProfileCompleteness({});
    expect(emptyComp.totalCount).toBe(9);
    expect(emptyComp.completedCount).toBe(0);
    expect(emptyComp.isComplete).toBe(false);
    expect(emptyComp.percent).toBe(0);

    const partialComp = getProfileCompleteness({
      displayName: 'Budi Santoso',
      username: 'budi.santoso',
      whatsapp: '081234567890'
    });
    expect(partialComp.completedCount).toBe(4); // firstName, lastName, username, whatsapp
    expect(partialComp.percent).toBe(44);

    const fullComp = getProfileCompleteness({
      firstName: 'Budi',
      lastName: 'Santoso',
      username: 'budi.santoso',
      whatsapp: '081234567890',
      gender: 'Laki-laki',
      birthDate: '1992-05-10',
      educationLevel: 'S1',
      maritalStatus: 'Menikah',
      photoUrl: 'https://example.com/foto.jpg'
    });
    expect(fullComp.completedCount).toBe(9);
    expect(fullComp.isComplete).toBe(true);
    expect(fullComp.percent).toBe(100);
  });

  it('validates profile payload including education level and marital status', () => {
    const valid = validateProfilePayload({
      firstName: ' Budi ',
      lastName: ' Santoso ',
      username: ' Budi.S ',
      whatsapp: '0812-3456-7890',
      gender: GENDER_OPTIONS[0],
      birthDate: '1992-05-10',
      educationLevel: EDUCATION_LEVELS.includes('S1') ? 'S1' : EDUCATION_LEVELS[0],
      maritalStatus: MARITAL_STATUS_OPTIONS.includes('Menikah') ? 'Menikah' : MARITAL_STATUS_OPTIONS[0]
    });

    expect(valid.firstName).toBe('Budi');
    expect(valid.lastName).toBe('Santoso');
    expect(valid.displayName).toBe('Budi Santoso');
    expect(valid.username).toBe('budi.s');
    expect(valid.whatsapp).toMatch(/^6281234567890$|^081234567890$/);
    expect(valid.educationLevel).toBe('S1');
    expect(valid.maritalStatus).toBe('Menikah');

    expect(() =>
      validateProfilePayload({
        firstName: '',
        username: 'budi.s',
        whatsapp: '081234567890',
        gender: 'Laki-laki',
        birthDate: '1992-05-10'
      })
    ).toThrow(/Nama Depan/);

    expect(() =>
      validateProfilePayload({
        firstName: 'Budi',
        username: 'budi.s',
        whatsapp: '081234567890',
        gender: 'Laki-laki',
        birthDate: '2999-01-01'
      })
    ).toThrow(/masa depan/);

    expect(() =>
      validateProfilePayload({
        firstName: 'Budi',
        username: 'budi.s',
        whatsapp: '081234567890',
        gender: 'Laki-laki',
        birthDate: '1992-05-10',
        educationLevel: 'TidakAda'
      })
    ).toThrow(/Level Pendidikan/);

    expect(() =>
      validateProfilePayload({
        firstName: 'Budi',
        username: 'budi.s',
        whatsapp: '081234567890',
        gender: 'Laki-laki',
        birthDate: '1992-05-10',
        maritalStatus: 'TidakValid'
      })
    ).toThrow(/Status Menikah/);
  });
});
