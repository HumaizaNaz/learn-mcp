-- 3NF: customer and category facts live in their own tables. Tenant IDs are
-- included in every primary and foreign key, preventing cross-company links.
CREATE TABLE customers (
  org_id text NOT NULL, customer_id integer NOT NULL, name text NOT NULL,
  email text NOT NULL, city text NOT NULL,
  PRIMARY KEY (org_id, customer_id), UNIQUE (org_id, email)
);
CREATE TABLE categories (
  org_id text NOT NULL, category_id integer GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL, PRIMARY KEY (org_id, category_id), UNIQUE (org_id, name)
);
CREATE TABLE products (
  org_id text NOT NULL, product_id integer NOT NULL, category_id integer NOT NULL,
  name text NOT NULL, catalog_price numeric(12,2) NOT NULL CHECK (catalog_price >= 0), PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);
CREATE TABLE orders (
  org_id text NOT NULL, order_id integer NOT NULL, customer_id integer NOT NULL,
  order_date date NOT NULL, PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);
CREATE TABLE order_items (
  org_id text NOT NULL, order_id integer NOT NULL, line_no integer NOT NULL,
  product_id integer NOT NULL, quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);
-- Choose the latest spreadsheet observation when repeated customer facts
-- disagree. In a real import, a human must resolve such contradictions.
INSERT INTO customers
SELECT DISTINCT ON (org_id, customer_id) org_id, customer_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf ORDER BY org_id, customer_id, order_date DESC;
INSERT INTO categories (org_id, name)
SELECT DISTINCT org_id, category_name FROM staging.products_2nf;
INSERT INTO products (org_id, product_id, category_id, name, catalog_price)
SELECT p.org_id, p.product_id, c.category_id, p.product_name, p.catalog_price
FROM staging.products_2nf p JOIN categories c ON c.org_id = p.org_id AND c.name = p.category_name;
INSERT INTO orders SELECT org_id, order_id, customer_id, order_date FROM staging.orders_2nf;
INSERT INTO order_items SELECT org_id, order_id, line_no, product_id, quantity, unit_price FROM staging.order_items_2nf;
