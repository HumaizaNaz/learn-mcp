-- The migration role must see every tenant's existing order IDs before allocation.
LOCK TABLE public.orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Order ID migration requires an administrative role that can see every tenant';
  END IF;
END $$;
CREATE SEQUENCE public.order_id_seq AS integer;
SELECT setval('public.order_id_seq', GREATEST(COALESCE((SELECT MAX(order_id) FROM public.orders), 0), 1), COALESCE((SELECT MAX(order_id) FROM public.orders), 0) > 0);
ALTER TABLE public.orders ALTER COLUMN order_id SET DEFAULT nextval('public.order_id_seq');
ALTER TABLE public.orders ADD COLUMN created_by text, ADD COLUMN request_key text, ADD COLUMN request_hash text;
ALTER TABLE public.orders ADD CONSTRAINT order_retry_fields_check CHECK (
  (created_by IS NULL AND request_key IS NULL AND request_hash IS NULL) OR
  (created_by IS NOT NULL AND request_key IS NOT NULL AND request_hash IS NOT NULL)
);
ALTER TABLE public.orders ADD CONSTRAINT order_retry_unique UNIQUE (org_id, created_by, request_key);
GRANT USAGE ON SEQUENCE public.order_id_seq TO step06_connector;
