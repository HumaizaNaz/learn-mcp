import pg from 'pg';
const orgId = process.argv[2];
if (!process.env.DATABASE_URL || !orgId || process.argv.length !== 3) throw new Error('Set DATABASE_URL and provide the company ID.');
const endpoint = new URL(process.env.DATABASE_URL);
if (endpoint.hostname !== 'ep-weathered-morning-aqr5d5oe.c-8.us-east-1.aws.neon.tech' || decodeURIComponent(endpoint.username) !== 'neondb_owner') throw new Error('Unexpected Step 06 owner endpoint.');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const result = await client.query(`SELECT
    (SELECT count(*) FROM public.customers WHERE org_id=$1) AS customers,
    (SELECT count(*) FROM public.products WHERE org_id=$1) AS products,
    (SELECT count(*) FROM public.orders WHERE org_id=$1) AS orders,
    (SELECT count(*) FROM public.order_items WHERE org_id=$1) AS order_items`, [orgId]);
  console.table(result.rows);
  await client.query('ROLLBACK');
} finally { await client.end(); }
