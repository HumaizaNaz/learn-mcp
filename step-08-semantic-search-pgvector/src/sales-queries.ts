// All queries are fixed at development time. The only runtime parameter is
// the company ID resolved from the verified access token, never model input.
export const salesQuestions = {
  monthly_revenue: `SELECT to_char(o.order_date, 'YYYY-MM') AS month, SUM(i.quantity * i.unit_price)::text AS revenue FROM orders o JOIN order_items i USING (org_id, order_id) WHERE o.org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 120`,
  top_products: `SELECT p.name, SUM(i.quantity * i.unit_price)::text AS revenue FROM products p JOIN order_items i USING (org_id, product_id) WHERE p.org_id = $1 GROUP BY p.product_id, p.name ORDER BY SUM(i.quantity * i.unit_price) DESC, p.name LIMIT 10`,
  best_customers: `SELECT c.name, SUM(i.quantity * i.unit_price)::text AS revenue FROM customers c JOIN orders o USING (org_id, customer_id) JOIN order_items i USING (org_id, order_id) WHERE c.org_id = $1 GROUP BY c.customer_id, c.name ORDER BY SUM(i.quantity * i.unit_price) DESC, c.name LIMIT 10`,
  orders_by_month: `SELECT to_char(order_date, 'YYYY-MM') AS month, COUNT(*)::integer AS orders FROM orders WHERE org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 120`,
  revenue_by_category: `SELECT c.name, SUM(i.quantity * i.unit_price)::text AS revenue FROM categories c JOIN products p USING (org_id, category_id) JOIN order_items i USING (org_id, product_id) WHERE c.org_id = $1 GROUP BY c.category_id, c.name ORDER BY SUM(i.quantity * i.unit_price) DESC, c.name LIMIT 100`,
  average_order_value: `SELECT COALESCE(AVG(total), 0)::numeric(14,2)::text AS average_order_value FROM (SELECT o.order_id, SUM(i.quantity * i.unit_price) AS total FROM orders o JOIN order_items i USING (org_id, order_id) WHERE o.org_id = $1 GROUP BY o.order_id) totals`,
  product_units: `SELECT p.name, SUM(i.quantity)::integer AS units FROM products p JOIN order_items i USING (org_id, product_id) WHERE p.org_id = $1 GROUP BY p.product_id, p.name ORDER BY SUM(i.quantity) DESC, p.name LIMIT 100`,
  customer_order_counts: `SELECT c.name, COUNT(o.order_id)::integer AS orders FROM customers c LEFT JOIN orders o USING (org_id, customer_id) WHERE c.org_id = $1 GROUP BY c.customer_id, c.name ORDER BY COUNT(o.order_id) DESC, c.name LIMIT 100`,
  revenue_by_city: `SELECT c.city, SUM(i.quantity * i.unit_price)::text AS revenue FROM customers c JOIN orders o USING (org_id, customer_id) JOIN order_items i USING (org_id, order_id) WHERE c.org_id = $1 GROUP BY c.city ORDER BY SUM(i.quantity * i.unit_price) DESC, c.city LIMIT 100`,
  largest_orders: `SELECT o.order_id, o.order_date, c.name AS customer, SUM(i.quantity * i.unit_price)::text AS total FROM orders o JOIN customers c USING (org_id, customer_id) JOIN order_items i USING (org_id, order_id) WHERE o.org_id = $1 GROUP BY o.order_id, o.order_date, c.name ORDER BY SUM(i.quantity * i.unit_price) DESC, o.order_id LIMIT 10`,
} as const;

export type SalesQuestion = keyof typeof salesQuestions;

export const compareRevenue = {
  // Split the original spreadsheet's pipe-separated price and quantity cells.
  flat: `SELECT to_char(f.order_date, 'YYYY-MM') AS month, SUM((string_to_array(f.quantities, '|'))[i.n]::integer * (string_to_array(f.unit_prices, '|'))[i.n]::numeric)::text AS revenue FROM staging.flat_sales f CROSS JOIN LATERAL generate_subscripts(string_to_array(f.product_ids, '|'), 1) AS i(n) WHERE f.org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 120`,
  normalized: salesQuestions.monthly_revenue,
  anomalies: `SELECT customer_id, customer_name, COUNT(DISTINCT customer_city)::integer AS city_count, array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities FROM staging.flat_sales WHERE org_id = $1 GROUP BY customer_id, customer_name HAVING COUNT(DISTINCT customer_city) > 1 ORDER BY customer_id LIMIT 100`,
} as const;
