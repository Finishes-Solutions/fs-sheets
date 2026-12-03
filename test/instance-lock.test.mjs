// v0.15 J: one server per database, through a Postgres advisory lock (was a lock file beside SQLite).
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {lockConflict,acquireLock} from '../lib/instance-lock.mjs';
import {pgEnv,testDb,testDatabaseUrl} from './helpers/pg.mjs';

test('conflict messages name where Sheets is running', () => {
  assert.match(lockConflict({host:'laptop',pid:1,port:4317,startedAt:'2026-11-03T11:59:30Z'},{host:'desktop'}),/already running on “laptop”/);
  assert.match(lockConflict({host:'desktop',pid:42,port:4400},{host:'desktop'}),/already running on this computer \(process 42\).*localhost:4400/);
  assert.match(lockConflict(null,{host:'desktop'}),/already running on this database/);
});

test('acquire holds the lock, a second acquire is refused, release frees it, a dropped connection is detected', async () => {
  const db=await testDb('lock-unit'),url=testDatabaseUrl('lock-unit'),errors=[];
  const a=await acquireLock(url,{port:1,host:'mac-a',heartbeatMs:50,log:{error:m=>errors.push(m)}});
  assert.equal(JSON.parse((await db.get("SELECT value FROM app_meta WHERE key='instance'")).value).host,'mac-a','who holds it is recorded');
  await assert.rejects(acquireLock(url,{port:2,host:'mac-b'}),e=>e.code==='SHEETS_LOCKED'&&/“mac-a”/.test(e.message));
  await a.release();
  const b=await acquireLock(url,{port:2,host:'mac-b',heartbeatMs:50,log:{error:m=>errors.push(m)}});
  assert.equal(b.lost,null);
  // The database drops the lock's connection: the server must stop saving.
  await db.run("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name='sheets-lock' AND datname=current_database()");
  for(let i=0;i<40&&!b.lost;i++)await new Promise(r=>setTimeout(r,50));
  assert.match(b.lost||'',/connection that keeps this server the only one/);assert.ok(errors.length);
  await b.release();
});

test('a second server on the same database refuses to start', async () => {
  const env=pgEnv('lock-e2e');
  const start=port=>spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),...env,SHEETS_AUTO_BACKUP:'0'},stdio:['ignore','pipe','pipe']});
  const a=start(46900+Math.floor(Math.random()*500));
  try{
    await new Promise((ok,bad)=>{a.stdout.on('data',b=>{if(String(b).includes('ready'))ok();});a.on('exit',c=>bad(Error('exit '+c)));});
    const b=start(47500+Math.floor(Math.random()*500));let err='';b.stderr.on('data',x=>err+=x);
    const [code]=await once(b,'exit');
    assert.equal(code,1);assert.match(err,/already running on this computer/);
  }finally{a.kill('SIGTERM');await once(a,'exit').catch(()=>{});}
});
