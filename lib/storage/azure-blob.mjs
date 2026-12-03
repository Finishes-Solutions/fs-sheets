// v0.15 files: objects in an Azure Blob Storage container (or the Azurite emulator), like AMP's
// src/lib/storage/azureBlob.ts but streaming. Each storage key is the blob name. Signs in with
// AZURE_STORAGE_CONNECTION_STRING (Azurite, or anywhere account keys are allowed) or, with
// AZURE_STORAGE_ACCOUNT_URL, Microsoft Entra ID through DefaultAzureCredential (needs @azure/identity,
// which is loaded only then). Container: AZURE_STORAGE_CONTAINER (default "sheets-files"), created
// private on the first write. @azure/storage-blob is imported lazily so local storage never loads it.
import {StoredFileMissingError} from './errors.mjs';
import {validKey} from './local.mjs';

export const DEFAULT_CONTAINER='sheets-files';
const BLOCK=8*1024*1024,CONCURRENCY=4;

export async function createAzureBlobStorage({env=process.env,container:given=null}={}){
 let container=given;
 if(!container){
  const {BlobServiceClient}=await import('@azure/storage-blob');
  const name=env.AZURE_STORAGE_CONTAINER?.trim()||DEFAULT_CONTAINER,connection=env.AZURE_STORAGE_CONNECTION_STRING?.trim(),url=env.AZURE_STORAGE_ACCOUNT_URL?.trim();
  if(connection)container=BlobServiceClient.fromConnectionString(connection).getContainerClient(name);
  else if(url){let cred;try{const {DefaultAzureCredential}=await import('@azure/identity');cred=new DefaultAzureCredential();}catch{throw Error('AZURE_STORAGE_ACCOUNT_URL needs the @azure/identity package; install it or use AZURE_STORAGE_CONNECTION_STRING.');}container=new BlobServiceClient(url,cred).getContainerClient(name);}
  else throw Error('STORAGE=azure-blob needs AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT_URL.');
 }
 let ready;
 const ensure=()=>ready??=container.createIfNotExists().catch(e=>{ready=undefined;throw e;});
 const blob=key=>container.getBlockBlobClient(validKey(key));
 const notFound=e=>e?.statusCode===404||e?.code==='BlobNotFound';
 return {
  kind:'azure-blob',container,
  async put(key,readable){await ensure();await blob(key).uploadStream(readable,BLOCK,CONCURRENCY);return {};},
  async get(key,{start,end}={}){
   const offset=Number.isFinite(start)?start:0,count=Number.isFinite(end)?end-offset+1:undefined;
   try{const r=await blob(key).download(offset,count);return r.readableStreamBody;}catch(e){if(notFound(e))throw new StoredFileMissingError(key);throw e;}
  },
  async stat(key){try{const p=await blob(key).getProperties();return {size:Number(p.contentLength)};}catch(e){if(notFound(e))return null;throw e;}},
  async delete(key){await blob(key).deleteIfExists();},
 };
}
