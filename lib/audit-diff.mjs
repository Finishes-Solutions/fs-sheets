// Audit diff (v0.13 Part B): turns "previous state → next state" into audit entries.
// Pure and cheap: unchanged objects are skipped by identity (saved states share untouched sheets
// and rows), optional `sheetSame(prev,next)` lets the caller skip sheets whose serialized JSON is
// identical, and row JSON is cached per row object (rowJSON from state-patch).
//
// Entry shape: {action, entityType, entityId, workspaceId, sheetId, rowId, columnId, summary,
// before, after, details}. Values in before/after are display text, clipped and stripped of blobs.
import {rowJSON} from './state-patch.mjs';

export const CLIP=2000;
const jCache=new WeakMap();
const J=v=>{if(v===undefined)return undefined;if(v&&typeof v==='object'){let s=jCache.get(v);if(s===undefined){s=JSON.stringify(v);jCache.set(v,s);}return s;}return JSON.stringify(v);};
const empty=v=>v===undefined||v===null||v==='';
const DATA_URL=/^data:[^,]{0,100},/;
// Never keep file contents: data URLs and very long base64-looking strings become a size marker.
export const stripBlob=v=>typeof v==='string'&&(DATA_URL.test(v)&&v.length>120||v.length>4096&&/^[A-Za-z0-9+/=]+$/.test(v.slice(0,4096)))?`[file data, ${blobBytes(v)} bytes]`:v;
const blobBytes=s=>{const i=s.indexOf(',');return Math.round((s.length-(i>=0&&i<120?i+1:0))*3/4);};
export function sanitize(v,depth=0){
 if(typeof v==='string')return stripBlob(v);
 if(!v||typeof v!=='object'||depth>8)return v;
 if(Array.isArray(v))return v.map(x=>sanitize(x,depth+1));
 const out={};for(const [k,x] of Object.entries(v))out[k]=k==='data'&&typeof x==='string'&&x.length>120?`[file data, ${blobBytes(x)} bytes]`:sanitize(x,depth+1);return out;
}
export const clip=(s,n=CLIP)=>s==null?null:(s=String(s)).length>n?s.slice(0,n-1)+'…':s;
// Display text for a stored value (cells hold strings, numbers, booleans, arrays and objects).
export function text(v){if(v===undefined||v===null)return '';if(typeof v==='string')return clip(stripBlob(v));if(typeof v==='number'||typeof v==='boolean')return String(v);
 if(Array.isArray(v)&&v.every(x=>typeof x!=='object'||x===null))return clip(v.join(', '));
 if(v&&typeof v==='object'&&typeof v.name==='string'&&Object.keys(v).length<=4&&!v.data)return clip(v.name+(v.email?' <'+v.email+'>':''));
 return clip(JSON.stringify(sanitize(v)));}

// Top-level collections audited item by item (others are compared as a whole, see below).
export const COLLECTIONS={workspaces:'workspace',folders:'folder',reports:'report',dashboards:'dashboard',people:'person',requests:'request',scenarios:'scenario',dataTables:'datatable',dynamicViews:'view',portfolios:'portfolio',feedback:'feedback'};
// Derived or log-like data: never audited (the audit log is its own record).
const IGNORE_TOP=new Set(['sheets','activity','inbox','schemaVersion']);
// Bookkeeping the server maintains itself (timestamps, item numbers, per-row history) is not audited.
const IGNORE_ROW=new Set(['id','cells','comments','attachments','parentId','cellHistory','updatedAt','updatedBy','createdAt','createdBy','itemNumber','lockedBy','lockedAt']);
const IGNORE_SHEET=new Set(['id','rows','columns','forms','automations','name','workspaceId','folderId','updatedAt','nextItemNumber']);
const BULK_MOVE=50;
// More cell edits than this in one save on one sheet (a paste, fill-down, find & replace) become one
// cell.bulk_update entry; every cell's before/after is kept in its details.
export const BULK_CELLS=10;

const label=o=>o&&(o.name??o.title??o.label??o.id)||'';
function changedFields(a,b,ignore){const out=[];for(const k of new Set([...Object.keys(a||{}),...Object.keys(b||{})])){if(ignore?.has(k))continue;if(J(a?.[k])!==J(b?.[k]))out.push(k);}return out;}
const pick=(o,keys)=>{const out={};for(const k of keys)if(o&&o[k]!==undefined)out[k]=sanitize(o[k]);return out;};
const fieldText=(o,keys)=>clip(keys.map(k=>k+': '+text(o?.[k])).join('; '));
const byId=list=>{const m=new Map();for(const x of list||[])if(x&&typeof x.id==='string')m.set(x.id,x);return m;};

// Created / updated / renamed / deleted entries for a list of objects with ids.
function listDiff(out,type,a,b,ctx,{nameKey='name',summaryOf,createVerb='create',idKey=null,ctxOf=null}={}){
 if(a===b||J(a)===J(b))return;
 const am=byId(a),bm=byId(b),start=out.length;
 for(const [id,o] of am)if(!bm.has(id))out.push({...ctx,action:type+'.delete',entityType:type,entityId:id,summary:(summaryOf?.(o,'delete'))||`Deleted ${type} “${clip(label(o),120)}”`,before:text(label(o)),after:null,details:{item:sanitize(o)}});
 for(const [id,o] of bm){const p=am.get(id);
  if(!p){out.push({...ctx,action:type+'.'+createVerb,entityType:type,entityId:id,summary:(summaryOf?.(o,'create'))||`Created ${type} “${clip(label(o),120)}”`,before:null,after:text(label(o)),details:{item:sanitize(o)}});continue;}
  if(p===o||J(p)===J(o))continue;
  const fields=changedFields(p,o);
  if(fields.includes(nameKey)){out.push({...ctx,action:type+'.rename',entityType:type,entityId:id,summary:`Renamed ${type} “${clip(text(p[nameKey]),120)}” to “${clip(text(o[nameKey]),120)}”`,before:text(p[nameKey]),after:text(o[nameKey]),details:null});fields.splice(fields.indexOf(nameKey),1);}
  if(fields.length)out.push({...ctx,action:type+'.update',entityType:type,entityId:id,summary:(summaryOf?.(o,'update',fields))||`Updated ${type} “${clip(label(o),120)}” (${fields.join(', ')})`,before:fieldText(p,fields),after:fieldText(o,fields),details:{fields,before:pick(p,fields),after:pick(o,fields)}});
 }
 for(let i=start;i<out.length;i++){const e=out[i];if(idKey)e[idKey]=e.entityId;if(ctxOf)Object.assign(e,ctxOf(bm.get(e.entityId)||am.get(e.entityId)));}
}

// Longest increasing subsequence of positions: rows outside it are the ones that moved.
function movedRows(prevIds,nextIds){
 const pos=new Map(prevIds.map((id,i)=>[id,i]));const seq=nextIds.filter(id=>pos.has(id));const vals=seq.map(id=>pos.get(id));
 const tails=[],tailIdx=[],parent=new Array(vals.length).fill(-1);
 for(let i=0;i<vals.length;i++){let lo=0,hi=tails.length;while(lo<hi){const m=(lo+hi)>>1;if(tails[m]<vals[i])lo=m+1;else hi=m;}tails[lo]=vals[i];tailIdx[lo]=i;parent[i]=lo>0?tailIdx[lo-1]:-1;}
 const keep=new Set();let k=tailIdx[tails.length-1];while(k!==undefined&&k>=0){keep.add(seq[k]);k=parent[k];}
 return seq.filter(id=>!keep.has(id));
}

export const primaryColumn=sheet=>sheet.columns.find(c=>c.primary)||sheet.columns[0];
export function rowLabel(sheet,row,index){const p=primaryColumn(sheet);const v=p&&row?.cells?text(row.cells[p.id]):'';return clip(v.replace(/\s+/g,' ').trim(),80)||(index!=null&&index>=0?'Row '+(index+1):'Row');}
const cellsByName=(sheet,row)=>{const names=new Map(sheet.columns.map(c=>[c.id,c.name]));const out={};for(const [k,v] of Object.entries(row.cells||{}))if(!empty(v))out[names.get(k)||k]=clip(text(v),500);return out;};
const fileInfo=a=>({id:a.id,name:a.name??null,type:a.type??null,size:a.size??(typeof a.data==='string'?blobBytes(a.data):null)});

function rowsDiff(out,ps,ns,ctx){
 if(ps.rows===ns.rows)return;
 const pm=new Map(),nm=new Map();ps.rows.forEach((r,i)=>pm.set(r.id,i));ns.rows.forEach((r,i)=>nm.set(r.id,i));
 const colName=new Map(ns.columns.map(c=>[c.id,c.name]));for(const c of ps.columns)if(!colName.has(c.id))colName.set(c.id,c.name);
 const cells=[];
 ps.rows.forEach((r,i)=>{if(nm.has(r.id))return;const l=rowLabel(ps,r,i);out.push({...ctx,action:'row.delete',entityType:'row',entityId:r.id,rowId:r.id,summary:`Deleted row “${l}”`,before:l,after:null,details:{row:l,index:i,parentId:r.parentId??null,cells:cellsByName(ps,r),comments:(r.comments||[]).length,attachments:(r.attachments||[]).map(fileInfo)}});});
 ns.rows.forEach((r,i)=>{const pi=pm.get(r.id);
  if(pi===undefined){const l=rowLabel(ns,r,i);out.push({...ctx,action:'row.add',entityType:'row',entityId:r.id,rowId:r.id,summary:`Added row “${l}”`,before:null,after:l,details:{row:l,index:i,parentId:r.parentId??null,cells:cellsByName(ns,r)}});
   for(const a of r.attachments||[])out.push({...ctx,action:'attachment.add',entityType:'attachment',entityId:a.id,rowId:r.id,summary:`Attached “${clip(a.name||'file',120)}” to row “${l}”`,before:null,after:clip(a.name||'file',300),details:{row:l,file:fileInfo(a)}});
   for(const c of r.comments||[])out.push({...ctx,action:'comment.add',entityType:'comment',entityId:c.id,rowId:r.id,summary:`Commented on row “${l}”`,before:null,after:text(c.text),details:{row:l,by:c.by??null}});
   return;}
  const p=ps.rows[pi];if(p===r||rowJSON(p)===rowJSON(r))return;
  const l=rowLabel(ns,r,i),pl=rowLabel(ps,p,pi);
  const keys=new Set([...Object.keys(p.cells||{}),...Object.keys(r.cells||{})]);
  for(const k of keys){const a=p.cells?.[k],b=r.cells?.[k];if(a===b||empty(a)&&empty(b)||J(a)===J(b))continue;const col=colName.get(k)||'Deleted column',bt=text(a),at=text(b);
   cells.push({...ctx,action:'cell.update',entityType:'cell',entityId:r.id+':'+k,rowId:r.id,columnId:k,summary:`${pl} · ${col}: ${clip(bt||'(empty)',80)} → ${clip(at||'(empty)',80)}`,before:bt,after:at,details:{row:pl,column:col}});}
  if((p.parentId??null)!==(r.parentId??null)){const parent=id=>{const j=nm.get(id);return j===undefined?null:rowLabel(ns,ns.rows[j],j);};out.push({...ctx,action:'row.move',entityType:'row',entityId:r.id,rowId:r.id,summary:r.parentId?`Moved row “${l}” under “${parent(r.parentId)||'a row'}”`:`Moved row “${l}” to the top level`,before:p.parentId?parent(p.parentId)||p.parentId:'(top level)',after:r.parentId?parent(r.parentId)||r.parentId:'(top level)',details:{row:l,fromParent:p.parentId??null,toParent:r.parentId??null}});}
  if(p.comments!==r.comments)listChildren(out,ctx,r,l,'comment',p.comments,r.comments,c=>text(c.text),c=>({by:c.by??null}));
  if(p.attachments!==r.attachments)listChildren(out,ctx,r,l,'attachment',p.attachments,r.attachments,a=>clip(a.name||'file',300),a=>({file:fileInfo(a)}));
  const fields=changedFields(p,r,IGNORE_ROW);
  if(fields.includes('locked')&&!!p.locked!==!!r.locked){fields.splice(fields.indexOf('locked'),1);out.push({...ctx,action:r.locked?'row.lock':'row.unlock',entityType:'row',entityId:r.id,rowId:r.id,summary:(r.locked?'Locked':'Unlocked')+` row “${l}”`,before:p.locked?'locked':'unlocked',after:r.locked?'locked':'unlocked',details:{row:l}});}
  if(fields.length)out.push({...ctx,action:'row.update',entityType:'row',entityId:r.id,rowId:r.id,summary:`Updated row “${l}” (${fields.join(', ')})`,before:fieldText(p,fields),after:fieldText(r,fields),details:{row:l,fields,before:pick(p,fields),after:pick(r,fields)}});
 });
 if(cells.length>BULK_CELLS){const rows=new Set(cells.map(e=>e.rowId)),cols=[...new Set(cells.map(e=>e.details.column))];
  const line=(e,v)=>`${e.details.row} · ${e.details.column}: ${clip(v||'(empty)',80)}`;
  out.push({...ctx,action:'cell.bulk_update',entityType:'sheet',entityId:ns.id,summary:`Changed ${cells.length.toLocaleString('en-US')} cells in ${rows.size.toLocaleString('en-US')} row${rows.size===1?'':'s'} (${clip(cols.join(', '),200)})`,before:clip(cells.map(e=>line(e,e.before)).join('\n')),after:clip(cells.map(e=>line(e,e.after)).join('\n')),details:{count:cells.length,rows:rows.size,columns:cols,changes:cells.map(e=>({rowId:e.rowId,row:e.details.row,columnId:e.columnId,column:e.details.column,before:clip(e.before,500),after:clip(e.after,500)}))}});}
 else out.push(...cells);
 // Order: only rows that kept existing are compared; a large reorder (sort) is one entry.
 const prevIds=ps.rows.filter(r=>nm.has(r.id)).map(r=>r.id),nextIds=ns.rows.filter(r=>pm.has(r.id)).map(r=>r.id);
 let same=prevIds.length===nextIds.length;for(let i=0;same&&i<prevIds.length;i++)if(prevIds[i]!==nextIds[i])same=false;
 if(!same){const moved=movedRows(prevIds,nextIds);
  if(moved.length>BULK_MOVE)out.push({...ctx,action:'row.move',entityType:'sheet',entityId:ns.id,summary:`Reordered ${moved.length} rows`,before:null,after:null,details:{count:moved.length,rowIds:moved.slice(0,500)}});
  else for(const id of moved){const i=nm.get(id),r=ns.rows[i],l=rowLabel(ns,r,i);out.push({...ctx,action:'row.move',entityType:'row',entityId:id,rowId:id,summary:`Moved row “${l}” from position ${pm.get(id)+1} to ${i+1}`,before:String(pm.get(id)+1),after:String(i+1),details:{row:l,from:pm.get(id),to:i}});}}
}
function listChildren(out,ctx,row,l,type,a,b,value,extra){
 const am=byId(a),bm=byId(b);
 for(const [id,o] of bm){const p=am.get(id);if(!p)out.push({...ctx,action:type+'.add',entityType:type,entityId:id,rowId:row.id,summary:type==='comment'?`Commented on row “${l}”`:`Attached “${clip(o.name||'file',120)}” to row “${l}”`,before:null,after:value(o),details:{row:l,...extra(o)}});
  else if(J(p)!==J(o))out.push({...ctx,action:type+'.update',entityType:type,entityId:id,rowId:row.id,summary:`Edited ${type} on row “${l}”`,before:value(p),after:value(o),details:{row:l,...extra(o)}});}
 for(const [id,o] of am)if(!bm.has(id))out.push({...ctx,action:type+'.delete',entityType:type,entityId:id,rowId:row.id,summary:`Deleted ${type} on row “${l}”`,before:value(o),after:null,details:{row:l,...extra(o)}});
}

function sheetDiff(out,ps,ns,top){
 const ctx={workspaceId:ns.workspaceId??null,sheetId:ns.id};
 if(ps.name!==ns.name)out.push({...ctx,action:'sheet.rename',entityType:'sheet',entityId:ns.id,summary:`Renamed sheet “${clip(ps.name,120)}” to “${clip(ns.name,120)}”`,before:text(ps.name),after:text(ns.name),details:null});
 if(ps.workspaceId!==ns.workspaceId||(ps.folderId??null)!==(ns.folderId??null)){const where=s=>(top.workspaces.get(s.workspaceId)?.name||s.workspaceId)+(s.folderId?' / '+(top.folders.get(s.folderId)?.name||s.folderId):'');out.push({...ctx,action:'sheet.move',entityType:'sheet',entityId:ns.id,summary:`Moved sheet “${clip(ns.name,120)}” to ${where(ns)}`,before:where(ps),after:where(ns),details:{from:{workspaceId:ps.workspaceId,folderId:ps.folderId??null},to:{workspaceId:ns.workspaceId,folderId:ns.folderId??null}}});}
 if(ps.columns!==ns.columns&&J(ps.columns)!==J(ns.columns)){
  listDiff(out,'column',ps.columns,ns.columns,ctx,{createVerb:'add',idKey:'columnId',summaryOf:(c,kind,fields)=>kind==='create'?`Added column “${clip(c.name,120)}” (${c.type})`:kind==='delete'?`Deleted column “${clip(c.name,120)}”`:`Changed column “${clip(c.name,120)}” (${fields.join(', ')})`});
  const pi=ps.columns.map(c=>c.id).filter(id=>ns.columns.some(c=>c.id===id)),ni=ns.columns.map(c=>c.id).filter(id=>ps.columns.some(c=>c.id===id));
  if(J(pi)!==J(ni)){const names=cs=>cs.map(c=>c.name).join(', ');out.push({...ctx,action:'column.move',entityType:'sheet',entityId:ns.id,summary:`Reordered columns in “${clip(ns.name,120)}”`,before:clip(names(ps.columns)),after:clip(names(ns.columns)),details:{before:pi,after:ni}});}
 }
 listDiff(out,'form',ps.forms,ns.forms,ctx);
 listDiff(out,'automation',ps.automations,ns.automations,ctx);
 const fields=changedFields(ps,ns,IGNORE_SHEET);
 if(fields.length)out.push({...ctx,action:'sheet.update',entityType:'sheet',entityId:ns.id,summary:`Updated sheet “${clip(ns.name,120)}” (${fields.join(', ')})`,before:fieldText(ps,fields),after:fieldText(ns,fields),details:{fields,before:pick(ps,fields),after:pick(ns,fields)}});
 rowsDiff(out,ps,ns,ctx);
}

// Returns audit entries describing prev → next. `sheetSame(prevSheet,nextSheet)` may short-circuit
// sheets known to be identical (e.g. same serialized JSON); identity is always checked first.
export function auditDiff(prev,next,{sheetSame=null}={}){
 const out=[];if(!prev||!next||prev===next)return out;
 const top={workspaces:byId(next.workspaces),folders:byId(next.folders)};
 const listish=v=>v===undefined||Array.isArray(v),obj=v=>v&&typeof v==='object'&&!Array.isArray(v);
 for(const [key,type] of Object.entries(COLLECTIONS))if(listish(prev[key])&&listish(next[key]))listDiff(out,type,prev[key]||[],next[key]||[],{workspaceId:null,sheetId:null},{ctxOf:o=>({workspaceId:o?(type==='workspace'?o.id:o.workspaceId??null):null})});
 for(const key of new Set([...Object.keys(prev),...Object.keys(next)])){if(IGNORE_TOP.has(key)||COLLECTIONS[key]&&listish(prev[key])&&listish(next[key]))continue;
  const a=prev[key],b=next[key];if(a===b||J(a)===J(b))continue;
  const fields=obj(a)&&obj(b)?changedFields(a,b):null;
  out.push({workspaceId:null,sheetId:null,action:key+'.update',entityType:key,entityId:null,summary:fields?`Updated ${key} (${clip(fields.join(', '),300)})`:`Updated ${key}`,before:fields?fieldText(a,fields):text(a),after:fields?fieldText(b,fields):text(b),details:fields?{fields,before:pick(a,fields),after:pick(b,fields)}:null});}
 const pm=new Map(prev.sheets.map(s=>[s.id,s]));const nIds=new Set(next.sheets.map(s=>s.id));
 for(const s of prev.sheets)if(!nIds.has(s.id))out.push({workspaceId:s.workspaceId??null,sheetId:s.id,action:'sheet.delete',entityType:'sheet',entityId:s.id,summary:`Deleted sheet “${clip(s.name,120)}” (${s.rows.length} rows)`,before:text(s.name),after:null,details:{rows:s.rows.length,columns:s.columns.map(c=>c.name)}});
 for(const s of next.sheets){const p=pm.get(s.id);
  if(!p){out.push({workspaceId:s.workspaceId??null,sheetId:s.id,action:'sheet.create',entityType:'sheet',entityId:s.id,summary:`Created sheet “${clip(s.name,120)}” (${s.rows.length} rows, ${s.columns.length} columns)`,before:null,after:text(s.name),details:{rows:s.rows.length,columns:s.columns.map(c=>c.name),forms:(s.forms||[]).length,automations:(s.automations||[]).length,source:s.source?.type||s.source?.kind||(s.source?'import':null)}});continue;}
  if(p===s||sheetSame?.(p,s))continue;
  sheetDiff(out,p,s,top);}
 const pOrder=prev.sheets.map(s=>s.id).filter(id=>nIds.has(id)),nOrder=next.sheets.map(s=>s.id).filter(id=>pm.has(id));
 if(J(pOrder)!==J(nOrder))out.push({workspaceId:null,sheetId:null,action:'sheet.reorder',entityType:'sheet',entityId:null,summary:'Reordered sheets',before:null,after:null,details:{before:pOrder,after:nOrder}});
 return out;
}
