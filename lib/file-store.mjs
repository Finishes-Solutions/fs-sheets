// v0.15 files: file metadata (table `files`) + bytes (lib/storage). The shared async API of docs/V015-CONTRACT.md:
//
//  put({name, mime?, sheetId?, rowId?, columnId?, by}, readable) -> {id, name, mime, size, sha256, createdAt}
//  stat(id) -> {id, name, mime, size, sha256, createdBy, createdAt, sheetId, rowId, columnId, deletedAt, ...} | null
//  openRead(id, {start?, end?}) -> Readable            (throws StoredFileMissingError)
//  thumb(id) -> Readable | null;  setThumb(id, readable)
//  remove(id, {by}) (soft);  restore(id);  purge(id)
//  list({sheetId?, rowId?, columnId?}) -> stat[]
//  cachePreview(id, key, buffer);  cachedPreview(id, key) -> Buffer | null
//
// Bytes are streamed (never buffered whole): put() pipes through a pass-through that hashes (sha256),
// counts, keeps the first bytes for type sniffing (lib/file-sniff.mjs; the claimed type is ignored) and
// stops at maxBytes. Objects are id-addressed: files/<2 hex>/<id>, thumbs/<id>, previews/<id>/<hash>.
//
// v0.15 J: Postgres (the files and uploads tables are created by migrations/010_files.sql). Soft delete and
// restore take an optional transaction, so save() marks files deleted/restored inside the state transaction.
//
// Module-level functions (put, stat, …) use the store set with setFileStore() (server.mjs does that once).
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createHash,randomUUID} from 'node:crypto';
import {sniffMime,SNIFF_BYTES} from './file-sniff.mjs';
import {StoredFileMissingError} from './storage/errors.mjs';
export {StoredFileMissingError};

export const MB=1024*1024;
export const maxFileBytes=(env=process.env)=>{const n=Number(env.SHEETS_MAX_FILE_MB);return Math.round((Number.isFinite(n)&&n>0?n:2048)*MB);};
export const objectKey=id=>`files/${id.slice(0,2)}/${id}`;
const safeName=n=>String(n||'file').replace(/[\u0000-\u001f\u007f\\/]/g,'-').replace(/^\.+/,'').trim().slice(0,240)||'file';
const parse=(s,d={})=>{try{const v=JSON.parse(s||'');return v&&typeof v==='object'?v:d;}catch{return d;}};
const tooLarge=max=>Object.assign(Error(`This file is larger than the ${Math.round(max/MB).toLocaleString('en-US')} MB limit.`),{status:413,code:'FILE_TOO_LARGE'});


// A pass-through that hashes, counts and keeps the head of whatever flows through it.
export function meter(maxBytes=Infinity){
 const hash=createHash('sha256'),heads=[];let size=0,headLen=0;
 const t=new Transform({transform(chunk,_e,done){size+=chunk.length;if(size>maxBytes)return done(tooLarge(maxBytes));hash.update(chunk);if(headLen<SNIFF_BYTES){heads.push(chunk.subarray(0,SNIFF_BYTES-headLen));headLen+=Math.min(chunk.length,SNIFF_BYTES-headLen);}done(null,chunk);}});
 t.result=()=>({size,sha256:hash.digest('hex'),head:Buffer.concat(heads)});
 return t;
}

// v0.15 J: Postgres (lib/db.mjs). The tables are created by migrations/010_files.sql. Methods that change a
// file's deleted state take an optional transaction `t` (db.tx), so save() marks files deleted/restored in
// the same transaction as the state (the Trash hook in lib/files-http.mjs) instead of the old ...Sync helpers.
export function createFileStore({db,storage,now=()=>new Date().toISOString(),makeId=randomUUID}){
 const one=(id,t=db)=>t.get('SELECT * FROM files WHERE id=?::uuid',[String(id||'')]).catch(e=>{if(e.code==='22P02')return null;throw e;});// not a uuid: no such file
 const out=r=>!r?null:{id:r.id,name:r.name,mime:r.mime,size:Number(r.size),sha256:r.sha256,createdBy:r.created_by,createdAt:r.created_at,sheetId:r.sheet_id,rowId:r.row_id,columnId:r.column_id,deletedAt:r.deleted_at,hasThumb:!!r.thumb_key,previewStatus:r.preview_status,meta:r.meta&&typeof r.meta==='object'?r.meta:parse(r.meta)};
 const byName=by=>typeof by==='string'?by:by?.name||null;
 const setMetaRow=(t,id,m)=>t.run('UPDATE files SET meta=?::jsonb WHERE id=?::uuid',[JSON.stringify(m),id]);
 async function record(id,{name,sheetId,rowId,columnId,by,meta},{size,sha256,head}){
  const mime=sniffMime(head,name),at=now(),key=objectKey(id),m={...(meta||{}),...(by&&typeof by==='object'&&by.id?{createdById:by.id}:{})};
  await db.run('INSERT INTO files(id,name,mime,size,sha256,storage_key,created_by,created_at,sheet_id,row_id,column_id,meta) VALUES (?,?,?,?,?,?,?,?,?,?,?,?::jsonb)',[id,safeName(name),mime,size,sha256,key,byName(by),at,sheetId??null,rowId??null,columnId??null,JSON.stringify(m)]);
  return {id,name:safeName(name),mime,size,sha256,createdAt:at};
 }
 const api={
  storage,
  async put(info,readable,{maxBytes=maxFileBytes()}={}){
   const id=info.id||makeId(),m=meter(maxBytes);
   // pipeline() wires errors both ways: a client that disconnects or a too-large body removes the temp object.
   const done=storage.put(objectKey(id),m);
   // allSettled: when the source fails, wait for storage to remove its temporary object before reporting it.
   const [a,b]=await Promise.allSettled([pipeline(readable,m).catch(e=>{m.destroy(e);throw e;}),done]);if(a.status==='rejected')throw a.reason;if(b.status==='rejected')throw b.reason;
   return record(id,info,m.result());
  },
  // A finished staging file (resumable upload) becomes a stored file: renamed into place on local disk,
  // streamed otherwise. digest: {size, sha256, head} measured while it was received (or re-read).
  async adopt(info,file,digest){
   const id=info.id||makeId();
   if(storage.adopt)await storage.adopt(objectKey(id),file);
   else{const {createReadStream}=await import('node:fs');const {rm}=await import('node:fs/promises');await storage.put(objectKey(id),createReadStream(file));await rm(file,{force:true});}
   return record(id,info,digest);
  },
  async stat(id,t){return out(await one(id,t));},
  async openRead(id,{start,end}={}){const r=await one(id);if(!r)throw new StoredFileMissingError(String(id));return storage.get(r.storage_key,{start,end});},
  async thumb(id){const r=await one(id);if(!r?.thumb_key)return null;try{return await storage.get(r.thumb_key);}catch(e){if(e instanceof StoredFileMissingError)return null;throw e;}},
  async setThumb(id,readable,{maxBytes=2*MB}={}){const r=await one(id);if(!r)throw new StoredFileMissingError(String(id));const key='thumbs/'+r.id,m=meter(maxBytes);await Promise.all([pipeline(readable,m),storage.put(key,m)]);const {head}=m.result();await db.run('UPDATE files SET thumb_key=? WHERE id=?::uuid',[key,r.id]);return {mime:sniffMime(head,'thumb')};},
  // Soft delete / undelete. Return true when something changed. `t`: the caller's transaction.
  async remove(id,{by=null}={},t=db){const r=await one(id,t);if(!r||r.deleted_at)return false;await t.run('UPDATE files SET deleted_at=?, meta=?::jsonb WHERE id=?::uuid',[now(),JSON.stringify({...(r.meta||{}),deletedBy:byName(by)}),r.id]);return true;},
  async restore(id,t=db){const r=await one(id,t);if(!r?.deleted_at)return false;await t.run('UPDATE files SET deleted_at=NULL WHERE id=?::uuid',[r.id]);return true;},
  async purge(id){
   const r=await one(id);if(!r)return false;const m=r.meta||{};
   for(const key of [r.storage_key,r.thumb_key,...(Array.isArray(m.previews)?m.previews:[])].filter(Boolean))await storage.delete(key).catch(()=>{});
   await db.run('DELETE FROM files WHERE id=?::uuid',[r.id]);return true;
  },
  async list({sheetId,rowId,columnId,includeDeleted=false}={}){
   const w=[],p=[];for(const [v,col] of [[sheetId,'sheet_id'],[rowId,'row_id'],[columnId,'column_id']])if(v!=null){w.push(col+'=?');p.push(String(v));}
   if(!includeDeleted)w.push('deleted_at IS NULL');
   return (await db.all('SELECT * FROM files'+(w.length?' WHERE '+w.join(' AND '):'')+' ORDER BY created_at, id',p)).map(out);
  },
  // Same bytes stored before (startup migration re-runs reuse their earlier copy).
  async findBySha(sha256,size){return (await db.all('SELECT * FROM files WHERE sha256=? AND size=?',[sha256,size])).map(out);},
  async setMeta(id,patch){const r=await one(id);if(!r)return;await setMetaRow(db,r.id,{...(r.meta||{}),...patch});},
  async place(id,{sheetId,rowId,columnId}){if(await one(id))await db.run('UPDATE files SET sheet_id=?, row_id=?, column_id=? WHERE id=?::uuid',[sheetId??null,rowId??null,columnId??null,String(id)]);},
  async cachePreview(id,key,buffer){
   const r=await one(id);if(!r)throw new StoredFileMissingError(String(id));
   const k=`previews/${r.id}/${createHash('sha1').update(String(key)).digest('hex')}`;const {Readable}=await import('node:stream');
   await storage.put(k,Readable.from([Buffer.from(buffer)]));
   // jsonb append, so two previews cached at once both stay listed
   await db.run("UPDATE files SET meta=jsonb_set(meta,'{previews}',(SELECT to_jsonb(array(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(meta->'previews','[]'::jsonb)||to_jsonb(?::text)) x)))) WHERE id=?::uuid",[k,r.id]);
  },
  async cachedPreview(id,key){
   const r=await one(id);if(!r)return null;const k=`previews/${r.id}/${createHash('sha1').update(String(key)).digest('hex')}`;
   let s;try{s=await storage.get(k);}catch(e){if(e instanceof StoredFileMissingError)return null;throw e;}
   const parts=[];for await(const c of s)parts.push(c);return Buffer.concat(parts);
  },
 };
 return api;
}

// ---- the shared instance (docs/V015-CONTRACT.md: lib/file-store.mjs functions) ----
let current=null;
export const setFileStore=s=>{current=s;return s;};
export const getFileStore=()=>{if(!current)throw Error('File storage is not set up.');return current;};
export const put=(info,readable,opts)=>getFileStore().put(info,readable,opts);
export const stat=id=>getFileStore().stat(id);
export const openRead=(id,range)=>getFileStore().openRead(id,range);
export const thumb=id=>getFileStore().thumb(id);
export const setThumb=(id,readable)=>getFileStore().setThumb(id,readable);
export const remove=(id,opts)=>getFileStore().remove(id,opts);
export const restore=id=>getFileStore().restore(id);
export const purge=id=>getFileStore().purge(id);
export const list=filter=>getFileStore().list(filter);
export const cachePreview=(id,key,buffer)=>getFileStore().cachePreview(id,key,buffer);
export const cachedPreview=(id,key)=>getFileStore().cachedPreview(id,key);
