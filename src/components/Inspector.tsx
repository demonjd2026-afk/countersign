"use client";

import { Cpu, Eye, RefreshCw, Ruler, Sigma, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { isRealDate } from "@/lib/checks";
import type { Row } from "@/lib/ledger";
import { CURRENCIES, formatMinor, isAmount } from "@/lib/money";
import { CATEGORIES, type FieldKey, type TraceStep } from "@/lib/schema";
import type { Store } from "@/lib/store";
import { Confidence, FlagLine } from "./bits";

const LABELS: Record<FieldKey, string> = { merchant: "Merchant", date: "Date", total: "Total", currency: "Currency", tax: "Tax", category: "Category" };
const TOOL_ICON: Record<TraceStep["tool"], typeof Cpu> = { "vision-model": Eye, "grounding-check": Ruler, "arithmetic-check": Sigma, "image-quality": Cpu, retry: RefreshCw };
const TOOL_NAME: Record<TraceStep["tool"], string> = { "vision-model": "Vision model", "grounding-check": "Grounding check (code)", "arithmetic-check": "Arithmetic check (code)", "image-quality": "Focus measurement (code)", retry: "Retry" };

function validate(key: FieldKey, raw: string, today: string): string | null {
  const v = raw.trim();
  if (v === "") return null;
  if (key === "date" && !isRealDate(v)) return "Use a real date as YYYY-MM-DD.";
  if (key === "date" && v > today) return "A receipt cannot be dated in the future.";
  if (key === "date" && v < "1999-01-04") return "Exchange rates start in 1999; use a later date.";
  if ((key === "total" || key === "tax") && !isAmount(v)) return "Use a plain number such as 1234.50 (or -1234.50 for a refund).";
  if (key === "merchant" && v.length > 120) return "Keep it under 120 characters.";
  return null;
}

function FieldEditor({ row, k, store }: { row: Row; k: FieldKey; store: Store }) {
  const field = row.receipt.fields![k];
  const [draft, setDraft] = useState(field.value ?? "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(field.value ?? "");
    setError(null);
  }, [field.value, row.receipt.id]);

  const commit = (next: string) => {
    const problem = validate(k, next, store.today);
    setError(problem);
    if (problem) return;
    const value = next.trim() === "" ? null : next.trim();
    if (value !== field.value) store.editField(row.receipt.id, k, value);
  };

  const id = `f-${row.receipt.id}-${k}`;
  const base = "w-full rounded-lg border bg-well px-3 py-2 text-sm text-paper placeholder:text-muted/60 " + (error ? "border-rose" : field.value ? "border-line" : "border-rose/60 border-dashed");
  const options = k === "currency" ? Object.keys(CURRENCIES) : k === "category" ? [...CATEGORIES] : null;

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">{LABELS[k]}</label>
        <Confidence value={field.confidence} source={field.source} empty={!field.value} />
      </div>
      {options ? (
        <select id={id} className={base} value={field.value ?? ""} onChange={(e) => commit(e.target.value)}>
          <option value="">Not set</option>
          {options.map((o) => <option key={o} value={o}>{k === "currency" ? `${o}, ${CURRENCIES[o]!.name}` : o}</option>)}
        </select>
      ) : (
        <input
          id={id} className={`${base} ${k === "total" || k === "tax" || k === "date" ? "num" : ""}`} value={draft} inputMode={k === "total" || k === "tax" ? "decimal" : "text"}
          placeholder={k === "date" ? "YYYY-MM-DD" : k === "merchant" ? "Type the merchant name" : "Not found; type it in"}
          onChange={(e) => setDraft(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          aria-invalid={!!error} aria-describedby={`${id}-why`}
        />
      )}
      <p id={`${id}-why`} className={`mt-1 text-xs ${error ? "text-rose" : "text-muted"}`}>
        {error ?? field.reasons[0]}
        {!error && field.raw && field.source === "ai" && k !== "merchant" ? <> Printed as <q className="num text-paper">{field.raw}</q>.</> : null}
      </p>
    </div>
  );
}

export function Inspector({ row, store, onClose }: { row: Row; store: Store; onClose: () => void }) {
  const r = row.receipt;
  const blob = store.blobOf(r.id);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  const isDuplicate = row.flags.some((f) => f.code === "duplicate");

  return (
    <aside className="@container rounded-2xl border border-line glass" aria-label={`Review ${r.fileName}`}>
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="min-w-0 truncate font-display text-lg font-semibold">{r.fields?.merchant.value ?? r.fileName}</h2>
        <div className="flex shrink-0 gap-1">
          <button onClick={() => { store.remove(r.id); onClose(); }} className="rounded-lg p-2 text-muted hover:bg-raised hover:text-rose" aria-label="Delete this receipt"><Trash2 size={18} /></button>
          <button onClick={onClose} className="rounded-lg p-2 text-muted hover:bg-raised hover:text-paper" aria-label="Close review"><X size={18} /></button>
        </div>
      </header>

      <div className="grid gap-5 p-5 @3xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="relative max-h-[420px] self-start overflow-auto rounded-xl border border-line bg-well @3xl:max-h-[620px]">
          {url && r.mime === "application/pdf" ? (
            <iframe src={url} title={`${r.fileName} preview`} className="h-[540px] w-full" />
          ) : url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={`Uploaded receipt ${r.fileName}`} className="w-full" />
          ) : (
            <p className="p-6 text-sm text-muted">The image is no longer stored on this device.</p>
          )}
        </div>

        <div className="space-y-5">
          {r.status === "error" && (
            <div className="rounded-lg border border-rose/40 bg-rose/10 p-3 text-sm">
              <p>{r.error}</p>
              <button onClick={() => store.retry(r.id)} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose px-3 py-1.5 font-medium text-ink"><RefreshCw size={14} /> Read again</button>
            </div>
          )}
          {(r.status === "queued" || r.status === "reading") && <p className="text-sm text-muted">Reading this receipt…</p>}

          {row.flags.length > 0 && <ul className="space-y-2">{row.flags.map((f, i) => <FlagLine key={i} flag={f} />)}</ul>}
          {isDuplicate && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={r.keepDuplicate} onChange={(e) => store.keepDuplicate(r.id, e.target.checked)} className="size-4 accent-[var(--color-seal)]" />
              This is a separate purchase. Count it anyway.
            </label>
          )}

          {r.fields && (
            <div className="grid gap-4 @md:grid-cols-2">
              {(["merchant", "date", "total", "currency", "tax", "category"] as const).map((k) => <FieldEditor key={k} row={row} k={k} store={store} />)}
            </div>
          )}

          {row.quote && row.originalMinor !== null && row.convertedMinor !== null && r.fields?.currency.value && (
            <p className="num rounded-lg border border-line bg-well px-3 py-2 text-sm">
              {formatMinor(row.originalMinor, r.fields.currency.value)} × {row.quote.rate} = <strong>{formatMinor(row.convertedMinor, store.settings.reportCurrency)}</strong>
              <span className="mt-0.5 block text-xs text-muted">Rate for {row.quote.rateDate} from {row.quote.source}. Multiplied in code, rounded once.</span>
            </p>
          )}

          {r.lineItems.length > 0 && (
            <details className="rounded-lg border border-line bg-well px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium">{r.lineItems.length} line items</summary>
              <table className="mt-2 w-full">
                <tbody>
                  {r.lineItems.map((li, i) => (
                    <tr key={i} className="border-t border-line/60">
                      <td className="py-1 pr-2">{li.description}{li.restricted ? <span className="ml-2 rounded bg-amber/20 px-1.5 text-xs text-amber">{li.restricted}</span> : null}</td>
                      <td className="num py-1 text-right">{li.amount ?? "unreadable"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}

          {r.trace.length > 0 && (
            <section aria-label="How this receipt was read">
              <h3 className="mb-2 text-sm font-medium text-muted">How this was read</h3>
              <ol className="space-y-2">
                {r.trace.map((step, i) => {
                  const Icon = TOOL_ICON[step.tool];
                  return (
                    <li key={i} className="flex gap-3 text-sm">
                      <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full ${step.ok ? "bg-seal/15 text-seal" : "bg-amber/15 text-amber"}`}><Icon size={13} aria-hidden /></span>
                      <span><span className="font-medium">{step.label}</span> <span className="text-xs text-muted">{TOOL_NAME[step.tool]}</span><span className="block text-muted">{step.detail}</span></span>
                    </li>
                  );
                })}
              </ol>
              {r.notes && <p className="mt-3 text-sm text-muted">Model's note: {r.notes}</p>}
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}
