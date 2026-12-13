import "server-only";
import type { z } from "zod";

/**
 * One function — "read these parts, give me JSON that fits this schema" — over two providers.
 *
 * Gemini is tried first (free tier), Claude second if a key is configured. Within a provider
 * the configured models are tried in order, so a rate limit, an overload or a retired model
 * name degrades to the next option instead of failing the user's upload.
 */

export interface FilePart {
  mime: string;
  base64: string;
}

export interface JsonRequest<T> {
  system: string;
  user: string;
  file?: FilePart;
  /** JSON Schema describing the reply (no $ref, nullable expressed as type arrays). */
  jsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  maxOutputTokens?: number;
}

export interface JsonResult<T> {
  data: T;
  model: string;
  attempts: string[];
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly kind: "config" | "busy" | "bad_output" | "upstream",
    readonly attempts: string[] = [],
  ) {
    super(message);
  }
}

/** One model call may take this long; one whole request (all fallbacks included) may take BUDGET_MS. */
const TIMEOUT_MS = 22_000;
const BUDGET_MS = 50_000;
/** Overridable so the test suite can point the app at a local stand-in for the model API. */
const GEMINI_BASE = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504, 529]);

const list = (value: string | undefined, fallback: string): string[] =>
  (value ?? fallback)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[\w.\-:]{3,80}$/.test(s));

/** Gemini's schema dialect: upper-case types and `nullable` instead of type arrays. */
function toGeminiSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toGeminiSchema);
  if (!node || typeof node !== "object") return node;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (key === "type") {
      const types = Array.isArray(value) ? (value as string[]) : [value as string];
      const main = types.find((t) => t !== "null") ?? "string";
      out.type = main.toUpperCase();
      if (types.includes("null")) out.nullable = true;
    } else if (key === "additionalProperties") {
      continue;
    } else if (key === "properties") {
      out.properties = Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, toGeminiSchema(v)]));
      out.propertyOrdering = Object.keys(value as object);
    } else if (key === "enum") {
      out.enum = (value as unknown[]).filter((v) => v !== null);
    } else {
      out[key] = toGeminiSchema(value);
    }
  }
  return out;
}

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const json: unknown = await res.json().catch(() => null);
  return { status: res.status, json };
}

/**
 * `strict` sends the schema for constrained decoding and asks for low thinking. If a model
 * rejects either (HTTP 400), the same request is retried in plain JSON mode with the schema
 * written into the prompt; the reply is validated by zod either way.
 */
async function callGemini<T>(model: string, key: string, req: JsonRequest<T>, strict: boolean, timeoutMs: number): Promise<{ status: number; text: string | null }> {
  const parts: unknown[] = [];
  if (req.file) parts.push({ inlineData: { mimeType: req.file.mime, data: req.file.base64 } });
  parts.push({ text: strict ? req.user : `${req.user}\n\nReply with one JSON object that matches this JSON Schema exactly:\n${JSON.stringify(req.jsonSchema)}` });
  const { status, json } = await post(
    `${GEMINI_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { "x-goog-api-key": key },
    {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: req.maxOutputTokens ?? 8192,
        responseMimeType: "application/json",
        // Transcription needs little deliberation; low thinking cuts latency several-fold.
        ...(strict ? { responseSchema: toGeminiSchema(req.jsonSchema), thinkingConfig: { thinkingLevel: "low" } } : {}),
      },
    },
    timeoutMs,
  );
  const candidate = (json as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> } | null)?.candidates?.[0];
  const text = candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? null;
  return { status, text: text || null };
}

async function callClaude<T>(model: string, key: string, req: JsonRequest<T>, timeoutMs: number): Promise<{ status: number; text: string | null }> {
  const content: unknown[] = [];
  if (req.file) {
    const source = { type: "base64", media_type: req.file.mime, data: req.file.base64 };
    content.push(req.file.mime === "application/pdf" ? { type: "document", source } : { type: "image", source });
  }
  content.push({ type: "text", text: req.user });
  const { status, json } = await post(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": key, "anthropic-version": "2023-06-01" },
    {
      model,
      max_tokens: req.maxOutputTokens ?? 8192,
      system: req.system,
      messages: [{ role: "user", content }],
      // A forced tool call is how Claude is held to a schema.
      tools: [{ name: "record", description: "Record the structured result.", input_schema: req.jsonSchema }],
      tool_choice: { type: "tool", name: "record" },
    },
    timeoutMs,
  );
  const blocks = (json as { content?: Array<{ type: string; input?: unknown }> } | null)?.content ?? [];
  const input = blocks.find((b) => b.type === "tool_use")?.input;
  return { status, text: input === undefined ? null : JSON.stringify(input) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function configuredProviders(): string[] {
  return [process.env.GEMINI_API_KEY ? "gemini" : null, process.env.ANTHROPIC_API_KEY ? "claude" : null].filter(Boolean) as string[];
}

type Route = { label: string; flexible: boolean; run: (strict: boolean, timeoutMs: number) => Promise<{ status: number; text: string | null }> };

/**
 * Providers in the order they are tried. Claude goes first when its key is present because it
 * answered receipt reads in a few seconds in testing while Gemini's free tier took 15 to 60;
 * set LLM_ORDER=gemini,claude to prefer the free tier.
 */
function routesFor<T>(req: JsonRequest<T>): Route[] {
  const gemini = process.env.GEMINI_API_KEY;
  const claude = process.env.ANTHROPIC_API_KEY;
  const byProvider: Record<string, Route[]> = {
    gemini: gemini
      ? list(process.env.GEMINI_MODELS, "gemini-3.1-flash-lite,gemini-3.8-flash,gemini-flash-latest").map((m) => ({ label: m, flexible: true, run: (strict: boolean, ms: number) => callGemini(m, gemini, req, strict, ms) }))
      : [],
    claude: claude
      ? list(process.env.ANTHROPIC_MODELS, "claude-haiku-5-5,claude-sonnet-5-5").map((m) => ({ label: m, flexible: false, run: (_strict: boolean, ms: number) => callClaude(m, claude, req, ms) }))
      : [],
  };
  const order = (process.env.LLM_ORDER ?? "claude,gemini").split(",").map((s) => s.trim().toLowerCase());
  const seen = new Set<string>();
  return [...order, "claude", "gemini"].flatMap((name) => (seen.has(name) ? [] : (seen.add(name), byProvider[name] ?? [])));
}

export async function generateJson<T>(req: JsonRequest<T>): Promise<JsonResult<T>> {
  const routes = routesFor(req);
  if (routes.length === 0) throw new LlmError("No model API key is configured on the server.", "config");
  const deadline = Date.now() + BUDGET_MS;

  const attempts: string[] = [];
  let sawBusy = false;
  let sawBadOutput = false;

  for (const route of routes) {
    let strict = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      let status = 0;
      let text: string | null = null;
      const remaining = deadline - Date.now();
      if (remaining < 4000) {
        attempts.push("time budget for this request used up");
        throw new LlmError("The AI models took too long to answer.", "busy", attempts);
      }
      try {
        ({ status, text } = await route.run(strict, Math.min(TIMEOUT_MS, remaining)));
      } catch {
        attempts.push(`${route.label}: timed out or unreachable`);
        sawBusy = true;
        break;
      }
      if (status === 200 && text) {
        let raw: unknown;
        try {
          // Tolerate a reply wrapped in a Markdown code fence.
          raw = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
        } catch {
          raw = undefined;
        }
        const parsed = req.schema.safeParse(raw);
        if (parsed.success) return { data: parsed.data, model: route.label, attempts };
        attempts.push(`${route.label}: reply did not fit the schema`);
        sawBadOutput = true;
        if (attempt >= 1) break;
        continue; // one more try on the same model, then move on
      }
      attempts.push(`${route.label}: HTTP ${status}${status === 200 ? " with an empty reply" : ""}`);
      if (status === 400 && strict && route.flexible) {
        strict = false; // the model may not support this schema or parameter; try the plain variant
        continue;
      }
      if (RETRYABLE.has(status) && attempt === 0) {
        sawBusy = true;
        await sleep(600 + Math.random() * 600);
        continue;
      }
      if (RETRYABLE.has(status)) sawBusy = true;
      break; // 401/403/404 or repeated failure: move to the next model
    }
  }

  if (sawBadOutput) throw new LlmError("The model's reply could not be validated, so it was discarded.", "bad_output", attempts);
  if (sawBusy) throw new LlmError("The AI models are busy or rate-limited right now.", "busy", attempts);
  throw new LlmError("The AI provider rejected the request.", "upstream", attempts);
}
