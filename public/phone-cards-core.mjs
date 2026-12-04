// Phone cards, deep outlines on phones and phone Home (review 4: FLD-04, FLD-07, FLD-08).
// Pure helpers only (no DOM, no absolute imports) so node --test can check them.

const SELECT_TYPES=['select','symbol'];
const CONTACT_TYPES=['contact','people'];
const DATE_TYPES=['date','datetime'];
// Columns the card never adds as filler: system stamps and long or file-like values.
const FILLER_SKIP=['itemId','autoNumber','createdAt','createdBy','updatedAt','updatedBy','files','latestComment','mirror','longText','image','signature','dependency','connected','timeTracking','vote','button','checkbox'];

export const CLOSED_RE=/^(closed|done|complete|completed|resolved|approved|accepted|answered|fixed|finished|verified|delivered|paid)$/i;
export const isClosedValue=v=>CLOSED_RE.test(String(v??'').trim());

const byName=(cols,types,re)=>cols.find(c=>types.includes(c.type)&&re.test(c.name||''));
// The fixed card rule (owner decision): first status column, first priority/severity column, first date
// (a due-style date wins), first contact (an assignee-style contact wins).
export function statusColumn(cols){return byName(cols,SELECT_TYPES,/\b(status|state|stage)\b/i)||null;}
export function priorityColumn(cols){return byName(cols,SELECT_TYPES,/priorit|severity|urgen|criticality/i)||null;}
export function dateColumn(cols){return byName(cols,DATE_TYPES,/\bdue\b|deadline|need(ed)? by|target/i)||cols.find(c=>DATE_TYPES.includes(c.type))||null;}
export function contactColumn(cols){return byName(cols,CONTACT_TYPES,/assign|owner|responsib|ball in court/i)||cols.find(c=>CONTACT_TYPES.includes(c.type))||null;}

// Which columns lead a card. `override` is the sheet's own pick (an array of column ids), when set.
// Returns {pills, facts}: select columns show as pills, the rest as label/value pairs.
export function pickCardFields(columns,override){
 const cols=(columns||[]).filter(c=>!c.hidden),primary=cols[0],rest=cols.slice(1);
 let picked;
 if(Array.isArray(override)&&override.length)picked=override.map(id=>rest.find(c=>c.id===id)).filter(Boolean);
 else picked=[statusColumn(rest),priorityColumn(rest),dateColumn(rest),contactColumn(rest)].filter(Boolean);
 picked=[...new Set(picked)].filter(c=>c!==primary);
 return {pills:picked.filter(c=>SELECT_TYPES.includes(c.type)),facts:picked.filter(c=>!SELECT_TYPES.includes(c.type)),picked};
}
// Up to `n` more filled-in columns after the picked ones, in column order (e.g. Location on a punch item).
export function fillerColumns(columns,picked,n=2){
 const cols=(columns||[]).filter(c=>!c.hidden).slice(1),skip=new Set(picked);
 return cols.filter(c=>!skip.has(c)&&!FILLER_SKIP.includes(c.type)).slice(0,Math.max(0,n));
}
export const isBlankValue=v=>v===''||v==null||v===false||(Array.isArray(v)&&!v.length);

// The option "Mark closed" sets, and the one "Reopen" sets back.
export function closedOption(col){const o=col?.options||[];return o.find(x=>/^closed$/i.test(x))||o.find(x=>/^(complete|completed|done|resolved)$/i.test(x))||o.find(isClosedValue)||null;}
export function reopenOption(col){const o=col?.options||[];return o.find(x=>/^(open|not started|to do|new)$/i.test(x))||o.find(x=>!isClosedValue(x))||null;}

// Deep outlines: "L17 · in Sign-off 1.16" for a child card.
export function levelLabel(level,parentTitle){return 'L'+level+(parentTitle?' · in '+parentTitle:'');}
export const MAX_CARD_INDENT=4;
export const cardIndent=depth=>Math.min(MAX_CARD_INDENT,Math.max(0,depth|0));

// ---- Phone Home: "Assigned to me"
const lc=v=>String(v??'').trim().toLowerCase();
// A contact cell's people: a name, an email, "Name <email>", an object or a list of any of these.
export function contactNames(v){
 if(v==null||v==='')return [];
 if(Array.isArray(v))return v.flatMap(contactNames);
 if(typeof v==='object')return [v.name,v.email].filter(Boolean).map(lc);
 const s=String(v),m=s.match(/^(.*?)<([^>]+)>\s*$/);
 return m?[lc(m[1]),lc(m[2])].filter(Boolean):s.split(/[,;]\s*/).map(lc).filter(Boolean);
}
export function isMine(v,me){
 const keys=[me?.name,me?.email].map(lc).filter(Boolean);if(!keys.length)return false;
 return contactNames(v).some(n=>keys.includes(n));
}
// Open rows assigned to me, per sheet: [{sheet, count, urgent}] most first. Template folders are skipped.
// Only assignee-style contact columns count ("Found by" or "Asked by" is not an assignment).
export function assignedToMe(state,me,{today=new Date().toISOString().slice(0,10)}={}){
 const templates=new Set((state?.folders||[]).filter(f=>f.template).map(f=>f.id)),out=[];
 for(const s of state?.sheets||[]){
  if(templates.has(s.folderId))continue;
  const cols=s.columns||[],who=cols.filter(c=>CONTACT_TYPES.includes(c.type)&&/assign|owner|responsib|ball in court/i.test(c.name||''));if(!who.length)continue;
  const st=statusColumn(cols),pr=priorityColumn(cols),due=dateColumn(cols);
  let count=0,urgent=0;
  for(const r of s.rows||[]){
   if(!who.some(c=>isMine(r.cells?.[c.id],me)))continue;
   if(st&&isClosedValue(r.cells?.[st.id]))continue;
   count++;
   const p=pr?String(r.cells?.[pr.id]??''):'',d=due?String(r.cells?.[due.id]??'').slice(0,10):'';
   if(/high|critical|urgent/i.test(p)||(d&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&d<today))urgent++;
  }
  if(count)out.push({sheet:s,count,urgent});
 }
 return out.sort((a,b)=>b.count-a.count||String(a.sheet.name).localeCompare(String(b.sheet.name)));
}
// Recently opened sheets, newest first (ids kept in localStorage by the app).
export function pushRecentSheet(list,id,max=8){return [id,...(Array.isArray(list)?list:[]).filter(x=>x!==id)].slice(0,max);}
