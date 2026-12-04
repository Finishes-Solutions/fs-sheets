// UI/UX review 4 (FRM-02, FRM-03, FRM-06): the parts of a workflow both the server and the builder need.
// Pure functions (no DOM, no node:) so the browser can import them from /lib/ and node --test can check them.
//
// Action fields (on top of the old {type, columnId, value, assignees, message}):
//   assignees        "Name, Name"   accounts picked from the list (old rules may hold typed names)
//   recipientColumns [columnId]     "People in <column>": People or Contact columns of the row
//   columnIds        [columnId]     update/approval requests: the fields to ask for (update) or show (approval)
//   replyTo          "Name"         update/approval requests: who is told about each answer (default: the rule's owner)
// Rule fields: owner (who first saved it), runs (last RUN_LIMIT runs: {at,rowId,row,to,problems}).
export const PEOPLE_TYPES=['people','contact'];
export const RUN_LIMIT=20;
export const lc=v=>String(v??'').trim().toLowerCase();
// Form submissions save as "Name (form)": that is still the person.
export const personName=actor=>String(actor??'').replace(/\s*\(form\)\s*$/i,'').trim();
export const namesOf=v=>(Array.isArray(v)?v:String(v??'').split(',')).map(x=>String(x).trim()).filter(Boolean);
const isPeopleCol=c=>!!c&&PEOPLE_TYPES.includes(c.type);
const sends=a=>['update','approval','notify'].includes(a?.type);

export function personIndex(people=[]){const m=new Map();for(const p of people||[]){if(p?.name)m.set(lc(p.name),p);}for(const p of people||[])if(p?.email&&!m.has(lc(p.email)))m.set(lc(p.email),p);return m;}
// The raw names/emails in a People or Contact cell.
export function cellPeople(c,v){
 if(v==null||v==='')return [];
 const one=x=>x&&typeof x==='object'?String(x.name||x.email||x.label||''):String(x);
 const list=Array.isArray(v)?v.map(one):c?.type==='people'?String(v).split(','):[one(v)];
 return list.map(x=>x.trim()).filter(Boolean);
}

// Who an action sends to on this row. people=[] (no accounts yet) keeps typed names as they are.
// Returns {names, problems}: names are account names, de-duplicated; problems are short sentences.
export function resolveRecipients(sheet,row,action,people=[]){
 const idx=personIndex(people),checked=idx.size>0,names=[],problems=[],seen=new Set();
 const add=n=>{const k=lc(n);if(k&&!seen.has(k)){seen.add(k);names.push(n);}};
 for(const n of namesOf(action?.assignees)){const p=idx.get(lc(n));if(p)add(p.name);else if(!checked)add(n);else problems.push(`No account for “${n}”`);}
 for(const id of action?.recipientColumns||[]){
  const c=sheet?.columns?.find(x=>x.id===id);
  if(!isPeopleCol(c)){problems.push('A “Send to” column was deleted or changed type');continue;}
  const raw=cellPeople(c,row?.cells?.[id]);
  if(!raw.length){problems.push(`“${c.name}” is empty on this row`);continue;}
  for(const x of raw){const p=idx.get(lc(x));if(p)add(p.name);else if(!checked)add(x);else problems.push(`“${x}” in “${c.name}” has no account`);}
 }
 return {names,problems};
}

// "{Item} · {Location} is due today" → the row's own values. Unknown names stay as typed.
export function fillTemplate(text,sheet,row,show=(c,r)=>{const v=r?.cells?.[c.id];return Array.isArray(v)?v.join(', '):v==null?'':String(v);}){
 return String(text??'').replace(/\{([^{}\n]{1,80})\}/g,(m,name)=>{const c=sheet?.columns?.find(x=>lc(x.name)===lc(name));if(!c)return m;const v=show(c,row);return v===''||v==null?'—':String(v);});
}
export const usesTemplate=text=>/\{[^{}\n]{1,80}\}/.test(String(text??''));

// A cell-change trigger: "High" matches "high " (old rules were typed by hand).
export function triggerMatches(value,equals){
 if(typeof value==='boolean'||typeof equals==='boolean')return lc(value)===lc(equals);
 return lc(value)===lc(equals);
}
export const optionsOf=c=>!c?[]:c.type==='checkbox'?['true','false']:Array.isArray(c.options)?c.options.map(o=>typeof o==='object'?String(o.value??o.label??''):String(o)).filter(x=>x!==''):[];

// What is wrong with a rule as it stands (shown on its card and as warnings when saving it).
// Each problem: {level:'error'|'warning', text}. Errors stop the builder from saving.
export function ruleProblems(sheet,rule,people=[]){
 const out=[],err=text=>out.push({level:'error',text}),warn=text=>out.push({level:'warning',text});
 const idx=personIndex(people),cols=sheet?.columns||[],actions=Array.isArray(rule?.actions)?rule.actions:[];
 if((rule?.trigger||'change')==='change'){
  const c=cols.find(x=>x.id===rule?.columnId),opts=optionsOf(c);
  if(c&&opts.length&&!opts.some(o=>lc(o)===lc(rule.equals)))warn(`The trigger value “${rule.equals??''}” isn’t one of the options in “${c.name}”, so it never runs`);
 }
 let locked=false;
 actions.forEach((a,i)=>{
  const n=`Step ${i+1}`;
  if(a.type==='lock')locked=true;
  if(!sends(a))return;
  const named=namesOf(a.assignees),byCol=a.recipientColumns||[];
  if(!named.length&&!byCol.length)err(`${n}: choose who to send it to`);
  if(idx.size)for(const x of named)if(!idx.has(lc(x)))warn(`${n}: no account for “${x}”, so nobody gets it`);
  for(const id of byCol){const c=cols.find(x=>x.id===id);if(!isPeopleCol(c))warn(`${n}: a “Send to” column was deleted or changed type`);}
  if(a.type==='update'){
   if(Array.isArray(a.columnIds)&&!a.columnIds.length)err(`${n}: pick the fields to ask for`);
   if(!Array.isArray(a.columnIds))warn(`${n}: the update request asks for every column; pick the fields to ask for`);
   if(locked)warn(`${n}: “Lock row” runs before this update request, so nobody can answer it. Move the lock after the request, or remove it`);
  }
  if(['update','approval'].includes(a.type)&&!a.replyTo&&!rule?.owner)warn(`${n}: choose who is told about the answers`);
 });
 return out;
}

// Adds one run to rule.runs (newest first), skipping a repeat of the same row and problems on the same day.
export function addRun(rule,entry,limit=RUN_LIMIT){
 const runs=Array.isArray(rule.runs)?rule.runs:[],last=runs.find(x=>x.rowId===entry.rowId);
 if(last&&entry.problems?.length&&String(last.at).slice(0,10)===String(entry.at).slice(0,10)&&JSON.stringify(last.problems)===JSON.stringify(entry.problems)&&JSON.stringify(last.to)===JSON.stringify(entry.to))return false;
 rule.runs=[entry,...runs].slice(0,limit);return true;
}
// The line a rule's card shows when something needs fixing ('' when all is well).
export function needsAttention(sheet,rule,people=[]){
 const last=Array.isArray(rule?.runs)?rule.runs[0]:null;
 if(last?.problems?.length)return `Last run: ${last.problems[0]}${last.problems.length>1?` (+${last.problems.length-1} more)`:''}`;
 const p=ruleProblems(sheet,rule,people);return p.length?p[0].text:'';
}
