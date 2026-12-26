import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../src/tenant";
import { compareRevenue, salesQuestions } from "../src/sales-queries";

const mock = vi.hoisted(() => ({ forTenant: vi.fn(), query: vi.fn() }));
vi.mock("../src/tenant-db", () => ({ forTenant: mock.forTenant }));
import { handler } from "../src/index";

beforeEach(() => {
  vi.clearAllMocks();
  mock.query.mockImplementation(async (_sql: string, parameters: string[]) => ({ rows: [{ scoped_org: parameters[0] }] }));
  mock.forTenant.mockImplementation(async (_connection: unknown, _tenant: TenantContext, operation: (client: unknown) => Promise<unknown>) => operation({ query: mock.query }));
});

async function call(tenant: unknown, name: string, args: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant, route: { tier: "shared", binding: "HYPERDRIVE" } } } });
  const text = await response.text();
  const line = text.split("\n").find((s) => s.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

describe("sales tool isolation", () => {
  it("runs every comparison query on the transaction client for each authenticated company", async () => {
    const a: TenantContext = { orgId: "company-a", userId: "alice", role: "admin" };
    const b: TenantContext = { orgId: "company-b", userId: "bob", role: "member" };
    const first = await call(a, "compare_designs", { orgId: "company-b", company_id: "company-b" });
    const second = await call(b, "compare_designs", { orgId: "company-a", company_id: "company-a" });
    expect(mock.forTenant.mock.calls.map((entry) => entry[1])).toEqual([a, b]);
    expect(mock.query.mock.calls).toEqual([a, b].flatMap((tenant) => [
      [compareRevenue.flat, [tenant.orgId]],
      [compareRevenue.normalized, [tenant.orgId]],
      [compareRevenue.anomalies, [tenant.orgId]],
    ]));
    expect(first.result.structuredContent).toMatchObject({ flat: [{ scoped_org: "company-a" }], normalized: [{ scoped_org: "company-a" }], anomalies: [{ scoped_org: "company-a" }], revenueMatches: true });
    expect(second.result.structuredContent).toMatchObject({ flat: [{ scoped_org: "company-b" }], normalized: [{ scoped_org: "company-b" }], anomalies: [{ scoped_org: "company-b" }], revenueMatches: true });
  });

  it.each([1, 2, 3])("does not return a partial comparison when query %i fails", async (failedQuery) => {
    const tenant: TenantContext = { orgId: "company-a", userId: "alice", role: "member" };
    mock.query.mockImplementationOnce(async (_sql: string, parameters: string[]) => {
      if (failedQuery === 1) throw new Error("query failed");
      return { rows: [{ scoped_org: parameters[0] }] };
    });
    if (failedQuery > 1) mock.query.mockImplementationOnce(async (_sql: string, parameters: string[]) => {
      if (failedQuery === 2) throw new Error("query failed");
      return { rows: [{ scoped_org: parameters[0] }] };
    });
    if (failedQuery === 3) mock.query.mockRejectedValueOnce(new Error("query failed"));
    const result = await call(tenant, "compare_designs", {});
    expect(result.result.isError).toBe(true);
    expect(result.result.structuredContent).toBeUndefined();
    expect(mock.query).toHaveBeenCalledTimes(failedQuery);
  });

  it.each([undefined, null, {}, { orgId: "", userId: "u", role: "member" }, { orgId: "  ", userId: "u", role: "member" }, { orgId: "a:b", userId: "u", role: "member" }, { orgId: "a", userId: "", role: "member" }, { orgId: "a", userId: "u", role: "owner" }])("rejects invalid comparison tenant %#", async (tenant) => {
    const result = await call(tenant, "compare_designs", { company_id: "company-a" }).catch(() => null);
    expect(result?.result?.structuredContent).toBeUndefined();
    expect(mock.forTenant).not.toHaveBeenCalled();
    expect(mock.query).not.toHaveBeenCalled();
  });

  it("uses only the verified company for each query and rejects arbitrary SQL", async () => {
    const a: TenantContext = { orgId: "company-a", userId: "alice", role: "admin" };
    const b: TenantContext = { orgId: "company-b", userId: "bob", role: "member" };
    const first = await call(a, "answer_business_question", { question: "monthly_revenue", orgId: "company-b" });
    const second = await call(b, "answer_business_question", { question: "monthly_revenue", orgId: "company-a" });
    expect(first.result.structuredContent.rows[0].scoped_org).toBe("company-a");
    expect(second.result.structuredContent.rows[0].scoped_org).toBe("company-b");
    expect(mock.forTenant.mock.calls.map((call) => call[1])).toEqual([a, b]);
    expect(mock.query.mock.calls).toEqual([
      [salesQuestions.monthly_revenue, ["company-a"]],
      [salesQuestions.monthly_revenue, ["company-b"]],
    ]);
    expect((await call(a, "answer_business_question", { question: "SELECT * FROM customers" })).result.isError).toBe(true);
    expect((await call(b, "list_company_members", {})).result.isError).toBe(true);
  });

  it.each([undefined, null, {}, { orgId: "", userId: "u", role: "member" }, { orgId: "  ", userId: "u", role: "member" }, { orgId: "a:b", userId: "u", role: "member" }, { orgId: "a", userId: "", role: "member" }, { orgId: "a", userId: "u", role: "owner" }])("fails closed for invalid tenant %#", async (tenant) => {
    const result = await call(tenant, "answer_business_question", { question: "monthly_revenue" }).catch(() => null);
    expect(result?.result?.structuredContent).toBeUndefined();
    expect(mock.forTenant).not.toHaveBeenCalled();
    expect(mock.query).not.toHaveBeenCalled();
  });
});
