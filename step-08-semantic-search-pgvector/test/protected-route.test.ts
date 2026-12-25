import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { createProtectedRoute } from "../src/protected-route";
import { createCandidateApp } from "../src/candidate-app";
import worker from "../src/index";

describe("protected MCP route", () => {
  it("keeps the public Worker closed while authentication is unfinished", async () => {
    const response = await SELF.fetch("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(response.status).toBe(503);
  });
  it("routes the enabled candidate to authenticated MCP without changing the deployed gate", async () => {
    const bindings = { ...env, AUTH_READY: "true", AUTH_BASE_URL: "http://localhost:8787", BETTER_AUTH_SECRET: "local-test-only-secret-not-for-production-123456789" };
    const response = await worker.fetch(new Request("http://localhost:8787/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), bindings as unknown as Env);
    expect(response.status).toBe(401);
  });
  it("rejects an unauthenticated request and advertises discovery", async () => {
    const baseURL = "http://localhost:8787";
    const auth = createAuth(env.AUTH_DB, baseURL, "local-test-only-secret-not-for-production-123456789");
    const protectedRoute = createProtectedRoute(auth, env.AUTH_DB, `${baseURL}/mcp`);
    const response = await protectedRoute(new Request(`${baseURL}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata");
  });
  it("throttles authentication requests when the limiter rejects them", async () => {
    const baseURL = "http://localhost:8787";
    const app = createCandidateApp(env.AUTH_DB, baseURL, "local-test-only-secret-not-for-production-123456789", { limit: async () => ({ success: false }) });
    const response = await app(new Request(`${baseURL}/api/auth/oauth2/register`, { method: "POST" }));
    expect(response.status).toBe(429);
  });
});
