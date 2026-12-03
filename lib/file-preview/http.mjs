// v0.15 viewer: GET /api/files/:id/preview. server.mjs calls handleFilePreview() from one hook line.
//   /api/files/:id/preview              -> JSON {kind, ...}: {html:true, src} | {text} | {rows} | {value} | {stream:true, src}
//   /api/files/:id/preview?format=html  -> the sanitized page for Word/PowerPoint/Excel/Markdown, sent with PREVIEW_CSP
// The store is Part K's lib/file-store.mjs. Until that exists, SHEETS_FILE_STUB_DIR points the viewer at a folder of
// sample files (lib/file-store-stub.mjs) and this module also answers GET /api/files/:id (Range) for those samples.
import {buildPreview,buildHtmlPreview,PREVIEW_CSP,PREVIEW_VERSION} from './index.mjs';

let storePromise=null;
/** Part K's store when it is there; otherwise the sample-folder stub when SHEETS_FILE_STUB_DIR is set; otherwise null. */
export function resolveStore(){
 if(process.env.SHEETS_FILE_STUB_DIR)return storePromise??=import('../file-store-stub.mjs').then(m=>m.createStubStore(process.env.SHEETS_FILE_STUB_DIR));// dev/test samples only
 return storePromise??=import('../file-store.mjs').then(m=>m.default&&typeof m.default.stat==='function'?m.default:m).catch(async e=>{
  if(e?.code!=='ERR_MODULE_NOT_FOUND'||!String(e.message).includes('file-store.mjs'))throw e;
  const dir=process.env.SHEETS_FILE_STUB_DIR;if(!dir)return null;
  const {createStubStore}=await import('../file-store-stub.mjs');return createStubStore(dir);
 });
}
export const setStoreForTests=s=>{storePromise=Promise.resolve(s);};

const ROUTE=/^\/api\/files\/([0-9A-Za-z_-]{1,80})(\/preview)?$/;
const json=(res,status,data,extra={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});res.end(JSON.stringify(data));};
const etagOf=(file,variant)=>`"${(file.sha256||file.size+'-'+file.createdAt).toString().slice(0,40)}-${variant}-v${PREVIEW_VERSION}"`.replace(/[^\x21-\x7e]/g,'');

/**
 * Answers the preview routes (and, for the stub only, the raw file route). Returns true when it handled the request.
 * opts.canView(sheetId) decides access: anyone who can view the file's sheet may preview it.
 */
export async function handleFilePreview(req,res,url,{canView=()=>true,store}={}){
 const m=url.pathname.match(ROUTE);if(!m||req.method!=='GET'&&req.method!=='HEAD')return false;
 store??=await resolveStore();
 if(!store)return m[2]?(json(res,503,{error:'File storage isn’t set up on this server yet.'}),true):false;
 if(!m[2]&&!store.isStub)return false;// Part K serves the bytes
 const file=await store.stat(m[1]);
 if(!file||file.deletedAt||!canView(file.sheetId||null,file))return json(res,404,{error:'File not found'}),true;
 if(!m[2])return serveBytes(req,res,url,store,file),true;
 const html=url.searchParams.get('format')==='html',etag=etagOf(file,html?'html':'json');
 if(req.headers['if-none-match']===etag){res.writeHead(304,{ETag:etag,'Cache-Control':'private, no-cache'});res.end();return true;}
 try{
  if(html){
   const out=await buildHtmlPreview(store,file);if(!out)return json(res,400,{error:'This file has no page preview.'}),true;
   res.writeHead(out.ok?200:422,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':PREVIEW_CSP,'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'private, no-cache',...(out.ok?{ETag:etag}:{})});
   res.end(req.method==='HEAD'?undefined:out.html);return true;
  }
  const out=await buildPreview(store,file);
  return json(res,200,{...out,createdBy:file.createdBy??null,createdAt:file.createdAt??null},{ETag:etag,'Cache-Control':'private, no-cache'}),true;
 }catch(e){
  if(e?.name==='StoredFileMissingError'||e?.code==='ENOENT')return json(res,404,{error:'The file’s contents are missing from storage.'}),true;
  console.error('File preview failed:',e?.message||e);return json(res,500,{error:'The preview could not be made. Download the file instead.'}),true;
 }
}

/** Stub only: the file's bytes with Range support, inline or as a download (Part K owns the real route). */
async function serveBytes(req,res,url,store,file){
 const size=Number(file.size)||0,range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');let start=0,end=size-1,status=200;
 if(range){start=range[1]===''?Math.max(0,size-Number(range[2])):Number(range[1]);end=range[1]===''||range[2]===''?size-1:Math.min(size-1,Number(range[2]));if(start>end||start>=size){res.writeHead(416,{'Content-Range':`bytes */${size}`});return res.end();}status=206;}
 const safeName=String(file.name).replace(/["\\\r\n]/g,'_'),dl=url.searchParams.get('download')==='1';
 const inlineOk=/^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|video\/|audio\/|text\/plain)/.test(file.mime||'');
 res.writeHead(status,{'Content-Type':inlineOk||dl?file.mime||'application/octet-stream':'application/octet-stream','Content-Length':String(end-start+1),'Accept-Ranges':'bytes',...(status===206?{'Content-Range':`bytes ${start}-${end}/${size}`}:{}),'Content-Disposition':`${dl||!inlineOk?'attachment':'inline'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; object-src 'self'",'Cache-Control':'private, max-age=300'});
 if(req.method==='HEAD'||size===0)return res.end();
 const stream=await store.openRead(file.id,{start,end});stream.on('error',()=>res.destroy());stream.pipe(res);
}
