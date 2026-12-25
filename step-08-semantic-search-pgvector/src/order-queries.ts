import type { Client } from "pg";

export type OrderFilters = { limit: number; after?: number; customerId?: number; productId?: number; from?: string; to?: string };

/** Caller must supply a client inside forTenant; inputs are always parameters. */
export async function listOrders(client: Client, orgId: string, filters: OrderFilters) {
  const result = await client.query(
    `SELECT o.order_id, o.customer_id, o.order_date
     FROM public.orders o
     WHERE o.org_id = $1 AND ($2::integer IS NULL OR o.order_id > $2)
       AND ($3::integer IS NULL OR o.customer_id = $3)
       AND ($4::date IS NULL OR o.order_date >= $4)
       AND ($5::date IS NULL OR o.order_date <= $5)
       AND ($6::integer IS NULL OR EXISTS (SELECT 1 FROM public.order_items i
         WHERE i.org_id = o.org_id AND i.order_id = o.order_id AND i.product_id = $6))
     ORDER BY o.order_id LIMIT $7`,
    [orgId, filters.after ?? null, filters.customerId ?? null, filters.from ?? null, filters.to ?? null, filters.productId ?? null, filters.limit + 1],
  );
  const more = result.rows.length > filters.limit;
  const orders = result.rows.slice(0, filters.limit);
  return { orders, nextCursor: more ? orders[orders.length - 1].order_id : null };
}

const summaries = {
  month: `SELECT to_char(o.order_date, 'YYYY-MM') AS label, sum(i.quantity * i.unit_price)::text AS revenue FROM public.orders o JOIN public.order_items i USING (org_id, order_id) WHERE o.org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 121`,
  product: `SELECT p.product_id, p.name AS label, sum(i.quantity * i.unit_price)::text AS revenue FROM public.products p JOIN public.order_items i USING (org_id, product_id) WHERE p.org_id = $1 GROUP BY p.product_id, p.name ORDER BY sum(i.quantity * i.unit_price) DESC, p.product_id LIMIT 101`,
  customer: `SELECT c.customer_id, c.name AS label, sum(i.quantity * i.unit_price)::text AS revenue FROM public.customers c JOIN public.orders o USING (org_id, customer_id) JOIN public.order_items i USING (org_id, order_id) WHERE c.org_id = $1 GROUP BY c.customer_id, c.name ORDER BY sum(i.quantity * i.unit_price) DESC, c.customer_id LIMIT 101`,
} as const;

export async function salesSummary(client: Client, orgId: string, group: keyof typeof summaries) {
  const rows = (await client.query(summaries[group], [orgId])).rows;
  const limit = group === "month" ? 120 : 100;
  return { rows: rows.slice(0, limit), truncated: rows.length > limit, limit };
}
