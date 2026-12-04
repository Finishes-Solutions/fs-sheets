// CEL-08 rows: rows moved from one sheet to another in a single save keep their id. These pure helpers let the
// save pipeline tell a move from a delete + add:
// - movedRows(prev,next): rowId -> {row, from} for rows that left a sheet and now sit in another sheet.
//   Trash skips them (they were not deleted) and normalizeMetadata keeps their history.
// - remapHistory(history,fromSheet,toSheet): cell history entries re-keyed to the new sheet's columns by name.
const arr=v=>Array.isArray(v)?v:[];

export function movedRows(prev,next){
 const out=new Map();if(!prev||!next||prev===next)return out;
 const nextById=new Map(arr(next.sheets).map(s=>[s.id,s])),where=new Map();
 for(const s of arr(next.sheets)){const p=arr(prev.sheets).find(x=>x.id===s.id);if(p&&p.rows===s.rows)continue;for(const r of arr(s.rows))where.set(r.id,s.id);}
 if(!where.size)return out;
 for(const ps of arr(prev.sheets)){const ns=nextById.get(ps.id);if(ns&&ns.rows===ps.rows)continue;const keep=new Set(arr(ns?.rows).map(r=>r.id));
  for(const r of arr(ps.rows)){if(keep.has(r.id))continue;const to=where.get(r.id);if(to&&to!==ps.id)out.set(r.id,{row:r,from:ps,to});}}
 return out;
}

export function remapHistory(history,fromSheet,toSheet){
 const name=new Map(arr(fromSheet?.columns).map(c=>[c.id,String(c.name||'').toLowerCase()]));
 const byName=new Map(arr(toSheet?.columns).map(c=>[String(c.name||'').toLowerCase(),c.id]));
 const out=[];for(const e of arr(history)){if(!e||typeof e!=='object')continue;if(e.col==='$approval'){out.push(e);continue;}const id=byName.get(name.get(e.col));if(id)out.push({...e,col:id});}
 return out;
}
