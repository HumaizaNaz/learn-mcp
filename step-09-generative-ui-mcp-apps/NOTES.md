Live `/mcp` URL: https://learn-mcp-step-09.humaiza-mcp.workers.dev/mcp

# Step 09: Generative UI with MCP Apps

This step adds interactive React MCP Apps widgets to the Step 08 multi-tenant, `pgvector`-enabled Stockroom MCP server using **only** standard `@modelcontextprotocol/ext-apps` (`2.2.0`) APIs — zero `window.openai` or Claude-specific hooks, so the same server works in Claude and ChatGPT. Step 08 resources remain untouched.

## Isolated infrastructure

- **Worker:** `learn-mcp-step-09` (version `1080cc76-3510-4471-bf35-264d6e5ad325`, `5527.65 KiB` raw / `1154.25 KiB` gzip). `GET /.well-known/oauth-protected-resource/mcp` returns `200 OK`; `GET /mcp` returns `401 Unauthorized` without a token.
- **Bindings:** `AI`, `AUTH_DB` (`step09-auth`, `c87230a6-9d86-4c2e-aeb2-5229e47b60ee`, both D1 auth migrations applied), `COMPANY_SETTINGS` KV (`step09-company-settings`, `2a1864c2aa5443a894e4a64be09e435c`), `HYPERDRIVE` (`6382c13ecee444dd9ef8526a079fa2df`), `HYPERDRIVE_ENTERPRISE` (`9f4a5c9cd0bb441999944cfb35abb304`), caching disabled and `sslmode: verify-full`.
- **Neon branches:** Shared `step-09` (`br-late-unit-aqndystk`, branched from `step-08`) and enterprise `step-09` (`br-delicate-butterfly-blcqlb3e`, branched from `step-08`).

## Widgets and `ui://` resources

Built with React 19 + `esbuild` via `npm run build:widgets` (also runs automatically in `pretest`, `predev`, and `predeploy`) into self-contained ES-inlined HTML strings in `src/generated/widgets.ts` (`_meta.ui.csp: {}` — block-all external fetches, no CDN scripts).

| Widget | `ui://` Resource URI | Bundle Size | Linked Tool(s) | Host Interactions |
| --- | --- | --- | --- | --- |
| Orders Table (`widgets/orders-table.tsx`) | `ui://stockroom/orders-table.html` | 540.8 KiB | `list_orders` | Client-side filter, **Load more** (`app.callServerTool("list_orders")`), **Inspect** (`app.sendMessage`) |
| Sales Chart (`widgets/sales-chart.tsx`) | `ui://stockroom/sales-chart.html` | 540.1 KiB | `get_sales_summary` | Responsive bar chart, grouping toggles (**By month / product / customer** via `app.callServerTool("get_sales_summary")`) |
| Order Form (`widgets/order-form.tsx`) | `ui://stockroom/order-form.html` | 541.8 KiB | `open_order_form`, `create_order` | Prefill via `ontoolinput` / `ontoolresult`, idempotency `retryKey`, submits via `app.callServerTool("create_order")`, updates context via `app.updateModelContext` |

Every widget:
- Follows host light/dark theme using `app.getHostContext()?.theme` and `app.onhostcontextchanged` with CSS variables (`:root` / `:root.dark`).
- Auto-resizes inside the chat iframe (`{ autoResize: true }`).
- Keeps full JSON/text fallback responses on the tool so non-UI hosts still work gracefully.
- Enforces strict tenant isolation server-side: widgets never pass `orgId` or `userId`, and every `callServerTool` call re-validates membership, role, and RLS on the server.

## Verification

- `npm run build:widgets` built all three self-contained HTML bundles cleanly.
- `npm run typecheck` passed.
- `npm test` passed: local loopback PostgreSQL RLS checks (`0001`–`0008`, skipping `0009` locally because Windows PG17 lacks `pgvector`) plus **21 Vitest files, 112 tests passed**, including `tests/widgets.test.ts` (verifying `resources/list`, `resources/read` with `text/html;profile=mcp-app`, zero external CDN script tags, zero `window.openai`, `_meta.ui.resourceUri` linkage, tenant scoping, and `open_order_form` prefill without DB writes).
- **Live smoke test (2026-12-26):** Passed against `https://learn-mcp-step-09.humaiza-mcp.workers.dev/mcp` using fictional shared-tier company `jdp6BqFiOyO0p4BpTggUKNWhqTXZXoqr`:
  - `resources/list` returned all 3 `ui://stockroom/*.html` resources, and `resources/read` confirmed `mimeType: "text/html;profile=mcp-app"`, valid HTML, and zero `window.openai`.
  - `tools/list` confirmed `_meta.ui.resourceUri` links for `list_orders`, `get_sales_summary`, `open_order_form`, and `create_order`.
  - Live tool calls passed: `list_orders` (`limit: 5`) returned `5` orders, `get_sales_summary` (`group: "month"`) returned `12` months, and `open_order_form` returned `ready: true`.

## Prompts to test each widget (English)

1. **Orders Table (`list_orders`):** `"Show me an interactive table of my company's orders."`
2. **Sales Chart (`get_sales_summary`):** `"Show me a chart of my company's monthly sales revenue."`
3. **Order Form (`open_order_form`):** `"Open an order form so I can place a new order."`

## Live client results (2026-12-26)

- **Claude (`claude.ai`, connector "Stockroom Step 09"):** Chat `https://claude.ai/chat/0d33e4a1-aaaa-3aeb-a84c-3d1192a9e9d6` — connected to `gLcdkJAVKwPh3YlDcYS8REKBuJ5HECak` (`humaiza`, shared tier). All 3 tools (`list_orders`, `get_sales_summary`, `open_order_form`) succeeded after "Allow once" approval and **all 3 rendered as interactive MCP App iframes** (`claudemcpcontent.com`):
  - `OrdersTable` (`736 × 723px`): `Company Orders`, `10 loaded`, filter input, rows `#1`–`#10`, `nextCursor: 10`.
  - `SalesChart` (`736 × 450px`): `By month` toggle, 12 monthly bars (`2025-01`–`2025-12`, total `2,640.00`).
  - `OrderForm` (`736 × 214px`): `Create Sales Order`, prefilled `Customer ID: 1`, `Quantity: 2`, `Submit Order` button (not submitted).
- **ChatGPT (`chatgpt.com`, connector "Stockroom Step 09"):** Chat `https://chatgpt.com/c/6b2faf93-f3ec-83ee-b96d-597a5ab6e857` — all 3 tools executed automatically without approval prompts and **all 3 rendered as live interactive Skybridge iframes** (`web-sandbox.oaiusercontent.com`), plus a readable markdown summary table below them (`10` orders, `12` months totaling `2,640.00`, prefilled `OrderForm` with `Customer ID: 1`, `Quantity: 2`).
- **Observed client differences:**
  - Claude prompts for tool approval ("Allow once") on each tool and virtualizes offscreen MCP iframes when scrolling.
  - ChatGPT ran all 3 read-only tools automatically and additionally rendered a markdown table summary below the widgets.
  - Zero `window.openai` or Claude-specific APIs were needed — the same standard `@modelcontextprotocol/ext-apps` bundles worked identically in both hosts.

## Portability checklist (Claude & ChatGPT)

- [x] Orders Table renders inline in both Claude and ChatGPT (`10 loaded`, filter, pagination metadata).
- [x] Sales Chart renders inline in both Claude and ChatGPT (`By month / product / customer` toggles, `12` months).
- [x] Order Form renders inline in both Claude and ChatGPT via `open_order_form` with `customerId: 1` and `quantity: 2` prefilled.
- [x] Text/JSON fallback remains readable in hosts without MCP Apps support.

## Screenshots

- **Claude:** `claude.png` (`OrdersTable` widget) and `claude-2.png` (`SalesChart` + `OrderForm` widgets).
- **ChatGPT:** `chatgpt.png` (`OrdersTable` widget), `chatgpt-2.png` (`SalesChart` + `OrderForm` widgets + orders summary), and `chatgpt-3.png` (monthly sales + prefilled form summary).

## Submission remaining

- Review and submit/update the bootcamp form (`https://forms.gle/u1m8F7UjDJxk3J9M6`) with fork URL `https://github.com/HumaizaNaz/learn-mcp`, last step completed `09`, and live URL `https://learn-mcp-step-09.humaiza-mcp.workers.dev/mcp`.
