import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { D1Dialect } from "kysely-d1";
import { resolveTenant } from "./tenant.ts";

export type VerificationSender = (message: { email: string; url: string }) => Promise<void>;

/** Construct from per-request bindings. The route remains disabled until the
 * sign-in UI, tenant-bound token claims, migrations and tests are complete. */
export function createAuth(db: D1Database, baseURL: string, secret: string, verificationSender?: VerificationSender) {
  const resource = `${baseURL}/mcp`;
  return betterAuth({
    baseURL,
    secret,
    database: { dialect: new D1Dialect({ database: db }), type: "sqlite" },
    emailAndPassword: { enabled: true },
    ...(verificationSender ? { emailVerification: {
      sendOnSignUp: true,
      expiresIn: 3600,
      sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
        try { await verificationSender({ email: user.email, url }); }
        catch { throw new Error("Verification delivery failed"); }
      },
    } } : {}),
    disabledPaths: ["/token"],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      organization({ requireEmailVerificationOnInvitation: true }),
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
            // Ask on each new connection, including when a previous session has an active company.
            return true;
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
