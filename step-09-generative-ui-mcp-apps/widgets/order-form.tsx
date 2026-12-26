import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { applyHostTheme, extractStructured, extractText } from "./shared";

type OrderResult = { orderId?: number; replayed?: boolean; prefill?: { customerId?: number; productId?: number; quantity?: number; orderDate?: string } };
type FormArgs = { customerId?: number; orderDate?: string; items?: Array<{ productId: number; quantity: number }>; retryKey?: string };

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function OrderFormApp() {
  const [app, setApp] = useState<App | null>(null);
  const [customerId, setCustomerId] = useState("1");
  const [productId, setProductId] = useState("1");
  const [quantity, setQuantity] = useState("1");
  const [orderDate, setOrderDate] = useState(todayIso());
  const [retryKey, setRetryKey] = useState(makeUuid());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OrderResult | null>(null);

  useEffect(() => {
    const instance = new App({ name: "StockroomOrderForm", version: "1.0.0" }, {}, { autoResize: true });
    instance.ontoolinput = (input) => {
      const args = (input.arguments ?? {}) as FormArgs;
      if (typeof args.customerId === "number") setCustomerId(String(args.customerId));
      if (typeof args.orderDate === "string") setOrderDate(args.orderDate);
      if (Array.isArray(args.items) && args.items[0]) {
        setProductId(String(args.items[0].productId));
        setQuantity(String(args.items[0].quantity));
      }
      if (typeof args.retryKey === "string") setRetryKey(args.retryKey);
    };
    instance.ontoolresult = (res) => {
      if (res.isError) {
        setError(extractText(res));
        return;
      }
      const data = extractStructured<OrderResult>(res);
      if (data?.prefill) {
        if (typeof data.prefill.customerId === "number") setCustomerId(String(data.prefill.customerId));
        if (typeof data.prefill.productId === "number") setProductId(String(data.prefill.productId));
        if (typeof data.prefill.quantity === "number") setQuantity(String(data.prefill.quantity));
        if (typeof data.prefill.orderDate === "string") setOrderDate(data.prefill.orderDate);
      }
      if (typeof data?.orderId === "number") setResult(data);
    };
    void instance.connect().then(() => {
      applyHostTheme(instance);
      setApp(instance);
    }).catch(() => setError("Could not connect to host."));
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!app) return;
    const cId = Number(customerId);
    const pId = Number(productId);
    const qty = Number(quantity);
    if (!Number.isInteger(cId) || cId < 1 || !Number.isInteger(pId) || pId < 1 || !Number.isInteger(qty) || qty < 1) {
      setError("Customer ID, Product ID, and Quantity must be positive whole numbers.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await app.callServerTool({
        name: "create_order",
        arguments: {
          customerId: cId,
          orderDate,
          items: [{ productId: pId, quantity: qty }],
          retryKey,
        },
      });
      if (res.isError) {
        setError(extractText(res));
        return;
      }
      const data = extractStructured<OrderResult>(res);
      setResult(data ?? {});
      await app.updateModelContext({
        content: [{ type: "text", text: `Order #${data?.orderId ?? "unknown"} submitted from OrderForm widget (replayed: ${Boolean(data?.replayed)}).` }],
      });
    } catch {
      setError("Order could not be confirmed. Retry unchanged to keep the same idempotency key.");
    } finally {
      setSubmitting(false);
    }
  }

  function resetForNewOrder() {
    setResult(null);
    setError(null);
    setRetryKey(makeUuid());
  }

  return (
    <div className="card" role="region" aria-label="Create sales order form">
      <div className="header">
        <div>
          <h2 className="title">Create Sales Order</h2>
          <p className="subtitle">Records an order for your signed-in company (no payment charged)</p>
        </div>
        <span className="badge">Idempotent</span>
      </div>

      <form onSubmit={(e) => void onSubmit(e)}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="customer-id">Customer ID</label>
            <input id="customer-id" type="number" min="1" step="1" required value={customerId} onChange={(e) => setCustomerId(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="order-date">Order Date</label>
            <input id="order-date" type="date" required value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="product-id">Product ID</label>
            <input id="product-id" type="number" min="1" step="1" required value={productId} onChange={(e) => setProductId(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="quantity">Quantity</label>
            <input id="quantity" type="number" min="1" max="100000" step="1" required value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
        </div>

        <p className="subtitle">Retry key: <code>{retryKey}</code></p>

        {error && <div className="error" role="alert">{error}</div>}
        {result && (
          <div className="success" role="status">
            Order <strong>#{result.orderId}</strong> recorded{result.replayed ? " (replayed safely — no duplicate created)" : ""}.
          </div>
        )}

        <div className="row-actions">
          <button type="submit" className="btn" disabled={submitting || !app}>
            {submitting ? "Submitting..." : "Submit Order"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={resetForNewOrder}>
            New Retry Key
          </button>
        </div>
      </form>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrderFormApp />);
