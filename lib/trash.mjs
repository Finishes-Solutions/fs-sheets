// Trash & restore (v0.14 Part F).
//
// Deleting a sheet, a workspace (with its contents) or rows keeps a full copy in the `trash` table for
// SHEETS_TRASH_DAYS (default 30) days. Nothing has to call this when deleting: save()/travelHistory() in
// server.mjs ask plan() what a write removes (before the transaction) and write() it in the same
// transaction as the state, so every delete path is covered (patch, full save, imports, undo/redo). When a
// trashed item comes back by any route (Restore here, or Undo), its trash entry goes in that same write.
//
// Who: system admins see and manage everything; others see items in resources they own or administer
// (owner/admin on the sheet or workspace, now or when it was deleted), and may restore rows/sheets they
// deleted themselves while they can still edit there. Delete forever needs owner/admin.
// Audit: the delete is in the state diff; restores are `trash.restore` (the save's cause), removals `trash.purge`.
import {randomUUID} from 'node:crypto';
import {planTrash,addedIds,restoreItem} from './trash-state.mjs';
import {validateCell} from './columns.mjs';
import {atLeast} from './permissions.mjs';

export const trashDays=(env=process.env)=>{const n=Number(env.SHEETS_TRASH_DAYS);return Number.isFinite(n)&&n>0?n:30;};
const DAY=86_400_000,NOUN={sheet:'sheet',workspace:'workspace',row:'row',file:'file'/* v0.15 files */};
const err=(status,message,extra={})=>Object.assign(Error(message),{status},extra);
const safeJSON=(s,d)=>{try{return JSON.parse(s);}catch{return d;}};

export function initTrashTable(db){
 db.exec(`CREATE TABLE IF NOT EXISTS trash (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, workspace_id TEXT, sheet_id TEXT, payload TEXT NOT NULL, deleted_by TEXT, deleted_at TEXT NOT NULL, item_id TEXT NOT NULL, deleted_by_id TEXT, location TEXT, meta TEXT);
  CREATE INDEX IF NOT EXISTS trash_item ON trash(item_id);
  CREATE INDEX IF NOT EXISTS trash_deleted ON trash(deleted_at);`);
}

// db: the main database. readState() -> {revision,state} (read-only). save(...) is server.mjs save().
// auth: createAuth() result (user(), usersExist(), perms) or null (tests / no accounts).
export function createTrash({db,readState,save,auth=null,audit=()=>{},days=trashDays(),canWrite=()=>true,now=()=>Date.now(),makeId=randomUUID}){
 initTrashTable(db);
 const q={
  insert:db.prepare('INSERT INTO trash(id,kind,name,workspace_id,sheet_id,payload,deleted_by,deleted_at,item_id,deleted_by_id,location,meta) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'),
  any:db.prepare('SELECT 1 FROM trash LIMIT 1'),
  list:db.prepare('SELECT id,kind,name,workspace_id,sheet_id,deleted_by,deleted_at,item_id,deleted_by_id,location,meta FROM trash ORDER BY deleted_at DESC, rowid DESC'),
  one:db.prepare('SELECT * FROM trash WHERE id=?'),
  head:db.prepare('SELECT id,kind,name,workspace_id,sheet_id,deleted_by,deleted_at,item_id,deleted_by_id,location,meta FROM trash WHERE id=?'),
  byItem:db.prepare('SELECT id,kind,name FROM trash WHERE item_id=? ORDER BY deleted_at DESC LIMIT 1'),
  drop:db.prepare('DELETE FROM trash WHERE id=?'),
  expired:db.prepare('SELECT id,kind,name,workspace_id,sheet_id,deleted_by,deleted_at,item_id FROM trash WHERE deleted_at<? ORDER BY deleted_at LIMIT 500'),
 };
 const sharesOf=(type,id)=>{try{return db.prepare('SELECT * FROM shares WHERE resource_type=? AND resource_id=?').all(type,id).map(r=>({...r}));}catch{return [];}};
 const adminsIn=list=>list.filter(s=>(s.principal_type??'user')==='user'&&['admin','owner'].includes(s.role)).map(s=>s.user_id);
 const currentUser=()=>auth?.user?.()||null;
 let hooks={};// v0.15 files: {written(plan), purged(row), restoreLoose(row,payload,who)} from lib/files-http.mjs

 // ---- Writes (called from save() / travelHistory()) ----
 function plan(prev,next,actor='Local'){
  const entries=planTrash(prev,next),added=addedIds(prev,next);
  if(!entries.length&&!added.length)return null;
  const u=currentUser();
  for(const e of entries){
   let shares=[],managers=[];
   if(e.kind==='workspace'){shares=[...sharesOf('workspace',e.itemId),...e.payload.sheets.flatMap(x=>sharesOf('sheet',x.sheet.id))];managers=adminsIn(shares.filter(s=>s.resource_type==='workspace'));}
   else if(e.kind==='sheet'){shares=sharesOf('sheet',e.itemId);managers=adminsIn([...shares,...sharesOf('workspace',e.workspaceId)]);}
   e.payload.shares=shares;e.meta={managers:[...new Set(managers)],count:e.payload.count||null,...(e.kind==='file'?{rowId:e.payload.rowId||null}:{})/* v0.15 files */};e.actor=actor;e.userId=u?.id||null;
  }
  return {entries,added};
 }
 function write(p){
  if(!p)return;
  if(p.added.length&&q.any.get())for(let i=0;i<p.added.length;i+=400){const ids=p.added.slice(i,i+400);db.prepare(`DELETE FROM trash WHERE item_id IN (${ids.map(()=>'?').join(',')})`).run(...ids);}
  const at=new Date(now()).toISOString();
  for(const e of p.entries)q.insert.run(makeId(),e.kind,String(e.name||'Untitled').slice(0,300),e.workspaceId??null,e.sheetId??null,JSON.stringify(e.payload),String(e.actor||'').slice(0,200)||null,at,e.itemId,e.userId,String(e.payload.location||'').slice(0,300),JSON.stringify(e.meta));
  hooks.written?.(p,at);// v0.15 files: mark removed files deleted / restored ones back, in this same transaction
 }

 // ---- Permissions ----
 const unrestricted=u=>!auth||!auth.usersExist()||!!u?.isAdmin;
 function roleOn(u,row,state){
  if(!u||!auth?.perms)return null;
  const res=row.kind==='workspace'?{workspaceId:row.workspace_id}:state.sheets.some(s=>s.id===row.sheet_id)?{sheetId:row.sheet_id}:{workspaceId:row.workspace_id||undefined,sheetId:row.sheet_id};
  try{return auth.perms.effectiveRole(u.id,res);}catch{return null;}
 }
 function rights(u,row,state){
  if(unrestricted(u))return {restore:true,purge:true};
  const role=roleOn(u,row,state),meta=safeJSON(row.meta,{})||{};
  const manage=atLeast(role,'admin')||(Array.isArray(meta.managers)&&meta.managers.includes(u?.id));
  return {restore:manage||(!!row.deleted_by_id&&row.deleted_by_id===u?.id&&atLeast(role,'editor')),purge:manage};
 }

 // ---- Reads ----
 const expiresAt=at=>new Date(Date.parse(at)+days*DAY).toISOString();
 function describe(row,state){
  const ws=id=>state.workspaces.find(w=>w.id===id),meta=safeJSON(row.meta,{})||{};
  let location=row.location||'',blocked=null;
  if(row.kind==='row'){const s=state.sheets.find(x=>x.id===row.sheet_id);if(s)location=[s.name,ws(s.workspaceId)?.name].filter(Boolean).join(' · ');else{const t=q.byItem.get(row.sheet_id);blocked=t?`Restore the sheet “${t.name}” first.`:'The sheet these rows were in no longer exists.';}}
  if(row.kind==='file'){const s=state.sheets.find(x=>x.id===row.sheet_id);if(!s){const t=q.byItem.get(row.sheet_id);blocked=t?`Restore the sheet “${t.name}” first.`:(meta.rowId?'The sheet this file was on no longer exists.':null);}else if(meta.rowId&&!s.rows.some(r=>r.id===meta.rowId)){const t=q.byItem.get(meta.rowId);blocked=t?`Restore the row “${t.name}” first.`:'The row this file was on no longer exists.';}}// v0.15 files
  if(row.kind==='sheet'){const w=ws(row.workspace_id);if(w){const parts=String(row.location||'').split(' › ');location=[w.name,...parts.slice(1)].join(' › ');}else blocked='Its workspace is gone: you’ll choose where to restore it.';}
  return {id:row.id,kind:row.kind,name:row.name,location,workspaceId:row.workspace_id,sheetId:row.sheet_id,itemId:row.item_id,deletedBy:row.deleted_by||'',deletedAt:row.deleted_at,expiresAt:expiresAt(row.deleted_at),count:meta.count||null,blocked};
 }
 function list(u,{q:text='',kind=''}={}){
  const state=readState().state,needle=String(text||'').trim().toLowerCase(),out=[];
  for(const row of q.list.all()){
   if(kind&&row.kind!==kind)continue;
   const r=rights(u,row,state);if(!r.restore)continue;
   const item={...describe(row,state),canRestore:r.restore,canPurge:r.purge};
   if(needle&&![item.name,item.location,item.deletedBy,item.kind].some(v=>String(v||'').toLowerCase().includes(needle)))continue;
   out.push(item);if(out.length>=1000)break;
  }
  return {items:out,days};
 }

 // ---- Restore / delete forever ----
 function cleanRow(sheet,row){
  row.cells||={};for(const c of sheet.columns){try{validateCell(c,row.cells[c.id]);}catch{delete row.cells[c.id];}}
  if(row.formulaOverrides&&typeof row.formulaOverrides==='object'){for(const k of Object.keys(row.formulaOverrides))if(!sheet.columns.some(c=>c.id===k))delete row.formulaOverrides[k];}
  row.comments||=[];row.attachments||=[];
 }
 function restoreShares(list){
  if(!Array.isArray(list)||!list.length)return;let cols;try{cols=new Set(db.prepare('PRAGMA table_info(shares)').all().map(c=>c.name));}catch{return;}
  for(const s of list){const keys=Object.keys(s).filter(k=>cols.has(k));if(!keys.length)continue;try{db.prepare(`INSERT OR IGNORE INTO shares (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>s[k]));}catch{}}
 }
 function restore(id,{workspaceId=null,actor='Local',client=''}={}){
  if(!canWrite())throw err(423,'Changes can’t be saved on this computer right now.');
  const row=q.one.get(String(id||''));if(!row)throw err(404,'That item is no longer in Trash.');
  const u=currentUser(),cur0=readState();if(!rights(u,row,cur0.state).restore)throw err(403,'Only an owner or admin of this item can restore it.');
  const payload=safeJSON(row.payload,null);if(!payload)throw err(500,'This trash item can’t be read.');
  const entry={kind:row.kind,itemId:row.item_id,sheetId:row.sheet_id,payload};
  if(row.kind==='file'&&!payload.rowId){if(!hooks.restoreLoose)throw err(400,'Files can’t be restored here.');hooks.restoreLoose(row,payload,{actor,client});q.drop.run(row.id);const cur=readState();return {revision:cur.revision,state:cur.state,body:cur.body,restored:{kind:'file',id:row.item_id,sheetId:row.sheet_id,workspaceId:row.workspace_id,name:row.name,trashId:row.id}};}// v0.15 files: a file that was on no row
  const label=`Restored ${NOUN[row.kind]||'item'} “${row.name}” from Trash`;
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),next=structuredClone(cur.state);let r;
   try{r=restoreItem(next,entry,{workspaceId:typeof workspaceId==='string'&&workspaceId?workspaceId:null,cleanRow});}
   catch(e){if(e.needsSheet){const t=q.byItem.get(row.sheet_id);if(t)throw err(409,`Restore the sheet “${t.name}” first.`);}throw e;}
   try{
    const result=save(next,cur.revision,label,false,actor,client,false,null,{action:'trash.restore',entityType:row.kind,entityId:row.item_id,sheetId:r.sheetId||null,workspaceId:r.workspaceId||null,always:true,summary:label,details:{trashId:row.id,kind:row.kind,name:row.name,deletedBy:row.deleted_by,deletedAt:row.deleted_at,rows:payload.count?.rows??null}});
    if(row.kind!=='row')restoreShares(payload.shares);
    q.drop.run(row.id);// normally already gone with the save (the item is back in the state)
    return {...result,restored:{...r,name:row.name,trashId:row.id}};
   }catch(e){if(e.status!==409||attempt===3)throw e;}
  }
 }
 function purgeRow(row,{reason,actor,client}){
  const full=hooks.purged?q.one.get(row.id):null;// v0.15 files: what was in it (its stored files are deleted too)
  q.drop.run(row.id);
  if(full)try{hooks.purged(full);}catch(e){console.error('Could not delete files of a trash item: '+e.message);}
  try{audit({action:'trash.purge',entityType:row.kind,entityId:row.item_id,workspaceId:row.workspace_id,sheetId:row.sheet_id,rowId:row.kind==='row'?row.item_id:null,summary:reason==='expired'?`Removed ${NOUN[row.kind]||'item'} “${row.name}” from Trash after ${days} days`:`Deleted ${NOUN[row.kind]||'item'} “${row.name}” forever`,before:row.name,after:null,details:{trashId:row.id,kind:row.kind,name:row.name,...(row.kind==='row'?{row:row.name}:{}),reason,deletedBy:row.deleted_by,deletedAt:row.deleted_at}},reason==='expired'?{userName:'System',client:'trash'}:{userName:actor,client});}
  catch(e){console.error('Could not audit trash purge: '+e.message);}
 }
 function purge(id,{actor='Local',client=''}={}){
  if(!canWrite())throw err(423,'Changes can’t be saved on this computer right now.');
  const row=q.head.get(String(id||''));if(!row)throw err(404,'That item is no longer in Trash.');
  if(!rights(currentUser(),row,readState().state).purge)throw err(403,'Only an owner or admin of this item can delete it forever.');
  purgeRow(row,{reason:'manual',actor,client});return {ok:true};
 }
 function purgeExpired(at=now()){
  if(!canWrite())return 0;const cutoff=new Date(at-days*DAY).toISOString();let n=0;
  for(;;){const rows=q.expired.all(cutoff);if(!rows.length)break;for(const row of rows){purgeRow(row,{reason:'expired'});n++;}if(rows.length<500)break;}
  return n;
 }
 let timers=[];
 function start(){const run=()=>{try{const n=purgeExpired();if(n)console.log(`Trash: removed ${n} item${n===1?'':'s'} older than ${days} days.`);}catch(e){console.error('Trash clean-up failed: '+e.message);}};timers=[setTimeout(run,30_000),setInterval(run,60*60*1000)];for(const t of timers)t.unref?.();return api;}
 function stop(){for(const t of timers){clearTimeout(t);clearInterval(t);}timers=[];}

 // ---- HTTP: GET /api/trash, POST /api/trash/:id/restore {workspaceId?}, POST /api/trash/:id/delete ----
 async function handle(req,res,url,send,{actor='Local',client=''}={}){
  const p=url.pathname;if(p!=='/api/trash'&&!p.startsWith('/api/trash/'))return false;
  try{
   const u=currentUser();if(auth?.usersExist()&&!u)return send(401,{error:'Sign in to continue.',signIn:true}),true;
   if(req.method==='GET'&&p==='/api/trash'){send(200,list(u,Object.fromEntries(url.searchParams)));return true;}
   if(req.method!=='POST')return send(405,{error:'Method not allowed'}),true;
   if(req.headers.origin){let host='';try{host=new URL(req.headers.origin).host;}catch{}if(host!==req.headers.host)return send(403,{error:'Origin rejected'}),true;}
   if(!req.headers['content-type']?.startsWith('application/json'))return send(415,{error:'JSON required'}),true;
   let body='';for await(const c of req){body+=c;if(body.length>65536)return send(413,{error:'Request too large'}),true;}
   const input=safeJSON(body||'{}',{})||{};
   const m=p.match(/^\/api\/trash\/([^/]{1,100})\/(restore|delete)$/);if(!m)return send(404,{error:'Not found'}),true;
   const id=decodeURIComponent(m[1]);
   send(200,m[2]==='restore'?restore(id,{workspaceId:input.workspaceId,actor,client}):purge(id,{actor,client}));return true;
  }catch(e){send(e.status||400,{error:e.message,...(e.needsWorkspace?{needsWorkspace:true}:{})});return true;}
 }
 const api={plan,write,list,restore,purge,purgeExpired,handle,start,stop,days,rights,setHooks:h=>{hooks=h||{};return api;}/* v0.15 files */};
 return api;
}
