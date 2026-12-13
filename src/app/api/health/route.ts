import { NextResponse } from "next/server";
import { configuredProviders } from "@/server/llm";

export const dynamic = "force-dynamic";

/** Says which model providers are configured, without revealing any key. */
export function GET() {
  const providers = configuredProviders();
  return NextResponse.json({ ok: providers.length > 0, providers }, { headers: { "cache-control": "no-store" } });
}
