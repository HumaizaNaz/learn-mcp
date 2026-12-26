-- REVIEW DRAFT ONLY. Do not run until the orchestration, credential storage,
-- target checks and this SQL have all been approved. Each block is intended
-- to execute only against the explicitly verified Step 07 target.
--
-- Before this script: create the app role without role memberships and run
-- the unchanged numbered migrations. The enterprise compatibility role
-- step06_connector must already exist as passwordless NOLOGIN before 0006.
-- The app role must have NO BYPASSRLS and must not own any protected table.
-- Replace :app_role using an identifier-safe parameter mechanism, never text
-- concatenation. Do not pass passwords or connection strings in CLI arguments.

BEGIN;

-- Fail closed if any expected table is missing, lacks FORCE RLS, has an
-- unexpected owner or policy, or if an additional policy could widen access.
DO $gate$
DECLARE
  target text;
  rel regclass;
  expected_expression constant text :=
    '(org_id = NULLIF(current_setting(''app.tenant_id''::text, true), ''''::text))';
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.customers', 'public.categories', 'public.products',
    'public.orders', 'public.order_items', 'public.tenant_registry',
    'public.company_settings', 'staging.flat_sales'
  ] LOOP
    rel := to_regclass(target);
    IF rel IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = rel AND c.relkind IN ('r', 'p')
        AND c.relrowsecurity AND c.relforcerowsecurity
        AND pg_get_userbyid(c.relowner) = 'neondb_owner'
    ) THEN
      RAISE EXCEPTION 'Missing or unsafe protected table: %', target;
    END IF;
    IF (SELECT count(*) FROM pg_policy WHERE polrelid = rel) <> 1 OR NOT EXISTS (
      SELECT 1 FROM pg_policy p
      WHERE p.polrelid = rel AND p.polname = 'tenant_isolation'
        AND p.polpermissive AND p.polcmd = '*'
        AND p.polroles = ARRAY[0::oid]
        AND pg_get_expr(p.polqual, p.polrelid) = expected_expression
        AND pg_get_expr(p.polwithcheck, p.polrelid) = expected_expression
    ) THEN
      RAISE EXCEPTION 'Unexpected tenant policy on %', target;
    END IF;
  END LOOP;
END
$gate$;

-- App-role grants are intentionally NOT executable in this review draft.
-- The orchestrator must use identifier-safe SQL and run them in this same
-- transaction only after the gate and role/membership checks succeed:
-- GRANT USAGE ON SCHEMA public, staging TO :app_role;
-- GRANT SELECT ON public.customers, public.categories, public.products,
--   public.orders, public.order_items, staging.flat_sales TO :app_role;
-- GRANT INSERT ON public.orders, public.order_items TO :app_role;
-- GRANT USAGE ON SEQUENCE public.order_id_seq TO :app_role;
-- GRANT SELECT ON public.tenant_registry TO :app_role;
-- GRANT SELECT, INSERT, UPDATE ON public.company_settings TO :app_role;

ROLLBACK;
