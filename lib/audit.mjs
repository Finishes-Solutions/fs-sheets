// Audit log (v0.13 Part B): append-only, kept forever, cell-level.
//
// One table in the main database. There are no UPDATE or DELETE code paths, and triggers make the
// database refuse them too. Every successful state write is diffed (lib/audit-diff.mjs) and written
// in the same transaction as the state (see save()/travelHistory() in server.mjs). Other parts log
// their own events with log()/logMany() (auth.login, user.create, share.set, ...).
//
// v0.15 J: Postgres. The table, indexes, append-only triggers (UPDATE, DELETE and TRUNCATE) and search
// columns are in migrations/001_core.sql. Free-text search uses a pg_trgm index (substring matches in any
// language, like the FTS5 trigram index it replaces) beside a generated tsvector column; Postgres keeps
// both up to date on insert, so there is no catch-up indexing any more.
import {AsyncLocalStorage} from 'node:async_hooks';
import {auditDiff,clip,sanitize,stripBlob,CLIP} from './audit-diff.mjs';
import {actionWords,SIGN_IN_ACTIONS} from '../public/audit-labels.mjs';// ADM-04: actions in words in the CSV

export const COLUMNS=['id','at','user_id','user_name','action','entity_type','entity_id','workspace_id','sheet_id','row_id','column_id','summary','before','after','details','client','ip'];
const INSERT_COLUMNS=COLUMNS.slice(1);
const DETAILS_MAX=100_000;
let db=null,queue=Promise.resolve();

// Request context (ip, userId) for writes that happen deep inside save(). Set once per request.
export const auditContext=new AsyncLocalStorage();
export const currentContext=()=>auditContext.getStore()||null;

export function initAudit(database){db=database;return {fts:true};}
export const hasFTS=()=>!!db;
export const indexPending=()=>0;// kept for callers of the SQLite edition: Postgres indexes on insert
// Resolves once every log()/logMany() issued so far has reached the database (reads wait for it).
export const flushAudit=()=>queue;

// Postgres text can't hold NUL characters (SQLite could).
const noNul=s=>s&&s.includes('\u0000')?s.replace(/\u0000/g,'�'):s;
const str=v=>v===undefined||v===null?null:noNul(String(v));
const value=v=>v===undefined||v===null?null:noNul(clip(typeof v==='string'?stripBlob(v):JSON.stringify(sanitize(v)),CLIP));
function detailsJSON(d){if(d===undefined||d===null)return null;let s=typeof d==='string'?d:JSON.stringify(sanitize(d));if(s.length>DETAILS_MAX)s=JSON.stringify({truncated:true,bytes:s.length,preview:s.slice(0,2000)});return noNul(s);}

// Rows are built when log() is called (so the request context is the caller's), then written in order.
function rowsFor(entries,who){
 const ctx=currentContext(),at=new Date().toISOString();
 return entries.map(e=>{
  if(!e||typeof e.action!=='string'||!e.action)throw Error('Audit entry needs an action');
  return [str(e.at)||at,str(e.userId??who?.userId??ctx?.userId),clip(str(e.userName??who?.userName??ctx?.userName),200),e.action.slice(0,80),str(e.entityType),str(e.entityId),str(e.workspaceId),str(e.sheetId),str(e.rowId),str(e.columnId),clip(str(e.summary),CLIP),value(e.before),value(e.after),detailsJSON(e.details),clip(str(e.client??who?.client??ctx?.client),100),clip(str(e.ip??who?.ip??ctx?.ip),100)];
 });
}
// Multi-row INSERTs of up to 500 entries (8,000 parameters). `t` is a transaction or the pool.
async function insertRows(t,rows){
 const one='('+INSERT_COLUMNS.map(()=>'?').join(',')+')';
 for(let i=0;i<rows.length;i+=500){const part=rows.slice(i,i+500);await t.run(`INSERT INTO audit_log(${INSERT_COLUMNS.join(',')}) VALUES ${part.map(()=>one).join(',')}`,part.flat());}
}

// Writes one entry. `who` = {userId,userName,client,ip}; fields on the entry win. Returns a promise of the
// number written; callers that don't wait still get the entry written (failures are reported loudly).
export function log(entry,who=null){return logMany([entry],who);}
export function logMany(entries,who=null){
 if(!db)throw Error('Audit log is not initialised');
 if(!entries?.length)return Promise.resolve(0);
 const rows=rowsFor(entries,who);
 const p=queue.then(()=>insertRows(db,rows)).then(()=>rows.length,e=>{loud('could not write '+rows.length+' entries',e);return 0;});
 queue=p;return p;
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
// Inside the state transaction (t from db.tx). A savepoint makes a failed audit insert roll back only itself.
export async function writeStateAudit(entries,who,t){
 if(!entries?.length)return 0;const t0=performance.now();
 try{const rows=rowsFor(entries,who);await t.savepoint('audit_write',()=>insertRows(t,rows));}
 catch(e){loud('could not write '+entries.length+' entries',e);return 0;}
 stats.lastMs+=performance.now()-t0;return entries.length;
}

// ---- Queries ----
const likeEsc=s=>s.replace(/[\\%_]/g,c=>'\\'+c);
// Must match the expression of the audit_text_trgm index (migrations/001_core.sql).
const SEARCH_TEXT="(coalesce(summary,'') || ' ' || coalesce(before,'') || ' ' || coalesce(after,'') || ' ' || coalesce(user_name,''))";
function where(f={}){
 const w=[],p=[];
 const list=v=>String(v).split(',').map(x=>x.trim()).filter(Boolean);
 if(f.userId){const ids=list(f.userId);w.push(`user_id IN (${ids.map(()=>'?').join(',')})`);p.push(...ids);}
 if(f.user){const names=list(f.user);w.push(`(user_name IN (${names.map(()=>'?').join(',')}) OR user_id IN (${names.map(()=>'?').join(',')}))`);p.push(...names,...names);}
 if(f.action){const parts=list(f.action).map(a=>{if(a.endsWith('.*')||!a.includes('.')){p.push(likeEsc(a.replace(/\.\*$/,''))+'.%');return "action LIKE ? ESCAPE '\\'";}p.push(a);return 'action=?';});w.push('('+parts.join(' OR ')+')');}
 // v0.14 audit: a row's history also lists the bulk edits (paste, fill, find & replace) that touched it.
 // CASE keeps the jsonb cast away from details that aren't JSON objects.
 if(f.rowId){const v=list(f.rowId),qs=v.map(()=>'?').join(',');w.push(`(row_id IN (${qs}) OR CASE WHEN action='cell.bulk_update' AND details IS JSON OBJECT THEN EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(details::jsonb->'changes')='array' THEN details::jsonb->'changes' ELSE '[]'::jsonb END) j WHERE j->>'rowId' IN (${qs})) ELSE false END)`);p.push(...v,...v);}
 for(const [k,col] of [['entityType','entity_type'],['workspaceId','workspace_id'],['sheetId','sheet_id'],['columnId','column_id'],['entityId','entity_id']])if(f[k]){const v=list(f[k]);w.push(`${col} IN (${v.map(()=>'?').join(',')})`);p.push(...v);}
 if(f.hideSignIns==='1'||f.hideSignIns===true){w.push(`action NOT IN (${SIGN_IN_ACTIONS.map(()=>'?').join(',')})`);p.push(...SIGN_IN_ACTIONS);}// ADM-04
 if(f.from){w.push('at>=?::timestamptz');p.push(normDate(f.from,false));}
 if(f.to){w.push('at<?::timestamptz');p.push(normDate(f.to,true));}
 // Each word must appear somewhere in the summary, before, after or user name (substring, any case).
 if(f.q&&String(f.q).trim()){
  for(const t of String(f.q).trim().split(/\s+/).slice(0,8)){w.push(`${SEARCH_TEXT} ILIKE ? ESCAPE '\\'`);p.push('%'+likeEsc(t)+'%');}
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
// The namer factory may be async (v0.15 J: it loads names of deleted items from the database first).
const namer=async()=>{try{return (await itemNamer?.())||null;}catch(e){console.error('Audit item names unavailable: '+e.message);return null;}};
const nameOf=(fn,e)=>{if(!fn)return null;try{return fn(e)||null;}catch{return null;}};
// In a row's history, a bulk edit shows only that row's cells.
export function narrowToRows(e,rowIds){
 if(!rowIds?.length||e.action!=='cell.bulk_update'||!Array.isArray(e.details?.changes))return e;
 const ids=new Set(rowIds),all=e.details.changes,mine=all.filter(c=>ids.has(c.rowId));if(mine.length===all.length)return e;
 const line=(c,v)=>`${c.row} · ${c.column}: ${String(v??'')||'(empty)'}`;
 return {...e,rowId:e.rowId||(ids.size===1?rowIds[0]:null),summary:`Changed ${mine.length} cell${mine.length===1?'':'s'} in this row (part of a bulk edit of ${all.length.toLocaleString('en-US')} cells)`,before:clip(mine.map(c=>line(c,c.before)).join('\n')),after:clip(mine.map(c=>line(c,c.after)).join('\n')),details:{...e.details,changes:mine,count:mine.length,totalCount:all.length,rows:1,columns:[...new Set(mine.map(c=>c.column))]}};
}
const rowFilter=f=>f.rowId?String(f.rowId).split(',').map(x=>x.trim()).filter(Boolean):null;
export async function queryAudit(filters={}){
 const limit=Math.min(500,Math.max(1,parseInt(filters.limit,10)||50)),offset=Math.max(0,parseInt(filters.offset,10)||0);
 await flushAudit();
 const {sql,params}=where(filters);
 const total=(await db.get('SELECT count(*) n FROM audit_log'+sql,params)).n;
 const rows=rowFilter(filters),list=await db.all('SELECT * FROM audit_log'+sql+' ORDER BY id DESC LIMIT ? OFFSET ?',[...params,limit,offset]),fn=await namer();
 const entries=list.map(r=>{const e=narrowToRows(rowOut(r),rows);e.item=nameOf(fn,e);return e;});
 return {entries,total,limit,offset};
}
// Distinct users and actions (for filter pickers), limited to the given scope.
export async function auditFacets(filters={}){
 await flushAudit();
 const {sql,params}=where(filters);
 return {users:(await db.all('SELECT DISTINCT user_name AS u FROM audit_log'+sql+' ORDER BY u LIMIT 200',params)).map(r=>r.u).filter(Boolean),actions:(await db.all('SELECT DISTINCT action AS a FROM audit_log'+sql+' ORDER BY a LIMIT 200',params)).map(r=>r.a)};
}

// ---- Export ----
const CSV_COLUMNS=[...COLUMNS,'item'];// v0.14 audit: + human-readable item name
// ADM-04: the readable CSV (local time and words first, then the raw columns). Used when the export names a time zone.
const READABLE=[['when',null],['user_name','User'],['words','Action'],['item','Item'],['summary','Summary'],['before','Before'],['after','After'],['id','Entry id'],['at','Time (UTC)'],['user_id','User id'],['action','Action code'],['entity_type','Item type'],['entity_id','Item id'],['workspace_id','Workspace id'],['sheet_id','Sheet id'],['row_id','Row id'],['column_id','Column id'],['details','Details'],['client','Client'],['ip','IP address']];
const validZone=tz=>{try{if(!tz)return null;new Intl.DateTimeFormat('en-US',{timeZone:String(tz)});return String(tz);}catch{return null;}};
function localStamp(at,tz){const d=new Date(at);if(isNaN(d))return String(at??'');const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;}
const csvCell=v=>{if(v===null||v===undefined)return '';let s=String(v);if(/^[=+@\t\r]/.test(s)||/^-[^\d.]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
// Streams matching entries (oldest first, so the file reads like a ledger) to write(chunk), 2,000 at a time.
export async function exportAudit(filters,format,write){
 await flushAudit();
 const {sql,params}=where(filters);
 const tz=format==='csv'?validZone(filters?.tz):null,cols=tz?READABLE.map(([k,l])=>[k,l||`When (${tz})`]):null;
 let n=0,buf=format==='csv'?'﻿'+(cols?cols.map(c=>csvCell(c[1])).join(','):CSV_COLUMNS.join(','))+'\r\n':'[',after=0;
 const rows=rowFilter(filters),fn=await namer();
 for(;;){
  const batch=await db.all('SELECT * FROM audit_log'+(sql?sql+' AND':' WHERE')+' id>? ORDER BY id ASC LIMIT 2000',[...params,after]);
  for(const r of batch){const o=rowOut(r),e=narrowToRows(o,rows);e.item=nameOf(fn,e);if(format==='csv'){const flat=e===o?{...r,item:e.item}:{...r,summary:e.summary,before:e.before,after:e.after,details:JSON.stringify(e.details),item:e.item};if(cols){flat.when=localStamp(r.at,tz);flat.words=actionWords(r.action);flat.at=new Date(r.at).toISOString?.()??r.at;}buf+=(cols?cols.map(([c])=>csvCell(flat[c])):CSV_COLUMNS.map(c=>csvCell(flat[c]))).join(',')+'\r\n';}else buf+=(n?',\n':'\n')+JSON.stringify(e);n++;if(buf.length>256*1024){write(buf);buf='';}}
  if(batch.length<2000)break;after=batch[batch.length-1].id;
 }
 if(format!=='csv')buf+='\n]\n';write(buf);return n;
}

// ---- HTTP routes (GET) ----
// authorize: {admin(req) -> bool, viewSheet(req,sheetId) -> bool}. Returns true when handled.
export async function handleAuditRequest(req,res,url,send,authorize={}){
 const q=Object.fromEntries(url.searchParams);
 const download=async(name,format,filters)=>{const csv=format!=='json';res.writeHead(200,{'Content-Type':csv?'text/csv; charset=utf-8':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="${name}.${csv?'csv':'json'}"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});try{await exportAudit(filters,csv?'csv':'json',c=>res.write(c));}catch(e){console.error('Audit export failed: '+e.message);}res.end();return true;};
 const stamp=new Date().toISOString().slice(0,10);
 if(url.pathname==='/api/audit/actions'){// ADM-04: every action type actually logged, for the Action filter
  if(authorize.admin&&!authorize.admin(req)){send(403,{error:'Only system administrators can read the audit log.'});return true;}
  await flushAudit();send(200,{actions:(await db.all('SELECT DISTINCT action AS a FROM audit_log ORDER BY a')).map(r=>r.a)});return true;
 }
 if(url.pathname==='/api/audit'||url.pathname==='/api/audit/export'){
  if(authorize.admin&&!authorize.admin(req)){send(403,{error:'Only system administrators can read the audit log.'});return true;}
  if(url.pathname==='/api/audit'){send(200,await queryAudit(q));return true;}
  return download('audit-log-'+stamp,q.format,q);
 }
 const m=url.pathname.match(/^\/api\/sheets\/([^/]{1,100})\/history(\/export)?$/);
 if(m){const sheetId=decodeURIComponent(m[1]);
  if(authorize.viewSheet&&!authorize.viewSheet(req,sheetId)){send(403,{error:'You do not have access to this sheet.'});return true;}
  const f={q:q.q,user:q.user,userId:q.userId,action:q.action,rowId:q.rowId,columnId:q.columnId,from:q.from,to:q.to,limit:q.limit,offset:q.offset,sheetId};
  if(m[2])return download('sheet-history-'+sheetId.slice(0,40).replace(/[^\w-]/g,'')+'-'+stamp,q.format,f);
  const out=await queryAudit(f);if(q.facets==='1')Object.assign(out,await auditFacets({sheetId}));send(200,out);return true;
 }
 return false;
}
