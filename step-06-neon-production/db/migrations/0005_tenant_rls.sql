-- Every accessible tenant table must fail closed when the transaction has
-- no verified company context. The connector role receives separate grants.
DO $$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.customers'::regclass, 'public.categories'::regclass,
    'public.products'::regclass, 'public.orders'::regclass,
    'public.order_items'::regclass, 'staging.flat_sales'::regclass
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s USING (org_id = NULLIF(current_setting(''app.tenant_id'', true), '''')) WITH CHECK (org_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      target
    );
    EXECUTE format('REVOKE TRUNCATE ON TABLE %s FROM PUBLIC', target);
  END LOOP;
END $$;
