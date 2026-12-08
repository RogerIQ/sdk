// Shared type surface. Kept loose where the API allows extension.

export type ConversationChannel =
  | "email"
  | "chat"
  | "widget"
  | "slack"
  | "discord"
  | "telegram"
  | "api"
  | "form"
  | "sms"
  | "whatsapp"
  | "facebook"
  | "instagram"
  | "twitter"
  | "voice";

/** Backwards-compatible alias for ConversationChannel. */
export type Channel = ConversationChannel;

export type ConversationStatus =
  | "open"
  | "pending"
  | "snoozed"
  | "resolved"
  | "closed"
  | "spam"
  | "deleted";

export type Priority = "low" | "normal" | "high" | "urgent";
export type AgentMode = "autopilot" | "copilot" | "assist" | "off";
export type ArticleStatus = "draft" | "published" | "archived";
export type Scope = "read" | "write" | "admin" | string;
export type IntegrationStatus = "active" | "paused" | "disconnected" | "error";

export interface Conversation {
  id: string;
  project_id: string;
  contact_id: string | null;
  subject: string | null;
  status: ConversationStatus;
  priority: Priority;
  channel: ConversationChannel;
  assigned_to: string | null;
  tags: string[];
  ai_resolved: boolean;
  snoozed_until?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_type: "customer" | "agent" | "ai" | "system";
  sender_id: string | null;
  content: string;
  content_type: "text" | "html" | "markdown";
  is_internal: boolean;
  created_at: string;
}

export interface Contact {
  id: string;
  project_id: string;
  email: string | null;
  name: string | null;
  phone: string | null;
  external_id: string | null;
  company: string | null;
  job_title: string | null;
  metadata: Record<string, unknown>;
  last_seen_at: string | null;
  created_at: string;
}

export interface Project {
  id: string;
  org_id: string;
  name: string;
  slug: string;
  domain: string | null;
  agent_mode: AgentMode;
  ai_model: string | null;
  created_at: string;
}

export interface KbArticle {
  id: string;
  project_id: string;
  title: string;
  slug: string;
  content: string;
  category: string | null;
  status: ArticleStatus;
  is_public: boolean;
  view_count: number;
  helpful_count: number;
  not_helpful_count: number;
  ai_generated: boolean;
  created_at: string;
  updated_at: string;
}

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  secret?: string; // only on create
  status: "active" | "disabled";
  failure_count: number;
  last_triggered_at: string | null;
  created_at: string;
}

export interface AgentStatus {
  enabled: boolean;
  mode: AgentMode;
  model: string;
  domain: string | null;
  has_byom_key: boolean;
  usage_this_month: {
    calls: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number;
  };
}

export interface AgentModelInfo {
  id: string;
  name: string;
  provider: string;
  contextLength?: number;
  context_length?: number;
  inputPrice?: number;
  outputPrice?: number;
  [extra: string]: unknown;
}

export type AgentStreamEvent =
  | {
      type: "chunk";
      content: string;
      raw?: Record<string, unknown>;
    }
  | {
      type: "tool_status";
      toolName: string;
      status: "running" | "executed" | "pending_approval" | "failed" | string;
      detail?: string;
      actionId?: string;
      raw?: Record<string, unknown>;
    }
  | {
      type: "done";
      content: string;
      message_id?: string;
      confidence?: number;
      raw?: Record<string, unknown>;
    }
  | {
      type: "error";
      error: string;
      code?: string;
      raw?: Record<string, unknown>;
    };

export interface AiDraftSource {
  title: string;
  snippet?: string | null;
  [extra: string]: unknown;
}

export interface AiDraft {
  id: string;
  conversation_id: string;
  content: string;
  confidence: number | null;
  model: string | null;
  status: "pending" | "approved" | "discarded" | string;
  sources: AiDraftSource[];
  created_at: string;
  [extra: string]: unknown;
}

export interface ProjectMemoryEntry {
  id: string;
  project_id?: string;
  title: string;
  content: string;
  category?: string | null;
  status?: "active" | "pending" | string;
  created_at?: string;
  updated_at?: string;
  [extra: string]: unknown;
}

export interface CustomerMemory {
  contact_id?: string;
  project_id?: string;
  preferences?: Record<string, string>;
  technical_context?: Record<string, string>;
  history_summary?: string | null;
  notes?: Array<string | { id?: string; note: string; created_at?: string }>;
  updated_at?: string;
  [extra: string]: unknown;
}

export interface PendingApproval {
  id: string;
  project_id?: string;
  integration_id?: string;
  conversation_id?: string | null;
  action_type?: string;
  action_params?: Record<string, unknown>;
  provider?: string | null;
  triggered_by?: string | null;
  status: "pending" | "executing" | "executed" | "rejected" | "failed" | string;
  approved_by?: string | null;
  result?: unknown;
  error_message?: string | null;
  parameters?: Record<string, unknown>;
  reason?: string | null;
  created_at?: string;
  updated_at?: string;
  [extra: string]: unknown;
}

export interface AnalyticsOverview {
  period_days?: number;
  days?: number;
  start_date?: string;
  end_date?: string;
  conversations?: {
    total: number;
    open: number;
    pending: number;
    snoozed: number;
    resolved: number;
    closed: number;
    ai_resolved: number;
  };
  resolution_rate?: number;
  ai_resolution_rate?: number;
  avg_first_response_seconds?: number | null;
  avg_resolution_seconds?: number | null;
  csat?: {
    avg_score: number | null;
    total_surveys: number;
    total_responses: number;
    response_rate: number;
    distribution: Record<number, number>;
  };
  ai_usage?: {
    calls: number;
    cost_usd: number;
  };
  daily_volume?: Array<{
    date: string;
    conversations: number;
    resolved: number;
    ai_resolved: number;
  }>;
  total_conversations?: number;
  open_conversations?: number;
  resolved_conversations?: number;
  ai_resolved_conversations?: number;
  csat_average?: number | null;
  [extra: string]: unknown;
}

export interface Integration {
  id: string;
  provider: string;
  status: IntegrationStatus;
  display_name: string | null;
  setup_type: string;
  health_status: string;
  sidebar_enabled: boolean;
  last_synced_at: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  [extra: string]: unknown;
}

export interface PaginatedResult<T> {
  data: T[];
  cursor: string | null;
  has_more: boolean;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  request_id?: string;
  issues?: Array<{ path: string; message: string }>;
  retry_after?: number;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  resetAt: number;
}

export interface RequestMeta {
  status: number;
  requestId?: string;
  rateLimit?: RateLimitInfo;
}

export type RequestInitLike = Omit<RequestInit, "body" | "method">;
