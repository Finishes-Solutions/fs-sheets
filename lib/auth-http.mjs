// v0.13 Part A: the HTTP side of accounts and permissions, kept out of server.mjs.
//
// server.mjs calls, per request: auth.run() (request context), auth.handle() (sessions, /api/auth/*,
// /api/admin/*, /api/shares/*, /api/users and the sign-in gate), and around saves: auth.check() before
// the save pipeline, auth.saved() after commit. Responses go through auth.shape()/auth.diff() so a
// non-admin only ever receives the filtered workspace.
//
// Mode: with no accounts yet the server behaves as before (APIs open on this computer, the office
// access code for others) and the browser shows only the first-run setup screen. Once an account
// exists every API except /api/auth/* and public forms needs a session, the access code is no longer
// used, and loopback is not trusted any more.
import {AsyncLocalStorage} from 'node:async_hooks';
import {askNames} from './toolbar-access.mjs';// TBX-05
import {openUserStore,createShareTable,publicUser,readCookie,sessionCookie,clearSessionCookie,SESSION_COOKIE,upsertPerson,httpError,ROLES} from './users.mjs';
import {createPermissions,buildAccess,filterState,mergeView,applyPatchToView,checkWrite,roleFor,atLeast,rank} from './permissions.mjs';
import {diffState} from './state-patch.mjs';
import {smtpConfig} from './mailer.mjs';// v0.14 notify
import {normalizeNotify} from './notify-prefs.mjs';// v0.14 notify
import {accessList,findResource,resourceRole} from './access-list.mjs';import {createAdminHttp} from './admin-http.mjs';// ADM-01/06/07
import {createViewsHttp} from './views-http.mjs';// UI/UX review 4 (VEW-04): item access check
import {openGroupStore} from './groups.mjs';import {createAccessHttp} from './access-http.mjs';// v0.14 access: groups, access overview, request access

const ADMIN_ONLY=[/^\/api\/notifications(\/|$)/,/^\/api\/imports(\/|$)/,/^\/api\/versions(\/|$)/];
const PUBLIC_ASSETS=new Set(['/form.js','/form.css','/favicon.svg']);
import {FORM_PATH} from './forms.mjs';// v0.16 P: page, rows, uploads and submit of a form

// v0.15 J: async (loads accounts, shares and groups from Postgres into memory first).
export async function createAuth({db,readState,saveState,live=null,findForm=()=>null,secureCookies=process.env.SHEETS_SECURE_COOKIES==='1'}){
 const shares=await createShareTable(db),users=await openUserStore(db,{secureCookies,shares});
 const activeUser=id=>{const u=users.getUser(id);return u&&u.active?publicUser(u):null;};
 const groups=await openGroupStore(db,{getUser:users.getUser,shares});// v0.14 access
 const perms=createPermissions({sharesFor:id=>[...users.sharesFor(id),...groups.sharesFor(id)]/* v0.14 access: group shares count too */,getUser:activeUser,getState:()=>readState().state});
 const als=new AsyncLocalStorage();
 const ctx=()=>als.getStore()||{};
 const currentUser=()=>ctx().user||null;
 // Access for the signed-in non-admin making this request; null means unrestricted (admin, no accounts, system).
 const restricted=()=>{const u=currentUser();if(!u||u.isAdmin)return null;return ctx().access||=perms.accessFor(u);};
 const json=(res,status,data,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(data));return true;};
 const cookieOpts={secure:secureCookies};
 const accessHttp=createAccessHttp({db,users,groups,perms,readState,saveState:(...a)=>saveState(...a),live,json:(...a)=>json(...a),readJSON:r=>readJSON(r),currentUser,asSystem:fn=>als.run({user:null,access:null},fn)});// v0.14 access
 const adminHttp=createAdminHttp({users,groups,readState,currentUser,live,json:(...a)=>json(...a),readJSON:r=>readJSON(r)});// ADM-01/06
 const viewsHttp=createViewsHttp({users,perms,readState,saveState:(...a)=>saveState(...a),json:(...a)=>json(...a),readJSON:r=>readJSON(r),currentUser,asSystem:fn=>als.run({user:null,access:null},fn)});// VEW-04
 const ownCopyIfNeeded=st=>(st.dataTables||[]).some(t=>(t.connections||[]).some(c=>c.auto))?structuredClone(st):st;

 async function readJSON(req){
  if(req.headers.origin){let host='';try{host=new URL(req.headers.origin).host;}catch{}if(host!==req.headers.host)throw httpError(403,'Origin rejected');}
  if(!req.headers['content-type']?.startsWith('application/json'))throw httpError(415,'JSON required');
  let body='';for await(const c of req){body+=c;if(body.length>1024*1024)throw httpError(413,'Request too large');}
  try{const v=JSON.parse(body||'{}');return v&&typeof v==='object'?v:{};}catch{throw httpError(400,'Invalid JSON');}
 }
 // Keeps state.people in step with an account (same id, name, email; notification settings kept).
 async function syncPerson(user,by){
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),people=upsertPerson(cur.state.people,user);
   if(JSON.stringify(people)===JSON.stringify(cur.state.people||[]))return;
   const next=structuredClone(cur.state);next.people=people;
   try{await saveState(next,cur.revision,'Updated person '+user.name,false,by?.name||user.name,'');return;}catch(e){if(e.status!==409||attempt===3)throw e;}
  }
 }
 // v0.14 notify: mirrors an account's notification settings into its People entry (person.notify).
 async function syncNotify(user,prefs,by){
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),list=upsertPerson(cur.state.people,user),i=list.findIndex(p=>p.id===user.id);
   if(i>=0&&JSON.stringify(list[i].notify)===JSON.stringify(prefs)&&list.length===(cur.state.people||[]).length)return;
   list[i]={...list[i],notify:prefs};const next=structuredClone(cur.state);next.people=list;
   try{await saveState(next,cur.revision,'Updated notification settings for '+user.name,false,by?.name||user.name,'');return;}catch(e){if(e.status!==409||attempt===3)throw e;}
  }
 }
 const personOf=id=>(readState().state.people||[]).find(p=>p.id===id);
 const defaultDigestHour=()=>{const h=Number(process.env.SHEETS_DIGEST_HOUR??7);return Number.isInteger(h)&&h>=0&&h<=23?h:7;};
 const resourceOf=(state,type,id)=>type==='workspace'?state.workspaces.find(w=>w.id===id):type==='sheet'?state.sheets.find(s=>s.id===id):null;
 const reloadUser=userId=>{try{live?.notifyKey(userId,'change',{revision:readState().revision,reload:true});}catch{}};

 async function authRoutes(req,res,url,token){
  const p=url.pathname,m=req.method,ip=req.socket.remoteAddress||'',me=currentUser();
  if(p==='/api/auth/me'&&m==='GET'){
   const out={user:me,needsSetup:!users.usersExist()};
   if(me&&!me.isAdmin){const a=restricted();out.access={workspaces:Object.fromEntries(a.ws),sheets:Object.fromEntries(a.sh)};}
   return json(res,200,out);
  }
  if(p==='/api/auth/notifications'){// v0.14 notify: your own email notification settings
   if(!me)throw httpError(401,'Sign in first.');
   const info=prefs=>({prefs,email:me.email,emailEnabled:!!smtpConfig(),defaultDigestHour:defaultDigestHour()});
   if(m==='GET')return json(res,200,info(users.getNotify(me.id,personOf(me.id)?.notify)));
   if(m!=='POST')return json(res,405,{error:'Method not allowed'});
   const body=await readJSON(req),prefs=await users.setNotify(me.id,body.prefs&&typeof body.prefs==='object'?body.prefs:body,{by:me,fallback:personOf(me.id)?.notify});
   await syncNotify(users.get(me.id),prefs,me);return json(res,200,info(prefs));
  }
  if(m!=='POST')return json(res,405,{error:'Method not allowed'});
  const input=await readJSON(req);
  if(p==='/api/auth/setup'){
   const user=await users.setup({name:input.name,email:input.email,password:input.password,people:readState().state.people});
   await syncPerson(user,user);
   const t=await users.createSession(user.id,{ip,userAgent:req.headers['user-agent']});
   return json(res,200,{user},{'Set-Cookie':sessionCookie(t,cookieOpts)});
  }
  if(p==='/api/auth/login'){
   try{const {user,token:t}=await users.login({email:input.email,password:input.password,ip,userAgent:req.headers['user-agent']});return json(res,200,{user},{'Set-Cookie':sessionCookie(t,cookieOpts)});}
   catch(e){if(e.status===429)return json(res,429,{error:e.message},{'Retry-After':String(e.retryAfter||900)});throw e;}
  }
  if(p==='/api/auth/logout'){await users.logout(token,{ip});if(me)live?.dropKey(me.id);/* v0.14 notify: other tabs reconnect if still signed in */return json(res,200,{ok:true},{'Set-Cookie':clearSessionCookie(cookieOpts)});}
  if(p==='/api/auth/password'){if(!me)throw httpError(401,'Sign in first.');await users.changePassword(me.id,input.current,input.next,{keepToken:token});live?.dropKey(me.id);/* v0.14 notify: signed-out devices stop getting live changes */return json(res,200,{ok:true});}
  return json(res,404,{error:'Not found'});
 }

 async function adminRoutes(req,res,url){
  const me=currentUser();if(!users.usersExist())throw httpError(401,'Create the first account first.');if(!me)throw httpError(401,'Sign in to continue.');
  const p=url.pathname,m=req.method;
  if(p==='/api/users'&&m==='GET')return json(res,200,{users:users.directory()});// everyone signed in: for share pickers
  if(p.startsWith('/api/shares/'))return shareRoutes(req,res,url,me);
  if(!me.isAdmin)throw httpError(403,'Only an admin can do that.');
  if(p==='/api/admin/users'&&m==='GET')return json(res,200,{users:users.list(),defaultDigestHour:defaultDigestHour()/* v0.14 notify */});
  if(p==='/api/admin/users'&&m==='POST'){const input=await readJSON(req);const user=await users.create(input,{by:me,people:readState().state.people});await syncPerson(user,me);return json(res,200,{user});}
  const um=p.match(/^\/api\/admin\/users\/([^/]+)$/);
  if(um&&m==='POST'){const input=await readJSON(req),id=decodeURIComponent(um[1]);const {user,changed}=await users.update(id,{name:input.name,email:input.email,isAdmin:input.isAdmin,active:input.active,password:input.password},{by:me,keepToken:readCookie(req.headers.cookie,SESSION_COOKIE)});
   if(changed.includes('name')||changed.includes('email'))await syncPerson(user,me);
   if((changed.includes('active')&&!user.active)||changed.includes('password'))live?.dropKey(user.id);/* v0.14 notify: a reset signs them out everywhere, live streams included */else if(changed.includes('isAdmin'))reloadUser(user.id);
   return json(res,200,{user});}
  if(p==='/api/admin/shares'&&m==='GET'){const q=url.searchParams;return json(res,200,{shares:users.listShares({userId:q.get('userId')||undefined,resourceType:q.get('resourceType')||undefined,resourceId:q.get('resourceId')||undefined})});}
  return json(res,404,{error:'Not found'});
 }

 // Sharing: system admins, or owner/admin on the resource. Nobody can grant more than they have,
 // only owners (and system admins) can grant or change 'owner', and you can't change your own share.
 async function shareRoutes(req,res,url,me){
  const sm=url.pathname.match(/^\/api\/shares\/(workspace|sheet|folder|report|dashboard|form)\/([^/]+)$/);if(!sm)return json(res,404,{error:'Not found'});// ADM-07: + folder, report, dashboard, form
  const type=sm[1],id=decodeURIComponent(sm[2]),state=readState().state,resource=findResource(state,type,id);
  const access=perms.accessFor(me),myRole=resourceRole(access,state,resource);
  if(!resource||!myRole)return json(res,404,{error:'Not found'});
  const canManage=me.isAdmin||atLeast(myRole,'admin');
  const list=()=>users.listShares({resourceType:type,resourceId:id}).map(s=>{const u=users.getUser(s.userId);return {...s,userName:u?.name||null,userEmail:u?.email||null,active:!!u?.active,createdByName:users.getUser(s.createdBy)?.name||null};});
  // ADM-01: everyone who can open it (own, folder, workspace and group shares), read-only for people who can't manage it.
  const everyone=()=>{const x=accessList({state,type,id,users:users.list(),userShares:users.listShares(),groupShares:groups.listShares(),members:new Map(groups.list().map(g=>[g.id,g.memberIds]))});return x?{people:x.people,groups:x.groups,admins:x.admins,total:x.total,scopes:x.scopes,resource:{type,id,name:resource.name,workspaceId:resource.workspaceId||null}}:{};};
  if(req.method==='GET')return json(res,200,{shares:canManage?list():[],myRole,canManage,...everyone(),...(canManage?{}:{askNames:askNames({users,state,type,id})})/* TBX-05: who a viewer can ask */,...await accessHttp.shareExtras(type,id,canManage)/* v0.14 access: group shares, pending requests */});
  if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
  const input=await readJSON(req);if(!canManage)throw httpError(403,'Only an owner or admin can share this.');
  if(input.groupId){const share=await accessHttp.shareGroup({me,type,id,input,myRole});return json(res,200,{share,shares:list(),myRole,canManage,...await accessHttp.shareExtras(type,id,canManage)});}// (callers reload GET for the full list)// v0.14 access: share with a group
  const role=input.role===undefined||input.role===null||input.role===''?null:String(input.role);
  if(role!==null&&!ROLES.includes(role))throw httpError(400,'Choose a role: viewer, commenter, editor, admin or owner.');
  if(!me.isAdmin){
   if(input.userId===me.id)throw httpError(403,'You can’t change your own access. Ask another owner or an admin.');
   const existing=users.getShare(input.userId,type,id);
   if((role==='owner'||existing?.role==='owner')&&myRole!=='owner')throw httpError(403,'Only an owner can add or change owners.');
   if(role&&rank(role)>rank(myRole))throw httpError(403,'You can’t give more access than you have.');
  }
  const target=activeUser(input.userId);if(!target&&role!==null)throw httpError(404,'User not found or deactivated.');
  const share=await users.setShare({userId:input.userId,resourceType:type,resourceId:id,role,by:me});
  reloadUser(input.userId);
  return json(res,200,{share,shares:list(),myRole,canManage});
 }

 // v0.14 notify: called from check(), i.e. in save() and undo/redo before anything is written. Accounts with stored settings keep them in state.people
 // (older clients or the People dialog can't overwrite them; undo and restores re-apply them).
 function keepNotify(state){
  if(!Array.isArray(state?.people)||!state.people.length)return;const stored=new Map(users.withStoredNotify().map(x=>[x.id,x.notify]));if(!stored.size)return;
  let copy=null;state.people.forEach((p,i)=>{const want=stored.get(p?.id);if(want&&JSON.stringify(normalizeNotify(p.notify))!==JSON.stringify(want))/* same meaning is left alone */{copy||=state.people.slice();copy[i]={...p,notify:want};}});
  if(copy)state.people=copy;
 }
 return {
  users,perms,groups,cleanup:(prev,next)=>accessHttp.cleanup(prev,next),// v0.14 access
  usersExist:()=>users.usersExist(),
  user:currentUser,
  run:fn=>als.run({user:null},fn),
  // Returns true when the request was fully answered here.
  async handle(req,res,url){
   const store=ctx(),exist=users.usersExist(),token=readCookie(req.headers.cookie,SESSION_COOKIE);
   const sess=exist&&token?await users.session(token):null;
   if(sess?.refreshed)res.setHeader('Set-Cookie',sessionCookie(token,cookieOpts));
   req.user=sess?.user||null;store.user=req.user;store.access=null;
   const p=url.pathname;
   try{
    if(p.startsWith('/api/auth/'))return await authRoutes(req,res,url,token);
    if(await adminHttp.handle(req,res,url))return true;// ADM-01/06: person access, unlock, sign out everywhere
    if(await viewsHttp.handle(req,res,url))return true;// VEW-04: /api/items/check, /api/items/request-access
    if(await accessHttp.handle(req,res,url))return true;// v0.14 access: /api/groups, /api/admin/groups|access, /api/access/me, /api/access-requests
    if(p.startsWith('/api/admin/')||p.startsWith('/api/shares/')||p==='/api/users')return await adminRoutes(req,res,url);
   }catch(e){return json(res,e.status||400,{error:e.message});}
   if(!exist)return false;
   const fid=p.match(FORM_PATH)?.[1],hit=fid?findForm(fid):null;
   if(req.user){
    if(!req.user.isAdmin){
     if(ADMIN_ONLY.some(r=>r.test(p)))return json(res,403,{error:'Only an admin can do that.'});
     if(hit&&!hit.form.public&&!perms.canView(req.user,{sheetId:hit.sheet.id})&&!perms.accessFor(req.user)?.items?.get('form:'+hit.form.id)/* ADM-07: a form shared on its own */)return p.startsWith('/api/')?json(res,403,{error:'You don’t have access to this form.'}):(res.writeHead(403,{'Content-Type':'text/html; charset=utf-8'}),res.end('<!doctype html><title>No access</title><p style="font-family:sans-serif;padding:40px">You don’t have access to this form.</p>'),true);
    }
    return false;
   }
   // Signed out: public forms, the app shell and its code (no data) load; data APIs need a session.
   if(hit?.form.public||PUBLIC_ASSETS.has(p))return false;
   if(fid){res.writeHead(303,{Location:'/home?return='+encodeURIComponent(p),'Cache-Control':'no-store'});res.end();return true;}
   if(p.startsWith('/api/'))return json(res,401,{error:'Sign in to continue.',signIn:true});
   return false;
  },
  keepNotify,
  // ---- Writes ----
  limited:()=>!!restricted(),
  // A non-admin's patch is applied to their filtered view, then the hidden parts are merged back.
  // Hidden sheets are shared with the read-only cached state, except when automatic DataTable
  // connections exist (the save pipeline may then write into any sheet): then a private copy is used.
  applyPatch(full,patch){const a=restricted();if(!a)return null;const base=ownCopyIfNeeded(full);return mergeView(base,applyPatchToView(filterState(base,a),patch,base),a);},
  mergeFull(state){const a=restricted();return a?mergeView(ownCopyIfNeeded(readState().state),state,a):state;},
  // In save()/undo before the pipeline: 403 unless every change is allowed. Form submissions are public.
  check(prev,next,client){keepNotify(next);/* v0.14 notify: runs for every save and undo/redo */const a=restricted();if(!a||client==='form')return;checkWrite(prev,next,a);},
  approvalContext(){const u=currentUser(),a=restricted();return {user:u?{name:u.name||'',email:u.email||'',isAdmin:!!u.isAdmin}:null,roleOn:s=>a?roleFor(a,readState().state,{workspaceId:s.workspaceId,sheetId:s.id}):'owner'};},// v0.14 columns-data: who may decide approval cells
  // After a successful save: whoever creates a workspace becomes its owner.
  async saved(prev,next){await accessHttp.cleanup(prev,next);/* v0.14 access: drop shares and pending requests of deleted items */const u=currentUser();if(!u)return;const had=new Set(prev.workspaces.map(w=>w.id));for(const w of next.workspaces)if(!had.has(w.id)){try{await users.setShare({userId:u.id,resourceType:'workspace',resourceId:w.id,role:'owner',by:u});ctx().access=null;}catch(e){console.error('Could not record workspace owner: '+e.message);}}},
  // ---- Reads ----
  view(cur){const a=restricted();return a?{revision:cur.revision,state:filterState(cur.state,a)}:cur;},
  shape(data){const a=restricted();if(!a||!data||typeof data!=='object'||!data.state||typeof data.state!=='object')return data;const {body,previous,state,...rest}=data;return {...rest,state:filterState(state,a)};},
  diff(prev,next){const a=restricted();return a?diffState(filterState(prev,a),filterState(next,a)):diffState(prev,next);},
  liveOptions(){const u=currentUser();if(!u)return {};const id=u.id;const fresh=()=>perms.accessFor(id);
   return {key:id,view:st=>{const a=fresh();return a?filterState(st,a):null;},canSee:sheetId=>{const a=fresh();return !!a&&!!roleFor(a,readState().state,{sheetId});}};},
  buildAccess,
 };
}
