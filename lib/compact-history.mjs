// Older versions stored every undo step as a full copy of the workspace (about 16 MB each for a
// workspace with the 11,444-row budget), so 31 undo steps made the database ~590 MB, and every
// backup and Dropbox sync carried all of it. Newer versions store only what changed ("patch").
// This converts the old full copies into patches and checks each one: applying the new patch must
// give back exactly the workspace the old copy held (activity log aside, which undo rewrites anyway).
// If any step does not check out, nothing is changed.
//
// v0.15 J: pure (no database). scripts/import-sqlite.mjs converts the SQLite database's undo steps on
// their way into Postgres; the SQLite file itself is never written.
import {applyPatch,historyPatch} from './state-patch.mjs';

const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
const withoutActivity=s=>{const {activity,...rest}=s;return rest;};

// rows: [{id, body, kind, ...}] (any order), currentBody: the workspace JSON they lead back from.
// Returns {rows (same order, converted copies), converted, before, after} (sizes in characters).
export function convertLegacyRows(rows,currentBody){
 if(!rows.some(r=>r.kind==='state'))return {rows,converted:0};
 const newest=[...rows].sort((a,b)=>b.id-a.id),out=new Map();
 const sizeBefore=rows.reduce((n,r)=>n+r.body.length,0);
 let after=JSON.parse(currentBody),converted=0;
 for(const r of newest){
  let before;
  if(r.kind==='patch')before=applyPatch(structuredClone(after),JSON.parse(r.body),{force:true});
  else{
   before=JSON.parse(r.body);
   const patch=historyPatch(after,before),check=applyPatch(structuredClone(after),structuredClone(patch),{force:true});
   if(stable(withoutActivity(check))!==stable(withoutActivity(before)))throw Error(`Undo step ${r.id} could not be converted exactly; nothing was changed.`);
   out.set(r.id,{...r,body:JSON.stringify(patch),kind:'patch'});converted++;
  }
  after=before;
 }
 const result=rows.map(r=>out.get(r.id)||r);
 return {rows:result,converted,before:sizeBefore,after:result.reduce((n,r)=>n+r.body.length,0)};
}
