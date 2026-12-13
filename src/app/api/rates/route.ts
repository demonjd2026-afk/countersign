import { NextResponse } from "next/server";
import { isRealDate } from "@/lib/checks";
import { isCurrency, rateToString } from "@/lib/money";
import type { RateQuote } from "@/lib/schema";
import { fail, rateLimit } from "@/server/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/rates?date=2026-11-14&from=EUR&to=INR
 *
 * The exchange-rate tool. Rates come from Frankfurter (central-bank reference rates) for
 * the receipt's own date. A language model is never asked what a rate is.
 * Past rates do not change, so each one is fetched once and cached.
 */
const cache = new Map<string, RateQuote>();
const TIMEOUT_MS = 8000;
const BASE = process.env.RATES_BASE_URL ?? "https://api.frankfurter.dev";

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" }, cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fromV2(date: string, from: string, to: string): Promise<RateQuote | null> {
  const data = await getJson(`${BASE}/v2/rates?base=${from}&quotes=${to}&date=${date}`);
  const row = Array.isArray(data) ? (data as Array<{ date?: unknown; quote?: unknown; rate?: unknown }>).find((r) => r.quote === to) : null;
  const rate = typeof row?.rate === "number" ? rateToString(row.rate) : null;
  if (!rate || typeof row?.date !== "string" || !isRealDate(row.date)) return null;
  return { rate, rateDate: row.date, source: "Frankfurter v2" };
}

async function fromV1(date: string, from: string, to: string): Promise<RateQuote | null> {
  const data = (await getJson(`${BASE}/v1/${date}?base=${from}&symbols=${to}`)) as { date?: unknown; rates?: Record<string, unknown> };
  const value = data?.rates?.[to];
  const rate = typeof value === "number" ? rateToString(value) : null;
  if (!rate || typeof data.date !== "string" || !isRealDate(data.date)) return null;
  return { rate, rateDate: data.date, source: "Frankfurter v1 (ECB)" };
}

export async function GET(req: Request) {
  const limited = rateLimit(req, "rates", 240, 10 * 60_000);
  if (limited) return limited;

  const url = new URL(req.url);
  const date = url.searchParams.get("date") ?? "";
  const from = (url.searchParams.get("from") ?? "").toUpperCase();
  const to = (url.searchParams.get("to") ?? "").toUpperCase();
  // Validated against fixed lists before being placed in an outbound URL.
  if (!isRealDate(date) || !isCurrency(from) || !isCurrency(to)) return fail(400, "Unknown date or currency.");
  const today = new Date().toISOString().slice(0, 10);
  if (date > today) return fail(400, "There is no exchange rate for a future date.");
  if (date < "1999-01-04") return fail(400, "Rates are available from 1999 onwards.");

  const key = `${date}|${from}|${to}`;
  const hit = cache.get(key);
  if (hit) return NextResponse.json(hit);

  const errors: string[] = [];
  for (const provider of [fromV2, fromV1]) {
    try {
      const quote = await provider(date, from, to);
      if (quote) {
        if (cache.size > 5000) cache.clear();
        // Today's rate can still be revised; only settled days are cached.
        if (date < today) cache.set(key, quote);
        return NextResponse.json(quote, { headers: { "cache-control": date < today ? "public, max-age=86400" : "no-store" } });
      }
      errors.push("no rate published");
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "request failed");
    }
  }
  return fail(502, `The exchange-rate service has no ${from} to ${to} rate for ${date} (${errors.join("; ")}). You can retry.`);
}
