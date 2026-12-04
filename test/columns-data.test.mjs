import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
// v0.14 Part H: rollup, quantity, dropdown-from-another-sheet and approval columns.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {columnTypes,parseCell,validateCell,displayCell,isReadOnly} from '../lib/columns.mjs';
import {createCalculator} from '../lib/formulas.mjs';
import {sortRows,matchesConditions} from '../lib/sheet-tools.mjs';
import {runReport,reportCSV} from '../lib/reporting.mjs';
import {buildWorkbookSpec} from '../lib/excel-export.mjs';
import {rollupAggregate,parseQuantity,quantityText,sumByUnit,unitsFor,lookupOptions,lookupStatus,parseLookup,parseApproval,canApprove,canManageApprovers,enforceApprovals,validateDataColumn,dataColumnFields,csvValue} from '../lib/columns-data.mjs';
import {buildColumn,typeSections} from '../public/column-editor.mjs';
import {diffState} from '../lib/state-patch.mjs';

const sheets=()=>{
 const vendors={id:'v',name:'Vendors',workspaceId:'w',columns:[{id:'vn',name:'Vendor',type:'text',options:[],formula:''},{id:'vc',name:'Cost',type:'currency',options:[],formula:''},{id:'vf',name:'Fee',type:'formula',options:[],formula:'=[Cost]@row/10'}],rows:[{id:'v1',cells:{vn:'Acme',vc:100}},{id:'v2',cells:{vn:'Beta',vc:50}},{id:'v3',cells:{vn:'Acme',vc:''}}]};
 const main={id:'m',name:'Main',workspaceId:'w',columns:[{id:'t',name:'Task',type:'text',options:[],formula:''},{id:'link',name:'Vendors',type:'connected',options:[],formula:''},{id:'ru',name:'Total cost',type:'rollup',connectionColumnId:'link',rollupColumn:'Cost',rollupAggregate:'sum',options:[],formula:''},{id:'q',name:'Qty',type:'quantity',defaultUnit:'SF',units:['TON'],options:[],formula:''},{id:'l',name:'Vendor pick',type:'lookupSelect',sourceSheetId:'v',sourceColumnId:'vn',options:[],formula:''},{id:'a',name:'Approval',type:'approval',approvers:['Ada','bob@example.com'],options:['Pending','Approved','Rejected','Changes requested'],formula:''}],
  rows:[{id:'m1',cells:{t:'Floor',link:[{sheetId:'v',rowId:'v1'},{sheetId:'v',rowId:'v2'}],q:1200,l:{value:'Acme',rowId:'v1'},a:{status:'Approved',by:'Ada',at:'2026-03-01T10:00:00.000Z'}}},{id:'m2',cells:{t:'Trim',link:[{sheetId:'v',rowId:'v3'},{sheetId:'v',rowId:'gone'}],q:{value:300,unit:'LF'},l:'Zeta',a:{status:'Pending',by:'Cy',at:'2026-03-02T10:00:00.000Z'}}},{id:'m3',cells:{t:'Paint',link:[],q:{value:2.5,unit:'TON'},l:'',a:''}}]};
 return {vendors,main,state:{sheets:[main,vendors],people:[{name:'Ada',email:'ada@example.com'},{name:'Bob',email:'bob@example.com'}],reports:[]}};
};
const col=(s,id)=>s.columns.find(c=>c.id===id);

test('the four data types are registered at the end of columnTypes; rollup is read-only',()=>{
 for(const t of ['rollup','quantity','lookupSelect','approval'])assert.ok(columnTypes.some(([x])=>x===t),t);
 assert.ok(isReadOnly({type:'rollup'}));assert.ok(!isReadOnly({type:'quantity'}));
 assert.ok(typeSections('rollup').has('rollup'));assert.ok(!typeSections('rollup').has('formula'));assert.ok(typeSections('approval').has('approval'));
});

test('rollup aggregates linked rows (formulas included, deleted rows skipped)',()=>{
 assert.equal(rollupAggregate([1,2,'3','',null,'x'],'sum'),6);
 assert.equal(rollupAggregate([1,2,'',4],'avg'),7/3);
 assert.equal(rollupAggregate([5,'',-2],'min'),-2);assert.equal(rollupAggregate([5,'',-2],'max'),5);
 assert.equal(rollupAggregate([1,'','a',[]],'count'),4);assert.equal(rollupAggregate([1,'','a',[]],'countFilled'),2);
 assert.equal(rollupAggregate(['a','',['b','c']],'join'),'a, b, c');assert.equal(rollupAggregate([],'avg'),'');
 const {main,state}=sheets(),calc=createCalculator(state),ru=col(main,'ru');
 assert.equal(calc.get(main,main.rows[0],ru),150);assert.equal(calc.get(main,main.rows[1],ru),0);
 ru.rollupColumn='Fee';assert.equal(createCalculator(state).get(main,main.rows[0],ru),15);
 ru.rollupAggregate='countFilled';ru.rollupColumn='Cost';assert.equal(createCalculator(state).get(main,main.rows[1],ru),0);
 ru.rollupAggregate='join';ru.rollupColumn='Vendor';assert.equal(createCalculator(state).get(main,main.rows[0],ru),'Acme, Beta');
 // A formula can read a rollup.
 main.columns.push({id:'f',name:'Double',type:'formula',options:[],formula:'=[Total cost]@row*2'});ru.rollupAggregate='sum';ru.rollupColumn='Cost';
 assert.equal(createCalculator(state).get(main,main.rows[0],col(main,'f')),300);
 assert.throws(()=>validateDataColumn(main,{...ru,connectionColumnId:'t'}),/rollup/);
 assert.doesNotThrow(()=>validateDataColumn(main,ru));
});

test('quantity parses units, validates, displays, sorts by value and totals per unit',()=>{
 const c={name:'Qty',type:'quantity',defaultUnit:'SF',units:['TON']};
 assert.equal(parseCell(c,'1,200'),1200);assert.equal(parseCell(c,'12 sf'),12);
 assert.deepEqual(parseCell(c,'300 lf'),{value:300,unit:'LF'});assert.deepEqual(parseCell(c,'2.5 ton'),{value:2.5,unit:'TON'});
 assert.deepEqual(parseCell(c,{value:'4',unit:'ea'}),{value:4,unit:'EA'});
 assert.throws(()=>parseCell(c,'3 parsecs'),/unknown unit/);assert.throws(()=>parseCell(c,'abc'),/quantity/);
 assert.deepEqual(unitsFor(c),['SF','LF','EA','SY','CY','HR','TON']);
 validateCell(c,12);validateCell(c,{value:3,unit:'LF'});assert.throws(()=>validateCell(c,{value:'3',unit:'LF'}));assert.throws(()=>validateCell(c,{value:3,unit:'LF',x:1}));
 assert.equal(quantityText(c,1200),'1,200 SF');assert.equal(quantityText(c,{value:300,unit:'LF'}),'300 LF');assert.equal(displayCell(5,c),'5 SF');
 assert.deepEqual(sumByUnit(c,[1200,{value:300,unit:'LF'},{value:-200,unit:'SF'},'',{value:1.5,unit:'LF'}]),[{unit:'SF',total:1000},{unit:'LF',total:301.5}]);
 assert.equal(csvValue(c,{value:300,unit:'LF'},300),'300 LF');assert.deepEqual(parseQuantity(c,csvValue(c,{value:300,unit:'LF'},300)),{value:300,unit:'LF'});
 const {main,state}=sheets(),calc=createCalculator(state),get=(s,r,cc)=>calc.get(s,r,cc);
 assert.equal(get(main,main.rows[1],col(main,'q')),300);
 assert.deepEqual(sortRows(main,main.rows,[{columnId:'q',direction:'asc'}],get).map(r=>r.id),['m3','m2','m1']);
 assert.deepEqual(sortRows(main,main.rows,[{columnId:'q',direction:'desc'}],get).map(r=>r.id),['m1','m2','m3']);
 assert.ok(matchesConditions(main,main.rows[0],[{columnId:'q',operator:'gt',value:'1000'}],'all',get));
 // Formulas see the plain number.
 assert.equal(createCalculator(state).get(main,main.rows[0],{id:'s',name:'S',type:'formula',formula:'=SUM([Qty]:[Qty])'}),1502.5);
});

test('dropdown from another sheet lists live source values and warns when a value disappears',()=>{
 const {main,vendors,state}=sheets(),c=col(main,'l'),calc=createCalculator(state),get=(s,r,cc)=>calc.get(s,r,cc);
 assert.deepEqual(lookupOptions(state,c,get),[{value:'Acme',rowId:'v1'},{value:'Beta',rowId:'v2'}]);
 assert.equal(lookupStatus(state,c,main.rows[0].cells.l,get).missing,false);
 const gone=lookupStatus(state,c,'Zeta',get);assert.equal(gone.missing,true);assert.match(gone.message,/no longer/);
 vendors.rows[1].cells.vn='Gamma';assert.ok(lookupOptions(state,c).some(o=>o.value==='Gamma'));
 assert.deepEqual(parseLookup(c,'{"value":"Acme","rowId":"v1"}'),{value:'Acme',rowId:'v1'});assert.equal(parseLookup(c,' Free text '),'Free text');
 validateCell(c,{value:'Acme',rowId:'v1'});validateCell(c,'Acme');assert.throws(()=>validateCell(c,{value:1}));
 assert.equal(get(main,main.rows[0],c),'Acme');
 assert.ok(lookupStatus({sheets:[main]},c,'Acme').missing,'source sheet removed');
 assert.throws(()=>validateDataColumn(main,{...c,sourceSheetId:''}),/source/);
});

test('approval parses statuses and only approvers or sheet owners may decide',()=>{
 const c={name:'Approval',type:'approval',approvers:['Ada','bob@example.com']};
 assert.deepEqual(parseCell(c,'approved'),{status:'Approved'});assert.deepEqual(parseCell(c,'Changes requested'),{status:'Changes requested'});assert.throws(()=>parseCell(c,'Maybe'));
 validateCell(c,{status:'Rejected',by:'Ada',at:'2026-01-01T00:00:00Z',note:'no'});assert.throws(()=>validateCell(c,{status:'Done'}));assert.throws(()=>validateCell(c,'Approved'));
 assert.ok(canApprove(c,{user:null}));// review 4 CEL-05: named approvers only, so admins and owners who aren't named can't decide
 assert.ok(!canApprove(c,{user:{name:'Zed',isAdmin:true}}));assert.ok(!canApprove(c,{user:{name:'Zed'},role:'owner'}));assert.ok(canApprove({...c,approvers:[]},{user:{name:'Zed'},role:'owner'}));assert.ok(canApprove({...c,approvers:[]},{user:{name:'Zed',isAdmin:true}}));
 assert.ok(canApprove(c,{user:{name:'ADA'},role:'editor'}));assert.ok(canApprove(c,{user:{name:'Robert',email:'Bob@Example.com'},role:'viewer'}));
 assert.ok(!canApprove(c,{user:{name:'Cy',email:'cy@example.com'},role:'editor'}));
 assert.ok(canManageApprovers({user:{name:'Zed'},role:'admin'}));assert.ok(!canManageApprovers({user:{name:'Ada'},role:'editor'}));
 const {main,state}=sheets(),fresh=()=>structuredClone(state);
 // Non-approver: may ask (blank → Pending), may not decide.
 let before=fresh(),after=structuredClone(before);after.sheets[0].rows[2].cells.a={status:'Pending'};
 const ctx={actor:'Cy',user:{name:'Cy',email:'cy@example.com'},roleOn:()=>'editor',now:'2026-04-01T00:00:00.000Z'};
 assert.equal(enforceApprovals(before,after,ctx),1);assert.deepEqual(after.sheets[0].rows[2].cells.a,{status:'Pending',by:'Cy',at:'2026-04-01T00:00:00.000Z'});
 assert.deepEqual(after.inbox.map(i=>[i.to,i.kind]),[['Ada','approval'],['Bob','approval']]);
 after=structuredClone(before);after.sheets[0].rows[1].cells.a={status:'Approved'};assert.throws(()=>enforceApprovals(before,after,ctx),e=>e.status===403);
 after=structuredClone(before);after.sheets[0].rows[0].cells.a='';assert.throws(()=>enforceApprovals(before,after,ctx),e=>e.status===403);
 // The approver decides; who/when cannot be forged.
 after=structuredClone(before);after.sheets[0].rows[1].cells.a={status:'Approved',by:'Mallory',at:'2020-01-01T00:00:00Z',note:'ok'};
 enforceApprovals(before,after,{...ctx,actor:'Ada',user:{name:'Ada'}});assert.deepEqual(after.sheets[0].rows[1].cells.a,{status:'Approved',by:'Ada',at:'2026-04-01T00:00:00.000Z',note:'ok'});
 // Same decision resubmitted keeps the original stamp.
 after=structuredClone(before);after.sheets[0].rows[0].cells.a={status:'Approved'};assert.equal(enforceApprovals(before,after,ctx),0);assert.equal(after.sheets[0].rows[0].cells.a.by,'Ada');
 // Approver list changes need a sheet owner; forms may only submit Pending; new sheets are taken as they are.
 after=structuredClone(before);after.sheets[0].columns[5].approvers=['Cy'];assert.throws(()=>enforceApprovals(before,after,ctx),/owners/);
 assert.doesNotThrow(()=>enforceApprovals(before,structuredClone(after),{...ctx,roleOn:()=>'owner'}));
 after=structuredClone(before);after.sheets[0].rows.push({id:'m4',cells:{a:{status:'Approved'}}});assert.throws(()=>enforceApprovals(before,after,{...ctx,client:'form',user:null}),/Pending/);
 assert.equal(enforceApprovals({sheets:[]},structuredClone(before),ctx),0);
 assert.equal(main.columns.length,6);
});

test('column editor builds data columns with validated settings',()=>{
 const {main}=sheets(),cols=main.columns,id=()=>'new';
 const r=buildColumn({name:'Sum',type:'rollup',rollupConnectionId:'link',rollupColumn:'Cost',rollupAggregate:'avg',connectionColumnId:''},cols,null,id);assert.deepEqual([r.connectionColumnId,r.rollupColumn,r.rollupAggregate],['link','Cost','avg']);
 assert.throws(()=>buildColumn({name:'Sum',type:'rollup',rollupConnectionId:'',rollupColumn:'Cost'},cols,null,id),/connected/);
 const q=buildColumn({name:'Area',type:'quantity',defaultUnit:'GAL',customUnits:'gal, SF'},cols,null,id);assert.deepEqual([q.units,q.defaultUnit],[['GAL'],'GAL']);
 assert.throws(()=>dataColumnFields('quantity',{defaultUnit:'XX',customUnits:''}),/default unit/);
 const l=buildColumn({name:'Pick',type:'lookupSelect',lookupSource:'v|vn'},cols,null,id);assert.deepEqual([l.sourceSheetId,l.sourceColumnId],['v','vn']);
 const a=buildColumn({name:'OK?',type:'approval',approvers:'Ada, bob@example.com',options:''},cols,null,id);assert.deepEqual(a.approvers,['Ada','bob@example.com']);assert.equal(a.options.length,4);
});

test('reports, CSV and Excel export keep units, statuses and rollups',()=>{
 const {main,state}=sheets();state.sheets.forEach(s=>Object.assign(s,{forms:[],automations:[]}));
 const result=runReport(state,{sheetIds:['m'],sortBy:'Qty',sortDirection:'desc'});
 assert.deepEqual(result.rows.map(e=>e.rowId),['m1','m2','m3']);
 assert.match(reportCSV(result.rows,['$task','Qty','Total cost','Vendor pick','Approval']),/"Trim","300 LF","0","Zeta","Pending"/);
 assert.equal(runReport(state,{sheetIds:['m'],filters:[{column:'Qty',operator:'gt',value:'250'}]}).rows.length,2);
 assert.equal(runReport(state,{sheetIds:['m'],filters:[{column:'Approval',operator:'equals',value:'approved'}]}).rows.length,1);
 const spec=buildWorkbookSpec(state,['m']).sheets[0],qi=main.columns.findIndex(c=>c.id==='q'),ai=main.columns.findIndex(c=>c.id==='a'),ri=main.columns.findIndex(c=>c.id==='ru');
 assert.deepEqual([spec.rows[1].cells[qi].v,spec.rows[1].cells[qi].numFmt],[300,'General" LF"']);assert.equal(spec.rows[0].cells[qi].numFmt,'General" SF"');
 assert.equal(spec.rows[0].cells[ri].v,150);assert.equal(spec.rows[0].cells[ai].v,'Approved');assert.match(spec.rows[0].cells[ai].note,/Approved by Ada on 2026-03-01/);
});

// ---- Server round trip ----
async function startServer(){
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-columns-data-'));const port=String(45000+Math.floor(Math.random()*999));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'test.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),10000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code));});});
 return {url:`http://127.0.0.1:${port}`,stop:async()=>{proc.kill();await rm(dir,{recursive:true,force:true});}};
}
test('server validates data columns, stamps approvals and enforces approvers',async()=>{
 const srv=await startServer();
 const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const json=async(route,{cookie='',body,who='Tester'}={})=>{const r=await fetch(srv.url+route,{method:body===undefined?'GET':'POST',headers:{'X-Sheets-Tester':who,...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async cookie=>(await json('/api/state',{cookie})).body;
 const patch=(base,next,{cookie,who}={})=>json('/api/patch',{cookie,who,body:{revision:base.revision,patch:diffState(base.state,next),label:'Edit'}});
 try{
  let cur=await state();const ws=cur.state.workspaces[0].id,u=()=>randomUUID();
  const ids={v:u(),m:u(),vn:u(),vc:u(),t:u(),link:u(),ru:u(),q:u(),l:u(),a:u(),v1:u(),v2:u(),m1:u(),m2:u()};
  const row=(id,cells)=>({id,parentId:null,cells,comments:[],attachments:[]});
  const vendors={id:ids.v,workspaceId:ws,folderId:null,name:'H Vendors',description:'',columns:[{id:ids.vn,name:'Vendor',type:'text',options:[],formula:''},{id:ids.vc,name:'Cost',type:'number',options:[],formula:''}],rows:[row(ids.v1,{[ids.vn]:'Acme',[ids.vc]:100}),row(ids.v2,{[ids.vn]:'Beta',[ids.vc]:25})],automations:[],forms:[]};
  const main={id:ids.m,workspaceId:ws,folderId:null,name:'H Main',description:'',columns:[{id:ids.t,name:'Task',type:'text',options:[],formula:''},{id:ids.link,name:'Vendors',type:'connected',options:[],formula:''},{id:ids.ru,name:'Total',type:'rollup',connectionColumnId:ids.link,rollupColumn:'Cost',rollupAggregate:'sum',options:[],formula:''},{id:ids.q,name:'Qty',type:'quantity',defaultUnit:'SF',units:[],options:[],formula:''},{id:ids.l,name:'Vendor pick',type:'lookupSelect',sourceSheetId:ids.v,sourceColumnId:ids.vn,options:[],formula:''},{id:ids.a,name:'Approval',type:'approval',approvers:['Ada Admin'],options:['Pending','Approved','Rejected','Changes requested'],formula:''}],
   rows:[row(ids.m1,{[ids.t]:'Floor',[ids.link]:[{sheetId:ids.v,rowId:ids.v1},{sheetId:ids.v,rowId:ids.v2}],[ids.q]:{value:40,unit:'LF'},[ids.l]:{value:'Acme',rowId:ids.v1}}),row(ids.m2,{[ids.t]:'Trim'})],automations:[],forms:[]};
  // Bad configuration and bad values are rejected.
  let next=structuredClone(cur.state);next.sheets.push(vendors,{...structuredClone(main),columns:main.columns.map(c=>c.id===ids.ru?{...c,connectionColumnId:ids.t}:c)});
  assert.equal((await patch(cur,next)).status,400);
  next=structuredClone(cur.state);const bad=structuredClone(main);bad.rows[1].cells[ids.q]={value:'x',unit:'SF'};next.sheets.push(vendors,bad);
  assert.equal((await patch(cur,next)).status,400);
  next=structuredClone(cur.state);next.sheets.push(vendors,main);let r=await patch(cur,next);assert.equal(r.status,200,JSON.stringify(r.body));
  cur=await state();let m=cur.state.sheets.find(s=>s.id===ids.m);assert.equal(createCalculator(cur.state).get(m,m.rows[0],m.columns[2]),125);
  // Approval without accounts: the change is stamped with the actor and server time; forged stamps are replaced.
  next=structuredClone(cur.state);next.sheets.find(s=>s.id===ids.m).rows[0].cells[ids.a]={status:'Approved',by:'Mallory',at:'2000-01-01T00:00:00.000Z'};
  r=await patch(cur,next,{who:'Local tester'});assert.equal(r.status,200,JSON.stringify(r.body));
  cur=await state();let cell=cur.state.sheets.find(s=>s.id===ids.m).rows[0].cells[ids.a];assert.equal(cell.status,'Approved');assert.equal(cell.by,'Local tester');assert.ok(Date.parse(cell.at)>Date.parse('2025-01-01'));
  // With accounts: Bob (editor) may ask for approval but not decide or change approvers; Ada (approver, admin) decides.
  const setup=await json('/api/auth/setup',{body:{name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'}});assert.equal(setup.status,200,JSON.stringify(setup.body));
  const ada=cookieOf(setup.r)||cookieOf((await fetch(srv.url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'ada@example.com',password:'correct horse 1'})})));
  const bobUser=(await json('/api/admin/users',{cookie:ada,body:{name:'Bob',email:'bob@example.com',password:'password-bob'}})).body.user;
  assert.equal((await json('/api/shares/workspace/'+ws,{cookie:ada,body:{userId:bobUser.id,role:'editor'}})).status,200);
  const bobLogin=await fetch(srv.url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'bob@example.com',password:'password-bob'})});const bob=cookieOf(bobLogin);
  cur=await state(bob);next=structuredClone(cur.state);next.sheets.find(s=>s.id===ids.m).rows[1].cells[ids.a]={status:'Pending'};
  r=await patch(cur,next,{cookie:bob});assert.equal(r.status,200,JSON.stringify(r.body));
  let full=await state(ada);cell=full.state.sheets.find(s=>s.id===ids.m).rows[1].cells[ids.a];assert.deepEqual([cell.status,cell.by],['Pending','Bob']);
  assert.ok((full.state.inbox||[]).some(i=>i.kind==='approval'&&i.to==='Ada Admin'&&i.rowId===ids.m2));
  cur=await state(bob);next=structuredClone(cur.state);next.sheets.find(s=>s.id===ids.m).rows[1].cells[ids.a]={status:'Approved'};
  r=await patch(cur,next,{cookie:bob});assert.equal(r.status,403);assert.match(r.body.error,/Ada Admin/);
  cur=await state(bob);next=structuredClone(cur.state);next.sheets.find(s=>s.id===ids.m).columns.find(c=>c.id===ids.a).approvers=['Bob'];
  r=await patch(cur,next,{cookie:bob});assert.equal(r.status,403);
  cur=await state(ada);next=structuredClone(cur.state);next.sheets.find(s=>s.id===ids.m).rows[1].cells[ids.a]={status:'Changes requested',note:'Add photos'};
  r=await patch(cur,next,{cookie:ada});assert.equal(r.status,200,JSON.stringify(r.body));
  full=await state(ada);cell=full.state.sheets.find(s=>s.id===ids.m).rows[1].cells[ids.a];assert.deepEqual([cell.status,cell.by,cell.note],['Changes requested','Ada Admin','Add photos']);
  // Quantity and dropdown values survive the round trip.
  m=full.state.sheets.find(s=>s.id===ids.m);assert.deepEqual(m.rows[0].cells[ids.q],{value:40,unit:'LF'});assert.deepEqual(m.rows[0].cells[ids.l],{value:'Acme',rowId:ids.v1});
 }finally{await srv.stop();}
});
