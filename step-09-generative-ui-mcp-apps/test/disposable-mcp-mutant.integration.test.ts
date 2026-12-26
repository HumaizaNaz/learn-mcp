// REVIEW DRAFT: this test writes local D1 auth state and fictional rows to the
// disposable Neon test branch. Do not run without explicit approval.
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
const injected = vi.hoisted(() => ({ foreign: "" }));
vi.mock("../src/tenant-db", async (original) => {
  const actual = await original<typeof import("../src/tenant-db")>();
  return { forTenant: (connection: string, tenant: import("../src/tenant").TenantContext, operation: (client: import("pg").Client) => Promise<unknown>) => actual.forTenant(connection, injected.foreign ? { ...tenant, orgId: injected.foreign } : tenant, operation) };
});
import { getMigrations } from "better-auth/db/migration";
import { Client } from "pg";
import { createAuth } from "../src/auth";
import { createCandidateApp } from "../src/candidate-app";

const base = "http://localhost:8787";
const secret = "local-mcp-isolation-only-secret-1234567890";
const app = createCandidateApp(env.AUTH_DB, base, secret);
// Log labels only: never log tokens, connection strings, or fixture contents.
async function stage<T>(label: string, action: () => Promise<T>): Promise<T> {
  console.log(`STAGE START: ${label}`);
  try {
    const result = await action();
    console.log(`STAGE PASS: ${label}`);
    return result;
  } catch (error) {
    console.log(`STAGE FAIL: ${label}`);
    throw error;
  }
}
const send = (path: string, init: RequestInit = {}) => app(new Request(`${base}${path}`, init));
const post = (path: string, body: unknown, cookie = "") => send(path, { method: "POST", headers: { "content-type": "application/json", origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const json = async (r: Response) => { expect(r.ok).toBe(true); return JSON.parse(await r.text()); };

async function createIdentity(label: string) {
  const registration = await json(await post("/api/auth/oauth2/register", { client_name: `Test ${label}`, redirect_uris: ["http://127.0.0.1:4321/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] }));
  const signup = await post("/api/auth/sign-up/email", { name: `Test ${label}`, email: `${label.toLowerCase()}@example.test`, password: "local-test-password-123" });
  const cookies = signup.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  await json(signup);
  const org = await json(await post("/api/auth/organization/create", { name: `Test ${label}`, slug: `mcp-isolation-${label.toLowerCase()}` }, cookies));
  const verifier = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~";
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const params = new URLSearchParams({ response_type: "code", client_id: registration.client_id, redirect_uri: "http://127.0.0.1:4321/callback", scope: "openid profile", state: "test", code_challenge: challenge, code_challenge_method: "S256", resource: `${base}/mcp` });
  const authorize = await send(`/api/auth/oauth2/authorize?${params}`, { headers: { cookie: cookies }, redirect: "manual" });
  expect(authorize.status).toBe(302);
  const location = new URL(authorize.headers.get("location")!, base);
  expect(location.pathname).toBe("/consent");
  const consent = await json(await post("/api/auth/oauth2/consent", { accept: true, oauth_query: location.search.slice(1) }, cookies));
  const code = new URL(consent.url).searchParams.get("code");
  expect(code).toBeTruthy();
  const token = await json(await send("/api/auth/oauth2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: base }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: registration.client_id, code: code!, redirect_uri: "http://127.0.0.1:4321/callback", code_verifier: verifier, resource: `${base}/mcp` }).toString() }));
  return { orgId: org.id as string, token: token.access_token as string };
}

async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  return stage(`MCP ${name}`, async () => {
    const response = await send("/mcp", { method: "POST", headers: { host: "localhost:8787", authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    expect(response.status).toBe(200);
    const raw = await response.text();
    const line = raw.split("\n").find((part) => part.startsWith("data:"));
    return JSON.parse(line ? line.slice(5).trim() : raw).result;
  });
}

async function seed(orgA: string, orgB: string) {
  const ownerUrl = (env as typeof env & { MCP_TEST_OWNER_URL: string }).MCP_TEST_OWNER_URL;
  const client = new Client({ connectionString: ownerUrl, connectionTimeoutMillis: 15000, query_timeout: 30000 });
  try {
    await stage("fixture owner connect", () => client.connect());
    const identity = await client.query("SELECT current_user AS role, rolbypassrls FROM pg_roles WHERE rolname=current_user");
    expect(identity.rows[0]).toMatchObject({ role: "neondb_owner", rolbypassrls: true });
    // Refuse to add another run's fixtures until the prior run is reviewed.
    const prior = await client.query("SELECT EXISTS(SELECT 1 FROM public.customers WHERE name IN ('MUTANT-A-20261211','MUTANT-B-20261211')) AS present");
    if (prior.rows[0].present) throw new Error("Prior MCP test fixtures exist; stop and review cleanup before retrying.");
    await client.query("BEGIN");
    try {
      for (const [org, id, marker, price] of [[orgA, 101, "MUTANT-A-20261211", "10.00"], [orgB, 202, "MUTANT-B-20261211", "70.00"]] as const) {
        const exists = await client.query("SELECT EXISTS(SELECT 1 FROM public.customers WHERE org_id=$1 UNION ALL SELECT 1 FROM public.orders WHERE org_id=$1 UNION ALL SELECT 1 FROM staging.flat_sales WHERE org_id=$1) AS present", [org]);
        expect(exists.rows[0].present).toBe(false);
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [org]);
        await client.query("INSERT INTO public.customers(org_id,customer_id,name,email,city) VALUES($1,$2,$3,$4,'Fictionville')", [org, id, marker, `${marker.toLowerCase()}@example.test`]);
        const category = await client.query("INSERT INTO public.categories(org_id,name) VALUES($1,$2) RETURNING category_id", [org, marker]);
        await client.query("INSERT INTO public.products(org_id,product_id,category_id,name,catalog_price) VALUES($1,$2,$3,$4,$5)", [org, id, category.rows[0].category_id, marker, price]);
        await client.query("INSERT INTO public.orders(org_id,customer_id,order_date) VALUES($1,$2,DATE '2025-01-01') RETURNING order_id", [org, id]).then(async (order) => {
          await client.query("INSERT INTO public.order_items(org_id,order_id,line_no,product_id,quantity,unit_price) VALUES($1,$2,1,$3,2,$4)", [org, order.rows[0].order_id, id, price]);
        });
        await client.query("INSERT INTO staging.flat_sales(org_id,order_id,order_date,customer_id,customer_name,customer_email,customer_city,product_ids,product_names,categories,quantities,unit_prices) VALUES($1,1,DATE '2025-01-01',$2,$3,$4,'Fictionville',$5,$3,$3,'2',$6)", [org, id, marker, `${marker.toLowerCase()}@example.test`, String(id), price]);
      }
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  } finally { await stage("fixture owner close", () => client.end()); }
}

describe("authenticated two-company MCP isolation", () => {
  it("exercises protected sales tools with isolated local D1 and disposable Neon", async () => {
    const auth = createAuth(env.AUTH_DB, base, secret);
    await stage("local D1 auth migrations", async () => (await getMigrations(auth.options)).runMigrations());
    const a = await stage("identity A OAuth", () => createIdentity("A"));
    const b = await stage("identity B OAuth", () => createIdentity("B"));
    expect(a.orgId).not.toBe(b.orgId);
    await stage("seed disposable Neon fixtures", () => seed(a.orgId, b.orgId));

    for (const [own, other, marker, ownId, otherId, total] of [[a, b, "MUTANT-A-20261211", 101, 202, "20.00"], [b, a, "MUTANT-B-20261211", 202, 101, "140.00"]] as const) {
      console.log(`STAGE START: company ${marker} tool matrix`);
      const schema = await tool(own.token, "describe_schema");
      expect(schema.structuredContent.tables.orders).toBeTruthy();
      const revenue = await tool(own.token, "answer_business_question", { question: "monthly_revenue", orgId: other.orgId });
      expect(revenue.structuredContent.rows).toEqual([{ month: "2025-01", revenue: total }]);
      for (const question of ["monthly_revenue", "top_products", "best_customers", "orders_by_month", "revenue_by_category", "average_order_value", "product_units", "customer_order_counts", "revenue_by_city", "largest_orders"]) {
        const answer = await tool(own.token, "answer_business_question", { question, orgId: other.orgId });
        expect(answer.isError).not.toBe(true);
        expect(answer.structuredContent.question).toBe(question);
        expect(JSON.stringify(answer.structuredContent)).not.toContain(marker === "MUTANT-A-20261211" ? "MUTANT-B-20261211" : "MUTANT-A-20261211");
      }
      const comparison = await tool(own.token, "compare_designs", { orgId: other.orgId });
      expect(comparison.structuredContent.revenueMatches).toBe(true);
      expect(comparison.structuredContent.flat).toEqual([{ month: "2025-01", revenue: total }]);
      const orders = await tool(own.token, "list_orders", { limit: 1, customerId: ownId, productId: ownId, orgId: other.orgId });
      expect(orders.structuredContent.orders).toHaveLength(1);
      expect(orders.structuredContent.orders[0].customer_id).toBe(ownId);
      const foreign = await tool(own.token, "list_orders", { customerId: otherId });
      expect(foreign.structuredContent.orders).toEqual([]);
      const summary = await tool(own.token, "get_sales_summary", { group: "product", orgId: other.orgId });
      expect(summary.structuredContent.rows).toEqual([{ product_id: ownId, label: marker, revenue: total }]);
      const key = crypto.randomUUID();
      const request = { customerId: ownId, orderDate: "2025-02-01", items: [{ productId: ownId, quantity: 1 }], retryKey: key, orgId: other.orgId };
      const created = await tool(own.token, "create_order", request);
      expect(created.structuredContent.replayed).toBe(false);
      const retry = await tool(own.token, "create_order", request);
      expect(retry.structuredContent).toEqual({ orderId: created.structuredContent.orderId, replayed: true });
      const pageOne = await tool(own.token, "list_orders", { limit: 1 });
      expect(pageOne.structuredContent.orders).toHaveLength(1);
      expect(pageOne.structuredContent.nextCursor).toBeTruthy();
      const pageTwo = await tool(own.token, "list_orders", { limit: 1, after: pageOne.structuredContent.nextCursor });
      expect(pageTwo.structuredContent.orders).toHaveLength(1);
      expect(pageTwo.structuredContent.orders[0].order_id).not.toBe(pageOne.structuredContent.orders[0].order_id);
      expect(pageTwo.structuredContent.nextCursor).toBeNull();
      const conflict = await tool(own.token, "create_order", { ...request, items: [{ productId: ownId, quantity: 2 }] });
      expect(conflict.isError).toBe(true);
      const foreignCreate = await tool(own.token, "create_order", { ...request, customerId: otherId, retryKey: crypto.randomUUID() });
      expect(foreignCreate.isError).toBe(true);
      const foreignProduct = await tool(own.token, "create_order", { ...request, items: [{ productId: otherId, quantity: 1 }], retryKey: crypto.randomUUID() });
      expect(foreignProduct.isError).toBe(true);
      const concurrentRequest = { ...request, retryKey: crypto.randomUUID() };
      const concurrent = await Promise.all([tool(own.token, "create_order", concurrentRequest), tool(own.token, "create_order", concurrentRequest)]);
      expect(concurrent.every((result) => !result.isError && result.structuredContent)).toBe(true);
      expect(concurrent[0].structuredContent.orderId).toBe(concurrent[1].structuredContent.orderId);
      expect(concurrent.map((result) => result.structuredContent.replayed).sort()).toEqual([false, true]);
      const audit = new Client({ connectionString: (env as typeof env & { MCP_TEST_OWNER_URL: string }).MCP_TEST_OWNER_URL, connectionTimeoutMillis: 15000 });
      try {
        await audit.connect();
        const count = await audit.query("SELECT count(*)::int AS n FROM public.orders WHERE org_id=$1 AND request_key=$2", [own.orgId, concurrentRequest.retryKey]);
        expect(count.rows[0].n).toBe(1);
      } finally { await audit.end(); }
      console.log(`CONCURRENT RETRY PASS: ${marker}`);
      injected.foreign = other.orgId;
      try {
        const mutantRevenue = await tool(own.token, "answer_business_question", { question: "monthly_revenue" });
        expect(mutantRevenue.structuredContent.rows).not.toEqual([{ month: "2025-01", revenue: total }]);
        const mutantCompare = await tool(own.token, "compare_designs");
        expect(mutantCompare.structuredContent.flat).not.toEqual([{ month: "2025-01", revenue: total }]);
        const mutantOrders = await tool(own.token, "list_orders", { customerId: ownId });
        expect(mutantOrders.structuredContent.orders).toEqual([]);
        const mutantSummary = await tool(own.token, "get_sales_summary", { group: "product" });
        expect(mutantSummary.structuredContent.rows).toEqual([]);
        const mutantWrite = await tool(own.token, "create_order", { ...request, retryKey: crypto.randomUUID() });
        expect(mutantWrite.isError).toBe(true);
      } finally { injected.foreign = ""; }
      console.log(`WRONG TENANT MUTATION DETECTED: ${marker}`);
      const members = await tool(own.token, "list_company_members");
      expect(members.structuredContent.members).toHaveLength(1);
      console.log(`STAGE PASS: company ${marker} tool matrix`);
    }
    const unauthenticated = await send("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(unauthenticated.status).toBe(401);
    const forged = await send("/mcp", { method: "POST", headers: { authorization: "Bearer forged", "content-type": "application/json" }, body: "{}" });
    expect(forged.status).toBe(401);
    await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE "organizationId" = ?').bind("member", b.orgId).run();
    expect((await tool(b.token, "list_company_members")).isError).toBe(true);
    await env.AUTH_DB.prepare('DELETE FROM member WHERE "organizationId" = ?').bind(a.orgId).run();
    const removed = await send("/mcp", { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json" }, body: "{}" });
    expect(removed.status).toBe(403);
    console.log("MCP MATRIX ASSERTIONS COMPLETE; runtime shutdown still must succeed.");
  }, 900000);
});
