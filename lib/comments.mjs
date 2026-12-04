// Review 4 (CEL-04, CEL-05, CEL-06): server rules for comments, signatures, proof reviews and
// approval cells that named approvers decide. Pure functions; the save pipeline (server.mjs) and
// the permission check (lib/permissions.mjs commentOnly) call them.
//
// Comment shape: {id, text, by, at, parentId?, editedAt?, resolved?:{by,at}, deleted?:true}
// - Anyone who may comment adds comments and replies under their own name (the server stamps by/at).
// - Only the author edits a comment's text (the server stamps editedAt).
// - Anyone who may comment resolves or reopens a thread.
// - The author, a sheet owner/admin or a system admin deletes a comment: removed outright, or kept as
//   a "deleted" placeholder (text emptied) when it has replies.
import {approversOf} from './columns-data.mjs';
const lc=v=>String(v??'').trim().toLowerCase();
const J=v=>JSON.stringify(v);
const arr=v=>Array.isArray(v)?v:[];
const forbidden=m=>Object.assign(Error(m),{status:403});
const isObj=v=>v&&typeof v==='object'&&!Array.isArray(v);
const EDIT_FIELDS=new Set(['text','editedAt','mentions']),RESOLVE_FIELDS=new Set(['resolved']),DELETE_FIELDS=new Set(['deleted','text','editedAt','mentions','resolved']);
const changed=(o,n)=>[...new Set([...Object.keys(o||{}),...Object.keys(n||{})])].filter(k=>J(o?.[k])!==J(n?.[k]));

// Returns a message when `after` changes `before` (one row's comments) in a way `me` may not, else ''.
// moderate: sheet owner/admin or system admin (may delete anyone's comment).
export function commentViolation(before,after,{me,moderate=false}={}){
 const old=new Map(arr(before).filter(isObj).map(c=>[c.id,c])),seen=new Set();
 for(const c of arr(after)){
  if(!isObj(c))return 'Invalid comment.';
  seen.add(c.id);const o=old.get(c.id);
  if(!o){if(me&&lc(c.by)!==lc(me))return 'A comment must be posted under your own name.';if(c.deleted||c.resolved)return 'Invalid comment.';continue;}
  const keys=changed(o,c);if(!keys.length)continue;
  const mine=!!me&&lc(o.by)===lc(me);
  if(keys.every(k=>RESOLVE_FIELDS.has(k)))continue;
  if(c.deleted&&!o.deleted&&keys.every(k=>DELETE_FIELDS.has(k))){if(mine||moderate)continue;return 'Only the author or a sheet owner can delete this comment.';}
  if(!o.deleted&&!c.deleted&&keys.every(k=>EDIT_FIELDS.has(k))){if(mine)continue;return 'You can edit only your own comments.';}
  return 'That change to a comment isn’t allowed.';
 }
 for(const [id,o] of old)if(!seen.has(id)&&!(me&&lc(o.by)===lc(me))&&!moderate)return 'Only the author or a sheet owner can delete this comment.';
 return '';
}

// Proof reviews: someone without edit access may add comments and (as a named reviewer) decisions to
// the latest version, under their own name. Returns true when `after` only appends such notes.
export function proofAppendOnly(before,after,me){
 const b=arr(before),a=arr(after);if(b.length!==a.length)return false;
 for(let i=0;i<a.length;i++){const o=b[i],n=a[i];if(!isObj(o)||!isObj(n)||o.id!==n.id)return false;
  const keys=changed(o,n);if(!keys.length)continue;if(keys.some(k=>k!=='versions')||arr(o.versions).length!==arr(n.versions).length)return false;
  for(let j=0;j<n.versions.length;j++){const ov=o.versions[j],nv=n.versions[j];const vk=changed(ov,nv);if(!vk.length)continue;
   if(vk.some(k=>k!=='comments'&&k!=='decisions'))return false;
   for(const k of ['comments','decisions']){const x=arr(ov[k]),y=arr(nv[k]);if(y.length<x.length||x.some((c,i)=>J(c)!==J(y[i])))return false;
    for(const c of y.slice(x.length)){if(!isObj(c)||lc(c.by)!==lc(me))return false;if(k==='decisions'&&o.reviewers?.length&&!o.reviewers.some(r=>lc(r)===lc(me)))return false;}}
  }}
 return true;
}

// Approval cells a named approver may decide even with view or comment access (owner decision for
// CEL-05). cells: a row patch's cells diff {colId:{b,a}}; columns: the sheet's columns.
export function approverOnlyCells(cells,columns,access){
 const me=[lc(access?.name),lc(access?.email)].filter(Boolean);if(!me.length||!isObj(cells))return false;
 return Object.keys(cells).every(id=>{const c=arr(columns).find(x=>x.id===id);return c?.type==='approval'&&approversOf(c).some(a=>me.includes(lc(a)));});
}

// Save pipeline (after the permission check, not for undo, scheduled runs or form submissions).
// - comments: author rules for everyone (editors included); new ones are stamped with the signed-in
//   person and time, edited ones get editedAt.
// - signatures: a new signature always carries the signed-in person (by) and the time; the typed
//   name (signed for) is kept and shown next to it.
// - proof notes: stamped with the signed-in person; decisions only from named reviewers; reviewers get
//   an inbox item when a proof or a new version is added.
// opts: {actor, signedIn (accounts on), moderate(sheet) → bool, now, newId}
export function applyCollabRules(before,after,{actor='Local',signedIn=false,moderate=()=>false,now=new Date().toISOString(),newId=()=>Math.random().toString(36).slice(2)}={}){
 const oldSheets=new Map(arr(before?.sheets).map(s=>[s.id,s]));
 for(const s of arr(after.sheets)){const old=oldSheets.get(s.id);if(!old||old===s)continue;
  const oldRows=new Map(arr(old.rows).map(r=>[r.id,r]));const sigCols=s.columns.filter(c=>c.type==='signature');
  for(let i=0;i<s.rows.length;i++){const r=s.rows[i],prev=oldRows.get(r.id);if(!prev||prev===r)continue;
   // comments
   if(J(prev.comments)!==J(r.comments)){
    const why=commentViolation(prev.comments,r.comments,{me:signedIn?actor:null,moderate:moderate(s)});if(why)throw forbidden(why);
    const was=new Map(arr(prev.comments).map(c=>[c.id,c]));
    r.comments=arr(r.comments).map(c=>{const o=was.get(c.id);if(!o)return signedIn?{...c,by:actor,at:now}:{...c,by:c.by||actor};if(o.text!==c.text&&!c.deleted)return {...c,editedAt:now};if(c.resolved&&J(o.resolved)!==J(c.resolved))return {...c,resolved:{by:actor,at:now}};return c;});
   }
   // signatures
   for(const c of sigCols){const a=prev.cells?.[c.id],b=r.cells?.[c.id];if(!isObj(b)||!b.image||J(a)===J(b))continue;
    r.cells={...r.cells,[c.id]:{...b,by:String(actor).slice(0,120),at:now,name:String(b.name||actor).trim().slice(0,120)||String(actor).slice(0,120)}};}
   // proofs
   if(J(prev.proofs)!==J(r.proofs)){const oldProofs=new Map(arr(prev.proofs).map(p=>[p.id,p]));
    for(const p of arr(r.proofs)){const op=oldProofs.get(p.id);
     for(const v of arr(p.versions)){const ov=arr(op?.versions).find(x=>x.id===v.id);
      for(const k of ['comments','decisions']){const had=new Set(arr(ov?.[k]).map(x=>x.id));
       v[k]=arr(v[k]).map(n=>{if(had.has(n.id))return n;if(signedIn&&lc(n.by)!==lc(actor))throw forbidden('A review must be recorded under your own name.');if(k==='decisions'&&p.reviewers?.length&&!p.reviewers.some(x=>lc(x)===lc(n.by)))throw forbidden(`Only ${p.reviewers.join(', ')} can approve or request changes on “${p.name}”.`);return signedIn?{...n,at:now}:n;});}
      if(!ov&&p.reviewers?.length){const title=String(r.cells?.[s.columns[0]?.id]??'').slice(0,80)||'a row';after.inbox||=[];
       for(const to of p.reviewers){if(lc(to)===lc(actor))continue;after.inbox.push({id:newId(),sheetId:s.id,rowId:r.id,to,by:actor,at:now,kind:'approval',read:false,text:`${actor} asked you to review “${p.name}”${op?' (new version)':''} on “${title}” in ${s.name}`.slice(0,500)});}}
     }}
   }
  }
 }
 if(Array.isArray(after.inbox))after.inbox=after.inbox.slice(-1000);
}
