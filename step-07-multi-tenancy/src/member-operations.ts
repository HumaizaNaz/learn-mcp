import { serializeSignedCookie } from "better-call";
import type { ReturnTypeOfAuth } from "./auth";
import { resolveTenant, type TenantContext } from "./tenant";

export function memberOperations(auth: ReturnTypeOfAuth, db: D1Database, tenant: TenantContext, sid: unknown) {
  async function headers(): Promise<Headers> {
    if (typeof sid !== "string" || !sid) throw new Error("Session required");
    if ((await resolveTenant(db, tenant.userId, tenant.orgId))?.role !== "admin") throw new Error("Admin membership required");
    const ctx = await auth.$context;
    const session = await ctx.adapter.findOne<{ userId: string; token: string; expiresAt: Date }>({ model: "session", where: [{ field: "id", value: sid }] });
    if (!session || session.userId !== tenant.userId || !Number.isFinite(new Date(session.expiresAt).getTime()) || new Date(session.expiresAt).getTime() <= Date.now()) throw new Error("Session unavailable");
    const cookie = await serializeSignedCookie(ctx.authCookies.sessionToken.name, session.token, ctx.secret, {});
    return new Headers({ cookie });
  }
  return {
    async invite(email: string) {
      const sessionHeaders = await headers();
      const invitation = await auth.api.createInvitation({ headers: sessionHeaders, body: { organizationId: tenant.orgId, email, role: "member" } });
      return { status: invitation.status };
    },
    async remove(email: string) {
      const sessionHeaders = await headers();
      await auth.api.removeMember({ headers: sessionHeaders, body: { organizationId: tenant.orgId, memberIdOrEmail: email } });
      return { removed: true };
    },
  };
}
export type MemberOperations = ReturnType<typeof memberOperations>;
