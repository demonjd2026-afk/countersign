"use client";

import { AlertTriangle, Check, CircleSlash, FileDown, FileSpreadsheet, FileUp, Loader2, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { download, toCsv, toPdf } from "@/lib/export";
import type { Row } from "@/lib/ledger";
import { CURRENCIES, formatMinor } from "@/lib/money";
import { settle } from "@/lib/split";
import { useStore } from "@/lib/store";
import { AskPanel } from "./AskPanel";
import { Seal } from "./bits";
import { ProofDemo } from "./ProofDemo";
import { ThemeToggle } from "./ThemeToggle";
import { Insights } from "./Insights";
import { Inspector } from "./Inspector";
import { SplitPanel } from "./SplitPanel";

/** Fabricated receipts shipped with the app so anyone can try it without their own documents. */
const SAMPLES = ["01-cafe-bengaluru-inr.jpg", "02-baeckerei-berlin-eur.jpg", "03-konbini-tokyo-jpy.jpg", "04-cloud-invoice-usd.pdf", "05-bistro-mismatch-inr.jpg", "06-taxi-blurry.jpg", "07-cafe-bengaluru-duplicate.jpg"];

function StatusDot({ row }: { row: Row }) {
  const s = row.receipt.status;
  if (s === "queued" || s === "reading") return <Loader2 size={16} className="animate-spin text-iris" aria-label="Reading" />;
  if (s === "error") return <CircleSlash size={16} className="text-rose" aria-label="Failed" />;
  if (row.flags.some((f) => f.severity === "block")) return <CircleSlash size={16} className="text-rose" aria-label="Not counted" />;
  if (row.flags.length) return <AlertTriangle size={16} className="text-amber" aria-label="Counted, with warnings" />;
  return <Check size={16} className="text-seal" aria-label="Countersigned" />;
}

function statusText(row: Row): string {
  const r = row.receipt;
  if (r.status === "queued") return "Waiting to be read";
  if (r.status === "reading") return r.trace.at(-1)?.tool === "retry" ? "Model busy, trying again" : "Reading";
  if (r.status === "error") return r.error ?? "Reading failed";
  if (row.flags.length) return row.flags[0]!.message;
  return "All checks passed";
}

export function Workbench() {
  const store = useStore();
  const { ledger, settings, receipts } = store;
  const currency = settings.reportCurrency;
  const [selected, setSelected] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inspector = useRef<HTMLDivElement>(null);

  const add = useCallback(async (files: File[]) => {
    if (files.length) setNotices(await store.addFiles(files));
  }, [store]);

  const loadSamples = useCallback(async () => {
    setLoadingSamples(true);
    try {
      const files = await Promise.all(SAMPLES.map(async (name) => {
        const res = await fetch(`/samples/${name}`);
        if (!res.ok) throw new Error(name);
        const blob = await res.blob();
        return new File([blob], name, { type: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg" });
      }));
      await add(files);
    } catch {
      setNotices(["The sample receipts could not be loaded. Check your connection and try again."]);
    }
    setLoadingSamples(false);
  }, [add]);

  const open = useCallback((id: string) => {
    setSelected(id);
    requestAnimationFrame(() => inspector.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }, []);

  // Pasting a screenshot adds it, as dropping a file does.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) void add(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [add]);

  const done = ledger.rows.filter((r) => r.receipt.status === "done");
  const working = receipts.some((r) => r.status === "queued" || r.status === "reading");
  const ratesLoading = Object.values(store.rates).some((r) => r.status === "loading");
  const ratesFailed = Object.values(store.rates).some((r) => r.status === "error");
  const selectedRow = ledger.rows.find((r) => r.receipt.id === selected) ?? null;
  const empty = receipts.length === 0;
  const attention = ledger.rows.find((r) => r.receipt.status === "done" && r.flags.length > 0) ?? null;
  const stamp = new Date().toISOString().slice(0, 10);

  const exportPdf = async () => {
    setExporting(true);
    try {
      const people = settings.people ?? [];
      const transfers = people.length >= 2 ? settle(ledger.rows, people).transfers : [];
      download(`expense-report-${stamp}.pdf`, await toPdf(ledger, currency, "Expense report", { transfers }), "application/pdf");
    } catch {
      setNotices(["The PDF could not be created. The CSV export has the same data."]);
    }
    setExporting(false);
  };

  return (
    <div
      className="mx-auto w-full max-w-[1920px] px-4 pb-24 sm:px-8 2xl:px-14"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); void add([...e.dataTransfer.files]); }}
    >
      <header className="flex flex-wrap items-center justify-between gap-4 py-6">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-2 font-display text-xl font-bold tracking-tight"><ShieldCheck className="text-seal" size={22} aria-hidden /> Countersign</span>
          <span className="rounded-full border border-seal/50 bg-seal/10 px-2.5 py-0.5 text-xs font-medium text-seal">Zero-guess expense reports</span>
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <ThemeToggle />
          <label className="flex items-center gap-2">Report in
            <select value={currency} onChange={(e) => store.setSettings({ ...settings, reportCurrency: e.target.value })} className="rounded-lg border border-line bg-well px-2 py-1.5">
              {Object.entries(CURRENCIES).map(([code, info]) => <option key={code} value={code}>{code}, {info.name}</option>)}
            </select>
          </label>
          {!empty && (confirmClear ? (
            <span className="flex items-center gap-2">
              <button onClick={() => { void store.clearAll(); setSelected(null); setConfirmClear(false); setNotices([]); }} className="rounded-lg bg-rose px-3 py-1.5 font-medium text-ink">Delete everything</button>
              <button onClick={() => setConfirmClear(false)} className="rounded-lg px-2 py-1.5 text-muted hover:text-paper">Keep</button>
            </span>
          ) : (
            <button onClick={() => setConfirmClear(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-muted hover:border-rose hover:text-rose"><Trash2 size={14} /> Delete all data</button>
          ))}
        </div>
      </header>

      <input ref={input} type="file" multiple accept="image/*,.heic,.heif,application/pdf" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} />

      {empty ? (
        <main className="grid items-center gap-10 pt-6 lg:grid-cols-[1.05fr_1fr] lg:pt-12 2xl:gap-20 2xl:pt-20">
          <div>
            <h1 className="font-display text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl xl:text-7xl 2xl:text-[5.5rem]">The AI reads the receipt. <span className="glow-text">Code signs off on every number.</span></h1>
            <p className="mt-6 max-w-2xl text-lg text-muted 2xl:text-xl">Drop a pile of receipts in any language or currency. You get an expense report where each amount is checked against the printed text, converted at that day's real exchange rate, and added up exactly.</p>
            <div className={`mt-8 max-w-2xl rounded-2xl border-2 border-dashed p-5 transition-colors ${dragging ? "border-seal bg-seal/10" : "border-line"}`}>
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={() => input.current?.click()} className="inline-flex items-center gap-2 rounded-xl bg-seal px-5 py-2.5 font-semibold text-ink"><FileUp size={18} /> Choose receipts</button>
                <button onClick={() => void loadSamples()} disabled={loadingSamples} className="rounded-xl border border-line px-5 py-2.5 font-semibold hover:border-seal disabled:opacity-50">{loadingSamples ? "Loading samples…" : "Try 7 sample receipts"}</button>
              </div>
              <p className="mt-3 text-sm text-muted">Or drop photos, screenshots and PDFs anywhere on this page (up to 4 MB each), or paste a screenshot. The samples are fabricated: four countries, one PDF, one blurry photo, one duplicate and one that does not add up.</p>
            </div>
            {notices.length > 0 && <ul className="mt-4 max-w-xl space-y-1 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm" role="status">{notices.map((n) => <li key={n}>{n}</li>)}</ul>}
          </div>
          <div className="space-y-6">
            <ProofDemo />
            <ul className="space-y-3 text-sm">
              {[
                "Blurry or cropped? The field is left empty and flagged, never guessed.",
                "Same receipt twice? Caught by file, by picture and by purchase.",
                "Nothing is stored on a server. Receipts stay in this browser until you delete them.",
              ].map((line) => <li key={line} className="flex gap-3"><Check size={18} className="mt-0.5 shrink-0 text-seal" aria-hidden />{line}</li>)}
            </ul>
          </div>
        </main>
      ) : (
        <main className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-start">
          <div className="min-w-0 space-y-6">
          <section className="hud grid items-center gap-6 rounded-2xl border border-line glass p-5 md:grid-cols-[auto_1fr] 2xl:grid-cols-[auto_1fr_auto]" aria-label="Report total">
            <Seal done={ledger.counted} total={done.length} />
            <div>
              <p className="text-sm text-muted">Report total, {ledger.counted} of {receipts.length} receipts counted</p>
              <p className="num font-display text-5xl font-extrabold tracking-tight sm:text-6xl xl:text-5xl 2xl:text-6xl"><span className="glow-text">{formatMinor(ledger.totalMinor, currency, false)}</span> <span className="text-2xl font-semibold text-muted">{currency}</span></p>
              <p className="mt-1 text-sm text-muted">
                Includes tax of <span className="num text-paper">{formatMinor(ledger.taxMinor, currency)}</span>.
                {ledger.needsAttention > 0 ? <> <span className="text-amber">{ledger.needsAttention} need your attention.</span></> : done.length > 0 && !working ? " Every receipt passed its checks." : null}
                {(working || ratesLoading) && <span className="ml-2 inline-flex items-center gap-1 text-iris"><Loader2 size={12} className="animate-spin" />{working ? "Reading receipts" : "Fetching exchange rates"}</span>}
              </p>
              {ratesFailed && <button onClick={store.retryRates} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber/50 px-3 py-1 text-sm text-amber"><RefreshCw size={13} /> Retry exchange rates</button>}
            </div>
            <div className="flex flex-wrap gap-2 md:col-span-2 2xl:col-span-1 2xl:flex-col">
              <button onClick={() => input.current?.click()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-line px-4 py-2 text-sm font-semibold hover:border-seal"><FileUp size={16} /> Add receipts</button>
              <button disabled={done.length === 0} onClick={() => download(`expense-report-${stamp}.csv`, toCsv(ledger, currency), "text/csv;charset=utf-8")} className="inline-flex items-center justify-center gap-2 rounded-xl bg-seal px-4 py-2 text-sm font-semibold text-ink disabled:opacity-40"><FileSpreadsheet size={16} /> Download CSV</button>
              <button disabled={done.length === 0 || exporting} onClick={() => void exportPdf()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-paper px-4 py-2 text-sm font-semibold text-ink disabled:opacity-40"><FileDown size={16} /> Download PDF</button>
            </div>
          </section>

          {notices.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm" role="status">
              {notices.map((n) => <li key={n}>{n}</li>)}
            </ul>
          )}

          <section className="@container overflow-hidden rounded-2xl border border-line glass" aria-label="Receipts">
            <div className="hidden @xl:grid-cols-[1.5rem_minmax(0,2fr)_6.5rem_minmax(0,1.2fr)_minmax(0,1.2fr)] @3xl:grid-cols-[1.5rem_minmax(0,2.2fr)_6.5rem_minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)] gap-4 border-b border-line px-5 py-3 text-xs text-muted @xl:grid">
              <span /><span>Merchant</span><span>Date</span><span className="hidden @3xl:block">Category</span><span className="text-right">As printed</span><span className="text-right">In {currency}</span>
            </div>
            <ul>
              <AnimatePresence initial={false}>
                {ledger.rows.map((row) => {
                  const r = row.receipt;
                  const f = r.fields;
                  const active = selected === r.id;
                  return (
                    <motion.li key={r.id} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="border-b border-line/60 last:border-0">
                      <button onClick={() => (active ? setSelected(null) : open(r.id))} aria-expanded={active} className={`relative grid w-full grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 overflow-hidden px-5 py-3 text-left text-sm hover:bg-raised/60 @xl:grid-cols-[1.5rem_minmax(0,2fr)_6.5rem_minmax(0,1.2fr)_minmax(0,1.2fr)] @3xl:grid-cols-[1.5rem_minmax(0,2.2fr)_6.5rem_minmax(0,1.2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)] ${active ? "bg-raised" : ""}`}>
                        {r.status === "reading" && <span className="scan pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-transparent via-iris/20 to-transparent" aria-hidden />}
                        <StatusDot row={row} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{f?.merchant.value ?? r.fileName}</span>
                          <span className={`block truncate text-xs ${row.flags.some((x) => x.severity === "block") || r.status === "error" ? "text-rose" : row.flags.length ? "text-amber" : "text-muted"}`}>{statusText(row)}</span>
                        </span>
                        <span className="num hidden text-muted @xl:block">{f?.date.value ?? ""}</span>
                        <span className="hidden truncate text-muted @3xl:block">{f?.category.value ?? ""}</span>
                        <span className="num hidden text-right text-muted @xl:block">{row.originalMinor !== null && f?.currency.value ? formatMinor(row.originalMinor, f.currency.value) : ""}</span>
                        <span className={`num text-right font-semibold ${row.counted ? "" : "text-muted line-through decoration-rose/70"}`}>{row.convertedMinor !== null ? formatMinor(row.convertedMinor, currency, false) : ""}</span>
                      </button>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          </section>

            <Insights store={store} />
            <div className="@container"><SplitPanel store={store} /></div>
          </div>

          <div className="min-w-0 space-y-6">
            <div ref={inspector} className="scroll-mt-4">
              {selectedRow ? (
                <Inspector row={selectedRow} store={store} onClose={() => setSelected(null)} />
              ) : (
                <div className="glass hidden rounded-2xl border border-dashed border-line p-6 text-sm text-muted xl:block">
                  <p className="font-display text-lg font-semibold text-paper">Review a receipt</p>
                  <p className="mt-1">Select any row to see the receipt beside what was read from it, with the confidence and reason for every field. Anything you correct updates the total at once.</p>
                  {attention && <button onClick={() => open(attention.receipt.id)} className="mt-4 rounded-xl border border-amber/50 px-4 py-2 font-semibold text-amber hover:bg-amber/10">Open the first one that needs attention</button>}
                </div>
              )}
            </div>
            <AskPanel store={store} onOpen={open} />
          </div>
        </main>
      )}

      {dragging && !empty && <div className="pointer-events-none fixed inset-4 z-50 grid place-items-center rounded-3xl border-2 border-dashed border-seal bg-ink/80 font-display text-3xl font-semibold">Drop to add receipts</div>}

      <footer className="mt-16 border-t border-line pt-6 text-xs text-muted">
        <p>Amounts are read by an AI model and can be wrong; review flagged fields before you submit a report. Exchange rates are daily reference rates from Frankfurter, not the rate your card charged. Use sample or your own receipts only.</p>
      </footer>
    </div>
  );
}
