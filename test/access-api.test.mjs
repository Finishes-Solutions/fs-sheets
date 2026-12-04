import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
// v0.14 access: groups, group shares, access overview, request access, #NO ACCESS refs and stale-share clean-up, end to end.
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
function cloneSheet(sh,{workspaceId,name}){
 const c=structuredClone(sh),map=new Map(c.columns.map(col=>[col.id,uid()]));
 for(const col of c.columns){col.id=map.get(col.id);col.formula='';}
 const rowMap=new Map(c.rows.map(r=>[r.id,uid()]));
 for(const r of c.rows){r.id=rowMap.get(r.id);r.parentId=r.parentId?rowMap.get(r.parentId):null;r.cells=Object.fromEntries(Object.entries(r.cells).map(([k,v])=>[map.get(k),v]));}
 return {...c,id:uid(),workspaceId,name,forms:[],automations:[]};
}

test('groups, access overview, request access and hidden references are enforced by the server',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-access-test-'));const port=String(45000+Math.floor(Math.random()*1000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'test.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 let stderr='';proc.stderr.on('data',b=>stderr+=b);
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),10000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+stderr));});});
 const url=`http://127.0.0.1:${port}`;
 const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const req=(route,{cookie='',body}={})=>fetch(url+route,{method:body===undefined?'GET':'POST',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const json=async(route,opts)=>{const r=await req(route,opts);return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async cookie=>(await json('/api/state',{cookie})).body;
 const patch=(cookie,base,next,label='Edit')=>json('/api/patch',{cookie,body:{revision:base.revision,patch:diffState(base.state,next),label}});
 const login=async(email,password)=>{const r=await req('/api/auth/login',{body:{email,password}});assert.equal(r.status,200,'login '+email);return cookieOf(r);};
 try{
  let r=await json('/api/auth/setup',{body:{name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'}});const admin=cookieOf(r.r),adaId=r.body.user.id;
  const mk=async name=>{const x=await json('/api/admin/users',{cookie:admin,body:{name,email:name.toLowerCase()+'@example.com',password:'password-'+name}});assert.equal(x.status,200);return x.body.user;};
  const bob=await mk('Bob'),cy=await mk('Cy'),dan=await mk('Dan');await mk('Eve');
  const [bobC,cyC,danC,eveC]=await Promise.all(['Bob','Cy','Dan','Eve'].map(n=>login(n.toLowerCase()+'@example.com','password-'+n)));
  let s=await state(admin);const w1=s.state.workspaces[0].id,s1=s.state.sheets[0].id,w2=uid();
  {const next=structuredClone(s.state);next.workspaces.push({id:w2,name:'Finance'});next.sheets.push(cloneSheet(s.state.sheets[0],{workspaceId:w2,name:'Payroll'}));assert.equal((await patch(admin,s,next,'Finance')).status,200);}
  s=await state(admin);const s2=s.state.sheets.find(x=>x.name==='Payroll').id;

  // ---- Groups: system admins only; everyone signed in can list names for share pickers.
  assert.equal((await json('/api/admin/groups',{cookie:bobC})).status,403);
  assert.equal((await json('/api/admin/groups',{cookie:bobC,body:{name:'X'}})).status,403);
  r=await json('/api/admin/groups',{cookie:admin,body:{name:'Estimators',description:'Bid team',memberIds:[bob.id]}});assert.equal(r.status,200);
  const g=r.body.group;assert.deepEqual([g.name,g.members.map(m=>m.name),g.shares],['Estimators',['Bob'],0]);
  assert.equal((await json('/api/admin/groups',{cookie:admin,body:{name:'estimators'}})).status,409);
  r=await json('/api/groups',{cookie:cyC});assert.deepEqual(r.body.groups.map(x=>[x.name,x.memberCount]),[['Estimators',1]]);assert.ok(!('memberIds' in r.body.groups[0]));
  assert.equal((await json('/api/groups')).status,401);

  // ---- A group share applies to its members.
  assert.equal((await state(bobC)).state.sheets.length,0);
  r=await json('/api/shares/sheet/'+s1,{cookie:admin,body:{groupId:g.id,role:'viewer'}});assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(r.body.groupShares.map(x=>[x.groupName,x.role,x.memberCount]),[['Estimators','viewer',1]]);
  let b=await state(bobC);assert.deepEqual(b.state.sheets.map(x=>x.id),[s1]);
  r=await json('/api/access/me',{cookie:bobC});assert.deepEqual([r.body.isAdmin,r.body.sheets[s1],r.body.workspaces[w1]],[false,'viewer',undefined]);
  {const next=structuredClone(b.state);const sh=next.sheets[0];sh.rows[0].cells[sh.columns[0].id]='Changed by a viewer';r=await patch(bobC,b,next);assert.equal(r.status,403,'group viewers cannot edit');}
  r=await json('/api/admin/groups/'+g.id,{cookie:admin,body:{name:'Estimating',addUserIds:[cy.id]}});assert.deepEqual([r.body.group.name,r.body.group.members.length],['Estimating',2]);
  assert.deepEqual((await state(cyC)).state.sheets.map(x=>x.id),[s1]);
  r=await json('/api/shares/workspace/'+w1,{cookie:admin,body:{groupId:g.id,role:'editor'}});assert.equal(r.status,200);
  assert.equal((await json('/api/access/me',{cookie:cyC})).body.sheets[s1],'editor','effective role = highest of the group’s workspace and sheet roles');
  // A workspace admin can share with a group, but not above their own role.
  assert.equal((await json('/api/shares/workspace/'+w1,{cookie:admin,body:{userId:dan.id,role:'admin'}})).status,200);
  assert.equal((await json('/api/shares/sheet/'+s1,{cookie:danC,body:{groupId:g.id,role:'owner'}})).status,403);
  assert.equal((await json('/api/shares/sheet/'+s1,{cookie:bobC,body:{groupId:g.id,role:'editor'}})).status,403,'editors cannot share');
  r=await json('/api/shares/sheet/'+s1,{cookie:danC});assert.deepEqual(r.body.groupShares.map(x=>x.groupName),['Estimating']);
  r=await json('/api/shares/sheet/'+s1,{cookie:cyC});assert.deepEqual([r.body.groupShares,r.body.requests],[[],[]],'non-managers see no share details');

  // ---- Everyone's access (system admins).
  assert.equal((await json('/api/admin/access',{cookie:bobC})).status,403);
  r=await json('/api/admin/access',{cookie:admin});assert.equal(r.status,200);
  const cell=(u,t,id)=>r.body.cells.find(c=>c.userId===u&&c.resourceType===t&&c.resourceId===id);
  assert.deepEqual([cell(cy.id,'workspace',w1).role,cell(cy.id,'workspace',w1).via,cell(cy.id,'workspace',w1).label],['editor','group','Group: Estimating']);
  assert.deepEqual([cell(dan.id,'sheet',s1).role,cell(dan.id,'sheet',s1).via],['admin','workspace']);
  assert.equal(cell(adaId,'sheet',s2).via,'admin');assert.equal(cell(bob.id,'sheet',s2),undefined);
  assert.deepEqual([r.body.users.length,r.body.workspaces.length,r.body.sheets.length],[5,2,2]);
  {const x=await req('/api/admin/access?format=csv',{cookie:admin});assert.match(x.headers.get('content-type'),/text\/csv/);assert.match(x.headers.get('content-disposition'),/attachment; filename="access-/);const t=await x.text();assert.match(t,/Cy,cy@example.com,no,yes,workspace,Finishes Studio,,editor,Group: Estimating/);}

  // ---- Request access. The requester never learns the hidden sheet's name.
  r=await json('/api/access-requests/check?resourceType=sheet&resourceId='+s2.replace(/-/g,''),{cookie:cyC});
  assert.deepEqual(r.body,{exists:true,resourceType:'sheet',resourceId:s2,canView:false,role:null,name:null,pending:null});
  assert.equal((await json('/api/access-requests/check?resourceType=sheet&resourceId=nope',{cookie:cyC})).body.exists,false);
  assert.equal((await json('/api/access-requests',{cookie:cyC,body:{resourceType:'sheet',resourceId:'nope'}})).status,404);
  assert.equal((await json('/api/access-requests',{cookie:cyC,body:{resourceType:'sheet',resourceId:s2,role:'owner'}})).status,400);
  assert.equal((await json('/api/access-requests',{cookie:cyC,body:{resourceType:'sheet',resourceId:s1,role:'viewer'}})).status,409,'already has access');
  r=await json('/api/access-requests',{cookie:cyC,body:{resourceType:'sheet',resourceId:s2,role:'editor',message:'Need it for the bid'}});
  assert.equal(r.status,200);const rq=r.body.request.id;assert.equal(r.body.notified,1,'nobody manages Finance, so the system admin decides');
  r=await json('/api/access-requests',{cookie:cyC,body:{resourceType:'sheet',resourceId:s2,role:'viewer'}});assert.equal(r.body.request.id,rq,'one pending request per person and sheet');
  assert.equal((await json('/api/access-requests/check?resourceType=sheet&resourceId='+s2,{cookie:cyC})).body.pending.role,'viewer');
  assert.ok(!JSON.stringify(await state(cyC)).includes('Payroll'),'nothing about the hidden sheet reaches the requester');
  s=await state(admin);const item=s.state.inbox.find(i=>i.accessRequestId===rq);assert.ok(item);assert.deepEqual([item.to,item.kind,item.sheetId],['Ada Admin','access',s2]);assert.match(item.text,/Cy asked for editor access to the sheet “Payroll”: “Need it for the bid”/);
  r=await json('/api/access-requests',{cookie:admin});assert.deepEqual(r.body.requests.map(x=>[x.id,x.userName,x.resourceName,x.role,x.message]),[[rq,'Cy','Payroll','viewer','Need it for the bid']]);
  assert.deepEqual((await json('/api/access-requests',{cookie:cyC})).body.requests,[],'only deciders see requests');
  assert.equal((await json('/api/access-requests/'+rq,{cookie:cyC,body:{decision:'approve'}})).status,403);
  assert.equal((await json('/api/access-requests/'+rq,{cookie:admin,body:{decision:'maybe'}})).status,400);
  r=await json('/api/access-requests/'+rq,{cookie:admin,body:{decision:'approve',role:'editor'}});assert.equal(r.status,200);assert.deepEqual([r.body.request.status,r.body.request.decidedRole],['approved','editor']);
  assert.equal((await json('/api/access-requests/'+rq,{cookie:admin,body:{decision:'decline'}})).status,409,'decided once');
  r=await json('/api/access-requests/check?resourceType=sheet&resourceId='+s2,{cookie:cyC});assert.deepEqual([r.body.canView,r.body.role,r.body.name],[true,'editor','Payroll']);
  let c=await state(cyC);assert.ok(c.state.sheets.some(x=>x.id===s2));assert.ok(c.state.inbox.some(i=>i.to==='Cy'&&/gave you editor access/.test(i.text)));
  s=await state(admin);assert.equal(s.state.inbox.find(i=>i.accessRequestId===rq).read,true,'the decider’s item is marked done');

  // Owners/admins of the resource decide (not system admins); a decline does not name the sheet.
  r=await json('/api/access-requests',{cookie:eveC,body:{resourceType:'workspace',resourceId:w1,role:'commenter'}});assert.equal(r.status,200);const rq2=r.body.request.id;assert.equal(r.body.notified,2,'ADM-08: the workspace admin and the system admin');
  s=await state(admin);assert.deepEqual(s.state.inbox.filter(i=>i.accessRequestId===rq2).map(i=>i.to),['Dan','Ada Admin']);
  assert.deepEqual((await json('/api/access-requests',{cookie:danC})).body.requests.map(x=>x.id),[rq2]);
  r=await json('/api/access-requests/'+rq2,{cookie:danC,body:{decision:'decline'}});assert.equal(r.body.request.status,'declined');
  b=await state(eveC);const declined=b.state.inbox.find(i=>i.to==='Eve'&&/declined/.test(i.text));assert.ok(declined);assert.equal(declined.sheetId,undefined);assert.ok(!declined.text.includes('Finishes Studio'));
  r=await json('/api/audit?action=access.request',{cookie:admin});assert.ok(r.body.entries.length>=2);
  for(const a of ['access.approve','access.decline','group.create','group.update','group.member_add'])assert.ok((await json('/api/audit?action='+a,{cookie:admin})).body.entries.length>=1,a);

  // ---- #NO ACCESS: hidden sheets named in visible formulas (and only those) are reported to the browser.
  s=await state(admin);
  {const next=structuredClone(s.state),sh=next.sheets.find(x=>x.id===s1);sh.rows[0].cells[sh.columns[0].id]='=COUNT({Payroll::'+next.sheets.find(x=>x.id===s2).columns[0].name+'})';assert.equal((await patch(admin,s,next,'Cross-sheet formula')).status,200);}
  r=await json('/api/access/me',{cookie:bobC});assert.deepEqual(r.body.hidden,{names:['Payroll'],ids:[]});
  assert.deepEqual((await json('/api/access/me',{cookie:cyC})).body.hidden,{names:[],ids:[]},'Cy can see Payroll now');
  assert.deepEqual((await json('/api/access/me',{cookie:admin})).body,{isAdmin:true,workspaces:{},sheets:{},hidden:{names:[],ids:[]}});

  // ---- Editors can't delete sheets; deleting removes shares and pending requests.
  b=await state(bobC);assert.equal((await json('/api/access/me',{cookie:bobC})).body.sheets[s1],'editor');
  {const next=structuredClone(b.state);next.sheets=next.sheets.filter(x=>x.id!==s1);assert.equal((await patch(bobC,b,next,'Delete')).status,403,'editors cannot delete sheets');}
  r=await json('/api/access-requests',{cookie:bobC,body:{resourceType:'sheet',resourceId:s2}});assert.equal(r.status,200);
  assert.equal((await json('/api/admin/shares?resourceType=sheet&resourceId='+s2,{cookie:admin})).body.shares.length,1);
  s=await state(admin);{const next=structuredClone(s.state);next.sheets=next.sheets.filter(x=>x.id!==s2);next.workspaces=next.workspaces.filter(x=>x.id!==w2);assert.equal((await patch(admin,s,next,'Delete Finance')).status,200);}
  assert.deepEqual((await json('/api/admin/shares?resourceType=sheet&resourceId='+s2,{cookie:admin})).body.shares,[]);
  assert.deepEqual((await json('/api/access-requests',{cookie:admin})).body.requests,[],'pending requests for deleted items are gone');
  assert.ok((await json('/api/audit?action=share.cleanup',{cookie:admin})).body.entries.length>=1);
  // Deleting a group drops its shares.
  r=await json('/api/admin/groups/'+g.id,{cookie:admin,body:{delete:true}});assert.deepEqual(r.body,{deleted:true});
  assert.equal((await json('/api/access/me',{cookie:cyC})).body.sheets[s1],undefined);
  assert.deepEqual((await json('/api/admin/groups',{cookie:admin})).body.groups,[]);
 }finally{proc.kill();await once(proc,'exit').catch(()=>{});await rm(dir,{recursive:true,force:true});}
});
