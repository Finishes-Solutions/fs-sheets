// UI/UX review 4 (FRM-02, FRM-03, FRM-06, FRM-08): the Automations page, the workflow list and builder, and the
// request a workflow sends. app.js keeps thin wrappers (automationsPage, workflowManager, workflowModal,
// workflowActionRow, openRequest) that call these, and passes its helpers once with initWorkflowsUI(ctx).
//
// Builder: "Send to" picks accounts and/or "People in <column>" (no typed names); the message can insert the row's
// values ({Item}); update/approval requests keep their fields (picker) and who gets the answers; the trigger value is
// a pick-list for columns with options. Saving shows warnings (lock before a request, unknown recipients) and asks
// to press Save again. Cards show "Needs attention" and a Run history. Viewers see the list read-only.
import {accessRole} from '/access-ui.mjs';
import {isReadOnlyRole} from '/access-helpers.mjs';
import {isReadOnly,validateCell,displayCell} from '/lib/columns.mjs';
import {PEOPLE_TYPES,namesOf,optionsOf,ruleProblems,needsAttention,lc} from '/lib/workflow-rules.mjs';

let ctx=null;
const esc=v=>ctx.esc(v),btn=(...a)=>ctx.button(...a),st=()=>ctx.getState();
let cssLoaded=false;
const loadCSS=()=>{if(cssLoaded||typeof document==='undefined')return;cssLoaded=true;if(document.querySelector('link[href^="/workflows.css"]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/workflows.css?v=r4';document.head.appendChild(l);};
export const canEditSheet=s=>!!s&&!isReadOnlyRole(accessRole(s));
const people=()=>st()?.people||[];
const sheetById=id=>st()?.sheets.find(s=>s.id===id);

export function initWorkflowsUI(c){
 ctx=c;loadCSS();
 Object.assign(c.actions,{
  'new-automation':()=>{const ss=ctx.currentSheets().filter(canEditSheet);if(!ss.length)return ctx.toast(ctx.currentSheets().length?'You can view these workflows, but only sheet editors can add one.':'Create a sheet first.');
   if(ss.length===1){ctx.setSheetId(ss[0].id);return workflowModal();}
   ctx.modal('Choose a sheet',ctx.selectField('Sheet','sheet',ss.map(s=>({value:s.id,label:s.name})),ss.some(s=>s.id===ctx.sheet()?.id)?ctx.sheet().id:ss[0].id),f=>{ctx.setSheetId(f.sheet);workflowModal();return false;},'Continue');},
  'add-workflow-action':()=>{const box=ctx.dialog.querySelector('#workflow-actions');box.insertAdjacentHTML('beforeend',workflowActionRow({type:'notify'}));},
  'workflow-run-history':el=>runHistory(el.dataset.id),
  'workflow-back':()=>workflowManager(),
 });
 const d=ctx.dialog;
 d.addEventListener('change',e=>{
  const t=e.target;if(!t.closest?.('.wf-builder'))return;
  if(t.name==='action-type'){const row=t.closest('.workflow-action');row.dataset.type=t.value;}
  if(t.name==='trigger')t.closest('.wf-builder').dataset.trigger=t.value;
  if(t.name==='columnId'||t.name==='trigger')paintEquals();
  if(t.matches('[data-wf="insert"]')&&t.value){const input=t.closest('.wf-message').querySelector('[name="action-message"]'),tok=`{${t.value}}`;input.value=(input.value&&!/\s$/.test(input.value)?input.value+' ':input.value)+tok;t.value='';input.focus();}
  if(d.dataset.wfWarned){delete d.dataset.wfWarned;const w=d.querySelector('#wf-warnings');if(w)w.hidden=true;}
 });
}

// ---- Wording -----------------------------------------------------------------------------------------
const colName=(s,id)=>s.columns.find(c=>c.id===id)?.name||'a deleted column';
function triggerText(s,a){
 const t=a.trigger||'change';
 if(t==='added')return 'When a row is added';
 if(t==='date')return `On the date in “${colName(s,a.columnId)}”`;
 return `When “${colName(s,a.columnId)}” changes to “${a.equals??''}”`;
}
function actionText(s,x){
 if(x.type==='set')return `set “${colName(s,x.columnId)}” to “${x.value??''}”`;
 if(x.type==='lock')return 'lock the row';
 const who=[...(x.recipientColumns||[]).map(id=>`people in “${colName(s,id)}”`),...namesOf(x.assignees)];
 const to=who.length?who.join(', '):'nobody';
 return x.type==='notify'?`tell ${to}`:x.type==='update'?`ask ${to} to update ${x.columnIds?.length??'every'} field${x.columnIds?.length===1?'':'s'}`:`ask ${to} to approve`;
}
const noCancel=()=>ctx.dialog.querySelector('.modal-foot button[data-action="close"]:not([aria-label])')?.remove();// read-only dialogs: Done is enough
const when=at=>{try{return new Date(at).toLocaleString();}catch{return String(at||'');}};

// ---- Automations page ---------------------------------------------------------------------------------
export function automationsPage(){
 loadCSS();
 const ss=ctx.currentSheets(),editable=ss.filter(canEditSheet);
 const head=ctx.pageHeader('REPEAT WORK, HANDLED','Automations','Cell changes, new rows and dates can start workflows.',editable.length?btn('+ New workflow','new-automation','','primary'):'');
 const cards=ss.map(s=>{const can=canEditSheet(s),list=s.automations||[],bad=list.filter(a=>needsAttention(s,a,people())).length;
  return `<section class="panel automation"><span class="automation-icon">ϟ</span><div><h3>${esc(s.name)}</h3><p>${list.length} workflow${list.length===1?'':'s'} · ${list.filter(a=>a.enabled!==false).length} active${bad?` · <span class="wf-attention-count">${bad} need${bad===1?'s':''} attention</span>`:''}</p>${can?'':'<p class="hint">Only editors of this sheet can change its workflows.</p>'}</div>${btn(can?'Manage workflows':'View workflows','workspace-workflows',`data-id="${s.id}"`)}</section>`;}).join('');
 const foot=editable.length?'<p class="hint">Date workflows are checked every minute while the server runs. Reminders go out on the day itself. Requests and notifications arrive in the Inbox.</p>':'<p class="hint">You can see these workflows. To change them, ask the sheet’s owner or an admin for edit access.</p>';
 return head+`<div class="page-body">${cards}${foot}</div>`;
}

// ---- Workflow list (per sheet) ----------------------------------------------------------------------------
export function workflowManager(){
 const s=ctx.sheet();if(!s)return;const can=canEditSheet(s);
 const cards=(s.automations||[]).map(a=>{
  const att=needsAttention(s,a,people()),acts=(a.actions||[{type:'set',columnId:a.targetColumnId,value:a.value}]);
  return `<article class="rule-card${att?' wf-needs':''}"><div><b>${esc(a.name)}</b><small>${esc(triggerText(s,a))}: ${esc(acts.map(x=>actionText(s,x)).join(', then '))} · ${a.enabled===false?'Paused':'Active'}</small>
  <small>${a.lastRun?'Last run '+when(a.lastRun):'Has not run yet'} · ${a.runCount||0} run${a.runCount===1?'':'s'}</small>${att?`<p class="wf-attention"><b>Needs attention:</b> ${esc(att)}</p>`:''}</div>
  <div class="wf-card-actions">${btn('Run history','workflow-run-history',`data-id="${a.id}"`)}${can?btn('Edit','edit-sheet-workflow',`data-id="${a.id}"`)+btn(a.enabled===false?'Enable':'Pause','toggle-sheet-workflow',`data-id="${a.id}"`)+btn('Delete','delete-sheet-workflow',`data-id="${a.id}"`):''}</div></article>`;}).join('');
 const top=can?`${btn('+ New workflow','create-sheet-workflow','','primary')}${btn('Check date workflows now','run-workflows')}`:'<p class="wf-readonly-note">You can view these workflows. Only editors of this sheet can change them; ask the sheet’s owner or an admin for edit access.</p>';
 ctx.modal('Automations · '+s.name,`${top}<div class="rule-list">${cards||'<p class="quiet-empty">No workflows on this sheet yet.</p>'}</div>`,()=>true,'Done');
 ctx.dialog.classList.add('wide-dialog');noCancel();
}

function runHistory(ruleId){
 const s=ctx.sheet(),a=s?.automations.find(x=>x.id===ruleId);if(!a)return;
 const runs=Array.isArray(a.runs)?a.runs:[];
 const rows=runs.map(r=>`<tr class="${r.problems?.length?'wf-run-bad':''}"><td>${esc(when(r.at))}</td><td>${esc(r.row||'')}</td><td>${r.to?.length?esc(r.to.join(', ')):'—'}</td><td>${r.problems?.length?r.problems.map(p=>`<div>${esc(p)}</div>`).join(''):'Done'}</td></tr>`).join('');
 ctx.modal('Run history · '+a.name,`<p class="hint">${esc(triggerText(s,a))}. The last ${runs.length||'few'} runs, newest first.${a.runCount&&a.runCount>runs.length?` ${a.runCount} runs in all.`:''}</p>${runs.length?`<div class="wf-runs-wrap"><table class="wf-runs"><thead><tr><th>When</th><th>Row</th><th>Told</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="quiet-empty">No runs recorded yet. Runs from before this update aren’t listed.</p>'}${btn('← Back to workflows','workflow-back','','text-button')}`,()=>true,'Done');
 ctx.dialog.classList.add('wide-dialog');noCancel();
}

// ---- Builder ---------------------------------------------------------------------------------------------
const checks=(name,items,picked)=>items.map(x=>`<label class="wf-check"><input type="checkbox" data-wf="${name}" value="${esc(x.value)}" ${picked.has(x.value)?'checked':''}><span>${esc(x.label)}</span></label>`).join('');
export function workflowActionRow(a={type:'notify'},s=ctx.sheet()){
 const type=a.type||'set',orig=esc(JSON.stringify(a));
 const peopleCols=s.columns.filter(c=>PEOPLE_TYPES.includes(c.type)),ppl=people();
 const named=namesOf(a.assignees),known=new Set(ppl.map(p=>lc(p.name))),unknown=named.filter(n=>ppl.length&&!known.has(lc(n)));
 const pickedPeople=new Set(ppl.filter(p=>named.some(n=>lc(n)===lc(p.name))).map(p=>p.name));
 const fields=s.columns.filter(c=>!isReadOnly(c)),fieldSet=new Set(a.columnIds||[]);
 const options=[{value:'set',label:'Change a cell'},{value:'lock',label:'Lock row'},{value:'update',label:'Ask for an update'},{value:'approval',label:'Ask for approval'},{value:'notify',label:'Send a notification'}];
 return `<div class="workflow-action" data-type="${esc(type)}" data-orig="${orig}">
 <div class="form-two">${ctx.selectField('Action','action-type',options,type)}<div class="wf-set">${ctx.selectField('Column to change','action-column',fields.map(c=>({value:c.id,label:c.name})),a.columnId)}</div></div>
 <div class="wf-set">${ctx.field('New value','action-value',a.value??'')}</div>
 <div class="wf-send"><fieldset class="wf-pick"><legend>Send to</legend>
  ${peopleCols.length?`<div class="wf-group"><small>People named in this row</small><div class="wf-checks">${checks('col',peopleCols.map(c=>({value:c.id,label:`People in “${c.name}”`})),new Set(a.recipientColumns||[]))}</div></div>`:''}
  <div class="wf-group"><small>${ppl.length?'These people':'No accounts yet'}</small><div class="wf-checks wf-people">${checks('person',ppl.map(p=>({value:p.name,label:p.name})),pickedPeople)}</div></div>
  ${unknown.length?`<p class="wf-warn">No account for ${unknown.map(n=>`“${esc(n)}”`).join(', ')}. ${unknown.length===1?'This name is':'These names are'} removed when you save.</p>`:''}
 </fieldset>
 <div class="wf-message"><label class="field">Message<input name="action-message" value="${esc(a.message||'')}" placeholder="{${esc(s.columns[0]?.name||'Item')}} is due today"></label>
  <label class="field wf-insert">Insert a value from the row<select data-wf="insert" aria-label="Insert a value from the row"><option value="">Choose a column…</option>${s.columns.map(c=>`<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('')}</select></label>
  <p class="hint">Words in braces, like {${esc(s.columns[0]?.name||'Item')}}, are replaced by that row’s value, so each message names its item.</p></div></div>
 <div class="wf-request"><fieldset class="wf-pick"><legend><span class="wf-only-update">Fields to ask for</span><span class="wf-only-approval">Fields to show the approver</span></legend><div class="wf-checks">${checks('field',fields.map(c=>({value:c.id,label:c.name})),fieldSet)}</div><p class="hint wf-only-update">Only these fields are shown, and each must be filled in.</p></fieldset>
  ${ctx.selectField('Send answers to','action-reply',[{value:'',label:'The workflow’s owner'},...ppl.map(p=>({value:p.name,label:p.name}))],a.replyTo||'')}</div>
 ${btn('Remove action','remove-workflow-action','','text-button')}</div>`;
}
function equalsHTML(s,columnId,value){
 const c=s.columns.find(x=>x.id===columnId),opts=optionsOf(c);
 if(!opts.length)return ctx.field('Changes to','equals',value??'');
 const cur=String(value??''),list=opts;
 const odd=cur!==''&&!opts.some(o=>o===cur)?`<option value="${esc(cur)}" selected>“${esc(cur)}” (not an option)</option>`:'';
 return `<label class="field">Changes to<select name="equals">${odd}${list.map(o=>`<option value="${esc(o)}" ${o===cur||(!cur&&!odd&&o===list[0])?'selected':''}>${esc(c.type==='checkbox'?(o==='true'?'Checked':'Unchecked'):o)}</option>`).join('')}</select></label>`;
}
function paintEquals(){
 const d=ctx.dialog,wrap=d.querySelector('#wf-equals'),s=sheetById(d.querySelector('.wf-builder')?.dataset.sheet);if(!wrap||!s)return;
 const col=d.querySelector('[name="columnId"]')?.value,cur=d.querySelector('[name="equals"]')?.value??'';
 wrap.innerHTML=equalsHTML(s,col,cur);
}
function readSteps(s){
 return [...ctx.dialog.querySelectorAll('.workflow-action')].map(el=>{
  let base={};try{base=JSON.parse(el.dataset.orig||'{}');}catch{}
  const type=el.querySelector('[name="action-type"]').value,q=sel=>el.querySelector(sel),all=name=>[...el.querySelectorAll(`[data-wf="${name}"]:checked`)].map(x=>x.value);
  const {columnId,value,assignees,recipientColumns,columnIds,replyTo,message,...rest}=base;
  if(type==='set')return {...rest,type,columnId:q('[name="action-column"]').value,value:q('[name="action-value"]').value};
  if(type==='lock')return {...rest,type};
  const out={...rest,type,assignees:all('person').join(', '),recipientColumns:all('col'),message:q('[name="action-message"]').value.trim()};
  if(type==='update'||type==='approval'){out.columnIds=all('field').filter(id=>s.columns.some(c=>c.id===id));const r=q('[name="action-reply"]').value;if(r)out.replyTo=r;}
  return out;
 });
}
export function workflowModal(existing){
 const s=ctx.sheet();if(!s)return;
 if(!canEditSheet(s))return ctx.toast('Only editors of this sheet can change its workflows.');
 const a=existing?{...existing,actions:existing.actions||[{type:'set',columnId:existing.targetColumnId,value:existing.value}]}:{trigger:'change',conditions:[],actions:[{type:'notify'}]};
 const triggerCols=s.columns.filter(c=>!isReadOnly(c)),firstCol=a.columnId||triggerCols[0]?.id;
 ctx.modal(existing?'Edit workflow':'Create workflow',`<div class="wf-builder" data-sheet="${esc(s.id)}" data-trigger="${esc(a.trigger||'change')}">`+ctx.field('Workflow name','name',a.name||'','text','required')
  +`<div class="form-two">${ctx.selectField('Starts','trigger',[{value:'change',label:'When a cell changes to a value'},{value:'added',label:'When a row is added'},{value:'date',label:'On a date in the row'}],a.trigger||'change')}<div class="wf-trigger-col">${ctx.selectField('Column','columnId',triggerCols.map(c=>({value:c.id,label:c.name})),firstCol)}</div></div>`
  +`<div id="wf-equals" class="wf-trigger-value">${equalsHTML(s,firstCol,a.equals)}</div><p class="hint wf-trigger-date">Runs once for each row on the day its date is reached (UTC). Reminders aren’t sent for dates already past.</p>`
  +'<h3>Conditions</h3>'+ctx.conditionsUI(a.conditions||[],a.match||'all')
  +`<h3>Actions</h3><div id="workflow-actions">${a.actions.map(x=>workflowActionRow(x,s)).join('')}</div>${btn('+ Add action','add-workflow-action','','text-button')}
  <p class="hint">Actions run in order, once per matching event. A locked row skips “Change a cell”. The person who made the change isn’t notified about it.</p><div id="wf-warnings" class="wf-warnings" hidden></div></div>`,
 f=>{
  const steps=readSteps(s);if(!steps.length)throw Error('Add at least one action.');
  if(f.trigger==='date'&&s.columns.find(c=>c.id===f.columnId)?.type!=='date')throw Error('Date workflows need a date column.');
  const me=ctx.me(),owner=a.owner||(people().some(p=>lc(p.name)===lc(me))?people().find(p=>lc(p.name)===lc(me)).name:undefined);
  const rule={...a,id:a.id||ctx.uid(),name:f.name.trim(),trigger:f.trigger,columnId:f.trigger==='added'?(a.columnId||''):f.columnId,equals:f.trigger==='change'?String(f.equals??'').trim():(a.equals??''),match:f.match,conditions:ctx.readConditions(),actions:steps,enabled:a.enabled!==false,...(owner?{owner}:{})};
  const probs=ruleProblems(s,rule,people()),errors=probs.filter(p=>p.level==='error'),warnings=probs.filter(p=>p.level==='warning').map(p=>p.text);
  if(errors.length)throw Error(errors[0].text+'.');
  const d=ctx.dialog,key=JSON.stringify(warnings);
  if(warnings.length&&d.dataset.wfWarned!==key){d.dataset.wfWarned=key;const box=d.querySelector('#wf-warnings');box.innerHTML=`<b>Check before saving</b><ul>${warnings.map(w=>`<li>${esc(w)}.</li>`).join('')}</ul><p>Press Save again to save anyway.</p>`;box.hidden=false;box.scrollIntoView({block:'nearest'});throw Error('Check the warnings, then press Save again to save anyway.');}
  delete d.dataset.wfWarned;
  // Reminder-only date rules: saving new recipients or wording sends today's reminders again with them.
  const changed=!existing||JSON.stringify(existing.actions)!==JSON.stringify(rule.actions)||existing.columnId!==rule.columnId||existing.trigger!==rule.trigger;
  if(rule.trigger==='date'&&changed&&rule.actions.every(x=>x.type==='notify')&&rule.dateRuns){const today=new Date().toISOString().slice(0,10);rule.dateRuns=Object.fromEntries(Object.entries(rule.dateRuns).filter(([,v])=>v!==today));}
  return ctx.mutate('Saved workflow '+rule.name,n=>{const sh=n.sheets.find(x=>x.id===s.id),i=sh.automations.findIndex(x=>x.id===rule.id);if(i<0)sh.automations.push(rule);else sh.automations[i]=rule;});
 });
 ctx.dialog.classList.add('wide-dialog');delete ctx.dialog.dataset.wfWarned;
}

// ---- A request from a workflow or a person ---------------------------------------------------------------
const blank=v=>v===''||v==null||Array.isArray(v)&&!v.length;
export function openRequest(id){
 const state=st(),me=ctx.me(),q=state.requests.find(x=>x.id===id),s=state.sheets.find(s=>s.id===q?.sheetId),r=s?.rows.find(r=>r.id===q.rowId);
 if(!r)return ctx.toast('The source row was deleted.');
 const eligible=q.assignees.some(n=>lc(n)===lc(me)),responded=q.responses?.some(x=>lc(x.by)===lc(me)),can=q.status==='Open'&&eligible&&!responded;
 const cols=(q.columnIds||[]).map(cid=>s.columns.find(c=>c.id===cid)).filter(Boolean);
 const asked=q.type==='update'?cols.filter(c=>!isReadOnly(c)&&!String(r.cells[c.id]||'').startsWith('=')):[];
 const answersTo=q.replyTo||(q.by!=='Automation'?q.by:'');
 const ro=c=>`<label class="field">${esc(c.name)}<div class="readonly">${esc(displayCell(ctx.val(s,r,c),c))||'—'}</div></label>`;
 const fieldsHTML=cols.map(c=>can&&q.type==='update'&&asked.includes(c)?`<div class="wf-required">${ctx.cellField(s,{...r,locked:r.locked},c,'req-'+c.id)}</div>`:ro(c)).join('');
 const decision=can&&q.type==='approval'?`<label class="field wf-decision">Your decision<select name="decision" required><option value="" selected>Choose Approve or Decline…</option><option value="Approved">Approve</option><option value="Declined">Decline</option></select></label>`:'';
 ctx.modal(q.title,`<p><b>${esc(q.status)}</b> · ${esc(s.name)} / ${esc(ctx.title(s,r))}</p><p class="hint">Sent to ${esc(q.assignees.join(', '))}${answersTo?`. Answers go to ${esc(answersTo)}`:''}.</p>${decision}${r.locked&&q.type==='update'?'<p class="locked-note">This row is locked. Updates are disabled until it is unlocked.</p>':''}${can&&q.type==='update'&&asked.length?`<p class="hint">Fields marked * are required. If nothing needs changing, say so in the note.</p>`:''}<div class="detail-fields">${fieldsHTML}</div>${ctx.reviewNotes(q.responses||[])}${can?`<label class="field">Response note<textarea name="note" rows="3"></textarea></label>`:`<p class="hint">${responded?'Your response has been recorded.':!eligible?'Only the people this request was sent to can respond.':'This request is closed.'}</p>`}`,
 f=>{
  if(!can)return true;
  if(q.type==='update'&&r.locked)throw Error('Unlock this row before submitting an update.');
  if(q.type==='approval'&&!['Approved','Declined'].includes(f.decision))throw Error('Choose Approve or Decline.');
  const cells={};let changed=false;
  if(q.type==='update')for(const c of asked){const v=ctx.readCellField(c,'req-'+c.id,f,r.cells[c.id],s);validateCell(c,v);if(blank(v))throw Error(`Fill in “${c.name}”.`);if(JSON.stringify(v)!==JSON.stringify(r.cells[c.id]??''))changed=true;cells[c.id]=v;}
  if(q.type==='update'&&!changed&&!String(f.note||'').trim())throw Error('Nothing changed. Change a field, or add a note to confirm the values are right.');
  const now=new Date().toISOString();
  return ctx.mutate('Responded to request',n=>{const request=n.requests.find(x=>x.id===q.id),row=n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id);Object.assign(row.cells,cells);request.responses||=[];request.responses.push({id:ctx.uid(),by:me,at:now,text:f.note||'',decision:q.type==='approval'?f.decision:'Submitted'});request.status=q.type==='update'?'Submitted':request.responses.some(x=>x.decision==='Declined')?'Declined':q.assignees.every(name=>request.responses.some(x=>lc(x.by)===lc(name)&&x.decision==='Approved'))?'Approved':'Open';
   // A person's own request: tell them here. A workflow's request: the server tells its replyTo person.
   if(!q.replyTo&&q.by&&q.by!=='Automation')n.inbox.push({id:ctx.uid(),sheetId:s.id,rowId:r.id,requestId:q.id,to:q.by,by:me,at:now,text:`${me} responded to ${q.title}`,kind:'response',read:false});});
 },can?'Submit response':'Done');
 ctx.dialog.classList.add('wide-dialog');if(!can)noCancel();
 // Required marks: a red * after each asked-for field's name.
 for(const el of ctx.dialog.querySelectorAll('.wf-required label.field, .wf-required legend, .wf-required label.check-field')){const t=[...el.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());const star=document.createElement('span');star.className='wf-star';star.textContent=' *';star.setAttribute('aria-hidden','true');if(t){const w=document.createElement('span');t.replaceWith(w);w.append(t,star);}else el.append(star);}
}
