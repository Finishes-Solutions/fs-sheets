// Trash page (/trash) and "Delete workspace" (v0.14 Part F). The server keeps deleted sheets, workspaces
// (with their contents) and rows for a number of days (lib/trash.mjs); this page lists what the signed-in
// person may restore, and restores or deletes forever. app.js calls initTrash(ctx) once, renders trashPage()
// for page==='trash' and calls refreshTrash() after live changes. This module repaints only #trash-list.
import {removeWorkspace,filterTrash,daysLeft,describeCount,KIND_LABEL} from '/lib/trash-state.mjs';

const KINDS=[['','Everything'],['sheet','Sheets'],['workspace','Workspaces'],['row','Rows'],['file','Files']/* v0.15 files */,['form','Forms']/* v0.16 Q */,['dashboard','Dashboards'],['report','Reports'],['folder','Folders']/* SHELL-01 */];
let ctx={getState:()=>null,apply:()=>{},busy:()=>false,toast:m=>console.info(m),icon:()=>'',esc:s=>String(s??''),modal:()=>{},dialog:null,mutate:async()=>false,navigate:()=>{},actions:null,headers:null};
const data={status:'idle',items:[],days:30,error:'',code:0};
let query='',kind='',seq=0,notice=null,cssLoaded=false;
const esc=v=>ctx.esc(v),ic=(n,s=16)=>ctx.icon(n,s);
const loadCSS=()=>{if(cssLoaded||typeof document==='undefined'||document.querySelector('link[href^="/trash.css"]'))return;cssLoaded=true;const l=document.createElement('link');l.rel='stylesheet';l.href='/trash.css?v=0.14';document.head.appendChild(l);};

export function initTrash(c){
 ctx={...ctx,...c};
 if(ctx.actions)ctx.actions['delete-workspace']=deleteWorkspace;
 document.addEventListener('click',onClick);
 document.addEventListener('input',e=>{if(e.target?.id==='trash-search'){query=e.target.value;paint();}});
 document.addEventListener('change',e=>{if(e.target?.id==='trash-kind'){kind=e.target.value;paint();}});
}

// ---- Data
async function api(url,body){
 const r=await fetch(url,body?{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(ctx.headers?.()||{})},body:JSON.stringify(body)}:{credentials:'same-origin'});
 let x={};try{x=await r.json();}catch{}
 if(!r.ok)throw Object.assign(Error(x.error||'Request failed ('+r.status+').'),{status:r.status,data:x});
 return x;
}
async function load(quiet=false){
 const my=++seq;if(!quiet||data.status!=='ready'){data.status='loading';paint();}
 try{const x=await api('/api/trash');if(my!==seq)return;data.items=x.items||[];data.days=x.days||30;data.status='ready';data.error='';}
 catch(e){if(my!==seq)return;data.status='error';data.error=e.message;data.code=e.status||0;}
 paint();
}
// After a live change: re-read the list if the page is showing (deletes by others appear, restores disappear).
export function refreshTrash(){if(typeof document!=='undefined'&&document.getElementById('trash-root')){clearTimeout(refreshTrash.t);refreshTrash.t=setTimeout(()=>load(true),300);}}

const when=iso=>{const d=new Date(iso),now=new Date();return d.toDateString()===now.toDateString()?'Today '+d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):d.toLocaleString([],{month:'short',day:'numeric',year:d.getFullYear()===now.getFullYear()?undefined:'numeric',hour:'numeric',minute:'2-digit'});};

// ---- Page
export function trashPage(){
 loadCSS();if(data.status==='idle')setTimeout(()=>load(),0);
 return `<div id="trash-root" class="trash-page"><section class="sheet-heading"><div><div class="eyebrow">TRASH</div><h1>Trash</h1><p>Deleted sheets, workspaces, rows and forms stay here for ${data.days} days, then they are removed for good.</p></div></section>
 <div class="trash-tools"><input id="trash-search" type="search" placeholder="Search deleted items…" aria-label="Search Trash" autocomplete="off" value="${esc(query)}"><select id="trash-kind" aria-label="Type of item">${KINDS.map(([v,l])=>`<option value="${v}" ${v===kind?'selected':''}>${l}</option>`).join('')}</select></div>
 <div id="trash-list" aria-live="polite">${listHTML()}</div></div>`;
}
function paint(){const el=typeof document!=='undefined'&&document.getElementById('trash-list');if(el)el.innerHTML=listHTML();}
const btn=(label,action,attrs='',cls='')=>`<button type="button" class="${cls}" data-trash-action="${action}" ${attrs}>${label}</button>`;
function listHTML(){
 const note=notice?`<div class="trash-notice" role="status"><span>${esc(notice.text)}</span>${notice.loc?btn('Open','open',`data-index="0"`,'secondary'):''}${btn('×','dismiss','aria-label="Dismiss"','trash-x')}</div>`:'';
 if(data.status==='idle'||(data.status==='loading'&&!data.items.length))return note+`<div class="admin-state" role="status"><span class="admin-spinner" aria-hidden="true"></span>Loading Trash…</div>`;
 if(data.status==='error')return note+`<div class="admin-state is-error" role="alert"><b>Couldn’t load Trash.</b><span>${esc(data.error)}</span>${btn('Try again','retry')}</div>`;
 const items=filterTrash(data.items,{q:query,kind});
 if(!items.length)return note+`<div class="admin-state trash-empty">${ic('trash',22)}<b>${data.items.length?'Nothing matches':'Trash is empty'}</b><span>${data.items.length?'Try another search or type.':'When you delete a sheet, workspace or rows, they appear here and can be restored for '+data.days+' days.'}</span></div>`;
 const rows=items.map(x=>`<tr data-id="${esc(x.id)}"><td class="trash-name"><b>${esc(x.name)}</b><small>${esc(describeCount(x))}</small></td><td><span class="trash-kind">${KIND_LABEL[x.kind]||esc(x.kind)}</span></td><td class="trash-loc">${esc(x.location||'—')}${x.blocked?`<small>${esc(x.blocked)}</small>`:''}</td><td>${esc(x.deletedBy||'—')}</td><td title="${esc(new Date(x.deletedAt).toLocaleString())}">${esc(when(x.deletedAt))}<small>Removed in ${daysLeft(x.expiresAt)} day${daysLeft(x.expiresAt)===1?'':'s'}</small></td><td class="trash-actions">${x.canRestore?btn('Restore','restore',`data-id="${esc(x.id)}"`,'secondary'):''}${x.canPurge?btn('Delete forever','purge',`data-id="${esc(x.id)}"`,'danger'):''}</td></tr>`).join('');
 return note+`<div class="admin-result-line"><span><b>${items.length.toLocaleString()}</b> item${items.length===1?'':'s'}</span>${data.status==='loading'?'<span class="admin-updating">Updating…</span>':''}</div><div class="admin-table-wrap"><table class="admin-table trash-table"><thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Location</th><th scope="col">Deleted by</th><th scope="col">Deleted</th><th scope="col"><span class="admin-sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// ---- Actions
function onClick(e){
 const b=e.target.closest?.('[data-trash-action]');if(!b||!b.closest('#trash-root'))return;
 const a=b.dataset.trashAction,item=data.items.find(x=>x.id===b.dataset.id);
 if(a==='retry')return load();
 if(a==='dismiss'){notice=null;return paint();}
 if(a==='open'&&notice?.loc){const loc=notice.loc;notice=null;return ctx.navigate(loc);}
 if(a==='restore'&&item)return restore(item);
 if(a==='purge'&&item)return purge(item);
}
async function restore(item,workspaceId=null){
 if(ctx.busy()){ctx.toast('Wait for your changes to finish saving, then restore.');return;}
 try{
  const x=await api(`/api/trash/${encodeURIComponent(item.id)}/restore`,workspaceId?{workspaceId}:{});
  ctx.apply(x);const r=x.restored||{};
  notice={text:`Restored ${KIND_LABEL[item.kind]?.toLowerCase()||'item'} “${item.name}”.`,loc:r.kind==='workspace'?{page:'home',workspaceId:r.workspaceId}:r.kind==='form'?{page:'forms',workspaceId:r.workspaceId}/* v0.16 Q */:r.kind==='dashboard'?{page:'dashboards',workspaceId:r.workspaceId}:r.kind==='report'?{page:'reports',workspaceId:r.workspaceId}:r.kind==='folder'?{page:'home',workspaceId:r.workspaceId}/* SHELL-01 */:r.sheetId?{page:'sheet',sheetId:r.sheetId,workspaceId:r.workspaceId}:null};
  data.items=data.items.filter(y=>y.id!==item.id);paint();ctx.toast(notice.text);load(true);
 }catch(e){
  if(e.data?.needsWorkspace)return chooseWorkspace(item);
  ctx.toast(e.message);load(true);
 }
}
function chooseWorkspace(item){
 const ws=(ctx.getState()?.workspaces)||[];if(!ws.length){ctx.toast('Create a workspace first.');return;}
 ctx.modal('Restore “'+item.name+'”',`<p>The workspace this sheet was in no longer exists. Choose where to restore it.</p><label class="field">Workspace<select name="workspaceId">${ws.map(w=>`<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></label>`,f=>{restore(item,f.workspaceId);},'Restore');
}
async function purge(item){
 const extra=item.kind==='workspace'?' and everything in it':item.kind==='sheet'?' and all of its rows':'';
 if(!confirm(`Delete “${item.name}”${extra} forever?\n\nThis can’t be undone.`))return;
 try{await api(`/api/trash/${encodeURIComponent(item.id)}/delete`,{});data.items=data.items.filter(y=>y.id!==item.id);notice=null;paint();ctx.toast(`Deleted “${item.name}” forever.`);}
 catch(e){ctx.toast(e.message);load(true);}
}

// Workspace settings → Delete workspace…: moves the workspace and everything in it to Trash.
function deleteWorkspace(el){
 const st=ctx.getState();const id=el?.dataset?.id,w=st?.workspaces.find(x=>x.id===id);if(!w)return ctx.toast('Workspace not found.');
 const others=st.workspaces.filter(x=>x.id!==id);if(!others.length)return ctx.toast('You can’t delete the only workspace.');
 const sheets=st.sheets.filter(s=>s.workspaceId===id),rows=sheets.reduce((n,s)=>n+s.rows.length,0);
 ctx.modal('Delete workspace',`<p>Move <strong>${esc(w.name)}</strong> and everything in it to Trash?</p><p class="hint">${sheets.length} sheet${sheets.length===1?'':'s'} · ${rows.toLocaleString()} rows, with its folders, reports and dashboards. Owners and admins can restore it from Trash for ${data.days} days.</p>`,async()=>{
  ctx.navigate({page:'home',workspaceId:others[0].id});
  const ok=await ctx.mutate('Deleted workspace '+w.name,n=>{removeWorkspace(n,id);});
  if(ok){ctx.toast(`Moved “${w.name}” to Trash.`);refreshTrash();}
  return ok;
 },'Move to Trash');
}
