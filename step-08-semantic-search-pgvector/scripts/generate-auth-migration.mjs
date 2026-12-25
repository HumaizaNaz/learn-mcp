// Generate SQL against an empty in-memory SQLite database, without connecting
// to or changing the production D1 database.
import { DatabaseSync } from "node:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { createAuth } from "../src/auth.ts";

const sqlite = new DatabaseSync(":memory:");
const d1 = {
  prepare(sql) {
    return { bind(...args) { return { async all() {
      const statement = sqlite.prepare(sql);
      const results = statement.all(...args);
      return { results, success: true, meta: { changes: 0 } };
    } }; } };
  },
};
const auth = createAuth(d1, "http://localhost:8787", "schema-generation-only-secret-not-for-production");
const plan = await getMigrations(auth.options);
if (plan.unsafeChanges.length || plan.schemaProblems.length) throw new Error(JSON.stringify({ unsafe: plan.unsafeChanges, problems: plan.schemaProblems }));
const sql = await plan.compileMigrations();
await mkdir("migrations", { recursive: true });
await writeFile("migrations/0001_auth.sql", sql + "\n");
sqlite.close();
console.log("Generated migrations/0001_auth.sql; no production database was changed.");
