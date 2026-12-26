const shell = (title: string, body: string, script: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Stockroom</title><style>*{box-sizing:border-box}body{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f3f6fa;color:#172c3e}main{width:min(100%,32rem);background:#fff;border:1px solid #dbe3ea;border-radius:18px;box-shadow:0 14px 40px #18304712;padding:clamp(24px,5vw,40px)}.brand{color:#137c72;font-size:.8rem;font-weight:800;letter-spacing:.12em;text-transform:uppercase}h1{font-size:1.8rem;line-height:1.2;margin:.6rem 0}p{color:#526478}label{display:block;font-weight:600;margin:1rem 0}input,select,button{font:inherit;padding:.7rem .8rem;border-radius:8px}input,select{display:block;width:100%;margin-top:.35rem;border:1px solid #aabac9;background:#fff}button{border:0;background:#087b70;color:white;font-weight:700;cursor:pointer;margin:.5rem .5rem .5rem 0}button:disabled{opacity:.5;cursor:not-allowed}button.secondary{background:#e5efed;color:#075e56}a{color:#087b70}#error:not(:empty){color:#9b2525;background:#fff2f1;border:1px solid #f3c7c4;padding:.75rem;border-radius:8px;white-space:pre-wrap}</style></head><body><main><div class="brand">Stockroom · Secure connection</div><h1>${title}</h1>${body}<p id="error" role="alert"></p></main><script>${commonScript}${script}</script></body></html>`;

const commonScript = `
const params = new URLSearchParams(location.search);
const allowed = new Set(['sig','ba_param', ...params.getAll('ba_param')]);
const oauthQuery = new URLSearchParams([...params].filter(([key]) => allowed.has(key))).toString();
const error = document.getElementById('error');
async function api(path, body) {
 let response; try { response = await fetch('/api/auth' + path, {method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)}); } catch { throw new Error('Connection failed. Check your internet connection and try again.'); }
 const data = await response.json().catch(() => ({}));
 if (!response.ok) throw new Error(data.message || data.error_description || data.error || 'Request failed');
 return data;
}
function fail(e){ error.textContent = e instanceof Error ? e.message : 'Request failed'; }
function go(data){if(!data.url) throw new Error('No redirect returned'); location.assign(data.url);}
`;

export function signInPage(): string {
  return shell("Sign in", `<p>Sign in or create an account to connect Stockroom. You will choose your company next.</p><form id="form"><label>Name (for new accounts)<input name="name" maxlength="100" autocomplete="name"></label><label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="8" autocomplete="current-password" required></label><button type="submit">Sign in</button><button type="button" id="signup" class="secondary">Create account</button></form>`, `
const form = document.getElementById('form');
async function submit(signup){try{error.textContent='';if(!form.reportValidity())return;const values=new FormData(form);const body={email:values.get('email'),password:values.get('password'),oauth_query:oauthQuery};if(signup){body.name=values.get('name');if(!body.name)throw new Error('Enter your name to create an account');}const data=await api(signup?'/sign-up/email':'/sign-in/email',body);go(data);}catch(e){fail(e);}}
form.addEventListener('submit',e=>{e.preventDefault();submit(false)});document.getElementById('signup').addEventListener('click',()=>submit(true));`);
}

export function chooseCompanyPage(): string {
  return shell("Choose a company", `<p>Select the company for this connection. Your account can only access companies you belong to.</p><p id="account" role="status">Checking your account…</p><button id="switch-account" class="secondary" type="button">Sign in with another account</button><p><a href="/invitations" target="_blank" rel="noopener">View invitations</a></p><label>Company<select id="companies" disabled><option>Loading companies…</option></select></label><button id="continue" disabled>Continue</button><button id="retry" class="secondary" type="button" hidden>Retry loading companies</button>`, `
const select=document.getElementById('companies');
const nextButton=document.getElementById('continue');const retry=document.getElementById('retry');
const account=document.getElementById('account');
fetch('/api/auth/get-session',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(session=>{account.textContent=session?.user?.email?'Signed in as '+session.user.email:'Your session has expired. Start the connection again.';}).catch(()=>{account.textContent='Could not check the signed-in account.';});
document.getElementById('switch-account').onclick=async()=>{try{error.textContent='';await api('/sign-out',{});location.assign('/sign-in?'+oauthQuery);}catch(e){fail(e);}};
async function load(){error.textContent='';select.disabled=true;nextButton.disabled=true;retry.hidden=true;try{let r;try{r=await fetch('/api/auth/organization/list',{credentials:'same-origin'});}catch{throw new Error('Could not reach the server. Check your connection and retry.');}if(!r.ok)throw new Error(r.status===401?'Your session expired. Start the connection again.':'Could not load companies. Please retry.');let companies=await r.json();if(!companies.length){await api('/organization/create',{name:'Personal company',slug:'personal-'+crypto.randomUUID()});try{r=await fetch('/api/auth/organization/list',{credentials:'same-origin'});}catch{throw new Error('Could not reach the server. Check your connection and retry.');}if(!r.ok)throw new Error('Could not load companies. Please retry.');companies=await r.json();}select.replaceChildren();for(const org of companies){const option=document.createElement('option');option.value=org.id;option.textContent=org.name;select.append(option);}if(!companies.length)throw new Error('No companies available for this account.');select.disabled=false;nextButton.disabled=false;}catch(e){retry.hidden=false;fail(e);}}
retry.onclick=load;nextButton.onclick=async()=>{nextButton.disabled=true;error.textContent='';try{await api('/organization/set-active',{organizationId:select.value});go(await api('/oauth2/continue',{postLogin:true,oauth_query:oauthQuery}));}catch(e){fail(e);nextButton.disabled=false;}};load();`);
}

export function invitationsPage(verificationAvailable = false): string {
  return shell("Company invitations", `<p>Sign in first. Your email must be verified to list invitations.</p>${verificationAvailable ? '<button id="resend">Resend verification email</button>' : '<p>Email verification is not configured. Contact your Stockroom administrator before accepting an invitation.</p>'}<p id="notice" role="status"></p><div id="invitations"></div>`, `
const resend=document.getElementById('resend');if(resend)resend.onclick=async()=>{try{error.textContent='';const r=await fetch('/api/auth/get-session',{credentials:'same-origin'});const session=await r.json();if(!r.ok||!session?.user?.email)throw new Error('Sign in first.');await api('/send-verification-email',{email:session.user.email,callbackURL:'/invitations'});document.getElementById('notice').textContent='If verification is needed, a message has been sent.';}catch(e){error.textContent='Unable to send a verification email. Sign in and try again later.';}};
async function loadInvitations(){
  const r=await fetch('/api/auth/organization/list-user-invitations',{credentials:'same-origin'});
  if(!r.ok)throw new Error('Sign in with a verified email to view invitations.');
  const invitations=await r.json(); const container=document.getElementById('invitations'); container.replaceChildren();
  if(!invitations.length){container.textContent='No pending invitations.';return;}
  for(const invitation of invitations){const row=document.createElement('p');const label=document.createElement('span');label.textContent='Company: '+(invitation.organizationName||invitation.organizationId)+' ';const button=document.createElement('button');button.textContent='Accept';button.onclick=async()=>{try{button.disabled=true;await api('/organization/accept-invitation',{invitationId:invitation.id});await loadInvitations();}catch(e){button.disabled=false;fail(e);}};row.append(label,button);container.append(row);}
}loadInvitations().catch(fail);`);
}

export function consentPage(): string {
  return shell("Connect Stockroom", `<p id="request">Review this connection before continuing.</p><p id="account" role="status">Checking your account…</p><button id="switch-account" class="secondary" type="button">Sign in with another account</button><p id="client"></p><p id="redirect"></p><p id="scopes"></p><button id="allow">Allow</button><button id="deny">Deny</button>`, `
const account=document.getElementById('account');
fetch('/api/auth/get-session',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(session=>{account.textContent=session?.user?.email?'Signed in as '+session.user.email:'Your session has expired. Start the connection again.';}).catch(()=>{account.textContent='Could not check the signed-in account.';});
document.getElementById('switch-account').onclick=async()=>{try{error.textContent='';await api('/sign-out',{});location.assign('/sign-in?'+oauthQuery);}catch(e){fail(e);}};
document.getElementById('client').textContent='Client ID: '+(params.get('client_id')||'unknown');
document.getElementById('redirect').textContent='Redirect: '+(params.get('redirect_uri')||'unknown');
document.getElementById('scopes').textContent='Requested scopes: '+(params.get('scope')||'none');
for(const [id,accept] of [['allow',true],['deny',false]])document.getElementById(id).onclick=async()=>{try{go(await api('/oauth2/consent',{accept,oauth_query:oauthQuery}));}catch(e){fail(e);}};`);
}
