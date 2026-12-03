// v0.15 viewer: server-side previews for the in-app file viewer (public/file-viewer.mjs).
// Word/PowerPoint/Excel/Markdown become a standalone sanitized HTML page (served with PREVIEW_CSP into a sandboxed
// frame); text, code, CSV and JSON become JSON for the browser to draw; everything else streams from /api/files/:id.
// Reads files only through the lib/file-store.mjs API (stat, openRead, cachePreview, cachedPreview).
import {fileKind,codeLanguage,htmlKinds} from '../file-kind.mjs';
import {docxToHtml} from './docx.mjs';
import {pptxToHtml} from './pptx.mjs';
import {xlsxToHtml} from './xlsx.mjs';
import {markdownToHtml} from './markdown.mjs';
import {errorPage} from './html.mjs';
import {csvPreview,textPreview,jsonPreview,MAX_TEXT_BYTES,MAX_JSON_BYTES} from './data.mjs';

/** Sent with every converted page: no script, no requests, a unique origin, and only the app may frame it. */
export const PREVIEW_CSP="default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-popups allow-popups-to-escape-sandbox";
/** Bump when a converter's output changes, so cached previews are rebuilt. */
export const PREVIEW_VERSION='1';
export const MAX_OFFICE_BYTES=64*1024*1024;
const CONVERTERS={docx:docxToHtml,pptx:pptxToHtml,xlsx:xlsxToHtml,markdown:markdownToHtml};

/** The file as a standalone HTML page; a file we can't read gets a page that says so (ok:false). */
export async function renderPreview(kind,data,title){
 try{return {html:await CONVERTERS[kind](data,title),ok:true};}
 catch(e){console.warn(`Preview of "${title}" failed:`,e?.message||e);return {html:errorPage(title),ok:false};}
}
/** The JSON preview for text-like kinds. */
export function dataPreview(kind,data,name){
 if(kind==='csv')return csvPreview(data,name);
 if(kind==='json')return jsonPreview(data);
 return textPreview(data,{kind,language:kind==='code'?codeLanguage(name):null});
}

async function readAll(store,id,limit){
 const chunks=[];let size=0;const stream=await store.openRead(id,limit?{start:0,end:limit-1}:{});
 for await(const c of stream){chunks.push(c);size+=c.length;if(limit&&size>=limit){stream.destroy?.();break;}}
 const buf=Buffer.concat(chunks);return limit?buf.subarray(0,limit):buf;
}
const inflight=new Map();
const once=(key,fn)=>{if(inflight.has(key))return inflight.get(key);const p=Promise.resolve().then(fn).finally(()=>inflight.delete(key));inflight.set(key,p);return p;};

/**
 * What the viewer needs for a file: {kind, ...}. HTML kinds return {kind, html:true, src}; data kinds return the
 * parsed content; streamable kinds return {kind, stream:true, src}. Results are cached through the store.
 */
export async function buildPreview(store,file){
 const kind=fileKind(file),id=file.id,src='/api/files/'+encodeURIComponent(id);
 const base={id,name:file.name,mime:file.mime,size:file.size};
 if(htmlKinds.has(kind)){
  if(kind!=='markdown'&&file.size>MAX_OFFICE_BYTES)return {...base,kind:'file',reason:'too-large'};
  return {...base,kind,html:true,src:src+'/preview?format=html'};
 }
 if(!['text','code','csv','json'].includes(kind))return {...base,kind,stream:true,src};
 const key=`data-v${PREVIEW_VERSION}`;
 const hit=await store.cachedPreview(id,key);if(hit)return {...base,...JSON.parse(hit.toString('utf8'))};
 return once(id+key,async()=>{
  const bigJson=kind==='json'&&file.size>MAX_JSON_BYTES;
  const data=await readAll(store,id,kind==='json'&&!bigJson?0:MAX_TEXT_BYTES+1);
  const out=bigJson?{...textPreview(data,{kind:'text',language:'JSON'}),truncated:true,note:'This JSON file is too large to show as a tree.'}:dataPreview(kind,data,file.name);
  await store.cachePreview(id,key,Buffer.from(JSON.stringify(out)));
  return {...base,...out};
 });
}
/** The sanitized HTML page for an Office or Markdown file, from the cache when it is there. */
export async function buildHtmlPreview(store,file){
 const kind=fileKind(file);if(!htmlKinds.has(kind))return null;
 if(kind!=='markdown'&&file.size>MAX_OFFICE_BYTES)return {html:errorPage(file.name),ok:false};
 const key=`html-v${PREVIEW_VERSION}`;
 const hit=await store.cachedPreview(file.id,key);if(hit)return {html:hit.toString('utf8'),ok:true,cached:true};
 return once(file.id+key,async()=>{
  const data=await readAll(store,file.id,kind==='markdown'?MAX_TEXT_BYTES:0);
  const out=await renderPreview(kind,data,file.name);
  if(out.ok)await store.cachePreview(file.id,key,Buffer.from(out.html));
  return out;
 });
}
