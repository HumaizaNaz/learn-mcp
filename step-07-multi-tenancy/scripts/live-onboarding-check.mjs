// Creates one fictional test account and company; secrets and tokens remain in memory.
import {randomBytes,createHash} from 'node:crypto';
const base='https://learn-mcp-step-06.humaiza-mcp.workers.dev';
const suffix=randomBytes(8).toString('hex');let stage='registration';
const assert=(v,m)=>{if(!v)throw Error(m)};
async function req(path,init={}){return fetch(base+path,{...init,redirect:'manual',signal:AbortSignal.timeout(25000)})}
async function json(r){assert(r.ok,`HTTP ${r.status}`);return r.json()}
async function authorizationLocation(r){
 let target;
 if(r.status===302) target=r.headers.get('location');
 else if(r.status===200 && (r.headers.get('content-type')||'').includes('json')) {
   const body=await r.json();
   if(body.redirect===true && typeof body.url==='string') target=body.url;
 }
 assert(target,`HTTP ${r.status}`);
 const location=new URL(target,base);
 assert(location.origin===base,'unexpected redirect');
 return location;
}
const post=(path,body,cookie='')=>req(path,{method:'POST',headers:{'content-type':'application/json',origin:base,...(cookie?{cookie}:{})},body:JSON.stringify(body)});
try{
 const registration=await json(await post('/api/auth/oauth2/register',{client_name:'Stockroom fictional verification',redirect_uris:['http://127.0.0.1:4321/callback'],token_endpoint_auth_method:'none',grant_types:['authorization_code'],response_types:['code']}));
 stage='account signup';const signup=await post('/api/auth/sign-up/email',{name:'Fictional Step 06 Test',email:`step06-${suffix}@example.test`,password:randomBytes(24).toString('base64url')});const cookie=signup.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');const user=await json(signup);assert(cookie&&user.user?.id,'signup response');
 stage='company creation';const org=await json(await post('/api/auth/organization/create',{name:'Fictional Stockroom Test',slug:`stockroom-test-${suffix}`},cookie));assert(org.id,'company response');
 console.log('PASS: live fictional account and company created.');
 stage='OAuth authorization redirect';const verifier=randomBytes(48).toString('base64url');const challenge=createHash('sha256').update(verifier).digest('base64url');const params=new URLSearchParams({response_type:'code',client_id:registration.client_id,redirect_uri:'http://127.0.0.1:4321/callback',scope:'openid profile',state:'live-test',code_challenge:challenge,code_challenge_method:'S256',resource:`${base}/mcp`});const auth=await req(`/api/auth/oauth2/authorize?${params}`,{headers:{cookie}});const location=await authorizationLocation(auth);stage='OAuth redirect destination';assert(location.pathname==='/consent',location.pathname==='/choose-company'?'company selection required':location.pathname==='/sign-in'?'sign-in required':'unexpected redirect');stage='OAuth consent';const consent=await json(await post('/api/auth/oauth2/consent',{accept:true,oauth_query:location.search.slice(1)},cookie));const code=new URL(consent.url).searchParams.get('code');assert(code,'authorization code missing');stage='OAuth token';const token=await json(await req('/api/auth/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',origin:base},body:new URLSearchParams({grant_type:'authorization_code',client_id:registration.client_id,code,redirect_uri:'http://127.0.0.1:4321/callback',code_verifier:verifier,resource:`${base}/mcp`})}));assert(token.access_token,'token missing');console.log('PASS: live OAuth authorization completed.');
 stage='MCP access';const response=await req('/mcp',{method:'POST',headers:{authorization:`Bearer ${token.access_token}`,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_orders',arguments:{}}})});assert(response.status===200,`MCP HTTP ${response.status}`);const raw=await response.text();const line=raw.split('\n').find(x=>x.startsWith('data:'));const body=JSON.parse(line?line.slice(5).trim():raw);assert(!body.error&&!body.result?.isError&&Array.isArray(body.result?.structuredContent?.orders),'MCP tool error');console.log('PASS: authenticated MCP list_orders responds for fictional company.');
 // IDs are non-secret and are needed by the approved operator-only seed command.
 console.log(JSON.stringify({orgId:org.id,userId:user.user.id}));
}catch(e){const safe=/^HTTP \d+$|^company selection required$|^sign-in required$|^unexpected redirect$|^authorization code missing$|^token missing$/;console.error(`STOP: ${stage} failed; live fixtures may exist. ${safe.test(e.message)?e.message:'Inspect safely before retrying.'}`);process.exitCode=1}
