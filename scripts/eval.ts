/**
 * Field-accuracy evaluation against the sample receipts.
 *
 *   npm run dev            (in one terminal, with a real API key in .env.local)
 *   npm run eval           (in another; pass a URL to test a deployment: npm run eval -- https://your-app)
 *
 * Each sample is sent through the real /api/extract route and the same countersign step the
 * browser runs. A field passes when it equals the expected value, or when both are empty:
 * for the blurry sample, "left empty" is the correct answer and a confident guess is a failure.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { checkArithmetic, countersign } from "../src/lib/checks.ts";
import { ExtractionSchema } from "../src/lib/schema.ts";

type Expected = Record<string, { merchant: string | null; date: string | null; total: string | null; currency: string | null; tax: string | null; expectFlag?: string }>;

const base = process.argv[2] ?? "http://localhost:3000";
const dir = path.resolve(import.meta.dirname, "../public/samples");
const expected = JSON.parse(await readFile(path.join(dir, "expected.json"), "utf8")) as Expected;
const sameAmount = (a: string | null, b: string | null) => (a === null || b === null ? a === b : Number(a) === Number(b));

let pass = 0;
let total = 0;
for (const [name, want] of Object.entries(expected)) {
  const form = new FormData();
  form.append("file", new Blob([await readFile(path.join(dir, name))]), name);
  const res = await fetch(`${base}/api/extract`, { method: "POST", body: form });
  if (!res.ok) {
    console.log(`✗ ${name}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    total += 5;
    continue;
  }
  const body = (await res.json()) as { extraction: unknown; model: string };
  const x = ExtractionSchema.parse(body.extraction);
  const { fields, lineItems } = countersign(x, null, new Date().toISOString().slice(0, 10));
  const checks: Array<[string, boolean]> = [
    ["merchant", want.merchant === null ? fields.merchant.value === null : (fields.merchant.value ?? "").toLowerCase().includes(want.merchant)],
    ["date", fields.date.value === want.date],
    ["total", sameAmount(fields.total.value, want.total)],
    ["currency", fields.currency.value === want.currency],
    ["tax", want.tax === null ? fields.tax.value === null || Number(fields.tax.value) === 0 : sameAmount(fields.tax.value, want.tax)],
  ];
  if (want.expectFlag === "mismatch") checks.push(["flags mismatch", checkArithmetic(fields, lineItems)?.matches === false]);
  if (want.expectFlag === "unreadable") checks.push(["flags unreadable", x.legibility !== "clear"]);
  const failed = checks.filter(([, ok]) => !ok).map(([k]) => k);
  pass += checks.length - failed.length;
  total += checks.length;
  console.log(`${failed.length ? "✗" : "✓"} ${name} (${body.model})${failed.length ? `  wrong: ${failed.join(", ")}` : ""}`);
}
console.log(`\n${pass}/${total} field checks passed (${((pass / total) * 100).toFixed(0)}%)`);
process.exit(pass === total ? 0 : 1);
