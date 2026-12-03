import {pgEnv} from './pg.mjs';// v0.15 J: Postgres per test server
// v0.15 files: starts server.mjs on a throwaway database and files folder for the file storage tests.
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';

export async function startServer({dir=null,env={}}={},attempt=0){
 dir||=await mkdtemp(path.join(os.tmpdir(),'sheets-files-'));
 try{return await launch(dir,env);}catch(e){if(attempt<4&&/EADDRINUSE/.test(e.message))return startServer({dir,env},attempt+1);throw e;}
}
async function launch(dir,env){
 const port=String(47000+Math.floor(Math.random()*2000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'db.sqlite')),FILES_DIR:path.join(dir,'files'),SHEETS_AUTO_BACKUP:'0',STORAGE:'local',...env},stdio:['ignore','pipe','pipe']});
 let out='',err='';proc.stdout.on('data',b=>out+=b);proc.stderr.on('data',b=>err+=b);
 await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Server startup timed out\n'+out+err)),15000);proc.stdout.on('data',()=>{if(out.includes('sheets is ready')){clearTimeout(t);resolve();}});proc.on('exit',c=>{clearTimeout(t);reject(Error('Server exited '+c+'\n'+out+err));});});
 const base=`http://127.0.0.1:${port}`;
 const api=async(method,route,body,headers={})=>{const raw=body instanceof Uint8Array||typeof body==='string'||body instanceof Blob||body instanceof FormData;const r=await fetch(base+route,{method,headers:{...(body!==undefined&&!raw?{'Content-Type':'application/json'}:{}),...headers},body:body===undefined?undefined:raw?body:JSON.stringify(body)});const text=await r.text();let json=null;try{json=JSON.parse(text);}catch{}return {status:r.status,body:json,text,headers:r.headers};};
 return {dir,port,base,proc,api,log:()=>out+err,
  async stop({keep=false}={}){if(proc.exitCode===null){proc.kill('SIGTERM');await once(proc,'exit');}if(!keep)await rm(dir,{recursive:true,force:true});}};
}
// Uploads bytes through the resumable API in chunks. Returns the stored file record.
export async function upload(srv,{name,bytes,sheetId,rowId=null,columnId=null,chunk=4,headers={}}){
 const s=await srv.api('POST','/api/uploads',{name,size:bytes.length,sheetId,rowId,columnId},headers);if(s.status!==200)return s;
 for(let o=0;o<bytes.length;o+=chunk){const r=await srv.api('PUT',`/api/uploads/${s.body.id}?offset=${o}`,bytes.subarray(o,Math.min(bytes.length,o+chunk)),{'Content-Type':'application/octet-stream',...headers});if(r.status!==200)return r;}
 return srv.api('POST',`/api/uploads/${s.body.id}/complete`,{},headers);
}
