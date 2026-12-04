// v0.14 access: what the signed-in person may do on the open sheet, in the browser.
// - Roles come from GET /api/access/me (refreshed when the workspace revision changes or the tab regains focus).
// - Viewers and commenters get read-only cells, no add-row/column/paste/delete/drag, and a "View only" badge;
//   commenters can still comment. Only owners/admins see "Delete sheet". The server enforces all of this too.
// - Formulas that read a sheet this person can't open show #NO ACCESS (lib/formulas.mjs setHiddenSheetCheck).
// - Opening /sheets/<id> for a hidden sheet shows a "You don't have access" page with Request access.
// - Access-request inbox items get a Review button (approve with a role, or decline).
// app.js hooks: initAccessUI(ctx), applyAccessUI({page,sheet,revision}) after each render, accessReadOnly(s) and
// readOnlyCell() in editor(), noAccessTitle(v) on error cells, checkNoAccessRoute() in readRoute(), accessInboxButton(x).
import {setHiddenSheetCheck,NO_ACCESS} from '/lib/formulas.mjs';
import {urlId} from '/lib/routes.mjs';
import {currentUser} from './auth.mjs';
import {roleOnSheet,isReadOnlyRole,canDeleteRole,hiddenCheck,blockedAction,sheetSegment} from './access-helpers.mjs';
export {roleOnSheet,isReadOnlyRole,canDeleteRole,blockedAction} from './access-helpers.mjs';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ROLE_TEXT={viewer:'Viewer',commenter:'Commenter',editor:'Editor',admin:'Admin',owner:'Owner'};
export const NO_ACCESS_TITLE='This formula refers to a sheet you don’t have access to. Ask its owner to share it with you.';
let ctx={getState:()=>null,render:()=>{},toast:m=>console.info(m)};
let info={loaded:false,isAdmin:false,workspaces:{},sheets:{},hidden:{names:new Set(),ids:new Set()}},infoKey='';
let current={page:'',sheet:null},lastRevision=null,refreshTimer=0;

const role=s=>roleOnSheet(s,{user:currentUser(),info});
export const accessRole=s=>role(s);
export const accessHiddenSources=()=>info.hiddenSources||{};
export const accessItemRole=id=>info.isAdmin||!info.loaded?null:info.itemRoles?.[id]||null;// ADM-07: my role on a report or dashboard (null: unknown or full)// ADM-07: {itemId: number of its source sheets hidden from me}
export const accessInfo=()=>info;// review 4 nav: workspace roles for create rights and the sidebar menus
export const accessReadOnly=s=>isReadOnlyRole(role(s));
export const noAccessTitle=v=>v===NO_ACCESS?NO_ACCESS_TITLE:'';
// A read-only cell for viewers and commenters (formula errors keep their style; #NO ACCESS explains itself).
export function readOnlyCell(c,v,text){
 if(c.type==='checkbox')return `<input type="checkbox" class="checkbox" disabled ${v===true?'checked':''} aria-label="${esc(c.name)} · view only">`;
 const err=String(v).startsWith('#');return `<span class="formula-value access-ro ${err?'error-value':''}" title="${esc(noAccessTitle(v)||(err?'':String(text??'')))}">${esc(text)||'—'}</span>`;
}

// ---- Loading
async function refresh(){
 const u=currentUser();if(!u)return;
 try{const r=await fetch('/api/access/me',{credentials:'same-origin',cache:'no-store'});if(!r.ok)return;const x=await r.json();
  const key=JSON.stringify(x);if(key===infoKey&&info.loaded)return;infoKey=key;
  info={loaded:true,isAdmin:!!x.isAdmin,workspaces:x.workspaces||{},sheets:x.sheets||{},hidden:{names:new Set((x.hidden?.names||[]).map(n=>String(n).toLowerCase())),ids:new Set(x.hidden?.ids||[])},hiddenSources:x.hiddenSources||{}/* ADM-07 */,itemRoles:x.itemRoles||{}};
  if(ctx.getState())ctx.render();
 }catch{}
}
const scheduleRefresh=(ms=400)=>{clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,ms);};

export function initAccessUI(c){
 ctx={...ctx,...c};loadCss();
 setHiddenSheetCheck(x=>!currentUser()?.isAdmin&&hiddenCheck(info.hidden)(x||{}));
 addEventListener('focus',()=>scheduleRefresh(100));
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scheduleRefresh(100);});
 refresh();
}
function loadCss(){if(document.querySelector('link[data-access-css]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/access.css?v=0.14.0';l.dataset.accessCss='';document.head.appendChild(l);}

// After every render: body classes drive what is hidden; the badge goes into the sheet heading.
export function applyAccessUI({page,sheet,revision}){
 current={page,sheet:page==='sheet'?sheet:null};
 if(revision!==lastRevision){lastRevision=revision;if(currentUser()&&!currentUser().isAdmin)scheduleRefresh();}
 const r=current.sheet?role(current.sheet):null,ro=isReadOnlyRole(r),b=document.body.classList;
 b.toggle('access-view-only',ro);b.toggle('access-viewer',r==='viewer');b.toggle('access-commenter',r==='commenter');b.toggle('access-no-delete',!!current.sheet&&!canDeleteRole(r));
 const h=document.querySelector('.sheet-heading h1');
 if(h&&ro&&!h.querySelector('.access-badge'))h.insertAdjacentHTML('beforeend',` <span class="access-badge" title="${r==='viewer'?'You can open and read this sheet. Ask an owner for edit access.':'You can read this sheet and add comments. Ask an owner for edit access.'}">${r==='viewer'?'View only':'View only · can comment'}</span>`);
}

// ---- Guards: stop edits before they start (and before the server would refuse them).
const inSheet=t=>current.sheet&&t?.closest?.('#app main, #dialog')&&!t.closest('#access-dialog,#admin-dialog');
const typing=t=>t?.closest?.('input:not(.cell-input),textarea:not(.cell-input),select:not(.cell-input),[contenteditable="true"]');
const stop=(e,msg)=>{e.preventDefault();e.stopImmediatePropagation();if(msg)ctx.toast(msg);};
document.addEventListener('click',e=>{
 const a=e.target.closest?.('[data-action]');if(!a||!inSheet(a))return;
 const why=blockedAction(a.dataset.action,role(current.sheet));if(why)stop(e,why);
},true);
for(const type of ['paste','cut','drop'])document.addEventListener(type,e=>{if(!inSheet(e.target)||typing(e.target)||!accessReadOnly(current.sheet))return;stop(e,'You have view-only access to this sheet.');},true);
document.addEventListener('dragstart',e=>{if(inSheet(e.target)&&accessReadOnly(current.sheet)&&!typing(e.target))stop(e);},true);
document.addEventListener('keydown',e=>{if((e.key==='Delete'||e.key==='Backspace')&&inSheet(e.target)&&!typing(e.target)&&accessReadOnly(current.sheet)&&!document.querySelector('dialog[open]'))stop(e);},true);

// ---- "You don't have access" page for /sheets/<id> of a sheet hidden from this person.
let wall=null,wallPoll=0;
export function checkNoAccessRoute(pathname,state){
 const seg=sheetSegment(pathname),u=currentUser();closeWall();
 if(!seg||!u||u.isAdmin||!state)return;
 if((state.sheets||[]).some(s=>s.id===seg||urlId(s.id)===encodeURIComponent(seg)))return;
 fetch('/api/access-requests/check?resourceType=sheet&resourceId='+encodeURIComponent(seg),{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(x=>{
  if(!x?.exists)return;if(x.canView){location.href='/sheets/'+urlId(x.resourceId);return;}
  showWall(x);
 }).catch(()=>{});
}
const shortDate=iso=>{const d=new Date(iso);return isNaN(d)?'':d.toLocaleDateString(undefined,{month:'short',day:'numeric'})+' at '+d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});};
const nameList=l=>l.length<=1?(l[0]||''):l.length===2?l.join(' and '):l.slice(0,-1).join(', ')+' and '+l[l.length-1];
function requestSentHtml(p){
 const asked=Array.isArray(p.askedNames)?p.askedNames:[],who=asked.length>4?nameList([...asked.slice(0,3),`${asked.length-3} others`]):nameList(asked);
 return `<p class="access-wall-lead">You asked for <b>${esc(ROLE_TEXT[p.role]||p.role)}</b> access${who?` and the request went to <b>${esc(who)}</b>`:''} on ${esc(shortDate(p.createdAt))}. You’ll get a notification when it’s decided, and this page opens the sheet once it’s approved.</p>${p.message?`<blockquote class="access-quote">${esc(p.message)}</blockquote>`:''}`;
}
function closeWall(){wall?.remove();wall=null;clearInterval(wallPoll);}
function showWall(x){
 closeWall();wall=document.createElement('section');wall.className='access-wall';wall.setAttribute('role','dialog');wall.setAttribute('aria-labelledby','access-wall-title');
 const pending=x.pending;
 wall.innerHTML=`<div class="access-wall-card"><div class="access-wall-icon" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div>
  <h1 id="access-wall-title">${pending?'Request sent':'You don’t have access to this sheet'}</h1>
  ${pending?requestSentHtml(pending):'<p class="access-wall-lead">Ask for access and the sheet’s owners will get a notification. This page opens the sheet once they approve.</p>'}
  <form class="access-wall-form" novalidate ${pending?'hidden':''}>
   <label>Access you need<select name="role">${['viewer','commenter','editor'].map(r=>`<option value="${r}" ${r===(pending?.role||'viewer')?'selected':''}>${ROLE_TEXT[r]}${r==='viewer'?' (read only)':r==='commenter'?' (read and comment)':' (make changes)'}</option>`).join('')}</select></label>
   <label>Message <span>(optional)</span><textarea name="message" rows="3" maxlength="500" placeholder="Why do you need it?"></textarea></label>
   <p class="access-wall-error" role="alert"></p>
   <div class="access-wall-actions"><button type="button" data-wall="home">Go to Home</button><button type="submit" class="primary">${pending?'Update request':'Request access'}</button></div>
  </form>${pending?`<div class="access-wall-actions is-sent"><button type="button" data-wall="withdraw">Withdraw request</button><button type="button" data-wall="change">Change request</button><button type="button" class="primary" data-wall="home2">Go to Home</button></div>`:''}</div>`;
 document.body.appendChild(wall);
 const form=wall.querySelector('form'),err=wall.querySelector('.access-wall-error');
 wall.querySelector('[data-wall="home"]').addEventListener('click',()=>{closeWall();history.pushState(null,'','/home');dispatchEvent(new PopStateEvent('popstate'));});
 form.addEventListener('submit',async e=>{e.preventDefault();err.textContent='';const f=Object.fromEntries(new FormData(form)),sb=form.querySelector('[type=submit]');sb.disabled=true;
  try{const r=await fetch('/api/access-requests',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({resourceType:'sheet',resourceId:x.resourceId,role:f.role,message:f.message})});const y=await r.json().catch(()=>({}));if(!r.ok)throw Error(y.error||'Couldn’t send the request.');
   const fresh=await fetch('/api/access-requests/check?resourceType=sheet&resourceId='+encodeURIComponent(x.resourceId),{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
   showWall({...x,pending:fresh?.pending||{id:y.request.id,role:y.request.role,createdAt:new Date().toISOString(),message:f.message||'',askedNames:[]}});ctx.toast(y.notified===0?'Request saved. Nobody can approve it yet; ask an admin.':'Request sent');
  }catch(ex){err.textContent=ex.message;sb.disabled=false;}});
 // ADM-08: after sending, a confirmation with Withdraw (and Change request to reopen the form).
 const home=()=>{closeWall();history.pushState(null,'','/home');dispatchEvent(new PopStateEvent('popstate'));};
 wall.querySelector('[data-wall="home2"]')?.addEventListener('click',home);
 wall.querySelector('[data-wall="change"]')?.addEventListener('click',()=>{form.hidden=false;wall.querySelector('.access-wall-actions.is-sent').hidden=true;const t=form.querySelector('textarea');if(t&&pending?.message)t.value=pending.message;form.querySelector('select')?.focus();});
 wall.querySelector('[data-wall="withdraw"]')?.addEventListener('click',async ev=>{const b=ev.currentTarget;b.disabled=true;try{const r=await fetch('/api/access-requests/'+encodeURIComponent(pending.id),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision:'withdraw'})});const y=await r.json().catch(()=>({}));if(!r.ok)throw Error(y.error||'Couldn’t withdraw the request.');ctx.toast('Request withdrawn');showWall({...x,pending:null});}catch(ex){b.disabled=false;ctx.toast(ex.message);}});
 if(pending)wallPoll=setInterval(()=>{if(!wall)return clearInterval(wallPoll);fetch('/api/access-requests/check?resourceType=sheet&resourceId='+encodeURIComponent(x.resourceId),{cache:'no-store'}).then(r=>r.ok?r.json():null).then(y=>{if(y?.canView)location.href='/sheets/'+urlId(x.resourceId);}).catch(()=>{});},15000);
 wall.querySelector('select')?.focus();
}

// ---- Deciding requests (inbox and Share dialog)
export function accessInboxButton(x){
 if(x.accessRequestId)return `<button type="button" data-access-action="review" data-id="${esc(x.accessRequestId)}">${x.read?'View request':'Review request'}</button>`;
 if(x.sheetId)return `<button type="button" data-access-action="open-sheet" data-id="${esc(x.sheetId)}">Open sheet</button>`;
 return '';
}
async function api(method,url,body){const r=await fetch(url,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const x=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(x.error||'Request failed ('+r.status+').'),{status:r.status});return x;}
export const decideRequest=(id,decision,roleName)=>api('POST','/api/access-requests/'+encodeURIComponent(id),{decision,...(roleName?{role:roleName}:{})});
let dlg=null;
export async function openRequestReview(id,{onDone}={}){
 let list;try{list=(await api('GET','/api/access-requests')).requests||[];}catch(e){return ctx.toast(e.message);}
 const r=list.find(x=>x.id===id);if(!r)return ctx.toast('This request was already decided, or the item no longer exists.');
 dlg?.remove();dlg=document.createElement('dialog');dlg.id='access-dialog';dlg.className='access-dialog';
 const what=r.resourceType==='sheet'?`the sheet <b>${esc(r.resourceName)}</b>${r.workspaceName?` in ${esc(r.workspaceName)}`:''}`:`the workspace <b>${esc(r.resourceName)}</b>`;
 dlg.innerHTML=`<form method="dialog" class="access-dialog-form"><div class="modal-head"><h2>Access request</h2><button type="button" data-close aria-label="Close">×</button></div><div class="modal-body">
  <p><b>${esc(r.userName)}</b> <span class="access-muted">${esc(r.userEmail)}</span> asked for <b>${esc(ROLE_TEXT[r.role]||r.role)}</b> access to ${what}.</p>
  ${r.message?`<blockquote class="access-quote">${esc(r.message)}</blockquote>`:''}<p class="access-muted">Requested ${esc(new Date(r.createdAt).toLocaleString())}${r.askedNames?.length?` · Sent to ${esc(nameList(r.askedNames))}. Whoever answers first decides.`:''}</p>
  <label class="field">Give them<select name="role">${['viewer','commenter','editor','admin'].map(x=>`<option value="${x}" ${x===r.role?'selected':''}>${ROLE_TEXT[x]}</option>`).join('')}</select></label>
  <p class="access-wall-error" role="alert"></p></div>
  <div class="modal-foot"><button type="button" data-decide="decline">Decline</button><button type="button" class="primary" data-decide="approve">Approve</button></div></form>`;
 document.body.appendChild(dlg);dlg.addEventListener('close',()=>{dlg?.remove();dlg=null;});
 dlg.querySelector('[data-close]').addEventListener('click',()=>dlg.close());
 dlg.addEventListener('keydown',e=>e.stopPropagation());
 for(const b of dlg.querySelectorAll('[data-decide]'))b.addEventListener('click',async()=>{const err=dlg.querySelector('.access-wall-error');err.textContent='';b.disabled=true;
  try{await decideRequest(r.id,b.dataset.decide,b.dataset.decide==='approve'?dlg.querySelector('select').value:null);ctx.toast(b.dataset.decide==='approve'?`Gave ${r.userName} access`:'Request declined');dlg.close();onDone?.();}
  catch(e){err.textContent=e.message;b.disabled=false;}});
 dlg.showModal();
}
document.addEventListener('click',e=>{
 const a=e.target.closest?.('[data-access-action]');if(!a)return;
 if(a.dataset.accessAction==='review'){e.preventDefault();openRequestReview(a.dataset.id,{onDone:()=>document.getElementById('dialog')?.open&&document.getElementById('dialog').close()});}
 if(a.dataset.accessAction==='open-sheet'){e.preventDefault();const s=(ctx.getState()?.sheets||[]).find(x=>x.id===a.dataset.id);if(!s)return ctx.toast('This sheet is not available.');document.getElementById('dialog')?.close();history.pushState(null,'','/sheets/'+urlId(s.id));dispatchEvent(new PopStateEvent('popstate'));}
});
