import { formatMinor, toMinor } from "./money";
import type { Flag, Receipt } from "./schema";

/** Spending rules the user sets once; every receipt is checked against them in code. */
export interface Policy {
  /** Highest allowed Meals receipt, as a decimal in the report currency. Empty means no limit. */
  mealLimit: string;
  flagAlcohol: boolean;
  /** Receipts older than this many days are flagged. 0 means no limit. */
  maxAgeDays: number;
}

export const DEFAULT_POLICY: Policy = { mealLimit: "", flagAlcohol: false, maxAgeDays: 0 };

export function checkPolicy(
  r: Receipt,
  converted: bigint | null,
  reportCurrency: string,
  policy: Policy,
  today: string,
): Flag[] {
  const flags: Flag[] = [];
  const f = r.fields;
  if (!f) return flags;

  const limit = policy.mealLimit ? toMinor(policy.mealLimit, reportCurrency) : null;
  if (limit !== null && f.category.value === "Meals" && converted !== null && converted > limit) {
    flags.push({
      code: "policy",
      severity: "warn",
      message: `Meal of ${formatMinor(converted, reportCurrency)} is over the ${formatMinor(limit, reportCurrency)} limit.`,
    });
  }
  if (policy.flagAlcohol) {
    const items = r.lineItems.filter((li) => li.restricted === "alcohol").map((li) => li.description);
    if (items.length) {
      flags.push({ code: "policy", severity: "warn", message: `Contains alcohol: ${items.slice(0, 3).join(", ")}.` });
    }
  }
  if (policy.maxAgeDays > 0 && f.date.value) {
    const age = Math.floor((Date.parse(today) - Date.parse(f.date.value)) / 86_400_000);
    if (age > policy.maxAgeDays) {
      flags.push({ code: "policy", severity: "warn", message: `Receipt is ${age} days old; the limit is ${policy.maxAgeDays}.` });
    }
  }
  return flags;
}
