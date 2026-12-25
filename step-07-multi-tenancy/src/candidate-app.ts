import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { createAuth, type VerificationSender } from "./auth";
import { createProtectedRoute } from "./protected-route";
import { chooseCompanyPage, consentPage, invitationsPage, signInPage } from "./pages";
import type { TenantContext } from "./tenant";
import type { TenantRoute } from "./tenant-router";

/** Candidate only: index.ts intentionally does not expose these routes yet. */
export function createCandidateApp(db: D1Database, baseURL: string, secret: string, rateLimiter?: { limit(options: { key: string }): Promise<{ success: boolean }> }, routeTenant?: (tenant: TenantContext) => Promise<TenantRoute | null>, verificationSender?: VerificationSender) {
  const auth = createAuth(db, baseURL, secret, verificationSender);
  const protectedRoute = createProtectedRoute(auth, db, `${baseURL}/mcp`, routeTenant);
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.origin !== baseURL) return new Response("Unexpected origin", { status: 400 });
    if (request.method === "POST" && url.pathname.startsWith("/api/auth/") && rateLimiter) {
      const clientIp = request.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await rateLimiter.limit({ key: clientIp });
      if (!success) return new Response("Too many requests. Try again later.", { status: 429, headers: { "retry-after": "60" } });
    }
    if (url.pathname === "/mcp") return protectedRoute(request);
    if (url.pathname === "/invitations") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      return new Response(invitationsPage(Boolean(verificationSender)), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" } });
    }
    if (["/sign-in", "/choose-company", "/consent"].includes(url.pathname)) {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      const signed = new Set(["sig", "ba_param", ...url.searchParams.getAll("ba_param")]);
      const query = new URLSearchParams([...url.searchParams].filter(([key]) => signed.has(key))).toString();
      if (!await verifyOAuthQueryParams(query, (await auth.$context).secret)) return new Response("Invalid authorization request", { status: 400 });
      if (url.pathname === "/consent") {
        const clientId = url.searchParams.get("client_id");
        if (!clientId) return new Response("Missing client", { status: 400 });
        try { await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: request.headers }); }
        catch { return new Response("Sign in required or client unavailable", { status: 401 }); }
      }
      const html = url.pathname === "/sign-in" ? signInPage() : url.pathname === "/choose-company" ? chooseCompanyPage() : consentPage();
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" } });
    }
    if (url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/.well-known/")) return auth.handler(request);
    return new Response("Not found", { status: 404 });
  };
}
