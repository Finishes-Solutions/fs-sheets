// ⌘K / Ctrl+K command palette (v0.13 Part D). Search and ranking live in /lib/search.mjs; this module
// builds the index from the client state, renders the listbox and hands navigation back to app.js.
import {searchAll,pushRecent,loadRecents,saveRecents,highlight,moveActive,prepareItem} from '/lib/search.mjs';
import {buildPath,pageSlugs} from '/lib/routes.mjs';
import {fieldSearchItems} from '/lib/columns-field.mjs';// v0.14 columns-field

let api=null,root=null,input=null,list=null,statusEl=null,isOpen=false,lastFocus=null;
let index=null,indexKey='',rowIndex=null,rowKey='',view={options:[]},active=0,expanded=new Set(),recents=[],lastQuery='';
export const perf={index:0,rows:0,search:0};// last timings in ms (shown in the dev console via window.sheetsPalettePerf)

const PLANNING={portfolios:['Portfolio','portfolios'],scenarios:['Scenario','scenarios'],dataTables:['DataTable','dataTables'],dynamicViews:['Dynamic View','dynamicViews']};
const PAGES=[['home','Home','home','browse workspace overview hub'],['reports','Reports','reports','pdf'],['dashboards','Dashboards','dashboards','charts widgets'],['forms','Forms','forms','intake'],['automations','Automations','automations','workflows rules'],['activity','Activity','activity','history recent changes'],['testing','Test lab','testing','testing feedback checklist'],['portfolios','Portfolios','portfolios','planning'],['scenarios','Scenario planning','scenarios','planning what if'],['dataTables','DataTables','dataTables','data records'],['dynamicViews','Dynamic View','dynamicViews','focused view'],['trash','Trash','trash','deleted restore recycle bin']/* v0.14 trash */];
const ACTIONS=[['new-sheet','New sheet','plus','create add'],['new-workspace','New workspace','plus','create add'],['new-folder','New folder','plus','create add'],['new-report','New report','plus','create add'],['new-dashboard','New dashboard','plus','create add'],['new-form','New form','plus','create add'],['new-automation','New automation','plus','create add workflow'],['new-from-template','New project from template','plus','create add'],['import','Import…','download','excel csv workbook upload restore backup'],['smartsheet-import','Import from Smartsheet','download','upload'],['team-people','People & notifications','user','users team email'],['keyboard-help','Keyboard shortcuts','help','keys hotkeys'],['help','Help','help','guide']];
const SHEET_ACTIONS=[['go-to-row','Go to row…','arrow','jump number'],['sheet-automations','Automations for this sheet','automations','workflows'],['cell-hyperlink','Hyperlink for the selected cell','link','url link'],['formula-editor','Formula editor','sheet','formulas']];
const QUICK=['page:home','page:reports','page:dashboards','page:activity','action:new-sheet','action:new-workspace','action:import'];

const isAdmin=()=>!!window.sheetsUser?.isAdmin&&!!pageSlugs.admin;
const wsName=(state,id)=>state.workspaces.find(w=>w.id===id)?.name||'';

// The palette's whole view of the app: plain items with a run() and, when the item has a page, a url.
export function buildIndex(state,ctx){
 const items=[],ws=new Map(state.workspaces.map(w=>[w.id,w])),folders=new Map((state.folders||[]).map(f=>[f.id,f]));
 const add=x=>items.push(prepareItem(x));
 for(const [p,label,ic,kw] of PAGES)add({key:'page:'+p,kind:'page',label,icon:ic,keywords:kw,detail:'Page',fuzzy:true,loc:{page:p},url:buildPath({page:p})});
 if(isAdmin())for(const [sub,label] of [['','Admin'],['users','Admin · Users'],['permissions','Admin · Permissions'],['audit','Admin · Audit log']])add({key:'page:admin'+(sub?'-'+sub:''),kind:'page',label,icon:'settings',keywords:'administration settings',detail:'Page',path:'/admin'+(sub?'/'+sub:'')});
 for(const [a,label,ic,kw] of ACTIONS)add({key:'action:'+a,kind:'action',label,icon:ic,keywords:kw,detail:'Action',action:a});
 if(ctx.page==='sheet'&&ctx.sheetId)for(const [a,label,ic,kw] of SHEET_ACTIONS){if(a==='cell-hyperlink'&&!ctx.activeCell)continue;add({key:'action:'+a,kind:'action',label,icon:ic,keywords:kw,detail:'This sheet',action:a,recentable:false});}
 for(const w of state.workspaces)add({key:'workspace:'+w.id,kind:'workspace',label:w.name,icon:'folder',detail:'Workspace · '+state.sheets.filter(s=>s.workspaceId===w.id).length+' sheets',workspaceId:w.id,loc:{page:'home',workspaceId:w.id}});
 for(const f of state.folders||[])add({key:'folder:'+f.id,kind:'folder',label:f.name,icon:'folder',detail:'Folder · '+(ws.get(f.workspaceId)?.name||''),workspaceId:f.workspaceId,loc:{page:'home',workspaceId:f.workspaceId,folderId:f.id}});
 for(const s of state.sheets){
  const path=[ws.get(s.workspaceId)?.name,folders.get(s.folderId)?.name].filter(Boolean).join(' › '),tpl=!!folders.get(s.folderId)?.template;// FLD-08: templates are tagged and ranked last
  add({key:'sheet:'+s.id,kind:'sheet',label:s.name,icon:'sheet',detail:(tpl?'Template · ':'')+path,demote:tpl,workspaceId:s.workspaceId,loc:{page:'sheet',sheetId:s.id,workspaceId:s.workspaceId},url:buildPath({page:'sheet',sheetId:s.id})});
  for(const f of s.forms||[])add({key:'form:'+f.id,kind:'form',label:f.name,icon:'forms',detail:'Form · '+s.name+(path?' · '+path:''),workspaceId:s.workspaceId,form:{sheet:s.id,id:f.id},loc:{page:'forms',workspaceId:s.workspaceId}});
  for(const a of s.automations||[])add({key:'automation:'+s.id+':'+a.id,kind:'automation',label:a.name||'Untitled workflow',icon:'automations',detail:'Automation · '+s.name+(a.enabled===false?' · paused':''),workspaceId:s.workspaceId,loc:{page:'sheet',sheetId:s.id,workspaceId:s.workspaceId},then:'sheet-automations',url:buildPath({page:'sheet',sheetId:s.id})});
 }
 for(const r of state.reports||[])add({key:'report:'+r.id,kind:'report',label:r.name,icon:'reports',detail:'Report · '+wsName(state,r.workspaceId),workspaceId:r.workspaceId,loc:{page:'reports',reportId:r.id,workspaceId:r.workspaceId},url:buildPath({page:'reports',reportId:r.id})});
 for(const d of state.dashboards||[])add({key:'dashboard:'+d.id,kind:'dashboard',label:d.name,icon:'dashboards',detail:'Dashboard · '+wsName(state,d.workspaceId),workspaceId:d.workspaceId,loc:{page:'dashboards',dashboardId:d.id,workspaceId:d.workspaceId},url:buildPath({page:'dashboards',dashboardId:d.id})});
 for(const [k,[noun,ic]] of Object.entries(PLANNING))for(const x of state[k]||[])add({key:k+':'+x.id,kind:k,label:x.name||'Untitled',icon:ic,detail:noun+' · '+wsName(state,x.workspaceId),workspaceId:x.workspaceId,loc:{page:k,planningSelection:x.id,workspaceId:x.workspaceId},url:buildPath({page:k,planningSelection:x.id})});
 for(const x of fieldSearchItems(state))add(x);// v0.14 columns-field: rows by barcode
 for(const p of state.people||[])add({key:'person:'+p.id,kind:'person',label:p.name||p.email||'Person',icon:'user',keywords:p.email||'',detail:p.email||'Person',...(isAdmin()?{path:'/admin/users'}:{action:'team-people'})});
 return items;
}

// Rows of the open sheet by primary column. Built on the first typed query, reused until the sheet changes.
function rowItems(){
 const ctx=api.context();if(ctx.page!=='sheet')return [];const s=api.state().sheets.find(x=>x.id===ctx.sheetId);if(!s||!s.columns.length)return [];
 const key=s.id+'@'+ctx.revision;if(rowKey===key)return rowIndex;
 const t0=performance.now(),out=new Array(s.rows.length);
 for(let i=0;i<s.rows.length;i++){const r=s.rows[i];out[i]=prepareItem({key:'row:'+r.id,kind:'row',label:String(api.rowText(s,r)??'')||'Untitled row',icon:'sheet',detail:'Row '+(i+1),rowNumber:i+1,fuzzy:false,recentable:false});}
 rowIndex=out;rowKey=key;perf.rows=performance.now()-t0;return out;
}

function ensureIndex(){
 const ctx=api.context(),key=ctx.revision+'|'+ctx.page+'|'+ctx.sheetId+'|'+!!ctx.activeCell+'|'+isAdmin();
 if(index&&indexKey===key)return index;
 const t0=performance.now();index=buildIndex(api.state(),ctx);indexKey=key;perf.index=performance.now()-t0;return index;
}

function mount(){
 root=document.createElement('div');root.className='cmdk-backdrop';root.hidden=true;
 root.innerHTML=`<div class="cmdk" role="dialog" aria-modal="true" aria-label="Command palette"><div class="cmdk-search">${api.icon('search',18)}<input id="cmdk-input" type="text" role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" aria-haspopup="listbox" autocomplete="off" spellcheck="false" placeholder="Search sheets, reports, people, pages, actions…" aria-label="Search everything"><kbd>esc</kbd></div><div id="cmdk-list" class="cmdk-list" role="listbox" aria-label="Results"></div><div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>${/Mac/.test(navigator.platform)?'⌘':'Ctrl'}</kbd><kbd>↵</kbd> new tab</span><span><kbd>tab</kbd> next group</span><span id="cmdk-status" class="cmdk-status" role="status" aria-live="polite"></span></div></div>`;
 document.body.append(root);input=root.querySelector('input');list=root.querySelector('.cmdk-list');statusEl=root.querySelector('#cmdk-status');
 root.addEventListener('pointerdown',e=>{if(e.target===root){e.preventDefault();close(true);}});
 input.addEventListener('input',()=>{expanded=new Set();update(true);});
 root.addEventListener('keydown',onKey);
 list.addEventListener('pointermove',e=>{const o=e.target.closest('[role="option"]');if(o){const i=Number(o.dataset.index);if(i!==active)setActive(i,false);}});
 list.addEventListener('mousedown',e=>e.preventDefault());// keep focus in the input
 list.addEventListener('click',e=>{const o=e.target.closest('[role="option"]');if(o)choose(Number(o.dataset.index),e.metaKey||e.ctrlKey);});
}

function onKey(e){
 e.stopPropagation();// the palette owns the keyboard while open
 const k=e.key,mod=e.metaKey||e.ctrlKey;
 if(k==='Escape'){e.preventDefault();close(true);return;}
 if(k==='Enter'){e.preventDefault();choose(active,mod);return;}
 if(['ArrowDown','ArrowUp'].includes(k)||(k==='Tab'&&view.options.length)){e.preventDefault();setActive(moveActive(view.options,active,k,e.shiftKey));return;}
 if(k==='Tab'){e.preventDefault();return;}
 if(mod&&k.toLowerCase()==='k'){e.preventDefault();close(true);}
}

// v0.14 audit: after a live change, re-run the open palette's search on the new state, keeping the
// typed text, the highlighted item and the scroll position.
export function refreshPalette(){
 if(!isOpen||!list)return;
 const key=view.options[active]?.match?.item?.key,top=list.scrollTop;
 update(false,false);
 if(key){const i=view.options.findIndex(o=>o.match?.item?.key===key);if(i>=0)setActive(i,false);}
 list.scrollTop=top;
}
function update(resetActive,scroll=true){
 const q=input.value,t0=performance.now();
 const ctx=api.context(),items=q.trim().length>=2&&ctx.page==='sheet'?ensureIndex().concat(rowItems()):ensureIndex();// rows from 2 characters: one letter matches nearly every row
 view=searchAll(items,q,{recents,workspaceId:ctx.workspaceId,expanded,quick:QUICK,kindWeight:{page:40,action:20,sheet:30,row:-50}});
 perf.search=performance.now()-t0;lastQuery=q;
 if(resetActive)active=view.options.length?0:-1;else active=Math.min(active,view.options.length-1);
 paint(scroll);
}

function optionHTML(o,i){
 const esc=api.esc;
 if(o.type==='more')return `<div class="cmdk-option cmdk-more" role="option" id="cmdk-opt-${i}" data-index="${i}" aria-selected="${i===active}">Show ${o.count} more…</div>`;
 const {item,indices}=o.match;
 return `<div class="cmdk-option" role="option" id="cmdk-opt-${i}" data-index="${i}" aria-selected="${i===active}">${api.icon(item.icon||'sheet',16)}<span class="cmdk-label">${highlight(item.label,indices,esc)}</span>${item.detail?`<span class="cmdk-detail">${esc(item.detail)}</span>`:''}</div>`;
}

function paint(scroll=true){
 const esc=api.esc;let i=0,html='';
 for(const g of view.groups){
  const head=`cmdk-group-${g.kind}`;
  html+=`<div class="cmdk-group" role="group" aria-labelledby="${head}"><div class="cmdk-group-label" id="${head}" role="presentation">${esc(g.label)}${g.total>g.matches.length||g.kind==='row'?`<small>${g.total.toLocaleString()}</small>`:''}</div>`;
  while(i<view.options.length&&view.options[i].group===g.kind){html+=optionHTML(view.options[i],i);i++;}
  html+='</div>';
 }
 list.innerHTML=html||`<div class="cmdk-empty">${lastQuery.trim()?'No results for “'+esc(lastQuery.trim())+'”':'Type to search'}</div>`;
 const n=view.options.filter(o=>o.type==='item').length;statusEl.textContent=lastQuery.trim()?(n?n+' result'+(n===1?'':'s'):'No results'):'';
 setActive(active,scroll);
}

function setActive(i,scroll=true){
 active=i;
 for(const el of list.querySelectorAll('[aria-selected="true"]'))el.setAttribute('aria-selected','false');
 const el=i>=0?list.querySelector('#cmdk-opt-'+i):null;
 if(el){el.setAttribute('aria-selected','true');input.setAttribute('aria-activedescendant',el.id);if(scroll)el.scrollIntoView({block:'nearest'});}else input.removeAttribute('aria-activedescendant');
}

function remember(item){if(item.recentable===false||item.kind==='row')return;recents=pushRecent(recents,item.key);saveRecents(localStorage,recents);}

function choose(i,newTab){
 const o=view.options[i];if(!o)return;
 if(o.type==='more'){expanded.add(o.group);update(false);setActive(i,true);return;}
 const item=o.match.item;remember(item);
 if(newTab){
  if(item.kind==='form'){close(false);api.run('open-form-page',{id:item.form.id});return;}
  const url=item.url||item.path;if(url){close(true);window.open(url,'_blank','noopener');return;}
 }
 close(false);
 if(item.kind==='row')return api.goToRow(item.rowNumber);
 if(item.kind==='code'){api.navigate(item.loc);return api.run('field-open-row',item.code);}// v0.14 columns-field
 if(item.kind==='form'){api.navigate(item.loc);return api.run('edit-form',item.form);}
 if(item.path)return api.navigatePath(item.path);
 if(item.loc){api.navigate(item.loc);if(item.then)api.run(item.then);return;}
 if(item.action)return api.run(item.action);
}

export function openPalette(){
 if(!api)return;if(isOpen){input.focus();input.select();return;}
 if(api.blocked?.())return;
 if(!root)mount();
 lastFocus=document.activeElement;recents=loadRecents(localStorage);expanded=new Set();
 root.hidden=false;isOpen=true;document.body.classList.add('cmdk-open');
 input.value='';update(true);input.focus();
 if(api.context().page==='sheet')(window.requestIdleCallback||setTimeout)(()=>{if(isOpen)rowItems();});// warm the row index before the second keystroke
}
export function close(restoreFocus=true){
 if(!isOpen)return;isOpen=false;root.hidden=true;document.body.classList.remove('cmdk-open');input.removeAttribute('aria-activedescendant');
 if(restoreFocus&&lastFocus&&document.contains(lastFocus))lastFocus.focus({preventScroll:true});lastFocus=null;
}
export const isPaletteOpen=()=>isOpen;

// ⌘K / Ctrl+K works everywhere, inputs included, with two exceptions: while typing in a grid cell it stays
// the cell hyperlink shortcut, and it does nothing over another modal dialog (so drafts are never lost).
// ⌘⌥K keeps opening the formula editor.
export function initCommandPalette(options){
 api=options;window.sheetsPalettePerf=perf;
 window.addEventListener('keydown',e=>{
  if(!(e.metaKey||e.ctrlKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=='k'||e.isComposing)return;
  if(isOpen){e.preventDefault();e.stopImmediatePropagation();close(true);return;}
  const t=e.target;if(t?.dataset?.editing==='true'&&t.closest?.('td[data-grid-row]'))return;
  e.preventDefault();if(api.blocked?.())return;
  e.stopImmediatePropagation();openPalette();
 },true);
}

