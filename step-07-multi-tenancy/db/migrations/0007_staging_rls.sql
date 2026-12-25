-- Guarded defense in depth for intermediate staging tables; no access grants.
SET LOCAL lock_timeout = '5s';
LOCK TABLE staging.sales_1nf, staging.orders_2nf, staging.products_2nf, staging.order_items_2nf IN ACCESS EXCLUSIVE MODE;
DO $migration$
DECLARE target regclass; connector oid; privilege_name text;
BEGIN
  SELECT oid INTO connector FROM pg_roles WHERE rolname='step06_connector' AND NOT rolsuper AND NOT rolbypassrls;
  IF connector IS NULL THEN RAISE EXCEPTION 'Connector missing or unsafe'; END IF;
  IF EXISTS (WITH RECURSIVE memberships AS (SELECT roleid FROM pg_auth_members WHERE member=connector UNION SELECT m.roleid FROM pg_auth_members m JOIN memberships x ON m.member=x.roleid) SELECT 1 FROM memberships) THEN
    RAISE EXCEPTION 'Connector memberships require review';
  END IF;
  FOREACH target IN ARRAY ARRAY['staging.sales_1nf'::regclass,'staging.orders_2nf'::regclass,'staging.products_2nf'::regclass,'staging.order_items_2nf'::regclass] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.oid=target AND c.relkind='r' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND a.attname='org_id' AND a.atttypid='text'::regtype AND a.attnotnull AND a.attnum>0 AND NOT a.attisdropped) THEN
      RAISE EXCEPTION 'Unexpected table, tenant column, or owner: %', target;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=target) THEN RAISE EXCEPTION 'Existing policy requires review: %', target; END IF;
    FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
      IF has_table_privilege(connector,target::oid,privilege_name) OR has_table_privilege('public'::name,target::oid,privilege_name) THEN RAISE EXCEPTION 'Unexpected table privilege % on %',privilege_name,target; END IF;
    END LOOP;
    FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','REFERENCES'] LOOP
      IF has_any_column_privilege(connector,target::oid,privilege_name) OR has_any_column_privilege('public'::name,target::oid,privilege_name) THEN RAISE EXCEPTION 'Unexpected column privilege % on %',privilege_name,target; END IF;
    END LOOP;
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',target);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',target);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s AS PERMISSIVE FOR ALL TO PUBLIC USING (org_id = NULLIF(current_setting(''app.tenant_id'', true), '''')) WITH CHECK (org_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',target);
  END LOOP;
END
$migration$;
