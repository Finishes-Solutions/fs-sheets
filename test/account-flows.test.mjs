import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
// v0.14 notify: account flows end to end over HTTP (notification settings, change password, sign out,
// admin create/edit/reset/deactivate/reactivate, lockout) against a real server with a fake SMTP server.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {diffState} from '../lib/state-patch.mjs';
import {DEFAULT_NOTIFY} from '../lib/notify-prefs.mjs';
import {fakeSmtp} from './helpers/fake-smtp.mjs';

async function start(t){
 const smtp=await fakeSmtp(),dir=await mkdtemp(path.join(os.tmpdir(),'fs-accounts-')),port=String(30000+Math.floor(Math.random()*9000));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(dir,'t.sqlite')),SHEETS_AUTO_BACKUP:'0',SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.port),SMTP_USER:'bot',SMTP_PASS:'secret',SMTP_FROM:'sheets@example.com',SMTP_SECURE:'0',SMTP_ALLOW_PLAIN:'1',SHEETS_DIGEST_HOUR:'23'},stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server startup timed out')),10000);proc.stdout.on('data',b=>{if(b.toString().includes('sheets is ready')){clearTimeout(timer);resolve();}});proc.on('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code));});});
 t.after(async()=>{proc.kill('SIGTERM');await once(proc,'exit').catch(()=>{});await smtp.close();await rm(dir,{recursive:true,force:true});});
 const url=`http://127.0.0.1:${port}`;
 const cookieOf=r=>(r.headers.get('set-cookie')||'').split(';')[0];
 const req=(route,{cookie='',body,method}={})=>fetch(url+route,{method:method||(body===undefined?'GET':'POST'),headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const json=async(route,opts)=>{const r=await req(route,opts);return {status:r.status,body:await r.json().catch(()=>null),r};};
 const login=async(email,password)=>{const r=await req('/api/auth/login',{body:{email,password}});assert.equal(r.status,200,'login '+email);return cookieOf(r);};
 const state=async cookie=>(await json('/api/state',{cookie})).body;
 const patch=(cookie,base,next,label='Edit')=>json('/api/patch',{cookie,body:{revision:base.revision,patch:diffState(base.state,next),label}});
 // Opens a live stream; resolves `closed` when the server ends it.
 const stream=async cookie=>{const res=await fetch(url+'/api/events',{headers:{Cookie:cookie}});assert.equal(res.status,200);const reader=res.body.getReader();
  const closed=(async()=>{try{for(;;){const {done}=await reader.read();if(done)return true;}}catch{return true;}})();return {closed,cancel:()=>reader.cancel().catch(()=>{})};};
 const within=(p,ms=3000)=>Promise.race([p,new Promise(r=>setTimeout(()=>r(false),ms))]);
 const audit=async(cookie,action)=>(await json('/api/audit?action='+action,{cookie})).body.entries;
 return {smtp,url,req,json,login,state,patch,stream,within,audit,cookieOf};
}

test('notification settings: get, save, mirror into People, enforced in saves, honoured by email',async t=>{
 const {smtp,json,login,state,patch,cookieOf,audit}=await start(t);
 assert.equal((await json('/api/auth/notifications')).status,401,'no accounts yet');
 let r=await json('/api/auth/setup',{body:{name:'Ada',email:'ada@example.com',password:'password-ada'}});const admin=cookieOf(r.r);
 assert.equal((await json('/api/auth/notifications')).status,401,'signed out');
 const bob=(await json('/api/admin/users',{cookie:admin,body:{name:'Bob',email:'bob@example.com',password:'password-bob'}})).body.user;
 assert.equal(bob.notify,null,'nothing stored yet');
 const bobC=await login('bob@example.com','password-bob');
 r=await json('/api/auth/notifications',{cookie:bobC});assert.equal(r.status,200);
 assert.deepEqual(r.body,{prefs:{...DEFAULT_NOTIFY},email:'bob@example.com',emailEnabled:true,defaultDigestHour:23});
 assert.equal((await json('/api/auth/notifications',{cookie:bobC,body:{prefs:{digestHour:99}}})).status,400);
 assert.equal((await json('/api/auth/notifications',{cookie:bobC,body:{prefs:{mention:'off'}}})).status,400);
 assert.equal((await json('/api/auth/notifications',{cookie:bobC,method:'PUT',body:{}})).status,405);
 r=await json('/api/auth/notifications',{cookie:bobC,body:{prefs:{mention:false,digestHour:8}}});assert.equal(r.status,200,JSON.stringify(r.body));
 const want={...DEFAULT_NOTIFY,mention:false,digestHour:8};assert.deepEqual(r.body.prefs,want);
 assert.deepEqual((await json('/api/auth/notifications',{cookie:bobC})).body.prefs,want,'stored');
 let s=await state(admin);assert.deepEqual(s.state.people.find(p=>p.id===bob.id).notify,want,'mirrored into state.people');
 assert.deepEqual((await json('/api/admin/users',{cookie:admin})).body.users.find(u=>u.id===bob.id).notify,want,'admin sees them (read-only)');
 assert.equal((await audit(admin,'user.notify_update')).length,1);
 // Someone else (or an old People dialog) writing Bob's notify is overruled by the account's settings.
 {const next=structuredClone(s.state);next.people.find(p=>p.id===bob.id).notify={mention:true};r=await patch(admin,s,next,'People');assert.equal(r.status,200);}
 s=await state(admin);assert.deepEqual(s.state.people.find(p=>p.id===bob.id).notify,want,'account settings win');
 // Emails: an assignment (Owner contact column) emails Bob; a mention doesn't (he turned mentions off).
 const sheet=s.state.sheets[0],owner=sheet.columns.find(c=>c.name==='Owner').id;
 assert.equal((await json('/api/shares/sheet/'+sheet.id,{cookie:admin,body:{userId:bob.id,role:'viewer'}})).status,200);s=await state(admin);// review 4 CEL-04: mentions reach only people who can open the sheet
 {const next=structuredClone(s.state),sh=next.sheets[0];sh.rows[0].cells[owner]='Bob';sh.rows[1].comments.push({id:'c1',text:'@[Bob] look',by:'Ada',at:new Date().toISOString(),mentions:[bob.id]});r=await patch(admin,s,next,'Assign');assert.equal(r.status,200);}
 for(let i=0;i<50&&smtp.messages.length<1;i++)await new Promise(x=>setTimeout(x,100));await new Promise(x=>setTimeout(x,300));
 assert.deepEqual(smtp.messages.map(m=>[m.to,smtp.subject(m)]),[['bob@example.com','Ada assigned you in '+sheet.name]]);
 s=await state(admin);assert.ok(s.state.inbox.some(i=>i.to==='Bob'&&i.kind==='mention'),'the inbox still gets the mention');
 // Pause all: nothing is emailed.
 assert.equal((await json('/api/auth/notifications',{cookie:bobC,body:{paused:true}})).body.prefs.paused,true,'flat body works too');
 s=await state(admin);{const next=structuredClone(s.state);next.sheets[0].rows[2].cells[owner]='Bob';assert.equal((await patch(admin,s,next,'Assign 2')).status,200);}
 await new Promise(x=>setTimeout(x,800));assert.equal(smtp.messages.length,1,'paused');
 // Bob's own People entry can change only through the settings (his old dialog write is overruled, not refused).
 let b=await state(bobC);{const next=structuredClone(b.state);next.people.find(p=>p.id===bob.id).notify={paused:false};r=await patch(bobC,b,next,'Mine');assert.equal(r.status,200,JSON.stringify(r.body));}
 b=await state(bobC);assert.equal(b.state.people.find(p=>p.id===bob.id).notify.paused,true);
});

test('account flows: change password, sign out, create, edit, reset, deactivate, reactivate, lockout',async t=>{
 const {json,req,login,state,stream,within,audit,cookieOf}=await start(t);
 let r=await json('/api/auth/setup',{body:{name:'Ada',email:'ada@example.com',password:'password-ada'}});const admin=cookieOf(r.r);
 // ---- Admin creates a user: validation and permissions.
 const mk=body=>json('/api/admin/users',{cookie:admin,body});
 assert.equal((await mk({name:'Bob',email:'not-an-email',password:'password-bob'})).status,400);
 assert.match((await mk({name:'Bob',email:'bob@example.com',password:'short'})).body.error,/8 characters/);
 assert.equal((await mk({name:'',email:'bob@example.com',password:'password-bob'})).status,400);
 r=await mk({name:'Bob',email:'bob@example.com',password:'password-bob'});assert.equal(r.status,200);const bob=r.body.user;
 assert.deepEqual([bob.name,bob.email,bob.isAdmin,bob.active],['Bob','bob@example.com',false,true]);
 assert.equal((await mk({name:'Robert',email:'BOB@example.com',password:'password-bob'})).status,409,'email taken');
 assert.equal((await mk({name:'bob',email:'other@example.com',password:'password-bob'})).status,409,'name taken');
 const carol=(await mk({name:'Carol',email:'carol@example.com',password:'password-carol'})).body.user;
 const bob1=await login('bob@example.com','password-bob');
 assert.equal((await json('/api/admin/users',{cookie:bob1,body:{name:'Eve',email:'eve@example.com',password:'password-eve'}})).status,403,'members cannot create users');
 assert.equal((await json('/api/admin/users/'+carol.id,{cookie:bob1,body:{active:false}})).status,403,'members cannot edit users');

 // ---- Change password: wrong current, too short, then success; this session stays, others end.
 const bob2=await login('bob@example.com','password-bob');const live2=await stream(bob2);
 assert.match((await json('/api/auth/password',{cookie:bob1,body:{current:'nope',next:'brand new pass'}})).body.error,/current password/);
 assert.match((await json('/api/auth/password',{cookie:bob1,body:{current:'password-bob',next:'short'}})).body.error,/8 characters/);
 assert.equal((await json('/api/auth/password',{body:{current:'password-bob',next:'brand new pass'}})).status,401,'needs a session');
 assert.equal((await json('/api/auth/password',{cookie:bob1,body:{current:'password-bob',next:'brand new pass'}})).status,200);
 assert.equal((await req('/api/state',{cookie:bob1})).status,200,'this device stays signed in');
 assert.equal((await req('/api/state',{cookie:bob2})).status,401,'other devices are signed out');
 assert.equal(await within(live2.closed),true,'and their live stream ends');
 assert.equal((await json('/api/auth/login',{body:{email:'bob@example.com',password:'password-bob'}})).status,401,'old password no longer works');
 await login('bob@example.com','brand new pass');

 // ---- Sign out: cookie cleared, session gone, audited.
 const bob3=await login('bob@example.com','brand new pass');
 r=await req('/api/auth/logout',{cookie:bob3,body:{}});assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/sheets_session=;.*Max-Age=0/);
 assert.equal((await req('/api/state',{cookie:bob3})).status,401);assert.deepEqual((await json('/api/auth/me',{cookie:bob3})).body,{user:null,needsSetup:false});
 assert.equal((await req('/api/state',{cookie:bob1})).status,200,'signing out one session leaves the others');
 assert.ok((await audit(admin,'auth.logout')).some(e=>e.userName==='Bob'));

 // ---- Edit: name and email sync into People; duplicates refused.
 r=await json('/api/admin/users/'+bob.id,{cookie:admin,body:{name:'Bobby',email:'bobby@example.com'}});assert.equal(r.status,200);assert.equal(r.body.user.name,'Bobby');
 let s=await state(admin);assert.deepEqual((({name,email})=>({name,email}))(s.state.people.find(p=>p.id===bob.id)),{name:'Bobby',email:'bobby@example.com'});
 assert.equal((await json('/api/admin/users/'+bob.id,{cookie:admin,body:{email:'carol@example.com'}})).status,409);
 assert.equal((await json('/api/admin/users/'+bob.id,{cookie:admin,body:{name:'Carol'}})).status,409);
 assert.equal((await json('/api/admin/users/nope',{cookie:admin,body:{name:'X'}})).status,404);
 assert.equal((await json('/api/auth/me',{cookie:bob1})).body.user.name,'Bobby','the signed-in session sees the new name');

 // ---- Reset password: every session of that user ends (live streams too); the new password works.
 const bob4=await login('bobby@example.com','brand new pass');const live1=await stream(bob1);
 assert.match((await json('/api/admin/users/'+bob.id,{cookie:admin,body:{password:'short'}})).body.error,/8 characters/);
 assert.equal((await json('/api/admin/users/'+bob.id,{cookie:admin,body:{password:'reset password 1'}})).status,200);
 for(const c of [bob1,bob4])assert.equal((await req('/api/state',{cookie:c})).status,401,'signed out everywhere');
 assert.equal(await within(live1.closed),true,'live stream closed on reset');
 assert.equal((await json('/api/auth/login',{body:{email:'bobby@example.com',password:'brand new pass'}})).status,401);
 const bob5=await login('bobby@example.com','reset password 1');
 assert.ok((await audit(admin,'user.update')).some(e=>/password/.test(e.summary)));
 // An admin resetting their own password keeps their current session (other sessions end).
 const admin2=await login('ada@example.com','password-ada');
 assert.equal((await json('/api/admin/users/'+(await json('/api/auth/me',{cookie:admin})).body.user.id,{cookie:admin,body:{password:'new admin pass'}})).status,200);
 assert.equal((await req('/api/state',{cookie:admin})).status,200);assert.equal((await req('/api/state',{cookie:admin2})).status,401);

 // ---- Deactivate: sessions and live streams end, sign-in refused; you can't deactivate yourself.
 const live5=await stream(bob5);
 const adaId=(await json('/api/auth/me',{cookie:admin})).body.user.id;
 assert.equal((await json('/api/admin/users/'+adaId,{cookie:admin,body:{active:false}})).status,409,'not yourself');
 r=await json('/api/admin/users/'+bob.id,{cookie:admin,body:{active:false}});assert.equal(r.status,200);assert.equal(r.body.user.active,false);
 assert.equal((await req('/api/state',{cookie:bob5})).status,401);assert.equal(await within(live5.closed),true);
 r=await json('/api/auth/login',{body:{email:'bobby@example.com',password:'reset password 1'}});assert.equal(r.status,403);assert.match(r.body.error,/deactivated/);
 assert.ok(!(await json('/api/users',{cookie:admin})).body.users.some(u=>u.id===bob.id),'hidden from share pickers');
 // ---- Reactivate: can sign in again with the same password.
 assert.equal((await json('/api/admin/users/'+bob.id,{cookie:admin,body:{active:true}})).body.user.active,true);
 const bob6=await login('bobby@example.com','reset password 1');assert.equal((await req('/api/state',{cookie:bob6})).status,200);

 // ---- Lockout: 5 wrong passwords in 10 minutes locks that email from this address, even with the right one.
 for(let i=0;i<4;i++)assert.equal((await json('/api/auth/login',{body:{email:'carol@example.com',password:'wrong'+i}})).status,401);
 assert.equal((await json('/api/auth/login',{body:{email:' Carol@Example.com ',password:'wrong'}})).status,401);
 r=await json('/api/auth/login',{body:{email:'carol@example.com',password:'password-carol'}});assert.equal(r.status,429);assert.match(r.body.error,/Too many wrong passwords. Try again in 15 minutes/);
 assert.ok(Number(r.r.headers.get('retry-after'))>800);
 assert.equal((await json('/api/auth/login',{body:{email:'carol@example.com ',password:'password-carol'}})).status,429,'spaces don’t get around it');
 await login('bobby@example.com','reset password 1');// other accounts from the same address still sign in
 assert.ok((await audit(admin,'auth.login_failed')).length>=5);
});
