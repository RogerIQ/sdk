import type { HttpClient } from "../http.js";
import type { AiDraft, Message } from "../types.js";

export interface ApproveDraftOptions {
  edited_content?: string;
  staff_email?: string;
}

export interface DraftActionResult {
  action?: string;
  draft?: AiDraft;
  message?: Message | null;
  [extra: string]: unknown;
}

export class DraftsResource {
  constructor(private http: HttpClient, private projectId: string) {}

  async list(conversationId: string): Promise<AiDraft[]> {
    const { data } = await this.http.get<
      AiDraft[] | { drafts?: AiDraft[]; pending_drafts?: AiDraft[] }
    >(`/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts`);
    if (Array.isArray(data)) return data;
    return data?.drafts ?? data?.pending_drafts ?? [];
  }

  async generate(conversationId: string): Promise<AiDraft> {
    const { data } = await this.http.post<AiDraft | { draft: AiDraft }>(
      `/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts/generate`,
    );
    if (data && typeof data === "object" && "draft" in data && data["draft"] && typeof data["draft"] === "object") {
      return data["draft"] as AiDraft;
    }
    return data as AiDraft;
  }

  async approve(
    conversationId: string,
    draftId: string,
    opts: ApproveDraftOptions = {},
  ): Promise<DraftActionResult> {
    const { data } = await this.http.post<DraftActionResult>(
      `/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts/${draftId}/approve`,
      opts,
    );
    return data;
  }

  async discard(conversationId: string, draftId: string): Promise<DraftActionResult> {
    const { data } = await this.http.post<DraftActionResult>(
      `/api/v1/projects/${this.projectId}/conversations/${conversationId}/drafts/${draftId}/discard`,
    );
    return data;
  }
}
