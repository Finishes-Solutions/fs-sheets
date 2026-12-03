#!/usr/bin/env node
// v0.15 J: backups of the Docker stack (compose.yaml).
//   npm run backup                         -> backups/<time>/sheets.dump (pg_dump, custom format) + files.tar.gz
//   npm run backup -- --out /some/folder   another folder
//   npm run restore -- backups/<time>      puts both back (stops the app, replaces the database and files)
//
// pg_dump/pg_restore run inside the `db` container (same Postgres version as the data); the files volume
// is read/written by a throwaway busybox container. Settings: COMPOSE_PROJECT_NAME (default from
// compose.yaml: sheets), SHEETS_VOLUME_PREFIX (default sheets: volumes sheets-files, sheets-pgdata).
import {spawn} from 'node:child_process';
import {createWriteStream,createReadStream} from 'node:fs';
import {mkdir,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const prefix=process.env.SHEETS_VOLUME_PREFIX||'sheets',filesVolume=prefix+'-files';
const PGUSER='sheets',PGDB='sheets';

function run(cmd,args,{stdout=null,stdin=null,quiet=false}={}){
 return new Promise((resolve,reject)=>{
  const p=spawn(cmd,args,{cwd:root,stdio:[stdin?'pipe':'ignore',stdout?'pipe':(quiet?'ignore':'inherit'),'pipe']});
  let err='';p.stderr.on('data',b=>err+=b);
  if(stdout)p.stdout.pipe(stdout);
  if(stdin)stdin.pipe(p.stdin);
  p.on('error',reject);
  p.on('close',code=>code===0?resolve():reject(Error(`${cmd} ${args.slice(0,4).join(' ')} … failed (${code}): ${err.trim().slice(-500)}`)));
 });
}
const compose=(...a)=>['compose','-f','compose.yaml',...a];

export async function backup(out){
 const stamp=new Date().toISOString().replace(/[:.]/g,'-'),dir=path.resolve(out||path.join(root,'backups',stamp));
 await mkdir(dir,{recursive:true});
 const dump=path.join(dir,'sheets.dump');
 const file=createWriteStream(dump);
 await run('docker',compose('exec','-T','db','pg_dump','-U',PGUSER,'-d',PGDB,'-Fc','--no-owner'),{stdout:file});
 await new Promise(r=>file.end(r));
 await run('docker',['run','--rm','-v',filesVolume+':/data:ro','-v',dir+':/backup','busybox','tar','czf','/backup/files.tar.gz','-C','/data','.']);
 const info={at:new Date().toISOString(),database:(await stat(dump)).size,files:(await stat(path.join(dir,'files.tar.gz'))).size,volume:filesVolume};
 await writeFile(path.join(dir,'backup.json'),JSON.stringify(info,null,1));
 return {dir,...info};
}

export async function restore(dir){
 dir=path.resolve(dir);const dump=path.join(dir,'sheets.dump');await stat(dump);
 const hasFiles=await stat(path.join(dir,'files.tar.gz')).then(()=>true,()=>false);
 console.log('Stopping the app…');await run('docker',compose('stop','app'));
 console.log('Replacing the database…');
 await run('docker',compose('exec','-T','db','dropdb','-U',PGUSER,'--if-exists','--force',PGDB));
 await run('docker',compose('exec','-T','db','createdb','-U',PGUSER,PGDB));
 await run('docker',compose('exec','-T','db','pg_restore','-U',PGUSER,'-d',PGDB,'--no-owner','--exit-on-error'),{stdin:createReadStream(dump)});
 if(hasFiles){console.log('Replacing the files…');await run('docker',['run','--rm','-v',filesVolume+':/data','-v',dir+':/backup:ro','busybox','sh','-c','find /data -mindepth 1 -delete && tar xzf /backup/files.tar.gz -C /data && chown -R 1000:1000 /data']);}
 console.log('Starting the app…');await run('docker',compose('start','app'));
 return {dir,files:hasFiles};
}

const cmd=path.basename(process.argv[1]||'');
if(cmd==='backup.mjs'){
 const args=process.argv.slice(2),restoreDir=args[0]==='--restore'?args[1]:null,i=args.indexOf('--out');
 try{
  if(restoreDir){const r=await restore(restoreDir);console.log(`Restored from ${r.dir}${r.files?'':' (database only: no files.tar.gz)'}.`);}
  else{const r=await backup(i>=0?args[i+1]:null);console.log(`Backup saved in ${r.dir}\n  sheets.dump    ${(r.database/1048576).toFixed(1)} MB (pg_dump custom format)\n  files.tar.gz   ${(r.files/1048576).toFixed(1)} MB (volume ${r.volume})\nRestore with: npm run restore -- ${path.relative(process.cwd(),r.dir).startsWith('..')?r.dir:path.relative(process.cwd(),r.dir)}`);}
 }catch(e){console.error((restoreDir?'Restore':'Backup')+' failed: '+e.message);process.exit(1);}
}
