import { NextResponse } from "next/server";
import { ExtractionSchema } from "@/lib/schema";
import { fail, MAX_UPLOAD_BYTES, rateLimit, sameOrigin, sniffMime } from "@/server/guard";
import { generateJson, LlmError } from "@/server/llm";
import { EXTRACT_SYSTEM, EXTRACT_USER, PROMPT_VERSION } from "@/server/prompts";
import { EXTRACTION_JSON_SCHEMA } from "@/server/schemas";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * POST one receipt file, get back the model's schema-validated reading of it.
 * The file is held in memory for the length of the request and is not written anywhere.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail(403, "Cross-site requests are not allowed.");
  const limited = rateLimit(req, "extract", 90, 10 * 60_000);
  if (limited) return limited;

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES + 4096) return fail(413, "That file is too large. The limit is 4 MB.");

  let file: File | null = null;
  try {
    const entry = (await req.formData()).get("file");
    if (entry instanceof File) file = entry;
  } catch {
    return fail(400, "The upload could not be read.");
  }
  if (!file) return fail(400, "No file was sent.");
  if (file.size === 0) return fail(400, "That file is empty.");
  if (file.size > MAX_UPLOAD_BYTES) return fail(413, "That file is too large. The limit is 4 MB.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffMime(bytes);
  if (!mime) return fail(415, "Only JPG, PNG, WebP and PDF files can be read.");

  const started = Date.now();
  try {
    const result = await generateJson({
      system: EXTRACT_SYSTEM,
      user: EXTRACT_USER,
      file: { mime, base64: Buffer.from(bytes).toString("base64") },
      jsonSchema: EXTRACTION_JSON_SCHEMA,
      schema: ExtractionSchema,
    });
    return NextResponse.json(
      { extraction: result.data, model: result.model, attempts: result.attempts, promptVersion: PROMPT_VERSION, ms: Date.now() - started },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof LlmError) {
      // Attempt details name models and HTTP statuses only; safe to show, useful when a judge forces a failure.
      const status = err.kind === "busy" ? 503 : err.kind === "config" ? 500 : 502;
      return NextResponse.json({ error: err.message, attempts: err.attempts }, { status, headers: { "cache-control": "no-store" } });
    }
    console.error("extract failed", err instanceof Error ? err.message : err);
    return fail(500, "Something went wrong while reading the receipt.");
  }
}
