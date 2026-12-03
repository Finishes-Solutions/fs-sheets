// v0.15 J: the Postgres connection (replaces node:sqlite). One pool per server; every query is async.
//
// SQL in the modules keeps SQLite's `?` placeholders; they are turned into Postgres' $1, $2, ... here
// (outside quoted strings), so statements read the same as before the port. Timestamps (timestamptz)
// come back as ISO strings like the TEXT columns they replace, and bigint counts/ids as numbers.
//
//   const db=await openDatabase(process.env.DATABASE_URL);
//   await db.get('SELECT * FROM users WHERE id=?',[id]);  db.all(...);  db.run(...) -> {changes}
//   await db.tx(async t=>{await t.run(...);});             // BEGIN ... COMMIT (ROLLBACK on error)
import pg from 'pg';

const iso=v=>v===null?null:new Date(v.includes('T')?v:v.replace(' ','T').replace(/([+-]\d\d)$/,'$1:00')).toISOString();
pg.types.setTypeParser(20,v=>v===null?null:Number(v));// int8: ids and counts fit in a double
pg.types.setTypeParser(1184,iso);// timestamptz -> "2026-12-03T10:00:00.000Z"
pg.types.setTypeParser(1114,v=>v===null?null:iso(v+'+00'));// timestamp (UTC) -> ISO

const cache=new Map();
// `?` -> `$n`, skipping '...' strings, "..." identifiers, $$...$$ bodies and -- comments.
export function toPg(sql){
 let out=cache.get(sql);if(out!==undefined)return out;
 let n=0,i=0;out='';
 while(i<sql.length){
  const c=sql[i];
  if(c==="'"||c==='"'){const j=sql.indexOf(c,i+1);const end=j<0?sql.length:j+1;out+=sql.slice(i,end);i=end;continue;}
  if(c==='$'&&sql[i+1]==='$'){const j=sql.indexOf('$$',i+2);const end=j<0?sql.length:j+2;out+=sql.slice(i,end);i=end;continue;}
  if(c==='-'&&sql[i+1]==='-'){const j=sql.indexOf('\n',i);const end=j<0?sql.length:j;out+=sql.slice(i,end);i=end;continue;}
  if(c==='?'){out+='$'+(++n);i++;continue;}
  out+=c;i++;
 }
 if(cache.size<2000)cache.set(sql,out);
 return out;
}

function api(runner){
 const q=(sql,params=[])=>runner.query(toPg(sql),params);
 return {
  query:q,
  all:async(sql,params)=>(await q(sql,params)).rows,
  get:async(sql,params)=>(await q(sql,params)).rows[0]||null,
  run:async(sql,params)=>{const r=await q(sql,params);return {changes:r.rowCount||0,rows:r.rows};},
  exec:sql=>runner.query(sql),// several statements, no parameters
 };
}

export function connectionInfo(url){
 try{const u=new URL(url);return `${u.hostname}:${u.port||5432}/${decodeURIComponent(u.pathname.slice(1))}`;}catch{return '(invalid DATABASE_URL)';}
}

// Creates the database named in `url` when it doesn't exist (connecting to the server's `postgres` database).
export async function createDatabaseIfMissing(url){
 const u=new URL(url),name=decodeURIComponent(u.pathname.slice(1));u.pathname='/postgres';
 const c=new pg.Client({connectionString:u.toString()});await c.connect();
 try{if(!(await c.query('SELECT 1 FROM pg_database WHERE datname=$1',[name])).rowCount)await c.query('CREATE DATABASE '+pg.escapeIdentifier(name));}
 catch(e){if(e.code!=='42P04'&&e.code!=='23505')throw e;}// created meanwhile by someone else
 finally{await c.end().catch(()=>{});}
}

// create: make the database first if it doesn't exist (SHEETS_CREATE_DATABASE=1; tests and first runs).
export async function openDatabase(url=process.env.DATABASE_URL,{max=Number(process.env.SHEETS_PG_POOL)||8,application='sheets',create=false}={}){
 if(!url)throw Error('DATABASE_URL is not set. Start Postgres (docker compose up -d db) and set DATABASE_URL, e.g. postgres://sheets:sheets-local-dev@127.0.0.1:5433/sheets');
 if(create){try{await createDatabaseIfMissing(url);}catch(e){throw Object.assign(Error(`Can't create the database at ${connectionInfo(url)}: ${e.message}`),{code:'SHEETS_DB_UNAVAILABLE',cause:e});}}
 // allowExitOnIdle: idle connections don't keep a script (or a test) alive; the server has its listener.
 const pool=new pg.Pool({connectionString:url,max,application_name:application,idleTimeoutMillis:30_000,allowExitOnIdle:true});
 pool.on('error',e=>console.error('Postgres connection error: '+e.message));
 try{await pool.query('SELECT 1');}
 catch(e){await pool.end().catch(()=>{});throw Object.assign(Error(`Can't reach Postgres at ${connectionInfo(url)}: ${e.message}`),{code:'SHEETS_DB_UNAVAILABLE',cause:e});}
 const db={...api(pool),pool,url,
  // Runs fn(t) in one transaction on one connection; t has the same query helpers.
  async tx(fn){
   const client=await pool.connect();
   try{
    await client.query('BEGIN');
    const t={...api(client),client,
     // A failure inside fn only rolls back to the savepoint; it is re-thrown.
     async savepoint(name,f){await client.query('SAVEPOINT '+name);try{const r=await f();await client.query('RELEASE SAVEPOINT '+name);return r;}catch(e){await client.query('ROLLBACK TO SAVEPOINT '+name);await client.query('RELEASE SAVEPOINT '+name);throw e;}}};
    const r=await fn(t);
    await client.query('COMMIT');return r;
   }catch(e){try{await client.query('ROLLBACK');}catch{}throw e;}
   finally{client.release();}
  },
  async close(){await pool.end();},
 };
 return db;
}

// Serializes async work: run(fn) waits for every earlier fn to finish (used for state saves, where the
// old synchronous code relied on Node running one save at a time).
export function createSerial(){
 let tail=Promise.resolve();
 return fn=>{const p=tail.then(()=>fn());tail=p.catch(()=>{});return p;};
}
