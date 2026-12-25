import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../src/tenant";

const mock = vi.hoisted(() => ({ forTenant: vi.fn(), query: vi.fn() }));
vi.mock("../src/tenant-db", () => ({ forTenant: mock.forTenant }));
import { handler } from "../src/index";

const tenant: TenantContext = { orgId: "company-a", userId: "alice", role: "member" };
beforeEach(() => {
  vi.resetAllMocks();
  mock.query.mockResolvedValue({ rows: [] });
  mock.forTenant.mockImplementation(async (_connection: unknown, _tenant: TenantContext, operation: (client: unknown) => Promise<unknown>) => operation({ query: mock.query }));
});

async function call(name: string, args: Record<string, unknown>, context: unknown = tenant) {
  const request = new Request("http://localhost/mcp", { method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant: context, route: { tier: "shared", binding: "HYPERDRIVE" } } } });
  const text = await response.text();
  const line = text.split("\n").find((s) => s.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

describe("sales read tools", () => {
  it("paginates using the verified company and parameterized filters", async () => {
    mock.query.mockResolvedValueOnce({ rows: [{ order_id: 4 }, { order_id: 7 }, { order_id: 8 }] });
    const result = await call("list_orders", { limit: 2, after: 3, customerId: 9, productId: 5, from: "2025-01-01", to: "2025-12-31", orgId: "company-b" });
    expect(result.result.structuredContent).toEqual({ orders: [{ order_id: 4 }, { order_id: 7 }], nextCursor: 7 });
    expect(mock.forTenant.mock.calls[0][1]).toEqual(tenant);
    expect(mock.query.mock.calls[0][1]).toEqual(["company-a", 3, 9, "2025-01-01", "2025-12-31", 5, 3]);
  });

  it("uses a default limit and returns no cursor on the final page", async () => {
    mock.query.mockResolvedValueOnce({ rows: [{ order_id: 4 }] });
    const result = await call("list_orders", {});
    expect(result.result.structuredContent.nextCursor).toBeNull();
    expect(mock.query.mock.calls[0][1][6]).toBe(21);
  });

  it.each([{ limit: 0 }, { limit: 101 }, { after: -1 }, { customerId: 2147483648 }, { from: "2025-02-30" }, { from: "2025-12-01", to: "2025-01-01" }])("rejects invalid filters %# without database access", async (args) => {
    const result = await call("list_orders", args);
    expect(result.result.isError).toBe(true);
    expect(mock.forTenant).not.toHaveBeenCalled();
  });

  it.each(["month", "product", "customer"])("summarizes %s for the authenticated company", async (group) => {
    const result = await call("get_sales_summary", { group, company_id: "company-b" });
    expect(result.result.structuredContent).toEqual({ group, rows: [], truncated: false, limit: group === "month" ? 120 : 100 });
    expect(mock.forTenant.mock.calls[0][1]).toEqual(tenant);
    expect(mock.query.mock.calls[0][1]).toEqual(["company-a"]);
  });

  it("indicates when a summary exceeds its limit", async () => {
    mock.query.mockResolvedValueOnce({ rows: Array.from({ length: 101 }, (_, i) => ({ label: `product-${i}`, revenue: "1.00" })) });
    const result = await call("get_sales_summary", { group: "product" });
    expect(result.result.structuredContent.rows).toHaveLength(100);
    expect(result.result.structuredContent.truncated).toBe(true);
  });

  it("rejects invalid summaries and missing tenant context", async () => {
    expect((await call("get_sales_summary", { group: "city" })).result.isError).toBe(true);
    const missing = await call("list_orders", {}, null).catch(() => null);
    expect(missing?.result?.structuredContent).toBeUndefined();
    expect(mock.forTenant).not.toHaveBeenCalled();
  });
});
