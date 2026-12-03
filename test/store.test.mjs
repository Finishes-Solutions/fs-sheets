import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {packState,readStored,writeState,writePacked,PLACEHOLDER} from '../lib/store.mjs';
import * as legacy from '../lib/sqlite-legacy.mjs';
import {testDb} from './helpers/pg.mjs';

const sample=()=>({schemaVersion:1,workspaces:[{id:'w',name:'W'}],folders:[],sheets:[
  {id:'s1',name:'Budget',rows:[{id:'r1',cells:{a:'"sheets":"'+PLACEHOLDER+'" typed by a user'}}]},
  {id:'s2',name:'Second',rows:[]}],reports:[],activity:[]});

test('packed text is byte-identical to JSON.stringify, even when a cell contains the placeholder text', () => {
  const s=sample();assert.equal(packState(s).body,JSON.stringify(s));
  assert.equal(legacy.packState(s).body,JSON.stringify(s),'the SQLite edition packs the same way');
});

// ---- v0.15 J: Postgres ----
test('Postgres: saves rewrite only the sheets that changed and drop deleted sheets', async () => {
  const db=await testDb();
  let w=await db.tx(t=>writeState(t,7,sample()));assert.equal(w.written,2);
  let r=await readStored(db);assert.equal(r.revision,7);assert.equal(r.body,JSON.stringify(sample()));
  const next=sample();next.sheets[1].name='Renamed';
  w=await db.tx(t=>writePacked(t,8,packState(next),r.known));
  assert.equal(w.written,1);
  next.sheets.pop();
  await db.tx(t=>writeState(t,9,next,w.known));
  assert.equal((await db.get('SELECT count(*) n FROM sheet_store')).n,1);
  r=await readStored(db);assert.equal(r.body,JSON.stringify(next));assert.equal(r.revision,9);
});

test('Postgres: sheet order is preserved, a failed transaction leaves the workspace as it was, and a missing sheet row is reported', async () => {
  const db=await testDb();
  await db.tx(t=>writeState(t,1,sample()));
  const s=sample();s.sheets.reverse();await db.tx(t=>writeState(t,2,s));
  assert.equal((await readStored(db)).body,JSON.stringify(s));
  const changed=structuredClone(s);changed.sheets[0].name='Never saved';
  await assert.rejects(db.tx(async t=>{await writeState(t,3,changed);throw Error('boom');}),/boom/);
  const back=await readStored(db);assert.equal(back.revision,2);assert.equal(back.body,JSON.stringify(s),'rolled back');
  await db.run("DELETE FROM sheet_store WHERE id='s2'");
  await assert.rejects(readStored(db),/missing sheet s2/);
});

// ---- The SQLite edition's format (read by scripts/import-sqlite.mjs) ----
const legacyDb=state=>{const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT NOT NULL)');db.prepare('INSERT INTO state VALUES (1,7,?)').run(JSON.stringify(state));return db;};

test('SQLite edition: migration backs up first, converts, and reads back identical text', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'store-'));
  try{
    const s=sample(),db=legacyDb(s);
    const m=await legacy.migrateToSheetStore(db,{backupRoot:dir});
    assert.equal(m.migrated,true);assert.equal(m.sheets,2);assert.ok(legacy.isSplit(db));
    const r=legacy.readStored(db);assert.equal(r.revision,7);assert.equal(r.body,JSON.stringify(s));
    const b=new DatabaseSync(m.backupFile,{readOnly:true});
    assert.equal(b.prepare('SELECT body FROM state').get().body,JSON.stringify(s),'backup holds the original single-row text');b.close();
    assert.equal((await legacy.migrateToSheetStore(db,{backupRoot:dir})).migrated,false,'second run is a no-op');
    assert.equal((await readdir(dir)).length,1);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('SQLite edition: single-row and split databases read back the same text', async () => {
  const s=sample(),single=legacyDb(s);
  assert.equal(legacy.readStored(single).body,JSON.stringify(s),'single-row format');
  const split=legacyDb(s);await legacy.migrateToSheetStore(split,{});
  split.prepare("DELETE FROM sheet_store WHERE id='s2'").run();
  assert.throws(()=>legacy.readStored(split),/missing sheet s2/);
});
