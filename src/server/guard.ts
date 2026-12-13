import "server-only";
import { NextResponse } from "next/server";

/** Largest upload accepted. Photos are downscaled in the browser first, so this is generous. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Decide the file type from its first bytes. The browser-supplied MIME type is never trusted. */
export function sniffMime(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "image/png";
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return "image/webp";
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46) return "application/pdf";
  return null;
}

interface Window {
  count: number;
  resetAt: number;
}
const windows = new Map<string, Window>();

/**
 * Fixed-window limiter keyed by client address and route.
 * It lives in the server instance's memory: enough to stop one visitor from draining the
 * model quota, with no external service to configure. A multi-region deployment would move
 * this to a shared store.
 */
export function rateLimit(req: Request, route: string, limit: number, windowMs: number): NextResponse | null {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || req.headers.get("x-real-ip") || "local";
  const key = `${route}:${ip}`;
  const now = Date.now();
  if (windows.size > 5000) for (const [k, w] of windows) if (w.resetAt < now) windows.delete(k);
  const w = windows.get(key);
  if (!w || w.resetAt < now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  w.count += 1;
  if (w.count <= limit) return null;
  const retry = Math.ceil((w.resetAt - now) / 1000);
  return fail(429, `Too many requests. Try again in ${retry} seconds.`, { "retry-after": String(retry) });
}

/** Reject cross-site POSTs: the API is for this app's own pages only. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin GETs and non-browser clients send none
  try {
    const host = new URL(origin).host;
    // Behind a proxy the public host arrives in x-forwarded-host.
    return host === req.headers.get("host") || host === req.headers.get("x-forwarded-host");
  } catch {
    return false;
  }
}

export function fail(status: number, error: string, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json({ error }, { status, headers: { "cache-control": "no-store", ...headers } });
}
