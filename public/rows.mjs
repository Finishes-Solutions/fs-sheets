// rows: what people can do with rows, by their access (UI/UX review 4: GRD-01, GRD-03, CEL-02, CEL-08, FLD-02).
// - GRD-01: ticking rows shows a selection bar in the grid card (count, Indent, Outdent, Lock, Copy/Move to sheet…,
//   Clear selection, Delete N rows). Shift-click on checkboxes or row numbers ticks the whole range; Delete or
//   Backspace with ticked rows (focus on a checkbox, a row number or nowhere) opens the same delete confirm.
// - GRD-03 / CEL-02: viewers and commenters get a short row menu (Add a comment, Comments, files & history, Copy link
//   to row) with one line on who can grant edit access; the row panel shows values as text with an Add comment
//   button and no Save, uploads, Remove or New proof. The server refuses those edits anyway (lib/permissions.mjs).
// - CEL-08: the editor row menu adds Open row, Duplicate row, Copy to another sheet…, Move to another sheet… and
//   Copy link to row. Move takes comments, files and history (server: lib/row-move.mjs); copy takes files only.
//   /sheets/<id>?row=<rowId> opens that row.
// - CEL-02: removing a file asks first, says it went to Trash and offers Undo; the Files (image) cell drops it.
// app.js hooks: initRows(ctx) once; rowsDecorateMenu(menu,id) in openRowMenu; rowsAfterRender() after render and
// syncRowChecks; rowsCellField(s,r,c) at the top of cellField; rowsDetailsTab(s,r) in detailsTab.
import {isReadOnlyRole,ROLE_ORDER} from './access-helpers.mjs';
import {accessRole} from '/access-ui.mjs';
import {rangeIds,rowBlock,columnMap,planTransfer,duplicateRows} from './rows-plan.mjs';

let ctx=null,anchor=null,beforeMenu=new Set(),menuOnly=null;// menuOnly: a row selected only because its menu opened (no bar for it)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const SVG={
 open:'<path d="M14 4h6v6M20 4l-8 8M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/>',
 duplicate:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
 copyTo:'<rect x="3" y="4" width="10" height="13" rx="2"/><path d="M13 11h8m-3-3 3 3-3 3"/>',
 moveTo:'<path d="M4 7h9a3 3 0 0 1 3 3v0M4 12h7M4 17h7"/><path d="M15 15h6m-3-3 3 3-3 3"/>',
 link:'<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
 comment:'<path d="M20 11a8 8 0 0 1-8 8H4l-3 3V11a9 9 0 0 1 19 0Z"/><path d="M6 9h9M6 13h6"/>',
 panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
};
const svg=(n,size=16)=>`<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[n]||''}</svg>`;
const item=(ic,label,action,extra='',kbd='')=>`<button type="button" class="menu-item" role="menuitem" data-action="${action}" ${extra}><span class="mi-icon">${svg(ic)}</span><span class="mi-label">${label}</span>${kbd?`<kbd class="mi-kbd">${kbd}</kbd>`:''}</button>`;

// ---- Access
const rank=r=>ROLE_ORDER.indexOf(r)+1;
const roleOf=s=>s?accessRole(s):null;
export const rowsReadOnly=s=>isReadOnlyRole(roleOf(s));
const canEdit=s=>{const r=roleOf(s);return r===null||rank(r)>=rank('editor');};
const NOTE={viewer:'You have view-only access to this sheet. To comment or edit, ask an owner or admin of the sheet.',commenter:'You can read this sheet and add comments. To edit rows, ask an owner or admin of the sheet.'};

// ---- Setup
export function initRows(c){
 ctx=c;loadCss();
 Object.assign(ctx.actions,{
  'rows-op':el=>{ctx.closeRowMenu();return runOp(el.dataset.operation,el.dataset.id);},
  'rows-bar':el=>runOp(el.dataset.operation,null),
  'rows-add-comment':el=>addComment(el.dataset.id),
  'rows-open-sheet':el=>ctx.openSheet(el.dataset.sheet),
 });
 // CEL-02: Remove asks once; the file goes to Trash with Undo, and Files (image) cells drop the reference.
 for(const name of ['remove-row-file','remove-attachment'])ctx.actions[name]=el=>removeFile(el,name);
}
function loadCss(){if(document.querySelector('link[data-rows-css]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/rows.css?v=0.12.0';l.dataset.rowsCss='';document.head.append(l);}

// ---- Row menu (GRD-03, CEL-02, CEL-08)
export function rowsDecorateMenu(menu,id){
 const s=ctx.sheet(),n=ctx.getSelected().size,rows=n>1?n+' rows':'row';
 menuOnly=n===1&&!beforeMenu.has(id)?id:null;
 if(rowsReadOnly(s)){
  const role=roleOf(s),r=s.rows.find(x=>x.id===id),no=s.rows.indexOf(r)+1;
  menu.innerHTML=`<div class="context-menu-title">Row ${no}</div>`+(role==='commenter'?item('comment','Add a comment','rows-op',`data-id="${id}" data-operation="comment"`):'')+item('panel','Comments, files &amp; history','rows-op',`data-id="${id}" data-operation="details"`)+item('link','Copy link to row','rows-op',`data-id="${id}" data-operation="link"`)+`<p class="rows-menu-note">${svg('info',14)}<span>${NOTE[role]||NOTE.viewer}</span></p>`;
  return;
 }
 const locked=s.rows.some(r=>ctx.getSelected().has(r.id)&&r.locked);
 if(n<=1)menu.querySelector('.context-menu-title')?.insertAdjacentHTML('afterend',item('open','Open row','rows-op',`data-id="${id}" data-operation="open"`,ctx.modKey+'E'));
 const extra=`<hr>`+item('duplicate','Duplicate '+rows,'rows-op',`data-id="${id}" data-operation="duplicate"`)+item('copyTo','Copy to another sheet…','rows-op',`data-id="${id}" data-operation="copy-to"`)+item('moveTo','Move to another sheet…','rows-op',`data-id="${id}" data-operation="move-to" ${locked?'disabled title="Unlock the rows first"':''}`)+(n<=1?item('link','Copy link to row','rows-op',`data-id="${id}" data-operation="link"`):'');
 const hrs=menu.querySelectorAll(':scope > hr'),last=hrs[hrs.length-1];
 if(last)last.insertAdjacentHTML('beforebegin',extra);else menu.insertAdjacentHTML('beforeend',extra);
}

async function runOp(op,id){
 const s=ctx.sheet();if(!s)return;
 const sel=ctx.getSelected();
 if(op==='open'||op==='details')return ctx.openRowPanel(id,'details');
 if(op==='comment')return addComment(id);
 if(op==='link')return copyLink(id);
 if(op==='clear'){sel.clear();ctx.render();return;}
 if(rowsReadOnly(s))return ctx.toast(NOTE[roleOf(s)]||NOTE.viewer);
 if(op==='delete')return ctx.actions['delete-rows']();
 if(op==='indent'||op==='outdent')return ctx.actions[op]();
 if(op==='lock'){const ids=new Set(sel),on=!s.rows.filter(r=>ids.has(r.id)).every(r=>r.locked);return ctx.mutate((on?'Locked ':'Unlocked ')+ids.size+(ids.size===1?' row':' rows'),n=>{for(const r of n.sheets.find(x=>x.id===s.id).rows)if(ids.has(r.id))r.locked=on;});}
 if(op==='duplicate')return duplicate(s,sel.size?[...sel]:[id]);
 if(op==='copy-to'||op==='move-to')return transferDialog(s,sel.size?[...sel]:[id],op==='move-to'?'move':'copy');
}

async function addComment(id){
 await ctx.openRowPanel(id,'comments');
 setTimeout(()=>document.querySelector('#row-side-panel #comment-composer')?.focus(),30);
}

function copyLink(id){
 const s=ctx.sheet(),url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('row',id);const text=url.href;
 const done=()=>ctx.toast('Link to row copied. Anyone with access to “'+s.name+'” can open it.');
 const fallback=()=>{const t=document.createElement('textarea');t.value=text;t.style.cssText='position:fixed;opacity:0;top:0';document.body.append(t);t.select();let ok=false;try{ok=document.execCommand('copy');}catch{}t.remove();ok?done():ctx.toast('Copy this link: '+text);};
 if(navigator.clipboard?.writeText)navigator.clipboard.writeText(text).then(done,fallback);else fallback();
}

async function duplicate(s,ids){
 let made=[];
 const ok=await ctx.mutate(ids.length===1?'Duplicated a row':'Duplicated '+ids.length+' rows',n=>{const sh=n.sheets.find(x=>x.id===s.id),x=duplicateRows(sh,ids,ctx.uid);sh.rows=x.rows;made=x.made;});
 if(ok){const sel=ctx.getSelected();sel.clear();for(const id of made)sel.add(id);ctx.render();ctx.toast((made.length===1?'Row duplicated':made.length+' rows duplicated')+' below the original · Undo to remove');}
}

// ---- Copy / move to another sheet (CEL-08)
function targets(s){
 const st=ctx.getState(),ws=new Map((st.workspaces||[]).map(w=>[w.id,w])),folders=new Map((st.folders||[]).map(f=>[f.id,f]));
 const list=(st.sheets||[]).filter(x=>x.id!==s.id&&canEdit(x));
 const groups=new Map();for(const x of list){const k=x.workspaceId||'';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);}
 const order=[...groups.keys()].sort((a,b)=>(a===s.workspaceId?-1:b===s.workspaceId?1:0)||String(ws.get(a)?.name||'').localeCompare(String(ws.get(b)?.name||'')));
 return order.map(k=>({name:ws.get(k)?.name||'Other sheets',sheets:groups.get(k).sort((a,b)=>String(a.name).localeCompare(String(b.name))).map(x=>({id:x.id,label:x.name+(x.folderId&&folders.get(x.folderId)?' · '+folders.get(x.folderId).name:'')}))}));
}
function convert(v,sc,dc){const text=Array.isArray(v)?v.map(x=>typeof x==='object'?x?.name||x?.email||'':x).join(', '):typeof v==='object'?(v?.name||v?.email||v?.label||JSON.stringify(v)):ctx.displayCell(v,sc);const out=ctx.parseCell(dc,text);ctx.validateCell(dc,out);return out;}
function transferDialog(s,ids,mode){
 const groups=targets(s),block=rowBlock(s,ids),kids=block.length-ids.filter(id=>block.some(r=>r.id===id)).length;
 if(!groups.length)return ctx.toast('There’s no other sheet you can edit. Ask an owner to share one with you as an editor.');
 if(mode==='move'&&block.some(r=>r.locked))return ctx.toast('Unlock the rows before moving them.');
 const verb=mode==='move'?'Move':'Copy',noun=n=>n===1?'1 row':n+' rows';
 const what=mode==='move'?'Comments, files, proofs and history move with the rows.':'Files are copied with the rows. Comments and history stay here.';
 const formulas=block.some(r=>Object.entries(r.cells||{}).some(([k,v])=>typeof v==='string'&&v.startsWith('=')&&s.columns.some(c=>c.id===k)));
 const options=groups.map(g=>`<optgroup label="${esc(g.name)}">${g.sheets.map(x=>`<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('')}</optgroup>`).join('');
 const body=`<p>${verb} ${noun(ids.length)}${kids>0?` and ${noun(kids)} below ${ids.length===1?'it':'them'}`:''} from “${esc(s.name)}” to the bottom of another sheet.</p>
<label class="field">Destination sheet<select name="dest" id="rows-dest" aria-label="Destination sheet" required><option value="" disabled selected>Choose a sheet</option>${options}</select></label>
<div id="rows-dest-columns" class="rows-dest-columns" aria-live="polite"></div>
<p class="hint">${what}${formulas?' Formulas are copied as their current values.':''}${mode==='move'?' The rows leave this sheet.':''}</p>`;
 ctx.modal(`${verb} ${noun(block.length)} to another sheet`,body,async f=>{
  const destId=f.dest;if(!destId)throw Error('Choose a sheet.');
  const addMissing=f['rows-add-missing']==='on';let plan=null,destName='';
  const computed=(r,c)=>{const live=ctx.sheet(),row=live?.rows.find(x=>x.id===r.id);return row?ctx.val(live,row,c):r.cells?.[c.id];};
  const ok=await ctx.mutate(`${mode==='move'?'Moved':'Copied'} ${noun(block.length)} to another sheet`,n=>{
   const src=n.sheets.find(x=>x.id===s.id),dest=n.sheets.find(x=>x.id===destId);if(!src||!dest)throw Error('That sheet no longer exists.');destName=dest.name;
   plan=planTransfer({src,dest,ids,mode,newId:ctx.uid,convert,computed,addMissing});
   if(plan.addColumns.length){dest.columns.push(...plan.addColumns);}
   dest.rows.push(...plan.rows);
   if(mode==='move'){const gone=new Set(plan.ids);src.rows=src.rows.filter(r=>!gone.has(r.id));for(const q of n.requests||[])if(q.sheetId===src.id&&gone.has(q.rowId))q.sheetId=dest.id;}
  });
  if(!ok)return false;
  if(mode==='move')ctx.getSelected().clear();
  ctx.render();
  const dropped=plan?.dropped?.length?` ${plan.dropped.length} value${plan.dropped.length===1?'':'s'} didn’t fit the other sheet’s columns.`:'';
  setTimeout(()=>toastHTML(`${mode==='move'?'Moved':'Copied'} ${noun(plan?.rows.length||0)} to “${esc(destName)}”.${esc(dropped)} <button type="button" class="text-button" data-action="rows-open-sheet" data-sheet="${esc(destId)}">Open sheet</button>`),0);
  return true;
 },verb+' rows');
 const dlg=document.getElementById('dialog'),sel=dlg.querySelector('#rows-dest'),info=dlg.querySelector('#rows-dest-columns');
 const paint=()=>{const dest=ctx.getState().sheets.find(x=>x.id===sel.value);if(!dest){info.innerHTML='';return;}const {missing}=columnMap(s,dest,block);
  info.innerHTML=missing.length?`<p>${missing.length===1?'This column isn’t':'These columns aren’t'} in “${esc(dest.name)}”: ${missing.map(c=>'<b>'+esc(c.name)+'</b>').join(', ')}.</p><label class="check-field"><input type="checkbox" name="rows-add-missing" checked> Add ${missing.length===1?'it':'them'} to “${esc(dest.name)}” so nothing is lost</label>`:`<p class="hint">Every column with data has a match in “${esc(dest.name)}”.</p>`;};
 sel.addEventListener('change',paint);
}
// A toast with a button (the app's #toast ignores clicks): stays 8 s, or while hovered or focused.
function toastHTML(html){
 document.getElementById('toast')?.classList.remove('visible');
 let t=document.getElementById('rows-toast');if(!t){t=document.createElement('div');t.id='rows-toast';t.setAttribute('role','status');document.body.append(t);t.addEventListener('click',e=>{if(e.target.closest('button'))setTimeout(()=>t.classList.remove('visible'),0);});}
 const host=document.querySelector('dialog[open]:modal')||document.body;if(t.parentElement!==host)host.append(t);
 t.innerHTML=html;t.classList.add('visible');clearTimeout(toastHTML.timer);
 const hide=()=>{if(t.matches(':hover,:focus-within'))toastHTML.timer=setTimeout(hide,2000);else t.classList.remove('visible');};toastHTML.timer=setTimeout(hide,8000);
}

// ---- File removal (CEL-02)
async function removeFile(el,name){
 const s=ctx.sheet(),rowId=el.dataset.row,fileId=el.dataset.id,r=s?.rows.find(x=>x.id===rowId),a=r?.attachments?.find(x=>x.id===fileId);if(!a)return;
 // In the row panel the app's own dialog asks; inside the row form (itself a dialog) a native confirm keeps the form.
 if(name==='remove-row-file')return ctx.modal('Remove file',`<p>Remove “${esc(a.name)}” from this row? It goes to Trash, where you can restore it for 30 days.</p>`,async()=>{await doRemove(s,rowId,fileId,a,name);return true;},'Remove file');
 if(!confirm(`Remove “${a.name}” from this row?\n\nIt goes to Trash, where you can restore it for 30 days.`))return;
 return doRemove(s,rowId,fileId,a,name);
}
async function doRemove(s,rowId,fileId,a,name){
 const ok=await ctx.mutate('Removed '+a.name,n=>{const row=n.sheets.find(x=>x.id===s.id)?.rows.find(x=>x.id===rowId);if(!row)throw Error('That row was deleted.');row.attachments=(row.attachments||[]).filter(x=>x.id!==fileId);
  for(const c of n.sheets.find(x=>x.id===s.id).columns)if(Array.isArray(row.cells?.[c.id])&&row.cells[c.id].includes(fileId)&&['image','files'].includes(c.type))row.cells[c.id]=row.cells[c.id].filter(x=>x!==fileId);});
 if(!ok)return;
 if(name==='remove-attachment'){document.getElementById('dialog')?.close();ctx.rowModal(rowId);}else setTimeout(()=>ctx.openRowPanel(rowId,'files'),0);
 ctx.actions['rows-undo-file']=()=>undoRemove(a,rowId);
 setTimeout(()=>toastHTML(`Removed “${esc(a.name)}”. It’s in Trash. <button type="button" class="text-button" data-action="rows-undo-file">Undo</button>`),20);
}
async function undoRemove(a,rowId){
 document.getElementById('toast')?.classList.remove('visible');
 try{
  if(a.fileId){const list=await ctx.api('/api/trash?kind=file');const hit=(list.items||[]).find(x=>x.kind==='file'&&x.itemId===a.fileId);
   if(hit){const x=await ctx.api(`/api/trash/${encodeURIComponent(hit.id)}/restore`,{});ctx.apply(x);ctx.toast(`Restored “${a.name}”.`);if(document.getElementById('row-side-panel'))ctx.openRowPanel(rowId,'files');return;}}
  await ctx.actions.undo();
 }catch(e){ctx.toast(e.message);}
}

// ---- Selection bar, shift-click ranges and the Delete key (GRD-01)
export function rowsAfterRender(){
 openLinkedRow();
 const wrap=document.querySelector('.grid-scroll');let bar=document.getElementById('rows-selection-bar');
 const s=ctx.sheet(),sel=ctx.getSelected(),live=s?s.rows.filter(r=>sel.has(r.id)):[];
 if(!wrap||ctx.page()!=='sheet'||!s||!live.length||(live.length===1&&live[0].id===menuOnly)){bar?.remove();return;}
 const n=live.length,rows=n===1?'row':n+' rows',ro=rowsReadOnly(s),locked=live.some(r=>r.locked),allLocked=live.every(r=>r.locked),hasParent=live.some(r=>r.parentId);
 const b=(label,op,extra='',cls='')=>`<button type="button" class="${cls}" data-action="rows-bar" data-operation="${op}" ${extra}>${label}</button>`;
 const html=`<span class="rows-count" role="status">${n===1?'1 row selected':n+' rows selected'}</span>`+(ro?'':`<span class="rows-bar-group">${b('Indent','indent',locked?'disabled title="Unlock the rows first"':'')}${b('Outdent','outdent',locked||!hasParent?'disabled':'')}${b(allLocked?'Unlock':'Lock','lock')}</span><span class="rows-bar-group">${b('Copy to sheet…','copy-to')}${b('Move to sheet…','move-to',locked?'disabled title="Unlock the rows first"':'')}</span>`)+`<span class="rows-bar-end">${b('Clear selection','clear','','text-button')}${ro?'':b('Delete '+rows,'delete',locked?'disabled title="Unlock the rows first"':'','danger rows-delete')}</span>`;
 if(!bar){bar=document.createElement('div');bar.id='rows-selection-bar';bar.className='rows-selection-bar';bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','Selected rows');}
 if(bar.dataset.html!==html){bar.innerHTML=html;bar.dataset.html=html;}
 if(bar.parentElement!==wrap.parentElement||bar.nextElementSibling!==wrap)wrap.before(bar);
 placeBar();
}
// The bar floats over the bottom of the grid card (fixed to its box), so ticking rows never shifts them.
function placeBar(){const bar=document.getElementById('rows-selection-bar'),wrap=document.querySelector('.grid-scroll');if(!bar||!wrap)return;const r=wrap.getBoundingClientRect(),bottom=Math.max(12,innerHeight-Math.min(r.bottom,innerHeight)+12);bar.style.left=Math.round(r.left+r.width/2)+'px';bar.style.bottom=Math.round(bottom)+'px';bar.style.maxWidth=Math.round(Math.max(280,r.width-24))+'px';}
addEventListener('resize',placeBar);document.addEventListener('transitionend',e=>{if(e.target?.id==='row-side-panel'||e.target?.matches?.('#app>main'))placeBar();});
const visibleIds=()=>ctx.visibleRows(ctx.sheet()).map(r=>r.id);
document.addEventListener('click',e=>{
 if(!ctx||ctx.page()!=='sheet')return;
 const cb=e.target.closest?.('.grid .row-check'),num=e.target.closest?.('.grid .row-number-button');
 const id=cb?.dataset.row||num?.dataset.id;if(!id)return;
 if(cb)menuOnly=null;
 if(!e.shiftKey||!anchor||anchor===id){anchor=id;return;}
 const ids=rangeIds(visibleIds(),anchor,id);if(!ids.length){anchor=id;return;}
 e.preventDefault();e.stopImmediatePropagation();
 const sel=ctx.getSelected();
 if(cb){const on=!sel.has(id);for(const x of ids)on?sel.add(x):sel.delete(x);}else{ctx.setSelected(new Set(ids));}
 ctx.clearRange();ctx.render();
 const again=document.querySelector(cb?`.grid .row-check[data-row="${CSS.escape(id)}"]`:`.grid .row-number-button[data-id="${CSS.escape(id)}"]`);again?.focus({preventScroll:true});
},true);
// Remember what was ticked before a row menu opens (openRowMenu selects the row it was opened on).
for(const type of ['pointerdown','keydown'])document.addEventListener(type,e=>{if(ctx&&e.target.closest?.('.grid tbody tr'))beforeMenu=new Set(ctx.getSelected());},true);
window.addEventListener('keydown',e=>{
 if(!ctx||!['Delete','Backspace'].includes(e.key)||e.metaKey||e.ctrlKey||e.altKey||ctx.page()!=='sheet')return;
 if(document.querySelector('dialog[open]'))return;
 const t=e.target,onRow=t===document.body||t?.closest?.('.grid .row-check, .grid .row-number-button, #select-all, #rows-selection-bar');
 const sel=ctx.getSelected();if(!onRow||!sel.size||(sel.size===1&&sel.has(menuOnly))||!document.getElementById('rows-selection-bar'))return;// only rows ticked on purpose (the bar is showing)
 const s=ctx.sheet();if(rowsReadOnly(s))return;// access-ui stops the key and explains
 e.preventDefault();e.stopImmediatePropagation();
 if(s.rows.some(r=>ctx.getSelected().has(r.id)&&r.locked))return ctx.toast('Unlock the rows before deleting them.');
 ctx.actions['delete-rows']();
},true);

// ---- /sheets/<id>?row=<rowId> opens that row (CEL-08 "Copy link to row")
let linked=(()=>{try{const id=new URLSearchParams(location.search).get('row');return id?{id,path:location.pathname}:null;}catch{return null;}})();
function openLinkedRow(){
 if(!linked||ctx.page()!=='sheet'||!ctx.sheet())return;
 const {id}=linked;linked=null;
 try{const u=new URL(location.href);if(u.searchParams.has('row')){u.searchParams.delete('row');history.replaceState(history.state,'',u.pathname+u.search+u.hash);}}catch{}
 const s=ctx.sheet(),r=s.rows.find(x=>x.id===id);
 if(!r){setTimeout(()=>ctx.toast('That row was deleted or moved, or you don’t have access to it.'),50);return;}
 setTimeout(()=>{ctx.focusRow(id);ctx.openRowPanel(id,'details');},60);
}

// ---- Row panel and row form for viewers and commenters (CEL-02, FLD-02), and local times for Modified/Created
const DAY_FMT={month:'short',day:'numeric',year:'numeric'};
export function rowsStamp(v){if(!v)return '';const d=new Date(v);if(Number.isNaN(+d))return String(v);const opts={month:'short',day:'numeric',hour:'numeric',minute:'2-digit'};if(d.getFullYear()!==new Date().getFullYear())opts.year='numeric';return d.toLocaleString(undefined,opts);}
function shown(s,r,c){
 const v=ctx.val(s,r,c);if(v===''||v==null)return '';
 if(['createdAt','updatedAt'].includes(c.type))return rowsStamp(v);
 if(c.type==='date'&&/^\d{4}-\d{2}-\d{2}$/.test(String(v))){const [y,m,d]=String(v).split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString(undefined,DAY_FMT);}
 if(c.type==='image'&&Array.isArray(v))return v.length?v.length+(v.length===1?' photo':' photos')+' · see Files':'';
 if(c.type==='checkbox')return v===true?'Yes':'No';
 if(Array.isArray(v))return v.map(x=>typeof x==='object'?x?.name||x?.email||'':x).filter(Boolean).join(', ');
 if(typeof v==='object')return v.name||v.email||v.label||v.address||v.url||'';
 try{return ctx.displayCell(v,c);}catch{return String(v);}
}
const roField=(c,text,stamp='')=>`<div class="field rows-ro-field"><span class="rows-ro-label">${esc(c.name)}</span><div class="readonly"${stamp?` title="${esc(stamp)}"`:''}>${esc(text)||'<span class="muted">—</span>'}</div></div>`;
// Top of cellField: viewers and commenters see text; Created/Modified read as local date and time.
export function rowsCellField(s,r,c){
 if(rowsReadOnly(s))return roField(c,shown(s,r,c),['createdAt','updatedAt'].includes(c.type)?ctx.val(s,r,c):'');
 if(['createdAt','updatedAt'].includes(c.type)){const v=ctx.val(s,r,c);return roField(c,rowsStamp(v),v);}
 return null;
}
// detailsTab: the read-only Details tab with one clear Add comment action and no Save.
export function rowsDetailsTab(s,r){
 if(!rowsReadOnly(s))return null;
 const role=roleOf(s),cols=s.columns.filter(c=>!c.hidden);
 return `<div class="panel-details rows-readonly"><div class="rows-ro-head"><p class="rows-ro-note">${svg('info',14)}<span>${role==='commenter'?'You can read this row and comment on it. To edit, ask an owner or admin of the sheet.':NOTE.viewer}</span></p>${role==='commenter'?`<button type="button" class="primary rows-add-comment" data-action="rows-add-comment" data-id="${esc(r.id)}">${svg('comment',15)} Add comment</button>`:''}</div>${cols.map(c=>rowsCellField(s,r,c)).join('')}</div>`;
}
