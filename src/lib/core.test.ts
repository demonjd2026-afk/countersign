import { describe, expect, it } from "vitest";
import { amountIsGrounded, countersign, dateIsGrounded, isRealDate } from "./checks";
import { findDuplicates, hamming, normaliseMerchant } from "./duplicates";
import { csvCell, toCsv } from "./export";
import { deriveLedger, rateKey, type RateBook } from "./ledger";
import { DEFAULT_POLICY } from "./policy";
import { runPlan } from "./query";
import type { Extraction, Plan, Receipt } from "./schema";

const TODAY = "2026-12-13";

const read = (value: string | null, raw: string | null = value, confidence = 0.95) => ({ value, raw, confidence });

function extraction(over: Partial<Extraction> = {}): Extraction {
  return {
    is_receipt: true,
    legibility: "clear",
    language: "en",
    merchant: read("Blue Tokai Coffee"),
    date: read("2026-11-14", "14/11/2026"),
    total: read("640.00", "₹640.00"),
    currency: read("INR", "₹"),
    tax: read("30.48", "30.48"),
    category: { value: "Meals", confidence: 0.9 },
    line_items: [
      { description: "Pour over", amount: "320.00", restricted: null },
      { description: "Sandwich", amount: "320.00", restricted: null },
    ],
    notes: null,
    ...over,
  };
}

let clock = 0;
function receipt(x: Extraction, over: Partial<Receipt> = {}): Receipt {
  const checked = countersign(x, null, TODAY);
  clock += 1;
  return {
    id: `r${clock}`,
    fileName: `r${clock}.jpg`,
    mime: "image/jpeg",
    size: 1000,
    sha256: `sha-${clock}`,
    dhash: null,
    sharpness: null,
    addedAt: clock,
    status: "done",
    error: null,
    legibility: x.legibility,
    isReceipt: x.is_receipt,
    language: x.language,
    notes: null,
    fields: checked.fields,
    lineItems: checked.lineItems,
    trace: checked.trace,
    model: "test",
    keepDuplicate: false,
    ...over,
  };
}

const settings = { reportCurrency: "INR", policy: DEFAULT_POLICY };

describe("grounding", () => {
  it("accepts the same digits under any separator convention", () => {
    expect(amountIsGrounded("1234.50", "1.234,50 €")).toBe(true);
    expect(amountIsGrounded("1234.50", "$1,234.50")).toBe(true);
    expect(amountIsGrounded("1980", "¥1,980")).toBe(true);
    expect(amountIsGrounded("12.5", "12,50")).toBe(true);
    expect(amountIsGrounded("45", "45.00")).toBe(true);
  });
  it("rejects a value the printed text does not support", () => {
    expect(amountIsGrounded("1240.00", "€ 12,40")).toBe(false);
    expect(amountIsGrounded("640.00", null)).toBe(false);
    expect(amountIsGrounded("99.99", "Total")).toBe(false);
  });
  it("matches dates in numeric and written forms", () => {
    expect(dateIsGrounded("2026-11-14", "14/11/2026")).toBe(true);
    expect(dateIsGrounded("2026-11-14", "Nov 14, 26")).toBe(true);
    expect(dateIsGrounded("2026-03-05", "05.03.2026")).toBe(true);
    expect(dateIsGrounded("2026-11-14", "12/10/2026")).toBe(false);
    expect(dateIsGrounded("2026-05-05", "05/2026")).toBe(false);
  });
  it("knows real calendar dates", () => {
    expect(isRealDate("2026-02-29")).toBe(false);
    expect(isRealDate("2024-02-29")).toBe(true);
    expect(isRealDate("14/11/2026")).toBe(false);
  });
});

describe("countersign", () => {
  it("keeps verified values at the model's confidence", () => {
    const { fields } = countersign(extraction(), null, TODAY);
    expect(fields.total.value).toBe("640.00");
    expect(fields.total.confidence).toBeGreaterThan(0.9);
  });
  it("caps confidence when the value is not in the printed text", () => {
    const { fields, trace } = countersign(extraction({ total: read("6400.00", "₹640.00") }), null, TODAY);
    expect(fields.total.confidence).toBeLessThanOrEqual(0.55);
    expect(trace.some((s) => s.tool === "grounding-check" && !s.ok)).toBe(true);
  });
  it("blanks fields the model is unsure of instead of keeping a guess", () => {
    const { fields } = countersign(extraction({ total: read("640.00", "₹640.00", 0.3) }), null, TODAY);
    expect(fields.total.value).toBeNull();
  });
  it("fills nothing in for an unreadable receipt", () => {
    const { fields } = countersign(extraction({ legibility: "unreadable" }), 12, TODAY);
    expect(Object.values(fields).every((f) => f.value === null)).toBe(true);
  });
  it("drops an unknown currency and a future date is flagged down", () => {
    const { fields } = countersign(extraction({ currency: read("XXQ", "XXQ"), date: read("2027-01-01", "01/01/2027") }), null, TODAY);
    expect(fields.currency.value).toBeNull();
    expect(fields.date.confidence).toBeLessThanOrEqual(0.55);
  });
});

describe("duplicates", () => {
  it("normalises merchant names", () => {
    expect(normaliseMerchant("Café Zoë GmbH")).toBe(normaliseMerchant("cafe zoe"));
  });
  it("measures hash distance", () => {
    expect(hamming("ff00", "ff01")).toBe(1);
    expect(hamming("ff", "ff00")).toBe(Number.POSITIVE_INFINITY);
  });
  it("flags the later copy, by file, picture or purchase", () => {
    const a = receipt(extraction(), { sha256: "same" });
    const b = receipt(extraction({ merchant: read("Other") }), { sha256: "same" });
    const c = receipt(extraction({ merchant: read("blue tokai coffee pvt ltd") }));
    const d = receipt(extraction({ total: read("99.00", "99.00"), line_items: [] }), { dhash: "ffffffff00000000" });
    const e = receipt(extraction({ total: read("11.00", "11.00"), line_items: [], merchant: read("Z") }), { dhash: "ffffffff00000001" });
    const hits = findDuplicates([a, b, c, d, e]);
    expect(hits.get(b.id)?.of).toBe(a.id);
    expect(hits.get(c.id)?.reason).toContain("merchant");
    expect(hits.get(e.id)?.of).toBe(d.id);
    expect(hits.has(a.id)).toBe(false);
  });
});

describe("ledger", () => {
  const eur = () =>
    receipt(
      extraction({
        merchant: read("Bäckerei Schmidt"),
        total: read("19.99", "19,99 €"),
        currency: read("EUR", "€"),
        tax: read("1.31", "1,31"),
        line_items: [],
      }),
    );

  it("asks for rates it does not have, then converts in code", () => {
    const r = eur();
    const first = deriveLedger([r], {}, settings, TODAY);
    expect(first.missingRates).toEqual([["2026-11-14", "EUR", "INR"]]);
    expect(first.totalMinor).toBe(0n);

    const rates: RateBook = { [rateKey("2026-11-14", "EUR", "INR")]: { status: "ok", quote: { rate: "104.13", rateDate: "2026-11-14", source: "Frankfurter" } } };
    const second = deriveLedger([r], rates, settings, TODAY);
    expect(second.totalMinor).toBe(208156n);
    expect(second.rows[0]!.counted).toBe(true);
  });

  it("leaves duplicates, unreadable and unconverted receipts out of the total", () => {
    const a = receipt(extraction());
    const dup = receipt(extraction());
    const bad = receipt(extraction({ legibility: "unreadable" }));
    const noRate = eur();
    const rates: RateBook = { [rateKey("2026-11-14", "EUR", "INR")]: { status: "error", message: "provider down" } };
    const ledger = deriveLedger([a, dup, bad, noRate], rates, settings, TODAY);
    expect(ledger.totalMinor).toBe(64000n);
    expect(ledger.counted).toBe(1);
    expect(ledger.rows[1]!.flags.map((f) => f.code)).toContain("duplicate");
    expect(ledger.rows[2]!.flags.map((f) => f.code)).toContain("unreadable");
    expect(ledger.rows[3]!.flags.map((f) => f.code)).toContain("no_rate");
  });

  it("flags totals that do not match their line items", () => {
    const r = receipt(extraction({ total: read("700.00", "700.00") }));
    const ledger = deriveLedger([r], {}, settings, TODAY);
    expect(ledger.rows[0]!.flags.find((f) => f.code === "mismatch")?.message).toContain("29.52");
  });

  it("applies spending policy", () => {
    const r = receipt(extraction({ line_items: [{ description: "Kingfisher", amount: "640.00", restricted: "alcohol" }] }));
    const ledger = deriveLedger([r], {}, { reportCurrency: "INR", policy: { mealLimit: "500", flagAlcohol: true, maxAgeDays: 7 } }, TODAY);
    expect(ledger.rows[0]!.flags.filter((f) => f.code === "policy")).toHaveLength(3);
  });

  it("the exported rows add up to the exported total", () => {
    const rs = [receipt(extraction()), receipt(extraction({ merchant: read("Uber"), total: read("0.10", "0.10"), line_items: [], category: { value: "Transport", confidence: 0.9 } })), receipt(extraction({ merchant: read("Metro"), total: read("0.20", "0.20"), line_items: [], date: read("2026-11-15", "15/11/2026") }))];
    const ledger = deriveLedger(rs, {}, settings, TODAY);
    const csv = toCsv(ledger, "INR");
    const lines = csv.split("\r\n");
    const start = lines.findIndex((l) => l.startsWith("No.,Date")) + 1;
    expect(lines[0]).toContain("Expense report");
    const body = lines.slice(start, start + 3).map((l) => l.split(",")[10]!);
    const cents = body.reduce((sum, v) => sum + Math.round(Number(v) * 100), 0);
    expect(BigInt(cents)).toBe(ledger.totalMinor);
    expect(csv).toContain("TOTAL,640.30,INR");
  });
});

describe("csv", () => {
  it("neutralises formula injection and quotes separators", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell("plain")).toBe("plain");
  });
});

describe("query plans", () => {
  const plan = (over: Partial<Plan> = {}, filters: Partial<Plan["filters"]> = {}): Plan => ({
    answerable: true,
    reason: null,
    title: "Q",
    metric: "sum",
    group_by: "none",
    ...over,
    filters: { categories: null, merchants: null, date_from: null, date_to: null, currencies: null, min_amount: null, max_amount: null, only_flagged: null, ...filters },
  });
  const rows = () => {
    const rs = [
      receipt(extraction()),
      receipt(extraction({ merchant: read("Uber"), total: read("250.00", "250.00"), line_items: [], category: { value: "Transport", confidence: 0.9 }, date: read("2026-11-20", "20/11/2026") })),
      receipt(extraction({ merchant: read("Dosa Corner"), total: read("180.00", "180.00"), line_items: [], date: read("2026-11-21", "21/11/2026") })),
    ];
    return deriveLedger(rs, {}, settings, TODAY).rows;
  };

  it("sums a category and cites its receipts", () => {
    const a = runPlan(plan({}, { categories: ["Meals"] }), rows(), "INR");
    expect(a.headline).toBe("820.00 INR");
    expect(a.ids).toHaveLength(2);
  });
  it("groups, filters by date and finds extremes", () => {
    const r = rows();
    expect(runPlan(plan({ group_by: "category" }), r, "INR").groups.map((g) => g.key)).toEqual(["Meals", "Transport"]);
    expect(runPlan(plan({ metric: "count" }, { date_from: "2026-11-20" }), r, "INR").headline).toBe("2");
    const max = runPlan(plan({ metric: "max" }), r, "INR");
    expect(max.headline).toBe("640.00 INR");
    expect(max.ids).toHaveLength(1);
  });
  it("says so when nothing matches or the question is out of scope", () => {
    expect(runPlan(plan({}, { merchants: ["Nobody"] }), rows(), "INR").detail).toContain("No receipts");
    const no = runPlan(plan({ answerable: false, reason: "Receipts do not record who approved them." }), rows(), "INR");
    expect(no.answerable).toBe(false);
    expect(no.headline).toBeNull();
  });
});

describe("review edge cases", () => {
  it("reports a mismatch against the closest reading of tax", () => {
    const r = receipt(extraction({ total: read("1097.50", "1,097.50"), tax: read("47.50", "47.50"), line_items: [{ description: "a", amount: "950.00", restricted: null }] }));
    const flag = deriveLedger([r], {}, settings, TODAY).rows[0]!.flags.find((f) => f.code === "mismatch");
    expect(flag?.message).toContain("100.00");
  });
  it("an unreadable receipt is one flag, and counts once the user types it in", () => {
    const r = receipt(extraction({ legibility: "unreadable" }));
    expect(deriveLedger([r], {}, settings, TODAY).rows[0]!.flags).toHaveLength(1);
    const user = (value: string) => ({ value, raw: null, confidence: 1, source: "user" as const, reasons: [] });
    const typed = { ...r, fields: { ...r.fields!, merchant: user("City Cab"), date: user("2026-12-11"), total: user("937.00"), currency: user("INR") } };
    const row = deriveLedger([typed], {}, settings, TODAY).rows[0]!;
    expect(row.counted).toBe(true);
    expect(row.convertedMinor).toBe(93700n);
  });
});

describe("answers", () => {
  const filters = { categories: null, merchants: null, date_from: null, date_to: null, currencies: null, min_amount: null, max_amount: null, only_flagged: null };
  const base: Plan = { answerable: true, reason: null, title: "Q", metric: "sum", group_by: "none", filters };

  it("keeps an undated flagged receipt in attention lists even when a date filter is present", () => {
    const rs = [receipt(extraction({ legibility: "unreadable" })), receipt(extraction({ total: read("700.00", "700.00") }))];
    const rows = deriveLedger(rs, {}, settings, TODAY).rows;
    const a = runPlan({ ...base, metric: "list", filters: { ...filters, only_flagged: true, date_from: "2026-11-01", date_to: "2026-12-31" } }, rows, "INR");
    expect(a.ids).toHaveLength(2);
  });

  it("also states a foreign-currency sum as printed, and passes on the planner's note", () => {
    const r = receipt(extraction({ merchant: read("Bäckerei"), total: read("11.70", "11,70 €"), currency: read("EUR", "€"), tax: read(null), line_items: [] }));
    const rates: RateBook = { [rateKey("2026-11-14", "EUR", "INR")]: { status: "ok", quote: { rate: "100", rateDate: "2026-11-14", source: "test" } } };
    const rows = deriveLedger([r], rates, settings, TODAY).rows;
    const a = runPlan({ ...base, reason: "Ask about December separately." }, rows, "INR");
    expect(a.headline).toBe("1,170.00 INR");
    expect(a.detail).toContain("11.70 EUR as printed");
    expect(a.detail).toContain("Ask about December separately.");
  });
});

describe("refunds", () => {
  it("converts and sums negative amounts symmetrically", async () => {
    const { toMinor, convertMinor, isAmount } = await import("./money");
    expect(toMinor("-12.50", "EUR")).toBe(-1250n);
    expect(convertMinor(-1999n, "EUR", "104.13", "INR")).toBe(-208156n);
    expect(isAmount("-12.50")).toBe(true);
    expect(isAmount("--1")).toBe(false);
    expect(isAmount("-")).toBe(false);
  });
  it("counts a refund as a negative row and keeps the CSV cell numeric", () => {
    const buy = receipt(extraction());
    const refund = receipt(extraction({ merchant: read("Returns Desk"), total: read("-140.00", "-140.00"), tax: read(null), line_items: [], date: read("2026-11-16", "16/11/2026") }));
    expect(refund.fields!.total.value).toBe("-140.00");
    const ledger = deriveLedger([buy, refund], {}, settings, TODAY);
    expect(ledger.totalMinor).toBe(50000n);
    expect(csvCell("-140.00")).toBe("-140.00");
    expect(csvCell("-1+cmd")).toBe("'-1+cmd");
    expect(toCsv(ledger, "INR")).toContain("TOTAL,500.00,INR");
  });
});

describe("splitting costs", () => {
  it("cleans the people list", async () => {
    const { cleanPeople } = await import("./split");
    expect(cleanPeople(" Asha, ravi ,asha,, Meera  K ")).toEqual(["Asha", "ravi", "Meera K"]);
  });
  it("shares add back up and transfers settle every balance", async () => {
    const { settle } = await import("./split");
    const people = ["Asha", "Ravi", "Meera"];
    const rs = [
      receipt(extraction({ total: read("100.00", "100.00"), line_items: [], merchant: read("A") }), { paidBy: "Asha" }),
      receipt(extraction({ total: read("50.01", "50.01"), line_items: [], merchant: read("B"), date: read("2026-11-15", "15/11/2026") }), { paidBy: "Ravi" }),
      receipt(extraction({ total: read("20.00", "20.00"), line_items: [], merchant: read("C"), date: read("2026-11-16", "16/11/2026") })),
    ];
    const s = settle(deriveLedger(rs, {}, settings, TODAY).rows, people);
    expect(s.unassigned).toBe(1);
    expect(s.splitMinor).toBe(15001n);
    expect(people.reduce((sum, p) => sum + s.share[p]!, 0n)).toBe(15001n);
    expect(people.reduce((sum, p) => sum + s.balance[p]!, 0n)).toBe(0n);
    const after = { ...s.balance };
    for (const t of s.transfers) {
      after[t.from] = after[t.from]! + t.minor;
      after[t.to] = after[t.to]! - t.minor;
    }
    expect(Object.values(after).every((v) => v === 0n)).toBe(true);
    expect(s.transfers.every((t) => t.to === "Asha" || t.to === "Ravi")).toBe(true);
  });
});

describe("cash rounding and discounts", () => {
  it("treats a gap of a few minor units as rounding, not a mismatch", () => {
    const r = receipt(extraction({ total: read("33.90", "RM 33.90"), currency: read("MYR", "RM"), tax: read(null), line_items: [{ description: "a", amount: "33.92", restricted: null }] }));
    expect(deriveLedger([r], {}, { ...settings, reportCurrency: "MYR" }, TODAY).rows[0]!.flags.some((f) => f.code === "mismatch")).toBe(false);
  });
  it("adds discount lines with their sign", () => {
    const r = receipt(extraction({ total: read("60.30", "RM 60.30"), currency: read("MYR", "RM"), tax: read(null), line_items: [{ description: "vase", amount: "55.90", restricted: null }, { description: "frame", amount: "10.00", restricted: null }, { description: "discount 10%", amount: "-5.59", restricted: null }, { description: "rounding", amount: "-0.01", restricted: null }] }));
    expect(deriveLedger([r], {}, { ...settings, reportCurrency: "MYR" }, TODAY).rows[0]!.flags.some((f) => f.code === "mismatch")).toBe(false);
  });
  it("still flags a real discrepancy", () => {
    const r = receipt(extraction({ total: read("700.00", "700.00"), tax: read(null) }));
    expect(deriveLedger([r], {}, settings, TODAY).rows[0]!.flags.some((f) => f.code === "mismatch")).toBe(true);
  });
});
