import { RogerIQError } from "./error.js";
import type { ApiErrorBody, RateLimitInfo, RequestMeta } from "./types.js";

/**
 * Low-level HTTP wrapper used by every resource client.
 *
 * - Adds X-API-Key + User-Agent.
 * - Surfaces request_id, rate-limit headers, and structured errors.
 * - Retries boundedly on 429 and transient 5xx/network errors with jittered backoff.
 * - Applies a default 30s request timeout via AbortSignal.timeout.
 */

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRY_AFTER_SECONDS = 30;
const TRANSIENT_5XX_STATUSES = new Set([500, 502, 503, 504]);

export interface HttpClientOptions {
  apiKey: string;
  apiBase: string;
  fetch?: typeof fetch;
  userAgent?: string;
  /** Maximum retries on 429 / transient 5xx / network errors (default: 2). */
  maxRetries?: number;
  /** Per-attempt request timeout in milliseconds (default: 30000). */
  timeoutMs?: number;
  /**
   * Called for every successful response. Useful for logging request IDs or
   * watching rate-limit headroom in agent loops.
   */
  onResponse?: (meta: RequestMeta) => void;
}

export interface RequestOptions {
  query?: Record<string, unknown>;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Override per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Override per-request max retries. */
  maxRetries?: number;
}

export class HttpClient {
  private apiKey: string;
  private apiBase: string;
  private fetchFn: typeof fetch;
  private userAgent: string;
  private maxRetries: number;
  private timeoutMs: number;
  private onResponse?: (meta: RequestMeta) => void;

  constructor(opts: HttpClientOptions) {
    this.apiKey = opts.apiKey;
    this.apiBase = opts.apiBase.replace(/\/$/, "");
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    this.userAgent = opts.userAgent ?? "rogeriq-sdk/1.0.0";
    this.maxRetries = Math.max(0, opts.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.onResponse = opts.onResponse;
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: RequestOptions = {},
  ): Promise<{ data: T; meta: RequestMeta; raw: unknown }> {
    const url = this.buildUrl(path, opts.query);
    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      "User-Agent": this.userAgent,
      Accept: "application/json",
      ...opts.headers,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const maxRetries = Math.max(0, opts.maxRetries ?? this.maxRetries);
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    const serializedBody = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const signal = buildRequestSignal(timeoutMs, opts.signal);

      let res: Response;
      try {
        res = await this.fetchFn(url, {
          method,
          headers,
          body: serializedBody,
          signal,
        });
      } catch (e) {
        const callerAborted = Boolean(opts.signal?.aborted);
        if (!callerAborted && attempt < maxRetries) {
          await sleep(computeJitteredBackoffMs(attempt));
          continue;
        }
        throw new RogerIQError(
          `Network error contacting ${url}: ${e instanceof Error ? e.message : String(e)}`,
          { code: "NETWORK_ERROR", status: 0 },
        );
      }

      const meta = this.metaFromResponse(res);
      const text = await res.text();
      const parsed: unknown = text ? safeJsonParse(text) : undefined;

      if (!res.ok) {
        const err = (parsed && typeof parsed === "object" ? parsed : {}) as ApiErrorBody;
        const retryAfter = resolveRetryAfterSeconds(err.retry_after, res.headers.get("Retry-After"));

        const canRetry = attempt < maxRetries && !opts.signal?.aborted;
        if (canRetry && res.status === 429) {
          if (retryAfter !== undefined && retryAfter > MAX_RETRY_AFTER_SECONDS) {
            throw new RogerIQError(err.error ?? `Request failed: ${res.status} ${res.statusText}`, {
              code: err.code,
              status: res.status,
              requestId: meta.requestId,
              issues: err.issues,
              retryAfter,
            });
          }
          const delayMs =
            retryAfter !== undefined
              ? retryAfter === 0
                ? 0
                : retryAfter * 1000 + Math.floor(Math.random() * 100)
              : computeJitteredBackoffMs(attempt);
          await sleep(delayMs);
          continue;
        }

        if (canRetry && TRANSIENT_5XX_STATUSES.has(res.status)) {
          const delayMs =
            retryAfter !== undefined && retryAfter <= MAX_RETRY_AFTER_SECONDS
              ? retryAfter === 0
                ? 0
                : retryAfter * 1000 + Math.floor(Math.random() * 100)
              : computeJitteredBackoffMs(attempt);
          await sleep(delayMs);
          continue;
        }

        throw new RogerIQError(err.error ?? `Request failed: ${res.status} ${res.statusText}`, {
          code: err.code,
          status: res.status,
          requestId: meta.requestId,
          issues: err.issues,
          retryAfter,
        });
      }

      this.onResponse?.(meta);
      const data = unwrap<T>(parsed);
      return { data, meta, raw: parsed };
    }

    throw new RogerIQError(`Request failed after ${maxRetries + 1} attempts`, {
      code: "RETRY_EXHAUSTED",
      status: 0,
    });
  }

  get<T>(path: string, opts?: RequestOptions) {
    return this.request<T>("GET", path, undefined, opts);
  }
  post<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("POST", path, body, opts);
  }
  patch<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("PATCH", path, body, opts);
  }
  put<T>(path: string, body?: unknown, opts?: RequestOptions) {
    return this.request<T>("PUT", path, body, opts);
  }
  delete<T>(path: string, opts?: RequestOptions) {
    return this.request<T>("DELETE", path, undefined, opts);
  }

  /** Opens a streaming request (e.g. SSE) and returns the raw Response without buffering the body. */
  async stream(
    method: string,
    path: string,
    body?: unknown,
    opts: RequestOptions = {},
  ): Promise<{ response: Response; meta: RequestMeta }> {
    const url = this.buildUrl(path, opts.query);
    const headers: Record<string, string> = {
      "X-API-Key": this.apiKey,
      "User-Agent": this.userAgent,
      Accept: "text/event-stream",
      ...opts.headers,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const signal = opts.signal;
    const serializedBody = body === undefined ? undefined : JSON.stringify(body);

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method,
        headers,
        body: serializedBody,
        signal,
      });
    } catch (e) {
      throw new RogerIQError(
        `Network error contacting ${url}: ${e instanceof Error ? e.message : String(e)}`,
        { code: "NETWORK_ERROR", status: 0 },
      );
    }

    const meta = this.metaFromResponse(res);
    if (!res.ok) {
      const text = await res.text();
      const parsed: unknown = text ? safeJsonParse(text) : undefined;
      const err = (parsed && typeof parsed === "object" ? parsed : {}) as ApiErrorBody;
      const retryAfter = resolveRetryAfterSeconds(err.retry_after, res.headers.get("Retry-After"));
      throw new RogerIQError(err.error ?? `Request failed: ${res.status} ${res.statusText}`, {
        code: err.code,
        status: res.status,
        requestId: meta.requestId,
        issues: err.issues,
        retryAfter,
      });
    }

    this.onResponse?.(meta);
    return { response: res, meta };
  }

  private buildUrl(path: string, query?: RequestOptions["query"]): string {
    const url = new URL(path.startsWith("http") ? path : this.apiBase + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === null) continue;
        if (typeof v === "object") url.searchParams.set(k, JSON.stringify(v));
        else url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  private metaFromResponse(res: Response): RequestMeta {
    const limit = res.headers.get("X-RateLimit-Limit");
    let rateLimit: RateLimitInfo | undefined;
    if (limit) {
      rateLimit = {
        limit: Number(limit),
        remaining: Number(res.headers.get("X-RateLimit-Remaining") ?? 0),
        resetAt: Number(res.headers.get("X-RateLimit-Reset") ?? 0),
      };
    }
    return {
      status: res.status,
      requestId: res.headers.get("X-Request-Id") ?? undefined,
      rateLimit,
    };
  }
}

function buildRequestSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): AbortSignal | undefined {
  const timeoutSignal =
    timeoutMs > 0 && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

  if (callerSignal && timeoutSignal) {
    if (typeof AbortSignal.any === "function") {
      return AbortSignal.any([callerSignal, timeoutSignal]);
    }
    return callerSignal;
  }
  return callerSignal ?? timeoutSignal;
}

function resolveRetryAfterSeconds(
  bodyRetryAfter: unknown,
  headerValue: string | null,
): number | undefined {
  if (typeof bodyRetryAfter === "number" && Number.isFinite(bodyRetryAfter) && bodyRetryAfter >= 0) {
    return bodyRetryAfter;
  }
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs : undefined;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return undefined;
}

function computeJitteredBackoffMs(attempt: number): number {
  const baseMs = 200 * Math.pow(2, attempt);
  const jitterMs = Math.floor(Math.random() * 150);
  return baseMs + jitterMs;
}

function unwrap<T>(parsed: unknown): T {
  if (parsed && typeof parsed === "object" && "data" in (parsed as Record<string, unknown>)) {
    return (parsed as { data: T }).data;
  }
  return parsed as T;
}

function safeJsonParse(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}
