// v0.15 J: tests run against a real Postgres. Each test file (each server, each unit store) gets its own
// throwaway database on the server named by SHEETS_TEST_DATABASE_URL (default: the compose `db` service,
// docker compose up -d db). Databases are dropped when the test process finishes.
//
//   spawn('server.mjs',{env:{...process.env,...pgEnv(path.join(dir,'x.sqlite'))}})  // same key -> same database
//   const db=await testDb();                                                         // migrated, for unit tests
import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {openDatabase,createDatabaseIfMissing} from '../../lib/db.mjs';
import {migrate} from '../../lib/migrate.mjs';

export const TEST_SERVER_URL=process.env.SHEETS_TEST_DATABASE_URL||'postgres://sheets:sheets-local-dev@127.0.0.1:5433/sheets';
const names=new Set(),pools=new Set();
const urlFor=name=>{const u=new URL(TEST_SERVER_URL);u.pathname='/'+name;return u.toString();};

// A database URL for `key` (any string, e.g. the old SQLite path): the same key gives the same database, so a
// test can restart the server on it. The server creates it on start (SHEETS_CREATE_DATABASE=1).
export function testDatabaseUrl(key=randomUUID()){
 const name='sheets_t_'+createHash('sha256').update(String(key)+'\u0000'+process.pid).digest('hex').slice(0,20);
 names.add(name);return urlFor(name);
}
export const pgEnv=key=>({DATABASE_URL:testDatabaseUrl(key),SHEETS_CREATE_DATABASE:'1',SHEETS_PG_POOL:'4'});

// A fresh, migrated database for unit tests.
export async function testDb(key){
 const url=testDatabaseUrl(key);await createDatabaseIfMissing(url);
 const db=await openDatabase(url,{max:4});await migrate(db);pools.add(db);
 return db;
}

// A connection to the (existing) database for `key`, e.g. the one a test server created.
export async function openTestDb(key){const db=await openDatabase(testDatabaseUrl(key),{max:2});pools.add(db);return db;}

// Everything stored in the database for `key`, as text (every row of every table): for "never stored" checks.
export async function databaseText(key){
 const c=new pg.Client({connectionString:testDatabaseUrl(key)});await c.connect();
 try{
  const tables=(await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).rows.map(r=>r.table_name);
  let out='';for(const t of tables)for(const r of (await c.query(`SELECT row_to_json(x)::text AS j FROM ${pg.escapeIdentifier(t)} x`)).rows)out+=r.j+'\n';
  return out;
 }finally{await c.end().catch(()=>{});}
}

let cleaning=false;
export async function dropTestDatabases(){
 for(const db of pools)await db.close().catch(()=>{});pools.clear();
 if(!names.size)return;
 const u=new URL(TEST_SERVER_URL);u.pathname='/postgres';
 const c=new pg.Client({connectionString:u.toString()});
 try{await c.connect();for(const n of names)await c.query('DROP DATABASE IF EXISTS '+pg.escapeIdentifier(n)+' WITH (FORCE)').catch(()=>{});names.clear();}
 catch(e){console.error('Could not drop test databases: '+e.message);}
 finally{await c.end().catch(()=>{});}
}
process.on('beforeExit',()=>{if(cleaning)return;cleaning=true;dropTestDatabases().finally(()=>{cleaning=false;});});
