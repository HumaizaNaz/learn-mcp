import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getMigrations } from "better-auth/db/migration";
import { SignJWT } from "jose";
import { createAuth, type VerificationSender } from "../src/auth";
import { createCandidateApp } from "../src/candidate-app";

const base = "http://localhost:8787";
const secret = "local-test-only-secret-not-for-production-123456789";

describe("local email verification", () => {
  beforeAll(async () => {
    await (await getMigrations(createAuth(env.AUTH_DB, base, secret).options)).runMigrations();
  });
  it("sends only to the fake sender and verifies the recipient before acceptance", async () => {
    const messages: { email: string; url: string }[] = [];
    const fake: VerificationSender = async (message) => { messages.push(message); };
    const app = createCandidateApp(env.AUTH_DB, base, secret, undefined, undefined, fake);
    const send = (path: string, init: RequestInit = {}) => app(new Request(`${base}${path}`, init));
    const post = (path: string, body: unknown, cookie = "") => send(path, { method: "POST", headers: { "content-type": "application/json", origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    const signup = async (email: string) => {
      const response = await post("/api/auth/sign-up/email", { name: "Local test", email, password: "local-test-password", callbackURL: "/invitations" });
      expect(response.status).toBe(200);
      return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    };
    const ownerCookie = await signup("owner-verification@example.test");
    const companyResponse = await post("/api/auth/organization/create", { name: "Local company", slug: "local-verify-company" }, ownerCookie);
    expect(companyResponse.ok).toBe(true);
    const company = await companyResponse.json() as { id: string };
    const inviteeCookie = await signup("invitee-verification@example.test");
    const otherCookie = await signup("other-verification@example.test");
    const invitationResponse = await post("/api/auth/organization/invite-member", { organizationId: company.id, email: "invitee-verification@example.test", role: "member" }, ownerCookie);
    expect(invitationResponse.ok).toBe(true);
    const invitation = await invitationResponse.json() as { id: string };
    expect((await send("/api/auth/organization/list-user-invitations", { headers: { cookie: inviteeCookie } })).status).toBe(403);
    expect((await post("/api/auth/organization/accept-invitation", { invitationId: invitation.id }, inviteeCookie)).status).toBe(403);
    expect((await post("/api/auth/organization/accept-invitation", { invitationId: invitation.id }, otherCookie)).status).toBe(403);
    const sent = messages.filter((message) => message.email === "invitee-verification@example.test");
    expect(sent).toHaveLength(1);
    expect(new URL(sent[0].url).origin).toBe(base);
    const bad = await send("/api/auth/verify-email?token=invalid");
    expect(bad.status).toBe(401);
    const expired = await new SignJWT({ email: "invitee-verification@example.test" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(1).setExpirationTime(2).sign(new TextEncoder().encode(secret));
    expect((await send(`/api/auth/verify-email?token=${expired}`)).status).toBe(401);
    const verificationUrl = new URL(sent[0].url);
    expect((await send(verificationUrl.pathname + verificationUrl.search)).status).toBe(302);
    expect((await send("/api/auth/organization/list-user-invitations", { headers: { cookie: inviteeCookie } })).status).toBe(200);
    expect((await post("/api/auth/organization/accept-invitation", { invitationId: invitation.id }, inviteeCookie)).status).toBe(200);
    expect((await post("/api/auth/send-verification-email", { email: "other-verification@example.test", callbackURL: "/invitations" }, otherCookie)).status).toBe(200);
    expect(messages.filter((message) => message.email === "other-verification@example.test")).toHaveLength(2);
    const existing = await post("/api/auth/send-verification-email", { email: "other-verification@example.test", callbackURL: "/invitations" });
    const unknown = await post("/api/auth/send-verification-email", { email: "unknown-verification@example.test", callbackURL: "/invitations" });
    expect(existing.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await existing.json()).toEqual(await unknown.json());
    const beforeUntrusted = messages.length;
    const untrusted = await post("/api/auth/send-verification-email", { email: "other-verification@example.test", callbackURL: "https://untrusted.example/" }, otherCookie);
    expect(untrusted.status).toBe(403);
    expect(messages).toHaveLength(beforeUntrusted);
    const limited = createCandidateApp(env.AUTH_DB, base, secret, { limit: async () => ({ success: false }) }, undefined, fake);
    const blocked = await limited(new Request(`${base}/api/auth/send-verification-email`, { method: "POST", headers: { "content-type": "application/json" }, body: '{}' }));
    expect(blocked.status).toBe(429);
  }, 30000);
});
