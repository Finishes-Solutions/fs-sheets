#!/usr/bin/env node
// v0.15 J: one-time import of a Sheets SQLite database (v0.14 and earlier) into Postgres.
//
//   DATABASE_URL=postgres://sheets:sheets-local-dev@127.0.0.1:5433/sheets npm run import-sqlite -- data/fs-sheet.sqlite
//   options: --versions <dir>   version files to import (default: <sqlite folder>/backups/versions, if it exists)
//            --replace          empty the target database first (deletes everything in it, the audit log too)
//
// The SQLite file is never written: a consistent snapshot is taken with SQLite's backup API (safe even
// while the old server runs) and read from a temporary folder. Everything is copied in one transaction:
// the workspace (checked to read back byte for byte), undo/redo history, accounts, sessions, shares, groups,
// access requests, trash, folder imports, the email outbox, settings and the whole audit log (ids kept).
// The target must be new (only the starter workspace a first start creates), and no server may be running
// on it (the instance lock is held while importing).
import {DatabaseSync,backup} from 'node:sqlite';
import {mkdtemp,rm,readdir,readFile,stat,mkdir,copyFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import pg from 'pg';
import {openDatabase} from '../lib/db.mjs';
import {migrate} from '../lib/migrate.mjs';
import {packState,writePacked,readStored} from '../lib/store.mjs';
import * as legacy from '../lib/sqlite-legacy.mjs';
import {convertLegacyRows} from '../lib/compact-history.mjs';
import {insertVersion} from '../lib/versions.mjs';
import {LOCK_KEY} from '../lib/instance-lock.mjs';

const TABLES=['state/sheet_store','history','redo_history','users','sessions','shares','groups','group_members','access_requests','trash','folder_imports','outbox','app_meta','audit_log','files','uploads'];
const SKIP=new Set(['state','sheet_store','sqlite_sequence','audit_meta','audit_fts','audit_fts_config','audit_fts_data','audit_fts_docsize','audit_fts_idx','audit_fts_content']);

const size=n=>n<1048576?Math.max(1,Math.round(n/1024))+' KB':(n/1048576).toFixed(1)+' MB';
const noNul=v=>typeof v==='string'&&v.includes('\u0000')?v.replace(/\u0000/g,'�'):v;
const ts=(v,fallback=null)=>{if(v===null||v===undefined||v==='')return fallback;const d=new Date(v);return isNaN(d)?fallback:d.toISOString();};
const bool=(v,d)=>v===null||v===undefined?d:!!Number(v)||v===true||v==='true';

export async function importSqlite(file,{databaseUrl=process.env.DATABASE_URL,versionsDir,replace=false,log=console.log}={}){
 if(!file)throw Error('Usage: npm run import-sqlite -- <path to fs-sheet.sqlite> [--versions <dir>] [--replace]');
 await stat(file);
 const tmp=await mkdtemp(path.join(os.tmpdir(),'sheets-import-'));
 const db=await openDatabase(databaseUrl,{max:2,application:'sheets-import'});
 let lock=null,src=null;
 try{
  // 1. A consistent snapshot of the SQLite database (the original is opened read-only).
  // A read-only folder (a Docker :ro mount) can stop SQLite from opening a WAL database in place; then the
  // file and its -wal/-shm are copied to the temporary folder first and the snapshot is taken from the copy.
  {let orig;try{orig=new DatabaseSync(file,{readOnly:true});orig.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get();}catch{try{orig?.close();}catch{}const dir=path.join(tmp,'copy');await mkdir(dir,{recursive:true});const to=path.join(dir,'source.sqlite');await copyFile(file,to);for(const x of ['-wal','-shm'])await copyFile(file+x,to+x).catch(()=>{});orig=new DatabaseSync(to,{readOnly:true});}
   try{await backup(orig,path.join(tmp,'snapshot.sqlite'));}finally{orig.close();}}
  src=new DatabaseSync(path.join(tmp,'snapshot.sqlite'),{readOnly:true});
  const tables=new Set(src.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  const rows=(t,order='')=>tables.has(t)?src.prepare(`SELECT * FROM "${t}"${order}`).all():[];
  const cols=t=>tables.has(t)?new Set(src.prepare(`PRAGMA table_info("${t}")`).all().map(c=>c.name)):new Set();
  const snapshot=legacy.readStored(src);if(!snapshot)throw Error('This SQLite file has no workspace (state table).');
  const state=JSON.parse(snapshot.body);

  // 2. The target: migrated, not in use, new.
  await migrate(db,{log});
  lock=new pg.Client({connectionString:databaseUrl,application_name:'sheets-import-lock'});await lock.connect();
  if(!(await lock.query('SELECT pg_try_advisory_lock($1) AS ok',[LOCK_KEY])).rows[0].ok)throw Error('Sheets is running on this database. Stop it first (docker compose stop app), then import.');
  const counts=async t=>(await db.get(`SELECT count(*) n FROM ${t}`)).n;
  const busy=[];for(const t of ['users','audit_log','history','redo_history','trash','sessions','shares','groups','access_requests','folder_imports','outbox','files'])if(await counts(t))busy.push(t);// (versions: an automatic backup of the starter workspace is harmless)
  const cur=await db.get('SELECT revision FROM state WHERE id=1');if(cur&&Number(cur.revision)>1)busy.push('state (revision '+cur.revision+')');
  if(busy.length&&!replace)throw Error('The target database already has data ('+busy.join(', ')+'). Import into a new database, or add --replace to delete everything in it first.');

  // 3. History: old full-copy undo steps become patches (checked); if that fails they are kept as they are.
  let history=rows('history',' ORDER BY id');
  if(history.some(r=>(r.kind??'state')==='state')){
   try{const c=convertLegacyRows(history.map(r=>({...r,kind:r.kind??'state'})),snapshot.body);history=c.rows;if(c.converted)log(`Converted ${c.converted} old undo steps to patches (${size(c.before)} -> ${size(c.after)}).`);}
   catch(e){log('Undo history kept as full copies: '+e.message);}
  }

  // Versions (named versions and automatic backups), from the SQLite edition's folder; inserted with the rest.
  const vdir=versionsDir||path.join(path.dirname(path.resolve(file)),'backups','versions'),versionFiles=[];
  try{for(const n of (await readdir(vdir)).filter(n=>n.endsWith('.meta.json'))){const meta=JSON.parse(await readFile(path.join(vdir,n),'utf8'));try{versionFiles.push([meta,await readFile(path.join(vdir,meta.id+'.json.gz'))]);}catch{log('Version '+meta.id+' has no data file; skipped.');}}}
  catch(e){if(e.code!=='ENOENT')throw e;if(versionsDir)throw Error('Versions folder not found: '+vdir);}
  const report={};
  await db.tx(async t=>{
   if(replace){
    await t.exec('SET LOCAL session_replication_role = replica');// lets the audit log be emptied (its triggers refuse otherwise)
    await t.exec('DELETE FROM sheet_store; DELETE FROM state; DELETE FROM history; DELETE FROM redo_history; DELETE FROM users; DELETE FROM sessions; DELETE FROM shares; DELETE FROM groups; DELETE FROM group_members; DELETE FROM access_requests; DELETE FROM trash; DELETE FROM folder_imports; DELETE FROM outbox; DELETE FROM versions; DELETE FROM audit_log; DELETE FROM app_meta; DELETE FROM files; DELETE FROM uploads');
    await t.exec('SET LOCAL session_replication_role = origin');
   }
   const ins=async(table,list,columns,map)=>{
    const one='('+columns.map(()=>'?').join(',')+')';const per=Math.max(1,Math.floor(30000/columns.length));
    for(let i=0;i<list.length;i+=per){const part=list.slice(i,i+per);await t.run(`INSERT INTO ${table}(${columns.join(',')}) VALUES ${part.map(()=>one).join(',')}`,part.flatMap(r=>map(r).map(noNul)));}
    report[table]={sqlite:list.length};
   };
   // Workspace: one row per sheet, read back and compared with the SQLite text.
   await t.exec('DELETE FROM sheet_store; DELETE FROM state');
   const packed=packState(state);
   if(packed.body!==snapshot.body)throw Error('The workspace does not re-serialize identically; nothing was imported.');
   await writePacked(t,snapshot.revision,packed,null);
   const back=await readStored(t);
   if(back.body!==snapshot.body||back.revision!==snapshot.revision)throw Error('Workspace read-back differs; nothing was imported.');
   report['state/sheet_store']={sqlite:state.sheets.length,detail:`revision ${snapshot.revision}, ${state.sheets.length} sheets, ${Math.round(Buffer.byteLength(snapshot.body)/1024)} KB`};

   const now=new Date().toISOString();
   const hist=r=>[r.id,r.body,ts(r.created_at,now),r.client_id??'',r.kind??'state'];
   await ins('history',history,['id','body','created_at','client_id','kind'],hist);
   await ins('redo_history',rows('redo_history',' ORDER BY id'),['id','body','created_at','client_id','kind'],hist);
   await ins('users',rows('users'),['id','email','name','password_hash','is_admin','active','provider','created_at','updated_at','last_login_at','notify_prefs'],r=>[r.id,r.email,r.name,r.password_hash??null,bool(r.is_admin,false),bool(r.active,true),r.provider||'password',ts(r.created_at,now),ts(r.updated_at,ts(r.created_at,now)),ts(r.last_login_at),r.notify_prefs??null]);
   await ins('sessions',rows('sessions'),['id','user_id','created_at','expires_at','last_seen_at','ip','user_agent'],r=>[r.id,r.user_id,ts(r.created_at,now),ts(r.expires_at,now),ts(r.last_seen_at),r.ip??null,r.user_agent??null]);
   await ins('shares',rows('shares'),['user_id','resource_type','resource_id','role','created_at','created_by','principal_type'],r=>[r.user_id,r.resource_type,r.resource_id,r.role,ts(r.created_at,now),r.created_by??null,r.principal_type||'user']);
   await ins('groups',rows('groups'),['id','name','description','created_at','created_by'],r=>[r.id,r.name,r.description??'',ts(r.created_at,now),r.created_by??null]);
   await ins('group_members',rows('group_members'),['group_id','user_id'],r=>[r.group_id,r.user_id]);
   await ins('access_requests',rows('access_requests'),['id','user_id','resource_type','resource_id','role','message','status','created_at','decided_at','decided_by','decided_role'],r=>[r.id,r.user_id,r.resource_type,r.resource_id,r.role,r.message??'',r.status||'pending',ts(r.created_at,now),ts(r.decided_at),r.decided_by??null,r.decided_role??null]);
   await ins('trash',rows('trash',' ORDER BY rowid'),['id','kind','name','workspace_id','sheet_id','payload','deleted_by','deleted_at','item_id','deleted_by_id','location','meta'],r=>[r.id,r.kind,r.name,r.workspace_id??null,r.sheet_id??null,r.payload,r.deleted_by??null,ts(r.deleted_at,now),r.item_id,r.deleted_by_id??null,r.location??null,r.meta??null]);
   await ins('folder_imports',rows('folder_imports'),['id','sheet_id','folder','key_column_id','mode','after','enabled','created_at','runs','seen'],r=>[r.id,r.sheet_id,r.folder,r.key_column_id??null,r.mode,r.after,bool(r.enabled,true),ts(r.created_at,now),r.runs??'[]',r.seen??'[]']);
   await ins('outbox',rows('outbox',' ORDER BY id'),['id','person','to_addr','subject','text','html','kind','created_at','sent_at','attempts','last_error'],r=>[r.id,r.person,r.to_addr,r.subject,r.text,r.html??null,r.kind??null,ts(r.created_at,now),ts(r.sent_at),r.attempts??0,r.last_error??null]);
   await ins('app_meta',rows('app_meta').filter(r=>r.key!=='instance'),['key','value'],r=>[r.key,r.value??null]);
   // v0.15 K-era SQLite databases: file metadata (the bytes are in the files folder beside the database; copy it into the sheets-files volume). Unfinished uploads are not copied.
   if(tables.has('files'))await ins('files',rows('files',' ORDER BY rowid'),['id','name','mime','size','sha256','storage_key','created_by','created_at','sheet_id','row_id','column_id','deleted_at','preview_status','thumb_key','meta'],r=>[r.id,r.name,r.mime,r.size,r.sha256,r.storage_key,r.created_by??null,ts(r.created_at,now),r.sheet_id??null,r.row_id??null,r.column_id??null,ts(r.deleted_at),r.preview_status??null,r.thumb_key??null,r.meta||'{}']);
   // The audit log, ids kept, oldest first, in batches (it can be large).
   {const has=cols('audit_log');let n=0,after=0;
    if(has.size)for(;;){const part=src.prepare('SELECT * FROM audit_log WHERE id>? ORDER BY id LIMIT 5000').all(after);if(!part.length)break;
     const C=['id','at','user_id','user_name','action','entity_type','entity_id','workspace_id','sheet_id','row_id','column_id','summary','before','after','details','client','ip'];
     const one='('+C.map(()=>'?').join(',')+')';
     for(let i=0;i<part.length;i+=1500){const p=part.slice(i,i+1500);await t.run(`INSERT INTO audit_log(${C.join(',')}) VALUES ${p.map(()=>one).join(',')}`,p.flatMap(r=>C.map(c=>c==='at'?ts(r.at,now):noNul(r[c]??null))));}
     n+=part.length;after=part[part.length-1].id;}
    report.audit_log={sqlite:n};}
   for(const [meta,data] of versionFiles)await insertVersion(t,meta,data);
   report.versions={sqlite:versionFiles.length,detail:versionFiles.length?'from '+vdir:'none found'};
   // Identity columns continue after the imported ids.
   for(const tb of ['history','redo_history','outbox','audit_log','trash']){const col=tb==='trash'?'seq':'id';await t.query(`SELECT setval(pg_get_serial_sequence('${tb}','${col}'), GREATEST((SELECT COALESCE(max(${col}),0) FROM ${tb}),1), (SELECT count(*)>0 FROM ${tb}))`);}
  });


  // 5. Counts, SQLite vs Postgres.
  for(const tb of Object.keys(report)){if(tb==='state/sheet_store'){report[tb].postgres=await counts('sheet_store');continue;}report[tb].postgres=await counts(tb);}
  const skipped=[...tables].filter(t=>!SKIP.has(t)&&!TABLES.includes(t));
  const ok=Object.values(report).every(r=>r.sqlite===r.postgres);
  return {report,skipped,ok,revision:snapshot.revision};
 }finally{
  try{src?.close();}catch{}
  if(lock){await lock.query('SELECT pg_advisory_unlock_all()').catch(()=>{});await lock.end().catch(()=>{});}
  await db.close().catch(()=>{});await rm(tmp,{recursive:true,force:true});
 }
}

if(import.meta.url===`file://${process.argv[1]}`||process.argv[1]?.endsWith('import-sqlite.mjs')){
 const args=process.argv.slice(2),opt=k=>{const i=args.indexOf(k);if(i<0)return null;const v=args[i+1];args.splice(i,2);return v;};
 const replace=args.includes('--replace');if(replace)args.splice(args.indexOf('--replace'),1);
 const versionsDir=opt('--versions');
 try{
  const r=await importSqlite(args[0],{versionsDir,replace});
  console.log('\nImported into Postgres (rows: SQLite -> Postgres):');
  for(const [t,v] of Object.entries(r.report))console.log(`  ${t.padEnd(18)} ${String(v.sqlite).padStart(8)} -> ${String(v.postgres).padEnd(8)}${v.detail?'  '+v.detail:''}`);
  if(r.report.files?.sqlite)console.log('File records were copied: copy the files folder beside the SQLite database into the sheets-files volume (FILES_DIR) too.');
  if(r.skipped.length)console.log('Tables not copied (not used by this version): '+r.skipped.join(', '));
  console.log(r.ok?'\nAll counts match. Start Sheets (docker compose up -d) and sign in as before.':'\nSome counts differ: check the lines above.');
  process.exit(r.ok?0:2);
 }catch(e){console.error('\nImport failed: '+e.message+'\nNothing was imported.');process.exit(1);}
}
