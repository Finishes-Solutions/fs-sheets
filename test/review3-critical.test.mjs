// UI/UX review 3 (2026-12-03): regression tests for the critical findings fixed in code.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCell,percentEditText} from '../lib/columns.mjs';
import {diffState,applyPatch} from '../lib/state-patch.mjs';
import {planTrash,restoreItem,addedIds} from '../lib/trash-state.mjs';
import {buildAccess,filterState,mergeView} from '../lib/permissions.mjs';
import {createEditQueue} from '../public/edit-queue.mjs';

test('ROW-01: typing a percent means percent; fractions still work; editing round-trips',()=>{
 const c={type:'percent',name:'Percent'};
 assert.equal(parseCell(c,'25'),0.25);assert.equal(parseCell(c,'25%'),0.25);assert.equal(parseCell(c,'0.25'),0.25);
 assert.equal(parseCell(c,'80'),0.8);assert.equal(parseCell(c,'150%'),1.5);assert.equal(parseCell(c,'(5%)'),-0.05);
 assert.equal(parseCell(c,1.5),1.5,'stored numbers are left alone');
 assert.throws(()=>parseCell(c,'abc'),/enter a number/);
 for(const v of [0.25,1.5,0.07,0.333])assert.equal(parseCell(c,percentEditText(v)),v);
});

test('VIEW-01: the first item in a collection the server never stored is not a conflict',()=>{
 const server={sheets:[],workspaces:[{id:'w'}]},base={...server,dataTables:[]},next={...server,dataTables:[{id:'t',name:'T'}]};
 assert.deepEqual(applyPatch(structuredClone(server),diffState(base,next)).dataTables,[{id:'t',name:'T'}]);
 // A real conflict is still refused.
 assert.throws(()=>applyPatch({...server,dataTables:[{id:'x',name:'X'}]},diffState(base,next)),/at the same time/);
});

test('SHELL-01: deleting a dashboard, report or folder goes to Trash and restores',()=>{
 const prev={workspaces:[{id:'w',name:'W'}],folders:[{id:'f',workspaceId:'w',name:'Plans'}],sheets:[{id:'s',workspaceId:'w',folderId:'f',name:'S',columns:[],rows:[]}],
  reports:[{id:'r',workspaceId:'w',name:'Rep',sheetIds:['s']}],dashboards:[{id:'d',workspaceId:'w',name:'Dash',sheetIds:['s'],widgets:[]}]};
 const next=structuredClone(prev);next.reports=[];next.dashboards=[];next.folders=[];next.sheets[0].folderId=null;
 const entries=planTrash(prev,next),kinds=entries.map(e=>e.kind).sort();
 assert.deepEqual(kinds,['dashboard','folder','report']);
 let st=structuredClone(next);for(const e of entries)restoreItem(st,e);
 assert.equal(st.reports[0].id,'r');assert.equal(st.dashboards[0].id,'d');assert.equal(st.folders[0].id,'f');assert.equal(st.sheets[0].folderId,'f');
 assert.deepEqual(addedIds(next,st).sort(),['d','f','r']);
 // Deleting a whole workspace does not add separate entries for its items.
 const gone={...structuredClone(prev),workspaces:[],folders:[],sheets:[],reports:[],dashboards:[]};
 assert.deepEqual(planTrash({...prev,workspaces:[...prev.workspaces,{id:'w2',name:'Other'}]},{...gone,workspaces:[{id:'w2',name:'Other'}]}).map(e=>e.kind),['workspace']);
});

test('FLOW-01: a non-admin receives only notifications addressed to them, and a save keeps everyone else’s',()=>{
 const st={workspaces:[{id:'w',name:'W'}],folders:[],sheets:[{id:'s',workspaceId:'w',name:'S',columns:[],rows:[]}],
  inbox:[{id:'1',sheetId:'s',to:'Luis Ortega',text:'mine'},{id:'2',sheetId:'s',to:'Ray Delgado',text:'not mine'},{id:'3',to:'luis ortega',text:'general'}]};
 const a=buildAccess({id:'u',name:'Luis Ortega',isAdmin:false},[{resourceType:'workspace',resourceId:'w',role:'editor'}]);
 const view=filterState(st,a);assert.deepEqual(view.inbox.map(x=>x.id),['1','3']);
 const edited=structuredClone(view);edited.inbox[0].read=true;
 assert.deepEqual(mergeView(st,edited,a).inbox.map(x=>x.id).sort(),['1','2','3']);
});

test('ADMIN-01: a save refused with 401 keeps the edit queued and shown, and is sent after signing in',async()=>{
 let state={n:0},signedIn=false,sent=[];const changes=[];
 const q=createEditQueue({getState:()=>state,setState:v=>{state=v;},onChange:()=>changes.push(q.held),
  send:async next=>{if(!signedIn)throw Object.assign(Error('Sign in to continue.'),{status:401});sent.push(next.n);return next;}});
 assert.equal(await q.mutate('one',s=>{s.n=1;}),false);
 assert.equal(q.held,true);assert.equal(state.n,1,'the edit stays on screen');assert.equal(q.pending,1);
 assert.equal(await q.mutate('two',s=>{s.n=2;}),false);assert.equal(state.n,2);assert.equal(q.pending,2);
 signedIn=true;await q.retryHeld();
 assert.equal(q.held,false);assert.equal(q.pending,0);assert.deepEqual(sent,[1,2]);assert.equal(state.n,2);
});
