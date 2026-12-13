"use client";

import { ArrowRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatMinor } from "@/lib/money";
import { cleanPeople, settle } from "@/lib/split";
import type { Store } from "@/lib/store";

export function SplitPanel({ store }: { store: Store }) {
  const { ledger, settings } = store;
  const currency = settings.reportCurrency;
  const people = useMemo(() => settings.people ?? [], [settings.people]);
  const [draft, setDraft] = useState(people.join(", "));
  useEffect(() => setDraft(people.join(", ")), [people]);

  const counted = ledger.rows.filter((r) => r.counted);
  const result = useMemo(() => (people.length >= 2 ? settle(ledger.rows, people) : null), [ledger.rows, people]);
  const commit = () => store.setSettings({ ...settings, people: cleanPeople(draft) });
  const setAll = (name: string) => counted.forEach((r) => store.setPayer(r.receipt.id, name));

  return (
    <section className="glass rounded-2xl border border-line p-5" aria-labelledby="split-h">
      <h2 id="split-h" className="font-display text-xl font-semibold">Split the costs</h2>
      <p className="mt-1 text-sm text-muted">Name the people sharing this report and choose who paid each receipt. Every counted receipt is shared equally.</p>

      <label className="mt-4 block text-sm">
        People, separated by commas
        <input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} placeholder="Asha, Ravi, Meera" maxLength={400} className="mt-1 w-full rounded-lg border border-line bg-well px-3 py-2" />
      </label>
      {people.length === 1 && <p className="mt-2 text-sm text-amber">Add at least two people to split the costs.</p>}

      {result && (
        <>
          {counted.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No receipts are counted yet.</p>
          ) : (
            <div className="mt-4">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                Set everyone's payer to
                {people.map((p) => <button key={p} onClick={() => setAll(p)} className="rounded-full border border-line px-2.5 py-0.5 text-paper hover:border-seal">{p}</button>)}
              </div>
              <ul className="divide-y divide-line/60 rounded-xl border border-line bg-well">
                {counted.map((row) => (
                  <li key={row.receipt.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2 text-sm">
                    <span className="truncate">{row.receipt.fields?.merchant.value ?? row.receipt.fileName}</span>
                    <span className="num text-muted">{formatMinor(row.convertedMinor!, currency, false)}</span>
                    <select aria-label={`Who paid ${row.receipt.fields?.merchant.value ?? row.receipt.fileName}`} value={row.receipt.paidBy && people.includes(row.receipt.paidBy) ? row.receipt.paidBy : ""} onChange={(e) => store.setPayer(row.receipt.id, e.target.value || null)} className="rounded-lg border border-line bg-panel px-2 py-1">
                      <option value="">Who paid?</option>
                      {people.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.unassigned > 0 && <p className="mt-3 text-sm text-amber">{result.unassigned} {result.unassigned === 1 ? "receipt has" : "receipts have"} no payer yet and {result.unassigned === 1 ? "is" : "are"} left out of the split.</p>}

          {result.splitMinor !== 0n && (
            <div className="mt-5 grid gap-5 @2xl:grid-cols-2">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="pb-1 font-normal">Person</th><th className="pb-1 text-right font-normal">Paid</th><th className="pb-1 text-right font-normal">Share</th><th className="pb-1 text-right font-normal">Balance</th></tr></thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p} className="border-t border-line/60">
                      <td className="py-1.5">{p}</td>
                      <td className="num py-1.5 text-right">{formatMinor(result.paid[p]!, currency, false)}</td>
                      <td className="num py-1.5 text-right">{formatMinor(result.share[p]!, currency, false)}</td>
                      <td className={`num py-1.5 text-right font-semibold ${result.balance[p]! > 0n ? "text-seal" : result.balance[p]! < 0n ? "text-rose" : ""}`}>{result.balance[p]! > 0n ? "+" : ""}{formatMinor(result.balance[p]!, currency, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div>
                <p className="mb-2 text-sm font-medium">To settle up <span className="font-normal text-muted">in {currency}</span></p>
                {result.transfers.length === 0 ? <p className="text-sm text-muted">Everyone is square.</p> : (
                  <ul className="space-y-2">
                    {result.transfers.map((t, i) => (
                      <li key={i} className="flex items-center gap-2 rounded-lg border border-line bg-well px-3 py-2 text-sm">
                        <span className="font-medium">{t.from}</span><ArrowRight size={14} className="text-muted" aria-label="pays" /><span className="font-medium">{t.to}</span>
                        <span className="num ml-auto font-display font-semibold text-seal">{formatMinor(t.minor, currency, false)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
