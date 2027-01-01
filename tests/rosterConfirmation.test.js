import { describe, expect, it } from 'vitest';
import { getConfirmationDocId, getUserShiftConfirmation } from '../src/services/rosterService.js';

describe('roster attendance confirmation helpers', () => {
  it('getConfirmationDocId builds stable shiftCode__uid id', () => {
    expect(getConfirmationDocId('P', 'user-123')).toBe('P__user-123');
    expect(getConfirmationDocId(' S ', ' abc ')).toBe('S__abc');
  });

  it('getUserShiftConfirmation returns confirmation entry or null safely', () => {
    const doc = {
      confirmations: {
        P: {
          'u-1': { uid: 'u-1', status: 'confirmed' }
        }
      }
    };
    expect(getUserShiftConfirmation(doc, 'P', 'u-1')).toEqual({ uid: 'u-1', status: 'confirmed' });
    expect(getUserShiftConfirmation(doc, 'S', 'u-1')).toBeNull();
    expect(getUserShiftConfirmation(null, 'P', 'u-1')).toBeNull();
  });
});
