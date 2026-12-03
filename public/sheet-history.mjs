// Sheet History panel (v0.13 Part B): the sheet's complete audit trail from /api/sheets/:id/history.
// Who, when, what changed, before → after, grouped by save; searchable, filterable, paginated, exportable.
const PAGE=50;
const GROUPS=[['','All changes'],['cell','Cell edits'],['row','Rows'],['column','Columns'],['comment','Comments'],['attachment','Attachments'],['sheet','Sheet'],['form','Forms'],['automation','Automations'],['history','Undo / redo'],['version','Restores'],['import','Imports'],['trash','Trash']/* v0.14 trash */];
const VERB={'cell.update':'Edited','cell.bulk_update':'Bulk edit','row.add':'Added row','row.delete':'Deleted row','row.move':'Moved row','row.update':'Row changed','row.lock':'Locked','row.unlock':'Unlocked','column.add':'Added column','column.update':'Column changed','column.rename':'Renamed column','column.delete':'Deleted column','column.move':'Reordered columns','comment.add':'Comment','comment.update':'Edited comment','comment.delete':'Deleted comment','attachment.add':'Attachment','attachment.delete':'Removed attachment','sheet.create':'Created sheet','sheet.rename':'Renamed sheet','sheet.move':'Moved sheet','sheet.update':'Sheet settings','sheet.delete':'Deleted sheet','history.undo':'Undo','history.redo':'Redo','version.restore':'Restored version','form.submit':'Form submission','import.folder':'Folder import','import.excel':'Excel import','import.smartsheet':'Smartsheet import','automation.run':'Workflow run','trash.restore':'Restored from Trash'/* v0.14 trash */};
let cssLoaded=false;
// v0.14 audit: the open panel, so live changes can refresh it (refreshSheetHistory) without losing search or scroll.
let openPanel=null;
export function refreshSheetHistory(){if(!openPanel||!openPanel.isOpen()){openPanel=null;return;}clearTimeout(refreshSheetHistory.t);refreshSheetHistory.t=setTimeout(()=>{if(openPanel?.isOpen())openPanel.reload();},400);}
const loadCSS=()=>{if(cssLoaded||document.querySelector('link[href^="/sheet-history.css"]'))return;cssLoaded=true;const l=document.createElement('link');l.rel='stylesheet';l.href='/sheet-history.css?v=0.13';document.head.appendChild(l);};
const when=iso=>{const d=new Date(iso),now=new Date();const same=d.toDateString()===now.toDateString();return same?'Today '+d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):d.toLocaleString([],{month:'short',day:'numeric',year:d.getFullYear()===now.getFullYear()?undefined:'numeric',hour:'numeric',minute:'2-digit'});};

export function historyQuery(sheetId,f,extra={}){const p=new URLSearchParams();for(const [k,v] of Object.entries({...f,...extra}))if(v!==''&&v!=null)p.set(k,v);return `/api/sheets/${encodeURIComponent(sheetId)}/history${extra.format?'/export':''}?${p}`;}

// deps: {modal, dialog, esc, toast, getState}
export function openSheetHistory(sheet,{rowId=null}={},deps){
 const {modal,dialog,esc,toast,getState}=deps;loadCSS();
 const f={q:'',user:'',action:'',rowId:rowId||'',offset:0,limit:PAGE};let facets=null,timer=null,seq=0;
 const live=()=>getState()?.sheets.find(s=>s.id===sheet.id)||sheet;
 const colName=(id,fallback)=>live().columns.find(c=>c.id===id)?.name||fallback||'Deleted column';
 const rowName=(id,fallback)=>{const s=live(),r=s.rows.find(x=>x.id===id);if(!r)return fallback||'Deleted row';const p=s.columns.find(c=>c.primary)||s.columns[0];const v=r.cells?.[p?.id];return (v==null||v===''?'':String(typeof v==='object'?JSON.stringify(v):v)).replace(/\s+/g,' ').slice(0,80)||fallback||'Row';};
 const value=v=>v==null||v===''?'<i class="hist-empty">empty</i>':esc(v);
 function entryHTML(e){
  const d=e.details||{},verb=VERB[e.action]||e.action;let body;
  if(e.action==='cell.update'){const col=colName(e.columnId,d.column),row=rowName(e.rowId,d.row);body=`<div class="hist-what"><b>${esc(col)}</b> <span class="hist-ctx">in ${esc(row)}</span>${col!==d.column&&d.column?` <span class="hist-ctx">(was “${esc(d.column)}”)</span>`:''}</div><div class="hist-change"><span class="hist-before">${value(e.before)}</span><span class="hist-arrow" aria-label="changed to">→</span><span class="hist-after">${value(e.after)}</span></div>`;}
  else if(e.action==='cell.bulk_update'&&Array.isArray(d.changes)){const inRow=f.rowId&&d.changes.length<=12;/* v0.14 audit: in a row's history, that row's cells from a bulk edit show inline */body=`<div class="hist-what">${esc(e.summary)}</div><details class="hist-bulk" ${inRow?'open':''}><summary>${inRow?'Cells in this row':`Show all ${d.changes.length.toLocaleString()} cells`}</summary><ol>${d.changes.map(c=>`<li><div class="hist-what"><b>${esc(colName(c.columnId,c.column))}</b> <span class="hist-ctx">in ${esc(rowName(c.rowId,c.row))}</span></div><div class="hist-change"><span class="hist-before">${value(c.before)}</span><span class="hist-arrow" aria-label="changed to">→</span><span class="hist-after">${value(c.after)}</span></div></li>`).join('')}</ol></details>`;}
  else if(e.before!=null||e.after!=null)body=`<div class="hist-what">${esc(e.summary)}</div>${e.before!=null&&e.after!=null?`<div class="hist-change"><span class="hist-before">${value(e.before)}</span><span class="hist-arrow" aria-label="changed to">→</span><span class="hist-after">${value(e.after)}</span></div>`:''}`;
  else body=`<div class="hist-what">${esc(e.summary)}</div>`;
  const rowLink=e.rowId&&!f.rowId?`<button type="button" class="hist-link" data-hist="row" data-row="${esc(e.rowId)}">Row history</button>`:'';
  const extra={...d};if(e.action==='cell.bulk_update'){delete extra.changes;delete extra.columns;delete extra.totalCount;}delete extra.rev;delete extra.label;delete extra.row;delete extra.column;
  return `<li class="hist-entry" data-eid="${esc(e.id)}"><span class="hist-tag">${esc(verb)}</span><div class="hist-main">${body}<div class="hist-meta">${rowLink}${Object.keys(extra).length?`<details><summary>Details</summary><pre>${esc(JSON.stringify(extra,null,2))}</pre></details>`:''}</div></div></li>`;
 }
 function render(out,keep=false){
  const box=dialog.querySelector('#hist-list'),pager=dialog.querySelector('#hist-pager');if(!box)return;
  // v0.14 audit: a live refresh keeps the scroll position and the details the person opened.
  const scroll=keep?box.scrollTop:0,opened=keep?new Set([...box.querySelectorAll('li.hist-entry details[open]')].map(x=>x.closest('li')?.dataset.eid+'|'+x.className)):null;
  if(!out.entries.length){box.innerHTML=`<p class="hist-none">${f.q||f.user||f.action||f.rowId?'No changes match these filters.':'No recorded changes yet. Edits made from v0.13 onward appear here.'}</p>`;pager.innerHTML='';return;}
  // Group entries written by the same save (same revision) under one header: who, when, what.
  const groups=[];for(const e of out.entries){const rev=e.details?.rev,g=groups.at(-1);if(g&&rev!=null&&g.rev===rev&&g.user===e.userName)g.items.push(e);else groups.push({rev,user:e.userName,at:e.at,label:e.details?.label||'',items:[e]});}
  box.innerHTML=groups.map(g=>{const cause=g.items.find(e=>VERB[e.action]&&/^(history|version|form|import|automation)\./.test(e.action)&&!e.details?.cause);const items=g.items.filter(e=>e!==cause||g.items.length===1);
   return `<section class="hist-group"><header><span class="hist-avatar">${esc((g.user||'?').split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase())}</span><div><b>${esc(g.user||'Unknown')}</b><span class="hist-label">${esc(cause?cause.summary:g.label)}</span></div><time datetime="${esc(g.at)}" title="${esc(new Date(g.at).toLocaleString())}">${esc(when(g.at))}</time></header><ol>${items.map(entryHTML).join('')}</ol></section>`;}).join('');
  const from=out.offset+1,to=out.offset+out.entries.length;
  if(keep){for(const li of box.querySelectorAll('li.hist-entry'))for(const x of li.querySelectorAll('details'))if(opened.has(li.dataset.eid+'|'+x.className))x.open=true;box.scrollTop=scroll;}
  pager.innerHTML=`<span>${from.toLocaleString()}–${to.toLocaleString()} of ${out.total.toLocaleString()}</span><button type="button" data-hist="prev" ${out.offset?'':'disabled'}>Newer</button><button type="button" data-hist="next" ${to<out.total?'':'disabled'}>Older</button>`;
 }
 function syncExport(){for(const a of dialog.querySelectorAll('[data-hist-export]')){const {offset,limit,...rest}=f;a.href=historyQuery(sheet.id,rest,{format:a.dataset.histExport});}}
 async function load(keep=false){
  const my=++seq,box=dialog.querySelector('#hist-list');if(!keep)box?.setAttribute('aria-busy','true');syncExport();
  try{const r=await fetch(historyQuery(sheet.id,f,facets?{}:{facets:1}));const out=await r.json();if(!r.ok)throw Error(out.error||'Could not load history');if(my!==seq)return;
   if(!facets&&out.users){facets=out;const sel=dialog.querySelector('[name=hist-user]');if(sel)sel.innerHTML='<option value="">Everyone</option>'+out.users.map(u=>`<option>${esc(u)}</option>`).join('');}
   render(out,keep);}
  catch(e){if(keep)return;toast(e.message);if(box)box.innerHTML=`<p class="hist-none">${esc(e.message)}</p>`;}
  finally{if(my===seq)box?.removeAttribute('aria-busy');}
 }
 const rowChip=()=>f.rowId?`<span class="hist-chip">Row: ${esc(rowName(f.rowId))}<button type="button" data-hist="clear-row" aria-label="Show all rows">×</button></span>`:'';
 modal('History · '+sheet.name,`<div class="hist-tools"><input type="search" name="hist-q" placeholder="Search values, people, changes…" aria-label="Search history" autocomplete="off"><select name="hist-user" aria-label="Filter by person"><option value="">Everyone</option></select><select name="hist-action" aria-label="Filter by type of change">${GROUPS.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select><span id="hist-chip">${rowChip()}</span><span class="hist-export"><a class="hist-btn" data-hist-export="csv" download>Export CSV</a><a class="hist-btn" data-hist-export="json" download>JSON</a></span></div><div id="hist-list" class="hist-list" aria-live="polite"><p class="hist-none">Loading…</p></div><nav id="hist-pager" class="hist-pager" aria-label="History pages"></nav>`,()=>false,'Close');
 dialog.classList.add('wide-dialog','history-dialog');dialog.querySelector('.modal-foot button[type=submit]')?.remove();
 const form=dialog.querySelector('form');
 form.addEventListener('input',e=>{const n=e.target.name;if(n==='hist-q'){clearTimeout(timer);timer=setTimeout(()=>{f.q=e.target.value.trim();f.offset=0;load();},250);}});
 form.addEventListener('change',e=>{const n=e.target.name;if(n==='hist-user'){f.user=e.target.value;f.offset=0;load();}if(n==='hist-action'){f.action=e.target.value;f.offset=0;load();}});
 form.addEventListener('click',e=>{const b=e.target.closest('[data-hist]');if(!b)return;const k=b.dataset.hist;
  if(k==='prev'){f.offset=Math.max(0,f.offset-PAGE);load();}if(k==='next'){f.offset+=PAGE;load();}
  if(k==='row'){f.rowId=b.dataset.row;f.offset=0;dialog.querySelector('#hist-chip').innerHTML=rowChip();load();}
  if(k==='clear-row'){f.rowId='';f.offset=0;dialog.querySelector('#hist-chip').innerHTML='';load();}
  if(k==='prev'||k==='next')dialog.querySelector('#hist-list')?.scrollTo?.(0,0);});
 setTimeout(()=>dialog.querySelector('[name=hist-q]')?.focus(),0);
 {const list=dialog.querySelector('#hist-list');openPanel={isOpen:()=>dialog.open&&dialog.contains(list),reload:()=>load(true)};}/* v0.14 audit: live refresh */
 load();
}
