import type { Row } from "./ledger";

/**
 * Splits the counted receipts equally between a group and works out who owes whom.
 * Everything is integer minor units: a receipt that does not divide evenly gives its spare
 * units to people in rotation, so shares always add back up to the receipt.
 */

export interface Transfer {
  from: string;
  to: string;
  minor: bigint;
}

export interface Settlement {
  paid: Record<string, bigint>;
  share: Record<string, bigint>;
  /** paid minus share: positive means the group owes this person. */
  balance: Record<string, bigint>;
  transfers: Transfer[];
  /** Counted receipts with no payer chosen yet; they are left out of the split. */
  unassigned: number;
  splitMinor: bigint;
}

export function cleanPeople(input: string): string[] {
  const seen = new Set<string>();
  const people: string[] = [];
  for (const raw of input.split(",")) {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, 30);
    const key = name.toLowerCase();
    if (name && !seen.has(key) && people.length < 12) {
      seen.add(key);
      people.push(name);
    }
  }
  return people;
}

export function settle(rows: Row[], people: string[]): Settlement {
  const zero = () => Object.fromEntries(people.map((p) => [p, 0n])) as Record<string, bigint>;
  const paid = zero();
  const share = zero();
  const n = BigInt(people.length);
  let unassigned = 0;
  let splitMinor = 0n;
  let turn = 0;

  for (const row of rows) {
    if (!row.counted || row.convertedMinor === null) continue;
    const payer = row.receipt.paidBy;
    if (!payer || !people.includes(payer)) {
      unassigned += 1;
      continue;
    }
    const amount = row.convertedMinor;
    const negative = amount < 0n;
    const abs = negative ? -amount : amount;
    const base = abs / n;
    const spare = Number(abs - base * n);
    people.forEach((person, i) => {
      // Spare units go to a different person each receipt so no one always pays the extra paisa.
      const extra = (i - turn + people.length * 1000) % people.length < spare ? 1n : 0n;
      const part = base + extra;
      share[person] = share[person]! + (negative ? -part : part);
    });
    paid[payer] = paid[payer]! + amount;
    splitMinor += amount;
    turn += 1;
  }

  const balance = Object.fromEntries(people.map((p) => [p, paid[p]! - share[p]!])) as Record<string, bigint>;
  const owed = people.filter((p) => balance[p]! > 0n).map((p) => ({ name: p, left: balance[p]! }));
  const owing = people.filter((p) => balance[p]! < 0n).map((p) => ({ name: p, left: -balance[p]! }));
  const big = (a: { left: bigint }, b: { left: bigint }) => (b.left > a.left ? 1 : b.left < a.left ? -1 : 0);
  const transfers: Transfer[] = [];
  // Settle the largest debt against the largest credit until everyone is square.
  while (owed.length && owing.length) {
    owed.sort(big);
    owing.sort(big);
    const [creditor, debtor] = [owed[0]!, owing[0]!];
    const amount = creditor.left < debtor.left ? creditor.left : debtor.left;
    transfers.push({ from: debtor.name, to: creditor.name, minor: amount });
    creditor.left -= amount;
    debtor.left -= amount;
    if (creditor.left === 0n) owed.shift();
    if (debtor.left === 0n) owing.shift();
  }
  return { paid, share, balance, transfers, unassigned, splitMinor };
}
