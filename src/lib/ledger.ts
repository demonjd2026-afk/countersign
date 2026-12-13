import { checkArithmetic } from "./checks";
import { findDuplicates } from "./duplicates";
import { convertMinor, sumMinor, toMinor } from "./money";
import { checkPolicy, type Policy } from "./policy";
import type { Flag, RateQuote, Receipt } from "./schema";
import { SHARPNESS_FLOOR } from "./checks";

/**
 * The ledger is derived, never stored: given the receipts, the exchange rates fetched so
 * far and the user's settings, this recomputes every flag, conversion and total. Editing
 * one field therefore cannot leave a stale total anywhere.
 */

export type RateState = { status: "ok"; quote: RateQuote } | { status: "loading" } | { status: "error"; message: string };
export type RateBook = Record<string, RateState>;

export const rateKey = (date: string, from: string, to: string): string => `${date}|${from}|${to}`;

export interface Row {
  receipt: Receipt;
  flags: Flag[];
  duplicateOf: string | null;
  /** Total in the receipt's own currency, minor units. */
  originalMinor: bigint | null;
  /** Total in the report currency, minor units. */
  convertedMinor: bigint | null;
  taxConvertedMinor: bigint | null;
  quote: RateQuote | null;
  /** Counted in the report total. False for duplicates, unreadable receipts and unconverted amounts. */
  counted: boolean;
}

export interface Ledger {
  rows: Row[];
  totalMinor: bigint;
  taxMinor: bigint;
  counted: number;
  needsAttention: number;
  /** Rates the UI still has to fetch: [date, from, to]. */
  missingRates: Array<[string, string, string]>;
}

export interface Settings {
  reportCurrency: string;
  policy: Policy;
  /** People sharing the costs. Fewer than two means the report is not being split. */
  people?: string[];
}

export function deriveLedger(receipts: Receipt[], rates: RateBook, settings: Settings, today: string): Ledger {
  const duplicates = findDuplicates(receipts.filter((r) => r.status === "done"));
  const missingRates: Ledger["missingRates"] = [];
  const to = settings.reportCurrency;

  const rows = receipts.map((receipt): Row => {
    const flags: Flag[] = [];
    const f = receipt.fields;
    const base: Row = {
      receipt,
      flags,
      duplicateOf: null,
      originalMinor: null,
      convertedMinor: null,
      taxConvertedMinor: null,
      quote: null,
      counted: false,
    };
    if (receipt.status !== "done" || !f) return base;

    if (!receipt.isReceipt) {
      flags.push({ code: "not_receipt", severity: "block", message: "This file does not look like a receipt or invoice." });
    } else if (receipt.legibility === "unreadable" && !(["merchant", "date", "total", "currency"] as const).every((k) => f[k].source === "user" && f[k].value)) {
      flags.push({ code: "unreadable", severity: "block", message: "Unreadable. Nothing was guessed; retake the photo or type the fields in." });
    } else if (receipt.legibility === "partial") {
      flags.push({ code: "blurry", severity: "warn", message: "Only partly readable (blurry or cropped). Check every field against the image." });
    } else if (receipt.sharpness !== null && receipt.sharpness < SHARPNESS_FLOOR) {
      flags.push({ code: "blurry", severity: "warn", message: "The photo is out of focus. Check every field against the image." });
    }

    const readable = receipt.isReceipt && receipt.legibility !== "unreadable";
    for (const key of ["merchant", "date", "total", "currency"] as const) {
      // An unreadable receipt already says so once; listing each empty field adds nothing.
      const typedIn = Object.values(f).some((field) => field.source === "user");
      if (!f[key].value && (readable || typedIn)) flags.push({ code: "missing", severity: "block", field: key, message: `Missing ${key}. Fill it in to count this receipt.` });
    }
    if (f.date.value && f.date.value > today && f.date.source === "ai") {
      flags.push({ code: "date", severity: "warn", field: "date", message: "The date is in the future." });
    }

    const arithmetic = checkArithmetic(f, receipt.lineItems);
    if (arithmetic && !arithmetic.matches) {
      flags.push({
        code: "mismatch",
        severity: "warn",
        field: "total",
        message: `Line items do not add up to the total (off by ${arithmetic.difference} ${f.currency.value ?? ""}).`.replace(" )", ")"),
      });
    }

    const hit = duplicates.get(receipt.id);
    if (hit) {
      base.duplicateOf = hit.of;
      const original = receipts.find((r) => r.id === hit.of);
      flags.push({
        code: "duplicate",
        severity: receipt.keepDuplicate ? "warn" : "block",
        message: `Looks like a duplicate of ${original?.fileName ?? "an earlier receipt"}: ${hit.reason}.${receipt.keepDuplicate ? " Counted anyway at your request." : " Left out of the total."}`,
      });
    }

    const from = f.currency.value;
    if (f.total.value && from) base.originalMinor = toMinor(f.total.value, from);

    if (base.originalMinor !== null && from && f.date.value) {
      if (from === to) {
        base.quote = { rate: "1", rateDate: f.date.value, source: "same currency" };
      } else {
        const state = rates[rateKey(f.date.value, from, to)];
        if (!state) missingRates.push([f.date.value, from, to]);
        else if (state.status === "ok") base.quote = state.quote;
        else if (state.status === "error") {
          flags.push({ code: "no_rate", severity: "block", message: `No exchange rate for ${from} to ${to} on ${f.date.value}: ${state.message}` });
        }
      }
      if (base.quote) {
        base.convertedMinor = convertMinor(base.originalMinor, from, base.quote.rate, to);
        const tax = f.tax.value ? toMinor(f.tax.value, from) : null;
        base.taxConvertedMinor = tax !== null ? convertMinor(tax, from, base.quote.rate, to) : null;
      }
    }

    flags.push(...checkPolicy(receipt, base.convertedMinor, to, settings.policy, today));
    base.counted = base.convertedMinor !== null && !flags.some((fl) => fl.severity === "block");
    return base;
  });

  const counted = rows.filter((r) => r.counted);
  return {
    rows,
    totalMinor: sumMinor(counted.map((r) => r.convertedMinor!)),
    taxMinor: sumMinor(counted.map((r) => r.taxConvertedMinor ?? 0n)),
    counted: counted.length,
    needsAttention: rows.filter((r) => r.flags.length > 0 || r.receipt.status === "error").length,
    missingRates,
  };
}
