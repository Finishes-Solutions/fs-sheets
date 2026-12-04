// rows (GRD-01, CEL-08): pure helpers for ticking ranges of rows and for duplicating, copying and moving rows.
// No DOM and no absolute imports, so node --test can check them (test/rows.test.mjs).
const arr=v=>Array.isArray(v)?v:[];
const lc=v=>String(v??'').trim().toLowerCase();
const empty=v=>v===''||v==null||v===false||(Array.isArray(v)&&!v.length);
// Column types the app fills in itself: never copied into, never added to another sheet.
export const AUTO_TYPES=new Set(['itemId','autoNumber','createdAt','createdBy','updatedAt','updatedBy','files','latestComment','mirror','progress','rollup','formula']);
const auto=c=>!!c&&(AUTO_TYPES.has(c.type)||!!c.formula);

// Shift-click: the ids from the anchor row to the target row (inclusive) in the order shown.
export function rangeIds(visibleIds,anchorId,targetId){
 const a=visibleIds.indexOf(anchorId),b=visibleIds.indexOf(targetId);
 if(b<0)return [];if(a<0)return [targetId];
 return visibleIds.slice(Math.min(a,b),Math.max(a,b)+1);
}

// The ticked rows plus every row below them in the outline, in sheet order (a parent travels with its children).
export function rowBlock(sheet,ids){
 const want=new Set(ids),kids=new Map();
 for(const r of arr(sheet?.rows))if(r.parentId){if(!kids.has(r.parentId))kids.set(r.parentId,[]);kids.get(r.parentId).push(r.id);}
 const walk=id=>{for(const k of kids.get(id)||[])if(!want.has(k)){want.add(k);walk(k);}};
 for(const id of [...want])walk(id);
 return arr(sheet?.rows).filter(r=>want.has(r.id));
}

// Source column id -> destination column, matched by name (case-insensitive), skipping columns the app fills in.
// missing: source columns holding data in `rows` that have no match in the destination.
export function columnMap(src,dest,rows=[]){
 const byName=new Map();for(const c of arr(dest?.columns))if(!auto(c)&&!byName.has(lc(c.name)))byName.set(lc(c.name),c);
 const map=new Map(),missing=[];
 for(const c of arr(src?.columns)){if(auto(c))continue;const d=byName.get(lc(c.name));if(d){map.set(c.id,d);continue;}if(rows.some(r=>!empty(r.cells?.[c.id])))missing.push(c);}
 return {map,missing};
}

// A destination copy of a source column (for "Add the missing columns").
export const cloneColumn=(c,newId)=>{const {id,formula,...rest}=structuredClone(c);return {...rest,id:newId(),formula:''};};

// Plans copying or moving `ids` (with their child rows) from sheet src to sheet dest.
// mode 'move' keeps the row ids, comments, files, proofs, watchers and approvals; 'copy' takes the files only.
// convert(value,srcCol,destCol) -> value for the destination or throws when it can't be used (the value is dropped).
// computed(row,col) -> the value shown in a cell (formulas travel as their current values).
// Returns {rows (to append to dest), ids (source ids taken), addColumns, dropped:[{row,column}], idMap}.
export function planTransfer({src,dest,ids,mode='copy',newId,convert=v=>v,computed=(r,c)=>r.cells?.[c.id],addMissing=false,now=new Date().toISOString()}){
 const block=rowBlock(src,ids),{map,missing}=columnMap(src,dest,block);
 const addColumns=addMissing?missing.map(c=>{const d=cloneColumn(c,newId);map.set(c.id,d);return d;}):[];
 const destCols=[...arr(dest.columns),...addColumns],idMap=new Map(block.map(r=>[r.id,mode==='move'?r.id:newId()])),dropped=[];
 const rows=block.map(r=>{
  const cells={};for(const c of destCols)cells[c.id]=c.type==='checkbox'?false:'';
  for(const sc of arr(src.columns)){const dc=map.get(sc.id);if(!dc)continue;let v=r.cells?.[sc.id];if(typeof v==='string'&&v.startsWith('='))v=computed(r,sc);if(empty(v))continue;
   try{cells[dc.id]=dc.type===sc.type?structuredClone(v):convert(v,sc,dc);}catch{dropped.push({row:r.id,column:sc.name});}}
  const out={id:idMap.get(r.id),parentId:r.parentId&&idMap.has(r.parentId)?idMap.get(r.parentId):null,cells,comments:mode==='move'?structuredClone(arr(r.comments)):[],attachments:structuredClone(arr(r.attachments)),createdAt:mode==='move'?r.createdAt||now:now,updatedAt:now};
  if(r.cellLinks){const links={};for(const [k,v] of Object.entries(r.cellLinks)){const dc=map.get(k);if(dc)links[dc.id]=v;}if(Object.keys(links).length)out.cellLinks=links;}
  if(mode==='move'){for(const k of ['proofs','watchers','locked','createdBy'])if(r[k]!==undefined)out[k]=structuredClone(r[k]);}
  return out;
 });
 return {rows,ids:block.map(r=>r.id),addColumns,dropped,idMap,missing:addMissing?[]:missing};
}

// Duplicate rows within their own sheet: each copy goes below its source row and that row's children (same
// parent), files included, without comments, history or a lock. Returns the new rows array.
export function duplicateRows(sheet,ids,newId,now=new Date().toISOString()){
 const want=new Set(ids),rows=arr(sheet?.rows).slice(),made=[];
 for(const id of arr(sheet?.rows).filter(r=>want.has(r.id)).map(r=>r.id)){
  const i=rows.findIndex(r=>r.id===id),r=rows[i];let end=i;
  const inside=x=>{let p=x.parentId,n=0;while(p&&n++<200){if(p===id)return true;p=rows.find(y=>y.id===p)?.parentId;}return false;};
  while(end+1<rows.length&&inside(rows[end+1]))end++;
  const copy={id:newId(),parentId:r.parentId||null,cells:structuredClone(r.cells||{}),comments:[],attachments:structuredClone(arr(r.attachments)),createdAt:now,updatedAt:now};
  if(r.cellLinks)copy.cellLinks=structuredClone(r.cellLinks);rows.splice(end+1,0,copy);made.push(copy.id);
 }
 return {rows,made};
}
