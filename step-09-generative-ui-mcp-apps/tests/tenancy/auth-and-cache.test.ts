import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getCompanySettingsCached } from "../../src/company-settings-cache";
import { notePrefix, resolveTenant, tenantKey, type TenantContext } from "../../src/tenant";
import { handler } from "../../src/index";

const shared: TenantContext = { orgId: "shared-company", userId: "user-a", role: "admin" };
const enterprise: TenantContext = { orgId: "enterprise-company", userId: "user-b", role: "member" };
const route = { tier: "shared", binding: "HYPERDRIVE" };
const settings = { currency: "USD", fiscal_year_start: 1, sales_threshold: "10.00" };

async function request(method: string, params: Record<string, unknown>) {
  const response = await handler.fetch(new Request("http://localhost/mcp", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }), { authInfo: { token: "local-test", clientId: "local-test", scopes: [], extra: { tenant: shared, route } } });
  const text = await response.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

describe("local cross-company identity and cache", () => {
  beforeAll(async () => {
    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare('CREATE TABLE member ("userId" TEXT, "organizationId" TEXT, role TEXT)'),
      env.AUTH_DB.prepare('INSERT INTO member VALUES (?, ?, ?), (?, ?, ?)').bind(shared.userId, shared.orgId, "admin", enterprise.userId, enterprise.orgId, "member"),
    ]);
  });
  it("refuses another company and applies demotion or removal on the next lookup", async () => {
    expect(await resolveTenant(env.AUTH_DB, shared.userId, enterprise.orgId)).toBeNull();
    expect((await resolveTenant(env.AUTH_DB, shared.userId, shared.orgId))?.role).toBe("admin");
    await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE "userId" = ?').bind("member", shared.userId).run();
    expect((await resolveTenant(env.AUTH_DB, shared.userId, shared.orgId))?.role).toBe("member");
    await env.AUTH_DB.prepare('DELETE FROM member WHERE "userId" = ?').bind(shared.userId).run();
    expect(await resolveTenant(env.AUTH_DB, shared.userId, shared.orgId)).toBeNull();
  });
  it("does not return another company's cache entry or note namespace", async () => {
    await env.COMPANY_SETTINGS.put(tenantKey(shared, "settings"), JSON.stringify({ orgId: enterprise.orgId, settings }));
    const own = { ...settings, currency: "EUR" };
    expect(await getCompanySettingsCached(env.COMPANY_SETTINGS, shared, async () => own)).toEqual(own);
    expect(notePrefix(shared)).not.toBe(notePrefix(enterprise));
    expect(tenantKey(shared, "settings")).not.toBe(tenantKey(enterprise, "settings"));
    expect(() => tenantKey(shared, `settings:${enterprise.orgId}`)).toThrow();
  });
  it("exposes only static ui:// widget resources and no cross-company resources or prompts", async () => {
    const resources = await request("resources/list", {});
    const prompts = await request("prompts/list", {});
    const uris: string[] = (resources.result?.resources ?? []).map((r: { uri: string }) => r.uri);
    expect(uris.every((uri) => uri.startsWith("ui://stockroom/"))).toBe(true);
    expect(prompts.error || prompts.result?.prompts?.length === 0).toBeTruthy();
    expect((await request("resources/read", { uri: "notes://enterprise-company/secret" })).error).toBeTruthy();
    expect((await request("prompts/get", { name: "enterprise-company" })).error).toBeTruthy();
  });
});
