import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outFile = join(root, "src", "generated", "widgets.ts");

const widgets = [
  { key: "ordersTable", entry: "widgets/orders-table.tsx", title: "Orders Table" },
  { key: "salesChart", entry: "widgets/sales-chart.tsx", title: "Sales Chart" },
  { key: "orderForm", entry: "widgets/order-form.tsx", title: "Create Order" },
];

const baseCss = `
:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --surface: #f4f7f9;
  --border: #d5dde5;
  --text: #152433;
  --muted: #526478;
  --accent: #0b7a75;
  --accent-hover: #085e5a;
  --accent-soft: #e6f4f3;
  --danger: #b42318;
  --danger-bg: #fef3f2;
  --ok: #067647;
  --ok-bg: #ecfdf3;
  --bar: #0b7a75;
  --bar-track: #e6ecef;
}
:root.dark {
  --bg: #171c22;
  --surface: #1f262e;
  --border: #313c47;
  --text: #edf2f7;
  --muted: #9fb0c2;
  --accent: #2ec4b6;
  --accent-hover: #56d6ca;
  --accent-soft: #173433;
  --danger: #f97066;
  --danger-bg: #3a1d1c;
  --ok: #47cd89;
  --ok-bg: #143326;
  --bar: #2ec4b6;
  --bar-track: #2b3540;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  font: 14px/1.45 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: var(--bg);
  color: var(--text);
}
.card {
  padding: 14px 16px;
  background: var(--bg);
}
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.title {
  font-size: 16px;
  font-weight: 700;
  margin: 0;
}
.subtitle {
  font-size: 12px;
  color: var(--muted);
  margin: 0;
}
.badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
}
.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 10px;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
th, td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
th {
  background: var(--surface);
  color: var(--muted);
  font-weight: 600;
  font-size: 12px;
}
tr:last-child td { border-bottom: none; }
tr:hover td { background: var(--surface); }
.empty, .status {
  padding: 12px;
  border-radius: 8px;
  background: var(--surface);
  color: var(--muted);
  font-size: 13px;
}
.error {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--danger-bg);
  color: var(--danger);
  font-size: 13px;
  margin-top: 10px;
}
.success {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--ok-bg);
  color: var(--ok);
  font-size: 13px;
  margin-top: 10px;
}
.btn {
  appearance: none;
  border: 0;
  border-radius: 8px;
  padding: 7px 12px;
  font: inherit;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  background: var(--accent);
  color: #fff;
}
:root.dark .btn { color: #0c1718; }
.btn:hover:not(:disabled) { background: var(--accent-hover); }
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-secondary {
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
}
.btn-secondary:hover:not(:disabled) { background: var(--bar-track); }
.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}
.field label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}
.field input, .field select {
  font: inherit;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
}
.bar-row {
  display: grid;
  grid-template-columns: minmax(90px, 140px) 1fr auto;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
  font-size: 13px;
}
.bar-track {
  height: 18px;
  background: var(--bar-track);
  border-radius: 6px;
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  background: var(--bar);
  border-radius: 6px;
  min-width: 2px;
  transition: width 180ms ease;
}
.num {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
}
`;

const generated = {};
for (const w of widgets) {
  const result = await build({
    entryPoints: [join(root, w.entry)],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    minify: true,
    jsx: "automatic",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    logLevel: "warning",
  });
  const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><style>${baseCss}</style></head><body><div id="root"></div><script type="module">${js}</script></body></html>`;
  generated[w.key] = html;
  console.log(`Built widget ${w.key}: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`);
}

await mkdir(join(root, "src", "generated"), { recursive: true });
const lines = [
  "// Auto-generated by scripts/build-widgets.mjs — do not edit manually.",
  `export const ORDERS_TABLE_HTML = ${JSON.stringify(generated.ordersTable)};`,
  `export const SALES_CHART_HTML = ${JSON.stringify(generated.salesChart)};`,
  `export const ORDER_FORM_HTML = ${JSON.stringify(generated.orderForm)};`,
  "",
];
await writeFile(outFile, lines.join("\n"), "utf8");
console.log(`Wrote ${outFile}`);
