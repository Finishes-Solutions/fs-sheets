// v0.15 files: the browser module (public/files.mjs) — what cells show, what the viewer gets, and the chunked,
// resumable upload against the real server (with a minimal XMLHttpRequest/document stand-in).
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {startServer} from './helpers/files-server.mjs';

const root=path.resolve(import.meta.dirname,'..');
// Browser modules import /lib/… from the site root.
registerHooks({resolve(spec,ctx,next){if(spec.startsWith('/lib/'))return next(pathToFileURL(path.join(root,spec)).href,ctx);return next(spec,ctx);}});
const ID='11111111-1111-4111-8111-111111111111';

test('cells, badges and the viewer get the right file data; old data: files still work',async()=>{
 const m=await import('../public/files.mjs');
 const stored={id:ID,fileId:ID,name:'Pour 3.JPG',type:'image/jpeg',size:2048,by:'Ana',at:'2026-12-01T10:00:00Z'};
 assert.equal(m.fileSrc(stored),'/api/files/'+ID);assert.equal(m.fileHref(stored),'/api/files/'+ID+'?download=1');
 assert.match(m.fileThumbHTML(stored,'field-thumb'),/<img class="field-thumb" data-file-thumb .*src="\/api\/files\/1111.*\/thumb"/);
 assert.match(m.fileThumbHTML({...stored,name:'plan.dwg',type:'image/vnd.dwg'}),/<img/,'image types get the thumbnail URL (falls back to the badge)');
 assert.match(m.fileThumbHTML({...stored,name:'specs.zip',type:'application/zip'}),/class="file-badge  kind-other"[^>]*>ZIP</);
 assert.match(m.fileThumbHTML({...stored,name:'walk.mp4',type:'video/mp4'}),/<img/);
 assert.equal(m.badgeText({name:'Budget.xlsx'}),'XLSX');assert.equal(m.badgeText({name:'noext',type:'application/pdf'}),'PDF');
 const legacy={id:'a',name:'old.png',type:'image/png',data:'data:image/png;base64,iVBORw0KGgo='};
 assert.equal(m.fileSrc(legacy),legacy.data);assert.equal(m.fileSizeLabel(legacy),'8 B');
 const v=m.viewerFile(stored);
 assert.deepEqual(v,{id:ID,attachmentId:ID,name:'Pour 3.JPG',mime:'image/jpeg',size:2048,url:'/api/files/'+ID,downloadUrl:'/api/files/'+ID+'?download=1',thumbUrl:'/api/files/'+ID+'/thumb',createdBy:'Ana',createdAt:'2026-12-01T10:00:00Z',legacy:false});
 assert.equal(m.viewerFile(legacy).legacy,true);
 assert.deepEqual(m.attachmentFor({id:ID,name:'a.pdf',mime:'application/pdf',size:9,createdAt:'t'},{columnId:'cf',by:'Bo'}),{id:ID,fileId:ID,name:'a.pdf',type:'application/pdf',size:9,at:'t',by:'Bo',columnId:'cf'});
 // openFiles hands the list and index to openFileViewer (Part L's viewer; the placeholder opens a tab).
 const opened=[];globalThis.window={open:(...a)=>opened.push(a)};
 m.openFiles([legacy,stored],1);assert.deepEqual(opened,[['/api/files/'+ID,'_blank','noopener']]);
 delete globalThis.window;
});

test('uploadFile/uploadFiles: chunks with progress, column rules checked first, attachment returned',async()=>{
 const srv=await startServer({env:{SHEETS_UPLOAD_CHUNK_MB:'0.25'}});
 const realFetch=globalThis.fetch;
 try{
  // Minimal browser stand-ins.
  globalThis.fetch=(u,o)=>realFetch(typeof u==='string'&&u.startsWith('/')?srv.base+u:u,o);
  globalThis.sessionStorage={getItem:()=>'client-test'};
  globalThis.requestAnimationFrame=cb=>setTimeout(cb,0);
  const el=()=>({setAttribute(){},addEventListener(){},remove(){},append(){},set innerHTML(v){this.html=v;},dataset:{}});
  globalThis.document={createElement:el,body:{append(){}},head:{append(){}},querySelector:()=>null,addEventListener(){}};globalThis.window={addEventListener(){}};
  const puts=[];
  globalThis.XMLHttpRequest=class{constructor(){this.upload={};this.h={};}open(m,u){this.m=m;this.u=u;}setRequestHeader(k,v){this.h[k]=v;}abort(){this.onabort?.();}
   async send(blob){const buf=Buffer.from(await blob.arrayBuffer());puts.push([this.u,buf.length]);this.upload.onprogress?.({loaded:buf.length});try{const r=await realFetch(srv.base+this.u,{method:this.m,headers:this.h,body:buf});this.status=r.status;this.responseText=await r.text();this.onload();}catch{this.onerror();}}};
  const m=await import('../public/files.mjs');
  const st=(await srv.api('GET','/api/state')).body,s=st.state.sheets[0],r=s.rows[0];
  const bytes=Buffer.alloc(700*1024,3);const progress=[];
  const rec=await m.uploadFile(new File([bytes],'scan.bin'),{sheetId:s.id,rowId:r.id},{onProgress:(n,t)=>progress.push([n,t])});
  assert.equal(rec.size,bytes.length);assert.equal(puts.length,3,'0.25 MB chunks: '+JSON.stringify(puts));assert.deepEqual(progress.at(-1),[bytes.length,bytes.length]);
  assert.ok(Buffer.from(await (await realFetch(srv.base+rec.url)).arrayBuffer()).equals(bytes));
  // uploadFiles checks the column's rules before sending anything.
  const toasts=[];m.initFiles({toast:t=>toasts.push(t),user:()=>'Ana'});
  const out=await m.uploadFiles([new File(['x'],'a.zip'),new File([Buffer.alloc(10)],'b.png',{type:'image/png'}),new File(['y'],'c.png',{type:'image/png'})],{sheetId:s.id,rowId:r.id},{accept:'image/*',max:1});
  assert.equal(out.files.length,1);assert.equal(out.files[0].name,'b.png');assert.equal(out.problems.length,2,out.problems.join(' | '));assert.equal(toasts.length,1);
  const att=await m.uploadAttachment(new File(['hello'],'hello.txt'),{sheetId:s.id,rowId:r.id});
  assert.deepEqual([att.name,att.type,att.size,att.by,att.id===att.fileId],['hello.txt','text/plain',5,'Ana',true]);
  await assert.rejects(()=>m.uploadAttachment(new File(['x'],'x.txt'),{sheetId:'missing'}),/Choose the sheet/);
 }finally{globalThis.fetch=realFetch;for(const k of ['sessionStorage','requestAnimationFrame','document','XMLHttpRequest','window'])delete globalThis[k];await srv.stop();}
});
