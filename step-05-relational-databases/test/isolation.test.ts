import { describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../src/tenant";

// Verify the SQL boundary without connecting this test to a real Neon branch.
vi.mock("@neondatabase/serverless", () => ({
  neon: () => ({ query: async (_sql: string, parameters: string[]) => [{ scoped_org: parameters[0] }] }),
}));
import { handler } from "../src/index";

async function call(tenant: TenantContext, name: string, args: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant } } });
  const text = await response.text();
  const line = text.split("\n").find((s) => s.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

describe("sales tool isolation", () => {
  it("uses only the verified company for each query and rejects arbitrary SQL", async () => {
    const a: TenantContext = { orgId: "company-a", userId: "alice", role: "admin" };
    const b: TenantContext = { orgId: "company-b", userId: "bob", role: "member" };
    const first = await call(a, "answer_business_question", { question: "monthly_revenue", orgId: "company-b" });
    const second = await call(b, "answer_business_question", { question: "monthly_revenue", orgId: "company-a" });
    expect(first.result.structuredContent.rows[0].scoped_org).toBe("company-a");
    expect(second.result.structuredContent.rows[0].scoped_org).toBe("company-b");
    expect((await call(a, "answer_business_question", { question: "SELECT * FROM customers" })).result.isError).toBe(true);
    expect((await call(b, "list_company_members", {})).result.isError).toBe(true);
  });
});
