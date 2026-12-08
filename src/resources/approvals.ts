import type { HttpClient } from "../http.js";
import type { PendingApproval } from "../types.js";

export interface ListApprovalsParams {
  status?: "pending" | "executed" | "rejected" | "all";
}

export class ApprovalsResource {
  constructor(private http: HttpClient, private projectId: string) {}

  async list(params: ListApprovalsParams = {}): Promise<PendingApproval[]> {
    const { data } = await this.http.get<
      PendingApproval[] | { approvals?: PendingApproval[]; items?: PendingApproval[] }
    >(`/api/v1/projects/${this.projectId}/approvals`, {
      query: params as Record<string, unknown>,
    });
    if (Array.isArray(data)) return data;
    return data?.approvals ?? data?.items ?? [];
  }

  async approve(actionId: string): Promise<PendingApproval> {
    const { data } = await this.http.post<PendingApproval>(
      `/api/v1/projects/${this.projectId}/approvals/${actionId}/approve`,
    );
    return data;
  }

  async reject(actionId: string, reason?: string): Promise<PendingApproval> {
    const body = reason !== undefined ? { reason } : {};
    const { data } = await this.http.post<PendingApproval>(
      `/api/v1/projects/${this.projectId}/approvals/${actionId}/reject`,
      body,
    );
    return data;
  }
}
