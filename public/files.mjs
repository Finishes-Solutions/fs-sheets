// v0.15 files: the browser side of file storage. app.js and columns-field.mjs call these through hook lines
// marked `// v0.15 files`. Uploads are resumable and chunked (POST /api/uploads, PUT …?offset=, complete), with
// progress in a small tray, retries after dropped connections, and a thumbnail made here in the browser
// (photo, PDF first page via pdf.js, video poster) that is sent alongside. Opening a file always goes through
// openFileViewer(files, index) from ./file-viewer.mjs (Part L's viewer; a placeholder until it merges).
import {fileUrl,thumbUrl,formatSize,isStoredFile,isLegacyBlob,acceptMatches,blobBytes} from '/lib/files-state.mjs';
import {openFileViewer} from './file-viewer.mjs';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let ctx={toast:m=>console.log(m),user:()=>''};
let config=null;
const clientId=()=>sessionStorage.getItem('sheets-client')||'';
const headers=(extra={})=>({'X-Sheets-Client':clientId(),'X-Sheets-Tester':ctx.user?.()||'',...extra});

export function initFiles(options={}){
 ctx={...ctx,...options};
 if(!document.querySelector('link[data-files-css]')){const l=document.createElement('link');l.rel='stylesheet';l.href='/files.css';l.dataset.filesCss='1';document.head.append(l);}
 // A thumbnail that can't load (none made, file gone) becomes the file's type badge.
 document.addEventListener('error',e=>{const img=e.target;if(img?.tagName==='IMG'&&img.dataset.fileThumb!=null){const span=document.createElement('span');span.className='file-badge '+(img.className||'');span.textContent=badgeText({name:img.dataset.name||'',type:img.dataset.type||''});span.title=img.alt||'';img.replaceWith(span);}},true);
 // Leaving the page while uploading loses the upload's place only until it is resumed; still warn.
 window.addEventListener('beforeunload',e=>{if(active.size){e.preventDefault();e.returnValue='';}});
}
export async function filesConfig(){if(config)return config;try{const r=await fetch('/api/files/config',{headers:headers()});if(r.ok)config=await r.json();}catch{}return config||{maxBytes:2048*1024*1024,chunkBytes:8*1024*1024};}

// ---- what the rest of the app shows ----
export const fileSrc=a=>isStoredFile(a)?fileUrl(a.fileId):a?.data||'';
export const fileHref=a=>isStoredFile(a)?fileUrl(a.fileId,{download:true}):a?.data||'';
export const fileBytes=a=>Number.isFinite(a?.size)?a.size:isLegacyBlob(a)?blobBytes(a.data):0;
export const fileSizeLabel=a=>formatSize(fileBytes(a));
const kindOf=a=>{const t=String(a?.type||a?.mime||'').toLowerCase(),n=String(a?.name||'').toLowerCase();
 if(t.startsWith('image/'))return 'image';if(t.startsWith('video/'))return 'video';if(t.startsWith('audio/'))return 'audio';if(t==='application/pdf'||n.endsWith('.pdf'))return 'pdf';return 'other';};
export function badgeText(a){const n=String(a?.name||''),i=n.lastIndexOf('.'),ext=i>0?n.slice(i+1).toUpperCase().slice(0,4):'';const k=kindOf(a);return ext||({image:'IMG',video:'VID',audio:'AUD',pdf:'PDF'}[k]||'FILE');}
// A thumbnail for images, PDFs and videos (made at upload), otherwise the type badge.
export function fileThumbHTML(a,cls=''){
 const k=kindOf(a);
 if(isStoredFile(a)&&['image','pdf','video'].includes(k))return `<img class="${esc(cls)}" data-file-thumb data-name="${esc(a.name)}" data-type="${esc(a.type||'')}" src="${esc(thumbUrl(a.fileId))}" alt="${esc(a.name)}" loading="lazy" decoding="async">`;
 if(isLegacyBlob(a)&&k==='image')return `<img class="${esc(cls)}" data-file-thumb data-name="${esc(a.name)}" src="${esc(a.data)}" alt="${esc(a.name)}" loading="lazy">`;
 return `<span class="file-badge ${esc(cls)} kind-${k}" title="${esc(a.name)}">${esc(badgeText(a))}</span>`;
}
// The object Part L's viewer receives for each file.
export function viewerFile(a){
 return {id:isStoredFile(a)?a.fileId:a?.id||null,attachmentId:a?.id||null,name:a?.name||'File',mime:a?.type||a?.mime||'',size:fileBytes(a),
  url:fileSrc(a),downloadUrl:fileHref(a),thumbUrl:isStoredFile(a)?thumbUrl(a.fileId):null,createdBy:a?.by||null,createdAt:a?.at||null,legacy:isLegacyBlob(a)};
}
export function openFiles(list,index=0){const files=(list||[]).filter(Boolean).map(viewerFile);if(!files.length)return;return openFileViewer(files,Math.max(0,Math.min(index,files.length-1)));}
// A row attachment for a stored file (id === fileId).
export const attachmentFor=(rec,{columnId=null,by=ctx.user?.()||''}={})=>({id:rec.id,fileId:rec.id,name:rec.name,type:rec.mime,size:rec.size,at:rec.createdAt||new Date().toISOString(),by,...(columnId?{columnId}:{})});

// ---- thumbnails, made here from the chosen file ----
const THUMB=480;
function canvasBlob(draw,w,h){
 const k=Math.min(1,THUMB/Math.max(w,h)),cw=Math.max(1,Math.round(w*k)),ch=Math.max(1,Math.round(h*k)),c=document.createElement('canvas');c.width=cw;c.height=ch;
 const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,cw,ch);draw(g,cw,ch);
 return new Promise(ok=>c.toBlob(b=>ok(b),'image/jpeg',0.82));
}
const withTimeout=(p,ms)=>Promise.race([p,new Promise(ok=>setTimeout(()=>ok(null),ms))]);
async function imageThumb(file){
 if(file.size>80*1024*1024)return null;
 let bmp=null;try{bmp=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{}
 if(bmp){const b=await canvasBlob((g,w,h)=>g.drawImage(bmp,0,0,w,h),bmp.width,bmp.height);bmp.close?.();return b;}
 const url=URL.createObjectURL(file);try{const img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=bad;i.src=url;});return await canvasBlob((g,w,h)=>g.drawImage(img,0,0,w,h),img.naturalWidth,img.naturalHeight);}catch{return null;}finally{URL.revokeObjectURL(url);}
}
async function videoThumb(file){
 const url=URL.createObjectURL(file),v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='metadata';v.src=url;
 try{
  await new Promise((ok,bad)=>{v.onloadedmetadata=ok;v.onerror=bad;});
  const t=Math.min(1,(v.duration||0)/10);await new Promise((ok,bad)=>{v.onseeked=ok;v.onerror=bad;v.currentTime=t||0.01;});
  if(!v.videoWidth)return null;return await canvasBlob((g,w,h)=>g.drawImage(v,0,0,w,h),v.videoWidth,v.videoHeight);
 }catch{return null;}finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
}
let pdfjs=null;
async function pdfThumb(file){
 if(file.size>150*1024*1024)return null;
 try{
  pdfjs||=await import('/vendor/pdfjs/pdf.min.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.min.mjs';
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false}),doc=await task.promise;
  try{const page=await doc.getPage(1),vp1=page.getViewport({scale:1}),scale=Math.min(2,THUMB/Math.max(vp1.width,vp1.height)),vp=page.getViewport({scale});
   const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
   await page.render({canvasContext:g,canvas:c,viewport:vp}).promise;return await new Promise(ok=>c.toBlob(b=>ok(b),'image/jpeg',0.82));}
  finally{task.destroy?.();}
 }catch{return null;}
}
export async function makeThumbnail(file){
 const k=kindOf({name:file.name,type:file.type});
 return withTimeout(k==='image'?imageThumb(file):k==='video'?videoThumb(file):k==='pdf'?pdfThumb(file):Promise.resolve(null),15000);
}

// ---- progress tray ----
const active=new Map();let tray=null,seq=0;
function paintTray(){
 if(!active.size){tray?.remove();tray=null;return;}
 if(!tray){tray=document.createElement('section');tray.className='upload-tray';tray.setAttribute('aria-live','polite');tray.setAttribute('aria-label','Uploads');document.body.append(tray);
  tray.addEventListener('click',e=>{const b=e.target.closest('[data-upload-cancel]');if(b)active.get(Number(b.dataset.uploadCancel))?.cancel();});}
 const items=[...active.values()],done=items.reduce((n,x)=>n+x.sent,0),total=items.reduce((n,x)=>n+x.size,0);
 tray.innerHTML=`<header><b>Uploading ${items.length} file${items.length===1?'':'s'}</b><span>${total?Math.floor(done/total*100):0}%</span></header>`+items.map(x=>`<div class="upload-item${x.error?' failed':''}"><div class="upload-line"><span class="upload-name" title="${esc(x.name)}">${esc(x.name)}</span><span class="upload-meta">${x.error?esc(x.error):x.note?esc(x.note):`${formatSize(x.sent)} of ${formatSize(x.size)}`}</span><button type="button" class="upload-cancel" data-upload-cancel="${x.n}" aria-label="Cancel ${esc(x.name)}">×</button></div><progress max="${x.size||1}" value="${x.sent}" aria-label="${esc(x.name)}"></progress></div>`).join('');
}
let paintQueued=false;const repaint=()=>{if(paintQueued)return;paintQueued=true;requestAnimationFrame(()=>{paintQueued=false;paintTray();});};

// ---- uploading ----
const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
// FLD-01: no signal is not a failure. The file stays in the upload list, marked as waiting, and is sent when the
// browser is back online (or a later try gets through). Cancelling still works.
const isOffline=e=>e instanceof TypeError||e?.network===true;
const untilOnline=ms=>new Promise(ok=>{const t=setTimeout(done,ms);function done(){clearTimeout(t);removeEventListener('online',done);ok();}addEventListener('online',done);});
async function whenOnline(job,fn){for(let n=0;;n++){if(job.cancelled)throw Object.assign(Error('Cancelled'),{cancelled:true});try{const x=await fn();if(job.note.startsWith('Offline'))job.note='';return x;}catch(e){if(!isOffline(e)||job.cancelled)throw e;job.note='Offline · will upload when the connection returns';repaint();await untilOnline(Math.min(15000,1000*2**Math.min(n,4)));}}}
async function api(method,url,body){const r=await fetch(url,{method,headers:headers(body!==undefined?{'Content-Type':'application/json'}:{}),body:body!==undefined?JSON.stringify(body):undefined});const x=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(x.error||`Upload failed (${r.status})`),{status:r.status,data:x});return x;}
// One chunk with upload progress (fetch can't report it). Resolves {status, body}.
function putChunk(id,offset,blob,onProgress,job){
 return new Promise((ok,bad)=>{const x=new XMLHttpRequest();job.xhr=x;x.open('PUT',`/api/uploads/${id}?offset=${offset}`);for(const [k,v] of Object.entries(headers({'Content-Type':'application/octet-stream'})))x.setRequestHeader(k,v);
  x.upload.onprogress=e=>onProgress(e.loaded);x.onload=()=>{let b={};try{b=JSON.parse(x.responseText||'{}');}catch{}ok({status:x.status,body:b});};x.onerror=()=>bad(Object.assign(Error('The connection dropped.'),{network:true}));x.onabort=()=>bad(Object.assign(Error('Cancelled'),{cancelled:true}));x.send(blob);});
}
// Uploads one File. target: {sheetId,rowId?,columnId?}. Returns the stored file record (with thumbUrl when one was made).
export async function uploadFile(file,target,{onProgress=()=>{}}={}){
 const job={n:++seq,name:file.name,size:file.size,sent:0,error:'',note:'',xhr:null,cancelled:false,id:null};
 job.cancel=()=>{job.cancelled=true;job.xhr?.abort();};
 active.set(job.n,job);repaint();
 try{
  const start=await whenOnline(job,()=>api('POST','/api/uploads',{name:file.name,size:file.size,...target}));job.id=start.id;
  const chunk=start.chunkBytes||8*1024*1024;let offset=0,failures=0;
  while(offset<file.size){
   if(job.cancelled)throw Object.assign(Error('Cancelled'),{cancelled:true});
   const end=Math.min(file.size,offset+chunk);
   try{
    const r=await putChunk(start.id,offset,file.slice(offset,end),loaded=>{job.sent=offset+loaded;onProgress(job.sent,file.size);repaint();},job);
    if(r.status===200){offset=r.body.offset;failures=0;job.note='';}
    else if(r.status===409&&Number.isFinite(r.body.offset))offset=r.body.offset;
    else if(r.status>=500||r.status===400&&Number.isFinite(r.body.offset)){throw Object.assign(Error(r.body.error||'Server error'),{network:true});}
    else throw Object.assign(Error(r.body.error||`Upload failed (${r.status})`),{status:r.status});
   }catch(e){
    if(!e.network||job.cancelled)throw e;
    if(navigator.onLine===false){job.note='Offline · will upload when the connection returns';repaint();await untilOnline(60000);}
    else{if(++failures>8)throw Error('The connection keeps dropping. Try again later.');job.note=`Connection lost, retrying (${failures})…`;repaint();await wait(Math.min(15000,800*2**failures));}
    try{const s=await whenOnline(job,()=>api('GET',`/api/uploads/${start.id}`));offset=s.offset;}catch(e2){if(e2.status===404||e2.status===410)throw Error('The upload expired. Try again.');if(e2.cancelled)throw e2;}
   }
   job.sent=offset;repaint();
  }
  job.note='Finishing…';repaint();
  const rec=await whenOnline(job,()=>api('POST',`/api/uploads/${start.id}/complete`,{}));
  // A thumbnail made here, sent alongside (never needed for the upload to count).
  try{const t=await makeThumbnail(file);if(t){const r=await fetch(`/api/files/${rec.id}/thumb`,{method:'PUT',headers:headers({'Content-Type':t.type||'image/jpeg'}),body:t});if(r.ok){rec.hasThumb=true;rec.thumbUrl=thumbUrl(rec.id);}}}catch{}
  return rec;
 }catch(e){
  if(job.id)fetch(`/api/uploads/${job.id}`,{method:'DELETE',headers:headers()}).catch(()=>{});
  if(e.cancelled)throw Object.assign(Error(`Cancelled ${file.name}`),{cancelled:true});
  throw e;
 }finally{active.delete(job.n);repaint();}
}
// Uploads several files (2 at a time). rules: {accept, maxBytes, max}. Returns {files:[records], problems:[text]}.
export async function uploadFiles(list,target,rules={}){
 const cfg=await filesConfig(),limit=Math.min(cfg.maxBytes,rules.maxBytes||Infinity),problems=[],ok=[];
 let files=[...list].filter(f=>{if(rules.accept&&!acceptMatches(rules.accept,{name:f.name,mime:f.type})){problems.push(`${f.name} isn’t a type this column takes.`);return false;}if(f.size>limit){problems.push(`${f.name} is ${formatSize(f.size)}; the limit is ${formatSize(limit)}.`);return false;}return true;});
 if(rules.max!=null&&files.length>rules.max){problems.push(`Only ${rules.max} more file${rules.max===1?'':'s'} fit in this cell.`);files=files.slice(0,Math.max(0,rules.max));}
 const queue=files.map((f,i)=>({f,i})),results=new Array(files.length);
 const worker=async()=>{for(let x=queue.shift();x;x=queue.shift()){try{results[x.i]=await uploadFile(x.f,target);}catch(e){if(!e.cancelled)problems.push(`${x.f.name}: ${e.message}`);}}};
 await Promise.all([worker(),worker()]);
 for(const r of results)if(r)ok.push(r);
 if(problems.length&&!rules.quiet)ctx.toast?.(problems.slice(0,3).join(' ')+(problems.length>3?` (+${problems.length-3} more)`:''));
 return {files:ok,problems};
}
// One file as a row attachment (the row Files panel, the row dialog, proofs).
export async function uploadAttachment(file,target){
 if(!file)throw Error('Choose a file first.');
 if(!target?.sheetId)throw Error('Open a sheet first.');
 const {files,problems}=await uploadFiles([file],target,{quiet:true});
 if(!files.length)throw Error(problems[0]||'The file was not uploaded.');
 return attachmentFor(files[0]);
}
// Files dropped or pasted: the File objects in a DataTransfer / ClipboardEvent.
export const droppedFiles=dt=>[...(dt?.files||[])].filter(f=>f&&f.size>=0);
