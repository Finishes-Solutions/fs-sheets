import test from 'node:test';
import assert from 'node:assert/strict';
import {auditDiff,text,stripBlob,sanitize,rowLabel,CLIP} from '../lib/audit-diff.mjs';

const base=()=>({schemaVersion:1,settings:{theme:'light'},activity:[],inbox:[],
 workspaces:[{id:'w1',name:'Ops'}],folders:[{id:'f1',name:'Bids',workspaceId:'w1'}],
 reports:[{id:'rp1',name:'Open items',sheetIds:['s1']}],dashboards:[{id:'d1',name:'Board',sheetIds:['s1'],widgets:[]}],people:[{id:'p1',name:'Ann'}],
 sheets:[{id:'s1',workspaceId:'w1',folderId:null,name:'Plan',columns:[{id:'c1',name:'Task',type:'text'},{id:'c2',name:'Status',type:'text'},{id:'c3',name:'Cost',type:'currency'}],
  rows:[{id:'r1',parentId:null,cells:{c1:'Design',c2:'Open',c3:100},comments:[],attachments:[]},{id:'r2',parentId:null,cells:{c1:'Build',c2:'',c3:200},comments:[],attachments:[]},{id:'r3',parentId:null,cells:{c1:'Ship'},comments:[],attachments:[]}],
  forms:[{id:'fm1',name:'Intake',columnIds:['c1']}],automations:[{id:'a1',name:'Notify',trigger:'change'}]}]});
const run=mutate=>{const a=base(),b=structuredClone(a);mutate(b);return auditDiff(a,b);};
const actions=es=>es.map(e=>e.action);

test('no change → no entries; identical sheet objects are skipped by identity',()=>{
 const a=base();assert.deepEqual(auditDiff(a,structuredClone(a)),[]);
 const b={...a,sheets:a.sheets.slice()};assert.deepEqual(auditDiff(a,b),[]);
 let calls=0;const c=structuredClone(a);c.sheets[0].rows[0].cells.c2='Done';
 assert.deepEqual(auditDiff(a,c,{sheetSame:()=>{calls++;return true;}}),[],'sheetSame short-circuits');assert.equal(calls,1);
});

test('cell.update: one entry per changed cell with before/after, names resolved',()=>{
 const es=run(b=>{b.sheets[0].rows[0].cells.c2='Done';b.sheets[0].rows[1].cells.c3=250;b.sheets[0].rows[1].cells.c2=undefined;});
 assert.deepEqual(actions(es),['cell.update','cell.update']);
 const [e1,e2]=es;
 assert.equal(e1.sheetId,'s1');assert.equal(e1.workspaceId,'w1');assert.equal(e1.rowId,'r1');assert.equal(e1.columnId,'c2');
 assert.equal(e1.before,'Open');assert.equal(e1.after,'Done');assert.equal(e1.summary,'Design · Status: Open → Done');
 assert.equal(e1.details.row,'Design');assert.equal(e1.details.column,'Status');
 assert.equal(e2.before,'200');assert.equal(e2.after,'250');
 assert.deepEqual(run(b=>{b.sheets[0].rows[1].cells.c2=null;}),[],'empty ↔ empty is not a change');
});

test('row.add / row.delete / row.move (position and hierarchy)',()=>{
 let es=run(b=>{b.sheets[0].rows.splice(1,0,{id:'r9',parentId:null,cells:{c1:'Test',c2:'New'},comments:[],attachments:[]});});
 assert.deepEqual(actions(es),['row.add']);assert.equal(es[0].after,'Test');assert.deepEqual(es[0].details.cells,{Task:'Test',Status:'New'});assert.equal(es[0].details.index,1);
 es=run(b=>{b.sheets[0].rows.splice(0,1);});
 assert.deepEqual(actions(es),['row.delete']);assert.equal(es[0].before,'Design');assert.equal(es[0].details.cells.Cost,'100');
 es=run(b=>{const [r]=b.sheets[0].rows.splice(2,1);b.sheets[0].rows.unshift(r);});
 assert.deepEqual(actions(es),['row.move'],'moving one row reports only that row');assert.equal(es[0].rowId,'r3');assert.equal(es[0].before,'3');assert.equal(es[0].after,'1');
 es=run(b=>{b.sheets[0].rows[1].parentId='r1';});
 assert.deepEqual(actions(es),['row.move']);assert.match(es[0].summary,/under “Design”/);assert.equal(es[0].details.toParent,'r1');
});

test('large reorder (sort) is a single row.move entry',()=>{
 const a=base();a.sheets[0].rows=Array.from({length:300},(_,i)=>({id:'r'+i,parentId:null,cells:{c1:'T'+i},comments:[],attachments:[]}));
 const b=structuredClone(a);b.sheets[0].rows.reverse();
 const es=auditDiff(a,b);assert.deepEqual(actions(es),['row.move']);assert.equal(es[0].details.count,299);
});

test('comment.add, attachment.add (no file data), comment/attachment delete, lock',()=>{
 const blob='data:image/png;base64,'+'A'.repeat(50000);
 const es=run(b=>{const r=b.sheets[0].rows[0];r.comments.push({id:'cm1',text:'Looks good',by:'Ann'});r.attachments.push({id:'at1',name:'photo.png',type:'image/png',data:blob});r.locked=true;});
 assert.deepEqual(actions(es).sort(),['attachment.add','comment.add','row.lock']);
 const at=es.find(e=>e.action==='attachment.add');assert.equal(at.after,'photo.png');assert.equal(at.details.file.size,37500);
 assert.ok(!JSON.stringify(es).includes('AAAAAAAAAA'),'no blob anywhere in the entries');
 const c=es.find(e=>e.action==='comment.add');assert.equal(c.after,'Looks good');assert.equal(c.details.by,'Ann');
 const a2=base();a2.sheets[0].rows[0].comments=[{id:'cm1',text:'x'}];const b2=structuredClone(a2);b2.sheets[0].rows[0].comments=[];
 assert.deepEqual(actions(auditDiff(a2,b2)),['comment.delete']);
});

test('row.update for other row fields; bookkeeping fields are ignored',()=>{
 const es=run(b=>{const r=b.sheets[0].rows[0];r.format={bold:true};r.updatedAt='x';r.updatedBy='y';r.cellHistory=[{}];r.itemNumber=7;});
 assert.deepEqual(actions(es),['row.update']);assert.deepEqual(es[0].details.fields,['format']);
});

test('sheet.create / rename / move / update / delete / reorder',()=>{
 let es=run(b=>{b.sheets.push({id:'s2',workspaceId:'w1',name:'Budget',columns:[{id:'x',name:'A'}],rows:Array.from({length:5},(_,i)=>({id:'q'+i,cells:{}})),forms:[],automations:[]});});
 assert.deepEqual(actions(es),['sheet.create']);assert.equal(es[0].details.rows,5);assert.equal(es[0].sheetId,'s2');
 es=run(b=>{b.sheets[0].name='Plan 2';b.sheets[0].folderId='f1';b.sheets[0].description='hi';});
 assert.deepEqual(actions(es),['sheet.rename','sheet.move','sheet.update']);assert.equal(es[0].before,'Plan');assert.equal(es[0].after,'Plan 2');assert.equal(es[1].after,'Ops / Bids');
 es=run(b=>{b.sheets=[];b.reports[0].sheetIds=[];b.dashboards[0].sheetIds=[];});
 assert.ok(actions(es).includes('sheet.delete'));assert.equal(es.find(e=>e.action==='sheet.delete').details.rows,3);
 const a=base();a.sheets.push({...structuredClone(a.sheets[0]),id:'s2',name:'B'});const b=structuredClone(a);b.sheets.reverse();
 assert.deepEqual(actions(auditDiff(a,b)),['sheet.reorder']);
});

test('column.add / update (rename) / delete / move',()=>{
 let es=run(b=>{b.sheets[0].columns.push({id:'c4',name:'Owner',type:'contact'});});
 assert.deepEqual(actions(es),['column.add']);assert.equal(es[0].columnId,'c4');assert.match(es[0].summary,/Added column “Owner” \(contact\)/);
 es=run(b=>{b.sheets[0].columns[1].name='State';});
 assert.deepEqual(actions(es),['column.rename']);assert.equal(es[0].before,'Status');assert.equal(es[0].after,'State');
 es=run(b=>{b.sheets[0].columns[2].width=200;});assert.deepEqual(actions(es),['column.update']);assert.deepEqual(es[0].details.fields,['width']);
 es=run(b=>{b.sheets[0].columns.splice(2,1);});assert.deepEqual(actions(es),['column.delete']);
 es=run(b=>{b.sheets[0].columns.reverse();});assert.deepEqual(actions(es),['column.move']);
});

test('forms and automations: create / update / rename / delete',()=>{
 let es=run(b=>{b.sheets[0].forms.push({id:'fm2',name:'Survey',columnIds:[]});b.sheets[0].automations[0].trigger='date';});
 assert.deepEqual(actions(es),['form.create','automation.update']);assert.equal(es[0].sheetId,'s1');
 es=run(b=>{b.sheets[0].forms[0].name='Intake v2';b.sheets[0].automations=[];});
 assert.deepEqual(actions(es),['form.rename','automation.delete']);
});

test('workspace / folder / report / dashboard / person collections, settings and other top-level data',()=>{
 let es=run(b=>{b.workspaces.push({id:'w2',name:'Field'});b.workspaces[0].name='Operations';b.folders=[];b.reports[0].filters=[];b.dashboards.push({id:'d2',name:'KPIs',sheetIds:[],widgets:[]});b.people[0].email='a@x';b.settings.theme='dark';b.scenarios=[{id:'sc1',name:'Plan B'}];b.activity.push({id:'z'});b.inbox.push({id:'i'});});
 const got=actions(es).sort();
 assert.deepEqual(got,['dashboard.create','folder.delete','person.update','report.update','scenario.create','settings.update','workspace.create','workspace.rename'].sort());
 assert.equal(es.find(e=>e.action==='workspace.create').workspaceId,'w2');
 assert.equal(es.find(e=>e.action==='folder.delete').workspaceId,'w1');
 assert.deepEqual(es.find(e=>e.action==='settings.update').details.fields,['theme']);
 es=run(b=>{b.reports=[];});assert.deepEqual(actions(es),['report.delete']);
});

test('values: clipping, blobs, objects and arrays as text',()=>{
 assert.equal(text('word '.repeat(1000)).length,CLIP);assert.match(text('QUJD'.repeat(2000)),/^\[file data/,'long bare base64 is treated as file data');
 assert.equal(text(['a','b']),'a, b');assert.equal(text({name:'Ann',email:'a@x'}),'Ann <a@x>');assert.equal(text(true),'true');assert.equal(text(null),'');
 assert.match(stripBlob('data:application/pdf;base64,'+'Q'.repeat(400)),/^\[file data, \d+ bytes\]$/);
 assert.equal(stripBlob('short'),'short');
 assert.match(JSON.stringify(sanitize({files:[{name:'a',data:'Z'.repeat(1000)}]})),/file data/);
 const s={columns:[{id:'c1'}],rows:[]};assert.equal(rowLabel(s,{cells:{c1:'  A\n B '}},0),'A B');assert.equal(rowLabel(s,{cells:{}},4),'Row 5');
});

test('performance: one edited cell in a 10k-row sheet (copy-on-write rows) diffs in a few ms',()=>{
 const a=base();a.sheets[0].rows=Array.from({length:10000},(_,i)=>({id:'r'+i,parentId:null,cells:{c1:'Task '+i,c2:'Open',c3:i},comments:[],attachments:[]}));
 const b={...a,sheets:[{...a.sheets[0],rows:a.sheets[0].rows.slice()}]};b.sheets[0].rows[5000]={...b.sheets[0].rows[5000],cells:{...b.sheets[0].rows[5000].cells,c2:'Done'}};
 const t=performance.now();const es=auditDiff(a,b);const ms=performance.now()-t;
 assert.deepEqual(actions(es),['cell.update']);assert.ok(ms<100,'took '+ms.toFixed(1)+' ms');
});

test('a large paste is one cell.bulk_update entry that keeps every cell; small edits stay per cell',()=>{
 const paste=n=>run(b=>{const s=b.sheets[0];for(let i=0;i<n;i++)s.rows.push({id:'p'+i,parentId:null,cells:{c1:'Item '+i},comments:[],attachments:[]});}).length;
 const a=base();for(let i=0;i<500;i++)a.sheets[0].rows.push({id:'p'+i,parentId:null,cells:{c1:'Item '+i,c2:'Open'},comments:[],attachments:[]});
 const b=structuredClone(a);b.sheets[0].rows.forEach(r=>{if(r.id.startsWith('p')){r.cells.c2='Done';r.cells.c3=5;}});
 const es=auditDiff(a,b);
 assert.deepEqual(actions(es),['cell.bulk_update']);
 const [e]=es;assert.equal(e.entityType,'sheet');assert.equal(e.sheetId,'s1');assert.equal(e.details.count,1000);assert.equal(e.details.rows,500);
 assert.deepEqual(e.details.columns,['Status','Cost']);assert.equal(e.summary,'Changed 1,000 cells in 500 rows (Status, Cost)');
 assert.deepEqual(e.details.changes[0],{rowId:'p0',row:'Item 0',columnId:'c2',column:'Status',before:'Open',after:'Done'});
 assert.match(e.after,/^Item 0 · Status: Done/);
 const few=run(b=>{for(const r of b.sheets[0].rows)r.cells.c2='Done';});assert.deepEqual(actions(few),['cell.update','cell.update','cell.update']);
 assert.ok(paste(3)>0);
});
