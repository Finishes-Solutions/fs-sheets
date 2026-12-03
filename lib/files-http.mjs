// v0.15 files: the HTTP side of file storage, kept out of server.mjs (one hook line calls handle()).
//
//  GET    /api/files/config                     {maxBytes, chunkBytes, storage}
//  POST   /api/uploads  {name,size,sheetId,rowId?,columnId?}   start a resumable upload → {id, offset, chunkBytes}
//  GET    /api/uploads/:id                       → {offset, size}   (resume after a dropped connection)
//  PUT    /api/uploads/:id?offset=N   raw bytes  append a chunk → {offset}; 409 {offset} when N is not where it stands
//  POST   /api/uploads/:id/complete              → the stored file
//  DELETE /api/uploads/:id                       cancel
//  POST   /api/files?sheetId=&rowId=&columnId=   streaming multipart/form-data (or raw bytes + X-File-Name) → {files}
//  GET    /api/files?sheetId=… | ?ids=a,b         metadata of files you can see
//  GET    /api/files/:id[?download=1]            the bytes (Range, ETag, correct type; inline only when safe)
//  GET    /api/files/:id/meta | /thumb;  PUT /api/files/:id/thumb (a browser-made thumbnail, ≤ 2 MB image)
//  DELETE /api/files/:id                         soft delete: off its row, into Trash (restorable)
//  GET    /vendor/pdfjs/pdf.min.mjs | pdf.worker.min.mjs   (pdf.js, for first-page thumbnails in the browser)
//  v0.16 P: form pages upload through /api/forms/:formId/uploads… (handleForm(), called by lib/forms-http.mjs):
//  the same resumable API for anyone who may submit the form. The stored file waits on no row with
//  meta.formPending/formOwner until the response is sent (formFiles() checks, claimFormFiles() ties it to the
//  new row); pending files of abandoned forms are deleted after 24 hours by the stale-upload cleanup.
//
// Nothing is buffered whole: uploads stream to a staging file (resumable) or straight into storage, downloads
// stream from storage. Permissions: anyone who can view a sheet the file is on may read it; editors of the
// sheet may add and remove. Types come from the bytes (lib/file-sniff.mjs), never from the browser.
// Audit: file.upload, file.remove, file.restore (and the state diff for attachments), file.migrate.
//
// Startup migration (sweep): old base64 data: URLs inside the state (row attachments, Files cells' photos,
// proof versions) are written to storage and replaced by {fileId,size}; idempotent (same bytes reuse their
// earlier copy) and saved without an undo step. It runs at startup, hourly, and after form submissions,
// imports and restores (those can still bring data: URLs in).
import {createWriteStream,createReadStream} from 'node:fs';
import {mkdir,stat as fsStat,rm,truncate,open,readdir} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {Readable,Transform} from 'node:stream';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {storageFromEnv} from './storage/index.mjs';
import {createFileStore,setFileStore,maxFileBytes,meter,MB} from './file-store.mjs';
import {sniffMime,inlineSafe,servedType,isImageMime,SNIFF_BYTES} from './file-sniff.mjs';
import {legacyBlobs,applyMoved,decodeDataUrl,fileSheets,findFileRefs,removeFileRefs,referencedFileIds,acceptMatches,fileUrl,thumbUrl,isFileId,formatSize} from './files-state.mjs';

const UPLOAD_ID=/^[0-9a-f-]{36}$/;
const THUMB_FALLBACK=10*MB;// images up to this size are their own thumbnail until the browser sends one
const err=(status,message,extra={})=>Object.assign(Error(message),{status},extra);
const parse=(s,d={})=>{try{const v=JSON.parse(s||'');return v&&typeof v==='object'?v:d;}catch{return d;}};
const disposition=(kind,name)=>`${kind}; filename="${String(name).replace(/[^\x20-\x7e]|["\\]/g,'_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export async function createFiles({db,readState,save,auth=null,trash=null,live=null,audit=()=>{},canWrite=()=>true,dbPath=null,root=process.cwd(),env=process.env,storage=null,sweepAtStart=true,log=console}){
 storage||=await storageFromEnv({env,dbPath,root});
 const store=setFileStore(createFileStore({db,storage}));
 const maxBytes=maxFileBytes(env),CHUNK=Math.max(256*1024,Math.min(64*MB,Number(env.SHEETS_UPLOAD_CHUNK_MB)*MB||8*MB));
 const staging=env.SHEETS_UPLOAD_TMP||(storage.kind==='local'?path.join(storage.root,'.uploads'):path.join(os.tmpdir(),'sheets-uploads'));// v0.15 J: SHEETS_UPLOAD_TMP wins (Docker: on the files volume)
 await mkdir(staging,{recursive:true});
 const partOf=id=>path.join(staging,id+'.part');
 // v0.15 J: Postgres (the uploads table is in migrations/010_files.sql); every query is async.
 const q={
  add:{run:(...a)=>db.run('INSERT INTO uploads(id,name,size,sheet_id,row_id,column_id,created_by,owner,created_at,updated_at,meta) VALUES (?,?,?,?,?,?,?,?,?,?,?::jsonb)',a)},
  one:{get:id=>UPLOAD_ID.test(String(id))?db.get('SELECT * FROM uploads WHERE id=?::uuid',[id]):Promise.resolve(null)},
  touch:{run:(at,id)=>db.run('UPDATE uploads SET updated_at=? WHERE id=?::uuid',[at,id])},
  drop:{run:id=>db.run('DELETE FROM uploads WHERE id=?::uuid',[id])},
  stale:{all:cutoff=>db.all('SELECT id FROM uploads WHERE updated_at<?::timestamptz',[cutoff])},
  // v0.16 P: form uploads waiting for their response
  formPending:{all:(formId,owner)=>db.all("SELECT * FROM files WHERE row_id IS NULL AND deleted_at IS NULL AND meta->>'formPending'=? AND meta->>'formOwner'=?",[formId,owner])},
  formSessions:{get:(formId,owner)=>db.get("SELECT count(*)::int AS n FROM uploads WHERE owner=? AND meta->>'form'=?",[owner,formId])},
  formStale:{all:cutoff=>db.all("SELECT id FROM files WHERE row_id IS NULL AND meta->>'formPending' IS NOT NULL AND created_at<?::timestamptz",[cutoff])},
 };
 const hashes=new Map(),busy=new Set();// upload id -> {hash, offset, head[]} while one server process receives it

 // ---- permissions ----
 const unrestricted=u=>!auth||!auth.usersExist()||!!u?.isAdmin;
 const state=()=>readState().state;
 const sheetOf=id=>state().sheets.find(s=>s.id===id)||null;
 const canView=(u,sheetId)=>unrestricted(u)||(!!sheetId&&!!auth.perms.canView(u,{sheetId}));
 const canEdit=(u,sheetId)=>unrestricted(u)||(!!sheetId&&!!auth.perms.canEdit(u,{sheetId}));
 let refCache={rev:null,map:null};
 const refsOf=id=>{const cur=readState();if(refCache.rev!==cur.revision)refCache={rev:cur.revision,map:fileSheets(cur.state)};return [...(refCache.map.get(id)||[])];};
 const sheetsOfFile=f=>[...new Set([f.sheetId,...refsOf(f.id)].filter(sid=>sid&&sheetOf(sid)))];
 const canRead=(u,f)=>unrestricted(u)||sheetsOfFile(f).some(sid=>canView(u,sid));
 const canChange=(u,f)=>unrestricted(u)||sheetsOfFile(f).some(sid=>canEdit(u,sid));
 const ownerOf=(req,client)=>req.user?.id?'user:'+req.user.id:'client:'+(client||'local');
 // Rules of a Files column: allowed types (accept list) and its own size limit.
 function rules(sheetId,columnId){
  const s=sheetOf(sheetId),c=columnId?s?.columns.find(x=>x.id===columnId):null;
  const own=Number(c?.maxFileMB)>0?Math.round(Number(c.maxFileMB)*MB):Infinity;
  return {sheet:s,column:c,accept:c?.fileTypes||'',limit:Math.min(maxBytes,own)};
 }
 function checkTarget(u,{sheetId,rowId,columnId}){
  const s=sheetOf(sheetId);if(!s)throw err(400,'Choose the sheet the file belongs to.');
  if(!canEdit(u,s.id))throw err(403,'You can view this sheet but not add files to it.');
  if(rowId&&!s.rows.some(r=>r.id===rowId))throw err(404,'That row no longer exists.');
  if(columnId&&!s.columns.some(c=>c.id===columnId))throw err(404,'That column no longer exists.');
  return s;
 }
 const fileOut=f=>f&&{id:f.id,name:f.name,mime:f.mime,size:f.size,sha256:f.sha256,createdAt:f.createdAt,createdBy:f.createdBy,sheetId:f.sheetId,rowId:f.rowId,columnId:f.columnId,deletedAt:f.deletedAt||null,hasThumb:!!f.hasThumb,url:fileUrl(f.id),downloadUrl:fileUrl(f.id,{download:true}),thumbUrl:f.hasThumb||isImageMime(f.mime)&&f.size<=THUMB_FALLBACK?thumbUrl(f.id):null};
 const typeProblem=(accept,name,mime)=>acceptMatches(accept,{name,mime})?null:err(415,`${name} isn’t a type this column takes (${accept}).`);
 const logUpload=(f,{actor,client},how)=>audit({action:'file.upload',entityType:'file',entityId:f.id,sheetId:f.sheetId,rowId:f.rowId,columnId:f.columnId,summary:`Uploaded “${f.name}” (${formatSize(f.size)})`,after:f.name,details:{fileId:f.id,name:f.name,mime:f.mime,size:f.size,sha256:f.sha256,how}},{userName:actor,client});

 // ---- small request helpers ----
 const badOrigin=req=>{if(!req.headers.origin)return false;try{return new URL(req.headers.origin).host!==req.headers.host;}catch{return true;}};
 async function readJSON(req){if(!String(req.headers['content-type']||'').startsWith('application/json'))throw err(415,'JSON required');let body='';for await(const c of req){body+=c;if(body.length>65536)throw err(413,'Request too large');}return parse(body||'{}');}
 const needWritable=()=>{if(!canWrite())throw err(423,'Changes can’t be saved on this computer right now.');};

 // ---- resumable uploads ----
 async function startUpload(req,{actor,client},form=null/* v0.16 P: {formId,sheetId,columnId,limit,accept,maxFiles} for form uploads */){
  needWritable();const b=await readJSON(req),u=req.user;
  const name=String(b.name||'').trim().slice(0,240),size=Number(b.size);
  if(!name)throw err(400,'The file needs a name.');
  if(!Number.isSafeInteger(size)||size<0)throw err(400,'Send the file size in bytes.');
  const target=form?{sheetId:form.sheetId,rowId:null,columnId:form.columnId||null}:{sheetId:String(b.sheetId||''),rowId:b.rowId?String(b.rowId):null,columnId:b.columnId?String(b.columnId):null};
  if(form){if(!sheetOf(form.sheetId))throw err(404,'This form no longer exists.');const owner=ownerOf(req,client),open=(await q.formPending.all(form.formId,owner)).length+Number((await q.formSessions.get(form.formId,owner))?.n||0);if(open>=form.maxFiles*2)throw err(429,`This form takes up to ${form.maxFiles} file${form.maxFiles===1?'':'s'}. Remove some first.`);}
  else checkTarget(u,target);
  const r=form?{accept:form.accept||'',limit:Math.min(maxBytes,form.limit)}:rules(target.sheetId,target.columnId);
  if(size>r.limit)throw err(413,`${name} is ${formatSize(size)}; the limit${r.limit<maxBytes?(form?' for this form':' for this column'):''} is ${formatSize(r.limit)}.`);
  if(r.accept&&r.accept.split(',').every(t=>t.trim().startsWith('.'))){const p=typeProblem(r.accept,name,'');if(p)throw p;}
  const id=randomUUID(),at=new Date().toISOString();
  await (await open(partOf(id),'wx')).close();
  await q.add.run(id,name,size,target.sheetId,target.rowId,target.columnId,actor||null,ownerOf(req,client),at,at,JSON.stringify({createdById:u?.id||null,...(form?{form:form.formId}:{})}));
  hashes.set(id,{hash:createHash('sha256'),offset:0,head:[],headLen:0});
  return {id,offset:0,size,chunkBytes:CHUNK,maxBytes:r.limit};
 }
 async function sessionFor(req,client,id){
  if(!UPLOAD_ID.test(id))throw err(404,'Upload not found.');const s=await q.one.get(id);
  if(!s||s.owner!==ownerOf(req,client))throw err(404,'Upload not found. Start it again.');return s;
 }
 const partSize=async id=>{try{return (await fsStat(partOf(id))).size;}catch(e){if(e.code==='ENOENT')throw err(410,'This upload expired. Start it again.');throw e;}};
 async function putChunk(req,res,client,id,url){
  needWritable();const s=await sessionFor(req,client,id);
  if(busy.has(id))throw err(409,'This upload is already receiving a chunk.');
  busy.add(id);try{
   const at=await partSize(id),offset=Number(url.searchParams.get('offset')??at);
   if(offset!==at)return {status:409,body:{error:'The upload is at a different offset.',offset:at}};
   const room=Number(s.size)-at,len=Number(req.headers['content-length']);
   if(Number.isFinite(len)&&len>room)throw err(413,'This chunk goes past the end of the file.');
   let h=hashes.get(id);if(h&&h.offset!==at){hashes.delete(id);h=null;}
   let got=0;
   const tap=new Transform({transform(c,_e,done){got+=c.length;if(got>room)return done(err(413,'This chunk goes past the end of the file.'));if(h){h.hash.update(c);h.offset+=c.length;if(h.headLen<SNIFF_BYTES){const p=c.subarray(0,SNIFF_BYTES-h.headLen);h.head.push(p);h.headLen+=p.length;}}done(null,c);}});
   try{await pipeline(req,tap,createWriteStream(partOf(id),{flags:'a'}));}
   catch(e){hashes.delete(id);if(e.status===413){await truncate(partOf(id),at).catch(()=>{});throw e;}const now=await partSize(id).catch(()=>at);return {status:499,body:{error:'The connection dropped during this chunk.',offset:now},aborted:true};}
   await q.touch.run(new Date().toISOString(),id);
   return {status:200,body:{offset:at+got,size:Number(s.size)}};
  }finally{busy.delete(id);}
 }
 async function completeUpload(req,{actor,client},id,form=null/* v0.16 P */){
  needWritable();const s=await sessionFor(req,client,id),u=req.user,formId=(s.meta&&typeof s.meta==='object'?s.meta:parse(s.meta)).form||null;
  if(busy.has(id))throw err(409,'This upload is still receiving a chunk.');
  const size=await partSize(id);if(size!==Number(s.size))return {status:409,body:{error:'The upload is not finished yet.',offset:size}};
  const target={sheetId:s.sheet_id,rowId:s.row_id,columnId:s.column_id};
  const fail=async e=>{await q.drop.run(id);hashes.delete(id);await rm(partOf(id),{force:true});throw e;};
  if(formId||form){if(!form||form.formId!==formId)throw err(404,'Upload not found. Start it again.');if(!sheetOf(target.sheetId))return fail(err(404,'This form no longer exists.'));}// v0.16 P: form uploads
  else try{checkTarget(u,target);}catch(e){return fail(e);}
  let digest;const h=hashes.get(id);
  if(h&&h.offset===size)digest={size,sha256:h.hash.digest('hex'),head:Buffer.concat(h.head)};
  else{const m=meter();await pipeline(createReadStream(partOf(id)),m,async src=>{for await(const _ of src);});digest=m.result();}
  hashes.delete(id);
  const r=form?{accept:form.accept||'',limit:Math.min(maxBytes,form.limit)}:rules(target.sheetId,target.columnId),mime=sniffMime(digest.head,s.name);
  {const p=typeProblem(r.accept,s.name,mime);if(p)return fail(p);}
  if(size>r.limit)return fail(err(413,`The limit for this ${form?'form':'column'} is ${formatSize(r.limit)}.`));
  const f=await store.adopt({name:s.name,...target,by:{id:u?.id||null,name:actor},...(form?{meta:{formPending:form.formId,formOwner:s.owner}}:{})},partOf(id),digest);
  await q.drop.run(id);const full=await store.stat(f.id);logUpload(full,{actor,client},form?'form':'resumable');
  return {status:200,body:fileOut(full)};
 }
 async function cancelUpload(req,client,id){const s=await sessionFor(req,client,id);if(busy.has(id))throw err(409,'This upload is still receiving a chunk.');await q.drop.run(s.id);hashes.delete(id);await rm(partOf(id),{force:true});return {ok:true};}

 // ---- one-shot streaming upload: multipart/form-data (any number of files) or raw bytes ----
 async function postFiles(req,url,{actor,client}){
  needWritable();const u=req.user,target={sheetId:url.searchParams.get('sheetId')||'',rowId:url.searchParams.get('rowId')||null,columnId:url.searchParams.get('columnId')||null};
  checkTarget(u,target);const r=rules(target.sheetId,target.columnId),by={id:u?.id||null,name:actor},out=[];
  let n=0;const keep=async (name,stream)=>{const at=n++;const f=await store.put({name,...target,by},stream,{maxBytes:r.limit});out[at]=fileOut(f);const p=typeProblem(r.accept,f.name,f.mime);if(p)throw p;const full=await store.stat(f.id);logUpload(full,{actor,client},'stream');out[at]=fileOut(full);};// results in the order the files were sent
  const type=String(req.headers['content-type']||'');
  if(!type.startsWith('multipart/form-data')){const name=decodeURIComponent(String(req.headers['x-file-name']||''))||url.searchParams.get('name')||'file';await keep(name,req);return {files:out};}
  const {default:Busboy}=await import('busboy');
  const bb=Busboy({headers:req.headers,limits:{files:50,fields:20,fileSize:r.limit+1}});
  const jobs=[];let failed=null;
  await new Promise((resolve,reject)=>{
   bb.on('file',(_field,stream,info)=>{if(failed){stream.resume();return;}jobs.push(keep(info.filename||'file',stream).catch(e=>{failed||=e;
    // A refused file (too large, wrong type) stops the parse: busboy would wait forever on the destroyed stream.
    req.unpipe(bb);req.resume();resolve();}));});
   bb.on('close',resolve);bb.on('error',reject);req.on('aborted',()=>reject(err(499,'The upload was cancelled.')));
   req.pipe(bb);
  });
  await Promise.all(jobs);
  if(failed){for(const f of out)if(f)await store.purge(f.id).catch(()=>{});throw failed;}
  return {files:out.filter(Boolean)};
 }

 // ---- download ----
 async function sendFile(req,res,f,url,{head=false}={}){
  const etag=`"${f.sha256}"`,common={'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',ETag:etag,'Accept-Ranges':'bytes'};
  if(req.headers['if-none-match']===etag){res.writeHead(304,common);return res.end();}
  const download=url.searchParams.get('download')==='1'||!inlineSafe(f.mime);
  const headers={...common,'Content-Type':download?(f.mime||'application/octet-stream'):servedType(f.mime),'Content-Disposition':disposition(download?'attachment':'inline',f.name),
   'Content-Security-Policy':f.mime==='application/pdf'?"default-src 'none'; object-src 'self'; frame-ancestors 'self'":"default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox"};
  let start=0,end=f.size-1,status=200;const range=req.headers.range;
  if(range&&f.size>0&&(!req.headers['if-range']||req.headers['if-range']===etag)){
   const m=/^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
   if(!m||(!m[1]&&!m[2])){res.writeHead(416,{...common,'Content-Range':`bytes */${f.size}`});return res.end();}
   if(m[1]){start=Number(m[1]);end=m[2]?Math.min(Number(m[2]),f.size-1):f.size-1;}else{start=Math.max(0,f.size-Number(m[2]));}
   if(start>end||start>=f.size){res.writeHead(416,{...common,'Content-Range':`bytes */${f.size}`});return res.end();}
   status=206;headers['Content-Range']=`bytes ${start}-${end}/${f.size}`;
  }
  headers['Content-Length']=f.size?end-start+1:0;
  if(head||!f.size){res.writeHead(status,headers);return res.end();}
  const stream=await store.openRead(f.id,{start,end});
  res.writeHead(status,headers);
  await pipeline(stream,res).catch(()=>{});
 }
 async function sendThumb(req,res,f){
  const t=await store.thumb(f.id),h={'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"};
  if(t){res.writeHead(200,{...h,'Content-Type':f.meta?.thumbMime||'image/jpeg'});return pipeline(t,res).catch(()=>{});}
  if(isImageMime(f.mime)&&f.size<=THUMB_FALLBACK){res.writeHead(200,{...h,'Content-Type':f.mime,'Content-Length':f.size});return pipeline(await store.openRead(f.id),res).catch(()=>{});}
  res.writeHead(404,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"error":"No thumbnail"}');
 }
 async function putThumb(req,f){
  needWritable();const len=Number(req.headers['content-length']);if(Number.isFinite(len)&&len>2*MB)throw err(413,'Thumbnails are limited to 2 MB.');
  const chunks=[];let n=0;for await(const c of req){n+=c.length;if(n>2*MB)throw err(413,'Thumbnails are limited to 2 MB.');chunks.push(c);}
  const buf=Buffer.concat(chunks),mime=sniffMime(buf.subarray(0,SNIFF_BYTES),'thumb');
  if(!/^image\/(png|jpeg|webp)$/.test(mime))throw err(415,'A thumbnail must be a PNG, JPEG or WebP image.');
  await store.setThumb(f.id,Readable.from([buf]));await store.setMeta(f.id,{thumbMime:mime});return {ok:true,thumbUrl:thumbUrl(f.id)};
 }

 // ---- delete (soft, through Trash) ----
 async function deleteFile(req,f,{actor,client}){
  needWritable();
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),refs=findFileRefs(cur.state,f.id);
   if(!refs.length){// on no row: straight to Trash
    if(f.deletedAt)return {ok:true};
    if(trash)await db.tx(t=>trash.write({entries:[{kind:'file',itemId:f.id,name:f.name,workspaceId:sheetOf(f.sheetId)?.workspaceId??null,sheetId:f.sheetId,payload:{fileId:f.id,rowId:null,attachment:null,location:sheetOf(f.sheetId)?.name||''},actor,userId:req.user?.id||null,meta:{managers:[],rowId:null}}],added:[]},t));// v0.15 J: the Trash hook marks the file deleted in this transaction
    if(!trash){await store.remove(f.id,{by:actor});audit({action:'file.remove',entityType:'file',entityId:f.id,sheetId:f.sheetId,summary:`Removed file “${f.name}”`,before:f.name,after:null,details:{fileId:f.id}},{userName:actor,client});}
    return {ok:true};
   }
   const next=structuredClone(cur.state);removeFileRefs(next,f.id);
   try{const x=await save(next,cur.revision,`Removed file “${f.name}”`,false,actor,client);return {ok:true,revision:x.revision};}catch(e){if(e.status!==409||attempt===3)throw e;}
  }
 }

 // ---- Trash hooks (lib/trash.mjs calls these; async) ----
 const trashHooks={
  // Inside the state transaction (t, from save()/travelHistory()): files taken off rows are deleted (soft),
  // files put back are restored. v0.15 J: replaces K's removeSync/restoreSync on SQLite.
  async written(p,at,t=db){
   for(const e of p.entries)if(e.kind==='file'&&await store.remove(e.itemId,{by:e.actor},t))audit({action:'file.remove',entityType:'file',entityId:e.itemId,workspaceId:e.workspaceId,sheetId:e.sheetId,rowId:e.payload?.rowId||null,summary:`Removed file “${e.name}”${e.payload?.rowName?` from row “${e.payload.rowName}”`:''} (kept in Trash)`,before:e.name,after:null,details:{fileId:e.itemId,name:e.name,row:e.payload?.rowName||null}},{userName:e.actor||'Local'});
   for(const id of p.added)if(isFileId(id)&&await store.restore(id,t)){const f=await store.stat(id,t);audit({action:'file.restore',entityType:'file',entityId:id,sheetId:f?.sheetId||null,rowId:f?.rowId||null,summary:`Restored file “${f?.name||'file'}”`,before:null,after:f?.name||null,details:{fileId:id}},{userName:'Local'});}
  },
  // A trash item is gone for good: delete its stored files that nothing else refers to.
  async purged(row){
   const ids=row.kind==='file'?[row.item_id]:[...new Set([...String(row.payload||'').matchAll(/"fileId":"([0-9a-f-]{36})"/g)].map(m=>m[1]))];
   if(!ids.length)return;const live=referencedFileIds(state());
   for(const id of ids)if(!live.has(id))await store.purge(id).catch(e=>log.error('Could not delete stored file '+id+': '+e.message));
  },
  async restoreLoose(row,payload,{actor,client}){if(await store.restore(row.item_id))audit({action:'file.restore',entityType:'file',entityId:row.item_id,sheetId:row.sheet_id,summary:`Restored file “${row.name}” from Trash`,before:null,after:row.name,details:{fileId:row.item_id}},{userName:actor,client});},
 };
 trash?.setHooks(trashHooks);

 // ---- startup migration: data: URLs out of the state ----
 let sweeping=null;
 function sweep(reason='startup'){return sweeping||=(async()=>{try{return await sweepOnce(reason);}finally{sweeping=null;}})();}
 async function sweepOnce(reason){
  if(!canWrite())return {moved:0};
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),blobs=legacyBlobs(cur.state);if(!blobs.length)return {moved:0};
   const moved=new Map();let bytes=0;
   for(const b of blobs){
    try{
     const buf=decodeDataUrl(b.data),sha=createHash('sha256').update(buf).digest('hex');
     let f=(await store.findBySha(sha,buf.length)).find(x=>x.meta?.legacy===b.key&&!x.deletedAt);
     if(!f)f=await store.put({name:b.name||'file',sheetId:b.sheetId,rowId:b.rowId,by:'System',meta:{legacy:b.key}},Readable.from([buf]),{maxBytes:Infinity});
     moved.set(b.key,{id:f.id,mime:f.mime,size:f.size});bytes+=buf.length;
    }catch(e){log.error(`Could not move ${b.name||'a file'} to file storage: ${e.message}`);}
   }
   if(!moved.size)return {moved:0};
   const next=structuredClone(cur.state),n=applyMoved(next,blobs,moved);
   try{
    const before=cur.body.length,x=await save(next,cur.revision,`Moved ${n} file${n===1?'':'s'} (${formatSize(bytes)}) out of the workspace into file storage`,true,'System','files',true,null,{action:'file.migrate',entityType:'file',always:true,details:{files:n,bytes,reason}});
    return {moved:n,bytes,before,after:x.body.length};
   }catch(e){if(e.status!==409||attempt===3)throw e;}
  }
  return {moved:0};
 }
 // Saves that can bring data: URLs back (form files, Smartsheet attachments, restores of old copies) are swept soon after.
 if(live?.changed){const changed=live.changed.bind(live);let t=null;live.changed=(out,meta)=>{changed(out,meta);if(meta?.client!=='files'&&(meta?.client==='form'||/^(Form submission|Imported|Restored)/.test(String(meta?.label||'')))){clearTimeout(t);t=setTimeout(()=>sweep('after '+String(meta.label||'save').slice(0,60)).then(r=>{if(r.moved)log.log(`Moved ${r.moved} file(s) into file storage.`);}).catch(e=>log.error('File move failed: '+e.message)),1500);t.unref?.();}};}
 const timers=[];
 const cleanStale=async()=>{const cutoff=new Date(Date.now()-48*3600_000).toISOString();for(const {id} of await q.stale.all(cutoff)){await q.drop.run(id);hashes.delete(id);await rm(partOf(id),{force:true}).catch(()=>{});}
  // Staging files with no upload behind them (a crash between steps).
  for(const n of await readdir(staging).catch(()=>[]))if(n.endsWith('.part')&&!(await q.one.get(n.slice(0,-5))))await rm(path.join(staging,n),{force:true}).catch(()=>{});
  // v0.16 P: files uploaded on a form page that was never sent (kept 24 hours; never one a row refers to).
  const stale=await q.formStale.all(new Date(Date.now()-24*3600_000).toISOString());if(stale.length){const live=referencedFileIds(state());for(const {id} of stale)if(!live.has(id))await store.purge(id).catch(()=>{});}};
 let startResult={moved:0};
 if(sweepAtStart){try{startResult=await sweep('startup');if(startResult.moved)log.log(`Moved ${startResult.moved} file(s) (${formatSize(startResult.bytes)}) out of the workspace into file storage; workspace ${formatSize(startResult.before)} → ${formatSize(startResult.after)}.`);}catch(e){log.error('Files were left inside the workspace: '+e.message);}}
 await cleanStale().catch(()=>{});
 timers.push(setInterval(()=>{sweep('hourly').catch(e=>log.error('File move failed: '+e.message));cleanStale().catch(()=>{});},60*60*1000));for(const t of timers)t.unref?.();

 // ---- v0.16 P: uploads from a form page (/api/forms/:formId/uploads…) ----
 // Who may: anyone who may submit the form (auth-http and server.mjs's access gate already checked that).
 // form: {formId, sheetId, columnId (the form's Files column or null), limit (bytes), accept, maxFiles}.
 const pendingOf=async(req,client,id,formId)=>{const f=isFileId(id)?await store.stat(id):null;return f&&!f.rowId&&!f.deletedAt&&f.meta?.formPending===formId&&f.meta?.formOwner===ownerOf(req,client)?f:null;};
 async function handleForm(req,res,url,send,{actor='Local',client='',form}){
  const m=req.method,parts=url.pathname.split('/').slice(4).map(decodeURIComponent);// ['uploads', id?, sub?]
  try{
   if(m!=='GET'&&m!=='HEAD'&&badOrigin(req))return send(403,{error:'Origin rejected'}),true;
   if(!req.user&&!client)return send(400,{error:'Reload the form page and try again.'}),true;// anonymous uploads are tied to the page's own id
   if(parts[0]!=='uploads')return send(404,{error:'Not found'}),true;
   if(parts.length===1&&m==='POST')return send(200,await startUpload(req,{actor,client},form)),true;
   const id=parts[1]||'';
   if(parts.length===2&&m==='GET'){const s=await sessionFor(req,client,id);return send(200,{id,offset:await partSize(id),size:Number(s.size),chunkBytes:CHUNK}),true;}
   if(parts.length===2&&m==='PUT'){const r=await putChunk(req,res,client,id,url);if(r.aborted&&res.destroyed)return true;return send(r.status===499?400:r.status,r.body),true;}
   if(parts.length===2&&m==='DELETE'){// an upload in progress, or a finished file not sent yet
    const s=UPLOAD_ID.test(id)?await q.one.get(id):null;if(s&&s.owner===ownerOf(req,client))return send(200,await cancelUpload(req,client,id)),true;
    const f=await pendingOf(req,client,id,form.formId);if(!f)return send(404,{error:'File not found'}),true;await store.purge(f.id);return send(200,{ok:true}),true;}
   if(parts.length===3&&parts[2]==='complete'&&m==='POST'){const r=await completeUpload(req,{actor,client},id,form);return send(r.status,r.body),true;}
   if(parts.length===3&&parts[2]==='thumb'&&(m==='PUT'||m==='POST')){const f=await pendingOf(req,client,id,form.formId);if(!f)return send(404,{error:'File not found'}),true;return send(200,await putThumb(req,f)),true;}
   return send(404,{error:'Not found'}),true;
  }catch(e){
   if(res.headersSent){res.destroy();return true;}
   if(!req.complete)req.resume();
   return send(e.status||400,{error:e.message,...(e.offset!=null?{offset:e.offset}:{})}),true;
  }
 }
 // The files a response names: each must be a finished upload of this form by the same person (page), not sent yet.
 async function formFiles(ids,{formId,req,client}){
  const list=[...new Set((Array.isArray(ids)?ids:[]).map(String))].slice(0,60),out=[];
  for(const id of list){const f=await pendingOf(req,client,id,formId);if(!f)throw err(400,'A file wasn’t uploaded with this form, or was already sent. Remove it and add it again.');out.push({id:f.id,name:f.name,mime:f.mime,size:f.size});}
  return out;
 }
 // After the response is saved: the files belong to its row now.
 async function claimFormFiles(ids,{sheetId,rowId,columnId=null}){for(const id of ids){await store.place(id,{sheetId,rowId,columnId});await store.setMeta(id,{formPending:null,formOwner:null});}}

 // ---- routing ----
 const pdfjsFiles={'pdf.min.mjs':'pdf.min.mjs','pdf.worker.min.mjs':'pdf.worker.min.mjs'};
 async function handle(req,res,url,send,{actor='Local',client=''}={}){
  const p=url.pathname,m=req.method;
  if(m==='GET'&&p.startsWith('/vendor/pdfjs/')){const name=pdfjsFiles[p.slice(14)];if(!name)return false;const file=path.join(root,'node_modules','pdfjs-dist','build',name);
   try{const st=await fsStat(file);res.writeHead(200,{'Content-Type':'text/javascript','Content-Length':st.size,'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});await pipeline(createReadStream(file),res);}catch{send(404,{error:'Not found'});}return true;}
  if(!(p==='/api/files'||p.startsWith('/api/files/')||p==='/api/uploads'||p.startsWith('/api/uploads/')))return false;
  try{
   if(auth?.usersExist()&&!req.user)return send(401,{error:'Sign in to continue.',signIn:true}),true;
   if(m!=='GET'&&m!=='HEAD'&&badOrigin(req))return send(403,{error:'Origin rejected'}),true;
   const u=req.user,parts=p.split('/').slice(2).map(decodeURIComponent);// ['files'|'uploads', id?, sub?]
   if(parts[0]==='uploads'){
    if(parts.length===1&&m==='POST')return send(200,await startUpload(req,{actor,client})),true;
    const id=parts[1]||'';
    if(parts.length===2&&m==='GET'){const s=await sessionFor(req,client,id);return send(200,{id,offset:await partSize(id),size:Number(s.size),chunkBytes:CHUNK}),true;}
    if(parts.length===2&&m==='PUT'){const r=await putChunk(req,res,client,id,url);if(r.aborted&&res.destroyed)return true;return send(r.status===499?400:r.status,r.body),true;}
    if(parts.length===2&&m==='DELETE')return send(200,await cancelUpload(req,client,id)),true;
    if(parts.length===3&&parts[2]==='complete'&&m==='POST'){const r=await completeUpload(req,{actor,client},id);return send(r.status,r.body),true;}
    return send(404,{error:'Not found'}),true;
   }
   if(parts.length===1){
    if(m==='POST')return send(200,await postFiles(req,url,{actor,client})),true;
    if(m!=='GET')return send(405,{error:'Method not allowed'}),true;
    const ids=String(url.searchParams.get('ids')||'').split(',').map(s=>s.trim()).filter(isFileId).slice(0,500),sheetId=url.searchParams.get('sheetId');
    let list=[];if(ids.length){for(const id of ids){const f=await store.stat(id);if(f)list.push(f);}}else if(sheetId){if(!canView(u,sheetId))return send(404,{error:'Sheet not found'}),true;list=await store.list({sheetId,rowId:url.searchParams.get('rowId')||undefined});}
    return send(200,{files:list.filter(f=>canRead(u,f)).map(fileOut)}),true;
   }
   if(parts[1]==='config'&&parts.length===2&&m==='GET')return send(200,{maxBytes,chunkBytes:CHUNK,storage:storage.kind}),true;
   const f=isFileId(parts[1])?await store.stat(parts[1]):null;
   // A file you may not see is "not found", like one that doesn't exist.
   if(!f||!canRead(u,f))return send(404,{error:'File not found'}),true;
   if(parts.length===2){
    if(m==='GET'||m==='HEAD')return await sendFile(req,res,f,url,{head:m==='HEAD'}),true;
    if(m==='DELETE'){if(!canChange(u,f))return send(403,{error:'Only editors of this sheet can remove its files.'}),true;return send(200,await deleteFile(req,f,{actor,client})),true;}
    return send(405,{error:'Method not allowed'}),true;
   }
   if(parts.length===3&&parts[2]==='meta'&&m==='GET')return send(200,fileOut(f)),true;
   if(parts.length===3&&parts[2]==='thumb'){
    if(m==='GET')return await sendThumb(req,res,f),true;
    if(m==='PUT'||m==='POST'){if(!canChange(u,f))return send(403,{error:'Only editors of this sheet can change its files.'}),true;return send(200,await putThumb(req,f)),true;}
   }
   return send(404,{error:'Not found'}),true;
  }catch(e){
   if(res.headersSent){res.destroy();return true;}
   if(e.code==='STORED_FILE_MISSING')return send(404,{error:'The file’s contents are missing from storage.'}),true;
   // Don't leave the rest of a big request body unread (the browser would see a reset instead of the answer).
   if(!req.complete)req.resume();
   return send(e.status||400,{error:e.message,...(e.offset!=null?{offset:e.offset}:{})}),true;
  }
 }
 return {handle,handleForm,formFiles,claimFormFiles/* v0.16 P */,sweep,store,storage,trashHooks,startResult,maxBytes,chunkBytes:CHUNK,stop(){for(const t of timers)clearInterval(t);}};
}
