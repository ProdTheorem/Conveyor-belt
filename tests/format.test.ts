// Copied unchanged from tests/legacy/m1.test.ts (core suite, SPEC_DRILL.md).
import { describe, it, expect } from 'vitest';
import { formatNumber } from '../src/sim/format';

describe('number format', () => {
  it('formats numbers', () => {
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1234)).toBe('1.23K');
    expect(formatNumber(1.5e15)).toBe('1.50Qa');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(12345)).toBe('12.3K');
    expect(formatNumber(999999)).toBe('999K');
    expect(formatNumber(1e6)).toBe('1.00M');
    expect(formatNumber(1.234e21)).toBe('1.23e21');
  });
});
