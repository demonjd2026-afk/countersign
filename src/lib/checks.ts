import { CURRENCIES, isAmount, isCurrency, minorToDecimal, parseDecimal, toMinor } from "./money";
import type { Extraction, Field, Fields, LineItem, TraceStep } from "./schema";

/**
 * The countersigning step.
 *
 * A vision model is good at reading and bad at knowing when it has misread. So its output
 * is treated as testimony, and every field has to survive checks that are written in code:
 *
 *  1. Grounding  — the normalised value must be derivable from the characters the model
 *                  says it saw. "Total 1240.00" with raw text "€ 12,40" does not pass.
 *  2. Validity   — dates must exist, currencies must be ISO 4217, amounts must parse.
 *  3. Blank-out  — anything the model itself is unsure of is emptied, not kept. An empty
 *                  cell the user fills in is cheaper than a wrong number nobody notices.
 *  4. Arithmetic — when line items are printed, they must add up to the printed total.
 */

/** Below this the value is discarded and the field is left empty for the user. */
export const BLANK_BELOW = 0.45;
/** A value that fails a code check can never be shown as more certain than this. */
const UNVERIFIED_CAP = 0.55;
/** Variance-of-Laplacian under this means the photo is visibly out of focus. */
export const SHARPNESS_FLOOR = 60;

/**
 * Every way the printed characters can be read as a number. "1.234,50" has one reading;
 * "1.234" has two (one thousand two hundred thirty-four, or 1.234 in a three-decimal currency).
 */
export function printedReadings(raw: string): string[] {
  const token = raw.match(/\d[\d.,'\u00a0 ]*\d|\d/g)?.sort((x, y) => y.length - x.length)[0];
  if (!token) return [];
  const digits = token.replace(/\D/g, "");
  const tail = /[.,](\d+)$/.exec(token);
  if (!tail) return [digits];
  const decimals = tail[1]!.length;
  const asDecimal = `${digits.slice(0, -decimals) || "0"}.${digits.slice(-decimals)}`;
  // Three digits after the last separator is normally a thousands group.
  return decimals === 3 ? [digits, asDecimal] : [asDecimal];
}

const sameNumber = (a: string, b: string): boolean => {
  const [x, y] = [parseDecimal(a), parseDecimal(b)];
  if (!x || !y) return false;
  const scale = Math.max(x.scale, y.scale);
  return x.int * 10n ** BigInt(scale - x.scale) === y.int * 10n ** BigInt(scale - y.scale);
};

/** True when the amount equals a number actually printed in `raw`, under any separator convention. */
export function amountIsGrounded(value: string, raw: string | null): boolean {
  if (!raw) return false;
  // The sign is checked by the reader, not here: refunds are printed as "-12.50", "(12.50)" or "12.50 CR".
  const magnitude = value.trim().replace(/^-/, "");
  return printedReadings(raw).some((reading) => sameNumber(reading, magnitude));
}

const MONTHS = [
  ["jan", "ene", "janv", "gen", "1月"],
  ["feb", "fév", "fev", "2月"],
  ["mar", "mär", "3月"],
  ["apr", "abr", "avr", "4月"],
  ["may", "mai", "mag", "5月"],
  ["jun", "juin", "giu", "6月"],
  ["jul", "juil", "lug", "7月"],
  ["aug", "ago", "aoû", "aou", "8月"],
  ["sep", "set", "9月"],
  ["oct", "okt", "ott", "10月"],
  ["nov", "11月"],
  ["dec", "dez", "dic", "déc", "12月"],
];

export function isRealDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** True when the day, month and year of an ISO date can all be found in the printed text. */
export function dateIsGrounded(iso: string, raw: string | null): boolean {
  if (!raw || !isRealDate(iso)) return false;
  const [y, mo, d] = iso.split("-").map(Number) as [number, number, number];
  const text = raw.toLowerCase();
  const numbers = (text.match(/\d+/g) ?? []).map(Number);
  const hasYear = numbers.includes(y) || numbers.includes(y % 100);
  const hasDay = numbers.includes(d);
  const hasMonth = numbers.includes(mo) || (MONTHS[mo - 1] ?? []).some((name) => text.includes(name));
  // dd/mm/yy with equal day and month needs the number to appear twice.
  if (hasYear && hasDay && hasMonth && d === mo && !MONTHS[mo - 1]!.some((n) => text.includes(n))) {
    return numbers.filter((n) => n === d).length >= 2;
  }
  return hasYear && hasDay && hasMonth;
}

function emptyField(reason: string): Field {
  return { value: null, raw: null, confidence: 0, source: "ai", reasons: [reason] };
}

interface Read {
  value: string | null;
  raw?: string | null;
  confidence: number;
}

function settle(read: Read, check: (value: string) => string | null, quality: number): Field {
  if (read.value === null || read.value === "") return emptyField("Not found on the receipt.");
  if (read.confidence < BLANK_BELOW) {
    return emptyField("The model could not read this reliably, so it was left empty rather than guessed.");
  }
  const reasons: string[] = [];
  let confidence = read.confidence * quality;
  if (quality < 1) reasons.push("The photo is out of focus, which lowers confidence in every field.");
  const problem = check(read.value);
  if (problem) {
    confidence = Math.min(confidence, UNVERIFIED_CAP);
    reasons.push(problem);
  } else {
    reasons.push("Matches the text printed on the receipt.");
  }
  return { value: read.value, raw: read.raw ?? null, confidence, source: "ai", reasons };
}

export interface CheckResult {
  fields: Fields;
  lineItems: LineItem[];
  trace: TraceStep[];
}

export function countersign(x: Extraction, sharpness: number | null, today: string): CheckResult {
  const trace: TraceStep[] = [];
  const blurry = sharpness !== null && sharpness < SHARPNESS_FLOOR;
  const quality = blurry ? 0.8 : 1;
  if (sharpness !== null) {
    trace.push({
      tool: "image-quality",
      label: "Measured focus",
      detail: blurry
        ? `Sharpness ${sharpness.toFixed(0)} is under ${SHARPNESS_FLOOR}: the photo is out of focus.`
        : `Sharpness ${sharpness.toFixed(0)}: in focus.`,
      ok: !blurry,
    });
  }

  if (!x.is_receipt || x.legibility === "unreadable") {
    const why = !x.is_receipt
      ? "This does not look like a receipt or invoice."
      : "The receipt could not be read, so no field was filled in.";
    const fields = Object.fromEntries(
      (["merchant", "date", "total", "currency", "tax", "category"] as const).map((k) => [k, emptyField(why)]),
    ) as Fields;
    trace.push({ tool: "grounding-check", label: "Stopped before extraction", detail: why, ok: false });
    return { fields, lineItems: [], trace };
  }

  const fields: Fields = {
    merchant: settle(x.merchant, () => null, quality),
    date: settle(
      x.date,
      (v) => {
        if (!isRealDate(v)) return "This is not a real calendar date.";
        if (v > today) return "This date is in the future.";
        if (v < "2000-01-01") return "This date is implausibly old.";
        return dateIsGrounded(v, x.date.raw) ? null : "The date could not be matched to the printed text.";
      },
      quality,
    ),
    total: settle(
      x.total,
      (v) => {
        if (!isAmount(v)) return "The total is not a plain number.";
        return amountIsGrounded(v, x.total.raw) ? null : "The total's digits do not match the printed text.";
      },
      quality,
    ),
    currency: settle(
      { ...x.currency, value: x.currency.value?.toUpperCase() ?? null },
      (v) => (isCurrency(v) ? null : "Unknown currency code."),
      quality,
    ),
    tax: settle(
      x.tax,
      (v) => {
        if (!isAmount(v)) return "The tax is not a plain number.";
        return amountIsGrounded(v, x.tax.raw) ? null : "The tax digits do not match the printed text.";
      },
      quality,
    ),
    category: settle({ value: x.category.value, confidence: x.category.confidence }, () => null, quality),
  };

  // A value that is not usable as data is removed, not carried forward with a warning.
  if (fields.total.value && !isAmount(fields.total.value)) fields.total = emptyField("The total was not a plain number.");
  if (fields.tax.value && !isAmount(fields.tax.value)) fields.tax = emptyField("The tax was not a plain number.");
  if (fields.date.value && !isRealDate(fields.date.value)) fields.date = emptyField("The date was not a real calendar date.");
  if (fields.currency.value && !isCurrency(fields.currency.value)) {
    fields.currency = emptyField(`"${fields.currency.value}" is not a currency this app can convert.`);
  }
  if (fields.tax.value && fields.total.value && Math.abs(Number(fields.tax.value)) > Math.abs(Number(fields.total.value))) {
    fields.tax = emptyField("The tax read was larger than the total, so it was discarded.");
  }
  if (fields.total.value?.trim().startsWith("-")) {
    fields.total.reasons.push("Read as a refund or credit, so it counts as a negative amount.");
  }
  fields.category.reasons = fields.category.value ? ["Chosen by the model from the merchant and items."] : fields.category.reasons;
  fields.merchant.reasons = fields.merchant.value ? ["Read from the receipt header."] : fields.merchant.reasons;

  const grounded = (["date", "total", "tax"] as const).filter(
    (k) => fields[k].value && fields[k].reasons.includes("Matches the text printed on the receipt."),
  );
  const failed = (["date", "total", "tax"] as const).filter(
    (k) => fields[k].value && !fields[k].reasons.includes("Matches the text printed on the receipt."),
  );
  trace.push({
    tool: "grounding-check",
    label: "Compared values with printed text",
    detail:
      failed.length === 0
        ? `Verified against the receipt: ${grounded.join(", ") || "nothing to verify"}.`
        : `Could not verify: ${failed.join(", ")}. Confidence capped.`,
    ok: failed.length === 0,
  });

  const lineItems = x.line_items.map((li) => ({
    description: li.description,
    amount: li.amount && isAmount(li.amount) ? li.amount : null,
    restricted: li.restricted,
  }));
  const arithmetic = checkArithmetic(fields, lineItems);
  if (arithmetic) trace.push(arithmetic.step);

  return { fields, lineItems, trace };
}

export interface ArithmeticResult {
  matches: boolean;
  /** Printed total minus the sum of line items, as a signed decimal string. */
  difference: string;
  step: TraceStep;
}

/** Re-add the printed line items and compare with the printed total. */
export function checkArithmetic(fields: Fields, lineItems: LineItem[]): ArithmeticResult | null {
  const currency = fields.currency.value ?? "USD";
  const total = fields.total.value ? toMinor(fields.total.value, currency) : null;
  const priced = lineItems.filter((li) => li.amount !== null);
  if (total === null || priced.length === 0 || priced.length !== lineItems.length) return null;

  let sum = 0n;
  for (const li of priced) sum += toMinor(li.amount!, currency) ?? 0n;
  const tax = fields.tax.value ? (toMinor(fields.tax.value, currency) ?? 0n) : 0n;
  // Receipts print tax either inside the line prices or on top of them; both are legitimate.
  // Cash totals are often rounded to the nearest 5 or 10 minor units (Malaysia, Switzerland,
  // Canada), so a gap that small is rounding, not a discrepancy.
  const ROUNDING = currency in CURRENCIES && CURRENCIES[currency]!.exp >= 2 ? 5n : 0n;
  const near = (a: bigint, b: bigint) => (a > b ? a - b : b - a) <= ROUNDING;
  const matches = near(sum, total) || near(sum + tax, total);
  // Report the gap under whichever reading (tax inside or on top) comes closest.
  const abs = (v: bigint) => (v < 0n ? -v : v);
  const diff = abs(total - sum - tax) < abs(total - sum) ? total - sum - tax : total - sum;
  const difference = minorToDecimal(diff, currency);
  return {
    matches,
    difference,
    step: {
      tool: "arithmetic-check",
      label: "Re-added the line items",
      detail: matches
        ? `${priced.length} line items add up to the printed total.`
        : `Line items and the printed total differ by ${difference} ${currency}.`,
      ok: matches,
    },
  };
}
