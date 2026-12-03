// Audit log (v0.13 Part B): append-only, kept forever, cell-level.
//
// One table in the main database. There are no UPDATE or DELETE code paths, and triggers make the
// database refuse them too. Every successful state write is diffed (lib/audit-diff.mjs) and written
// in the same transaction as the state (see save()/travelHistory() in server.mjs). Other parts log
// their own events with log()/logMany() (auth.login, user.create, share.set, ...).
import {AsyncLocalStorage} from 'node:async_hooks';
import {auditDiff,clip,sanitize,stripBlob,CLIP} from './audit-diff.mjs';

export const COLUMNS=['id','at','user_id','user_name','action','entity_type','entity_id','workspace_id','sheet_id','row_id','column_id','summary','before','after','details','client','ip'];
const DETAILS_MAX=100_000;
let db=null,insert=null,fts=false,ftsUpTo=0,ftsFill=null,ftsMax=null,ftsMark=null,ftsTimer=null;

// Request context (ip, userId) for writes that happen deep inside save(). Set once per request.
export const auditContext=new AsyncLocalStorage();
export const currentContext=()=>auditContext.getStore()||null;

export function initAudit(database){
 db=database;
 db.exec(`CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT NOT NULL, entity_type TEXT, entity_id TEXT, workspace_id TEXT, sheet_id TEXT, row_id TEXT, column_id TEXT, summary TEXT, before TEXT, after TEXT, details TEXT, client TEXT, ip TEXT);
  CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at);
  CREATE INDEX IF NOT EXISTS audit_sheet ON audit_log(sheet_id,id);
  CREATE INDEX IF NOT EXISTS audit_user ON audit_log(user_id);
  CREATE INDEX IF NOT EXISTS audit_user_name ON audit_log(user_name);
  CREATE INDEX IF NOT EXISTS audit_action ON audit_log(action);
  CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity_type);
  CREATE INDEX IF NOT EXISTS audit_row ON audit_log(row_id) WHERE row_id IS NOT NULL;
  CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'audit_log is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT,'audit_log is append-only'); END;`);
 // Free-text search: FTS5 trigram index (substring matches, any language) when SQLite has it.
 // The index is derived data, so it is filled right after each commit (and caught up before every
 // search) instead of inside the save transaction: trigram indexing costs ~0.15 ms per entry, which
 // would otherwise add ~150 ms to a 1,000-cell paste. audit_meta keeps the indexed-up-to watermark.
 try{db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS audit_fts USING fts5(summary, before, after, user_name, content='audit_log', content_rowid='id', tokenize='trigram');
  CREATE TABLE IF NOT EXISTS audit_meta (key TEXT PRIMARY KEY, value TEXT);
  DROP TRIGGER IF EXISTS audit_fts_insert;`);fts=true;
  ftsUpTo=Number(db.prepare("SELECT value FROM audit_meta WHERE key='fts_upto'").get()?.value||0);
  ftsFill=db.prepare('INSERT INTO audit_fts(rowid,summary,before,after,user_name) SELECT id,summary,before,after,user_name FROM audit_log WHERE id>? ORDER BY id LIMIT ?');
  ftsMax=db.prepare('SELECT max(id) m FROM (SELECT id FROM audit_log WHERE id>? ORDER BY id LIMIT ?)');
  ftsMark=db.prepare("INSERT INTO audit_meta(key,value) VALUES ('fts_upto',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  scheduleIndex();}
 catch(e){fts=false;console.warn('Audit search: FTS5 not available, using LIKE ('+e.message+')');}
 insert=db.prepare('INSERT INTO audit_log(at,user_id,user_name,action,entity_type,entity_id,workspace_id,sheet_id,row_id,column_id,summary,before,after,details,client,ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
 return {fts};
}
export const hasFTS=()=>fts;
// Indexes up to `limit` not-yet-indexed entries. Never runs inside someone else's transaction.
export function indexPending(limit=2000){
 let done=0;
 try{if(!fts||!db.isOpen||db.isTransaction)return 0;while(done<limit){const n=Math.min(2000,limit-done);const top=ftsMax.get(ftsUpTo,n).m;if(!top)break;db.exec('BEGIN IMMEDIATE');try{ftsFill.run(ftsUpTo,n);ftsMark.run(String(top));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}done+=top-ftsUpTo>n?n:top-ftsUpTo;ftsUpTo=top;}}
 catch(e){console.error('Audit search index update failed (search falls back to the next catch-up): '+e.message);}
 return done;
}
function scheduleIndex(){if(!fts||ftsTimer)return;ftsTimer=setImmediate(()=>{ftsTimer=null;if(indexPending(2000)>=2000)scheduleIndex();});ftsTimer.unref?.();}

const str=v=>v===undefined||v===null?null:String(v);
const value=v=>v===undefined||v===null?null:clip(typeof v==='string'?stripBlob(v):JSON.stringify(sanitize(v)),CLIP);
function detailsJSON(d){if(d===undefined||d===null)return null;let s=typeof d==='string'?d:JSON.stringify(sanitize(d));if(s.length>DETAILS_MAX)s=JSON.stringify({truncated:true,bytes:s.length,preview:s.slice(0,2000)});return s;}

// Writes one entry. `who` = {userId,userName,client,ip}; fields on the entry win.
export function log(entry,who=null){logMany([entry],who);}
export function logMany(entries,who=null){
 if(!insert)throw Error('Audit log is not initialised');
 if(!entries?.length)return 0;
 const ctx=currentContext(),at=new Date().toISOString();
 for(const e of entries){
  if(!e||typeof e.action!=='string'||!e.action)throw Error('Audit entry needs an action');
  insert.run(str(e.at)||at,str(e.userId??who?.userId??ctx?.userId),clip(str(e.userName??who?.userName??ctx?.userName),200),e.action.slice(0,80),str(e.entityType),str(e.entityId),str(e.workspaceId),str(e.sheetId),str(e.rowId),str(e.columnId),clip(str(e.summary),CLIP),value(e.before),value(e.after),detailsJSON(e.details),clip(str(e.client??who?.client??ctx?.client),100),clip(str(e.ip??who?.ip??ctx?.ip),100));
 }
 scheduleIndex();
 return entries.length;
}

// ---- State writes ----
// Called by the server for every successful state write. Phase 1 (before the transaction): diff.
// Phase 2 (inside the transaction, just before COMMIT): write. An audit failure never loses the
// user's save; it is logged loudly instead (and a later successful write still records its own diff).
// cause: optional {action, summary?, details?, sheetId?, entityType?, entityId?, always?} describing
// why the state changed (history.undo, version.restore, import.excel, form.submit, automation.run, ...).
export const stats={failures:0,lastError:null,lastMs:0,lastEntries:0};
function loud(what,e){stats.failures++;stats.lastError=what+': '+(e?.message||e);console.error('\n*** AUDIT FAILURE *** '+stats.lastError+'\n'+(e?.stack||''));}
export function prepareStateAudit({prev,next,nextSheetJSON=null,prevSheetJSON=null,label='',revision=null,cause=null}){
 const t0=performance.now();let entries;
 try{const sheetSame=nextSheetJSON&&prevSheetJSON?(a,b)=>{const pa=prevSheetJSON(a);return pa!==undefined&&pa===nextSheetJSON.get(b.id);}:null;entries=auditDiff(prev,next,{sheetSame});}
 catch(e){loud('could not compute changes for “'+label+'”',e);entries=[{action:'audit.error',entityType:'audit',summary:'Changes could not be computed for this save: '+String(e?.message||e).slice(0,300)}];}
 if(cause&&(entries.length||cause.always)){const sheets=new Set(entries.map(e=>e.sheetId).filter(Boolean)),ws=new Set(entries.map(e=>e.workspaceId).filter(Boolean));entries.unshift({entityType:cause.entityType||cause.action.split('.')[0],entityId:cause.entityId??null,sheetId:cause.sheetId??(sheets.size===1?[...sheets][0]:null),workspaceId:cause.workspaceId??(ws.size===1?[...ws][0]:null),action:cause.action,summary:cause.summary||label,details:{...(cause.details||{}),changes:entries.length}});}
 const meta={rev:revision,label:clip(String(label||''),300)},by=cause?.action||null;
 for(const e of entries)e.details=e.details?{...e.details,...meta,...(by&&e.action!==by?{cause:by}:{})}:{...meta,...(by&&e.action!==by?{cause:by}:{})};
 stats.lastMs=performance.now()-t0;stats.lastEntries=entries.length;
 return entries;
}
// Inside the state transaction. Uses a savepoint so a failed audit insert rolls back only itself.
export function writeStateAudit(entries,who){
 if(!entries?.length)return 0;const t0=performance.now();
 try{db.exec('SAVEPOINT audit_write');try{logMany(entries,who);db.exec('RELEASE audit_write');}catch(e){db.exec('ROLLBACK TO audit_write');db.exec('RELEASE audit_write');throw e;}}
 catch(e){loud('could not write '+entries.length+' entries',e);return 0;}
 stats.lastMs+=performance.now()-t0;return entries.length;
}

// ---- Queries ----
const likeEsc=s=>s.replace(/[\\%_]/g,c=>'\\'+c);
function where(f={}){
 const w=[],p=[];
 const list=v=>String(v).split(',').map(x=>x.trim()).filter(Boolean);
 if(f.userId){const ids=list(f.userId);w.push(`user_id IN (${ids.map(()=>'?').join(',')})`);p.push(...ids);}
 if(f.user){const names=list(f.user);w.push(`(user_name IN (${names.map(()=>'?').join(',')}) OR user_id IN (${names.map(()=>'?').join(',')}))`);p.push(...names,...names);}
 if(f.action){const parts=list(f.action).map(a=>{if(a.endsWith('.*')||!a.includes('.')){p.push(likeEsc(a.replace(/\.\*$/,''))+'.%');return "action LIKE ? ESCAPE '\\'";}p.push(a);return 'action=?';});w.push('('+parts.join(' OR ')+')');}
 // v0.14 audit: a row's history also lists the bulk edits (paste, fill, find & replace) that touched it.
 if(f.rowId){const v=list(f.rowId),qs=v.map(()=>'?').join(',');w.push(`(row_id IN (${qs}) OR (action='cell.bulk_update' AND json_valid(details) AND EXISTS (SELECT 1 FROM json_each(details,'$.changes') j WHERE json_extract(j.value,'$.rowId') IN (${qs}))))`);p.push(...v,...v);}
 for(const [k,col] of [['entityType','entity_type'],['workspaceId','workspace_id'],['sheetId','sheet_id'],['columnId','column_id'],['entityId','entity_id']])if(f[k]){const v=list(f[k]);w.push(`${col} IN (${v.map(()=>'?').join(',')})`);p.push(...v);}
 if(f.from){w.push('at>=?');p.push(normDate(f.from,false));}
 if(f.to){w.push('at<?');p.push(normDate(f.to,true));}
 if(f.q&&String(f.q).trim()){
  if(fts)indexPending(Infinity);
  const terms=String(f.q).trim().split(/\s+/).slice(0,8);
  for(const t of terms){
   if(fts&&[...t].length>=3){w.push('id IN (SELECT rowid FROM audit_fts WHERE audit_fts MATCH ?)');p.push('"'+t.replace(/"/g,'""')+'"');}
   else{w.push("(summary LIKE ? ESCAPE '\\' OR before LIKE ? ESCAPE '\\' OR after LIKE ? ESCAPE '\\' OR user_name LIKE ? ESCAPE '\\')");const v='%'+likeEsc(t)+'%';p.push(v,v,v,v);}
  }
 }
 return {sql:w.length?' WHERE '+w.join(' AND '):'',params:p};
}
// Dates: "2026-12-01" means that whole day (UTC) for `to`; full ISO timestamps are used as given.
function normDate(v,end){const s=String(v).trim();if(/^\d{4}-\d{2}-\d{2}$/.test(s)){if(!end)return s+'T00:00:00.000Z';const d=new Date(s+'T00:00:00.000Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString();}const d=new Date(s);if(isNaN(d))throw Object.assign(Error('Invalid date: '+s),{status:400});return d.toISOString();}

export const rowOut=r=>({id:r.id,at:r.at,userId:r.user_id,userName:r.user_name,action:r.action,entityType:r.entity_type,entityId:r.entity_id,workspaceId:r.workspace_id,sheetId:r.sheet_id,rowId:r.row_id,columnId:r.column_id,summary:r.summary,before:r.before,after:r.after,details:r.details?safeParse(r.details):null,client:r.client,ip:r.ip});
const safeParse=s=>{try{return JSON.parse(s);}catch{return s;}};

// v0.14 audit: human-readable item names. setItemNamer(() => entry => name) is called once per query/export.
let itemNamer=null;
export const setItemNamer=f=>{itemNamer=typeof f==='function'?f:null;};
const namer=()=>{try{return itemNamer?.()||null;}catch(e){console.error('Audit item names unavailable: '+e.message);return null;}};
const nameOf=(fn,e)=>{if(!fn)return null;try{return fn(e)||null;}catch{return null;}};
// In a row's history, a bulk edit shows only that row's cells.
export function narrowToRows(e,rowIds){
 if(!rowIds?.length||e.action!=='cell.bulk_update'||!Array.isArray(e.details?.changes))return e;
 const ids=new Set(rowIds),all=e.details.changes,mine=all.filter(c=>ids.has(c.rowId));if(mine.length===all.length)return e;
 const line=(c,v)=>`${c.row} · ${c.column}: ${String(v??'')||'(empty)'}`;
 return {...e,rowId:e.rowId||(ids.size===1?rowIds[0]:null),summary:`Changed ${mine.length} cell${mine.length===1?'':'s'} in this row (part of a bulk edit of ${all.length.toLocaleString('en-US')} cells)`,before:clip(mine.map(c=>line(c,c.before)).join('\n')),after:clip(mine.map(c=>line(c,c.after)).join('\n')),details:{...e.details,changes:mine,count:mine.length,totalCount:all.length,rows:1,columns:[...new Set(mine.map(c=>c.column))]}};
}
const rowFilter=f=>f.rowId?String(f.rowId).split(',').map(x=>x.trim()).filter(Boolean):null;
export function queryAudit(filters={}){
 const limit=Math.min(500,Math.max(1,parseInt(filters.limit,10)||50)),offset=Math.max(0,parseInt(filters.offset,10)||0);
 const {sql,params}=where(filters);
 const total=db.prepare('SELECT count(*) n FROM audit_log'+sql).get(...params).n;
 const rows=rowFilter(filters),fn=namer();const entries=db.prepare('SELECT * FROM audit_log'+sql+' ORDER BY id DESC LIMIT ? OFFSET ?').all(...params,limit,offset).map(r=>{const e=narrowToRows(rowOut(r),rows);e.item=nameOf(fn,e);return e;});
 return {entries,total,limit,offset};
}
// Distinct users and actions (for filter pickers), limited to the given scope.
export function auditFacets(filters={}){
 const {sql,params}=where(filters);
 return {users:db.prepare('SELECT DISTINCT user_name AS u FROM audit_log'+sql+' ORDER BY u LIMIT 200').all(...params).map(r=>r.u).filter(Boolean),actions:db.prepare('SELECT DISTINCT action AS a FROM audit_log'+sql+' ORDER BY a LIMIT 200').all(...params).map(r=>r.a)};
}

// ---- Export ----
const CSV_COLUMNS=[...COLUMNS,'item'];// v0.14 audit: + human-readable item name
const csvCell=v=>{if(v===null||v===undefined)return '';let s=String(v);if(/^[=+@\t\r]/.test(s)||/^-[^\d.]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
// Streams matching entries (oldest first, so the file reads like a ledger) to write(chunk).
export function exportAudit(filters,format,write){
 const {sql,params}=where(filters);const it=db.prepare('SELECT * FROM audit_log'+sql+' ORDER BY id ASC').iterate(...params);
 let n=0,buf=format==='csv'?'﻿'+CSV_COLUMNS.join(',')+'\r\n':'[';
 const rows=rowFilter(filters),fn=namer();
 for(const r of it){const o=rowOut(r),e=narrowToRows(o,rows);e.item=nameOf(fn,e);if(format==='csv'){const flat=e===o?{...r,item:e.item}:{...r,summary:e.summary,before:e.before,after:e.after,details:JSON.stringify(e.details),item:e.item};buf+=CSV_COLUMNS.map(c=>csvCell(flat[c])).join(',')+'\r\n';}else buf+=(n?',\n':'\n')+JSON.stringify(e);n++;if(buf.length>256*1024){write(buf);buf='';}}
 if(format!=='csv')buf+='\n]\n';write(buf);return n;
}

// ---- HTTP routes (GET) ----
// authorize: {admin(req) -> bool, viewSheet(req,sheetId) -> bool}. Returns true when handled.
export async function handleAuditRequest(req,res,url,send,authorize={}){
 const q=Object.fromEntries(url.searchParams);
 const download=(name,format,filters)=>{const csv=format!=='json';res.writeHead(200,{'Content-Type':csv?'text/csv; charset=utf-8':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="${name}.${csv?'csv':'json'}"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});exportAudit(filters,csv?'csv':'json',c=>res.write(c));res.end();return true;};
 const stamp=new Date().toISOString().slice(0,10);
 if(url.pathname==='/api/audit'||url.pathname==='/api/audit/export'){
  if(authorize.admin&&!authorize.admin(req)){send(403,{error:'Only system administrators can read the audit log.'});return true;}
  if(url.pathname==='/api/audit'){send(200,queryAudit(q));return true;}
  return download('audit-log-'+stamp,q.format,q);
 }
 const m=url.pathname.match(/^\/api\/sheets\/([^/]{1,100})\/history(\/export)?$/);
 if(m){const sheetId=decodeURIComponent(m[1]);
  if(authorize.viewSheet&&!authorize.viewSheet(req,sheetId)){send(403,{error:'You do not have access to this sheet.'});return true;}
  const f={q:q.q,user:q.user,userId:q.userId,action:q.action,rowId:q.rowId,columnId:q.columnId,from:q.from,to:q.to,limit:q.limit,offset:q.offset,sheetId};
  if(m[2])return download('sheet-history-'+sheetId.slice(0,40).replace(/[^\w-]/g,'')+'-'+stamp,q.format,f);
  const out=queryAudit(f);if(q.facets==='1')Object.assign(out,auditFacets({sheetId}));send(200,out);return true;
 }
 return false;
}
