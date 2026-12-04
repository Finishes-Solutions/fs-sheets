import test from 'node:test';
import assert from 'node:assert/strict';
import {testDb} from './helpers/pg.mjs';// v0.15 J: a real Postgres database per store
import {openUserStore,hashPassword,verifyPassword,readCookie,sessionCookie,clearSessionCookie,matchPerson,upsertPerson,setAuditHook,cleanName} from '../lib/users.mjs';

const store=async(opts={})=>{const db=await testDb();return {db,users:await openUserStore(db,opts)};};
const audit=()=>{const log=[];setAuditHook(e=>log.push(e));return log;};

test('passwords are salted scrypt hashes and verify in constant time',async()=>{
 const a=await hashPassword('correct horse'),b=await hashPassword('correct horse');
 assert.match(a,/^scrypt\$16384\$8\$1\$/);assert.notEqual(a,b,'per-user salt');
 assert.equal(await verifyPassword('correct horse',a),true);assert.equal(await verifyPassword('Correct horse',a),false);
 assert.equal(await verifyPassword('x','garbage'),false);assert.equal(await verifyPassword('x',null),false);
});

test('cookies: HttpOnly, SameSite=Lax, Path=/, 30 days; parsing',()=>{
 const c=sessionCookie('abc');assert.match(c,/^sheets_session=abc; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/);
 assert.match(sessionCookie('abc',{secure:true}),/; Secure$/);assert.match(clearSessionCookie(),/Max-Age=0/);
 assert.equal(readCookie('a=1; sheets_session=tok%2B; b=2','sheets_session'),'tok+');assert.equal(readCookie('','sheets_session'),null);
});

test('setup creates the first admin once; login, sessions and logout',async()=>{
 const log=audit();const {db,users}=await store();
 assert.equal(users.usersExist(),false);
 await assert.rejects(users.setup({name:'Ada',email:'not-an-email',password:'password1'}),/valid email/);
 const ada=await users.setup({name:'Ada',email:'Ada@Example.com',password:'password1'});
 assert.deepEqual(Object.keys(ada).sort(),['email','id','isAdmin','name']);assert.equal(ada.isAdmin,true);
 await assert.rejects(users.setup({name:'Eve',email:'eve@example.com',password:'password1'}),e=>e.status===409);
 await assert.rejects(users.login({email:'ada@example.com',password:'nope',ip:'1.1.1.1'}),e=>e.status===401);
 await assert.rejects(users.login({email:'nobody@example.com',password:'nope',ip:'1.1.1.1'}),e=>e.status===401);
 const {user,token}=await users.login({email:'ADA@example.com',password:'password1',ip:'1.1.1.1',userAgent:'test'});
 assert.equal(user.id,ada.id);assert.equal((await users.session(token)).user.email,'Ada@Example.com');
 // Only the token's hash is stored.
 const row=await db.get('SELECT * FROM sessions');assert.notEqual(row.id,token);assert.equal(row.id.length,64);assert.equal(row.user_agent,'test');
 assert.equal(await users.session('forged'),null);assert.equal(await users.session(''),null);
 await users.logout(token);assert.equal(await users.session(token),null);
 assert.deepEqual(log.map(e=>e.action),['user.create','auth.login_failed','auth.login_failed','auth.login','auth.logout']);
 assert.ok(log.every(e=>e.at&&e.entityType==='user'));assert.ok(!JSON.stringify(log).includes('password1'),'audit never contains passwords');
 setAuditHook(null);
});

test('sessions expire after 30 days unless used, and slide when used',async()=>{
 let t=Date.parse('2026-01-01T00:00:00Z');const {users}=await store({now:()=>t});
 await users.setup({name:'Ada',email:'ada@example.com',password:'password1'});
 const {token}=await users.login({email:'ada@example.com',password:'password1'});
 t+=20*86400000;const s=await users.session(token);assert.ok(s);assert.equal(s.refreshed,true);
 t+=25*86400000;assert.ok(await users.session(token),'still valid 45 days after login because it was used at day 20');
 t+=31*86400000;assert.equal(await users.session(token),null);
});

test('login is rate limited per email and address',async()=>{
 let t=0;const {users}=await store({now:()=>t});await users.setup({name:'Ada',email:'ada@example.com',password:'password1'});
 for(let i=0;i<5;i++)await assert.rejects(users.login({email:'ada@example.com',password:'bad',ip:'9.9.9.9'}),e=>e.status===401);
 await assert.rejects(users.login({email:'ada@example.com',password:'password1',ip:'9.9.9.9'}),e=>e.status===429&&e.retryAfter>0);
 assert.ok(await users.login({email:'ada@example.com',password:'password1',ip:'8.8.8.8'}),'other addresses unaffected');
 t+=16*60000;assert.ok(await users.login({email:'ada@example.com',password:'password1',ip:'9.9.9.9'}),'pause ends');
});

test('admins create and update users; last admin and deactivation rules',async()=>{
 const log=audit();const {users}=await store();const ada=await users.setup({name:'Ada',email:'ada@example.com',password:'password1'});
 const people=[{id:'p-bob',name:'Bob',email:'bob@example.com'},{id:'p-cy',name:'Cy'}];
 const bob=await users.create({name:'Bob',email:'bob@example.com',password:'password2'},{by:ada,people});
 assert.equal(bob.id,'p-bob','keeps the People id (matched by email)');assert.equal(bob.provider,'password');assert.equal(bob.active,true);
 const cy=await users.create({name:'Cy',email:'cy@example.com',password:'password3'},{by:ada,people});assert.equal(cy.id,'p-cy','matched by name when that person has no email');
 await assert.rejects(users.create({name:'Bob',email:'other@example.com',password:'password2'},{people}),/different email|already exists/);
 await assert.rejects(users.create({name:'Bobby',email:'BOB@example.com',password:'password2'}),e=>e.status===409);
 await assert.rejects(users.create({name:'X[1]',email:'x@example.com',password:'password2'}),/brackets/);
 await assert.rejects(users.create({name:'Xavier',email:'x@example.com',password:'short'}),/at least 8/);
 const {token}=await users.login({email:'bob@example.com',password:'password2'});
 await assert.rejects(users.update(ada.id,{isAdmin:false}),e=>e.status===409);
 await assert.rejects(users.update(ada.id,{active:false}),e=>e.status===409);
 let r=await users.update(bob.id,{isAdmin:true},{by:ada});assert.equal(r.user.isAdmin,true);
 r=await users.update(ada.id,{isAdmin:false},{by:ada});assert.equal(r.user.isAdmin,false,'fine once another admin exists');
 r=await users.update(bob.id,{name:'Robert',email:'robert@example.com'},{by:ada});assert.deepEqual(r.changed,['name','email']);
 assert.equal((await users.session(token)).user.name,'Robert');
 r=await users.update(bob.id,{password:'newpassword'},{by:ada});assert.equal(await users.session(token),null,'password reset ends sessions');
 await users.login({email:'robert@example.com',password:'newpassword'});
 await users.update(cy.id,{active:false},{by:ada});await assert.rejects(users.login({email:'cy@example.com',password:'password3'}),e=>e.status===403);
 assert.equal(users.list().length,3);assert.equal(users.directory().length,2,'directory lists active users');
 assert.ok(log.some(e=>e.action==='user.update'&&e.details.fields.includes('isAdmin')));
 setAuditHook(null);
});

test('own password change keeps the current session and ends the others',async()=>{
 const {users}=await store();const ada=await users.setup({name:'Ada',email:'ada@example.com',password:'password1'});
 const a=(await users.login({email:'ada@example.com',password:'password1'})).token,b=(await users.login({email:'ada@example.com',password:'password1'})).token;
 await assert.rejects(users.changePassword(ada.id,'wrong','password2'),/current password/);
 await assert.rejects(users.changePassword(ada.id,'password1','short'),/at least 8/);
 await users.changePassword(ada.id,'password1','password2',{keepToken:a});
 assert.ok(await users.session(a));assert.equal(await users.session(b),null);
 await assert.rejects(users.login({email:'ada@example.com',password:'password1'}),e=>e.status===401);
});

test('shares: set, change, remove, list, validation and audit',async()=>{
 const log=audit();const {users}=await store();const ada=await users.setup({name:'Ada',email:'ada@example.com',password:'password1'});
 const bob=await users.create({name:'Bob',email:'bob@example.com',password:'password2'});
 await assert.rejects(users.setShare({userId:bob.id,resourceType:'portfolio',resourceId:'x',role:'viewer'}),/workspace, folder, sheet/);// ADM-07: folders, reports, dashboards and forms can be shared
 await assert.rejects(users.setShare({userId:bob.id,resourceType:'sheet',resourceId:'s1',role:'god'}),/Choose a role/);
 await assert.rejects(users.setShare({userId:'nobody',resourceType:'sheet',resourceId:'s1',role:'viewer'}),e=>e.status===404);
 const s=await users.setShare({userId:bob.id,resourceType:'sheet',resourceId:'s1',role:'viewer',by:ada});
 assert.deepEqual({...s,createdAt:'x'},{userId:bob.id,resourceType:'sheet',resourceId:'s1',role:'viewer',createdAt:'x',createdBy:ada.id});
 await users.setShare({userId:bob.id,resourceType:'sheet',resourceId:'s1',role:'editor',by:ada});await users.setShare({userId:bob.id,resourceType:'workspace',resourceId:'w1',role:'commenter',by:ada});
 assert.deepEqual(users.sharesFor(bob.id).map(x=>x.role).sort(),['commenter','editor']);
 assert.equal(users.listShares({resourceType:'sheet',resourceId:'s1'}).length,1);
 assert.equal(await users.setShare({userId:bob.id,resourceType:'sheet',resourceId:'s1',role:null,by:ada}),null);assert.equal(users.sharesFor(bob.id).length,1);
 assert.deepEqual(log.filter(e=>e.action.startsWith('share.')).map(e=>[e.action,e.after??e.before]),[['share.set','viewer'],['share.set','editor'],['share.set','commenter'],['share.remove','editor']]);
 setAuditHook(null);
});

test('SSO extension point signs in existing accounts of that provider only',async()=>{
 const {db,users}=await store();await users.setup({name:'Ada',email:'ada@example.com',password:'password1'});
 await assert.rejects(users.signInExternal({provider:'microsoft',email:'ada@example.com'}),e=>e.status===403);
 await db.run("UPDATE users SET provider='microsoft', password_hash=NULL");await users.load();
 const {token}=await users.signInExternal({provider:'microsoft',email:'ADA@example.com'});assert.ok(await users.session(token));
 await assert.rejects(users.login({email:'ada@example.com',password:'password1'}),e=>e.status===401,'no password sign-in for SSO accounts');
});

test('people sync helpers keep ids, names, emails and notification settings',()=>{
 const people=[{id:'p1',name:'Ann',email:'ann@example.com',notify:{digest:false}},{id:'p2',name:'Ben'}];
 assert.equal(matchPerson(people,{email:'ANN@example.com',name:'Whoever'}).id,'p1');
 assert.equal(matchPerson(people,{email:'ben@example.com',name:'ben'}).id,'p2');
 assert.equal(matchPerson(people,{email:'zed@example.com',name:'Zed'}),null);
 assert.throws(()=>matchPerson(people,{email:'other@example.com',name:'Ann'}),e=>e.status===409);
 let next=upsertPerson(people,{id:'p1',name:'Ann B',email:'annb@example.com'});
 assert.deepEqual(next[0],{id:'p1',name:'Ann B',email:'annb@example.com',notify:{digest:false}});assert.notEqual(next,people);assert.equal(people[0].name,'Ann');
 next=upsertPerson(next,{id:'u3',name:'Cat',email:'cat@example.com'});assert.deepEqual(next.at(-1),{id:'u3',name:'Cat',email:'cat@example.com'});
 assert.equal(upsertPerson(undefined,{id:'u',name:'U',email:'u@example.com'}).length,1);
 assert.equal(cleanName('  Ann   Lee '),'Ann Lee');
});
