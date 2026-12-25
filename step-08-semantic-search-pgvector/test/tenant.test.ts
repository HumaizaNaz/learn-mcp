import { describe, expect, it } from "vitest";
import { canListMembers, notePrefix, resolveTenant, tenantKey, tenantObjectName, type TenantContext } from "../src/tenant";

describe("tenant context", () => {
  const a: TenantContext = { orgId: "org-a", userId: "alice", role: "admin" };
  const b: TenantContext = { orgId: "org-b", userId: "alice", role: "member" };
  const c: TenantContext = { orgId: "org-a", userId: "bob", role: "member" };
  it("scopes cache keys and object names and rejects ambiguous components", () => {
    expect(tenantKey(a, "settings")).toBe("org:org-a:settings");
    expect(tenantKey(a, "settings")).not.toBe(tenantKey(b, "settings"));
    expect(new Set([tenantObjectName(a), tenantObjectName(b), tenantObjectName(c)]).size).toBe(3);
    expect(() => tenantKey(a, "settings:other")).toThrow();
    expect(() => tenantObjectName({ ...a, userId: "" })).toThrow();
  });
  it("separates notes by both company and user", () => {
    expect(new Set([notePrefix(a), notePrefix(b), notePrefix(c)]).size).toBe(3);
    expect(() => notePrefix({ ...a, orgId: "org:other" })).toThrow();
  });
  it("allows only admins to list company members", () => {
    expect(canListMembers(a)).toBe(true);
    expect(canListMembers(b)).toBe(false);
  });
  it("checks the membership row each time and fails closed for removal or unknown roles", async () => {
    let role: string | null = "owner";
    const db = { prepare: () => ({ bind: () => ({ first: async () => role ? { role } : null }) }) } as unknown as D1Database;
    expect((await resolveTenant(db, "alice", "org-a"))?.role).toBe("admin");
    role = "member";
    expect((await resolveTenant(db, "alice", "org-a"))?.role).toBe("member");
    role = null;
    expect(await resolveTenant(db, "alice", "org-a")).toBeNull();
    role = "unknown";
    expect(await resolveTenant(db, "alice", "org-a")).toBeNull();
  });
});
