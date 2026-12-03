// v0.16 Q: form builder model (items/sections, order, conditions, duplicate), branding, Close form,
// form Trash kind (delete → Trash → restore with the same id) and the /f/<id>?brand= route.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {formItems,questionIds,moveItem,defaultQuestionIds,conditionProblems,responseCount,duplicateForm,withSections,brandUrl,brandHTML,assertFormOpen,closedPageHTML} from '../lib/form-layout.mjs';
import {planTrash,addedIds,restoreItem,describeCount,filterTrash} from '../lib/trash-state.mjs';
import {renderFormPage,buildSubmission} from '../lib/forms.mjs';
import * as settings from '../lib/form-settings.mjs';
import {startServer,upload} from './helpers/files-server.mjs';
import {diffState} from '../lib/state-patch.mjs';

const FILE='0b5f4c1e-8a1d-4f2e-9c3b-1d2e3f4a5b6c';
const sheet=()=>({id:'s1',workspaceId:'w1',name:'Punch list',columns:[{id:'item',name:'Item',type:'text',primary:true},{id:'trade',name:'Trade',type:'select',options:['Tile','Paint']},{id:'loc',name:'Location',type:'text'},{id:'due',name:'Due',type:'date'},{id:'n',name:'No.',type:'autonumber'},{id:'f',name:'Calc',type:'text',formula:'=1'}],
 rows:[{id:'r1',cells:{},source:{form:'form-0001'}},{id:'r2',cells:{}},{id:'r3',cells:{},source:{form:'form-0001'}}],automations:[],
 forms:[{id:'form-0001',name:'Report a punch item',columnIds:['item','trade','loc'],requiredIds:['item'],conditions:{loc:{columnId:'trade',op:'filled'}},items:[{type:'question',columnId:'item'},{type:'section',id:'sec-1',title:'Where',description:'On site'},{type:'question',columnId:'trade'},{type:'question',columnId:'loc'}],brand:{logo:{fileId:FILE,name:'logo.png'}}}]});

test('items: sections in order, columnIds kept in sync, old forms still read', () => {
 const s=sheet(),f=s.forms[0];
 assert.deepEqual(formItems(f,s).map(i=>i.type==='section'?'§'+i.title:i.columnId),['item','§Where','trade','loc']);
 const old={columnIds:['loc','item']};assert.deepEqual(formItems(old),[{type:'question',columnId:'loc'},{type:'question',columnId:'item'}]);
 // A question added by older code (columnIds only) is kept, at the end; unknown/duplicate ones are dropped.
 const mixed={columnIds:['item','due'],items:[{type:'question',columnId:'item'},{type:'question',columnId:'item'},{type:'question',columnId:'gone'}]};
 assert.deepEqual(questionIds(formItems(mixed,s)),['item','due']);
 assert.deepEqual(moveItem(['a','b','c','d'],0,2),['b','c','a','d']);assert.deepEqual(moveItem(['a','b','c'],2,0),['c','a','b']);
});

test('new forms ask only the primary column (VIEW-24); conditions must point back; responses and duplicate', () => {
 const s=sheet();assert.deepEqual(defaultQuestionIds(s),['item']);
 assert.deepEqual(conditionProblems(s.forms[0],s),[]);
 const moved={...s.forms[0],items:moveItem(s.forms[0].items,3,0)};moved.columnIds=questionIds(moved.items);
 assert.match(conditionProblems(moved,s)[0],/Location.*asked before it/);
 assert.equal(responseCount(s,'form-0001'),2);
 const copy=duplicateForm({...s.forms[0],closed:true},{makeId:()=>'form-9999',names:['Report a punch item','Report a punch item (copy)']});
 assert.equal(copy.id,'form-9999');assert.equal(copy.name,'Report a punch item (copy 2)');assert.equal(copy.closed,false);assert.deepEqual(copy.items,s.forms[0].items);
});

test('respondent page: sections between questions, logo via the form route, escaped; closed forms', () => {
 const s=sheet(),html=renderFormPage(s,s.forms[0]);
 assert.ok(html.indexOf('data-q="item"')<html.indexOf('data-section="sec-1"')&&html.indexOf('data-section="sec-1"')<html.indexOf('data-q="trade"'));
 assert.match(html,new RegExp(`src="/f/form-0001\\?brand=logo&amp;v=${FILE.slice(0,8)}"`));assert.ok(!html.includes('form-cover'),'no cover set');
 assert.equal(withSections({columnIds:['a'],items:[{type:'question',columnId:'a'},{type:'section',id:'x',title:'Empty'}]},[{id:'a',html:'<A>'}]),'<A>','a trailing section without questions is left out');
 const evil={...s.forms[0],items:[{type:'section',id:'"><x',title:'<img src=x onerror=1>'},{type:'question',columnId:'item'}]};
 assert.ok(!renderFormPage(s,evil).includes('<img src=x'));
 assert.equal(brandUrl({id:'a',brand:{logo:{fileId:'../../etc/passwd'}}},'logo'),'','only file ids');
 assert.equal(brandHTML({id:'a'}).logo,'');
 const closed={...s.forms[0],closed:true,closedMessage:'Back on Monday.'};
 const page=renderFormPage(s,closed);assert.match(page,/Back on Monday\./);assert.ok(!page.includes('id="public-form"'));assert.equal(page,closedPageHTML(s,closed));
 const st={sheets:[{...s,forms:[closed]}]};
 assert.throws(()=>buildSubmission(st,'form-0001',{answers:{item:'x'}}),e=>e.status===403&&/Back on Monday/.test(e.message));
 assert.doesNotThrow(()=>assertFormOpen({}));
 assert.ok(buildSubmission({sheets:[s]},'form-0001',{answers:{item:'Chipped tile'}}).rowId,'open forms still take responses');
});

test('Trash kind form: planned when deleted, restored on its sheet with the same id', () => {
 const prev={workspaces:[{id:'w1',name:'W'}],folders:[],sheets:[sheet()]};
 const next=structuredClone(prev);next.sheets[0].forms=[];
 const [e,...rest]=planTrash(prev,next);assert.equal(rest.length,0);
 assert.equal(e.kind,'form');assert.equal(e.itemId,'form-0001');assert.equal(e.sheetId,'s1');assert.equal(e.payload.count.responses,2);
 assert.equal(describeCount({kind:'form',count:{responses:2}}),'2 responses');
 assert.equal(filterTrash([{kind:'form',name:'x'},{kind:'row',name:'y'}],{kind:'form'}).length,1);
 // A column deleted meanwhile: its question goes, the rest comes back.
 const later=structuredClone(next);later.sheets[0].columns=later.sheets[0].columns.filter(c=>c.id!=='loc');
 const r=restoreItem(later,e);assert.deepEqual(r,{kind:'form',id:'form-0001',workspaceId:'w1',sheetId:'s1'});
 const f=later.sheets[0].forms[0];assert.deepEqual(f.columnIds,['item','trade']);assert.deepEqual(f.conditions,{});assert.ok(!f.items.some(i=>i.columnId==='loc'));
 assert.throws(()=>restoreItem(later,e),/already back/);
 assert.deepEqual(addedIds(next,later),['form-0001'],'the trash entry goes once the form is back');
 const noSheet=structuredClone(next);noSheet.sheets=[];assert.throws(()=>restoreItem(noSheet,e),x=>x.needsSheet);
 // Deleting the whole sheet keeps its forms inside the sheet entry, not as separate form entries.
 const gone=structuredClone(prev);gone.sheets=[];assert.deepEqual(planTrash(prev,gone).map(x=>x.kind),['sheet']);
});

test('form settings stub: defaults, normalisation and validation (Part P replaces it at merge)', () => {
 const s=sheet();assert.equal(settings.FORM_SETTINGS_DEFAULTS.maxFiles,10);
 const n=settings.normalizeFormSettings({mode:'odd',defaults:{trade:'Tile',nope:'x'},lookupColumnIds:['loc','due','item'],maxFiles:500},s);
 assert.equal(n.mode,'create');assert.deepEqual(n.defaults,{trade:'Tile'});assert.deepEqual(n.lookupColumnIds,['loc','due']);assert.equal(n.maxFiles,50);
 assert.deepEqual(settings.validateFormSettings({defaults:{trade:'Tile'}},s),[]);
 assert.match(settings.validateFormSettings({defaults:{trade:'Brick'}},s)[0],/Trade/);
 assert.match(settings.validateFormSettings({filesColumnId:'loc'},s)[0],/Files column/);
});

test('app.js hands the builder to /form-builder.mjs with marked hook lines; served to the browser', async () => {
 const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
 assert.ok(!/function formBuilder\(/.test(app)&&!/function formsPage\(/.test(app));
 assert.match(app,/import \{initFormBuilder,formsPage\} from '\/form-builder\.mjs';\/\/ v0\.16 Q/);assert.match(app,/initFormBuilder\(\{.*\}\);\/\/ v0\.16 Q/);
 const mod=await readFile(new URL('../public/form-builder.mjs',import.meta.url),'utf8');
 assert.match(mod,/import \* as formSettings from '\/lib\/form-settings\.mjs'/,'namespace import: a renamed export can never break the app');
});

const PNG=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52]);
const H={'X-Sheets-Client':'form-builder-test'};
test('server: brand image route, Close form, delete → Trash → restore brings the same link back', async () => {
 const srv=await startServer();
 try{
  let st=(await srv.api('GET','/api/state')).body;const s=st.state.sheets[0],col=s.columns[0].id;
  const logo=(await upload(srv,{name:'logo.png',bytes:PNG,sheetId:s.id,headers:H})).body;
  const txt=(await upload(srv,{name:'x.txt',bytes:Buffer.from('<script>1</script>'),sheetId:s.id,headers:H})).body;
  const form={id:'form-brand-1',name:'Daily log',columnIds:[col],requiredIds:[],items:[{type:'section',id:'a',title:'Today'},{type:'question',columnId:col}],brand:{logo:{fileId:logo.id,name:'logo.png'},cover:{fileId:txt.id,name:'x.txt'}},public:true};
  let next=structuredClone(st.state);next.sheets[0].forms.push(form);
  let x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'form'},H);assert.equal(x.status,200,x.text);
  let r=await fetch(srv.base+'/f/form-brand-1?brand=logo');assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.match(r.headers.get('content-security-policy'),/sandbox/);assert.deepEqual(Buffer.from(await r.arrayBuffer()),PNG);
  assert.equal((await fetch(srv.base+'/f/form-brand-1?brand=cover')).status,404,'only raster images are served');
  assert.equal((await fetch(srv.base+'/f/form-brand-1?brand=../x')).status,404);
  assert.match(await (await fetch(srv.base+'/f/form-brand-1')).text(),/data-section="a"/);
  // Close form: page says so, submissions refused.
  st=(await srv.api('GET','/api/state')).body;next=structuredClone(st.state);next.sheets[0].forms.find(f=>f.id==='form-brand-1').closed=true;
  x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'close'},H);assert.equal(x.status,200,x.text);
  assert.match(await (await fetch(srv.base+'/f/form-brand-1')).text(),/isn’t accepting responses/);
  x=await srv.api('POST','/api/forms/form-brand-1/submit',{answers:{[col]:'x'}});assert.equal(x.status,403);
  // Delete → Trash (kind form) → restore: same id, link works again.
  st=(await srv.api('GET','/api/state')).body;next=structuredClone(st.state);next.sheets[0].forms=next.sheets[0].forms.filter(f=>f.id!=='form-brand-1');
  x=await srv.api('POST','/api/patch',{revision:st.revision,patch:diffState(st.state,next),label:'Deleted form Daily log'},H);assert.equal(x.status,200,x.text);
  assert.equal((await fetch(srv.base+'/f/form-brand-1')).status,404);
  const t=(await srv.api('GET','/api/trash')).body.items.find(i=>i.kind==='form');assert.ok(t,'form is in Trash');assert.equal(t.name,'Daily log');assert.equal(t.itemId,'form-brand-1');
  x=await srv.api('POST',`/api/trash/${t.id}/restore`,{},H);assert.equal(x.status,200,x.text);assert.equal(x.body.restored.kind,'form');
  assert.equal((await fetch(srv.base+'/f/form-brand-1')).status,200);
  assert.ok(!(await srv.api('GET','/api/trash')).body.items.some(i=>i.kind==='form'));
  assert.equal((await fetch(srv.base+'/lib/form-layout.mjs')).status,200);assert.equal((await fetch(srv.base+'/lib/form-settings.mjs')).status,200);
 }finally{await srv.stop();}
});
