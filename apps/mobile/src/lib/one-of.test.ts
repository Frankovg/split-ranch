import { describe, expect, it } from 'vitest';
import { isOneOf } from './one-of';

const MODES = ['equal', 'custom'] as const;

describe('isOneOf', () => {
  it('accepts only the listed values', () => {
    expect(isOneOf(MODES, 'equal')).toBe(true);
    expect(isOneOf(MODES, 'custom')).toBe(true);
    expect(isOneOf(MODES, 'parts')).toBe(false);
    expect(isOneOf(MODES, '')).toBe(false);
  });

  it('rejects undefined (a toggle group deselecting its item)', () => {
    expect(isOneOf(MODES, undefined)).toBe(false);
  });
});
