# Step 06 planted RLS fault: review plan

This is a review draft, not a completed security test. Do not run it against the Step 06 branch, production, or a shared database. The only permitted target is the existing disposable schema-only branch identified in the script. Keep the public Worker closed. The test temporarily disables RLS on `public.orders` inside an uncommitted transaction and takes a table lock; even a rolled-back DDL change can briefly block other connections. Run only while that branch is idle.

## What this proves

The same unfiltered connector query is checked before, during, and after the fault. Company A must see only its own rows; under the fault it must also see company B, causing the isolation predicate to fail; after rollback A must again see only A. The script verifies branch metadata, direct endpoint, owner and connector identities, RLS flags and known fixtures, and refuses to continue if the restricted role cannot be assumed. It does not prove that the existing authenticated MCP suite detects this fault, or exercise Hyperdrive, writes, other tables, or other faults. Those require separate tests. `SET LOCAL ROLE` may be unavailable to this owner; if so, this test stops, and role permissions must not be weakened merely to make it pass.

## Before running

1. Review the script and confirm the test branch is idle and is the intended disposable branch. Confirm the existing fictional `rls-test-company-a` and `rls-test-company-b` orders are present. Do not seed, delete, or change role grants as part of this procedure.
2. Obtain an owner connection string for that branch privately, using the existing Neon CLI workflow; set `RLS_TEST_OWNER_URL` in the process environment without printing it or writing it to a file. Its host must match the branch's direct read-write compute. Do not use a pooled URL.
3. In this step folder, set `$env:RLS_FAULT_TEST_ACK = 'disposable-rollback-only'`, then run `node scripts/planted-rls-fault-review.mjs`. Remove both environment variables from the shell afterward. Do not paste credentials or raw database errors into notes.
4. Require all three PASS messages and exit code 0. A STOP, timeout, missing fixture, unavailable role switch, or lost connection is inconclusive, not a successful detection. Stop and inspect before retrying.

## Rollback and recovery

The script never issues COMMIT: normal completion explicitly rolls back, and the `finally` block attempts rollback on error. PostgreSQL rolls back an open transaction when its connection ends, but a network failure makes the immediate outcome uncertain until the backend session ends. If rollback or verification fails, keep the branch idle and inspect `public.orders` on the verified disposable endpoint using an owner connection: confirm `relrowsecurity` and `relforcerowsecurity` are both true, inspect the policies, and rerun the unfiltered connector isolation check. Check for a remaining transaction or lock before proceeding. If the flags or policy differ from the pre-test state, stop and investigate; do not blindly apply a migration or change production. Never delete the branch or fixtures without separate authorization.

## Hyperdrive plan after fault review

Identify the actual Step 06 Neon branch and direct read-write host independently, confirm `step06_connector` is non-owner and has no superuser, BYPASSRLS, unsafe membership or excess grants, then configure a dedicated Hyperdrive connector with query caching disabled. Verify the deployed connector's origin and caching configuration against the intended branch without exposing credentials. Test with the actual Hyperdrive binding: two-company isolation (including missing context and connection reuse), transaction rollback, retry/idempotency and concurrent writes, and all sales tools; rerun the relevant suite and TypeScript check. The current `wrangler.jsonc` has no Hyperdrive binding and contains a placeholder D1 ID; resolve and verify those before proposing a deployment. Keep the 503 gate in place until checks pass and the user explicitly approves opening and deployment. Client verification and completion records follow deployment.

## Run result — 2026-12-10

Branch, endpoint, role, RLS flags and fixture preflight passed. The test stopped at the restricted-role switch before the fault was planted. Rollback was attempted without a reported error. Fault detection and post-fault restoration remain untested. Do not grant role membership merely to bypass this guard. A revised method must preserve restricted-role authentication and reliable recovery.


## Restricted-connector context fault — 2026-12-10

`scripts/planted-tenant-context-fault.mjs` passed against the verified disposable branch using a direct `step06_connector` connection. It checked the role and forced RLS, saw no rows without context, observed only A with A context, intentionally set the transaction-local context to B and detected B with the A assertion, then rolled back. On the same connection it verified no context rows, restored A visibility in a new read-only transaction, rolled back again, and confirmed RLS flags and ownership. Exit code 0. No schema, policy, grant or data was changed. This tests the independent database assertion against a wrong tenant context; it does not test a disabled RLS policy, a fault in application code, or the authenticated MCP test suite. Those checks remain outstanding.

## Authenticated MCP policy-fault review — 2026-12-10

Existing MCP-A and MCP-B fixtures remain from a prior run, and the current authenticated suite refuses to seed when those markers exist. A retry needs unique per-run markers and isolated D1 state, or a separately authorized fixture cleanup. The suite must prove a clean baseline, distinguish the intended assertion failure from setup/runtime failures, and repeat cleanly after restoration.

A permissive RLS fault may not fail this suite: the sales queries also filter explicitly on org_id. A restrictive temporary policy can produce an expected no-rows assertion failure, but it tests loss of access rather than detection of a cross-tenant leak. A meaningful leak test must target an MCP code path whose behavior depends on RLS or add an authenticated diagnostic test; it must not mistake defense-in-depth masking for successful fault detection.

The PostgreSQL DDL lock prevents a separate restricted connector from observing an uncommitted policy change. A policy change visible to the MCP process therefore requires a committed fault and explicit recovery; a process-local finally block alone cannot guarantee recovery after termination or machine failure. Before running such a test, implement and review an independent recovery watchdog, bound the exposure to this disposable branch, verify pre-fault policy identity, and prove restoration from a fresh restricted-connector connection. This review did not change any policy or run the fault.

## Authenticated restrictive policy fault — 2026-12-10

PASS on the verified disposable schema-only branch: unique per-run fixture markers and isolated local D1; full authenticated MCP baseline with clean runtime shutdown; a temporary committed restrictive SELECT policy on public.orders for step06_connector; the authenticated revenue assertion failed with the expected empty-result marker; the separate watchdog removed the temporary policy on request. The original orders policy catalog and RLS flags matched the pre-fault snapshot. A fresh restricted-connector transaction saw only company A, and no rows after rollback. The complete authenticated MCP suite then passed again with new fixtures and clean shutdown. The launcher exited 0. Fictional fixtures from the runs remain on the disposable branch.

The watchdog has a parent-disconnect trigger and a five-minute timer, but this successful run exercised its explicit restoration request, not crash, machine-loss, or network-failure recovery. This restrictive fault demonstrates detection of an availability failure, not detection of a permissive-policy cross-tenant leak. No Worker was opened or deployed.

## Permissive fault run — 2026-12-11

Authenticated baseline passed. The temporary permissive orders SELECT policy exposed company B to the restricted connector in company A context. The fault-run authenticated suite failed, but its reason was not retained, so detection through MCP is inconclusive. The watchdog failed to confirm restoration and the permissive policy remained. It was subsequently removed manually on the disposable branch. A fresh read-only check found only the original tenant_isolation policy, RLS enabled and forced, and restricted connector isolation restored. Post-restoration authenticated MCP suite was not rerun. The watchdog/harness is unsafe to reuse until its failure and result capture are investigated. Fictional fixtures remain. Worker was not opened or deployed.
