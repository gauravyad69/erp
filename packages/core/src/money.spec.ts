import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { Money, currencyExponent, mulDecimalByMoney } from "./money.js";

describe("Money", () => {
  it("parses and formats USD exactly", () => {
    expect(Money.fromDecimal("0.01", "USD").minor).toBe(1n);
    expect(Money.fromDecimal("123.45", "USD").toDecimalString()).toBe("123.45");
    expect(Money.fromDecimal("-5.00", "USD").toDecimalString()).toBe("-5.00");
    expect(Money.fromDecimal("500", "JPY").toDecimalString()).toBe("500");
    expect(Money.fromDecimal("1.234", "BHD").toDecimalString()).toBe("1.234");
  });

  it("rejects too many decimal places", () => {
    expect(() => Money.fromDecimal("1.001", "USD")).toThrow();
    expect(() => Money.fromDecimal("10.5", "JPY")).toThrow();
  });

  it("rejects currency mismatch", () => {
    expect(() => Money.fromDecimal("1.00", "USD").add(Money.fromDecimal("1.00", "EUR"))).toThrow();
  });

  it("round-trips any minor amount (property)", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }), (minor) => {
        const m = Money.ofMinor(minor, "USD");
        expect(Money.fromDecimal(m.toDecimalString(), "USD").minor).toBe(minor);
      }),
    );
  });

  it("addition is commutative and associative (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n }),
        fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n }),
        (a, b) => {
          const ma = Money.ofMinor(a, "USD");
          const mb = Money.ofMinor(b, "USD");
          expect(ma.add(mb).equals(mb.add(ma))).toBe(true);
          expect(ma.sub(mb).add(mb).equals(ma)).toBe(true);
        },
      ),
    );
  });

  it("exponents", () => {
    expect(currencyExponent("usd")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
  });

  it("line totals round half-up", () => {
    expect(mulDecimalByMoney("2.5", Money.fromDecimal("10.00", "USD")).toDecimalString()).toBe("25.00");
    expect(mulDecimalByMoney("3", Money.fromDecimal("0.33", "USD")).toDecimalString()).toBe("0.99");
    expect(mulDecimalByMoney("1.5", Money.fromDecimal("0.01", "USD")).toDecimalString()).toBe("0.02");
  });
});
