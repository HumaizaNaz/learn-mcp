import { requireMcpAuth } from "@better-auth/mcp";
import type { ReturnTypeOfAuth } from "./auth";
import { resolveTenant } from "./tenant";
import { handler } from "./index";
import type { TenantContext } from "./tenant";
import type { TenantRoute } from "./tenant-router";
import { memberOperations } from "./member-operations";

/** This route is not mounted until onboarding and the authorization flow pass end-to-end tests. */
export function createProtectedRoute(auth: ReturnTypeOfAuth, db: D1Database, resource: string, routeTenant?: (tenant: TenantContext) => Promise<TenantRoute | null>) {
  return requireMcpAuth(auth, async (request, claims) => {
    if (typeof claims.sub !== "string" || typeof claims.org_id !== "string") {
      return new Response("Invalid identity claims", { status: 403 });
    }
    // Re-read the current role every request, including after demotion/removal.
    const tenant = await resolveTenant(db, claims.sub, claims.org_id);
    if (!tenant) return new Response("Company membership is required", { status: 403 });
    let route: TenantRoute | null;
    try { route = routeTenant ? await routeTenant(tenant) : null; }
    catch { return new Response("Company database is unavailable", { status: 503 }); }
    if (!route) return new Response("Company database is unavailable", { status: 503 });
    const authorization = request.headers.get("authorization") ?? "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    return handler.fetch(request, { authInfo: {
      token,
      clientId: typeof claims.azp === "string" ? claims.azp : "",
      scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
      resource: new URL(resource),
      extra: { tenant, route, memberOps: memberOperations(auth, db, tenant, claims.sid) },
    } });
  }, { resource });
}
