// UI/UX review 4, toolbar fixes. Hooks in app.js: initToolbar(ctx) once, tbxAfterRender() after each render,
// tbxSorts(s) / tbxActiveFilter(s,id) / tbxKey(s) in visibleRows, tbxSetSort() from the column menu.
// - TBX-03: a toolbar sort or filter is personal (kept in this browser for you and this sheet); "Save for everyone"
//   writes it into the sheet. Filter and Sort show their state, the sorted header shows an arrow, and a bar above
//   the grid says how many rows are hidden and clears everything in one click. Dropdown, contact and checkbox
//   columns filter with a checklist; a saved filter name can't be used twice.
// - TBX-05: viewers and commenters don't see Undo, Redo, Format rules, More tools or any "+ Add" control. Columns is a
//   personal show/hide, Summary opens read-only, Print replaces More tools, and one line says who to ask for edits.
// - TBX-01: on phones the bar keeps Undo, Redo, Search and Filter, and one "More" button opens a bottom sheet with
//   Sort, Columns, Comments, History, Share, Export (and Format when cells are selected). The sheet sits outside the
//   scrolling bar, so nothing can be clipped.
import {currentUser} from './auth.mjs';
import {accessRole} from './access-ui.mjs';
import {isReadOnlyRole} from './access-helpers.mjs';
import {viewKey,readView,writeView,effectiveSorts,sortIsPersonal,effectiveFilter,isChoiceColumn,choicesFor,operatorsFor,needsValue,listValue,conditionText,sortText,duplicateFilter,askLine,phoneMoreItems} from './toolbar-state.mjs';

let ctx=null;const original={};const askCache=new Map();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(label,action,extra='',cls='')=>`<button type="button" class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
const dlg=()=>document.getElementById('dialog');
const key=s=>viewKey(currentUser()?.id,s.id);
const view=s=>readView(localStorage,key(s));
const saveView=(s,v)=>writeView(localStorage,key(s),v);
const savedId=s=>localStorage.getItem('sheets-filter-'+s.id);
const role=s=>accessRole(s);
const readOnly=s=>isReadOnlyRole(role(s));
const canEdit=s=>!readOnly(s);
const ops=()=>ctx.operators||[];
const specials=[{value:'$locked',label:'Row is locked'},{value:'$attachments',label:'Attachment count'},{value:'$comments',label:'Comment count'}];

// ---- Used by visibleRows in app.js
export const tbxSorts=s=>effectiveSorts(s,view(s));
export const tbxActiveFilter=(s,id)=>effectiveFilter(s,view(s),id);
export const tbxKey=s=>localStorage.getItem(key(s))||'';
export function tbxSetSort(s,sorts){saveView(s,{...view(s),sorts});ctx.render();ctx.toast(sorts.length?'Sorted by '+sortText(s,sorts)+'. Only you see this order.':'Back to the original row order. Only you see this.');}

export function initToolbar(c){
 ctx=c;loadCss();
 for(const k of ['undo','redo','columns-manager','sheet-summary'])original[k]=ctx.actions[k];
 Object.assign(ctx.actions,{
  'sheet-filter':()=>filterDialog(),'edit-sheet-filter':el=>filterDialog(ctx.sheet().savedFilters?.find(f=>f.id===el.dataset.id)||null),
  'delete-sheet-filter':async el=>{const s=ctx.sheet();if(await ctx.mutate('Deleted filter',n=>{const sh=n.sheets.find(x=>x.id===s.id);sh.savedFilters=(sh.savedFilters||[]).filter(f=>f.id!==el.dataset.id);})){if(savedId(s)===el.dataset.id)localStorage.removeItem('sheets-filter-'+s.id);filterDialog();}},
  'apply-sheet-filter':el=>{const s=ctx.sheet();localStorage.setItem('sheets-filter-'+s.id,el.dataset.id);const v=view(s);delete v.filter;saveView(s,v);dlg().close();ctx.render();},
  sort:()=>sortDialog(),
  'tbx-add-cond':()=>document.getElementById('tbx-conds')?.insertAdjacentHTML('beforeend',condRow(ctx.sheet())),
  'tbx-remove-cond':el=>el.closest('.tbx-cond')?.remove(),
  'tbx-save-filter':el=>saveFilterForEveryone(el),
  'tbx-save-sort':()=>saveSortForEveryone(),
  'tbx-clear-filter':()=>{const s=ctx.sheet(),v=view(s);delete v.filter;saveView(s,v);localStorage.removeItem('sheets-filter-'+s.id);ctx.render();},
  'tbx-clear-sort':()=>clearSort(),
  'tbx-clear-search':()=>{ctx.clearSearch?.();},
  'tbx-clear-all':()=>{const s=ctx.sheet(),v=view(s);delete v.filter;delete v.sorts;saveView(s,v);ctx.actions['clear-sheet-filter']();},
  'tbx-more':()=>openMore(),'tbx-print':()=>{closeMore();setTimeout(()=>window.print(),50);},
  'tbx-format':()=>showPanel('format'),'tbx-all-tools':()=>showPanel('more'),'tbx-more-back':()=>showPanel(''),
  'columns-manager':el=>readOnly(ctx.sheet())?personalColumns():original['columns-manager']?.(el),
  'sheet-summary':el=>readOnly(ctx.sheet())?readOnlySummary():original['sheet-summary']?.(el),
  undo:el=>readOnly(ctx.sheet()||{})&&ctx.onSheet()?undefined:original.undo?.(el),
  redo:el=>readOnly(ctx.sheet()||{})&&ctx.onSheet()?undefined:original.redo?.(el),
 });
 document.addEventListener('change',e=>{
  const row=e.target.closest?.('#dialog .tbx-cond');if(!row)return;
  if(e.target.matches('.tbx-col'))row.outerHTML=condRow(ctx.sheet(),{columnId:e.target.value});
  else if(e.target.matches('.tbx-op')){const cur=readCond(row);row.querySelector('.tbx-val-wrap').innerHTML=valueField(ctx.sheet(),{...cur,value:cur.operator==='anyOf'||cur.operator==='noneOf'?listValue(cur.value):Array.isArray(cur.value)?'':cur.value});}
 });
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.querySelector('.tbx-sheet-backdrop')){e.stopPropagation();closeMore();}},true);
}
function loadCss(){if(document.querySelector('link[data-tbx-css]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/toolbar.css?v=4';l.dataset.tbxCss='';document.head.appendChild(l);}

// ---- After every render
export function tbxAfterRender({page,sheet:s}){
 if(page!=='sheet'||!s){closeMore();document.getElementById('tbx-hidden-cols')?.remove();return;}
 const bar=document.querySelector('.sheet-commandbar');if(!bar)return;
 const v=view(s),filter=effectiveFilter(s,v,savedId(s)),sorts=effectiveSorts(s,v),ro=readOnly(s);
 // Filter: filled, with the number of conditions. Sort: column and direction.
 const fb=bar.querySelector('[data-action="sheet-filter"]'),n=filter?filter.conditions.length:0;
 if(fb){fb.classList.toggle('tbx-on',!!n);if(n)fb.insertAdjacentHTML('beforeend',`<span class="tbx-count" aria-label="${n} active">${n}</span>`);fb.title=n?'Filter: '+filter.conditions.map(c=>conditionText(s,c,ops())).join(filter.match==='any'?' or ':' and '):'Filter rows';}
 const sb=bar.querySelector('[data-action="sort"]');
 if(sb){sb.classList.toggle('tbx-on',!!sorts.length);if(sorts.length)sb.insertAdjacentHTML('beforeend',`<span class="tbx-chip">${esc(sortText(s,sorts))}</span>`);sb.title=sorts.length?'Sorted by '+sortText(s,sorts):'Sort rows';}
 // Phone "More" and the viewer's Print button.
 if(!bar.querySelector('[data-action="tbx-more"]'))bar.insertAdjacentHTML('beforeend',btn(ctx.icon('more',17)+'<span>More</span>','tbx-more','aria-haspopup="dialog" aria-label="More tools"','tbx-more-btn'));
 if(ro&&!bar.querySelector('[data-action="tbx-print"]'))bar.querySelector('.command-more')?.insertAdjacentHTML('beforebegin',btn(ctx.icon('download',16)+'Print','tbx-print','title="Print this view"','tbx-print-btn'));
 // Sorted headers get an arrow.
 sorts.forEach((x,i)=>{const th=document.querySelector(`.page-sheet th[data-grid-col="${CSS.escape(x.columnId)}"]`);const label=th?.querySelector('.column-label')||th;if(label&&!label.querySelector('.tbx-sort-arrow'))label.insertAdjacentHTML('beforeend',`<span class="tbx-sort-arrow" title="Sorted ${x.direction==='desc'?'descending':'ascending'}${sorts.length>1?' (level '+(i+1)+')':''}" aria-label="sorted ${x.direction==='desc'?'descending':'ascending'}">${x.direction==='desc'?'↓':'↑'}</span>`);});
 statusBar(s,bar,{v,filter,sorts,ro});
 hiddenColumnsStyle(s,v,ro);
 refreshMore();
}

function statusBar(s,bar,{v,filter,sorts,ro}){
 document.querySelector('.tbx-statusbar')?.remove();
 const q=ctx.getQuery?.()||'',total=s.rows.length,shown=ctx.visibleCount?.(s)??total;
 const chips=[];
 if(filter)filter.conditions.forEach(c=>chips.push(`<span class="tbx-pill">${esc(conditionText(s,c,ops()))}${btn('×','tbx-clear-filter','aria-label="Clear filter" title="Clear filter"','tbx-x')}</span>`));
 if(filter&&!filter.personal)chips.unshift(`<span class="tbx-pill tbx-pill-name">${esc(filter.name)}</span>`);
 if(q)chips.push(`<span class="tbx-pill">Search “${esc(q.length>24?q.slice(0,23)+'…':q)}”${btn('×','tbx-clear-search','aria-label="Clear search"','tbx-x')}</span>`);
 const personalSort=sortIsPersonal(s,v)&&sorts.length,sharedSort=!sortIsPersonal(s,v)&&sorts.length;
 if(sorts.length)chips.push(`<span class="tbx-pill">Sorted by ${esc(sortText(s,sorts))}${btn('×','tbx-clear-sort',`aria-label="Clear sort" title="${sharedSort&&!ro?'Remove this sort for everyone':'Clear sort'}"`,'tbx-x')}</span>`);
 const notes=[];
 if(filter||personalSort)notes.push('Only you see this '+(filter&&personalSort?'filter and sort':filter?'filter':'sort'));
 if(sharedSort)notes.push('Everyone sees this sort');
 const ask=ro?askLine(role(s),askCache.get(s.id)||[]):'';if(ro&&!askCache.has(s.id))loadAsk(s);
 if(!chips.length&&!ask)return;
 const html=`<div class="tbx-statusbar${chips.length?'':' is-ask'}" role="status">${chips.length?`<span class="tbx-count-text">Showing <b>${shown}</b> of <b>${total}</b> rows</span>${chips.join('')}${notes.length?`<span class="tbx-note">${esc(notes.join(' · '))}</span>`:''}${btn('Clear all','tbx-clear-all','','tbx-clear-all')}`:''}${ask?`<span class="tbx-ask">${esc(ask)}</span>`:''}</div>`;
 bar.insertAdjacentHTML('afterend',html);
}
function loadAsk(s){askCache.set(s.id,[]);fetch('/api/shares/sheet/'+encodeURIComponent(s.id),{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(x=>{if(x?.askNames?.length){askCache.set(s.id,x.askNames);const el=document.querySelector('.tbx-ask');if(el&&ctx.sheet()?.id===s.id)el.textContent=askLine(role(s),x.askNames);}}).catch(()=>{});}

function clearSort(){
 const s=ctx.sheet(),v=view(s);
 if(sortIsPersonal(s,v)){delete v.sorts;if((s.sorts||[]).length)v.sorts=[];saveView(s,v);return ctx.render();}
 if(canEdit(s)&&(s.sorts||[]).length){ctx.modal('Remove the sort for everyone?','<p>This sort is saved on the sheet, so everyone sees rows in this order. Remove it for everyone, or just stop sorting for yourself.</p><label class="check-field"><input type="checkbox" name="mine"> Only stop sorting for me</label>',async f=>{if(f.mine){saveView(s,{...view(s),sorts:[]});ctx.render();return true;}return ctx.mutate('Removed the sort',n=>{n.sheets.find(x=>x.id===s.id).sorts=[];});},'Remove');return;}
 saveView(s,{...v,sorts:[]});ctx.render();
}

// ---- Filter dialog
function condRow(s,f={}){
 const cols=[...s.columns.filter(c=>!c.hidden||c.id===f.columnId).map(c=>({value:c.id,label:c.name})),...specials];
 const columnId=f.columnId||cols[0]?.value,c=s.columns.find(x=>x.id===columnId),list=operatorsFor(c,ops()),operator=list.some(([o])=>o===f.operator)?f.operator:list[0]?.[0]||'contains';
 return `<div class="tbx-cond"><select class="tbx-col" aria-label="Column">${cols.map(o=>`<option value="${esc(o.value)}" ${o.value===columnId?'selected':''}>${esc(o.label)}</option>`).join('')}</select><select class="tbx-op" aria-label="Condition">${list.map(([o,l])=>`<option value="${o}" ${o===operator?'selected':''}>${esc(l)}</option>`).join('')}</select><div class="tbx-val-wrap">${valueField(s,{columnId,operator,value:f.value})}</div>${btn('×','tbx-remove-cond','aria-label="Remove condition" title="Remove condition"','tbx-x')}</div>`;
}
function valueField(s,{columnId,operator,value}){
 if(!needsValue(operator))return '';
 const c=s.columns.find(x=>x.id===columnId);
 if((operator==='anyOf'||operator==='noneOf')&&isChoiceColumn(c)){const picked=new Set(listValue(value).map(x=>x.toLowerCase()));const choices=choicesFor(s,c,{people:ctx.people?.()||[],get:ctx.val});
  return `<div class="tbx-choices" role="group" aria-label="Values">${choices.length?choices.map(o=>`<label><input type="checkbox" value="${esc(o.value)}" ${picked.has(String(o.value).toLowerCase())?'checked':''}>${esc(o.label)}</label>`).join(''):'<span class="tbx-muted">No values in this column yet.</span>'}</div>`;}
 const type=['before','after','equals'].includes(operator)&&['date','datetime'].includes(c?.type)?'date':'text';
 return `<input class="tbx-val" type="${type}" aria-label="Value" value="${esc(Array.isArray(value)?value.join(', '):value??'')}" placeholder="Value">`;
}
function readCond(row){
 const columnId=row.querySelector('.tbx-col').value,operator=row.querySelector('.tbx-op').value,box=row.querySelector('.tbx-choices');
 return {columnId,operator,value:box?[...box.querySelectorAll('input:checked')].map(i=>i.value):(row.querySelector('.tbx-val')?.value??'').trim()};
}
function readConds(s){
 const out=[];
 for(const row of dlg().querySelectorAll('.tbx-cond')){const c=readCond(row),col=s.columns.find(x=>x.id===c.columnId);
  if(needsValue(c.operator)&&(Array.isArray(c.value)?!c.value.length:c.value===''))throw Error((Array.isArray(c.value)?'Pick at least one value for ':'Enter a value for ')+(col?.name||'the condition')+'.');
  if(!needsValue(c.operator))c.value='';out.push(c);}
 return out;
}
function filterDialog(existing=null){
 const s=ctx.sheet(),v=view(s),edit=canEdit(s),active=effectiveFilter(s,v,savedId(s));
 const start=existing||(active?{conditions:active.conditions,match:active.match,includeParents:active.includeParents}:null);
 const saved=(s.savedFilters||[]).map(f=>`<div class="tbx-saved${savedId(s)===f.id&&!v.filter?' is-active':''}"><span><b>${esc(f.name)}</b><small>${esc((f.conditions||[]).map(c=>conditionText(s,c,ops())).join(f.match==='any'?' or ':' · ')||'No conditions')}</small></span>${btn(savedId(s)===f.id&&!v.filter?'Applied':'Apply','apply-sheet-filter',`data-id="${esc(f.id)}"`)}${edit?btn('Edit','edit-sheet-filter',`data-id="${esc(f.id)}"`)+btn('Delete','delete-sheet-filter',`data-id="${esc(f.id)}" aria-label="Delete ${esc(f.name)}"`):''}</div>`).join('');
 const conds=(start?.conditions?.length?start.conditions:[{}]).map(c=>condRow(s,c)).join('');
 const saveBox=edit?(existing?`<label class="field">Filter name<input name="tbxName" id="tbx-filter-name" value="${esc(existing.name)}" maxlength="80"></label>`:`<details class="tbx-save"><summary>Save for everyone…</summary><div class="tbx-save-body"><label class="field">Filter name<input id="tbx-filter-name" maxlength="80" placeholder="e.g. Delivered POs"></label>${btn('Save for everyone','tbx-save-filter','','primary-outline')}<p class="tbx-dup" role="alert" hidden></p></div></details>`):'';
 const body=`${saved?`<h3 class="tbx-h3">Saved filters</h3><div class="tbx-saved-list">${saved}</div><h3 class="tbx-h3">${existing?'Edit “'+esc(existing.name)+'”':'Filter rows'}</h3>`:''}<div id="tbx-conds">${conds}</div>${btn('+ Add condition','tbx-add-cond','','text-button')}<div class="tbx-filter-opts"><label>Match <select name="match"><option value="all" ${start?.match!=='any'?'selected':''}>all conditions</option><option value="any" ${start?.match==='any'?'selected':''}>any condition</option></select></label><label class="check-field"><input type="checkbox" name="includeParents" ${start?.includeParents?'checked':''}> Include parent rows for context</label></div>${saveBox}<p class="hint">${existing?'Everyone who opens this sheet can apply this filter.':'Apply shows the filter to you only. Nobody else’s view changes.'}</p>`;
 ctx.modal(existing?'Edit saved filter':'Filter',body,async f=>{
  const conditions=readConds(s),def={conditions,match:f.match==='any'?'any':'all',includeParents:!!f.includeParents};
  if(existing){const name=String(f.tbxName||'').trim();if(!name)throw Error('Name this filter.');const dup=duplicateFilter(s,name,existing.id);if(dup)throw Error('Another saved filter is already called “'+dup.name+'”. Choose another name.');
   const ok=await ctx.mutate('Saved filter '+name,n=>{const sh=n.sheets.find(x=>x.id===s.id),i=(sh.savedFilters||[]).findIndex(x=>x.id===existing.id);const next={...existing,...def,name};if(i<0)(sh.savedFilters||=[]).push(next);else sh.savedFilters[i]=next;});if(ok){localStorage.setItem('sheets-filter-'+s.id,existing.id);const vv=view(s);delete vv.filter;saveView(s,vv);ctx.render();}return ok;}
  const vv=view(s);if(conditions.length)vv.filter=def;else delete vv.filter;saveView(s,vv);localStorage.removeItem('sheets-filter-'+s.id);ctx.render();return true;
 },existing?'Save':'Apply');
 dlg().classList.add('wide-dialog','tbx-filter-dialog');
}
async function saveFilterForEveryone(el){
 const s=ctx.sheet(),d=dlg(),name=String(d.querySelector('#tbx-filter-name')?.value||'').trim(),msg=d.querySelector('.tbx-dup');
 if(!name){msg.hidden=false;msg.textContent='Name this filter first.';d.querySelector('#tbx-filter-name')?.focus();return;}
 let conditions;try{conditions=readConds(s);}catch(e){return ctx.toast(e.message);}
 if(!conditions.length)return ctx.toast('Add a condition first.');
 const dup=duplicateFilter(s,name),replace=el.dataset.replace;
 if(dup&&replace!==dup.id){msg.hidden=false;msg.innerHTML=`A saved filter called “${esc(dup.name)}” already exists. ${btn('Replace it','tbx-save-filter',`data-replace="${esc(dup.id)}"`,'text-button')} or type another name.`;msg.scrollIntoView({block:'nearest'});d.querySelector('#tbx-filter-name')?.select();return;}
 const f=Object.fromEntries(new FormData(d.querySelector('form'))),def={id:dup?.id||crypto.randomUUID(),name,conditions,match:f.match==='any'?'any':'all',includeParents:!!f.includeParents};
 const ok=await ctx.mutate((dup?'Replaced':'Saved')+' filter '+name,n=>{const sh=n.sheets.find(x=>x.id===s.id);sh.savedFilters||=[];const i=sh.savedFilters.findIndex(x=>x.id===def.id);if(i<0)sh.savedFilters.push(def);else sh.savedFilters[i]=def;});
 if(ok){localStorage.setItem('sheets-filter-'+s.id,def.id);const vv=view(s);delete vv.filter;saveView(s,vv);d.close();ctx.render();ctx.toast('Saved “'+name+'” for everyone on this sheet.');}
}

// ---- Sort dialog
function sortDialog(){
 const s=ctx.sheet(),v=view(s),cur=effectiveSorts(s,v),shared=effectiveSorts(s,{}),edit=canEdit(s);
 const row=i=>`<div class="form-two"><label class="field">${i?'Then by':'Sort by'}<select name="sort-${i}"><option value="">${i?'No more':'Original row order'}</option>${s.columns.map(c=>`<option value="${esc(c.id)}" ${cur[i]?.columnId===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><label class="field">Direction<select name="dir-${i}"><option value="asc" ${cur[i]?.direction!=='desc'?'selected':''}>Ascending</option><option value="desc" ${cur[i]?.direction==='desc'?'selected':''}>Descending</option></select></label></div>`;
 const note=shared.length?`<p class="hint">Saved for everyone: ${esc(sortText(s,shared))}.${sortIsPersonal(s,v)?' You are using your own order.':''}</p>`:'';
 ctx.modal('Sort',`<p>Children stay with their parents. Apply sorts the rows for you only.</p>${[0,1,2].map(row).join('')}${note}${edit?`<div class="tbx-save-sort">${btn('Save for everyone','tbx-save-sort','','primary-outline')}<span class="tbx-muted">Everyone who opens this sheet sees this order.</span></div>`:''}`,f=>{
  const sorts=readSorts(f);const vv=view(s);if(!sorts.length&&!shared.length)delete vv.sorts;else vv.sorts=sorts;saveView(s,vv);ctx.render();return true;},'Apply');
}
const readSorts=f=>[0,1,2].filter(i=>f['sort-'+i]).map(i=>({columnId:f['sort-'+i],direction:f['dir-'+i]==='desc'?'desc':'asc'}));
async function saveSortForEveryone(){
 const s=ctx.sheet(),d=dlg(),sorts=readSorts(Object.fromEntries(new FormData(d.querySelector('form'))));
 const ok=await ctx.mutate(sorts.length?'Sorted the sheet by '+sortText(s,sorts):'Removed the sort',n=>{n.sheets.find(x=>x.id===s.id).sorts=sorts;});
 if(ok){const vv=view(s);delete vv.sorts;saveView(s,vv);d.close();ctx.render();ctx.toast(sorts.length?'Everyone now sees this sheet sorted by '+sortText(s,sorts)+'.':'The sort is off for everyone.');}
}

// ---- Viewers and commenters
function personalColumns(){
 const s=ctx.sheet(),hidden=new Set(view(s).hiddenColumns||[]),cols=s.columns.filter(c=>!c.hidden);
 ctx.modal('Show or hide columns',`<p>Hide columns you don’t need. Only you see this; the sheet doesn’t change.</p><div class="tbx-col-list">${cols.map((c,i)=>`<label class="check-field"><input type="checkbox" name="show-${esc(c.id)}" ${!hidden.has(c.id)?'checked':''} ${i===0?'disabled':''}> ${esc(c.name)}${i===0?' <small>(always shown)</small>':''}</label>`).join('')}</div>`,f=>{
  const hide=cols.slice(1).filter(c=>!f['show-'+c.id]).map(c=>c.id);saveView(s,{...view(s),hiddenColumns:hide});ctx.render();return true;},'Apply');
}
function hiddenColumnsStyle(s,v,ro){
 let el=document.getElementById('tbx-hidden-cols');const ids=ro?(v.hiddenColumns||[]):[];
 if(!ids.length){el?.remove();return;}
 if(!el){el=document.createElement('style');el.id='tbx-hidden-cols';document.head.appendChild(el);}
 el.textContent=ids.map(id=>`.page-sheet [data-grid-col="${CSS.escape(id)}"]`).join(',')+'{display:none!important}';
}
function readOnlySummary(){
 const s=ctx.sheet(),fields=s.summaryFields||[];
 ctx.modal('Sheet summary',fields.length?`<dl class="tbx-summary">${fields.map(f=>`<div><dt>${esc(f.name)}</dt><dd>${esc(ctx.summaryValue?.(f)??f.value)}</dd></div>`).join('')}</dl>`:'<p>This sheet has no summary fields yet.</p>',()=>true,'Done');
 dlg().classList.add('tbx-readonly-dialog');
}

// ---- Phone "More" sheet
let more=null;
function openMore(){
 closeMore();const s=ctx.sheet();if(!s)return;
 more=document.createElement('div');more.className='tbx-sheet-backdrop';
 more.innerHTML=`<div class="tbx-sheet" role="dialog" aria-modal="true" aria-label="More tools"><div class="tbx-sheet-head"><b>More</b>${btn('×','tbx-close-more','aria-label="Close"','tbx-x')}</div><div class="tbx-sheet-body"></div></div>`;
 document.body.appendChild(more);more.panel='';refreshMore();
 more.addEventListener('click',e=>{if(e.target===more||e.target.closest('[data-action="tbx-close-more"]'))return closeMore();const a=e.target.closest('[data-action]');if(!a)return;const act=a.dataset.action;
  if(['tbx-format','tbx-all-tools','tbx-more-back'].includes(act))return;
  if(more.panel==='format')return;// formatting buttons keep the sheet open
  if(more.panel==='more'&&a.closest('summary'))return;
  setTimeout(closeMore,0);});
 more.querySelector('.tbx-sheet-body button')?.focus();
}
function showPanel(p){if(!more)return;more.panel=p;refreshMore();}
function refreshMore(){
 if(!more)return;const s=ctx.sheet();if(!s)return closeMore();
 const body=more.querySelector('.tbx-sheet-body'),ro=readOnly(s);
 body.querySelector('.command-popover')?.remove();
 if(more.panel==='format'||more.panel==='more'){
  const src=document.querySelector(more.panel==='format'?'.sheet-commandbar .command-format .command-popover':'.sheet-commandbar .command-more .command-popover');
  body.innerHTML=btn('‹ Back','tbx-more-back','','tbx-back');if(src)body.appendChild(src);else body.insertAdjacentHTML('beforeend','<p class="tbx-muted">Not available here.</p>');return;}
 const items=phoneMoreItems({readOnly:ro,hasSelection:!!ctx.hasSelection?.(),canEdit:!ro});
 body.innerHTML=`<div class="tbx-sheet-list">${items.map(([a,l])=>btn(esc(l)+(a==='tbx-format'||a==='tbx-all-tools'?' <span aria-hidden="true">›</span>':''),a,'','tbx-sheet-item')).join('')}</div>`;
}
function closeMore(){if(!more)return;const moved=!!more.querySelector('.command-popover');more.remove();more=null;if(moved)ctx.render();}
