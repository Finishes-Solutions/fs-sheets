import {pgEnv,openTestDb} from './helpers/pg.mjs';// v0.15 J: Postgres per test
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';

// Every successful write is audited through the save()/travelHistory() choke point.
test('audit API: patch, full save, undo/redo, form submission are audited; search, filters, paging, export, append-only',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'sheets-audit-')),port=String(44000+Math.floor(Math.random()*900)),dbPath=path.join(dir,'db.sqlite');
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(dbPath),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 let stderr='';proc.stderr.on('data',b=>stderr+=b);
 const B=`http://127.0.0.1:${port}`;
 const get=async u=>{const r=await fetch(B+u);return {status:r.status,...(await r.json())};};
 const post=async(u,body,who='Alice')=>{const r=await fetch(B+u,{method:'POST',headers:{'Content-Type':'application/json','X-Sheets-Tester':who,'X-Sheets-Client':'audit-'+who},body:JSON.stringify(body)});return {status:r.status,...(await r.json())};};
 try{
  await new Promise((ok,bad)=>{proc.stdout.on('data',b=>{if(String(b).includes('sheets is ready'))ok();});proc.on('exit',c=>bad(Error('exit '+c+' '+stderr)));});
  let cur=await get('/api/state');const sh=cur.state.sheets[0],[c1,c2]=sh.columns,r0=sh.rows[0];

  // 1. Patch fast path: one cell.
  let x=await post('/api/patch',{revision:cur.revision,label:'Edit status',patch:{sheets:[{id:sh.id,rows:[{id:r0.id,cells:{[c2.id]:{b:r0.cells[c2.id],a:'Blocked by permit'}}}]}]}});
  assert.equal(x.status,200);
  let h=await get(`/api/sheets/${sh.id}/history`);
  const cell=h.entries.find(e=>e.action==='cell.update');
  assert.ok(cell,'cell.update recorded');assert.equal(cell.userName,'Alice');assert.equal(cell.rowId,r0.id);assert.equal(cell.columnId,c2.id);
  assert.equal(cell.before,String(r0.cells[c2.id]));assert.equal(cell.after,'Blocked by permit');assert.equal(cell.details.column,c2.name);assert.equal(cell.ip,'127.0.0.1');assert.equal(cell.client,'audit-Alice');

  // 2. Full save (/api/state): add a column and attach a file (never stored in audit).
  cur=await get('/api/state');const next=structuredClone(cur.state);const s=next.sheets[0];
  s.columns.push({id:'col-audit',name:'Inspector',type:'text',options:[],formula:'',width:150});
  s.rows[1].attachments.push({id:'att1',name:'site.png',type:'image/png',data:'data:image/png;base64,'+'B'.repeat(20000)});
  x=await post('/api/state',{state:next,revision:cur.revision,label:'Added column'},'Bob');assert.equal(x.status,200);
  h=await get(`/api/sheets/${sh.id}/history?user=Bob`);
  assert.deepEqual(h.entries.map(e=>e.action).sort(),['attachment.add','column.add']);
  const att=h.entries.find(e=>e.action==='attachment.add');assert.equal(att.after,'site.png');assert.equal(att.details.file.size,15000);
  assert.ok(!JSON.stringify(h).includes('BBBBBBBB'),'no attachment data in audit');

  // 3. Undo / redo.
  cur=await get('/api/state');x=await post('/api/undo',{revision:cur.revision},'Bob');assert.equal(x.status,200);
  x=await post('/api/redo',{revision:x.revision},'Bob');assert.equal(x.status,200);
  h=await get(`/api/sheets/${sh.id}/history?action=history`);
  assert.deepEqual(h.entries.map(e=>e.action),['history.redo','history.undo']);
  h=await get(`/api/sheets/${sh.id}/history?action=column.delete`);assert.equal(h.total,1,'undo of the column add is recorded as column.delete');assert.equal(h.entries[0].details.cause,'history.undo');

  // 4. Form submission (public form route, system client).
  cur=await get('/api/state');const n2=structuredClone(cur.state);n2.sheets[0].forms.push({id:'form-audit-01',name:'Site request',columnIds:[c1.id],public:true});
  x=await post('/api/state',{state:n2,revision:cur.revision,label:'Add form'});assert.equal(x.status,200);
  x=await post('/api/forms/form-audit-01/submit',{answers:{[c1.id]:'Fence repair'},submitter:'Visitor Vic'});assert.equal(x.status,200);
  h=await get(`/api/sheets/${sh.id}/history?action=form`);
  assert.deepEqual(h.entries.map(e=>e.action),['form.submit','form.create']);
  assert.equal(h.entries[0].entityId,'form-audit-01');assert.equal(h.entries[0].sheetId,sh.id);
  const added=(await get(`/api/sheets/${sh.id}/history?action=row.add`)).entries[0];assert.equal(added.after,'Fence repair');assert.equal(added.details.cause,'form.submit');assert.equal(added.client,'form');

  // 5. Search (FTS trigram and short terms), filters, paging, stable order.
  h=await get(`/api/audit?q=permit`);assert.equal(h.total,1);assert.equal(h.entries[0].after,'Blocked by permit');
  h=await get(`/api/audit?q=${encodeURIComponent('fence rep')}`);assert.ok(h.entries.some(e=>e.action==='row.add'));
  h=await get(`/api/audit?q=zz-no-such-thing`);assert.equal(h.total,0);
  h=await get(`/api/audit?userId=nobody`);assert.equal(h.total,0);
  h=await get(`/api/audit?entityType=column`);assert.ok(h.total>=2&&h.entries.every(e=>e.entityType==='column'));
  h=await get(`/api/audit?workspaceId=${sh.workspaceId}&from=2000-01-01&to=2999-12-31`);assert.ok(h.total>5);
  assert.equal((await get(`/api/audit?from=2999-01-01`)).total,0);
  const all=await get(`/api/audit?limit=500`);const ids=all.entries.map(e=>e.id);
  assert.deepEqual(ids,[...ids].sort((a,b)=>b-a),'id desc');
  const p1=await get(`/api/audit?limit=3&offset=0`),p2=await get(`/api/audit?limit=3&offset=3`);
  assert.equal(p1.total,all.total);assert.deepEqual([...p1.entries,...p2.entries].map(e=>e.id),ids.slice(0,6));
  h=await get(`/api/sheets/${sh.id}/history?facets=1&limit=1`);assert.ok(h.users.includes('Alice')&&h.users.includes('Bob'));assert.ok(h.actions.includes('cell.update'));

  // 6. Export: CSV (sheet history and system-wide) and JSON.
  let r=await fetch(`${B}/api/audit/export?format=csv&action=cell.update`);assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/csv/);assert.match(r.headers.get('content-disposition'),/attachment; filename="audit-log-/);
  let csv=(await r.text()).replace(/^﻿/,'');const lines=csv.trim().split('\r\n');assert.equal(lines[0],'id,at,user_id,user_name,action,entity_type,entity_id,workspace_id,sheet_id,row_id,column_id,summary,before,after,details,client,ip,item');// v0.14 audit: + item
  assert.ok(lines.length>=2&&lines.slice(1).every(l=>l.includes(',cell.update,')));assert.match(csv,/Blocked by permit/);
  r=await fetch(`${B}/api/sheets/${sh.id}/history/export?format=csv`);csv=await r.text();assert.match(csv,/form\.submit/);
  r=await fetch(`${B}/api/audit/export?format=json&q=permit`);const json=await r.json();assert.equal(json.length,1);assert.equal(json[0].after,'Blocked by permit');

  // 7. Append-only: no API to change it, and the database refuses UPDATE/DELETE.
  const db=await openTestDb(dbPath);
  await assert.rejects(db.exec("UPDATE audit_log SET summary='x'"),/append-only/);
  await assert.rejects(db.exec('DELETE FROM audit_log'),/append-only/);await assert.rejects(db.exec('TRUNCATE audit_log'),/append-only/);
  const count=(await db.get('SELECT count(*) n FROM audit_log')).n;await db.close();
  assert.equal(count,all.total);
  assert.equal((await post('/api/audit',{})).status,404);
  assert.ok(!/AUDIT FAILURE/.test(stderr),stderr);
 }finally{proc.kill('SIGTERM');await once(proc,'exit');await rm(dir,{recursive:true,force:true});}
});
