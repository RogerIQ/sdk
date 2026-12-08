import type { HttpClient } from "../http.js";
import type { CustomerMemory, ProjectMemoryEntry } from "../types.js";

export interface ListMemoryParams {
  status?: "active" | "pending" | "all";
}

export interface CreateMemoryBody {
  title: string;
  content: string;
  category?: string;
}

export class MemoryResource {
  constructor(private http: HttpClient, private projectId: string) {}

  async list(params: ListMemoryParams = {}): Promise<ProjectMemoryEntry[]> {
    const { data } = await this.http.get<
      ProjectMemoryEntry[] | { entries?: ProjectMemoryEntry[]; items?: ProjectMemoryEntry[] }
    >(`/api/v1/projects/${this.projectId}/memory`, {
      query: params as Record<string, unknown>,
    });
    if (Array.isArray(data)) return data;
    return data?.entries ?? data?.items ?? [];
  }

  async create(body: CreateMemoryBody): Promise<ProjectMemoryEntry> {
    const { data } = await this.http.post<ProjectMemoryEntry>(
      `/api/v1/projects/${this.projectId}/memory`,
      body,
    );
    return data;
  }

  async delete(memoryId: string): Promise<void> {
    await this.http.delete(`/api/v1/projects/${this.projectId}/memory/${memoryId}`);
  }

  async getCustomer(contactId: string): Promise<CustomerMemory> {
    const { data } = await this.http.get<CustomerMemory>(
      `/api/v1/projects/${this.projectId}/contacts/${contactId}/memory`,
    );
    return data;
  }

  async addCustomerNote(contactId: string, note: string): Promise<Record<string, unknown>> {
    const { data } = await this.http.post<Record<string, unknown>>(
      `/api/v1/projects/${this.projectId}/contacts/${contactId}/memory/notes`,
      { note },
    );
    return data;
  }
}
