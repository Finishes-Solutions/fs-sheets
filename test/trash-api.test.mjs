import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
// v0.14 Part F: Trash & restore end to end (server), item names and row history with bulk edits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {diffState} from '../lib/state-patch.mjs';
import {removeWorkspace} from '../lib/trash-state.mjs';

async function startServer(env={}){
 const dir=await mkdtemp(path.join(os.tmpdir(),'sheets-trash-')),port=String(45000+Math.floor(Math.random()*999));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'db.sqlite')),SHEETS_AUTO_BACKUP:'0',...env},stdio:['ignore','pipe','pipe']});
 let stderr='';proc.stderr.on('data',b=>stderr+=b);
 await new Promise((ok,bad)=>{const t=setTimeout(()=>bad(Error('Server startup timed out '+stderr)),10000);proc.stdout.on('data',b=>{if(String(b).includes('sheets is ready')){clearTimeout(t);ok();}});proc.on('exit',c=>{clearTimeout(t);bad(Error('exit '+c+' '+stderr));});});
 const B=`http://127.0.0.1:${port}`;
 const call=async(u,{body,cookie='',who='Alice'}={})=>{const r=await fetch(B+u,{method:body===undefined?'GET':'POST',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),'X-Sheets-Tester':who,'X-Sheets-Client':'trash-'+who,...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});const text=await r.text();let json=null;try{json=JSON.parse(text);}catch{}return {status:r.status,body:json,text,r};};
 const stop=async()=>{proc.kill('SIGTERM');await once(proc,'exit').catch(()=>{});await rm(dir,{recursive:true,force:true});};
 return {call,stop};
}
const rowShape=rows=>rows.map(r=>({id:r.id,parentId:r.parentId??null,cells:r.cells,comments:r.comments,attachments:r.attachments}));

test('trash: rows, sheet, workspace round trips; undo; delete forever; audit item names; row history with bulk edits',async()=>{
 const {call,stop}=await startServer();
 const state=async()=>(await call('/api/state')).body;
 const patch=async(base,next,label)=>{const x=await call('/api/patch',{body:{revision:base.revision,label,patch:diffState(base.state,next)}});assert.equal(x.status,200,x.text);return x;};
 const save=async(base,next,label)=>{const x=await call('/api/state',{body:{revision:base.revision,state:next,label}});assert.equal(x.status,200,x.text);return x;};
 const trash=async()=>(await call('/api/trash')).body.items;
 try{
  let cur=await state();const sheet0=structuredClone(cur.state.sheets[0]);const sid=sheet0.id,top=sheet0.rows[0];
  assert.deepEqual(await trash(),[]);

  // ---- Rows with children: delete a parent and its four sub-rows.
  let next=structuredClone(cur.state);const kids=new Set(sheet0.rows.filter(r=>r.parentId===top.id).map(r=>r.id));assert.equal(kids.size,4);
  next.sheets[0].rows=next.sheets[0].rows.filter(r=>r.id!==top.id&&!kids.has(r.id));
  await patch(cur,next,'Deleted rows');
  let items=await trash();assert.equal(items.length,1);
  assert.equal(items[0].kind,'row');assert.equal(items[0].name,'Brand refresh');assert.equal(items[0].deletedBy,'Alice');assert.equal(items[0].count.rows,5);assert.match(items[0].location,/Studio launch plan · Finishes Studio/);
  assert.equal(items[0].canRestore,true);assert.equal(items[0].canPurge,true);assert.ok(Date.parse(items[0].expiresAt)-Date.parse(items[0].deletedAt)===30*86400000);
  let x=await call(`/api/trash/${items[0].id}/restore`,{body:{}});assert.equal(x.status,200,x.text);
  assert.equal(x.body.restored.kind,'row');assert.equal(x.body.restored.sheetId,sid);
  cur=await state();assert.deepEqual(rowShape(cur.state.sheets[0].rows),rowShape(sheet0.rows),'rows back in place with their children');
  assert.deepEqual(await trash(),[]);
  let h=(await call(`/api/sheets/${sid}/history?action=trash.restore`)).body;assert.equal(h.entries.length,1);assert.match(h.entries[0].summary,/Restored row “Brand refresh” from Trash/);
  assert.equal((await call(`/api/trash/${items[0].id}/restore`,{body:{}})).status,404);

  // ---- Delete forever (and its audit entry).
  next=structuredClone(cur.state);const gone=next.sheets[0].rows.at(-1);next.sheets[0].rows.pop();await patch(cur,next,'Deleted a row');
  items=await trash();assert.equal(items.length,1);
  x=await call(`/api/trash/${items[0].id}/delete`,{body:{}});assert.equal(x.status,200);assert.deepEqual(await trash(),[]);
  const purge=(await call('/api/audit?action=trash.purge')).body.entries;assert.equal(purge.length,1);assert.match(purge[0].summary,/forever/);assert.equal(purge[0].item,'Studio launch plan · '+gone.cells[sheet0.columns[0].id]);

  // ---- Undo of a delete takes the entry out of Trash again.
  cur=await state();next=structuredClone(cur.state);const row1=next.sheets[0].rows[1];next.sheets[0].rows.splice(1,1);await patch(cur,next,'Deleted row');
  assert.equal((await trash()).length,1);
  cur=await state();x=await call('/api/undo',{body:{revision:cur.revision}});assert.equal(x.status,200,x.text);
  assert.deepEqual(await trash(),[]);cur=await state();assert.equal(cur.state.sheets[0].rows[1].id,row1.id);

  // ---- Sheet (with a report pointing at it) → Trash → restore.
  cur=await state();next=structuredClone(cur.state);next.reports.push({id:'rep-1',name:'Launch report',sheetIds:[sid],workspaceId:next.workspaces[0].id});await save(cur,next,'Added report');
  cur=await state();const before=structuredClone(cur.state.sheets[0]);
  next=structuredClone(cur.state);next.sheets=next.sheets.filter(s=>s.id!==sid);next.reports.forEach(r=>r.sheetIds=r.sheetIds.filter(id=>id!==sid));
  const ws2={id:randomUUID(),name:'Spare'};next.workspaces.push(ws2);// a workspace must remain
  next.sheets.push({...structuredClone(before),id:randomUUID(),name:'Other',workspaceId:ws2.id,columns:before.columns.map(c=>({...c,id:randomUUID(),formula:''})),rows:[],forms:[],automations:[]});
  await save(cur,next,'Deleted sheet');
  items=await trash();assert.deepEqual(items.map(i=>[i.kind,i.name]),[['sheet','Studio launch plan']]);
  x=await call(`/api/trash/${items[0].id}/restore`,{body:{}});assert.equal(x.status,200,x.text);
  cur=await state();const back=cur.state.sheets.find(s=>s.id===sid);
  assert.deepEqual(back.columns,before.columns);assert.deepEqual(rowShape(back.rows),rowShape(before.rows));assert.equal(cur.state.sheets[0].id,sid,'back in its old position');
  assert.deepEqual(cur.state.reports.find(r=>r.id==='rep-1').sheetIds,[sid],'report points at it again');

  // ---- Workspace with its contents → Trash → restore.
  cur=await state();const full=structuredClone(cur.state);next=structuredClone(cur.state);removeWorkspace(next,ws2.id);await save(cur,next,'Deleted workspace');
  items=await trash();assert.deepEqual(items.map(i=>[i.kind,i.name,i.count.sheets]),[['workspace','Spare',1]]);
  x=await call(`/api/trash/${items[0].id}/restore`,{body:{}});assert.equal(x.status,200,x.text);
  cur=await state();assert.deepEqual(cur.state.workspaces,full.workspaces);assert.deepEqual(cur.state.sheets.map(s=>s.id),full.sheets.map(s=>s.id));
  assert.deepEqual(cur.state.sheets.find(s=>s.workspaceId===ws2.id).columns,full.sheets.find(s=>s.workspaceId===ws2.id).columns);

  // ---- Audit Item names: human names, also in exports.
  const audit=(await call('/api/audit?limit=200')).body.entries;
  const del=audit.find(e=>e.action==='sheet.delete'&&e.sheetId===sid);assert.equal(del.item,'Studio launch plan');
  const wsDel=audit.find(e=>e.action==='workspace.delete');assert.equal(wsDel.item,'Spare');
  const rowDel=audit.find(e=>e.action==='row.delete'&&e.rowId===top.id);assert.equal(rowDel.item,'Studio launch plan · Brand refresh');
  const csv=(await call('/api/audit/export?format=csv&action=sheet.delete')).text;assert.match(csv.split('\r\n')[0],/,item$/);assert.match(csv,/,Studio launch plan\r\n/);
  const json=JSON.parse((await call('/api/audit/export?format=json&action=workspace.delete')).text);assert.equal(json[0].item,'Spare');

  // ---- Row history includes bulk edits that touched the row, narrowed to that row.
  cur=await state();next=structuredClone(cur.state);const sh=next.sheets.find(s=>s.id===sid),notes=sh.columns.find(c=>c.name==='Status');
const prio=sh.columns.find(c=>c.name==='Priority');
  for(const r of sh.rows){r.cells[notes.id]='Blocked';r.cells[prio.id]='Low';}await patch(cur,next,'Fill down');
  const rid=sh.rows[2].id;h=(await call(`/api/sheets/${sid}/history?rowId=${rid}`)).body;
  const bulk=h.entries.find(e=>e.action==='cell.bulk_update');assert.ok(bulk,'bulk edit listed in the row history');
  assert.equal(bulk.details.changes.length,2);assert.ok(bulk.details.changes.every(c=>c.rowId===rid));assert.ok(bulk.details.totalCount>10);assert.match(bulk.summary,/in this row/);
  assert.ok(!(await call(`/api/sheets/${sid}/history`)).body.entries.find(e=>e.action==='cell.bulk_update').summary.includes('in this row'));
  const rowCsv=(await call(`/api/sheets/${sid}/history/export?format=json&rowId=${rid}`)).text;assert.equal(JSON.parse(rowCsv).find(e=>e.action==='cell.bulk_update').details.changes.length,2);
 }finally{await stop();}
});

test('trash permissions: owners/admins of the item, deleters may restore their own rows, system admins see everything',async()=>{
 const {call,stop}=await startServer();
 const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 try{
  let x=await call('/api/auth/setup',{body:{name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'}});assert.equal(x.status,200);const ada=cookieOf(x.r);
  const users={};
  for(const [name,email] of [['Bob','bob@example.com'],['Carol','carol@example.com'],['Dan','dan@example.com']]){x=await call('/api/admin/users',{cookie:ada,body:{name,email,password:'password 1234',isAdmin:false}});assert.equal(x.status,200,x.text);users[name]=x.body.user;}
  const login=async email=>cookieOf((await call('/api/auth/login',{body:{email,password:'password 1234'}})).r);
  const bob=await login('bob@example.com'),carol=await login('carol@example.com'),dan=await login('dan@example.com');
  const st=async c=>(await call('/api/state',{cookie:c})).body;
  let cur=await st(ada);const wsId=cur.state.workspaces[0].id,sid=cur.state.sheets[0].id;
  for(const [u,role] of [['Bob','admin'],['Carol','editor'],['Dan','viewer']])assert.equal((await call(`/api/shares/workspace/${wsId}`,{cookie:ada,body:{userId:users[u].id,role}})).status,200);
  const patch=async(c,mutate,label)=>{const base=await st(c),next=structuredClone(base.state);mutate(next);return call('/api/patch',{cookie:c,body:{revision:base.revision,label,patch:diffState(base.state,next)}});};
  const list=async c=>(await call('/api/trash',{cookie:c})).body.items;

  // Carol (editor) deletes a row: she may restore it, not delete it forever. Dan (viewer) sees nothing.
  const rowCount=cur.state.sheets[0].rows.length;
  x=await patch(carol,n=>{n.sheets[0].rows=n.sheets[0].rows.filter((r,i)=>i!==2);},'Deleted row');assert.equal(x.status,200,x.text);
  let mine=await list(carol);assert.equal(mine.length,1);assert.equal(mine[0].canRestore,true);assert.equal(mine[0].canPurge,false);assert.equal(mine[0].deletedBy,'Carol');
  assert.deepEqual(await list(dan),[]);
  assert.equal((await call(`/api/trash/${mine[0].id}/restore`,{cookie:dan,body:{}})).status,403);
  assert.equal((await call(`/api/trash/${mine[0].id}/delete`,{cookie:carol,body:{}})).status,403);
  const bobs=await list(bob);assert.equal(bobs.length,1);assert.equal(bobs[0].canPurge,true);
  x=await call(`/api/trash/${mine[0].id}/restore`,{cookie:carol,body:{}});assert.equal(x.status,200,x.text);assert.equal(x.body.state.sheets[0].rows.length,rowCount);

  // Bob (workspace admin) deletes the sheet: Carol (editor, not the deleter) does not see it; Bob restores it.
  cur=await st(ada);let next=structuredClone(cur.state);next.workspaces.push({id:'ws-other',name:'Other'});assert.equal((await call('/api/state',{cookie:ada,body:{revision:cur.revision,state:next,label:'Add workspace'}})).status,200);
  x=await patch(bob,n=>{n.sheets=n.sheets.filter(s=>s.id!==sid);n.reports.forEach(r=>r.sheetIds=r.sheetIds.filter(id=>id!==sid));(n.dashboards||[]).forEach(d=>d.sheetIds=d.sheetIds.filter(id=>id!==sid));},'Deleted sheet');assert.equal(x.status,200,x.text);
  assert.deepEqual(await list(carol),[]);assert.deepEqual(await list(dan),[]);
  const sheetItem=(await list(bob))[0];assert.equal(sheetItem.kind,'sheet');assert.equal(sheetItem.canPurge,true);
  assert.equal((await list(ada)).length,1,'system admin sees everything');
  assert.equal((await call(`/api/trash/${sheetItem.id}/restore`,{cookie:carol,body:{}})).status,403);
  x=await call(`/api/trash/${sheetItem.id}/restore`,{cookie:bob,body:{}});assert.equal(x.status,200,x.text);assert.ok(x.body.state.sheets.some(s=>s.id===sid));
  assert.equal((await call('/api/trash')).status,401,'signed out');
 }finally{await stop();}
});
