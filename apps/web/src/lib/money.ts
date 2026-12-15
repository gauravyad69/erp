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
