import pg from "pg";

const orgId = process.argv[2];
if (!process.env.DATABASE_URL || !orgId || orgId === "demo-company" || orgId.length > 128 || orgId.includes(":")) {
  throw new Error("Set a direct DATABASE_URL and supply the target company ID as the only argument. Choose a company other than demo-company.");
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query("BEGIN");
  // Refuse to merge demo data into an organization that already has any rows.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`stockroom-seed:${orgId}`]);
  const existing = await client.query(`SELECT EXISTS (SELECT 1 FROM customers WHERE org_id = $1 UNION ALL SELECT 1 FROM categories WHERE org_id = $1 UNION ALL SELECT 1 FROM products WHERE org_id = $1 UNION ALL SELECT 1 FROM orders WHERE org_id = $1 UNION ALL SELECT 1 FROM order_items WHERE org_id = $1 UNION ALL SELECT 1 FROM staging.flat_sales WHERE org_id = $1) AS present`, [orgId]);
  if (existing.rows[0].present) throw new Error("Target company already has sales data; no seed was applied.");
  const source = await client.query("SELECT COUNT(*)::integer AS count FROM customers WHERE org_id = 'demo-company'");
  if (!source.rows[0].count) throw new Error("Demo seed is missing; apply migrations first.");
  const statements = [
    `INSERT INTO customers (org_id, customer_id, name, email, city) SELECT $1, customer_id, name, email, city FROM customers WHERE org_id = 'demo-company'`,
    `INSERT INTO categories (org_id, name) SELECT $1, name FROM categories WHERE org_id = 'demo-company'`,
    `INSERT INTO products (org_id, product_id, category_id, name, catalog_price) SELECT $1, p.product_id, target.category_id, p.name, p.catalog_price FROM products p JOIN categories source ON source.org_id = p.org_id AND source.category_id = p.category_id JOIN categories target ON target.org_id = $1 AND target.name = source.name WHERE p.org_id = 'demo-company'`,
    `INSERT INTO orders (org_id, order_id, customer_id, order_date) SELECT $1, order_id, customer_id, order_date FROM orders WHERE org_id = 'demo-company'`,
    `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) SELECT $1, order_id, line_no, product_id, quantity, unit_price FROM order_items WHERE org_id = 'demo-company'`,
    `INSERT INTO staging.flat_sales (org_id, order_id, order_date, customer_id, customer_name, customer_email, customer_city, product_ids, product_names, categories, quantities, unit_prices) SELECT $1, order_id, order_date, customer_id, customer_name, customer_email, customer_city, product_ids, product_names, categories, quantities, unit_prices FROM staging.flat_sales WHERE org_id = 'demo-company'`,
  ];
  for (const statement of statements) await client.query(statement, [orgId]);
  await client.query("COMMIT");
  console.log("Fictional demo data copied to the selected company.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
