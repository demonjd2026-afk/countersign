import { z } from "zod";

/** Categories the model may choose from. A closed list keeps reports comparable across batches. */
export const CATEGORIES = [
  "Meals",
  "Travel",
  "Lodging",
  "Transport",
  "Groceries",
  "Office supplies",
  "Software",
  "Utilities",
  "Entertainment",
  "Health",
  "Other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const FIELD_KEYS = ["merchant", "date", "total", "currency", "tax", "category"] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

const confidence = z.number().min(0).max(1);
const nullableText = z.string().trim().max(300).nullable();

/** What the model reports for one printed value: the normalised value AND the characters it read. */
const readField = z.object({
  value: nullableText,
  raw: nullableText,
  confidence,
});

/**
 * The contract between the model and the rest of the system. The model's reply is parsed
 * against this before anything else looks at it; a reply that does not fit is a failed read,
 * not a partially trusted one.
 */
export const ExtractionSchema = z.object({
  is_receipt: z.boolean(),
  legibility: z.enum(["clear", "partial", "unreadable"]),
  language: nullableText,
  merchant: readField,
  date: readField,
  total: readField,
  currency: readField,
  tax: readField,
  category: z.object({ value: z.enum(CATEGORIES).nullable(), confidence }),
  line_items: z
    .array(
      z.object({
        description: z.string().trim().max(200),
        amount: nullableText,
        restricted: z.enum(["alcohol", "tobacco"]).nullable(),
      }),
    )
    .max(60),
  notes: nullableText,
});
export type Extraction = z.infer<typeof ExtractionSchema>;

/** A field as the ledger holds it, after code has checked the model's reading. */
export interface Field {
  value: string | null;
  /** Characters as printed on the receipt, when the model supplied them. */
  raw: string | null;
  confidence: number;
  source: "ai" | "user";
  /** Plain-language reasons the confidence is what it is. */
  reasons: string[];
}

export type Fields = Record<FieldKey, Field>;

export interface LineItem {
  description: string;
  amount: string | null;
  restricted: "alcohol" | "tobacco" | null;
}

export interface TraceStep {
  tool: "vision-model" | "grounding-check" | "arithmetic-check" | "image-quality" | "retry";
  label: string;
  detail: string;
  ok: boolean;
}

export type ReceiptStatus = "queued" | "reading" | "done" | "error";

export interface Receipt {
  id: string;
  fileName: string;
  mime: string;
  size: number;
  sha256: string;
  /** 64-bit perceptual hash as hex, images only. */
  dhash: string | null;
  /** Variance of the Laplacian; low means out of focus. Images only. */
  sharpness: number | null;
  addedAt: number;
  status: ReceiptStatus;
  error: string | null;
  legibility: Extraction["legibility"] | null;
  isReceipt: boolean;
  language: string | null;
  notes: string | null;
  fields: Fields | null;
  lineItems: LineItem[];
  trace: TraceStep[];
  model: string | null;
  /** The user has looked at a duplicate warning and wants this receipt counted anyway. */
  keepDuplicate: boolean;
  /** Who paid, when the report is being split between people. */
  paidBy?: string | null;
}

export type FlagCode =
  | "unreadable"
  | "not_receipt"
  | "missing"
  | "mismatch"
  | "duplicate"
  | "date"
  | "no_rate"
  | "policy"
  | "blurry";

export interface Flag {
  code: FlagCode;
  severity: "block" | "warn";
  message: string;
  field?: FieldKey;
}

export const confidenceLevel = (c: number): "high" | "medium" | "low" =>
  c >= 0.85 ? "high" : c >= 0.6 ? "medium" : "low";

/** One question → one query plan. The model writes the plan; code runs it. */
export const PlanSchema = z.object({
  answerable: z.boolean(),
  reason: nullableText,
  title: z.string().trim().max(120),
  metric: z.enum(["sum", "count", "average", "max", "min", "list"]),
  group_by: z.enum(["none", "category", "merchant", "week", "month", "currency"]),
  filters: z.object({
    categories: z.array(z.enum(CATEGORIES)).max(11).nullable(),
    merchants: z.array(z.string().max(300)).max(50).nullable(),
    date_from: nullableText,
    date_to: nullableText,
    currencies: z.array(z.string().length(3)).max(20).nullable(),
    min_amount: nullableText,
    max_amount: nullableText,
    only_flagged: z.boolean().nullable(),
  }),
});
export type Plan = z.infer<typeof PlanSchema>;

export const AskRequestSchema = z.object({
  question: z.string().trim().min(2).max(300),
  merchants: z.array(z.string().max(300)).max(200),
  reportCurrency: z.string().length(3),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateRange: z.object({ from: z.string().nullable(), to: z.string().nullable() }),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;

export interface RateQuote {
  rate: string;
  /** The date the provider actually quoted (may precede the receipt date on non-trading days). */
  rateDate: string;
  source: string;
}
