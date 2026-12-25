import { describe, expect, it, vi } from "vitest";
import type { Client } from "pg";
import { createOrder, fingerprint, OrderError, type OrderInput } from "../src/create-order";

const tenant = { orgId: "company-a", userId: "alice", role: "member" as const };
const input: OrderInput = { customerId: 1, orderDate: "2025-01-01", items: [{ productId: 2, quantity: 3 }], retryKey: "a3ec7d4e-16d8-4e5e-976b-8ff43aa73623" };
const client = (responses: Array<unknown>) => {
  const query = vi.fn();
  for (const response of responses) response instanceof Error ? query.mockRejectedValueOnce(response) : query.mockResolvedValueOnce({ rows: response });
  return { db: { query } as unknown as Client, query };
};

describe("order creation", () => {
  it("inserts an order and historical product price for the verified tenant", async () => {
    const { db, query } = client([[], [{ customer_id: 1 }], [{ product_id: 2, catalog_price: "12.00" }], [{ order_id: 42 }], []]);
    expect(await createOrder(db, tenant, input, "hash")).toEqual({ orderId: 42, replayed: false });
    expect(query.mock.calls[3][1]).toEqual(["company-a", 1, "2025-01-01", "alice", input.retryKey, "hash"]);
    expect(query.mock.calls[4][1]).toEqual(["company-a", 42, 1, 2, 3, "12.00"]);
  });
  it("returns an existing order on retry without creating another", async () => {
    const { db, query } = client([[{ order_id: 42, request_hash: "hash" }]]);
    expect(await createOrder(db, tenant, input, "hash")).toEqual({ orderId: 42, replayed: true });
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("rejects a retry key reused for different details", async () => {
    const { db } = client([[{ order_id: 42, request_hash: "other" }]]);
    await expect(createOrder(db, tenant, input, "hash")).rejects.toMatchObject({ code: "retry_conflict" });
  });
  it("resolves a concurrent duplicate using the winning order", async () => {
    const { db } = client([[], [{ customer_id: 1 }], [{ product_id: 2, catalog_price: "12.00" }], [], [{ order_id: 42, request_hash: "hash" }]]);
    expect(await createOrder(db, tenant, input, "hash")).toEqual({ orderId: 42, replayed: true });
  });
  it.each([[[], []], [[], [{ customer_id: 1 }], []]])("returns the same not-found error for an unavailable customer or product", async (...responses) => {
    const { db } = client(responses);
    await expect(createOrder(db, tenant, input, "hash")).rejects.toEqual(new OrderError("not_found"));
  });
  it("propagates an item insertion failure for transaction rollback", async () => {
    const error = new Error("insert failed");
    const { db } = client([[], [{ customer_id: 1 }], [{ product_id: 2, catalog_price: "12.00" }], [{ order_id: 42 }], error]);
    await expect(createOrder(db, tenant, input, "hash")).rejects.toBe(error);
  });
  it("fingerprints order details deterministically regardless of item ordering", async () => {
    const items = [{ productId: 2, quantity: 3 }, { productId: 4, quantity: 1 }];
    expect(await fingerprint({ ...input, items })).toBe(await fingerprint({ ...input, items: [...items].reverse() }));
    expect(await fingerprint(input)).not.toBe(await fingerprint({ ...input, customerId: 2 }));
  });
});
