"use client";

import { del, delMany, get, keys, set } from "idb-keyval";
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { countersign } from "./checks";
import { prepareFile } from "./image";
import { deriveLedger, rateKey, type RateBook, type RateState, type Settings } from "./ledger";
import { DEFAULT_POLICY } from "./policy";
import { ExtractionSchema, type Field, type FieldKey, type RateQuote, type Receipt, type TraceStep } from "./schema";

/**
 * All state lives in the browser. Receipts and their images are kept in IndexedDB on this
 * device so a reload does not lose work; the server keeps nothing.
 */

const STATE_KEY = "countersign:state:v1";
const blobKey = (id: string) => `countersign:blob:${id}`;

interface State {
  hydrated: boolean;
  receipts: Receipt[];
  rates: RateBook;
  settings: Settings;
}

type Action =
  | { type: "hydrate"; receipts: Receipt[]; settings: Settings }
  | { type: "add"; receipts: Receipt[] }
  | { type: "patch"; id: string; patch: Partial<Receipt> }
  | { type: "remove"; id: string }
  | { type: "clear" }
  | { type: "rate"; key: string; state: RateState | null }
  | { type: "settings"; settings: Settings };

const initial: State = { hydrated: false, receipts: [], rates: {}, settings: { reportCurrency: "INR", policy: DEFAULT_POLICY } };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "hydrate":
      return { ...state, hydrated: true, receipts: action.receipts, settings: action.settings };
    case "add":
      return { ...state, receipts: [...state.receipts, ...action.receipts] };
    case "patch":
      return { ...state, receipts: state.receipts.map((r) => (r.id === action.id ? { ...r, ...action.patch } : r)) };
    case "remove":
      return { ...state, receipts: state.receipts.filter((r) => r.id !== action.id) };
    case "clear":
      return { ...state, receipts: [], rates: {} };
    case "rate": {
      const rates = { ...state.rates };
      if (action.state) rates[action.key] = action.state;
      else delete rates[action.key];
      return { ...state, rates };
    }
    case "settings":
      return { ...state, settings: action.settings };
  }
}

export const todayIso = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_RECEIPTS = 60;
const PARALLEL_READS = 2;

export function useStore() {
  const [state, dispatch] = useReducer(reducer, initial);
  const blobs = useRef(new Map<string, Blob>());
  // Focus scores by receipt id, readable by the queue before React has committed a new receipt.
  const focus = useRef(new Map<string, number | null>());
  const queue = useRef<string[]>([]);
  const active = useRef(0);
  const live = useRef(state);
  live.current = state;

  // Restore the last session from this device.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = (await get(STATE_KEY)) as { receipts?: Receipt[]; settings?: Settings } | undefined;
        const receipts = (saved?.receipts ?? []).map((r) =>
          r.status === "queued" || r.status === "reading" ? { ...r, status: "error" as const, error: "Reading was interrupted. Retry to read it again." } : r,
        );
        for (const r of receipts) {
          const blob = (await get(blobKey(r.id))) as Blob | undefined;
          if (blob) blobs.current.set(r.id, blob);
          focus.current.set(r.id, r.sharpness);
        }
        if (!cancelled) dispatch({ type: "hydrate", receipts, settings: saved?.settings ?? initial.settings });
      } catch {
        if (!cancelled) dispatch({ type: "hydrate", receipts: [], settings: initial.settings });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (state.hydrated) void set(STATE_KEY, { receipts: state.receipts, settings: state.settings }).catch(() => {});
  }, [state.hydrated, state.receipts, state.settings]);

  const read = useCallback(async (id: string) => {
    const blob = blobs.current.get(id);
    if (!blob) {
      dispatch({ type: "patch", id, patch: { status: "error", error: "The image is no longer stored on this device. Add the receipt again." } });
      return;
    }
    const sharpness = focus.current.get(id) ?? null;
    dispatch({ type: "patch", id, patch: { status: "reading", error: null } });
    const trace: TraceStep[] = [];

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const form = new FormData();
        form.append("file", blob, "receipt");
        const res = await fetch("/api/extract", { method: "POST", body: form });
        const body = (await res.json().catch(() => null)) as { extraction?: unknown; model?: string; error?: string; attempts?: string[]; ms?: number } | null;

        if (res.ok && body) {
          const parsed = ExtractionSchema.safeParse(body.extraction);
          if (!parsed.success) throw new Error("The server's reply was not in the expected shape, so it was discarded.");
          for (const note of body.attempts ?? []) trace.push({ tool: "retry", label: "Model fallback", detail: note, ok: false });
          trace.push({
            tool: "vision-model",
            label: "Read the receipt",
            detail: `${body.model ?? "model"} returned structured fields in ${((body.ms ?? 0) / 1000).toFixed(1)} s (legibility: ${parsed.data.legibility}).`,
            ok: true,
          });
          const checked = countersign(parsed.data, sharpness, todayIso());
          dispatch({
            type: "patch",
            id,
            patch: {
              status: "done",
              fields: checked.fields,
              lineItems: checked.lineItems,
              trace: [...trace, ...checked.trace],
              legibility: parsed.data.legibility,
              isReceipt: parsed.data.is_receipt,
              language: parsed.data.language,
              notes: parsed.data.notes,
              model: body.model ?? null,
            },
          });
          return;
        }

        const message = body?.error ?? (res.status === 413 ? "That file is too large for the server. The limit is 4 MB." : `The server answered with HTTP ${res.status}.`);
        const retryable = res.status === 503 || res.status === 429;
        if (!retryable || attempt === 3) throw new Error(message);
        const wait = Math.min(Number(res.headers.get("retry-after") ?? 0) * 1000 || 1500 * attempt, 20_000);
        trace.push({ tool: "retry", label: `Attempt ${attempt} failed`, detail: `${message} Waiting ${(wait / 1000).toFixed(0)} s before trying again.`, ok: false });
        dispatch({ type: "patch", id, patch: { trace: [...trace] } });
        await sleep(wait);
      } catch (err) {
        const offline = err instanceof TypeError;
        if (offline && attempt < 3) {
          trace.push({ tool: "retry", label: `Attempt ${attempt} failed`, detail: "Network error. Trying again.", ok: false });
          await sleep(1200 * attempt);
          continue;
        }
        dispatch({
          type: "patch",
          id,
          patch: {
            status: "error",
            error: offline ? "Could not reach the server. Check your connection and retry." : err instanceof Error ? err.message : "Reading failed.",
            trace: [...trace],
          },
        });
        return;
      }
    }
  }, []);

  const pump = useCallback(() => {
    while (active.current < PARALLEL_READS && queue.current.length > 0) {
      const id = queue.current.shift()!;
      active.current += 1;
      void read(id).finally(() => {
        active.current -= 1;
        pump();
      });
    }
  }, [read]);

  const addFiles = useCallback(
    async (files: File[]): Promise<string[]> => {
      const problems: string[] = [];
      const room = MAX_RECEIPTS - live.current.receipts.length;
      if (files.length > room) problems.push(`A report holds up to ${MAX_RECEIPTS} receipts; ${files.length - Math.max(room, 0)} were not added.`);
      const added: Receipt[] = [];
      for (const [index, file] of files.slice(0, Math.max(room, 0)).entries()) {
        try {
          const p = await prepareFile(file);
          const id = crypto.randomUUID();
          blobs.current.set(id, p.upload);
          focus.current.set(id, p.sharpness);
          void set(blobKey(id), p.upload).catch(() => {});
          added.push({
            id,
            fileName: file.name.slice(0, 120),
            mime: p.mime,
            size: p.upload.size,
            sha256: p.sha256,
            dhash: p.dhash,
            sharpness: p.sharpness,
            addedAt: Date.now() + index,
            status: "queued",
            error: null,
            legibility: null,
            isReceipt: true,
            language: null,
            notes: null,
            fields: null,
            lineItems: [],
            trace: [],
            model: null,
            keepDuplicate: false,
          });
        } catch (err) {
          problems.push(`${file.name}: ${err instanceof Error ? err.message : "could not be added."}`);
        }
      }
      if (added.length) {
        dispatch({ type: "add", receipts: added });
        queue.current.push(...added.map((r) => r.id));
        pump();
      }
      return problems;
    },
    [pump],
  );

  const retry = useCallback(
    (id: string) => {
      dispatch({ type: "patch", id, patch: { status: "queued", error: null } });
      queue.current.push(id);
      pump();
    },
    [pump],
  );

  const editField = useCallback((id: string, key: FieldKey, value: string | null) => {
    const receipt = live.current.receipts.find((r) => r.id === id);
    if (!receipt?.fields) return;
    const field: Field = { value, raw: receipt.fields[key].raw, confidence: 1, source: "user", reasons: ["Entered by you."] };
    dispatch({ type: "patch", id, patch: { fields: { ...receipt.fields, [key]: field } } });
  }, []);

  const remove = useCallback((id: string) => {
    blobs.current.delete(id);
    void del(blobKey(id)).catch(() => {});
    dispatch({ type: "remove", id });
  }, []);

  const clearAll = useCallback(async () => {
    queue.current = [];
    blobs.current.clear();
    dispatch({ type: "clear" });
    try {
      const all = await keys();
      await delMany(all.filter((k) => typeof k === "string" && k.startsWith("countersign:")));
    } catch {
      /* nothing was stored */
    }
  }, []);

  const today = todayIso();
  const ledger = useMemo(() => deriveLedger(state.receipts, state.rates, state.settings, today), [state.receipts, state.rates, state.settings, today]);

  // Fetch each exchange rate the ledger needs, once.
  useEffect(() => {
    for (const [date, from, to] of ledger.missingRates) {
      const key = rateKey(date, from, to);
      dispatch({ type: "rate", key, state: { status: "loading" } });
      (async () => {
        try {
          const res = await fetch(`/api/rates?date=${date}&from=${from}&to=${to}`);
          const body = (await res.json().catch(() => null)) as (RateQuote & { error?: string }) | null;
          if (res.ok && body?.rate) dispatch({ type: "rate", key, state: { status: "ok", quote: { rate: body.rate, rateDate: body.rateDate, source: body.source } } });
          else dispatch({ type: "rate", key, state: { status: "error", message: body?.error ?? `HTTP ${res.status}` } });
        } catch {
          dispatch({ type: "rate", key, state: { status: "error", message: "Could not reach the exchange-rate service." } });
        }
      })();
    }
  }, [ledger.missingRates]);

  const retryRates = useCallback(() => {
    for (const [key, value] of Object.entries(live.current.rates)) if (value.status === "error") dispatch({ type: "rate", key, state: null });
  }, []);

  return {
    ...state,
    ledger,
    today,
    blobOf: (id: string) => blobs.current.get(id) ?? null,
    addFiles,
    retry,
    editField,
    remove,
    clearAll,
    retryRates,
    setPayer: (id: string, paidBy: string | null) => dispatch({ type: "patch", id, patch: { paidBy } }),
    keepDuplicate: (id: string, keep: boolean) => dispatch({ type: "patch", id, patch: { keepDuplicate: keep } }),
    setSettings: (settings: Settings) => dispatch({ type: "settings", settings }),
  };
}

export type Store = ReturnType<typeof useStore>;
