import {pgEnv} from './helpers/pg.mjs';
// Review 4 nav: sidebar tree, create rights (NAV-04), moving to another workspace and name clashes (NAV-07),
// links to missing things (NAV-08) and the shell's 404s.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {navTreeModel,navTreeRows,navCanCreateWorkspace,navCanEditWorkspace,navCanManageWorkspace,navSheetRole,navEditableSheets,navNameClash,navClashMessage,navMoveSheet,navMoveFolder,navMissingTarget} from '../public/nav-helpers.mjs';
import {buildAccess,checkWrite,canCreateWorkspace} from '../lib/permissions.mjs';
import {navSafeError,navShellStatus,navWantsShell} from '../lib/nav-http.mjs';
import {parsePath} from '../lib/routes.mjs';
import {diffState} from '../lib/state-patch.mjs';

const world=()=>({
 workspaces:[{id:'w1',name:'Harbor View'},{id:'w2',name:'Company Ops'},{id:'w3',name:'Midtown'}],
 folders:[{id:'f1',workspaceId:'w1',name:'Field'},{id:'f2',workspaceId:'w2',name:'Project templates'},{id:'f3',workspaceId:'w2',name:'Safety'}],
 sheets:[
  {id:'s1',workspaceId:'w1',folderId:'f1',name:'HV – Punch list',columns:[],rows:[{id:'r1',cells:{}}],forms:[{id:'form1',name:'Punch item'}],automations:[{id:'a1'}]},
  {id:'s2',workspaceId:'w1',folderId:null,name:'HV – Schedule',columns:[],rows:[],forms:[],automations:[]},
  {id:'s3',workspaceId:'w2',folderId:'f2',name:'Punch list',columns:[],rows:[],forms:[],automations:[]},
  {id:'s4',workspaceId:'w3',folderId:null,name:'MC – Punch list',columns:[],rows:[],forms:[],automations:[]},
  {id:'s5',workspaceId:'w3',folderId:null,name:'MC – RFIs',columns:[],rows:[],forms:[],automations:[]},
 ],reports:[{id:'rep1',workspaceId:'w1',name:'R',sheetIds:['s1']}],dashboards:[],portfolios:[],requests:[],inbox:[],activity:[],people:[]});

test('tree: every workspace, the current one open, collapsible, filter keeps matches with their folders',()=>{
 const st=world();
 let m=navTreeModel(st,{currentWs:'w1'});
 assert.deepEqual(m.map(w=>[w.workspace.name,w.open,w.count]),[['Harbor View',true,2],['Company Ops',false,1],['Midtown',false,2]]);
 assert.deepEqual(m[0].sheets.map(s=>s.id),['s2']);assert.deepEqual(m[0].folders[0].sheets.map(s=>s.id),['s1']);
 assert.equal(navTreeRows(m),3+1+1+1,'workspace rows, plus the open workspace\'s sheet, folder and folder sheet');
 m=navTreeModel(st,{currentWs:'w1',collapsed:new Set(['w1']),open:new Set(['w3'])});
 assert.deepEqual(m.map(w=>w.open),[false,false,true]);
 m=navTreeModel(st,{currentWs:'w1',collapsed:new Set(['f1'])});assert.equal(m[0].folders[0].open,false);
 m=navTreeModel(st,{query:'punch',currentWs:'w1',collapsed:new Set(['w1','f1'])});
 const names=m.flatMap(w=>[...w.sheets,...w.folders.flatMap(f=>f.sheets)].map(s=>s.name));
 assert.deepEqual(names.sort(),['HV – Punch list','MC – Punch list','Punch list']);
 assert.ok(m.every(w=>w.open&&w.folders.every(f=>f.open)),'matches are shown even inside closed workspaces and folders');
 assert.ok(!m.find(w=>w.workspace.id==='w2').folders.some(f=>f.folder.name==='Safety'),'folders without a match are left out');
 m=navTreeModel(st,{query:'midtown'});assert.deepEqual(m.map(w=>[w.workspace.name,w.count]),[['Midtown',2]],'a workspace name match shows all of it');
 assert.deepEqual(navTreeModel(st,{query:'zzz'}),[]);
});

test('create rights (NAV-04): admins and editors of a workspace; sheet-only editors, viewers and unknown access cannot',()=>{
 const st=world(),info=x=>({loaded:true,workspaces:{},sheets:{},...x});
 assert.equal(navCanCreateWorkspace({user:{isAdmin:true}}),true);
 assert.equal(navCanCreateWorkspace({user:null}),true,'no accounts: local single user');
 assert.equal(navCanCreateWorkspace({user:{id:'u'},info:{loaded:false}}),false,'not known yet: offer nothing');
 assert.equal(navCanCreateWorkspace({user:{id:'u'},info:info({sheets:{s1:'owner'}})}),false,'sheet shares do not count');
 assert.equal(navCanCreateWorkspace({user:{id:'u'},info:info({workspaces:{w1:'viewer'}})}),false);
 assert.equal(navCanCreateWorkspace({user:{id:'u'},info:info({workspaces:{w1:'editor'}})}),true);
 const luis={user:{id:'u'},info:info({sheets:{s1:'editor',s2:'viewer'}})};
 assert.equal(navCanEditWorkspace('w1',luis),false);assert.equal(navSheetRole(st.sheets[0],luis),'editor');
 assert.deepEqual(navEditableSheets(st,luis).map(s=>s.id),['s1']);
 assert.equal(navCanManageWorkspace('w1',{user:{id:'u'},info:info({workspaces:{w1:'editor'}})}),false);
 assert.equal(navCanManageWorkspace('w1',{user:{id:'u'},info:info({workspaces:{w1:'admin'}})}),true);
 // Server: the same rule in checkWrite.
 const bob=shares=>buildAccess({id:'b',name:'Bob'},shares),sh=(t,id,role)=>({resourceType:t,resourceId:id,role});
 assert.equal(canCreateWorkspace(bob([sh('sheet','s1','editor')])),false);assert.equal(canCreateWorkspace(bob([sh('workspace','w2','editor')])),true);
 const add=n=>{const x=structuredClone(st);x.workspaces.push({id:'w9',name:'Foreman test'});return x;};
 assert.throws(()=>checkWrite(st,add(),bob([sh('sheet','s1','editor')])),e=>e.status===403&&/create workspaces/.test(e.message));
 assert.deepEqual(checkWrite(st,add(),bob([sh('workspace','w1','editor')])).addedWorkspaces,['w9']);
 assert.doesNotThrow(()=>checkWrite(st,add(),buildAccess({id:'a',isAdmin:true})));
});

test('names stay unique company-wide (NAV-07): the clash names the other sheet\'s workspace and folder; the server refuses it too',()=>{
 const st=world();
 const c=navNameClash(st,' punch LIST ','s1');assert.equal(c.sheet.id,'s3');
 assert.equal(navClashMessage(c,'Punch list'),'“Punch list” is already the name of a sheet in Company Ops › Project templates. Sheet names are unique across all workspaces so formulas can find them. Choose another name.');
 assert.equal(navNameClash(st,'HV – Punch list','s1'),null,'its own name is fine');
 assert.match(navClashMessage(navNameClash(st,'MC – RFIs','s1'),'MC – RFIs'),/in Midtown\./,'no folder: just the workspace');
 const bob=shares=>buildAccess({id:'b',name:'Bob'},shares),sh=(t,id,role)=>({resourceType:t,resourceId:id,role});
 const ren=name=>{const x=structuredClone(st);x.sheets[0].name=name;return x;};
 assert.throws(()=>checkWrite(st,ren('Punch list'),bob([sh('sheet','s1','editor'),sh('sheet','s3','viewer')])),e=>e.status===409&&/Company Ops › Project templates/.test(e.message));
 assert.throws(()=>checkWrite(st,ren('Punch list'),bob([sh('sheet','s1','editor')])),e=>e.status===409&&!/Company Ops/.test(e.message),'a sheet you can\'t open is not located');
 assert.doesNotThrow(()=>checkWrite(st,ren('HV – Punch items'),bob([sh('sheet','s1','editor')])));
 assert.doesNotThrow(()=>checkWrite(st,ren('hv – punch LIST'),bob([sh('sheet','s1','editor')])),'changing only the case is not a clash');
});

test('move to another workspace (NAV-07): the sheet keeps rows, forms and automations; a folder takes its sheets; the server checks rights',()=>{
 const st=world(),n=structuredClone(st);
 navMoveSheet(n,'s1','w2','f3');const s=n.sheets.find(x=>x.id==='s1');
 assert.deepEqual([s.workspaceId,s.folderId,s.rows.length,s.forms[0].id,s.automations.length],['w2','f3',1,'form1',1]);
 const n2=structuredClone(st);navMoveSheet(n2,'s1','w2','f1');assert.equal(n2.sheets[0].folderId,null,'a folder of another workspace falls back to the root');
 assert.throws(()=>navMoveSheet(structuredClone(st),'s1','nope'),/Choose a workspace/);
 const n3=structuredClone(st);assert.deepEqual(navMoveFolder(n3,'f1','w3'),['s1']);
 assert.deepEqual([n3.folders[0].workspaceId,n3.sheets[0].workspaceId,n3.sheets[0].folderId],['w3','w3','f1']);
 const bob=shares=>buildAccess({id:'b',name:'Bob'},shares),sh=(t,id,role)=>({resourceType:t,resourceId:id,role});
 assert.throws(()=>checkWrite(st,n,bob([sh('sheet','s1','editor'),sh('workspace','w2','editor')])),/owner or admin/,'moving needs admin on the sheet');
 assert.throws(()=>checkWrite(st,n,bob([sh('sheet','s1','admin')])),/editor access to “Company Ops”/,'and edit rights where it goes');
 assert.doesNotThrow(()=>checkWrite(st,n,bob([sh('sheet','s1','admin'),sh('workspace','w2','editor')])));
 assert.throws(()=>checkWrite(st,n3,bob([sh('workspace','w1','editor'),sh('workspace','w3','editor')])),/owner or admin/,'a folder move needs admin on its sheets');
 assert.doesNotThrow(()=>checkWrite(st,n3,bob([sh('workspace','w1','admin'),sh('workspace','w3','editor')])));
});

test('missing links (NAV-08): unknown pages, sheets, reports and dashboards; presets are not missing',()=>{
 const st=world(),miss=p=>navMissingTarget(parsePath(p,st),p,st,{report:id=>id==='source-s1',dashboard:id=>id==='sheet-s1'});
 assert.deepEqual(miss('/nonsense'),{type:'page',path:'/nonsense'});
 assert.deepEqual(miss('/sheets/deadbeef'),{type:'sheet',id:'deadbeef'});
 assert.equal(miss('/sheets/s1'),null);assert.equal(miss('/home'),null);assert.equal(miss('/'),null);
 assert.deepEqual(miss('/reports/xyz'),{type:'report',id:'xyz'});assert.equal(miss('/reports/rep1'),null);assert.equal(miss('/reports/source-s1'),null);assert.equal(miss('/reports'),null);
 assert.deepEqual(miss('/dashboards/xyz'),{type:'dashboard',id:'xyz'});assert.equal(miss('/dashboards/sheet-s1'),null);
 assert.deepEqual(miss('/portfolios/p9'),{type:'planning',page:'portfolios',id:'p9'});
 // Server helpers
 assert.equal(navShellStatus('/sheets/deadbeef',st),404);assert.equal(navShellStatus('/sheets/s1',st),200);assert.equal(navShellStatus('/home',st),200);
 assert.equal(navSafeError(Object.assign(Error("ENOENT: no such file or directory, open '/Users/x/fs-sheets/public/nonsense'"),{code:'ENOENT'})),'Not found');
 assert.equal(navSafeError(Error('open /Users/x/secret failed')),'Something went wrong.');assert.equal(navSafeError(Error('Choose a sheet.')),'Choose a sheet.');
 assert.equal(navWantsShell({method:'GET',url:'/nonsense',headers:{}}),true);assert.equal(navWantsShell({method:'GET',url:'/nope.js',headers:{}}),false);assert.equal(navWantsShell({method:'GET',url:'/api/x',headers:{accept:'text/html'}}),false);
});

test('app.js wires the nav module with marked hooks; served to the browser',async()=>{
 const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
 for(const hook of ['initNav({','navSidebarTree()','navPlanningGroup(','navCreateMenuHTML(','navHomeActions(','navNoteRoute(','navNotFoundShown()','navWorkspaceSettings(','navAccountItems()','navClashMessage(navNameClash('])assert.ok(app.includes(hook),hook);
 assert.ok(!app.includes('class="workspace-control"'),'the one-workspace picker is gone');
});

test('server: unknown paths get the app shell with 404 and no file path; managers; a moved sheet\'s form still works',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-nav-test-'));const port=String(24000+Math.floor(Math.random()*12000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'test.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),15000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code));});});
 const url=`http://127.0.0.1:${port}`;
 try{
  for(const p of ['/nonsense','/nonsense/deeper','/sheets/deadbeef']){const r=await fetch(url+p);const body=await r.text();assert.equal(r.status,404,p);assert.match(r.headers.get('content-type'),/text\/html/,p);assert.match(body,/<div id="app">/,p);assert.ok(!body.includes(process.cwd()),p);}
  {const r=await fetch(url+'/nope.js');assert.equal(r.status,404);const body=await r.text();assert.ok(!/Users|public\//.test(body),body);assert.deepEqual(JSON.parse(body),{error:'Not found'});}
  let cur=await (await fetch(url+'/api/state')).json();const st=cur.state,sh=st.sheets[0],col=sh.columns[0];
  {const r=await fetch(url+'/sheets/'+sh.id.replace(/-/g,''));assert.equal(r.status,200);}
  {const r=await fetch(url+'/api/workspaces/'+encodeURIComponent(st.workspaces[0].id)+'/managers');assert.equal(r.status,200);assert.equal((await r.json()).workspace,st.workspaces[0].name);}
  assert.equal((await fetch(url+'/api/workspaces/nope/managers')).status,404);
  // A second workspace, a public form on the sheet, then the sheet moves there: rows and the form go with it.
  const w2=randomUUID(),post=(route,body)=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(async r=>({status:r.status,body:await r.json().catch(()=>null)}));
  let next=structuredClone(st);next.workspaces.push({id:w2,name:'Closed projects'});next.sheets[0].forms=[...(next.sheets[0].forms||[]),{id:'form-nav-001',name:'Move check',columnIds:[col.id],requiredIds:[],public:true}];
  let r=await post('/api/patch',{revision:cur.revision,patch:diffState(st,next),label:'Setup'});assert.equal(r.status,200,JSON.stringify(r.body));
  cur=await (await fetch(url+'/api/state')).json();next=structuredClone(cur.state);const rows=next.sheets[0].rows.length;navMoveSheet(next,sh.id,w2,null);
  r=await post('/api/patch',{revision:cur.revision,patch:diffState(cur.state,next),label:'Moved'});assert.equal(r.status,200,JSON.stringify(r.body));
  r=await post('/api/forms/form-nav-001/submit',{answers:{[col.id]:'After the move'},fileIds:[]});assert.equal(r.status,200,JSON.stringify(r.body));
  cur=await (await fetch(url+'/api/state')).json();const moved=cur.state.sheets.find(x=>x.id===sh.id);
  assert.equal(moved.workspaceId,w2);assert.equal(moved.rows.length,rows+1);assert.ok(moved.rows.some(x=>x.cells[col.id]==='After the move'));
 }finally{proc.kill();await new Promise(r=>proc.once('exit',r));await rm(dir,{recursive:true,force:true});}
});
