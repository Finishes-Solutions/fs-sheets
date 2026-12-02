// Measures what auditing adds to a save on a large sheet (v0.13 Part B).
// Usage: node scripts/bench-audit.mjs [rows=10000]
// Uses a temporary SQLite database; mirrors what save() does: diff before the transaction, insert inside it.
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {initAudit,prepareStateAudit,writeStateAudit,indexPending} from '../lib/audit.mjs';
import {packState} from '../lib/store.mjs';

const N=Number(process.argv[2])||10000;
const dir=await mkdtemp(path.join(os.tmpdir(),'audit-bench-'));const db=new DatabaseSync(path.join(dir,'b.sqlite'));db.exec('PRAGMA journal_mode=WAL');
const {fts}=initAudit(db);
const cols=Array.from({length:20},(_,i)=>({id:'c'+i,name:'Column '+i,type:i===3?'number':'text'}));
const rows=Array.from({length:N},(_,i)=>({id:'r'+i,parentId:null,cells:Object.fromEntries(cols.map((c,j)=>[c.id,j===3?i:`Value ${i}-${j} lorem ipsum`])),comments:[],attachments:[],createdAt:'2026-01-01'}));
const prev={schemaVersion:1,workspaces:[{id:'w',name:'W'}],folders:[],reports:[],activity:[],dashboards:[],sheets:[{id:'s',workspaceId:'w',name:'Big',columns:cols,rows,forms:[],automations:[]},{id:'s2',workspaceId:'w',name:'Other',columns:cols,rows:rows.slice(0,2000),forms:[],automations:[]}]};
const cache=new WeakMap();const pp=packState(prev);prev.sheets.forEach((s,i)=>cache.set(s,pp.sheets[i][1]));
const time=(label,fn,reps=5)=>{const ts=[];let out;for(let i=0;i<reps;i++){const t=performance.now();out=fn();ts.push(performance.now()-t);}ts.sort((a,b)=>a-b);console.log(label.padEnd(58),'median',ts[reps>>1].toFixed(2).padStart(8),'ms');return out;};
const run=(next,label,packed)=>{
 const nextJSON=new Map(packed.sheets);
 const entries=time(label+' · diff',()=>prepareStateAudit({prev,next,nextSheetJSON:nextJSON,prevSheetJSON:s=>cache.get(s),label,revision:2}));
 time(label+` · insert ${entries.length} entries (txn)`,()=>{db.exec('BEGIN IMMEDIATE');const e=prepareStateAudit({prev,next,nextSheetJSON:nextJSON,prevSheetJSON:s=>cache.get(s),label,revision:2});writeStateAudit(e,{userName:'Bench',client:'bench'});db.exec('COMMIT');},3);
 time(label+' · search index, after commit',()=>indexPending(Infinity),1);
 time(label+' · (for scale) packState of the save',()=>packState(next,cache),3);
};
console.log(`Sheet with ${N} rows × ${cols.length} columns, plus a 2,000-row sheet. FTS5: ${fts}`);
{// Patch fast path: one cell; untouched rows and sheets shared by reference.
 const next={...prev,sheets:prev.sheets.map((s,i)=>i?s:{...s,rows:s.rows.slice()})};const r=next.sheets[0].rows[N>>1];next.sheets[0].rows[N>>1]={...r,cells:{...r.cells,c1:'Edited'}};
 run(next,'Patch: 1 cell',packState(next,cache));}
{const next={...prev,sheets:prev.sheets.map((s,i)=>i?s:{...s,rows:s.rows.slice()})};for(let k=0;k<1000;k++){const j=k*7%N,r=next.sheets[0].rows[j];next.sheets[0].rows[j]={...r,cells:{...r.cells,c2:'Pasted '+k}};}
 run(next,'Patch: paste 1,000 cells',packState(next,cache));}
{// Full save (/api/state, undo/redo): every object is new; unchanged sheets skipped by identical JSON.
 const next=JSON.parse(JSON.stringify(prev));next.sheets[0].rows[5].cells.c1='Full save edit';
 run(next,'Full copy: 1 cell (JSON.parse state)',packState(next));}
{const next=JSON.parse(JSON.stringify(prev));next.sheets[0].rows.push({id:'new',cells:{c0:'Added'}});next.sheets[0].rows.splice(10,1);
 run(next,'Full copy: add + delete row',packState(next));}
db.close();await rm(dir,{recursive:true,force:true});
