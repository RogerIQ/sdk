import { describe, it, expect, vi } from "vitest";
import { RogerIQ, RogerIQError } from "../index.js";
import type { AgentStreamEvent } from "../types.js";

function jsonResponse(
  body: unknown,
  init: Partial<{ status: number; headers: Record<string, string> }> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("RogerIQ SDK v1.0", () => {
  it("memoizes default-project and default-org resource getters and sends v1.0.0 User-Agent", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ data: [] }));
    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_x",
      orgId: "org_x",
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(roger.conversations).toBe(roger.conversations);
    expect(roger.drafts).toBe(roger.drafts);
    expect(roger.memory).toBe(roger.memory);
    expect(roger.approvals).toBe(roger.approvals);
    expect(roger.analytics).toBe(roger.analytics);
    expect(roger.projects).toBe(roger.projects);

    await roger.conversations.list();
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("rogeriq-sdk/1.0.0");
  });

  it("supports DraftsResource (list, generate, approve, discard) on both default and scoped project", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            drafts: [{ id: "drf_1", conversation_id: "con_1", content: "Hello", status: "pending", confidence: 0.9, model: "gpt-4o", sources: [], created_at: "2026-01-01" }],
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            draft: { id: "drf_2", conversation_id: "con_1", content: "Generated", status: "pending", confidence: 0.95, model: "gpt-4o", sources: [], created_at: "2026-01-01" },
          },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: { action: "approve", draft: { id: "drf_2", status: "approved" } } }))
      .mockResolvedValueOnce(jsonResponse({ data: { action: "discard", draft: { id: "drf_1", status: "discarded" } } }));

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const list = await roger.drafts.list("con_1");
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe("drf_1");

    const generated = await roger.project("prj_2").drafts.generate("con_1");
    expect(generated.id).toBe("drf_2");

    await roger.drafts.approve("con_1", "drf_2", { edited_content: "Edited reply" });
    await roger.drafts.discard("con_1", "drf_1");

    expect(fetchMock.mock.calls.map((c) => [c[0], (c[1] as RequestInit).method])).toEqual([
      ["https://api.rogeriq.com/api/v1/projects/prj_1/conversations/con_1/drafts", "GET"],
      ["https://api.rogeriq.com/api/v1/projects/prj_2/conversations/con_1/drafts/generate", "POST"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/conversations/con_1/drafts/drf_2/approve", "POST"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/conversations/con_1/drafts/drf_1/discard", "POST"],
    ]);
    expect(JSON.parse((fetchMock.mock.calls[2]![1] as RequestInit).body as string)).toEqual({
      edited_content: "Edited reply",
    });
  });

  it("supports MemoryResource (list, create, delete, getCustomer, addCustomerNote)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "mem_1", title: "Refunds", content: "30 days" }] }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: "mem_2", title: "Shipping", content: "Free over $50" } }))
      .mockResolvedValueOnce(jsonResponse({ data: { ok: true } }))
      .mockResolvedValueOnce(jsonResponse({ data: { contact_id: "cnt_1", preferences: { lang: "en" } } }))
      .mockResolvedValueOnce(jsonResponse({ data: { ok: true } }));

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const entries = await roger.memory.list({ status: "active" });
    expect(entries).toHaveLength(1);
    const created = await roger.memory.create({ title: "Shipping", content: "Free over $50", category: "policy" });
    expect(created.id).toBe("mem_2");
    await roger.memory.delete("mem_1");
    const customer = await roger.memory.getCustomer("cnt_1");
    expect(customer.preferences?.["lang"]).toBe("en");
    await roger.memory.addCustomerNote("cnt_1", "Prefers email");

    expect(fetchMock.mock.calls.map((c) => [c[0], (c[1] as RequestInit).method])).toEqual([
      ["https://api.rogeriq.com/api/v1/projects/prj_1/memory?status=active", "GET"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/memory", "POST"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/memory/mem_1", "DELETE"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/contacts/cnt_1/memory", "GET"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/contacts/cnt_1/memory/notes", "POST"],
    ]);
  });

  it("supports ApprovalsResource and AnalyticsResource", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "act_1", status: "pending" }] }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: "act_1", status: "executed" } }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: "act_2", status: "rejected" } }))
      .mockResolvedValueOnce(jsonResponse({ data: { days: 7, total_conversations: 120 } }));

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const pending = await roger.approvals.list({ status: "pending" });
    expect(pending[0]!.id).toBe("act_1");
    const approved = await roger.approvals.approve("act_1");
    expect(approved.status).toBe("executed");
    const rejected = await roger.approvals.reject("act_2", "Too old");
    expect(rejected.status).toBe("rejected");
    const overview = await roger.analytics.overview({ days: 7 });
    expect(overview.total_conversations).toBe(120);

    expect(fetchMock.mock.calls.map((c) => [c[0], (c[1] as RequestInit).method])).toEqual([
      ["https://api.rogeriq.com/api/v1/projects/prj_1/approvals?status=pending", "GET"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/approvals/act_1/approve", "POST"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/approvals/act_2/reject", "POST"],
      ["https://api.rogeriq.com/api/v1/projects/prj_1/analytics/overview?days=7", "GET"],
    ]);
    expect(JSON.parse((fetchMock.mock.calls[2]![1] as RequestInit).body as string)).toEqual({
      reason: "Too old",
    });
  });

  it("supports conversations.snooze(id, until) and conversations.listMessagesAll()", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: "con_1", status: "snoozed", snoozed_until: "2026-12-31T00:00:00.000Z" } }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "msg_1" }, { id: "msg_2" }], cursor: "cur_2", has_more: true }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "msg_3" }], cursor: null, has_more: false }));

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await roger.conversations.snooze("con_1", new Date("2026-12-31T00:00:00.000Z"));
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      status: "snoozed",
      snoozed_until: "2026-12-31T00:00:00.000Z",
    });

    const ids: string[] = [];
    for await (const msg of roger.conversations.listMessagesAll("con_1", { limit: 2 })) {
      ids.push(msg.id);
    }
    expect(ids).toEqual(["msg_1", "msg_2", "msg_3"]);
    expect(fetchMock.mock.calls[2]![0]).toContain("cursor=cur_2");
  });

  it("supports kb.listAll(), kb.ingestUrl(), and integrations.connect()", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "kb_1" }], cursor: "next_1", has_more: true }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "kb_2" }], cursor: null, has_more: false }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: "kb_3", title: "Pricing" } }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: "int_1", provider: "medusa", status: "active" } }));

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const articles: string[] = [];
    for await (const art of roger.kb.listAll({ status: "published" })) {
      articles.push(art.id);
    }
    expect(articles).toEqual(["kb_1", "kb_2"]);

    const ingested = await roger.kb.ingestUrl({
      url: "https://docs.example.com/pricing",
      category: "billing",
      status: "published",
    });
    expect(ingested.id).toBe("kb_3");
    expect(fetchMock.mock.calls[2]![0]).toBe("https://api.rogeriq.com/api/v1/projects/prj_1/kb/ingest-url");

    const conn = await roger.integrations.connect("medusa", {
      base_url: "https://store.example.com",
      api_token: "sk_123",
    });
    expect(conn.status).toBe("active");
    expect(fetchMock.mock.calls[3]![0]).toBe(
      "https://api.rogeriq.com/api/v1/projects/prj_1/integrations/medusa/connect",
    );
    const connectBody = JSON.parse((fetchMock.mock.calls[3]![1] as RequestInit).body as string);
    expect(connectBody).toEqual({
      base_url: "https://store.example.com",
      api_token: "sk_123",
    });
    expect(connectBody).not.toHaveProperty("config");
  });

  it("supports agent.respond() with structured confidence object and numeric confidence", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            content: "Here is your refund status.",
            confidence: { score: 0.92, tier: "high", reasons: ["KB article match"], factors: ["KB article match (+0.1)"], shouldEscalate: false, shouldDowngrade: false },
            mode: "autopilot",
            effective_mode: "autopilot",
            message_created: true,
            message_id: "msg_10",
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            content: "Numeric confidence reply.",
            confidence: 0.85,
            mode: "copilot",
            effective_mode: "copilot",
            message_created: false,
          },
        }),
      );

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const structured = await roger.agent.respond("con_1");
    expect(typeof structured.confidence).toBe("object");
    if (typeof structured.confidence === "object") {
      expect(structured.confidence.score).toBe(0.92);
      expect(structured.confidence.tier).toBe("high");
      expect(structured.confidence.reasons).toEqual(["KB article match"]);
    }

    const numeric = await roger.agent.respond("con_2");
    expect(numeric.confidence).toBe(0.85);
  });

  it("supports agent.models(), agent.knowledgeMap(), and agent.respondStream() with cross-chunk SSE buffering", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "openai/gpt-4o", name: "GPT-4o", provider: "openai" }] }))
      .mockResolvedValueOnce(jsonResponse({ data: { articles: 12, topics: ["billing"] } }))
      .mockResolvedValueOnce(
        sseResponse([
          "event: chunk\ndata: {\"con",
          "tent\":\"Hello \"}\n\nevent: tool_status\n",
          "data: {\"toolName\":\"lookup_order\",\"status\":\"executed\"}\r\n\r\n",
          "event: chunk\ndata: {\"content\":\"world!\"}\n\n",
          "event: done\ndata: {\"content\":\"Hello world!\",\"message_id\":\"msg_9\"}\n\n",
        ]),
      );

    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const models = await roger.agent.models();
    expect(models).toEqual([{ id: "openai/gpt-4o", name: "GPT-4o", provider: "openai" }]);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.rogeriq.com/api/v1/models");

    const km = await roger.agent.knowledgeMap();
    expect(km["articles"]).toBe(12);
    expect(fetchMock.mock.calls[1]![0]).toBe("https://api.rogeriq.com/api/v1/projects/prj_1/agent/knowledge-map");

    const events: AgentStreamEvent[] = [];
    for await (const evt of roger.agent.respondStream("con_1")) {
      events.push(evt);
    }

    expect(fetchMock.mock.calls[2]![0]).toBe(
      "https://api.rogeriq.com/api/v1/projects/prj_1/agent/respond/stream",
    );
    expect(events).toHaveLength(4);
    expect(events[0]).toMatchObject({ type: "chunk", content: "Hello " });
    expect(events[1]).toMatchObject({ type: "tool_status", toolName: "lookup_order", status: "executed" });
    expect(events[2]).toMatchObject({ type: "chunk", content: "world!" });
    expect(events[3]).toMatchObject({ type: "done", content: "Hello world!", message_id: "msg_9" });
  });

  it("throws RogerIQError when respondStream receives an HTTP error", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({ error: "Not found", code: "CONVERSATION_NOT_FOUND" }, { status: 404 }),
    );
    const roger = new RogerIQ({
      apiKey: "riq_test",
      projectId: "prj_1",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const consume = async () => {
      for await (const _evt of roger.agent.respondStream("con_missing")) {
        // unreachable
      }
    };
    await expect(consume()).rejects.toBeInstanceOf(RogerIQError);
  });
});
