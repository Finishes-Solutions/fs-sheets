// v0.15 files: lib/file-store.mjs (the shared async API of docs/V015-CONTRACT.md) and lib/files-state.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {testDb} from './helpers/pg.mjs';// v0.15 J: Postgres
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable,PassThrough} from 'node:stream';
import {createHash} from 'node:crypto';
import {createLocalStorage,StoredFileMissingError} from '../lib/storage/index.mjs';
import * as fileStore from '../lib/file-store.mjs';
import {createFileStore,setFileStore,maxFileBytes} from '../lib/file-store.mjs';
import {validAttachment,validProofFile,legacyBlobs,applyMoved,decodeDataUrl,referencedFileIds,fileSheets,removeFileRefs,planFileTrash,addedFileIds,restoreFileRef,acceptMatches,formatSize,blobBytes} from '../lib/files-state.mjs';
import {planTrash,addedIds,restoreItem} from '../lib/trash-state.mjs';
import {validateProofs} from '../lib/proofs.mjs';

const read=async s=>{const parts=[];for await(const c of s)parts.push(c);return Buffer.concat(parts);};
const PNG=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13]);
async function setup(){const dir=await mkdtemp(path.join(os.tmpdir(),'sheets-fs-'));const db=await testDb();const storage=createLocalStorage({root:dir});return {dir,db,storage,store:createFileStore({db,storage}),done:()=>rm(dir,{recursive:true,force:true})};}

test('put/stat/openRead: streamed, hashed, typed from the bytes, with ranges',async()=>{
 const {store,done}=await setup();
 try{
  const body=Buffer.concat([PNG,Buffer.alloc(100000,7)]);
  const f=await store.put({name:'site photo.jpg',mime:'text/html',sheetId:'s1',rowId:'r1',columnId:'c1',by:{id:'u1',name:'Ana'}},Readable.from([body.subarray(0,5000),body.subarray(5000)]));
  assert.match(f.id,/^[0-9a-f-]{36}$/);assert.equal(f.mime,'image/png','the claimed type is ignored');assert.equal(f.size,body.length);
  assert.equal(f.sha256,createHash('sha256').update(body).digest('hex'));
  const s=await store.stat(f.id);
  assert.deepEqual([s.name,s.sheetId,s.rowId,s.columnId,s.createdBy,s.deletedAt,s.meta.createdById],['site photo.jpg','s1','r1','c1','Ana',null,'u1']);
  assert.ok((await read(await store.openRead(f.id))).equals(body));
  assert.ok((await read(await store.openRead(f.id,{start:8,end:11}))).equals(body.subarray(8,12)));
  assert.equal(await store.stat('nope'),null);
  await assert.rejects(()=>store.openRead('00000000-0000-0000-0000-000000000000'),StoredFileMissingError);
  assert.equal((await store.put({name:'../../etc/passwd',by:'x'},Readable.from([Buffer.from('x')]))).name,'..-..-etc-passwd'.replace(/^\.+/,''),'names cannot be paths');
 }finally{await done();}
});

test('a file over the size limit is refused and leaves nothing stored',async()=>{
 const {store,dir,db,done}=await setup();
 try{
  await assert.rejects(()=>store.put({name:'big.bin',by:'x'},Readable.from([Buffer.alloc(600),Buffer.alloc(600)]),{maxBytes:1000}),e=>e.status===413);
  assert.equal((await db.get('SELECT count(*) n FROM files')).n,0);
  const left=await readdir(path.join(dir,'files')).catch(()=>[]);for(const d of left)assert.deepEqual(await readdir(path.join(dir,'files',d)),[]);
  // An aborted source too.
  const src=new PassThrough();setTimeout(()=>src.destroy(Error('gone')),5);src.write('abc');
  await assert.rejects(()=>store.put({name:'x',by:'x'},src),/gone/);
  assert.equal((await db.get('SELECT count(*) n FROM files')).n,0);
  assert.equal(maxFileBytes({}),2048*1024*1024);assert.equal(maxFileBytes({SHEETS_MAX_FILE_MB:'5'}),5*1024*1024);
 }finally{await done();}
});

test('thumbnails, soft delete, restore, purge, list and preview cache',async()=>{
 const {store,storage,done}=await setup();
 try{
  const a=await store.put({name:'a.png',sheetId:'s1',rowId:'r1',by:'Ana'},Readable.from([PNG]));
  const b=await store.put({name:'b.txt',sheetId:'s1',rowId:'r2',columnId:'c9',by:'Ana'},Readable.from(['hello']));
  await store.put({name:'c.txt',sheetId:'s2',by:'Bo'},Readable.from(['other']));
  assert.equal(await store.thumb(a.id),null);
  await store.setThumb(a.id,Readable.from([PNG]));assert.ok((await read(await store.thumb(a.id))).equals(PNG));assert.equal((await store.stat(a.id)).hasThumb,true);
  assert.deepEqual((await store.list({sheetId:'s1'})).map(f=>f.name),['a.png','b.txt']);
  assert.deepEqual((await store.list({sheetId:'s1',rowId:'r2'})).map(f=>f.name),['b.txt']);
  assert.deepEqual((await store.list({columnId:'c9'})).map(f=>f.name),['b.txt']);
  await store.remove(b.id,{by:'Ana'});const sb=await store.stat(b.id);assert.ok(sb.deletedAt);assert.equal(sb.meta.deletedBy,'Ana');
  assert.deepEqual((await store.list({sheetId:'s1'})).map(f=>f.name),['a.png'],'deleted files are not listed');
  assert.equal((await store.list({sheetId:'s1',includeDeleted:true})).length,2);
  assert.equal((await read(await store.openRead(b.id))).toString(),'hello','soft-deleted bytes stay until purged');
  await store.restore(b.id);assert.equal((await store.stat(b.id)).deletedAt,null);
  assert.equal(await store.cachedPreview(a.id,'html:v1'),null);
  await store.cachePreview(a.id,'html:v1',Buffer.from('<p>preview</p>'));
  assert.equal((await store.cachedPreview(a.id,'html:v1')).toString(),'<p>preview</p>');assert.equal(await store.cachedPreview(a.id,'html:v2'),null);
  const keys=[(await store.stat(a.id)).meta.previews[0],'thumbs/'+a.id];
  assert.equal(await store.purge(a.id),true);assert.equal(await store.stat(a.id),null);
  for(const k of keys)assert.equal(await storage.stat(k),null,'thumb and previews go with the file: '+k);
  assert.equal(await store.purge(a.id),false);
  // The module-level API uses the store set with setFileStore().
  setFileStore(store);const m=await fileStore.put({name:'m.txt',by:'x'},Readable.from(['module']));
  assert.equal((await fileStore.stat(m.id)).name,'m.txt');assert.equal((await read(await fileStore.openRead(m.id,{start:1,end:3}))).toString(),'odu');
  await fileStore.remove(m.id,{by:'x'});assert.ok((await fileStore.stat(m.id)).deletedAt);await fileStore.restore(m.id);await fileStore.purge(m.id);assert.equal(await fileStore.stat(m.id),null);
 }finally{await done();}
});

const ID1='11111111-1111-4111-8111-111111111111',ID2='22222222-2222-4222-8222-222222222222';
const state=()=>({sheets:[{id:'s',name:'Site log',workspaceId:'w',columns:[{id:'t',name:'Task',type:'text'},{id:'f',name:'Files',type:'image'}],rows:[
 {id:'r1',cells:{t:'Pour slab',f:['a1','a2']},comments:[],attachments:[{id:'a1',name:'one.png',type:'image/png',size:3,fileId:ID1,columnId:'f'},{id:'a2',name:'old.jpg',type:'image/jpeg',data:'data:image/jpeg;base64,/9j/'}],proofs:[{id:'p',versions:[{id:'v',file:{name:'brief.txt',type:'text/plain',data:'data:text/plain;base64,YnJpZWY='}}]}]},
 {id:'r2',cells:{t:'Frame'},comments:[],attachments:[]}]}]});

test('files in the state: validation, references, the base64 migration helpers',()=>{
 assert.ok(validAttachment({id:'a',name:'x.png',type:'image/png',size:1,fileId:ID1}));
 assert.ok(validAttachment({id:'a',name:'x',data:'data:,hi'}),'old data: URLs still read');
 for(const bad of [null,{name:'x'},{name:'x',fileId:'not-a-uuid'},{name:5,fileId:ID1},{name:'x',fileId:ID1,size:-1},{name:'x',data:'http://x'}])assert.ok(!validAttachment(bad),JSON.stringify(bad));
 assert.ok(validProofFile({name:'b',type:'text/plain',fileId:ID1,size:5}));assert.ok(!validProofFile({name:'b',type:'text/plain'}));
 validateProofs([{id:'p',name:'P',reviewers:[],versions:[{id:'v',by:'A',at:'2026-01-01T00:00:00Z',file:{name:'b',type:'text/plain',fileId:ID1},comments:[],decisions:[]}]}]);
 const st=state();
 assert.deepEqual([...referencedFileIds(st)],[ID1]);assert.deepEqual([...fileSheets(st).get(ID1)],['s']);
 const blobs=legacyBlobs(st);assert.deepEqual(blobs.map(b=>[b.kind,b.key]),[['attachment','att:s:r1:a2'],['proof','proof:s:r1:p:v']]);
 assert.equal(decodeDataUrl(blobs[1].data).toString(),'brief');assert.equal(decodeDataUrl('data:,a%20b').toString(),'a b');
 const n=applyMoved(st,blobs,new Map([['att:s:r1:a2',{id:ID2,mime:'image/jpeg',size:3}],['proof:s:r1:p:v',{id:ID1,mime:'text/plain',size:5}]]));
 assert.equal(n,2);const r1=st.sheets[0].rows[0];
 assert.deepEqual(r1.attachments[1],{id:'a2',name:'old.jpg',type:'image/jpeg',size:3,fileId:ID2});
 assert.deepEqual(r1.proofs[0].versions[0].file,{name:'brief.txt',type:'text/plain',size:5,fileId:ID1});
 assert.deepEqual(r1.cells.f,['a1','a2'],'Files cells keep pointing at the same attachments');
 assert.equal(legacyBlobs(st).length,0,'nothing left to move: the migration is idempotent');
 const copy=structuredClone(st);assert.equal(removeFileRefs(copy,ID2),1);assert.deepEqual(copy.sheets[0].rows[0].cells.f,['a1']);assert.equal(copy.sheets[0].rows[0].attachments.length,1);
 assert.ok(acceptMatches('image/*,.pdf',{name:'a.PDF',mime:'application/octet-stream'}));assert.ok(acceptMatches('image/*,.pdf',{name:'a',mime:'image/heic'}));assert.ok(!acceptMatches('image/*,.pdf',{name:'a.zip',mime:'application/zip'}));assert.ok(acceptMatches('',{name:'x'}));
 assert.equal(formatSize(1536),'2 KB');assert.equal(formatSize(1.5*1024**3),'1.50 GB');assert.equal(blobBytes('data:text/plain;base64,YnJpZWY='),5);
});

test('a stored file taken off a row goes to Trash; Undo or Restore puts it back in its cell',()=>{
 const prev=state();prev.sheets[0].rows[0].proofs=[];prev.sheets[0].rows[0].attachments.pop();prev.sheets[0].rows[0].cells.f=['a1'];
 const next=structuredClone(prev);const r=next.sheets[0].rows[0];r.attachments=[];r.cells.f=[];
 const entries=planFileTrash(prev,next);
 assert.equal(entries.length,1);const e=entries[0];
 assert.deepEqual([e.kind,e.itemId,e.name,e.sheetId,e.payload.rowId,e.payload.index,e.payload.cells,e.payload.location],['file',ID1,'one.png','s','r1',0,[{columnId:'f',index:0}],'Pour slab · Site log']);
 assert.ok(planTrash(prev,next).some(x=>x.kind==='file'),'part of the Trash plan of every save');
 // Still referenced elsewhere (a proof version uses it): not trashed.
 const kept=structuredClone(next);kept.sheets[0].rows[1].proofs=[{id:'p',versions:[{id:'v',file:{name:'one.png',type:'image/png',fileId:ID1}}]}];
 assert.equal(planFileTrash(prev,kept).length,0);
 // Deleting the whole row is a row trash entry, not a file one.
 const rowGone=structuredClone(prev);rowGone.sheets[0].rows.splice(0,1);assert.equal(planFileTrash(prev,rowGone).length,0);
 // Undo (the attachment comes back) lists the file as added again.
 assert.deepEqual(addedFileIds(next,prev),[ID1]);assert.ok(addedIds(next,prev).includes(ID1));assert.deepEqual(addedFileIds(prev,prev),[]);
 // Restore from Trash: back at its place on the row and in the Files cell.
 const back=structuredClone(next);const res=restoreItem(back,e);
 assert.deepEqual(res,{kind:'file',id:ID1,sheetId:'s',workspaceId:'w'});
 assert.deepEqual(back.sheets[0].rows[0].attachments.map(a=>a.fileId),[ID1]);assert.deepEqual(back.sheets[0].rows[0].cells.f,['a1']);
 assert.throws(()=>restoreFileRef(back,e),/already back/);
 const noRow=structuredClone(next);noRow.sheets[0].rows.splice(0,1);assert.throws(()=>restoreFileRef(noRow,e),e2=>e2.status===409&&e2.needsRow);
});
