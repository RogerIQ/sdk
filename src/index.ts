/**
 * @rogeriq/sdk — TypeScript client for the RogerIQ API.
 *
 *   import { RogerIQ } from "@rogeriq/sdk";
 *
 *   const roger = new RogerIQ({
 *     apiKey: process.env.RIQ_API_KEY!,
 *     projectId: process.env.RIQ_PROJECT_ID!,
 *   });
 *
 *   const open = await roger.conversations.list({ status: "open" });
 *   await roger.conversations.reply("con_xxx", "Thanks — looking into it.");
 *   await roger.agent.respond("con_xxx");
 *
 * Webhook verification:
 *
 *   import { verifyWebhookSignature } from "@rogeriq/sdk";
 *   const ok = await verifyWebhookSignature(rawBody, sigHeader, secret, {
 *     timestamp: req.headers["x-rogeriq-timestamp"],
 *   });
 */

import { HttpClient, type HttpClientOptions } from "./http.js";
import { ConversationsResource } from "./resources/conversations.js";
import { ContactsResource } from "./resources/contacts.js";
import { KbResource } from "./resources/kb.js";
import {
  AgentResource,
  type AgentConfidenceDetails,
  type AgentRespondResult,
} from "./resources/agent.js";
import { WidgetResource } from "./resources/widget.js";
import { IntegrationsResource } from "./resources/integrations.js";
import { WebhooksResource } from "./resources/webhooks.js";
import { ProjectsResource } from "./resources/projects.js";
import { FormsResource } from "./resources/forms.js";
import { BeaconsResource } from "./resources/beacons.js";
import { DraftsResource } from "./resources/drafts.js";
import { MemoryResource } from "./resources/memory.js";
import { ApprovalsResource } from "./resources/approvals.js";
import { AnalyticsResource } from "./resources/analytics.js";

export * from "./types.js";
export { RogerIQError } from "./error.js";
export {
  verifyWebhookSignature,
  signWebhookPayload,
  type VerifyWebhookOptions,
} from "./webhooks-verify.js";
export {
  ConversationsResource,
  ContactsResource,
  KbResource,
  AgentResource,
  WidgetResource,
  IntegrationsResource,
  WebhooksResource,
  ProjectsResource,
  FormsResource,
  BeaconsResource,
  DraftsResource,
  MemoryResource,
  ApprovalsResource,
  AnalyticsResource,
  type AgentConfidenceDetails,
  type AgentRespondResult,
};

export interface RogerIQOptions extends Omit<HttpClientOptions, "apiBase"> {
  /** Override only if you point at a non-production deployment. */
  apiBase?: string;
  /** Default project for resource clients. Per-project scoping via roger.project(id) overrides. */
  projectId?: string;
  /** Default org for org-scoped resources (projects, keys). */
  orgId?: string;
}

export interface ProjectScopedResources {
  conversations: ConversationsResource;
  contacts: ContactsResource;
  kb: KbResource;
  agent: AgentResource;
  widget: WidgetResource;
  integrations: IntegrationsResource;
  webhooks: WebhooksResource;
  forms: FormsResource;
  beacons: BeaconsResource;
  drafts: DraftsResource;
  memory: MemoryResource;
  approvals: ApprovalsResource;
  analytics: AnalyticsResource;
}

export interface OrgScopedResources {
  projects: ProjectsResource;
}

const DEFAULT_API_BASE = "https://api.rogeriq.com";

export class RogerIQ {
  private http: HttpClient;
  private defaultProjectId?: string;
  private defaultOrgId?: string;
  private defaultProjectResources?: ProjectScopedResources;
  private defaultOrgResources?: OrgScopedResources;

  constructor(opts: RogerIQOptions) {
    this.http = new HttpClient({
      apiKey: opts.apiKey,
      apiBase: opts.apiBase ?? DEFAULT_API_BASE,
      fetch: opts.fetch,
      userAgent: opts.userAgent,
      maxRetries: opts.maxRetries,
      timeoutMs: opts.timeoutMs,
      onResponse: opts.onResponse,
    });
    this.defaultProjectId = opts.projectId;
    this.defaultOrgId = opts.orgId;
  }

  /** Returns a resource client bundle bound to a specific project. */
  project(projectId: string): ProjectScopedResources {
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
      analytics: new AnalyticsResource(this.http, projectId),
    };
  }

  /** Org-scoped resources. */
  org(orgId: string): OrgScopedResources {
    return {
      projects: new ProjectsResource(this.http, orgId),
    };
  }

  // Memoized convenience accessors using the default project / org if set in constructor.
  get conversations(): ConversationsResource { return this.getDefaultProjectResources().conversations; }
  get contacts(): ContactsResource { return this.getDefaultProjectResources().contacts; }
  get kb(): KbResource { return this.getDefaultProjectResources().kb; }
  get agent(): AgentResource { return this.getDefaultProjectResources().agent; }
  get widget(): WidgetResource { return this.getDefaultProjectResources().widget; }
  get integrations(): IntegrationsResource { return this.getDefaultProjectResources().integrations; }
  get webhooks(): WebhooksResource { return this.getDefaultProjectResources().webhooks; }
  get forms(): FormsResource { return this.getDefaultProjectResources().forms; }
  get beacons(): BeaconsResource { return this.getDefaultProjectResources().beacons; }
  get drafts(): DraftsResource { return this.getDefaultProjectResources().drafts; }
  get memory(): MemoryResource { return this.getDefaultProjectResources().memory; }
  get approvals(): ApprovalsResource { return this.getDefaultProjectResources().approvals; }
  get analytics(): AnalyticsResource { return this.getDefaultProjectResources().analytics; }
  get projects(): ProjectsResource { return this.getDefaultOrgResources().projects; }

  private getDefaultProjectResources(): ProjectScopedResources {
    const pid = this.requireProjectId();
    if (!this.defaultProjectResources) {
      this.defaultProjectResources = this.project(pid);
    }
    return this.defaultProjectResources;
  }

  private getDefaultOrgResources(): OrgScopedResources {
    const orgId = this.requireOrgId();
    if (!this.defaultOrgResources) {
      this.defaultOrgResources = this.org(orgId);
    }
    return this.defaultOrgResources;
  }

  private requireProjectId(): string {
    if (!this.defaultProjectId) {
      throw new Error(
        "No default projectId. Pass `projectId` to the RogerIQ constructor, or use `roger.project('prj_xxx').conversations.list(...)`.",
      );
    }
    return this.defaultProjectId;
  }

  private requireOrgId(): string {
    if (!this.defaultOrgId) {
      throw new Error(
        "No default orgId. Pass `orgId` to the RogerIQ constructor, or use `roger.org('org_xxx').projects.list()`.",
      );
    }
    return this.defaultOrgId;
  }
}
