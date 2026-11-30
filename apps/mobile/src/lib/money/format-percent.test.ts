import { describe, expect, it } from 'vitest';
import { formatPercent } from './index';

describe('formatPercent', () => {
  it('formats basis points with up to two decimals in the locale', () => {
    expect(formatPercent(7000, 'es-ES')).toBe('70');
    expect(formatPercent(3333, 'es-ES')).toBe('33,33');
    expect(formatPercent(3333, 'en-IE')).toBe('33.33');
    expect(formatPercent(1250, 'es-ES')).toBe('12,5');
  });

  it('never groups thousands, so the text can be typed back', () => {
    expect(formatPercent(1_000_000, 'en-IE')).toBe('10000');
  });

  it('reuses one formatter per locale (same output on repeated calls)', () => {
    expect(formatPercent(5000, 'es-ES')).toBe(formatPercent(5000, 'es-ES'));
  });
});
