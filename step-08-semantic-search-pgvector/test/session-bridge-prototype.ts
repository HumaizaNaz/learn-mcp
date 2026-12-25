// Local feasibility prototype only. Call exclusively with claims already verified by requireMcpAuth.
import { serializeSignedCookie } from "better-call";
import type { ReturnTypeOfAuth } from "../src/auth";
import { resolveTenant } from "../src/tenant";

type Claims = { sub?: unknown; org_id?: unknown; sid?: unknown };
async function prototypeHeaders(auth: ReturnTypeOfAuth, db: D1Database, claims: Claims) {
  if (typeof claims.sub !== "string" || typeof claims.org_id !== "string" || typeof claims.sid !== "string") throw new Error("Invalid verified identity");
  const tenant = await resolveTenant(db, claims.sub, claims.org_id);
  if (tenant?.role !== "admin") throw new Error("Current admin membership required");
  const context = await auth.$context;
  const session = await context.adapter.findOne<{ id: string; userId: string; token: string; expiresAt: Date }>({
    model: "session", where: [{ field: "id", value: claims.sid }],
  });
  if (!session || session.userId !== claims.sub || !Number.isFinite(new Date(session.expiresAt).getTime()) || new Date(session.expiresAt).getTime() <= Date.now()) throw new Error("Session unavailable");
  const cookie = await serializeSignedCookie(context.authCookies.sessionToken.name, session.token, context.secret, {});
  // Plugin receives only the internally created cookie; no client-provided cookie is trusted.
  return new Headers({ cookie });
}

export async function prototypeInvite(auth: ReturnTypeOfAuth, db: D1Database, claims: Claims, email: string) {
  const headers = await prototypeHeaders(auth, db, claims);
  const result = await auth.api.createInvitation({
    headers,
    body: { organizationId: claims.org_id as string, email, role: "member" },
  });
  return { status: result.status };
}

export async function prototypeRemove(auth: ReturnTypeOfAuth, db: D1Database, claims: Claims, email: string) {
  const headers = await prototypeHeaders(auth, db, claims);
  await auth.api.removeMember({ headers, body: { organizationId: claims.org_id as string, memberIdOrEmail: email } });
}
