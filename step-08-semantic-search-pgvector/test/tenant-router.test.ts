import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ forTenant: vi.fn() }));
vi.mock("../src/tenant-db", () => ({ forTenant: mocks.forTenant }));
import { resolveTenantRoute, tenantConnection } from "../src/tenant-router";

const tenant = { orgId: "company-a", userId: "alice", role: "member" as const };
const bindings = { HYPERDRIVE: { connectionString: "shared" }, HYPERDRIVE_ENTERPRISE: { connectionString: "enterprise" } };
describe("tenant database routing", () => {
  it("looks up the verified company in the shared registry and selects the allowed enterprise binding", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ tier: "enterprise", binding_name: "HYPERDRIVE_ENTERPRISE" }] });
    mocks.forTenant.mockImplementation(async (_url, _tenant, fn) => fn({ query }));
    const route = await resolveTenantRoute(bindings, tenant);
    expect(query.mock.calls[0][1]).toEqual(["company-a"]);
    expect(tenantConnection(bindings, route!)).toBe("enterprise");
  });
  it.each([
    { tier: "enterprise", binding_name: "HYPERDRIVE" },
    { tier: "shared", binding_name: "HYPERDRIVE_ENTERPRISE" },
    { tier: "enterprise", binding_name: "UNTRUSTED" },
  ])("rejects invalid registry routes", async (row) => {
    mocks.forTenant.mockImplementation(async (_url, _tenant, fn) => fn({ query: async () => ({ rows: [row] }) }));
    expect(await resolveTenantRoute(bindings, tenant)).toBeNull();
  });
  it("rejects an enterprise route without its binding", async () => {
    mocks.forTenant.mockImplementation(async (_url, _tenant, fn) => fn({ query: async () => ({ rows: [{ tier: "enterprise", binding_name: "HYPERDRIVE_ENTERPRISE" }] }) }));
    expect(await resolveTenantRoute({ HYPERDRIVE: bindings.HYPERDRIVE }, tenant)).toBeNull();
  });
});
