// Supplemental structural mutation checks; these do not replace a database data matrix.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const sql = await readFile('src/order-queries.ts','utf8');
const policy = await readFile('db/migrations/0005_tenant_rls.sql','utf8');
const index = await readFile('src/index.ts','utf8');
const hasTenantPredicate = s => /FROM public\.orders o\s+WHERE o\.org_id = \$1/.test(s);
const hasExplicitCheck = s => /WITH CHECK \(org_id = NULLIF\(current_setting/.test(s);
const scopedCalls = s => (s.match(/await forTenant\(env\.HYPERDRIVE\.connectionString, tenant/g) ?? []).length === 5;
for (const [label, check, source, mutant] of [
  ['order tenant predicate', hasTenantPredicate, sql, sql.replace('WHERE o.org_id = $1 AND', 'WHERE')],
  ['explicit WITH CHECK', hasExplicitCheck, policy, policy.replace('WITH CHECK (org_id = NULLIF(current_setting', 'CHECK_REMOVED (org_id = NULLIF(current_setting')],
  ['tenant transaction helper', scopedCalls, index, index.replace('await forTenant(env.HYPERDRIVE.connectionString, tenant', 'await unsafeQuery(env.HYPERDRIVE.connectionString, tenant')],
]) {
  assert.equal(check(source), true, `${label} baseline missing`);
  assert.notEqual(mutant, source, `${label} mutation not applied`);
  assert.equal(check(mutant), false, `${label} mutation not detected`);
  console.log(`PASS: structural check detects planted ${label} mutation.`);
}
console.log('LIMITATION: structural checks do not establish behavioral isolation or detect arbitrary equivalent source changes.');
