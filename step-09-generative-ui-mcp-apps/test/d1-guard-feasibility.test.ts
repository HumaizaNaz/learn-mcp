import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

// Isolated local experiment: these are not the application's auth tables or a migration.
describe("D1 authorization guard feasibility", () => {
  it("does not associate a shared guard row with the request executing a write", async () => {
    const db = env.AUTH_DB;
    await db.batch([
      db.prepare("CREATE TABLE feasibility_session (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, live INTEGER NOT NULL)"),
      db.prepare("CREATE TABLE feasibility_member (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL)"),
      db.prepare("CREATE TABLE feasibility_guard (sid TEXT NOT NULL, actor TEXT NOT NULL, org_id TEXT NOT NULL, target TEXT NOT NULL)"),
      db.prepare(`CREATE TRIGGER feasibility_delete BEFORE DELETE ON feasibility_member BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM feasibility_guard g
          JOIN feasibility_session s ON s.id = g.sid AND s.user_id = g.actor AND s.live = 1
          JOIN feasibility_member a ON a.user_id = g.actor AND a.org_id = g.org_id AND a.role = 'admin'
          WHERE g.org_id = OLD.org_id AND g.target = OLD.id
        ) THEN RAISE(ABORT, 'guard rejected') END;
      END`),
      db.prepare("INSERT INTO feasibility_session VALUES ('session-a', 'admin-a', 1)"),
      db.prepare("INSERT INTO feasibility_member VALUES ('admin', 'company-a', 'admin-a', 'admin'), ('target', 'company-a', 'member-a', 'member')"),
      db.prepare("INSERT INTO feasibility_guard VALUES ('session-a', 'admin-a', 'company-a', 'target')"),
    ]);
    // A separate SQL request has no actor or operation identity for the trigger to compare.
    await db.prepare("DELETE FROM feasibility_member WHERE id = ?").bind("target").run();
    expect(await db.prepare("SELECT id FROM feasibility_member WHERE id = ?").bind("target").first()).toBeNull();
  });
});
