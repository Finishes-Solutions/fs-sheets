// One server per database (v0.15 J: a Postgres advisory lock instead of a lock file next to SQLite).
//
// The server keeps one dedicated connection that holds a session-level advisory lock for as long as it
// runs; a second server on the same database can't take it and refuses to start, naming the computer
// that holds it (recorded in app_meta 'instance'). If that connection drops (database restarted, network
// gone), the lock may pass to someone else, so this server stops saving (lost) until restarted.
import os from 'node:os';
import pg from 'pg';

export const LOCK_KEY=827_115_000;
export const HEARTBEAT_MS=30_000;

const describe=info=>{try{const i=JSON.parse(info||'null');if(!i)return null;return i;}catch{return null;}};
export function lockConflict(holder,{host=os.hostname()}={}){
 if(!holder)return 'Sheets is already running on this database (another server holds its lock). Stop it first.';
 if(holder.host===host)return `Sheets is already running on this computer${holder.pid?` (process ${holder.pid})`:''}. Open http://localhost:${holder.port||4317} or stop that copy first.`;
 return `Sheets is already running on “${holder.host}” against this database (since ${holder.startedAt||'earlier'}). Stop it there first.`;
}

// url: DATABASE_URL. Returns {lost, release()}. Throws {code:'SHEETS_LOCKED'} when another server holds it.
export async function acquireLock(url,{port,host=os.hostname(),log=console,heartbeatMs=HEARTBEAT_MS}={}){
 const client=new pg.Client({connectionString:url,application_name:'sheets-lock'});
 await client.connect();
 const got=(await client.query('SELECT pg_try_advisory_lock($1) AS ok',[LOCK_KEY])).rows[0].ok;
 if(!got){
  let holder=null;try{holder=describe((await client.query("SELECT value FROM app_meta WHERE key='instance'")).rows[0]?.value);}catch{}
  await client.end().catch(()=>{});
  const e=Error(lockConflict(holder,{host}));e.code='SHEETS_LOCKED';throw e;
 }
 const mine={host,pid:process.pid,port,startedAt:new Date().toISOString()};
 try{await client.query("INSERT INTO app_meta(key,value) VALUES ('instance',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[JSON.stringify(mine)]);}catch{/* table not there yet: migrations run after */}
 let lost=null,released=false;
 const lose=why=>{if(lost||released)return;lost=`The connection that keeps this server the only one on the database was lost (${why}).`;log.error?.(lost+' This server stopped saving to protect your data; restart it.');};
 client.on('error',e=>lose(e.message));client.on('end',()=>lose('connection closed'));
 const timer=setInterval(()=>{client.query('SELECT 1').catch(e=>lose(e.message));},heartbeatMs);timer.unref();
 return {
  get lost(){return lost;},
  async record(){try{await client.query("INSERT INTO app_meta(key,value) VALUES ('instance',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[JSON.stringify(mine)]);}catch{}},
  async release(){if(released)return;released=true;clearInterval(timer);try{await client.query("DELETE FROM app_meta WHERE key='instance'");await client.query('SELECT pg_advisory_unlock($1)',[LOCK_KEY]);}catch{}await client.end().catch(()=>{});},
 };
}
