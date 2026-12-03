// v0.15 files: where file bytes live. STORAGE picks the provider (like AMP's src/lib/storage):
//  - unset or "local": a folder, FILES_DIR (default: "files" next to the database, /data/files in Docker);
//  - "azure-blob": an Azure Blob Storage container (lib/storage/azure-blob.mjs).
// Every provider: put(key, readable); get(key, {start,end}) -> Readable (throws
// StoredFileMissingError); stat(key) -> {size}|null; delete(key). Callers never see which one they have.
import path from 'node:path';
import {createLocalStorage} from './local.mjs';
import {createAzureBlobStorage} from './azure-blob.mjs';
export {StoredFileMissingError} from './errors.mjs';
export {createLocalStorage,createAzureBlobStorage};

export const defaultFilesDir=({env=process.env,dbPath=null,root=process.cwd()}={})=>env.FILES_DIR?.trim()||(dbPath?path.join(path.dirname(dbPath),'files'):path.join(root,'data','files'));

export async function storageFromEnv({env=process.env,dbPath=null,root=process.cwd()}={}){
 const kind=String(env.STORAGE??'local').trim().toLowerCase();
 if(kind===''||kind==='local')return createLocalStorage({root:defaultFilesDir({env,dbPath,root})});
 if(kind==='azure-blob')return createAzureBlobStorage({env});
 throw Error(`STORAGE="${env.STORAGE}" isn't known: use "local" or "azure-blob".`);
}
