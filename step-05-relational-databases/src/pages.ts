// Draft UI for the OAuth flow. These pages are deliberately not mounted yet.
const shell = (title: string, body: string, script: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#182437}label{display:block;margin:1rem 0}input,select,button{font:inherit;padding:.6rem}input,select{display:block;width:100%;box-sizing:border-box}button{margin:.5rem .5rem .5rem 0}#error{color:#a32121;white-space:pre-wrap}</style></head><body><main><h1>${title}</h1>${body}<p id="error" role="alert"></p></main><script>${commonScript}${script}</script></body></html>`;

const commonScript = `
const params = new URLSearchParams(location.search);
const allowed = new Set(['sig','ba_param', ...params.getAll('ba_param')]);
const oauthQuery = new URLSearchParams([...params].filter(([key]) => allowed.has(key))).toString();
const error = document.getElementById('error');
async function api(path, body) {
 const response = await fetch('/api/auth' + path, {method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
 const data = await response.json().catch(() => ({}));
 if (!response.ok) throw new Error(data.message || data.error_description || data.error || 'Request failed');
 return data;
}
function fail(e){ error.textContent = e instanceof Error ? e.message : 'Request failed'; }
function go(data){if(!data.url) throw new Error('No redirect returned'); location.assign(data.url);}
`;

export function signInPage(): string {
  return shell("Sign in", `<p>Sign in or create an account to connect your notes.</p><form id="form"><label>Name (for new accounts)<input name="name" maxlength="100"></label><label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" minlength="8" required></label><button type="submit">Sign in</button><button type="button" id="signup">Create account</button></form>`, `
const form = document.getElementById('form');
async function submit(signup){try{error.textContent='';const values=new FormData(form);const body={email:values.get('email'),password:values.get('password'),oauth_query:oauthQuery};if(signup){body.name=values.get('name');if(!body.name)throw new Error('Enter your name to create an account');}const data=await api(signup?'/sign-up/email':'/sign-in/email',body);go(data);}catch(e){fail(e);}}
form.addEventListener('submit',e=>{e.preventDefault();submit(false)});document.getElementById('signup').addEventListener('click',()=>submit(true));`);
}

export function chooseCompanyPage(): string {
  return shell("Choose a company", `<p>Select the company for this connection. A personal company is created for a new account.</p><label>Company<select id="companies"></select></label><button id="continue">Continue</button>`, `
const select=document.getElementById('companies');
async function load(){const r=await fetch('/api/auth/organization/list',{credentials:'same-origin'});if(!r.ok)throw new Error('Could not load companies');let companies=await r.json();if(!companies.length){await api('/organization/create',{name:'Personal company',slug:'personal-'+crypto.randomUUID()});const next=await fetch('/api/auth/organization/list',{credentials:'same-origin'});if(!next.ok)throw new Error('Could not load the personal company');companies=await next.json();}select.replaceChildren();for(const org of companies){const option=document.createElement('option');option.value=org.id;option.textContent=org.name;select.append(option);}document.getElementById('continue').disabled=!companies.length;}
document.getElementById('continue').onclick=async()=>{try{await api('/organization/set-active',{organizationId:select.value});go(await api('/oauth2/continue',{postLogin:true,oauth_query:oauthQuery}));}catch(e){fail(e);}};load().catch(fail);`);
}

export function consentPage(): string {
  return shell("Connect your notes", `<p id="request">Review this connection before continuing.</p><p id="client"></p><p id="redirect"></p><p id="scopes"></p><button id="allow">Allow</button><button id="deny">Deny</button>`, `
document.getElementById('client').textContent='Client ID: '+(params.get('client_id')||'unknown');
document.getElementById('redirect').textContent='Redirect: '+(params.get('redirect_uri')||'unknown');
document.getElementById('scopes').textContent='Requested scopes: '+(params.get('scope')||'none');
for(const [id,accept] of [['allow',true],['deny',false]])document.getElementById(id).onclick=async()=>{try{go(await api('/oauth2/consent',{accept,oauth_query:oauthQuery}));}catch(e){fail(e);}};`);
}
