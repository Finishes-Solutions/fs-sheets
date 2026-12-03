// v0.16 Q: a form's logo and cover image for respondents: GET /f/<form id>?brand=logo|cover.
// The path is the form page's own, so the existing gates decide who may load it (public forms: anyone with
// the link; others: people who may open the form). Only the image the form names is served, from v0.15 file
// storage, and only as a raster image (never SVG/HTML), so nothing else in storage can be reached this way.
import {pipeline} from 'node:stream/promises';
import {findForm} from './forms.mjs';
import {brandFile,BRAND_KINDS,BRAND_MIME} from './form-layout.mjs';

// Returns true when it answered. store: lib/file-store.mjs API ({stat, openRead}).
export async function sendFormBrand(req,res,url,{state,store}){
 if(req.method!=='GET'&&req.method!=='HEAD')return false;
 const m=url.pathname.match(/^\/f\/([0-9A-Za-z-]{8,80})$/),kind=url.searchParams.get('brand');
 if(!m||kind==null)return false;
 const notFound=()=>{res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end('Not found');return true;};
 if(!BRAND_KINDS.includes(kind))return notFound();
 const hit=findForm(state(),m[1]),b=hit&&brandFile(hit.form,kind);if(!b)return notFound();
 let f=null;try{f=await store.stat(b.fileId);}catch{}
 if(!f||f.deletedAt||!BRAND_MIME.test(f.mime||''))return notFound();
 const headers={'Content-Type':f.mime,'Content-Length':f.size,'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Cross-Origin-Resource-Policy':'same-origin',ETag:`"${f.sha256}"`};
 if(req.headers['if-none-match']===headers.ETag){res.writeHead(304,headers);res.end();return true;}
 if(req.method==='HEAD'){res.writeHead(200,headers);res.end();return true;}
 let stream;try{stream=await store.openRead(f.id);}catch{return notFound();}
 res.writeHead(200,headers);await pipeline(stream,res).catch(()=>{});return true;
}
