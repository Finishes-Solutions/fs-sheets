// UI/UX review 4 (views): company-wide dashboards, reports and planning; dashboard layout; report totals;
// DataTable snapshots; charts from reports; the item access check.
import {pgEnv} from './helpers/pg.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {diffState} from '../lib/state-patch.mjs';
import {resolveSheetIds,withSources,listItems,canEditItem,canCreateItems,pickHome,totalsColumns,dashboardLayout,moveBlock,applyLayout,metricsHidden,rowPath,validateViewSources} from '../lib/views-scope.mjs';
import {reportWidgetData} from '../lib/report-widgets.mjs';
import {widgetData,validateWidgets} from '../lib/widgets.mjs';
import {snapshotTable,snapshotText} from '../lib/advanced-planning.mjs';
import {entriesFor,summarize,runReport} from '../lib/reporting.mjs';
import {validatePlanning} from '../lib/planning.mjs';
import {resolveLocation} from '../lib/navigation.mjs';

const col=(id,name,type='text',extra={})=>({id,name,type,...extra});
function fixture(){
 const punch=(id,ws,rows)=>({id,workspaceId:ws,folderId:null,name:id.toUpperCase()+' punch',columns:[col(id+'-t','Item'),col(id+'-s','Status','select'),col(id+'-d','Due','date'),col(id+'-c','Cost','currency')],rows:rows.map((r,i)=>({id:id+'-r'+i,parentId:null,cells:{[id+'-t']:r[0],[id+'-s']:r[1],[id+'-d']:r[2],[id+'-c']:r[3]??''}})),forms:[],automations:[]});
 return {schemaVersion:1,workspaces:[{id:'w1',name:'Harbor'},{id:'w2',name:'Midtown'},{id:'w3',name:'Ops'}],folders:[],
  sheets:[punch('a','w1',[['Grout','Open','2026-11-01',10],['Caulk','Closed','2026-11-02',5]]),punch('b','w2',[['Paint','Open','2026-11-03',7],['Trim','In progress','2027-01-01',3]]),punch('c','w3',[['Spare','Open','',1]])],
  reports:[{id:'r1',workspaceId:'w1',name:'All punch',sheetIds:['a'],sourceWorkspaceIds:['w2'],columns:['$task','Status','Due'],filters:[]}],
  dashboards:[{id:'d1',workspaceId:'w1',name:'Dash',sheetIds:['a'],panels:['status','items'],widgets:[{id:'g1',type:'bar',sheetId:'a',groupBy:'a-s',agg:'count'},{id:'g2',type:'bar',sheetId:'',reportId:'r1',groupBy:'$sheet',agg:'count'}]}],
  portfolios:[],scenarios:[],dataTables:[],dynamicViews:[],activity:[]};
}

test('VEW-01/03: sources resolve across workspaces; whole workspaces pick up new sheets; reports count their sheets',()=>{
 const st=fixture();
 assert.deepEqual(resolveSheetIds(st,st.reports[0]),['a','b']);
 st.sheets.push({...structuredClone(st.sheets[1]),id:'b2',name:'New Midtown sheet'});
 assert.deepEqual(resolveSheetIds(st,st.reports[0]),['a','b','b2'],'a sheet added to a whole-workspace source joins automatically');
 assert.deepEqual(resolveSheetIds(st,{sheetIds:['c'],sourceReportIds:['r1']}),['c','a','b','b2']);
 assert.deepEqual(withSources(st,{sheetIds:['hidden','a']}).sheetIds,['a'],'only sheets present in this person’s view are read');
 // Lists are company-wide; the optional filter shows what is saved in one workspace.
 st.dashboards.push({id:'d2',workspaceId:'w2',name:'Midtown',sheetIds:['b'],panels:[]});
 assert.equal(listItems(st,'dashboards').length,2);
 assert.deepEqual(listItems(st,'dashboards','w2').map(d=>d.id),['d2']);
});

test('VEW-04: edit rights mirror the server (editor on the home workspace or on every source sheet)',()=>{
 const d={workspaceId:'w1',sheetIds:['a','b'],widgets:[{sheetId:'c'}]};
 const roles=(ws,sh)=>({known:true,roleOfWorkspace:id=>ws[id]||null,roleOfSheet:id=>sh[id]||null});
 assert.equal(canEditItem(d,{isAdmin:true}),true);
 assert.equal(canEditItem(d,roles({w1:'editor'},{})),true);
 assert.equal(canEditItem(d,roles({w1:'viewer'},{a:'editor',b:'editor'})),false,'the chart sheet counts too');
 assert.equal(canEditItem(d,roles({w1:'viewer'},{a:'editor',b:'editor',c:'owner'})),true);
 assert.equal(canEditItem(d,roles({w1:'commenter'},{a:'viewer'})),false);
 assert.equal(canCreateItems({known:true,workspaceRoles:{w1:'viewer'},sheetRoles:{a:'viewer'}}),false);
 assert.equal(canCreateItems({known:true,workspaceRoles:{w1:'viewer'},sheetRoles:{a:'editor'}}),true);
 const st=fixture();
 assert.equal(pickHome(st,{current:'w1',sheetIds:['b'],known:true,roleOfWorkspace:id=>({w2:'editor'})[id]}),'w2');
 assert.equal(pickHome(st,{current:'w1',sheetIds:['b'],known:true,roleOfWorkspace:id=>({w1:'admin'})[id]}),'w1');
});

test('VEW-06: report totals use the report’s own Status and Due columns, and the suggested mappings',()=>{
 assert.deepEqual(totalsColumns({columns:['$task','Location','Status','Due']}),{status:'Status',date:'Due',chosen:false});
 assert.deepEqual(totalsColumns({columns:['$task','$status','$due']}),{status:'$status',date:'$due',chosen:false});
 assert.deepEqual(totalsColumns({columns:['$task'],totals:{date:'Finish'}}),{status:'$status',date:'Finish',chosen:true});
 const st=fixture(),entries=entriesFor(st,['a','b'],{sheetMappings:{}});
 // No saved mappings: $status / $due come from the suggested columns instead of being blank.
 assert.deepEqual(entries.map(e=>e.mapped.$status),['Open','Closed','Open','In progress']);
 const s=summarize(entries,{statusColumn:'$status',dateColumn:'$due',asOf:'2026-12-03'});
 assert.deepEqual([s.complete,s.overdue],[1,2]);
 const named=summarize(runReport(st,withSources(st,st.reports[0])).rows,{statusColumn:'Status',dateColumn:'Due',asOf:'2026-12-03'});
 assert.deepEqual([named.total,named.complete,named.overdue],[4,1,2]);
});

test('VEW-02: dashboard layout keeps order and width; removed blocks are hidden or deleted on Save',()=>{
 const d=fixture().dashboards[0];
 assert.deepEqual(dashboardLayout(d).map(b=>b.id),['metrics','panel-status','panel-items','g1','g2'],'tiles show while built-in panels are on');
 const d0={...d,panels:[]};assert.equal(metricsHidden(d0),true);assert.equal(metricsHidden({...d0,hideMetrics:false}),false);
 const full={...d,hideMetrics:false};let layout=dashboardLayout(full);
 assert.equal(layout[0].id,'metrics');assert.equal(layout[0].span,3);
 layout=moveBlock(layout,'g2','metrics',false);assert.deepEqual(layout.map(b=>b.id),['g2','metrics','panel-status','panel-items','g1']);
 layout.find(b=>b.id==='g1').span=2;layout=layout.filter(b=>b.id!=='panel-items'&&b.id!=='g2'&&b.id!=='metrics');
 const saved=applyLayout(full,layout);
 assert.deepEqual(saved.panels,['status']);assert.equal(saved.hideMetrics,true);assert.deepEqual(saved.widgets.map(w=>w.id),['g1']);
 assert.deepEqual(dashboardLayout(saved),[{id:'panel-status',span:2},{id:'g1',span:2}]);
 // A chart added later is appended; a full-width chart starts at 3 columns.
 saved.widgets.push({id:'g3',type:'metric',sheetId:'a',wide:true});assert.deepEqual(dashboardLayout(saved).at(-1),{id:'g3',span:3});
 assert.throws(()=>validateViewSources({dashboards:[{...saved,layout:[{id:'x',span:4}]}]}),/layout/);
 assert.throws(()=>validateViewSources({reports:[{name:'R',sourceWorkspaceIds:'w1'}]}),/sources/);
 validateViewSources({dashboards:[saved],reports:fixture().reports});
});

test('VEW-01: a chart can read a report, covering every sheet the report reads',()=>{
 const st=fixture(),w=st.dashboards[0].widgets[1];
 validateWidgets(st,st.dashboards[0]);
 const data=widgetData(st,w);assert.deepEqual(data.points.map(p=>[p.label,p.value]).sort(),[['A punch',2],['B punch',2]]);
 const total=reportWidgetData(st,{type:'metric',reportId:'r1',agg:'sum',valueColumn:'Cost'});assert.equal(total.value,25);
 const filtered=reportWidgetData(st,{type:'metric',reportId:'r1',agg:'count',filterColumn:'Status',filterValue:'open'});assert.equal(filtered.value,2);
 assert.match(reportWidgetData(st,{type:'bar',reportId:'nope',groupBy:'$sheet'}).error,/Report not found/);
});

test('VEW-03: portfolios and scenarios may read sheets from any workspace (server validation)',()=>{
 const st=fixture();st.portfolios=[{id:'p',workspaceId:'w1',name:'All projects',sheetIds:['a','b','c'],sourceWorkspaceIds:['w2']}];
 validatePlanning(st);
 st.portfolios[0].sheetIds.push('missing');assert.throws(()=>validatePlanning(st),/existing source sheets/);
});

test('VEW-05: report rows carry their outline path',()=>{
 const s={rows:[{id:'1',parentId:null,cells:{t:'Unit type A'}},{id:'2',parentId:'1',cells:{t:'Primary bath'}},{id:'3',parentId:'2',cells:{t:'Floor'}}]};
 assert.deepEqual(rowPath(s,'3',(sh,r)=>r.cells.t),['Unit type A','Primary bath']);assert.deepEqual(rowPath(s,'1',(sh,r)=>r.cells.t),[]);
});

test('VEW-07: DataTable snapshots keep readable values, numbers with their type, and the outline path',()=>{
 const sheet={id:'fs',workspaceId:'w1',name:'Finish schedule',columns:[col('t','Room'),col('q','Qty','number'),col('u','Unit cost','currency'),col('x','Extended','currency',{formula:'=[Qty]@row*[Unit cost]@row'}),col('v','Vendor','lookupSelect'),col('ap','Approval','approval'),col('lbl','Label','text',{formula:'=Vendor@row'})],
  rows:[{id:'p',parentId:null,cells:{t:'Unit type A'}},{id:'r',parentId:'p',cells:{t:'Primary bath – Walls',q:3192,u:0.42,v:{value:'Sherwin-Williams',rowId:'z'},ap:{status:'Approved',by:'Ray',at:'2026-11-01T00:00:00Z'}}}],forms:[],automations:[]};
 const st={...fixture(),sheets:[sheet]};
 const snap=snapshotTable(st,sheet),row=snap.rows.find(r=>r.id==='r');
 assert.equal(snap.columns.find(c=>c.id==='x').type,'currency','a currency formula stays currency');
 assert.equal(row.cells.x,1340.64,'no floating-point tail');
 assert.equal(row.path,'Unit type A');
 assert.equal(row.cells.v.value,'Sherwin-Williams','editable typed values are kept for syncing');
 assert.ok(!JSON.stringify(snap.rows).includes('[object Object]'));
 assert.deepEqual(snapshotTable(st,sheet,{leafOnly:true}).rows.map(r=>r.id),['r']);
 assert.equal(snapshotText({value:2472,unit:'SF'}),'2472 SF');assert.equal(snapshotText({status:'Approved'}),'Approved');assert.equal(snapshotText(1340.6399999999999),'1340.64');
 st.dataTables=[{id:'t',workspaceId:'w1',name:'T',...snap}];validatePlanning(st);
});

test('TBX-04: a saved “Dashboard” sheet view opens the grid',()=>{
 const st=fixture();assert.equal(resolveLocation(st,{page:'sheet',sheetId:'a',view:'Dashboard'}).view,'Table');
 assert.equal(resolveLocation(st,{page:'sheet',sheetId:'a',view:'Gantt'}).view,'Gantt');
});

test('company-wide items end to end: cross-workspace sources save; links to hidden items name them and accept access requests',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-views-test-'));const port=String(46000+Math.floor(Math.random()*900));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'test.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 let stderr='';proc.stderr.on('data',b=>stderr+=b);
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),15000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+stderr));});});
 const url=`http://127.0.0.1:${port}`,cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const req=(route,{cookie='',body}={})=>fetch(url+route,{method:body===undefined?'GET':'POST',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const json=async(route,opts)=>{const r=await req(route,opts);return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async cookie=>(await json('/api/state',{cookie})).body;
 const patch=(cookie,base,next,label='Edit')=>json('/api/patch',{cookie,body:{revision:base.revision,patch:diffState(base.state,next),label}});
 try{
  let r=await json('/api/auth/setup',{body:{name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'}});const admin=cookieOf(r.r);
  const bob=(await json('/api/admin/users',{cookie:admin,body:{name:'Bob',email:'bob@example.com',password:'password-Bob'}})).body.user;
  const bobC=cookieOf((await req('/api/auth/login',{body:{email:'bob@example.com',password:'password-Bob'}})));
  let s=await state(admin);const w1=s.state.workspaces[0].id,s1=s.state.sheets[0].id,w2=randomUUID(),s2=randomUUID(),d=randomUUID(),p=randomUUID();
  {const next=structuredClone(s.state);next.workspaces.push({id:w2,name:'Finance'});const c=structuredClone(s.state.sheets[0]);next.sheets.push({...c,id:s2,workspaceId:w2,name:'Payroll',columns:c.columns.map(x=>({...x,id:randomUUID(),formula:''})),rows:[],forms:[],automations:[]});
   next.dashboards.push({id:d,workspaceId:w1,name:'Company money',sheetIds:[s1,s2],sourceWorkspaceIds:[w2],panels:['status'],layout:[{id:'panel-status',span:2}],hideMetrics:true,widgets:[]});
   next.portfolios=[...(next.portfolios||[]),{id:p,workspaceId:w1,name:'Everything',sheetIds:[s1,s2],sourceWorkspaceIds:[w2]}];
   r=await patch(admin,s,next,'Company items');assert.equal(r.status,200,JSON.stringify(r.body));}
  s=await state(admin);
  {const bad=structuredClone(s.state);bad.dashboards.find(x=>x.id===d).layout=[{id:'x',span:9}];assert.equal((await patch(admin,s,bad)).status,400,'a bad layout is refused');}
  // Bob can open only the first workspace's sheet: the dashboard (it reads Payroll) is hidden from him.
  assert.equal((await json('/api/shares/sheet/'+s1,{cookie:admin,body:{userId:bob.id,role:'viewer'}})).status,200);
  const b=await state(bobC);assert.ok(!b.state.dashboards.some(x=>x.id===d));
  r=await json('/api/items/check?kind=dashboards&id='+d.replace(/-/g,''),{cookie:bobC});
  assert.deepEqual([r.status,r.body.exists,r.body.canView,r.body.name,r.body.workspaceName],[200,true,false,'Company money',s.state.workspaces[0].name]);
  r=await json('/api/items/check?kind=dashboards&id='+randomUUID(),{cookie:bobC});assert.equal(r.body.exists,false);
  assert.equal((await json('/api/items/check?kind=dashboards&id='+d)).status,401);
  r=await json('/api/items/check?kind=dashboards&id='+d,{cookie:admin});assert.equal(r.body.canView,true);
  r=await json('/api/items/request-access',{cookie:bobC,body:{kind:'dashboards',id:d,role:'viewer',message:'For the board pack'}});assert.equal(r.status,200);assert.equal(r.body.notified,1);
  const inbox=(await state(admin)).state.inbox.filter(i=>i.to==='Ada Admin'&&/Company money/.test(i.text));assert.equal(inbox.length,1);assert.match(inbox[0].text,/Bob asked for view access to the dashboard “Company money”.*board pack/);
  assert.equal((await json('/api/items/request-access',{cookie:bobC,body:{kind:'dashboards',id:randomUUID()}})).status,404);
 }finally{proc.kill();await once(proc,'exit').catch(()=>{});await rm(dir,{recursive:true,force:true});}
});
