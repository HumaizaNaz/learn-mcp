import pg from "pg";
if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to the dev branch.");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  const role = await client.query("SELECT rolname, rolsuper, rolbypassrls, rolinherit FROM pg_roles WHERE rolname = $1", ["step06_connector"]);
  const members = await client.query("SELECT parent.rolname AS inherited_role FROM pg_auth_members m JOIN pg_roles child ON child.oid = m.member JOIN pg_roles parent ON parent.oid = m.roleid WHERE child.rolname = $1", ["step06_connector"]);
  const tables = await client.query("SELECT n.nspname AS schema, c.relname AS table_name, has_table_privilege($1, c.oid, 'SELECT') AS can_read, has_table_privilege($1, c.oid, 'INSERT') AS can_insert, has_table_privilege($1, c.oid, 'UPDATE') AS can_update, has_table_privilege($1, c.oid, 'DELETE') AS can_delete, has_table_privilege($1, c.oid, 'TRUNCATE') AS can_truncate FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('r', 'p', 'v', 'm') ORDER BY 1, 2", ["step06_connector"]);
  console.log("Role:"); console.table(role.rows);
  console.log("Direct role memberships:"); console.table(members.rows);
  console.log("Effective table privileges:"); console.table(tables.rows);
} finally { await client.end(); }
