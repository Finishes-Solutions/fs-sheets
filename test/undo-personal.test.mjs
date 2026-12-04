import {pgEnv} from './helpers/pg.mjs';
// TBX-02: undo is personal and per sheet. Undo reverts your own newest change on the sheet you are on, leaves other
// people's later edits alone, names who changed a skipped cell, and never talks about "testing sessions".
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {diffState,historyPatch,applyPatch} from '../lib/state-patch.mjs';
import {personKey,splitPatch,describe,patchSheets,touches,resultMessage} from '../lib/undo-steps.mjs';

const sheetOf=(id,rows)=>({id,name:'Sheet '+id,workspaceId:'w',columns:[{id:'c1',name:'Item',primary:true},{id:'c2',name:'ETA'}],rows});
const base=()=>({workspaces:[{id:'w',name:'W'}],sheets:[sheetOf('A',[{id:'r1',cells:{c1:'PO-1',c2:'Mon'}},{id:'r2',cells:{c1:'PO-2',c2:'Tue'}}]),sheetOf('B',[{id:'r9',cells:{c1:'Task',c2:'Wed'}}])]});

test('personKey: account, tester name, tab, system',()=>{
 assert.equal(personKey({user:{id:'u1'},actor:'Ada',client:'tab'}),'u:u1');
 assert.equal(personKey({actor:'Alex',client:'tab'}),'t:Alex');
 assert.equal(personKey({actor:'Local',client:'tab'}),'c:tab');
 assert.equal(personKey({user:{id:'u1'},client:'form'}),'s:form');
 assert.equal(personKey({user:{id:'u1'},scheduled:true}),'s:scheduled');
});

test('splitPatch: puts back what still holds your value, skips what someone changed since',()=>{
 const before=base(),mine=structuredClone(before);mine.sheets[0].rows[0].cells.c1='PO-1 edited';mine.sheets[0].rows[0].cells.c2='Fri';
 const step=historyPatch(mine,before);assert.deepEqual(patchSheets(step),['A']);
 assert.equal(describe(mine,step),'2 cells');
 // Someone else changes ETA on the same row and a cell on another sheet.
 const now=structuredClone(mine);now.sheets[0].rows[0].cells.c2='Sat';now.sheets[1].rows[0].cells.c1='Task 2';
 const other=diffState(mine,now);
 const split=splitPatch(now,step,it=>touches(other,it));
 assert.equal(split.applied,1);assert.deepEqual(split.skipped,[{kind:'cell',sheetId:'A',rowId:'r1',colId:'c2'}]);
 const out=applyPatch(structuredClone(now),split.patch);
 assert.equal(out.sheets[0].rows[0].cells.c1,'PO-1','your Item is back');
 assert.equal(out.sheets[0].rows[0].cells.c2,'Sat','their ETA is kept');
 assert.equal(out.sheets[1].rows[0].cells.c1,'Task 2','their other sheet is untouched');
 const msg=resultMessage({verb:'Undo',state:now,step,skipped:split.skipped,names:['Marcus Bell'],sheetName:'Sheet A'});
 assert.equal(msg,'Undid your change to 2 cells on Sheet A. Marcus Bell changed ETA on PO-1 edited after you; Undo skipped it.');
 // Drift that no recorded step explains (a data migration) is put back, as undo always did.
 const drift=splitPatch(now,step,()=>undefined);assert.equal(drift.applied,2);assert.equal(drift.skipped.length,0);
 assert.equal(applyPatch(structuredClone(now),drift.patch).sheets[0].rows[0].cells.c2,'Mon');
});

test('splitPatch: added rows, deleted rows and order',()=>{
 const before=base(),mine=structuredClone(before);mine.sheets[0].rows.push({id:'r3',cells:{c1:'PO-3'}});
 let step=historyPatch(mine,before);assert.equal(describe(mine,step),'a new row');
 assert.equal(splitPatch(mine,step).applied,1);
 const edited=structuredClone(mine);edited.sheets[0].rows[2].cells.c2='Thu';
 const s2=splitPatch(edited,step,()=>({actor:'Pat'}));assert.equal(s2.applied,0);assert.equal(s2.skipped[0].kind,'row');
 assert.match(resultMessage({verb:'Undo',state:edited,step,skipped:s2.skipped,names:['Pat'],nothing:true}),/^Pat changed PO-3 after you, so Undo skipped your change to a new row\. Press Undo again/);
 const del=structuredClone(before);del.sheets[0].rows.splice(1,1);step=historyPatch(del,before);
 assert.equal(describe(del,step),'a deleted row');
 const back=applyPatch(structuredClone(del),splitPatch(del,step).patch);assert.deepEqual(back.sheets[0].rows.map(r=>r.id),['r1','r2']);
 const moved=structuredClone(before);moved.sheets[0].rows.reverse();step=historyPatch(moved,before);
 assert.deepEqual(applyPatch(structuredClone(moved),splitPatch(moved,step).patch).sheets[0].rows.map(r=>r.id),['r1','r2']);
 const grown=structuredClone(moved);grown.sheets[0].rows.push({id:'r4',cells:{}});
 const sp=splitPatch(grown,step,()=>({actor:'Pat'}));assert.equal(sp.applied,0);assert.equal(sp.skipped[0].kind,'order');
});

test('API: undo is per person and per sheet; skipped cells name who changed them',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fs-undo-test-'));const port=String(24000+Math.floor(Math.random()*12000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'undo.sqlite')),SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),15000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code));});});
 const url=`http://127.0.0.1:${port}`,cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const json=async(route,{cookie='',body}={})=>{const r=await fetch(url+route,{method:body===undefined?'GET':'POST',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json().catch(()=>null),r};};
 const state=async c=>(await json('/api/state',{cookie:c})).body;
 const edit=async(c,fn,label='Edit')=>{const s=await state(c),next=structuredClone(s.state);fn(next);const r=await json('/api/patch',{cookie:c,body:{revision:s.revision,patch:diffState(s.state,next),label}});assert.equal(r.status,200,JSON.stringify(r.body));};
 const undo=async(c,sheetId,redo=false)=>{const s=await state(c);return json(redo?'/api/redo':'/api/undo',{cookie:c,body:{revision:s.revision,sheetId,respondWithPatch:true}});};
 try{
  let r=await json('/api/auth/setup',{body:{name:'Owen Owner',email:'owen@example.com',password:'correct horse 1'}});const owner=cookieOf(r.r);
  const mk=async(name,email)=>(await json('/api/admin/users',{cookie:owner,body:{name,email,password:'password-'+name}})).body.user;
  const pm=await mk('Marcus Bell','marcus@example.com'),gc=await mk('Greg Hanley','greg@example.com');
  let s=await state(owner);const ws=s.state.workspaces[0].id;
  // Two sheets in the workspace: "POs" (the first one) and "Schedule" (a copy).
  const po=s.state.sheets[0];{const next=structuredClone(s.state),copy=structuredClone(po);copy.id=randomUUID();copy.name='Schedule';const map=new Map(copy.columns.map(c=>[c.id,randomUUID()]));copy.columns.forEach(c=>{c.id=map.get(c.id);c.formula='';});copy.rows.forEach(row=>{row.id=randomUUID();row.parentId=null;row.cells=Object.fromEntries(Object.entries(row.cells).map(([k,v])=>[map.get(k),v]));});copy.forms=[];copy.automations=[];next.sheets.push(copy);r=await json('/api/patch',{cookie:owner,body:{revision:s.revision,patch:diffState(s.state,next),label:'Add Schedule'}});assert.equal(r.status,200);}
  s=await state(owner);const sch=s.state.sheets.find(x=>x.name==='Schedule'),poCol=po.columns.find(c=>c.type!=='checkbox'&&!c.formula&&c.id!==po.columns.find(x=>x.primary)?.id)||po.columns[1],schCol=sch.columns[0];
  for(const [u,role] of [[pm,'editor'],[gc,'viewer']])assert.equal((await json('/api/shares/workspace/'+ws,{cookie:owner,body:{userId:u.id,role}})).status,200);
  const pmC=cookieOf((await json('/api/auth/login',{body:{email:'marcus@example.com',password:'password-Marcus Bell'}})).r);
  const gcC=cookieOf((await json('/api/auth/login',{body:{email:'greg@example.com',password:'password-Greg Hanley'}})).r);
  const cell=async(sheetId,i,col)=>(await state(owner)).state.sheets.find(x=>x.id===sheetId).rows[i].cells[col];
  const was=await cell(po.id,0,poCol.id);

  // Acceptance: owner edits POs, pm then edits Schedule, owner's Undo on POs reverts the owner's edit only.
  await edit(owner,n=>{n.sheets.find(x=>x.id===po.id).rows[0].cells[poCol.id]='Owner value';});
  await edit(pmC,n=>{n.sheets.find(x=>x.id===sch.id).rows[0].cells[schCol.id]='PM task';});
  r=await undo(owner,po.id);assert.equal(r.status,200,JSON.stringify(r.body));
  assert.match(r.body.message,new RegExp('^Undid your change to '+poCol.name+' on .+ on '+po.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\.$'));
  assert.equal(await cell(po.id,0,poCol.id),was);assert.equal(await cell(sch.id,0,schCol.id),'PM task','pm’s edit is untouched');
  // Redo puts it back; pm's own undo on Schedule reverts pm's edit.
  r=await undo(owner,po.id,true);assert.equal(r.status,200);assert.match(r.body.message,/^Redid your change/);assert.equal(await cell(po.id,0,poCol.id),'Owner value');
  r=await undo(pmC,sch.id);assert.equal(r.status,200);assert.notEqual(await cell(sch.id,0,schCol.id),'PM task');
  // Nothing of yours on this sheet: say where your last change was.
  r=await undo(pmC,po.id);assert.equal(r.status,409);assert.equal(r.body.error,'You have nothing to undo. Undo only changes your own edits, not other people’s.');
  await edit(pmC,n=>{n.sheets.find(x=>x.id===po.id).rows[3].cells[poCol.id]='PM on POs';});
  r=await undo(pmC,sch.id);assert.equal(r.status,409);assert.match(r.body.error,new RegExp('^You have nothing to undo on this sheet\\. Your last change was on '+po.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  r=await undo(pmC,po.id);assert.equal(r.status,200);

  // Same cell changed by pm after the owner: undo skips it and names pm; another cell of the same step is reverted.
  const col2=po.columns.find(c=>c.id!==poCol.id&&c.type!=='checkbox'&&!c.formula&&!c.primary)||po.columns[2];
  await edit(owner,n=>{const row=n.sheets.find(x=>x.id===po.id).rows[1];row.cells[poCol.id]='O1';row.cells[col2.id]='O2';});
  await edit(pmC,n=>{n.sheets.find(x=>x.id===po.id).rows[1].cells[col2.id]='PM2';});
  r=await undo(owner,po.id);assert.equal(r.status,200);
  assert.match(r.body.message,new RegExp('Marcus Bell changed '+col2.name+' on .+ after you; Undo skipped it\\.'));
  assert.notEqual(await cell(po.id,1,poCol.id),'O1');assert.equal(await cell(po.id,1,col2.id),'PM2');
  // A step that is entirely overwritten: nothing changes, the step is dropped, and the next Undo goes further back.
  await edit(owner,n=>{n.sheets.find(x=>x.id===po.id).rows[2].cells[poCol.id]='Mine';});
  await edit(pmC,n=>{n.sheets.find(x=>x.id===po.id).rows[2].cells[poCol.id]='Theirs';});
  const rev=(await state(owner)).revision;r=await undo(owner,po.id);assert.equal(r.status,200);assert.equal(r.body.revision,rev,'nothing written');
  assert.match(r.body.message,/^Marcus Bell changed .+ after you, so Undo skipped your change to .+\. Press Undo again for your earlier change\.$/);
  assert.equal(await cell(po.id,2,poCol.id),'Theirs');
  r=await undo(owner,po.id);assert.equal(r.status,200);assert.match(r.body.message,/^Undid your change to/);assert.equal(await cell(po.id,0,poCol.id),was,'the earlier change is undone next');

  // Viewers can't undo, in plain words.
  r=await undo(gcC,sch.id);assert.equal(r.status,403);assert.match(r.body.error,/view-only/);
  for(const x of [r.body.error])assert.doesNotMatch(x,/testing session/);
 }finally{proc.kill('SIGTERM');await once(proc,'exit');await rm(dir,{recursive:true,force:true});}
});
