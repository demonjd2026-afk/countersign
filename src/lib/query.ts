import { formatMinor, toMinor } from "./money";
import type { Row } from "./ledger";
import type { Plan } from "./schema";

/**
 * Runs a query plan over the ledger.
 *
 * The language model's only job in Q&A is to translate a question into a `Plan`. It is
 * never shown an amount and never writes one: every figure in an answer is computed here,
 * from rows the user can open. That makes "trace the answer back to receipts" true by
 * construction rather than by prompt.
 */

export interface AnswerGroup {
  key: string;
  minor: bigint;
  count: number;
  ids: string[];
}

export interface Answer {
  title: string;
  /** Headline figure, already formatted. Null for lists and unanswerable questions. */
  headline: string | null;
  detail: string;
  groups: AnswerGroup[];
  /** Receipts the answer was computed from. */
  ids: string[];
  answerable: boolean;
}

function isoWeek(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function groupKey(row: Row, by: Plan["group_by"]): string {
  const f = row.receipt.fields!;
  switch (by) {
    case "category":
      return f.category.value ?? "Uncategorised";
    case "merchant":
      return f.merchant.value ?? "Unknown merchant";
    case "currency":
      return f.currency.value ?? "Unknown";
    case "week":
      return f.date.value ? isoWeek(f.date.value) : "No date";
    case "month":
      return f.date.value ? f.date.value.slice(0, 7) : "No date";
    default:
      return "all";
  }
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function runPlan(plan: Plan, rows: Row[], currency: string): Answer {
  if (!plan.answerable) {
    return {
      title: plan.title,
      headline: null,
      detail: plan.reason ?? "The receipts in this report do not contain that information.",
      groups: [],
      ids: [],
      answerable: false,
    };
  }

  const fl = plan.filters;
  const min = fl.min_amount ? toMinor(fl.min_amount, currency) : null;
  const max = fl.max_amount ? toMinor(fl.max_amount, currency) : null;
  // Flag questions ("which receipts have problems?") look at everything; money questions only at counted rows.
  const pool = fl.only_flagged ? rows.filter((r) => r.flags.length > 0 && r.receipt.fields) : rows.filter((r) => r.counted);

  const matched = pool.filter((row) => {
    const f = row.receipt.fields!;
    if (fl.categories?.length && !(f.category.value && fl.categories.includes(f.category.value as never))) return false;
    if (fl.merchants?.length && !(f.merchant.value && fl.merchants.some((m) => sameText(m, f.merchant.value!)))) return false;
    if (fl.currencies?.length && !(f.currency.value && fl.currencies.includes(f.currency.value))) return false;
    // A flagged receipt with no readable date still belongs in "what needs my attention".
    const undated = fl.only_flagged === true && !f.date.value;
    if (fl.date_from && !undated && !(f.date.value && f.date.value >= fl.date_from)) return false;
    if (fl.date_to && !undated && !(f.date.value && f.date.value <= fl.date_to)) return false;
    if (min !== null && !(row.convertedMinor !== null && row.convertedMinor >= min)) return false;
    if (max !== null && !(row.convertedMinor !== null && row.convertedMinor <= max)) return false;
    return true;
  });

  const ids = matched.map((r) => r.receipt.id);
  const n = matched.length;
  const noun = n === 1 ? "receipt" : "receipts";
  if (n === 0) {
    return { title: plan.title, headline: null, detail: "No receipts in this report match that question.", groups: [], ids, answerable: true };
  }

  const amounts = matched.map((r) => r.convertedMinor ?? 0n);
  const total = amounts.reduce((a, b) => a + b, 0n);

  // When every match was paid in one foreign currency, also give the sum as printed.
  const paidIn = new Set(matched.map((r) => r.receipt.fields!.currency.value));
  const only = paidIn.size === 1 ? [...paidIn][0] : null;
  const asPrinted =
    only && only !== currency && matched.every((r) => r.originalMinor !== null)
      ? ` That is ${formatMinor(matched.reduce((a, r) => a + r.originalMinor!, 0n), only)} as printed.`
      : "";
  const note = plan.reason ? ` ${plan.reason}` : "";

  const buckets = new Map<string, AnswerGroup>();
  if (plan.group_by !== "none") {
    for (const row of matched) {
      const key = groupKey(row, plan.group_by);
      const g = buckets.get(key) ?? { key, minor: 0n, count: 0, ids: [] };
      g.minor += row.convertedMinor ?? 0n;
      g.count += 1;
      g.ids.push(row.receipt.id);
      buckets.set(key, g);
    }
  }
  const groups = [...buckets.values()].sort((a, b) => (b.minor > a.minor ? 1 : b.minor < a.minor ? -1 : a.key.localeCompare(b.key)));

  let headline: string | null;
  let detail: string;
  switch (plan.metric) {
    case "count":
      headline = String(n);
      detail = `${n} ${noun} match, worth ${formatMinor(total, currency)} in total.`;
      break;
    case "average": {
      const avg = (total + BigInt(n) / 2n) / BigInt(n);
      headline = formatMinor(avg, currency);
      detail = `Average of ${n} ${noun} (${formatMinor(total, currency)} in total).`;
      break;
    }
    case "max":
    case "min": {
      const pick = matched.reduce((best, row) => {
        const a = row.convertedMinor ?? 0n;
        const b = best.convertedMinor ?? 0n;
        return (plan.metric === "max" ? a > b : a < b) ? row : best;
      });
      headline = formatMinor(pick.convertedMinor ?? 0n, currency);
      const f = pick.receipt.fields!;
      detail = `${f.merchant.value ?? pick.receipt.fileName} on ${f.date.value ?? "an unknown date"}, the ${plan.metric === "max" ? "largest" : "smallest"} of ${n} matching ${noun}.`;
      return { title: plan.title, headline, detail, groups, ids: [pick.receipt.id], answerable: true };
    }
    case "list":
      headline = null;
      detail = `${n} ${noun}, ${formatMinor(total, currency)} in total.`;
      break;
    default:
      headline = formatMinor(total, currency);
      detail = `Added up from ${n} ${noun}.${asPrinted}`;
  }
  return { title: plan.title, headline, detail: detail + note, groups, ids, answerable: true };
}
