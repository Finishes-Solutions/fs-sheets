// Review 4 toolbar (TBX-01, TBX-03, TBX-05): personal sort/filter state, checklist filters, labels, phone More items.
import test from 'node:test';
import assert from 'node:assert/strict';
import {viewKey,readView,writeView,effectiveSorts,sortIsPersonal,effectiveFilter,choicesFor,operatorsFor,conditionText,sortText,duplicateFilter,askLine,phoneMoreItems,cellTokens} from '../public/toolbar-state.mjs';
import {sheetOperators,matchesConditions} from '../lib/sheet-tools.mjs';
import {askNames} from '../lib/toolbar-access.mjs';

const sheet={id:'s1',columns:[{id:'item',name:'Item',type:'text'},{id:'eta',name:'ETA',type:'date'},{id:'st',name:'Status',type:'select',options:['Ordered','Delivered','Backordered']},{id:'ok',name:'Received',type:'checkbox'},{id:'who',name:'Buyer',type:'contact'},{id:'crew',name:'Crew',type:'people'}],
 rows:[{id:'a',cells:{item:'Tile',eta:'2026-10-02',st:'Delivered',ok:true,who:'Ann Lee',crew:'Ann Lee, Bo Diaz'}},{id:'b',cells:{item:'Paint',eta:'2026-09-01',st:'Ordered',ok:false,who:'Bo Diaz',crew:''}}],
 sorts:[{columnId:'item',direction:'asc'}],savedFilters:[{id:'f1',name:'Delivered POs',conditions:[{columnId:'st',operator:'anyOf',value:['Delivered']}],match:'all'}]};
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),m};};
const get=(s,r,c)=>r.cells[c.id];

test('personal view: per person and sheet, sort falls back to the shared one',()=>{
 const st=memory(),k=viewKey('u1','s1');assert.equal(k,'sheets-view:u1:s1');assert.notEqual(viewKey('u2','s1'),k);
 assert.deepEqual(readView(st,k),{});
 assert.deepEqual(effectiveSorts(sheet,{}),[{columnId:'item',direction:'asc'}],'shared sort when you have none');assert.equal(sortIsPersonal(sheet,{}),false);
 writeView(st,k,{sorts:[{columnId:'eta',direction:'asc'}]});const v=readView(st,k);
 assert.deepEqual(effectiveSorts(sheet,v),[{columnId:'eta',direction:'asc'}]);assert.equal(sortIsPersonal(sheet,v),true);
 assert.deepEqual(effectiveSorts(sheet,{sorts:[]}),[],'an empty personal sort turns the shared one off for you');
 assert.deepEqual(effectiveSorts(sheet,{sorts:[{columnId:'gone',direction:'asc'}]}),[],'sorts on deleted columns are ignored');
 writeView(st,k,{});assert.equal(st.m.has(k),false,'an empty view is removed');
 assert.equal(sortText(sheet,[{columnId:'eta',direction:'asc'}]),'ETA ↑');assert.equal(sortText(sheet,[{columnId:'eta',direction:'desc'},{columnId:'item',direction:'asc'}]),'ETA ↓ +1');
});

test('filters: your unsaved filter wins over a saved one; labels read plainly',()=>{
 assert.equal(effectiveFilter(sheet,{},'f1').name,'Delivered POs');assert.equal(effectiveFilter(sheet,{},'nope'),null);
 const mine={filter:{conditions:[{columnId:'eta',operator:'past',value:''}],match:'all'}};
 assert.equal(effectiveFilter(sheet,mine,'f1').personal,true);
 assert.equal(conditionText(sheet,{columnId:'st',operator:'anyOf',value:['Delivered']},sheetOperators),'Status is Delivered');
 assert.equal(conditionText(sheet,{columnId:'st',operator:'anyOf',value:['Delivered','Ordered']},sheetOperators),'Status is any of Delivered, Ordered');
 assert.equal(conditionText(sheet,{columnId:'st',operator:'noneOf',value:['Delivered']},sheetOperators),'Status is not Delivered');
 assert.equal(conditionText(sheet,{columnId:'ok',operator:'anyOf',value:['true']},sheetOperators),'Received is Checked');
 assert.equal(conditionText(sheet,{columnId:'eta',operator:'past',value:''},sheetOperators),'ETA is in the past');
 assert.equal(duplicateFilter(sheet,'  delivered pos ')?.id,'f1','same name, any case or spacing');assert.equal(duplicateFilter(sheet,'Delivered POs','f1'),null,'not itself');
});

test('checklists: choices and operators by column type; anyOf/noneOf match on the server and browser',()=>{
 assert.deepEqual(choicesFor(sheet,sheet.columns[2]).map(x=>x.value),['Ordered','Delivered','Backordered']);
 assert.deepEqual(choicesFor(sheet,sheet.columns[3]).map(x=>x.label),['Checked','Unchecked']);
 assert.deepEqual(choicesFor(sheet,sheet.columns[4],{people:[{name:'Cy Park'}]}).map(x=>x.value),['Cy Park','Ann Lee','Bo Diaz']);
 assert.deepEqual(choicesFor(sheet,sheet.columns[5]).map(x=>x.value),['Ann Lee','Bo Diaz'],'multi-person cells split');
 assert.deepEqual(operatorsFor(sheet.columns[2],sheetOperators).map(x=>x[0]),['anyOf','noneOf','empty','notEmpty'],'a checklist first, no free text');
 assert.equal(operatorsFor(sheet.columns[1],sheetOperators)[0][0],'equals');assert.equal(operatorsFor(sheet.columns[0],sheetOperators)[0][0],'contains');
 const m=(cond,r)=>matchesConditions(sheet,r,[cond],'all',get);
 assert.equal(m({columnId:'st',operator:'anyOf',value:['delivered ']},sheet.rows[0]),true,'case and spaces ignored');
 assert.equal(m({columnId:'st',operator:'anyOf',value:['Delivered']},sheet.rows[1]),false);
 assert.equal(m({columnId:'st',operator:'noneOf',value:['Delivered']},sheet.rows[1]),true);
 assert.equal(m({columnId:'ok',operator:'anyOf',value:['false']},sheet.rows[1]),true);
 assert.equal(m({columnId:'crew',operator:'anyOf',value:['Bo Diaz']},sheet.rows[0]),true);
 assert.equal(m({columnId:'st',operator:'anyOf',value:'Ordered, Delivered'},sheet.rows[1]),true,'a typed list (format rules) works too');
 assert.deepEqual(cellTokens(sheet.columns[3],''),['false']);
});

test('viewer line, phone More items, and who to ask',()=>{
 assert.equal(askLine('viewer',['Marcus Bell']),'You can view, filter and export. Ask Marcus Bell to edit.');
 assert.equal(askLine('commenter',['A','B','C']),'You can view, filter and comment. Ask A or B to edit.');
 assert.equal(askLine('viewer',[]),'You can view, filter and export. Ask the sheet’s owner to edit.');
 const ed=phoneMoreItems({readOnly:false,hasSelection:false}).map(x=>x[0]);
 for(const a of ['sort','columns-manager','row-comments','sheet-history','share-sheet','export-menu'])assert.ok(ed.includes(a),a);
 assert.ok(!ed.includes('tbx-format'));assert.ok(phoneMoreItems({readOnly:false,hasSelection:true}).some(x=>x[0]==='tbx-format'),'Format when cells are selected');
 const ro=phoneMoreItems({readOnly:true,hasSelection:true}).map(x=>x[0]);assert.ok(ro.includes('tbx-print'));assert.ok(!ro.includes('format-rules')&&!ro.includes('tbx-format')&&!ro.includes('tbx-all-tools'));
 const users={listShares:({resourceType})=>resourceType==='sheet'?[{userId:'v',role:'viewer'},{userId:'a',role:'admin'}]:[{userId:'o',role:'owner'},{userId:'x',role:'owner'}],getUser:id=>({o:{name:'Dana Whitaker',active:true},a:{name:'Marcus Bell',active:true},x:{name:'Gone',active:false},v:{name:'Greg',active:true}})[id]};
 assert.deepEqual(askNames({users,state:{sheets:[{id:'s1',workspaceId:'w1'}]},type:'sheet',id:'s1'}),['Dana Whitaker','Marcus Bell']);
});
