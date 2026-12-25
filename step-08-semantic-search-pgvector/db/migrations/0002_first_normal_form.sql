-- 1NF: split the repeating product groups into one atomic order line per row.
CREATE TABLE staging.sales_1nf (
  org_id text NOT NULL, import_row_id bigint NOT NULL, line_no integer NOT NULL,
  order_id integer NOT NULL, order_date date NOT NULL, customer_id integer NOT NULL,
  customer_name text NOT NULL, customer_email text NOT NULL, customer_city text NOT NULL,
  product_id integer NOT NULL, product_name text NOT NULL, category_name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0), unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, import_row_id, line_no),
  FOREIGN KEY (org_id, import_row_id) REFERENCES staging.flat_sales (org_id, import_row_id)
);

INSERT INTO staging.sales_1nf
SELECT f.org_id, f.import_row_id, i.n, f.order_id, f.order_date, f.customer_id,
       f.customer_name, f.customer_email, f.customer_city,
       (string_to_array(f.product_ids, '|'))[i.n]::integer,
       (string_to_array(f.product_names, '|'))[i.n],
       (string_to_array(f.categories, '|'))[i.n],
       (string_to_array(f.quantities, '|'))[i.n]::integer,
       (string_to_array(f.unit_prices, '|'))[i.n]::numeric(12,2)
FROM staging.flat_sales f
CROSS JOIN LATERAL generate_subscripts(string_to_array(f.product_ids, '|'), 1) AS i(n);
