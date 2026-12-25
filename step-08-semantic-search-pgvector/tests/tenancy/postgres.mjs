// Disposable, loopback-only PostgreSQL integration checks. No Neon or remote resources.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createServer } from "node:net";
import pg from "pg";

const root = mkdtempSync(join(tmpdir(), "step07-tenancy-"));
const data = join(root, "data");
const logfile = join(root, "postgres.log");
const config = { host: "127.0.0.1", user: "postgres", connectionTimeoutMillis: 5000 };
let started = false;
const clients = [];
function run(program, args) {
  const result = spawnSync(program, args, { windowsHide: true, stdio: "ignore", timeout: 60000 });
  if (result.error || result.status !== 0) throw new Error(`Local ${program} failed; PostgreSQL server tools must be installed and on PATH.`);
}
async function connect(database, user = "postgres") {
  const client = new pg.Client({ ...config, database, user });
  await client.connect(); clients.push(client); return client;
}
async function localPort() {
  const server = createServer();
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  await new Promise((ok, fail) => server.close((error) => error ? fail(error) : ok()));
  return port;
}
async function withTenant(client, org, work) {
  await client.query("BEGIN");
  try { await client.query("SELECT set_config('app.tenant_id',$1,true)", [org]); return await work(); }
  finally { await client.query("ROLLBACK"); }
}
try {
  config.port = await localPort();
  run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "--no-instructions"]);
  // On an uncertain startup result, try stopping the cluster before any cleanup.
  started = true;
  run("pg_ctl", ["-D", data, "-l", logfile, "-o", `-F -p ${config.port} -h 127.0.0.1`, "-w", "start"]);
  const admin = await connect("postgres");
  const server = await admin.query("SELECT inet_server_addr()::text AS host");
  assert.match(server.rows[0].host, /^127\.0\.0\.1(?:\/32)?$/);
  await admin.query("CREATE ROLE step06_connector NOLOGIN NOSUPERUSER NOBYPASSRLS");
  await admin.query("CREATE ROLE local_tenant_app LOGIN NOSUPERUSER NOBYPASSRLS");
  for (const name of ["tenancy_shared", "tenancy_enterprise"]) await admin.query(`CREATE DATABASE ${name}`);
  const migrations = readdirSync("db/migrations").filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
  for (const name of ["tenancy_shared", "tenancy_enterprise"]) {
    const owner = await connect(name);
    const hasVector = (await owner.query("SELECT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') AS ok")).rows[0].ok;
    for (const file of migrations) {
      if (file === "0009_pgvector_policies.sql" && !hasVector) {
        console.log(`NOTE: skipping ${file} on local ${name} (pgvector extension not installed locally; verified on Neon).`);
        continue;
      }
      await owner.query("BEGIN");
      try { await owner.query(readFileSync(join("db/migrations", file), "utf8")); await owner.query("COMMIT"); }
      catch (error) { await owner.query("ROLLBACK"); throw error; }
    }
    await owner.query("GRANT USAGE ON SCHEMA public, staging TO local_tenant_app");
    await owner.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, staging TO local_tenant_app");
    await owner.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, staging TO local_tenant_app");
    const org = name === "tenancy_shared" ? "shared-company" : "enterprise-company";
    const id = name === "tenancy_shared" ? 101 : 202;
    await owner.query("INSERT INTO customers(org_id,customer_id,name,email,city) VALUES($1,$2,$3,$4,'Test City')", [org, id, org, `${org}@example.test`]);
    await owner.query("INSERT INTO orders(org_id,order_id,customer_id,order_date) VALUES($1,$2,$2,DATE '2025-01-01')", [org, id]);
    if (name === "tenancy_shared") {
      await owner.query("INSERT INTO customers(org_id,customer_id,name,email,city) VALUES('other-shared',303,'other','other@example.test','Test City')");
      await owner.query("INSERT INTO orders(org_id,order_id,customer_id,order_date) VALUES('other-shared',303,303,DATE '2025-01-01')");
      await owner.query("INSERT INTO tenant_registry(org_id,tier,binding_name) VALUES('shared-company','shared','HYPERDRIVE'),('enterprise-company','enterprise','HYPERDRIVE_ENTERPRISE')");
    }
  }
  const shared = await connect("tenancy_shared", "local_tenant_app");
  const enterprise = await connect("tenancy_enterprise", "local_tenant_app");
  const role = await shared.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  assert.deepEqual(role.rows[0], { rolsuper: false, rolbypassrls: false });
  for (const [client, org, ownId, foreignId] of [[shared,"shared-company",101,303], [enterprise,"enterprise-company",202,101]]) {
    assert.equal((await client.query("SELECT count(*)::int n FROM orders")).rows[0].n, 0);
    await withTenant(client, org, async () => {
      // Deliberately omit WHERE to prove PostgreSQL RLS is doing the filtering.
      assert.deepEqual((await client.query("SELECT order_id FROM orders ORDER BY order_id")).rows.map((r) => r.order_id), [ownId]);
      assert.equal((await client.query("SELECT count(*)::int n FROM orders WHERE order_id=$1", [foreignId])).rows[0].n, 0);
      await assert.rejects(client.query("INSERT INTO company_settings(org_id,currency,fiscal_year_start,sales_threshold) VALUES($1,'USD',1,0)", [org === "shared-company" ? "other-shared" : "shared-company"]));
    });
  }
  for (const [org, tier, binding] of [["shared-company","shared","HYPERDRIVE"], ["enterprise-company","enterprise","HYPERDRIVE_ENTERPRISE"]]) {
    await withTenant(shared, org, async () => assert.deepEqual((await shared.query("SELECT tier,binding_name FROM tenant_registry")).rows, [{ tier, binding_name: binding }]));
  }
  const { forTenant } = await import("../../src/tenant-db.ts");
  for (const [database, org, order] of [["tenancy_shared", "shared-company", 101], ["tenancy_enterprise", "enterprise-company", 202]]) {
    const url = `postgresql://local_tenant_app@127.0.0.1:${config.port}/${database}`;
    const rows = await forTenant(url, { orgId: org, userId: "local-user", role: "member" }, async (client) => (await client.query("SELECT order_id FROM orders")).rows);
    assert.deepEqual(rows.map((row) => row.order_id), [order]);
  }
  console.log("PASS: two local PostgreSQL databases, numbered migrations, routing registry and RLS isolation");
} catch (error) {
  console.error(`FAIL: local tenancy PostgreSQL checks (${error?.code || error?.name || "error"})`);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(clients.map((client) => client.end()));
  let stopped = !started;
  if (started) { try { run("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]); stopped = true; } catch { process.exitCode = 1; } }
  if (stopped && resolve(root).startsWith(resolve(tmpdir()) + sep) && root.split(/[\\/]/).at(-1).startsWith("step07-tenancy-")) rmSync(root, { recursive: true, force: true });
}
