import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { applyHostTheme, extractStructured, extractText } from "./shared";

type SummaryRow = { label: string; revenue: string; product_id?: number; customer_id?: number };
type SummaryPayload = { group?: "month" | "product" | "customer"; rows?: SummaryRow[]; truncated?: boolean };

function SalesChartApp() {
  const [app, setApp] = useState<App | null>(null);
  const [group, setGroup] = useState<"month" | "product" | "customer">("month");
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const instance = new App({ name: "StockroomSalesChart", version: "1.0.0" }, {}, { autoResize: true });
    instance.ontoolresult = (result) => {
      setLoading(false);
      if (result.isError) {
        setError(extractText(result));
        return;
      }
      const data = extractStructured<SummaryPayload>(result);
      if (data?.group) setGroup(data.group);
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setTruncated(Boolean(data?.truncated));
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

  async function switchGroup(next: "month" | "product" | "customer") {
    if (!app || next === group) return;
    setGroup(next);
    setLoading(true);
    setError(null);
    try {
      const res = await app.callServerTool({ name: "get_sales_summary", arguments: { group: next } });
      if (res.isError) {
        setError(extractText(res));
        return;
      }
      const data = extractStructured<SummaryPayload>(res);
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setTruncated(Boolean(data?.truncated));
    } catch {
      setError("Could not refresh sales chart.");
    } finally {
      setLoading(false);
    }
  }

  const parsed = rows.map((r) => ({ ...r, value: Number(r.revenue) || 0 }));
  const maxVal = parsed.reduce((m, r) => Math.max(m, r.value), 0) || 1;
  const total = parsed.reduce((s, r) => s + r.value, 0);

  return (
    <div className="card" role="region" aria-label="Sales revenue chart">
      <div className="header">
        <div>
          <h2 className="title">Sales Revenue by {group}</h2>
          <p className="subtitle">Historical revenue from order line prices</p>
        </div>
        <span className="badge">Total: {total.toFixed(2)}</span>
      </div>

      <div className="controls" role="group" aria-label="Group revenue by">
        {(["month", "product", "customer"] as const).map((g) => (
          <button
            key={g}
            type="button"
            className={`btn ${group === g ? "" : "btn-secondary"}`}
            disabled={loading || !app}
            onClick={() => void switchGroup(g)}
          >
            By {g}
          </button>
        ))}
      </div>

      {error && <div className="error" role="alert">{error}</div>}
      {loading && rows.length === 0 && <div className="status">Loading revenue summary...</div>}
      {!loading && parsed.length === 0 && !error && <div className="empty">No sales data found for this company.</div>}

      {parsed.length > 0 && (
        <div aria-label="Revenue bar chart">
          {parsed.map((r) => {
            const pct = Math.max(0, Math.min(100, (r.value / maxVal) * 100));
            return (
              <div className="bar-row" key={`${group}-${r.label}`}>
                <span title={r.label} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {r.label}
                </span>
                <div className="bar-track" role="img" aria-label={`${r.label}: ${r.value.toFixed(2)}`}>
                  <div className="bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="num">{r.value.toFixed(2)}</span>
              </div>
            );
          })}
        </div>
      )}

      {truncated && <p className="subtitle" style={{ marginTop: 8 }}>Showing truncated top rows.</p>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChartApp />);
