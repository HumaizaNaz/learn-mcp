// REVIEW ONLY. Run only against the verified disposable schema-only test branch.
// One transaction contains the fault; no fixture or DDL change is committed.
import { execFileSync } from 'node:child_process';
import pg from 'pg';

const project = 'steep-river-76312352';
const branch = 'br-gentle-thunder-aqktfnat';
const url = process.env.RLS_TEST_OWNER_URL;
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const metadata = (args) => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', 'neon ' + args.join(' ')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
let stage = "initial checks";
let client;
let inTransaction = false;
try {
  assert(process.env.RLS_FAULT_TEST_ACK === 'disposable-rollback-only', 'Explicit disposable-test acknowledgement is required');
  assert(url, 'Owner connection is missing');
  stage = 'branch metadata';
  const info = metadata(['branches', 'get', branch, '--project-id', project, '--output', 'json']);
  assert(info.id === branch && info.project_id === project && info.name === 'step-06-rls-test' && info.current_state === 'ready' && info.init_source === 'parent-schema', 'Branch identity mismatch');
  stage = 'compute metadata';
  const computes = metadata(['postgres', 'computes', 'list', '--branch', branch, '--project-id', project, '--output', 'json']);
  const matches = computes.filter(c => c.branch_id === branch && c.project_id === project && c.type === 'read_write' && !c.disabled);
  assert(matches.length === 1 && new URL(url).hostname.toLowerCase() === matches[0].hosts?.read_write_host?.toLowerCase(), 'Direct endpoint mismatch');
  stage = 'database connection';
  client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15000, statement_timeout: 15000 });
  await client.connect();
  stage = 'role and fixture preflight';
  const identity = await client.query("SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  assert(identity.rows[0]?.name === 'neondb_owner' && identity.rows[0].rolbypassrls, 'Owner identity mismatch');
  const role = await client.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='step06_connector'");
  assert(role.rowCount === 1 && !role.rows[0].rolsuper && !role.rows[0].rolbypassrls, 'Connector role unsafe');
  const config = await client.query("SELECT c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) AS owner FROM pg_class c WHERE c.oid='public.orders'::regclass");
  assert(config.rows[0]?.relrowsecurity && config.rows[0].relforcerowsecurity && config.rows[0].owner !== 'step06_connector', 'Orders RLS configuration unsafe');
  const fixtures = await client.query("SELECT org_id, count(*)::int AS n FROM public.orders WHERE org_id = ANY($1::text[]) GROUP BY org_id", [['rls-test-company-a', 'rls-test-company-b']]);
  assert(fixtures.rowCount === 2 && fixtures.rows.every(r => r.n > 0), 'Required two-company fixtures missing');
  stage = 'baseline and role switch';
  await client.query('BEGIN');
  inTransaction = true;
  await client.query("SET LOCAL lock_timeout = '3s'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
  // PostgreSQL independently checks that this owner is permitted to assume the role.
  stage = 'assume restricted connector role';
  await client.query('SET LOCAL ROLE step06_connector');
  let actual = await client.query('SELECT current_user AS name');
  assert(actual.rows[0].name === 'step06_connector', 'Role switch failed');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ['rls-test-company-a']);
  const check = async () => {
    const result = await client.query('SELECT org_id, count(*)::int AS n FROM public.orders GROUP BY org_id ORDER BY org_id');
    return result.rows;
  };
  stage = 'baseline isolation assertion';
  const baseline = await check();
  assert(baseline.length === 1 && baseline[0].org_id === 'rls-test-company-a' && baseline[0].n === fixtures.rows.find(r => r.org_id === 'rls-test-company-a').n, 'Baseline isolation failed');
  console.log('PASS: baseline connector isolation detects only company A.');
  await client.query('RESET ROLE');
  // Transactional DDL: this lock and change disappear on ROLLBACK or disconnect.
  stage = 'plant and detect fault';
  await client.query('ALTER TABLE public.orders DISABLE ROW LEVEL SECURITY');
  await client.query('SET LOCAL ROLE step06_connector');
  const fault = await check();
  assert(fault.some(r => r.org_id === 'rls-test-company-b' && r.n === fixtures.rows.find(x => x.org_id === 'rls-test-company-b').n), 'Planted fault did not expose company B; detection inconclusive');
  assert(!(fault.length === 1 && fault[0].org_id === 'rls-test-company-a' && fault[0].n === baseline[0].n), 'Baseline assertion unexpectedly passed under fault');
  console.log('PASS: the same isolation assertion detects the planted RLS fault.');
  await client.query('ROLLBACK');
  inTransaction = false;
  stage = 'rollback verification';
  const restored = await client.query("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid='public.orders'::regclass");
  assert(restored.rows[0]?.relrowsecurity && restored.rows[0]?.relforcerowsecurity, 'RLS restoration verification failed');
  stage = 'baseline and role switch';
  await client.query('BEGIN');
  inTransaction = true;
  await client.query('SET LOCAL ROLE step06_connector');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ['rls-test-company-a']);
  const after = await check();
  assert(after.length === 1 && after[0].org_id === 'rls-test-company-a' && after[0].n === baseline[0].n, 'Post-rollback connector isolation failed');
  await client.query('ROLLBACK');
  inTransaction = false;
  console.log('PASS: RLS flags and connector isolation restored after rollback.');
} catch (error) {
  // Never print driver errors: they can include credentials or other sensitive data.
  console.error(`STOP: fault test failed or was inconclusive at ${stage}; inspect branch state before reuse.`);
  process.exitCode = 1;
} finally {
  if (inTransaction) await client?.query('ROLLBACK').catch(() => { console.error('STOP: rollback could not be confirmed; inspect branch before reuse.'); process.exitCode = 1; });
  await client?.end().catch(() => { process.exitCode = 1; });
}



