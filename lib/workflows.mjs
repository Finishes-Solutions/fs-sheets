import {createCalculator} from './formulas.mjs';
import {isReadOnly,parseCell,validateCell,displayCell} from './columns.mjs';
import {matchesConditions} from './sheet-tools.mjs';
import {randomUUID} from 'node:crypto';
import {recordRowHistory,HISTORY_LIMIT} from './change-log.mjs';
import {movedRows,remapHistory} from './row-move.mjs';// CEL-08 rows: moved rows keep their history
import {resolveRecipients,fillTemplate,triggerMatches,addRun,personIndex,personName,namesOf,lc} from './workflow-rules.mjs';// review 4: FRM-02/03/06
const id=()=>randomUUID(),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const workflowActions=['set','lock','update','approval','notify'];
export function normalizeRule(a){return {...a,trigger:a.trigger||'change',conditions:a.conditions||[],actions:a.actions||[{type:'set',columnId:a.targetColumnId,value:a.value}]};}
export function validateWorkflows(state){
 if(state.people&&(!Array.isArray(state.people)||state.people.some(p=>typeof p.id!=='string'||typeof p.name!=='string'||!p.name.trim())||new Set(state.people.map(p=>p.name.toLowerCase())).size!==state.people.length))throw Error('Invalid people directory');
 if(state.requests&&!Array.isArray(state.requests)||state.inbox&&!Array.isArray(state.inbox))throw Error('Invalid collaboration collections');
 for(const s of state.sheets)for(const raw of s.automations){const a=normalizeRule(raw);if(!Array.isArray(a.conditions)||a.conditions.some(f=>!s.columns.some(c=>c.id===f.columnId)&&!['$locked','$attachments','$comments'].includes(f.columnId)))throw Error('Invalid workflow condition');if(typeof a.name!=='string'||!['change','added','date'].includes(a.trigger)||a.trigger!=='added'&&!s.columns.some(c=>c.id===a.columnId))throw Error('Invalid workflow trigger');
 if(!Array.isArray(a.actions)||!a.actions.length||a.actions.length>10)throw Error('Add 1–10 workflow actions');
 for(const action of a.actions){if(!workflowActions.includes(action.type))throw Error('Invalid workflow action');if(action.type==='set'){const c=s.columns.find(c=>c.id===action.columnId);if(!c||isReadOnly(c))throw Error('Choose an editable automation target');validateCell(c,parseCell(c,action.value));}if(['update','approval','notify'].includes(action.type)){if(action.recipientColumns!=null&&(!Array.isArray(action.recipientColumns)||action.recipientColumns.some(x=>typeof x!=='string'))||action.columnIds!=null&&(!Array.isArray(action.columnIds)||action.columnIds.some(x=>typeof x!=='string'))||action.replyTo!=null&&typeof action.replyTo!=='string')throw Error('Invalid workflow action');if(!String(action.assignees||'').trim()&&!action.recipientColumns?.length)throw Error('Choose who to send it to');}}
 }
 for(const q of state.requests||[]){const s=state.sheets.find(x=>x.id===q.sheetId);if(!s||!s.rows.some(r=>r.id===q.rowId))continue;if(!['update','approval'].includes(q.type)||!['Open','Submitted','Approved','Declined','Cancelled'].includes(q.status)||!Array.isArray(q.assignees)||!Array.isArray(q.columnIds)||q.columnIds.some(id=>!s.columns.some(c=>c.id===id)))throw Error('Invalid local request');}
}
export function normalizeMetadata(before,after,actor,now=new Date().toISOString()){
 after.people||=[];after.requests||=[];after.inbox||=[];
 const oldSheets=new Map(before.sheets.map(x=>[x.id,x]));
 let moved=null;const movedFrom=id=>(moved||=movedRows(before,after)).get(id);// CEL-08 rows
 for(const s of after.sheets){const old=oldSheets.get(s.id);if(old===s)continue;let next=s.nextItemNumber||1;for(const r of old?.rows||[])next=Math.max(next,(r.itemNumber||0)+1);const oldRows=new Map((old?.rows||[]).map(x=>[x.id,x]));
 for(const r of s.rows){const prev=oldRows.get(r.id);if(prev===r){next=Math.max(next,(r.itemNumber||0)+1);continue;}r.itemNumber=prev?.itemNumber||next++;r.createdAt=prev?.createdAt||r.createdAt||now;r.createdBy=prev?.createdBy||actor;
 {const m=!prev&&movedFrom(r.id);if(m&&m.to===s.id){r.createdAt=m.row.createdAt||r.createdAt;r.createdBy=m.row.createdBy||actor;r.updatedAt=now;r.updatedBy=actor;const h=remapHistory(m.row.cellHistory,m.from,s);if(h.length)r.cellHistory=h.slice(-HISTORY_LIMIT);else delete r.cellHistory;if(m.row.locked&&r.locked){r.lockedBy=m.row.lockedBy;r.lockedAt=m.row.lockedAt;}continue;}}// CEL-08 rows: a row moved from another sheet keeps its history
 if(!prev||!equal(prev.cells,r.cells)){r.updatedAt=now;r.updatedBy=actor;recordRowHistory(prev,r,actor,now);}else{r.updatedAt=prev.updatedAt;r.updatedBy=prev.updatedBy||actor;if(prev.cellHistory)r.cellHistory=prev.cellHistory;else delete r.cellHistory;}
 if(r.locked&&!prev?.locked){r.lockedBy=actor;r.lockedAt=now;}
 }
 s.nextItemNumber=next;
 }
 checkWorkflowEdits(before,after,actor);notifyRequestResponses(before,after,actor,now);// review 4: FRM-02/03
}
export function collectMentions(before,after,actor,now=new Date().toISOString(),allow=()=>true/* CEL-04: (person,sheet) → may be told */){
 after.inbox||=[];
 const oldSheets=new Map(before.sheets.map(x=>[x.id,x]));
 for(const s of after.sheets){if(oldSheets.get(s.id)===s)continue;const oldRows=new Map((oldSheets.get(s.id)?.rows||[]).map(x=>[x.id,x]));for(const r of s.rows){if(!r.comments?.length)continue;const old=oldRows.get(r.id);for(const comment of r.comments){const was=old?.comments.find(x=>x.id===comment.id);if(was&&(was.text===comment.text||comment.deleted))continue;/* CEL-04: an edit tells only people newly mentioned */
 const names=[...String(comment.text).matchAll(/@\[([^\]]+)\]/g)].map(x=>x[1].toLowerCase());
 comment.mentions=(after.people||[]).filter(p=>names.includes(p.name.toLowerCase())&&allow(p,s)).map(p=>p.id);const told=new Set(was?.mentions||[]);
 for(const person of (after.people||[]).filter(p=>comment.mentions.includes(p.id)&&!told.has(p.id)))after.inbox.push({id:id(),sheetId:s.id,rowId:r.id,by:actor,to:person.name,at:now,text:`${actor} mentioned you: ${String(comment.text).replace(/@\[([^\]]+)\]/g,'@$1')}`.slice(0,500),kind:'mention',read:false});
 }}}
 after.inbox=after.inbox.slice(-1000);
}
export function runWorkflows(before,after,{scheduled=false,now=new Date().toISOString()}={}){
 let count=0;const asOf=now.slice(0,10);after.requests||=[];after.inbox||=[];const people=after.people||[];
 for(const s of after.sheets){const prev=before.sheets.find(x=>x.id===s.id);if(!s.automations.length)continue;if(prev===s&&!scheduled)continue;const prevRows=new Map((prev?.rows||[]).map(x=>[x.id,x]));
 // Rules get run history below: never write into rule objects shared with `before`.
 if(prev&&s.automations===prev.automations)s.automations=structuredClone(s.automations);
 for(const raw of s.automations){const a=normalizeRule(raw);if(a.enabled===false)continue;if(scheduled&&a.trigger!=='date')continue;
 // Unchanged rows can be the same objects as in `before` (the save fast path shares them): copy a row before writing to it.
 if(prev&&s.rows===prev.rows)s.rows=s.rows.slice();
 for(let ri=0;ri<s.rows.length;ri++){let r=s.rows[ri];const old=prevRows.get(r.id),calculator=createCalculator(after);let fires=false;const own=()=>{if(old===r){r=structuredClone(r);s.rows[ri]=r;}};
 if(a.trigger==='added')fires=!old;
 if(a.trigger==='change'){const c=s.columns.find(c=>c.id===a.columnId);const value=c?calculator.get(s,r,c):'';fires=triggerMatches(value,a.equals)&&(!old||!equal(old.cells[a.columnId],r.cells[a.columnId]));}
 if(a.trigger==='date'){const v=r.cells[a.columnId];fires=!!v&&String(v).slice(0,10)<=asOf&&raw.dateRuns?.[r.id]!==String(v).slice(0,10);}
 if(!fires||!matchesConditions(s,r,a.conditions,a.match,calculator.get,asOf))continue;
 let ran=false;const problems=[],told=[];
 const show=(c,row)=>{const v=calculator.get(s,row,c);try{return displayCell(v,c);}catch{return v==null?'':String(v);}};
 // The person whose change started the rule is not told about it (form submissions save as "Name (form)").
 const actor=a.trigger==='date'?'':personName(old?r.updatedBy:r.createdBy||r.updatedBy);
 // FRM-02 (owner decision): date reminders go out on the day only, not for dates already past.
 const onTheDay=a.trigger!=='date'||String(r.cells[a.columnId]).slice(0,10)===asOf;
 for(const action of a.actions){
 if(action.type==='set'){if(r.locked){problems.push('Skipped “Change a cell”: the row is locked');continue;}const c=s.columns.find(x=>x.id===action.columnId);if(!c||isReadOnly(c))continue;const v=parseCell(c,action.value);validateCell(c,v);own();r.cells[c.id]=v;r.updatedAt=now;r.updatedBy='Automation';ran=true;}
 else if(action.type==='lock'){own();r.locked=true;r.lockedBy='Automation';r.lockedAt=now;ran=true;}
 else {
  if(action.type==='notify'&&!onTheDay)continue;
  const found=resolveRecipients(s,r,action,people);problems.push(...found.problems);
  const recipients=action.type==='notify'&&actor?found.names.filter(n=>lc(n)!==lc(actor)):found.names;
  if(!found.names.length){problems.push('Nobody was told');continue;}
  if(!recipients.length)continue;
  const text=fillTemplate(action.message||a.name,s,r,show).slice(0,500);let requestId;
  if(['update','approval'].includes(action.type)){
   if(action.type==='update'&&r.locked)problems.push('The row is locked, so nobody can answer the update request');
   const ids=Array.isArray(action.columnIds)?action.columnIds.filter(x=>s.columns.some(c=>c.id===x)):s.columns.filter(c=>!isReadOnly(c)).map(c=>c.id);
   const replyTo=action.replyTo||raw.owner||'';
   requestId=id();after.requests.push({id:requestId,sheetId:s.id,rowId:r.id,type:action.type,title:text,assignees:recipients,columnIds:ids,status:'Open',by:'Automation',at:now,responses:[],ruleId:raw.id,...(replyTo?{replyTo}:{})});
   if(!replyTo)problems.push('Nobody is told about the answers');
  }
  for(const to of recipients)after.inbox.push({id:id(),sheetId:s.id,rowId:r.id,to,by:'Automation',at:now,text,kind:action.type,requestId,read:false});
  told.push(...recipients);ran=true;
 }
 }
 const rowTitle=s.columns[0]?String(show(s.columns[0],r)||'').slice(0,120):'';
 if(ran||problems.length)addRun(raw,{at:now,rowId:r.id,row:rowTitle||'Untitled row',to:[...new Set(told)],problems:[...new Set(problems)].slice(0,5)});
 if(ran){if(a.trigger==='date'){raw.dateRuns||={};raw.dateRuns[r.id]=String(r.cells[a.columnId]).slice(0,10);}raw.lastRun=now;raw.runCount=(raw.runCount||0)+1;count++;after.activity.push({id:id(),at:now,by:'Automation',message:`Workflow “${a.name}” ran in ${s.name}`});}
 }
 }
 }
 after.activity=after.activity.slice(-300);after.inbox=after.inbox.slice(-1000);return count;
}

// FRM-02: an edited or new workflow may only send to accounts (names already on the rule before stay, so
// unrelated edits still save). The person who first saves a rule becomes its owner (told about answers).
export function checkWorkflowEdits(before,after,actor){
 const idx=personIndex(after.people||[]),me=personName(actor),oldSheets=new Map((before.sheets||[]).map(x=>[x.id,x]));
 for(const s of after.sheets||[]){const old=oldSheets.get(s.id);if(!old||old===s||old.automations===s.automations)continue;
  const oldRules=new Map((old.automations||[]).map(x=>[x.id,x]));
  for(const rule of s.automations||[]){const prev=oldRules.get(rule.id);if(prev&&equal(prev,rule))continue;
   if(!rule.owner&&idx.has(lc(me))&&(!prev||!equal(prev.actions,rule.actions)||prev.trigger!==rule.trigger))rule.owner=idx.get(lc(me)).name;
   if(!idx.size||prev&&equal(prev.actions,rule.actions))continue;
   const had=new Set((prev?.actions||[]).flatMap(x=>[...namesOf(x.assignees),x.replyTo||'']).map(lc));
   for(const action of rule.actions||[])for(const n of [...namesOf(action.assignees),...(action.replyTo?[action.replyTo]:[])])if(!idx.has(lc(n))&&!had.has(lc(n)))throw Error(`“${n}” has no account. Choose people from the list.`);
  }
 }
}

// FRM-03: answers to a workflow's request go to its replyTo person (the server writes the inbox item), and an
// update request's asked-for fields must be filled in.
export function notifyRequestResponses(before,after,actor,now=new Date().toISOString()){
 const prev=new Map((before.requests||[]).map(q=>[q.id,q]));after.inbox||=[];
 for(const q of after.requests||[]){const o=prev.get(q.id),list=Array.isArray(q.responses)?q.responses:[],n0=Array.isArray(o?.responses)?o.responses.length:0;if(!o||list.length<=n0)continue;
  if(q.type==='update'){const s=after.sheets.find(x=>x.id===q.sheetId),r=s?.rows.find(x=>x.id===q.rowId);
   if(s&&r)for(const cid of q.columnIds||[]){const c=s.columns.find(x=>x.id===cid);if(!c||isReadOnly(c))continue;const v=r.cells[cid];if(v===''||v==null||Array.isArray(v)&&!v.length)throw Error(`Fill in “${c.name}” before sending your response.`);}}
  if(!q.replyTo)continue;
  for(const x of list.slice(n0)){if(lc(x.by)===lc(q.replyTo))continue;
   after.inbox.push({id:id(),sheetId:q.sheetId,rowId:q.rowId,requestId:q.id,to:q.replyTo,by:x.by,at:now,kind:'response',read:false,text:`${x.by} responded to “${q.title}”${q.type==='approval'&&x.decision?`: ${x.decision}`:''}${x.text?` — ${x.text}`:''}`.slice(0,500)});}
 }
 after.inbox=after.inbox.slice(-1000);
}
