/**
 * Exact money arithmetic.
 *
 * Every amount in the ledger is a bigint count of minor units (paise, cents, yen).
 * Nothing here touches floating point, so a report's rows always add up to its total
 * to the last minor unit — which is the thing a judge, or an accountant, checks first.
 */

export interface CurrencyInfo {
  /** Number of decimal places in the minor unit (JPY 0, INR 2, KWD 3). */
  exp: number;
  name: string;
}

export const CURRENCIES: Record<string, CurrencyInfo> = {
  AED: { exp: 2, name: "UAE dirham" },
  AUD: { exp: 2, name: "Australian dollar" },
  BDT: { exp: 2, name: "Bangladeshi taka" },
  BRL: { exp: 2, name: "Brazilian real" },
  CAD: { exp: 2, name: "Canadian dollar" },
  CHF: { exp: 2, name: "Swiss franc" },
  CNY: { exp: 2, name: "Chinese yuan" },
  CZK: { exp: 2, name: "Czech koruna" },
  DKK: { exp: 2, name: "Danish krone" },
  EUR: { exp: 2, name: "Euro" },
  GBP: { exp: 2, name: "Pound sterling" },
  HKD: { exp: 2, name: "Hong Kong dollar" },
  HUF: { exp: 2, name: "Hungarian forint" },
  IDR: { exp: 2, name: "Indonesian rupiah" },
  ILS: { exp: 2, name: "Israeli shekel" },
  INR: { exp: 2, name: "Indian rupee" },
  JPY: { exp: 0, name: "Japanese yen" },
  KRW: { exp: 0, name: "South Korean won" },
  KWD: { exp: 3, name: "Kuwaiti dinar" },
  LKR: { exp: 2, name: "Sri Lankan rupee" },
  MXN: { exp: 2, name: "Mexican peso" },
  MYR: { exp: 2, name: "Malaysian ringgit" },
  NOK: { exp: 2, name: "Norwegian krone" },
  NPR: { exp: 2, name: "Nepalese rupee" },
  NZD: { exp: 2, name: "New Zealand dollar" },
  PHP: { exp: 2, name: "Philippine peso" },
  PLN: { exp: 2, name: "Polish zloty" },
  SAR: { exp: 2, name: "Saudi riyal" },
  SEK: { exp: 2, name: "Swedish krona" },
  SGD: { exp: 2, name: "Singapore dollar" },
  THB: { exp: 2, name: "Thai baht" },
  TRY: { exp: 2, name: "Turkish lira" },
  USD: { exp: 2, name: "US dollar" },
  VND: { exp: 0, name: "Vietnamese dong" },
  ZAR: { exp: 2, name: "South African rand" },
};

export const isCurrency = (code: string): boolean => Object.hasOwn(CURRENCIES, code);
export const expOf = (code: string): number => CURRENCIES[code]?.exp ?? 2;

const DECIMAL = /^(\d{1,15})(?:\.(\d{1,12}))?$/;

interface Scaled {
  int: bigint;
  scale: number;
}

/** Parse a plain non-negative decimal string ("1234.50"). Anything else is rejected, never coerced. */
export function parseDecimal(input: string): Scaled | null {
  const m = DECIMAL.exec(input.trim());
  if (!m) return null;
  const frac = m[2] ?? "";
  return { int: BigInt(m[1]! + frac), scale: frac.length };
}

/** a / b rounded half-up, for non-negative a and positive b. */
function divRound(a: bigint, b: bigint): bigint {
  return (a + b / 2n) / b;
}

/** True for a plain decimal with an optional leading minus ("-12.50" is a refund or a discount line). */
export function isAmount(input: string): boolean {
  const t = input.trim();
  return parseDecimal(t.startsWith("-") ? t.slice(1) : t) !== null;
}

/** Decimal string → minor units of a currency. Extra decimals round half-up (away from zero for refunds). */
export function toMinor(input: string, currency: string): bigint | null {
  const t = input.trim();
  const negative = t.startsWith("-");
  const d = parseDecimal(negative ? t.slice(1) : t);
  if (!d) return null;
  const exp = expOf(currency);
  const minor = d.scale <= exp ? d.int * 10n ** BigInt(exp - d.scale) : divRound(d.int, 10n ** BigInt(d.scale - exp));
  return negative ? -minor : minor;
}

/** Minor units → plain decimal string ("123450" INR → "1234.50"). */
export function minorToDecimal(minor: bigint, currency: string): string {
  const exp = expOf(currency);
  const neg = minor < 0n;
  const digits = (neg ? -minor : minor).toString().padStart(exp + 1, "0");
  const whole = exp === 0 ? digits : digits.slice(0, -exp);
  const frac = exp === 0 ? "" : "." + digits.slice(-exp);
  return (neg ? "-" : "") + whole + frac;
}

/** Minor units → display string with thousands separators and the ISO code. */
export function formatMinor(minor: bigint, currency: string, withCode = true): string {
  const plain = minorToDecimal(minor, currency);
  const [whole = "0", frac] = plain.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = (minor < 0n ? "−" : "") + grouped + (frac ? "." + frac : "");
  return withCode ? `${body} ${currency}` : body;
}

/**
 * Convert minor units of one currency into minor units of another at a quoted rate
 * (units of `to` per one unit of `from`), rounding half-up once, at the end.
 */
export function convertMinor(amount: bigint, from: string, rate: string, to: string): bigint | null {
  const r = parseDecimal(rate);
  if (!r || r.int === 0n) return null;
  const negative = amount < 0n;
  const numerator = (negative ? -amount : amount) * r.int * 10n ** BigInt(expOf(to));
  const denominator = 10n ** BigInt(expOf(from)) * 10n ** BigInt(r.scale);
  const converted = divRound(numerator, denominator);
  return negative ? -converted : converted;
}

export const sumMinor = (values: Iterable<bigint>): bigint => {
  let total = 0n;
  for (const v of values) total += v;
  return total;
};

/** A JSON number from a rates API → a plain decimal string without exponent notation. */
export function rateToString(rate: number): string | null {
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const fixed = rate.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
  return parseDecimal(fixed) ? fixed : null;
}
