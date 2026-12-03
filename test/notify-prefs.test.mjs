// v0.14 notify: per-user notification settings (pure helpers, the notify pipeline and the user store).
import test from 'node:test';
import assert from 'node:assert/strict';
import {testDb} from './helpers/pg.mjs';// v0.15 J
import {DEFAULT_NOTIFY,NOTIFY_KEYS,normalizeNotify,parseNotify,wantsEmail,wantsDigest,digestHourOf,kindPref} from '../lib/notify-prefs.mjs';
import {collectAssignments,dueDigests,emailsForItems,digestFor,prefsFor} from '../lib/notify.mjs';
import {openUserStore} from '../lib/users.mjs';
import {notifySummary,readNotifyForm} from '../public/notify-settings.mjs';

test('settings: defaults, lenient normalize, strict parse, kinds and pause', () => {
  assert.deepEqual(NOTIFY_KEYS,['mention','assignment','watch','request','reminder','accessRequests','formSubmissions'/* v0.16 P */]);assert.equal(kindPref('form'),'formSubmissions');assert.equal(wantsEmail({formSubmissions:false},'form'),false);
  assert.ok(NOTIFY_KEYS.includes('accessRequests'),'Part E sends access-request emails under this key');
  assert.deepEqual(normalizeNotify(null),{...DEFAULT_NOTIFY});
  assert.deepEqual(normalizeNotify({digest:false,junk:1,mention:'yes',digestHour:30}),{...DEFAULT_NOTIFY,digest:false});
  assert.equal(normalizeNotify({digestHour:'9'}).digestHour,9);
  const p=parseNotify({assignment:false,digestHour:6},{...DEFAULT_NOTIFY,watch:false});
  assert.equal(p.assignment,false);assert.equal(p.watch,false,'partial changes keep the rest');assert.equal(p.digestHour,6);
  assert.equal(parseNotify({digestHour:null},p).digestHour,null);
  assert.throws(()=>parseNotify({digestHour:24}),e=>e.status===400&&/0 to 23/.test(e.message));
  assert.throws(()=>parseNotify({digestHour:1.5}),/0 to 23/);
  assert.throws(()=>parseNotify({mention:'no'}),e=>e.status===400&&/true or false/.test(e.message));
  assert.throws(()=>parseNotify([]),/object/);
  assert.equal(kindPref('mention'),'mention');assert.equal(kindPref('assignment'),'assignment');assert.equal(kindPref('approval'),'request');assert.equal(kindPref('response'),'request');
  assert.equal(kindPref('access_request'),'accessRequests');assert.equal(kindPref('access'),'accessRequests');assert.equal(kindPref('notify'),'reminder');
  assert.equal(wantsEmail({},'watch'),true);assert.equal(wantsEmail({watch:false},'watch'),false);
  assert.equal(wantsEmail({paused:true},'mention'),false,'pause stops everything');assert.equal(wantsDigest({paused:true}),false);assert.equal(wantsDigest({digest:false}),false);
  assert.equal(digestHourOf({},8),8);assert.equal(digestHourOf({digestHour:17},8),17);
  assert.deepEqual(prefsFor({notify:{digest:false}}),{...DEFAULT_NOTIFY,digest:false});
});

test('emails and digests honour pause, assignments and access requests', () => {
  const state={people:[{id:'a',name:'Ann',email:'ann@example.com',notify:{assignment:false}},{id:'b',name:'Ben',email:'ben@example.com',notify:{paused:true}},{id:'c',name:'Cy',email:'cy@example.com',notify:{accessRequests:false}}],
    sheets:[{id:'s',name:'Plan',columns:[],rows:[]}],inbox:[]};
  const item=(to,kind)=>({id:to+kind,to,kind,by:'Zed',sheetId:'s',text:'x',at:new Date().toISOString(),read:false});
  const out=emailsForItems([item('Ann','assignment'),item('Ann','mention'),item('Ben','mention'),item('Cy','access_request'),item('Cy','assignment')],state);
  assert.deepEqual(out.map(m=>[m.person,m.kind]),[['Ann','mention'],['Cy','assignment']]);
  assert.equal(out[1].subject,'Zed assigned you in Plan');
  state.inbox=[item('Ben','mention')];assert.equal(digestFor(state.people[1],state),null,'paused: no digest');
});

test('assignments: newly named people get one item per sheet, never for their own edits', () => {
  const before={people:[{id:'p1',name:'Pat',email:'pat@example.com'},{id:'p2',name:'Lee'}],inbox:[],sheets:[{id:'s',name:'Plan',columns:[{id:'t',name:'Task',type:'text'},{id:'o',name:'Owner',type:'contact'},{id:'team',name:'Team',type:'people'}],rows:[
    {id:'r1',cells:{t:'Slab',o:'Lee',team:[]}},{id:'r2',cells:{t:'Roof',o:'',team:['Lee']}},{id:'r3',cells:{t:'Paint',o:'',team:[]}}]}]};
  const after=structuredClone(before);after.people=before.people;const rows=after.sheets[0].rows;
  rows[0].cells.o='pat@example.com';rows[1].cells.team=['Lee','Pat','Nobody'];rows[2].cells.o='Lee';
  rows.push({id:'r4',cells:{t:'New',o:'',team:['pat']}});
  assert.equal(collectAssignments(before,after,'Lee'),1,'Lee assigning Lee is not news');
  const it=after.inbox[0];assert.equal(it.to,'Pat');assert.equal(it.kind,'assignment');assert.match(it.text,/Lee assigned you to 3 rows in Plan, starting with “Slab”/);
  const again=structuredClone(after);assert.equal(collectAssignments(after,again,'Zed'),0,'no change, no item');
  const one=structuredClone(after);one.sheets[0].rows[2].cells.team=['Pat'];assert.equal(collectAssignments(after,one,'Zed'),1);assert.match(one.inbox.at(-1).text,/Zed assigned you to “Paint” in Plan/);
  // Unchanged sheets (same object) are skipped.
  const same={...after,inbox:[]};assert.equal(collectAssignments(after,same,'Zed'),0);
});

test('digests go out once a day, at each person\'s own hour', () => {
  const state={people:[{id:'a',name:'Ann',email:'ann@example.com',notify:{digestHour:6}},{id:'b',name:'Ben',email:'ben@example.com'},{id:'c',name:'Cy',email:'cy@example.com',notify:{digest:false}},{id:'d',name:'Di'}],sheets:[],inbox:[]};
  const now=new Date();now.setHours(6,30,0,0);const day=now.toLocaleDateString('en-CA');
  state.inbox=['Ann','Ben','Cy'].map((to,i)=>({id:'i'+i,to,text:'hello',at:new Date(now-3600000).toISOString(),read:false,sheetId:'x'}));
  const sent=new Map();const run=at=>dueDigests(state,{now:at,defaultHour:7,lastDay:k=>sent.get(k)});
  let due=run(now);assert.deepEqual(due.map(d=>d.key),['digest_day:a'],'Ann at 6, Ben waits for the default 7');assert.equal(due[0].message.to,'ann@example.com');
  for(const d of due)sent.set(d.key,d.day);assert.deepEqual(run(now),[],'once a day');
  const later=new Date(now);later.setHours(8);due=run(later);assert.deepEqual(due.map(d=>[d.key,!!d.message]),[['digest_day:b',true],['digest_day:c',false]],'digest off: the day is marked, nothing sent');
  sent.clear();sent.set('digest_day',day);assert.deepEqual(run(later),[],'the old global marker counts for today');
});

test('user store: notify_prefs column, seeded from People, set with audit, admin view; account rules', async () => {
  const db=await testDb();const events=[];let t=Date.parse('2026-01-01T09:00:00Z');
  const users=await openUserStore(db,{now:()=>t});const {setAuditHook}=await import('../lib/users.mjs');setAuditHook(e=>events.push(e));
  try{
    const admin=await users.setup({name:'Ada',email:'ada@example.com',password:'password-ada'});
    assert.equal(users.storedNotify(admin.id),null);assert.deepEqual(users.getNotify(admin.id,{watch:false}),{...DEFAULT_NOTIFY,watch:false},'falls back to the People entry');
    const bob=await users.create({name:'Bob',email:'bob@example.com',password:'password-bob'},{by:admin,people:[{id:'pb',name:'Bob',email:'bob@example.com',notify:{digest:false}}]});
    assert.equal(bob.id,'pb');assert.deepEqual(bob.notify,{...DEFAULT_NOTIFY,digest:false},'People choices carried onto the account');
    const next=await users.setNotify(bob.id,{paused:true,digestHour:5},{by:{id:bob.id,name:'Bob'}});
    assert.equal(next.paused,true);assert.equal(next.digest,false);assert.equal(next.digestHour,5);
    assert.deepEqual(users.list().find(u=>u.id===bob.id).notify,next);
    const ev=events.find(e=>e.action==='user.notify_update');assert.ok(ev);assert.deepEqual(ev.details.fields.sort(),['digestHour','paused']);
    assert.deepEqual(users.withStoredNotify().map(x=>x.id),['pb']);
    await assert.rejects(users.setNotify(bob.id,{digestHour:-1}),/0 to 23/);
    // Rate limit: whitespace and case don't give extra tries; a good sign-in clears the count.
    for(let i=0;i<4;i++)await assert.rejects(users.login({email:'bob@example.com',password:'x',ip:'1'}),/Wrong/);
    await users.login({email:'bob@example.com',password:'password-bob',ip:'1'});
    for(let i=0;i<4;i++)await assert.rejects(users.login({email:' BOB@example.com ',password:'x',ip:'1'}),/Wrong/);
    await assert.rejects(users.login({email:'bob@example.com',password:'x',ip:'1'}),/Wrong/);
    await assert.rejects(users.login({email:'bob@example.com',password:'password-bob',ip:'1'}),e=>e.status===429&&/15 minutes/.test(e.message));
    t+=10*60000;await assert.rejects(users.login({email:'bob@example.com',password:'password-bob',ip:'1'}),/5 minutes/);
    t+=5*60000+1000;await users.login({email:'bob@example.com',password:'password-bob',ip:'1'});
    // Can't deactivate yourself; resetting your own password keeps this session, ends the others.
    await assert.rejects(users.update(admin.id,{active:false},{by:admin}),e=>e.status===409);
    const a1=(await users.login({email:'ada@example.com',password:'password-ada',ip:'2'})).token,a2=(await users.login({email:'ada@example.com',password:'password-ada',ip:'3'})).token;
    await users.update(admin.id,{password:'new-password-ada'},{by:admin,keepToken:a1});
    assert.ok(await users.session(a1));assert.equal(await users.session(a2),null);
    const b1=(await users.login({email:'bob@example.com',password:'password-bob',ip:'4'})).token;
    await users.update(bob.id,{password:'reset-password'},{by:admin,keepToken:a1});assert.equal(await users.session(b1),null,'a reset signs them out everywhere');
  }finally{setAuditHook(null);}
});

test('client helpers: summary and form reading', () => {
  assert.deepEqual(notifySummary({paused:true,mention:false,digestHour:null},{defaultHour:7})[0],['All email','Paused']);
  const rows=Object.fromEntries(notifySummary({mention:false,digestHour:17}));assert.equal(rows.Mentions,'Off');assert.equal(rows.Assignments,'Email');assert.equal(rows['Daily digest'],'At 5:00 PM');
  assert.equal(Object.fromEntries(notifySummary({}))['Daily digest'],'At 7:00 AM (default)');
  const fd=new Map([['mention','on'],['digest','on'],['digestHour','9']]);const form={};const orig=globalThis.FormData;
  globalThis.FormData=class{constructor(){}get(k){return fd.has(k)?fd.get(k):null;}};
  try{assert.deepEqual(readNotifyForm(form),{paused:false,digest:true,mention:true,assignment:false,watch:false,request:false,reminder:false,accessRequests:false,formSubmissions:false/* v0.16 P */,digestHour:9});}finally{globalThis.FormData=orig;}
});
