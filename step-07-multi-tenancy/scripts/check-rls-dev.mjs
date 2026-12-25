import pg from "pg";
if (!process.env.CONNECTOR_DATABASE_URL) throw new Error("Set CONNECTOR_DATABASE_URL to the dev connector connection.");
const client = new pg.Client({ connectionString: process.env.CONNECTOR_DATABASE_URL });
const count = async () => Number((await client.query("SELECT count(*) AS n FROM public.orders")).rows[0].n);
try {
  await client.connect();
  const identity = await client.query("SELECT current_user AS role");
  if (identity.rows[0].role !== "step06_connector") throw new Error("Expected the limited connector role.");
  if (await count() !== 0) throw new Error("Rows visible without company context.");
  for (const table of ["public.customers", "public.categories", "public.products", "public.orders", "public.order_items", "staging.flat_sales"]) {
    const result = await client.query(`SELECT count(*) AS n FROM ${table}`);
    if (Number(result.rows[0].n) !== 0) throw new Error(`${table} exposes rows without company context.`);
  }
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-company"]);
  const demo = await count();
  if (demo !== 12) throw new Error(`Expected 12 demo orders, got ${demo}.`);
  await client.query("COMMIT");
  if (await count() !== 0) throw new Error("Company context survived transaction.");
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ["nonexistent-test-company"]);
  if (await count() !== 0) throw new Error("Unexpected rows for another company.");
  await client.query("ROLLBACK");
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ["nonexistent-test-company"]);
  let rejected = false;
  try {
    await client.query("INSERT INTO public.orders (org_id, order_id, customer_id, order_date) VALUES ($1, $2, $3, CURRENT_DATE)", ["demo-company", 99999999, 1]);
  } catch (error) {
    if (error.code !== "42501") throw error;
    rejected = true;
  }
  await client.query("ROLLBACK");
  if (!rejected) throw new Error("Cross-company insert was not rejected by RLS.");
  console.log("Passed: six tables fail closed, 12 demo orders, transaction reset, other-company isolation, and rejected cross-company insert.");
} finally { await client.end(); }
