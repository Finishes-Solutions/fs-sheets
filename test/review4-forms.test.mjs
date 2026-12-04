// UI/UX review 4, forms & automations: FRM-02 (Send to, row values in messages, reminders on the day),
// FRM-03 (request fields kept, answers to the owner, required fields), FRM-04 (inbox filters, row names,
// no self-notifications), FRM-06 (rule problems, run history).
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRecipients,fillTemplate,triggerMatches,ruleProblems,addRun,needsAttention,personName,cellPeople} from '../lib/workflow-rules.mjs';
import {runWorkflows,validateWorkflows,normalizeMetadata,checkWorkflowEdits,notifyRequestResponses} from '../lib/workflows.mjs';
import {collectAssignments,collectWatchers} from '../lib/notify.mjs';
import {INBOX_FILTERS,rowLabel,myInbox,unreadCount} from '../public/inbox.mjs';

const people=[{id:'p1',name:'Ray Delgado',email:'ray@x.test'},{id:'p2',name:'Luis Ortega',email:'luis@x.test'},{id:'p3',name:'Brianna Cole'},{id:'p4',name:'Marcus Bell'}];
const cols=[{id:'item',name:'Item',type:'text'},{id:'loc',name:'Location',type:'text'},{id:'sev',name:'Severity',type:'select',options:['Low','Medium','High']},{id:'to',name:'Assigned to',type:'contact'},{id:'crew',name:'Crew',type:'people'},{id:'due',name:'Due',type:'date'},{id:'st',name:'Status',type:'select',options:['Open','Closed']},{id:'ok',name:'Received',type:'checkbox'}];
const row=(id,cells)=>({id,parentId:null,cells:{item:'',loc:'',sev:'',to:'',crew:'',due:'',st:'Open',ok:false,...cells},comments:[],attachments:[]});
const sheetWith=(rows,automations=[])=>({id:'s',workspaceId:'w',name:'HV – Punch list',columns:cols,rows,automations,forms:[]});
const stateWith=(sheet,extra={})=>({schemaVersion:1,workspaces:[{id:'w',name:'W'}],folders:[],reports:[],sheets:[sheet],people,requests:[],inbox:[],activity:[],...extra});

test('Send to resolves accounts and People/Contact columns; unknown names are problems, not recipients',()=>{
 const s=sheetWith([]),r=row('r',{to:'luis@x.test',crew:'Brianna Cole, Acme Sub'});
 const out=resolveRecipients(s,r,{assignees:'Ray Delgado, Ray Delgato',recipientColumns:['to','crew']},people);
 assert.deepEqual(out.names,['Ray Delgado','Luis Ortega','Brianna Cole']);
 assert.deepEqual(out.problems,['No account for “Ray Delgato”','“Acme Sub” in “Crew” has no account']);
 assert.deepEqual(resolveRecipients(s,row('e',{}),{recipientColumns:['to']},people),{names:[],problems:['“Assigned to” is empty on this row']});
 // No accounts yet (local use): typed names still work.
 assert.deepEqual(resolveRecipients(s,r,{assignees:'Reviewer'},[]).names,['Reviewer']);
 assert.deepEqual(cellPeople({type:'contact'},{name:'Ray Delgado',email:'ray@x.test'}),['Ray Delgado']);
});

test('messages insert the row’s values; trigger values ignore case and stray spaces',()=>{
 const s=sheetWith([]),r=row('r',{item:'Seam lifting at corner',loc:'Unit 608 – Kitchen'});
 assert.equal(fillTemplate('{Item} · {location} is due today {Nope}',s,r),'Seam lifting at corner · Unit 608 – Kitchen is due today {Nope}');
 assert.equal(triggerMatches('High','high '),true);assert.equal(triggerMatches(true,'true'),true);assert.equal(triggerMatches('High','Low'),false);
 assert.equal(personName('Luis Ortega (form)'),'Luis Ortega');
});

test('rule problems: unknown recipient, value not an option, lock before an update request, no fields',()=>{
 const s=sheetWith([]);
 const rule={trigger:'change',columnId:'sev',equals:'Hihg',actions:[{type:'lock'},{type:'update',assignees:'Ray Delgato',columnIds:['st']}]};
 const texts=ruleProblems(s,rule,people).map(p=>p.level+': '+p.text);
 assert.ok(texts.some(t=>/^warning: The trigger value “Hihg” isn’t one of the options/.test(t)),texts.join('\n'));
 assert.ok(texts.some(t=>/no account for “Ray Delgato”/.test(t)));
 assert.ok(texts.some(t=>/“Lock row” runs before this update request/.test(t)));
 assert.ok(ruleProblems(s,{trigger:'added',actions:[{type:'notify'}]},people).some(p=>p.level==='error'&&/choose who to send it to/.test(p.text)));
 assert.ok(ruleProblems(s,{trigger:'added',owner:'Ray Delgado',actions:[{type:'update',assignees:'Ray Delgado',columnIds:[]}]},people).some(p=>p.level==='error'&&/pick the fields/.test(p.text)));
 assert.equal(ruleProblems(s,{trigger:'change',columnId:'sev',equals:'High',owner:'Marcus Bell',actions:[{type:'update',recipientColumns:['to'],columnIds:['st']},{type:'lock'}]},people).length,0);
});

test('date reminders go to each row’s assignee, name the item, fire on the day only, and are logged',()=>{
 const rule={id:'rem',name:'Punch due',trigger:'date',columnId:'due',conditions:[{columnId:'st',operator:'not',value:'Closed'}],actions:[{type:'notify',recipientColumns:['to'],message:'{Item} · {Location} is due today'}]};
 const rows=[row('a',{item:'Seam lifting',loc:'Unit 608',to:'Luis Ortega',due:'2026-12-04'}),row('b',{item:'Paint',loc:'Lobby',to:'Brianna Cole',due:'2026-12-04'}),row('c',{item:'Old',loc:'L2',to:'Ray Delgado',due:'2026-11-01'}),row('d',{item:'Nobody',due:'2026-12-04'}),row('e',{item:'Done',to:'Ray Delgado',due:'2026-12-04',st:'Closed'})];
 const before=stateWith(sheetWith(rows,[rule])),after=structuredClone(before);
 runWorkflows(before,after,{scheduled:true,now:'2026-12-04T12:00:00Z'});
 assert.deepEqual(after.inbox.map(i=>i.to+': '+i.text).sort(),['Brianna Cole: Paint · Lobby is due today','Luis Ortega: Seam lifting · Unit 608 is due today']);
 const runs=after.sheets[0].automations[0].runs;
 assert.equal(runs.length,3);assert.deepEqual(runs.find(r=>r.rowId==='d').problems,['“Assigned to” is empty on this row','Nobody was told']);
 assert.match(needsAttention(after.sheets[0],after.sheets[0].automations[0],people),/Last run|“Assigned to” is empty/);
 // The next minute: nothing new, and the same problem isn't logged again.
 const again=structuredClone(after);runWorkflows(after,again,{scheduled:true,now:'2026-12-04T12:01:00Z'});
 assert.equal(again.inbox.length,2);assert.equal(again.sheets[0].automations[0].runs.length,3);
});

test('the person who made the change is not notified about it (forms included)',()=>{
 const rule={id:'n',name:'High',trigger:'change',columnId:'sev',equals:'High',actions:[{type:'notify',assignees:'Marcus Bell, Luis Ortega',message:'{Item} is high'}]};
 const before=stateWith(sheetWith([row('a',{item:'Leak',sev:'Low'})],[rule])),after=structuredClone(before);
 after.sheets[0].rows[0].cells.sev='High';
 normalizeMetadata(before,after,'Luis Ortega (form)');runWorkflows(before,after);
 assert.deepEqual(after.inbox.map(i=>i.to),['Marcus Bell']);assert.equal(after.inbox[0].text,'Leak is high');
});

test('workflow requests keep their fields, go to replyTo/owner, and answers reach that person',()=>{
 const rule={id:'po',name:'Delivered',owner:'Dana Whitaker',trigger:'change',columnId:'st',equals:'Closed',actions:[{type:'update',assignees:'Ray Delgado',columnIds:['ok','st'],replyTo:'Marcus Bell',message:'Confirm {Item}'}]};
 const before=stateWith(sheetWith([row('a',{item:'PO-1047'})],[rule])),after=structuredClone(before);
 after.sheets[0].rows[0].cells.st='Closed';runWorkflows(before,after);
 const q=after.requests[0];
 assert.deepEqual(q.columnIds,['ok','st']);assert.equal(q.replyTo,'Marcus Bell');assert.equal(q.title,'Confirm PO-1047');assert.equal(q.ruleId,'po');
 // Ray answers: Marcus is told by the server.
 const answered=structuredClone(after);answered.requests[0].responses.push({id:'x',by:'Ray Delgado',at:'t',text:'12 boxes',decision:'Submitted'});answered.requests[0].status='Submitted';
 notifyRequestResponses(after,answered,'Ray Delgado');
 assert.equal(answered.inbox.at(-1).to,'Marcus Bell');assert.match(answered.inbox.at(-1).text,/^Ray Delgado responded to “Confirm PO-1047” — 12 boxes/);
 // An asked-for field left blank is refused.
 const blank=structuredClone(after);blank.sheets[0].rows[0].cells.st='';blank.requests[0].responses.push({id:'y',by:'Ray Delgado',at:'t',text:'',decision:'Submitted'});
 assert.throws(()=>notifyRequestResponses(after,blank,'Ray Delgado'),/Fill in “Status”/);
 // Without replyTo, the owner gets the answers; a locked row is flagged in the run history.
 const r2={...rule,id:'po2',actions:[{type:'lock'},{type:'update',assignees:'Ray Delgado',columnIds:['st']}]};
 const b2=stateWith(sheetWith([row('a',{})],[r2])),a2=structuredClone(b2);a2.sheets[0].rows[0].cells.st='Closed';runWorkflows(b2,a2);
 assert.equal(a2.requests[0].replyTo,'Dana Whitaker');assert.deepEqual(a2.sheets[0].automations[0].runs[0].problems,['The row is locked, so nobody can answer the update request']);
});

test('saving a workflow: typed names without an account are refused, the saver becomes owner, old names stay',()=>{
 const base=stateWith(sheetWith([],[{id:'old',name:'Old',trigger:'added',columnId:'',actions:[{type:'notify',assignees:'Ray Delgato'}]}]));
 const add=structuredClone(base);add.sheets[0].automations.push({id:'new',name:'New',trigger:'added',columnId:'',actions:[{type:'notify',assignees:'Ray Delgato'}]});
 assert.throws(()=>checkWorkflowEdits(base,add,'Marcus Bell'),/“Ray Delgato” has no account/);
 const ok=structuredClone(base);ok.sheets[0].automations.push({id:'new',name:'New',trigger:'added',columnId:'',actions:[{type:'notify',recipientColumns:['to']}]});
 checkWorkflowEdits(base,ok,'Marcus Bell');assert.equal(ok.sheets[0].automations[1].owner,'Marcus Bell');
 const rename=structuredClone(base);rename.sheets[0].automations[0].name='Renamed';checkWorkflowEdits(base,rename,'Marcus Bell');// unrelated edit to an old rule still saves
 assert.throws(()=>validateWorkflows(stateWith(sheetWith([],[{id:'x',name:'x',trigger:'added',columnId:'',actions:[{type:'notify',assignees:''}]}]))),/Choose who to send it to/);
 validateWorkflows(stateWith(sheetWith([],[{id:'x',name:'x',trigger:'added',columnId:'',actions:[{type:'notify',recipientColumns:['to']}]}])));
});

test('assignments and watchers skip the person behind a form submission',()=>{
 const before=stateWith(sheetWith([])),after=structuredClone(before);
 after.sheets[0].rows.push(row('n',{item:'Chipped tile',to:'Luis Ortega',crew:'Brianna Cole'}));
 collectAssignments(before,after,'Luis Ortega (form)');
 assert.deepEqual(after.inbox.map(i=>i.to),['Brianna Cole']);
 const b2=stateWith(sheetWith([{...row('w',{item:'A'}),watchers:['Luis Ortega']}])),a2=structuredClone(b2);a2.sheets[0].rows[0].cells.item='B';
 collectWatchers(b2,a2,'Luis Ortega (form)');assert.equal(a2.inbox.filter(i=>i.kind==='watch').length,0);
});

test('inbox filters, counts and row labels',()=>{
 const s=sheetWith([row('a',{item:'Seam lifting at corner',loc:'Unit 608 – Kitchen'})]);
 const show=(sh,r,c)=>r.cells[c.id];
 assert.equal(rowLabel(s,s.rows[0],show),'Seam lifting at corner · Unit 608 – Kitchen');
 const inbox=[{id:1,to:'Ray Delgado',kind:'notify',read:false},{id:2,to:'ray delgado',kind:'update',requestId:'q',read:false},{id:3,to:'Ray Delgado',kind:'mention',read:true},{id:4,to:'Ray Delgado',kind:'assignment',read:false},{id:5,to:'Luis Ortega',kind:'notify',read:false},{id:6,to:'Ray Delgado',kind:'access',read:false}];
 const mine=myInbox({inbox},'Ray Delgado');assert.equal(mine.length,5);assert.equal(unreadCount({inbox},'Ray Delgado'),4);
 const count=id=>mine.filter(INBOX_FILTERS.find(f=>f[0]===id)[2]).length;
 assert.deepEqual(['all','unread','requests','mentions','reminders','assigned'].map(count),[5,4,2,1,1,1]);
});

test('run history keeps the newest entries',()=>{
 const rule={};for(let i=0;i<25;i++)addRun(rule,{at:'2026-12-04T00:00:'+String(i).padStart(2,'0')+'Z',rowId:'r'+i,row:'R',to:['A'],problems:[]});
 assert.equal(rule.runs.length,20);assert.equal(rule.runs[0].rowId,'r24');
});
