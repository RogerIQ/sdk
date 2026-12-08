/**
 * Verify a RogerIQ webhook signature (with optional timestamp replay protection).
 *
 * Uses the Web Crypto API so it works in Node 18+, Cloudflare Workers,
 * Deno, and modern browsers without bringing in a crypto dependency.
 *
 *   import { verifyWebhookSignature } from "@rogeriq/sdk";
 *
 *   const ok = await verifyWebhookSignature(
 *     rawBody,                        // string — the raw request body, NOT JSON-parsed
 *     req.headers["x-rogeriq-signature"],
 *     process.env.WEBHOOK_SECRET!,
 *     { timestamp: req.headers["x-rogeriq-timestamp"], toleranceSeconds: 300 },
 *   );
 */

export interface VerifyWebhookOptions {
  /**
   * Optional timestamp value (e.g. X-RogerIQ-Timestamp header) as Unix seconds,
   * Unix milliseconds, or ISO-8601 date string. When provided (including null),
   * verification rejects expired or unparseable timestamps.
   */
  timestamp?: string | number | null;
  /** Maximum allowed age / clock skew in seconds (default: 300). */
  toleranceSeconds?: number;
  /** Override current time in milliseconds (useful in tests). */
  nowMs?: number;
}

const DEFAULT_TOLERANCE_SECONDS = 300;

export async function verifyWebhookSignature(
  payload: string,
  signature: string | null | undefined,
  secret: string,
  opts?: VerifyWebhookOptions,
): Promise<boolean> {
  if (!signature) return false;

  if (opts && opts.timestamp !== undefined) {
    const tsSeconds = parseTimestampToSeconds(opts.timestamp);
    if (tsSeconds === null) return false;
    const tolerance = opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
    if (!Number.isFinite(tolerance) || tolerance < 0) return false;
    const nowSeconds = (opts.nowMs ?? Date.now()) / 1000;
    if (Math.abs(nowSeconds - tsSeconds) > tolerance) return false;
  }

  const received = signature.replace(/^sha256=/, "");
  const expected = await signPayload(payload, secret);
  return timingSafeEqualHex(expected, received);
}

/** Useful if you need to forward the signed body across services. */
export async function signWebhookPayload(payload: string, secret: string): Promise<string> {
  return `sha256=${await signPayload(payload, secret)}`;
}

function parseTimestampToSeconds(value: string | number | null): number | null {
  if (value === null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return value > 1e12 ? value / 1000 : value;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return num > 1e12 ? num / 1000 : num;
  }
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  return parsedMs / 1000;
}

async function signPayload(payload: string, secret: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "Web Crypto API not available. Use Node >= 18, Workers, Deno, or a modern browser.",
    );
  }
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}
