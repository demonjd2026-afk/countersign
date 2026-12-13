import { CATEGORIES } from "@/lib/schema";

/** JSON Schema twins of the zod schemas in lib/schema.ts, in the shape model APIs accept. */

const text = { type: ["string", "null"] };
const read = {
  type: "object",
  properties: { value: text, raw: text, confidence: { type: "number" } },
  required: ["value", "raw", "confidence"],
  additionalProperties: false,
};

export const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    is_receipt: { type: "boolean" },
    legibility: { type: "string", enum: ["clear", "partial", "unreadable"] },
    language: text,
    merchant: read,
    date: read,
    total: read,
    currency: read,
    tax: read,
    category: {
      type: "object",
      properties: { value: { type: ["string", "null"], enum: [...CATEGORIES, null] }, confidence: { type: "number" } },
      required: ["value", "confidence"],
      additionalProperties: false,
    },
    line_items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: { type: "string" },
          amount: text,
          restricted: { type: ["string", "null"], enum: ["alcohol", "tobacco", null] },
        },
        required: ["description", "amount", "restricted"],
        additionalProperties: false,
      },
    },
    notes: text,
  },
  required: ["is_receipt", "legibility", "language", "merchant", "date", "total", "currency", "tax", "category", "line_items", "notes"],
  additionalProperties: false,
};

const textList = { type: ["array", "null"], items: { type: "string" } };

export const PLAN_JSON_SCHEMA = {
  type: "object",
  properties: {
    answerable: { type: "boolean" },
    reason: text,
    title: { type: "string" },
    metric: { type: "string", enum: ["sum", "count", "average", "max", "min", "list"] },
    group_by: { type: "string", enum: ["none", "category", "merchant", "week", "month", "currency"] },
    filters: {
      type: "object",
      properties: {
        categories: { type: ["array", "null"], items: { type: "string", enum: [...CATEGORIES] } },
        merchants: textList,
        date_from: text,
        date_to: text,
        currencies: textList,
        min_amount: text,
        max_amount: text,
        only_flagged: { type: ["boolean", "null"] },
      },
      required: ["categories", "merchants", "date_from", "date_to", "currencies", "min_amount", "max_amount", "only_flagged"],
      additionalProperties: false,
    },
  },
  required: ["answerable", "reason", "title", "metric", "group_by", "filters"],
  additionalProperties: false,
};
