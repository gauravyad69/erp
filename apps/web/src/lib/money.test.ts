import { describe, expect, it } from 'vitest';
import { decimalStringsEqual, formatDecimalString, sumDecimalStrings } from './money';

describe('decimal-string money helpers', () => {
  it('formats decimal strings to at least two fraction digits', () => {
    expect(formatDecimalString('7')).toBe('7.00');
    expect(formatDecimalString('7.5')).toBe('7.50');
    expect(formatDecimalString('7.25')).toBe('7.25');
    expect(formatDecimalString('-3')).toBe('-3.00');
  });

  it('sums decimal strings exactly without floats', () => {
    expect(sumDecimalStrings(['10.10', '0.20'])).toBe('10.30');
    expect(sumDecimalStrings(['0.10', '0.20', '0.30'])).toBe('0.60');
    expect(sumDecimalStrings([])).toBe('0.00');
    expect(sumDecimalStrings(['100', '2.5'])).toBe('102.50');
  });

  it('compares decimal strings regardless of scale', () => {
    expect(decimalStringsEqual('10.0', '10.00')).toBe(true);
    expect(decimalStringsEqual('10.01', '10.00')).toBe(false);
  });
});
