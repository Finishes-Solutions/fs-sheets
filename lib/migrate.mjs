// v0.15 J: database migrations. migrations/NNN_name.sql files run once each, in file-name order, each in
// its own transaction, recorded in schema_migrations. Safe to call on every start (and from several
// processes: a transaction-level advisory lock makes them take turns).
//
// Adding one: create migrations/NNN_what.sql with a number above the last (Part K: 010_files.sql).
// Never edit a migration that has shipped; add a new one.
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const MIGRATIONS_DIR=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','migrations');
const LOCK=827_115_001;// pg_advisory_xact_lock key for migrations

export async function migrationFiles(dir=MIGRATIONS_DIR){
 return (await readdir(dir)).filter(n=>/^\d{3,}_[\w.-]+\.sql$/.test(n)).sort((a,b)=>parseInt(a,10)-parseInt(b,10)||a.localeCompare(b));
}

// Returns the names applied by this call.
export async function migrate(db,{dir=MIGRATIONS_DIR,log=()=>{}}={}){
 await db.tx(async t=>{await t.query('SELECT pg_advisory_xact_lock($1)',[LOCK]);await t.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');});
 const applied=[];
 for(const name of await migrationFiles(dir)){
  const sql=await readFile(path.join(dir,name),'utf8');
  const done=await db.tx(async t=>{
   await t.query('SELECT pg_advisory_xact_lock($1)',[LOCK]);
   if(await t.get('SELECT 1 FROM schema_migrations WHERE name=?',[name]))return false;
   try{await t.exec(sql);}catch(e){e.message=`Migration ${name} failed: ${e.message}`;throw e;}
   await t.run('INSERT INTO schema_migrations(name) VALUES (?)',[name]);
   return true;
  });
  if(done){applied.push(name);log(`Database: applied ${name}`);}
 }
 return applied;
}
