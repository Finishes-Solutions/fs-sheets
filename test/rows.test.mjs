// rows (UI/UX review 4: GRD-01, CEL-08): ticking ranges, duplicate/copy/move rows, and how the server treats a move.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {rangeIds,rowBlock,columnMap,planTransfer,duplicateRows,cloneColumn} from '../public/rows-plan.mjs';
import {movedRows,remapHistory} from '../lib/row-move.mjs';
import {planTrash} from '../lib/trash-state.mjs';
import {normalizeMetadata} from '../lib/workflows.mjs';
import {buildAccess,checkWrite} from '../lib/permissions.mjs';

const col=(id,name,type='text',extra={})=>({id,name,type,options:[],formula:'',...extra});
const row=(id,cells,extra={})=>({id,parentId:null,cells,comments:[],attachments:[],...extra});
function world(){
 const a={id:'A',workspaceId:'w1',folderId:null,name:'HV – Punch list',columns:[col('a1','Item'),col('a2','Status','select',{options:['Open','Closed']}),col('a3','Due','date'),col('a4','Photos','image'),col('a5','#','autoNumber'),col('a6','Cost','currency')],automations:[],forms:[],
  rows:[row('r1',{a1:'Leak',a2:'Open',a3:'2026-11-27',a4:['f1'],a6:'=10*2'},{comments:[{id:'k1',text:'Seen',by:'Ada',at:'2026-11-01'}],attachments:[{id:'f1',fileId:'f1',name:'leak.jpg'}],cellHistory:[{at:'t',by:'Ada',col:'a2',from:'',to:'Open'}],itemNumber:3,createdAt:'2026-10-01',createdBy:'Ada',watchers:['Ada']}),
   row('r2',{a1:'Child of leak',a2:'Closed'},{parentId:'r1'}),row('r3',{a1:'Grandchild'},{parentId:'r2'}),row('r4',{a1:'Other'})]};
 const b={id:'B',workspaceId:'w2',folderId:null,name:'MC – Punch list',columns:[col('b1','item'),col('b2','Status','select',{options:['Open','Closed']}),col('b3','Due','text')],automations:[],forms:[],rows:[row('m1',{b1:'Existing'})]};
 return {schemaVersion:1,workspaces:[{id:'w1',name:'HV'},{id:'w2',name:'MC'}],folders:[],sheets:[a,b],requests:[{id:'q1',sheetId:'A',rowId:'r1',by:'Ada',assignees:['Bob'],status:'Open',responses:[]}],inbox:[],people:[],activity:[]};
}
let n=0;const newId=()=>'new'+(++n);

test('shift-click ticks every row between the anchor and the target, in either direction',()=>{
 const ids=['a','b','c','d','e','f','g'];
 assert.deepEqual(rangeIds(ids,'b','g'),['b','c','d','e','f','g'],'checkbox 2 then 7 → 6 rows');
 assert.deepEqual(rangeIds(ids,'f','b'),['b','c','d','e','f']);
 assert.deepEqual(rangeIds(ids,'zz','c'),['c'],'no anchor on screen: just the target');
 assert.deepEqual(rangeIds(ids,'a','zz'),[]);
});

test('a parent travels with the rows below it in the outline',()=>{
 const s=world().sheets[0];
 assert.deepEqual(rowBlock(s,['r1']).map(r=>r.id),['r1','r2','r3']);
 assert.deepEqual(rowBlock(s,['r2','r4']).map(r=>r.id),['r2','r3','r4']);
});

test('columns match by name, ignore columns the app fills in, and report source columns with data that have no match',()=>{
 const [a,b]=world().sheets,{map,missing}=columnMap(a,b,a.rows);
 assert.equal(map.get('a1').id,'b1','case-insensitive');assert.equal(map.get('a2').id,'b2');assert.equal(map.get('a3').id,'b3');
 assert.ok(!map.has('a5'),'auto-number never copied');
 assert.deepEqual(missing.map(c=>c.name),['Photos','Cost']);
 const c=cloneColumn(a.columns[1],()=>'x');assert.equal(c.id,'x');assert.deepEqual(c.options,['Open','Closed']);
});

test('move keeps the row ids, comments, files, watchers and hierarchy; formulas travel as values; missing columns can be added',()=>{
 const st=world(),[a,b]=st.sheets;
 const p=planTransfer({src:a,dest:b,ids:['r1'],mode:'move',newId,computed:(r,c)=>c.id==='a6'?20:r.cells[c.id],convert:(v,sc,dc)=>String(v),addMissing:true,now:'NOW'});
 assert.deepEqual(p.ids,['r1','r2','r3']);assert.deepEqual(p.rows.map(r=>r.id),['r1','r2','r3']);
 assert.deepEqual(p.rows.map(r=>r.parentId),[null,'r1','r2']);
 assert.equal(p.rows[0].comments.length,1);assert.equal(p.rows[0].attachments[0].fileId,'f1');assert.deepEqual(p.rows[0].watchers,['Ada']);
 assert.equal(p.addColumns.length,2);const photos=p.addColumns.find(c=>c.name==='Photos'),cost=p.addColumns.find(c=>c.name==='Cost');
 assert.deepEqual(p.rows[0].cells[photos.id],['f1'],'the Files cell keeps pointing at the copied attachment');
 assert.equal(p.rows[0].cells[cost.id],20,'formula copied as its value');assert.equal(p.rows[0].cells.b1,'Leak');assert.equal(p.rows[0].cells.b3,'2026-11-27');
 assert.equal(p.rows[0].createdAt,'2026-10-01');assert.ok(!('itemNumber' in p.rows[0]),'the destination numbers it');
});

test('copy takes files only, with new ids; values that do not fit are dropped and reported',()=>{
 const [a,b]=world().sheets;n=0;
 const p=planTransfer({src:a,dest:b,ids:['r1'],mode:'copy',newId,convert:v=>v,now:'NOW'});
 assert.deepEqual(p.rows.map(r=>r.id),['new1','new2','new3']);assert.deepEqual(p.rows.map(r=>r.parentId),[null,'new1','new2']);
 assert.equal(p.rows[0].comments.length,0);assert.equal(p.rows[0].attachments.length,1);assert.ok(!p.rows[0].watchers);
 assert.equal(p.rows[0].createdAt,'NOW');assert.equal(p.addColumns.length,0);assert.deepEqual(p.missing.map(c=>c.name),['Photos','Cost']);
 assert.deepEqual(p.dropped,[]);assert.equal(p.rows[0].cells.b3,'2026-11-27');
 const p2=planTransfer({src:a,dest:{...b,columns:[col('b1','Item'),col('b3','Due','number')]},ids:['r4','r1'],mode:'copy',newId,convert:()=>{throw Error('no');}});
 assert.deepEqual(p2.dropped,[{row:'r1',column:'Due'}]);
});

test('duplicate puts each copy below its row and that row’s children, with files but no comments',()=>{
 const s=world().sheets[0];n=0;const {rows,made}=duplicateRows(s,['r1','r4'],newId,'NOW');
 assert.deepEqual(rows.map(r=>r.id),['r1','r2','r3','new1','r4','new2']);assert.deepEqual(made,['new1','new2']);
 assert.equal(rows[3].cells.a1,'Leak');assert.equal(rows[3].attachments.length,1);assert.equal(rows[3].comments.length,0);assert.equal(rows[3].parentId,null);
 assert.equal(s.rows.length,4,'the sheet itself is untouched');
});

function moveState(){
 const before=world(),after=structuredClone(before),[a,b]=after.sheets;
 const p=planTransfer({src:a,dest:b,ids:['r1'],mode:'move',newId,addMissing:false});
 b.rows.push(...p.rows);const gone=new Set(p.ids);a.rows=a.rows.filter(r=>!gone.has(r.id));after.requests[0].sheetId='B';
 return {before,after};
}

test('the server sees a move, not a delete: no Trash entry; the row keeps its history (re-keyed by column name) and gets a new number',()=>{
 const {before,after}=moveState();
 const m=movedRows(before,after);assert.deepEqual([...m.keys()],['r1','r2','r3']);assert.equal(m.get('r1').to,'B');
 assert.deepEqual(planTrash(before,after).filter(e=>e.kind==='row'),[],'moved rows are not trashed');
 assert.deepEqual(remapHistory([{col:'a2',to:'Open'},{col:'a6',to:'x'},{col:'$approval',to:'ok'}],before.sheets[0],before.sheets[1]),[{col:'b2',to:'Open'},{col:'$approval',to:'ok'}]);
 normalizeMetadata(before,after,'Bob','NOW');
 const r=after.sheets[1].rows.find(x=>x.id==='r1');
 assert.deepEqual(r.cellHistory,[{at:'t',by:'Ada',col:'b2',from:'',to:'Open'}]);assert.equal(r.createdBy,'Ada');assert.equal(r.createdAt,'2026-10-01');assert.equal(r.itemNumber,2,'numbered after MC’s existing row');
 // A real delete still goes to Trash.
 const del=structuredClone(before);del.sheets[0].rows=del.sheets[0].rows.filter(x=>x.id!=='r4');
 assert.equal(planTrash(before,del).filter(e=>e.kind==='row').length,1);
});

test('moving needs edit access on both sheets; commenters cannot move or duplicate rows',()=>{
 const {before,after}=moveState(),bob=shares=>buildAccess({id:'u-bob',name:'Bob',email:'b@x',isAdmin:false},shares),sh=(id,role)=>({resourceType:'sheet',resourceId:id,role});
 assert.doesNotThrow(()=>checkWrite(before,after,bob([sh('A','editor'),sh('B','editor')])));
 assert.throws(()=>checkWrite(before,after,bob([sh('A','editor'),sh('B','commenter')])),/only add comments/);
 assert.throws(()=>checkWrite(before,after,bob([sh('A','commenter'),sh('B','editor')])),/only add comments/);
 const dup=structuredClone(before);dup.sheets[0].rows=duplicateRows(dup.sheets[0],['r4'],newId).rows;
 assert.throws(()=>checkWrite(before,dup,bob([sh('A','commenter')])),/only add comments/);
});

test('the row menu and panel follow access; Cmd+E and the row expand open the side panel; phones keep the native date picker',async()=>{
 const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8'),rows=await readFile(new URL('../public/rows.mjs',import.meta.url),'utf8'),dp=await readFile(new URL('../public/date-picker.js',import.meta.url),'utf8');
 assert.match(app,/rowsDecorateMenu\(menu,id\)/);assert.match(app,/rowsAfterRender\(\)/);assert.match(app,/const x=rowsCellField\(s,r,c\)/);assert.match(app,/const x=rowsDetailsTab\(s,r\)/);
 assert.match(app,/if\(mod&&k==='e'\)\{stop\(\);openRowPanel\(rows\[ri\]\.id,'details'\)/);assert.match(app,/'row-expand'/);assert.doesNotMatch(app,/'row-open'\)/);
 assert.match(app,/if\(!r\.locked&&!rowsReadOnly\(s\)\)/,'the row form never blanks cells for read-only people');
 for(const s of ['Add a comment','Copy link to row','Open row','Duplicate ','Copy to another sheet…','Move to another sheet…','rows selected','Clear selection'])assert.ok(rows.includes(s),s);
 assert.match(dp,/phone&&!input\.closest\('\.grid'\)/);
});
