// Disposable branch only: the parent must verify branch metadata before starting.
import pg from 'pg';
const name = 'codex_fault_orders_allow_20261211';
const c = new pg.Client({connectionString:process.env.MCP_TEST_OWNER_URL, connectionTimeoutMillis:15000});
let restoring = false;
async function restore() {
  if (restoring) return; restoring = true;
  try {
    await c.query('DROP POLICY IF EXISTS codex_fault_orders_allow_20261211 ON public.orders');
    const p = await c.query("SELECT count(*)::int AS n FROM pg_policies WHERE schemaname='public' AND tablename='orders' AND policyname=$1", [name]);
    if (p.rows[0].n !== 0) throw Error('policy remains');
    process.send?.('restored');
    await c.end(); process.exit(0);
  } catch { process.send?.('restore-failed'); process.exit(1); }
}
try {
  if (!process.send || process.env.MCP_ISOLATION_APPROVED !== 'verified-disposable-branch') throw Error('launcher required');
  await c.connect();
  const id = await c.query("SELECT current_user AS name, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  if (id.rows[0]?.name !== 'neondb_owner' || !id.rows[0].rolbypassrls) throw Error('owner identity');
  const prior = await c.query("SELECT count(*)::int AS n FROM pg_policies WHERE schemaname='public' AND tablename='orders' AND policyname=$1", [name]);
  if (prior.rows[0].n) throw Error('unexpected policy');
  // IPC disconnect and timeout are independent of the parent's finally handler.
  let planted = false, disconnected = false;
  process.on('disconnect', () => { disconnected = true; if (planted) void restore(); });
  process.on('message', m => { if (m === 'restore') void restore(); });
  setTimeout(() => { void restore(); }, 300000);
  await c.query("SET lock_timeout = '3s'");
  await c.query('CREATE POLICY codex_fault_orders_allow_20261211 ON public.orders AS PERMISSIVE FOR SELECT TO step06_connector USING (true)');
  planted = true;
  if (disconnected || !process.connected) { await restore(); }
  else process.send('planted');
} catch { process.send?.('watchdog-failed'); await c.end().catch(()=>{}); process.exit(1); }

