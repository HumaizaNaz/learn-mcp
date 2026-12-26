import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Only the transaction helper is mocked; the real MCP tools and query builders run.
// The fake database returns a "LEAK" row whenever a query is scoped to any other company.
const db = vi.hoisted(() => ({ query: vi.fn(), connection: "" }));
vi.mock("../../src/tenant-db", () => ({
  forTenant: async (connection: string, _tenant: { orgId: string }, operation: (client: unknown) => Promise<unknown>) => {
    db.connection = connection;
    return operation({ query: db.query });
  },
}));

import { handler } from "../../src/index";

const shared = { orgId: "shared-company", userId: "alice", role: "member" as const };
const enterprise = { orgId: "enterprise-company", userId: "bob", role: "admin" as const };
const sharedRoute = { tier: "shared", binding: "HYPERDRIVE" };
const enterpriseRoute = { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" };

async function call(tenant: unknown, route: unknown, name: string, args: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant, route } } });
  const text = await response.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

beforeEach(() => {
  db.connection = "";
  // Rows exist only when the query is scoped to the caller's own company.
  db.query.mockReset();
  db.query.mockImplementation(async (_sql: string, parameters: string[]) => ({
    rows: parameters[0] === shared.orgId || parameters[0] === enterprise.orgId ? [] : [{ label: "LEAK" }],
  }));
});

describe("cross-tenant MCP tools", () => {
  it("keeps the shared-tier company inside its own scope even when tool arguments name the enterprise company", async () => {
    const foreign = { orgId: enterprise.orgId, company_id: enterprise.orgId, customerId: 202, after: 202, productId: 202 };
    const calls: Array<[string, Record<string, unknown>]> = [
      ["list_orders", { limit: 10, ...foreign }],
      ["get_sales_summary", { group: "customer", ...foreign }],
      ["answer_business_question", { question: "monthly_revenue", ...foreign }],
      ["compare_designs", foreign],
      ["get_company_settings", foreign],
    ];
    for (const [name, args] of calls) {
      db.query.mockClear();
      const result = await call(shared, sharedRoute, name, args);
      expect(result.error, name).toBeUndefined();
      expect(result.result.isError, name).toBeFalsy();
      expect(JSON.stringify(result), name).not.toContain("LEAK");
      expect(db.connection, name).toBe(env.HYPERDRIVE.connectionString);
      expect(db.query.mock.calls.length, name).toBeGreaterThan(0);
      for (const [, parameters] of db.query.mock.calls) expect(parameters[0], name).toBe(shared.orgId);
    }
  });

  it("cannot create an order against another company's customer or product", async () => {
    const result = await call(shared, sharedRoute, "create_order", {
      customerId: 202, orderDate: "2025-01-01", items: [{ productId: 202, quantity: 1 }], retryKey: crypto.randomUUID(),
      orgId: enterprise.orgId,
    });
    expect(result.result.isError).toBe(true);
    expect(result.result.content[0].text).not.toContain("LEAK");
    for (const [, parameters] of db.query.mock.calls) expect(parameters[0]).toBe(shared.orgId);
  });

  it("routes the enterprise company only through its dedicated database binding", async () => {
    const result = await call(enterprise, enterpriseRoute, "get_sales_summary", { group: "month", orgId: shared.orgId });
    expect(result.result.isError).toBeFalsy();
    expect(JSON.stringify(result)).not.toContain("LEAK");
    expect(db.connection).toBe(env.HYPERDRIVE_ENTERPRISE.connectionString);
    expect(db.query.mock.calls.length).toBeGreaterThan(0);
    for (const [, parameters] of db.query.mock.calls) expect(parameters[0]).toBe(enterprise.orgId);
  });

  it("refuses an admin tool to a member without touching the database", async () => {
    const settings = { currency: "USD", fiscalYearStart: 1, salesThreshold: 100 };
    for (const [name, args] of [
      ["update_company_settings", settings], ["invite_member", { email: "new@example.test" }],
      ["remove_member", { email: "owner@example.test" }], ["list_company_members", {}],
    ] as const) {
      db.query.mockClear();
      const result = await call(shared, sharedRoute, name, args);
      expect(result.result.isError, name).toBe(true);
      expect(result.result.content[0].text, name).toMatch(/Forbidden/);
      expect(db.query, name).not.toHaveBeenCalled();
    }
  });

  it("requires a live admin session for member operations even when the role claim says admin", async () => {
    for (const name of ["invite_member", "remove_member"]) {
      const result = await call(enterprise, enterpriseRoute, name, { email: "someone@example.test" });
      expect(result.result.isError, name).toBe(true);
      expect(result.result.content[0].text, name).toMatch(/administrator session/);
    }
  });
});
