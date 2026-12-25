// REVIEW ONLY: do not execute against Neon until explicitly approved.
// Default mode is offline dry-run. --apply uses only the two fixed targets.
import { spawnSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkServerIdentity } from "node:tls";
import pg from "pg";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const targets = [
  { label: "shared", project: "steep-river-76312352", branch: "br-spring-silence-aqx4vcdc", role: "step07_shared_app" },
  { label: "enterprise", project: "misty-hill-47296504", branch: "br-old-mouse-blk5kqn6", role: "step07_enterprise_app" },
];
const tables = ["public.customers", "public.categories", "public.products", "public.orders", "public.order_items", "public.tenant_registry", "public.company_settings", "staging.flat_sales"];
const expectedPolicy = "(org_id = NULLIF(current_setting('app.tenant_id'::text, true), ''::text))";
const migrationHashes = {
  "0001_flat_sales.sql": "8ba1f74d606a797fd6c6fb5f1b114e96c3a2d733c4fbc21decf3720fbc248a03",
  "0002_first_normal_form.sql": "c0941d2b9018034506733b12d19242074ffc68de2166fe7996759934b9e5f615",
  "0003_second_normal_form.sql": "ab1b9517c95367c6b7e3aec5c5e878561053faaba1accdc795070ac69e06a83d",
  "0004_third_normal_form.sql": "3edebadef90421357f63b6a88401b5c19aef3eed4f71de9500907204d6b7953f",
  "0005_tenant_rls.sql": "b13a62e08fc8336ec8e45007b10d5bf48e48a6d275e6bcf8d43c6e45b7250e2e",
  "0006_order_creation.sql": "ae9a3fa88297b4394731c1345092d59f4ac10832e6dcd527eca478294d36fa46",
  "0007_staging_rls.sql": "3551fb7f09a12b08662efa94f2a1189167332a5d07691a9d348258ad8425ff5f",
  "0008_tenant_registry_settings.sql": "b46bf2b3ce673d90e2dbac5c9c640790ccb21bd5c085f7ce7edd35f523334d19",
};
function checkMigrationFiles() {
  const dir = join(root, "db", "migrations");
  const names = readdirSync(dir).filter((n) => /^\d{4}_[a-z0-9_]+\.sql$/.test(n)).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(migrationHashes))) throw new Error("Unexpected migration set");
  for (const name of names) if (createHash("sha256").update(readFileSync(join(dir, name))).digest("hex") !== migrationHashes[name]) throw new Error(`Migration checksum mismatch: ${name}`);
}
const allowedArgs = new Set(["--apply", "--disable-step06-login"]);
const args = process.argv.slice(2);
if (args.some((arg) => !allowedArgs.has(arg)) || new Set(args).size !== args.length || (args.includes("--disable-step06-login") && !args.includes("--apply"))) {
  console.error("Invalid arguments. Allowed: --apply [--disable-step06-login].");
  process.exit(1);
}
if (!args.includes("--apply")) {
  console.log("DRY RUN (offline): no credentials read, network connections, files or database changes.");
  for (const t of targets) console.log(`${t.label}: ${t.project} / ${t.branch} / neondb; preflight, compatibility role if needed, migrations, RLS gate, app role, transactional grants and login verification.`);
  console.log("Optional --disable-step06-login requires --apply and successful verification of both targets.");
  console.log("Before any tenancy tests, verify two distinct real organization IDs and reject demo-company.");
  process.exit(0);
}
if (process.platform !== "win32") throw new Error("Apply requires Windows DPAPI.");

// CLI arguments here are fixed allowlisted literals, never credentials.
function neon(target, operation) {
  const commands = {
    branch: `neon branches list --project-id ${target.project} --output json --no-analytics`,
    compute: `neon postgres computes list --project-id ${target.project} --branch ${target.branch} --output json --no-analytics`,
    connection: `neon connection-string ${target.branch} --project-id ${target.project} --database-name neondb --role-name neondb_owner --ssl verify-full --no-analytics`,
  };
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", commands[operation]], { encoding: "utf8", timeout: 60000, windowsHide: true });
  if (result.status !== 0 || result.error) throw new Error(`Neon ${operation} lookup failed for ${target.label}`);
  return result.stdout.trim();
}
function arrayResult(text, key) {
  const obj = JSON.parse(text);
  const list = Array.isArray(obj) ? obj : obj[key];
  if (!Array.isArray(list)) throw new Error("Unexpected Neon response");
  return list;
}
function deriveOwnerConnection(t) {
  if (!targets.some((allowed) => allowed.label === t?.label && allowed.project === t?.project && allowed.branch === t?.branch && allowed.role === t?.role)) throw new Error("Target is not allowed");
  const branches = arrayResult(neon(t, "branch"), "branches");
  const branch = branches.find((b) => b.id === t.branch);
  if (!branch || branch.current_state !== "ready" || (t.label === "shared" && (branch.name !== "step-07" || branch.parent_id !== "br-mute-haze-aqhice2i")) || (t.label === "enterprise" && branch.name !== "main")) throw new Error(`Unexpected branch for ${t.label}`);
  const computes = arrayResult(neon(t, "compute"), "endpoints");
  const writable = computes.filter((e) => e.branch_id === t.branch && e.type === "read_write");
  if (writable.length !== 1 || typeof writable[0].host !== "string") throw new Error(`Cannot verify compute endpoint for ${t.label}`);
  const url = new URL(neon(t, "connection"));
  if (url.hostname !== writable[0].host || decodeURIComponent(url.pathname.slice(1)) !== "neondb" || decodeURIComponent(url.username) !== "neondb_owner" || !url.password || url.searchParams.get("sslmode") !== "verify-full") throw new Error(`Connection target mismatch for ${t.label}`);
  return url;
}
function dpapi(mode, input) {
  const op = mode === "protect" ? "Protect" : "Unprotect";
  const code = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $s=[Console]::In.ReadToEnd().Trim(); $b=[Convert]::FromBase64String($s); $x=[Security.Cryptography.ProtectedData]::${op}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($x))`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", code], { input: Buffer.from(input).toString("base64"), encoding: "utf8", windowsHide: true, timeout: 30000 });
  if (r.status !== 0 || r.error || !r.stdout.trim()) throw new Error("DPAPI operation failed");
  return Buffer.from(r.stdout.trim(), "base64");
}
function passwordFile(t) { return join(root, `.dev.vars.roles.${t.label}.dpapi`); }
function storedPassword(t, roleExists) {
  const path = passwordFile(t);
  if (!existsSync(path)) {
    if (roleExists) throw new Error(`Existing ${t.label} role has no stored password; refusing to reset it`);
    const password = randomBytes(32).toString("base64url");
    const sealed = dpapi("protect", Buffer.from(password, "utf8"));
    try { writeFileSync(path, sealed, { flag: "wx", mode: 0o600 }); }
    catch (e) { if (e.code !== "EEXIST") throw new Error(`Cannot safely store ${t.label} password`); }
  }
  const password = dpapi("unprotect", readFileSync(path)).toString("utf8");
  if (!/^[A-Za-z0-9_-]{43}$/.test(password) || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || new Set(password).size < 12) throw new Error(`Stored ${t.label} password is invalid`);
  return password;
}
function identifier(value) { if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error("Invalid role identifier"); return `"${value}"`; }
async function roleDetails(db, name) {
  const role = (await db.query("SELECT oid,rolcanlogin,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=$1", [name])).rows[0];
  if (!role) return null;
  const outgoing = (await db.query("SELECT count(*)::int AS n FROM pg_auth_members WHERE member=$1", [role.oid])).rows[0].n;
  const incoming = (await db.query("SELECT r.rolname,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE m.roleid=$1", [role.oid])).rows;
  if (role.rolsuper || role.rolbypassrls || role.rolcreaterole || role.rolcreatedb || role.rolreplication || outgoing || incoming.some((m) => m.rolname !== "neondb_owner" || !m.admin_option || m.inherit_option || m.set_option)) throw new Error(`Unsafe membership or role attributes for ${name}`);
  return role;
}
async function preflight(db, t) {
  const me = (await db.query("SELECT current_database() AS db,current_user AS username")).rows[0];
  if (me.db !== "neondb" || me.username !== "neondb_owner") throw new Error(`Unexpected database identity for ${t.label}`);
  const compat = await roleDetails(db, "step06_connector");
  const app = await roleDetails(db, t.role);
  if (t.label === "shared" && (!compat || (!compat.rolcanlogin && !app))) throw new Error("Shared compatibility role is missing or disabled without an app role");
  if (t.label === "enterprise" && compat?.rolcanlogin) throw new Error("Enterprise compatibility role unexpectedly allows login");
  return { compat, app };
}
async function migrate(db) {
  let locked = false;
  try {
    await db.query("SELECT pg_advisory_lock(hashtext($1))", ["stockroom-step05-migrations"]); locked = true;
    await db.query("CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    const files = readdirSync(join(root, "db", "migrations")).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    if (files.length !== 8 || files[7] !== "0008_tenant_registry_settings.sql") throw new Error("Unexpected migration set");
    const hasBaseline = (await db.query("SELECT to_regclass('public.schema_migration_baselines') IS NOT NULL AS present")).rows[0].present;
    for (const name of files) {
      const sql = readFileSync(join(root, "db", "migrations", name), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = await db.query("SELECT checksum FROM public.schema_migrations WHERE name=$1", [name]);
      const baseline = hasBaseline ? await db.query("SELECT checksum FROM public.schema_migration_baselines WHERE name=$1", [name]) : { rowCount: 0, rows: [] };
      if (previous.rowCount && baseline.rowCount) throw new Error(`Conflicting ledger entries: ${name}`);
      const recorded = previous.rows[0] ?? baseline.rows[0];
      if (recorded) { if (recorded.checksum !== checksum) throw new Error(`Migration checksum mismatch: ${name}`); continue; }
      await db.query("BEGIN");
      try { await db.query(sql); await db.query("INSERT INTO public.schema_migrations(name,checksum) VALUES($1,$2)", [name, checksum]); await db.query("COMMIT"); }
      catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; }
      console.log(`Applied ${name}`);
    }
  } finally { if (locked) await db.query("SELECT pg_advisory_unlock(hashtext($1))", ["stockroom-step05-migrations"]); }
}
async function rlsGate(db) {
  for (const target of tables) {
    const row = (await db.query(`SELECT c.relkind,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner) AS owner,
      (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid=c.oid) AS policy_count,
      (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='tenant_isolation' AND p.polpermissive AND p.polcmd='*' AND p.polroles=ARRAY[0::oid] AND pg_get_expr(p.polqual,p.polrelid)=$2 AND pg_get_expr(p.polwithcheck,p.polrelid)=$2) AS matching
      FROM pg_class c WHERE c.oid=to_regclass($1)`, [target, expectedPolicy])).rows[0];
    if (!row || row.relkind !== "r" || !row.relrowsecurity || !row.relforcerowsecurity || row.owner !== "neondb_owner" || row.policy_count !== 1 || row.matching !== 1) throw new Error(`RLS gate failed: ${target}`);
  }
}
async function privilegeGate(db, t) {
  const schemas = (await db.query("SELECT nspname,has_schema_privilege($1,oid,'USAGE') AS usage,has_schema_privilege($1,oid,'CREATE') AS create_priv FROM pg_namespace WHERE nspname IN ('public','staging')", [t.role])).rows;
  if (schemas.length !== 2 || schemas.some((s) => !s.usage || s.create_priv)) throw new Error("Unsafe schema privileges");
  const objects = (await db.query(`SELECT n.nspname||'.'||c.relname AS name,c.relkind,
    has_table_privilege($1,c.oid,'SELECT') AS sel,has_table_privilege($1,c.oid,'INSERT') AS ins,
    has_table_privilege($1,c.oid,'UPDATE') AS upd,has_table_privilege($1,c.oid,'DELETE') AS del,
    has_table_privilege($1,c.oid,'TRUNCATE') AS trunc,has_table_privilege($1,c.oid,'REFERENCES') AS refs,
    has_table_privilege($1,c.oid,'TRIGGER') AS trig,
    has_any_column_privilege($1,c.oid,'SELECT') AS col_sel,has_any_column_privilege($1,c.oid,'INSERT') AS col_ins,
    has_any_column_privilege($1,c.oid,'UPDATE') AS col_upd,has_any_column_privilege($1,c.oid,'REFERENCES') AS col_refs
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','staging') AND c.relkind IN ('r','p','v','m')`, [t.role])).rows;
  for (const o of objects) {
    const expectedSelect = tables.includes(o.name);
    const expectedInsert = ["public.orders", "public.order_items", "public.company_settings"].includes(o.name);
    const expectedUpdate = o.name === "public.company_settings";
    if (o.sel !== expectedSelect || o.ins !== expectedInsert || o.upd !== expectedUpdate || o.del || o.trunc || o.refs || o.trig ||
      (!expectedSelect && o.col_sel) || (!expectedInsert && o.col_ins) || (!expectedUpdate && o.col_upd) || o.col_refs) throw new Error(`Unsafe table privileges: ${o.name}`);
  }
  const sequences = (await db.query(`SELECT n.nspname||'.'||c.relname AS name,
    has_sequence_privilege($1,c.oid,'USAGE') AS usage,has_sequence_privilege($1,c.oid,'SELECT') AS sel,
    has_sequence_privilege($1,c.oid,'UPDATE') AS upd FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','staging') AND c.relkind='S'`, [t.role])).rows;
  if (sequences.some((s) => s.usage !== (s.name === "public.order_id_seq") || s.sel || s.upd)) throw new Error("Unsafe sequence privileges");
  const funcs = (await db.query("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','staging') AND has_function_privilege($1,p.oid,'EXECUTE')", [t.role])).rows[0].n;
  if (funcs) throw new Error("Unsafe function privileges");
}
async function grant(db, t) {
  const role = identifier(t.role);
  await db.query("BEGIN");
  try {
    await rlsGate(db);
    const details = await roleDetails(db, t.role);
    if (!details?.rolcanlogin) throw new Error("App role is not login-enabled");
    await db.query(`GRANT USAGE ON SCHEMA public, staging TO ${role}`);
    await db.query(`GRANT SELECT ON public.customers, public.categories, public.products, public.orders, public.order_items, staging.flat_sales TO ${role}`);
    await db.query(`GRANT INSERT ON public.orders, public.order_items TO ${role}`);
    await db.query(`GRANT USAGE ON SEQUENCE public.order_id_seq TO ${role}`);
    await db.query(`GRANT SELECT ON public.tenant_registry TO ${role}`);
    await db.query(`GRANT SELECT, INSERT, UPDATE ON public.company_settings TO ${role}`);
    await privilegeGate(db, t);
    await db.query("COMMIT");
  } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; }
}
async function verifyLogin(t, ownerUrl, password, checkTables = true) {
  const url = new URL(ownerUrl); url.username = t.role; url.password = password;
  const app = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 15000 });
  try {
    await app.connect();
    assertVerifiedTls(app, url.hostname);
    const role = (await app.query("SELECT current_user AS name,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
    if (role?.name !== t.role || role.rolsuper || role.rolbypassrls) throw new Error("App login verification failed");
    if (checkTables) {
      await app.query("BEGIN READ ONLY");
      for (const table of tables) {
        const [schema, name] = table.split(".");
        await app.query(`SELECT 1 FROM ${identifier(schema)}.${identifier(name)} LIMIT 0`);
      }
      await app.query("ROLLBACK");
    }
  } finally { await app.end().catch(() => {}); }
}
function assertVerifiedTls(db, hostname) {
  const stream = db.connection?.stream;
  if (!stream?.encrypted || !stream.authorized || typeof stream.getPeerCertificate !== "function" || checkServerIdentity(hostname, stream.getPeerCertificate())) throw new Error("Verified TLS is required");
}
async function runTarget(t) {
  console.log(`Checking ${t.label} target`);
  const ownerUrl = deriveOwnerConnection(t);
  const db = new pg.Client({ connectionString: ownerUrl.toString(), connectionTimeoutMillis: 15000 });
  try {
    await db.connect();
    assertVerifiedTls(db, ownerUrl.hostname);
    const before = await preflight(db, t);
    if (t.label === "enterprise" && !before.compat) {
      await db.query("CREATE ROLE step06_connector NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD NULL");
    }
    const compat = await roleDetails(db, "step06_connector");
    if (!compat || (t.label === "enterprise" && compat.rolcanlogin)) throw new Error("Compatibility role check failed");
    if (t.label === "enterprise") {
      const passwordNull = await db.query("SELECT rolpassword IS NULL AS passwordless FROM pg_authid WHERE oid=$1", [compat.oid]);
      if (!passwordNull.rows[0]?.passwordless) throw new Error("Compatibility role passwordlessness is not verified");
    }
    await migrate(db);
    await rlsGate(db);
    const password = storedPassword(t, Boolean(before.app));
    if (!before.app) {
      const formatted = await db.query("SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD %L', $1::text, $2::text) AS command", [t.role, password]);
      await db.query(formatted.rows[0].command);
    }
    const app = await roleDetails(db, t.role);
    if (!app?.rolcanlogin) throw new Error("App role check failed");
    // A stored password must authenticate as this exact role before grants.
    await verifyLogin(t, ownerUrl, password, false);
    await grant(db, t);
    await verifyLogin(t, ownerUrl, password);
    console.log(`${t.label}: migrations, RLS gate, grants and app login verified`);
    return { t, ownerUrl };
  } finally { await db.end().catch(() => {}); }
}
let stage = "local preflight";
try {
  checkMigrationFiles();
  const verified = [];
  for (const t of targets) { stage = t.label === "shared" ? "shared setup" : "enterprise setup"; verified.push(await runTarget(t)); }
  if (args.includes("--disable-step06-login")) {
    stage = "compatibility login update";
    const shared = verified.find((v) => v.t.label === "shared");
    const url = deriveOwnerConnection(shared.t);
    const db = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 15000 });
    try {
      await db.connect(); assertVerifiedTls(db, url.hostname); await rlsGate(db);
      const role = await roleDetails(db, "step06_connector");
      if (!role) throw new Error("Compatibility role missing");
      if (role.rolcanlogin) await db.query("ALTER ROLE step06_connector NOLOGIN");
      const after = await roleDetails(db, "step06_connector");
      if (!after || after.rolcanlogin) throw new Error("Could not verify disabled compatibility login");
      console.log("Shared step06_connector login disabled");
    } finally { await db.end().catch(() => {}); }
  }
  console.log("No tenancy tests were run. Confirm both real organization IDs are distinct and not demo-company before those tests.");
} catch (error) {
  // Never include error text, which may contain passwords, verifiers or URLs.
  const code = typeof error?.code === "string" && /^[A-Z0-9]{5}$/.test(error.code) ? ` (code ${error.code})` : "";
  console.error(`STOP: ${stage} failed${code}.`);
  process.exitCode = 1;
}
