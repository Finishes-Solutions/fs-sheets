// v0.15 files: who may read, add and remove files once accounts exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer,upload} from './helpers/files-server.mjs';
import {diffState} from '../lib/state-patch.mjs';

test('viewers read, editors add and remove, others get nothing; signed out gets 401',async()=>{
 const srv=await startServer();
 try{
  const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
  const as=c=>({Cookie:c});
  let r=await fetch(srv.base+'/api/auth/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Ada Admin',email:'ada@example.com',password:'correct horse 1'})});const admin=cookieOf(r);
  const mk=async name=>(await srv.api('POST','/api/admin/users',{name,email:name.toLowerCase()+'@example.com',password:'password-'+name},as(admin))).body.user;
  const login=async name=>cookieOf(await fetch(srv.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:name.toLowerCase()+'@example.com',password:'password-'+name})}));
  const vic=await mk('Vic'),eve=await mk('Eve');await mk('Out');
  const [vicC,eveC,outC]=await Promise.all(['Vic','Eve','Out'].map(login));
  let st=(await srv.api('GET','/api/state',undefined,as(admin))).body;const s=st.state.sheets[0],row=s.rows[0];
  assert.equal((await srv.api('POST','/api/shares/sheet/'+s.id,{userId:vic.id,role:'viewer'},as(admin))).status,200);
  assert.equal((await srv.api('POST','/api/shares/sheet/'+s.id,{userId:eve.id,role:'editor'},as(admin))).status,200);
  // Uploading needs edit rights on the sheet.
  assert.equal((await upload(srv,{name:'v.txt',bytes:Buffer.from('v'),sheetId:s.id,headers:as(vicC)})).status,403);
  assert.equal((await upload(srv,{name:'o.txt',bytes:Buffer.from('o'),sheetId:s.id,headers:as(outC)})).status,403);
  assert.equal((await srv.api('POST','/api/uploads',{name:'x',size:1,sheetId:s.id})).status,401);
  const fd=new FormData();fd.append('f',new Blob(['v']),'v.txt');assert.equal((await srv.api('POST',`/api/files?sheetId=${s.id}`,fd,as(vicC))).status,403);
  const f=(await upload(srv,{name:'spec.txt',bytes:Buffer.from('spec'),sheetId:s.id,rowId:row.id,headers:as(eveC)})).body;assert.ok(f.id,JSON.stringify(f));
  // Another person's upload session is not theirs to continue.
  const sess=(await srv.api('POST','/api/uploads',{name:'y.txt',size:3,sheetId:s.id},as(eveC))).body;
  assert.equal((await srv.api('PUT',`/api/uploads/${sess.id}?offset=0`,Buffer.from('abc'),as(admin))).status,404);
  // Reading follows the sheet: viewers yes, no access → not found (nothing revealed), signed out → 401.
  assert.equal((await fetch(srv.base+f.url,{headers:as(vicC)})).status,200);
  assert.equal(await (await fetch(srv.base+f.url,{headers:as(eveC)})).text(),'spec');
  assert.equal((await fetch(srv.base+f.url,{headers:as(outC)})).status,404);
  assert.equal((await fetch(srv.base+`/api/files/${f.id}/meta`,{headers:as(outC)})).status,404);
  assert.equal((await fetch(srv.base+f.url)).status,401);
  assert.deepEqual((await srv.api('GET',`/api/files?sheetId=${s.id}`,undefined,as(vicC))).body.files.map(x=>x.name),['spec.txt']);
  assert.equal((await srv.api('GET',`/api/files?sheetId=${s.id}`,undefined,as(outC))).status,404);
  assert.deepEqual((await srv.api('GET',`/api/files?ids=${f.id}`,undefined,as(outC))).body.files,[]);
  // Removing and thumbnails need edit rights.
  assert.equal((await srv.api('DELETE',`/api/files/${f.id}`,undefined,as(vicC))).status,403);
  assert.equal((await srv.api('PUT',`/api/files/${f.id}/thumb`,Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),as(vicC))).status,403);
  // A file referenced from another sheet can be read by that sheet's viewers too (rows copied between sheets).
  st=(await srv.api('GET','/api/state',undefined,as(admin))).body;
  {const next=structuredClone(st.state);const copy=structuredClone(next.sheets[0]);copy.id='copy-sheet-1';copy.name='Copy';copy.forms=[];copy.automations=[];copy.columns.forEach((c,i)=>{c.formula='';c.id='copy-col-'+i;});copy.rows=[{...copy.rows[0],id:'copy-row-1',parentId:null,cells:{},attachments:[{id:f.id,fileId:f.id,name:f.name,type:f.mime,size:f.size}]}];next.sheets.push(copy);
   const x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'copy'},as(admin));assert.equal(x.status,200,x.text);}
  assert.equal((await srv.api('POST','/api/shares/sheet/copy-sheet-1',{userId:(await srv.api('GET','/api/auth/me',undefined,as(outC))).body.user.id,role:'viewer'},as(admin))).status,200);
  assert.equal((await fetch(srv.base+f.url,{headers:as(outC)})).status,200);
  // Removing takes it off every row that has it: an editor of only one of the sheets can't.
  assert.equal((await srv.api('DELETE',`/api/files/${f.id}`,undefined,as(eveC))).status,403);
  assert.equal((await srv.api('DELETE',`/api/files/${f.id}`,undefined,as(admin))).status,200);
  assert.ok((await srv.api('GET',`/api/files/${f.id}/meta`,undefined,as(admin))).body.deletedAt);
 }finally{await srv.stop();}
});
