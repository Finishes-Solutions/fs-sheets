// v0.15 files: objects in a folder (FILES_DIR). Keys are forward-slash paths inside it ("files/ab/<id>").
// put() streams to a temporary file next to the target and renames it into place, so a half-written
// object is never visible; get() streams with an optional byte range. Nothing is held in memory.
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,rename,rm,stat,open} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {StoredFileMissingError} from './errors.mjs';

export const validKey=key=>{const parts=String(key||'').split('/');if(!key||key.startsWith('/')||key.includes('\\')||parts.some(p=>!p||p==='.'||p==='..'))throw Error('Invalid storage key.');return key;};

export function createLocalStorage({root}){
 const base=path.resolve(root);
 const resolve=key=>{const full=path.resolve(base,validKey(key));if(!full.startsWith(base+path.sep))throw Error('Invalid storage key.');return full;};
 const missing=(e,key)=>{if(e?.code==='ENOENT')throw new StoredFileMissingError(key);throw e;};
 return {
  kind:'local',root:base,
  // Streams `readable` into the object `key`.
  async put(key,readable){
   const full=resolve(key),tmp=full+'.'+randomUUID()+'.tmp';await mkdir(path.dirname(full),{recursive:true});
   try{await pipeline(readable,createWriteStream(tmp,{flags:'wx'}));await rename(tmp,full);}catch(e){await rm(tmp,{force:true});throw e;}
   return {};
  },
  // Moves a finished local file (an upload's staging file) into place without copying, when on the same disk.
  async adopt(key,file){
   const full=resolve(key);await mkdir(path.dirname(full),{recursive:true});
   try{await rename(file,full);}catch(e){if(e.code!=='EXDEV')throw e;await pipeline(createReadStream(file),createWriteStream(full));await rm(file,{force:true});}
   return {size:(await stat(full)).size};
  },
  // A readable stream of the object, or of bytes start..end (inclusive) of it.
  async get(key,{start,end}={}){
   const full=resolve(key);
   // Open first so a missing object is an error here, not later on the stream.
   const fh=await open(full,'r').catch(e=>missing(e,key));
   return fh.createReadStream({start:Number.isFinite(start)?start:undefined,end:Number.isFinite(end)?end:undefined,autoClose:true});
  },
  async stat(key){try{const s=await stat(resolve(key));return {size:s.size};}catch(e){if(e.code==='ENOENT')return null;throw e;}},
  async delete(key){await rm(resolve(key),{force:true});},
 };
}
