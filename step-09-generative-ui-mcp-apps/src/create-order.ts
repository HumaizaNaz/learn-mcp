import type { Client } from "pg";
import type { TenantContext } from "./tenant";

export type OrderInput = { customerId: number; orderDate: string; items: Array<{ productId: number; quantity: number }>; retryKey: string };

export class OrderError extends Error {
  constructor(public readonly code: "not_found" | "retry_conflict") { super(code); }
}

export async function fingerprint(input: OrderInput): Promise<string> {
  const canonical = JSON.stringify({ customerId: input.customerId, orderDate: input.orderDate, items: [...input.items].sort((a, b) => a.productId - b.productId) });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createOrder(client: Client, tenant: TenantContext, input: OrderInput, hash: string) {
  // A unique company/user/key serializes concurrent retries in PostgreSQL.
  const existing = await client.query("SELECT order_id, request_hash FROM public.orders WHERE org_id=$1 AND created_by=$2 AND request_key=$3", [tenant.orgId, tenant.userId, input.retryKey]);
  if (existing.rows.length) {
    if (existing.rows[0].request_hash !== hash) throw new OrderError("retry_conflict");
    return { orderId: existing.rows[0].order_id, replayed: true };
  }
  const customer = await client.query("SELECT customer_id FROM public.customers WHERE org_id=$1 AND customer_id=$2", [tenant.orgId, input.customerId]);
  if (!customer.rows.length) throw new OrderError("not_found");
  const products = await client.query("SELECT product_id, catalog_price FROM public.products WHERE org_id=$1 AND product_id=ANY($2::integer[]) ORDER BY product_id", [tenant.orgId, input.items.map((item) => item.productId)]);
  if (products.rows.length !== input.items.length) throw new OrderError("not_found");
  const inserted = await client.query("INSERT INTO public.orders(org_id,customer_id,order_date,created_by,request_key,request_hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (org_id,created_by,request_key) DO NOTHING RETURNING order_id", [tenant.orgId, input.customerId, input.orderDate, tenant.userId, input.retryKey, hash]);
  if (!inserted.rows.length) {
    const winner = await client.query("SELECT order_id, request_hash FROM public.orders WHERE org_id=$1 AND created_by=$2 AND request_key=$3", [tenant.orgId, tenant.userId, input.retryKey]);
    if (!winner.rows.length || winner.rows[0].request_hash !== hash) throw new OrderError("retry_conflict");
    return { orderId: winner.rows[0].order_id, replayed: true };
  }
  const id = inserted.rows[0].order_id as number;
  const prices = new Map<number, string>(products.rows.map((row) => [row.product_id, row.catalog_price]));
  for (const [index, item] of input.items.entries()) {
    await client.query("INSERT INTO public.order_items(org_id,order_id,line_no,product_id,quantity,unit_price) VALUES($1,$2,$3,$4,$5,$6)", [tenant.orgId, id, index + 1, item.productId, item.quantity, prices.get(item.productId)]);
  }
  return { orderId: id, replayed: false };
}
