import pg from "pg";
if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to step-06-dev before running this audit.");
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
const show = async (label, sql, params = []) => { const result = await c.query(sql, params); console.log(`\n${label}`); console.table(result.rows); };
try {
  await c.connect();
  await c.query("BEGIN READ ONLY");
  await show("Connector role", "SELECT rolname, rolsuper, rolbypassrls, rolinherit, rolcanlogin FROM pg_roles WHERE rolname = $1", ["step06_connector"]);
  await show("Role memberships (including indirect)", `WITH RECURSIVE inherited AS (SELECT m.roleid FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=$1 UNION SELECT m.roleid FROM pg_auth_members m JOIN inherited i ON m.member=i.roleid) SELECT r.rolname, r.rolsuper, r.rolbypassrls, pg_has_role($1, r.oid, 'SET') AS can_set FROM inherited i JOIN pg_roles r ON r.oid=i.roleid ORDER BY r.rolname`, ["step06_connector"]);
  await show("Tables, ownership, RLS and effective privileges", `SELECT n.nspname AS schema, cl.relname AS name, cl.relkind AS kind, pg_get_userbyid(cl.relowner) AS owner, cl.relrowsecurity AS rls, cl.relforcerowsecurity AS forced, has_table_privilege($1, cl.oid, 'SELECT') AS can_read, has_table_privilege($1, cl.oid, 'INSERT') AS can_insert, has_table_privilege($1, cl.oid, 'UPDATE') AS can_update, has_table_privilege($1, cl.oid, 'DELETE') AS can_delete, has_table_privilege($1, cl.oid, 'TRUNCATE') AS can_truncate FROM pg_class cl JOIN pg_namespace n ON n.oid=cl.relnamespace WHERE n.nspname IN ('public','staging') AND cl.relkind IN ('r','p','v','m') ORDER BY 1,2`, ["step06_connector"]);
  await show("Policies", "SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check FROM pg_policies WHERE schemaname IN ('public','staging') ORDER BY schemaname, tablename, policyname");
  await show("Schema permissions", "SELECT nspname AS schema, has_schema_privilege($1, oid, 'USAGE') AS can_use, has_schema_privilege($1, oid, 'CREATE') AS can_create FROM pg_namespace WHERE nspname IN ('public','staging') ORDER BY 1", ["step06_connector"]);
  await show("Sequence permissions", "SELECT n.nspname AS schema, c.relname AS name, has_sequence_privilege($1, c.oid, 'USAGE') AS can_use, has_sequence_privilege($1, c.oid, 'SELECT') AS can_read, has_sequence_privilege($1, c.oid, 'UPDATE') AS can_update FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','staging') AND c.relkind='S' ORDER BY 1,2", ["step06_connector"]);
  await show("Accessible functions", "SELECT n.nspname AS schema, p.proname AS name, pg_get_function_identity_arguments(p.oid) AS arguments, p.prosecdef AS security_definer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','staging') AND has_function_privilege($1,p.oid,'EXECUTE') ORDER BY 1,2,3", ["step06_connector"]);
  await show("Default privileges", "SELECT pg_get_userbyid(d.defaclrole) AS owner, n.nspname AS schema, d.defaclobjtype AS object_type, d.defaclacl::text AS acl FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace WHERE n.nspname IN ('public','staging') OR d.defaclnamespace=0 ORDER BY 1,2,3");
  await c.query("ROLLBACK");
} finally { await c.end(); }
