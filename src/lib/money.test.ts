import { describe, expect, it } from "vitest";
import { convertMinor, formatMinor, minorToDecimal, parseDecimal, rateToString, sumMinor, toMinor } from "./money";

describe("parseDecimal", () => {
  it("accepts plain decimals only", () => {
    expect(parseDecimal("1234.50")).toEqual({ int: 123450n, scale: 2 });
    expect(parseDecimal("7")).toEqual({ int: 7n, scale: 0 });
  });
  it.each(["1,234.50", "-5", "1e3", "", "12.", ".5", "abc", "12.3.4"])("rejects %j", (bad) => {
    expect(parseDecimal(bad)).toBeNull();
  });
});

describe("toMinor", () => {
  it("respects each currency's exponent", () => {
    expect(toMinor("1234.5", "INR")).toBe(123450n);
    expect(toMinor("1980", "JPY")).toBe(1980n);
    expect(toMinor("1.234", "KWD")).toBe(1234n);
  });
  it("rounds extra decimals half-up", () => {
    expect(toMinor("0.125", "USD")).toBe(13n);
    expect(toMinor("0.124", "USD")).toBe(12n);
    expect(toMinor("1980.5", "JPY")).toBe(1981n);
  });
});

describe("convertMinor", () => {
  it("converts without floating point drift", () => {
    // 0.1 + 0.2 style traps: 19.99 EUR at 104.13 = 2081.5587 → 2081.56 INR
    expect(convertMinor(1999n, "EUR", "104.13", "INR")).toBe(208156n);
  });
  it("handles currencies with different exponents", () => {
    expect(convertMinor(1980n, "JPY", "0.5571", "INR")).toBe(110306n); // 1103.058 → 1103.06
    expect(convertMinor(10000n, "INR", "1.795", "JPY")).toBe(180n); // 179.5 → 180
  });
  it("is the identity at rate 1", () => {
    expect(convertMinor(4599n, "USD", "1", "USD")).toBe(4599n);
  });
  it("refuses a zero or malformed rate", () => {
    expect(convertMinor(100n, "USD", "0", "INR")).toBeNull();
    expect(convertMinor(100n, "USD", "abc", "INR")).toBeNull();
  });
});

describe("formatting", () => {
  it("round-trips through minor units", () => {
    expect(minorToDecimal(123450n, "INR")).toBe("1234.50");
    expect(minorToDecimal(5n, "USD")).toBe("0.05");
    expect(minorToDecimal(1980n, "JPY")).toBe("1980");
  });
  it("groups thousands", () => {
    expect(formatMinor(123456789n, "USD")).toBe("1,234,567.89 USD");
  });
  it("sums exactly", () => {
    expect(sumMinor([10n, 20n, 30n])).toBe(60n);
    expect(sumMinor([])).toBe(0n);
  });
});

describe("rateToString", () => {
  it("never emits exponent notation", () => {
    expect(rateToString(104.13)).toBe("104.13");
    expect(rateToString(0.0000612)).toBe("0.0000612");
    expect(rateToString(1)).toBe("1");
  });
  it("rejects junk", () => {
    expect(rateToString(0)).toBeNull();
    expect(rateToString(Number.NaN)).toBeNull();
    expect(rateToString(-2)).toBeNull();
  });
});
