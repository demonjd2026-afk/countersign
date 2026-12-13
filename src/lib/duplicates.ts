import type { Receipt } from "./schema";

/**
 * Duplicate detection at three strengths, strongest first:
 *   identical file  → same SHA-256
 *   same picture    → perceptual hashes within a few bits (a re-saved or resized photo)
 *   same purchase   → same merchant, date, total and currency (a photo and a PDF of one bill)
 */

export interface DuplicateHit {
  of: string;
  reason: string;
}

export const normaliseMerchant = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\b(pvt|ltd|llc|inc|gmbh|co|corp|limited|private|restaurant|store)\b/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");

export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let bits = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return bits;
}

const SAME_PICTURE_BITS = 6;

function purchaseKey(r: Receipt): string | null {
  const f = r.fields;
  if (!f?.merchant.value || !f.date.value || !f.total.value || !f.currency.value) return null;
  return [normaliseMerchant(f.merchant.value), f.date.value, Number(f.total.value).toFixed(3), f.currency.value].join("|");
}

/** For each receipt that repeats an earlier one, say which and why. The earliest copy is never flagged. */
export function findDuplicates(receipts: Receipt[]): Map<string, DuplicateHit> {
  const hits = new Map<string, DuplicateHit>();
  const ordered = [...receipts].sort((a, b) => a.addedAt - b.addedAt);
  for (let i = 0; i < ordered.length; i++) {
    const current = ordered[i]!;
    for (let j = 0; j < i; j++) {
      const earlier = ordered[j]!;
      if (hits.has(earlier.id)) continue;
      let reason: string | null = null;
      if (current.sha256 === earlier.sha256) reason = "the exact same file";
      else if (current.dhash && earlier.dhash && hamming(current.dhash, earlier.dhash) <= SAME_PICTURE_BITS) {
        reason = "the same picture, re-saved or resized";
      } else {
        const key = purchaseKey(current);
        if (key && key === purchaseKey(earlier)) reason = "the same merchant, date and total";
      }
      if (reason) {
        hits.set(current.id, { of: earlier.id, reason });
        break;
      }
    }
  }
  return hits;
}
