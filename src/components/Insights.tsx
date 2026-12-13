"use client";

import { useMemo } from "react";
import type { Ledger } from "@/lib/ledger";
import { formatMinor, parseDecimal } from "@/lib/money";
import type { Policy } from "@/lib/policy";
import { groupKey } from "@/lib/query";
import type { Store } from "@/lib/store";

function breakdown(ledger: Ledger, by: "category" | "week") {
  const totals = new Map<string, bigint>();
  for (const row of ledger.rows) {
    if (!row.counted) continue;
    const key = groupKey(row, by);
    totals.set(key, (totals.get(key) ?? 0n) + (row.convertedMinor ?? 0n));
  }
  const list = [...totals.entries()].map(([key, minor]) => ({ key, minor }));
  return by === "week" ? list.sort((a, b) => a.key.localeCompare(b.key)) : list.sort((a, b) => (b.minor > a.minor ? 1 : -1));
}

function Bars({ title, data, currency, total }: { title: string; data: Array<{ key: string; minor: bigint }>; currency: string; total: bigint }) {
  const top = data.reduce((m, d) => (d.minor > m ? d.minor : m), 1n);
  return (
    <figure>
      <figcaption className="mb-3 text-sm font-medium">{title} <span className="font-normal text-muted">in {currency}</span></figcaption>
      {data.length === 0 ? <p className="text-sm text-muted">Nothing counted yet.</p> : (
        <ul className="space-y-2">
          {data.map((d) => (
            <li key={d.key} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-3 text-sm">
              <span className="truncate">{d.key}</span>
              <span className="h-2.5 rounded-full bg-raised"><span className="block h-2.5 rounded-full bg-iris" style={{ width: `${Math.min(100, Math.max(2, Number((d.minor * 100n) / top)))}%` }} /></span>
              <span className="num text-right">{formatMinor(d.minor, currency, false)} <span className="text-xs text-muted">{total > 0n ? `${Number((d.minor * 100n) / total)}%` : ""}</span></span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

export function Insights({ store }: { store: Store }) {
  const { ledger, settings } = store;
  const currency = settings.reportCurrency;
  const byCategory = useMemo(() => breakdown(ledger, "category"), [ledger]);
  const byWeek = useMemo(() => breakdown(ledger, "week"), [ledger]);
  const policy = settings.policy;
  const setPolicy = (patch: Partial<Policy>) => store.setSettings({ ...settings, policy: { ...policy, ...patch } });
  const limitOk = policy.mealLimit === "" || parseDecimal(policy.mealLimit) !== null;

  return (
    <section className="@container rounded-2xl border border-line glass p-5" aria-labelledby="ins-h">
      <h2 id="ins-h" className="font-display text-xl font-semibold">Where the money went</h2>
      <div className="mt-4 grid gap-8 @3xl:grid-cols-2">
        <Bars title="By category" data={byCategory} currency={currency} total={ledger.totalMinor} />
        <Bars title="By week" data={byWeek} currency={currency} total={ledger.totalMinor} />
      </div>

      <fieldset className="mt-8 border-t border-line pt-5">
        <legend className="font-display text-lg font-semibold">Spending rules</legend>
        <p className="mb-4 text-sm text-muted">Receipts that break a rule are flagged, and stay in the total for you to decide.</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="text-sm">
            Meal limit per receipt ({currency})
            <input value={policy.mealLimit} onChange={(e) => setPolicy({ mealLimit: e.target.value.trim() })} inputMode="decimal" placeholder="No limit" aria-invalid={!limitOk} className={`num mt-1 w-full rounded-lg border bg-well px-3 py-2 ${limitOk ? "border-line" : "border-rose"}`} />
          </label>
          <label className="text-sm">
            Oldest receipt allowed (days)
            <input type="number" min={0} max={3650} value={policy.maxAgeDays || ""} onChange={(e) => setPolicy({ maxAgeDays: Math.max(0, Math.min(3650, Math.floor(Number(e.target.value) || 0))) })} placeholder="No limit" className="num mt-1 w-full rounded-lg border border-line bg-well px-3 py-2" />
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={policy.flagAlcohol} onChange={(e) => setPolicy({ flagAlcohol: e.target.checked })} className="size-4 accent-[var(--color-seal)]" />
            Flag alcohol
          </label>
        </div>
      </fieldset>
    </section>
  );
}
