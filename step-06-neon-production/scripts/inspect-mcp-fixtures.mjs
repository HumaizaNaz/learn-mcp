import pg from 'pg';
if (!process.env.MCP_TEST_OWNER_URL || process.env.MCP_ISOLATION_APPROVED !== 'verified-disposable-branch') throw new Error('Use the guarded test launcher.');
const c = new pg.Client({ connectionString: process.env.MCP_TEST_OWNER_URL });
try {
  await c.connect();
  await c.query('BEGIN READ ONLY');
  const role = await c.query('SELECT current_user AS name, rolbypassrls FROM pg_roles WHERE rolname=current_user');
  if (role.rows[0]?.name !== 'neondb_owner' || !role.rows[0]?.rolbypassrls) throw new Error('Unexpected audit role.');
  const markers = await c.query("SELECT org_id, name, customer_id FROM public.customers WHERE name IN ('MCP-A','MCP-B') ORDER BY name, org_id");
  console.log('Existing fixture markers:'); console.table(markers.rows);
  for (const org of [...new Set(markers.rows.map(row => row.org_id))]) {
    const counts = await c.query(`SELECT $1::text AS org_id,
      (SELECT count(*) FROM public.customers WHERE org_id=$1) AS customers,
      (SELECT count(*) FROM public.categories WHERE org_id=$1) AS categories,
      (SELECT count(*) FROM public.products WHERE org_id=$1) AS products,
      (SELECT count(*) FROM public.orders WHERE org_id=$1) AS orders,
      (SELECT count(*) FROM public.order_items WHERE org_id=$1) AS order_items,
      (SELECT count(*) FROM staging.flat_sales WHERE org_id=$1) AS flat_sales`, [org]);
    console.table(counts.rows);
  }
  await c.query('ROLLBACK');
} finally { await c.end(); }
