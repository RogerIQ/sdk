"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  AgentResource: () => AgentResource,
  AnalyticsResource: () => AnalyticsResource,
  ApprovalsResource: () => ApprovalsResource,
  BeaconsResource: () => BeaconsResource,
  ContactsResource: () => ContactsResource,
  ConversationsResource: () => ConversationsResource,
  DraftsResource: () => DraftsResource,
  FormsResource: () => FormsResource,
  IntegrationsResource: () => IntegrationsResource,
  KbResource: () => KbResource,
  MemoryResource: () => MemoryResource,
  ProjectsResource: () => ProjectsResource,
  RogerIQ: () => RogerIQ,
  RogerIQError: () => RogerIQError,
  WebhooksResource: () => WebhooksResource,
  WidgetResource: () => WidgetResource,
  signWebhookPayload: () => signWebhookPayload,
  verifyWebhookSignature: () => verifyWebhookSignature
});
module.exports = __toCommonJS(index_exports);

// src/error.ts
var RogerIQError = class extends Error {
  code;
  status;
  requestId;
  issues;
  retryAfter;
  constructor(message, opts) {
    super(message);
    this.name = "RogerIQError";
    this.code = opts.code ?? `HTTP_${opts.status}`;
    this.status = opts.status;
    this.requestId = opts.requestId;
    this.issues = opts.issues;
    this.retryAfter = opts.retryAfter;
  }
};

// src/http.ts
var DEFAULT_MAX_RETRIES = 2;
var DEFAULT_TIMEOUT_MS = 3e4;
var MAX_RETRY_AFTER_SECONDS = 30;
var TRANSIENT_5XX_STATUSES = /* @__PURE__ */ new Set([500, 502, 503, 504]);
var HttpClient = class {
  apiKey;
  apiBase;
  fetchFn;
  userAgent;
  maxRetries;
  timeoutMs;
  onResponse;
  constructor(opts) {
    this.apiKey = opts.apiKey;
    this.apiBase = opts.apiBase.replace(/\/$/, "");
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    this.userAgent = opts.userAgent ?? "rogeriq-sdk/1.0.0";
    this.maxRetries = Math.max(0, opts.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.onResponse = opts.onResponse;
  }
  async request(method, path, body, opts = {}) {
    const url = this.buildUrl(path, opts.query);
    const headers = {
      "X-API-Key": this.apiKey,
      "User-Agent": this.userAgent,
      Accept: "application/json",
      ...opts.headers
    };
    if (body !== void 0) headers["Content-Type"] = "application/json";
    const maxRetries = Math.max(0, opts.maxRetries ?? this.maxRetries);
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    const serializedBody = body === void 0 ? void 0 : JSON.stringify(body);
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const signal = buildRequestSignal(timeoutMs, opts.signal);
      let res;
      try {
        res = await this.fetchFn(url, {
          method,
          headers,
          body: serializedBody,
          signal
        });
      } catch (e) {
        const callerAborted = Boolean(opts.signal?.aborted);
        if (!callerAborted && attempt < maxRetries) {
          await sleep(computeJitteredBackoffMs(attempt));
          continue;
        }
        throw new RogerIQError(
          `Network error contacting ${url}: ${e instanceof Error ? e.message : String(e)}`,
          { code: "NETWORK_ERROR", status: 0 }
        );
      }
      const meta = this.metaFromResponse(res);
      const text = await res.text();
      const parsed = text ? safeJsonParse(text) : void 0;
      if (!res.ok) {
        const err = parsed && typeof parsed === "object" ? parsed : {};
        const retryAfter = resolveRetryAfterSeconds(err.retry_after, res.headers.get("Retry-After"));
        const canRetry = attempt < maxRetries && !opts.signal?.aborted;
        if (canRetry && res.status === 429) {
          if (retryAfter !== void 0 && retryAfter > MAX_RETRY_AFTER_SECONDS) {
            throw new RogerIQError(err.error ?? `Request failed: ${res.status} ${res.statusText}`, {
              code: err.code,
              status: res.status,
              requestId: meta.requestId,
              issues: err.issues,
              retryAfter
            });
          }
          const delayMs = retryAfter !== void 0 ? retryAfter === 0 ? 0 : retryAfter * 1e3 + Math.floor(Math.random() * 100) : computeJitteredBackoffMs(attempt);
          await sleep(delayMs);
          continue;
        }
        if (canRetry && TRANSIENT_5XX_STATUSES.has(res.status)) {
          const delayMs = retryAfter !== void 0 && retryAfter <= MAX_RETRY_AFTER_SECONDS ? retryAfter === 0 ? 0 : retryAfter * 1e3 + Math.floor(Math.random() * 100) : computeJitteredBackoffMs(attempt);
          await sleep(delayMs);
          continue;
        }
        throw new RogerIQError(err.error ?? `Request failed: ${res.status} ${res.statusText}`, {
          code: err.code,
          status: res.status,
          requestId: meta.requestId,
          issues: err.issues,
          retryAfter
        });
      }
      this.onResponse?.(meta);
      const data = unwrap(parsed);
      return { data, meta, raw: parsed };
    }
    throw new RogerIQError(`Request failed after ${maxRetries + 1} attempts`, {
      code: "RETRY_EXHAUSTED",
      status: 0
    });
  }
  get(path, opts) {
    return this.request("GET", path, void 0, opts);
  }
  post(path, body, opts) {
    return this.request("POST", path, body, opts);
  }
  patch(path, body, opts) {
    return this.request("PATCH", path, body, opts);
  }
  put(path, body, opts) {
    return this.request("PUT", path, body, opts);
  }
  delete(path, opts) {
    return this.request("DELETE", path, void 0, opts);
  }
  /** Opens a streaming request (e.g. SSE) and returns the raw Response without buffering the body. */
  async stream(method, path, body, opts = {}) {
    const url = this.buildUrl(path, opts.query);
    const headers = {
      "X-API-Key": this.apiKey,
      "User-Agent": this.userAgent,
      Accept: "text/event-stream",
      ...opts.headers
    };
    if (body !== void 0) headers["Content-Type"] = "application/json";
    const signal = opts.signal;
    const serializedBody = body === void 0 ? void 0 : JSON.stringify(body);
    let res;
    try {
      res = await this.fetchFn(url, {
        method,
        headers,
        body: serializedBody,
        signal
      });
    } catch (e) {
      throw new RogerIQError(
        `Network error contacting ${url}: ${e instanceof Error ? e.message : String(e)}`,
        { code: "NETWORK_ERROR", status: 0 }
      );
    }
    const meta = this.metaFromResponse(res);
    if (!res.ok) {
      const text = await res.text();
      const parsed = text ? safeJsonParse(text) : void 0;
      const err = parsed && typeof parsed === "object" ? parsed : {};
      const retryAfter = resolveRetryAfterSeconds(err.retry_after, res.headers.get("Retry-After"));
      throw new RogerIQError(err.error ?? `Request failed: ${res.status} ${res.statusText}`, {
        code: err.code,
        status: res.status,
        requestId: meta.requestId,
        issues: err.issues,
        retryAfter
      });
    }
    this.onResponse?.(meta);
    return { response: res, meta };
  }
  buildUrl(path, query) {
    const url = new URL(path.startsWith("http") ? path : this.apiBase + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === void 0 || v === null) continue;
        if (typeof v === "object") url.searchParams.set(k, JSON.stringify(v));
        else url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }
  metaFromResponse(res) {
    const limit = res.headers.get("X-RateLimit-Limit");
    let rateLimit;
    if (limit) {
      rateLimit = {
        limit: Number(limit),
        remaining: Number(res.headers.get("X-RateLimit-Remaining") ?? 0),
        resetAt: Number(res.headers.get("X-RateLimit-Reset") ?? 0)
      };
    }
    return {
      status: res.status,
      requestId: res.headers.get("X-Request-Id") ?? void 0,
      rateLimit
    };
  }
};
function buildRequestSignal(timeoutMs, callerSignal) {
  const timeoutSignal = timeoutMs > 0 && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : void 0;
  if (callerSignal && timeoutSignal) {
    if (typeof AbortSignal.any === "function") {
      return AbortSignal.any([callerSignal, timeoutSignal]);
    }
    return callerSignal;
  }
  return callerSignal ?? timeoutSignal;
}
function resolveRetryAfterSeconds(bodyRetryAfter, headerValue) {
  if (typeof bodyRetryAfter === "number" && Number.isFinite(bodyRetryAfter) && bodyRetryAfter >= 0) {
    return bodyRetryAfter;
  }
  if (!headerValue) return void 0;
  const trimmed = headerValue.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs : void 0;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1e3));
  }
  return void 0;
}
function computeJitteredBackoffMs(attempt) {
  const baseMs = 200 * Math.pow(2, attempt);
  const jitterMs = Math.floor(Math.random() * 150);
  return baseMs + jitterMs;
}
function unwrap(parsed) {
  if (parsed && typeof parsed === "object" && "data" in parsed) {
    return parsed.data;
  }
  return parsed;
}
function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

// src/resources/conversations.ts
var ConversationsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list(params = {}) {
    const { raw } = await this.http.get(
      `/api/v1/projects/${this.projectId}/conversations`,
      { query: params }
    );
    return raw;
  }
  /** Walks every page; yields conversations one at a time. */
  async *listAll(params = {}) {
    let cursor = params.cursor;
    while (true) {
      const page = await this.list({ ...params, cursor });
      for (const item of page.data) yield item;
      if (!page.has_more || !page.cursor) break;
      cursor = page.cursor;
    }
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/conversations/${id}`
    );
    return data;
  }
  async create(body = {}) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/conversations`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/conversations/${id}`,
      body
    );
    return data;
  }
  // Convenience helpers around update()
  resolve(id) {
    return this.update(id, { status: "resolved" });
  }
  snooze(id, until) {
    const body = { status: "snoozed" };
    if (until !== void 0) {
      body.snoozed_until = until instanceof Date ? until.toISOString() : until;
    }
    return this.update(id, body);
  }
  assign(id, userId) {
    return this.update(id, { assigned_to: userId });
  }
  /** Walks every page of messages for a conversation; yields messages one at a time. */
  async *listMessagesAll(conversationId, params = {}) {
    let cursor = params.cursor;
    while (true) {
      const page = await this.messages.list(conversationId, { ...params, cursor });
      for (const item of page.data) yield item;
      if (!page.has_more || !page.cursor) break;
      cursor = page.cursor;
    }
  }
  // Messages nested under a conversation
  messages = {
    list: async (conversationId, params = {}) => {
      const { raw } = await this.http.get(
        `/api/v1/projects/${this.projectId}/conversations/${conversationId}/messages`,
        { query: params }
      );
      return raw;
    },
    listAll: (conversationId, params = {}) => this.listMessagesAll(conversationId, params),
    send: async (conversationId, body) => {
      const { data } = await this.http.post(
        `/api/v1/projects/${this.projectId}/conversations/${conversationId}/messages`,
        body
      );
      return data;
    }
  };
  reply(conversationId, content, opts = {}) {
    return this.messages.send(conversationId, {
      content,
      is_internal: opts.isInternal === true
    });
  }
};

// src/resources/contacts.ts
var ContactsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list(params = {}) {
    const { raw } = await this.http.get(
      `/api/v1/projects/${this.projectId}/contacts`,
      { query: params }
    );
    return raw;
  }
  async *listAll(params = {}) {
    let cursor = params.cursor;
    while (true) {
      const page = await this.list({ ...params, cursor });
      for (const item of page.data) yield item;
      if (!page.has_more || !page.cursor) break;
      cursor = page.cursor;
    }
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/contacts/${id}`
    );
    return data;
  }
  async upsert(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/contacts`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/contacts/${id}`,
      body
    );
    return data;
  }
};

// src/resources/kb.ts
var KbResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list(params = {}) {
    const { raw } = await this.http.get(
      `/api/v1/projects/${this.projectId}/kb/articles`,
      { query: params }
    );
    return raw;
  }
  /** Walks every page of KB articles; yields articles one at a time. */
  async *listAll(params = {}) {
    let cursor = params.cursor;
    while (true) {
      const page = await this.list({ ...params, cursor });
      for (const item of page.data) yield item;
      if (!page.has_more || !page.cursor) break;
      cursor = page.cursor;
    }
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/kb/articles/${id}`
    );
    return data;
  }
  async create(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/kb/articles`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/kb/articles/${id}`,
      body
    );
    return data;
  }
  async delete(id) {
    await this.http.delete(`/api/v1/projects/${this.projectId}/kb/articles/${id}`);
  }
  async publish(id) {
    await this.http.post(`/api/v1/projects/${this.projectId}/kb/articles/${id}/publish`);
  }
  async search(query) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/kb/search`,
      { query: { q: query } }
    );
    return data;
  }
  async ingestUrl(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/kb/ingest-url`,
      body
    );
    return data;
  }
};

// src/resources/agent.ts
var AgentResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async status() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/agent/status`
    );
    return data;
  }
  async getConfig() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/agent/config`
    );
    return data;
  }
  async updateConfig(body) {
    await this.http.patch(
      `/api/v1/projects/${this.projectId}/agent/config`,
      body
    );
  }
  async models() {
    const { data } = await this.http.get(
      `/api/v1/models`
    );
    if (Array.isArray(data)) return data;
    return data?.models ?? [];
  }
  async knowledgeMap() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/agent/knowledge-map`
    );
    return data;
  }
  async respond(conversationId, modeOverride) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/agent/respond`,
      { conversation_id: conversationId, mode_override: modeOverride }
    );
    return data;
  }
  /** Streams an AI agent response over Server-Sent Events with cross-chunk line buffering. */
  async *respondStream(conversationId, opts = {}) {
    const body = { conversation_id: conversationId };
    if (opts.modeOverride !== void 0) body["mode_override"] = opts.modeOverride;
    const { response } = await this.http.stream(
      "POST",
      `/api/v1/projects/${this.projectId}/agent/respond/stream`,
      body,
      { signal: opts.signal }
    );
    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let currentEvent = null;
    let dataLines = [];
    const flushFrame = () => {
      if (dataLines.length === 0) {
        currentEvent = null;
        return null;
      }
      const event = parseSseFrame(currentEvent, dataLines.join("\n"));
      currentEvent = null;
      dataLines = [];
      return event;
    };
    const processLine = (rawLine) => {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      if (line === "") return flushFrame();
      if (line.startsWith(":")) return null;
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
        return null;
      }
      if (line.startsWith("data:")) {
        const val = line.slice(5);
        dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
        return null;
      }
      return null;
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIdx;
        while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          const evt = processLine(line);
          if (evt) yield evt;
        }
      }
      buffer += decoder.decode();
      if (buffer.length > 0) {
        for (const line of buffer.split("\n")) {
          const evt = processLine(line);
          if (evt) yield evt;
        }
      }
      const tail = flushFrame();
      if (tail) yield tail;
    } finally {
      reader.releaseLock();
    }
  }
  async classify(conversationId) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/agent/classify`,
      { conversation_id: conversationId }
    );
    return data;
  }
  async suggest(conversationId) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/agent/suggest`,
      { conversation_id: conversationId }
    );
    return data;
  }
};
function parseSseFrame(eventName, dataStr) {
  const trimmed = dataStr.trim();
  if (!trimmed || trimmed === "[DONE]") return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    if (eventName === "done") return { type: "done", content: dataStr };
    if (eventName === "error") return { type: "error", error: dataStr };
    return { type: "chunk", content: dataStr };
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed;
    if (eventName === "error" || obj["type"] === "error" || typeof obj["error"] === "string" && obj["content"] === void 0) {
      return {
        type: "error",
        error: String(obj["error"] ?? obj["message"] ?? "Stream error"),
        code: typeof obj["code"] === "string" ? obj["code"] : void 0,
        raw: obj
      };
    }
    if (eventName === "tool_status" || obj["type"] === "tool_status") {
      return {
        type: "tool_status",
        toolName: String(obj["toolName"] ?? obj["tool_name"] ?? ""),
        status: String(obj["status"] ?? "running"),
        detail: typeof obj["detail"] === "string" ? obj["detail"] : void 0,
        actionId: typeof obj["actionId"] === "string" ? obj["actionId"] : void 0,
        raw: obj
      };
    }
    if (eventName === "done" || obj["done"] === true || obj["type"] === "done") {
      const rawConf = obj["confidence"];
      const confidence = typeof rawConf === "number" ? rawConf : rawConf && typeof rawConf === "object" && typeof rawConf["score"] === "number" ? rawConf["score"] : void 0;
      return {
        type: "done",
        content: String(obj["content"] ?? obj["full_content"] ?? ""),
        message_id: typeof obj["message_id"] === "string" ? obj["message_id"] : void 0,
        confidence,
        raw: obj
      };
    }
    const content = obj["content"] ?? obj["delta"] ?? obj["text"] ?? "";
    return {
      type: "chunk",
      content: String(content),
      raw: obj
    };
  }
  return { type: "chunk", content: String(parsed) };
}

// src/resources/widget.ts
var WidgetResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async getConfig() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/widget/config`
    );
    return data;
  }
  async updateConfig(body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/widget/config`,
      body
    );
    return data;
  }
};

// src/resources/integrations.ts
var IntegrationsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/integrations`
    );
    return data;
  }
  async browseCatalog(params = {}) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/integrations/catalog`,
      { query: params }
    );
    return data;
  }
  async getCatalogItem(provider) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/integrations/catalog/${provider}`
    );
    return data;
  }
  async getInstallUrl(provider) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/integrations/${provider}/install-url`
    );
    return data;
  }
  async connect(provider, config) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/integrations/${provider}/connect`,
      config
    );
    return data;
  }
  async updateLifecycle(provider, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/integrations/${provider}/lifecycle`,
      body
    );
    return data;
  }
  async disconnect(provider) {
    await this.http.delete(`/api/v1/projects/${this.projectId}/integrations/${provider}`);
  }
};

// src/resources/webhooks.ts
var WebhooksResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/webhooks`
    );
    return data;
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/webhooks/${id}`
    );
    return data;
  }
  /** Returns the webhook with its `secret` populated. Store it — you cannot read it back later. */
  async create(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/webhooks`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/webhooks/${id}`,
      body
    );
    return data;
  }
  async delete(id) {
    await this.http.delete(`/api/v1/projects/${this.projectId}/webhooks/${id}`);
  }
  async test(id) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/webhooks/${id}/test`
    );
    return data;
  }
  async deliveries(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/webhooks/${id}/deliveries`
    );
    return data;
  }
  async rotateSecret(id) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/webhooks/${id}/rotate-secret`
    );
    return data;
  }
};

// src/resources/projects.ts
var ProjectsResource = class {
  constructor(http, orgId) {
    this.http = http;
    this.orgId = orgId;
  }
  http;
  orgId;
  async list() {
    const { data } = await this.http.get(`/api/v1/orgs/${this.orgId}/projects`);
    return data;
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/orgs/${this.orgId}/projects/${id}`
    );
    return data;
  }
  async create(body) {
    const { data } = await this.http.post(
      `/api/v1/orgs/${this.orgId}/projects`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/orgs/${this.orgId}/projects/${id}`,
      body
    );
    return data;
  }
  async delete(id) {
    await this.http.delete(`/api/v1/orgs/${this.orgId}/projects/${id}`);
  }
};

// src/resources/forms.ts
var FormsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/forms`
    );
    return data;
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/forms/${id}`
    );
    return data;
  }
  async create(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/forms`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/forms/${id}`,
      body
    );
    return data;
  }
  async archive(id) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/forms/${id}/archive`
    );
    return data;
  }
  async unarchive(id) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/forms/${id}/unarchive`
    );
    return data;
  }
  async submissions(id, params = {}) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/forms/${id}/submissions`,
      { query: params }
    );
    return data;
  }
};

// src/resources/beacons.ts
var BeaconsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list() {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/beacons`
    );
    return data;
  }
  async get(id) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/beacons/${id}`
    );
    return data;
  }
  async create(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/beacons`,
      body
    );
    return data;
  }
  async update(id, body) {
    const { data } = await this.http.patch(
      `/api/v1/projects/${this.projectId}/beacons/${id}`,
      body
    );
    return data;
  }
  async archive(id) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/beacons/${id}/archive`
    );
    return data;
  }
  async unarchive(id) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/beacons/${id}/unarchive`
    );
    return data;
  }
};

// src/resources/drafts.ts
var DraftsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list(conversationId) {
    const { data } = await this.http.get(`/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts`);
    if (Array.isArray(data)) return data;
    return data?.drafts ?? data?.pending_drafts ?? [];
  }
  async generate(conversationId) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts/generate`
    );
    if (data && typeof data === "object" && "draft" in data && data["draft"] && typeof data["draft"] === "object") {
      return data["draft"];
    }
    return data;
  }
  async approve(conversationId, draftId, opts = {}) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts/${draftId}/approve`,
      opts
    );
    return data;
  }
  async discard(conversationId, draftId) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts/${draftId}/discard`
    );
    return data;
  }
};

// src/resources/memory.ts
var MemoryResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list(params = {}) {
    const { data } = await this.http.get(`/api/v1/projects/${this.projectId}/memory`, {
      query: params
    });
    if (Array.isArray(data)) return data;
    return data?.entries ?? data?.items ?? [];
  }
  async create(body) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/memory`,
      body
    );
    return data;
  }
  async delete(memoryId) {
    await this.http.delete(`/api/v1/projects/${this.projectId}/memory/${memoryId}`);
  }
  async getCustomer(contactId) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/contacts/${contactId}/memory`
    );
    return data;
  }
  async addCustomerNote(contactId, note) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/contacts/${contactId}/memory/notes`,
      { note }
    );
    return data;
  }
};

// src/resources/approvals.ts
var ApprovalsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async list(params = {}) {
    const { data } = await this.http.get(`/api/v1/projects/${this.projectId}/approvals`, {
      query: params
    });
    if (Array.isArray(data)) return data;
    return data?.approvals ?? data?.items ?? [];
  }
  async approve(actionId) {
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/approvals/${actionId}/approve`
    );
    return data;
  }
  async reject(actionId, reason) {
    const body = reason !== void 0 ? { reason } : {};
    const { data } = await this.http.post(
      `/api/v1/projects/${this.projectId}/approvals/${actionId}/reject`,
      body
    );
    return data;
  }
};

// src/resources/analytics.ts
var AnalyticsResource = class {
  constructor(http, projectId) {
    this.http = http;
    this.projectId = projectId;
  }
  http;
  projectId;
  async overview(params = {}) {
    const { data } = await this.http.get(
      `/api/v1/projects/${this.projectId}/analytics/overview`,
      { query: { days: params.days ?? 30 } }
    );
    return data;
  }
};

// src/webhooks-verify.ts
var DEFAULT_TOLERANCE_SECONDS = 300;
async function verifyWebhookSignature(payload, signature, secret, opts) {
  if (!signature) return false;
  if (opts && opts.timestamp !== void 0) {
    const tsSeconds = parseTimestampToSeconds(opts.timestamp);
    if (tsSeconds === null) return false;
    const tolerance = opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
    if (!Number.isFinite(tolerance) || tolerance < 0) return false;
    const nowSeconds = (opts.nowMs ?? Date.now()) / 1e3;
    if (Math.abs(nowSeconds - tsSeconds) > tolerance) return false;
  }
  const received = signature.replace(/^sha256=/, "");
  const expected = await signPayload(payload, secret);
  return timingSafeEqualHex(expected, received);
}
async function signWebhookPayload(payload, secret) {
  return `sha256=${await signPayload(payload, secret)}`;
}
function parseTimestampToSeconds(value) {
  if (value === null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return value > 1e12 ? value / 1e3 : value;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return num > 1e12 ? num / 1e3 : num;
  }
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  return parsedMs / 1e3;
}
async function signPayload(payload, secret) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "Web Crypto API not available. Use Node >= 18, Workers, Deno, or a modern browser."
    );
  }
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return bytesToHex(new Uint8Array(sig));
}
function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

// src/index.ts
var DEFAULT_API_BASE = "https://api.rogeriq.com";
var RogerIQ = class {
  http;
  defaultProjectId;
  defaultOrgId;
  defaultProjectResources;
  defaultOrgResources;
  constructor(opts) {
    this.http = new HttpClient({
      apiKey: opts.apiKey,
      apiBase: opts.apiBase ?? DEFAULT_API_BASE,
      fetch: opts.fetch,
      userAgent: opts.userAgent,
      maxRetries: opts.maxRetries,
      timeoutMs: opts.timeoutMs,
      onResponse: opts.onResponse
    });
    this.defaultProjectId = opts.projectId;
    this.defaultOrgId = opts.orgId;
  }
  /** Returns a resource client bundle bound to a specific project. */
  project(projectId) {
    return {
      conversations: new ConversationsResource(this.http, projectId),
      contacts: new ContactsResource(this.http, projectId),
      kb: new KbResource(this.http, projectId),
      agent: new AgentResource(this.http, projectId),
      widget: new WidgetResource(this.http, projectId),
      integrations: new IntegrationsResource(this.http, projectId),
      webhooks: new WebhooksResource(this.http, projectId),
      forms: new FormsResource(this.http, projectId),
      beacons: new BeaconsResource(this.http, projectId),
      drafts: new DraftsResource(this.http, projectId),
      memory: new MemoryResource(this.http, projectId),
      approvals: new ApprovalsResource(this.http, projectId),
      analytics: new AnalyticsResource(this.http, projectId)
    };
  }
  /** Org-scoped resources. */
  org(orgId) {
    return {
      projects: new ProjectsResource(this.http, orgId)
    };
  }
  // Memoized convenience accessors using the default project / org if set in constructor.
  get conversations() {
    return this.getDefaultProjectResources().conversations;
  }
  get contacts() {
    return this.getDefaultProjectResources().contacts;
  }
  get kb() {
    return this.getDefaultProjectResources().kb;
  }
  get agent() {
    return this.getDefaultProjectResources().agent;
  }
  get widget() {
    return this.getDefaultProjectResources().widget;
  }
  get integrations() {
    return this.getDefaultProjectResources().integrations;
  }
  get webhooks() {
    return this.getDefaultProjectResources().webhooks;
  }
  get forms() {
    return this.getDefaultProjectResources().forms;
  }
  get beacons() {
    return this.getDefaultProjectResources().beacons;
  }
  get drafts() {
    return this.getDefaultProjectResources().drafts;
  }
  get memory() {
    return this.getDefaultProjectResources().memory;
  }
  get approvals() {
    return this.getDefaultProjectResources().approvals;
  }
  get analytics() {
    return this.getDefaultProjectResources().analytics;
  }
  get projects() {
    return this.getDefaultOrgResources().projects;
  }
  getDefaultProjectResources() {
    const pid = this.requireProjectId();
    if (!this.defaultProjectResources) {
      this.defaultProjectResources = this.project(pid);
    }
    return this.defaultProjectResources;
  }
  getDefaultOrgResources() {
    const orgId = this.requireOrgId();
    if (!this.defaultOrgResources) {
      this.defaultOrgResources = this.org(orgId);
    }
    return this.defaultOrgResources;
  }
  requireProjectId() {
    if (!this.defaultProjectId) {
      throw new Error(
        "No default projectId. Pass `projectId` to the RogerIQ constructor, or use `roger.project('prj_xxx').conversations.list(...)`."
      );
    }
    return this.defaultProjectId;
  }
  requireOrgId() {
    if (!this.defaultOrgId) {
      throw new Error(
        "No default orgId. Pass `orgId` to the RogerIQ constructor, or use `roger.org('org_xxx').projects.list()`."
      );
    }
    return this.defaultOrgId;
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  AgentResource,
  AnalyticsResource,
  ApprovalsResource,
  BeaconsResource,
  ContactsResource,
  ConversationsResource,
  DraftsResource,
  FormsResource,
  IntegrationsResource,
  KbResource,
  MemoryResource,
  ProjectsResource,
  RogerIQ,
  RogerIQError,
  WebhooksResource,
  WidgetResource,
  signWebhookPayload,
  verifyWebhookSignature
});
