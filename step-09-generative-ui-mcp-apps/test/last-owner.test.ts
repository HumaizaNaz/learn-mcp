import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import migration from "../migrations/0002_protect_last_owner.sql?raw";

describe("last owner migration", () => {
  it("protects the last owner across multiple roles and allows organization deletion", async () => {
    const db = env.AUTH_DB;
    await db.batch([
      db.prepare('CREATE TABLE organization (id TEXT PRIMARY KEY)'),
      db.prepare('CREATE TABLE member (id TEXT PRIMARY KEY, "organizationId" TEXT REFERENCES organization(id) ON DELETE CASCADE, role TEXT NOT NULL)'),
      ...migration.replace(/^--.*$/gm, "").trim().split(/;\s*(?=CREATE TRIGGER|$)/).filter(Boolean).map((sql) => db.prepare(sql)),
      db.prepare("INSERT INTO organization VALUES ('a'), ('b')"),
      db.prepare("INSERT INTO member VALUES ('owner-a', 'a', 'member, owner'), ('fake-owner', 'a', 'own er'), ('owner-b', 'b', 'owner')"),
    ]);
    await expect(db.prepare("DELETE FROM member WHERE id='owner-a'").run()).rejects.toThrow();
    await expect(db.prepare("UPDATE member SET role='admin, own er' WHERE id='owner-a'").run()).rejects.toThrow();
    await expect(db.prepare("UPDATE member SET \"organizationId\"='b' WHERE id='owner-a'").run()).rejects.toThrow();
    await db.prepare("INSERT INTO member VALUES ('owner-2', 'a', ?)").bind("admin,\u00a0owner").run();
    await db.prepare("DELETE FROM member WHERE id='owner-a'").run();
    await expect(db.prepare("DELETE FROM member WHERE id='owner-2'").run()).rejects.toThrow();
    await db.prepare("DELETE FROM organization WHERE id='a'").run();
    expect(await db.prepare("SELECT id FROM member WHERE id='owner-2'").first()).toBeNull();
  });
});
