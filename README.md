<div align="center">

# Countersign

**Zero-guess expense reports.** The AI reads the receipt. Code signs off on every number.

[![Live app](https://img.shields.io/badge/Live%20app-countersign--pi.vercel.app-6ee7c0?style=for-the-badge)](https://countersign-pi.vercel.app/)
[![Demo video](https://img.shields.io/badge/Demo%20video-YouTube-ff0033?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/FpxF3PRTHVc)

[![CI](https://github.com/demonjd2026-afk/countersign/actions/workflows/ci.yml/badge.svg)](https://github.com/demonjd2026-afk/countersign/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-6ee7c0.svg)](LICENSE)
![Next.js 16](https://img.shields.io/badge/Next.js-16-10143a?logo=nextdotjs)
![React 19](https://img.shields.io/badge/React-19-10143a?logo=react)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-948fff?logo=typescript&logoColor=white)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind%20CSS-4-10143a?logo=tailwindcss)
![Unit tests](https://img.shields.io/badge/unit%20tests-52%20passing-6ee7c0)
![Hackathon](https://img.shields.io/badge/Edvinci%20AI%20Hackathon%202026-PS--02%20AI%20for%20work-948fff)

[![Watch the Countersign demo on YouTube](docs/thumbnail.jpg)](https://youtu.be/FpxF3PRTHVc)

**[Open the live app](https://countersign-pi.vercel.app/)** &nbsp;|&nbsp; **[Watch the 2-minute demo](https://youtu.be/FpxF3PRTHVc)**

</div>

Entry for the Edvinci AI Hackathon 2026, problem statement **PS-02: Turn a pile of receipts into a finished expense report** (track: AI for work).

## Contents

- [The problem, and who it is for](#the-problem-and-who-it-is-for)
- [What it does](#what-it-does)
- [How the brief is covered](#how-the-brief-is-covered)
- [How it uses AI, and what happens when the AI is wrong](#how-it-uses-ai-and-what-happens-when-the-ai-is-wrong)
- [Architecture](#architecture)
- [Try it the way a judge would](#try-it-the-way-a-judge-would)
- [Run it locally](#run-it-locally)
- [Security and privacy](#security-and-privacy)
- [Known limits](#known-limits)
- [Built with](#built-with)

## The problem, and who it is for

A freelancer billing a client abroad, a student treasurer closing an event budget, a small team back from a work trip: each ends up with a pile of receipts as photos, PDFs and screenshots, in several languages and currencies, and types them into a spreadsheet by hand. A vision model can read those receipts in seconds. What it cannot do is know when it has misread one, and one wrong digit in an expense report costs someone money.

Countersign is built around that gap. **The model is treated as a witness, not as the accountant.** It reads; everything that follows (checking, converting, adding, answering) is done by code that can be tested, and shown to the user so they can check it too.

## What it does

1. **Drop in a batch** of JPG, PNG, WebP or PDF receipts (or paste a screenshot).
2. **Each receipt is read** into merchant, date, total, currency, tax, category and line items.
3. **Every reading is countersigned in code** before it counts (see below).
4. **Amounts are converted** to the currency you choose, using the reference rate for each receipt's own date from the Frankfurter API.
5. **Problems are flagged**: duplicates, unreadable receipts, missing fields, totals that do not match their line items, and breaches of your own spending rules.
6. **You review**: the receipt image sits beside the fields, each with a confidence level and the reason for it. Any field can be corrected, and the total updates at once.
7. **Ask questions** in any language. Every figure in the answer links to the receipts it was computed from.
8. **Split the costs** between people: choose who paid each receipt and see who owes whom, to the last minor unit.
9. **Export** a CSV (with the rate, rate date and rate source on every row) or a PDF.

Refunds and credit notes are read as negative amounts and reduce the total.

![Review screen](docs/screenshot.png)

## How the brief is covered

| Must-have in the brief | Where it is in the app |
| --- | --- |
| 1. Upload multiple receipts at once: photos, PDFs, screenshots | Drag and drop, file picker or paste; JPG, PNG, WebP, PDF, and any other image the browser can open |
| 2. Extract merchant, date, total, currency, tax and category as structured data | Schema-constrained model output, validated with zod, then checked in code |
| 3. Convert to one chosen currency using per-date rates from an exchange-rate API | "Report in" selector; Frankfurter rate for each receipt's own date, shown with its date and source |
| 4. Flag duplicates, unreadable receipts, missing fields and totals that do not match line items | Flags on every row and in the review panel; blocked receipts are left out of the total |
| 5. Confidence level for each field, editable | Review panel: bars, percentage and a plain-language reason per field; edits update the total at once |
| 6. Answer spending questions in natural language, linked to source receipts | "Ask about this report", in any language; each answer lists the receipts it was computed from |
| 7. Export the final report as CSV or PDF | Both: an audit-trail CSV and a formatted PDF report |

| Bonus in the brief | Status |
| --- | --- |
| User-defined spending policies | Built: meal limit, alcohol flag, maximum receipt age |
| Charts by category and week | Built |
| Splitting costs and showing who owes whom | Built |
| Receiving receipts by email or chatbot | Not built |

## How it uses AI, and what happens when the AI is wrong

Two model calls, both constrained to a JSON schema and both validated with zod before anything else touches the reply:

| Step | What the model does | What the model is not allowed to do |
| --- | --- | --- |
| Reading a receipt (`/api/extract`) | Transcribes each field twice: the characters **as printed** (`"1.234,50 €"`) and the normalised value (`"1234.50"`), with its own confidence | Arithmetic, currency conversion, filling gaps |
| Answering a question (`/api/ask`) | Translates the question into a **query plan** (filters, metric, grouping) | See or write any amount. It receives merchant names and the date range only; code runs the plan over the ledger |

Then code takes over. A reading only counts after it passes these checks in [`src/lib/checks.ts`](src/lib/checks.ts):

- **Grounding.** The normalised value must equal a number that is actually in the printed characters the model reported, under any separator convention. `1240.00` with printed text `€ 12,40` fails. Dates must be found in the printed date text.
- **Validity.** Dates must be real calendar dates and not in the future; currencies must be ISO 4217; amounts must be plain decimals.
- **Blank-out.** Any field the model itself rates below 45% is **emptied**, not kept. An empty cell the user fills in is cheaper than a wrong number nobody notices.
- **Arithmetic.** When line items are printed, they are re-added and compared with the printed total (with tax inside or on top).
- **Focus.** The browser measures the sharpness of each photo (variance of the Laplacian) before upload; an out-of-focus photo lowers confidence in every field.

A failed check caps the field's confidence at 55% and says why, in words, next to the field. Other safeguards:

- **Model fallback chain.** Two providers are supported. When both keys are set, Claude Haiku is tried first (it read each sample in a few seconds in testing) and Gemini is the fallback; with only a Gemini key the app runs on Gemini's free tier alone. A rate limit, overload, timeout, retired model name or rejected schema moves to the next model, and the attempts are shown in the receipt's "How this was read" trace. Every request has a hard time budget, so a slow provider cannot hang an upload.
- **Retries the user can see.** The browser retries busy responses with backoff, then stops with a clear message and a "Read again" button. Nothing fails silently.
- **Exchange rates are never asked of a model.** They come from an API, for the receipt's date, and the rate, its date and its source are printed beside every converted amount.
- **Money is integer arithmetic.** Amounts are `bigint` minor units ([`src/lib/money.ts`](src/lib/money.ts)), rounded half-up once per conversion, so exported rows always add up to the exported total.
- **An evaluation you can run**: `npm run eval` sends the sample receipts through the live pipeline and scores each field against known answers. For the blurry sample the correct answer is "left empty".

## Architecture

![Architecture](docs/architecture.png)

The ledger is **derived state**: [`deriveLedger`](src/lib/ledger.ts) recomputes every flag, conversion and total from the receipts, the fetched rates and the settings. Editing a field cannot leave a stale total anywhere, because no total is stored.

```
src/lib/        pure, unit-tested logic: money, checks, duplicates, ledger, policy, query, split, export
src/server/     model client with provider fallback, prompts, request guards
src/app/api/    extract, ask, rates, health
src/components/ the workbench UI
public/samples/ fabricated receipts and their expected readings
scripts/        eval runner and an offline stand-in for the upstream APIs
```

## Try it the way a judge would

Click **Try 7 sample receipts** on the live app. The samples are fabricated (invented merchants) and are also in [`public/samples`](public/samples).

| Sample | What it shows |
| --- | --- |
| `01-cafe-bengaluru-inr.jpg` | A clean receipt in INR |
| `02-baeckerei-berlin-eur.jpg` | German, EUR, comma decimals, tax included in prices |
| `03-konbini-tokyo-jpy.jpg` | Japanese, JPY (a currency with no minor unit), contains alcohol |
| `04-cloud-invoice-usd.pdf` | A two-page PDF invoice in USD |
| `05-bistro-mismatch-inr.jpg` | Printed total is 100.00 more than its line items: **flagged** |
| `06-taxi-blurry.jpg` | Blurred and cropped: **flagged, fields left empty, not guessed** |
| `07-cafe-bengaluru-duplicate.jpg` | Sample 01 photographed again at a different size: **duplicate warning** |

| Judge's test | Where to look |
| --- | --- |
| Receipt in another language and currency | Samples 02 and 03; open a row to see the rate, its date and source |
| Blurry or cropped receipt is flagged, not guessed | Sample 06 |
| Same receipt twice | Sample 07, or upload any file twice. Detection works by file hash, by perceptual image hash and by merchant + date + total |
| Correct a field; totals update | Open sample 05 and change the total to `997.50`; the warning clears and the report total drops by 100.00 |
| Ask a question and trace it | "How much did I spend on meals?" then click the receipt chips under the answer. Try "What was the weather that day?" to see it decline |
| Download and check the totals | Download CSV; the Amount column sums to the TOTAL row exactly |

## Run it locally

Requires Node 20 or newer.

```bash
git clone https://github.com/demonjd2026-afk/countersign.git
cd countersign
npm install
cp .env.example .env.local     # then put your key in .env.local
npm run dev                    # http://localhost:3000
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | one of the two keys | Free key from Google AI Studio |
| `GEMINI_MODELS` | no | Comma-separated model names, tried in order |
| `ANTHROPIC_API_KEY` | one of the two keys | Enables Claude; tried first when present |
| `ANTHROPIC_MODELS` | no | Comma-separated Claude model names |
| `LLM_ORDER` | no | Provider order, default `claude,gemini` |

```bash
npm test          # 52 unit tests over the money, check, duplicate, ledger and query logic
npm run typecheck
npm run eval      # field accuracy on the samples, against a running app and a real key
```

To work on the UI without a key or a network, `node scripts/mock-upstream.mjs` stands in for the model and rate APIs (instructions at the top of that file).

**Deploy:** import the repository into Vercel, add `GEMINI_API_KEY` and/or `ANTHROPIC_API_KEY` as environment variables, and deploy. No database or other service is needed.

## Security and privacy

- **API keys stay on the server.** The browser only talks to this app's own `/api` routes.
- **Nothing is stored server-side.** A receipt is held in memory for the length of one request. Receipts, images and settings live in the browser's IndexedDB; **Delete all data** clears them.
- **Photos are re-encoded in the browser before upload**, which removes EXIF data such as GPS position.
- **Uploads are checked by content, not by name**: the file type is decided from its first bytes, with a 4 MB cap.
- **Prompt injection**: receipt text and user questions are passed as data and the instructions say so; replies must fit a closed schema; and no model output is ever executed or trusted for a number without the checks above.
- **Per-client rate limits** on every route, same-origin checks on POST routes, validated parameters before any outbound request, and a strict Content-Security-Policy (no third-party scripts or connections).
- **CSV export neutralises formula injection** (cells starting with `=`, `+`, `-`, `@`).

## Known limits

- Confidence and legibility ultimately start from the model's own judgement; the code checks catch digit, date and arithmetic errors but cannot catch a merchant name read wrongly with high confidence. That is why the image is always shown beside the fields.
- Rates are daily reference rates, not the rate a card issuer charged.
- Receiving receipts by email or chatbot is not built; receipts are added by upload, drag and drop, or paste.
- The rate limiter and rate cache are per server instance. A multi-region deployment would move them to a shared store.
- Handwritten receipts work only as well as the model reads them.

## Built with

- **Models:** Anthropic Claude Haiku (via the Messages API) and Google Gemini Flash (via the REST API). Either works alone; with both keys, Claude is tried first and Gemini is the fallback. Model names and order are configurable.
- **APIs:** [Frankfurter](https://frankfurter.dev) for dated exchange rates.
- **Libraries:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, zod, Motion, idb-keyval, jsPDF with jspdf-autotable, lucide-react, Fontsource (Bricolage Grotesque, Instrument Sans), Vitest.
- **AI coding assistance:** this project was written during the hackathon window with the help of an AI coding assistant (Claude), as the rules allow with disclosure. No starter template was used.

## License

MIT
