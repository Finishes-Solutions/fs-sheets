// v0.13 admin: the Admin area (Users, Permissions, Audit log) and the reusable Share dialog.
// app.js calls initAdmin(ctx) once, renders adminPage() for page==='admin', and asks adminNavVisible()
// before showing the sidebar item. All data comes from the Part A/B endpoints in docs/USERS-AUDIT-CONTRACT.md.
// This module repaints only its own root (#admin-root) and its own <dialog id="admin-dialog">.
import {ROLES,ROLE_LABELS,ADMIN_TABS,normalizeTab,roleLabel,grantableRoles,canManageRole,explainAccess,accessRows,adminGuard,filterUsers,paginate,emptyAuditFilters,activeFilterCount,auditQuery,exportFilename,normalizeEntry,prettyJSON,clip,describeItem,initials,generatePassword,passwordProblem,validEmail,ENTITY_TYPES,groupedActions,actionLabel} from './admin-helpers.mjs';
import {notifySummaryHtml} from './notify-settings.mjs';// v0.14 notify: read-only settings in Edit user

import {initAdminAccess,groupsTab,groupsHeaderActions,matrixView,matrixHeaderActions,shareGroupsSection,resetShareGroups} from './admin-access.mjs';// v0.14 access: Groups tab, everyone's access, group shares
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let ctx={getState:()=>null,render:()=>{},toast:m=>console.info(m),icon:()=>''};
const ic=(n,s=16)=>ctx.icon(n,s);
const st=()=>ctx.getState()||{workspaces:[],sheets:[],folders:[],people:[]};

// ---- Dev mock (off by default): ?mock=admin, ?mock=forbidden, ?mock=off. Remembered for the tab session
// because the app rewrites the URL on its first render. Delete public/admin-mock.mjs + this block to remove.
const MOCK_KEY='sheets-admin-mock';
try{const m=new URLSearchParams(location.search).get('mock');if(m==='admin'||m==='forbidden')sessionStorage.setItem(MOCK_KEY,m);else if(m==='off')sessionStorage.removeItem(MOCK_KEY);}catch{}
const mockMode=()=>{try{return sessionStorage.getItem(MOCK_KEY)||'';}catch{return '';}};
let mock=null,mockLoading=null;
const getMock=()=>mock?Promise.resolve(mock):(mockLoading||=import('./admin-mock.mjs').then(m=>mock=m.createAdminMock(()=>ctx.getState(),{forbidden:mockMode()==='forbidden'})));

async function api(method,url,body){
 if(mockMode())return (await getMock()).handle(method,url,body);
 const r=await fetch(url,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 let x={};try{x=await r.json();}catch{}
 if(!r.ok){const e=Error(x.error||(r.status===403?'Admins only.':r.status===404?'This isn’t available on this server yet.':'Request failed ('+r.status+').'));e.status=r.status;throw e;}
 return x;
}

// ---- Who is signed in. Part A sets window.sheetsUser ({id,email,name,isAdmin} or null). Until it exists we
// ask /api/auth/me ourselves; a 404 there means "no auth backend yet", and Admin is shown for development.
let probe={status:0,user:null};
const me=()=>window.sheetsUser||probe.user||(mockMode()&&mock?mock.me:null);
const noAuthBackend=()=>window.sheetsUser===undefined&&probe.status===404;
const isSysAdmin=()=>mockMode()?true:me()?!!me().isAdmin:noAuthBackend();
export function adminNavVisible(){
 if(mockMode())return true;
 const u=window.sheetsUser;if(u!==undefined)return !!u?.isAdmin;
 if(probe.user)return !!probe.user.isAdmin;
 return probe.status===404;
}
function runProbe(){
 if(mockMode()){getMock().then(()=>ctx.render()).catch(()=>{});return;}
 fetch('/api/auth/me',{credentials:'same-origin'}).then(async r=>{const before=adminNavVisible();if(r.ok){const x=await r.json().catch(()=>({}));probe={status:200,user:x.user||null};}else probe={status:r.status,user:null};if(adminNavVisible()!==before||currentPage()==='admin')ctx.render();}).catch(()=>{probe={status:-1,user:null};});
}
const currentPage=()=>location.pathname.split('/')[1]==='admin'?'admin':'';

export function initAdmin(c){ctx={...ctx,...c};runProbe();initAdminAccess({api,openDialog,paint,paintShare:()=>paintShare(),reloadShare:()=>loadShare(),users:()=>users,share:()=>share,isSysAdmin,toast:m=>ctx.toast(m),ic,stateBox,st});/* v0.14 access */}

// ---- Routing: /admin/users, /admin/permissions, /admin/audit
let tab='users';
export const adminTab=()=>tab;
export function setAdminTab(t){tab=normalizeTab(t);}

// ---- Data
const users={status:'idle',list:[],error:'',code:0};
let userQuery='',userStatus='all',userOffset=0;const USER_PAGE=50;
let perm={mode:'user',userId:'',resource:'',status:'idle',shares:[],wsShares:[],error:'',code:0,seq:0,listQuery:''};
const audit={filters:emptyAuditFilters(),offset:0,limit:50,status:'idle',entries:[],total:0,error:'',code:0,seq:0};
let auditTimer=0;

async function loadUsers(){users.status='loading';paint();try{const x=await api('GET','/api/admin/users');users.list=x.users||[];users.defaultDigestHour=Number.isInteger(x.defaultDigestHour)?x.defaultDigestHour:7;/* v0.14 notify */users.status='ready';users.error='';users.code=0;}catch(e){users.status='error';users.error=e.message;users.code=e.status||0;}paint();if(share.open)paintShare();}
async function loadAudit(){const seq=++audit.seq;audit.status='loading';paint();try{const x=await api('GET','/api/audit?'+auditQuery(audit.filters,{limit:audit.limit,offset:audit.offset}));if(seq!==audit.seq)return;audit.entries=(x.entries||[]).map(normalizeEntry);audit.total=Number.isFinite(x.total)?x.total:audit.entries.length;audit.status='ready';audit.error='';audit.code=0;}catch(e){if(seq!==audit.seq)return;audit.status='error';audit.error=e.message;audit.code=e.status||0;}paint();}
const parseResource=r=>{const i=String(r||'').indexOf(':');return i<0?{type:'',id:''}:{type:r.slice(0,i),id:r.slice(i+1)};};
async function loadPerm(){
 const seq=++perm.seq;perm.status='loading';paint();
 try{
  if(perm.mode==='user'){if(!perm.userId){perm.status='idle';return paint();}const x=await api('GET','/api/admin/shares?userId='+encodeURIComponent(perm.userId));if(seq!==perm.seq)return;perm.shares=x.shares||[];perm.wsShares=[];}
  else{const {type,id}=parseResource(perm.resource);if(!id){perm.status='idle';return paint();}
   const q=(t,i)=>api('GET',`/api/admin/shares?resourceType=${t}&resourceId=${encodeURIComponent(i)}`).then(x=>x.shares||[]);
   const ws=type==='sheet'?st().sheets.find(s=>s.id===id)?.workspaceId:id;
   const [own,wsShares]=await Promise.all([q(type,id),type==='sheet'&&ws?q('workspace',ws):Promise.resolve(null)]);
   if(seq!==perm.seq)return;perm.shares=own;perm.wsShares=type==='workspace'?own:(wsShares||[]);}
  perm.status='ready';perm.error='';perm.code=0;
 }catch(e){if(seq!==perm.seq)return;perm.status='error';perm.error=e.message;perm.code=e.status||0;}
 paint();
}
function ensureLoaded(){
 if(!adminNavVisible())return;
 if(users.status==='idle')queueMicrotask(loadUsers);
 if(tab==='audit'&&audit.status==='idle')queueMicrotask(loadAudit);
 if(tab==='permissions'&&perm.status==='idle'&&(perm.userId||perm.resource))queueMicrotask(loadPerm);
}
async function updateUser(id,change,okMessage){
 const why=adminGuard({users:users.list,currentUserId:me()?.id,targetId:id,change});if(why)throw Error(why);
 const x=await api('POST','/api/admin/users/'+encodeURIComponent(id),change);
 users.list=users.list.map(u=>u.id===id?{...u,...(x.user||change)}:u);paint();if(okMessage)ctx.toast(okMessage);return x.user;
}
async function setShare(type,id,userId,role){await api('POST',`/api/shares/${type}/${encodeURIComponent(id)}`,{userId,role});}

// ---- Small render helpers
const btn=(label,action,attrs='',cls='')=>`<button type="button" class="${cls}" data-admin-action="${action}" ${attrs}>${label}</button>`;
const userById=id=>users.list.find(u=>u.id===id)||(st().people||[]).find(p=>p.id===id);
const userName=id=>userById(id)?.name||'Unknown user';
const wsName=id=>st().workspaces.find(w=>w.id===id)?.name;
const sheetById=id=>st().sheets.find(s=>s.id===id);
function resourceLabel(type,id){if(type==='workspace')return {name:wsName(id)||'Deleted workspace',path:'Workspace',icon:'folder',missing:!wsName(id)};const s=sheetById(id);return s?{name:s.name,path:'Sheet in '+(wsName(s.workspaceId)||'—'),icon:'sheet'}:{name:'Deleted sheet',path:String(id).slice(0,12),icon:'sheet',missing:true};}
const avatar=n=>`<span class="admin-avatar" aria-hidden="true">${esc(initials(n))}</span>`;
function when(iso,withYear){if(!iso)return '';const d=new Date(iso);if(isNaN(d))return esc(iso);const now=new Date(),o={month:'short',day:'numeric',hour:'numeric',minute:'2-digit'};if(withYear||d.getFullYear()!==now.getFullYear())o.year='numeric';return d.toLocaleString(undefined,o);}
function ago(iso){if(!iso)return 'Never';const s=(Date.now()-new Date(iso))/1000;if(!(s>=0))return when(iso);if(s<60)return 'Just now';if(s<3600)return Math.floor(s/60)+' min ago';if(s<86400)return Math.floor(s/3600)+' h ago';if(s<86400*7)return Math.floor(s/86400)+' d ago';return new Date(iso).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});}
const roleSelect=(value,attrs,roles=[...ROLES].reverse(),extra='')=>`<select ${attrs}>${extra}${roles.map(r=>`<option value="${r}" ${r===value?'selected':''}>${ROLE_LABELS[r]}</option>`).join('')}</select>`;
const pager=(pg,action,noun)=>pg.pages<=1?`<div class="admin-pager"><span>${pg.to.toLocaleString()} ${noun}</span></div>`:`<nav class="admin-pager" aria-label="Pages"><span>${pg.from.toLocaleString()}–${pg.to.toLocaleString()} of ${pg.total??''}</span>${btn('‹ Previous',action,`data-dir="-1" ${pg.hasPrev?'':'disabled'}`)}<span class="admin-page-no">Page ${pg.page} of ${pg.pages.toLocaleString()}</span>${btn('Next ›',action,`data-dir="1" ${pg.hasNext?'':'disabled'}`)}</nav>`;
function stateBox(s,what,retry){
 if(s.status==='loading'||s.status==='idle')return `<div class="admin-state" role="status"><span class="admin-spinner" aria-hidden="true"></span>Loading ${what}…</div>`;
 if(s.status!=='error')return '';
 if(s.code===403)return forbiddenBox();
 if(s.code===404)return `<div class="admin-state"><b>The admin API isn’t on this server yet.</b><span>This build doesn’t include the users, permissions and audit backend. Developers can preview the screens with <code>?mock=admin</code>.</span>${btn('Try again',retry)}</div>`;
 return `<div class="admin-state is-error" role="alert"><b>Couldn’t load ${what}.</b><span>${esc(s.error)}</span>${btn('Try again',retry)}</div>`;
}
const forbiddenBox=()=>`<div class="admin-state is-forbidden" role="alert">${ic('user',22)}<b>Admins only</b><span>Ask a system admin if you need access to users, permissions or the audit log.</span></div>`;

// ---- Page
const TAB_LABELS={users:'Users',groups:'Groups'/* v0.14 access */,permissions:'Permissions',audit:'Audit log'},TAB_ICONS={users:'user',groups:'user'/* v0.14 access */,permissions:'admin',audit:'activity'};
export function adminPage(){ensureLoaded();return `<div id="admin-root" class="admin-page">${body()}</div>`;}
function headerActions(){
 if(!adminNavVisible())return '';
 if(tab==='users')return btn(ic('plus',15)+' New user','user-create','','primary');
 if(tab==='groups')return groupsHeaderActions();if(tab==='permissions'&&perm.mode==='matrix')return matrixHeaderActions();// v0.14 access
 if(tab==='audit')return btn(ic('download',15)+' Export CSV','audit-export','data-format="csv"')+btn(ic('download',15)+' Export JSON','audit-export','data-format="json"');
 return '';
}
function body(){
 const head=`<section class="sheet-heading admin-heading"><div><div class="eyebrow">ADMINISTRATION</div><h1>Admin</h1><p>Who can sign in, what each person can open, and a permanent record of every change.</p></div><div class="heading-actions">${headerActions()}</div></section>`;
 if(!adminNavVisible()){const waiting=window.sheetsUser===undefined&&probe.status===0;return head+`<div class="admin-body">${waiting?stateBox({status:'loading'},'your account'):forbiddenBox()}</div>`;}
 const count=t=>t==='users'&&users.status==='ready'?`<span class="admin-tab-count">${users.list.length}</span>`:'';
 const tabs=`<nav class="view-tabs admin-tabs" role="tablist" aria-label="Admin sections">${ADMIN_TABS.map(t=>`<button type="button" role="tab" id="admin-tab-${t}" aria-selected="${t===tab}" aria-controls="admin-panel" tabindex="${t===tab?0:-1}" class="${t===tab?'selected':''}" data-admin-action="tab" data-tab="${t}">${ic(TAB_ICONS[t],15)}${TAB_LABELS[t]}${count(t)}</button>`).join('')}</nav>`;
 const banner=mockMode()?`<div class="admin-mock-banner" role="note"><b>Mock data</b> · Nothing here is saved. Open <code>?mock=off</code> to use the real API.</div>`:'';
 const panel=tab==='users'?usersTab():tab==='groups'?groupsTab()/* v0.14 access */:tab==='permissions'?permissionsTab():auditTab();
 return head+tabs+banner+`<div id="admin-panel" class="admin-body" role="tabpanel" aria-labelledby="admin-tab-${tab}">${panel}</div>`;
}
const focusKeyOf=a=>a?.id?{id:a.id,start:(()=>{try{return a.selectionStart;}catch{return null;}})(),end:(()=>{try{return a.selectionEnd;}catch{return null;}})()}:a?.dataset?.adminAction?{action:a.dataset.adminAction,key:a.dataset.key||a.dataset.id||a.dataset.tab||''}:null;
function restoreFocus(root,k){let el=null;if(k.id)el=document.getElementById(k.id);else el=[...root.querySelectorAll(`[data-admin-action="${CSS.escape(k.action)}"]`)].find(x=>(x.dataset.key||x.dataset.id||x.dataset.tab||'')===k.key);if(!el)return;if(el.tagName==='SELECT'&&el.nextElementSibling?.matches?.('button.app-select'))setTimeout(()=>el.nextElementSibling?.focus({preventScroll:true}),0);else el.focus({preventScroll:true});if(k.start!=null)try{el.setSelectionRange(k.start,k.end);}catch{}}
function paint(){
 const root=document.getElementById('admin-root');if(!root)return;
 let a=document.activeElement;if(a?.matches?.('button.app-select')&&a.previousElementSibling?.tagName==='SELECT')a=a.previousElementSibling;
 const k=a&&root.contains(a)?focusKeyOf(a):null;
 root.innerHTML=body();if(k)restoreFocus(root,k);
}

// ---- Users tab
function usersTab(){
 if(users.status!=='ready')return stateBox(users,'users','users-retry');
 const all=users.list,list=filterUsers(all,userQuery,userStatus),pg={...paginate(list.length,userOffset,USER_PAGE),total:list.length.toLocaleString()};userOffset=pg.offset;
 const n={all:all.length,active:all.filter(u=>u.active!==false).length,inactive:all.filter(u=>u.active===false).length,admins:all.filter(u=>u.isAdmin).length};
 const seg=[['all','All'],['active','Active'],['inactive','Deactivated'],['admins','Admins']].map(([k,l])=>btn(`${l} <span>${n[k]}</span>`,'users-status',`data-key="${k}" aria-pressed="${userStatus===k}"`,userStatus===k?'is-on':'')).join('');
 const toolbar=`<div class="admin-toolbar"><label class="admin-search">${ic('search',15)}<input id="admin-user-search" type="search" placeholder="Search by name or email" aria-label="Search users" value="${esc(userQuery)}" data-admin-input="user-query" autocomplete="off"></label><div class="admin-seg" role="group" aria-label="Show">${seg}</div></div>`;
 if(!all.length)return toolbar+`<div class="admin-empty"><h2>No users yet</h2><p>Create accounts for the people who should sign in.</p>${btn(ic('plus',15)+' New user','user-create','','primary')}</div>`;
 if(!list.length)return toolbar+`<div class="admin-empty"><h2>No matching users</h2><p>Nobody matches${userQuery?` “${esc(userQuery)}”`:''} in this view.</p>${btn('Clear search','users-clear')}</div>`;
 const myId=me()?.id;
 const rows=list.slice(pg.offset,pg.offset+USER_PAGE).map(u=>{const off=u.active===false,isMe=u.id===myId;
  const adminWhy=u.isAdmin?adminGuard({users:all,currentUserId:myId,targetId:u.id,change:{isAdmin:false}}):null,deactWhy=!off?adminGuard({users:all,currentUserId:myId,targetId:u.id,change:{active:false}}):null;
  const item=(label,action,why='')=>`<button type="button" role="menuitem" data-admin-action="${action}" data-id="${esc(u.id)}" ${why?`aria-disabled="true" title="${esc(why)}"`:''}>${label}${why?`<small>${esc(why)}</small>`:''}</button>`;
  const menu=`<details class="admin-menu"><summary aria-label="More actions for ${esc(u.name)}" title="More actions">${ic('more',16)}</summary><div class="admin-menu-list" role="menu">${item('Reset password…','user-password')}${u.isAdmin?item('Remove admin access…','user-admin',adminWhy):item('Make admin…','user-admin')}${off?item('Reactivate','user-active'):item('Deactivate…','user-active',deactWhy)}<hr>${item('View permissions','user-perms')}${item('View audit history','user-audit')}</div></details>`;
  return `<tr class="${off?'is-inactive':''}"><td><div class="admin-person">${avatar(u.name)}<span><b>${esc(u.name||'—')}</b>${isMe?'<em class="admin-you">You</em>':''}<small class="admin-only-narrow">${esc(u.email)}</small></span></div></td><td class="admin-col-email">${esc(u.email)}</td><td>${u.isAdmin?'<span class="admin-tag is-strong">Admin</span>':'<span class="admin-tag">Member</span>'}${u.provider&&u.provider!=='password'?`<span class="admin-tag">${esc(u.provider)}</span>`:''}</td><td>${off?'<span class="admin-status is-off"><i aria-hidden="true"></i>Deactivated</span>':'<span class="admin-status"><i aria-hidden="true"></i>Active</span>'}</td><td class="admin-col-login" title="${esc(u.lastLoginAt?when(u.lastLoginAt,true):'')}">${esc(ago(u.lastLoginAt))}</td><td class="admin-row-actions">${btn('Edit','user-edit',`data-id="${esc(u.id)}" aria-label="Edit ${esc(u.name)}"`,'admin-small')}${menu}</td></tr>`;}).join('');
 return toolbar+`<div class="admin-table-wrap"><table class="admin-table admin-users"><caption class="admin-sr">Users</caption><thead><tr><th scope="col">Name</th><th scope="col" class="admin-col-email">Email</th><th scope="col">Access</th><th scope="col">Status</th><th scope="col" class="admin-col-login">Last sign-in</th><th scope="col"><span class="admin-sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`+pager(pg,'users-page','users');
}
const passwordField=(name,label)=>`<label class="field">${esc(label)}<span class="admin-password"><input name="${name}" id="admin-pw-${name}" type="text" required minlength="8" autocomplete="new-password" spellcheck="false">${btn('Generate','pw-generate',`data-key="${name}"`,'admin-small')}</span></label>`;
const checkField=(name,label,hint,checked,disabled='')=>`<label class="admin-check"><input type="checkbox" name="${name}" ${checked?'checked':''} ${disabled?`disabled title="${esc(disabled)}"`:''}><span><b>${esc(label)}</b><small>${esc(disabled||hint)}</small></span></label>`;
const field=(label,name,value='',type='text',more='')=>`<label class="field">${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${more}></label>`;
function createUserDialog(){
 openDialog({title:'New user',submit:'Create user',body:field('Full name','name','','text','required maxlength="80" autocomplete="off"')+field('Email','email','','email','required autocomplete="off"')+passwordField('password','Initial password')+'<p class="hint">Share it privately. They can change it after signing in.</p>'+checkField('isAdmin','System admin','Can open Admin and every workspace and sheet.',false),
  onSubmit:async f=>{const name=f.name.trim(),email=f.email.trim();if(!name)throw Error('Enter a name.');if(!validEmail(email))throw Error('Enter a valid email address.');const p=passwordProblem(f.password);if(p)throw Error(p);if(users.list.some(u=>String(u.email).toLowerCase()===email.toLowerCase()))throw Error('A user with that email already exists.');
   const x=await api('POST','/api/admin/users',{name,email,password:f.password,isAdmin:f.isAdmin==='on'});if(x.user)users.list=[...users.list,x.user];else await loadUsers();paint();ctx.toast(`Created ${name}`);}});
}
function editUserDialog(id){
 const u=users.list.find(x=>x.id===id);if(!u)return;const why=u.isAdmin?adminGuard({users:users.list,currentUserId:me()?.id,targetId:id,change:{isAdmin:false}}):'';
 openDialog({title:'Edit user',body:field('Full name','name',u.name,'text','required maxlength="80"')+field('Email','email',u.email,'email','required')+checkField('isAdmin','System admin','Can open Admin and every workspace and sheet.',u.isAdmin,why)+(u.provider&&u.provider!=='password'?`<p class="hint">Signs in with ${esc(u.provider)}.</p>`:'')+notifySummaryHtml(u.notify||(st().people||[]).find(p=>p.id===id)?.notify,{defaultHour:users.defaultDigestHour??7,stored:!!u.notify})/* v0.14 notify */,
  onSubmit:async f=>{const change={},name=f.name.trim(),email=f.email.trim();if(!name)throw Error('Enter a name.');if(!validEmail(email))throw Error('Enter a valid email address.');if(name!==u.name)change.name=name;if(email!==u.email)change.email=email;const isAdmin=why?u.isAdmin:f.isAdmin==='on';if(isAdmin!==!!u.isAdmin)change.isAdmin=isAdmin;if(!Object.keys(change).length)return true;await updateUser(id,change,`Saved ${name}`);}});
}
function passwordDialog(id){
 const u=users.list.find(x=>x.id===id);if(!u)return;
 openDialog({title:'Reset password',submit:'Set password',body:`<p class="admin-lede">Set a new password for <b>${esc(u.name)}</b> (${esc(u.email)}).</p>`+passwordField('password','New password')+'<p class="hint">Tell them the new password privately.</p>',onSubmit:async f=>{const p=passwordProblem(f.password);if(p)throw Error(p);await updateUser(id,{password:f.password},`Password updated for ${u.name}`);}});
}
function confirmDialog({title,text,submit,onConfirm}){openDialog({title,submit,body:`<p class="admin-lede">${text}</p>`,onSubmit:onConfirm});}

// ---- Permissions tab
function permissionsTab(){
 if(users.status!=='ready')return stateBox(users,'people','users-retry');
 const modes=`<div class="admin-seg admin-perm-modes" role="group" aria-label="View permissions">${btn(ic('user',15)+' By user','perm-mode','data-key="user" aria-pressed="'+(perm.mode==='user')+'"',perm.mode==='user'?'is-on':'')}${btn(ic('folder',15)+' By workspace or sheet','perm-mode','data-key="resource" aria-pressed="'+(perm.mode==='resource')+'"',perm.mode==='resource'?'is-on':'')}${btn(ic('columns',15)+' Everyone’s access','perm-mode','data-key="matrix" aria-pressed="'+(perm.mode==='matrix')+'"',perm.mode==='matrix'?'is-on':'')/* v0.14 access */}</div>`;
 if(perm.mode==='matrix')return modes+matrixView();// v0.14 access
 const q=perm.listQuery.trim().toLowerCase(),search=`<label class="admin-search">${ic('search',15)}<input id="admin-perm-search" type="search" aria-label="${perm.mode==='user'?'Find a person':'Find a workspace or sheet'}" placeholder="${perm.mode==='user'?'Find a person':'Find a workspace or sheet'}" value="${esc(perm.listQuery)}" data-admin-input="perm-query" autocomplete="off"></label>`;
 let list;
 if(perm.mode==='user'){const people=filterUsers(users.list,q,'all');list=people.map(u=>`<button type="button" class="admin-pick ${u.id===perm.userId?'is-on':''} ${u.active===false?'is-inactive':''}" data-admin-action="perm-user" data-id="${esc(u.id)}" aria-pressed="${u.id===perm.userId}">${avatar(u.name)}<span><b>${esc(u.name)}</b><small>${esc(u.email)}${u.isAdmin?' · Admin':''}${u.active===false?' · Deactivated':''}</small></span></button>`).join('')||'<p class="admin-muted">No matches.</p>';}
 else{const s=st();list=s.workspaces.map(w=>{const sheets=s.sheets.filter(x=>x.workspaceId===w.id&&(!q||x.name.toLowerCase().includes(q)));const wsHit=!q||w.name.toLowerCase().includes(q);if(!wsHit&&!sheets.length)return '';const key='workspace:'+w.id;return `<div class="admin-pick-group"><button type="button" class="admin-pick is-ws ${perm.resource===key?'is-on':''}" data-admin-action="perm-resource" data-id="${esc(key)}" aria-pressed="${perm.resource===key}">${ic('folder',15)}<span><b>${esc(w.name)}</b><small>Workspace · ${s.sheets.filter(x=>x.workspaceId===w.id).length} sheets</small></span></button>${sheets.map(x=>{const k='sheet:'+x.id;return `<button type="button" class="admin-pick is-sheet ${perm.resource===k?'is-on':''}" data-admin-action="perm-resource" data-id="${esc(k)}" aria-pressed="${perm.resource===k}">${ic('sheet',14)}<span><b>${esc(x.name)}</b></span></button>`;}).join('')}</div>`;}).join('')||'<p class="admin-muted">No matches.</p>';}
 return modes+`<div class="admin-split"><aside class="admin-pick-list" aria-label="${perm.mode==='user'?'People':'Workspaces and sheets'}">${search}<div class="admin-pick-scroll">${list}</div></aside><section class="admin-detail" aria-live="polite">${perm.mode==='user'?permUserDetail():permResourceDetail()}</section></div>`;
}
function resourceOptions(exclude=new Set()){const s=st();return s.workspaces.map(w=>{const sheets=s.sheets.filter(x=>x.workspaceId===w.id&&!exclude.has('sheet:'+x.id));return `<optgroup label="${esc(w.name)}">${exclude.has('workspace:'+w.id)?'':`<option value="workspace:${esc(w.id)}">${esc(w.name)} (whole workspace)</option>`}${sheets.map(x=>`<option value="sheet:${esc(x.id)}">${esc(x.name)}</option>`).join('')}</optgroup>`;}).join('');}
function permUserDetail(){
 const u=users.list.find(x=>x.id===perm.userId);
 if(!u)return `<div class="admin-empty is-compact"><h2>Choose a person</h2><p>See every workspace and sheet they can open, and change their roles.</p></div>`;
 const head=`<header class="admin-detail-head">${avatar(u.name)}<div><h2>${esc(u.name)}</h2><p>${esc(u.email)}${u.active===false?' · Deactivated':''}</p></div>${u.isAdmin?'<span class="admin-tag is-strong">System admin</span>':''}</header>`+(u.isAdmin?'<p class="admin-note">System admins can open and change everything, whatever their shares below.</p>':'');
 if(perm.status!=='ready')return head+stateBox(perm,'access','perm-retry');
 const sorted=[...perm.shares].sort((a,b)=>a.resourceType.localeCompare(b.resourceType)*-1||resourceLabel(a.resourceType,a.resourceId).name.localeCompare(resourceLabel(b.resourceType,b.resourceId).name));
 const rows=sorted.map(s=>{const r=resourceLabel(s.resourceType,s.resourceId),key=s.resourceType+':'+s.resourceId;let note='';if(s.resourceType==='sheet'){const ws=sheetById(s.resourceId)?.workspaceId,wr=perm.shares.find(x=>x.resourceType==='workspace'&&x.resourceId===ws)?.role;if(wr)note=explainAccess({workspaceRole:wr,sheetRole:s.role}).text;}
  return `<tr><td><div class="admin-person">${ic(r.icon,15)}<span><b>${esc(r.name)}</b><small>${esc(r.path)}${note?' · '+esc(note):''}</small></span></div></td><td>${roleSelect(s.role,`aria-label="Role on ${esc(r.name)}" data-admin-change="perm-role" data-key="${esc(key)}" data-user="${esc(u.id)}"`)}</td><td class="admin-col-login"><small>${esc(s.createdBy?`by ${s.createdBy} · `:'')}${esc(ago(s.createdAt))}</small></td><td class="admin-row-actions">${btn('Remove','perm-remove',`data-key="${esc(key)}" data-user="${esc(u.id)}" aria-label="Remove access to ${esc(r.name)}"`,'admin-small')}</td></tr>`;}).join('');
 const add=`<div class="admin-add-row"><select id="admin-perm-add-resource" aria-label="Workspace or sheet"><option value="">Choose a workspace or sheet…</option>${resourceOptions(new Set(perm.shares.map(s=>s.resourceType+':'+s.resourceId)))}</select>${roleSelect('editor','id="admin-perm-add-role" aria-label="Role"')}${btn(ic('plus',14)+' Add access','perm-add-user','','primary')}</div>`;
 return head+`<h3 class="admin-h3">Access <span>${perm.shares.length}</span></h3>`+(rows?`<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th scope="col">Workspace or sheet</th><th scope="col">Role</th><th scope="col" class="admin-col-login">Granted</th><th scope="col"><span class="admin-sr">Remove</span></th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="admin-muted">No workspaces or sheets are shared with this person yet.</p>')+add;
}
function permResourceDetail(){
 const {type,id}=parseResource(perm.resource);
 if(!id)return `<div class="admin-empty is-compact"><h2>Choose a workspace or sheet</h2><p>See who can open it, why, and change their roles.</p></div>`;
 const r=resourceLabel(type,id),s=type==='sheet'?sheetById(id):null;
 const head=`<header class="admin-detail-head"><span class="admin-res-icon">${ic(r.icon,20)}</span><div><h2>${esc(r.name)}</h2><p>${esc(r.path)}</p></div>${s?btn('Workspace access','perm-resource',`data-id="workspace:${esc(s.workspaceId)}"`,'admin-small'):''}</header>`;
 if(perm.status!=='ready')return head+stateBox(perm,'access','perm-retry');
 const rows=accessRows({resourceType:type,sheetShares:type==='sheet'?perm.shares:[],workspaceShares:perm.wsShares,users:users.list});
 const direct=new Set(perm.shares.map(x=>x.userId)),admins=users.list.filter(u=>u.isAdmin&&u.active!==false);
 const body=rows.map(x=>{const own=type==='sheet'?x.sheetRole:x.workspaceRole,label=x.user.name;
  const sel=roleSelect(own||'',`aria-label="${type==='sheet'?'Sheet role':'Workspace role'} for ${esc(label)}" data-admin-change="perm-role" data-key="${esc(perm.resource)}" data-user="${esc(x.user.id)}"`,undefined,own?'':'<option value="" selected>— Only via workspace</option>');
  return `<tr class="${x.user.active===false?'is-inactive':''}"><td><div class="admin-person">${avatar(label)}<span><b>${esc(label)}</b><small>${esc(x.user.email||'')}</small></span></div></td><td><span class="admin-tag ${x.role==='owner'||x.role==='admin'?'is-strong':''}">${esc(roleLabel(x.role))}</span><small class="admin-why">${esc(x.text)}</small></td><td>${sel}</td><td class="admin-row-actions">${direct.has(x.user.id)?btn('Remove','perm-remove',`data-key="${esc(perm.resource)}" data-user="${esc(x.user.id)}" aria-label="Remove ${esc(label)}"`,'admin-small'):''}</td></tr>`;}).join('');
 const candidates=users.list.filter(u=>u.active!==false&&!direct.has(u.id));
 const add=`<div class="admin-add-row"><select id="admin-perm-add-user" aria-label="Person"><option value="">Add a person…</option>${candidates.map(u=>`<option value="${esc(u.id)}">${esc(u.name)} · ${esc(u.email)}</option>`).join('')}</select>${roleSelect('editor','id="admin-perm-add-role" aria-label="Role"')}${btn(ic('plus',14)+' Share','perm-add-resource','','primary')}</div>`;
 return head+`<h3 class="admin-h3">People with access <span>${rows.length}</span></h3>`+(rows.length?`<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th scope="col">Person</th><th scope="col">Effective role</th><th scope="col">${type==='sheet'?'Sheet role':'Workspace role'}</th><th scope="col"><span class="admin-sr">Remove</span></th></tr></thead><tbody>${body}</tbody></table></div>`:'<p class="admin-muted">Nobody has been given access yet.</p>')+add+`<p class="admin-note">${admins.length} system admin${admins.length===1?'':'s'} (${esc(admins.slice(0,3).map(a=>a.name).join(', '))}${admins.length>3?'…':''}) can also open this.${type==='sheet'?' A sheet role can raise, but not lower, someone’s workspace role.':''}</p>`;
}

// ---- Audit tab
function auditTab(){
 const f=audit.filters,s=st(),sel=(key,label,opts,width='')=>`<select id="admin-audit-${key}" aria-label="${label}" data-admin-change="audit-filter" data-key="${key}" ${width}>${opts}</select>`,opt=(v,l,cur)=>`<option value="${esc(v)}" ${String(v)===String(cur)?'selected':''}>${esc(l)}</option>`;
 const people=users.list.length?users.list:(s.people||[]);
 const sheets=s.sheets.filter(x=>!f.workspaceId||x.workspaceId===f.workspaceId);
 const n=activeFilterCount(f);
 const filters=`<div class="admin-filters" role="search" aria-label="Filter the audit log"><label class="admin-search is-wide">${ic('search',15)}<input id="admin-audit-q" type="search" placeholder="Search summaries, values and people" aria-label="Search the audit log" value="${esc(f.q)}" data-admin-input="audit-q" autocomplete="off"></label>
 ${sel('userId','User',opt('','All users',f.userId)+people.map(u=>opt(u.id,u.name,f.userId)).join(''))}
 ${sel('action','Action',opt('','All actions',f.action)+groupedActions().map(([g,a])=>`<optgroup label="${esc(actionLabel(g))}">${a.map(x=>opt(x,actionLabel(x),f.action)).join('')}</optgroup>`).join(''))}
 ${sel('entityType','Item type',opt('','All item types',f.entityType)+ENTITY_TYPES.map(t=>opt(t,actionLabel(t),f.entityType)).join(''))}
 ${sel('workspaceId','Workspace',opt('','All workspaces',f.workspaceId)+s.workspaces.map(w=>opt(w.id,w.name,f.workspaceId)).join(''))}
 ${sel('sheetId','Sheet',opt('','All sheets',f.sheetId)+sheets.map(x=>opt(x.id,x.name,f.sheetId)).join(''))}
 <label class="admin-date"><span>From</span><input id="admin-audit-from" type="date" value="${esc(f.from)}" max="${esc(f.to||'')}" data-admin-change="audit-filter" data-key="from" aria-label="From date"></label>
 <label class="admin-date"><span>To</span><input id="admin-audit-to" type="date" value="${esc(f.to)}" min="${esc(f.from||'')}" data-admin-change="audit-filter" data-key="to" aria-label="To date"></label>
 ${n?btn(`Clear filters <span>${n}</span>`,'audit-clear','','admin-small'):''}</div>`;
 if(audit.status==='error')return filters+stateBox(audit,'the audit log','audit-retry');
 if(audit.status==='idle'||(audit.status==='loading'&&!audit.entries.length&&!audit.total))return filters+stateBox({status:'loading'},'the audit log');
 const pg={...paginate(audit.total,audit.offset,audit.limit),total:audit.total.toLocaleString()};
 const busy=audit.status==='loading'?'<span class="admin-updating" role="status"><span class="admin-spinner" aria-hidden="true"></span>Updating…</span>':'';
 const summary=`<div class="admin-result-line"><span><b>${audit.total.toLocaleString()}</b> ${audit.total===1?'entry':'entries'}${n?' match these filters':''}</span>${busy}</div>`;
 if(!audit.entries.length)return filters+summary+`<div class="admin-empty is-compact"><h2>${n?'No matching entries':'Nothing recorded yet'}</h2><p>${n?'Try a wider date range or fewer filters.':'Changes, sign-ins and sharing will be listed here as they happen.'}</p>${n?btn('Clear filters','audit-clear'):''}</div>`;
 const rows=audit.entries.map((e,i)=>`<tr tabindex="0" data-admin-row="audit" data-index="${i}" aria-label="${esc(actionLabel(e.action))} by ${esc(e.userName||'system')}, ${esc(when(e.at,true))}. Open details"><td class="admin-col-time" title="${esc(e.at||'')}">${esc(when(e.at))}</td><td>${esc(e.userName||'System')}</td><td><code class="admin-action">${esc(e.action)}</code></td><td class="admin-col-item">${esc(e.item||describeItem(e,s))}</td><td class="admin-col-summary">${esc(clip(e.summary,120))}</td><td class="admin-col-change">${e.before==null&&e.after==null?'<span class="admin-muted">—</span>':`<span class="admin-before">${esc(clip(e.before,40))||'<i>empty</i>'}</span><span aria-label="changed to"> → </span><span class="admin-after">${esc(clip(e.after,40))||'<i>empty</i>'}</span>`}</td></tr>`).join('');
 return filters+summary+`<div class="admin-table-wrap ${audit.status==='loading'?'is-busy':''}"><table class="admin-table admin-audit"><caption class="admin-sr">Audit log entries. Press Enter on a row for details.</caption><thead><tr><th scope="col">Time</th><th scope="col">User</th><th scope="col">Action</th><th scope="col" class="admin-col-item">Item</th><th scope="col">Summary</th><th scope="col" class="admin-col-change">Before → after</th></tr></thead><tbody>${rows}</tbody></table></div>`+pager(pg,'audit-page','entries');
}
function auditDetail(i){
 const e=audit.entries[i];if(!e)return;const s=st(),block=(label,v)=>{const t=prettyJSON(v);return `<section class="admin-json"><h3>${label}</h3>${t?`<pre tabindex="0">${esc(t)}</pre>`:'<p class="admin-muted">—</p>'}</section>`;};
 const dl=[['When',`${esc(when(e.at,true))}<small>${esc(e.at||'')}</small>`],['User',`${esc(e.userName||'System')}${e.userId?`<small>${esc(e.userId)}</small>`:''}`],['Action',`<code class="admin-action">${esc(e.action)}</code>`],['Item',`${esc(e.item||describeItem(e,s))}<small>${esc([e.entityType,e.entityId].filter(Boolean).join(' · '))}</small>`],['Summary',esc(e.summary||'—')],...(e.client||e.ip?[['Client',esc([e.client,e.ip].filter(Boolean).join(' · '))]]:[])].map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('');
 const nav=`<div class="admin-drawer-nav">${btn('‹ Newer','audit-step',`data-dir="-1" ${i>0?'':'disabled'}`,'admin-small')}<span>${(audit.offset+i+1).toLocaleString()} of ${audit.total.toLocaleString()}</span>${btn('Older ›','audit-step',`data-dir="1" ${i<audit.entries.length-1?'':'disabled'}`,'admin-small')}</div>`;
 const quick=`<div class="admin-quick">${e.userId?btn('Only this user','audit-only',`data-key="userId" data-id="${esc(e.userId)}"`,'admin-small'):''}${e.sheetId?btn('Only this sheet','audit-only',`data-key="sheetId" data-id="${esc(e.sheetId)}"`,'admin-small'):''}${btn('Copy as JSON','audit-copy',`data-index="${i}"`,'admin-small')}</div>`;
 openDialog({title:actionLabel(e.action),cls:'admin-drawer',submit:'Close',cancel:'',body:nav+`<dl class="admin-dl">${dl}</dl>`+quick+block('Before',e.before)+block('After',e.after)+block('Details',e.details),onSubmit:()=>true});
 auditDetail.index=i;
}
function exportAudit(format){
 const f=audit.filters,name=exportFilename(f,format,new Date(),{sheet:sheetById(f.sheetId)?.name,workspace:wsName(f.workspaceId)});
 const download=(href,revoke)=>{const a=document.createElement('a');a.href=href;a.download=name;document.body.append(a);a.click();a.remove();if(revoke)setTimeout(()=>URL.revokeObjectURL(href),5000);};
 if(mockMode())return getMock().then(m=>download(URL.createObjectURL(m.exportBlob(auditQuery(f),format)),true));
 download('/api/audit/export?'+auditQuery(f,{format}));ctx.toast(`Exporting ${format.toUpperCase()}${activeFilterCount(f)?' with the current filters':''}…`);
}

// ---- Share dialog (exported; used from sheet and workspace menus)
let share={open:false,type:'',id:'',status:'idle',shares:[],myRole:null,inherited:null,error:'',code:0};
export function openShareDialog(type,id){
 if(!['workspace','sheet'].includes(type)||!id)return;
 const r=resourceLabel(type,id);share={open:true,type,id,status:'loading',shares:[],myRole:null,inherited:null,error:'',code:0};
 openDialog({title:`Share “${r.name}”`,cls:'admin-share-dialog',submit:'Done',cancel:'',body:'<div id="admin-share-body"></div>',onSubmit:()=>true,onClose:()=>{share.open=false;}});
 paintShare();loadShare();if(isSysAdmin()&&users.status==='idle')loadUsers();resetShareGroups();/* v0.14 access */
}
async function loadShare(){
 const {type,id}=share;try{const x=await api('GET',`/api/shares/${type}/${encodeURIComponent(id)}`);if(share.type!==type||share.id!==id)return;share.shares=x.shares||[];share.myRole=x.myRole||null;share.askNames=x.askNames||[];/* TBX-05 */share.groupShares=x.groupShares||[];share.requests=x.requests||[];/* v0.14 access */share.status='ready';
  if(type==='sheet'){const ws=sheetById(id)?.workspaceId;share.inherited=ws?await api('GET',`/api/shares/workspace/${encodeURIComponent(ws)}`).then(y=>y.shares||[]).catch(()=>null):null;}
 }catch(e){share.status='error';share.error=e.message;share.code=e.status||0;}
 paintShare();
}
const sharePeople=()=>(users.status==='ready'?users.list:(st().people||[]).map(p=>({id:p.id,name:p.name,email:p.email||'',active:true}))).filter(u=>u.active!==false);
function paintShare(){
 const box=document.getElementById('admin-share-body');if(!box)return;
 let a=document.activeElement;if(a?.matches?.('button.app-select'))a=a.previousElementSibling;const k=a&&box.contains(a)?focusKeyOf(a):null;
 box.innerHTML=shareBody();if(k)restoreFocus(box,k);
}
function shareBody(){
 if(share.status==='loading')return stateBox({status:'loading'},'sharing');
 if(share.status==='error')return share.code===403?`<div class="admin-state is-forbidden" role="alert"><b>You can’t see who has access</b><span>Only owners and admins of this ${share.type} can manage sharing.</span></div>`:share.code===404?`<div class="admin-state"><b>Sharing isn’t on this server yet.</b><span>This build doesn’t include the permissions backend.</span></div>`:`<div class="admin-state is-error" role="alert"><b>Couldn’t load sharing.</b><span>${esc(share.error)}</span>${btn('Try again','share-retry')}</div>`;
 const manage=canManageRole(share.myRole,isSysAdmin()),people=sharePeople(),byId=new Map([...people,...users.list].map(u=>[u.id,u]));
 const rows=accessRows({resourceType:share.type,sheetShares:share.type==='sheet'?share.shares:[],workspaceShares:share.type==='sheet'?(share.inherited||[]):share.shares,users:[...byId.values()]});
 const direct=new Set(share.shares.map(s=>s.userId)),roles=grantableRoles(share.myRole,isSysAdmin());
 const list=rows.map(x=>{const own=share.type==='sheet'?x.sheetRole:x.workspaceRole,n=x.user.name;
  const control=!own?`<span class="admin-tag">${esc(roleLabel(x.role))}</span>`:manage&&(roles.includes(own))?roleSelect(own,`aria-label="Role for ${esc(n)}" data-admin-change="share-role" data-user="${esc(x.user.id)}"`,roles):`<span class="admin-tag">${esc(roleLabel(own))}</span>`;
  return `<li class="admin-share-row">${avatar(n)}<span class="admin-share-who"><b>${esc(n)}</b><small>${esc(x.user.email||'')}</small><small class="admin-why">${esc(x.text)}</small></span>${control}${manage&&direct.has(x.user.id)&&(roles.includes(own))?btn('×','share-remove',`data-user="${esc(x.user.id)}" aria-label="Remove ${esc(n)}" title="Remove access"`,'admin-icon-btn'):'<span class="admin-icon-btn is-placeholder"></span>'}</li>`;}).join('');
 const candidates=people.filter(u=>!direct.has(u.id));
 const add=manage?`<div class="admin-add-row is-share"><select id="admin-share-user" aria-label="Person to share with"><option value="">Add a person…</option>${candidates.map(u=>`<option value="${esc(u.id)}">${esc(u.name)}${u.email?' · '+esc(u.email):''}</option>`).join('')}</select>${roleSelect(roles.includes('editor')?'editor':roles[roles.length-1],'id="admin-share-role" aria-label="Role"',roles)}${btn('Share','share-add','','primary')}</div>`:`<p class="admin-note">You can view who has access. Only owners and admins of this ${share.type} can change it.</p>`;
 const inheritedNote=share.type==='sheet'?(share.inherited===null?'<p class="admin-note">Workspace members may also have access through the workspace.</p>':`<p class="admin-note">Someone’s role on a sheet is the higher of their workspace role and their sheet role.</p>`):'<p class="admin-note">Workspace roles apply to every sheet in the workspace.</p>';
 const legend=`<details class="admin-legend"><summary>What can each role do?</summary><ul><li><b>Viewer</b> can open and read.</li><li><b>Commenter</b> can also comment.</li><li><b>Editor</b> can change rows, cells and columns.</li><li><b>Admin</b> can also manage sharing and settings.</li><li><b>Owner</b> has full control, including deleting.</li></ul></details>`;
 const wsLink=share.type==='sheet'&&manage&&sheetById(share.id)?btn(ic('folder',14)+' Workspace sharing','share-open-workspace','','admin-small'):'';
 if(!manage&&!share.shares.length)return `<div class="admin-state" role="status"><b>You can’t see who has access</b><span>Only owners and admins of this ${share.type} can see and change sharing.${share.askNames?.length?' Ask '+esc(share.askNames.slice(0,2).join(' or '))+' if someone else needs access.':''}</span></div>`+legend;// TBX-05: viewers and commenters
 return add+`<h3 class="admin-h3">People with access <span>${rows.length}</span>${wsLink}</h3>`+(list?`<ul class="admin-share-list">${list}</ul>`:'<p class="admin-muted">Only system admins can open this right now.</p>')+shareGroupsSection()/* v0.14 access */+inheritedNote+legend;
}

// ---- Dialog (own element so it never collides with app.js's #dialog handlers)
let dlg=null,dlgSubmit=null,dlgOnClose=null;
function ensureDialog(){
 if(dlg?.isConnected)return dlg;dlg=document.createElement('dialog');dlg.id='admin-dialog';dlg.setAttribute('aria-labelledby','admin-dialog-title');document.body.append(dlg);
 dlg.addEventListener('submit',async e=>{e.preventDefault();const form=e.target,f=Object.fromEntries(new FormData(form)),sb=form.querySelector('[type=submit]'),err=form.querySelector('.admin-form-error');if(err){err.hidden=true;err.textContent='';}
  if(!dlgSubmit)return dlg.close();if(sb)sb.disabled=true;try{const ok=await dlgSubmit(f,form);if(ok!==false)dlg.close();}catch(x){if(err){err.textContent=x.message;err.hidden=false;}else ctx.toast(x.message);}finally{if(sb)sb.disabled=false;}});
 // Keys typed in the dialog stay here, so app shortcuts (undo, find…) don't act on the page behind it.
 dlg.addEventListener('keydown',e=>{if(dlg.classList.contains('admin-drawer')&&!e.target.closest('input,select,textarea')&&!e.metaKey&&!e.ctrlKey&&(e.key==='j'||e.key==='k')){const b=dlg.querySelector(`[data-admin-action="audit-step"][data-dir="${e.key==='j'?1:-1}"]`);if(b&&!b.disabled)b.click();}e.stopPropagation();});
 dlg.addEventListener('close',()=>{const fn=dlgOnClose;dlgOnClose=null;dlgSubmit=null;fn?.();});
 return dlg;
}
function openDialog({title,body,submit='Save',cancel='Cancel',onSubmit,cls='',onClose}){
 const d=ensureDialog();if(d.open){const fn=dlgOnClose;dlgOnClose=null;d.close();fn?.();}
 d.className='admin-dialog '+cls;
 d.innerHTML=`<form class="admin-dialog-form"><div class="modal-head"><h2 id="admin-dialog-title">${esc(title)}</h2><button type="button" data-admin-action="dialog-close" aria-label="Close dialog">×</button></div><div class="modal-body">${body}<p class="admin-form-error" role="alert" hidden></p></div><div class="modal-foot">${cancel?`<button type="button" data-admin-action="dialog-close">${esc(cancel)}</button>`:''}<button class="primary" type="submit">${esc(submit)}</button></div></form>`;
 dlgSubmit=onSubmit;dlgOnClose=onClose||null;d.showModal();
 const first=d.querySelector('.modal-body input:not([type=hidden]):not([disabled]),.modal-body select');if(first&&!cls.includes('drawer'))first.focus();
}

// ---- Events (delegated; everything is marked data-admin-*)
const handlers={
 'dialog-close':()=>dlg?.close(),
 tab:el=>{tab=normalizeTab(el.dataset.tab);ctx.render();document.getElementById('admin-tab-'+tab)?.focus();},
 'users-retry':()=>loadUsers(),'audit-retry':()=>loadAudit(),'perm-retry':()=>loadPerm(),'share-retry':()=>{share.status='loading';paintShare();loadShare();},
 'user-create':()=>createUserDialog(),'user-edit':el=>editUserDialog(el.dataset.id),'user-password':el=>passwordDialog(el.dataset.id),
 'pw-generate':el=>{const i=document.getElementById('admin-pw-'+el.dataset.key);if(i){i.value=generatePassword();i.focus();i.select();}},
 'user-admin':el=>{const u=users.list.find(x=>x.id===el.dataset.id);if(!u)return;const make=!u.isAdmin;confirmDialog({title:make?'Make admin':'Remove admin access',submit:make?'Make admin':'Remove admin',text:make?`<b>${esc(u.name)}</b> will be able to open Admin, manage every user, see the audit log and open every workspace and sheet.`:`<b>${esc(u.name)}</b> will keep only the workspaces and sheets shared with them.`,onConfirm:()=>updateUser(u.id,{isAdmin:make},make?`${u.name} is now an admin`:`${u.name} is no longer an admin`)});},
 'user-active':el=>{const u=users.list.find(x=>x.id===el.dataset.id);if(!u)return;if(u.active===false)return updateUser(u.id,{active:true},`Reactivated ${u.name}`);confirmDialog({title:'Deactivate user',submit:'Deactivate',text:`<b>${esc(u.name)}</b> will be signed out everywhere and won’t be able to sign in. Their shares and history are kept, and you can reactivate them later.`,onConfirm:()=>updateUser(u.id,{active:false},`Deactivated ${u.name}`)});},
 'user-perms':el=>{perm={...perm,mode:'user',userId:el.dataset.id,status:'idle'};tab='permissions';ctx.render();},
 'user-audit':el=>{audit.filters={...emptyAuditFilters(),userId:el.dataset.id};audit.offset=0;audit.status='idle';tab='audit';ctx.render();},
 'users-status':el=>{userStatus=el.dataset.key;userOffset=0;paint();},
 'users-clear':()=>{userQuery='';userStatus='all';userOffset=0;paint();document.getElementById('admin-user-search')?.focus();},
 'users-page':el=>{userOffset+=Number(el.dataset.dir)*USER_PAGE;paint();document.querySelector('.admin-users')?.scrollIntoView({block:'nearest'});},
 'perm-mode':el=>{if(perm.mode===el.dataset.key)return;perm={...perm,mode:el.dataset.key,status:'idle',shares:[],wsShares:[],listQuery:''};if(perm.mode!=='matrix'/* v0.14 access */&&(perm.mode==='user'?perm.userId:perm.resource))loadPerm();else paint();},
 'perm-user':el=>{perm={...perm,userId:el.dataset.id};loadPerm();},
 'perm-resource':el=>{perm={...perm,mode:'resource',resource:el.dataset.id};loadPerm();},
 'perm-remove':async el=>{const {type,id}=parseResource(el.dataset.key);await setShare(type,id,el.dataset.user,null);ctx.toast('Access removed');await loadPerm();},
 'perm-add-user':async()=>{const r=document.getElementById('admin-perm-add-resource')?.value,role=document.getElementById('admin-perm-add-role')?.value;if(!r)return ctx.toast('Choose a workspace or sheet first.');const {type,id}=parseResource(r);await setShare(type,id,perm.userId,role);ctx.toast('Access added');await loadPerm();},
 'perm-add-resource':async()=>{const u=document.getElementById('admin-perm-add-user')?.value,role=document.getElementById('admin-perm-add-role')?.value;if(!u)return ctx.toast('Choose a person first.');const {type,id}=parseResource(perm.resource);await setShare(type,id,u,role);ctx.toast(`Shared with ${userName(u)}`);await loadPerm();},
 'audit-clear':()=>{audit.filters=emptyAuditFilters();audit.offset=0;loadAudit();},
 'audit-page':el=>{audit.offset=Math.max(0,audit.offset+Number(el.dataset.dir)*audit.limit);loadAudit().then(()=>document.querySelector('.admin-audit')?.scrollIntoView({block:'nearest'}));},
 'audit-export':el=>exportAudit(el.dataset.format),
 'audit-step':el=>auditDetail((auditDetail.index||0)+Number(el.dataset.dir)),
 'audit-only':el=>{dlg?.close();audit.filters={...audit.filters,[el.dataset.key]:el.dataset.id};audit.offset=0;loadAudit();},
 'audit-copy':async el=>{const e=audit.entries[+el.dataset.index];try{await navigator.clipboard.writeText(JSON.stringify(e,null,2));ctx.toast('Copied entry as JSON');}catch{ctx.toast('Couldn’t copy. Select the text instead.');}},
 'share-add':async()=>{const u=document.getElementById('admin-share-user')?.value,role=document.getElementById('admin-share-role')?.value;if(!u)return ctx.toast('Choose a person to share with.');await setShare(share.type,share.id,u,role);ctx.toast(`Shared with ${userName(u)}`);await loadShare();},
 'share-remove':async el=>{await setShare(share.type,share.id,el.dataset.user,null);ctx.toast('Access removed');await loadShare();},
 'share-open-workspace':()=>{const ws=sheetById(share.id)?.workspaceId;if(ws)openShareDialog('workspace',ws);}
};
const changeHandlers={
 'perm-role':async el=>{const {type,id}=parseResource(el.dataset.key);const role=el.value||null;if(!role&&!perm.shares.some(s=>s.userId===el.dataset.user))return;await setShare(type,id,el.dataset.user,role);ctx.toast(role?`Role set to ${roleLabel(role)}`:'Access removed');await loadPerm();},
 'share-role':async el=>{await setShare(share.type,share.id,el.dataset.user,el.value);ctx.toast(`Role set to ${roleLabel(el.value)}`);await loadShare();},
 'audit-filter':el=>{audit.filters={...audit.filters,[el.dataset.key]:el.value};if(el.dataset.key==='workspaceId'&&audit.filters.sheetId&&sheetById(audit.filters.sheetId)?.workspaceId!==el.value&&el.value)audit.filters.sheetId='';audit.offset=0;loadAudit();}
};
const inputHandlers={
 'user-query':el=>{userQuery=el.value;userOffset=0;paint();},
 'perm-query':el=>{perm.listQuery=el.value;paint();},
 'audit-q':el=>{audit.filters={...audit.filters,q:el.value};audit.offset=0;clearTimeout(auditTimer);auditTimer=setTimeout(loadAudit,300);}
};
const run=(fn,el,e)=>Promise.resolve().then(()=>fn(el,e)).catch(err=>{ctx.toast(err.message);if(share.open)paintShare();});
document.addEventListener('click',e=>{
 for(const d of document.querySelectorAll('details.admin-menu[open]'))if(!d.contains(e.target))d.open=false;
 const el=e.target.closest('[data-admin-action]');
 if(el){if(el.disabled||el.getAttribute('aria-disabled')==='true')return;const fn=handlers[el.dataset.adminAction];if(fn){el.closest('details.admin-menu')?.removeAttribute('open');run(fn,el,e);}return;}
 const row=e.target.closest('tr[data-admin-row="audit"]');if(row&&!e.target.closest('button,a,select,input'))auditDetail(+row.dataset.index);
});
document.addEventListener('change',e=>{const el=e.target.closest?.('[data-admin-change]');if(el&&changeHandlers[el.dataset.adminChange])run(changeHandlers[el.dataset.adminChange],el,e);});
document.addEventListener('input',e=>{const el=e.target.closest?.('[data-admin-input]');if(el&&inputHandlers[el.dataset.adminInput])inputHandlers[el.dataset.adminInput](el);});
document.addEventListener('keydown',e=>{
 const row=e.target.closest?.('tr[data-admin-row="audit"]');
 if(row&&(e.key==='Enter'||e.key===' ')){e.preventDefault();auditDetail(+row.dataset.index);return;}
 if(row&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();(e.key==='ArrowDown'?row.nextElementSibling:row.previousElementSibling)?.focus();return;}
 const t=e.target.closest?.('.admin-tabs [role=tab]');
 if(t&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const i=ADMIN_TABS.indexOf(t.dataset.tab),n=e.key==='Home'?0:e.key==='End'?ADMIN_TABS.length-1:(i+(e.key==='ArrowRight'?1:-1)+ADMIN_TABS.length)%ADMIN_TABS.length;handlers.tab({dataset:{tab:ADMIN_TABS[n]}});return;}
 if(e.key==='Escape'){const d=e.target.closest?.('details.admin-menu[open]')||document.querySelector('details.admin-menu[open]');if(d){e.preventDefault();d.open=false;d.querySelector('summary')?.focus();}}
});
