# Step 06: Production data tools

Live MCP URL: https://learn-mcp-step-06.humaiza-mcp.workers.dev/mcp

## Current status

- The Worker is deployed with authenticated MCP access. Cloudflare Hyperdrive points to the Step 06 Neon branch using `step06_connector`, with query caching disabled. The D1 auth migration is applied.
- Migrations 0001â€“0007 are recorded on Step 06. The connector is not a superuser, has no BYPASSRLS or role memberships, and has the audited limited grants. Business and intermediate staging tables have forced row-level security.
- TypeScript and 69 local tests passed. Authenticated two-company MCP isolation, concurrent retries, and a rollback-only Hyperdrive runtime test passed. The local suite uses an isolated placeholder binding; real Hyperdrive tests use their dedicated configuration.
- Disposable-branch tests covered two-company isolation and a permissive-policy fault across ten tables, plus wrong-tenant-context mutations in the five PostgreSQL-backed MCP tools. Missing WHERE can be masked by RLS, and omitting explicit WITH CHECK on an ALL policy inherits USING. These results do not prove every possible fault through every MCP route.
- The `pg-cloudflare` shutdown workaround is version-locked and remains a dependency. The Zod initialization-order workaround is required for the Wrangler-bundled Worker.

## Live client evidence

Live OAuth and fictional demo-data onboarding succeeded. The latest verification notes report that ChatGPT paged through orders and created order 28, while Claude paged through orders, returned summaries, and created order 29. `chatgpt.png` shows paging and order creation. `claude.png` shows paging; `claude-order.png` shows the request and Claude’s confirmation of order 29 with `replayed: false`. Some fictional auth accounts and test records remain; they have not been deleted.

## Onboarding

`db/seed-company.mjs <company-id> <owner-or-admin-user-id>` is an operator-only demo-data onboarding path. It requires the direct Step 06 owner connection, checks current D1 owner/admin membership before the copy and before commit, and refuses to merge into a populated company. D1 and Neon are separate databases; the membership check and Neon commit are not atomic. Do not put credentials in command lines, screenshots, or notes.

## Submission remaining

Review code, screenshots, and secrets in GitHub Desktop; commit, create and push the `step-06-done` tag and update the submission form. The Step 04 milestone defence video is a separate requirement. No commit or push has been made by the assistant.
