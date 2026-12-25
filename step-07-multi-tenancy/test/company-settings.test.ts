import { beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
const mock = vi.hoisted(() => ({ forTenant: vi.fn() }));
vi.mock("../src/tenant-db", () => ({ forTenant: mock.forTenant }));
import { handler } from "../src/index";

const route = { tier: "shared", binding: "HYPERDRIVE" };
const input = { currency: "USD", fiscalYearStart: 1, salesThreshold: 100 };
async function call(role: "admin" | "member", name: string, args: Record<string, unknown>) {
  const tenant = { orgId: "company-a", userId: "alice", role };
  const request = new Request("http://localhost/mcp", { method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant, route } } });
  const text = await response.text();
  const line = text.split("\n").find((part) => part.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}
describe("company settings authorization", () => {
  beforeEach(() => vi.resetAllMocks());
  it("rejects member updates before database access", async () => {
    expect((await call("member", "update_company_settings", input)).result.isError).toBe(true);
    expect(mock.forTenant).not.toHaveBeenCalled();
  });
  it("binds updates to the verified company", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    mock.forTenant.mockImplementation(async (_url, _tenant, fn) => fn({ query }));
    const result = await call("admin", "update_company_settings", { ...input, orgId: "company-b" });
    expect(result.result.structuredContent.currency).toBe("USD");
    expect(query.mock.calls[0][1][0]).toBe("company-a");
  });
  it("does not expose database errors", async () => {
    mock.forTenant.mockRejectedValue(new Error("private database detail"));
    const result = await call("admin", "get_company_settings", {});
    expect(result.result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private database detail");
  });
  it("invalidates only the updated company's cache after the database operation", async () => {
    await env.COMPANY_SETTINGS.put("org:company-a:settings", "old-a");
    await env.COMPANY_SETTINGS.put("org:company-b:settings", "old-b");
    mock.forTenant.mockImplementation(async (_url, _tenant, fn) => {
      expect(await env.COMPANY_SETTINGS.get("org:company-a:settings")).toBe("old-a");
      return fn({ query: vi.fn().mockResolvedValue({ rows: [] }) });
    });
    const result = await call("admin", "update_company_settings", input);
    expect(result.result.isError).not.toBe(true);
    expect(await env.COMPANY_SETTINGS.get("org:company-a:settings")).toBeNull();
    expect(await env.COMPANY_SETTINGS.get("org:company-b:settings")).toBe("old-b");
  });
  it("preserves the cache when the database update fails", async () => {
    await env.COMPANY_SETTINGS.put("org:company-a:settings", "old-a");
    mock.forTenant.mockRejectedValue(new Error("update failed"));
    expect((await call("admin", "update_company_settings", input)).result.isError).toBe(true);
    expect(await env.COMPANY_SETTINGS.get("org:company-a:settings")).toBe("old-a");
    await env.COMPANY_SETTINGS.delete("org:company-a:settings");
  });
});
