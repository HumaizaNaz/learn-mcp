import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getMigrations } from "better-auth/db/migration";
import { createAuth } from "../src/auth";

describe("Better Auth D1 setup", () => {
  it("migrates the local database and creates a user", async () => {
    const auth = createAuth(env.AUTH_DB, "http://localhost:8787", "local-test-only-secret-not-for-production-123456789");
    const migrations = await getMigrations(auth.options);
    expect(migrations.unsafeChanges).toEqual([]);
    expect(migrations.schemaProblems).toEqual([]);
    await migrations.runMigrations();
    const result = await auth.api.signUpEmail({ body: { name: "Test User", email: "tester@example.test", password: "testing-password-123" } });
    expect(result.user.email).toBe("tester@example.test");
    const saved = await env.AUTH_DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(result.user.id).first<{ email: string }>();
    expect(saved?.email).toBe("tester@example.test");
  });
});
