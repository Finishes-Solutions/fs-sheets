// Review 4 nav (NAV-01, NAV-04, NAV-06, NAV-07, NAV-08, ADM-03): the sidebar tree, create rights, the item
// menu, moving sheets and folders to another workspace, the account-menu entries, the read-only Workspace
// settings dialog and the in-app "We can't find that page".
// app.js hooks (each marked "review 4 nav"): initNav(ctx) at start-up; navSidebarTree(), navPlanningGroup(),
// navCoreFilter() and navAccountItems() in render(); navCreateMenuHTML() in the Create menu; navHomeActions() on Home;
// navNoteRoute() in readRoute(); navNotFoundShown()/navNotFoundPage() in render().
// The server enforces every rule here (lib/permissions.mjs checkWrite); this only decides what to offer.
import {navWorkspaceRole,navSheetRole,navAtLeast,navCanCreateWorkspace,navIsStaff,navCanEditWorkspace,navCanManageWorkspace,navEditableSheets,navTreeModel,navNameClash,navClashMessage,navMoveSheet,navMoveFolder,navMissingTarget,NAV_MISSING_NOUN} from './nav-helpers.mjs';
import {currentUser} from './auth.mjs';
import {accessInfo} from './access-ui.mjs';
import {urlId,expandId} from '/lib/routes.mjs';

let ctx={getState:()=>null,loc:()=>({}),toast:m=>console.info(m),render:()=>{}};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ic=(n,s=16)=>ctx.icon?ctx.icon(n,s):'';
const who=()=>({user:currentUser(),info:accessInfo()});
const st=()=>ctx.getState()||{workspaces:[],folders:[],sheets:[]};
const wsName=id=>st().workspaces.find(w=>w.id===id)?.name||'this workspace';
const sheetUrl=id=>location.origin+'/sheets/'+urlId(id);

// ---- Collapsed / opened workspaces and folders, and the filter text, kept on this device.
const KEY='sheets-nav-tree';
let collapsed=new Set(),opened=new Set(),filterText='';
try{const x=JSON.parse(localStorage.getItem(KEY)||'{}');collapsed=new Set(x.collapsed||[]);opened=new Set(x.opened||[]);}catch{}
const persist=()=>{try{localStorage.setItem(KEY,JSON.stringify({collapsed:[...collapsed],opened:[...opened]}));}catch{}};

export function initNav(c){
 ctx={...ctx,...c};loadCss();
 Object.assign(ctx.actions,{
  'nav-toggle':el=>toggle(el.dataset.id,el.dataset.kind),
  'nav-open-workspace':el=>{const id=el.dataset.id;if(!(ctx.loc().page==='home'&&ctx.loc().workspaceId===id)){collapsed.delete(id);opened.add(id);persist();}ctx.actions['open-workspace']({dataset:{id}});},
  'nav-item-menu':el=>openItemMenu(el,el.dataset.kind,el.dataset.id),
  'nav-filter-clear':()=>{filterText='';repaintTree();document.getElementById('nav-tree-filter')?.focus();},
  'nav-create-row':el=>createRowIn(el.dataset.id),
  'nav-open-form':el=>{ctx.closeCreateMenu?.();window.open('/f/'+encodeURIComponent(el.dataset.id),'_blank','noopener');},
  'nav-missing-home':()=>{missing=null;ctx.go({page:'home'});},
  'nav-missing-trash':()=>{missing=null;ctx.go({page:'trash'});},
  'nav-move-sheet':el=>moveSheetDialog(el.dataset.id),
  'nav-move-folder':el=>moveFolderDialog(el.dataset.id),
  'nav-share-workspace':el=>{ctx.dialog?.close();ctx.openShareDialog('workspace',el.dataset.id);},
 });
 // Guards in front of create actions a person would be refused (the server refuses them too).
 const guard=(name,ok,why)=>{const base=ctx.actions[name];if(!base)return;ctx.actions[name]=(...a)=>ok()?base(...a):ctx.toast(why());};
 guard('new-workspace',()=>navCanCreateWorkspace(who()),()=>'Only admins and staff who edit a workspace can create workspaces. Ask an admin.');
 guard('new-from-template',()=>navCanCreateWorkspace(who()),()=>'Only admins and staff who edit a workspace can start a project. Ask an admin.');
 for(const name of ['new-folder','new-sheet','import','smartsheet-import'])guard(name,()=>navCanEditWorkspace(ctx.loc().workspaceId,who()),()=>`You need editor access to “${wsName(ctx.loc().workspaceId)}” to add to it.${managersLine(ctx.loc().workspaceId,' ')}`);
 // Folder settings and Sheet settings get "Move to another workspace…".
 const addMove=(name,make)=>{const base=ctx.actions[name];if(!base)return;ctx.actions[name]=el=>{const out=base(el);const d=ctx.dialog;const extra=make(el);if(extra&&d?.open){const body=d.querySelector('.modal-body');body?.querySelector('[data-action="delete-folder"],[data-action="delete-sheet"],[data-nav-move-anchor]')?.insertAdjacentHTML('beforebegin',extra);/* sheetmenu: Sheet properties has no Delete button */}return out;};};
 addMove('folder-settings',el=>{const f=st().folders.find(x=>x.id===el?.dataset?.id);return f&&canMoveFolder(f)?`<div class="action-row nav-move-row">${btn(ic('folder',15)+' Move to another workspace…','nav-move-folder',`data-id="${esc(f.id)}"`)}</div>`:'';});
 addMove('sheet-settings',()=>{const s=st().sheets.find(x=>x.id===ctx.loc().sheetId);return s&&canMoveSheet(s)?`<div class="action-row nav-move-row">${btn(ic('folder',15)+' Move to another workspace…','nav-move-sheet',`data-id="${esc(s.id)}"`)}</div>`:'';});
 // The filter repaints only the tree, so typing never re-renders the page.
 document.addEventListener('input',e=>{if(e.target?.id==='nav-tree-filter'){filterText=e.target.value;repaintTree();}});
 document.addEventListener('keydown',e=>{if(e.target?.id==='nav-tree-filter'&&e.key==='Escape'&&filterText){e.preventDefault();e.stopPropagation();filterText='';e.target.value='';repaintTree();}},true);
 // Right-click on any tree row opens the same menu as its ··· button.
 document.addEventListener('contextmenu',e=>{const row=e.target.closest?.('.nav-tree [data-nav-kind]');if(!row)return;e.preventDefault();openItemMenu(row.querySelector('.nav-more')||row,row.dataset.navKind,row.dataset.navId,{x:e.clientX,y:e.clientY});});
 // Leaving the "can't find" page: any other control clears it.
 document.addEventListener('click',e=>{if(!missing)return;const a=e.target.closest?.('[data-action]');if(a&&!a.closest('.nav-notfound'))missing=null;},true);
 managersCache.clear();
}
function loadCss(){if(document.querySelector('link[data-nav-css]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/nav.css?v=0.16.4';l.dataset.navCss='';document.head.appendChild(l);}
const btn=(label,action,extra='',cls='')=>`<button type="button" class="${cls}" data-action="${action}" ${extra}>${label}</button>`;

// ---- Who can change a workspace (ADM-03) or grant access to it (NAV-04): GET /api/workspaces/:id/managers.
const managersCache=new Map();
function managers(wsId){
 if(!wsId)return null;const hit=managersCache.get(wsId);if(hit&&Date.now()-hit.at<60000)return hit.value;
 if(!hit||!hit.loading){managersCache.set(wsId,{at:hit?.at||0,value:hit?.value||null,loading:true});
  fetch('/api/workspaces/'+encodeURIComponent(wsId)+'/managers',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(x=>{managersCache.set(wsId,{at:Date.now(),value:x,loading:false});if(x)for(const el of document.querySelectorAll(`[data-nav-managers="${CSS.escape(wsId)}"]`))el.textContent=managersText(x);}).catch(()=>managersCache.set(wsId,{at:Date.now(),value:null,loading:false}));}
 return hit?.value||null;
}
const names=list=>list.length<=1?list.join(''):list.slice(0,-1).join(', ')+' or '+list[list.length-1];
function managersText(x){if(!x)return '';const n=(x.managers||[]).map(m=>m.name).slice(0,4);if(!n.length)return 'Ask an admin.';return `Ask ${names(n)}${x.admins?' (admin)':''}.`;}
function managersLine(wsId,lead=''){const x=managers(wsId);return lead+(x?managersText(x):'Ask the workspace owner.');}
const managersSpan=wsId=>`<span data-nav-managers="${esc(wsId)}">${esc(managersText(managers(wsId))||'Ask the workspace owner.')}</span>`;

// ---- Rights for the menus
const sheetRole=s=>navSheetRole(s,who());
const canMoveSheet=s=>navAtLeast(sheetRole(s),'admin')&&moveTargets().length>1;
const canMoveFolder=f=>navCanManageWorkspace(f.workspaceId,who())&&moveTargets().length>1;
const moveTargets=()=>st().workspaces.filter(w=>navCanEditWorkspace(w.id,who()));

// ---- Sidebar (NAV-01)
export function navSidebarTree(){
 const s=st(),{page,workspaceId,sheetId}=ctx.loc(),model=navTreeModel(s,{query:filterText,collapsed,open:opened,currentWs:workspaceId});
 const canCreate=navCanCreateWorkspace(who())||navCanEditWorkspace(workspaceId,who())||navEditableSheets(s,who()).length>0;
 return `<div class="section-label nav-tree-head">WORKSPACES <span class="nav-count">${s.workspaces.length}</span>${canCreate?btn(ic('plus',15),'create-menu','aria-label="Create new item" aria-haspopup="menu" title="Create"'):''}</div>
 <div class="nav-tree-filter">${ic('search',14)}<input id="nav-tree-filter" type="search" placeholder="Filter sheets and folders" aria-label="Filter sheets, folders and workspaces" autocomplete="off" value="${esc(filterText)}">${filterText?btn('×','nav-filter-clear','aria-label="Clear filter"','nav-filter-clear'):''}</div>
 <div class="sheet-tree nav-tree" role="tree" aria-label="Workspaces">${treeBody(model,{page,workspaceId,sheetId})}</div>`;
}
function treeBody(model,{page,workspaceId,sheetId}){
 if(!model.length)return filterText?`<p class="nav-tree-empty">No sheets match “${esc(filterText)}”.</p>`:'<p class="nav-tree-empty">No workspaces yet.</p>';
 const sheetRow=x=>`<div class="nav-row nav-sheet-row" data-nav-kind="sheet" data-nav-id="${esc(x.id)}" role="treeitem"><button class="nav-sheet ${page==='sheet'&&x.id===sheetId?'active':''}" data-action="sheet" data-id="${esc(x.id)}" title="${esc(x.name)}" ${page==='sheet'&&x.id===sheetId?'aria-current="page"':''}>${ic('sheet',15)}<span>${mark(x.name)}</span></button>${btn(ic('more',14),'nav-item-menu',`data-kind="sheet" data-id="${esc(x.id)}" aria-label="Options for ${esc(x.name)}" aria-haspopup="menu"`,'nav-more')}</div>`;
 return model.map(w=>{const id=w.workspace.id,cur=id===workspaceId;
  const kids=w.open?`<div class="nav-children" role="group">${w.sheets.map(sheetRow).join('')}${w.folders.map(f=>`<div class="nav-folder" role="treeitem" aria-expanded="${f.open}"><div class="nav-row folder-label" data-nav-kind="folder" data-nav-id="${esc(f.folder.id)}">${btn(ic('chevron',14),'nav-toggle',`data-kind="folder" data-id="${esc(f.folder.id)}" aria-label="${f.open?'Collapse':'Expand'} ${esc(f.folder.name)}" aria-expanded="${f.open}"`,'nav-twisty'+(f.open?' open':''))}<button type="button" class="nav-folder-name" data-action="nav-toggle" data-kind="folder" data-id="${esc(f.folder.id)}">${ic('folder',15)}<span>${mark(f.folder.name)}</span></button><small class="nav-count">${f.sheets.length}</small>${btn(ic('more',14),'nav-item-menu',`data-kind="folder" data-id="${esc(f.folder.id)}" aria-label="Options for folder ${esc(f.folder.name)}" aria-haspopup="menu"`,'nav-more')}<i hidden data-action="folder-settings" data-id="${esc(f.folder.id)}"></i></div>${f.open?`<div class="nav-children" role="group">${f.sheets.map(sheetRow).join('')||'<p class="nav-tree-empty">Empty folder</p>'}</div>`:''}</div>`).join('')}${!w.sheets.length&&!w.folders.length?'<p class="nav-tree-empty">No sheets yet</p>':''}</div>`:'';
  return `<div class="nav-ws ${cur?'current':''}" role="treeitem" aria-expanded="${w.open}"><div class="nav-row nav-ws-row" data-nav-kind="workspace" data-nav-id="${esc(id)}">${btn(ic('chevron',14),'nav-toggle',`data-kind="workspace" data-id="${esc(id)}" aria-label="${w.open?'Collapse':'Expand'} ${esc(w.workspace.name)}" aria-expanded="${w.open}"`,'nav-twisty'+(w.open?' open':''))}<button type="button" class="nav-ws-name ${page==='home'&&cur?'active':''}" data-action="nav-open-workspace" data-id="${esc(id)}" title="${esc(w.workspace.name)}"><span>${mark(w.workspace.name)}</span></button><small class="nav-count">${w.count}</small>${btn(ic('more',14),'nav-item-menu',`data-kind="workspace" data-id="${esc(id)}" aria-label="Options for workspace ${esc(w.workspace.name)}" aria-haspopup="menu"`,'nav-more')}</div>${kids}</div>`;
 }).join('');
}
function mark(text){const t=String(text??'');if(!filterText.trim())return esc(t);const i=t.toLowerCase().indexOf(filterText.trim().toLowerCase());if(i<0)return esc(t);const n=filterText.trim().length;return esc(t.slice(0,i))+'<mark>'+esc(t.slice(i,i+n))+'</mark>'+esc(t.slice(i+n));}
function repaintTree(){const el=document.querySelector('.sidebar .nav-tree');if(!el)return;const {page,workspaceId,sheetId}=ctx.loc();el.innerHTML=treeBody(navTreeModel(st(),{query:filterText,collapsed,open:opened,currentWs:workspaceId}),{page,workspaceId,sheetId});const c=document.querySelector('.nav-filter-clear');if(!!c!==!!filterText){const input=document.getElementById('nav-tree-filter');input?.insertAdjacentHTML('afterend',filterText?btn('×','nav-filter-clear','aria-label="Clear filter"','nav-filter-clear'):'');if(!filterText)c?.remove();}}
function toggle(id,kind){
 const {workspaceId}=ctx.loc();
 if(kind==='workspace'){const isOpen=opened.has(id)||(id===workspaceId&&!collapsed.has(id));if(isOpen){collapsed.add(id);opened.delete(id);}else{collapsed.delete(id);opened.add(id);}}
 else{if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);}
 persist();if(filterText)return;repaintTree();
 document.querySelector(`.nav-tree [data-action="nav-toggle"][data-kind="${kind}"][data-id="${CSS.escape(id)}"].nav-twisty`)?.focus();
}
// "Planning & data" folds the four planning tools into one row; only staff see it (NAV-04).
export function navPlanningGroup(page,itemsHTML,pages){
 if(!navIsStaff(who()))return '';
 const open=pages.includes(page);
 return `<details class="nav-planning" ${open?'open':''}><summary class="nav-item ${open?'active':''}">${ic('portfolios')}<span>Planning &amp; data</span>${ic('chevron',14)}</summary><nav class="planning-navigation" aria-label="Planning and data">${itemsHTML}</nav></details>`;
}
// Main links a person can use: Automations is for staff.
export const navCoreFilter=([p])=>p!=='automations'||navIsStaff(who());
// Account menu entries (NAV-01/NAV-06): Activity, Trash, and for admins Admin and Test lab.
export function navAccountItems(){
 const u=currentUser(),go=page=>()=>ctx.go({page});
 return [{label:'Activity',run:go('activity')},{label:'Trash',run:go('trash')},...(ctx.adminVisible?.()?[{label:'Admin',run:go('admin')}]:[]),...(!u||u.isAdmin?[{label:'Test lab',run:go('testing')}]:[])];
}

// ---- Create menu and Home (NAV-04, ADM-03)
export function navCreateMenuHTML(items,button){
 const w=who(),wsId=ctx.loc().workspaceId,editWs=navCanEditWorkspace(wsId,w),newWs=navCanCreateWorkspace(w);
 const allowed={'new-sheet':editWs,'new-folder':editWs,'new-report':editWs,'new-dashboard':editWs,'new-form':navEditableSheets(st(),w).some(s=>s.workspaceId===wsId),'new-workspace':newWs,'new-from-template':newWs,'smartsheet-import':editWs};
 const shown=items.filter(([,a])=>allowed[a]??editWs);
 let html=shown.map(([name,action])=>button('＋ '+name,'create-menu-item',`role="menuitem" data-next="${action}"`)).join('');
 if(!editWs){
  const mine=navEditableSheets(st(),w).slice(0,6),extra=[];
  for(const s of mine){const forms=(s.forms||[]).filter(f=>!f.closed).slice(0,2);if(forms.length)for(const f of forms)extra.push(button('＋ '+esc(f.name||'Form')+` <small>${esc(s.name)}</small>`,'nav-open-form',`role="menuitem" data-id="${esc(f.id)}"`));else extra.push(button(`＋ Row in ${esc(s.name)}`,'nav-create-row',`role="menuitem" data-id="${esc(s.id)}"`));}
  if(extra.length)html+=`<div class="context-menu-title">What you can add</div>`+extra.join('');
  html+=`<p class="nav-menu-note">To create sheets or folders in “${esc(wsName(wsId))}” you need editor access. ${managersSpan(wsId)}</p>`;
 }
 return html;
}
export const navHomeStaff=()=>navIsStaff(who());
export const navHomeActions=html=>navCanEditWorkspace(ctx.loc().workspaceId,who())?html:'';
function createRowIn(id){
 ctx.closeCreateMenu?.();const s=st().sheets.find(x=>x.id===id);if(!s)return ctx.toast('That sheet is no longer available.');
 ctx.actions.sheet({dataset:{id}});
 Promise.resolve(ctx.actions['add-row']?.({dataset:{}})).then(()=>{ctx.toast(`Added a row at the bottom of ${s.name}`);requestAnimationFrame(()=>{const g=document.querySelector('.grid-scroll');if(g)g.scrollTop=g.scrollHeight;});});
}

// ---- Item menu: the same ··· / right-click menu on every tree item (NAV-01)
let menuEl=null,menuAnchor=null;
function closeMenu(restore){menuEl?.remove();menuEl=null;document.removeEventListener('mousedown',outside,true);document.removeEventListener('keydown',onMenuKey,true);if(restore)menuAnchor?.focus?.();menuAnchor?.setAttribute?.('aria-expanded','false');menuAnchor=null;}
const outside=e=>{if(menuEl&&!menuEl.contains(e.target)&&e.target!==menuAnchor)closeMenu(false);};
function onMenuKey(e){
 if(!menuEl)return;const items=[...menuEl.querySelectorAll('button:not([disabled])')],i=items.indexOf(document.activeElement);
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu(true);}
 else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const n=items.length;items[(i+(e.key==='ArrowDown'?1:-1)+n)%n]?.focus({preventScroll:true});}
 else if(e.key==='Tab')closeMenu(false);
}
function itemEntries(kind,id){
 const s=st(),w=who(),out=[];const add=(label,run,{danger=false}={})=>out.push({label,run,danger});
 if(kind==='sheet'){
  const x=s.sheets.find(y=>y.id===id);if(!x)return [];const r=sheetRole(x);
  add('Open',()=>ctx.actions.sheet({dataset:{id}}));
  add('Open in new tab',()=>window.open(sheetUrl(id),'_blank','noopener'));
  add('Copy link',()=>copy(sheetUrl(id)));
  if(navAtLeast(r,'editor'))add('Rename…',()=>renameSheet(id));
  if(navCanEditWorkspace(x.workspaceId,w))add('Duplicate',()=>withSheet(id,()=>ctx.actions.duplicate?.(),{keep:true}));
  if(canMoveSheet(x))add('Move to another workspace…',()=>moveSheetDialog(id));
  if(navAtLeast(r,'admin'))add('Share…',()=>ctx.openShareDialog('sheet',id));
  if(navAtLeast(r,'admin'))add('Move to Trash…',()=>withSheet(id,()=>ctx.actions['delete-sheet']?.()),{danger:true});
  return out;
 }
 if(kind==='folder'){
  const f=s.folders.find(y=>y.id===id);if(!f)return [];const edit=navCanEditWorkspace(f.workspaceId,w);
  add(collapsed.has(id)?'Expand':'Collapse',()=>toggle(id,'folder'));
  if(edit)add('New sheet in this folder…',()=>inWorkspace(f.workspaceId,()=>{ctx.actions['new-sheet']?.();const sel=ctx.dialog?.querySelector('select[name="folder"]');if(sel){sel.value=id;sel.dispatchEvent(new Event('change',{bubbles:true}));}}));
  if(edit)add('Rename or settings…',()=>ctx.actions['folder-settings']?.({dataset:{id}}));
  if(canMoveFolder(f))add('Move to another workspace…',()=>moveFolderDialog(id));
  if(edit)add('Move to Trash',()=>ctx.actions['delete-folder']?.({dataset:{id}}),{danger:true});
  return out;
 }
 const ws=s.workspaces.find(y=>y.id===id);if(!ws)return [];
 const edit=navCanEditWorkspace(id,w),manage=navCanManageWorkspace(id,w);
 add('Open workspace',()=>ctx.actions['open-workspace']({dataset:{id}}));
 if(edit)add('New sheet…',()=>inWorkspace(id,()=>ctx.actions['new-sheet']?.()));
 if(edit)add('New folder…',()=>inWorkspace(id,()=>ctx.actions['new-folder']?.()));
 if(manage)add('Share…',()=>ctx.openShareDialog('workspace',id));
 add(manage?'Workspace settings…':'About this workspace…',()=>navWorkspaceSettings(id));
 return out;
}
function openItemMenu(anchor,kind,id,at=null){
 if(menuEl&&menuAnchor===anchor&&!at)return closeMenu(true);
 closeMenu(false);const entries=itemEntries(kind,id);if(!entries.length)return;
 menuAnchor=anchor;anchor?.setAttribute?.('aria-expanded','true');
 menuEl=document.createElement('div');menuEl.className='grid-context-menu nav-item-menu';menuEl.setAttribute('role','menu');
 const s=st(),name=(kind==='sheet'?s.sheets:kind==='folder'?s.folders:s.workspaces).find(x=>x.id===id)?.name||'';
 menuEl.setAttribute('aria-label',`Options for ${name}`);
 menuEl.innerHTML=`<div class="context-menu-title">${esc(name)}</div>`+entries.map((e,i)=>`<button type="button" role="menuitem" class="${e.danger?'danger':''}" data-nav-entry="${i}">${esc(e.label)}</button>`).join('');
 if(kind==='sheet'&&!navAtLeast(sheetRole(s.sheets.find(x=>x.id===id)),'editor'))menuEl.insertAdjacentHTML('beforeend',`<p class="nav-menu-note">You can view this sheet. Ask its owner to change it.</p>`);
 menuEl.addEventListener('click',e=>{const b=e.target.closest('[data-nav-entry]');if(!b)return;const entry=entries[Number(b.dataset.navEntry)];closeMenu(false);entry?.run();});
 document.body.appendChild(menuEl);
 const r=at?{left:at.x,right:at.x,top:at.y,bottom:at.y}:anchor.getBoundingClientRect(),w=menuEl.offsetWidth,h=menuEl.offsetHeight;
 menuEl.style.left=Math.max(8,Math.min(at?r.left:r.right+4,innerWidth-w-8))+'px';menuEl.style.top=Math.max(8,Math.min(r.top,innerHeight-h-8))+'px';
 setTimeout(()=>{document.addEventListener('mousedown',outside,true);document.addEventListener('keydown',onMenuKey,true);},0);
 menuEl.querySelector('button')?.focus({preventScroll:true});
}
async function copy(text){try{await navigator.clipboard.writeText(text);ctx.toast('Link copied');}catch{prompt('Copy this link',text);}}
// Runs a sheet action from app.js (which works on the open sheet) for another sheet, then puts the open sheet back
// (once its dialog closes). keep: on a sheet page, stay where the action went (Duplicate opens the copy).
async function withSheet(id,fn,{keep=false}={}){
 const prev=ctx.loc();ctx.setSheet(id);
 const restore=()=>{const l=ctx.loc();if(!(keep&&l.page==='sheet'&&l.sheetId!==id)&&st().sheets.some(s=>s.id===prev.sheetId))ctx.setSheet(prev.sheetId,prev.workspaceId);ctx.render();};
 await fn();if(ctx.dialog?.open)ctx.dialog.addEventListener('close',restore,{once:true});else restore();
}
// Runs a create action from app.js (which works on the current workspace) for another workspace.
function inWorkspace(id,fn){const l=ctx.loc();if(l.workspaceId===id){fn();return;}if(l.page==='sheet')ctx.actions['open-workspace']({dataset:{id}});else ctx.setWorkspace(id);fn();}

// ---- Rename (NAV-07: the clash names the other sheet's workspace and folder)
function renameSheet(id){
 const s=st().sheets.find(x=>x.id===id);if(!s)return;
 ctx.modal('Rename sheet',`<label class="field">Sheet name<input name="name" type="text" value="${esc(s.name)}" required maxlength="200"></label><p class="hint">Formulas in other sheets that use this name are updated.</p>`,f=>{
  const name=String(f.name||'').trim();if(!name)throw Error('Enter a sheet name.');if(name===s.name)return true;
  const c=navNameClash(st(),name,id);if(c)throw Error(navClashMessage(c,name));
  let updated=0;return ctx.mutate('Renamed sheet '+s.name+' to '+name,n=>{updated=ctx.applySheetRename(n,s.name,name);n.sheets.find(x=>x.id===id).name=name;}).then(ok=>{if(ok)ctx.toast(updated?`Renamed · ${updated} formula reference${updated===1?'':'s'} updated`:'Renamed');return ok;});
 },'Rename');
 requestAnimationFrame(()=>{const i=ctx.dialog?.querySelector('input[name="name"]');i?.focus();i?.select();});
}
export {navNameClash,navClashMessage};

// ---- Move to another workspace (NAV-07)
const folderOptions=wsId=>[`<option value="">Workspace root</option>`,...st().folders.filter(f=>f.workspaceId===wsId).map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`)].join('');
function moveSheetDialog(id){
 const s=st().sheets.find(x=>x.id===id);if(!s)return ctx.toast('That sheet is no longer available.');
 const targets=moveTargets();const first=targets.find(w=>w.id!==s.workspaceId)||targets[0];
 ctx.modal('Move to another workspace',`<p>Move <b>${esc(s.name)}</b> from <b>${esc(wsName(s.workspaceId))}</b>. Its rows, history, files, forms and automations go with it, and links to it keep working.</p>
  <label class="field">Workspace<select name="workspace" data-nav-move-ws>${targets.map(w=>`<option value="${esc(w.id)}" ${w.id===first?.id?'selected':''}>${esc(w.name)}${w.id===s.workspaceId?' (current)':''}</option>`).join('')}</select></label>
  <label class="field">Folder<select name="folder" data-nav-move-folder>${folderOptions(first?.id)}</select></label>
  <p class="hint">People who were given access to the whole of “${esc(wsName(s.workspaceId))}” lose access to it; people the sheet itself is shared with keep theirs. Only workspaces you can edit are listed.</p>`,f=>{
  if(!f.workspace)throw Error('Choose a workspace.');
  if(f.workspace===s.workspaceId&&(f.folder||null)===(s.folderId||null))return true;
  const to=wsName(f.workspace),folder=f.folder?st().folders.find(x=>x.id===f.folder)?.name:'';
  const wasOpen=ctx.loc().page==='sheet'&&ctx.loc().sheetId===id;/* sheetmenu: the save redraws first, so remember whether the moved sheet was open */
  return ctx.mutate(`Moved ${s.name} to ${to}`,n=>{navMoveSheet(n,id,f.workspace,f.folder||null);}).then(ok=>{if(ok){if(wasOpen)ctx.go({page:'sheet',sheetId:id,workspaceId:f.workspace});else if(ctx.loc().sheetId===id)ctx.setWorkspace(f.workspace);ctx.toast(`Moved ${s.name} to ${to}${folder?' › '+folder:''}`);}return ok;});
 },'Move');
 wireWorkspaceSelect();
}
function moveFolderDialog(id){
 const f=st().folders.find(x=>x.id===id);if(!f)return ctx.toast('That folder is no longer available.');
 const targets=moveTargets().filter(w=>w.id!==f.workspaceId),inside=st().sheets.filter(s=>s.folderId===id);
 if(!targets.length)return ctx.toast('There is no other workspace you can edit.');
 const blocked=inside.filter(s=>!navAtLeast(sheetRole(s),'admin'));
 ctx.modal('Move folder to another workspace',`<p>Move the folder <b>${esc(f.name)}</b> and its ${inside.length} sheet${inside.length===1?'':'s'} from <b>${esc(wsName(f.workspaceId))}</b>. Rows, history, files, forms and automations go with them.</p>
  <label class="field">Workspace<select name="workspace">${targets.map(w=>`<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></label>
  ${blocked.length?`<p class="hint nav-warn">You can’t move ${blocked.length} of its sheets (${esc(blocked.slice(0,3).map(s=>s.name).join(', '))}${blocked.length>3?'…':''}): only their owners or admins can.</p>`:''}<p class="hint">Only workspaces you can edit are listed.</p>`,x=>{
  if(blocked.length)throw Error('Ask an owner or admin of those sheets to move the folder.');
  const to=wsName(x.workspace);
  return ctx.mutate(`Moved folder ${f.name} to ${to}`,n=>{navMoveFolder(n,id,x.workspace);}).then(ok=>{if(ok){ctx.toast(`Moved ${f.name} to ${to}`);if(inside.some(s=>s.id===ctx.loc().sheetId))ctx.setWorkspace(x.workspace);}return ok;});
 },'Move folder');
}
function wireWorkspaceSelect(){const d=ctx.dialog,ws=d?.querySelector('[data-nav-move-ws]'),fs=d?.querySelector('[data-nav-move-folder]');if(!ws||!fs)return;ws.addEventListener('change',()=>{fs.innerHTML=folderOptions(ws.value);fs.dispatchEvent(new Event('change',{bubbles:true}));});}

// ---- Workspace settings (ADM-03): owners and admins get the editable dialog; everyone else reads it.
export function navWorkspaceSettings(id){
 const ws=st().workspaces.find(w=>w.id===id);if(!ws)return ctx.toast('Workspace not found.');
 const role=navWorkspaceRole(id,who());
 if(navAtLeast(role,'admin')){
  ctx.modal('Workspace settings',`<label class="field">Name<input name="name" type="text" value="${esc(ws.name)}" required maxlength="120"></label><div class="action-row">${btn(ic('user',15)+' Share workspace…','nav-share-workspace',`data-id="${esc(id)}"`)}${navAtLeast(role,'owner')?btn(ic('trash',15)+' Delete workspace…','delete-workspace',`data-id="${esc(id)}"`,'danger'):''}</div>`,f=>{const name=String(f.name||'').trim();if(!name)throw Error('Enter a name.');if(name===ws.name)return true;return ctx.mutate('Renamed workspace',n=>{n.workspaces.find(w=>w.id===id).name=name;});});
  return;
 }
 const s=st(),mine=s.sheets.filter(x=>x.workspaceId===id),roleText={viewer:'view',commenter:'comment on',editor:'edit'}[role]||'';
 ctx.modal('About this workspace',`<p class="nav-ws-title">${esc(ws.name)}</p>
  <p>${role?`You can ${roleText} everything in this workspace.`:`You can open ${mine.length} sheet${mine.length===1?'':'s'} in this workspace.`}</p>
  <p class="hint">Only its owners and admins can rename, share or delete it. ${managersSpan(id)}</p>`,()=>true,'Close');
 const d=ctx.dialog;d?.querySelector('.modal-foot [data-action="close"]')?.remove();
}

// ---- Links to things that don't exist (NAV-08)
let missing=null,missingSnap='';
const snap=()=>{const l=ctx.loc();return JSON.stringify([l.page,l.sheetId,l.reportId,l.dashboardId]);};
export function navNoteRoute(route,pathname,state,hash=''){
 if(String(hash).startsWith('#/')){missing=null;return;}
 const sheets=state?.sheets||[];
 missing=navMissingTarget(route,pathname,state,{report:id=>/^source-/.test(id)&&sheets.some(s=>'source-'+s.id===id),dashboard:id=>/^sheet-/.test(id)&&sheets.some(s=>'sheet-'+s.id===id)});
 missingSnap='';if(missing){missing.trash=null;checkTrash(missing);}
}
export function navNotFoundShown(){
 if(!missing)return false;const now=snap();
 if(!missingSnap)missingSnap=now;else if(missingSnap!==now){missing=null;return false;}
 return true;
}
async function checkTrash(m){
 if(m.type==='page'||!m.id)return;
 try{const r=await fetch('/api/trash',{credentials:'same-origin',cache:'no-store'});if(!r.ok)return;const x=await r.json();const id=expandId(m.id);
  const hit=(x.items||[]).find(i=>i.itemId===id||i.itemId===m.id);if(hit&&missing===m){m.trash=hit;const el=document.querySelector('.nav-notfound');if(el)el.outerHTML=navNotFoundPage();}}catch{}
}
export function navNotFoundPage(){
 const m=missing||{type:'page'},noun=NAV_MISSING_NOUN[m.type]||'page';
 const trash=m.trash,title=trash?`This ${noun} is in Trash`:`We can’t find that ${noun}`;
 const lead=trash?`“${esc(trash.name)}” was moved to Trash${trash.deletedBy?` by ${esc(trash.deletedBy)}`:''}. You can restore it from Trash.`
  :m.type==='page'?'The link may be mistyped, or the page has moved.'
  :`It may have been deleted, moved to Trash, or not shared with you. If someone sent you this link, ask them to share the ${noun} with you.`;
 return `<section class="nav-notfound" role="alert" aria-labelledby="nav-notfound-title"><div class="nav-notfound-card"><div class="nav-notfound-icon" aria-hidden="true">${ic('search',26)}</div><h1 id="nav-notfound-title">${title}</h1><p>${lead}</p><p class="nav-notfound-path"><code>${esc(location.pathname)}</code></p><div class="nav-notfound-actions">${btn('Go to Home','nav-missing-home','','primary')}${btn(ic('search',15)+' Search','command','title="Search all work (⌘K)"')}${btn(ic('trash',15)+(trash?' Open Trash':' Check Trash'),'nav-missing-trash')}</div></div></section>`;
}
