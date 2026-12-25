// Disposable branch only. Plant a transaction-local wrong-tenant context, not DDL.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
const project = 'steep-river-76312352', branch = 'br-gentle-thunder-aqktfnat';
const A = 'rls-test-company-a', B = 'rls-test-company-b';
const url = process.env.RLS_TEST_CONNECTOR_URL;
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const neon = args => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', 'neon ' + args.join(' ')], {encoding:'utf8', stdio:['ignore','pipe','pipe']}));
let client, transaction = false, stage = 'preflight';
try {
  assert(process.env.RLS_FAULT_TEST_ACK === 'disposable-rollback-only' && url, 'Missing authorization or connector');
  const info = neon(['branches','get',branch,'--project-id',project,'--output','json']);
  assert(info.id === branch && info.project_id === project && info.name === 'step-06-rls-test' && info.current_state === 'ready' && info.init_source === 'parent-schema', 'Branch mismatch');
  const computes = neon(['postgres','computes','list','--branch',branch,'--project-id',project,'--output','json']);
  const matches = computes.filter(c => c.branch_id === branch && c.project_id === project && c.type === 'read_write' && !c.disabled);
  assert(matches.length === 1 && new URL(url).hostname.toLowerCase() === matches[0].hosts?.read_write_host?.toLowerCase(), 'Endpoint mismatch');
  client = new pg.Client({connectionString:url, connectionTimeoutMillis:15000, statement_timeout:15000});
  await client.connect();
  const identity = await client.query("SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  assert(identity.rows[0]?.name === 'step06_connector' && !identity.rows[0].rolsuper && !identity.rows[0].rolbypassrls, 'Unsafe identity');
  const rls = await client.query("SELECT relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='public.orders'::regclass");
  assert(rls.rows[0]?.relrowsecurity && rls.rows[0].relforcerowsecurity && rls.rows[0].owner !== 'step06_connector', 'Unsafe table');
  const rows = async () => (await client.query('SELECT org_id, count(*)::int AS n FROM public.orders GROUP BY org_id ORDER BY org_id')).rows;
  const expectOnly = (value, org) => value.length === 1 && value[0].org_id === org && value[0].n > 0;
  assert((await rows()).length === 0, 'Missing tenant context must see no rows');
  await client.query('BEGIN READ ONLY'); transaction = true;
  await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
  stage = 'baseline company A';
  await client.query("SELECT set_config('app.tenant_id',$1,true)",[A]);
  const baseline = await rows();
  assert(expectOnly(baseline,A), 'Company A baseline failed');
  console.log('PASS: restricted connector sees only company A under A context.');
  stage = 'planted wrong tenant context';
  await client.query("SELECT set_config('app.tenant_id',$1,true)",[B]);
  const fault = await rows();
  assert(expectOnly(fault,B), 'Fault did not expose exactly company B');
  assert(!expectOnly(fault,A), 'Company A isolation assertion failed to detect fault');
  console.log('PASS: company A assertion detects planted wrong-tenant context.');
  stage = 'rollback';
  await client.query('ROLLBACK'); transaction = false;
  assert((await rows()).length === 0, 'Tenant context survived rollback');
  await client.query('BEGIN READ ONLY'); transaction = true;
  await client.query("SELECT set_config('app.tenant_id',$1,true)",[A]);
  const restored = await rows();
  assert(expectOnly(restored,A) && restored[0].n === baseline[0].n, 'Post-rollback baseline failed');
  await client.query('ROLLBACK'); transaction = false;
  assert((await rows()).length === 0, 'Context survived second rollback');
  const after = await client.query("SELECT relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='public.orders'::regclass");
  assert(after.rows[0]?.relrowsecurity && after.rows[0].relforcerowsecurity && after.rows[0].owner === rls.rows[0].owner, 'RLS state changed');
  console.log('PASS: rollback reset context; baseline and RLS flags restored.');
} catch (e) {
  console.error(`STOP: ${stage}; test failed or inconclusive.`); process.exitCode = 1;
} finally {
  if (transaction) await client?.query('ROLLBACK').catch(() => { console.error('STOP: rollback not confirmed.'); process.exitCode=1; });
  await client?.end().catch(() => { process.exitCode=1; });
}
