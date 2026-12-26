import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";

const db = vi.hoisted(() => ({ query: vi.fn(), connection: "" }));
vi.mock("../src/tenant-db", () => ({
  forTenant: async (connection: string, _tenant: { orgId: string }, op: (client: unknown) => Promise<unknown>) => {
    db.connection = connection;
    return op({ query: db.query });
  },
}));

import { handler } from "../src/index";

const tenant = { orgId: "company-a", userId: "alice", role: "member" as const };
const route = { tier: "shared", binding: "HYPERDRIVE" };

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant, route } } });
  const text = await response.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

beforeEach(() => {
  db.connection = "";
  db.query.mockReset();
  db.query.mockImplementation(async (_sql: string, params: unknown[]) => ({
    rows: params[0] === tenant.orgId ? [] : [{ order_id: 999, label: "LEAK", revenue: "999.00" }],
  }));
});

describe("MCP Apps widgets and ui:// resources", () => {
  it("lists all three ui:// widget resources and serves self-contained portable HTML", async () => {
    const listed = await rpc("resources/list");
    const uris = (listed.result?.resources ?? []).map((r: { uri: string }) => r.uri);
    expect(uris).toContain("ui://stockroom/orders-table.html");
    expect(uris).toContain("ui://stockroom/sales-chart.html");
    expect(uris).toContain("ui://stockroom/order-form.html");

    for (const uri of [
      "ui://stockroom/orders-table.html",
      "ui://stockroom/sales-chart.html",
      "ui://stockroom/order-form.html",
    ]) {
      const read = await rpc("resources/read", { uri });
      const item = read.result?.contents?.[0];
      expect(item?.uri, uri).toBe(uri);
      expect(item?.mimeType, uri).toBe(RESOURCE_MIME_TYPE);
      expect(item?.text, uri).toContain("<!doctype html>");
      expect(item?.text, uri).not.toMatch(/<script[^>]+src=["']https?:/i);
      expect(item?.text, uri).not.toContain("window.openai");
    }
  });

  it("links list_orders, get_sales_summary, open_order_form, and create_order to their ui:// widgets", async () => {
    const listed = await rpc("tools/list");
    const tools = new Map<string, { _meta?: { ui?: { resourceUri?: string } } }>(
      (listed.result?.tools ?? []).map((t: { name: string; _meta?: { ui?: { resourceUri?: string } } }) => [t.name, t]),
    );
    expect(tools.get("list_orders")?._meta?.ui?.resourceUri).toBe("ui://stockroom/orders-table.html");
    expect(tools.get("get_sales_summary")?._meta?.ui?.resourceUri).toBe("ui://stockroom/sales-chart.html");
    expect(tools.get("open_order_form")?._meta?.ui?.resourceUri).toBe("ui://stockroom/order-form.html");
    expect(tools.get("create_order")?._meta?.ui?.resourceUri).toBe("ui://stockroom/order-form.html");
  });

  it("keeps widget-backed tools scoped strictly to the verified tenant", async () => {
    for (const [name, args] of [
      ["list_orders", { limit: 10, orgId: "company-b" }],
      ["get_sales_summary", { group: "month", orgId: "company-b" }],
    ] as const) {
      db.query.mockClear();
      const res = await rpc("tools/call", { name, arguments: args });
      expect(res.result?.isError, name).toBeFalsy();
      expect(JSON.stringify(res), name).not.toContain("LEAK");
      expect(db.connection, name).toBe(env.HYPERDRIVE.connectionString);
      expect(db.query.mock.calls[0][1][0], name).toBe(tenant.orgId);
    }
  });

  it("returns prefill data from open_order_form without mutating the database", async () => {
    const res = await rpc("tools/call", { name: "open_order_form", arguments: { customerId: 2, quantity: 5 } });
    expect(res.result?.isError).toBeFalsy();
    expect(res.result?.structuredContent?.prefill).toMatchObject({ customerId: 2, quantity: 5 });
    expect(db.query).not.toHaveBeenCalled();
  });
});
