// v0.13 Part A: accounts, sessions and shares. All identity logic lives here so Microsoft 365
// (Entra ID) SSO can be added later as another `provider` beside 'password' (see signInExternal).
// Passwords: scrypt with a per-user salt, constant-time compare. Sessions: a random 32-byte token in
// an HttpOnly cookie; only its SHA-256 is stored. Shares: Smartsheet-style roles on a workspace or sheet.
import {randomBytes,randomUUID,scrypt as scryptCb,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {normalizeNotify,parseNotify} from './notify-prefs.mjs';// v0.14 notify
const scrypt=promisify(scryptCb);

export const SESSION_COOKIE='sheets_session';
export const SESSION_DAYS=30;
export const ROLES=['viewer','commenter','editor','admin','owner'];
export const RESOURCE_TYPES=['workspace','sheet'];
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

export function ensureUserSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, password_hash TEXT, is_admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, provider TEXT NOT NULL DEFAULT 'password', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT);
 CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT, ip TEXT, user_agent TEXT);
 CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
 CREATE TABLE IF NOT EXISTS shares (user_id TEXT NOT NULL, resource_type TEXT NOT NULL CHECK (resource_type IN ('workspace','sheet')), resource_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('viewer','commenter','editor','admin','owner')), created_at TEXT NOT NULL, created_by TEXT, PRIMARY KEY (user_id,resource_type,resource_id));
 CREATE INDEX IF NOT EXISTS shares_resource ON shares(resource_type,resource_id);`);
 // v0.14 notify: email notification settings (JSON; NULL until the person or their People entry sets them).
 if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='notify_prefs'))db.exec('ALTER TABLE users ADD COLUMN notify_prefs TEXT');
 if(!db.prepare('PRAGMA table_info(shares)').all().some(c=>c.name==='principal_type'))db.exec("ALTER TABLE shares ADD COLUMN principal_type TEXT NOT NULL DEFAULT 'user'");// v0.14 access: 'user' | 'group' (lib/groups.mjs)
}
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

export function createUserStore(db,{now=()=>Date.now(),secureCookies=false}={}){
 ensureUserSchema(db);
 const iso=t=>new Date(t).toISOString();
 const q={
  count:db.prepare('SELECT count(*) n FROM users'),
  activeAdmins:db.prepare('SELECT count(*) n FROM users WHERE is_admin=1 AND active=1'),
  byId:db.prepare('SELECT * FROM users WHERE id=?'),
  byEmail:db.prepare('SELECT * FROM users WHERE email=? COLLATE NOCASE'),
  byName:db.prepare('SELECT * FROM users WHERE name=? COLLATE NOCASE'),
  all:db.prepare('SELECT * FROM users ORDER BY name COLLATE NOCASE'),
  insert:db.prepare('INSERT INTO users(id,email,name,password_hash,is_admin,active,provider,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,?)'),
  session:db.prepare('SELECT s.id sid,s.expires_at,s.last_seen_at,u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?'),
  addSession:db.prepare('INSERT INTO sessions(id,user_id,created_at,expires_at,last_seen_at,ip,user_agent) VALUES (?,?,?,?,?,?,?)'),
  touch:db.prepare('UPDATE sessions SET last_seen_at=?,expires_at=? WHERE id=?'),
  dropSession:db.prepare('DELETE FROM sessions WHERE id=?'),
  dropUserSessions:db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?'),
  expired:db.prepare('DELETE FROM sessions WHERE expires_at<?'),
  sharesForUser:db.prepare("SELECT * FROM shares WHERE user_id=? AND principal_type='user'"),// v0.14 access: user shares only; group shares live in lib/groups.mjs
  sharesForResource:db.prepare("SELECT * FROM shares WHERE principal_type='user' AND resource_type=? AND resource_id=? ORDER BY created_at"),
  allShares:db.prepare("SELECT * FROM shares WHERE principal_type='user' ORDER BY created_at"),
  share:db.prepare("SELECT * FROM shares WHERE principal_type='user' AND user_id=? AND resource_type=? AND resource_id=?"),
  putShare:db.prepare('INSERT INTO shares(user_id,resource_type,resource_id,role,created_at,created_by) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id,resource_type,resource_id) DO UPDATE SET role=excluded.role'),
  dropShare:db.prepare('DELETE FROM shares WHERE user_id=? AND resource_type=? AND resource_id=?'),
 };
 const count=()=>q.count.get().n;
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const getUser=id=>q.byId.get(String(id||''))||null;

 // ---- Login rate limiting: 5 wrong passwords per email+address in 10 minutes, then a 15-minute pause;
 // 50 per address in 10 minutes (shared office IPs) likewise.
 const fails=new Map();
 const limitKeys=(ip,email)=>['ip:'+ip,'pair:'+ip+'|'+String(email??'').trim().toLowerCase()];// v0.14 notify: trimmed, so ' a@b.c' counts as 'a@b.c'
 const blocked=(ip,email)=>{const t=now();for(const k of limitKeys(ip,email)){const f=fails.get(k);if(f&&f.until>t)return Math.ceil((f.until-t)/1000);}return 0;};
 const fail=(ip,email)=>{const t=now();for(const k of limitKeys(ip,email)){const max=k.startsWith('ip:')?50:5;const f=fails.get(k);const rec=f&&t-f.first<600000?f:{first:t,count:0,until:0};rec.count++;if(rec.count>=max)rec.until=t+900000;fails.set(k,rec);}if(fails.size>10000)fails.clear();};

 function createSession(userId,{ip='',userAgent=''}={}){
  const token=randomBytes(32).toString('base64url'),t=now();
  q.addSession.run(tokenHash(token),userId,iso(t),iso(t+SESSION_DAYS*DAY),iso(t),String(ip).slice(0,80),String(userAgent).slice(0,300));
  if(Math.random()<0.05)q.expired.run(iso(t));
  return token;
 }

 async function insertUser({name,email,password,isAdmin=false,provider='password',people},{by=null,firstOnly=false}={}){
  name=cleanName(name);email=cleanEmail(email);if(provider==='password')checkPassword(password);
  const hash=provider==='password'?await hashPassword(password):null;
  const person=matchPerson(people,{email,name});
  return tx(()=>{
   if(firstOnly&&count()>0)throw httpError(409,'Setup is already complete. Sign in instead.');
   if(q.byEmail.get(email))throw httpError(409,'An account with that email already exists.');
   if(q.byName.get(name))throw httpError(409,'An account with that name already exists. Names label comments and mentions, so each person needs a different one.');
   let id=person?.id||randomUUID();if(getUser(id))id=randomUUID();
   const t=iso(now());q.insert.run(id,email,name,hash,isAdmin?1:0,provider,t,t);
   if(person?.notify&&typeof person.notify==='object')db.prepare('UPDATE users SET notify_prefs=? WHERE id=?').run(JSON.stringify(normalizeNotify(person.notify)),id);// v0.14 notify: keep the People entry's choices
   const user=getUser(id);onAuditEvent({action:'user.create',userId:by?.id||id,userName:by?.name||name,entityType:'user',entityId:id,summary:`Created ${isAdmin?'admin ':''}account for ${name} <${email}>`,details:{email,name,isAdmin:!!isAdmin,provider,linkedPerson:person?.id||null}});
   return user;
  });
 }

 const api={
  count,getUser,createSession,secureCookies,
  usersExist:()=>count()>0,
  get:id=>publicUser(getUser(id)),
  // First run only: creates the first account, as an admin.
  async setup({name,email,password,people}){
   if(count()>0)throw httpError(409,'Setup is already complete. Sign in instead.');
   return publicUser(await insertUser({name,email,password,isAdmin:true,people},{firstOnly:true}));
  },
  async login({email,password,ip='',userAgent=''}){
   const wait=blocked(ip,email);if(wait){const mins=Math.max(1,Math.ceil(wait/60));const e=httpError(429,`Too many wrong passwords. Try again in ${mins} minute${mins===1?'':'s'}.`);e.retryAfter=wait;throw e;}
   const u=typeof email==='string'?q.byEmail.get(email.trim()):null;
   const ok=u&&u.provider==='password'&&u.password_hash?await verifyPassword(password,u.password_hash):(await verifyPassword(String(password||''),await dummy()),false);
   if(!ok){fail(ip,email);onAuditEvent({action:'auth.login_failed',userId:u?.id||null,userName:u?.name||null,entityType:'user',entityId:u?.id||null,summary:'Failed sign-in for '+String(email||'').slice(0,200),details:{email:String(email||'').slice(0,200)},ip});await new Promise(r=>setTimeout(r,300));throw httpError(401,'Wrong email or password.');}
   if(!u.active){onAuditEvent({action:'auth.login_failed',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:'Sign-in refused: account deactivated',details:{email:u.email,reason:'inactive'},ip});throw httpError(403,'This account is deactivated. Ask an admin to reactivate it.');}
   const token=createSession(u.id,{ip,userAgent});db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(iso(now()),u.id);fails.delete(limitKeys(ip,email)[1]);// v0.14 notify: a good sign-in clears this pair's count
   onAuditEvent({action:'auth.login',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:u.name+' signed in',details:{provider:'password'},ip});
   return {user:publicUser(u),token};
  },
  // SSO extension point: once a provider (e.g. 'microsoft') has verified the person, start a session
  // for the existing, active account with that email. Accounts are never created implicitly.
  signInExternal({provider,email,ip='',userAgent=''}){
   const u=q.byEmail.get(String(email||'').trim());if(!u||!u.active||u.provider!==provider)throw httpError(403,'No active account for that sign-in. Ask an admin to add you.');
   const token=createSession(u.id,{ip,userAgent});db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(iso(now()),u.id);
   onAuditEvent({action:'auth.login',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:u.name+' signed in',details:{provider},ip});
   return {user:publicUser(u),token};
  },
  // Returns {user, sid, refreshed} for a valid session token, else null. Sessions slide: used at least
  // hourly, they stay valid for 30 days after the last use (refreshed=true means re-send the cookie).
  session(token){
   if(!token||typeof token!=='string'||token.length>200)return null;
   const row=q.session.get(tokenHash(token));if(!row)return null;const t=now();
   if(Date.parse(row.expires_at)<=t||!row.active){q.dropSession.run(row.sid);return null;}
   let refreshed=false;if(!row.last_seen_at||t-Date.parse(row.last_seen_at)>3600000){q.touch.run(iso(t),iso(t+SESSION_DAYS*DAY),row.sid);refreshed=true;}
   return {user:publicUser(row),sid:row.sid,refreshed};
  },
  logout(token,{ip=''}={}){if(!token)return;const s=api.session(token);q.dropSession.run(tokenHash(token));if(s)onAuditEvent({action:'auth.logout',userId:s.user.id,userName:s.user.name,entityType:'user',entityId:s.user.id,summary:s.user.name+' signed out',ip});},
  async changePassword(userId,current,next,{keepToken=''}={}){
   const u=getUser(userId);if(!u||!u.active)throw httpError(401,'Sign in first.');
   if(u.provider!=='password')throw httpError(400,'This account signs in with '+u.provider+'.');
   checkPassword(next);if(!(await verifyPassword(current,u.password_hash)))throw httpError(400,'Your current password is not right.');
   db.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=?').run(await hashPassword(next),iso(now()),u.id);
   q.dropUserSessions.run(u.id,keepToken?tokenHash(keepToken):'');// other devices sign in again
   onAuditEvent({action:'user.update',userId:u.id,userName:u.name,entityType:'user',entityId:u.id,summary:u.name+' changed their password',details:{fields:['password']}});
   return true;
  },
  list:()=>q.all.all().map(adminUser),
  // v0.14 notify: email settings. getNotify falls back to `fallback` (the People entry's notify) while
  // the account has none stored; setNotify merges a partial change and returns the full settings.
  getNotify(id,fallback){const u=getUser(id);if(!u)throw httpError(404,'User not found.');return storedNotify(u)||normalizeNotify(fallback);},
  storedNotify:id=>storedNotify(getUser(id)),
  setNotify(id,input,{by=null,fallback}={}){
   const u=getUser(id);if(!u)throw httpError(404,'User not found.');const before=storedNotify(u)||normalizeNotify(fallback),next=parseNotify(input,before);
   db.prepare('UPDATE users SET notify_prefs=?,updated_at=? WHERE id=?').run(JSON.stringify(next),iso(now()),u.id);
   const changed=Object.keys(next).filter(k=>next[k]!==before[k]);
   if(changed.length)onAuditEvent({action:'user.notify_update',userId:by?.id||u.id,userName:by?.name||u.name,entityType:'user',entityId:u.id,summary:`${u.name} changed notification settings: ${changed.join(', ')}`,before:JSON.stringify(before),after:JSON.stringify(next),details:{fields:changed}});
   return next;
  },
  withStoredNotify:()=>q.all.all().filter(u=>u.notify_prefs).map(u=>({id:u.id,notify:storedNotify(u)})).filter(x=>x.notify),
  directory:()=>q.all.all().filter(u=>u.active).map(u=>({id:u.id,name:u.name,email:u.email})),
  async create(input,{by=null,people=[]}={}){return adminUser(await insertUser({name:input.name,email:input.email,password:input.password,isAdmin:!!input.isAdmin,people},{by}));},
  // patch: {name?,email?,isAdmin?,active?,password?}. Never leaves the system without an active admin;
  // deactivating or resetting a password ends that person's sessions.
  async update(id,patch={},{by=null,keepToken=''}={}){
   const u=getUser(id);if(!u)throw httpError(404,'User not found.');
   if(by?.id===u.id&&patch.active!==undefined&&!patch.active&&u.active)throw httpError(409,'You can’t deactivate your own account.');// v0.14 notify
   const set={},changed=[];
   if(patch.name!==undefined){const n=cleanName(patch.name);if(n!==u.name){const other=q.byName.get(n);if(other&&other.id!==u.id)throw httpError(409,'An account with that name already exists.');set.name=n;changed.push('name');}}
   if(patch.email!==undefined){const e=cleanEmail(patch.email);if(e.toLowerCase()!==u.email.toLowerCase()||e!==u.email){const other=q.byEmail.get(e);if(other&&other.id!==u.id)throw httpError(409,'An account with that email already exists.');set.email=e;changed.push('email');}}
   if(patch.isAdmin!==undefined&&!!patch.isAdmin!==!!u.is_admin){set.is_admin=patch.isAdmin?1:0;changed.push('isAdmin');}
   if(patch.active!==undefined&&!!patch.active!==!!u.active){set.active=patch.active?1:0;changed.push('active');}
   if(patch.password!==undefined&&patch.password!==null&&patch.password!==''){checkPassword(patch.password);set.password_hash=await hashPassword(patch.password);changed.push('password');}
   if(!changed.length)return {user:adminUser(u),changed};
   return tx(()=>{
    const losesAdmin=(set.is_admin===0||set.active===0)&&u.is_admin&&u.active;
    if(losesAdmin&&q.activeAdmins.get().n<=1)throw httpError(409,'Keep at least one active admin. Make someone else an admin first.');
    const cols=Object.keys(set);db.prepare(`UPDATE users SET ${cols.map(c=>c+'=?').join(',')},updated_at=? WHERE id=?`).run(...cols.map(c=>set[c]),iso(now()),u.id);
    if(set.active===0||set.password_hash)q.dropUserSessions.run(u.id,set.active!==0&&by?.id===u.id&&keepToken?tokenHash(keepToken):'');// v0.14 notify: resetting your own password keeps this session
    const after=getUser(u.id);
    onAuditEvent({action:'user.update',userId:by?.id||null,userName:by?.name||null,entityType:'user',entityId:u.id,summary:`Updated ${after.name}: ${changed.join(', ')}`,before:JSON.stringify({name:u.name,email:u.email,isAdmin:!!u.is_admin,active:!!u.active}),after:JSON.stringify({name:after.name,email:after.email,isAdmin:!!after.is_admin,active:!!after.active}),details:{fields:changed}});
    return {user:adminUser(after),changed};
   });
  },
  // ---- Shares ----
  sharesFor:userId=>q.sharesForUser.all(String(userId||'')).map(shareOut),
  listShares({userId,resourceType,resourceId}={}){
   if(userId)return q.sharesForUser.all(String(userId)).map(shareOut);
   if(resourceType&&resourceId)return q.sharesForResource.all(String(resourceType),String(resourceId)).map(shareOut);
   return q.allShares.all().map(shareOut);
  },
  getShare:(userId,resourceType,resourceId)=>shareOut(q.share.get(String(userId),String(resourceType),String(resourceId))),
  // role null removes the share. Returns the share (or null when removed).
  setShare({userId,resourceType,resourceId,role,by=null}){
   if(!RESOURCE_TYPES.includes(resourceType))throw httpError(400,'Share a workspace or a sheet.');
   if(typeof resourceId!=='string'||!resourceId||resourceId.length>200)throw httpError(400,'Choose what to share.');
   const u=getUser(userId);if(!u)throw httpError(404,'User not found.');
   const before=q.share.get(u.id,resourceType,resourceId);
   if(role===null||role===undefined||role===''){if(before){q.dropShare.run(u.id,resourceType,resourceId);onAuditEvent({action:'share.remove',userId:by?.id||null,userName:by?.name||null,entityType:resourceType,entityId:resourceId,workspaceId:resourceType==='workspace'?resourceId:undefined,sheetId:resourceType==='sheet'?resourceId:undefined,summary:`Removed ${u.name}'s ${before.role} access`,before:before.role,details:{targetUserId:u.id,role:before.role}});}return null;}
   if(!ROLES.includes(role))throw httpError(400,'Choose a role: viewer, commenter, editor, admin or owner.');
   if(before?.role===role)return shareOut(before);
   q.putShare.run(u.id,resourceType,resourceId,role,iso(now()),by?.id||null);
   onAuditEvent({action:'share.set',userId:by?.id||null,userName:by?.name||null,entityType:resourceType,entityId:resourceId,workspaceId:resourceType==='workspace'?resourceId:undefined,sheetId:resourceType==='sheet'?resourceId:undefined,summary:`Gave ${u.name} ${role} access`,before:before?.role||null,after:role,details:{targetUserId:u.id,role,previousRole:before?.role||null}});
   return shareOut(q.share.get(u.id,resourceType,resourceId));
  },
 };
 return api;
}
