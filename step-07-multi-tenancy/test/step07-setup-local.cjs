// Local-only tests: this harness never imports or executes the setup entry point.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'step07-setup.mjs'), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert(a >= 0 && b > a, 'Expected setup functions were not found');
  return source.slice(a, b);
}
const secretMarker = 'DO_NOT_PRINT_FAKE_PASSWORD_0123456789';
const output = [];
let stage = 'initialization';
const fakeFiles = new Map();
const base = {
  Buffer, URL, console: { log: (...x) => output.push(x.join(' ')), error: (...x) => output.push(x.join(' ')) },
  root: 'mock-root', join: path.join, randomBytes: crypto.randomBytes,
  existsSync: (p) => fakeFiles.has(p),
  readFileSync: (p) => { if (!fakeFiles.has(p)) throw new Error('missing mock file'); return fakeFiles.get(p); },
  writeFileSync: (p, data, opts) => { if (opts.flag !== 'wx' || fakeFiles.has(p)) { const e = new Error('exists'); e.code = 'EEXIST'; throw e; } fakeFiles.set(p, Buffer.from(data)); },
  spawnSync,
};
async function main() {
  stage = 'pinned migration checksums';
  const manifestText = section('const migrationHashes = {', 'function checkMigrationFiles()');
  const entries = [...manifestText.matchAll(/"(\d{4}_[a-z0-9_]+\.sql)":\s*"([0-9a-f]+)"/g)];
  const migrationDir = path.join(__dirname, '..', 'db', 'migrations');
  const filenames = fs.readdirSync(migrationDir).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
  assert.deepEqual(entries.map((m) => m[1]), filenames);
  for (const [, name, pinned] of entries) {
    assert.equal(pinned.length, 64);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(migrationDir, name))).digest('hex'), pinned);
  }
  console.log('PASS: every pinned checksum matches its migration file');
  stage = 'DPAPI and password recovery';
  // Real Windows DPAPI; file IO stays in memory. No production credential is used.
  const passwordFns = vm.runInNewContext(section('function dpapi(', 'function identifier(') + '\n;({dpapi,storedPassword,passwordFile})', base);
  const t = { label: 'mock' };
  const first = passwordFns.storedPassword(t, false);
  assert.equal(first.length, 43);
  assert.notEqual(fakeFiles.get(passwordFns.passwordFile(t)).toString('utf8'), first);
  // Simulated failure occurs after storage but before CREATE ROLE.
  assert.equal(passwordFns.storedPassword(t, false), first);
  assert.equal(passwordFns.storedPassword(t, true), first);
  assert.throws(() => passwordFns.storedPassword({ label: 'missing' }, true), /no stored password/);
  console.log('PASS: local DPAPI encryption, recovery, and partial-failure reuse (mock file storage)');

  stage = 'DPAPI real temporary file';
  const temp = fs.mkdtempSync(path.join(__dirname, '.dpapi-local-'));
  const realContext = { ...base, root: temp, existsSync: fs.existsSync, readFileSync: fs.readFileSync, writeFileSync: fs.writeFileSync,
    randomBytes: () => crypto.createHash('sha256').update('local-only-fake-password-fixture').digest() };
  const realFns = vm.runInNewContext(section('function dpapi(', 'function identifier(') + '\n;({storedPassword,passwordFile})', realContext);
  const realTarget = { label: 'fake' };
  const savedFile = realFns.passwordFile(realTarget);
  try {
    const fake = realFns.storedPassword(realTarget, false);
    assert.notEqual(fs.readFileSync(savedFile).toString('utf8'), fake);
    assert.equal(realFns.storedPassword(realTarget, false), fake);
    assert.equal(realFns.storedPassword(realTarget, true), fake);
  } finally {
    if (fs.existsSync(savedFile)) fs.unlinkSync(savedFile);
    fs.rmdirSync(temp);
  }
  console.log('PASS: DPAPI recovery with real temporary file and fake password');

  stage = 'existing shared encrypted credential';
  const savedRoot = path.join(__dirname, '..');
  const savedPath = path.join(savedRoot, '.dev.vars.roles.shared.dpapi');
  assert(fs.existsSync(savedPath), 'Expected encrypted shared credential is missing');
  const savedContext = { ...base, root: savedRoot, existsSync: fs.existsSync, readFileSync: fs.readFileSync, writeFileSync: () => { throw new Error('Credential file must not be changed'); } };
  const savedFns = vm.runInNewContext(section('function dpapi(', 'function identifier(') + '\n;({storedPassword})', savedContext);
  savedFns.storedPassword({ label: 'shared' }, true);
  console.log('PASS: existing encrypted shared credential decrypts and passes local checks without changes');

  stage = 'verified TLS gate';
  const tlsFn = vm.runInNewContext(section('function assertVerifiedTls(', 'async function runTarget(') + '\n;assertVerifiedTls', { checkServerIdentity: (host, cert) => host === cert.hostname ? undefined : new Error('mismatch') });
  const stream = { encrypted: true, authorized: true, getPeerCertificate: () => ({ hostname: 'expected.example.test' }) };
  tlsFn({ connection: { stream } }, 'expected.example.test');
  assert.throws(() => tlsFn({ connection: { stream: { ...stream, authorized: false } } }, 'expected.example.test'));
  assert.throws(() => tlsFn({ connection: { stream } }, 'unexpected.example.test'));
  assert.throws(() => tlsFn({ connection: { stream: { ...stream, encrypted: false } } }, 'expected.example.test'));
  console.log('PASS: TLS gate rejects plaintext, invalid certificate and hostname mismatch');

  stage = 'endpoint and argument refusal';
  const safeTarget = { label: 'shared', project: 'steep-river-76312352', branch: 'br-spring-silence-aqx4vcdc', role: 'step07_shared_app' };
  const targets = [safeTarget, { label: 'enterprise', project: 'misty-hill-47296504', branch: 'br-old-mouse-blk5kqn6', role: 'step07_enterprise_app' }];
  function endpointNeon(_target, op) {
    if (op === 'branch') return JSON.stringify([{ id: safeTarget.branch, name: 'step-07', parent_id: 'br-mute-haze-aqhice2i', current_state: 'ready' }]);
    if (op === 'compute') return JSON.stringify([{ branch_id: safeTarget.branch, type: 'read_write', host: 'expected.example.test' }]);
    return `postgresql://neondb_owner:${secretMarker}@wrong.example.test/neondb?sslmode=verify-full`;
  }
  const routeCtx = { URL, JSON, neon: endpointNeon, targets };
  const routeFn = vm.runInNewContext(section('function arrayResult(', 'function dpapi(') + '\n;deriveOwnerConnection', routeCtx);
  assert.throws(() => routeFn(safeTarget), /Connection target mismatch/);
  // The entry point has fixed targets and rejects arbitrary CLI flags; it has no target input.
  assert(source.includes('project: "steep-river-76312352", branch: "br-spring-silence-aqx4vcdc"'));
  assert(source.includes('project: "misty-hill-47296504", branch: "br-old-mouse-blk5kqn6"'));
  const invalid = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'step07-setup.mjs'), '--target=step-06'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid arguments/);
  console.log('PASS: mismatched endpoint rejected; arbitrary --target argument rejected');

  stage = 'RLS gate and transaction';
  const tables = ['public.customers','public.categories','public.products','public.orders','public.order_items','public.tenant_registry','public.company_settings','staging.flat_sales'];
  let queries = [];
  const row = { relkind: 'r', relrowsecurity: true, relforcerowsecurity: true, owner: 'neondb_owner', policy_count: 1, matching: 1 };
  const gateCtx = { tables, expectedPolicy: 'mock', identifier: (s) => '"' + s + '"', roleDetails: async () => ({ rolcanlogin: true }) };
  const gateFns = vm.runInNewContext(section('async function rlsGate(', 'async function verifyLogin(') + '\n;({rlsGate,grant})', gateCtx);
  const good = { query: async (_q, params) => ({ rows: [{ ...row, ...(params?.[0] === 'public.tenant_registry' ? { relforcerowsecurity: false } : {}) }] }) };
  await assert.rejects(gateFns.rlsGate(good), /RLS gate failed: public.tenant_registry/);
  const transactional = { query: async (q, params) => {
    queries.push(q);
    if (q === 'BEGIN' || q === 'ROLLBACK') return { rows: [] };
    if (params?.[0] === 'public.tenant_registry') return { rows: [{ ...row, matching: 0 }] };
    return { rows: [row] };
  } };
  await assert.rejects(gateFns.grant(transactional, { role: 'app_role' }), /RLS gate failed/);
  assert(queries.includes('ROLLBACK'));
  assert(!queries.some((q) => /^GRANT\b/.test(q)));
  console.log('PASS: missing FORCE RLS or policy mismatch aborts before GRANT and rolls back');
  assert(!output.join('\n').includes(secretMarker));
  assert(!invalid.stdout.includes(secretMarker) && !invalid.stderr.includes(secretMarker));
  console.log('PASS: fake endpoint password absent from observed test output and errors');

  stage = 'direct allowlist and error sanitization';
  const unapproved = { label: 'enterprise', project: 'unapproved-project', branch: 'unapproved-branch', role: 'step07_enterprise_app' };
  const arbitraryNeon = (_target, op) => {
    if (op === 'branch') return JSON.stringify([{ id: unapproved.branch, name: 'main', current_state: 'ready' }]);
    if (op === 'compute') return JSON.stringify([{ branch_id: unapproved.branch, type: 'read_write', host: 'expected.example.test' }]);
    return `postgresql://neondb_owner:${secretMarker}@expected.example.test/neondb?sslmode=verify-full`;
  };
  const direct = vm.runInNewContext(section('function arrayResult(', 'function dpapi(') + '\n;deriveOwnerConnection', { URL, JSON, neon: arbitraryNeon, targets });
  let refused = false;
  try { direct(unapproved); } catch { refused = true; }
  if (refused) console.log('PASS: direct target validator rejects unapproved project and branch');
  else { console.log('FAIL: direct target validator has no independent allowlist check'); process.exitCode = 1; }

  const errorHandler = source.slice(source.lastIndexOf('} catch (error) {'));
  assert(!errorHandler.includes('error.message'));
  const lines = errorHandler.split('\n');
  const sanitizer = lines.find((line) => line.trim().startsWith('const code = typeof error?.code'));
  const printer = lines.find((line) => line.trim().startsWith('console.error(`STOP:'));
  assert(sanitizer && printer, 'Expected fixed error handler was not found');
  const errorContext = { error: Object.assign(new Error('Unsafe ' + secretMarker), { code: 'ZZ999' }), stage: 'shared setup', console: { error: (s) => output.push(s) } };
  vm.runInNewContext('(function(){' + sanitizer + '\n' + printer + '})()', errorContext);
  assert(!output.join('\n').includes(secretMarker));
  assert(output.at(-1) === 'STOP: shared setup failed (code ZZ999).');
  errorContext.error.code = secretMarker;
  vm.runInNewContext('(function(){' + sanitizer + '\n' + printer + '})()', errorContext);
  assert(output.at(-1) === 'STOP: shared setup failed.');
  console.log('PASS: injected fake password removed from message and unsafe error code');
}
main().catch((e) => { console.error('FAIL: stage:', stage, 'error type:', e?.name ?? 'unknown', 'code:', e?.code ?? 'none'); process.exitCode = 1; });
