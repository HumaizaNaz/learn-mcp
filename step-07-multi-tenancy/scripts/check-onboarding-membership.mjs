import assert from 'node:assert/strict';import {membershipQuery,verifyMembership} from '../db/onboarding-membership.mjs';
assert.throws(()=>membershipQuery("bad' OR 1=1--",'user'),/Invalid/);
assert.throws(()=>membershipQuery('org','bad:input'),/Invalid/);
assert.match(membershipQuery('org_123','user-456'),/member/);
const output = role => () => JSON.stringify([{results:role ? [{role}] : []}]);
verifyMembership('org_123','user-456',output('owner'));
verifyMembership('org_123','user-456',output('admin'));
assert.throws(()=>verifyMembership('org_123','user-456',output('member')),/owner or admin/);
assert.throws(()=>verifyMembership('org_123','user-456',output(null)),/owner or admin/);
let rejected=false;try{verifyMembership('nonexistent_test_org','nonexistent_test_user')}catch{rejected=true}
assert.equal(rejected,true);console.log('PASS: invalid identifiers and non-member onboarding rejected.');
