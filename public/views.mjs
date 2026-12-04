// UI/UX review 4 (views): company-wide dashboards, reports, portfolios and scenarios, the grouped source
// picker, dashboard Edit layout, view-only handling and the "no access" card, report totals and style,
// DataTable cells, project from template ("Create in") and "Add this sheet to a dashboard…".
// app.js calls viewsInit(ctx) once; ctx gives the app's state and helpers (see app.js "views ctx").
import {currentUser} from './auth.mjs';
import {accessInfo,accessItemRole,accessHiddenSources,roleOnSheet} from './access-ui.mjs';
import {resolveSheetIds,withSources,listItems,homeName,sourceSummary,canEditItem,canCreateItems,pickHome,totalsColumns,dashboardLayout,moveBlock,applyLayout,rowPath} from '/lib/views-scope.mjs';
import {reportColumnLabel,reportDisplay,valueOf} from '/lib/reporting.mjs';
import {lookupValue,approvalStatus,quantityText} from '/lib/columns-data.mjs';
import {signatureText} from '/lib/columns-field.mjs';
import {optionTone} from './cells-format.mjs';// GRD-07: per-choice colours, same as the sheet
export {withSources,listItems,homeName,sourceSummary,totalsColumns,resolveSheetIds} from '/lib/views-scope.mjs';

let ctx=null;
const S=()=>ctx.state(),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const arr=v=>Array.isArray(v)?v:[];
export const COMPANY_PAGES=['reports','dashboards','portfolios','scenarios','dataTables','dynamicViews'];
export const viewsCompanyPage=p=>COMPANY_PAGES.includes(p);

export function viewsInit(c){
 ctx=c;
 if(!document.querySelector('link[data-views-css]')){const l=document.createElement('link');l.rel='stylesheet';l.href='/views.css?v=0.12.0';l.dataset.viewsCss='';document.head.appendChild(l);}
 Object.assign(ctx.actions,ACTIONS);
 document.addEventListener('input',onPickerInput);
 document.addEventListener('change',onChange);
 initLayoutDrag();
}

// ---- Access (the server's checkWrite stays the rule; this only decides what to offer)
function who(){const user=currentUser(),info=accessInfo();return {user,info,isAdmin:!user||!!user.isAdmin,known:!user||!!info?.loaded||!!user.isAdmin};}
const wsRole=id=>{const {info,isAdmin}=who();return isAdmin?'owner':info?.workspaces?.[id]||null;};
const sheetRole=id=>{const {user,info}=who();const s=S().sheets.find(x=>x.id===id);return s?roleOnSheet(s,{user,info}):null;};
export function viewsCanEdit(item){if(!item)return false;const w=who();if(['editor','admin','owner'].includes(accessItemRole(item.id)))return true;/* ADM-07: shared with me as an editor */return canEditItem(item,{isAdmin:w.isAdmin,known:w.known,roleOfWorkspace:wsRole,roleOfSheet:sheetRole});}
export function viewsCanCreate(){const w=who();return canCreateItems({isAdmin:w.isAdmin,known:w.known,workspaceRoles:w.info?.workspaces||{},sheetRoles:w.info?.sheets||{}});}
export function viewsHome(sheetIds){const w=who();return pickHome(S(),{current:ctx.workspaceId(),sheetIds,isAdmin:w.isAdmin,known:w.known,roleOfWorkspace:wsRole});}
// VEW-08 / NAV-04: admins and people who edit at least one workspace may make workspaces (the nav worker
// enforces the same rule on the server).
export function viewsCanCreateWorkspace(){const w=who();if(w.isAdmin||!w.known)return true;return Object.values(w.info?.workspaces||{}).some(r=>['editor','admin','owner'].includes(r));}
const editableWorkspaces=()=>S().workspaces.filter(w=>['editor','admin','owner'].includes(wsRole(w.id))||who().isAdmin||!who().known);

// ADM-07 + VEW-01: on a dashboard shared with someone who can't open every source, a chart reading a hidden sheet says so.
export const viewsChartError=(d,err)=>err==='Sheet not found'&&accessHiddenSources()[d?.id]?'This chart reads a sheet you don’t have access to.':err;

// ---- Toast with an action button (Undo, Share)
export function viewsToastAction(message,label,fn,ms=9000){
 ctx.toast(message);const t=document.querySelector('#toast');if(!t)return;
 const b=document.createElement('button');b.type='button';b.className='views-toast-action';b.textContent=label;
 b.addEventListener('click',()=>{t.classList.remove('visible');fn();});t.append(' ',b);
 clearTimeout(ctx.toast.timer);ctx.toast.timer=setTimeout(()=>t.classList.remove('visible'),ms);
}

// ---- Small pop-up menu (chart ⋯ menus)
let menuEl=null;
function closeMenu(){menuEl?.remove();menuEl=null;}
function openMenu(anchor,items){
 closeMenu();menuEl=document.createElement('div');menuEl.className='grid-context-menu views-menu';menuEl.setAttribute('role','menu');
 menuEl.innerHTML=items.map((it,i)=>it==='-'?'<hr>':`<button type="button" role="menuitem" data-views-menu="${i}" ${it.disabled?'disabled':''}>${esc(it.label)}</button>`).join('');
 document.body.append(menuEl);const r=anchor.getBoundingClientRect();
 menuEl.style.left=Math.max(8,Math.min(r.right-menuEl.offsetWidth,innerWidth-menuEl.offsetWidth-8))+'px';menuEl.style.top=Math.min(r.bottom+4,innerHeight-menuEl.offsetHeight-8)+'px';
 menuEl.addEventListener('click',e=>{const b=e.target.closest('[data-views-menu]');if(!b)return;const it=items[Number(b.dataset.viewsMenu)];closeMenu();it.run();});
 menuEl.querySelector('button')?.focus();
}
document.addEventListener('pointerdown',e=>{if(menuEl&&!e.target.closest('.views-menu,[data-action="views-block-menu"],[data-action="widget-menu"]'))closeMenu();},true);
document.addEventListener('keydown',e=>{if(menuEl&&e.key==='Escape')closeMenu();});

// ---- Workspace filter for company-wide lists (NAV-03): defaults to All workspaces.
let wsFilter='';
export const viewsFilterValue=()=>wsFilter&&S().workspaces.some(w=>w.id===wsFilter)?wsFilter:'';
export const viewsList=key=>listItems(S(),key,viewsFilterValue());
export function viewsFilterSelect(){
 const f=viewsFilterValue();
 return `<label class="views-filter"><span class="sr-only">Show items from</span><select data-views-filter aria-label="Show items saved in a workspace">${[`<option value="">All workspaces</option>`,...S().workspaces.map(w=>`<option value="${esc(w.id)}" ${w.id===f?'selected':''}>Saved in ${esc(w.name)}</option>`)].join('')}</select></label>`;
}
// One list entry: name, home workspace and how much it reads.
export function viewsItemLink(item,{action,active,icon='',meta=''}){
 return `<button class="report-link views-item-link ${active?'active':''}" data-action="${action}" data-id="${esc(item.id)}"><span class="report-link-icon">${icon}</span><span><b>${esc(item.name)}</b><small>${esc(homeName(S(),item)||'No workspace')} · ${esc(meta||sourceSummary(S(),item))}</small></span></button>`;
}

// ---- Grouped source picker (VEW-01, VEW-03): search, one group per workspace, whole workspaces, reports.
export function viewsSourcePicker(draft={},{reports=false,workspaces=true,prefix='source'}={}){
 const st=S(),cur=ctx.workspaceId(),chosen=new Set(arr(draft.sheetIds)),wsChosen=new Set(arr(draft.sourceWorkspaceIds)),repChosen=new Set(arr(draft.sourceReportIds));
 const groups=[...st.workspaces.filter(w=>w.id===cur),...st.workspaces.filter(w=>w.id!==cur)].map(w=>({w,sheets:st.sheets.filter(s=>s.workspaceId===w.id)})).filter(g=>g.sheets.length);
 const line=(s,whole)=>`<label class="check-field views-src" data-text="${esc(s.name.toLowerCase())}"><input type="checkbox" name="${prefix}-${esc(s.id)}" ${chosen.has(s.id)||whole?'checked':''} ${whole?'data-locked':''}>${ctx.icon('sheet',15)}<span>${esc(s.name)}</span><small>${s.rows.length} rows</small></label>`;
 const missing=[...arr(draft.sheetIds).filter(id=>!st.sheets.some(s=>s.id===id)),...arr(draft.sourceWorkspaceIds).filter(id=>!st.workspaces.some(w=>w.id===id))].length;
 const reportList=reports?st.reports.filter(r=>r.id!==draft.id):[];
 return `<div class="views-sources" data-views-sources>
  <div class="views-sources-top"><input type="search" class="views-source-search" placeholder="Search sheets${reports?', reports':''} and workspaces" aria-label="Search sources"><span class="views-source-count" aria-live="polite">${countText(groups,chosen,wsChosen,repChosen)}</span></div>
  <p class="hint">Pick sheets from any workspace${workspaces?', or a whole workspace so new sheets join automatically':''}${reports?'. A saved report counts every sheet it reads':''}.</p>
  ${reportList.length?`<details class="source-group views-src-group" data-group="reports" ${repChosen.size?'open':''}><summary><b>Saved reports</b> · ${reportList.length}${repChosen.size?` · ${repChosen.size} selected`:''}</summary><div class="source-checks">${reportList.map(r=>`<label class="check-field views-src" data-text="${esc((r.name+' '+homeName(st,r)).toLowerCase())}"><input type="checkbox" name="srcrep-${esc(r.id)}" ${repChosen.has(r.id)?'checked':''}>${ctx.icon('reports',15)}<span>${esc(r.name)}</span><small>${esc(sourceSummary(st,r))}</small></label>`).join('')}</div></details>`:''}
  ${groups.map(g=>{const whole=wsChosen.has(g.w.id),n=g.sheets.filter(s=>chosen.has(s.id)||whole).length;return `<details class="source-group views-src-group" data-group="${esc(g.w.id)}" data-text="${esc(g.w.name.toLowerCase())}" ${g.w.id===cur||n?'open':''}><summary><b>${esc(g.w.name)}</b>${g.w.id===cur?' (this workspace)':''} · ${g.sheets.length} sheet${g.sheets.length===1?'':'s'}<span class="views-src-sel">${n?` · ${n} selected`:''}</span></summary>${workspaces?`<label class="check-field views-whole"><input type="checkbox" name="srcws-${esc(g.w.id)}" ${whole?'checked':''}><span>Whole workspace</span><small>New sheets join automatically</small></label>`:''}<div class="source-checks">${g.sheets.map(s=>line(s,whole)).join('')}</div></details>`;}).join('')}
  ${missing?`<p class="hint">${missing} source${missing===1?'':'s'} you don’t have access to will be kept.</p>`:''}
 </div>`;
}
function countText(groups,chosen,wsChosen,repChosen){
 let n=0;const ws=new Set();for(const g of groups)for(const s of g.sheets)if(chosen.has(s.id)||wsChosen.has(g.w.id)){n++;ws.add(g.w.id);}
 return `<b>${n} sheet${n===1?'':'s'}</b> from ${ws.size} workspace${ws.size===1?'':'s'}${repChosen.size?` · ${repChosen.size} report${repChosen.size===1?'':'s'}`:''}`;
}
function refreshCount(box){
 let n=0;const ws=new Set();
 for(const g of box.querySelectorAll('.views-src-group:not([data-group="reports"])')){const k=g.querySelectorAll('.source-checks input:checked').length;n+=k;if(k)ws.add(g.dataset.group);const sel=g.querySelector('.views-src-sel');if(sel)sel.textContent=k?` · ${k} selected`:'';}
 const reps=box.querySelectorAll('[name^="srcrep-"]:checked').length,out=box.querySelector('.views-source-count');
 if(out)out.innerHTML=`<b>${n} sheet${n===1?'':'s'}</b> from ${ws.size} workspace${ws.size===1?'':'s'}${reps?` · ${reps} report${reps===1?'':'s'}`:''}`;
}
function onPickerInput(e){
 if(!e.target.matches?.('.views-source-search'))return;
 const box=e.target.closest('[data-views-sources]'),q=e.target.value.trim().toLowerCase();
 for(const g of box.querySelectorAll('.views-src-group')){
  const groupHit=q&&(g.dataset.text||'').includes(q);let any=false;
  for(const l of g.querySelectorAll('.views-src')){const hit=!q||groupHit||l.dataset.text.includes(q);l.hidden=!hit;any||=hit;}
  g.hidden=!!q&&!any;if(q&&any)g.open=true;
 }
}
function onChange(e){
 const t=e.target;
 if(t.matches?.('[data-views-filter]')){wsFilter=t.value;ctx.render();return;}
 const box=t.closest?.('[data-views-sources]');
 if(box){
  if(t.name?.startsWith('srcws-')){const g=t.closest('.views-src-group');for(const i of g.querySelectorAll('.source-checks input')){i.checked=t.checked;i.toggleAttribute('data-locked',t.checked);}}
  else if(t.hasAttribute?.('data-locked')&&!t.checked){t.checked=true;ctx.toast('Untick “Whole workspace” to choose single sheets.');}
  refreshCount(box);return;
 }
 if(t.id==='views-totals-status'||t.id==='views-totals-date')return;
}
// Reads the picker: chosen sheets (whole workspaces count their current sheets too), whole workspaces and
// reports. Sources this person can't see stay as they were.
export function viewsReadSources(f,draft={},prefix='source'){
 const st=S(),knownWs=new Set(st.workspaces.map(w=>w.id)),knownSheets=new Set(st.sheets.map(s=>s.id)),knownReports=new Set(st.reports.map(r=>r.id));
 const sourceWorkspaceIds=[...st.workspaces.filter(w=>f['srcws-'+w.id]).map(w=>w.id),...arr(draft.sourceWorkspaceIds).filter(id=>!knownWs.has(id))];
 const sheetIds=[...st.sheets.filter(s=>f[prefix+'-'+s.id]||sourceWorkspaceIds.includes(s.workspaceId)).map(s=>s.id),...arr(draft.sheetIds).filter(id=>!knownSheets.has(id))];
 const sourceReportIds=[...st.reports.filter(r=>f['srcrep-'+r.id]).map(r=>r.id),...arr(draft.sourceReportIds).filter(id=>!knownReports.has(id))];
 return {sheetIds,sourceWorkspaceIds,sourceReportIds};
}
// Sheets whose columns a builder dialog offers (the item's sources, then the open workspace).
export function viewsFieldSheets(item){const st=S(),ids=new Set(resolveSheetIds(st,item||{}));return [...st.sheets.filter(s=>ids.has(s.id)),...st.sheets.filter(s=>!ids.has(s.id)&&s.workspaceId===ctx.workspaceId())];}
export const viewsFieldNames=item=>[...new Set(viewsFieldSheets(item).flatMap(s=>s.columns.map(c=>c.name)))];

// ---- View-only (VEW-04): what someone who can't edit an item sees instead of builder buttons.
export function viewsItemTools(item,kind,toolsHtml,{always=''}={}){
 if(!item||viewsCanEdit(item))return always+toolsHtml;
 return always+`<span class="access-badge views-chip" title="You can open this ${kind} but not change it.">View only</span>${ctx.button('Request edit access','views-request-edit',`data-kind="${kind}s" data-id="${esc(item.id)}"`,'secondary')}`;
}
async function post(url,body){const r=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const x=await r.json().catch(()=>({}));if(!r.ok)throw Error(x.error||'That didn’t work. Try again.');return x;}

// ---- "You don't have access" card for links to items this person can't open (VEW-04).
const checks=new Map();
export function viewsMissing(kind,id){
 const key=kind+'|'+id,c=checks.get(key),label=kind==='dashboards'?'dashboard':kind==='reports'?'report':kind.replace(/s$/,'');
 if(!c){checks.set(key,{loading:true});fetch(`/api/items/check?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`,{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():{exists:false}).catch(()=>({exists:false})).then(x=>{checks.set(key,x);ctx.render();});return {state:'loading',html:`<section class="views-wall"><p>Checking access…</p></section>`};}
 if(c.loading)return {state:'loading',html:`<section class="views-wall"><p>Checking access…</p></section>`};
 if(!c.exists||c.canView)return {state:c.exists?'reload':'gone',html:''};
 return {state:'denied',html:`<section class="views-wall" role="region" aria-labelledby="views-wall-title"><div class="access-wall-icon" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div><h2 id="views-wall-title">You don’t have access to ${c.name?`“${esc(c.name)}”`:'this '+label}</h2><p>${c.workspaceName?`It’s saved in ${esc(c.workspaceName)}. `:''}Ask for access and the owners of that workspace get a notification.</p>${c.requested?`<p class="views-wall-sent">Request sent. You’ll be able to open it once someone shares it with you.</p>`:`<label class="field">Message (optional)<textarea id="views-wall-message" maxlength="500" rows="2" placeholder="Why do you need it?"></textarea></label><div class="action-row">${ctx.button('Request access','views-request-view',`data-kind="${kind}" data-id="${esc(c.id)}"`,'primary')}</div>`}<p class="hint">You’re seeing this instead of another ${label}, so you don’t read the wrong numbers.</p></section>`};
}
export function viewsMissingReset(){checks.clear();}

// ---- Dashboard layout (VEW-02)
let editing=null;// {dashId, layout, removed:[]}
export const viewsEditingDash=id=>editing?.dashId===id;
export function viewsDashboardGrid(d,blocks,{canEdit=false,saved=false}={}){
 const isEditing=editing?.dashId===d.id,layout=isEditing?editing.layout:dashboardLayout(d);
 const items=layout.filter(b=>blocks[b.id]).map(b=>{
  const label=blockLabel(d,b.id);
  if(!isEditing)return `<div class="views-block" data-block="${esc(b.id)}" style="--span:${b.span}">${blocks[b.id]}</div>`;
  return `<div class="views-block editing" data-block="${esc(b.id)}" style="--span:${b.span}"><div class="views-block-bar"><button type="button" class="views-handle" data-views-handle aria-label="Drag to move ${esc(label)}" title="Drag to move">⠿</button><span>${esc(label)}</span><span class="views-span-label">${b.span===3?'Full width':b.span+' column'+(b.span===1?'':'s')}</span>${ctx.button('⋯','views-block-menu',`data-block="${esc(b.id)}" aria-label="Options for ${esc(label)}" title="Move, resize or remove"`,'icon-button')}</div>${blocks[b.id]}<span class="views-resize" data-views-resize aria-hidden="true" title="Drag to resize"></span></div>`;
 }).join('');
 const bar=isEditing?`<div class="views-edit-bar" role="region" aria-label="Editing layout"><b>Editing layout</b><span>Drag a block by its handle, resize from the corner, or use ⋯. Nothing is saved until you press Save.</span><span class="tab-spacer"></span>${ctx.button('Cancel','views-layout-cancel','','secondary')}${ctx.button('Save layout','views-layout-save','','primary')}</div>`:'';
 const empty=!items?`<section class="widget-empty">${ctx.icon('dashboards',18)}<div><b>${isEditing?'Everything is removed':'Nothing on this dashboard yet'}</b><p>${isEditing?'Press Cancel to bring the blocks back, or Save to keep an empty dashboard.':'Add a chart or a total from any sheet or report.'}</p></div>${!isEditing&&canEdit&&saved?ctx.button(ctx.icon('plus',15)+' Add chart or total','widget-add',`data-id="${esc(d.id)}"`,'primary'):''}</section>`:'';
 return bar+`<div class="views-dash-grid${isEditing?' is-editing':''}" data-dash="${esc(d.id)}">${items}</div>`+empty;
}
function blockLabel(d,id){if(id==='metrics')return 'Summary tiles';if(id.startsWith('panel-'))return ({'panel-status':'Progress','panel-owners':'Workload','panel-schedule':'Due date chart','panel-items':'Upcoming items'})[id]||id;return arr(d.widgets).find(w=>w.id===id)?.title||'Chart';}
const dashOf=id=>S().dashboards.find(x=>x.id===id);
function removeFromLayout(id){
 const d=dashOf(editing.dashId),i=editing.layout.findIndex(b=>b.id===id);if(i<0)return;const [b]=editing.layout.splice(i,1);ctx.render();
 viewsToastAction(`Removed “${blockLabel(d,id)}”`,'Undo',()=>{if(!editing)return;editing.layout.splice(i,0,b);ctx.render();});
}
function setSpan(id,span){const b=editing?.layout.find(x=>x.id===id);if(b){b.span=span;ctx.render();}}
function initLayoutDrag(){
 let dragId=null;
 document.addEventListener('pointerdown',e=>{const h=e.target.closest?.('[data-views-handle]');if(h)h.closest('.views-block')?.setAttribute('draggable','true');},true);
 document.addEventListener('dragstart',e=>{const b=e.target.closest?.('.views-block.editing[draggable="true"]');if(!b)return;dragId=b.dataset.block;b.classList.add('dragging');try{e.dataTransfer.setData('text/plain',dragId);e.dataTransfer.effectAllowed='move';}catch{}});
 document.addEventListener('dragover',e=>{const b=e.target.closest?.('.views-block.editing');if(!b||!dragId)return;e.preventDefault();const r=b.getBoundingClientRect(),after=(e.clientX-r.left)/r.width+(e.clientY-r.top)/r.height>1;document.querySelectorAll('.views-block.drop-before,.views-block.drop-after').forEach(x=>x.classList.remove('drop-before','drop-after'));if(b.dataset.block!==dragId)b.classList.add(after?'drop-after':'drop-before');});
 document.addEventListener('drop',e=>{const b=e.target.closest?.('.views-block.editing');if(!b||!dragId||!editing)return;e.preventDefault();const r=b.getBoundingClientRect(),after=(e.clientX-r.left)/r.width+(e.clientY-r.top)/r.height>1;if(b.dataset.block!==dragId)editing.layout=moveBlock(editing.layout,dragId,b.dataset.block,after);dragId=null;ctx.render();});
 document.addEventListener('dragend',()=>{dragId=null;document.querySelectorAll('.views-block[draggable]').forEach(x=>{x.removeAttribute('draggable');x.classList.remove('dragging');});document.querySelectorAll('.drop-before,.drop-after').forEach(x=>x.classList.remove('drop-before','drop-after'));});
 // Resize from the corner: the width snaps to 1, 2 or 3 columns of the grid.
 document.addEventListener('pointerdown',e=>{
  const h=e.target.closest?.('[data-views-resize]');if(!h||!editing)return;e.preventDefault();
  const block=h.closest('.views-block'),grid=block.parentElement,id=block.dataset.block,left=block.getBoundingClientRect().left,col=(grid.getBoundingClientRect().width+14)/3;
  let span=editing.layout.find(b=>b.id===id)?.span||1;
  const move=ev=>{span=Math.min(3,Math.max(1,Math.round((ev.clientX-left+14)/col)));block.style.setProperty('--span',span);};
  const up=()=>{removeEventListener('pointermove',move);removeEventListener('pointerup',up);setSpan(id,span);};
  addEventListener('pointermove',move);addEventListener('pointerup',up);
 });
}

// ---- Report cells (VEW-05): sheet-style tone pills for dropdown columns, the outline path under the item.
const pathCache=new Map();
function columnFor(e,c){const s=S().sheets.find(x=>x.id===e.sheetId);if(!s)return null;if(c==='$status'){const m=e.mappedColumns?.$status;return s.columns.find(x=>x.id===m)||s.columns.find(x=>/^(status|state|stage)$/i.test(x.name))||null;}if(String(c).startsWith('$'))return null;return s.columns.find(x=>x.name.toLowerCase()===String(c).toLowerCase())||null;}
const pillish=(c,col)=>c==='$status'||['select','multiselect','approval'].includes(col?.type)||/^(status|priority|severity|stage|state)$/i.test(col?.name||'');
export const viewsPill=(v,col)=>{const text=String(v??'');if(!text)return '<span class="muted">—</span>';const tone=ctx.toneFor?ctx.toneFor(col,text):optionTone(col,text);return `<span class="views-pill" data-tone="${esc(tone)}">${esc(text)}</span>`;};
export function viewsReportCell(e,c,i){
 const v=valueOf(e,c),text=reportDisplay(v);
 if(i===0){const s=S().sheets.find(x=>x.id===e.sheetId),key=e.sheetId+'|'+e.rowId+'|'+ctx.revision();let p=pathCache.get(key);if(p===undefined){p=s?rowPath(s,e.rowId,ctx.title):[];if(pathCache.size>20000)pathCache.clear();pathCache.set(key,p);}
  const full=p.join(' › '),short=p.length>3?[p[0],'…',...p.slice(-2)].join(' › '):full;
  return `<button class="report-item-link" title="${esc(text)}" data-action="report-row" data-sheet="${esc(e.sheetId)}" data-id="${esc(e.rowId)}">${esc(text)||'—'}</button>${p.length?`<small class="views-row-path" title="${esc(full)}">${esc(short)}</small>`:''}`;}
 const col=columnFor(e,c);
 if(pillish(c,col)){if(Array.isArray(v))return v.map(x=>viewsPill(reportDisplay(x),col)).join(' ')||'<span class="muted">—</span>';return viewsPill(text,col);}
 return text?`<span title="${esc(text)}">${esc(text)}</span>`:'<span class="muted">—</span>';
}

// ---- Report totals chip (VEW-06)
const totalsOverride=new Map();
export const viewsTotals=r=>totalsColumns(r,totalsOverride.get(r.id)||null);
export function viewsTotalsChip(r){const t=viewsTotals(r);return `<button type="button" class="query-chip views-totals-chip" data-action="views-totals" title="Choose the columns the totals use">Totals use: ${esc(reportColumnLabel(t.status))} · ${esc(reportColumnLabel(t.date))} · <u>Change</u></button>`;}
export function viewsTotalsLabels(r){const t=viewsTotals(r);return {complete:`${reportColumnLabel(t.status)} is done or closed`,overdue:`${reportColumnLabel(t.date)} before today, not done`};}

// ---- DataTable cells (VEW-07): as the sheet shows them.
export function viewsTableCell(x,r,c){
 const v=r.cells[c.id];if(v===''||v==null)return '';
 if(c.type==='lookupSelect')return esc(lookupValue(v));
 if(c.type==='approval'){const s=approvalStatus(v);return s?viewsPill(s,c):'';}
 if(c.type==='quantity')return esc(quantityText(c,v));
 if(c.type==='image'||c.type==='files'){const n=Array.isArray(v)?v.length:0;return n?`<span class="views-files">📎 ${n} file${n===1?'':'s'}</span>`:'';}
 if(c.type==='signature')return esc(signatureText(v)||'Signed');
 if(c.type==='select'||c.type==='multiselect')return Array.isArray(v)?v.map(s=>viewsPill(s,c)).join(' '):viewsPill(v,c);
 if(typeof v==='string'&&/^-?\d+\.\d{12,}$/.test(v))return esc(String(Number(Number(v).toPrecision(15))));// older snapshots stored float noise as text
 if(v&&typeof v==='object'&&!Array.isArray(v))return esc(reportDisplay(v.value??v.status??v.name??v));
 return esc(ctx.displayCell(v,c));
}

// ---- Create menu (NAV-03): name the workspace new sheets, folders and forms go into.
export function viewsCreateMenuTitle(){const w=S().workspaces.find(x=>x.id===ctx.workspaceId());return `Create in ${esc(w?.name||'this workspace')} <button type="button" class="views-create-change" data-action="views-create-change" role="menuitem">Change</button><small class="views-create-note">Reports and dashboards are company-wide.</small>`;}

// ---- Project from template (VEW-08): Create in a new workspace (default) or a folder in one.
export function viewsTemplateFields(templates){
 const canNew=viewsCanCreateWorkspace(),list=editableWorkspaces();
 return `<label class="field">Create in<select name="dest" data-views-dest>${canNew?`<option value="new" selected>New workspace (named after the project)</option>`:''}${list.map(w=>`<option value="${esc(w.id)}" ${!canNew&&w.id===ctx.workspaceId()?'selected':''}>Folder in ${esc(w.name)}</option>`).join('')}</select></label><p class="hint views-dest-summary" data-views-dest-summary aria-live="polite"></p>`;
}
export function viewsTemplateSummary(){
 const form=document.querySelector('#modal-form');if(!form)return;const out=form.querySelector('[data-views-dest-summary]');if(!out)return;
 const f=Object.fromEntries(new FormData(form)),st=S(),folder=st.folders.find(x=>x.id===f.folder),n=st.sheets.filter(s=>s.folderId===f.folder).length,name=(f.name||'').trim()||'the new project';
 const mode={all:'with rows and values',clear:'with rows and formulas, values cleared',structure:'columns, formulas, rules and forms only'}[f.mode]||'';
 out.textContent=`Copies ${n} sheet${n===1?'':'s'} from “${folder?.name||'the template'}” (${mode}) ${f.dest==='new'?`into a new workspace “${name}”. Only you (and admins) can see it until you share it.`:`into a folder “${name}” in ${st.workspaces.find(w=>w.id===f.dest)?.name||'that workspace'}. People who can open that workspace will see it.`}`;
}
document.addEventListener('input',e=>{if(e.target.closest?.('#modal-form')&&document.querySelector('[data-views-dest-summary]'))viewsTemplateSummary();});
document.addEventListener('change',e=>{if(e.target.closest?.('#modal-form')&&document.querySelector('[data-views-dest-summary]'))viewsTemplateSummary();});

// ---- Actions
const ACTIONS={
 'views-request-edit':async el=>{try{const x=await post('/api/items/request-access',{kind:el.dataset.kind,id:el.dataset.id,role:'editor'});ctx.toast(x.notified?'Request sent to the workspace owners.':'Request saved. Nobody can approve it yet; ask an admin.');}catch(e){ctx.toast(e.message);}},
 'views-request-view':async el=>{const kind=el.dataset.kind,id=el.dataset.id;try{const x=await post('/api/items/request-access',{kind,id,role:'viewer',message:document.querySelector('#views-wall-message')?.value||''});for(const [k,c] of checks)if(c.id===id)checks.set(k,{...c,requested:true});ctx.toast(x.notified?'Request sent':'Request saved. Nobody can approve it yet; ask an admin.');ctx.render();}catch(e){ctx.toast(e.message);}},
 'views-layout-edit':el=>{const d=dashOf(el.dataset.id);if(!d)return;editing={dashId:d.id,layout:dashboardLayout(d)};ctx.render();},
 'views-layout-cancel':()=>{editing=null;ctx.render();},
 'views-layout-save':async()=>{if(!editing)return;const {dashId,layout}=editing,d=dashOf(dashId);if(!d){editing=null;return ctx.render();}
  const ok=await ctx.mutate('Saved dashboard layout: '+d.name,n=>{const i=n.dashboards.findIndex(x=>x.id===dashId);if(i>=0)n.dashboards[i]=applyLayout(n.dashboards[i],layout);});if(ok){editing=null;ctx.render();ctx.toast('Layout saved');}},
 'views-block-menu':el=>{const id=el.dataset.block;if(!editing)return;const i=editing.layout.findIndex(b=>b.id===id),b=editing.layout[i];
  openMenu(el,[{label:'Move up',disabled:i<=0,run:()=>{editing.layout=moveBlock(editing.layout,id,editing.layout[i-1].id,false);ctx.render();}},{label:'Move down',disabled:i>=editing.layout.length-1,run:()=>{editing.layout=moveBlock(editing.layout,id,editing.layout[i+1].id,true);ctx.render();}},'-',...[1,2,3].map(n=>({label:(n===3?'Full width':n+' column'+(n===1?'':'s'))+(b.span===n?' ✓':''),run:()=>setSpan(id,n)})),'-',{label:'Remove',run:()=>removeFromLayout(id)}]);},
 'widget-menu':el=>{const d=dashOf(el.dataset.id),w=arr(d?.widgets).find(x=>x.id===el.dataset.widget);if(!w)return;
  openMenu(el,[{label:'Edit chart',run:()=>ctx.actions['widget-edit'](el)},{label:'Edit layout',run:()=>ACTIONS['views-layout-edit']({dataset:{id:d.id}})},'-',{label:'Remove',run:()=>removeWidget(d.id,w.id)}]);},
 'views-totals':()=>{const r=ctx.activeReport(),t=viewsTotals(r),fields=[...new Set([...(r.columns||[]),'$status','$due',...viewsFieldNames(r)])],opt=(v,sel)=>`<option value="${esc(v)}" ${v===sel?'selected':''}>${esc(reportColumnLabel(v))}</option>`,saved=S().reports.some(x=>x.id===r.id),can=saved&&viewsCanEdit(r);
  ctx.modal('Columns the totals use',`<label class="field">Completed counts rows whose<select name="status">${fields.map(v=>opt(v,t.status)).join('')}</select></label><p class="hint">is Done, Complete, Closed or Paid (or 100% in a mapped progress column).</p><label class="field">Overdue counts open rows whose<select name="date">${fields.map(v=>opt(v,t.date)).join('')}</select></label><p class="hint">is before today.</p>${saved&&!can?'<p class="hint">You can’t change this report, so the choice lasts until you reload.</p>':!saved?'<p class="hint">Quick reports keep the choice until you reload. Save the report to keep it.</p>':''}`,async f=>{const totals={status:f.status,date:f.date};if(can)return ctx.mutate('Changed report totals: '+r.name,n=>{const x=n.reports.find(y=>y.id===r.id);if(x)x.totals=totals;});totalsOverride.set(r.id,totals);ctx.render();return true;},'Use these columns');},
 'views-create-change':()=>{const st=S(),list=st.workspaces;ctx.closeCreateMenu?.();ctx.modal('Create in',`<label class="field">Workspace<select name="ws">${list.map(w=>`<option value="${esc(w.id)}" ${w.id===ctx.workspaceId()?'selected':''}>${esc(w.name)}</option>`).join('')}</select></label><p class="hint">New sheets, folders and forms go into this workspace.</p>`,f=>{ctx.go({workspaceId:f.ws,page:'home'});setTimeout(()=>{const a=document.querySelector('.rail-item[data-action="create-menu"]');if(a)ctx.actions['create-menu'](a);},0);return true;},'Choose');},
 // TBX-04: "Add this sheet to a dashboard…"
 'sheet-to-dashboard':()=>{const s=ctx.sheet();if(!s)return;const mine=S().dashboards.filter(viewsCanEdit);
  if(!mine.length)return openNewDashboard(s);
  ctx.modal('Add this sheet to a dashboard',`<p>Add <b>${esc(s.name)}</b> as a source.</p><label class="field">Dashboard<select name="dash"><option value="__new">New dashboard…</option>${mine.map(d=>`<option value="${esc(d.id)}">${esc(d.name)} · ${esc(homeName(S(),d))}</option>`).join('')}</select></label>`,async f=>{
   if(f.dash==='__new'){setTimeout(()=>openNewDashboard(s),0);return true;}
   const d=dashOf(f.dash);if(!d)throw Error('Choose a dashboard.');
   const ok=d.sheetIds.includes(s.id)||await ctx.mutate('Added '+s.name+' to dashboard '+d.name,n=>{const x=n.dashboards.find(y=>y.id===d.id);if(x&&!x.sheetIds.includes(s.id))x.sheetIds.push(s.id);});
   if(ok){ctx.go({page:'dashboards',dashboardId:d.id});ctx.toast(`${s.name} is a source of “${d.name}”. Add a chart to show it.`);}return ok;},'Add to dashboard');}
};
function openNewDashboard(s){ctx.go({page:'dashboards'});setTimeout(()=>ctx.dashboardModal(null,{sheetIds:[s.id]}),0);}
async function removeWidget(dashId,widgetId){
 const d=dashOf(dashId),i=arr(d?.widgets).findIndex(w=>w.id===widgetId);if(i<0)return;const w=structuredClone(d.widgets[i]),layoutEntry=arr(d.layout).find(b=>b.id===widgetId),li=arr(d.layout).findIndex(b=>b.id===widgetId);
 const ok=await ctx.mutate('Removed dashboard chart “'+(w.title||'Untitled')+'”',n=>{const x=n.dashboards.find(y=>y.id===dashId);x.widgets=arr(x.widgets).filter(y=>y.id!==widgetId);if(Array.isArray(x.layout))x.layout=x.layout.filter(b=>b.id!==widgetId);});
 if(ok)viewsToastAction(`Removed “${w.title||'Untitled'}”`,'Undo',()=>ctx.mutate('Restored dashboard chart “'+(w.title||'Untitled')+'”',n=>{const x=n.dashboards.find(y=>y.id===dashId);if(!x)return;x.widgets||=[];if(!x.widgets.some(y=>y.id===w.id))x.widgets.splice(Math.min(i,x.widgets.length),0,w);if(layoutEntry&&Array.isArray(x.layout)&&!x.layout.some(b=>b.id===w.id))x.layout.splice(Math.min(li,x.layout.length),0,layoutEntry);}));
}
