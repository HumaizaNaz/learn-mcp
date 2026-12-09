-- Run only on a disposable development database containing the demo seed.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF (SELECT SUM(quantity * unit_price) FROM order_items WHERE org_id = 'demo-company') <> 2640.00 THEN
    RAISE EXCEPTION 'Demo revenue differs from expected total';
  END IF;
  IF (SELECT COUNT(DISTINCT customer_city) FROM staging.flat_sales WHERE org_id = 'demo-company' AND customer_id = 1) <> 2 THEN
    RAISE EXCEPTION 'Expected conflicting city anomaly missing';
  END IF;
  BEGIN
    INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
      SELECT '__isolation_test_company__', 999, category_id, 'Forbidden cross-company reference', 10.00
      FROM categories WHERE org_id = 'demo-company' LIMIT 1;
    RAISE EXCEPTION 'Cross-company foreign key was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;
SELECT 'Revenue, anomaly and company foreign-key checks passed' AS result;
