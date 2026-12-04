// Trash (v0.14 Part F), pure state helpers shared by the server (lib/trash.mjs) and the browser.
//
// planTrash(prev,next) finds what a save deletes (workspaces with their contents, sheets, row trees) and
// returns trash entries whose payload holds everything needed to put it back exactly as it was.
// restoreItem(state,entry) puts one entry back into a (disposable) copy of the state.
// removeWorkspace(state,id) is the client's "Delete workspace": the workspace, its folders, sheets
// and items, and references to those sheets from items elsewhere.

import {planFileTrash,addedFileIds,restoreFileRef} from './files-state.mjs';
import {movedRows} from './row-move.mjs';// CEL-08 rows: a row moved to another sheet is not deleted// v0.15 files: stored files taken off rows go to Trash too

// Top-level lists that are not items of a workspace or sheet (or are kept by other means).
const NOT_ITEMS=new Set(['workspaces','folders','sheets','activity','people','feedback','inbox']);
export const PLANNING_KEYS=['reports','dashboards','portfolios','scenarios','dataTables','dynamicViews'];
const arr=v=>Array.isArray(v)?v:[];
const J=v=>JSON.stringify(v);
const conflict=(message,extra={})=>Object.assign(Error(message),{status:409},extra);
const empty=v=>v===undefined||v===null||v===''||(Array.isArray(v)&&!v.length);

export const primaryColumn=sheet=>arr(sheet?.columns).find(c=>c.primary)||arr(sheet?.columns)[0];
const cellText=v=>v==null?'':typeof v==='object'?(Array.isArray(v)?v.map(cellText).join(', '):typeof v.name==='string'?v.name:J(v)):String(v);
export function rowName(sheet,row,index){const p=primaryColumn(sheet);const t=p?cellText(row?.cells?.[p.id]).replace(/\s+/g,' ').trim():'';return t.slice(0,120)||(index>=0?'Row '+(index+1):'Row');}
const blankRow=r=>Object.values(r.cells||{}).every(empty)&&!arr(r.comments).length&&!arr(r.attachments).length&&!arr(r.proofs).length;

// Where a sheet lived, for the Trash list ("Workspace › Folder").
const sheetLocation=(state,s)=>[arr(state.workspaces).find(w=>w.id===s.workspaceId)?.name,s.folderId?arr(state.folders).find(f=>f.id===s.folderId)?.name:null].filter(Boolean).join(' › ');

// References to a deleted sheet held by items that were kept (reports, dashboards and their charts).
function sheetRefs(prev,next,sid){
 const refs={reports:[],dashboards:[],widgets:[]};
 for(const key of ['reports','dashboards']){const now=new Map(arr(next[key]).map(x=>[x.id,x]));
  for(const o of arr(prev[key])){const n=now.get(o.id);if(!n)continue;const i=arr(o.sheetIds).indexOf(sid);if(i>=0&&!arr(n.sheetIds).includes(sid))refs[key].push({id:o.id,index:i});
   if(key==='dashboards'){const kept=new Set(arr(n.widgets).map(J));arr(o.widgets).forEach((w,index)=>{if(w?.sheetId===sid&&!kept.has(J(w)))refs.widgets.push({dashboardId:o.id,index,widget:w});});}}}
 return refs;
}

// Items removed by this save, by list: [{key,item,index}].
function removedItems(prev,next){
 const out=[];
 for(const key of Object.keys(prev)){if(NOT_ITEMS.has(key)||!Array.isArray(prev[key]))continue;const ids=new Set(arr(next[key]).map(x=>x?.id));
  prev[key].forEach((item,index)=>{if(item&&typeof item==='object'&&item.id!=null&&!ids.has(item.id))out.push({key,item,index});});}
 return out;
}

// Trash entries for prev → next: [{kind,itemId,name,workspaceId,sheetId,payload}]. Blank rows are skipped.
export function planTrash(prev,next){
 const out=[];if(!prev||!next||prev===next||!Array.isArray(prev.sheets)||!Array.isArray(next.sheets))return out;
 const nextWs=new Set(arr(next.workspaces).map(w=>w.id)),nextSheets=new Map(next.sheets.map(s=>[s.id,s]));
 const goneWs=arr(prev.workspaces).map((w,index)=>({w,index})).filter(x=>!nextWs.has(x.w.id)),goneWsIds=new Set(goneWs.map(x=>x.w.id));
 const goneSheets=prev.sheets.map((sheet,index)=>({sheet,index})).filter(x=>!nextSheets.has(x.sheet.id)),goneSheetIds=new Set(goneSheets.map(x=>x.sheet.id));
 const items=goneWs.length||goneSheets.length?removedItems(prev,next):[];
 const used=new Set();
 const take=test=>items.filter(x=>!used.has(x)&&test(x.item)).map(x=>{used.add(x);return x;});
 for(const {w,index} of goneWs){
  const sheets=goneSheets.filter(x=>x.sheet.workspaceId===w.id).map(x=>({...x,refs:sheetRefs(prev,next,x.sheet.id)}));
  const folders=arr(prev.folders).map((folder,i)=>({folder,index:i})).filter(x=>x.folder.workspaceId===w.id&&!arr(next.folders).some(f=>f.id===x.folder.id));
  const own=new Set(sheets.map(x=>x.sheet.id));
  out.push({kind:'workspace',itemId:w.id,name:w.name,workspaceId:w.id,sheetId:null,payload:{workspace:w,index,folders,sheets,items:take(it=>it.workspaceId===w.id||own.has(it.sheetId)),location:'',count:{sheets:sheets.length,rows:sheets.reduce((n,x)=>n+x.sheet.rows.length,0)}}});
 }
 for(const {sheet,index} of goneSheets){if(goneWsIds.has(sheet.workspaceId))continue;
  out.push({kind:'sheet',itemId:sheet.id,name:sheet.name,workspaceId:sheet.workspaceId,sheetId:sheet.id,payload:{sheet,index,refs:sheetRefs(prev,next,sheet.id),items:take(it=>it.sheetId===sheet.id),location:sheetLocation(prev,sheet),count:{rows:sheet.rows.length}}});
 }
 const prevById=new Map(prev.sheets.map(s=>[s.id,s])),moved=movedRows(prev,next);
 for(const ns of next.sheets){
  const ps=prevById.get(ns.id);if(!ps||ps.rows===ns.rows||goneSheetIds.has(ns.id))continue;
  const nIds=new Map(ns.rows.map(r=>[r.id,r]));if(ps.rows.every(r=>nIds.has(r.id)))continue;
  const pos=new Map(ps.rows.map((r,i)=>[r.id,i])),gone=new Set(ps.rows.filter(r=>!nIds.has(r.id)&&!moved.has(r.id)).map(r=>r.id));
  const kids=new Map();for(const r of ps.rows)if(r.parentId){if(!kids.has(r.parentId))kids.set(r.parentId,[]);kids.get(r.parentId).push(r);}
  for(const top of ps.rows){if(!gone.has(top.id)||gone.has(top.parentId))continue;
   const block=[],ids=new Set(),walk=r=>{block.push(r);ids.add(r.id);for(const k of kids.get(r.id)||[])if(gone.has(k.id))walk(k);};walk(top);
   block.sort((a,b)=>pos.get(a.id)-pos.get(b.id));
   // Children that were kept were moved up a level: remember where they belonged.
   const reparented=[];for(const r of ps.rows)if(!ids.has(r.id)&&ids.has(r.parentId)&&nIds.has(r.id))reparented.push({id:r.id,from:r.parentId,to:nIds.get(r.id).parentId??null});
   if(block.length===1&&!reparented.length&&blankRow(top))continue;
   const index=pos.get(top.id);let p=index-1;while(p>=0&&ids.has(ps.rows[p].id))p--;let n=index+1;while(n<ps.rows.length&&ids.has(ps.rows[n].id))n++;
   out.push({kind:'row',itemId:top.id,name:rowName(ps,top,index),workspaceId:ns.workspaceId??null,sheetId:ns.id,payload:{rows:block,index,prevId:p>=0?ps.rows[p].id:null,nextId:n<ps.rows.length?ps.rows[n].id:null,parentId:top.parentId??null,reparented,sheetName:ps.name,location:[ps.name,sheetLocation(prev,ps)].filter(Boolean).join(' · '),count:{rows:block.length}}});
  }
 }
 out.push(...planFormTrash(prev,next,goneSheetIds));// v0.16 Q: forms deleted from a sheet that stays
 out.push(...planItemTrash(prev,next,goneWsIds,used,items));// SHELL-01: dashboards, reports, folders and planning items
 out.push(...planFileTrash(prev,next));// v0.15 files
 return out;
}

// SHELL-01: items deleted on their own (not with their workspace or sheet): dashboards, reports, portfolios,
// scenarios, DataTables, Dynamic Views, and folders (with the sheets that were in them).
export const ITEM_KIND={reports:'report',dashboards:'dashboard',portfolios:'portfolio',scenarios:'scenario',dataTables:'datatable',dynamicViews:'view'};
const KEY_OF=Object.fromEntries(Object.entries(ITEM_KIND).map(([k,v])=>[v,k]));
function planItemTrash(prev,next,goneWsIds,used,taken){
 const out=[],takenItems=new Set(taken.filter(x=>used.has(x)).map(x=>x.item));
 for(const key of PLANNING_KEYS){if(!Array.isArray(prev[key])||prev[key]===next[key])continue;const keep=new Set(arr(next[key]).map(x=>x?.id));
  prev[key].forEach((item,index)=>{if(!item?.id||keep.has(item.id)||takenItems.has(item)||goneWsIds.has(item.workspaceId))return;
   out.push({kind:ITEM_KIND[key],itemId:item.id,name:item.name||'Untitled',workspaceId:item.workspaceId??null,sheetId:null,payload:{key,item,index,location:arr(prev.workspaces).find(w=>w.id===item.workspaceId)?.name||'',count:null}});});}
 if(Array.isArray(prev.folders)&&prev.folders!==next.folders){const keep=new Set(arr(next.folders).map(f=>f?.id)),nextSheets=new Map(arr(next.sheets).map(s=>[s.id,s]));
  prev.folders.forEach((folder,index)=>{if(!folder?.id||keep.has(folder.id)||goneWsIds.has(folder.workspaceId))return;
   const sheetIds=arr(prev.sheets).filter(s=>s.folderId===folder.id&&nextSheets.has(s.id)).map(s=>s.id);
   out.push({kind:'folder',itemId:folder.id,name:folder.name||'Folder',workspaceId:folder.workspaceId??null,sheetId:null,payload:{folder,index,sheetIds,location:arr(prev.workspaces).find(w=>w.id===folder.workspaceId)?.name||'',count:{sheets:sheetIds.length}}});});}
 return out;
}

// v0.16 Q: forms removed from sheets that still exist (a deleted sheet keeps its forms in its own entry).
function planFormTrash(prev,next,goneSheetIds){
 const out=[],prevById=new Map(arr(prev.sheets).map(s=>[s.id,s]));
 for(const ns of arr(next.sheets)){const ps=prevById.get(ns.id);if(!ps||ps.forms===ns.forms||goneSheetIds.has(ns.id))continue;
  const keep=new Set(arr(ns.forms).map(f=>f?.id));
  arr(ps.forms).forEach((form,index)=>{if(!form?.id||keep.has(form.id))return;
   const responses=arr(ps.rows).filter(r=>r?.source?.form===form.id).length;
   out.push({kind:'form',itemId:form.id,name:form.name||'Form',workspaceId:ns.workspaceId??null,sheetId:ns.id,payload:{form,index,sheetName:ps.name,location:[ps.name,sheetLocation(prev,ps)].filter(Boolean).join(' · '),count:{responses}}});});
 }
 return out;
}

// Ids that a save brings (back) into the state: a trash entry for any of them is no longer needed.
export function addedIds(prev,next){
 const out=[];if(!prev||!next||prev===next)return out;
 const pw=new Set(arr(prev.workspaces).map(w=>w.id));for(const w of arr(next.workspaces))if(!pw.has(w.id))out.push(w.id);
 const ps=new Map(arr(prev.sheets).map(s=>[s.id,s]));
 for(const s of arr(next.sheets)){const p=ps.get(s.id);if(!p){out.push(s.id);continue;}if(p.rows===s.rows)continue;const ids=new Set(p.rows.map(r=>r.id));for(const r of s.rows)if(!ids.has(r.id))out.push(r.id);}
 for(const key of [...PLANNING_KEYS,'folders']){if(prev[key]===next[key])continue;const ids=new Set(arr(prev[key]).map(x=>x?.id));for(const x of arr(next[key]))if(x?.id&&!ids.has(x.id))out.push(x.id);}// SHELL-01
 for(const s of arr(next.sheets)){const p=ps.get(s.id);if(!p||p.forms===s.forms)continue;const ids=new Set(arr(p.forms).map(f=>f?.id));for(const f of arr(s.forms))if(f?.id&&!ids.has(f.id))out.push(f.id);}// v0.16 Q: a form back on its sheet
 out.push(...addedFileIds(prev,next));// v0.15 files
 return out;
}

const insertAt=(list,index,item)=>{list.splice(Math.max(0,Math.min(Number.isInteger(index)?index:list.length,list.length)),0,item);};
function applyRefs(state,sid,refs={}){
 for(const key of ['reports','dashboards'])for(const {id,index} of arr(refs[key])){const x=arr(state[key]).find(o=>o.id===id);if(x&&Array.isArray(x.sheetIds)&&!x.sheetIds.includes(sid))insertAt(x.sheetIds,index,sid);}
 for(const {dashboardId,index,widget} of arr(refs.widgets)){const d=arr(state.dashboards).find(o=>o.id===dashboardId);if(!d)continue;d.widgets||=[];if(!d.widgets.some(w=>J(w)===J(widget)))insertAt(d.widgets,index,widget);}
}
function restoreItems(state,items){
 const sheets=new Set(arr(state.sheets).map(s=>s.id));
 for(const {key,item,index} of arr(items)){state[key]||=[];if(!Array.isArray(state[key])||state[key].some(x=>x?.id===item.id))continue;const x=structuredClone(item);
  if(Array.isArray(x.sheetIds))x.sheetIds=x.sheetIds.filter(id=>sheets.has(id));if(Array.isArray(x.widgets))x.widgets=x.widgets.filter(w=>!w?.sheetId||sheets.has(w.sheetId));
  insertAt(state[key],index,x);}
}
function placeSheet(state,sheet,workspaceId){
 sheet.workspaceId=workspaceId;
 if(sheet.folderId&&!arr(state.folders).some(f=>f.id===sheet.folderId&&f.workspaceId===workspaceId))sheet.folderId=null;
}

// Puts a trash entry back into `state` (mutated; pass a disposable copy). entry: {kind,payload}.
// opts.workspaceId: where a sheet goes when its workspace no longer exists. opts.cleanRow(sheet,row): optional
// clean-up for rows coming back into a sheet whose columns changed since. Returns {kind,id,sheetId,workspaceId}.
export function restoreItem(state,entry,{workspaceId:target=null,cleanRow=null}={}){
 const p=structuredClone(entry.payload||{});
 if(entry.kind==='workspace'){
  const w=p.workspace;if(arr(state.workspaces).some(x=>x.id===w.id))throw conflict('“'+w.name+'” is already back.');
  insertAt(state.workspaces,p.index,w);state.folders||=[];
  for(const {folder,index} of arr(p.folders))if(!state.folders.some(f=>f.id===folder.id))insertAt(state.folders,index,folder);
  for(const {sheet,index} of arr(p.sheets))if(!state.sheets.some(s=>s.id===sheet.id)){placeSheet(state,sheet,w.id);insertAt(state.sheets,index,sheet);}
  for(const {sheet,refs} of arr(p.sheets))applyRefs(state,sheet.id,refs);
  restoreItems(state,p.items);
  return {kind:'workspace',id:w.id,workspaceId:w.id,sheetId:arr(p.sheets)[0]?.sheet.id||null};
 }
 if(entry.kind==='sheet'){
  const s=p.sheet;if(state.sheets.some(x=>x.id===s.id))throw conflict('“'+s.name+'” is already back.');
  const ws=target||s.workspaceId;if(!arr(state.workspaces).some(w=>w.id===ws))throw conflict('The workspace this sheet was in no longer exists. Choose a workspace to restore it to.',{needsWorkspace:true});
  placeSheet(state,s,ws);insertAt(state.sheets,p.index,s);applyRefs(state,s.id,p.refs);restoreItems(state,p.items);
  return {kind:'sheet',id:s.id,workspaceId:ws,sheetId:s.id};
 }
 if(entry.kind==='file')return restoreFileRef(state,entry);// v0.15 files
 if(entry.kind==='form'){// v0.16 Q: back on its sheet with the same id, so its /f/ link works again
  const sheet=arr(state.sheets).find(s=>s.id===entry.sheetId);if(!sheet)throw conflict('The sheet this form was on no longer exists.',{needsSheet:true});
  const f=p.form;sheet.forms||=[];if(sheet.forms.some(x=>x.id===f.id))throw conflict('“'+f.name+'” is already back.');
  const cols=new Set(arr(sheet.columns).map(c=>c.id));// columns deleted since: their questions go
  f.columnIds=arr(f.columnIds).filter(id=>cols.has(id));f.requiredIds=arr(f.requiredIds).filter(id=>cols.has(id));
  if(Array.isArray(f.items))f.items=f.items.filter(it=>it?.type!=='question'||cols.has(it.columnId));
  if(f.conditions)for(const [k,c] of Object.entries(f.conditions))if(!cols.has(k)||!cols.has(c?.columnId))delete f.conditions[k];
  insertAt(sheet.forms,p.index,f);
  return {kind:'form',id:f.id,workspaceId:sheet.workspaceId,sheetId:sheet.id};
 }
 if(KEY_OF[entry.kind]){// SHELL-01
  const key=KEY_OF[entry.kind],x=p.item;state[key]||=[];if(state[key].some(o=>o?.id===x.id))throw conflict('“'+x.name+'” is already back.');
  if(!arr(state.workspaces).some(w=>w.id===x.workspaceId))throw conflict('The workspace this was in no longer exists.');
  restoreItems(state,[{key,item:x,index:p.index}]);
  return {kind:entry.kind,id:x.id,workspaceId:x.workspaceId,sheetId:null};
 }
 if(entry.kind==='folder'){// SHELL-01: the folder, and its sheets back inside it if they haven't been filed elsewhere
  const f=p.folder;state.folders||=[];if(state.folders.some(o=>o.id===f.id))throw conflict('“'+f.name+'” is already back.');
  if(!arr(state.workspaces).some(w=>w.id===f.workspaceId))throw conflict('The workspace this folder was in no longer exists.');
  insertAt(state.folders,p.index,f);for(const s of arr(state.sheets))if(arr(p.sheetIds).includes(s.id)&&!s.folderId&&s.workspaceId===f.workspaceId)s.folderId=f.id;
  return {kind:'folder',id:f.id,workspaceId:f.workspaceId,sheetId:null};
 }
 if(entry.kind==='row'){
  const sheet=state.sheets.find(s=>s.id===entry.sheetId);if(!sheet)throw conflict('The sheet these rows were in no longer exists.',{needsSheet:true});
  const have=new Set(sheet.rows.map(r=>r.id)),rows=arr(p.rows).filter(r=>!have.has(r.id));
  if(!rows.length||rows[0].id!==entry.itemId)throw conflict('This row is already back.');
  rows[0].parentId=p.parentId&&have.has(p.parentId)?p.parentId:null;
  if(cleanRow)for(const r of rows)cleanRow(sheet,r);
  let at=p.prevId?sheet.rows.findIndex(r=>r.id===p.prevId):-1;
  if(at>=0)at++;else{const n=p.nextId?sheet.rows.findIndex(r=>r.id===p.nextId):-1;at=n>=0?n:Math.min(p.index??sheet.rows.length,sheet.rows.length);}
  sheet.rows.splice(at,0,...rows);
  const ids=new Set(rows.map(r=>r.id));
  for(const {id,from,to} of arr(p.reparented)){const r=sheet.rows.find(x=>x.id===id);if(r&&(r.parentId??null)===(to??null)&&ids.has(from))r.parentId=from;}
  return {kind:'row',id:rows[0].id,workspaceId:sheet.workspaceId,sheetId:sheet.id};
 }
 throw Object.assign(Error('Unknown trash item.'),{status:400});
}

// The client's "Delete workspace" (the server moves what it removes to Trash). Mutates `state`.
export function removeWorkspace(state,workspaceId){
 if(arr(state.workspaces).length<=1)throw Error('You can’t delete the only workspace.');
 const sheets=new Set(arr(state.sheets).filter(s=>s.workspaceId===workspaceId).map(s=>s.id));
 state.workspaces=state.workspaces.filter(w=>w.id!==workspaceId);
 state.folders=arr(state.folders).filter(f=>f.workspaceId!==workspaceId);
 state.sheets=state.sheets.filter(s=>!sheets.has(s.id));
 for(const key of PLANNING_KEYS)if(Array.isArray(state[key]))state[key]=state[key].filter(x=>x.workspaceId!==workspaceId);
 for(const key of ['reports','dashboards'])for(const x of arr(state[key])){if(Array.isArray(x.sheetIds))x.sheetIds=x.sheetIds.filter(id=>!sheets.has(id));if(Array.isArray(x.widgets))x.widgets=x.widgets.filter(w=>!sheets.has(w?.sheetId));}
 return {sheets:sheets.size};
}

// ---- Trash page helpers (browser)
export const KIND_LABEL={sheet:'Sheet',workspace:'Workspace',row:'Row',file:'File'/* v0.15 files */,form:'Form'/* v0.16 Q */,dashboard:'Dashboard',report:'Report',folder:'Folder',portfolio:'Portfolio',scenario:'Scenario',datatable:'DataTable',view:'Dynamic View'/* SHELL-01 */};
export function filterTrash(items,{q='',kind:k=''}={}){const n=String(q||'').trim().toLowerCase();return items.filter(x=>(!k||x.kind===k)&&(!n||[x.name,x.location,x.deletedBy,KIND_LABEL[x.kind]].some(v=>String(v||'').toLowerCase().includes(n))));}
export function daysLeft(expiresAt,now=Date.now()){return Math.max(0,Math.ceil((Date.parse(expiresAt)-now)/86_400_000));}
export function describeCount(x){const c=x.count||{};if(x.kind==='workspace')return `${c.sheets??0} sheet${c.sheets===1?'':'s'} · ${(c.rows??0).toLocaleString()} rows`;if(x.kind==='sheet')return `${(c.rows??0).toLocaleString()} row${c.rows===1?'':'s'}`;if(x.kind==='row'&&c.rows>1)return `with ${c.rows-1} sub-row${c.rows===2?'':'s'}`;if(x.kind==='folder'&&c.sheets)return `${c.sheets} sheet${c.sheets===1?'':'s'} were inside`;if(x.kind==='form'&&c.responses!=null)return `${c.responses.toLocaleString()} response${c.responses===1?'':'s'}`;/* v0.16 Q */return '';}
