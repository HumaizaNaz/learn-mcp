// LOCAL ONLY: exercises extracted setup functions against a disposable cluster.
// Never imports or invokes the setup entry point, Neon CLI, or --apply.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const pg = require('pg');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'scripts', 'step07-setup.mjs'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert(a >= 0 && b > a); return source.slice(a, b);
}
const tables = ['public.customers','public.categories','public.products','public.orders','public.order_items','public.tenant_registry','public.company_settings','staging.flat_sales'];
const ctx = {
  root, tables, pg, URL, console: { log: () => {} },
  expectedPolicy: "(org_id = NULLIF(current_setting('app.tenant_id'::text, true), ''::text))",
  randomBytes: crypto.randomBytes, createHash: crypto.createHash, createHmac: crypto.createHmac,
  pbkdf2Sync: crypto.pbkdf2Sync, readdirSync: fs.readdirSync, readFileSync: fs.readFileSync, join: path.join,
  // Local Postgres is intentionally plaintext on loopback only; Neon TLS is tested with mocks.
  assertVerifiedTls: () => {},
};
const code = section('function identifier(', 'async function preflight(') +
  section('async function migrate(', 'function assertVerifiedTls(') +
  '\n;({roleDetails,migrate,rlsGate,grant,verifyLogin})';
const setup = vm.runInNewContext(code, ctx);
const adminConfig = { host: '127.0.0.1', port: 55483, user: 'postgres', database: 'postgres', connectionTimeoutMillis: 5000 };
const target = { label: 'shared', role: 'step07_shared_app' };
const fakePassword = 'a'.repeat(43);
let admin, db;
async function main() {
  admin = new pg.Client(adminConfig); await admin.connect();
  const identity = (await admin.query("SELECT inet_server_addr()::text AS addr,current_database() AS db")).rows[0];
  assert(['127.0.0.1', '127.0.0.1/32'].includes(identity.addr) && identity.db === 'postgres');
  const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname='step07_local_test'");
  const owner = await admin.query("SELECT rolcanlogin,rolsuper FROM pg_roles WHERE rolname='neondb_owner'");
  if (!owner.rowCount) await admin.query('CREATE ROLE neondb_owner LOGIN SUPERUSER');
  else assert(owner.rows[0].rolcanlogin && owner.rows[0].rolsuper);
  const compat = await admin.query("SELECT rolcanlogin,rolsuper,rolbypassrls FROM pg_roles WHERE rolname='step06_connector'");
  if (!compat.rowCount) await admin.query('CREATE ROLE step06_connector NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD NULL');
  else assert(!compat.rows[0].rolcanlogin && !compat.rows[0].rolsuper && !compat.rows[0].rolbypassrls);
  if (!existing.rowCount) await admin.query('CREATE DATABASE step07_local_test OWNER neondb_owner');
  const priorApp = await admin.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [target.role]);
  if (priorApp.rowCount) throw new Error('Test app role already exists; refusing to overwrite');
  db = new pg.Client({ ...adminConfig, user: 'neondb_owner', database: 'step07_local_test' }); await db.connect();
  await setup.migrate(db);
  await setup.rlsGate(db);
  const create = await db.query("SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD %L', $1::text, $2::text) AS command", [target.role, fakePassword]);
  await db.query(create.rows[0].command);
  await db.query('ALTER TABLE public.company_settings NO FORCE ROW LEVEL SECURITY');
  await assert.rejects(setup.grant(db, target), /RLS gate failed/);
  const denied = await db.query("SELECT has_table_privilege($1,'public.customers','SELECT') AS allowed", [target.role]);
  assert.equal(denied.rows[0].allowed, false);
  await db.query('ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY');
  await setup.grant(db, target);
  await setup.verifyLogin(target, 'postgresql://neondb_owner@127.0.0.1:55483/step07_local_test', fakePassword);
  const app = new pg.Client({ host: '127.0.0.1', port: 55483, user: target.role, password: fakePassword, database: 'step07_local_test' });
  try {
    await app.connect();
    assert.equal((await app.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n, 0);
    await app.query('BEGIN');
    await app.query("SELECT set_config('app.tenant_id',$1,true)", ['demo-company']);
    assert.equal((await app.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n, 12);
    await app.query('ROLLBACK');
  } finally { await app.end(); }
  await setup.migrate(db); await setup.grant(db, target);
  await setup.verifyLogin(target, 'postgresql://neondb_owner@127.0.0.1:55483/step07_local_test', fakePassword);
  console.log('PASS: local PostgreSQL role creation, numbered migrations, RLS failure gate, transactional grants, app login and rerun');
}
main().catch((e) => { console.error('FAIL: local PostgreSQL test; type:', e?.name || 'unknown', 'code:', e?.code || 'none'); process.exitCode = 1; })
  .finally(async () => { if (db) await db.end().catch(() => {}); if (admin) await admin.end().catch(() => {}); });
