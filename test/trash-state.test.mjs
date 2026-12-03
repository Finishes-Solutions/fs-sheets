// v0.14 Part F: Trash planning and restore are lossless (pure state helpers).
import test from 'node:test';
import assert from 'node:assert/strict';
import {planTrash,addedIds,restoreItem,removeWorkspace,filterTrash,daysLeft,describeCount} from '../lib/trash-state.mjs';

function project(){
 const col=(id,name,extra={})=>({id,name,type:'text',options:[],formula:'',...extra});
 const row=(id,task,parentId=null,extra={})=>({id,parentId,cells:{[`${id[0]}c1`]:task},comments:[],attachments:[],...extra});
 const sheet=(id,ws,name,rows,folderId=null)=>({id,workspaceId:ws,folderId,name,columns:[col(id+'c1',  'Task',{primary:true}),col(id+'c2','Status')].map((c,i)=>({...c,id:id+'-c'+i})),rows:rows.map(r=>({...r,cells:{[id+'-c0']:Object.values(r.cells)[0],[id+'-c1']:'Open'}})),forms:[],automations:[]});
 return {schemaVersion:1,
  workspaces:[{id:'w1',name:'Office'},{id:'w2',name:'Field'}],
  folders:[{id:'f1',name:'Bids',workspaceId:'w2'}],
  sheets:[
   sheet('s1','w1','Budget',[row('a','Phase 1'),row('b','Framing','a'),row('c','Drywall','b'),row('d','Paint','a'),row('e','Phase 2'),row('f','Punch list','e')]),
   sheet('s2','w2','Schedule',[row('g','Mobilize'),row('h','Inspect')],'f1'),
   sheet('s3','w2','Crew',[row('i','Ann')]),
  ],
  reports:[{id:'r1',name:'All open',sheetIds:['s1','s2'],workspaceId:'w1'},{id:'r2',name:'Field report',sheetIds:['s2','s3'],workspaceId:'w2'}],
  dashboards:[{id:'d1',name:'Overview',sheetIds:['s1','s2'],panels:['status'],widgets:[{type:'chart',sheetId:'s2',title:'By status'},{type:'chart',sheetId:'s1',title:'Budget'}],workspaceId:'w1'}],
  requests:[{id:'q1',sheetId:'s2',rowIds:['g'],status:'Pending'}],
  activity:[],people:[]};
}
const clean=s=>JSON.parse(JSON.stringify(s));

test('sheet delete → restore puts the sheet, its place, report/dashboard references and requests back',()=>{
 const before=project(),next=structuredClone(before);
 // What the client does (app.js delete-sheet) plus a request that went with it.
 next.sheets=next.sheets.filter(s=>s.id!=='s2');next.reports.forEach(r=>r.sheetIds=r.sheetIds.filter(x=>x!=='s2'));next.dashboards.forEach(d=>{d.sheetIds=d.sheetIds.filter(x=>x!=='s2');d.widgets=d.widgets.filter(w=>w.sheetId!=='s2');});next.requests=[];
 const plan=planTrash(before,next);
 assert.equal(plan.length,1);const e=plan[0];
 assert.equal(e.kind,'sheet');assert.equal(e.name,'Schedule');assert.equal(e.itemId,'s2');assert.equal(e.workspaceId,'w2');assert.equal(e.payload.location,'Field › Bids');
 assert.deepEqual(e.payload.items.map(x=>x.item.id),['q1']);
 const restored=structuredClone(next);const r=restoreItem(restored,clean(e));
 assert.deepEqual(r,{kind:'sheet',id:'s2',workspaceId:'w2',sheetId:'s2'});
 assert.deepEqual(restored,before,'lossless');
 assert.throws(()=>restoreItem(restored,clean(e)),/already back/);
 assert.deepEqual(addedIds(next,restored),['s2']);
});

test('sheet whose workspace is gone asks for a target; folder is dropped when it does not exist there',()=>{
 const before=project(),next=structuredClone(before);next.sheets=next.sheets.filter(s=>s.id!=='s2');
 const e=clean(planTrash(before,next)[0]);
 const later=structuredClone(next);removeWorkspace(later,'w2');
 assert.throws(()=>restoreItem(structuredClone(later),e),err=>err.status===409&&err.needsWorkspace===true);
 const st=structuredClone(later);restoreItem(st,e,{workspaceId:'w1'});
 const s=st.sheets.find(x=>x.id==='s2');assert.equal(s.workspaceId,'w1');assert.equal(s.folderId,null);assert.equal(s.rows.length,2);
});

test('workspace delete (with folders, sheets, reports, dashboards) → restore is lossless, including references from other workspaces',()=>{
 const before=project(),next=structuredClone(before);
 assert.deepEqual(removeWorkspace(next,'w2'),{sheets:2});
 assert.deepEqual(next.workspaces.map(w=>w.id),['w1']);assert.deepEqual(next.folders,[]);assert.deepEqual(next.sheets.map(s=>s.id),['s1']);
 assert.deepEqual(next.reports.map(r=>[r.id,r.sheetIds]),[['r1',['s1']]]);assert.deepEqual(next.dashboards[0].widgets.map(w=>w.sheetId),['s1']);
 const plan=planTrash(before,next);
 assert.equal(plan.length,1,'one entry: the workspace carries its sheets');const e=plan[0];
 assert.equal(e.kind,'workspace');assert.equal(e.name,'Field');assert.deepEqual(e.payload.count,{sheets:2,rows:3});
 assert.deepEqual(e.payload.items.map(x=>x.item.id),['r2']);
 const restored=structuredClone(next);restoreItem(restored,clean(e));
 assert.deepEqual(restored,before,'lossless');
 assert.throws(()=>removeWorkspace({workspaces:[{id:'w1'}],sheets:[]},'w1'),/only workspace/);
});

test('rows with children: deleting a parent and its sub-rows → one entry → restored in place',()=>{
 const before=project(),next=structuredClone(before),s=next.sheets[0];
 s.rows=s.rows.filter(r=>!['a','b','c','d'].includes(r.id));// Phase 1 and everything under it
 const plan=planTrash(before,next);
 assert.equal(plan.length,1);const e=plan[0];
 assert.equal(e.kind,'row');assert.equal(e.name,'Phase 1');assert.equal(e.sheetId,'s1');assert.deepEqual(e.payload.rows.map(r=>r.id),['a','b','c','d']);
 assert.equal(e.payload.prevId,null);assert.equal(e.payload.nextId,'e');assert.equal(e.payload.location,'Budget · Office');assert.equal(describeCount({kind:'row',count:e.payload.count}),'with 3 sub-rows');
 const restored=structuredClone(next);restoreItem(restored,clean(e));
 assert.deepEqual(restored,before,'lossless');
 assert.deepEqual(addedIds(next,restored),['a','b','c','d']);
});

test('deleting only a parent: kept children move up, and come back under it on restore',()=>{
 const before=project(),next=structuredClone(before),s=next.sheets[0];
 // app.js delete-rows: unselected children move to the nearest remaining parent.
 const gone=new Set(['b']);for(const r of s.rows)while(r.parentId&&gone.has(r.parentId))r.parentId=s.rows.find(x=>x.id===r.parentId)?.parentId||null;s.rows=s.rows.filter(r=>!gone.has(r.id));
 assert.equal(s.rows.find(r=>r.id==='c').parentId,'a');
 const [e]=planTrash(before,next);
 assert.deepEqual(e.payload.rows.map(r=>r.id),['b']);assert.deepEqual(e.payload.reparented,[{id:'c',from:'b',to:'a'}]);
 const restored=structuredClone(next);restoreItem(restored,clean(e));
 assert.deepEqual(restored,before,'lossless');
});

test('several separate rows: one entry each; restore order does not matter; missing neighbours fall back',()=>{
 const before=project(),next=structuredClone(before),s=next.sheets[0];
 s.rows=s.rows.filter(r=>!['d','f'].includes(r.id));
 const plan=planTrash(before,next).map(clean);
 assert.deepEqual(plan.map(e=>e.itemId),['d','f']);
 const st=structuredClone(next);restoreItem(st,plan[1]);restoreItem(st,plan[0]);
 assert.deepEqual(st,before);
 // The row before the deleted one is gone too: the row after it is used.
 const st2=structuredClone(next);st2.sheets[0].rows=st2.sheets[0].rows.filter(r=>r.id!=='c');restoreItem(st2,plan[0]);
 assert.deepEqual(st2.sheets[0].rows.map(r=>r.id),['a','b','d','e']);
 // The parent is gone: the row comes back at the top level.
 const st3=structuredClone(next);st3.sheets[0].rows=st3.sheets[0].rows.filter(r=>!['a','b','c'].includes(r.id));restoreItem(st3,plan[0]);
 assert.equal(st3.sheets[0].rows.find(r=>r.id==='d').parentId,null);
 // The sheet is gone.
 const st4=structuredClone(next);st4.sheets=st4.sheets.filter(x=>x.id!=='s1');assert.throws(()=>restoreItem(st4,plan[0]),e=>e.needsSheet===true);
});

test('blank rows are not kept; unchanged saves plan nothing; cleanRow is applied',()=>{
 const before=project();before.sheets[0].rows.push({id:'z',parentId:null,cells:{},comments:[],attachments:[]});
 const next=structuredClone(before);next.sheets[0].rows.pop();
 assert.deepEqual(planTrash(before,next),[]);
 assert.deepEqual(planTrash(before,before),[]);assert.deepEqual(planTrash(before,structuredClone(before)),[]);
 const n2=structuredClone(before);n2.sheets[0].rows=n2.sheets[0].rows.filter(r=>r.id!=='e'&&r.id!=='f');
 const [e]=planTrash(before,n2);let cleaned=0;restoreItem(n2,clean(e),{cleanRow:()=>{cleaned++;}});assert.equal(cleaned,2);
});

test('trash page helpers: filter, days left, counts',()=>{
 const items=[{kind:'sheet',name:'Budget',location:'Office',deletedBy:'Ann'},{kind:'row',name:'Paint',location:'Budget · Office',deletedBy:'Bob'},{kind:'workspace',name:'Field',location:'',deletedBy:'Ann'}];
 assert.deepEqual(filterTrash(items,{q:'budget'}).map(x=>x.name),['Budget','Paint']);
 assert.deepEqual(filterTrash(items,{kind:'workspace'}).map(x=>x.name),['Field']);
 assert.deepEqual(filterTrash(items,{q:'bob'}).map(x=>x.name),['Paint']);
 const now=Date.parse('2026-12-01T00:00:00Z');assert.equal(daysLeft('2026-12-03T12:00:00Z',now),3);assert.equal(daysLeft('2026-11-01T00:00:00Z',now),0);
 assert.equal(describeCount({kind:'workspace',count:{sheets:2,rows:1200}}),'2 sheets · 1,200 rows');assert.equal(describeCount({kind:'sheet',count:{rows:1}}),'1 row');
});
