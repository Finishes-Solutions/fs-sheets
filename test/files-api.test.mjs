// v0.15 files: uploads (resumable + streaming), downloads (Range, ETag, safe types), thumbnails, the Files column,
// soft delete through Trash, Undo, audit, through the real server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {startServer,upload} from './helpers/files-server.mjs';
import {diffState} from '../lib/state-patch.mjs';

const PNG=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52]);
const H={'X-Sheets-Client':'files-test'};

test('resumable upload: chunks, wrong offsets, a dropped connection, completion, Range download',async()=>{
 const srv=await startServer();
 try{
  let st=(await srv.api('GET','/api/state')).body;const s=st.state.sheets[0],r=s.rows[0];
  assert.deepEqual(Object.keys((await srv.api('GET','/api/files/config')).body).sort(),['chunkBytes','maxBytes','storage']);
  const bytes=Buffer.alloc(300000);for(let i=0;i<bytes.length;i++)bytes[i]=(i*7)%251;
  const start=await srv.api('POST','/api/uploads',{name:'survey.bin',size:bytes.length,sheetId:s.id,rowId:r.id},H);
  assert.equal(start.status,200);assert.equal(start.body.offset,0);const id=start.body.id;
  let x=await srv.api('PUT',`/api/uploads/${id}?offset=0`,bytes.subarray(0,100000),H);assert.deepEqual(x.body,{offset:100000,size:bytes.length});
  x=await srv.api('PUT',`/api/uploads/${id}?offset=0`,bytes.subarray(0,10),H);assert.equal(x.status,409);assert.equal(x.body.offset,100000,'a repeated chunk is refused with the real offset');
  assert.equal((await srv.api('PUT',`/api/uploads/${id}?offset=100000`,bytes.subarray(100000),{...H,'X-Sheets-Client':'someone-else'})).status,404,'only the uploader can add to it');
  // A connection that drops half-way through a chunk: the bytes that arrived count; resume from there.
  await new Promise(resolve=>{const req=http.request(`${srv.base}/api/uploads/${id}?offset=100000`,{method:'PUT',headers:{...H,'Content-Type':'application/octet-stream','Content-Length':100000}});req.on('error',()=>resolve());req.write(bytes.subarray(100000,150000),()=>setTimeout(()=>{req.destroy();setTimeout(resolve,200);},100));});
  const at=(await srv.api('GET',`/api/uploads/${id}`,undefined,H)).body.offset;assert.ok(at>100000&&at<=150000,'resumes after the dropped chunk at '+at);
  assert.equal((await srv.api('POST',`/api/uploads/${id}/complete`,{},H)).status,409,'not finished yet');
  x=await srv.api('PUT',`/api/uploads/${id}?offset=${at}`,bytes.subarray(at),H);assert.equal(x.body.offset,bytes.length);
  assert.equal((await srv.api('PUT',`/api/uploads/${id}?offset=${bytes.length}`,Buffer.from('extra'),H)).status,413,'nothing past the declared size');
  const f=(await srv.api('POST',`/api/uploads/${id}/complete`,{},H)).body;
  assert.equal(f.size,bytes.length);assert.equal(f.sha256,createHash('sha256').update(bytes).digest('hex'),'hash still right after the resume');assert.equal(f.mime,'application/octet-stream');
  assert.equal((await srv.api('GET',`/api/uploads/${id}`,undefined,H)).status,404,'the upload session is gone once complete');
  // Download: whole, ranges, suffix range, bad range, HEAD, ETag.
  let g=await fetch(srv.base+f.url);assert.equal(g.status,200);assert.ok(Buffer.from(await g.arrayBuffer()).equals(bytes));
  assert.equal(g.headers.get('accept-ranges'),'bytes');assert.match(g.headers.get('content-disposition'),/^attachment; filename="survey.bin"/,'unknown types download');
  g=await fetch(srv.base+f.url,{headers:{Range:'bytes=1000-1999'}});assert.equal(g.status,206);assert.equal(g.headers.get('content-range'),`bytes 1000-1999/${bytes.length}`);assert.ok(Buffer.from(await g.arrayBuffer()).equals(bytes.subarray(1000,2000)));
  g=await fetch(srv.base+f.url,{headers:{Range:'bytes=-10'}});assert.equal(g.status,206);assert.ok(Buffer.from(await g.arrayBuffer()).equals(bytes.subarray(-10)));
  g=await fetch(srv.base+f.url,{headers:{Range:`bytes=${bytes.length}-`}});assert.equal(g.status,416);assert.equal(g.headers.get('content-range'),`bytes */${bytes.length}`);
  g=await fetch(srv.base+f.url,{method:'HEAD'});assert.equal(g.headers.get('content-length'),String(bytes.length));
  g=await fetch(srv.base+f.url,{headers:{'If-None-Match':`"${f.sha256}"`}});assert.equal(g.status,304);
  assert.equal((await srv.api('GET','/api/files/00000000-0000-4000-8000-000000000000')).status,404);
  // Cancelling an upload removes it.
  const c=await srv.api('POST','/api/uploads',{name:'x.txt',size:5,sheetId:s.id},H);assert.equal((await srv.api('DELETE',`/api/uploads/${c.body.id}`,undefined,H)).status,200);assert.equal((await srv.api('GET',`/api/uploads/${c.body.id}`,undefined,H)).status,404);
  assert.equal((await srv.api('POST','/api/uploads',{name:'x',size:5,sheetId:'nope'},H)).status,400,'needs a real sheet');
 }finally{await srv.stop();}
});

test('streaming multipart upload, safe types, thumbnails, Files column rules and size limit',async()=>{
 const srv=await startServer({env:{SHEETS_MAX_FILE_MB:'1'}});
 try{
  let st=(await srv.api('GET','/api/state')).body;const s0=st.state.sheets[0];
  // A Files column that takes images and PDFs up to 0.5 MB.
  {const next=structuredClone(st.state);next.sheets[0].columns.push({id:'cf',name:'Photos',type:'image',options:[],formula:'',width:160,hidden:false,maxImages:5,fileTypes:'image/*,.pdf',maxFileMB:0.5});
   const x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'Files column'},H);assert.equal(x.status,200,x.text);}
  st=(await srv.api('GET','/api/state')).body;const s=st.state.sheets[0],r=s.rows[0];
  const fd=new FormData();fd.append('a',new Blob([PNG]),'photo.jpg');fd.append('b',new Blob(['<!doctype html><script>alert(1)</script>']),'notes.txt');
  let x=await srv.api('POST',`/api/files?sheetId=${s.id}&rowId=${r.id}`,fd,H);assert.equal(x.status,200,x.text);
  const [png,html]=x.body.files;assert.equal(png.mime,'image/png');assert.equal(html.mime,'text/html');assert.ok(png.thumbUrl,'images are their own thumbnail until one is made');
  let g=await fetch(srv.base+png.url);assert.equal(g.headers.get('content-type'),'image/png');assert.match(g.headers.get('content-disposition'),/^inline/);assert.equal(g.headers.get('x-content-type-options'),'nosniff');assert.match(g.headers.get('content-security-policy'),/sandbox/);
  g=await fetch(srv.base+html.url);assert.match(g.headers.get('content-disposition'),/^attachment/,'HTML never shows as a page of this site');assert.equal(g.headers.get('content-type'),'text/html');
  g=await fetch(srv.base+png.url+'?download=1');assert.match(g.headers.get('content-disposition'),/^attachment; filename="photo.jpg"/);
  // Raw-body upload with X-File-Name.
  x=await srv.api('POST',`/api/files?sheetId=${s.id}`,Buffer.from('a,b\n1,2\n'),{...H,'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent('löss data.csv')});assert.equal(x.status,200,x.text);
  assert.equal(x.body.files[0].name,'löss data.csv');assert.equal(x.body.files[0].mime,'text/csv');
  g=await fetch(srv.base+x.body.files[0].url);assert.equal(g.headers.get('content-type'),'text/plain; charset=utf-8','text shows as plain text');
  // Thumbnails made by the browser.
  assert.equal((await srv.api('PUT',`/api/files/${html.id}/thumb`,Buffer.from('not an image'),H)).status,415);
  x=await srv.api('PUT',`/api/files/${html.id}/thumb`,PNG,{...H,'Content-Type':'image/png'});assert.equal(x.status,200);
  g=await fetch(srv.base+`/api/files/${html.id}/thumb`);assert.equal(g.status,200);assert.equal(g.headers.get('content-type'),'image/png');
  assert.equal((await srv.api('GET',`/api/files/${html.id}/meta`)).body.hasThumb,true);
  assert.equal((await fetch(srv.base+`/api/files/${x.body.files?.[0]?.id||png.id}/thumb`)).status,200);
  // Column rules: allowed types and the column's own size limit; the server limit (1 MB here) for everything.
  x=await upload(srv,{name:'data.zip',bytes:Buffer.from([0x50,0x4b,0x03,0x04,1,2,3]),sheetId:s.id,rowId:r.id,columnId:'cf',headers:H});assert.equal(x.status,415,x.text);
  x=await upload(srv,{name:'renamed.pdf',bytes:Buffer.from([0x50,0x4b,0x03,0x04,1,2,3]),sheetId:s.id,rowId:r.id,columnId:'cf',headers:H});assert.equal(x.status,200,'a .pdf name is allowed by the name rule even if the bytes are a ZIP: '+x.text);
  assert.equal((await srv.api('POST','/api/uploads',{name:'big.png',size:600*1024,sheetId:s.id,columnId:'cf'},H)).status,413,'over the column limit');
  assert.equal((await srv.api('POST','/api/uploads',{name:'big.bin',size:2*1024*1024,sheetId:s.id},H)).status,413,'over SHEETS_MAX_FILE_MB');
  const fd2=new FormData();fd2.append('a',new Blob([Buffer.alloc(1.5*1024*1024)]),'too-big.bin');
  x=await srv.api('POST',`/api/files?sheetId=${s.id}`,fd2,H);assert.equal(x.status,413,x.text);
  const list=(await srv.api('GET',`/api/files?sheetId=${s.id}`)).body.files.map(f=>f.name).sort();
  assert.deepEqual(list,['löss data.csv','notes.txt','photo.jpg','renamed.pdf'],'refused files are not kept');
  assert.equal((await srv.api('POST',`/api/files?sheetId=${s.id}`,fd,{...H,Origin:'http://evil.example'})).status,403);
 }finally{await srv.stop();}
});

test('Files cells and row attachments: remove goes to Trash, Undo and Restore bring it back, audited',async()=>{
 const srv=await startServer();
 try{
  let st=(await srv.api('GET','/api/state')).body;
  {const next=structuredClone(st.state);next.sheets[0].columns.push({id:'cf',name:'Files',type:'image',options:[],formula:'',width:160,hidden:false,maxImages:5});const x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'Files column'},H);assert.equal(x.status,200,x.text);}
  st=(await srv.api('GET','/api/state')).body;const s=st.state.sheets[0],r=s.rows[0];
  const f=(await upload(srv,{name:'pour.png',bytes:PNG,sheetId:s.id,rowId:r.id,columnId:'cf',headers:H})).body;
  const g=(await upload(srv,{name:'notes.txt',bytes:Buffer.from('hello'),sheetId:s.id,rowId:r.id,headers:H})).body;
  // The browser adds them to the row: attachment id === file id; the Files cell lists it.
  let next=structuredClone(st.state);const rr=next.sheets[0].rows[0];
  rr.attachments.push({id:f.id,fileId:f.id,name:f.name,type:f.mime,size:f.size,columnId:'cf'},{id:g.id,fileId:g.id,name:g.name,type:g.mime,size:g.size});rr.cells.cf=[f.id];
  let x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'Added files'},H);assert.equal(x.status,200,x.text);
  st=(await srv.api('GET','/api/state')).body;
  // Invalid references are refused.
  {const bad=structuredClone(st.state);bad.sheets[0].rows[0].attachments.push({id:'z',name:'z',fileId:'../../etc'});assert.equal((await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,bad),label:'bad'},H)).status,400);}
  // Remove from the cell (as the Files manager does): off the row, into Trash, file soft-deleted.
  next=structuredClone(st.state);next.sheets[0].rows[0].cells.cf=[];next.sheets[0].rows[0].attachments=next.sheets[0].rows[0].attachments.filter(a=>a.id!==f.id);
  x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'Removed pour.png'},H);assert.equal(x.status,200,x.text);
  assert.ok((await srv.api('GET',`/api/files/${f.id}/meta`)).body.deletedAt,'soft-deleted');
  let trash=(await srv.api('GET','/api/trash')).body.items;let item=trash.find(t=>t.kind==='file');
  assert.equal(item.name,'pour.png');assert.equal(item.itemId,f.id);assert.equal(item.blocked,null);
  // Undo puts it back and un-deletes it; the trash entry goes.
  st=(await srv.api('GET','/api/state')).body;
  x=await srv.api('POST','/api/undo',{revision:st.revision},H);assert.equal(x.status,200,x.text);
  assert.equal((await srv.api('GET',`/api/files/${f.id}/meta`)).body.deletedAt,null);
  assert.ok(!(await srv.api('GET','/api/trash')).body.items.some(t=>t.kind==='file'));
  st=(await srv.api('GET','/api/state')).body;assert.deepEqual(st.state.sheets[0].rows[0].cells.cf,[f.id]);
  // DELETE /api/files/:id does the same from the server side; Restore from Trash puts it back in its cell.
  x=await srv.api('DELETE',`/api/files/${f.id}`,undefined,H);assert.equal(x.status,200,x.text);
  st=(await srv.api('GET','/api/state')).body;assert.deepEqual(st.state.sheets[0].rows[0].cells.cf,[]);assert.ok(!st.state.sheets[0].rows[0].attachments.some(a=>a.fileId===f.id));
  item=(await srv.api('GET','/api/trash')).body.items.find(t=>t.kind==='file');
  x=await srv.api('POST',`/api/trash/${item.id}/restore`,{},H);assert.equal(x.status,200,x.text);
  st=(await srv.api('GET','/api/state')).body;assert.deepEqual(st.state.sheets[0].rows[0].cells.cf,[f.id]);assert.equal((await srv.api('GET',`/api/files/${f.id}/meta`)).body.deletedAt,null);
  // A file on no row: DELETE puts it straight in Trash; Restore un-deletes it.
  const loose=(await upload(srv,{name:'loose.txt',bytes:Buffer.from('x'),sheetId:s.id,headers:H})).body;
  assert.equal((await srv.api('DELETE',`/api/files/${loose.id}`,undefined,H)).status,200);assert.ok((await srv.api('GET',`/api/files/${loose.id}/meta`)).body.deletedAt);
  item=(await srv.api('GET','/api/trash')).body.items.find(t=>t.itemId===loose.id);x=await srv.api('POST',`/api/trash/${item.id}/restore`,{},H);assert.equal(x.status,200,x.text);assert.ok(x.body.state,'the browser gets the state back like any restore');
  assert.equal((await srv.api('GET',`/api/files/${loose.id}/meta`)).body.deletedAt,null);
  // Delete forever purges the bytes.
  assert.equal((await srv.api('DELETE',`/api/files/${loose.id}`,undefined,H)).status,200);item=(await srv.api('GET','/api/trash')).body.items.find(t=>t.itemId===loose.id);
  assert.equal((await srv.api('POST',`/api/trash/${item.id}/delete`,{},H)).status,200);
  await new Promise(r=>setTimeout(r,200));assert.equal((await srv.api('GET',`/api/files/${loose.id}`)).status,404);
  // Audit trail.
  const audit=(await srv.api('GET','/api/audit?limit=200')).body.entries.map(e=>e.action);
  for(const a of ['file.upload','file.remove','file.restore'])assert.ok(audit.includes(a),a+' in '+[...new Set(audit)].join(','));
 }finally{await srv.stop();}
});
