# Step 06 remaining work

1. Fix the PostgreSQL socket shutdown issue with a reproducible, narrowly scoped change. Test expected shutdown cancellation and genuine pre-shutdown errors; repeat the read-only socket reproduction.
2. Independently verify the disposable test branch and review its existing fictional fixtures before choosing a safe test setup. Do not delete existing fixtures without a scoped review.
3. Run the authenticated two-company MCP matrix and required planted-fault checks in an isolated test environment; resolve any failures and verify rollback and cleanup.
4. Configure Hyperdrive with query caching disabled and a least-privilege connector. Verify effective permissions and isolation on the Step 06 branches; configure separate D1 authentication.
5. Run typecheck and relevant tests, deploy the separate Step 06 Worker, and verify protected access and live tool behavior.
6. Test orders in Claude and ChatGPT, save screenshots, update NOTES.md, and complete the user's fork and submission checklist.

The Worker must remain unavailable until the security and integration checks are complete. Never store database credentials in tracked files.
