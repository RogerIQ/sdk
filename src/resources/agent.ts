import type { HttpClient } from "../http.js";
import type { AgentMode, AgentModelInfo, AgentStatus, AgentStreamEvent } from "../types.js";

export interface AgentConfig {
  project_name: string;
  agent_mode: AgentMode;
  ai_model: string | null;
  domain: string | null;
  has_byom_key: boolean;
  settings: Record<string, unknown>;
}

export interface UpdateAgentConfigBody {
  agent_mode?: AgentMode;
  ai_model?: string;
  confidence_threshold?: number;
  tone?: string;
  persona?: string;
  settings?: Record<string, unknown>;
}

export interface AgentConfidenceDetails {
  score: number;
  tier?: string;
  reasons?: string[];
  factors?: string[];
  shouldEscalate?: boolean;
  shouldDowngrade?: boolean;
}

export interface AgentRespondResult {
  content: string;
  content_html?: string;
  confidence: number | AgentConfidenceDetails;
  mode: AgentMode;
  effective_mode: AgentMode;
  message_created: boolean;
  message_id?: string;
  sources?: unknown[];
  usage?: Record<string, unknown>;
}

export interface RespondStreamOptions {
  modeOverride?: AgentMode;
  signal?: AbortSignal;
}

export class AgentResource {
  constructor(private http: HttpClient, private projectId: string) {}

  async status(): Promise<AgentStatus> {
    const { data } = await this.http.get<AgentStatus>(
      `/api/v1/projects/${this.projectId}/agent/status`,
    );
    return data;
  }

  async getConfig(): Promise<AgentConfig> {
    const { data } = await this.http.get<AgentConfig>(
      `/api/v1/projects/${this.projectId}/agent/config`,
    );
    return data;
  }

  async updateConfig(body: UpdateAgentConfigBody): Promise<void> {
    await this.http.patch(
      `/api/v1/projects/${this.projectId}/agent/config`,
      body,
    );
  }

  async models(): Promise<AgentModelInfo[]> {
    const { data } = await this.http.get<AgentModelInfo[] | { models?: AgentModelInfo[] }>(
      `/api/v1/models`,
    );
    if (Array.isArray(data)) return data;
    return data?.models ?? [];
  }

  async knowledgeMap(): Promise<Record<string, unknown>> {
    const { data } = await this.http.get<Record<string, unknown>>(
      `/api/v1/projects/${this.projectId}/agent/knowledge-map`,
    );
    return data;
  }

  async respond(conversationId: string, modeOverride?: AgentMode): Promise<AgentRespondResult> {
    const { data } = await this.http.post<AgentRespondResult>(
      `/api/v1/projects/${this.projectId}/agent/respond`,
      { conversation_id: conversationId, mode_override: modeOverride },
    );
    return data;
  }

  /** Streams an AI agent response over Server-Sent Events with cross-chunk line buffering. */
  async *respondStream(
    conversationId: string,
    opts: RespondStreamOptions = {},
  ): AsyncGenerator<AgentStreamEvent> {
    const body: Record<string, unknown> = { conversation_id: conversationId };
    if (opts.modeOverride !== undefined) body["mode_override"] = opts.modeOverride;

    const { response } = await this.http.stream(
      "POST",
      `/api/v1/projects/${this.projectId}/agent/respond/stream`,
      body,
      { signal: opts.signal },
    );

    if (!response.body) return;

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let currentEvent: string | null = null;
    let dataLines: string[] = [];

    const flushFrame = (): AgentStreamEvent | null => {
      if (dataLines.length === 0) {
        currentEvent = null;
        return null;
      }
      const event = parseSseFrame(currentEvent, dataLines.join("\n"));
      currentEvent = null;
      dataLines = [];
      return event;
    };

    const processLine = (rawLine: string): AgentStreamEvent | null => {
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
        let newlineIdx: number;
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

  async classify(conversationId: string): Promise<Record<string, unknown>> {
    const { data } = await this.http.post<Record<string, unknown>>(
      `/api/v1/projects/${this.projectId}/agent/classify`,
      { conversation_id: conversationId },
    );
    return data;
  }

  async suggest(conversationId: string): Promise<{
    suggested_response: string;
    sources?: unknown[];
    confidence: number;
  }> {
    const { data } = await this.http.post<{
      suggested_response: string;
      sources?: unknown[];
      confidence: number;
    }>(
      `/api/v1/projects/${this.projectId}/agent/suggest`,
      { conversation_id: conversationId },
    );
    return data;
  }
}

function parseSseFrame(eventName: string | null, dataStr: string): AgentStreamEvent | null {
  const trimmed = dataStr.trim();
  if (!trimmed || trimmed === "[DONE]") return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    if (eventName === "done") return { type: "done", content: dataStr };
    if (eventName === "error") return { type: "error", error: dataStr };
    return { type: "chunk", content: dataStr };
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (
      eventName === "error" ||
      obj["type"] === "error" ||
      (typeof obj["error"] === "string" && obj["content"] === undefined)
    ) {
      return {
        type: "error",
        error: String(obj["error"] ?? obj["message"] ?? "Stream error"),
        code: typeof obj["code"] === "string" ? obj["code"] : undefined,
        raw: obj,
      };
    }
    if (eventName === "tool_status" || obj["type"] === "tool_status") {
      return {
        type: "tool_status",
        toolName: String(obj["toolName"] ?? obj["tool_name"] ?? ""),
        status: String(obj["status"] ?? "running"),
        detail: typeof obj["detail"] === "string" ? obj["detail"] : undefined,
        actionId: typeof obj["actionId"] === "string" ? obj["actionId"] : undefined,
        raw: obj,
      };
    }
    if (eventName === "done" || obj["done"] === true || obj["type"] === "done") {
      const rawConf = obj["confidence"];
      const confidence =
        typeof rawConf === "number"
          ? rawConf
          : rawConf && typeof rawConf === "object" && typeof (rawConf as Record<string, unknown>)["score"] === "number"
            ? ((rawConf as Record<string, unknown>)["score"] as number)
            : undefined;
      return {
        type: "done",
        content: String(obj["content"] ?? obj["full_content"] ?? ""),
        message_id: typeof obj["message_id"] === "string" ? obj["message_id"] : undefined,
        confidence,
        raw: obj,
      };
    }
    const content = obj["content"] ?? obj["delta"] ?? obj["text"] ?? "";
    return {
      type: "chunk",
      content: String(content),
      raw: obj,
    };
  }

  return { type: "chunk", content: String(parsed) };
}
