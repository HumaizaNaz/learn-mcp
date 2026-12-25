// REVIEW ONLY: running this script commits fictional fixtures to the disposable branch.
// Obtain explicit approval before execution. Never print connection strings.
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";

const project = "steep-river-76312352";
const branch = "br-gentle-thunder-aqktfnat";
const branchName = "step-06-rls-test";
const ownerUrl = process.env.RLS_TEST_OWNER_URL;
const connectorUrl = process.env.RLS_TEST_CONNECTOR_URL;
const tables = ["public.customers", "public.categories", "public.products", "public.orders", "public.order_items", "staging.flat_sales"];
const companies = [
  { org: "rls-test-company-a", marker: "A-ONLY", price: "10.00", qty: 2 },
  { org: "rls-test-company-b", marker: "B-ONLY", price: "70.00", qty: 3 },
];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const neon = (command) => JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
const endpoint = (url) => new URL(url).hostname.toLowerCase().replace("-pooler.", ".");
const setTenant = (client, org) => client.query("SELECT set_config('app.tenant_id', $1, true)", [org]);
const sqlState = (error) => /^[0-9A-Z]{5}$/.test(error?.code ?? "") ? error.code : "unknown";
let owner;
let connector;
let fixturesCommitted = false;
let fixtureCommitUncertain = false;

async function rollbackTransaction(client, action) {
  await client.query("BEGIN");
  try { return await action(); }
  finally { await client.query("ROLLBACK"); }
}

try {
  assert(ownerUrl && connectorUrl, "Missing private test connection settings.");
  // The CLI returns metadata only; credentials are never requested or printed.
  const info = neon(`neon branches get ${branch} --project-id ${project} --output json`);
  assert(info.id === branch && info.project_id === project && info.name === branchName && info.current_state === "ready" && info.init_source === "parent-schema", "Branch metadata does not identify the approved schema-only branch.");
  const computes = neon(`neon postgres computes list --branch ${branch} --project-id ${project} --output json`);
  const matches = computes.filter((c) => c.branch_id === branch && c.project_id === project && c.type === "read_write" && !c.disabled);
  assert(matches.length === 1 && matches[0].hosts?.read_write_host, "Compute metadata is missing or ambiguous.");
  const host = matches[0].hosts.read_write_host.toLowerCase();
  assert(endpoint(ownerUrl) === host && endpoint(connectorUrl) === host, "Connection endpoints do not match the approved branch.");
  console.log("PASS: approved branch and both connection endpoints verified.");

  owner = new pg.Client({ connectionString: ownerUrl });
  connector = new pg.Client({ connectionString: connectorUrl });
  await owner.connect();
  await connector.connect();
  const ownerRole = (await owner.query("SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
  const connectorRole = (await connector.query("SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert(ownerRole?.name === "neondb_owner" && ownerRole.rolbypassrls, "Owner cannot reliably inspect all rows.");
  assert(connectorRole?.name === "step06_connector" && !connectorRole.rolsuper && !connectorRole.rolbypassrls, "Unsafe connector identity or flags.");
  const memberships = await owner.query("WITH RECURSIVE m AS (SELECT roleid FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='step06_connector') UNION SELECT x.roleid FROM pg_auth_members x JOIN m ON x.member=m.roleid) SELECT roleid FROM m");
  assert(memberships.rowCount === 0, "Connector has role memberships requiring review.");
  const protectedTables = await owner.query("SELECT n.nspname || '.' || c.relname AS name, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname,c.relname) IN (('public','customers'),('public','categories'),('public','products'),('public','orders'),('public','order_items'),('staging','flat_sales'))");
  assert(protectedTables.rowCount === 6 && protectedTables.rows.every((r) => r.rls && r.forced && r.owner !== "step06_connector"), "Protected table flags or ownership are unsafe.");
  const policies = await owner.query("SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE (schemaname,tablename) IN (('public','customers'),('public','categories'),('public','products'),('public','orders'),('public','order_items'),('staging','flat_sales'))");
  const expectedPolicy = "(org_id = NULLIF(current_setting('app.tenant_id'::text, true), ''::text))";
  assert(policies.rowCount === 6 && policies.rows.every((p) => p.policyname === "tenant_isolation" && p.permissive === "PERMISSIVE" && p.roles === "{public}" && p.cmd === "ALL" && p.qual === expectedPolicy && p.with_check === expectedPolicy), "Unexpected RLS policy configuration.");
  const privileges = await owner.query("SELECT n.nspname || '.' || c.relname AS name,has_table_privilege('step06_connector',c.oid,'SELECT') AS sel,has_table_privilege('step06_connector',c.oid,'INSERT') AS ins,has_table_privilege('step06_connector',c.oid,'UPDATE') AS upd,has_table_privilege('step06_connector',c.oid,'DELETE') AS del,has_table_privilege('step06_connector',c.oid,'TRUNCATE') AS trunc FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','staging') AND c.relkind IN ('r','p','v','m')");
  for (const p of privileges.rows) {
    assert(p.sel === tables.includes(p.name) && p.ins === ["public.orders", "public.order_items"].includes(p.name) && !p.upd && !p.del && !p.trunc, `Unexpected connector privilege on ${p.name}.`);
  }
  for (const table of tables) assert(Number((await owner.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n) === 0, `${table} is not empty.`);
  console.log("PASS: role, table permissions, RLS policies, and empty fixtures preflight.");

  await owner.query("BEGIN");
  try {
    for (const company of companies) {
      await setTenant(owner, company.org);
      await owner.query("INSERT INTO public.customers(org_id,customer_id,name,email,city) VALUES($1,1,$2,$3,'Fictionville')", [company.org, company.marker, `${company.org}@example.test`]);
      const cat = await owner.query("INSERT INTO public.categories(org_id,name) VALUES($1,$2) RETURNING category_id", [company.org, company.marker]);
      company.category = cat.rows[0].category_id;
      await owner.query("INSERT INTO public.products(org_id,product_id,category_id,name,catalog_price) VALUES($1,1,$2,$3,$4)", [company.org, company.category, company.marker, company.price]);
      await owner.query("INSERT INTO public.orders(org_id,order_id,customer_id,order_date) VALUES($1,1,1,DATE '2025-01-01')", [company.org]);
      await owner.query("INSERT INTO public.order_items(org_id,order_id,line_no,product_id,quantity,unit_price) VALUES($1,1,1,1,$2,$3)", [company.org, company.qty, company.price]);
      await owner.query("INSERT INTO staging.flat_sales(org_id,order_id,order_date,customer_id,customer_name,customer_email,customer_city,product_ids,product_names,categories,quantities,unit_prices) VALUES($1,1,DATE '2025-01-01',1,$2,$3,'Fictionville','1',$2,$2,$4,$5)", [company.org, company.marker, `${company.org}@example.test`, String(company.qty), company.price]);
    }
    fixtureCommitUncertain = true;
    await owner.query("COMMIT");
    fixturesCommitted = true;
    fixtureCommitUncertain = false;
  } catch (error) { await owner.query("ROLLBACK").catch(() => {}); throw error; }
  console.log("PASS: both fictional companies committed atomically to the disposable branch.");

  const projections = {
    "public.customers": "org_id,customer_id,name,email,city",
    "public.categories": "org_id,category_id,name",
    "public.products": "org_id,product_id,category_id,name,catalog_price::text AS catalog_price",
    "public.orders": "org_id,order_id,customer_id,order_date::text AS order_date",
    "public.order_items": "org_id,order_id,line_no,product_id,quantity,unit_price::text AS unit_price",
    "staging.flat_sales": "org_id,order_id,order_date::text AS order_date,customer_id,customer_name,customer_email,customer_city,product_ids,product_names,categories,quantities,unit_prices",
  };
  const expected = (c, table) => ({
    "public.customers": { org_id:c.org,customer_id:1,name:c.marker,email:`${c.org}@example.test`,city:"Fictionville" },
    "public.categories": { org_id:c.org,category_id:c.category,name:c.marker },
    "public.products": { org_id:c.org,product_id:1,category_id:c.category,name:c.marker,catalog_price:c.price },
    "public.orders": { org_id:c.org,order_id:1,customer_id:1,order_date:"2025-01-01" },
    "public.order_items": { org_id:c.org,order_id:1,line_no:1,product_id:1,quantity:c.qty,unit_price:c.price },
    "staging.flat_sales": { org_id:c.org,order_id:1,order_date:"2025-01-01",customer_id:1,customer_name:c.marker,customer_email:`${c.org}@example.test`,customer_city:"Fictionville",product_ids:"1",product_names:c.marker,categories:c.marker,quantities:String(c.qty),unit_prices:c.price },
  })[table];
  async function checkVisible(company) {
    for (const table of tables) {
      // Deliberately no application org_id filter: RLS alone determines visibility.
      const rows = (await connector.query(`SELECT ${projections[table]} FROM ${table}`)).rows;
      assert(isDeepStrictEqual(rows, company ? [expected(company, table)] : []), `Unexpected visible rows in ${table}.`);
    }
  }
  await checkVisible(null);
  for (const company of companies) {
    await connector.query("BEGIN"); await setTenant(connector, company.org); await checkVisible(company); await connector.query("COMMIT");
    await checkVisible(null);
    console.log(`PASS: ${company.marker} exact unfiltered visibility and commit reset.`);
  }
  await rollbackTransaction(connector, async () => { await setTenant(connector, "rls-test-invalid"); await checkVisible(null); });
  await rollbackTransaction(connector, async () => { await setTenant(connector, companies[0].org); await checkVisible(companies[0]); });
  await checkVisible(null);
  await rollbackTransaction(connector, async () => { await setTenant(connector, companies[1].org); await checkVisible(companies[1]); });
  await checkVisible(null);
  console.log("PASS: missing/invalid context, rollback reset, and connection reuse.");

  const A = companies[0].org, B = companies[1].org;
  await rollbackTransaction(connector, async () => {
    await setTenant(connector, A);
    await connector.query("INSERT INTO public.orders(org_id,order_id,customer_id,order_date) VALUES($1,900002,1,DATE '2025-01-02')", [A]);
    await connector.query("INSERT INTO public.order_items(org_id,order_id,line_no,product_id,quantity,unit_price) VALUES($1,900002,1,1,1,10)", [A]);
    const result = await connector.query("SELECT order_id FROM public.orders ORDER BY order_id");
    assert(isDeepStrictEqual(result.rows, [{order_id:1},{order_id:900002}]), "Valid insert visibility failed.");
  });
  await rollbackTransaction(connector, async () => { await setTenant(connector, A); await checkVisible(companies[0]); });
  console.log("PASS: valid order and item insert and rollback.");

  for (const [label, sql, params] of [
    ["order", "INSERT INTO public.orders(org_id,order_id,customer_id,order_date) VALUES($1,900003,1,DATE '2025-01-02')", [B]],
    ["item", "INSERT INTO public.order_items(org_id,order_id,line_no,product_id,quantity,unit_price) VALUES($1,1,2,1,1,70)", [B]],
  ]) {
    await rollbackTransaction(connector, async () => {
      await setTenant(connector, A); let error;
      try { await connector.query(sql, params); } catch (e) { error = e; }
      assert(error?.code === "42501" && /row-level security/i.test(error.message), `Cross-company ${label} insert was not rejected by RLS.`);
    });
    console.log(`PASS: cross-company ${label} insert rejected by RLS.`);
  }
  for (const [label, sql] of [["UPDATE", "UPDATE public.orders SET order_date=order_date WHERE false"], ["DELETE", "DELETE FROM public.orders WHERE false"]]) {
    await rollbackTransaction(connector, async () => {
      await setTenant(connector, A); let error;
      try { await connector.query(sql); } catch (e) { error = e; }
      assert(error?.code === "42501", `${label} was not denied by permissions.`);
    });
    console.log(`PASS: ${label} denied by permissions (not an RLS test).`);
  }
  console.log("PASS: two-company RLS database checks complete. Fixtures remain on the disposable branch.");
} catch (error) {
  // Only allowlisted diagnostics are shown: driver errors can contain sensitive data.
  console.error(`STOP: RLS test failed (SQLSTATE ${sqlState(error)}).`);
  console.error(fixturesCommitted || fixtureCommitUncertain ? "Fixture commit completed or may have completed; fixtures may remain on the disposable branch." : "Fixture commit was not reached; no committed fixtures are expected.");
  process.exitCode = 1;
} finally {
  await connector?.end().catch(() => {});
  await owner?.end().catch(() => {});
}
