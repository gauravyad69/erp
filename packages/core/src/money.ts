/**
 * Money value object.
 * Invariants: amounts are integer minor units (bigint). Never use float for money.
 * Currency exponent: minor units per major unit (USD/EUR=2, JPY=0, BHD=3).
 */
const EXPONENTS: Record<string, number> = {
  JPY: 0, KRW: 0, VND: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, OMR: 3, TND: 3,
};

export function currencyExponent(currency: string): number {
  const code = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error(`Invalid currency code: ${currency}`);
  return EXPONENTS[code] ?? 2;
}

export class Money {
  private constructor(
    public readonly minor: bigint,
    public readonly currency: string,
  ) {
    this.currency = currency.toUpperCase();
    currencyExponent(this.currency);
  }

  static ofMinor(minor: bigint, currency: string): Money {
    return new Money(minor, currency);
  }

  static zero(currency: string): Money {
    return new Money(0n, currency);
  }

  /** Parse a decimal string like "123.45" (configurable sign) into minor units, exactly. */
  static fromDecimal(value: string, currency: string): Money {
    const exp = currencyExponent(currency);
    const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
    if (!m) throw new Error(`Invalid decimal amount: ${value}`);
    const [, sign, intPart, fracRaw = ""] = m as unknown as [string, string, string, string];
    if (fracRaw.length > exp) {
      throw new Error(`Amount ${value} has more than ${exp} decimal places for ${currency}`);
    }
    const frac = fracRaw.padEnd(exp, "0");
    const minor = BigInt(intPart) * 10n ** BigInt(exp) + BigInt(frac || "0");
    return new Money(sign === "-" ? -minor : minor, currency);
  }

  private assertSameCurrency(other: Money): void {
    if (this.currency !== other.currency) {
      throw new Error(`Currency mismatch: ${this.currency} vs ${other.currency}`);
    }
  }

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.minor + other.minor, this.currency);
  }

  sub(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.minor - other.minor, this.currency);
  }

  neg(): Money {
    return new Money(-this.minor, this.currency);
  }

  mul(quantity: bigint): Money {
    return new Money(this.minor * quantity, this.currency);
  }

  isZero(): boolean {
    return this.minor === 0n;
  }

  isNegative(): boolean {
    return this.minor < 0n;
  }

  cmp(other: Money): number {
    this.assertSameCurrency(other);
    return this.minor < other.minor ? -1 : this.minor > other.minor ? 1 : 0;
  }

  equals(other: Money): boolean {
    return this.currency === other.currency && this.minor === other.minor;
  }

  /** Canonical decimal string, e.g. 12345n USD minor -> "123.45"; 500n JPY -> "500". */
  toDecimalString(): string {
    const exp = currencyExponent(this.currency);
    const neg = this.minor < 0n;
    const abs = neg ? -this.minor : this.minor;
    const digits = abs.toString();
    if (exp === 0) return (neg ? "-" : "") + digits;
    const padded = digits.padStart(exp + 1, "0");
    const intPart = padded.slice(0, padded.length - exp);
    const fracPart = padded.slice(padded.length - exp);
    return `${neg ? "-" : ""}${intPart}.${fracPart}`;
  }

  toJSON(): { amount: string; currency: string } {
    return { amount: this.toDecimalString(), currency: this.currency };
  }
}

/** Decimal string -> scaled bigint (default scale 10^4, matching numeric(19,4) quantities). Truncates beyond scale. */
export function parseDecimalScaled(value: string, scale = 4): bigint {
  const m = new RegExp(`^(-?)(\\d+)(?:\\.(\\d+))?$`).exec(value.trim());
  if (!m) throw new Error(`Invalid decimal: ${value}`);
  const frac = (m[3] ?? "").padEnd(scale, "0").slice(0, scale);
  const scaled = BigInt(m[2] ?? "0") * 10n ** BigInt(scale) + BigInt(frac || "0");
  return m[1] === "-" ? -scaled : scaled;
}

/** Scaled bigint -> canonical decimal string with exactly `scale` fractional digits (trimmed not applied). */
export function formatScaled(scaled: bigint, scale = 4): string {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const digits = abs.toString().padStart(scale + 1, "0");
  if (scale === 0) return (neg ? "-" : "") + digits;
  return `${neg ? "-" : ""}${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
}

/** Line total: quantity (decimal string, may be fractional) * unit price. Rounds half-up to minor units. */
export function mulDecimalByMoney(quantity: string, unitPrice: Money): Money {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(quantity.trim());
  if (!m) throw new Error(`Invalid quantity: ${quantity}`);
  const frac = m[2] ?? "";
  const scale = 10n ** BigInt(frac.length);
  const qtyScaled = BigInt(m[1] ?? "0") * scale + BigInt(frac || "0");
  const numerator = unitPrice.minor * qtyScaled;
  // round half up (quantities and prices are non-negative in ERP documents)
  const rounded = (numerator + scale / 2n) / scale;
  return Money.ofMinor(rounded, unitPrice.currency);
}
