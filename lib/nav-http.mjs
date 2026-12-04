// Review 4 nav: small HTTP pieces for the shell.
// - NAV-08: an unknown page path gets the app shell with status 404 (the app shows "We can't find that page");
//   no error body ever carries a file-system path.
// - ADM-03 / NAV-04: GET /api/workspaces/:id/managers names the people who can change a workspace or grant
//   access to it (its owners and admins; if it has none, the system admins). Anyone who can see the workspace may ask.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {atLeast,filterState} from './permissions.mjs';
import {expandId} from './routes.mjs';

const FS_CODES=new Set(['ENOENT','EISDIR','ENOTDIR','EACCES','EPERM','ENAMETOOLONG']);
const SHELL_HEADERS={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"};

// A path a person would type or paste (no file extension), as opposed to a missing script or image.
export function navWantsShell(req){
 if(req.method!=='GET'&&req.method!=='HEAD')return false;
 let p='';try{p=new URL(req.url,'http://localhost').pathname;}catch{return false;}
 if(p.startsWith('/api/')||p.startsWith('/f/'))return false;
 return !path.extname(p)||String(req.headers?.accept||'').includes('text/html');
}
// Error text that is safe to send: file-system errors never echo their path.
export function navSafeError(e){
 if(FS_CODES.has(e?.code))return e.code==='ENOENT'||e.code==='EISDIR'||e.code==='ENOTDIR'||e.code==='ENAMETOOLONG'?'Not found':'Not allowed';
 const m=String(e?.message||'Something went wrong.');
 return /(^|[\s'"(])\/(Users|home|var|private|tmp|app|opt|srv)\//.test(m)?'Something went wrong.':m;
}
// Called from server.mjs's catch: answers a missing page with the shell (404). Returns true when it answered.
export async function navNotFound(req,res,e,root){
 if(!FS_CODES.has(e?.code)||e.code==='EACCES'||e.code==='EPERM'||res.headersSent||!navWantsShell(req))return false;
 const body=await readFile(path.join(root,'public','index.html'));
 res.writeHead(404,SHELL_HEADERS);res.end(req.method==='HEAD'?undefined:body);return true;
}

// The shell's status for an app path: 404 for a link to a sheet that doesn't exist (deleted or mistyped).
// A sheet that exists but isn't shared with you is 200: the app asks you to request access.
export function navShellStatus(pathname,state){
 const m=String(pathname||'').match(/^\/sheets\/([^/]+)/);if(!m)return 200;
 let seg=m[1];try{seg=decodeURIComponent(seg);}catch{}
 const id=expandId(seg);return (state?.sheets||[]).some(s=>s.id===seg||s.id===id)?200:404;
}

// GET /api/workspaces/:id/managers -> {workspace, managers:[{name}], admins:boolean}
export async function handleNavRequest(req,res,url,send,{auth,readState}){
 const m=url.pathname.match(/^\/api\/workspaces\/([^/]+)\/managers$/);if(!m||req.method!=='GET')return false;
 const id=decodeURIComponent(m[1]),st=readState().state,me=auth?.user?.()||null;
 if(auth?.usersExist?.()&&!me){send(401,{error:'Sign in to continue.'});return true;}
 const ws=(st.workspaces||[]).find(w=>w.id===id);
 const seen=me&&!me.isAdmin?filterState(st,auth.perms.accessFor(me)):st;
 if(!ws||!(seen.workspaces||[]).some(w=>w.id===id)){send(404,{error:'Not found'});return true;}
 if(!auth?.users){send(200,{workspace:ws.name,managers:[],admins:false});return true;}
 const people=auth.users.list().filter(u=>u.active);
 let managers=people.filter(u=>!u.isAdmin&&atLeast(auth.perms.effectiveRole(u.id,{workspaceId:id}),'admin')),admins=false;
 if(!managers.length){managers=people.filter(u=>u.isAdmin);admins=true;}
 send(200,{workspace:ws.name,managers:managers.map(u=>({name:u.name})).sort((a,b)=>a.name.localeCompare(b.name)),admins});return true;
}
