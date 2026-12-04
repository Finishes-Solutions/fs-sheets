// v0.13 Part A: accounts, sessions and shares. All identity logic lives here so Microsoft 365
// (Entra ID) SSO can be added later as another `provider` beside 'password' (see signInExternal).
// Passwords: scrypt with a per-user salt, constant-time compare. Sessions: a random 32-byte token in
// an HttpOnly cookie; only its SHA-256 is stored. Shares: Smartsheet-style roles on a workspace or sheet.
import {randomBytes,randomUUID,scrypt as scryptCb,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {normalizeNotify,parseNotify} from './notify-prefs.mjs';// v0.14 notify
import {createSerial} from './db.mjs';// v0.15 J
const scrypt=promisify(scryptCb);

export const SESSION_COOKIE='sheets_session';
export const SESSION_DAYS=30;
export const ROLES=['viewer','commenter','editor','admin','owner'];
export const RESOURCE_TYPES=['workspace','sheet','folder','report','dashboard','form'];// ADM-07: + items shared on their own
const DAY=86400000;

// Audit hook: Part B wires this to audit.log (setAuditHook(audit.log)). Entries use the audit_log
// field names in camelCase: {at,action,userId,userName,entityType,entityId,summary,details,ip}.
let auditHook=()=>{};
export function setAuditHook(fn){auditHook=typeof fn==='function'?fn:()=>{};}
export function onAuditEvent(entry){try{auditHook({at:new Date().toISOString(),...entry});}catch(e){console.error('Audit hook failed: '+e.message);}}

export const httpError=(status,message)=>Object.assign(Error(message),{status});
const EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function cleanName(v){const n=String(v??'').trim().replace(/\s+/g,' ');if(!n||n.length>80)throw httpError(400,'Enter a name (up to 80 characters).');if(/[\[\],]/.test(n))throw httpError(400,'Use a name without brackets or commas.');return n;}
export function cleanEmail(v){const e=String(v??'').trim();if(e.length>200||!EMAIL.test(e))throw httpError(400,'Enter a valid email address.');return e;}
export function checkPassword(v){const p=String(v??'');if(p.length<8)throw httpError(400,'Use a password of at least 8 characters.');if(p.length>256)throw httpError(400,'That password is too long.');return p;}

// ---- Passwords ----
const N=16384,R=8,P=1,KEYLEN=64;
export async function hashPassword(password){const salt=randomBytes(16);const key=await scrypt(String(password),salt,KEYLEN,{N,r:R,p:P});return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;}
export async function verifyPassword(password,stored){
 const parts=String(stored||'').split('$');if(parts.length!==6||parts[0]!=='scrypt')return false;
 const [,n,r,p,salt,hash]=parts,want=Buffer.from(hash,'base64');
 try{const got=await scrypt(String(password),Buffer.from(salt,'base64'),want.length,{N:Number(n),r:Number(r),p:Number(p),maxmem:256*Number(n)*Number(r)});return got.length===want.length&&timingSafeEqual(got,want);}catch{return false;}
}
let dummyHash=null;// verified against when the email is unknown, so timing does not reveal which emails exist
const dummy=async()=>dummyHash||=await hashPassword(randomBytes(12).toString('hex'));

// ---- Cookies ----
export function readCookie(header,name){for(const part of String(header||'').split(/;\s*/)){const i=part.indexOf('=');if(i>0&&part.slice(0,i)===name){try{return decodeURIComponent(part.slice(i+1));}catch{return null;}}}return null;}
export const sessionCookie=(token,{secure=false}={})=>`${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS*86400}${secure?'; Secure':''}`;
export const clearSessionCookie=({secure=false}={})=>`${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure?'; Secure':''}`;
const tokenHash=token=>createHash('sha256').update(String(token)).digest('hex');

const storedNotify=u=>{if(!u?.notify_prefs)return null;try{return normalizeNotify(JSON.parse(u.notify_prefs));}catch{return null;}};

export const publicUser=u=>u&&{id:u.id,email:u.email,name:u.name,isAdmin:!!u.is_admin};
export const adminUser=u=>u&&{id:u.id,email:u.email,name:u.name,isAdmin:!!u.is_admin,active:!!u.active,provider:u.provider,createdAt:u.created_at,lastLoginAt:u.last_login_at||null,notify:storedNotify(u)/* v0.14 notify: null = not set on the account yet */};
export const shareOut=s=>s&&{userId:s.user_id,resourceType:s.resource_type,resourceId:s.resource_id,role:s.role,createdAt:s.created_at,createdBy:s.created_by||null};

// People sync. A new account reuses the id of the People entry with the same email (or, failing that,
// the same name when that entry has no other email), so mentions, people columns and inboxes keep working.
export function matchPerson(people,{email,name}){
 const list=Array.isArray(people)?people:[],lc=v=>String(v||'').toLowerCase();
 const byEmail=list.find(p=>p.email&&lc(p.email)===lc(email));if(byEmail)return byEmail;
 const byName=list.find(p=>lc(p.name)===lc(name));if(!byName)return null;
 if(byName.email&&lc(byName.email)!==lc(email))throw httpError(409,`“${byName.name}” is already in People with a different email (${byName.email}). Use that email, or a different name.`);
 return byName;
}
// Returns a new people array with the user's entry added or updated (same id, name, email; notify kept).
export function upsertPerson(people,user){
 const list=Array.isArray(people)?people.slice():[],lc=v=>String(v||'').toLowerCase();
 let i=list.findIndex(p=>p.id===user.id);if(i<0)i=list.findIndex(p=>p.email&&lc(p.email)===lc(user.email));
 const prev=i>=0?list[i]:null,person={...(prev||{}),id:user.id,name:user.name,email:user.email};if(!person.notify)delete person.notify;
 if(i>=0)list[i]=person;else list.push(person);return list;
}

// ---- v0.15 J: shares (people and groups), kept in memory ----
// Permission checks read shares on every request, synchronously (filtering a workspace, checking a
// save), so the shares table is loaded once and mirrored here: reads come from memory, every change is
// written to Postgres first and applied to the mirror after it commits. Only one server runs per
// database (lib/instance-lock.mjs), so the mirror is the truth. lib/groups.mjs, lib/access-http.mjs and
// lib/trash.mjs change shares through this object only.
export async function createShareTable(db){
 let rows=[];
 const key=s=>s.user_id+'\u0001'+s.resource_type+'\u0001'+s.resource_id;
 const byCreated=(a,b)=>a.created_at<b.created_at?-1:a.created_at>b.created_at?1:0;
 const load=async()=>{rows=(await db.all('SELECT user_id,resource_type,resource_id,role,created_at,created_by,principal_type FROM shares ORDER BY created_at')).map(r=>({...r}));};
 await load();
 const t=db;// writes go through the pool unless a transaction is passed
 return {
  load,
  // Rows matching every given field, oldest first (copies).
  where:(f={})=>rows.filter(s=>Object.entries(f).every(([k,v])=>s[k]===v)).sort(byCreated).map(s=>({...s})),
  one:(f)=>{const s=rows.find(s=>Object.entries(f).every(([k,v])=>s[k]===v));return s?{...s}:null;},
  // Insert, or change the role of an existing share (created_at/created_by kept).
  async put(s,tx=t){
   await tx.run('INSERT INTO shares(user_id,resource_type,resource_id,role,created_at,created_by,principal_type) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id,resource_type,resource_id) DO UPDATE SET role=excluded.role',[s.user_id,s.resource_type,s.resource_id,s.role,s.created_at,s.created_by??null,s.principal_type||'user']);
   const i=rows.findIndex(x=>key(x)===key(s));if(i>=0)rows[i]={...rows[i],role:s.role};else rows.push({created_by:null,principal_type:'user',...s});
  },
  // Insert unless that principal already has a share on the resource (restoring from Trash).
  async insertIgnore(s,tx=t){
   const r=await tx.run('INSERT INTO shares(user_id,resource_type,resource_id,role,created_at,created_by,principal_type) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',[s.user_id,s.resource_type,s.resource_id,s.role,s.created_at||new Date().toISOString(),s.created_by??null,s.principal_type||'user']);
   if(r.changes&&!rows.some(x=>key(x)===key(s)))rows.push({user_id:s.user_id,resource_type:s.resource_type,resource_id:s.resource_id,role:s.role,created_at:s.created_at||new Date().toISOString(),created_by:s.created_by??null,principal_type:s.principal_type||'user'});
   return r.changes;
  },
  // Deletes the rows matching every given field; returns how many.
  async drop(f,tx=t){
   const cols=Object.keys(f);if(!cols.length)throw Error('drop() needs a filter');
   const r=await tx.run(`DELETE FROM shares WHERE ${cols.map(c=>c+'=?').join(' AND ')}`,cols.map(c=>f[c]));
   rows=rows.filter(s=>!cols.every(c=>s[c]===f[c]));return r.changes;
  },
 };
}

export function createUserStore(db,{now=()=>Date.now(),secureCookies=false,shares}={}){
 // Accounts are mirrored in memory like shares (createShareTable): getUser() and friends stay synchronous.
 const users=new Map();
 const iso=t=>new Date(t).toISOString();
 const lc=v=>String(v??'').toLowerCase();
 const nocase=(a,b)=>{const x=lc(a),y=lc(b);return x<y?-1:x>y?1:0;};
 const q={
  count:()=>users.size,
  activeAdmins:()=>[...users.values()].filter(u=>u.is_admin&&u.active).length,
  byId:id=>users.get(id)||null,
  byEmail:email=>{const e=lc(email);for(const u of users.values())if(lc(u.email)===e)return u;return null;},
  byName:name=>{const n=lc(name);for(const u of users.values())if(lc(u.name)===n)return u;return null;},
  all:()=>[...users.values()].sort((a,b)=>nocase(a.name,b.name)),
 };
 const COLS='id,email,name,password_hash,is_admin,active,provider,created_at,updated_at,last_login_at,notify_prefs';
 const reload=async(id,tx=db)=>{const r=await tx.get(`SELECT ${COLS} FROM users WHERE id=?`,[id]);if(r)users.set(id,{...r});else users.delete(id);return r;};
 // write() inside a transaction, apply() to the mirror once it committed; set() does both.
 const write=(id,fields,tx)=>{const cols=Object.keys(fields);return tx.run(`UPDATE users SET ${cols.map(c=>c+'=?').join(',')} WHERE id=?`,[...cols.map(c=>fields[c]),id]);};
 const apply=(id,fields)=>{const u=users.get(id);if(u)users.set(id,{...u,...fields});};
 const set=async(id,fields)=>{await write(id,fields,db);apply(id,fields);};
 const serial=createSerial();// account changes take turns (checks below read the mirror)
 const count=()=>q.count();
 const getUser=id=>q.byId(String(id||''));

 // ---- Login rate limiting: 5 wrong passwords per email+address in 10 minutes, then a 15-minute pause;
 // 50 per address in 10 minutes (shared office IPs) likewise.
 const fails=new Map();
 const limitKeys=(ip,email)=>['ip:'+ip,'pair:'+ip+'|'+String(email??'').trim().toLowerCase()];// v0.14 notify: trimmed, so ' a@b.c' counts as 'a@b.c'
 const blocked=(ip,email)=>{const t=now();for(const k of limitKeys(ip,email)){const f=fails.get(k);if(f&&f.until>t)return Math.ceil((f.until-t)/1000);}return 0;};
 // ADM-06: the longest lock on any address for this email (the per-address limit is not one person's lock).
 const lockOf=email=>{const t=now(),e='|'+lc(String(email??'').trim());let until=0,count=0;for(const [k,f] of fails)if(k.startsWith('pair:')&&k.endsWith(e)&&f.until>t&&f.until>until){until=f.until;count=f.count;}return until?{lockedUntil:iso(until),failedAttempts:count}:null;};
 const fail=(ip,email)=>{const t=now();for(const k of limitKeys(ip,email)){const max=k.startsWith('ip:')?50:5;const f=fails.get(k);const rec=f&&t-f.first<600000?f:{first:t,count:0,until:0};rec.count++;if(rec.count>=max)rec.until=t+900000;fails.set(k,rec);}if(fails.size>10000)fails.clear();};

 // Sessions stay in the database (one lookup per request).
 async function createSession(userId,{ip='',userAgent=''}={}){
  const token=randomBytes(32).toString('base64url'),t=now();
  await db.run('INSERT INTO sessions(id,user_id,created_at,expires_at,last_seen_at,ip,user_agent) VALUES (?,?,?,?,?,?,?)',[tokenHash(token),userId,iso(t),iso(t+SESSION_DAYS*DAY),iso(t),String(ip).slice(0,80),String(userAgent).slice(0,300)]);
  if(Math.random()<0.05)await db.run('DELETE FROM sessions WHERE expires_at<?',[iso(t)]);
  return token;
 }
 const dropUserSessions=(userId,keepHash,tx=db)=>tx.run('DELETE FROM sessions WHERE user_id=? AND id<>?',[userId,keepHash]);

 async function insertUser({name,email,password,isAdmin=false,provider='password',people},{by=null,firstOnly=false}={}){
  name=cleanName(name);email=cleanEmail(email);if(provider==='password')checkPassword(password);
  const hash=provider==='password'?await hashPassword(password):null;
  const person=matchPerson(people,{email,name});
  return serial(async()=>{
   if(firstOnly&&count()>0)throw httpError(409,'Setup is already complete. Sign in instead.');
   if(q.byEmail(email))throw httpError(409,'An account with that email already exists.');
   if(q.byName(name))throw httpError(409,'An account with that name already exists. Names label comments and mentions, so each person needs a different one.');
   let id=person?.id||randomUUID();if(getUser(id))id=randomUUID();
   const t=iso(now()),prefs=person?.notify&&typeof person.notify==='object'?JSON.stringify(normalizeNotify(person.notify)):null;// v0.14 notify: keep the People entry's choices
   try{await db.run('INSERT INTO users(id,email,name,password_hash,is_admin,active,provider,created_at,updated_at,notify_prefs) VALUES (?,?,?,?,?,true,?,?,?,?)',[id,email,name,hash,!!isAdmin,provider,t,t,prefs]);}
   catch(e){if(e.code==='23505')throw httpError(409,'An account with that email already exists.');throw e;}
   const user=await reload(id);onAuditEvent({action:'user.create',userId:by?.id||id,userName:by?.name||name,entityType:'user',entityId:id,summary:`Created ${isAdmin?'admin ':''}account for ${name} <${email}>`,details:{email,name,isAdmin:!!isAdmin,provider,linkedPerson:person?.id||null}});
   return user;
  });
 }

 // Shares of people (principal_type 'user'); groups' shares live in lib/groups.mjs.
 const userShares=f=>shares.where({...f,principal_type:'user'});

 const api={
  count,getUser,createSession,secureCookies,shares,
  usersExist:()=>count()>0,
  get:id=>publicUser(getUser(id)),
  // Re-reads accounts from the database (startup).
  async load(){users.clear();for(const r of await db.all(`SELECT ${COLS} FROM users`))users.set(r.id,{...r});},
  // First run only: creates the first account, as an admin.
  async setup({name,email,password,people}){
   if(count()>0)throw httpError(409,'Setup is already complete. Sign in instead.');
   return publicUser(await insertUser({name,email,password,isAdmin:true,people},{firstOnly:true}));
  },
  async login({email,password,ip='',userAgent=''}){
   const wait=blocked(ip,email);if(wait){const mins=Math.max(1,Math.ceil(wait/60));const e=httpError(429,`Too many wrong passwords. Try again in ${mins} minute${mins===1?'':'s'}.`);e.retryAfter=wait;throw e;}
   const u=typeof email==='string'?q.byEmail(email.trim()):null;
   const ok=u&&u.provider==='password'&&u.password_hash?await verifyPassword(password,u.password_hash):(await verifyPassword(String(password||''),await dummy()),false);
   if(!ok){fail(ip,email);onAuditEvent({action:'auth.login_failed',userId:u?.id||null,userName:u?.name||null,entityType:'user',entityId:u?.id||null,summary:'Failed sign-in for '+String(email||'').slice(0,200),details:{email:String(email||'').slice(0,200)},ip});await new Promise(r=>setTimeout(r,300));throw httpError(401,'Wrong email or password.');}
   if(!u.active){onAuditEvent({action:'auth.login_failed',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:'Sign-in refused: account deactivated',details:{email:u.email,reason:'inactive'},ip});throw httpError(403,'This account is deactivated. Ask an admin to reactivate it.');}
   const token=await createSession(u.id,{ip,userAgent});await set(u.id,{last_login_at:iso(now())});fails.delete(limitKeys(ip,email)[1]);// v0.14 notify: a good sign-in clears this pair's count
   onAuditEvent({action:'auth.login',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:u.name+' signed in',details:{provider:'password'},ip});
   return {user:publicUser(u),token};
  },
  // SSO extension point: once a provider (e.g. 'microsoft') has verified the person, start a session
  // for the existing, active account with that email. Accounts are never created implicitly.
  async signInExternal({provider,email,ip='',userAgent=''}){
   const u=q.byEmail(String(email||'').trim());if(!u||!u.active||u.provider!==provider)throw httpError(403,'No active account for that sign-in. Ask an admin to add you.');
   const token=await createSession(u.id,{ip,userAgent});await set(u.id,{last_login_at:iso(now())});
   onAuditEvent({action:'auth.login',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:u.name+' signed in',details:{provider},ip});
   return {user:publicUser(u),token};
  },
  // Returns {user, sid, refreshed} for a valid session token, else null. Sessions slide: used at least
  // hourly, they stay valid for 30 days after the last use (refreshed=true means re-send the cookie).
  async session(token){
   if(!token||typeof token!=='string'||token.length>200)return null;
   const row=await db.get('SELECT id sid,user_id,expires_at,last_seen_at FROM sessions WHERE id=?',[tokenHash(token)]);if(!row)return null;
   const u=getUser(row.user_id),t=now();
   if(!u||Date.parse(row.expires_at)<=t||!u.active){await db.run('DELETE FROM sessions WHERE id=?',[row.sid]);return null;}
   let refreshed=false;if(!row.last_seen_at||t-Date.parse(row.last_seen_at)>3600000){await db.run('UPDATE sessions SET last_seen_at=?,expires_at=? WHERE id=?',[iso(t),iso(t+SESSION_DAYS*DAY),row.sid]);refreshed=true;}
   return {user:publicUser(u),sid:row.sid,refreshed};
  },
  async logout(token,{ip=''}={}){if(!token)return;const s=await api.session(token);await db.run('DELETE FROM sessions WHERE id=?',[tokenHash(token)]);if(s)onAuditEvent({action:'auth.logout',userId:s.user.id,userName:s.user.name,entityType:'user',entityId:s.user.id,summary:s.user.name+' signed out',ip});},
  async changePassword(userId,current,next,{keepToken=''}={}){
   const u=getUser(userId);if(!u||!u.active)throw httpError(401,'Sign in first.');
   if(u.provider!=='password')throw httpError(400,'This account signs in with '+u.provider+'.');
   checkPassword(next);if(!(await verifyPassword(current,u.password_hash)))throw httpError(400,'Your current password is not right.');
   const hash=await hashPassword(next);
   const f={password_hash:hash,updated_at:iso(now())};
   await db.tx(async t=>{await write(u.id,f,t);await dropUserSessions(u.id,keepToken?tokenHash(keepToken):'',t);});apply(u.id,f);// other devices sign in again
   onAuditEvent({action:'user.update',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:u.name+' changed their password',details:{fields:['password']}});
   return true;
  },
  list:()=>q.all().map(u=>{const l=lockOf(u.email);return l?{...adminUser(u),...l}:adminUser(u);}),// ADM-06: + lockedUntil, failedAttempts while too many wrong passwords block sign-in
  // ADM-06: an admin lets a locked-out person sign in again at once, or ends all their sessions.
  async unlock(id,{by=null}={}){const u=getUser(id);if(!u)throw httpError(404,'User not found.');const e='|'+lc(String(u.email).trim());let n=0;for(const k of [...fails.keys()])if(k.startsWith('pair:')&&k.endsWith(e)){fails.delete(k);n++;}
   onAuditEvent({action:'user.unlock',userId:by?.id||null,userName:by?.name||null,entityType:'user',entityId:u.id,summary:`Unlocked sign-in for ${u.name}`,details:{cleared:n}});return {cleared:n};},
  async endSessions(id,{by=null}={}){const u=getUser(id);if(!u)throw httpError(404,'User not found.');const r=await db.run('DELETE FROM sessions WHERE user_id=?',[u.id]);
   onAuditEvent({action:'user.sign_out_all',userId:by?.id||null,userName:by?.name||null,entityType:'user',entityId:u.id,summary:`Signed ${u.name} out everywhere`,details:{sessions:r.changes}});return {sessions:r.changes};},
  // v0.14 notify: email settings. getNotify falls back to `fallback` (the People entry's notify) while
  // the account has none stored; setNotify merges a partial change and returns the full settings.
  getNotify(id,fallback){const u=getUser(id);if(!u)throw httpError(404,'User not found.');return storedNotify(u)||normalizeNotify(fallback);},
  storedNotify:id=>storedNotify(getUser(id)),
  async setNotify(id,input,{by=null,fallback}={}){
   const u=getUser(id);if(!u)throw httpError(404,'User not found.');const before=storedNotify(u)||normalizeNotify(fallback),next=parseNotify(input,before);
   await set(u.id,{notify_prefs:JSON.stringify(next),updated_at:iso(now())});
   const changed=Object.keys(next).filter(k=>next[k]!==before[k]);
   if(changed.length)onAuditEvent({action:'user.notify_update',userId:by?.id||u.id,userName:by?.name||u.name,entityType:'user',entityId:u.id,summary:`${u.name} changed notification settings: ${changed.join(', ')}`,before:JSON.stringify(before),after:JSON.stringify(next),details:{fields:changed}});
   return next;
  },
  withStoredNotify:()=>q.all().filter(u=>u.notify_prefs).map(u=>({id:u.id,notify:storedNotify(u)})).filter(x=>x.notify),
  directory:()=>q.all().filter(u=>u.active).map(u=>({id:u.id,name:u.name,email:u.email})),
  async create(input,{by=null,people=[]}={}){return adminUser(await insertUser({name:input.name,email:input.email,password:input.password,isAdmin:!!input.isAdmin,people},{by}));},
  // patch: {name?,email?,isAdmin?,active?,password?}. Never leaves the system without an active admin;
  // deactivating or resetting a password ends that person's sessions.
  async update(id,patch={},{by=null,keepToken=''}={}){
   const hash=patch.password!==undefined&&patch.password!==null&&patch.password!==''?(checkPassword(patch.password),await hashPassword(patch.password)):null;
   return serial(async()=>{
    const u=getUser(id);if(!u)throw httpError(404,'User not found.');
    if(by?.id===u.id&&patch.active!==undefined&&!patch.active&&u.active)throw httpError(409,'You can’t deactivate your own account.');// v0.14 notify
    const fields={},changed=[];
    if(patch.name!==undefined){const n=cleanName(patch.name);if(n!==u.name){const other=q.byName(n);if(other&&other.id!==u.id)throw httpError(409,'An account with that name already exists.');fields.name=n;changed.push('name');}}
    if(patch.email!==undefined){const e=cleanEmail(patch.email);if(e.toLowerCase()!==u.email.toLowerCase()||e!==u.email){const other=q.byEmail(e);if(other&&other.id!==u.id)throw httpError(409,'An account with that email already exists.');fields.email=e;changed.push('email');}}
    if(patch.isAdmin!==undefined&&!!patch.isAdmin!==!!u.is_admin){fields.is_admin=!!patch.isAdmin;changed.push('isAdmin');}
    if(patch.active!==undefined&&!!patch.active!==!!u.active){fields.active=!!patch.active;changed.push('active');}
    if(hash){fields.password_hash=hash;changed.push('password');}
    if(!changed.length)return {user:adminUser(u),changed};
    const losesAdmin=(fields.is_admin===false||fields.active===false)&&u.is_admin&&u.active;
    if(losesAdmin&&q.activeAdmins()<=1)throw httpError(409,'Keep at least one active admin. Make someone else an admin first.');
    const f={...fields,updated_at:iso(now())};
    await db.tx(async t=>{
     await write(u.id,f,t);
     if(fields.active===false||fields.password_hash)await dropUserSessions(u.id,fields.active!==false&&by?.id===u.id&&keepToken?tokenHash(keepToken):'',t);// v0.14 notify: resetting your own password keeps this session
    }).catch(e=>{throw e.code==='23505'?httpError(409,'An account with that email already exists.'):e;});
    apply(u.id,f);
    const after=getUser(u.id);
    onAuditEvent({action:'user.update',userId:by?.id||null,userName:by?.name||null,entityType:'user',entityId:u.id,summary:`Updated ${after.name}: ${changed.join(', ')}`,before:JSON.stringify({name:u.name,email:u.email,isAdmin:!!u.is_admin,active:!!u.active}),after:JSON.stringify({name:after.name,email:after.email,isAdmin:!!after.is_admin,active:!!after.active}),details:{fields:changed}});
    return {user:adminUser(after),changed};
   });
  },
  // ---- Shares ----
  sharesFor:userId=>userShares({user_id:String(userId||'')}).map(shareOut),
  listShares({userId,resourceType,resourceId}={}){
   if(userId)return userShares({user_id:String(userId)}).map(shareOut);
   if(resourceType&&resourceId)return userShares({resource_type:String(resourceType),resource_id:String(resourceId)}).map(shareOut);
   return userShares().map(shareOut);
  },
  getShare:(userId,resourceType,resourceId)=>shareOut(shares.one({principal_type:'user',user_id:String(userId),resource_type:String(resourceType),resource_id:String(resourceId)})),
  // role null removes the share. Returns the share (or null when removed).
  async setShare({userId,resourceType,resourceId,role,by=null}){
   if(!RESOURCE_TYPES.includes(resourceType))throw httpError(400,'Share a workspace, folder, sheet, report, dashboard or form.');
   if(typeof resourceId!=='string'||!resourceId||resourceId.length>200)throw httpError(400,'Choose what to share.');
   const u=getUser(userId);if(!u)throw httpError(404,'User not found.');
   const f={principal_type:'user',user_id:u.id,resource_type:resourceType,resource_id:resourceId},before=shares.one(f);
   if(role===null||role===undefined||role===''){if(before){await shares.drop({user_id:u.id,resource_type:resourceType,resource_id:resourceId});onAuditEvent({action:'share.remove',userId:by?.id||null,userName:by?.name||null,entityType:resourceType,entityId:resourceId,workspaceId:resourceType==='workspace'?resourceId:undefined,sheetId:resourceType==='sheet'?resourceId:undefined,summary:`Removed ${u.name}'s ${before.role} access`,before:before.role,details:{targetUserId:u.id,role:before.role}});}return null;}
   if(!ROLES.includes(role))throw httpError(400,'Choose a role: viewer, commenter, editor, admin or owner.');
   if(before?.role===role)return shareOut(before);
   await shares.put({user_id:u.id,resource_type:resourceType,resource_id:resourceId,role,created_at:iso(now()),created_by:by?.id||null,principal_type:'user'});
   onAuditEvent({action:'share.set',userId:by?.id||null,userName:by?.name||null,entityType:resourceType,entityId:resourceId,workspaceId:resourceType==='workspace'?resourceId:undefined,sheetId:resourceType==='sheet'?resourceId:undefined,summary:`Gave ${u.name} ${role} access`,before:before?.role||null,after:role,details:{targetUserId:u.id,role,previousRole:before?.role||null}});
   return shareOut(shares.one(f));
  },
 };
 return api;
}
// Opens the account store: loads accounts and shares into memory. `shares` may be passed in (tests).
export async function openUserStore(db,opts={}){
 const shares=opts.shares||await createShareTable(db);
 const store=createUserStore(db,{...opts,shares});await store.load();return store;
}
