import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ACCOUNT = '0ab7ce2c4c77c78693297130f005e799';
const CA_ID = '6b790e31-8552-4668-af20-d3510b0b4c63';
const CA_SHA256 = '96BCEC06264976F37460779ACF28C5A7CFE8A3C0AAE11A8FFCEE05C0BDDF08C6';
const TARGETS = Object.freeze([
  { label: 'shared', name: 'learn-mcp-step07-shared', project: 'steep-river-76312352', branch: 'br-spring-silence-aqx4vcdc', role: 'step07_shared_app' },
  { label: 'enterprise', name: 'learn-mcp-step07-enterprise', project: 'misty-hill-47296504', branch: 'br-old-mouse-blk5kqn6', role: 'step07_enterprise_app' },
]);
class SafeFailure extends Error { constructor(stage, status) { super(stage); this.stage = stage; this.status = Number.isInteger(status) ? status : undefined; } }
function invoke(file, args, options = {}) {
  const r = spawnSync(file, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 75000, ...options });
  if (r.error || r.status !== 0) throw new SafeFailure('local credential or endpoint lookup');
  return r.stdout.trim();
}
function tokenFromWrangler() {
  const r = invoke(process.execPath, [join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'auth', 'token', '--json'], { env: { ...process.env, WRANGLER_LOG: 'none', WRANGLER_LOG_SANITIZE: 'true', WRANGLER_WRITE_LOGS: 'false' } });
  const value = JSON.parse(r);
  if (typeof value.token !== 'string' || !value.token) throw new SafeFailure('Wrangler token lookup');
  return value.token;
}
function endpointFor(t) {
  const cmd = `neon postgres computes list --project-id ${t.project} --branch ${t.branch} --output json --no-analytics`;
  const raw = invoke('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd]);
  const data = JSON.parse(raw); const rows = Array.isArray(data) ? data : data.endpoints;
  const selected = rows.filter((x) => x.branch_id === t.branch && x.type === 'read_write');
  if (selected.length !== 1 || typeof selected[0].host !== 'string' || selected[0].host.includes('-pooler.') || !selected[0].host.endsWith('.neon.tech')) throw new SafeFailure(`${t.label} direct endpoint verification`);
  return selected[0].host;
}
function readPassword(t) {
  const encrypted = readFileSync(join(ROOT, `.dev.vars.roles.${t.label}.dpapi`));
  const code = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $x=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($x))";
  const result = invoke('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { input: encrypted.toString('base64') });
  const password = Buffer.from(result, 'base64').toString('utf8');
  if (!/^[A-Za-z0-9_-]{43}$/.test(password)) throw new SafeFailure(`${t.label} credential recovery`);
  return password;
}
function apiClient(token) {
  return async (method, path, body) => {
    let response;
    try { response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) }); }
    catch { throw new SafeFailure('Cloudflare request'); }
    if (!response.ok) throw new SafeFailure('Cloudflare request', response.status);
    let data; try { data = await response.json(); } catch { throw new SafeFailure('Cloudflare response'); }
    if (!data?.success) throw new SafeFailure('Cloudflare response');
    return data;
  };
}
async function listConfigs(api) {
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const x = await api('GET', `/hyperdrive/configs?page=${page}&per_page=100`);
    if (!Array.isArray(x.result)) throw new SafeFailure('Hyperdrive list');
    out.push(...x.result);
    const total = x.result_info?.total_count;
    if (Number.isInteger(total) ? out.length >= total : x.result.length < 100) return out;
  }
  throw new SafeFailure('Hyperdrive pagination');
}
function publicConfigs(configs) { return configs.filter((x) => TARGETS.some((t) => t.name === x.name)).map((x) => ({ name: x.name, id: x.id })); }
export async function runSetup({ api, getEndpoint, getPassword, fingerprint, log, wait = async () => {} }) {
  let currentStage = 'preflight';
  try {
    const cert = (await api('GET', `/mtls_certificates/${CA_ID}`)).result;
    if (cert?.id !== CA_ID || cert.ca !== true || fingerprint(cert.certificates) !== CA_SHA256) throw new SafeFailure('CA fingerprint verification');
    const configs = await listConfigs(api);
    const existing = publicConfigs(configs);
    if (existing.length) { log('Existing Step 07 config(s): ' + JSON.stringify(existing)); return { ok: false, existing: true }; }
    // Resolve both origins and recover both credentials before the first write.
    const origins = TARGETS.map((t) => ({ ...t, host: getEndpoint(t), password: getPassword(t) }));
    currentStage = 'CA enablement';
    const bind = (await api('POST', '/hyperdrive/mtls/bind', { mtls_certificate_id: CA_ID, enabled: true })).result;
    if (!bind || bind.mtls_certificate_id !== CA_ID || !['active', 'pending_deployment'].includes(bind.binding_status)) throw new SafeFailure('CA enablement');
    if (bind.binding_status === 'pending_deployment') await wait();
    for (const t of origins) {
      currentStage = `${t.label} config creation`;
      const created = (await api('POST', '/hyperdrive/configs', { name: t.name, origin: { scheme: 'postgres', host: t.host, port: 5432, database: 'neondb', user: t.role, password: t.password }, caching: { disabled: true }, mtls: { ca_certificate_id: CA_ID, sslmode: 'verify-full' } })).result;
      if (!created?.id || created.name !== t.name) throw new SafeFailure(currentStage);
      currentStage = `${t.label} read-back`;
      const v = (await api('GET', `/hyperdrive/configs/${created.id}`)).result;
      if (!v || v.id !== created.id || v.name !== t.name || v.origin?.host !== t.host || v.origin?.user !== t.role || v.origin?.database !== 'neondb' || v.origin?.port !== 5432 || v.caching?.disabled !== true || v.mtls?.ca_certificate_id !== CA_ID || v.mtls?.sslmode !== 'verify-full') throw new SafeFailure(currentStage);
      log(`${t.label}: created and verified id=${created.id}`);
    }
    return { ok: true };
  } catch (error) {
    const status = error instanceof SafeFailure && error.status ? ` (HTTP ${error.status})` : '';
    log(`STOP: ${currentStage} failed${status}.`);
    try { log('Read-only config list after failure: ' + JSON.stringify(publicConfigs(await listConfigs(api)))); }
    catch { log('Read-only config list after failure unavailable.'); }
    return { ok: false };
  }
}
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) { console.log('Offline dry run: would verify CA and duplicates, enable CA, then create and verify two Step 07 Hyperdrive configs.'); return; }
  if (args.length !== 1 || args[0] !== '--apply') { console.error('Invalid arguments.'); process.exitCode = 1; return; }
  let api;
  try {
    const token = tokenFromWrangler(); api = apiClient(token);
    const result = await runSetup({ api, getEndpoint: endpointFor, getPassword: readPassword, fingerprint: (pem) => new X509Certificate(pem).fingerprint256.replaceAll(':', ''), log: (s) => console.log(s), wait: () => new Promise((resolveWait) => setTimeout(resolveWait, 15000)) });
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.error('STOP: local preflight failed; details suppressed.');
    if (api) { try { console.log('Read-only config list after failure: ' + JSON.stringify(publicConfigs(await listConfigs(api)))); } catch { console.log('Read-only config list after failure unavailable.'); } }
    else console.log('Read-only config list after failure unavailable: no token.');
    process.exitCode = 1;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
