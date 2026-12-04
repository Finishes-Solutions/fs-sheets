import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAccess,roleFor,atLeast,filterState,mergeView,applyPatchToView,checkWrite,createPermissions,itemRefs} from '../lib/permissions.mjs';
import {diffState} from '../lib/state-patch.mjs';

const row=(id,v,extra={})=>({id,parentId:null,cells:{c:v},comments:[],attachments:[],...extra});
const sheet=(id,workspaceId,rows=[row(id+'-r1','a'),row(id+'-r2','b')],extra={})=>({id,workspaceId,folderId:null,name:'Sheet '+id,columns:[{id:'c',name:'Name',type:'text',options:[],formula:''}],rows,automations:[],forms:[],...extra});
function world(){
 return {schemaVersion:1,settings:{company:'Co'},
  workspaces:[{id:'w1',name:'Ops'},{id:'w2',name:'Finance'}],
  folders:[{id:'f1',workspaceId:'w1',name:'Plans'},{id:'f2',workspaceId:'w2',name:'Secret'}],
  sheets:[sheet('s1','w1',undefined,{folderId:'f1'}),sheet('s2','w1'),sheet('s3','w2')],
  reports:[{id:'r1',workspaceId:'w1',name:'Ops report',sheetIds:['s1']},{id:'r2',workspaceId:'w1',name:'Mixed',sheetIds:['s1','s3']},{id:'r3',workspaceId:'w2',name:'Fin',sheetIds:['s3']}],
  dashboards:[{id:'d1',workspaceId:'w1',name:'Dash',sheetIds:['s1'],panels:[],widgets:[{id:'x',type:'metric',sheetId:'s3'}]}],
  dynamicViews:[{id:'v1',workspaceId:'w1',name:'View',sheetId:'s1',columnIds:['c'],editableIds:[]}],
  dataTables:[{id:'t1',workspaceId:'w1',name:'Table',sourceSheetId:'s1',columns:[],rows:[],connections:[{id:'k',sheetId:'s2'}]}],
  requests:[{id:'q1',sheetId:'s1',rowId:'s1-r1',by:'Ada',assignees:['Bob'],status:'Open',responses:[]},{id:'q3',sheetId:'s3',rowId:'s3-r1',assignees:['Bob'],status:'Open',responses:[]}],
  inbox:[{id:'i1',sheetId:'s1',to:'Bob',text:'hi',read:false},{id:'i3',sheetId:'s3',to:'Bob',text:'salary',read:false},{id:'i0',to:'Bob',text:'general',read:false}],
  activity:[{id:'a1',by:'Bob',message:'Edited'},{id:'a2',by:'Ada',message:'Edited Sheet s3'}],
  people:[{id:'u-bob',name:'Bob',email:'bob@example.com'},{id:'u-ada',name:'Ada',email:'ada@example.com'}],
  feedback:[],testing:{}};
}
const bob=(shares)=>buildAccess({id:'u-bob',name:'Bob',email:'bob@example.com',isAdmin:false},shares);
const sh=(resourceType,resourceId,role)=>({resourceType,resourceId,role});

test('effective role is the higher of workspace and sheet roles; admins are owners everywhere',()=>{
 const st=world(),a=bob([sh('workspace','w1','viewer'),sh('sheet','s1','editor'),sh('sheet','s1','commenter')]);
 assert.equal(roleFor(a,st,{sheetId:'s1'}),'editor');assert.equal(roleFor(a,st,{sheetId:'s2'}),'viewer');assert.equal(roleFor(a,st,{sheetId:'s3'}),null);
 assert.equal(roleFor(a,st,{workspaceId:'w1'}),'viewer');assert.equal(roleFor(a,st,{workspaceId:'w2'}),null);
 assert.equal(roleFor(buildAccess({id:'x',isAdmin:true},[]),st,{sheetId:'s3'}),'owner');
 assert.equal(roleFor(bob([sh('workspace','w2','admin'),sh('sheet','s3','viewer')]),st,{sheetId:'s3'}),'admin');
 assert.ok(atLeast('owner','admin')&&atLeast('editor','commenter')&&!atLeast('commenter','editor')&&!atLeast(null,'viewer'));
 assert.deepEqual(itemRefs(st.dashboards[0]).sort(),['s1','s3']);
});

test('contract helpers: effectiveRole, canView, canEdit, canManage',()=>{
 const st=world(),shares={'u-bob':[sh('sheet','s1','commenter')],'u-ann':[sh('workspace','w2','admin')]};
 const users={'u-bob':{id:'u-bob',name:'Bob'},'u-ann':{id:'u-ann',name:'Ann'},'u-ada':{id:'u-ada',name:'Ada',isAdmin:true}};
 const p=createPermissions({sharesFor:id=>shares[id]||[],getUser:id=>users[id]||null,getState:()=>st});
 assert.equal(p.effectiveRole('u-bob',{sheetId:'s1'}),'commenter');assert.equal(p.canView('u-bob',{sheetId:'s1'}),true);assert.equal(p.canEdit('u-bob',{sheetId:'s1'}),false);
 assert.equal(p.canComment('u-bob',{sheetId:'s1'}),true);assert.equal(p.canView('u-bob',{sheetId:'s3'}),false);
 assert.equal(p.canManage('u-ann',{workspaceId:'w2'}),true);assert.equal(p.canManage('u-ann',{sheetId:'s3'}),true);assert.equal(p.canManage('u-ann',{sheetId:'s1'}),false);
 assert.equal(p.canManage('u-ada',{sheetId:'s1'}),true);assert.equal(p.effectiveRole('nobody',{sheetId:'s1'}),null);
});

test('filterState shows only what the user can view, and nothing that reads hidden sheets',()=>{
 const st=world(),v=filterState(st,bob([sh('sheet','s1','editor')]));
 assert.deepEqual(v.sheets.map(s=>s.id),['s1']);assert.deepEqual(v.workspaces.map(w=>w.id),['w1'],'workspace of a shared sheet is listed');
 assert.deepEqual(v.folders.map(f=>f.id),['f1'],'only folders that hold visible sheets');
 assert.deepEqual(v.reports.map(r=>r.id),['r1'],'reports reading a hidden sheet are hidden');
 assert.deepEqual(v.dashboards,[],'dashboard with a widget on a hidden sheet is hidden');
 assert.deepEqual(v.dynamicViews.map(x=>x.id),['v1']);assert.deepEqual(v.dataTables,[],'DataTable connected to a hidden sheet is hidden');
 assert.deepEqual(v.requests.map(q=>q.id),['q1']);assert.deepEqual(v.inbox.map(i=>i.id),['i1','i0']);assert.deepEqual(v.activity.map(a=>a.id),['a1']);
 assert.deepEqual(v.people,st.people);assert.deepEqual(v.settings,st.settings);
 const w=filterState(st,bob([sh('workspace','w1','viewer')]));
 assert.deepEqual(w.sheets.map(s=>s.id),['s1','s2']);assert.deepEqual(w.folders.map(f=>f.id),['f1']);assert.deepEqual(w.dataTables.map(t=>t.id),['t1']);
 assert.equal(filterState(st,buildAccess({id:'a',isAdmin:true})),st);assert.equal(filterState(st,null),st);
 const none=filterState(st,bob([]));assert.deepEqual([none.sheets,none.workspaces,none.reports],[[],[],[]]);
 assert.ok(!JSON.stringify(v).includes('s3'),'hidden ids never appear');
});

test('mergeView keeps hidden items, their order and content; visible changes win',()=>{
 const st=world(),a=bob([sh('workspace','w1','editor')]),v=filterState(st,a);
 const next=structuredClone(v);next.sheets.reverse();next.sheets.push(sheet('s9','w1'));next.reports=next.reports.filter(r=>r.id!=='r1');next.activity=[];next.inbox=[];
 const m=mergeView(st,next,a);
 assert.deepEqual(m.sheets.map(s=>s.id),['s2','s1','s3','s9'],'visible reordered in their own slots; hidden s3 keeps its place');
 assert.equal(m.sheets[2],st.sheets[2],'hidden sheet object reused');
 assert.deepEqual(m.reports.map(r=>r.id),['r2','r3']);assert.deepEqual(m.workspaces.map(w=>w.id),['w1','w2']);assert.deepEqual(m.folders.map(f=>f.id),['f1','f2']);
 assert.deepEqual(m.activity.map(x=>x.id),['a2']);assert.deepEqual(m.inbox.map(x=>x.id),['i3']);assert.deepEqual(m.dashboards.map(d=>d.id),['d1']);
 const evil=structuredClone(v);evil.sheets.push(sheet('s3','w1'));assert.throws(()=>mergeView(st,evil,a),e=>e.status===403,'cannot overwrite a hidden sheet by id');
 assert.throws(()=>mergeView(st,null,a),e=>e.status===400);
 assert.equal(mergeView(st,next,null),next);
});

test('applyPatchToView applies a client patch to the view; a patch on a hidden sheet is 403',()=>{
 const st=world(),a=bob([sh('sheet','s1','editor')]),v=filterState(st,a);
 const edited=structuredClone(v);edited.sheets[0].rows[0].cells.c='z';
 const out=applyPatchToView(v,diffState(v,edited),st);assert.equal(out.sheets[0].rows[0].cells.c,'z');assert.equal(v.sheets[0].rows[0].cells.c,'a','view untouched');
 const hidden=structuredClone(st);hidden.sheets[2].rows[0].cells.c='hack';
 assert.throws(()=>applyPatchToView(v,diffState(st,hidden),st),e=>e.status===403);
});

test('checkWrite: editors edit; viewers cannot; commenters only add comments',()=>{
 const st=world(),edit=s=>{const n=structuredClone(st);s(n);return n;};
 const cell=n=>{n.sheets[0].rows[0].cells.c='new';};
 assert.doesNotThrow(()=>checkWrite(st,edit(cell),bob([sh('sheet','s1','editor')])));
 assert.throws(()=>checkWrite(st,edit(cell),bob([sh('sheet','s1','viewer')])),/view-only access to “Sheet s1”/);
 assert.throws(()=>checkWrite(st,edit(cell),bob([])),/don’t have access/);
 const com=bob([sh('sheet','s1','commenter')]),comment=n=>{n.sheets[0].rows[0].comments.push({id:'k1',text:'hi',by:'Bob'});};
 assert.doesNotThrow(()=>checkWrite(st,edit(comment),com));
 assert.throws(()=>checkWrite(st,edit(cell),com),/only add comments/);
 const withComment=edit(comment);assert.doesNotThrow(()=>checkWrite(withComment,edit(n=>{n.sheets[0].rows[0].comments=[];}),com),'may delete their own comment');// review 4 CEL-04
 const adaComment=edit(n=>{n.sheets[0].rows[0].comments.push({id:'k2',text:'hi',by:'Ada'});});assert.throws(()=>checkWrite(adaComment,edit(n=>{n.sheets[0].rows[0].comments=[];}),com),/author or a sheet owner/,'cannot delete others’ comments');
 assert.throws(()=>checkWrite(st,edit(n=>{n.sheets[0].rows[0].attachments.push({name:'f',data:'data:,'});}),com),/only add comments/,'attachments need editor');
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.sheets[0].rows[0].watchers=['Bob'];}),com),'watch a row');
 assert.throws(()=>checkWrite(st,edit(n=>{n.sheets[0].rows[0].watchers=['Ada'];}),com),/only add comments/,'but not for others');
 assert.throws(()=>checkWrite(st,edit(n=>{n.sheets[0].rows.push(row('new','x'));}),com),/only add comments/);
 assert.doesNotThrow(()=>checkWrite(st,edit(cell),buildAccess({id:'a',isAdmin:true})));
 assert.doesNotThrow(()=>checkWrite(st,edit(cell),null));
});

test('checkWrite: creating, deleting and moving sheets; workspaces and folders',()=>{
 const st=world(),edit=s=>{const n=structuredClone(st);s(n);return n;};
 const add=n=>{n.sheets.push(sheet('s9','w1'));};
 assert.throws(()=>checkWrite(st,edit(add),bob([sh('sheet','s1','owner')])),/editor access to “Ops”/);
 assert.doesNotThrow(()=>checkWrite(st,edit(add),bob([sh('workspace','w1','editor')])));
 const del=n=>{n.sheets.splice(0,1);};
 assert.throws(()=>checkWrite(st,edit(del),bob([sh('workspace','w1','editor')])),/owner or admin/);
 assert.doesNotThrow(()=>checkWrite(st,edit(del),bob([sh('sheet','s1','admin')])));
 const move=n=>{n.sheets[0].workspaceId='w2';n.sheets[0].folderId=null;};
 assert.throws(()=>checkWrite(st,edit(move),bob([sh('sheet','s1','admin')])),/editor access to “Finance”/);
 assert.doesNotThrow(()=>checkWrite(st,edit(move),bob([sh('sheet','s1','admin'),sh('workspace','w2','editor')])));
 // New workspace (NAV-04): admins and staff (editor or above on a workspace); its creator may fill it in the same save.
 assert.throws(()=>checkWrite(st,edit(n=>{n.workspaces.push({id:'w9',name:'Mine'});}),bob([])),/create workspaces/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.workspaces.push({id:'w9',name:'Mine'});}),bob([sh('sheet','s1','owner'),sh('workspace','w2','commenter')])),/create workspaces/,'sheet shares and read-only workspace roles do not count');
 const r=checkWrite(st,edit(n=>{n.workspaces.push({id:'w9',name:'Mine'});n.sheets.push(sheet('s9','w9'));n.folders.push({id:'f9',workspaceId:'w9',name:'F'});}),bob([sh('workspace','w2','editor')]));
 assert.deepEqual(r.addedWorkspaces,['w9']);
 assert.throws(()=>checkWrite(st,edit(n=>{n.workspaces[0].name='Renamed';}),bob([sh('workspace','w1','editor')])),/owner or admin of “Ops”/);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.workspaces[0].name='Renamed';}),bob([sh('workspace','w1','admin')])));
 assert.throws(()=>checkWrite(st,edit(n=>{n.workspaces.splice(1,1);n.sheets.splice(2,1);n.folders.splice(1,1);n.reports.splice(1,2);n.requests.splice(1,1);n.inbox.splice(1,1);n.dashboards=[];}),bob([sh('workspace','w2','admin')])),/Only the owner/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.folders.push({id:'f8',workspaceId:'w1',name:'New'});}),bob([sh('sheet','s1','editor')])),/folders/);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.folders.push({id:'f8',workspaceId:'w1',name:'New'});}),bob([sh('workspace','w1','editor')])));
 assert.throws(()=>checkWrite(st,edit(n=>{n.sheets=[n.sheets[1],n.sheets[0],n.sheets[2]];}),bob([sh('sheet','s1','editor')])),/reorder/);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.sheets=[n.sheets[1],n.sheets[0],n.sheets[2]];}),bob([sh('workspace','w1','editor')])));
});

test('checkWrite: reports and other items, requests, inbox, people, settings, activity',()=>{
 const st=world(),edit=s=>{const n=structuredClone(st);s(n);return n;};
 const sheetEditor=bob([sh('sheet','s1','editor')]);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.reports.push({id:'r9',workspaceId:'w1',name:'Mine',sheetIds:['s1']});}),sheetEditor),'editor of every source sheet may add a report');
 assert.throws(()=>checkWrite(st,edit(n=>{n.reports.push({id:'r9',workspaceId:'w1',name:'Peek',sheetIds:['s1','s3']});}),sheetEditor),/uses a sheet you don’t have access to/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.reports.push({id:'r9',workspaceId:'w1',name:'Mine',sheetIds:['s1']});}),bob([sh('sheet','s1','viewer')])),/editor access to change “Mine”/);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.dynamicViews[0].name='Renamed';}),bob([sh('workspace','w1','editor')])));
 // Requests: assignees with comment access may respond; changing anything else needs editor.
 const commenter=bob([sh('sheet','s1','commenter')]);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.requests[0].responses.push({id:'x',by:'Bob',decision:'Approved'});n.requests[0].status='Approved';n.inbox.push({id:'i9',sheetId:'s1',rowId:'s1-r1',requestId:'q1',kind:'response',to:'Ada',by:'Bob',text:'ok'});}),commenter));
 assert.throws(()=>checkWrite(st,edit(n=>{n.requests[0].assignees=['Bob','Eve'];}),commenter),/only add comments/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.requests[0].responses.push({id:'x',by:'Bob'});}),bob([sh('sheet','s1','viewer')])),/view-only/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.inbox[1].read=true;}),commenter),/don’t have access/);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.inbox[0].read=true;n.inbox[2].read=true;}),commenter));
 // FRM-01: nobody can write into someone else's inbox, or sign an item with another name.
 const editor=bob([sh('workspace','w1','editor')]),forge=x=>edit(n=>{n.inbox.push({id:'f1',at:'2026-12-04T00:00:00Z',read:false,...x});});
 assert.throws(()=>checkWrite(st,forge({to:'Ada',by:'Bob',text:'Approved'}),editor),/mark your own notifications read/,'no request: refused');
 assert.throws(()=>checkWrite(st,forge({to:'Ada',by:'Dana Whitaker',text:'Approved'}),editor),/your own name/,'forged sender: refused');
 assert.throws(()=>checkWrite(st,forge({to:'Ada',by:'Dana Whitaker',sheetId:'s1',rowId:'s1-r1',requestId:'q1',kind:'response'}),commenter),/your own name/);
 assert.throws(()=>checkWrite(st,forge({to:'Eve',by:'Bob',sheetId:'s1',rowId:'s1-r1',requestId:'q1',kind:'response'}),commenter),/mark your own/,'a responder only tells the request’s creator');
 assert.throws(()=>checkWrite(st,forge({to:'Ada',by:'Bob',sheetId:'s1',rowId:'s1-r1',requestId:'q1',kind:'mention'}),commenter),/mark your own/,'mentions are written by the server');
 assert.throws(()=>checkWrite(st,edit(n=>{n.inbox.push({id:'f2',to:'Ada',by:'Bob',text:'x'});n.inbox[0].to='Ada';}),editor),/mark your own/,'re-addressing an item: refused');
 assert.throws(()=>checkWrite(st,edit(n=>{n.inbox[0].text='changed';}),editor),/mark your own/,'only read may change');
 assert.doesNotThrow(()=>checkWrite(st,forge({to:'Bob',by:'Bob',text:'note to self'}),editor));
 // A request's creator tells its assignees; the request must carry the creator's own name.
 const ask=(by,to)=>edit(n=>{n.requests.push({id:'q9',sheetId:'s1',rowId:'s1-r2',by,assignees:['Ada'],status:'Open',responses:[]});n.inbox.push({id:'f3',sheetId:'s1',rowId:'s1-r2',requestId:'q9',kind:'update',to,by:'Bob',text:'Update please'});});
 assert.doesNotThrow(()=>checkWrite(st,ask('Bob','Ada'),editor));
 assert.throws(()=>checkWrite(st,ask('Bob','Eve'),editor),/mark your own/,'only the people the request was sent to');
 assert.throws(()=>checkWrite(st,ask('Dana Whitaker','Ada'),editor),/request must be sent under your own name/);
 // People: only your own notification settings.
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.people[0].notify={digest:false};}),commenter));
 assert.throws(()=>checkWrite(st,edit(n=>{n.people[1].notify={digest:false};}),commenter),/your own notification/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.people[0].email='x@example.com';}),commenter),/your own notification/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.people.push({id:'p',name:'New'});}),commenter),/Only an admin can add/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.settings.company='X';}),bob([sh('workspace','w1','owner')])),/Only an admin can change workspace settings/);
 assert.throws(()=>checkWrite(st,edit(n=>{n.activity=[];}),bob([sh('workspace','w1','owner')])),/activity log/);
 assert.doesNotThrow(()=>checkWrite(st,edit(n=>{n.feedback.push({id:'fb'});n.testing.x={by:'Bob'};}),bob([])),'test lab is open to everyone');
});

test('end to end in memory: a non-admin save through the view never loses hidden data',()=>{
 const st=world(),a=bob([sh('sheet','s1','editor')]),v=filterState(st,a);
 const next=structuredClone(v);next.sheets[0].rows[0].cells.c='mine';next.sheets[0].rows.push(row('s1-r3','c'));
 const merged=mergeView(st,applyPatchToView(v,diffState(v,next),st),a);
 assert.doesNotThrow(()=>checkWrite(st,merged,a));
 assert.deepEqual(merged.sheets.map(s=>s.id),['s1','s2','s3']);assert.deepEqual(merged.reports.map(r=>r.id),['r1','r2','r3']);
 assert.equal(merged.sheets[0].rows.length,3);assert.equal(merged.sheets[1],st.sheets[1]);
 const p=diffState(st,merged);assert.deepEqual(p.sheets.map(x=>x.id),['s1']);assert.equal(p.top,undefined,'nothing else changed');
});
