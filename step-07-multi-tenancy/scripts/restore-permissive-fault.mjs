import pg from 'pg';
const c=new pg.Client({connectionString:process.env.MCP_TEST_OWNER_URL});
try {await c.connect(); const r=await c.query("SELECT current_user AS name,rolbypassrls FROM pg_roles WHERE rolname=current_user"); if(r.rows[0]?.name!=='neondb_owner'||!r.rows[0].rolbypassrls)throw Error('identity'); await c.query('DROP POLICY IF EXISTS codex_fault_orders_allow_20261211 ON public.orders'); console.log('Temporary test policy removed.');} finally {await c.end()}
