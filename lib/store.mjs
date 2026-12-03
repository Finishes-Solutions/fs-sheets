// Workspace storage (v0.15 J: Postgres). The workspace is one JSON document to the rest of the app; in the
// database each sheet lives in its own row (sheet_store) and the `state` row keeps everything else with a
// placeholder where the sheets array goes. A save rewrites only the sheets whose JSON changed.
//
// The assembled text is byte-identical to JSON.stringify(state), so history patches, revision
// checks and API responses are unaffected. (The SQLite edition's format: lib/sqlite-legacy.mjs.)
export const PLACEHOLDER='__fs_sheet_store__';
const MARK='"sheets":"'+PLACEHOLDER+'"';

export const splice=(meta,sheetsJSON)=>{const i=meta.indexOf(MARK);if(i<0||meta.indexOf(MARK,i+1)>=0)throw Error('Stored workspace is damaged (sheet placeholder).');return meta.slice(0,i)+'"sheets":'+sheetsJSON+meta.slice(i+MARK.length);};

// Serializes a state once: per-sheet JSON, the remainder, and the full body.
export function packState(state,cache=null){
 if(!Array.isArray(state?.sheets))throw Error('Project is missing required collections');
 const sheets=state.sheets.map(s=>[s.id,cache?.get(s)??JSON.stringify(s)]);
 const meta=JSON.stringify({...state,sheets:PLACEHOLDER});
 return {ids:sheets.map(([id])=>id),sheets,meta,body:splice(meta,'['+sheets.map(([,j])=>j).join(',')+']')};
}

// Returns {revision, body, known} (known: sheet id -> stored JSON, for change detection) or null.
export async function readStored(db){
 const r=await db.get('SELECT revision,body,sheet_ids FROM state WHERE id=1');
 if(!r)return null;
 const ids=JSON.parse(r.sheet_ids),known=new Map();
 for(const row of await db.all('SELECT id,body FROM sheet_store'))known.set(row.id,row.body);
 const parts=ids.map(id=>{const j=known.get(id);if(j===undefined)throw Error('Stored workspace is damaged (missing sheet '+id+').');return j;});
 return {revision:Number(r.revision),body:splice(r.body,'['+parts.join(',')+']'),known};
}
export const readRevision=async db=>{const r=await db.get('SELECT revision FROM state WHERE id=1');return r?Number(r.revision):null;};

// Writes a packed state. Call inside a transaction (t from db.tx). `known` (optional) is the id -> JSON map
// of what is stored now; unchanged sheets are skipped. Returns the new known map and write count.
export async function writePacked(t,revision,packed,known=null){
 let written=0;const next=new Map();
 for(const [id,json] of packed.sheets){if(!known||known.get(id)!==json){await t.run('INSERT INTO sheet_store(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',[id,json]);written++;}next.set(id,json);}
 if(!known||[...known.keys()].some(id=>!next.has(id)))await t.run('DELETE FROM sheet_store WHERE NOT (id = ANY(?::text[]))',[packed.ids]);
 await t.run('INSERT INTO state(id,revision,body,sheet_ids) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body,sheet_ids=excluded.sheet_ids',[revision,packed.meta,JSON.stringify(packed.ids)]);
 return {known:next,written};
}
export const writeState=(t,revision,state,known=null)=>writePacked(t,revision,packState(state),known);
