import { describe, expect, it } from 'vitest';
import {
  currencyExponent,
  decimalStringToMinorUnits,
  decimalStringsEqual,
  formatDecimalString,
  formatMinorUnits,
  minorToDecimalString,
  sumDecimalStrings,
} from './money';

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

  it('converts integer minor units to decimal strings per currency exponent', () => {
    expect(currencyExponent('USD')).toBe(2);
    expect(currencyExponent('JPY')).toBe(0);
    expect(currencyExponent('BHD')).toBe(3);
    expect(minorToDecimalString('129900', 'USD')).toBe('1299.00');
    expect(minorToDecimalString('5', 'USD')).toBe('0.05');
    expect(minorToDecimalString('500', 'JPY')).toBe('500');
    expect(minorToDecimalString('1234', 'BHD')).toBe('1.234');
    expect(minorToDecimalString('-250', 'USD')).toBe('-2.50');
    expect(formatMinorUnits('129900', 'USD')).toBe('1299.00');
    expect(formatMinorUnits('0', 'USD')).toBe('0.00');
    expect(formatMinorUnits('500', 'JPY')).toBe('500');
    expect(() => minorToDecimalString('12.99', 'USD')).toThrow();
  });

  it('converts decimal strings to integer minor units per currency exponent', () => {
    expect(decimalStringToMinorUnits('1299.00', 'USD')).toBe('129900');
    expect(decimalStringToMinorUnits('0.05', 'USD')).toBe('5');
    expect(decimalStringToMinorUnits('-2.50', 'USD')).toBe('-250');
    expect(decimalStringToMinorUnits('500', 'JPY')).toBe('500');
    expect(decimalStringToMinorUnits('1.234', 'BHD')).toBe('1234');
    expect(() => decimalStringToMinorUnits('1.005', 'USD')).toThrow();
    expect(() => decimalStringToMinorUnits('abc', 'USD')).toThrow();
  });
});
