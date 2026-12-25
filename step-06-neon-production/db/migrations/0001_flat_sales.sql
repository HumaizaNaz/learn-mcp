-- The imported spreadsheet repeats customer and product facts. Some cells
-- contain multiple pipe-separated products, so this staging table is not 1NF.
CREATE SCHEMA IF NOT EXISTS staging;
CREATE TABLE staging.flat_sales (
  org_id text NOT NULL,
  import_row_id bigint GENERATED ALWAYS AS IDENTITY,
  order_id integer NOT NULL,
  order_date date NOT NULL,
  customer_id integer NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_ids text NOT NULL,
  product_names text NOT NULL,
  categories text NOT NULL,
  quantities text NOT NULL,
  unit_prices text NOT NULL,
  PRIMARY KEY (org_id, import_row_id),
  CHECK (cardinality(string_to_array(product_ids, '|')) = cardinality(string_to_array(product_names, '|'))
    AND cardinality(string_to_array(product_ids, '|')) = cardinality(string_to_array(categories, '|'))
    AND cardinality(string_to_array(product_ids, '|')) = cardinality(string_to_array(quantities, '|'))
    AND cardinality(string_to_array(product_ids, '|')) = cardinality(string_to_array(unit_prices, '|')))
);

-- Fictional data: one year, two customers, and mixed single/multiple items.
-- The same customer has conflicting city values to demonstrate an anomaly.
INSERT INTO staging.flat_sales
  (org_id, order_id, order_date, customer_id, customer_name, customer_email, customer_city, product_ids, product_names, categories, quantities, unit_prices)
SELECT 'demo-company', month_no, make_date(2025, month_no, 12),
       CASE WHEN month_no % 2 = 0 THEN 2 ELSE 1 END,
       CASE WHEN month_no % 2 = 0 THEN 'Lahore Traders' ELSE 'Karachi Foods' END,
       CASE WHEN month_no % 2 = 0 THEN 'lahore@example.test' ELSE 'karachi@example.test' END,
       CASE WHEN month_no = 9 THEN 'Hyderabad' WHEN month_no % 2 = 0 THEN 'Lahore' ELSE 'Karachi' END,
       CASE WHEN month_no % 3 = 0 THEN '1|2' ELSE '1' END,
       CASE WHEN month_no % 3 = 0 THEN 'Rice|Tea' ELSE 'Rice' END,
       CASE WHEN month_no % 3 = 0 THEN 'Grains|Beverages' ELSE 'Grains' END,
       CASE WHEN month_no % 3 = 0 THEN '2|1' ELSE '2' END,
       CASE WHEN month_no % 3 = 0 THEN '100.00|60.00' ELSE '100.00' END
FROM generate_series(1, 12) AS month_no;
