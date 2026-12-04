// Review 4 phone fixes: card fields (FLD-04), deep-outline labels (FLD-07), Assigned to me and template ranking (FLD-08).
import test from 'node:test';
import assert from 'node:assert/strict';
import {pickCardFields,fillerColumns,statusColumn,priorityColumn,dateColumn,contactColumn,closedOption,reopenOption,isClosedValue,isBlankValue,levelLabel,cardIndent,contactNames,isMine,assignedToMe,pushRecentSheet} from '../public/phone-cards-core.mjs';
import {rankItems,searchAll} from '../lib/search.mjs';

const col=(id,name,type,extra={})=>({id,name,type,...extra});
const punch=[col('item','Item','text'),col('no','#','autoNumber'),col('loc','Location','text'),col('lvl','Level','select',{options:['L1','L2']}),col('trade','Trade','select',{options:['Tile']}),col('sev','Severity','select',{options:['Low','Medium','High','Critical']}),col('st','Status','select',{options:['Open','In progress','Ready for review','Closed','Back-charge']}),col('to','Assigned to','contact'),col('by','Found by','contact'),col('found','Date found','date'),col('due','Due','date'),col('ph','Photos','image'),col('notes','Notes','longText'),col('mod','Modified','updatedAt')];
const rfis=[col('rfi','RFI #','text'),col('subj','Subject','text'),col('q','Question','longText'),col('st','Status','select',{options:['Open','Answered','Closed']}),col('pr','Priority','select',{options:['Low','Normal','Urgent']}),col('asked','Asked','date'),col('rdue','Response due','date'),col('bic','Ball in court','select',{options:['GC']}),col('askedBy','Asked by','contact'),col('cost','Cost impact','checkbox')];

test('the fixed card rule picks status, severity, the due date and the assignee',()=>{
 const {pills,facts,picked}=pickCardFields(punch);
 assert.deepEqual(pills.map(c=>c.name),['Status','Severity']);
 assert.deepEqual(facts.map(c=>c.name),['Due','Assigned to']);// "Due" wins over the first date, "Date found"
 assert.equal(picked.length,4);
 const r=pickCardFields(rfis);
 assert.deepEqual(r.pills.map(c=>c.name),['Status','Priority']);
 assert.deepEqual(r.facts.map(c=>c.name),['Response due','Asked by']);
 assert.equal(priorityColumn(rfis.filter(c=>c.id!=='pr')),null,'a checkbox called "Cost impact" is not a priority');
});

test('without due-style names the first date and first contact are used; hidden and primary columns never lead',()=>{
 const cols=[col('a','Task','text'),col('b','Start','date'),col('c','End','date'),col('d','Reviewer','contact'),col('e','Status','select',{hidden:true,options:['Open']})];
 assert.equal(dateColumn(cols).name,'Start');
 assert.equal(contactColumn(cols).name,'Reviewer');
 const {picked}=pickCardFields(cols);
 assert.deepEqual(picked.map(c=>c.name),['Start','Reviewer']);
 assert.equal(statusColumn([col('x','Status note','text')]),null,'status must be a dropdown');
});

test('a sheet override picks its own card fields; unknown and primary ids are ignored',()=>{
 const {pills,facts}=pickCardFields(punch,['loc','item','gone','st']);
 assert.deepEqual(pills.map(c=>c.name),['Status']);
 assert.deepEqual(facts.map(c=>c.name),['Location']);
 assert.deepEqual(pickCardFields(punch,[]).picked.map(c=>c.name),['Status','Severity','Due','Assigned to']);
});

test('filler fields skip system, long and file columns',()=>{
 const {picked}=pickCardFields(punch);
 assert.deepEqual(fillerColumns(punch,picked,2).map(c=>c.name),['Location','Level']);
 assert.deepEqual(fillerColumns(punch,picked,0),[]);
 assert.ok(!fillerColumns(punch,picked,20).some(c=>['#','Photos','Notes','Modified'].includes(c.name)));
});

test('Mark closed and Reopen pick sensible options',()=>{
 assert.equal(closedOption(punch.find(c=>c.id==='st')),'Closed');
 assert.equal(reopenOption(punch.find(c=>c.id==='st')),'Open');
 const outline=col('s','Status','select',{options:['Not started','In progress','In review','Complete','Blocked']});
 assert.equal(closedOption(outline),'Complete');
 assert.equal(reopenOption(outline),'Not started');
 assert.equal(closedOption(col('s','Status','select',{options:['A','B']})),null);
 assert.ok(isClosedValue('Closed')&&isClosedValue(' done ')&&isClosedValue('Answered'));
 assert.ok(!isClosedValue('Open')&&!isClosedValue('Not complete')&&!isClosedValue(''));
 assert.ok(isBlankValue('')&&isBlankValue(null)&&isBlankValue([])&&isBlankValue(false)&&!isBlankValue(0));
});

test('deep outline cards name their level and parent; the indent stops at four steps',()=>{
 assert.equal(levelLabel(17,'Sign-off 1.16'),'L17 · in Sign-off 1.16');
 assert.equal(levelLabel(2,''),'L2');
 assert.deepEqual([0,1,4,5,17].map(cardIndent),[0,1,4,4,4]);
});

test('contact cells match me by name or email in any of their shapes',()=>{
 const me={name:'Ray Delgado',email:'ray@x.test'};
 assert.deepEqual(contactNames('Ray Delgado <ray@x.test>'),['ray delgado','ray@x.test']);
 assert.ok(isMine('Ray Delgado',me)&&isMine('RAY@x.test',me)&&isMine(['Jess','Ray Delgado'],me)&&isMine({name:'ray delgado'},me)&&isMine('Jess, Ray Delgado',me));
 assert.ok(!isMine('Ray',me)&&!isMine('',me)&&!isMine('Ray Delgado',{}));
});

test('Assigned to me counts open rows per sheet, skips templates, closed rows and "Found by"',()=>{
 const sheet=(id,name,folderId,rows)=>({id,name,folderId,columns:punch,rows:rows.map((c,i)=>({id:id+i,cells:c}))});
 const me={name:'Ray Delgado'};
 const state={folders:[{id:'tpl',template:true},{id:'field'}],sheets:[
  sheet('a','HV – Punch list','field',[{to:'Ray Delgado',st:'Open',sev:'High'},{to:'Ray Delgado',st:'Closed'},{to:'Jess',by:'Ray Delgado',st:'Open'},{to:'Ray Delgado',st:'Open',due:'2026-01-01'},{to:'Ray Delgado',st:'Open',sev:'Low',due:'2027-01-01'}]),
  sheet('b','Punch list','tpl',[{to:'Ray Delgado',st:'Open'}]),
  sheet('c','Other','field',[{to:'Ray Delgado',st:'Open'}]),
 ]};
 const out=assignedToMe(state,me,{today:'2026-12-04'});
 assert.deepEqual(out.map(x=>[x.sheet.name,x.count,x.urgent]),[['HV – Punch list',3,2],['Other',1,0]]);
 assert.deepEqual(assignedToMe(state,{}),[]);
});

test('recent sheets keep the newest first without duplicates',()=>{
 assert.deepEqual(pushRecentSheet(['b','a'],'a'),['a','b']);
 assert.deepEqual(pushRecentSheet(null,'x'),['x']);
 assert.equal(pushRecentSheet([1,2,3,4,5,6,7,8],9).length,8);
});

test('search ranks template sheets last among equally good matches and better ones',()=>{
 const items=[{key:'sheet:t',kind:'sheet',label:'Punch list',demote:true,detail:'Template · Company Ops › Project templates'},{key:'sheet:hv',kind:'sheet',label:'HV – Punch list'},{key:'sheet:lk',kind:'sheet',label:'LK – Punch list'}];
 const ranked=rankItems(items,'punch list');
 assert.equal(ranked.at(-1).item.key,'sheet:t');
 const {groups}=searchAll(items,'punch list');
 assert.equal(groups[0].matches.at(-1).item.key,'sheet:t');
 assert.equal(groups[0].hidden,0,'seven look-alike sheets fit in the Sheets group');
});
