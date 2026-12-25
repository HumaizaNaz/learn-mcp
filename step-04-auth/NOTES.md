# Step 04: Authorization

Live MCP URL: https://learn-mcp-step-04.humaiza-mcp.workers.dev/mcp

The Worker is deployed. The separate D1 database `step04-auth` is bound as `AUTH_DB`, and `step04-notes` is bound as `NOTES`. The production D1 migration and authentication secret were installed; no secret value is stored here.

The initial Better Auth configuration uses the MCP OAuth provider, JWT signing, organization plugin and a D1 dialect. Dynamic registration is enabled as a compatibility fallback; authentication requests use an approximate per-IP, per-location rate limit. CIMD needs a Workers-compatible secure metadata fetcher and has not been enabled. The note tools and resources use company-and-user prefixes, and a members tool checks the admin role. Shared resource-list change notifications are disabled until they can be scoped to the signed-in user, avoiding cross-tenant notification leaks. The local test suite passed 11 tests, and a browser sign-in and personal note were verified locally. Production D1 migration succeeded. Live checks confirmed a 401 challenge without a token, working discovery metadata and rejection of a forged sign-in request. Claude and ChatGPT both connected through OAuth, listed the same user's notes and successfully created a note; Claude also listed the company owner.

The supplied client conversations show Claude creating and listing a note and listing the company owner. ChatGPT listed that same note and created another note. These conversations document the tool results; they do not independently show the sign-in flow.

The project defence recording and its link are pending for this milestone before submission.
