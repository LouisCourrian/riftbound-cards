import { describe, expect, it } from 'vitest';
import { parseNumber } from '../src/normalize/parse-cost.js';

describe('parseNumber', () => {
  it('parses a bare integer string', () => {
    expect(parseNumber('4')).toBe(4);
    expect(parseNumber('0')).toBe(0);
    expect(parseNumber('12')).toBe(12);
  });

  it('trims surrounding whitespace', () => {
    expect(parseNumber('  7 ')).toBe(7);
  });

  it('returns null for empty or non-numeric input', () => {
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('   ')).toBeNull();
    expect(parseNumber('X')).toBeNull();
    expect(parseNumber(null)).toBeNull();
    expect(parseNumber(undefined)).toBeNull();
  });

  it('extracts the leading integer when surrounded by symbols', () => {
    expect(parseNumber('4[S]')).toBe(4);
    expect(parseNumber('[S]4')).toBe(4);
  });
});
