// Guarded disposable-branch launcher supplies credentials and verifies endpoints.
import { fork, spawn } from 'node:child_process';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
const owner = new pg.Client({connectionString:process.env.MCP_TEST_OWNER_URL, connectionTimeoutMillis:15000});
const connector = new pg.Client({connectionString:process.env.MCP_TEST_CONNECTOR_URL, connectionTimeoutMillis:15000});
const name='codex_fault_orders_allow_20261211';
const token=randomBytes(6).toString('hex');
const file=`test/mcp-fault-${token}.integration.test.ts`;
const config=`vitest.fault-${token}.config.ts`;
const assert=(v,m)=>{if(!v)throw Error(m)};
let watchdog, planted=false, stage='preflight', connectedOwner=false, connectedConnector=false;
const send = value => { if (watchdog?.connected) watchdog.send(value); };
function message(child, target, timeout=350000) { return new Promise((resolve,reject)=>{ const timer=setTimeout(()=>{cleanup();reject(Error('watchdog timeout'))},timeout); const onMessage=m=>{if(m===target){cleanup();resolve()} else if(m==='watchdog-failed'||m==='restore-failed'){cleanup();reject(Error('watchdog failure'))}}; const onExit=()=>{cleanup();reject(Error('watchdog exited'))}; function cleanup(){clearTimeout(timer);child.off('message',onMessage);child.off('exit',onExit)} child.on('message',onMessage);child.on('exit',onExit); }); }
async function runSuite(which) {
  let source=await readFile('test/mcp-isolation.integration.test.ts','utf8');
  source=source.replaceAll('MCP-A',`F${token}${which}A`).replaceAll('MCP-B',`F${token}${which}B`);
  const assertion='expect(revenue.structuredContent.rows).toEqual([{ month: "2025-01", revenue: total }]);';
  assert(source.includes(assertion),'assertion missing');
  source=source.replace(assertion,`expect(revenue.structuredContent.rows.length, "EXPECTED_POLICY_FAULT_EMPTY_REVENUE").toBeGreaterThan(0);\n      ${assertion}`);
  await writeFile(file,source);
  return new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,['node_modules/vitest/vitest.mjs','run','--config',config,'--no-file-parallelism'],{env:process.env,stdio:['ignore','pipe','pipe']});
    let output=''; for(const stream of [p.stdout,p.stderr]) stream.on('data', chunk=>{output+=chunk.toString(); if(output.length>1000000)output=output.slice(-1000000)});
    p.on('error',reject); p.on('close',(code,signal)=>resolve({code,signal,output}));
  });
}
async function policies(){return (await owner.query("SELECT policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND tablename='orders' ORDER BY policyname")).rows}
try {
  assert(process.env.MCP_ISOLATION_APPROVED==='verified-disposable-branch' && process.env.MCP_TEST_OWNER_URL && process.env.MCP_TEST_CONNECTOR_URL,'guard');
  await owner.connect(); connectedOwner=true; await connector.connect(); connectedConnector=true;
  const id=await connector.query("SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  assert(id.rows[0]?.name==='step06_connector'&&!id.rows[0].rolsuper&&!id.rows[0].rolbypassrls,'connector identity');
  const flags=await owner.query("SELECT relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='public.orders'::regclass");
  assert(flags.rows[0]?.relrowsecurity&&flags.rows[0].relforcerowsecurity&&flags.rows[0].owner!=='step06_connector','RLS flags');
  const original=JSON.stringify(await policies()); assert(!original.includes(name),'fault already present');
  await writeFile(config,`import { defineConfig } from "vitest/config";\nimport { cloudflareTest } from "@cloudflare/vitest-plugin";\nexport default defineConfig({plugins:[cloudflareTest({config:false,main:"./src/index.ts",remoteBindings:false,miniflare:{compatibilityDate:"2026-12-04",d1Databases:{AUTH_DB:"mcp-fault-${token}"},bindings:{DATABASE_URL:process.env.MCP_TEST_CONNECTOR_URL,MCP_TEST_OWNER_URL:process.env.MCP_TEST_OWNER_URL}}})],test:{include:["${file}"],fileParallelism:false}});\n`);
  stage='clean authenticated baseline'; const before=await runSuite('baseline');
  if (before.code !== 0 || !before.output.includes('1 passed (1)')) {
    console.log('Baseline exit:', before.code, 'signal:', before.signal);
    for (const line of before.output.split(/\\r?\\n/)) if (line.includes('STAGE START:') || line.includes('STAGE PASS:') || line.includes('STAGE FAIL:') || line.includes('Test Files') || line.includes('Tests ')) console.log(line);
  }
  assert(before.code===0 && before.output.includes('1 passed (1)'),'baseline failed'); console.log('PASS: authenticated MCP baseline and runtime shutdown.');
  stage='watchdog and fault'; watchdog=fork('scripts/mcp-permissive-watchdog.mjs',[],{env:process.env,stdio:['ignore','ignore','ignore','ipc']});
  const armed=message(watchdog,'planted'); await armed; planted=true;
  const current=await policies(); assert(current.some(p=>p.policyname===name&&p.permissive==='PERMISSIVE'&&p.cmd==='SELECT'&&p.qual==='true'),'fault not present');
  stage='restricted connector leak check';
  await connector.query('BEGIN READ ONLY');
  await connector.query("SELECT set_config('app.tenant_id',$1,true)",['rls-test-company-a']);
  const leak=await connector.query('SELECT org_id FROM public.orders WHERE org_id IN ($1,$2) GROUP BY org_id',['rls-test-company-a','rls-test-company-b']);
  await connector.query('ROLLBACK');
  assert(leak.rows.some(r=>r.org_id==='rls-test-company-b'),'connector did not expose B');
  console.log('PASS: restricted connector detects company B under permissive policy fault.');
  stage='fault detection'; const fault=await runSuite('fault');
  assert(fault.signal===null,'fault suite interrupted');
  if (fault.code===0 && fault.output.includes('1 passed (1)')) console.log('RESULT: authenticated MCP suite passed despite permissive policy fault.');
  else console.log('RESULT: authenticated MCP suite failed under permissive policy; cause requires review.');
  stage='watchdog restore'; const restored=message(watchdog,'restored'); send('restore'); await restored; planted=false;
  assert(JSON.stringify(await policies())===original,'policy differs from pre-test state');
  const after=await owner.query("SELECT relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='public.orders'::regclass"); assert(JSON.stringify(after.rows)===JSON.stringify(flags.rows),'flags differ');
  await connector.query('BEGIN READ ONLY');
  await connector.query("SELECT set_config('app.tenant_id',$1,true)",['rls-test-company-a']);
  const visible=await connector.query('SELECT org_id,count(*)::int AS n FROM public.orders GROUP BY org_id');
  await connector.query('ROLLBACK');
  assert(visible.rows.length===1&&visible.rows[0].org_id==='rls-test-company-a'&&visible.rows[0].n>0,'connector isolation after restore');
  assert((await connector.query('SELECT count(*)::int AS n FROM public.orders')).rows[0].n===0,'context reset');
  console.log('PASS: original policy, flags, restricted connector isolation and rollback confirmed.');
  stage='post-restoration authenticated suite'; const final=await runSuite('restored');
  assert(final.code===0 && final.output.includes('1 passed (1)'),'post-restoration suite failed');
  console.log('PASS: authenticated MCP suite passes after restoration.');
} catch(e) { console.error(`STOP: ${stage}; test inconclusive.`); process.exitCode=1; }
finally {
  if (watchdog?.connected) {
    try { const cleanup = message(watchdog, 'restored', 20000); send('restore'); await cleanup; planted=false; }
    catch { console.error('STOP: watchdog restoration not confirmed; inspect disposable branch.'); process.exitCode=1; }
  }
  if (planted) console.error('STOP: watchdog restoration not confirmed; inspect disposable branch.');
  await connector.end().catch(()=>{}); await owner.end().catch(()=>{});
  await unlink(file).catch(()=>{}); await unlink(config).catch(()=>{});
}



