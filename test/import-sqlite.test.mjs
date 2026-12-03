// v0.15 J: the one-time SQLite -> Postgres importer (scripts/import-sqlite.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import os from 'node:os';import path from 'node:path';
import {importSqlite} from '../scripts/import-sqlite.mjs';
import * as legacy from '../lib/sqlite-legacy.mjs';
import {readStored} from '../lib/store.mjs';
import {historyPatch} from '../lib/state-patch.mjs';
import {createVersionStore} from '../lib/versions.mjs';
import {testDb,testDatabaseUrl} from './helpers/pg.mjs';

const ws=name=>({schemaVersion:1,workspaces:[{id:'w1',name:'Office'}],folders:[],reports:[],activity:[],sheets:[{id:'s1',workspaceId:'w1',name,columns:[{id:'c1',name:'Task',type:'text',options:[],formula:''}],rows:[{id:'r1',parentId:null,cells:{c1:'Framing “quoted” ✓'},comments:[],attachments:[]}],forms:[],automations:[]},{id:'s2',workspaceId:'w1',name:'Second',columns:[{id:'c2',name:'A',type:'text',options:[],formula:''}],rows:[],forms:[],automations:[]}]});

// An SQLite database shaped like v0.14's (older columns missing where older versions lacked them).
async function oldDatabase(dir){
 const file=path.join(dir,'fs-sheet.sqlite'),db=new DatabaseSync(file);
 db.exec(`CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL);
  CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, created_at TEXT NOT NULL, client_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'state');
  CREATE TABLE redo_history (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, created_at TEXT NOT NULL, client_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'state');
  CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, password_hash TEXT, is_admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, provider TEXT NOT NULL DEFAULT 'password', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT);
  CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT, ip TEXT, user_agent TEXT);
  CREATE TABLE shares (user_id TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT, PRIMARY KEY (user_id,resource_type,resource_id));
  CREATE TABLE trash (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, workspace_id TEXT, sheet_id TEXT, payload TEXT NOT NULL, deleted_by TEXT, deleted_at TEXT NOT NULL, item_id TEXT NOT NULL, deleted_by_id TEXT, location TEXT, meta TEXT);
  CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, user_name TEXT, action TEXT NOT NULL, entity_type TEXT, entity_id TEXT, workspace_id TEXT, sheet_id TEXT, row_id TEXT, column_id TEXT, summary TEXT, before TEXT, after TEXT, details TEXT, client TEXT, ip TEXT);
  CREATE TABLE an_unknown_table (x TEXT);`);
 const older=ws('Old name'),now=ws('Budget');
 db.prepare('INSERT INTO state VALUES (1,42,?)').run(JSON.stringify(now));
 await legacy.migrateToSheetStore(db,{});// v0.10+ layout: one row per sheet
 db.prepare("INSERT INTO history(body,created_at,kind) VALUES (?,?,'state')").run(JSON.stringify(older),'2026-11-01T10:00:00.000Z');// a pre-0.8 full copy
 db.prepare("INSERT INTO history(body,created_at,client_id,kind) VALUES (?,?,?,'patch')").run(JSON.stringify(historyPatch(now,now)),'2026-11-02T10:00:00.000Z','tab-1');
 db.prepare("INSERT INTO users VALUES ('u1','Ada@Example.com','Ada','scrypt$x',1,1,'password','2026-10-01T00:00:00.000Z','2026-10-01T00:00:00.000Z',NULL)").run();
 db.prepare("INSERT INTO sessions VALUES ('h1','u1','2026-11-01T00:00:00.000Z','2026-12-01T00:00:00.000Z',NULL,'127.0.0.1','test')").run();
 db.prepare("INSERT INTO shares VALUES ('u1','workspace','w1','owner','2026-10-01T00:00:00.000Z',NULL)").run();
 db.prepare("INSERT INTO trash VALUES ('t1','row','Paint','w1','s1','{}','Ada','2026-11-20T00:00:00.000Z','r9','u1','Budget','{}')").run();
 db.prepare("INSERT INTO app_meta VALUES ('digest_day','2026-11-30'),('instance','{\"host\":\"old\"}')").run();
 const ins=db.prepare('INSERT INTO audit_log(at,user_name,action,summary,before,after,details) VALUES (?,?,?,?,?,?,?)');
 for(let i=0;i<1203;i++)ins.run(new Date(Date.UTC(2026,10,1,0,i)).toISOString(),'Ada','cell.update','Changed cell '+i,'a\u0000b',String(i),i%2?JSON.stringify({changes:[{rowId:'r1'}]}):'not json');
 db.close();
 // a named version in the old file format
 const vdir=path.join(dir,'backups','versions');await mkdir(vdir,{recursive:true});
 await createVersionStore(vdir).create(JSON.stringify(now),{name:'Before import',revision:41,by:'Ada'});
 return {file,body:JSON.stringify(now)};
}

test('imports everything from a v0.14 SQLite database without touching it; refuses a database in use or with data', async () => {
 const dir=await mkdtemp(path.join(os.tmpdir(),'import-'));
 try{
  const {file,body}=await oldDatabase(dir),hash=createHash('sha256').update(await readFile(file)).digest('hex');
  const db=await testDb('import'),url=testDatabaseUrl('import'),log=[];
  const r=await importSqlite(file,{databaseUrl:url,log:m=>log.push(m)});
  assert.equal(r.ok,true,JSON.stringify(r.report));
  assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),hash,'the SQLite file is unchanged');
  assert.deepEqual(Object.fromEntries(Object.entries(r.report).map(([k,v])=>[k,v.postgres])),{'state/sheet_store':2,history:2,redo_history:0,users:1,sessions:1,shares:1,groups:0,group_members:0,access_requests:0,trash:1,folder_imports:0,outbox:0,app_meta:1,audit_log:1203,versions:1});
  assert.deepEqual(r.skipped,['an_unknown_table']);
  const st=await readStored(db);assert.equal(st.revision,42);assert.equal(st.body,body,'workspace identical, byte for byte');
  assert.deepEqual((await db.all('SELECT kind FROM history ORDER BY id')).map(x=>x.kind),['patch','patch'],'old full copies became patches');assert.ok(log.some(m=>/Converted 1 old undo step/.test(m)));
  const u=await db.get('SELECT * FROM users');assert.equal(u.is_admin,true);assert.equal(u.created_at,'2026-10-01T00:00:00.000Z');
  assert.equal((await db.get('SELECT principal_type FROM shares')).principal_type,'user','missing column gets its default');
  assert.equal((await db.get("SELECT count(*) n FROM app_meta WHERE key='instance'")).n,0,'the old lock record is not copied');
  const a=await db.get('SELECT * FROM audit_log WHERE id=7');assert.equal(a.before,'a�b','NUL characters replaced');assert.equal(a.summary,'Changed cell 6');
  await assert.rejects(db.exec("DELETE FROM audit_log WHERE id=1"),/append-only/);
  assert.equal((await db.get("INSERT INTO audit_log(at,action) VALUES (now(),'x') RETURNING id")).id,1204,'ids continue after the imported ones');
  assert.equal((await db.get('SELECT name FROM versions')).name,'Before import');
  await assert.rejects(importSqlite(file,{databaseUrl:url,log(){}}),/already has data/);
  const again=await importSqlite(file,{databaseUrl:url,replace:true,log(){}});assert.equal(again.ok,true,'--replace empties it first');
  assert.equal((await db.get('SELECT count(*) n FROM audit_log')).n,1203);
 }finally{await rm(dir,{recursive:true,force:true});}
});
