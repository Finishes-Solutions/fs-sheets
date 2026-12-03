// v0.16 P: forms over HTTP — uploads from the form page, hidden defaults, Files/name columns, update mode,
// notifications (outbox + inbox), closed forms, settings validation, permissions, abandoned uploads.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {startServer} from './helpers/files-server.mjs';
import {fakeSmtp} from './helpers/fake-smtp.mjs';
import {openTestDb} from './helpers/pg.mjs';

const C={'X-Sheets-Client':'page-one'},OTHER={'X-Sheets-Client':'page-two'};
const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(300,7)]);
async function formUpload(srv,fid,{name,bytes,headers=C,chunk=128}){
 const s=await srv.api('POST',`/api/forms/${fid}/uploads`,{name,size:bytes.length},headers);if(s.status!==200)return s;
 for(let o=0;o<bytes.length;o+=chunk){const r=await srv.api('PUT',`/api/forms/${fid}/uploads/${s.body.id}?offset=${o}`,bytes.subarray(o,Math.min(bytes.length,o+chunk)),{'Content-Type':'application/octet-stream',...headers});if(r.status!==200)return r;}
 return srv.api('POST',`/api/forms/${fid}/uploads/${s.body.id}/complete`,{},headers);
}
const columns=[['title','Item','text'],['unit','Unit','text'],['status','Status','select',['Open','In progress','Done']],['project','Project','text'],['who','Submitted by','text'],['photos','Photos','image'],['log','Progress log','longText']].map(([id,name,type,options=[]])=>({id,name,type,options,formula:''}));
async function setup(srv){
 const cur=(await srv.api('GET','/api/state')).body,next=structuredClone(cur.state);
 const rows=[['r1','Paint wall','101','Open'],['r2','Fix door','102','Done'],['r3','Replace tile','201','In progress']].map(([id,title,unit,status])=>({id,parentId:null,cells:{title,unit,status,project:'',who:'',photos:[],log:''},comments:[],attachments:[]}));
 next.people=[...(next.people||[]),{id:'p-ann',name:'Ann',email:'ann@example.com'},{id:'p-bo',name:'Bo',email:'bo@example.com',notify:{formSubmissions:false}}];
 next.sheets.push({id:'s-punch',workspaceId:next.workspaces[0].id,name:'Punch list',columns,rows,automations:[],forms:[
  {id:'form-new-001',name:'New punch item',columnIds:['title','unit','status','photos','who'],requiredIds:['title'],public:true,defaults:{status:'Open',project:'Harbor View'},nameColumnId:'who',filesColumnId:'photos',maxFiles:3,maxFileMB:1,notify:{to:['p-ann','p-bo','pm@example.com'],includeAnswers:true}},
  {id:'form-upd-001',name:'Daily progress',columnIds:['title','status','log'],requiredIds:[],mode:'update',lookupColumnIds:['unit'],rowFilter:[{columnId:'status',op:'not',value:'Done'}],appendColumnId:'log',allowFiles:true},
  {id:'form-off-001',name:'Closed form',columnIds:['title'],requiredIds:[],closed:true,public:true},
 ]});
 const r=await srv.api('POST','/api/state',{state:next,revision:cur.revision,label:'add punch list'});assert.equal(r.status,200,r.text);
}

test('create form: uploads before submit, defaults, name + Files columns, emails and inbox, cleanup rules',async()=>{
 const smtp=await fakeSmtp();
 const srv=await startServer({env:{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.port),SMTP_SECURE:'0',SMTP_ALLOW_PLAIN:'1',SMTP_USER:'bot',SMTP_PASS:'secret',SMTP_FROM:'sheets@example.com',SHEETS_APP_URL:'http://sheets.test'}});
 try{
  await setup(srv);
  const page=await fetch(srv.base+'/f/form-new-001');assert.equal(page.status,200);const html=await page.text();
  assert.match(html,/Take photo/);assert.match(html,/Up to 3 files, 1 MB each/);assert.match(page.headers.get('content-security-policy'),/img-src 'self' data: blob:/);
  // Uploads need the page's id; limits come from the form.
  assert.equal((await srv.api('POST','/api/forms/form-new-001/uploads',{name:'a.png',size:10})).status,400);
  assert.equal((await srv.api('POST','/api/forms/form-new-001/uploads',{name:'big.png',size:2*1024*1024},C)).status,413);
  assert.equal((await srv.api('POST','/api/forms/form-upd-001/uploads/x',{},C)).status,404);
  const a=await formUpload(srv,'form-new-001',{name:'wall.png',bytes:png});assert.equal(a.status,200,a.text);assert.equal(a.body.mime,'image/png');
  const b=await formUpload(srv,'form-new-001',{name:'notes.txt',bytes:Buffer.from('hello')});assert.equal(b.status,200,b.text);
  const t=await srv.api('PUT',`/api/forms/form-new-001/uploads/${a.body.id}/thumb`,png,{...C,'Content-Type':'image/png'});assert.equal(t.status,200,t.text);
  assert.equal((await srv.api('PUT',`/api/forms/form-new-001/uploads/${a.body.id}/thumb`,png,{...OTHER,'Content-Type':'image/png'})).status,404,'not your upload');
  // Someone else's (another page's) pending file can't be sent or removed.
  let x=await srv.api('POST','/api/forms/form-new-001/submit',{answers:{title:'Steal'},fileIds:[a.body.id]},OTHER);assert.equal(x.status,400);assert.match(x.body.error,/wasn’t uploaded with this form/);
  assert.equal((await srv.api('DELETE',`/api/forms/form-new-001/uploads/${b.body.id}`,undefined,OTHER)).status,404);
  // Removed before sending: gone.
  const c=await formUpload(srv,'form-new-001',{name:'oops.txt',bytes:Buffer.from('oops')});assert.equal((await srv.api('DELETE',`/api/forms/form-new-001/uploads/${c.body.id}`,undefined,C)).status,200);
  assert.equal((await srv.api('GET',`/api/files/${c.body.id}/meta`)).status,404);
  // Errors come back per field.
  x=await srv.api('POST','/api/forms/form-new-001/submit',{answers:{status:'Nope'},fileIds:[]},C);assert.equal(x.status,400);assert.equal(x.body.fieldErrors.title,'Item is required.');assert.match(x.body.fieldErrors.status,/listed options/);
  x=await srv.api('POST','/api/forms/form-new-001/submit',{answers:{title:'Scuffed wall',unit:'305'},submitter:'Sam',fileIds:[a.body.id,b.body.id]},C);assert.equal(x.status,200,x.text);
  const st=(await srv.api('GET','/api/state')).body.state,sh=st.sheets.find(s=>s.id==='s-punch'),row=sh.rows.find(r=>r.id===x.body.rowId);
  assert.equal(row.cells.status,'Open');assert.equal(row.cells.project,'Harbor View','hidden default (not a question)');assert.equal(row.cells.who,'Sam');assert.equal(row.createdBy,'Sam (form)');
  assert.deepEqual(row.cells.photos,[a.body.id,b.body.id]);assert.deepEqual(row.attachments.map(z=>[z.name,z.columnId]),[['wall.png','photos'],['notes.txt','photos']]);
  const meta=(await srv.api('GET',`/api/files/${a.body.id}/meta`)).body;assert.equal(meta.rowId,row.id,'the file belongs to the row now');assert.equal(meta.columnId,'photos');assert.equal(meta.hasThumb,true);
  assert.equal((await srv.api('POST','/api/forms/form-new-001/submit',{answers:{title:'Again'},fileIds:[a.body.id]},C)).status,400,'a sent file can’t be sent twice');
  assert.deepEqual(st.inbox.filter(i=>i.kind==='form').map(i=>i.to).sort(),['Ann','Bo']);
  const audit=(await srv.api('GET','/api/audit?action=form.submit')).body.entries;assert.ok(audit.some(e=>e.details?.rowId===row.id));
  // Emails: Ann and the plain address (Bo turned form emails off).
  let sent=[];for(let i=0;i<60&&sent.length<2;i++){await new Promise(r=>setTimeout(r,100));sent=smtp.messages.filter(m=>/New response/.test(smtp.subject(m)||''));}
  assert.deepEqual(sent.map(m=>m.to).sort(),['ann@example.com','pm@example.com']);
  assert.equal(smtp.subject(sent[0]),'New response: New punch item');const body=smtp.text(sent[0]);assert.match(body,/Item: Scuffed wall/);assert.match(body,/Files: wall\.png, notes\.txt/);assert.match(body,/http:\/\/sheets\.test\/sheets\/s-punch\?row=/);
  assert.ok(!smtp.messages.some(m=>m.to==='bo@example.com'));
  // Old pages still send base64 files (and the Files limit of the old API applies).
  x=await srv.api('POST','/api/forms/form-new-001/submit',{answers:{title:'Old page'},files:[{name:'p.png',data:'data:image/png;base64,'+png.toString('base64')}]});assert.equal(x.status,200,x.text);
  // Closed forms.
  const off=await fetch(srv.base+'/f/form-off-001');assert.match(await off.text(),/isn’t accepting responses/);
  assert.equal((await srv.api('POST','/api/forms/form-off-001/submit',{answers:{title:'x'}})).status,403);
  // Invalid settings can't be saved.
  const cur=(await srv.api('GET','/api/state')).body,bad=structuredClone(cur.state);bad.sheets.find(s=>s.id==='s-punch').forms[0].defaults={status:'Closed'};
  const v=await srv.api('POST','/api/state',{state:bad,revision:cur.revision,label:'bad'});assert.equal(v.status,400);assert.match(v.body.error,/isn’t one of its options/);
  // Abandoned uploads are deleted a day later (the cleanup runs at startup and hourly).
  const d=await formUpload(srv,'form-new-001',{name:'left.txt',bytes:Buffer.from('left behind')});assert.equal(d.status,200);
  const db=await openTestDb(path.join(srv.dir,'db.sqlite'));await db.run("UPDATE files SET created_at=now()-interval '2 days' WHERE id=?::uuid OR id=?::uuid",[d.body.id,a.body.id]);
  const dir=srv.dir;await srv.stop({keep:true});const srv2=await startServer({dir});
  try{assert.equal((await srv2.api('GET',`/api/files/${d.body.id}/meta`)).status,404,'abandoned upload purged');assert.equal((await srv2.api('GET',`/api/files/${a.body.id}/meta`)).status,200,'sent files stay');}
  finally{await srv2.stop();}
 }finally{await srv.stop().catch(()=>{});await smtp.close();}
});

test('update form: row picker, prefill, changed answers only, append log, audit and row history',async()=>{
 const srv=await startServer();
 try{
  await setup(srv);
  let r=await srv.api('GET','/api/forms/form-upd-001/rows');assert.equal(r.status,200);assert.deepEqual(r.body.rows.map(x=>x.id),['r1','r3'],'Done rows filtered out');
  r=await srv.api('GET','/api/forms/form-upd-001/rows?q=201');assert.deepEqual(r.body.rows.map(x=>[x.title,x.lookups[0].text]),[['Replace tile','201']]);
  assert.equal((await srv.api('GET','/api/forms/form-new-001/rows')).status,404,'create forms have no row picker');
  r=await srv.api('GET','/api/forms/form-upd-001/rows/r3');assert.equal(r.body.values.status,'In progress');assert.equal(r.body.values.title,'Replace tile');
  assert.equal((await srv.api('GET','/api/forms/form-upd-001/rows/r2')).status,404);
  const f=await formUpload(srv,'form-upd-001',{name:'progress.png',bytes:png});assert.equal(f.status,200,f.text);
  r=await srv.api('POST','/api/forms/form-upd-001/submit',{rowId:'r3',answers:{status:'Done',log:'Grout finished'},submitter:'Sam',fileIds:[f.body.id]},C);assert.equal(r.status,200,r.text);assert.equal(r.body.mode,'update');
  r=await srv.api('POST','/api/forms/form-upd-001/submit',{rowId:'r1',answers:{log:'Primer on'},submitter:'Jo'},C);assert.equal(r.status,200,r.text);
  const sh=(await srv.api('GET','/api/state')).body.state.sheets.find(s=>s.id==='s-punch'),row=sh.rows.find(x=>x.id==='r3');
  assert.equal(sh.rows.length,3,'no rows added');assert.equal(row.cells.status,'Done');assert.equal(row.cells.title,'Replace tile');assert.match(row.cells.log,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} · Sam: Grout finished$/);
  assert.equal(row.attachments[0].fileId,f.body.id);assert.equal(row.updatedBy,'Sam (form)');
  assert.equal((await srv.api('POST','/api/forms/form-upd-001/submit',{rowId:'r3',answers:{log:'More'}},C)).status,404,'a row that left the filter can’t be updated');
  const audit=(await srv.api('GET','/api/audit?action=form.update')).body.entries;assert.equal(audit.length,2);
  const hist=(await srv.api('GET','/api/sheets/s-punch/history?rowId=r3')).body;assert.ok(JSON.stringify(hist).includes('Grout finished'),'row history shows the update');
 }finally{await srv.stop();}
});

test('signed-in and public forms: who may upload and submit; signed-in name is used',async()=>{
 const srv=await startServer();
 try{
  await setup(srv);
  const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
  const admin=cookieOf(await fetch(srv.base+'/api/auth/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'})}));
  // Public form: anyone, signed out.
  const up=await formUpload(srv,'form-new-001',{name:'p.png',bytes:png});assert.equal(up.status,200,up.text);
  assert.equal((await srv.api('POST','/api/forms/form-new-001/submit',{answers:{title:'Public'},submitter:'Visitor',fileIds:[up.body.id]},C)).status,200);
  // Not public: signed out is sent to sign in; uploads and rows too.
  assert.equal((await fetch(srv.base+'/api/forms/form-upd-001/uploads',{method:'POST',headers:{'Content-Type':'application/json',...C},body:'{}',redirect:'manual'})).status,303);
  assert.equal((await fetch(srv.base+'/api/forms/form-upd-001/rows',{redirect:'manual'})).status,303);
  // Signed in: the account name goes in, whatever the page says.
  const page=await (await fetch(srv.base+'/f/form-new-001',{headers:{Cookie:admin}})).text();assert.match(page,/Signed in as Ada Admin/);
  const r=await srv.api('POST','/api/forms/form-new-001/submit',{answers:{title:'Signed'},submitter:'Someone else'},{Cookie:admin});assert.equal(r.status,200,r.text);
  const st=(await srv.api('GET','/api/state',undefined,{Cookie:admin})).body.state;assert.equal(st.sheets.find(s=>s.id==='s-punch').rows.find(x=>x.id===r.body.rowId).cells.who,'Ada Admin');
 }finally{await srv.stop();}
});
