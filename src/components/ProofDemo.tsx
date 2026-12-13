import { Calculator, Eye, Landmark, Ruler } from "lucide-react";

/**
 * The hero's moving picture: what happens to one receipt. It is an illustration of the
 * pipeline with fixed example values, not live data, and is hidden from screen readers
 * because the headline beside it says the same thing in words.
 */
const STEPS = [
  { icon: Eye, tool: "Vision model reads", value: "SUMME 11,70 €", note: "Bäckerei Morgenrot, 28.11.2026" },
  { icon: Ruler, tool: "Code checks the print", value: "11.70 = “11,70”", note: "value matches the characters on paper" },
  { icon: Landmark, tool: "Rate for that day", value: "1 EUR = 104.13 INR", note: "reference rate, 28 Nov 2026" },
  { icon: Calculator, tool: "Exact arithmetic", value: "1,218.32 INR", note: "integer minor units, rounded once" },
];

export function ProofDemo() {
  return (
    <div className="glass hud grid gap-5 rounded-2xl border border-line p-5 sm:grid-cols-[11rem_1fr]" aria-hidden>
      <div className="relative mx-auto w-44 overflow-hidden rounded-md bg-[#f7f5ee] px-3 py-4 font-mono text-[9px] leading-relaxed text-[#1b1b1b] shadow-lg">
        <p className="text-center text-[11px] font-bold">BÄCKEREI MORGENROT</p>
        <p className="text-center">Kastanienallee 41, Berlin</p>
        <p className="mt-2 flex justify-between border-t border-[#555] pt-1"><span>Beleg 7731</span><span>28.11.2026</span></p>
        <p className="mt-1 flex justify-between"><span>2 x Butterbrezel</span><span>3,60</span></p>
        <p className="flex justify-between"><span>1 x Cappuccino</span><span>3,90</span></p>
        <p className="flex justify-between"><span>1 x Käsekuchen</span><span>4,20</span></p>
        <p className="mt-1 flex justify-between border-t border-[#555] pt-1 text-[12px] font-bold"><span>SUMME</span><span>11,70 €</span></p>
        <p className="flex justify-between"><span>inkl. MwSt 7%</span><span>0,77</span></p>
        <p className="mt-2 text-center">Vielen Dank!</p>
        <span className="beam absolute inset-x-0 h-[3px] bg-iris shadow-[0_0_18px_4px_var(--color-iris)]" />
      </div>

      <div className="relative">
        <ol className="space-y-2.5">
          {STEPS.map((s, i) => (
            <li key={s.tool} className="step flex items-start gap-3 rounded-xl border border-line bg-well/70 px-3 py-2" style={{ "--i": i + 1 } as React.CSSProperties}>
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-iris/15 text-iris"><s.icon size={14} /></span>
              <span className="min-w-0">
                <span className="block text-xs text-muted">{s.tool}</span>
                <span className="num block truncate font-display text-base font-semibold">{s.value}</span>
                <span className="block truncate text-xs text-muted">{s.note}</span>
              </span>
            </li>
          ))}
        </ol>
        <span className="seal-in absolute -bottom-2 right-0 rounded-lg border-2 border-seal bg-ink/80 px-3 py-1 font-display text-sm font-bold tracking-wide text-seal">COUNTERSIGNED</span>
      </div>
    </div>
  );
}
