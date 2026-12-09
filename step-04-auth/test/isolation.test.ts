import { describe, expect, it } from "vitest";
import { handler } from "../src/index";
import type { TenantContext } from "../src/tenant";

async function call(tenant: TenantContext, method: string, params: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant } } });
  const text = await response.text();
  const line = text.split("\n").find((s) => s.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

describe("tenant isolation in notes tools", () => {
  it("prevents other users and companies from reading, listing or deleting a note", async () => {
    const alice: TenantContext = { orgId: "org-a", userId: "alice", role: "admin" };
    const otherUser: TenantContext = { orgId: "org-a", userId: "bob", role: "member" };
    const otherCompany: TenantContext = { orgId: "org-b", userId: "alice", role: "member" };
    const created = await call(alice, "tools/call", { name: "create_note", arguments: { title: "Private", body: "Alice only" } });
    expect(created.error, JSON.stringify(created)).toBeUndefined();
    const id = created.result.structuredContent.note.id;
    for (const outsider of [otherUser, otherCompany]) {
      expect((await call(outsider, "tools/call", { name: "get_note", arguments: { id } })).result.isError).toBe(true);
      expect((await call(outsider, "tools/call", { name: "delete_note", arguments: { id } })).result.isError).toBe(true);
      expect((await call(outsider, "tools/call", { name: "list_notes", arguments: {} })).result.structuredContent.notes).toHaveLength(0);
      expect((await call(outsider, "resources/list", {})).result.resources).toHaveLength(0);
      expect((await call(outsider, "resources/read", { uri: `note://${id}` })).error).toBeDefined();
    }
    expect((await call(alice, "tools/call", { name: "get_note", arguments: { id } })).result.structuredContent.note.body).toBe("Alice only");
    expect((await call(otherUser, "tools/call", { name: "list_company_members", arguments: {} })).result.isError).toBe(true);
  });
});
