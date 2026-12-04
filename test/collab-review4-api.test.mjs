import {pgEnv} from './helpers/pg.mjs';
// Review 4 (CEL-04, CEL-05, CEL-06, FRM-05) end to end: GET /api/people, comment rules, named approvers
// (commenters included, admins excluded), server-stamped signatures and mention filtering.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {diffState} from '../lib/state-patch.mjs';
const uid=()=>randomUUID();

test('people picker list, comments, approvals and signatures are enforced by the server',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-collab4-test-'));const port=String(46000+Math.floor(Math.random()*900));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'test.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 let stderr='';proc.stderr.on('data',b=>stderr+=b);
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),15000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+': '+stderr));});});
 const url=`http://127.0.0.1:${port}`;
 const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const req=(route,{cookie='',body}={})=>fetch(url+route,{method:body===undefined?'GET':'POST',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const json=async(route,opts)=>{const r=await req(route,opts);return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async cookie=>(await json('/api/state',{cookie})).body;
 const patch=(cookie,base,next,label='Edit')=>json('/api/patch',{cookie,body:{revision:base.revision,patch:diffState(base.state,next),label}});
 const login=async(email,password)=>{const r=await req('/api/auth/login',{body:{email,password}});assert.equal(r.status,200,'login '+email);return cookieOf(r);};
 try{
  let r=await json('/api/auth/setup',{body:{name:'Dana Admin',email:'dana@example.com',password:'correct horse 1'}});const admin=cookieOf(r.r);
  const mk=async name=>{const x=await json('/api/admin/users',{cookie:admin,body:{name,email:name.split(' ')[0].toLowerCase()+'@example.com',password:'password-'+name}});assert.equal(x.status,200);return x.body.user;};
  const ray=await mk('Ray Delgado'),nora=await mk('Nora Kim'),phil=await mk('Phil Sanders');await mk('Greg Outsider');
  // A sheet with an approval column (approver Nora), a contact column and a signature column.
  let s=await state(admin);const sid=uid(),ws=s.state.workspaces[0].id,col={t:uid(),ap:uid(),who:uid(),sg:uid()},rid=uid();
  {const next=structuredClone(s.state);next.sheets.push({id:sid,workspaceId:ws,name:'Finish',columns:[{id:col.t,name:'Item',type:'text',width:150,formula:'',options:[]},{id:col.ap,name:'Approval',type:'approval',approvers:['Nora Kim'],options:['Pending','Approved','Rejected','Changes requested'],width:150,formula:''},{id:col.who,name:'Assigned to',type:'contact',width:150,formula:'',options:[]},{id:col.sg,name:'Signature',type:'signature',width:150,formula:'',options:[]}],rows:[{id:rid,parentId:null,cells:{[col.t]:'Kitchen floor',[col.ap]:'',[col.who]:'',[col.sg]:''},comments:[],attachments:[]}],forms:[],automations:[]});
   r=await patch(admin,s,next,'Add sheet');assert.equal(r.status,200,JSON.stringify(r.body));}
  for(const [u,role] of [[ray,'editor'],[nora,'commenter'],[phil,'editor']]){r=await json('/api/shares/sheet/'+sid,{cookie:admin,body:{userId:u.id,role}});assert.equal(r.status,200,JSON.stringify(r.body));}
  assert.equal((await json('/api/admin/users/'+phil.id,{cookie:admin,body:{active:false}})).status,200);
  const [rayC,noraC]=await Promise.all([login('ray@example.com','password-Ray Delgado'),login('nora@example.com','password-Nora Kim')]);
  const greg=await login('greg@example.com','password-Greg Outsider');

  // GET /api/people: active people who can open the sheet, with their role. No Phil (deactivated), no Greg (no access).
  r=await json('/api/people?sheetId='+sid,{cookie:noraC});assert.equal(r.status,200);
  assert.deepEqual(r.body.people.map(p=>p.name+'/'+p.role),['Dana Admin/admin','Nora Kim/commenter','Ray Delgado/editor']);
  assert.equal((await json('/api/people?sheetId='+sid,{cookie:greg})).status,403);
  assert.equal((await json('/api/people?sheetId='+sid)).status,401);

  // CEL-04: Ray comments mentioning Nora and Greg (no access): only Nora is told; the comment is stamped as Ray's.
  s=await state(rayC);let next=structuredClone(s.state);let row=()=>next.sheets.find(x=>x.id===sid).rows[0];
  row().comments.push({id:'c1',text:'Check @[Nora Kim] @[Greg Outsider]',by:'Ray Delgado',at:'2000-01-01T00:00:00.000Z'});
  r=await patch(rayC,s,next,'Comment');assert.equal(r.status,200,JSON.stringify(r.body));
  let full=(await state(admin)).state;assert.deepEqual(full.inbox.filter(i=>i.kind==='mention').map(i=>i.to),['Nora Kim']);
  assert.notEqual(full.sheets.find(x=>x.id===sid).rows[0].comments[0].at,'2000-01-01T00:00:00.000Z');
  // Nora (commenter) replies and resolves; she can't edit or delete Ray's comment.
  s=await state(noraC);next=structuredClone(s.state);row().comments.push({id:'c2',parentId:'c1',text:'On it',by:'Nora Kim',at:'x'});row().comments[0].resolved={by:'Nora Kim',at:'x'};
  r=await patch(noraC,s,next,'Reply');assert.equal(r.status,200,JSON.stringify(r.body));
  s=await state(noraC);next=structuredClone(s.state);row().comments[0].text='changed';
  r=await patch(noraC,s,next,'Edit');assert.equal(r.status,403);assert.match(r.body.error,/only your own/);
  // Editors can't rewrite other people's comments either.
  s=await state(rayC);next=structuredClone(s.state);row().comments[1].text='changed';
  r=await patch(rayC,s,next,'Edit');assert.equal(r.status,403);

  // CEL-05: Ray asks; Dana (system admin, not an approver) can't approve; Nora (commenter, named) can.
  s=await state(rayC);next=structuredClone(s.state);row().cells[col.ap]={status:'Pending'};assert.equal((await patch(rayC,s,next,'Ask')).status,200);
  full=(await state(admin));assert.ok(full.state.inbox.some(i=>i.kind==='approval'&&i.to==='Nora Kim'));
  next=structuredClone(full.state);row().cells[col.ap]={status:'Approved'};r=await patch(admin,full,next,'Approve');assert.equal(r.status,403);assert.match(r.body.error,/Only Nora Kim can decide/);
  s=await state(noraC);next=structuredClone(s.state);row().cells[col.ap]={status:'Approved',note:'Matches the board'};r=await patch(noraC,s,next,'Approve');assert.equal(r.status,200,JSON.stringify(r.body));
  full=(await state(admin)).state;const fr=full.sheets.find(x=>x.id===sid).rows[0];assert.equal(fr.cells[col.ap].by,'Nora Kim');assert.equal(fr.cells[col.ap].status,'Approved');
  assert.ok(fr.cellHistory.some(e=>e.col===col.ap&&e.to?.status==='Approved'&&e.from?.status==='Pending'));
  // ...but Nora still can't change any other cell.
  s=await state(noraC);next=structuredClone(s.state);row().cells[col.t]='x';assert.equal((await patch(noraC,s,next,'Edit')).status,403);

  // CEL-06: Ray signs "for" Greg; the server records Ray and the time.
  s=await state(rayC);next=structuredClone(s.state);row().cells[col.sg]={image:'data:image/png;base64,iVBORw0KGgo=',name:'Greg Hanley',by:'Greg Hanley',at:'2000-01-01T00:00:00Z',method:'type'};
  r=await patch(rayC,s,next,'Sign');assert.equal(r.status,200,JSON.stringify(r.body));
  const sig=(await state(admin)).state.sheets.find(x=>x.id===sid).rows[0].cells[col.sg];assert.equal(sig.name,'Greg Hanley');assert.equal(sig.by,'Ray Delgado');assert.notEqual(sig.at,'2000-01-01T00:00:00Z');
 }finally{proc.kill();await once(proc,'exit').catch(()=>{});await rm(dir,{recursive:true,force:true});}
});
