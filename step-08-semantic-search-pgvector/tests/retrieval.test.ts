import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deterministicTestEmbed, EMBEDDING_DIMENSIONS, validateEmbedding } from "../src/embed";
import { findProductsByMeaning, replacePolicyDocument, searchSalesPolicy, splitPolicyRules } from "../src/policies";

const db = vi.hoisted(() => ({ query: vi.fn(), connection: "" }));
vi.mock("../src/tenant-db", () => ({
  forTenant: async (connection: string, _tenant: { orgId: string }, op: (client: unknown) => Promise<unknown>) => {
    db.connection = connection;
    return op({ query: db.query });
  },
}));
vi.mock("../src/embed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/embed")>();
  return {
    ...actual,
    createEmbedder: () => async (texts: string[]) => actual.deterministicTestEmbed(texts),
  };
});

import { handler } from "../src/index";

const companyA = { orgId: "company-a", userId: "alice", role: "member" as const };
const companyB = { orgId: "company-b", userId: "bob", role: "admin" as const };
const sharedRoute = { tier: "shared", binding: "HYPERDRIVE" };
const entRoute = { tier: "enterprise", binding: "HYPERDRIVE_ENTERPRISE" };

async function call(tenant: unknown, route: unknown, name: string, args: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const response = await handler.fetch(request, { authInfo: { token: "test", clientId: "test", scopes: [], extra: { tenant, route } } });
  const text = await response.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data:"));
  return JSON.parse(line ? line.slice(5).trim() : text);
}

beforeEach(() => {
  db.connection = "";
  db.query.mockReset();
});

describe("embeddings and rule splitting", () => {
  it("validates 1024-dimension finite non-zero embeddings and rejects invalid ones", () => {
    const [vec] = deterministicTestEmbed(["New customers receive a 10% discount"]);
    expect(vec).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(() => validateEmbedding(vec)).not.toThrow();
    expect(() => validateEmbedding(vec.slice(0, 100))).toThrow(/1024/);
    const bad = [...vec];
    bad[0] = Number.NaN;
    expect(() => validateEmbedding(bad)).toThrow(/non-finite/);
    expect(() => validateEmbedding(new Array(EMBEDDING_DIMENSIONS).fill(0))).toThrow(/zeros/);
  });

  it("splits numbered policy rules with 1-based lines and rejects empty or oversized docs", () => {
    const rules = splitPolicyRules("1. First rule.\n\n2. Second rule.\n");
    expect(rules).toEqual([
      { line: 1, content: "1. First rule." },
      { line: 3, content: "2. Second rule." },
    ]);
    expect(() => splitPolicyRules("")).toThrow();
    expect(() => splitPolicyRules("   \n  ")).toThrow();
    expect(() => splitPolicyRules("x".repeat(20_001))).toThrow(/exceeds/);
  });
});

describe("semantic search, citations, abstention and isolation", () => {
  it("returns cited passages above threshold and abstains below threshold", async () => {
    const [vec] = deterministicTestEmbed(["discount rule"]);
    const fakeClient = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [{ document_id: "sales-policy", title: "Sales Policy", line: 1, content: "Max 10% discount.", similarity: 0.78 }],
      }).mockResolvedValueOnce({
        rows: [{ document_id: "sales-policy", title: "Sales Policy", line: 1, content: "Max 10% discount.", similarity: 0.21 }],
      }),
    };
    const hit = await searchSalesPolicy(fakeClient as never, "company-a", vec, { threshold: 0.45 });
    expect(hit.abstained).toBe(false);
    if (!hit.abstained) {
      expect(hit.passages[0]).toMatchObject({ documentId: "sales-policy", line: 1, similarity: 0.78 });
    }
    const miss = await searchSalesPolicy(fakeClient as never, "company-a", vec, { threshold: 0.45 });
    expect(miss.abstained).toBe(true);
    expect(miss.passages).toEqual([]);
  });

  it("never returns another company's passages or products in MCP tools", async () => {
    db.query.mockImplementation(async (_sql: string, params: unknown[]) => ({
      rows: params[0] === companyA.orgId
        ? [{ document_id: "sales-policy", title: "A Policy", line: 1, content: "Company A only", similarity: 0.88 }]
        : [{ document_id: "secret", title: "Leak", line: 1, content: "LEAK-COMPANY-B", similarity: 0.99 }],
    }));
    const policyRes = await call(companyA, sharedRoute, "search_sales_policy", {
      question: "What is our discount limit?",
      orgId: companyB.orgId,
    });
    expect(policyRes.result.isError).toBeFalsy();
    expect(JSON.stringify(policyRes)).not.toContain("LEAK-COMPANY-B");
    expect(db.connection).toBe(env.HYPERDRIVE.connectionString);
    expect(db.query.mock.calls[0][1][0]).toBe(companyA.orgId);

    db.query.mockClear();
    db.query.mockImplementation(async (_sql: string, params: unknown[]) => ({
      rows: params[0] === companyB.orgId
        ? [{ product_id: 9, name: "Enterprise Cooler", description: "Vaccine cooler", catalog_price: "499.00", similarity: 0.82 }]
        : [{ product_id: 1, name: "LEAK-PRODUCT", description: "LEAK", catalog_price: "1.00", similarity: 0.99 }],
    }));
    const prodRes = await call(companyB, entRoute, "find_products", {
      query: "something for keeping vaccines cold",
      orgId: companyA.orgId,
    });
    expect(prodRes.result.isError).toBeFalsy();
    expect(JSON.stringify(prodRes)).not.toContain("LEAK-PRODUCT");
    expect(db.connection).toBe(env.HYPERDRIVE_ENTERPRISE.connectionString);
    expect(db.query.mock.calls[0][1][0]).toBe(companyB.orgId);
  });

  it("refuses add_policy_document to a member without touching the database", async () => {
    const res = await call(companyA, sharedRoute, "add_policy_document", {
      documentId: "sales-policy",
      title: "Sales Policy",
      content: "1. Unauthorized rule.",
    });
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toMatch(/Forbidden/);
    expect(db.query).not.toHaveBeenCalled();
  });

  it("replaces a company's policy document in one transaction helper sequence", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const client = { query: async (sql: string, params: unknown[]) => { calls.push({ sql, params }); return { rows: [] }; } };
    const rules = splitPolicyRules("1. Rule one.\n2. Rule two.");
    const embs = deterministicTestEmbed(rules.map((r) => r.content));
    const saved = await replacePolicyDocument(client as never, companyB, { documentId: "sales-policy", title: "Enterprise Policy" }, rules, embs);
    expect(saved.passagesStored).toBe(2);
    expect(calls[0].params[0]).toBe(companyB.orgId);
    expect(calls[1].sql).toMatch(/DELETE FROM public\.policy_passages/);
    expect(calls[1].params).toEqual([companyB.orgId, "sales-policy"]);
    expect(calls.filter((c) => c.sql.includes("INSERT INTO public.policy_passages"))).toHaveLength(2);
  });

  it("handles empty product results cleanly in findProductsByMeaning", async () => {
    const [vec] = deterministicTestEmbed(["cold vaccine box"]);
    const client = { query: vi.fn().mockResolvedValueOnce({ rows: [] }) };
    const res = await findProductsByMeaning(client as never, companyA.orgId, vec);
    expect(res.abstained).toBe(true);
    expect(res.products).toEqual([]);
  });
});
