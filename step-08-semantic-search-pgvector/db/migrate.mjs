import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "migrations");
const args = process.argv.slice(2);
const all = args.length === 1 && args[0] === "--all";
if (args.length && !all) throw new Error("Usage: node db/migrate.mjs [--all]");

const targets = [{ label: "shared", variable: "DATABASE_URL" }];
if (all) targets.push({ label: "enterprise", variable: "ENTERPRISE_DATABASE_URL" });

// Advisory locking needs a direct connection. Validate every target before migrating.
const connections = targets.map(({ label, variable }) => {
  let url;
  try { url = new URL(process.env[variable]); }
  catch { throw new Error(`Set ${variable} to the direct ${label} database owner connection.`); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.hostname.includes("-pooler") || url.pathname.length < 2) {
    throw new Error(`${variable} must name a direct PostgreSQL connection and database.`);
  }
  return { label, url };
});
if (all && new Set(connections.map(({ url }) => `${url.hostname}:${url.port || 5432}${decodeURIComponent(url.pathname)}`)).size !== connections.length) {
  throw new Error("Shared and enterprise must point to different databases.");
}

async function migrate(client) {
  let locked = false;
  try {
    await client.connect();
    await client.query("SELECT pg_advisory_lock(hashtext($1))", ["stockroom-step05-migrations"]);
    locked = true;
    await client.query("CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    const files = (await readdir(migrationsDir)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    const baselineExists = (await client.query("SELECT to_regclass('public.schema_migration_baselines') IS NOT NULL AS present")).rows[0].present;
    for (const name of files) {
      const sql = await readFile(join(migrationsDir, name), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = await client.query("SELECT checksum FROM public.schema_migrations WHERE name = $1", [name]);
      const baseline = baselineExists ? await client.query("SELECT checksum FROM public.schema_migration_baselines WHERE name = $1", [name]) : { rowCount: 0, rows: [] };
      if (previous.rowCount && baseline.rowCount) throw new Error(`Migration ${name} has conflicting execution and baseline records`);
      if (baseline.rowCount) {
        if (baseline.rows[0].checksum !== checksum) throw new Error(`Baselined migration ${name} has changed`);
        console.log(`Baselined (not executed here): ${name}`);
        continue;
      }
      if (previous.rowCount) {
        if (previous.rows[0].checksum !== checksum) throw new Error(`Previously applied migration ${name} has changed`);
        console.log(`Already applied: ${name}`);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
        await client.query("COMMIT");
        console.log(`Applied: ${name}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    try {
      if (locked) await client.query("SELECT pg_advisory_unlock(hashtext($1))", ["stockroom-step05-migrations"]);
    } finally {
      await client.end();
    }
  }
}

for (const { label, url } of connections) {
  console.log(`Migrating ${label} database`);
  await migrate(new pg.Client({ connectionString: url.toString() }));
}
