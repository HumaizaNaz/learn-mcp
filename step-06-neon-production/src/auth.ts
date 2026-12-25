import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { D1Dialect } from "kysely-d1";
import { resolveTenant } from "./tenant.ts";

/** Construct from per-request bindings. The route remains disabled until the
 * sign-in UI, tenant-bound token claims, migrations and tests are complete. */
export function createAuth(db: D1Database, baseURL: string, secret: string) {
  const resource = `${baseURL}/mcp`;
  return betterAuth({
    baseURL,
    secret,
    database: { dialect: new D1Dialect({ database: db }), type: "sqlite" },
    emailAndPassword: { enabled: true },
    disabledPaths: ["/token"],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      organization(),
      mcp({
        resource,
        loginPage: "/sign-in",
        consentPage: "/consent",
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        refreshTokenReuseInterval: 0,
        postLogin: {
          page: "/choose-company",
          shouldRedirect: async ({ session, user, isContinuation }) => {
            const orgId = session.activeOrganizationId;
            if (typeof orgId !== "string" || !(await resolveTenant(db, user.id, orgId))) return true;
            if (isContinuation) return false;
            const count = await db.prepare('SELECT count(*) AS count FROM member WHERE "userId" = ?').bind(user.id).first<{ count: number }>();
            return (count?.count ?? 0) > 1;
          },
          consentReferenceId: async ({ session, user }) => {
            const orgId = session.activeOrganizationId;
            if (typeof orgId !== "string" || !(await resolveTenant(db, user.id, orgId))) throw new Error("A current company membership is required");
            return orgId;
          },
        },
        customAccessTokenClaims: async ({ user, referenceId }) => {
          if (!user || !referenceId || !(await resolveTenant(db, user.id, referenceId))) throw new Error("A current company membership is required");
          return { org_id: referenceId };
        },
      }),
    ],
  });
}

export type ReturnTypeOfAuth = ReturnType<typeof createAuth>;
