// v0.15 viewer: a STAND-IN for Part K's lib/file-store.mjs, for tests and local development of the viewer only.
// It implements the shared async API (docs/V015-CONTRACT.md) over a plain folder: every file in the folder is a
// stored file whose id is derived from its name. Optional `manifest.json` in the folder sets
// [{name, id?, mime?, createdBy?, createdAt?, sheetId?}]. Previews are cached under `<dir>/.previews/`.
// The server uses it only when lib/file-store.mjs is missing AND SHEETS_FILE_STUB_DIR is set; delete it once
// Part K's module is merged (nothing else imports it).
import {createReadStream,createWriteStream} from 'node:fs';
import {readFile,writeFile,readdir,stat as fsStat,mkdir,rename,rm} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';

export class StoredFileMissingError extends Error{constructor(id){super('Stored file is missing: '+id);this.name='StoredFileMissingError';this.code='ENOENT';this.status=404;}}
const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',md:'text/markdown',csv:'text/csv',tsv:'text/tab-separated-values',json:'application/json',txt:'text/plain',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',zip:'application/zip',dwg:'image/vnd.dwg',rvt:'application/octet-stream',js:'text/javascript',mjs:'text/javascript',py:'text/x-python',html:'text/html',css:'text/css',xml:'application/xml',yaml:'text/yaml',yml:'text/yaml'};
export const mimeFor=name=>MIME[String(name).toLowerCase().split('.').pop()]||'application/octet-stream';
/** A stable UUID-shaped id from the file name, so links to samples survive restarts. */
export const stubId=name=>{const h=createHash('sha1').update('sheets-stub:'+name).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};

export function createStubStore(dir){
 const root=path.resolve(dir),previews=path.join(root,'.previews');let index=null;
 const load=async()=>{
  if(index)return index;
  let manifest=[];try{manifest=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));}catch{}
  const byName=new Map(manifest.map(m=>[m.name,m]));index=new Map();
  for(const name of (await readdir(root)).sort()){
   if(name.startsWith('.')||name==='manifest.json')continue;
   const st=await fsStat(path.join(root,name));if(!st.isFile())continue;
   const m=byName.get(name)||{};const id=m.id||stubId(name);
   index.set(id,{id,name:m.displayName||name,file:name,mime:m.mime||mimeFor(name),size:st.size,sha256:null,createdBy:m.createdBy||'Sample files',createdAt:m.createdAt||st.mtime.toISOString(),sheetId:m.sheetId??null,rowId:m.rowId??null,columnId:m.columnId??null,deletedAt:null});
  }
  return index;
 };
 const entry=async id=>(await load()).get(String(id))||null;
 const previewPath=(id,key)=>path.join(previews,String(id).replace(/[^\w-]/g,''),String(key).replace(/[^\w.-]/g,'')+'.bin');
 return {
  isStub:true,dir:root,
  async stat(id){const e=await entry(id);if(!e)return null;const {file,...meta}=e;return meta;},
  async list({sheetId,rowId,columnId}={}){return [...(await load()).values()].filter(e=>(!sheetId||e.sheetId===sheetId)&&(!rowId||e.rowId===rowId)&&(!columnId||e.columnId===columnId)).map(({file,...m})=>m);},
  async openRead(id,{start,end}={}){const e=await entry(id);if(!e||e.deletedAt)throw new StoredFileMissingError(id);return createReadStream(path.join(root,e.file),{start:start??0,end:end??undefined});},
  async put({name,mime,sheetId=null,rowId=null,columnId=null,by='Local'},readable){
   const safe=path.basename(String(name||'file')).replace(/[^\w .()-]/g,'_')||'file';let file=safe,n=1;
   while((await load()).has(stubId(file))){const ext=path.extname(safe);file=`${path.basename(safe,ext)} (${n++})${ext}`;}
   const tmp=path.join(root,'.tmp-'+randomUUID());const hash=createHash('sha256');let size=0;
   await pipeline(readable,async function*(src){for await(const c of src){hash.update(c);size+=c.length;yield c;}},createWriteStream(tmp));
   await rename(tmp,path.join(root,file));const id=stubId(file),createdAt=new Date().toISOString();
   const meta={id,name:file,file,mime:mime||mimeFor(file),size,sha256:hash.digest('hex'),createdBy:by,createdAt,sheetId,rowId,columnId,deletedAt:null};
   (await load()).set(id,meta);return {id,name:file,mime:meta.mime,size,sha256:meta.sha256,createdAt};
  },
  async remove(id){const e=await entry(id);if(e)e.deletedAt=new Date().toISOString();},
  async restore(id){const e=await entry(id);if(e)e.deletedAt=null;},
  async purge(id){const e=await entry(id);if(!e)return;await rm(path.join(root,e.file),{force:true});await rm(path.dirname(previewPath(id,'x')),{recursive:true,force:true});index.delete(e.id);},
  async thumb(){return null;},async setThumb(){},
  async cachePreview(id,key,buffer){const p=previewPath(id,key);await mkdir(path.dirname(p),{recursive:true});await writeFile(p,buffer);},
  async cachedPreview(id,key){try{return await readFile(previewPath(id,key));}catch{return null;}},
 };
}
