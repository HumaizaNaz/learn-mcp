import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { applyHostTheme, extractStructured, extractText } from "./shared";

type OrderRow = { order_id: number; customer_id: number; order_date: string };
type OrdersPayload = { orders?: OrderRow[]; nextCursor?: number | null };

function OrdersTableApp() {
  const [app, setApp] = useState<App | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState("");

  useEffect(() => {
    const instance = new App({ name: "StockroomOrdersTable", version: "1.0.0" }, {}, { autoResize: true });
    instance.ontoolinput = (input) => {
      if (input.arguments && typeof input.arguments === "object") {
        setFilters(input.arguments);
      }
    };
    instance.ontoolresult = (result) => {
      setLoading(false);
      if (result.isError) {
        setError(extractText(result));
        return;
      }
      const data = extractStructured<OrdersPayload>(result);
      setOrders(Array.isArray(data?.orders) ? data.orders : []);
      setNextCursor(typeof data?.nextCursor === "number" ? data.nextCursor : null);
      setError(null);
    };
    void instance.connect().then(() => {
      applyHostTheme(instance);
      setApp(instance);
    }).catch(() => {
      setLoading(false);
      setError("Could not connect to host.");
    });
  }, []);

  async function loadNextPage() {
    if (!app || nextCursor === null) return;
    setLoading(true);
    setError(null);
    try {
      const res = await app.callServerTool({
        name: "list_orders",
        arguments: { ...filters, after: nextCursor },
      });
      if (res.isError) {
        setError(extractText(res));
        return;
      }
      const data = extractStructured<OrdersPayload>(res);
      if (Array.isArray(data?.orders)) {
        setOrders((prev) => [...prev, ...data.orders]);
      }
      setNextCursor(typeof data?.nextCursor === "number" ? data.nextCursor : null);
    } catch {
      setError("Could not load more orders.");
    } finally {
      setLoading(false);
    }
  }

  function askAboutOrder(order: OrderRow) {
    if (!app) return;
    void app.sendMessage({
      role: "user",
      content: [{ type: "text", text: `Summarize order ${order.order_id} for customer ${order.customer_id} placed on ${order.order_date.slice(0, 10)}.` }],
    });
  }

  const query = filterText.trim().toLowerCase();
  const visible = query
    ? orders.filter((o) =>
        String(o.order_id).includes(query) ||
        String(o.customer_id).includes(query) ||
        o.order_date.toLowerCase().includes(query))
    : orders;

  return (
    <div className="card" role="region" aria-label="Company orders table">
      <div className="header">
        <div>
          <h2 className="title">Company Orders</h2>
          <p className="subtitle">Scoped to your signed-in company</p>
        </div>
        <span className="badge">{orders.length} loaded</span>
      </div>

      <div className="controls">
        <label className="sr-only" htmlFor="order-filter">Filter orders</label>
        <input
          id="order-filter"
          type="search"
          placeholder="Filter by order ID, customer, or date..."
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          style={{ flex: "1 1 200px", font: "inherit", padding: "6px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)" }}
        />
      </div>

      {error && <div className="error" role="alert">{error}</div>}
      {loading && orders.length === 0 && <div className="status">Loading orders...</div>}
      {!loading && visible.length === 0 && !error && <div className="empty">No matching orders found.</div>}

      {visible.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Order ID</th>
                <th>Customer ID</th>
                <th>Order Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((o) => (
                <tr key={o.order_id}>
                  <td className="num">#{o.order_id}</td>
                  <td>Customer {o.customer_id}</td>
                  <td>{String(o.order_date).slice(0, 10)}</td>
                  <td>
                    <button type="button" className="btn btn-secondary" onClick={() => askAboutOrder(o)}>
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor !== null && (
        <div className="row-actions">
          <button type="button" className="btn" disabled={loading || !app} onClick={() => void loadNextPage()}>
            {loading ? "Loading..." : "Load more orders"}
          </button>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTableApp />);
