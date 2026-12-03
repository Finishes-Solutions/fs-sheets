#!/usr/bin/env node
// v0.15 J: applies pending migrations (migrations/NNN_*.sql) to DATABASE_URL. The server does this on every
// start too; this is for checking a database without starting Sheets.  npm run migrate [-- --status]
import {openDatabase,connectionInfo} from '../lib/db.mjs';
import {migrate,migrationFiles} from '../lib/migrate.mjs';

const url=process.env.DATABASE_URL;
try{
 const db=await openDatabase(url,{max:1,application:'sheets-migrate',create:process.env.SHEETS_CREATE_DATABASE==='1'});
 try{
  if(process.argv.includes('--status')){
   const done=new Set((await db.all("SELECT name FROM schema_migrations").catch(()=>[])).map(r=>r.name));
   for(const f of await migrationFiles())console.log((done.has(f)?'applied ':'pending ')+f);
  }else{
   const applied=await migrate(db,{log:m=>console.log(m)});
   console.log(applied.length?`${connectionInfo(url)}: ${applied.length} migration(s) applied.`:`${connectionInfo(url)}: up to date.`);
  }
 }finally{await db.close();}
}catch(e){console.error(e.message);process.exit(1);}
