-- Apply to both databases. Registry entries are provisioned by an operator in the shared database.
CREATE TABLE public.tenant_registry (
  org_id text PRIMARY KEY,
  tier text NOT NULL CHECK (tier IN ('shared', 'enterprise')),
  binding_name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  CHECK ((tier = 'shared' AND binding_name = 'HYPERDRIVE') OR
         (tier = 'enterprise' AND binding_name = 'HYPERDRIVE_ENTERPRISE'))
);
CREATE TABLE public.company_settings (
  org_id text PRIMARY KEY,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start integer NOT NULL CHECK (fiscal_year_start BETWEEN 1 AND 12),
  sales_threshold numeric(14, 2) NOT NULL CHECK (sales_threshold >= 0)
);
ALTER TABLE public.tenant_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_registry FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.tenant_registry
  USING (org_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = NULLIF(current_setting('app.tenant_id', true), ''));
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.company_settings
  USING (org_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (org_id = NULLIF(current_setting('app.tenant_id', true), ''));
REVOKE ALL ON public.tenant_registry, public.company_settings FROM PUBLIC;
GRANT SELECT ON public.tenant_registry TO step06_connector;
GRANT SELECT, INSERT, UPDATE ON public.company_settings TO step06_connector;
