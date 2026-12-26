// REVIEW DRAFT: this test writes local D1 auth state and fictional rows to the
// disposable Neon test branch. Do not run without explicit approval.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getMigrations } from "better-auth/db/migration";
import { Client } from "pg";
import { createAuth } from "../src/auth";
import { copyDemo } from "../db/copy-demo.mjs";
import { membershipQuery } from "../db/membership-query.mjs";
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
  const signupBody = await json(signup);
  const org = await json(await post("/api/auth/organization/create", { name: `Test ${label}`, slug: `mcp-isolation-${label.toLowerCase()}` }, cookies));
  const verifier = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~";
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const params = new URLSearchParams({ response_type: "code", client_id: registration.client_id, redirect_uri: "http://127.0.0.1:4321/callback", scope: "openid profile", state: "test", code_challenge: challenge, code_challenge_method: "S256", resource: `${base}/mcp` });
  const authorize = await send(`/api/auth/oauth2/authorize?${params}`, { headers: { cookie: cookies }, redirect: "manual" });
  expect(authorize.status).toBe(302);
  const selection = new URL(authorize.headers.get("location")!, base);
  expect(selection.pathname).toBe("/choose-company");
  const continuation = await json(await post("/api/auth/oauth2/continue", { postLogin: true, oauth_query: selection.search.slice(1) }, cookies));
  const location = new URL(continuation.url, base);
  expect(location.pathname).toBe("/consent");
  const consent = await json(await post("/api/auth/oauth2/consent", { accept: true, oauth_query: location.search.slice(1) }, cookies));
  const code = new URL(consent.url).searchParams.get("code");
  expect(code).toBeTruthy();
  const token = await json(await send("/api/auth/oauth2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: base }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: registration.client_id, code: code!, redirect_uri: "http://127.0.0.1:4321/callback", code_verifier: verifier, resource: `${base}/mcp` }).toString() }));
  return { orgId: org.id as string, userId: signupBody.user.id as string, token: token.access_token as string };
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


describe("disposable verified-company onboarding", () => {
  it("copies data for D1-verified owners and preserves tenant isolation", async () => {
    await (await getMigrations(createAuth(env.AUTH_DB, base, secret).options)).runMigrations();
    const a = await createIdentity("ONBOARD-A"); const b = await createIdentity("ONBOARD-B"); const revoked = await createIdentity("ONBOARD-C");
    const ownerUrl = (env as typeof env & { MCP_TEST_OWNER_URL: string }).MCP_TEST_OWNER_URL;
    const c = new Client({ connectionString: ownerUrl, connectionTimeoutMillis: 15000 });
    const verify = async (identity: typeof a) => {
      const rows = await env.AUTH_DB.prepare(membershipQuery(identity.orgId, identity.userId)).all<{role:string}>();
      if (rows.results.length !== 1 || !["owner", "admin"].includes(rows.results[0].role)) throw new Error("Membership denied");
    };
    try {
      await c.connect();
      const identity = await c.query("SELECT current_user AS role, rolbypassrls FROM pg_roles WHERE rolname=current_user");
      expect(identity.rows[0]).toMatchObject({role:"neondb_owner",rolbypassrls:true});
      const present=await c.query("SELECT EXISTS(SELECT 1 FROM public.customers WHERE org_id='demo-company') AS present");
      if (!present.rows[0].present) {
        await c.query("BEGIN");
        try {
          await c.query("INSERT INTO public.customers SELECT 'demo-company',customer_id,name,email,city FROM public.customers WHERE org_id='rls-test-company-a'");
          await c.query("INSERT INTO public.categories(org_id,name) SELECT 'demo-company',name FROM public.categories WHERE org_id='rls-test-company-a'");
          await c.query("INSERT INTO public.products SELECT 'demo-company',p.product_id,t.category_id,p.name,p.catalog_price FROM public.products p JOIN public.categories s ON s.org_id=p.org_id AND s.category_id=p.category_id JOIN public.categories t ON t.org_id='demo-company' AND t.name=s.name WHERE p.org_id='rls-test-company-a'");
          await c.query("INSERT INTO public.orders(org_id,order_id,customer_id,order_date) SELECT 'demo-company',order_id,customer_id,order_date FROM public.orders WHERE org_id='rls-test-company-a'");
          await c.query("INSERT INTO public.order_items SELECT 'demo-company',order_id,line_no,product_id,quantity,unit_price FROM public.order_items WHERE org_id='rls-test-company-a'");
          await c.query("INSERT INTO staging.flat_sales(org_id,order_id,order_date,customer_id,customer_name,customer_email,customer_city,product_ids,product_names,categories,quantities,unit_prices) SELECT 'demo-company',order_id,order_date,customer_id,customer_name,customer_email,customer_city,product_ids,product_names,categories,quantities,unit_prices FROM staging.flat_sales WHERE org_id='rls-test-company-a'");
          await c.query("COMMIT");
        } catch(e) { await c.query("ROLLBACK"); throw e; }
      }
      await verify(a);await copyDemo(c,a.orgId,()=>verify(a));
      await verify(b);await copyDemo(c,b.orgId,()=>verify(b));
      await expect(copyDemo(c,a.orgId,()=>verify(a))).rejects.toThrow(/already has sales data/);
      const first=await tool(a.token,"list_orders",{});const second=await tool(b.token,"list_orders",{});
      expect(first.structuredContent.orders.length).toBeGreaterThan(0);expect(second.structuredContent.orders.length).toBeGreaterThan(0);
      const count=await c.query("SELECT org_id,count(*)::int AS n FROM public.orders WHERE org_id=ANY($1::text[]) GROUP BY org_id",[[a.orgId,b.orgId]]);
      expect(count.rows).toHaveLength(2);expect(count.rows[0].n).toBe(count.rows[1].n);
      await verify(revoked);
      await expect(copyDemo(c, revoked.orgId, async () => {
        await env.AUTH_DB.prepare('UPDATE member SET role=? WHERE "organizationId"=? AND "userId"=?').bind('member', revoked.orgId, revoked.userId).run();
        await verify(revoked);
      })).rejects.toThrow(/Membership denied/);
      const rolledBack = await c.query("SELECT count(*)::int AS n FROM public.customers WHERE org_id=$1", [revoked.orgId]);
      expect(rolledBack.rows[0].n).toBe(0);
      await env.AUTH_DB.prepare('UPDATE member SET role=? WHERE "organizationId"=? AND "userId"=?').bind('member',a.orgId,a.userId).run();
      await expect(verify(a)).rejects.toThrow(/Membership denied/);
    } finally { await c.end(); }
  }, 360000);
});
