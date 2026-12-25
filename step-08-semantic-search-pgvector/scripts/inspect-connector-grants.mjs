import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL before checking grants.");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  const result = await client.query(
    "SELECT table_schema, table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = $1 ORDER BY table_schema, table_name, privilege_type",
    ["step06_connector"],
  );
  console.table(result.rows);
} finally {
  await client.end();
}
