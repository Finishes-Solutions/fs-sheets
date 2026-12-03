import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
import test from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import {mkdtemp,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {once} from 'node:events';

test('field columns through the server: modules served, photos and signatures saved, signatures locked',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'sheets-field-')),port=String(40000+Math.floor(Math.random()*4000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'db.sqlite'))},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready'))resolve();});proc.on('exit',c=>reject(Error('Server exited '+c)));});
 const base=`http://127.0.0.1:${port}`,get=()=>fetch(base+'/api/state').then(r=>r.json());
 const save=async(state,revision,label)=>{const r=await fetch(base+'/api/state',{method:'POST',headers:{'Content-Type':'application/json','X-Sheets-Client':'field-test'},body:JSON.stringify({state,revision,label})});return {status:r.status,...await r.json()};};
 try{
  for(const route of ['/lib/columns-field.mjs','/lib/qr.mjs','/columns-field.mjs','/columns-field.css']){const r=await fetch(base+route);assert.equal(r.status,200,route);}
  let cur=await get();const sh=cur.state.sheets[0],row=sh.rows[0];
  sh.columns.push({id:'f-photo',name:'Photos',type:'image',options:[],formula:'',width:160,hidden:false,maxImages:5},{id:'f-sign',name:'Sign-off',type:'signature',options:[],formula:'',width:160,hidden:false,signatureMode:'both'},{id:'f-time',name:'Arrived',type:'time',options:[],formula:'',width:120,hidden:false,timeFormat:'12h'},{id:'f-hours',name:'Hours',type:'hours',options:[],formula:'',width:120,hidden:false,hoursFormat:'hmm'},{id:'f-code',name:'Tag',type:'barcode',options:[],formula:'',width:160,hidden:false,barcodeDisplay:'qr'});
  const png='data:image/png;base64,iVBORw0KGgo=';
  row.attachments.push({id:'att-1',name:'site.jpg',type:'image/jpeg',data:png});
  Object.assign(row.cells,{'f-photo':['att-1'],'f-sign':{image:png,name:'Ana Diaz',by:'Ana',at:new Date().toISOString(),method:'type'},'f-time':'07:30','f-hours':1.5,'f-code':'SKU-1'});
  let x=await save(cur.state,cur.revision,'Added field columns');assert.equal(x.status,200,x.error);
  cur=await get();const saved=cur.state.sheets[0].rows[0].cells;assert.deepEqual(saved['f-photo'],['att-1']);assert.equal(saved['f-sign'].name,'Ana Diaz');assert.equal(saved['f-hours'],1.5);
  // Invalid values are rejected by the server.
  const bad=structuredClone(cur.state);bad.sheets[0].rows[0].cells['f-time']='25:00';assert.equal((await save(bad,cur.revision,'bad')).status,400);
  // Re-signing over a signature is refused; clearing is allowed and audited; signing again then works.
  const resign=structuredClone(cur.state);resign.sheets[0].rows[0].cells['f-sign']={...saved['f-sign'],name:'Mallory'};x=await save(resign,cur.revision,'resign');assert.notEqual(x.status,200);assert.match(x.error,/locked/);
  const clear=structuredClone(cur.state);clear.sheets[0].rows[0].cells['f-sign']='';x=await save(clear,cur.revision,'Cleared signature in Sign-off');assert.equal(x.status,200,x.error);
  cur=await get();const again=structuredClone(cur.state);again.sheets[0].rows[0].cells['f-sign']={...saved['f-sign'],name:'Bo'};x=await save(again,cur.revision,'Signed Sign-off');assert.equal(x.status,200,x.error);
  const audit=await (await fetch(base+'/api/audit?limit=100')).json();
  const sigEntries=audit.entries.filter(e=>/Sign-off/.test(e.summary||''));
  assert.ok(sigEntries.some(e=>/→ \(empty\)/.test(e.summary)),'clearing the signature is in the audit log: '+sigEntries.map(e=>e.summary).join(' | '));
 }finally{proc.kill('SIGTERM');await once(proc,'exit');await rm(dir,{recursive:true,force:true});}
});
