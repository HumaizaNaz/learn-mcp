// Operator-only D1 identity check for onboarding; never called by an MCP tool.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import { membershipQuery } from './membership-query.mjs';
export { membershipQuery } from './membership-query.mjs';
export function verifyMembership(orgId,userId, execute = execFileSync) {
  const query=membershipQuery(orgId,userId);
  const cli=fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js',import.meta.url));
  const output=execute(process.execPath,[cli,'d1','execute','AUTH_DB','--remote','--json','--command',query],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
  const result=JSON.parse(output);
  const rows=result?.[0]?.results;
  if (!Array.isArray(rows) || rows.length!==1 || !['owner','admin'].includes(rows[0].role)) throw new Error('A current owner or admin membership is required');
}
