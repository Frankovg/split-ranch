import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({}) }));

const { isGroupId } = await import('./route');

describe('isGroupId', () => {
  it('accepts one UUID, in any case', () => {
    expect(isGroupId('0192f3a4-5b6c-7d8e-9f01-23456789abcd')).toBe(true);
    expect(isGroupId('0192F3A4-5B6C-7D8E-9F01-23456789ABCD')).toBe(true);
  });

  it('rejects anything else a deep link can carry', () => {
    expect(isGroupId(undefined)).toBe(false);
    expect(isGroupId('')).toBe(false);
    expect(isGroupId('not-a-group')).toBe(false);
    expect(isGroupId('0192f3a4-5b6c-7d8e-9f01-23456789abcd/extra')).toBe(false);
    expect(isGroupId(['0192f3a4-5b6c-7d8e-9f01-23456789abcd'])).toBe(false);
  });
});
