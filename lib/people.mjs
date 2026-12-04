// Review 4 (CEL-04, FRM-05): pure helpers for the one people picker used by @mentions, People and
// Contact cells, proof reviewers and form Contact questions. Shared by the browser and the server;
// no imports, no DOM.
//
// A "person" here is {id, name, email?, role?}: role is the person's role on the sheet in question
// (owner, admin, editor, commenter, viewer), set by the server's /api/people answer.
export const lc=v=>String(v??'').trim().toLowerCase();
export const ROLE_LABEL={owner:'Owner',admin:'Admin',editor:'Editor',commenter:'Commenter',viewer:'Viewer'};
export const roleLabel=r=>ROLE_LABEL[r]||'';
export const EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const isEmail=v=>EMAIL.test(String(v??'').trim());

// People whose name (any word) or email starts with the query, best matches first:
// whole name starts with it, then a later word of the name, then the email. Empty query: everyone.
export function matchPeople(list,query,{limit=8,exclude=[]}={}){
 const q=lc(query).replace(/^@/,''),skip=new Set(exclude.map(lc)),out=[];
 for(const p of Array.isArray(list)?list:[]){
  if(!p||!p.name||skip.has(lc(p.name)))continue;
  const name=lc(p.name),email=lc(p.email);let score;
  if(!q)score=3;
  else if(name.startsWith(q))score=0;
  else if(name.split(/[\s\-–.']+/).some(w=>w.startsWith(q)))score=1;
  else if(email&&email.startsWith(q))score=2;
  else continue;
  out.push({p,score});
 }
 return out.sort((a,b)=>a.score-b.score||a.p.name.localeCompare(b.p.name)).slice(0,limit).map(x=>x.p);
}

// The person a typed value names: exact name or email, case ignored.
export function resolvePerson(list,value){const v=lc(value);if(!v)return null;return (Array.isArray(list)?list:[]).find(p=>lc(p.name)===v||(p.email&&lc(p.email)===v))||null;}

// Mentions are stored as @[Full Name] (lib/workflows.mjs collectMentions reads that), but people
// only ever see and type "@Full Name". encode turns "@Marcus Bell" into the stored token for every
// listed name (longest names first, so "@Ann Lee-Smith" wins over "@Ann Lee"); decode reverses it.
const escRe=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function encodeMentions(text,names){
 let out=String(text??'');
 const list=[...new Set((names||[]).map(n=>String(n||'').trim()).filter(Boolean))].sort((a,b)=>b.length-a.length);
 for(const n of list)out=out.replace(new RegExp('(^|[^\\w\\[])@'+escRe(n)+'(?![\\w\\]])','gi'),(m,pre)=>pre+'@['+n+']');
 return out;
}
export const decodeMentions=text=>String(text??'').replace(/@\[([^\]]+)\]/g,'@$1');
export const mentionNames=text=>[...String(text??'').matchAll(/@\[([^\]]+)\]/g)].map(m=>m[1]);

// The "@query" being typed just before the caret, or null. "@" must start the text or follow a space
// or bracket; the query may hold one space ("@Marcus B") so full names can be typed.
export function mentionQuery(before){
 const m=String(before??'').match(/(?:^|[\s(])@([^\s@\[\]]{0,40}(?: [^\s@\[\]]{0,40})?)$/);
 return m?m[1]:null;
}
// Replaces the "@query" before the caret with "@Name " and returns {text, caret}.
export function insertMention(value,caret,name){
 const before=String(value).slice(0,caret),after=String(value).slice(caret),q=mentionQuery(before);
 const start=q==null?before.length:before.length-q.length-1,head=before.slice(0,start)+'@'+name+' ';
 return {text:head+after.replace(/^ /,''),caret:head.length};
}

// Server: builds the list for one sheet. users: active accounts [{id,name,email,isAdmin}];
// roleOf(user) → the user's role on the sheet or null. Without accounts, everyone in people.
export function sheetPeople({users=null,people=[],roleOf=()=>null}={}){
 if(!users)return (people||[]).filter(p=>p&&p.name).map(p=>({id:p.id,name:p.name,email:p.email||'',role:null})).sort((a,b)=>a.name.localeCompare(b.name));
 const out=[];
 for(const u of users){const role=u.isAdmin?'admin':roleOf(u);if(!role)continue;out.push({id:u.id,name:u.name,email:u.email||'',role});}
 return out.sort((a,b)=>a.name.localeCompare(b.name));
}
