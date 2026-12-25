import { test } from 'vitest';
import assert from 'node:assert/strict';
import { runSetup } from '../scripts/step07-hyperdrive.mjs';

const CA = '6b790e31-8552-4668-af20-d3510b0b4c63';
const SHA = '96BCEC06264976F37460779ACF28C5A7CFE8A3C0AAE11A8FFCEE05C0BDDF08C6';
const fakePassword = 'local-fake-secret-never-print';
function fixture({ duplicate = false, failBind = false, failCreate = false, badFingerprint = false } = {}) {
  const calls = [], logs = [], created = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (path.startsWith('/mtls_certificates/')) return { result: { id: CA, ca: true, certificates: 'fake-public-cert' } };
    if (method === 'GET' && path.startsWith('/hyperdrive/configs?')) return { result: [...(duplicate ? [{ id: 'existing', name: 'learn-mcp-step07-shared' }] : []), ...created], result_info: { total_count: (duplicate ? 1 : 0) + created.length } };
    if (path === '/hyperdrive/mtls/bind') { if (failBind) throw new Error(fakePassword); return { result: { mtls_certificate_id: CA, binding_status: 'active' } }; }
    if (method === 'POST' && path === '/hyperdrive/configs') {
      if (failCreate) throw new Error(fakePassword);
      const value = { id: 'mock-' + (created.length + 1), ...body }; created.push(value); return { result: value };
    }
    if (method === 'GET' && path.startsWith('/hyperdrive/configs/')) return { result: created.find((x) => path.endsWith(x.id)) };
    throw new Error('unexpected mock route');
  };
  return { calls, logs, run: () => runSetup({ api, getEndpoint: (t) => t.label + '.neon.tech', getPassword: () => fakePassword, fingerprint: () => badFingerprint ? 'bad' : SHA, log: (s) => logs.push(s) }) };
}
test('creates two configs with verified CA, direct origins and safe TLS settings', async () => {
  const f = fixture(); assert.equal((await f.run()).ok, true);
  const posts = f.calls.filter((x) => x.path === '/hyperdrive/configs' && x.method === 'POST');
  assert.equal(posts.length, 2);
  for (const p of posts) { assert.equal(p.body.mtls.sslmode, 'verify-full'); assert.equal(p.body.mtls.ca_certificate_id, CA); assert.equal(p.body.caching.disabled, true); assert.equal(p.body.origin.password, fakePassword); }
  assert(!f.logs.join('\n').includes(fakePassword));
});
test('existing config stops before any writes', async () => {
  const f = fixture({ duplicate: true }); assert.equal((await f.run()).ok, false);
  assert(!f.calls.some((x) => x.method === 'POST'));
});
test('CA mismatch stops before writes and lists configs', async () => {
  const f = fixture({ badFingerprint: true }); assert.equal((await f.run()).ok, false);
  assert(!f.calls.some((x) => x.method === 'POST'));
  assert(f.calls.some((x) => x.path.startsWith('/hyperdrive/configs?')));
});
test('CA enablement failure stops and lists configs, without error text', async () => {
  const f = fixture({ failBind: true }); assert.equal((await f.run()).ok, false);
  assert(!f.calls.some((x) => x.path === '/hyperdrive/configs' && x.method === 'POST'));
  assert.equal(f.calls.filter((x) => x.path.startsWith('/hyperdrive/configs?')).length, 2);
  assert(!f.logs.join('\n').includes(fakePassword));
});
test('first create failure stops before second creation and lists configs', async () => {
  const f = fixture({ failCreate: true }); assert.equal((await f.run()).ok, false);
  assert.equal(f.calls.filter((x) => x.path === '/hyperdrive/configs' && x.method === 'POST').length, 1);
  assert.equal(f.calls.filter((x) => x.path.startsWith('/hyperdrive/configs?')).length, 2);
  assert(!f.logs.join('\n').includes(fakePassword));
});
