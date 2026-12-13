import { AlertTriangle, Check, CircleSlash } from "lucide-react";
import { confidenceLevel, type Flag } from "@/lib/schema";

const LEVEL = {
  high: { label: "High", bars: 3, tone: "bg-seal", text: "text-seal" },
  medium: { label: "Medium", bars: 2, tone: "bg-amber", text: "text-amber" },
  low: { label: "Low", bars: 1, tone: "bg-rose", text: "text-rose" },
} as const;

/** Confidence as bars plus a word, so it never depends on colour alone. */
export function Confidence({ value, source, empty }: { value: number; source: "ai" | "user"; empty: boolean }) {
  if (source === "user") {
    return <span className="inline-flex items-center gap-1 text-xs text-iris"><Check size={12} aria-hidden /> Entered by you</span>;
  }
  if (empty) return <span className="inline-flex items-center gap-1 text-xs text-rose"><CircleSlash size={12} aria-hidden /> Left empty</span>;
  const level = LEVEL[confidenceLevel(value)];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs ${level.text}`} title={`${Math.round(value * 100)}% confidence`}>
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={`w-1 rounded-sm ${n <= level.bars ? level.tone : "bg-line"}`} style={{ height: 4 + n * 3 }} />
        ))}
      </span>
      {level.label} <span className="num text-muted">{Math.round(value * 100)}%</span>
    </span>
  );
}

export function FlagLine({ flag }: { flag: Flag }) {
  const block = flag.severity === "block";
  return (
    <li className={`flex gap-2 rounded-lg border px-3 py-2 text-sm ${block ? "border-rose/40 bg-rose/10" : "border-amber/40 bg-amber/10"}`}>
      {block ? <CircleSlash size={16} className="mt-0.5 shrink-0 text-rose" aria-hidden /> : <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber" aria-hidden />}
      <span>{flag.message}</span>
    </li>
  );
}

/** The countersign seal: a ring that fills as receipts pass every check. */
export function Seal({ done, total, size = 132 }: { done: number; total: number; size?: number }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  const share = total === 0 ? 0 : done / total;
  const complete = total > 0 && done === total;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={`${done} of ${total} receipts countersigned`} className={complete ? "stamp" : ""} key={complete ? "full" : "part"}>
      <circle cx="60" cy="60" r="56" fill="none" stroke="var(--color-line)" strokeWidth="1" strokeDasharray="2 4" />
      <circle cx="60" cy="60" r={r} fill="none" stroke="var(--color-line)" strokeWidth="6" />
      <circle
        cx="60" cy="60" r={r} fill="none" stroke={complete ? "var(--color-seal)" : "var(--color-iris)"} strokeWidth="6" strokeLinecap="round"
        strokeDasharray={`${c * share} ${c}`} transform="rotate(-90 60 60)" style={{ transition: "stroke-dasharray 500ms ease" }}
      />
      <text x="60" y="58" textAnchor="middle" fontSize="24" fontWeight="700" fill="var(--color-paper)" fontFamily="var(--font-display)">{done}/{total}</text>
      <text x="60" y="76" textAnchor="middle" fontSize="9.5" fill="var(--color-muted)">countersigned</text>
    </svg>
  );
}
