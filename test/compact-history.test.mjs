import test from 'node:test';
import assert from 'node:assert/strict';
import {convertLegacyRows} from '../lib/compact-history.mjs';
import {applyPatch,historyPatch} from '../lib/state-patch.mjs';

// v0.15 J: the conversion is pure now (scripts/import-sqlite.mjs runs it on the way into Postgres).
const ws=rows=>({schemaVersion:1,workspaces:[{id:'w',name:'W'}],activity:[],sheets:[{id:'s1',name:'Budget',workspaceId:'w',columns:[{id:'c1',name:'Item'},{id:'c2',name:'Cost'}],rows}]});
let next=1;const row=(body,kind='state')=>({id:next++,body,kind,created_at:'2026-01-01T00:00:00.000Z',client_id:''});

test('old full-copy undo steps become patches that restore the same workspace',()=>{
 const s0=ws([{id:'r1',cells:{c1:'Slab',c2:100}}]);
 const s1=ws([{id:'r1',cells:{c1:'Slab',c2:120},cellFormats:{c2:{bold:true}}}]);
 const s2=ws([{id:'r1',cells:{c1:'Slab',c2:120},cellFormats:{c2:{bold:true}}},{id:'r2',cells:{c1:'Frame',c2:50}}]);
 const s3=structuredClone(s2);s3.sheets[0].rows[1].cells.c2=75;
 const input=[row(JSON.stringify(s0)),row(JSON.stringify(s1)),row(JSON.stringify(historyPatch(s3,s2)),'patch')];
 const r=convertLegacyRows(input,JSON.stringify(s3));
 assert.equal(r.converted,2);assert.ok(r.after<r.before);
 assert.deepEqual(r.rows.map(x=>x.id),input.map(x=>x.id),'same rows, same order');
 const rows=[...r.rows].reverse();
 assert.ok(rows.every(x=>x.kind==='patch'));
 let cur=structuredClone(s3);
 for(const [i,want] of [[0,s2],[1,s1],[2,s0]]){cur=applyPatch(cur,JSON.parse(rows[i].body),{force:true});assert.deepEqual(cur,want);}
 assert.equal(input[0].kind,'state','input rows are not modified');
});

test('nothing changes when there are no old undo steps',()=>{
 const input=[row('{}','patch')];const r=convertLegacyRows(input,JSON.stringify(ws([])));
 assert.equal(r.converted,0);assert.equal(r.rows,input);
});

test('a step that cannot be reproduced exactly throws (the importer then stops)',()=>{
 const s0=ws([{id:'r1',cells:{c1:'A'}}]);
 assert.throws(()=>convertLegacyRows([row(JSON.stringify(s0)),row('{"not":"a workspace"}')],JSON.stringify(ws([]))));
});
