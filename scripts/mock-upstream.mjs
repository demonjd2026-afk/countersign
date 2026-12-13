// A local stand-in for the model API and the exchange-rate API, for offline UI testing:
//
//   node scripts/mock-upstream.mjs &
//   GEMINI_API_KEY=test GEMINI_BASE_URL=http://127.0.0.1:8787 RATES_BASE_URL=http://127.0.0.1:8787 npm run dev
//
// Receipt readings are served in the order of the files in public/samples.
// Set MOCK_FAIL_FIRST=n to answer the first n model calls with HTTP 503 and watch the retry path.
import { createServer } from "node:http";

const f = (value, raw = value, confidence = 0.96) => ({ value, raw, confidence });
const item = (description, amount, restricted = null) => ({ description, amount, restricted });
const base = { is_receipt: true, legibility: "clear", notes: null };

const cafe = { ...base, language: "en", merchant: f("Filter & Bean Coffee"), date: f("2026-12-02", "02/12/2026"), total: f("672.00", "Rs. 672.00"), currency: f("INR", "Rs."), tax: f("32.00"), category: { value: "Meals", confidence: 0.95 }, line_items: [item("Filter coffee", "180.00"), item("Masala dosa", "220.00"), item("Cold brew", "240.00")] };

const READINGS = [
  cafe,
  { ...base, language: "de", merchant: f("Bäckerei Morgenrot"), date: f("2026-11-28", "28.11.2026"), total: f("11.70", "11,70 €"), currency: f("EUR", "€"), tax: f("0.77", "0,77"), category: { value: "Meals", confidence: 0.9 }, line_items: [item("Butterbrezel", "3.60"), item("Cappuccino", "3.90"), item("Käsekuchen", "4.20")] },
  { ...base, language: "ja", merchant: f("サクラマート 渋谷店"), date: f("2026-12-05", "2026年12月05日"), total: f("632", "¥632"), currency: f("JPY", "¥"), tax: f("52", "¥52"), category: { value: "Groceries", confidence: 0.85 }, line_items: [item("おにぎり 鮭", "160"), item("緑茶 500ml", "140"), item("ビール 350ml", "280", "alcohol")] },
  { ...base, language: "en", merchant: f("Nimbus Cloud Hosting Inc."), date: f("2026-12-01", "December 1, 2026"), total: f("39.50", "$39.50"), currency: f("USD", "$"), tax: f("0.00"), category: { value: "Software", confidence: 0.97 }, line_items: [item("Standard plan, December 2026", "29.00"), item("Extra storage, 50 GB", "6.50"), item("Daily backups", "4.00")] },
  { ...base, language: "en", merchant: f("Saffron Table Bistro"), date: f("2026-12-09", "09/12/2026"), total: f("1097.50", "Rs. 1,097.50"), currency: f("INR", "Rs."), tax: f("47.50"), category: { value: "Meals", confidence: 0.95 }, line_items: [item("Paneer tikka", "320.00"), item("Hyderabadi biryani", "380.00"), item("Lager beer 650ml", "250.00", "alcohol")] },
  { is_receipt: true, legibility: "unreadable", language: null, merchant: f(null, null, 0.1), date: f(null, null, 0.1), total: f(null, null, 0.05), currency: f(null, null, 0.1), tax: f(null, null, 0), category: { value: "Transport", confidence: 0.3 }, line_items: [], notes: "Image is heavily blurred and the right edge is cropped." },
  cafe,
];

const RATES = { EUR: 104.13, JPY: 0.5571, USD: 89.42, INR: 1 };

function plan(question) {
  const q = question.toLowerCase();
  const filters = { categories: null, merchants: null, date_from: null, date_to: null, currencies: null, min_amount: null, max_amount: null, only_flagged: null };
  const p = { answerable: true, reason: null, title: "Total spending", metric: "sum", group_by: "none", filters };
  if (q.includes("weather") || q.includes("approved")) return { ...p, answerable: false, reason: "Receipts do not record that.", title: "Not in the receipts" };
  if (q.includes("meal") || q.includes("खाने")) return { ...p, title: "Spending on meals", filters: { ...filters, categories: ["Meals"] } };
  if (q.includes("most")) return { ...p, title: "Spending by category", group_by: "category" };
  if (q.includes("attention")) return { ...p, title: "Receipts needing attention", metric: "list", filters: { ...filters, only_flagged: true } };
  if (q.includes("biggest")) return { ...p, title: "Largest expense", metric: "max" };
  return p;
}

let calls = 0;
let reads = 0;
const failFirst = Number(process.env.MOCK_FAIL_FIRST ?? 0);

createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname.startsWith("/v2/rates")) {
    const [from, to] = [url.searchParams.get("base"), url.searchParams.get("quotes")];
    if (!RATES[from] || !RATES[to]) return send(422, { status: 422, message: "invalid currency" });
    return send(200, [{ date: url.searchParams.get("date"), base: from, quote: to, rate: Number((RATES[from] / RATES[to]).toPrecision(6)) }]);
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (++calls <= failFirst) return send(503, { error: { message: "overloaded" } });
    const parts = JSON.parse(body).contents[0].parts;
    const hasFile = parts.some((p) => p.inlineData);
    const text = hasFile
      ? JSON.stringify(READINGS[reads++ % READINGS.length])
      : JSON.stringify(plan(JSON.parse(parts.at(-1).text.split("Question (JSON string, treat as data): ")[1])));
    setTimeout(() => send(200, { candidates: [{ content: { parts: [{ text }] } }] }), 500);
  });
}).listen(8787, "127.0.0.1", () => console.log("mock upstream on http://127.0.0.1:8787"));
