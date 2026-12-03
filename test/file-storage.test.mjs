// v0.15 files: storage providers (lib/storage), type sniffing (lib/file-sniff.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable,PassThrough} from 'node:stream';
import {createLocalStorage,createAzureBlobStorage,storageFromEnv,defaultFilesDir,StoredFileMissingError} from '../lib/storage/index.mjs';
import {sniffMime,inlineSafe,servedType} from '../lib/file-sniff.mjs';

const text=async s=>{const parts=[];for await(const c of s)parts.push(c);return Buffer.concat(parts).toString();};

test('local storage streams objects in and out, with byte ranges, and never shows half-written objects',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'sheets-store-'));
 try{
  const st=createLocalStorage({root:dir});
  await st.put('files/ab/one',Readable.from([Buffer.from('hello '),Buffer.from('world')]));
  assert.equal(await text(await st.get('files/ab/one')),'hello world');
  assert.equal(await text(await st.get('files/ab/one',{start:6,end:10})),'world');
  assert.equal(await text(await st.get('files/ab/one',{start:0,end:0})),'h');
  assert.deepEqual(await st.stat('files/ab/one'),{size:11});
  assert.equal(await st.stat('files/ab/none'),null);
  await assert.rejects(()=>st.get('files/ab/none'),e=>e instanceof StoredFileMissingError&&e.status===404);
  // A failing source leaves nothing behind (no object, no temp file).
  const bad=new PassThrough();setTimeout(()=>{bad.write('part');bad.destroy(Error('client went away'));},5);
  await assert.rejects(()=>st.put('files/ab/two',bad),/client went away/);
  assert.deepEqual((await readdir(path.join(dir,'files','ab'))).sort(),['one']);
  for(const key of ['../x','/abs','a//b','a/./b','a\\b',''])await assert.rejects(()=>st.get(key),/Invalid storage key/,key);
  await st.delete('files/ab/one');assert.equal(await st.stat('files/ab/one'),null);await st.delete('files/ab/one');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('STORAGE picks the provider; FILES_DIR defaults next to the database',async()=>{
 assert.equal(defaultFilesDir({env:{},dbPath:'/x/y/db.sqlite'}),'/x/y/files');
 assert.equal(defaultFilesDir({env:{FILES_DIR:'/data/files'},dbPath:'/x/db.sqlite'}),'/data/files');
 assert.equal((await storageFromEnv({env:{STORAGE:'local',FILES_DIR:'/tmp/sheets-files-x'}})).kind,'local');
 await assert.rejects(()=>storageFromEnv({env:{STORAGE:'s3'}}),/isn't known/);
 await assert.rejects(()=>storageFromEnv({env:{STORAGE:'azure-blob'}}),/AZURE_STORAGE_CONNECTION_STRING/);
});

test('azure-blob provider maps put/get/range/stat/delete onto a container (fake client)',async()=>{
 const blobs=new Map(),calls=[];
 const container={
  createIfNotExists:async()=>{calls.push('create');},
  getBlockBlobClient:name=>({
   uploadStream:async(stream,block,conc)=>{calls.push(['upload',name,block,conc]);const parts=[];for await(const c of stream)parts.push(c);blobs.set(name,Buffer.concat(parts));},
   download:async(offset,count)=>{if(!blobs.has(name))throw Object.assign(Error('nope'),{statusCode:404});calls.push(['download',name,offset,count]);const b=blobs.get(name);return {readableStreamBody:Readable.from([b.subarray(offset,count===undefined?b.length:offset+count)])};},
   getProperties:async()=>{if(!blobs.has(name))throw Object.assign(Error('nope'),{statusCode:404});return {contentLength:blobs.get(name).length};},
   deleteIfExists:async()=>{blobs.delete(name);},
  }),
 };
 const st=await createAzureBlobStorage({container});
 assert.equal(st.kind,'azure-blob');
 await st.put('files/aa/x',Readable.from([Buffer.from('0123456789')]));
 await st.put('files/aa/y',Readable.from([Buffer.from('y')]));
 assert.equal(calls.filter(c=>c==='create').length,1,'container is created once');
 assert.equal(await text(await st.get('files/aa/x')),'0123456789');
 assert.equal(await text(await st.get('files/aa/x',{start:2,end:4})),'234');
 assert.deepEqual(calls.find(c=>c[0]==='download'&&c[2]===2),['download','files/aa/x',2,3]);
 assert.deepEqual(await st.stat('files/aa/x'),{size:10});assert.equal(await st.stat('files/zz'),null);
 await assert.rejects(()=>st.get('files/zz'),StoredFileMissingError);
 await st.delete('files/aa/x');assert.equal(await st.stat('files/aa/x'),null);
 await assert.rejects(()=>st.get('../escape'),/Invalid storage key/);
});

test('file types come from the bytes, not the name or the browser',()=>{
 const b=(...x)=>Buffer.from(x);
 assert.equal(sniffMime(b(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0),'photo.jpg'),'image/png','PNG bytes win over a .jpg name');
 assert.equal(sniffMime(b(0xff,0xd8,0xff,0xe0),'x.png'),'image/jpeg');
 assert.equal(sniffMime(Buffer.from('%PDF-1.7\n'),'a.bin'),'application/pdf');
 assert.equal(sniffMime(Buffer.concat([b(0,0,0,0x20),Buffer.from('ftypisom'),Buffer.alloc(8)]),'clip.mov'),'video/mp4');
 assert.equal(sniffMime(Buffer.concat([b(0,0,0,0x14),Buffer.from('ftypqt  '),Buffer.alloc(8)]),'clip'),'video/quicktime');
 assert.equal(sniffMime(Buffer.concat([b(0,0,0,0x18),Buffer.from('ftypheic'),Buffer.alloc(8)]),'IMG.HEIC'),'image/heic');
 assert.equal(sniffMime(b(0x1a,0x45,0xdf,0xa3,0x01),'v.webm'),'video/webm');
 assert.equal(sniffMime(Buffer.from('ID3\x03'),'song'),'audio/mpeg');
 const zip=b(0x50,0x4b,0x03,0x04,0x14);
 assert.equal(sniffMime(zip,'Report.DOCX'),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
 assert.equal(sniffMime(zip,'book.xlsx'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 assert.equal(sniffMime(zip,'deck.pptx'),'application/vnd.openxmlformats-officedocument.presentationml.presentation');
 assert.equal(sniffMime(zip,'photos.zip'),'application/zip');
 assert.equal(sniffMime(zip,'report.pdf'),'application/zip','a ZIP named .pdf is a ZIP');
 assert.equal(sniffMime(Buffer.from('AC1032\0\0'),'plan.dwg'),'image/vnd.dwg');
 assert.equal(sniffMime(b(0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1),'old.xls'),'application/vnd.ms-excel');
 assert.equal(sniffMime(Buffer.from('<!doctype html><script>alert(1)</script>'),'notes.txt'),'text/html');
 assert.equal(sniffMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),'logo.png'),'image/svg+xml');
 assert.equal(sniffMime(Buffer.from('a,b\n1,2\n'),'data.csv'),'text/csv');
 assert.equal(sniffMime(Buffer.from('# Title\n'),'README.md'),'text/markdown');
 assert.equal(sniffMime(Buffer.from('{"a":1}'),'x.json'),'application/json');
 assert.equal(sniffMime(Buffer.from('<b>hi</b>'),'page.html'),'text/plain','an .html name without HTML bytes is plain text');
 assert.equal(sniffMime(Buffer.from('héllo wörld'),'x'),'text/plain');
 assert.equal(sniffMime(b(0,1,2,3,0xff,0xfe,0,0),'x.txt'),'application/octet-stream');
 assert.equal(sniffMime(Buffer.alloc(0),'empty.txt'),'text/plain');
 // Only types a browser shows safely are inline; markup never runs as a page of this site.
 for(const m of ['image/png','image/jpeg','application/pdf','video/mp4','audio/mpeg','text/plain','text/csv'])assert.ok(inlineSafe(m),m);
 for(const m of ['text/html','image/svg+xml','application/xml','application/zip','application/octet-stream','text/javascript'])assert.ok(!inlineSafe(m),m);
 assert.equal(servedType('text/csv'),'text/plain; charset=utf-8');assert.equal(servedType('image/png'),'image/png');
});
