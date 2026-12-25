import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to the Step 06 development branch.");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, staging FROM step06_connector");
  await client.query("REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public, staging FROM step06_connector");
  await client.query("ALTER DEFAULT PRIVILEGES IN SCHEMA public, staging REVOKE ALL ON TABLES FROM step06_connector");
  await client.query("ALTER DEFAULT PRIVILEGES IN SCHEMA public, staging REVOKE ALL ON SEQUENCES FROM step06_connector");
  await client.query("GRANT USAGE ON SCHEMA public, staging TO step06_connector");
  await client.query("GRANT SELECT ON public.customers, public.categories, public.products, public.orders, public.order_items, staging.flat_sales TO step06_connector");
  await client.query("GRANT INSERT ON public.orders, public.order_items TO step06_connector");
  // Preserve order ID allocation after migration 0006, without granting other sequences.
  await client.query("DO $$ BEGIN IF to_regclass('public.order_id_seq') IS NOT NULL THEN GRANT USAGE ON SEQUENCE public.order_id_seq TO step06_connector; END IF; END $$");
  await client.query("COMMIT");
  console.log("Connector grants restricted. Verify effective permissions and role membership before use.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
