// v0.16 P: form settings (lib/form-settings.mjs) and the submission pipeline's new modes (lib/forms.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {FORM_SETTINGS_DEFAULTS,FORM_SETTING_KEYS,formSettings,validateFormSettings,parseDefault,defaultProblem,eligibleColumns,rowMatches,appendLine,formQuestionIds,formSections,notifyTargets} from '../lib/form-settings.mjs';
import {buildSubmission,formFields,formRows,formRowValues,formEmails,renderFormPage,FORM_PATH,inputValue} from '../lib/forms.mjs';

const cols=[
 {id:'title',name:'Item',type:'text',options:[],formula:''},
 {id:'unit',name:'Unit',type:'text',options:[],formula:''},
 {id:'status',name:'Status',type:'select',options:['Open','In progress','Done'],formula:''},
 {id:'project',name:'Project',type:'text',options:[],formula:''},
 {id:'due',name:'Due',type:'date',options:[],formula:''},
 {id:'who',name:'Submitted by',type:'text',options:[],formula:''},
 {id:'photos',name:'Photos',type:'image',options:[],formula:''},
 {id:'log',name:'Progress log',type:'longText',options:[],formula:''},
 {id:'ok',name:'Checked',type:'checkbox',options:[],formula:''},
 {id:'calc',name:'Calc',type:'text',options:[],formula:'=1'},
];
const row=(id,title,unit,status,extra={})=>({id,parentId:null,cells:{title,unit,status,project:'',due:'',who:'',photos:[],log:'',ok:false,calc:'',...extra},comments:[],attachments:[]});
const sheet=(form={})=>({id:'s1',name:'Punch list',columns:structuredClone(cols),rows:[row('r1','Paint wall','101','Open'),row('r2','Fix door','102','Done'),row('r3','Replace tile','201','In progress',{log:'2026-12-01 09:00 · Ann: started'})],forms:[{id:'form-p-0001',name:'Punch item',columnIds:['title','unit','status','due','log','ok','photos','who','calc'],requiredIds:['title'],...form}]});
const st=(form,extra={})=>({sheets:[sheet(form)],people:[{id:'p-ann',name:'Ann',email:'ann@example.com',notify:{}},{id:'p-bo',name:'Bo',email:'bo@example.com',notify:{formSubmissions:false}},{id:'p-cy',name:'Cy'}],inbox:[],...extra});

test('settings: defaults, lenient normalization, strict validation', () => {
 assert.deepEqual(formSettings({}),{...FORM_SETTINGS_DEFAULTS,defaults:{},lookupColumnIds:[],rowFilter:[],notify:{to:[],includeAnswers:true}},'old forms = defaults');
 assert.ok(FORM_SETTING_KEYS.includes('notify')&&FORM_SETTING_KEYS.includes('mode'));
 const s=sheet().columns&&sheet();
 const n=formSettings({mode:'nope',maxFiles:500,maxFileMB:5000,photoMaxPx:10,nameColumnId:'photos',filesColumnId:'photos',appendColumnId:'title',lookupColumnIds:['unit','status','due'],defaults:{status:'Nope',project:'Harbor View',calc:'x'},rowFilter:[{columnId:'status',op:'not',value:'Done'},{columnId:'x',op:'bad'}],notify:{to:['p-ann',' ann@x.com ','p-ann',7]}},{sheet:s,maxFileMB:300});
 assert.equal(n.mode,'create');assert.equal(n.maxFiles,10);assert.equal(n.maxFileMB,300,'capped by the server');assert.equal(n.photoMaxPx,2560);
 assert.equal(n.nameColumnId,null,'a Files column can’t hold the name');assert.equal(n.filesColumnId,'photos');assert.equal(n.appendColumnId,null,'append needs long text');
 assert.deepEqual(n.lookupColumnIds,['unit','status']);assert.deepEqual(n.defaults,{project:'Harbor View'},'invalid defaults dropped');
 assert.deepEqual(n.rowFilter,[{columnId:'status',op:'not',value:'Done'}]);assert.deepEqual(n.notify.to,['p-ann','ann@x.com']);
 assert.deepEqual(validateFormSettings({name:'Old',columnIds:[]},s),[],'old forms are valid');
 assert.deepEqual(validateFormSettings({name:'F',defaults:{gone:'x'},nameColumnId:'gone'},s),[],'deleted columns never block a save');
 const p=validateFormSettings({name:'F',mode:'edit',defaults:{status:'Nope',due:'tomorrow'},nameColumnId:'photos',filesColumnId:'title',appendColumnId:'unit',maxFiles:0,maxFileMB:0,shrinkPhotos:'yes',photoMaxPx:5,lookupColumnIds:['a','b','c'],rowFilter:[{columnId:'status',op:'??'}],notify:{to:['not-an@email']},closed:'no',items:[{type:'x'}]},s);
 for(const re of [/mode/,/Status/,/Due/,/Photos.*text, contact/,/Item.*Files column/,/Unit.*long text/,/1 to 50 files/,/at least 1 MB/,/shrinkPhotos/,/photo size/,/lookup/,/row filter/,/not an email/,/closed/,/items/])assert.ok(p.some(x=>re.test(x)),re+' in '+p.join(' | '));
});

test('settings: defaults parse like the column, eligible columns, row filter, append, order, recipients', () => {
 const s=sheet(),c=id=>s.columns.find(x=>x.id===id);
 assert.equal(parseDefault(c('status'),'Open'),'Open');assert.throws(()=>parseDefault(c('status'),'Closed'),/listed options/);
 assert.equal(parseDefault(c('due'),'2026-12-24'),'2026-12-24');assert.throws(()=>parseDefault(c('due'),'soon'));
 assert.equal(parseDefault(c('ok'),true),true);assert.throws(()=>parseDefault(c('calc'),'1'),/can’t have a default/);assert.throws(()=>parseDefault(c('photos'),'x'),/can’t have a default/);assert.throws(()=>parseDefault(c('project'),'=1+1'),/formula/);
 assert.equal(defaultProblem(c('status'),'Open'),null);assert.match(defaultProblem(c('status'),'Closed'),/isn’t one of its options/);
 assert.deepEqual(eligibleColumns(s,'files').map(x=>x.id),['photos']);assert.deepEqual(eligibleColumns(s,'append').map(x=>x.id),['log']);
 assert.ok(eligibleColumns(s,'name').every(x=>['text','longText'].includes(x.type)));assert.ok(!eligibleColumns(s,'question').some(x=>['calc','photos'].includes(x.id)));
 assert.equal(rowMatches(s,s.rows[1],[{columnId:'status',op:'not',value:'done'}]),false);assert.equal(rowMatches(s,s.rows[0],[{columnId:'status',op:'not',value:'Done'}]),true);
 assert.equal(rowMatches(s,s.rows[0],[{columnId:'unit',op:'contains',value:'10'},{columnId:'project',op:'empty'}]),true);assert.equal(rowMatches(s,s.rows[0],[{columnId:'ok',op:'equals',value:'yes'}]),false);
 assert.equal(appendLine('',' first ',{at:'2026-12-03T14:05:00',by:'Sam'}),'2026-12-03 14:05 · Sam: first');
 assert.equal(appendLine('a\n','b',{at:'2026-12-04T08:00:00'}),'a\n2026-12-04 08:00: b');assert.equal(appendLine('keep','  ',{}),'keep');
 const f={columnIds:['a','b','c'],items:[{type:'section',id:'s1',title:'Where'},{type:'question',columnId:'c'},{type:'section',id:'s2',title:'What',description:'Details'},{type:'question',columnId:'a'}]};
 assert.deepEqual(formQuestionIds(f),['c','a','b']);assert.deepEqual(formQuestionIds({columnIds:['x','y']}),['x','y']);
 assert.deepEqual(formSections(f).map(x=>[x.title,x.beforeColumnId]),[['Where','c'],['What','a']]);
 const t=notifyTargets({notify:{to:['p-ann','ann@example.com','p-cy','x@y.co','nobody','p-zz']}},st().people);
 assert.deepEqual(t.map(x=>[x.name,x.email]),[['Ann','ann@example.com'],['Cy',null],['x@y.co','x@y.co']],'deduped; people without email still get an inbox item');
});

test('create mode: hidden defaults, name column, stored files into the Files column, notifications', () => {
 const form={defaults:{status:'Open',project:'Harbor View',due:'2026-12-24'},nameColumnId:'who',filesColumnId:'photos',maxFiles:2,notify:{to:['p-ann','p-bo','p-cy','pm@example.com'],includeAnswers:true}};
 const state=st(form),files=[{id:'11111111-1111-4111-8111-111111111111',name:'wall.jpg',mime:'image/jpeg',size:1234},{id:'22222222-2222-4222-8222-222222222222',name:'spec.pdf',mime:'application/pdf',size:99}];
 assert.ok(!formFields(state.sheets[0],state.sheets[0].forms[0]).some(f=>['who','photos','calc'].includes(f.id)),'name and Files columns are not questions');
 const r=buildSubmission(state,'form-p-0001',{answers:{title:'Scuffed wall',status:'In progress'},submitter:'Sam'},{storedFiles:files,now:'2026-12-03T10:00:00.000Z'});
 const out=r.state.sheets[0].rows.at(-1);
 assert.equal(out.cells.status,'In progress','an answer wins over the default');assert.equal(out.cells.project,'Harbor View');assert.equal(out.cells.due,'2026-12-24');
 assert.equal(out.cells.who,'Sam');assert.deepEqual(out.cells.photos,files.map(f=>f.id));
 assert.deepEqual(out.attachments.map(a=>[a.fileId,a.columnId,a.type]),[[files[0].id,'photos','image/jpeg'],[files[1].id,'photos','application/pdf']]);
 assert.deepEqual(r.fileIds,files.map(f=>f.id));
 const signed=buildSubmission(state,'form-p-0001',{answers:{title:'x'},submitter:'Spoofed'},{user:{name:'Ann'}});assert.equal(signed.state.sheets[0].rows.at(-1).cells.who,'Ann','signed-in name wins');
 assert.deepEqual(signed.state.inbox.map(i=>i.to),['Bo','Cy'],'the signed-in submitter isn’t told about their own response');
 assert.deepEqual(r.state.inbox.map(i=>[i.to,i.kind]),[['Ann','form'],['Bo','form'],['Cy','form']]);
 const mails=formEmails(r,{appUrl:'http://sheets.local:4317/'});
 assert.deepEqual(mails.map(m=>m.to),['ann@example.com','pm@example.com'],'Bo turned form emails off; Cy has no address');
 assert.equal(mails[0].subject,'New response: Punch item');assert.match(mails[0].text,/Item: Scuffed wall/);assert.match(mails[0].text,/Files: wall\.jpg, spec\.pdf/);
 assert.match(mails[0].text,/http:\/\/sheets\.local:4317\/sheets\/s1\?row=/);assert.match(mails[0].html,/Open the row/);
 assert.doesNotMatch(formEmails({...r,includeAnswers:false},{}).at(0).text,/Status: In progress/,'answers can be left out');
 assert.throws(()=>buildSubmission(state,'form-p-0001',{answers:{title:'x'}},{storedFiles:[...files,{...files[0],id:'3'}]}),e=>e.fieldErrors.__files&&/up to 2 files/.test(e.message));
 assert.throws(()=>buildSubmission(st(),'form-p-0001',{answers:{title:'x'}},{storedFiles:files}),/does not accept files/);
 const e=(()=>{try{buildSubmission(state,'form-p-0001',{answers:{due:'nope'}});}catch(x){return x;}})();
 assert.equal(e.status,400);assert.equal(e.fieldErrors.title,'Item is required.');assert.match(e.fieldErrors.due,/^Due:/);
 const closed=st({closed:true});assert.throws(()=>buildSubmission(closed,'form-p-0001',{answers:{title:'x'}}),e2=>e2.status===403);
 assert.match(renderFormPage(closed.sheets[0],closed.sheets[0].forms[0]),/isn’t accepting responses/);
});

test('update mode: row picker, prefill, only changed answers, append log, files, filter', () => {
 const form={mode:'update',lookupColumnIds:['unit'],rowFilter:[{columnId:'status',op:'not',value:'Done'}],appendColumnId:'log',filesColumnId:'photos',nameColumnId:'who',defaults:{project:'Ignored'}};
 const state=st(form),s=state.sheets[0],f=s.forms[0];
 assert.deepEqual(formRows(s,f).rows.map(r=>r.id),['r1','r3'],'Done rows are not offered');
 assert.deepEqual(formRows(s,f,{q:'201'}).rows.map(r=>[r.title,r.lookups[0].text]),[['Replace tile','201']],'search by lookup column');
 assert.equal(formRows(s,f,{q:'paint 101'}).rows.length,1);
 const v=formRowValues(s,f,'r3');assert.equal(v.values.status,'In progress');assert.equal(v.values.ok,false);assert.ok(!('log' in v.values),'the log is shown, not prefilled');assert.match(v.log,/started/);
 assert.throws(()=>formRowValues(s,f,'r2'),e=>e.status===404);
 const r=buildSubmission(state,'form-p-0001',{rowId:'r3',answers:{status:'In progress',due:'2026-12-10',log:'Grout done'},submitter:'Sam'},{now:'2026-12-03T15:30:00',storedFiles:[{id:'33333333-3333-4333-8333-333333333333',name:'tile.jpg',mime:'image/jpeg',size:5}]});
 const out=r.state.sheets[0].rows.find(x=>x.id==='r3');
 assert.equal(r.mode,'update');assert.equal(r.state.sheets[0].rows.length,3,'no new row');
 assert.equal(out.cells.due,'2026-12-10');assert.equal(out.cells.title,'Replace tile','unanswered fields untouched');assert.equal(out.cells.project,'','no defaults in update mode');
 assert.equal(out.cells.log,'2026-12-01 09:00 · Ann: started\n2026-12-03 15:30 · Sam: Grout done');assert.equal(out.cells.who,'Sam');
 assert.deepEqual(out.cells.photos,['33333333-3333-4333-8333-333333333333']);assert.match(out.comments.at(-1).text,/Updated by Sam/);
 assert.deepEqual(r.changed.sort(),['due','log','photos','who'].sort(),'unchanged status not written');
 const cleared=buildSubmission(state,'form-p-0001',{rowId:'r1',answers:{unit:''}});assert.equal(cleared.state.sheets[0].rows[0].cells.unit,'','clearing a non-required answer clears it');
 assert.throws(()=>buildSubmission(state,'form-p-0001',{rowId:'r1',answers:{title:''}}),e=>e.fieldErrors.title==='Item is required.');
 assert.throws(()=>buildSubmission(state,'form-p-0001',{rowId:'r1',answers:{status:'Open'}}),/Nothing changed/);
 assert.throws(()=>buildSubmission(state,'form-p-0001',{rowId:'r2',answers:{due:'2026-12-01'}}),e=>e.status===404,'filtered rows can’t be updated');
 assert.throws(()=>buildSubmission(state,'form-p-0001',{answers:{due:'2026-12-01'}}),e=>!!e.fieldErrors.__row);
 const locked=st(form);locked.sheets[0].rows[0].locked=true;assert.throws(()=>buildSubmission(locked,'form-p-0001',{rowId:'r1',answers:{due:'2026-12-01'}}),e=>e.status===409);
 assert.equal(inputValue({type:'multiselect'},'a, b').length,2);assert.equal(inputValue({type:'datetime'},'2026-12-03T10:00:00Z'),'2026-12-03T10:00');
});

test('form page: paths, upload controls, signed-in name, update picker, sections', () => {
 for(const p of ['/f/form-p-0001','/api/forms/form-p-0001/submit','/api/forms/form-p-0001/rows','/api/forms/form-p-0001/rows/r1','/api/forms/form-p-0001/uploads','/api/forms/form-p-0001/uploads/11111111-1111-4111-8111-111111111111/complete'])assert.equal(p.match(FORM_PATH)?.[1],'form-p-0001',p);
 for(const p of ['/api/forms/form-p-0001/other','/api/forms/form-p-0001/uploads/x/complete','/api/forms/x'])assert.equal(p.match(FORM_PATH),null,p);
 const state=st({filesColumnId:'photos',maxFiles:3,maxFileMB:50,nameColumnId:'who',items:[{type:'section',id:'a',title:'The <work>'},{type:'question',columnId:'status'},{type:'question',columnId:'title'}]}),s=state.sheets[0],f=s.forms[0];
 const html=renderFormPage(s,f,{user:{name:'Ann <A>'},maxBytes:20*1024*1024});
 assert.match(html,/Take photo/);assert.match(html,/capture="environment"/);assert.match(html,/Choose files/);assert.match(html,/Up to 3 files, 20 MB each/,'capped by the server limit');
 assert.match(html,/value="Ann &lt;A&gt;" readonly/);assert.match(html,/Signed in as Ann &lt;A&gt;/);
 assert.match(html,/<h2>The &lt;work&gt;<\/h2>/);assert.ok(html.indexOf('data-q="status"')<html.indexOf('data-q="title"'),'items order');
 const cfg=JSON.parse(html.split('id="form-config">')[1].split('</script>')[0]);assert.equal(cfg.files.maxFiles,3);assert.equal(cfg.files.maxBytes,20*1024*1024);assert.equal(cfg.user.name,'Ann <A>');assert.equal(cfg.files.shrinkPhotos,true);assert.equal(cfg.files.photoMaxPx,2560);
 assert.match(html,/id="err-title"/,'an error slot next to each question');
 const up=st({mode:'update',lookupColumnIds:['unit']});const uh=renderFormPage(up.sheets[0],up.sheets[0].forms[0]);
 assert.match(uh,/id="row-search"/);assert.match(uh,/Search by Item, Unit/);assert.match(uh,/<div id="questions" hidden>/);assert.match(uh,/Save update/);
 const old=st();assert.doesNotMatch(renderFormPage(old.sheets[0],old.sheets[0].forms[0]),/Take photo/,'forms without files show no upload box');
});
