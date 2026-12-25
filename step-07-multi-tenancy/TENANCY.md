# Stockroom tenancy decision

Use shared Postgres tables with forced row-level security (RLS) for the standard tier. Route the enterprise tenant to a dedicated Neon database through a separate Hyperdrive configuration. Keep the same schema, migrations, and transaction-scoped tenant checks in both tiers.

| Model | Isolation | Cost and noisy neighbours | Migrations | Restore and compliance |
| --- | --- | --- | --- | --- |
| Shared schema with RLS | Rows share tables. Policies and company-scoped keys enforce the boundary. | Lowest infrastructure overhead. Tenants share compute and connection capacity. | Apply each migration once to the shared database. | Restore into a separate environment and extract a tenant's rows. Suitable where logical separation satisfies the customer's requirements. |
| Schema per tenant | Each tenant gets its own namespace and grants inside a shared database. | Tenants still share compute. Schema count increases operational work. | Apply and verify each migration across all tenant schemas. | A schema can be exported separately. Point-in-time recovery still covers the shared database environment. |
| Database per tenant | Each tenant gets a separate database and connector role. A separate Neon project can supply independent compute and project controls. | Extra connections, credentials, and operational cost. Compute is still shared if both databases use the same compute. | Apply the same migrations to every database and track progress per database. | Independent exports are straightforward. Use a separate project when the contract requires independent recovery, placement, or access controls. |

[Neon multitenancy guide](https://neon.com/docs/guides/multitenancy) · [PostgreSQL row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · [Hyperdrive with Neon](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/) · [The AI Agent Factory on transaction-scoped tenancy](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/one-company-per-transaction/)

## Where company data flows

| Surface | Tenancy design |
| --- | --- |
| OAuth and `/mcp` | Better Auth binds the selected organization to the token. The protected route verifies the token, reads the current membership and role from D1 on every request, looks up the company's tier and binding in `public.tenant_registry`, and passes `{ tenant, route }` to the MCP handler in `authInfo.extra`. Missing membership or unregistered/disabled companies are refused (403/503). Reconnecting obtains a token for the other company. No tool changes the company. The tenant context is `{ orgId, userId, role }`; the `tier` and binding travel separately in `route`, so tool code never knows which tier it is using. |
| Sales queries and orders | `answer_business_question`, `compare_designs`, `list_orders`, `get_sales_summary`, `create_order` and `get_company_settings` all run inside `forTenant()` on the connection chosen by `tenantConnection()`. `forTenant()` opens one transaction, sets `app.tenant_id` with `set_config(..., true)`, and commits or rolls back on that same client. The connector roles are subject to forced RLS and Hyperdrive query caching is disabled. |
| Schema description | `describe_schema` returns static table descriptions from the protected server and makes no company-data query. |
| Companies and members | `list_company_members` scopes its D1 query to the verified organization and requires an admin. `list_my_companies` returns only organizations the verified user belongs to and tells the user to reconnect to switch. `invite_member` and `remove_member` are admin-only and re-check the current role and the live Better Auth session immediately before calling the organization plugin; without both they refuse. |
| Settings and KV | Settings live in `public.company_settings` with forced RLS. `get_company_settings` reads through `getCompanySettingsCached`, which uses the key `tenantKey(ctx, "settings")` (`org:<orgId>:settings`), a 60-second TTL, and rejects a cached entry whose stored `orgId` does not match the caller. `update_company_settings` is admin-only and clears the cache entry after the database write. If KV fails, the database remains the source of truth. |
| Resources and prompts | This step registers neither. Any future handler must use the verified context even when resolving an item from a URI or prompt argument. |
| Logs and background work | No Durable Objects, queues or workflows exist in this step. Their names and messages are prepared by `tenantKey()`, `tenantObjectName()` and the `TenantEnvelope` type (`{ orgId, userId, requestId }`), so later steps carry the company with all background work. |

## Implementation order

1. Isolate the Step 07 environment. Use a `step-07` branch from `step-06`, a dedicated enterprise database, and separate Step 07 Cloudflare bindings. The copied Step 06 live and disposable test launchers still target Step 06 environments. Use the default local suite for the baseline.
2. Add the tenant registry, request context, and naming helpers. Route sales queries through an allowlisted Hyperdrive binding. Run the same numbered migrations against both targets using their direct administrative connections.
3. Add company settings and membership tools. Check live membership and role even when the caller reuses a previously issued token.
4. Verify two distinct database targets with fictional fixtures. Test allowed reads and writes, cross-company IDs, tenant selection, cache separation, and the behavior of previously issued tokens after membership changes. Record the local and live results here.

## Verification

### Local automated checks (2026-12-24)

- `npm test` passes: the disposable loopback PostgreSQL check (`tests/tenancy/postgres.mjs`) plus 19 Vitest files and 101 tests in the Workers runtime. `npm run typecheck` passes.
- `tests/tenancy/postgres.mjs` creates two disposable PostgreSQL databases, applies migrations `0001`–`0008` to both, and runs as a connector role without superuser or `BYPASSRLS`. On both databases an unscoped query returns zero rows, an `orders` query with its `WHERE` clause deliberately removed returns only the tenant's own order, a guessed foreign order ID returns zero rows, and a cross-company settings insert is rejected by RLS. The tenant registry returns only the caller's own row and routes the shared company to `HYPERDRIVE` and the enterprise company to `HYPERDRIVE_ENTERPRISE`. `forTenant()` returns only the matching company's order on each database.
- `tests/tenancy/cross-tenant-tools.test.ts` drives the MCP tools as two companies (one shared-tier member, one enterprise-tier admin) with a fake database that would return a `LEAK` row for any query scoped to another company. `list_orders`, `get_sales_summary`, `answer_business_question`, `compare_designs`, `get_company_settings` and `create_order` always scope their queries to the caller's verified `orgId`, even when the tool arguments name the other company or its order/customer/product IDs, and no output contains the leak row. The enterprise company reaches only the `HYPERDRIVE_ENTERPRISE` binding. A member is refused `update_company_settings`, `invite_member`, `remove_member` and `list_company_members` without any database call, and member operations require a live admin session even when the role claim says admin.
- `tests/tenancy/auth-and-cache.test.ts` confirms a user cannot resolve a company they do not belong to, demotion and removal take effect on the next lookup, KV cache entries and note namespaces are company-separated, and no cross-company resources or prompts are exposed (this step registers none).
- `test/tenant.test.ts`, `test/tenant-router.test.ts`, `test/tenant-db.test.ts`, `test/sales-auth-boundary.test.ts`, `test/isolation.test.ts`, `test/company-settings.test.ts` and `test/company-settings-cache.test.ts` cover the helpers, route allowlist, transaction lifecycle, 403/503 boundary and company-scoped sales tools.

### Live database checks (earlier)

- Both Step 07 Hyperdrive configurations exist, target distinct Neon endpoints and roles, and have query caching disabled. The Step 07 D1 database and settings KV namespace exist.
- Direct TLS-verified checks against both live databases confirmed eight tables have forced RLS and both app roles lack `BYPASSRLS`. Unscoped order and settings queries returned zero rows. A transaction on each database read settings for its own test company, saw zero settings for another company, and rejected a cross-company settings write. An unfiltered order query also returned zero for an unseeded company and rows for the fictional demo company. The checks rolled back all test writes.
- `npm run db:migrate:all` applied all eight migrations to each of two disposable PostgreSQL databases. A second run recognized all 16 migration records and skipped the applied migrations.
- Remote D1 has both auth migrations. Cloudflare reports both last-owner triggers and one ledger entry for `0002_protect_last_owner.sql`. The Worker is deployed.

### Live two-company OAuth-to-MCP verification (2026-12-25)

- **Worker CPU fix and redeploy:** Initial live probes hit Cloudflare `error code: 1102` (`Worker exceeded CPU time limit.`, confirmed with `wrangler tail`) because `src/index.ts` reconstructed `betterAuth(...)` inside `fetch()` on every request. Reusing the stateless `createCandidateApp` handler per isolate (while keeping membership, role, session, and tenant-route verification live from D1/Postgres on every request) resolved the issue; `npm run typecheck` and `npm test` (loopback PostgreSQL check + 19 Vitest files / 101 tests) passed, and `learn-mcp-step-07` was redeployed (version `6f89d088-8225-432e-ad3b-e100d6e79bb3`). `GET /.well-known/oauth-protected-resource/mcp` now returns `200 OK`.
- **Two-company live fixtures:** Created via the deployed Better Auth signup and organization flow, then seeded and registered with `db/seed-company.mjs`:
  - Shared Company A: `TEh6AUWGDw2VX7CDH0kNjO4KFxOjR4Jn` (owner `cNDIMrVW85WeHoYCOHyA43LRIDJtShAj`, routed to `HYPERDRIVE`).
  - Enterprise Company B: `bKkcMxYFw7D84EDsCINR1cCKm4oJxQfH` (owner `datCgokGCZZeK2sJLUaYlddIXznaAdUg`, routed to `HYPERDRIVE_ENTERPRISE`).
  - Fictional member: `QjwNGXo6cBuEIlEuJtDMsMmQouOaQ58d` (`step07-member-dcdaa3d9@example.test`). Because production has no verification email sender, `emailVerified` was temporarily set to `1` in Step 07 D1 (`step07-auth`) solely for this fictional user to accept the two invitations, then reverted to `0` immediately after the test.
- **Database routing and cross-company isolation:** Both companies listed 12 seeded orders. `create_order` created order `31` for Company A and order `14` for Company B. Direct Neon owner checks confirmed order `31` exists only in the shared database (`shared=true, enterprise=false`) and order `14` exists only in the enterprise database (`enterprise=true, shared=false`). Cross-company `list_orders` probes with the other company's order ID returned zero matching rows on both companies.
- **Settings and KV cache separation:** As admins, Company A saved `USD / fiscal_year_start: 1 / sales_threshold: "1000.00"` and Company B saved `PKR / fiscal_year_start: 7 / sales_threshold: "5000.00"`; each `get_company_settings` call returned only its own values.
- **Member permissions, reconnect, and removal revocation:** As a member of Company A, `update_company_settings`, `list_company_members`, `invite_member`, and `remove_member` were all refused with `Forbidden`. `list_my_companies` returned both companies. Reconnecting via OAuth to Company B returned Company B's 13 orders and `PKR` settings. After Company A's owner called `remove_member`, reusing the member's previous Company A access token immediately returned HTTP `403`, while the member's Company B token continued returning HTTP `200`.

### Live client checks in Claude and ChatGPT (2026-12-25)

- **Claude (`claude.ai`, connector "Stockroom Step 07"):** Ran read-only English checks calling `list_my_companies`, `get_company_settings`, and `list_orders` (`limit: 50`). Returned the signed-in user's two companies (`Personal company`, `Step 07 Test Company`, both `owner`, with note `"Reconnect to choose another company."`), `{"settings": null}`, and 12 orders (`1`–`12`, `nextCursor: null`). Neither order `14` (enterprise Company B) nor order `31` (shared Company A) appeared. Saved as `claude.png` and `claude-2.png`.
- **ChatGPT (`chatgpt.com`, connector "Stockroom Step 07"):** Ran the same read-only English checks. All 3 tool calls succeeded and returned the same two companies, `{"settings": null}`, and 12 orders (`1`–`12`, `nextCursor: null`), with neither order `14` nor order `31` visible. Saved as `chatgpt.png` and `chatgpt-2.png`.
- **Scope note:** Both client checks ran against the already-connected `Giggle Learn TV` account (showing its own orders and confirming orders `14` and `31` belonging to other companies are not returned). Reconnect, enterprise routing, settings/KV isolation, member refusals, and immediate removal revocation are verified by the live two-company OAuth-to-MCP run recorded above.

### Still pending before submission

- Review and commit/tag (`step-07-done`) in GitHub Desktop, push to the fork, and update the submission form. (Also keep earlier pending Step 04–06 items in mind.)

### Known limitations

- Member operations re-check the live Better Auth session and current admin membership immediately before calling the organization plugin. Revocation, demotion, or membership changes can still race with the plugin's later write; these checks are not atomic. The D1 last-owner triggers separately protect the last owner at the database write. Do not represent the session or membership check as an atomic guarantee.
- Neon SQL role creation sends the app password as plaintext inside the certificate-verified TLS connection. Neon query statistics may retain the SQL statement and password; rotate the app credentials through Neon before any real data is used, and securely update their stored copies and bindings.

### Planned live test fixtures

Create fictional test users and organizations through the normal Better Auth signup and organization flow. For the one fictional member only, and only with separate approval for the remote write, set `emailVerified` for that exact test user in the Step 07 D1 authentication database; then accept the invitation through the normal Better Auth flow. Record the specific testing override and its eventual cleanup when it is actually performed. No verification override has been performed by this plan. An extra automatically created personal company is acceptable. Fixture registry and business-data writes require separate approval.
