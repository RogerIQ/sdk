import type { HttpClient } from "../http.js";
import type { AnalyticsOverview } from "../types.js";

export interface AnalyticsOverviewParams {
  days?: number;
}

export class AnalyticsResource {
  constructor(private http: HttpClient, private projectId: string) {}

  async overview(params: AnalyticsOverviewParams = {}): Promise<AnalyticsOverview> {
    const { data } = await this.http.get<AnalyticsOverview>(
      `/api/v1/projects/${this.projectId}/analytics/overview`,
      { query: { days: params.days ?? 30 } },
    );
    return data;
  }
}
