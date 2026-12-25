import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ forTenant: vi.fn(), createOrder: vi.fn() }));
vi.mock("../src/tenant-db", () => ({ forTenant: mock.forTenant }));
vi.mock("../src/create-order", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/create-order")>()), createOrder: mock.createOrder }));
import { handler } from "../src/index";

const tenant = { orgId: "company-a", userId: "alice", role: "member" };
const order = { customerId: 1, orderDate: "2025-01-01", items: [{ productId: 2, quantity: 3 }], retryKey: "a3ec7d4e-16d8-4e5e-976b-8ff43aa73623" };
beforeEach(() => {
  vi.resetAllMocks();
  mock.createOrder.mockResolvedValue({ orderId: 42, replayed: false });
  mock.forTenant.mockImplementation(async (_url, _tenant, fn) => fn({}));
});
async function call(args: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", { method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_order", arguments: args } }) });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant, route: { tier: "shared", binding: "HYPERDRIVE" } } } });
  const text = await response.text();
  const line = text.split("\n").find((s) => s.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}
describe("create_order tool", () => {
  it("uses the authenticated tenant and ignores a model-supplied company", async () => {
    const result = await call({ ...order, orgId: "company-b" });
    expect(result.result.structuredContent).toEqual({ orderId: 42, replayed: false });
    expect(mock.forTenant.mock.calls[0][1]).toEqual(tenant);
    expect(mock.createOrder.mock.calls[0][1]).toEqual(tenant);
  });
  it.each([{ ...order, customerId: 0 }, { ...order, retryKey: "bad" }, { ...order, orderDate: "2025-02-30" }, { ...order, items: [] }, { ...order, items: [{ productId: 2, quantity: 0 }] }, { ...order, items: [order.items[0], order.items[0]] }])("rejects invalid input %#", async (args) => {
    expect((await call(args)).result.isError).toBe(true);
    expect(mock.forTenant).not.toHaveBeenCalled();
  });
  it("does not leak database errors and tells the caller to reuse the retry key", async () => {
    mock.forTenant.mockRejectedValue(new Error("private database details"));
    const result = await call(order);
    expect(result.result.isError).toBe(true);
    expect(result.result.content[0].text).toContain("same retry key");
    expect(JSON.stringify(result)).not.toContain("private database details");
  });
});
