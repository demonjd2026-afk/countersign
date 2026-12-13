"use client";

import { ArrowUp, Loader2 } from "lucide-react";
import { useState } from "react";
import { formatMinor } from "@/lib/money";
import { runPlan, type Answer } from "@/lib/query";
import { PlanSchema, type Plan } from "@/lib/schema";
import type { Store } from "@/lib/store";

interface Turn {
  question: string;
  answer: Answer | null;
  plan: Plan | null;
  error: string | null;
}

const STARTERS = ["How much did I spend on meals?", "Where did most of the money go?", "Which receipts need my attention?", "What was the biggest expense?"];

function describe(plan: Plan): string {
  const f = plan.filters;
  const parts = [
    f.categories?.length ? `category is ${f.categories.join(" or ")}` : null,
    f.merchants?.length ? `merchant is ${f.merchants.join(" or ")}` : null,
    f.date_from || f.date_to ? `date ${f.date_from ?? "start"} to ${f.date_to ?? "end"}` : null,
    f.currencies?.length ? `paid in ${f.currencies.join(" or ")}` : null,
    f.min_amount ? `at least ${f.min_amount}` : null,
    f.max_amount ? `at most ${f.max_amount}` : null,
    f.only_flagged ? "flagged receipts only" : null,
  ].filter(Boolean);
  return `${plan.metric}${plan.group_by !== "none" ? ` by ${plan.group_by}` : ""} where ${parts.length ? parts.join(", ") : "every counted receipt"}`;
}

export function AskPanel({ store, onOpen }: { store: Store; onOpen: (id: string) => void }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const { ledger, settings, today } = store;
  const currency = settings.reportCurrency;
  const nameOf = (id: string) => {
    const r = ledger.rows.find((row) => row.receipt.id === id)?.receipt;
    return r?.fields?.merchant.value ?? r?.fileName ?? "receipt";
  };

  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 2 || busy) return;
    setBusy(true);
    setQuestion("");
    const dates = ledger.rows.map((r) => r.receipt.fields?.date.value).filter((d): d is string => !!d).sort();
    const merchants = [...new Set(ledger.rows.map((r) => r.receipt.fields?.merchant.value).filter((m): m is string => !!m))];
    let turn: Turn;
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: q.slice(0, 300), merchants, reportCurrency: currency, today, dateRange: { from: dates[0] ?? null, to: dates.at(-1) ?? null } }),
      });
      const body = (await res.json().catch(() => null)) as { plan?: unknown; error?: string } | null;
      const plan = PlanSchema.safeParse(body?.plan);
      if (!res.ok || !plan.success) throw new Error(body?.error ?? "The question could not be turned into a query. Try rephrasing it.");
      turn = { question: q, plan: plan.data, answer: runPlan(plan.data, ledger.rows, currency), error: null };
    } catch (err) {
      turn = { question: q, plan: null, answer: null, error: err instanceof TypeError ? "Could not reach the server. Check your connection and ask again." : err instanceof Error ? err.message : "Something went wrong." };
    }
    setTurns((t) => [turn, ...t].slice(0, 8));
    setBusy(false);
  }

  return (
    <section className="rounded-2xl border border-line glass p-5" aria-labelledby="ask-h">
      <h2 id="ask-h" className="font-display text-xl font-semibold">Ask about this report</h2>
      <p className="mt-1 text-sm text-muted">The model turns your question into a query. Code runs it, so every figure links to the receipts it came from.</p>

      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(question); }}>
        <label htmlFor="ask-q" className="sr-only">Your question</label>
        <input id="ask-q" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} placeholder="Ask in any language, e.g. खाने पर कितना खर्च हुआ?" className="min-w-0 flex-1 rounded-xl border border-line bg-well px-4 py-2.5 text-sm placeholder:text-muted/70" />
        <button type="submit" disabled={busy || question.trim().length < 2} className="grid size-11 shrink-0 place-items-center rounded-xl bg-seal text-ink disabled:opacity-40" aria-label="Ask">
          {busy ? <Loader2 size={18} className="animate-spin" /> : <ArrowUp size={18} />}
        </button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2">
        {STARTERS.map((s) => <button key={s} onClick={() => void ask(s)} disabled={busy} className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:border-seal hover:text-paper disabled:opacity-40">{s}</button>)}
      </div>

      <ol className="mt-5 space-y-4" aria-live="polite">
        {turns.map((t, i) => (
          <li key={turns.length - i} className="rounded-xl border border-line bg-well p-4">
            <p className="text-sm text-muted">{t.question}</p>
            {t.error && <p className="mt-2 text-sm text-rose">{t.error}</p>}
            {t.answer && (
              <div className="mt-2">
                <p className="text-sm font-medium">{t.answer.title}</p>
                {t.answer.headline && <p className="num mt-1 font-display text-3xl font-semibold text-seal">{t.answer.headline}</p>}
                <p className={`mt-1 text-sm ${t.answer.answerable ? "" : "text-amber"}`}>{t.answer.answerable ? t.answer.detail : `The receipts cannot answer this. ${t.answer.detail}`}</p>
                {t.answer.groups.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {t.answer.groups.slice(0, 8).map((g) => {
                      const top = t.answer!.groups[0]!.minor || 1n;
                      return (
                        <li key={g.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
                          <span className="truncate">{g.key}</span>
                          <span className="h-2 rounded-full bg-raised"><span className="block h-2 rounded-full bg-iris" style={{ width: `${Math.min(100, Math.max(0, Number((g.minor * 100n) / top)))}%` }} /></span>
                          <span className="num">{formatMinor(g.minor, currency, false)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {t.answer.ids.length > 0 && (
                  <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    From
                    {t.answer.ids.slice(0, 12).map((id) => <button key={id} onClick={() => onOpen(id)} className="rounded-md border border-line bg-panel px-2 py-0.5 text-paper hover:border-seal">{nameOf(id)}</button>)}
                    {t.answer.ids.length > 12 && <span>and {t.answer.ids.length - 12} more</span>}
                  </p>
                )}
                {t.plan?.answerable && <p className="mt-2 text-xs text-muted">Query: {describe(t.plan)}</p>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
