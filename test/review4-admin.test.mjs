import {pgEnv} from './helpers/pg.mjs';
// UI/UX review 4, Admin & sharing (ADM-01, 02, 04, 06, 07, 08): end to end against a real server, plus the pure helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {diffState} from '../lib/state-patch.mjs';
import {accessList,personShares} from '../lib/access-list.mjs';
import {buildAccess,filterState,checkWrite} from '../lib/permissions.mjs';
import {actionWords,actionOption} from '../public/audit-labels.mjs';
import {collapsedCell,readableChange,sortUsers,lockState,actionGroups,sheetGroups,usersCSV} from '../public/admin-fix4-helpers.mjs';

const uid=()=>randomUUID();
function cloneSheet(sh,{id,name,folderId}){
 const c=structuredClone(sh),map=new Map(c.columns.map(col=>[col.id,uid()]));
 for(const col of c.columns){col.id=map.get(col.id);col.formula='';}
 const rowMap=new Map(c.rows.map(r=>[r.id,uid()]));
 for(const r of c.rows){r.id=rowMap.get(r.id);r.parentId=r.parentId?rowMap.get(r.parentId):null;r.cells=Object.fromEntries(Object.entries(r.cells).map(([k,v])=>[map.get(k),v]));}
 return {...c,id,name,folderId,forms:[],automations:[]};
}

test('ADM-01: accessList counts people who reach a sheet through groups, folders and the workspace',()=>{
 const state={workspaces:[{id:'w',name:'Harbor'}],folders:[{id:'f',workspaceId:'w',name:'Field'}],sheets:[{id:'s',name:'POs',workspaceId:'w',folderId:'f'}]};
 const users=[{id:'a',name:'Ann',isAdmin:true},{id:'b',name:'Bo'},{id:'c',name:'Cy'},{id:'d',name:'Di'},{id:'e',name:'Ed',active:false}];
 const x=accessList({state,type:'sheet',id:'s',users,userShares:[{userId:'b',resourceType:'sheet',resourceId:'s',role:'editor',createdBy:'a'}],
  groupShares:[{groupId:'g1',groupName:'PMs',resourceType:'workspace',resourceId:'w',role:'admin'},{groupId:'g2',groupName:'Supers',resourceType:'folder',resourceId:'f',role:'viewer'}],members:new Map([['g1',['c','e']],['g2',['b','d']]])});
 assert.equal(x.total,3,'Bo, Cy and Di; Ed is deactivated');
 assert.deepEqual(x.people.map(p=>[p.name,p.role,p.text]),[['Cy','admin','Admin via workspace (PMs)'],['Bo','editor','Editor on this sheet · 1 more way'],['Di','viewer','Viewer via folder Field (Supers)']]);
 assert.equal(x.people[1].own.createdByName,'Ann','granter by name, not id');
 assert.deepEqual(x.groups.map(g=>[g.groupName,g.scope,g.own,g.members.map(m=>m.name)]),[['Supers','folder',false,['Bo','Di']],['PMs','workspace',false,['Cy','Ed']]]);
 assert.deepEqual(x.admins.map(a=>a.name),['Ann']);
 const mine=personShares({userId:'b',userShares:[{userId:'b',resourceType:'sheet',resourceId:'s',role:'editor',createdBy:'a'}],groupShares:[{groupId:'g2',groupName:'Supers',resourceType:'folder',resourceId:'f',role:'viewer',createdBy:'a'}],memberships:new Map([['b',['g2']]]),users});
 assert.deepEqual(mine.map(s=>[s.via,s.resourceType,s.groupName||'',s.createdByName]),[['direct','sheet','','Ann'],['group','folder','Supers','Ann']]);
});

test('ADM-07: a shared dashboard is visible without its sources; a folder share reaches its sheets; viewers cannot edit',()=>{
 const state={workspaces:[{id:'w',name:'W'}],folders:[{id:'f',workspaceId:'w',name:'F'}],sheets:[{id:'s1',workspaceId:'w',folderId:'f',name:'A',rows:[],columns:[]},{id:'s2',workspaceId:'w',name:'B',rows:[],columns:[]}],
  dashboards:[{id:'d',workspaceId:'w',name:'Health',sheetIds:['s1','s2']}],reports:[{id:'r',workspaceId:'w',name:'R',sheetIds:['s2']}]};
 const a=buildAccess({id:'u',name:'U'},[{resourceType:'dashboard',resourceId:'d',role:'viewer'}]);
 let v=filterState(state,a);
 assert.deepEqual([v.dashboards.map(x=>x.id),v.sheets.length,v.reports.length,v.workspaces.length],[['d'],0,0,0]);
 const next=structuredClone(state);next.dashboards[0].name='Renamed';
 assert.throws(()=>checkWrite(state,next,a),/access/);
 const ed=buildAccess({id:'u',name:'U'},[{resourceType:'dashboard',resourceId:'d',role:'editor'}]);
 assert.doesNotThrow(()=>checkWrite(state,next,ed),'an editor of the dashboard may change it');
 const f=buildAccess({id:'u',name:'U'},[{resourceType:'folder',resourceId:'f',role:'editor'}]);v=filterState(state,f);
 assert.deepEqual([v.sheets.map(s=>s.id),v.folders.map(x=>x.id),v.workspaces.map(x=>x.id)],[['s1'],['f'],['w']]);
 const n2=structuredClone(state);n2.sheets[0].name='A2';assert.doesNotThrow(()=>checkWrite(state,n2,f),'folder editors edit its sheets');
 const n3=structuredClone(state);n3.sheets[1].name='B2';assert.throws(()=>checkWrite(state,n3,f));
});

test('ADM-02/04/06: admin helpers',()=>{
 assert.deepEqual(collapsedCell(null,[{role:'commenter',via:'direct'},{role:'viewer',via:'direct'},{role:'commenter',via:'direct'}]).text,'Comment · 3 sheets');
 assert.equal(collapsedCell(null,[{role:'editor',via:'group',label:'Group: Subs – Tile'},{role:'viewer',via:'group',label:'Group: Subs – Tile'}]).text,'Edit · 2 sheets · Subs – Tile');
 assert.equal(collapsedCell(null,[{role:'editor',via:'workspace'}]),null);
 assert.equal(collapsedCell({role:'admin',via:'group',label:'Group: PMs'},[]).text,'Admin');
 assert.deepEqual([actionWords('dashboard.delete'),actionWords('auth.login'),actionOption('form.submit'),actionOption('file.upload'),actionOption('folder.create'),actionWords('share.set')],['Deleted dashboard','Signed in','Form submitted','File uploaded','Folder created','Shared']);
 const g=actionGroups(['form.submit','file.upload','folder.create','auth.login']);assert.ok(g.some(([k,l])=>k==='Forms'&&l[0][1]==='Form submitted'));assert.ok(g.some(([k])=>k==='Sign-ins'));
 const sg=sheetGroups({workspaces:[{id:'o',name:'Operations'},{id:'c',name:'Company Ops'}],sheets:[{id:1,workspaceId:'o',name:'Safety incidents'},{id:2,workspaceId:'c',name:'Safety incidents'}]});
 assert.deepEqual(sg.map(([w,l])=>l[0][1]),['Operations › Safety incidents','Company Ops › Safety incidents']);
 assert.deepEqual(readableChange('{"name":"A","active":true}','{"name":"A","active":false}'),[{field:'Active',before:'Yes',after:'No'}]);
 assert.equal(readableChange('viewer','editor'),null);
 const now=Date.parse('2026-12-04T12:00:00Z'),locked={name:'Lena',lockedUntil:'2026-12-04T12:14:10Z',failedAttempts:5};
 assert.equal(lockState(locked,now).label,'Locked · 15 min');assert.equal(lockState({name:'x',lockedUntil:'2026-12-04T11:00:00Z'},now),null);
 const list=[{name:'B',lastLoginAt:'2026-12-01'},{name:'A',active:false},locked];
 assert.deepEqual(sortUsers(list,{key:'status'},now).map(u=>u.name),['Lena','B','A']);
 assert.deepEqual(sortUsers(list,{key:'name',dir:-1},now).map(u=>u.name),['Lena','B','A']);
 assert.match(usersCSV([locked],now),/Lena,,Member,Locked,Never/);
});

test('review 4 Admin & sharing over HTTP: item shares, full access lists, unlock, requests, audit',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-r4admin-'));const port=String(46000+Math.floor(Math.random()*900));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'t.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 let stderr='';proc.stderr.on('data',b=>stderr+=b);
 await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Server startup timed out')),15000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(t);resolve();}});proc.on('exit',c=>{clearTimeout(t);reject(Error('Server exited '+c+' '+stderr));});});
 const url=`http://127.0.0.1:${port}`,cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const req=(route,{cookie='',body}={})=>fetch(url+route,{method:body===undefined?'GET':'POST',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const json=async(route,opts)=>{const r=await req(route,opts);return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async c=>(await json('/api/state',{cookie:c})).body;
 const patch=(c,base,next,label='Edit')=>json('/api/patch',{cookie:c,body:{revision:base.revision,patch:diffState(base.state,next),label}});
 const login=async(email,password)=>{const r=await req('/api/auth/login',{body:{email,password}});assert.equal(r.status,200,'login '+email);return cookieOf(r);};
 try{
  let r=await json('/api/auth/setup',{body:{name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'}});const admin=cookieOf(r.r);
  const mk=async n=>(await json('/api/admin/users',{cookie:admin,body:{name:n,email:n.toLowerCase()+'@example.com',password:'password-'+n}})).body.user;
  const bob=await mk('Bob'),cy=await mk('Cy'),dan=await mk('Dan');
  const [bobC,cyC,danC]=await Promise.all(['Bob','Cy','Dan'].map(n=>login(n.toLowerCase()+'@example.com','password-'+n)));
  let s=await state(admin);const w1=s.state.workspaces[0].id,s1=s.state.sheets[0].id,fid=uid(),s2=uid(),did=uid(),rid=uid(),formId=uid();
  {const next=structuredClone(s.state);next.folders.push({id:fid,workspaceId:w1,name:'Field'});next.sheets.push(cloneSheet(next.sheets[0],{id:s2,name:'Daily logs',folderId:fid}));
   next.sheets[0].forms=[...(next.sheets[0].forms||[]),{id:formId,name:'Safety form',columnIds:[next.sheets[0].columns[0].id]}];
   next.dashboards=[...(next.dashboards||[]),{id:did,workspaceId:w1,name:'Health',sheetIds:[s1,s2],panels:['status'],widgets:[]}];next.reports=[...(next.reports||[]),{id:rid,workspaceId:w1,name:'Open items',sheetIds:[s1],columns:['$task'],filters:[]}];
   const x=await patch(admin,s,next,'Setup');assert.equal(x.status,200,JSON.stringify(x.body));}

  // ---- ADM-07: share a dashboard alone.
  assert.equal((await json('/api/shares/dashboard/'+did,{cookie:bobC})).status,404,'no access, no share info');
  r=await json('/api/shares/dashboard/'+did,{cookie:admin,body:{userId:bob.id,role:'viewer'}});assert.equal(r.status,200,JSON.stringify(r.body));
  let b=await state(bobC);assert.deepEqual([b.state.dashboards.map(d=>d.id),b.state.sheets.length],[[did],0],'dashboard yes, its sheets no');
  r=await json('/api/access/me',{cookie:bobC});assert.deepEqual(r.body.hiddenSources,{[did]:2});
  {const next=structuredClone(b.state);next.dashboards[0].name='Mine now';assert.equal((await patch(bobC,b,next)).status,403,'viewers cannot change the dashboard');}
  r=await json('/api/shares/dashboard/'+did,{cookie:bobC});assert.deepEqual([r.body.myRole,r.body.canManage,r.body.people.map(p=>p.name)],['viewer',false,['Bob']],'read-only list for viewers');
  // A report and a folder are shared the same way; a folder share reaches its sheets.
  assert.equal((await json('/api/shares/report/'+rid,{cookie:admin,body:{userId:cy.id,role:'viewer'}})).status,200);
  assert.equal((await json('/api/shares/folder/'+fid,{cookie:admin,body:{userId:cy.id,role:'editor'}})).status,200);
  let c=await state(cyC);assert.deepEqual([c.state.reports.map(x=>x.id),c.state.sheets.map(x=>x.id),c.state.folders.map(x=>x.id)],[[rid],[s2],[fid]]);
  {const next=structuredClone(c.state);next.sheets[0].name='Daily logs 2';assert.equal((await patch(cyC,c,next)).status,200,'folder editors edit its sheets');}
  // A form shared alone opens without access to its sheet.
  assert.equal((await req('/f/'+formId,{cookie:danC})).status,403);
  assert.equal((await json('/api/shares/form/'+formId,{cookie:admin,body:{userId:dan.id,role:'editor'}})).status,200);
  assert.notEqual((await req('/f/'+formId,{cookie:danC})).status,403);
  assert.equal((await state(danC)).state.sheets.length,0);
  // Deleting the dashboard drops its shares.
  s=await state(admin);{const next=structuredClone(s.state);next.dashboards=next.dashboards.filter(d=>d.id!==did);assert.equal((await patch(admin,s,next,'Delete dashboard')).status,200);}
  assert.deepEqual((await json('/api/admin/shares?resourceType=dashboard&resourceId='+did,{cookie:admin})).body.shares,[]);

  // ---- ADM-01: the sheet's Share list counts people who come through a group on the workspace.
  const g=(await json('/api/admin/groups',{cookie:admin,body:{name:'PMs',memberIds:[dan.id]}})).body.group;
  assert.equal((await json('/api/shares/workspace/'+w1,{cookie:admin,body:{groupId:g.id,role:'editor'}})).status,200);
  r=await json('/api/shares/sheet/'+s1,{cookie:admin});
  assert.ok(r.body.people.some(p=>p.name==='Dan'&&p.text==='Editor via workspace (PMs)'),JSON.stringify(r.body.people));
  assert.deepEqual(r.body.groups.map(x=>[x.groupName,x.scope,x.members.map(m=>m.name)]),[['PMs','workspace',['Dan']]]);
  r=await json('/api/admin/access/user/'+dan.id,{cookie:admin});assert.deepEqual(r.body.shares.map(x=>[x.via,x.resourceType,x.groupName||'',x.createdByName]),[['direct','form','','Ada Admin'],['group','workspace','PMs','Ada Admin']]);
  assert.equal((await json('/api/admin/access/user/'+dan.id,{cookie:bobC})).status,403);

  // ---- ADM-06: locked accounts show, and an admin can unlock them or sign them out everywhere.
  for(let i=0;i<5;i++)await req('/api/auth/login',{body:{email:'bob@example.com',password:'nope'}});
  assert.equal((await req('/api/auth/login',{body:{email:'bob@example.com',password:'password-Bob'}})).status,429);
  r=await json('/api/admin/users',{cookie:admin});const lb=r.body.users.find(u=>u.id===bob.id);assert.ok(lb.lockedUntil);assert.equal(lb.failedAttempts,5);
  assert.equal((await json('/api/admin/users/'+bob.id+'/unlock',{cookie:bobC,body:{}})).status,403);
  assert.equal((await json('/api/admin/users/'+bob.id+'/unlock',{cookie:admin,body:{}})).status,200);
  assert.equal((await json('/api/admin/users',{cookie:admin})).body.users.find(u=>u.id===bob.id).lockedUntil,undefined);
  const bob2=await login('bob@example.com','password-Bob');
  r=await json('/api/admin/users/'+bob.id+'/sign-out',{cookie:admin,body:{}});assert.equal(r.status,200);assert.ok(r.body.sessions>=2);
  assert.equal((await json('/api/state',{cookie:bob2})).status,401,'signed out everywhere');

  // ---- ADM-08: requests reach the managers and the system admins; the requester can withdraw.
  const eve=await mk('Eve'),eveC=await login('eve@example.com','password-Eve');
  assert.equal((await json('/api/shares/sheet/'+s1,{cookie:admin,body:{userId:dan.id,role:'admin'}})).status,200);
  r=await json('/api/access-requests',{cookie:eveC,body:{resourceType:'sheet',resourceId:s1,role:'viewer',message:'Closeout walk'}});assert.equal(r.body.notified,2);const rq=r.body.request.id;
  r=await json('/api/access-requests/check?resourceType=sheet&resourceId='+s1,{cookie:eveC});assert.deepEqual([r.body.pending.message,r.body.pending.askedNames],['Closeout walk',['Dan','Ada Admin']]);
  r=await json('/api/access-requests?recent=1',{cookie:admin});assert.deepEqual(r.body.requests.map(x=>[x.id,x.askedNames.length]),[[rq,2]]);assert.ok(Array.isArray(r.body.recent));
  assert.equal((await json('/api/access-requests/'+rq,{cookie:danC,body:{decision:'withdraw'}})).status,403);
  r=await json('/api/access-requests/'+rq,{cookie:eveC,body:{decision:'withdraw'}});assert.equal(r.body.request.status,'withdrawn');
  assert.equal((await json('/api/access-requests/check?resourceType=sheet&resourceId='+s1,{cookie:eveC})).body.pending,null);
  s=await state(admin);assert.ok(s.state.inbox.filter(i=>i.accessRequestId===rq).every(i=>i.read),'their notifications are done');
  assert.equal(eve.name,'Eve');

  // ---- ADM-04: hide sign-ins, every logged action type, readable CSV in local time.
  r=await json('/api/audit?hideSignIns=1&limit=500',{cookie:admin});assert.ok(r.body.entries.length&&r.body.entries.every(e=>!e.action.startsWith('auth.')));
  r=await json('/api/audit/actions',{cookie:admin});for(const a of ['auth.login','share.set','user.unlock','user.sign_out_all','access.withdraw'])assert.ok(r.body.actions.includes(a),a);
  assert.equal((await json('/api/audit/actions',{cookie:bobC})).status,401);
  {const x=await req('/api/audit/export?format=csv&tz=America/New_York&action=share.set',{cookie:admin});const t=(await x.text()).replace(/^\ufeff/,'');const [h,row]=t.split('\r\n');
   assert.ok(h.startsWith('When (America/New_York),User,Action,Item,Summary,Before,After,Entry id,Time (UTC)'),h);assert.match(row,/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,Ada Admin,Shared,/);}
 }finally{proc.kill();await once(proc,'exit').catch(()=>{});await rm(dir,{recursive:true,force:true});}
});
