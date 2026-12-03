// Measures what auditing adds to a save on a large sheet (v0.13 Part B).
// Usage: node scripts/bench-audit.mjs [rows=10000]
// v0.15 J: uses a temporary Postgres database next to DATABASE_URL's (created and dropped); mirrors what
// save() does: diff before the transaction, insert inside it.
import {randomUUID} from 'node:crypto';import pg from 'pg';
import {openDatabase} from '../lib/db.mjs';import {migrate} from '../lib/migrate.mjs';


import {initAudit,prepareStateAudit,writeStateAudit} from '../lib/audit.mjs';
import {packState} from '../lib/store.mjs';

const N=Number(process.argv[2])||10000;
const base=new URL(process.env.DATABASE_URL||'postgres://sheets:sheets-local-dev@127.0.0.1:5433/sheets'),name='sheets_bench_'+randomUUID().slice(0,8),admin=new pg.Client({connectionString:base.toString()});
await admin.connect();await admin.query('CREATE DATABASE '+name);const url=new URL(base);url.pathname='/'+name;const db=await openDatabase(url.toString());await migrate(db);
const {fts}=initAudit(db);
const cols=Array.from({length:20},(_,i)=>({id:'c'+i,name:'Column '+i,type:i===3?'number':'text'}));
const rows=Array.from({length:N},(_,i)=>({id:'r'+i,parentId:null,cells:Object.fromEntries(cols.map((c,j)=>[c.id,j===3?i:`Value ${i}-${j} lorem ipsum`])),comments:[],attachments:[],createdAt:'2026-01-01'}));
const prev={schemaVersion:1,workspaces:[{id:'w',name:'W'}],folders:[],reports:[],activity:[],dashboards:[],sheets:[{id:'s',workspaceId:'w',name:'Big',columns:cols,rows,forms:[],automations:[]},{id:'s2',workspaceId:'w',name:'Other',columns:cols,rows:rows.slice(0,2000),forms:[],automations:[]}]};
const cache=new WeakMap();const pp=packState(prev);prev.sheets.forEach((s,i)=>cache.set(s,pp.sheets[i][1]));
const time=async(label,fn,reps=5)=>{const ts=[];let out;for(let i=0;i<reps;i++){const t=performance.now();out=await fn();ts.push(performance.now()-t);}ts.sort((a,b)=>a-b);console.log(label.padEnd(58),'median',ts[reps>>1].toFixed(2).padStart(8),'ms');return out;};
const run=async(next,label,packed)=>{
 const nextJSON=new Map(packed.sheets);
 const entries=await time(label+' · diff',()=>prepareStateAudit({prev,next,nextSheetJSON:nextJSON,prevSheetJSON:s=>cache.get(s),label,revision:2}));
 await time(label+` · insert ${entries.length} entries (txn)`,()=>db.tx(t=>{const e=prepareStateAudit({prev,next,nextSheetJSON:nextJSON,prevSheetJSON:s=>cache.get(s),label,revision:2});return writeStateAudit(e,{userName:'Bench',client:'bench'},t);}),3);

 await time(label+' · (for scale) packState of the save',()=>packState(next,cache),3);
};
console.log(`Sheet with ${N} rows × ${cols.length} columns, plus a 2,000-row sheet. search: Postgres pg_trgm + tsvector`);
{// Patch fast path: one cell; untouched rows and sheets shared by reference.
 const next={...prev,sheets:prev.sheets.map((s,i)=>i?s:{...s,rows:s.rows.slice()})};const r=next.sheets[0].rows[N>>1];next.sheets[0].rows[N>>1]={...r,cells:{...r.cells,c1:'Edited'}};
 await run(next,'Patch: 1 cell',packState(next,cache));}
{const next={...prev,sheets:prev.sheets.map((s,i)=>i?s:{...s,rows:s.rows.slice()})};for(let k=0;k<1000;k++){const j=k*7%N,r=next.sheets[0].rows[j];next.sheets[0].rows[j]={...r,cells:{...r.cells,c2:'Pasted '+k}};}
 await run(next,'Patch: paste 1,000 cells',packState(next,cache));}
{// Full save (/api/state, undo/redo): every object is new; unchanged sheets skipped by identical JSON.
 const next=JSON.parse(JSON.stringify(prev));next.sheets[0].rows[5].cells.c1='Full save edit';
 await run(next,'Full copy: 1 cell (JSON.parse state)',packState(next));}
{const next=JSON.parse(JSON.stringify(prev));next.sheets[0].rows.push({id:'new',cells:{c0:'Added'}});next.sheets[0].rows.splice(10,1);
 await run(next,'Full copy: add + delete row',packState(next));}
await db.close();await admin.query('DROP DATABASE '+name+' WITH (FORCE)');await admin.end();
