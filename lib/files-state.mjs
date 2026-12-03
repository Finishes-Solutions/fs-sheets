// v0.15 files: pure helpers about files referenced from the workspace state. Shared by the server
// (lib/files-http.mjs, lib/trash-state.mjs) and the browser (public/files.mjs), so whitelisted in server.mjs.
//
// Where files are referenced from the state:
//  - row attachments  r.attachments[] = {id, name, type, size, fileId, columnId?, by?, at?}
//    (old ones: {id, name, type, data:'data:…'}; moved to storage by the startup migration)
//  - Files cells (column type `image`, shown as "Files"): arrays of attachment ids of the same row
//  - proof versions   r.proofs[].versions[].file = {name, type, size, fileId} (old: {name, type, data})
// Attachments made by uploading get id === fileId.
export const FILE_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isFileId=v=>typeof v==='string'&&FILE_ID.test(v);
const arr=v=>Array.isArray(v)?v:[];
export const isLegacyBlob=f=>!!f&&typeof f.data==='string'&&f.data.startsWith('data:');
export const isStoredFile=f=>!!f&&isFileId(f.fileId);

// Server validation of one row attachment (replaces the v0.14 "must be a data: URL" check).
export function validAttachment(a){
 if(!a||typeof a!=='object'||Array.isArray(a)||typeof a.name!=='string'||a.name.length>500)return false;
 if(a.id!=null&&(typeof a.id!=='string'||a.id.length>100))return false;
 if(isLegacyBlob(a))return true;
 return isStoredFile(a)&&(a.type==null||typeof a.type==='string'&&a.type.length<=200)&&(a.size==null||Number.isFinite(a.size)&&a.size>=0)&&(a.columnId==null||typeof a.columnId==='string');
}
// A proof version's file: an old data URL (≤ ~2 MB) or a stored file.
export const validProofFile=f=>!!f&&typeof f.name==='string'&&!!f.name&&typeof f.type==='string'&&(isLegacyBlob(f)?f.data.length<=2900000&&/^data:[^,]*;base64,/.test(f.data):isStoredFile(f));

export const fileUrl=(id,{download=false}={})=>`/api/files/${encodeURIComponent(id)}${download?'?download=1':''}`;
export const thumbUrl=id=>`/api/files/${encodeURIComponent(id)}/thumb`;
export function formatSize(bytes){const b=Number(bytes)||0;if(b<1024)return b+' B';if(b<1024*1024)return Math.max(1,Math.round(b/1024)).toLocaleString('en-US')+' KB';if(b<1024**3)return (b/1024/1024).toFixed(1)+' MB';return (b/1024**3).toFixed(2)+' GB';}
// Bytes a data: URL holds (for old attachments).
export const blobBytes=data=>{const s=String(data||''),i=s.indexOf(',');if(i<0)return 0;return /;base64$/i.test(s.slice(0,i))?Math.floor((s.length-i-1)*3/4)-(s.endsWith('==')?2:s.endsWith('=')?1:0):decodeURIComponent(s.slice(i+1)).length;};

// Per-column "allowed types" (accept list like "image/*,.pdf,application/zip"); empty = anything.
export function acceptMatches(accept,{name='',mime=''}){
 const tokens=String(accept||'').split(',').map(t=>t.trim().toLowerCase()).filter(Boolean);if(!tokens.length)return true;
 const n=String(name).toLowerCase(),m=String(mime).toLowerCase();
 return tokens.some(t=>t.startsWith('.')?n.endsWith(t):t.endsWith('/*')?m.startsWith(t.slice(0,-1)):m===t);
}
export const FILE_KIND_PRESETS=[['','Any file'],['image/*','Images'],['image/*,video/*','Photos and videos'],['application/pdf,.pdf','PDF'],['.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md','Documents'],['.dwg,.dxf,.rvt,.pdf','Drawings']];

// Every stored file id the state references (attachments and proof versions, any sheet).
export function referencedFileIds(state){
 const out=new Set();
 for(const s of arr(state?.sheets))for(const r of arr(s.rows)){for(const a of arr(r.attachments))if(isStoredFile(a))out.add(a.fileId);for(const p of arr(r.proofs))for(const v of arr(p.versions))if(isStoredFile(v.file))out.add(v.file.fileId);}
 return out;
}
// fileId -> Set(sheetId) of the sheets referencing it (read permission follows the sheets a file is on).
export function fileSheets(state){
 const out=new Map(),add=(id,sid)=>{let s=out.get(id);if(!s)out.set(id,s=new Set());s.add(sid);};
 for(const s of arr(state?.sheets))for(const r of arr(s.rows)){for(const a of arr(r.attachments))if(isStoredFile(a))add(a.fileId,s.id);for(const p of arr(r.proofs))for(const v of arr(p.versions))if(isStoredFile(v.file))add(v.file.fileId,s.id);}
 return out;
}
// Where a stored file sits: [{sheet,row,attachment,index}].
export function findFileRefs(state,fileId){
 const out=[];for(const s of arr(state?.sheets))s.rows.forEach(r=>arr(r.attachments).forEach((a,index)=>{if(a.fileId===fileId)out.push({sheet:s,row:r,attachment:a,index});}));return out;
}
// Removes a stored file from a (disposable copy of the) state: attachments and the Files cells pointing at them.
export function removeFileRefs(state,fileId){
 let n=0;for(const s of arr(state?.sheets)){const cols=arr(s.columns).filter(c=>c.type==='image');
  for(const r of arr(s.rows)){const gone=arr(r.attachments).filter(a=>a.fileId===fileId).map(a=>a.id);if(!gone.length)continue;n+=gone.length;r.attachments=r.attachments.filter(a=>a.fileId!==fileId);for(const c of cols)if(Array.isArray(r.cells?.[c.id]))r.cells[c.id]=r.cells[c.id].filter(x=>!gone.includes(x));}}
 return n;
}

// Old data: URLs still inside the state: [{key, sheetId, rowId, kind:'attachment'|'proof', name, type, data, ref}]
// `ref` finds the object again in a copy of the state: {sheetId,rowId,attachmentId} or {…,proofId,versionId}.
export function legacyBlobs(state){
 const out=[];
 for(const s of arr(state?.sheets))for(const r of arr(s.rows)){
  for(const a of arr(r.attachments))if(isLegacyBlob(a))out.push({key:`att:${s.id}:${r.id}:${a.id}`,sheetId:s.id,rowId:r.id,kind:'attachment',name:a.name,type:a.type,data:a.data,ref:{attachmentId:a.id}});
  for(const p of arr(r.proofs))for(const v of arr(p.versions))if(isLegacyBlob(v.file))out.push({key:`proof:${s.id}:${r.id}:${p.id}:${v.id}`,sheetId:s.id,rowId:r.id,kind:'proof',name:v.file.name,type:v.file.type,data:v.file.data,ref:{proofId:p.id,versionId:v.id}});
 }
 return out;
}
// Puts stored-file references in place of old data: URLs. moved: Map key -> {id, mime, size}.
export function applyMoved(state,blobs,moved){
 let n=0;const sheets=new Map(arr(state.sheets).map(s=>[s.id,s]));
 for(const b of blobs){const f=moved.get(b.key);if(!f)continue;const r=sheets.get(b.sheetId)?.rows.find(x=>x.id===b.rowId);if(!r)continue;
  if(b.kind==='attachment'){const i=arr(r.attachments).findIndex(a=>a.id===b.ref.attachmentId&&isLegacyBlob(a));if(i<0)continue;const {data,...rest}=r.attachments[i];r.attachments[i]={...rest,type:rest.type||f.mime,size:f.size,fileId:f.id};n++;}
  else{const v=arr(r.proofs).find(p=>p.id===b.ref.proofId)?.versions.find(x=>x.id===b.ref.versionId);if(!v||!isLegacyBlob(v.file))continue;const {data,...rest}=v.file;v.file={...rest,type:rest.type||f.mime,size:f.size,fileId:f.id};n++;}}
 return n;
}
export function decodeDataUrl(data){const s=String(data||''),i=s.indexOf(',');if(!s.startsWith('data:')||i<0)return Buffer.alloc(0);return /;base64$/i.test(s.slice(0,i))?Buffer.from(s.slice(i+1),'base64'):Buffer.from(decodeURIComponent(s.slice(i+1)),'utf8');}

// ---- Trash (lib/trash-state.mjs): a stored file taken off a row that is still there ----
const primary=s=>arr(s?.columns).find(c=>c.primary)||arr(s?.columns)[0];
const rowTitle=(s,r,i)=>{const p=primary(s),v=p?r?.cells?.[p.id]:'';const t=v==null||typeof v==='object'?'':String(v).replace(/\s+/g,' ').trim();return t.slice(0,120)||'Row '+(i+1);};
export function planFileTrash(prev,next){
 const out=[];if(!prev||!next||prev===next)return out;
 const ps=new Map(arr(prev.sheets).map(s=>[s.id,s]));
 for(const ns of arr(next.sheets)){const p=ps.get(ns.id);if(!p||p.rows===ns.rows)continue;const prevRows=new Map(p.rows.map((r,i)=>[r.id,[r,i]]));
  ns.rows.forEach((r,ri)=>{const hit=prevRows.get(r.id);if(!hit)return;const [o]=hit;if(o===r||o.attachments===r.attachments)return;
   const keep=new Set(arr(r.attachments).filter(isStoredFile).map(a=>a.fileId));
   arr(o.attachments).forEach((a,index)=>{if(!isStoredFile(a)||keep.has(a.fileId))return;
    const cells=arr(p.columns).filter(c=>c.type==='image'&&Array.isArray(o.cells?.[c.id])&&o.cells[c.id].includes(a.id)).map(c=>({columnId:c.id,index:o.cells[c.id].indexOf(a.id)}));
    const title=rowTitle(ns,r,ri);
    out.push({kind:'file',itemId:a.fileId,name:a.name||'File',workspaceId:ns.workspaceId??null,sheetId:ns.id,payload:{fileId:a.fileId,rowId:r.id,attachment:a,index,cells,rowName:title,sheetName:ns.name,location:`${title} · ${ns.name}`}});});});}
 if(!out.length)return out;
 const still=referencedFileIds(next);return out.filter(e=>!still.has(e.itemId));
}
// Stored files a save puts (back) on rows: their trash entries go and they are no longer deleted.
export function addedFileIds(prev,next){
 const out=[];if(!prev||!next||prev===next)return out;
 const ps=new Map(arr(prev.sheets).map(s=>[s.id,s]));
 for(const ns of arr(next.sheets)){const p=ps.get(ns.id);if(p&&p.rows===ns.rows)continue;const prevRows=new Map(arr(p?.rows).map(r=>[r.id,r]));
  for(const r of ns.rows){const o=prevRows.get(r.id);if(o&&(o===r||o.attachments===r.attachments))continue;const had=new Set(arr(o?.attachments).map(a=>a.fileId).filter(Boolean));for(const a of arr(r.attachments))if(isStoredFile(a)&&!had.has(a.fileId))out.push(a.fileId);}}
 return out;
}
// Puts a trashed file back on its row (mutates a disposable copy). Throws {status:409} when it can't.
export function restoreFileRef(state,entry){
 const p=entry.payload||{},s=arr(state.sheets).find(x=>x.id===entry.sheetId);
 const conflict=(m,extra={})=>Object.assign(Error(m),{status:409},extra);
 if(!s)throw conflict('The sheet this file was on no longer exists.',{needsSheet:true});
 const r=s.rows.find(x=>x.id===p.rowId);if(!r)throw conflict('The row this file was on no longer exists. Restore the row first.',{needsRow:true});
 r.attachments||=[];if(r.attachments.some(a=>a.fileId===p.fileId))throw conflict('This file is already back.');
 const a=structuredClone(p.attachment);r.attachments.splice(Math.max(0,Math.min(Number.isInteger(p.index)?p.index:r.attachments.length,r.attachments.length)),0,a);
 for(const {columnId,index} of arr(p.cells)){const c=s.columns.find(x=>x.id===columnId&&x.type==='image');if(!c)continue;const cur=Array.isArray(r.cells[c.id])?r.cells[c.id]:[];if(!cur.includes(a.id)){const next=[...cur];next.splice(Math.max(0,Math.min(index,next.length)),0,a.id);r.cells[c.id]=next;}}
 return {kind:'file',id:p.fileId,sheetId:s.id,workspaceId:s.workspaceId};
}
