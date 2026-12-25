Live `/mcp` URL: https://learn-mcp-step-07.humaiza-mcp.workers.dev/mcp

# Step 07 deployment and verification

The shared and enterprise Neon targets passed direct RLS checks. See [TENANCY.md](TENANCY.md) for the results and their scope.

## Local checks

On 2026-12-24, `npm run typecheck` passed and `npm test` passed: the disposable PostgreSQL tenancy check plus 19 test files and 101 tests. `tests/tenancy/cross-tenant-tools.test.ts` drives the MCP tools as a shared-tier member and an enterprise-tier admin and confirms each company only reaches its own data and database binding, members are refused admin tools, and member operations need a live admin session. TENANCY.md's "Where company data flows" and "Verification" sections were updated to match the code.

## Auth and deployment

Both D1 auth migrations are applied. Run the Workers tests from the Step 07 folder in a normal PowerShell terminal. If the Wrangler session has expired, use `npx wrangler login --device` and approve it in the browser. [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/general/)

```powershell
npm test
```

A random `BETTER_AUTH_SECRET` is ready in the Git-ignored `.dev.vars.deploy` file on this workstation. Keep the same secret on subsequent deployments so existing sessions continue to work. Run the deploy after the tests pass. [Cloudflare Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

```powershell
npm run deploy -- --var 'AUTH_BASE_URL:https://learn-mcp-step-07.humaiza-mcp.workers.dev' --var 'AUTH_READY:true' --secrets-file .dev.vars.deploy
```

The live endpoint responds with an authentication challenge. The production entry point still needs a verification email sender before new users can accept membership invitations. Invitation acceptance requires verified email. A newly created company must also be registered in the tenant router before MCP calls can succeed.

## Two-company check

Create two fictional test companies with separate Better Auth users. Load the direct, TLS-verified Step 07 owner connections locally as `DATABASE_URL` for shared and `ENTERPRISE_DATABASE_URL` for enterprise. Use `npm run db:migrate:all` when applying pending Postgres migrations to both.

For each company, first run `npm run db:seed -- <shared|enterprise> <company-id> <owner-or-admin-id> seed`. Then run the same command with `register` as the last argument. `seed` copies fictional orders into the selected database. `register` writes the route in the shared registry and accepts a retry against the same active route. Both operations check the current D1 owner or admin membership. Neither operation changes another company's database route.

In Claude and ChatGPT, connect as both companies, list orders, try an order ID that belongs only to the other company, and check that a member is refused when changing settings. Create a company-specific order before trying the other company's order ID, since the initial fixtures share order numbers. Test settings as an admin, reconnect to a permitted company, and verify that a removed member loses access on the next request. Save `claude.png` and `chatgpt.png` after the checks. Review and submit through the bootcamp workflow in [SUBMITTING.md](../SUBMITTING.md).

## Submission remaining

- Live two-company OAuth-to-MCP E2E checks (shared vs enterprise DB routing, cross-company order probe, settings/KV separation, member refusals, reconnect, and removal revocation) passed on 2026-12-25 after fixing a Worker CPU-limit (`error code: 1102`) issue in `src/index.ts` and redeploying (`6f89d088-8225-432e-ad3b-e100d6e79bb3`). See [TENANCY.md](TENANCY.md) for the exact results and fixture IDs.
- Live English client checks in Claude (`claude.png`, `claude-2.png`) and ChatGPT (`chatgpt.png`, `chatgpt-2.png`) passed on 2026-12-25: both listed the connected user's two companies (`Personal company`, `Step 07 Test Company`), `{"settings": null}`, and orders `1`–`12`, with neither order `14` nor order `31` visible.
- Review code, screenshots, and secrets in GitHub Desktop; commit, create and push the `step-07-done` tag, and update the submission form. No commit or push has been made by the assistant.
