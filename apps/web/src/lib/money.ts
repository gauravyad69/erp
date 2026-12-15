/**
 * Decimal-string helpers for display totals.
 *
 * Money arrives from the API as decimal strings (e.g. "123.45"). Per repo
 * rules floats (`number` arithmetic) are forbidden for money, so totals are
 * computed by scaling each decimal string to an integer `bigint` at a common
 * scale, summing the bigints, and formatting back to a decimal string.
 */

interface ParsedDecimal {
  negative: boolean;
  intPart: string;
  fracPart: string;
}

function parseDecimal(value: string): ParsedDecimal {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid decimal amount: ${value}`);
  }
  return {
    negative: match[1] === '-',
    intPart: match[2] ?? '0',
    fracPart: match[3] ?? '',
  };
}

function toScaledBigInt(parsed: ParsedDecimal, scale: number): bigint {
  const frac = parsed.fracPart.padEnd(scale, '0').slice(0, scale);
  const scaled = BigInt(parsed.intPart) * 10n ** BigInt(scale) + BigInt(frac || '0');
  return parsed.negative ? -scaled : scaled;
}

function fromScaledBigInt(scaled: bigint, scale: number): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const digits = abs.toString();
  if (scale === 0) {
    return `${negative ? '-' : ''}${digits}`;
  }
  const padded = digits.padStart(scale + 1, '0');
  const intPart = padded.slice(0, padded.length - scale);
  const fracPart = padded.slice(padded.length - scale);
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}

/**
 * Render a decimal string with at least `minScale` fraction digits,
 * without losing any extra precision present in the input.
 */
export function formatDecimalString(value: string, minScale = 2): string {
  const parsed = parseDecimal(value);
  const scale = Math.max(minScale, parsed.fracPart.length);
  return fromScaledBigInt(toScaledBigInt(parsed, scale), scale);
}

/** Sum decimal strings exactly (no floats); result keeps the widest scale seen, minimum 2. */
export function sumDecimalStrings(values: readonly string[]): string {
  const parsedValues = values.map((value) => parseDecimal(value));
  const scale = parsedValues.reduce((max, parsed) => Math.max(max, parsed.fracPart.length, 2), 2);
  const total = parsedValues.reduce((acc, parsed) => acc + toScaledBigInt(parsed, scale), 0n);
  return fromScaledBigInt(total, scale);
}

/** True when two decimal strings denote the same amount, regardless of scale. */
export function decimalStringsEqual(a: string, b: string): boolean {
  const parsedA = parseDecimal(a);
  const parsedB = parseDecimal(b);
  const scale = Math.max(parsedA.fracPart.length, parsedB.fracPart.length);
  return toScaledBigInt(parsedA, scale) === toScaledBigInt(parsedB, scale);
}

/**
 * Minor-unit exponents for the currencies that differ from the ISO default
 * of 2 (mirrors `currencyExponent` in packages/core): JPY/KRW/VND have no
 * minor unit, BHD/IQD/JOD/KWD/OMR/TND use thousandths.
 */
const CURRENCY_EXPONENTS: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  VND: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  OMR: 3,
  TND: 3,
};

export function currencyExponent(currency: string): number {
  return CURRENCY_EXPONENTS[(currency || 'USD').toUpperCase()] ?? 2;
}

/**
 * Convert an integer minor-unit string (e.g. "129900" for $1299.00) to its
 * decimal string by inserting the decimal point per the currency exponent.
 * String manipulation only — never parsed through a float.
 */
export function minorToDecimalString(minor: string, currency: string): string {
  const raw = String(minor).trim();
  if (!/^[+-]?\d+$/.test(raw)) {
    throw new Error(`Invalid minor amount: ${minor}`);
  }
  const digits = raw.replace(/^[+-]/, '').replace(/^0+(?=\d)/, '');
  const negative = raw.startsWith('-') && digits !== '0';
  const exponent = currencyExponent(currency);
  if (exponent === 0) {
    return `${negative ? '-' : ''}${digits}`;
  }
  const padded = digits.padStart(exponent + 1, '0');
  const intPart = padded.slice(0, padded.length - exponent);
  const fracPart = padded.slice(padded.length - exponent);
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}

/** Format integer minor units for display, e.g. ("129900", "USD") -> "1299.00". */
export function formatMinorUnits(minor: string, currency: string): string {
  return formatDecimalString(minorToDecimalString(minor, currency), currencyExponent(currency));
}

/**
 * Convert a decimal string (e.g. "1299.00") to integer minor units as a
 * string by scaling per the currency exponent — string/bigint only, never
 * floats. Throws when the value carries non-zero precision beyond the
 * currency's minor unit (no silent rounding).
 */
export function decimalStringToMinorUnits(value: string, currency: string): string {
  const parsed = parseDecimal(value);
  const exponent = currencyExponent(currency);
  if (parsed.fracPart.length > exponent) {
    const extra = parsed.fracPart.slice(exponent);
    if (/[1-9]/.test(extra)) {
      throw new Error(`Invalid decimal amount: ${value}`);
    }
  }
  return toScaledBigInt(parsed, exponent).toString();
}
