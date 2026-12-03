// v0.15 files: base64 files inside the state (row attachments, photo cells, proof versions, form uploads) move
// into file storage at startup, leaving ids behind; the state shrinks; re-running changes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/files-server.mjs';

const H={'X-Sheets-Client':'migration-test'};
test('startup moves base64 files out of the state, idempotently; form uploads follow soon after',async()=>{
 let srv=await startServer();const dir=srv.dir;
 try{
  let st=(await srv.api('GET','/api/state')).body;
  const photo=Buffer.alloc(200000);photo.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);for(let i=8;i<photo.length;i++)photo[i]=i%256;
  const next=structuredClone(st.state),sh=next.sheets[0],row=sh.rows[0];
  sh.columns.push({id:'cphoto',name:'Photos',type:'image',options:[],formula:'',width:160,hidden:false,maxImages:10});
  row.attachments.push({id:'att-photo',name:'slab.png',type:'image/png',data:'data:image/png;base64,'+photo.toString('base64')},{id:'att-doc',name:'notes.txt',type:'text/plain',data:'data:text/plain;base64,'+Buffer.from('site notes').toString('base64')});
  row.cells.cphoto=['att-photo'];
  row.proofs=[{id:'proof-1',name:'Brief',reviewers:[],versions:[{id:'pv-1',by:'Ana',at:'2026-11-02T12:00:00Z',file:{name:'brief.txt',type:'text/plain',data:'data:text/plain;base64,YnJpZWY='},comments:[],decisions:[]}]}];
  sh.forms=[{id:'form-files-1',name:'Field report',columnIds:[sh.columns[0].id],requiredIds:[],allowFiles:true,public:true}];
  let x=await srv.api('POST','/api/state',{state:next,revision:st.revision,label:'Old-style files'},H);assert.equal(x.status,200,x.text);
  const before=(await srv.api('GET','/api/state')).text.length;
  await srv.stop({keep:true});
  srv=await startServer({dir});
  assert.match(srv.log(),/Moved 3 file\(s\)/);
  let after=await srv.api('GET','/api/state');const r=after.body.state.sheets[0].rows[0];
  assert.ok(after.text.length<before-250000,`state shrank: ${before} → ${after.text.length}`);
  assert.ok(!after.text.includes('data:image/png;base64'),'no base64 left in the state');
  const [a1,a2]=r.attachments.filter(a=>a.id.startsWith('att-'));
  assert.deepEqual([a1.id,a1.name,a1.type,a1.size,a1.data],['att-photo','slab.png','image/png',photo.length,undefined]);
  assert.match(a1.fileId,/^[0-9a-f-]{36}$/);assert.equal(a2.size,10);
  assert.deepEqual(r.cells.cphoto,['att-photo'],'the Files cell still points at the photo');
  assert.ok(Buffer.from(await (await fetch(srv.base+'/api/files/'+a1.fileId)).arrayBuffer()).equals(photo),'same bytes');
  assert.equal(await (await fetch(srv.base+'/api/files/'+r.proofs[0].versions[0].file.fileId)).text(),'brief');
  const meta=(await srv.api('GET',`/api/files/${a1.fileId}/meta`)).body;assert.equal(meta.sheetId,after.body.state.sheets[0].id);assert.equal(meta.mime,'image/png');
  const audit=(await srv.api('GET','/api/audit?action=file.migrate')).body.entries;assert.equal(audit.length,1);assert.equal(audit[0].details.files,3);
  // Restart again: nothing to move, nothing changes.
  const rev=after.body.revision,count=(await srv.api('GET',`/api/files?sheetId=${after.body.state.sheets[0].id}`)).body.files.length;
  await srv.stop({keep:true});srv=await startServer({dir});
  assert.doesNotMatch(srv.log(),/Moved \d+ file/);
  after=await srv.api('GET','/api/state');assert.equal(after.body.revision,rev);
  assert.equal((await srv.api('GET',`/api/files?sheetId=${after.body.state.sheets[0].id}`)).body.files.length,count);
  // A public form still sends files as base64; they are moved to storage right after the submission.
  x=await srv.api('POST','/api/forms/form-files-1/submit',{answers:{},submitter:'Jo',files:[{name:'p.png',data:'data:image/png;base64,'+photo.subarray(0,500).toString('base64')}]});assert.equal(x.status,200,x.text);
  let moved=null;for(let i=0;i<40&&!moved;i++){await new Promise(res=>setTimeout(res,150));const s=(await srv.api('GET','/api/state')).body;const fr=s.state.sheets[0].rows.find(z=>z.id===x.body.rowId);if(fr?.attachments[0]?.fileId)moved=fr.attachments[0];}
  assert.ok(moved,'the form upload was moved to file storage');assert.equal(moved.size,500);
  assert.ok(Buffer.from(await (await fetch(srv.base+'/api/files/'+moved.fileId)).arrayBuffer()).equals(photo.subarray(0,500)));
 }finally{await srv.stop();}
});
