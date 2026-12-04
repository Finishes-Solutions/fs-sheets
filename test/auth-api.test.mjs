import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
// v0.13 Part A: sign-in, accounts, sharing and server-enforced permissions, end to end.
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
// A copy of a sheet with fresh ids (column ids must be unique across the project).
function cloneSheet(sh,{workspaceId,name}){
 const c=structuredClone(sh),map=new Map(c.columns.map(col=>[col.id,uid()]));
 for(const col of c.columns){col.id=map.get(col.id);col.formula='';}
 const rowMap=new Map(c.rows.map(r=>[r.id,uid()]));
 for(const r of c.rows){r.id=rowMap.get(r.id);r.parentId=r.parentId?rowMap.get(r.parentId):null;r.cells=Object.fromEntries(Object.entries(r.cells).map(([k,v])=>[map.get(k),v]));}
 return {...c,id:uid(),workspaceId,name,forms:[],automations:[]};
}

test('accounts, sharing and permissions are enforced by the server',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-auth-test-'));const port=String(24000+Math.floor(Math.random()*12000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'test.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),10000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code));});});
 const url=`http://127.0.0.1:${port}`;
 const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const req=(route,{cookie='',body,method}={})=>fetch(url+route,{method:method||(body===undefined?'GET':'POST'),headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const json=async(route,opts)=>{const r=await req(route,opts);return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async cookie=>(await json('/api/state',{cookie})).body;
 const patch=(cookie,base,next,label='Edit')=>json('/api/patch',{cookie,body:{revision:base.revision,patch:diffState(base.state,next),label}});
 const login=async(email,password)=>{const r=await req('/api/auth/login',{body:{email,password}});assert.equal(r.status,200,'login '+email);return cookieOf(r);};
 try{
  // ---- First run: no accounts. The API stays open (existing tools/tests), the UI asks for setup.
  let r=await json('/api/auth/me');assert.deepEqual(r.body,{user:null,needsSetup:true});
  assert.equal((await req('/api/state')).status,200);
  assert.equal((await json('/api/auth/login',{body:{email:'ada@example.com',password:'x'}})).status,401);
  assert.equal((await json('/api/admin/users')).status,401);
  assert.equal((await json('/api/auth/setup',{body:{name:'Ada',email:'ada@example.com',password:'short'}})).status,400);
  r=await json('/api/auth/setup',{body:{name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'}});
  assert.equal(r.status,200);assert.equal(r.body.user.isAdmin,true);const admin=cookieOf(r.r);assert.match(admin,/^sheets_session=/);
  assert.match(r.r.headers.get('set-cookie'),/HttpOnly/);assert.match(r.r.headers.get('set-cookie'),/SameSite=Lax/);
  assert.equal((await json('/api/auth/setup',{body:{name:'Eve',email:'eve@example.com',password:'password123'}})).status,409);

  // ---- Accounts exist: everything except sign-in and public forms needs a session.
  assert.equal((await req('/api/state')).status,401);
  assert.deepEqual((await json('/api/auth/me')).body,{user:null,needsSetup:false});
  assert.equal((await req('/home')).status,200,'the app shell loads so it can show the sign-in screen');
  r=await json('/api/auth/me',{cookie:admin});assert.equal(r.body.user.email,'ada@example.com');
  let s=await state(admin);const adaId=r.body.user.id;assert.ok(s.state.people.some(p=>p.id===adaId&&p.name==='Ada Admin'&&p.email==='ada@example.com'),'people synced');
  assert.equal((await json('/api/auth/login',{body:{email:'ada@example.com',password:'wrong password'}})).status,401);
  await login('ADA@example.com','correct horse 1');// email is case-insensitive

  // ---- Admin creates people. An existing People entry with the same email keeps its id.
  {const next=structuredClone(s.state);next.people.push({id:'person-bob',name:'Bob',email:'bob@example.com',notify:{digest:false}});assert.equal((await patch(admin,s,next,'Added Bob')).status,200);}
  const mk=async(name,email,isAdmin=false)=>{const x=await json('/api/admin/users',{cookie:admin,body:{name,email,password:'password-'+name,isAdmin}});assert.equal(x.status,200,JSON.stringify(x.body));return x.body.user;};
  const bob=await mk('Bob','bob@example.com'),carol=await mk('Carol','carol@example.com'),dan=await mk('Dan','dan@example.com');
  assert.equal(bob.id,'person-bob');
  s=await state(admin);assert.deepEqual(s.state.people.find(p=>p.id==='person-bob').notify,{digest:false},'notify settings kept');assert.ok(s.state.people.some(p=>p.id===carol.id&&p.email==='carol@example.com'));
  assert.equal((await json('/api/admin/users',{cookie:admin,body:{name:'Bob Two',email:'BOB@example.com',password:'password123'}})).status,409);
  r=await json('/api/admin/users',{cookie:admin});assert.equal(r.body.users.length,4);assert.ok(r.body.users.every(u=>!('password_hash' in u)&&!('passwordHash' in u)));
  const bobC=await login('bob@example.com','password-Bob'),carolC=await login('carol@example.com','password-Carol'),danC=await login('dan@example.com','password-Dan');
  assert.equal((await json('/api/admin/users',{cookie:bobC})).status,403);
  assert.equal((await json('/api/versions',{cookie:bobC})).status,403);

  // ---- Admin adds a second workspace with a sheet; Bob, Carol and Dan get the first sheet only.
  const w1=s.state.workspaces[0].id,s1=s.state.sheets[0].id,w2=uid();
  {const next=structuredClone(s.state);next.workspaces.push({id:w2,name:'Finance'});const sh=cloneSheet(s.state.sheets[0],{workspaceId:w2,name:'Payroll'});sh.forms=[{id:'form-public-1',name:'Public intake',columnIds:[sh.columns[0].id],public:true},{id:'form-private-1',name:'Private intake',columnIds:[sh.columns[0].id]}];next.sheets.push(sh);next.reports.push({id:'rep-fin',workspaceId:w2,name:'Payroll report',sheetIds:[sh.id]});assert.equal((await patch(admin,s,next,'Finance')).status,200);}
  s=await state(admin);const s2=s.state.sheets.find(x=>x.name==='Payroll').id;
  for(const [user,role] of [[bob,'editor'],[carol,'viewer'],[dan,'commenter']])assert.equal((await json('/api/shares/sheet/'+s1,{cookie:admin,body:{userId:user.id,role}})).status,200);
  r=await json('/api/admin/shares?userId='+bob.id,{cookie:admin});assert.deepEqual(r.body.shares.map(x=>[x.resourceType,x.resourceId,x.role]),[['sheet',s1,'editor']]);
  r=await json('/api/shares/sheet/'+s1,{cookie:bobC});assert.equal(r.body.myRole,'editor');assert.equal(r.body.canManage,false);assert.deepEqual(r.body.shares,[]);
  assert.equal((await json('/api/shares/sheet/'+s2,{cookie:bobC})).status,404,'hidden sheets are not revealed');
  assert.equal((await json('/api/shares/sheet/'+s1,{cookie:bobC,body:{userId:carol.id,role:'editor'}})).status,403,'editors cannot share');

  // Filtered state: only what Bob may see.
  let b=await state(bobC);
  assert.deepEqual(b.state.sheets.map(x=>x.id),[s1]);assert.deepEqual(b.state.workspaces.map(x=>x.id),[w1]);
  assert.ok(!b.state.reports.some(x=>x.id==='rep-fin'));assert.ok(!JSON.stringify(b).includes('Payroll'),'nothing about the hidden sheet leaks');
  assert.ok(b.state.activity.every(a=>a.by==='Bob'));
  r=await json('/api/auth/me',{cookie:bobC});assert.deepEqual(r.body.access,{workspaces:{},sheets:{[s1]:'editor'}});

  // Editor edits the shared sheet; write to a hidden sheet is 403.
  const col=b.state.sheets[0].columns[0].id,row=b.state.sheets[0].rows[0].id;
  {const next=structuredClone(b.state);next.sheets[0].rows[0].cells[col]='Edited by Bob';r=await patch(bobC,b,next);assert.equal(r.status,200,JSON.stringify(r.body));assert.ok(!JSON.stringify(r.body).includes('Payroll'));}
  s=await state(admin);assert.equal(s.state.sheets.find(x=>x.id===s1).rows[0].cells[col],'Edited by Bob');assert.equal(s.state.activity.at(-1).by,'Bob','actor is the signed-in user');
  {const next=structuredClone(s.state),h=next.sheets.find(x=>x.id===s2);h.rows[0].cells[h.columns[0].id]='hacked';r=await json('/api/patch',{cookie:bobC,body:{revision:s.revision,patch:diffState(s.state,next)}});assert.equal(r.status,403);}
  {const next=structuredClone(s.state),h=next.sheets.find(x=>x.id===s2);h.rows[0].cells[h.columns[0].id]='hacked';r=await json('/api/state',{cookie:bobC,body:{revision:s.revision,state:next}});assert.equal(r.status,403);}

  // A non-admin full save (the save worker path) never deletes what they cannot see.
  b=await state(bobC);
  {const next=structuredClone(b.state);next.sheets[0].rows[1].cells[col]='Full save by Bob';r=await json('/api/state',{cookie:bobC,body:{revision:b.revision,state:next,label:'Full save'}});assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(r.body.state.sheets.map(x=>x.id),[s1]);}
  s=await state(admin);assert.ok(s.state.sheets.some(x=>x.id===s2),'hidden sheet kept');assert.ok(s.state.workspaces.some(x=>x.id===w2),'hidden workspace kept');assert.ok(s.state.reports.some(x=>x.id==='rep-fin'),'hidden report kept');assert.ok(s.state.activity.some(a=>a.by!=='Bob'),'hidden activity kept');
  assert.equal(s.state.sheets.find(x=>x.id===s1).rows[1].cells[col],'Full save by Bob');
  // Deleting the shared sheet needs owner/admin on it.
  b=await state(bobC);{const next=structuredClone(b.state);next.sheets=[];r=await patch(bobC,b,next);assert.equal(r.status,403);}
  // Creating a sheet needs editor on the workspace (Bob only has the sheet).
  {const next=structuredClone(b.state);next.sheets.push(cloneSheet(b.state.sheets[0],{workspaceId:w1,name:'Bob new'}));r=await patch(bobC,b,next);assert.equal(r.status,403);assert.match(r.body.error,/editor access/);}

  // Viewer can't write; commenter can only add comments.
  let c=await state(carolC);{const next=structuredClone(c.state);next.sheets[0].rows[0].cells[col]='Carol';r=await patch(carolC,c,next);assert.equal(r.status,403);assert.match(r.body.error,/view-only/);}
  {const next=structuredClone(c.state);next.sheets[0].rows[0].comments.push({id:uid(),text:'hi',by:'Carol',at:new Date().toISOString()});assert.equal((await patch(carolC,c,next)).status,403);}
  let d=await state(danC);{const next=structuredClone(d.state);next.sheets[0].rows[0].cells[col]='Dan';r=await patch(danC,d,next);assert.equal(r.status,403);assert.match(r.body.error,/only add comments/);}
  {const next=structuredClone(d.state);next.sheets[0].rows[0].comments.push({id:uid(),text:'Looks good',by:'Dan',at:new Date().toISOString()});r=await patch(danC,d,next,'Comment');assert.equal(r.status,200,JSON.stringify(r.body));}
  d=await state(danC);assert.equal(d.state.sheets[0].rows[0].comments.at(-1).text,'Looks good');
  {const next=structuredClone(d.state);next.sheets[0].rows[0].comments.at(-1).by='Ada';assert.equal((await patch(danC,d,next)).status,403,'commenters cannot change who wrote a comment');}// review 4 CEL-04: authors may delete their own
  {const next=structuredClone(d.state);next.settings={...next.settings,company:'Dan Inc'};r=await patch(danC,d,next);assert.equal(r.status,403);}

  // Undo: Bob undoes his own latest change (same client session header).
  b=await state(bobC);{const next=structuredClone(b.state);next.sheets[0].rows[2].cells[col]='Undo me';r=await json('/api/patch',{cookie:bobC,body:{revision:b.revision,patch:diffState(b.state,next)}});}
  // (no client id was sent, so the history entry has an empty client id and undo is allowed)
  b=await state(bobC);r=await json('/api/undo',{cookie:bobC,body:{revision:b.revision}});assert.equal(r.status,200,JSON.stringify(r.body));assert.notEqual(r.body.state.sheets[0].rows[2].cells[col],'Undo me');assert.deepEqual(r.body.state.sheets.map(x=>x.id),[s1]);
  // Carol (viewer) can't undo Bob's change either.
  {s=await state(admin);const next=structuredClone(s.state);next.sheets.find(x=>x.id===s1).rows[3].cells[col]='Admin edit';await json('/api/patch',{cookie:admin,body:{revision:s.revision,patch:diffState(s.state,next)}});}
  c=await state(carolC);r=await json('/api/undo',{cookie:carolC,body:{revision:c.revision}});assert.equal(r.status,403);

  // NAV-04: only admins and staff (editor or above on a workspace) may create workspaces; a sheet-level editor can't.
  b=await state(bobC);{const next=structuredClone(b.state);next.workspaces.push({id:uid(),name:'Not allowed'});r=await patch(bobC,b,next,'New workspace');assert.equal(r.status,403);assert.match(r.body.error,/create workspaces/);}
  {const w4=uid();s=await state(admin);const next=structuredClone(s.state);next.workspaces.push({id:w4,name:'Bob team'});assert.equal((await patch(admin,s,next,'Bob team')).status,200);assert.equal((await json('/api/shares/workspace/'+w4,{cookie:admin,body:{userId:bob.id,role:'editor'}})).status,200);}
  // Creating a workspace makes you its owner; you can then share it.
  b=await state(bobC);const w3=uid();
  {const next=structuredClone(b.state);next.workspaces.push({id:w3,name:'Bob space'});next.sheets.push(cloneSheet(b.state.sheets[0],{workspaceId:w3,name:'Bob plan'}));r=await patch(bobC,b,next,'New workspace');assert.equal(r.status,200,JSON.stringify(r.body));}
  r=await json('/api/shares/workspace/'+w3,{cookie:bobC});assert.equal(r.body.myRole,'owner');assert.equal(r.body.canManage,true);
  b=await state(bobC);assert.ok(b.state.sheets.some(x=>x.name==='Bob plan'));
  assert.equal((await json('/api/shares/workspace/'+w3,{cookie:bobC,body:{userId:carol.id,role:'viewer'}})).status,200);
  c=await state(carolC);assert.ok(c.state.sheets.some(x=>x.name==='Bob plan'));
  assert.equal((await json('/api/shares/workspace/'+w3,{cookie:bobC,body:{userId:bob.id,role:null}})).status,403,'cannot change your own share');

  // Live events: Bob's stream never mentions the hidden sheet; changes he can see arrive as patches.
  {const ac=new AbortController(),events=[];const res=await fetch(url+'/api/events',{headers:{Cookie:bobC},signal:ac.signal});const reader=res.body.getReader();let buf='';
   const pump=(async()=>{try{for(;;){const {value,done}=await reader.read();if(done)break;buf+=Buffer.from(value).toString();let i;while((i=buf.indexOf('\n\n'))>=0){const chunk=buf.slice(0,i);buf=buf.slice(i+2);const ev=chunk.match(/^event: (.+)$/m)?.[1],data=chunk.match(/^data: (.+)$/m)?.[1];if(ev)events.push({ev,data:JSON.parse(data)});}}}catch{}})();
   const until=async fn=>{for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,30));assert.ok(fn(),'expected event');};
   await until(()=>events.some(e=>e.ev==='hello'));
   s=await state(admin);{const next=structuredClone(s.state),h=next.sheets.find(x=>x.id===s2);h.rows[0].cells[h.columns[0].id]='Secret salary';await json('/api/patch',{cookie:admin,body:{revision:s.revision,patch:diffState(s.state,next),label:'Edited Payroll'}});}
   await until(()=>events.some(e=>e.ev==='change'));
   s=await state(admin);{const next=structuredClone(s.state);next.sheets.find(x=>x.id===s1).rows[0].cells[col]='Visible to Bob';await json('/api/patch',{cookie:admin,body:{revision:s.revision,patch:diffState(s.state,next)}});}
   await until(()=>events.filter(e=>e.ev==='change').length>=2);
   ac.abort();await pump;
   const text=JSON.stringify(events);assert.ok(!text.includes('Secret salary')&&!text.includes('Payroll'),'hidden change not leaked: '+text.slice(0,300));
   const changes=events.filter(e=>e.ev==='change');assert.deepEqual(changes[0].data.patch,{});assert.equal(changes[0].data.label,'');assert.ok(JSON.stringify(changes[1].data.patch).includes('Visible to Bob'));}

  // Public forms stay public; private forms need a session.
  assert.equal((await req('/f/form-public-1')).status,200);
  r=await fetch(url+'/f/form-private-1',{redirect:'manual'});assert.equal(r.status,303);assert.match(r.headers.get('location'),/^\/home\?return=/);
  r=await json('/api/forms/form-public-1/submit',{body:{values:{}}});assert.notEqual(r.status,401);
  assert.equal((await json('/api/forms/form-private-1/submit',{cookie:bobC,body:{values:{}}})).status,403,'private form on a hidden sheet');

  // Password change, deactivation, last admin, logout.
  assert.equal((await json('/api/auth/password',{cookie:bobC,body:{current:'nope',next:'new password 1'}})).status,400);
  assert.equal((await json('/api/auth/password',{cookie:bobC,body:{current:'password-Bob',next:'new password 1'}})).status,200);
  assert.equal((await json('/api/auth/login',{body:{email:'bob@example.com',password:'password-Bob'}})).status,401);
  await login('bob@example.com','new password 1');assert.equal((await req('/api/state',{cookie:bobC})).status,200,'current session kept');
  assert.equal((await json('/api/admin/users/'+carol.id,{cookie:admin,body:{active:false}})).status,200);
  assert.equal((await req('/api/state',{cookie:carolC})).status,401,'deactivation ends sessions');
  assert.equal((await json('/api/auth/login',{body:{email:'carol@example.com',password:'password-Carol'}})).status,403);
  assert.equal((await json('/api/admin/users/'+adaId,{cookie:admin,body:{isAdmin:false}})).status,409,'keep one active admin');
  r=await json('/api/admin/users/'+dan.id,{cookie:admin,body:{name:'Daniel'}});assert.equal(r.body.user.name,'Daniel');
  s=await state(admin);assert.equal(s.state.people.find(p=>p.id===dan.id).name,'Daniel');
  r=await req('/api/auth/logout',{cookie:bobC,body:{}});assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);
  assert.equal((await req('/api/state',{cookie:bobC})).status,401);

  // Login rate limiting.
  for(let i=0;i<5;i++)assert.equal((await json('/api/auth/login',{body:{email:'dan@example.com',password:'bad'+i}})).status,401);
  r=await json('/api/auth/login',{body:{email:'dan@example.com',password:'password-Dan'}});assert.equal(r.status,429);
 }finally{proc.kill('SIGTERM');await once(proc,'exit');await rm(dir,{recursive:true,force:true});}
});
