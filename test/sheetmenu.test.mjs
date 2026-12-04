// Review 4 (sheetmenu): Duplicate sheet / Save as template, connected-column settings, number and date formats.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {duplicateSheet,duplicateSummary,copyName,sheetTemplate,placeChoices,parsePlace,sheetNameTaken} from '../public/sheet-duplicate.mjs';
import {connectionInfo,connectionSummary,connectionColumnFields,linkedRowText,connectionSettings} from '../public/column-connection.mjs';
import {typeSections,buildColumn} from '../public/column-editor.mjs';
import {validateDataColumn,rollupValue} from '../lib/columns-data.mjs';
import {validateCell,displayCell,cellValue,formatChoice} from '../lib/columns.mjs';
import {normalizeDate} from '../public/date-values.mjs';
import {createCalculator} from '../lib/formulas.mjs';

const U=()=>randomUUID();
function project(){
 const fsId=U(),poId=U(),room=U(),code=U(),qty=U(),po=U(),link=U(),lq=U(),ll=U(),files=U(),fr1=U(),fr2=U(),r1=U(),r2=U(),file=U();
 const finish={id:fsId,workspaceId:'hv',folderId:'pre',name:'HV – Finish schedule',columns:[{id:room,name:'Room / surface',type:'text',formula:'',options:[]},{id:code,name:'Finish code',type:'text',formula:'',options:[]},{id:qty,name:'Qty',type:'number',formula:'',options:[]}],
  rows:[{id:fr1,cells:{[room]:'Kitchen – Floor',[code]:'T-1',[qty]:120},comments:[],attachments:[]},{id:fr2,cells:{[room]:'Bath – Floor',[code]:'T-2',[qty]:40},comments:[],attachments:[]}],forms:[],automations:[]};
 const pos={id:poId,workspaceId:'hv',folderId:'pre',name:'HV – Procurement / POs',description:'POs',source:{file:'x.xlsx'},
  columns:[{id:po,name:'PO #',type:'text',formula:'',options:[]},{id:link,name:'Finish schedule lines',type:'connected',formula:'',options:[]},{id:lq,name:'Linked quantity',type:'rollup',connectionColumnId:link,rollupColumn:'Qty',rollupAggregate:'sum',formula:'',options:[]},{id:ll,name:'Linked lines',type:'rollup',connectionColumnId:link,rollupColumn:'Room / surface',rollupAggregate:'count',formula:'',options:[]},{id:files,name:'Quote',type:'image',formula:'',options:[]}],
  rows:[{id:r1,cells:{[po]:'PO-1',[link]:[{sheetId:fsId,rowId:fr1},{sheetId:fsId,rowId:fr2}],[files]:[file]},comments:[{id:U(),text:'Called vendor',by:'a',at:'t'}],attachments:[{id:file,fileId:file,name:'quote.pdf',type:'application/pdf',size:10}],cellHistory:{x:1}},
   {id:r2,parentId:r1,cells:{[po]:'PO-2',[link]:[{sheetId:poId,rowId:r1}]},comments:[],attachments:[]}],
  forms:[{id:U(),name:'PO request',columnIds:[po,link]}],automations:[{id:U(),name:'Notify',trigger:{columnId:po},enabled:true}]};
 return {state:{workspaces:[{id:'hv',name:'Harbor View Residences'},{id:'rv',name:'Riverside Senior Living'}],folders:[{id:'pre',workspaceId:'hv',name:'Preconstruction & procurement'},{id:'rvpre',workspaceId:'rv',name:'Preconstruction'}],sheets:[finish,pos],reports:[],dashboards:[]},
  ids:{fsId,poId,link,lq,ll,files,file,r1,r2,fr1,fr2,qty,code,room}};
}

test('duplicating a PO sheet re-points its rollups at the copy and keeps links to the finish schedule',()=>{
 const {state,ids}=project();
 const copy=duplicateSheet(state,ids.poId,{name:'RV – Procurement / POs',workspaceId:'rv',folderId:'rvpre',include:{rows:true,links:true},makeId:U});
 assert.notEqual(copy.id,ids.poId);assert.equal(copy.workspaceId,'rv');assert.equal(copy.folderId,'rvpre');assert.equal(copy.name,'RV – Procurement / POs');
 const link=copy.columns.find(c=>c.type==='connected');assert.notEqual(link.id,ids.link);
 for(const c of copy.columns.filter(c=>c.type==='rollup')){assert.equal(c.connectionColumnId,link.id);assert.doesNotThrow(()=>validateDataColumn(copy,c));}
 const [a,b]=copy.rows;assert.notEqual(a.id,ids.r1);assert.equal(b.parentId,a.id,'hierarchy follows');
 assert.deepEqual(a.cells[link.id],[{sheetId:ids.fsId,rowId:ids.fr1},{sheetId:ids.fsId,rowId:ids.fr2}],'links to other sheets stay');
 assert.deepEqual(b.cells[link.id],[{sheetId:copy.id,rowId:a.id}],'links inside the sheet follow the copy');
 for(const r of copy.rows)for(const c of copy.columns)assert.doesNotThrow(()=>validateCell(c,r.cells[c.id]));
 const next={...state,sheets:[...state.sheets,copy]},calc=createCalculator(next);
 assert.equal(calc.get(copy,a,copy.columns.find(c=>c.name==='Linked quantity')),160,'rollup works in the copy');
 assert.equal(copy.source,undefined);assert.equal(a.cellHistory,undefined);
 // Not asked for: no files, comments, forms or automations.
 assert.deepEqual(a.attachments,[]);assert.deepEqual(a.comments,[]);assert.deepEqual(a.cells[copy.columns.find(c=>c.type==='image').id],[]);assert.deepEqual(copy.forms,[]);assert.deepEqual(copy.automations,[]);
 // The original is untouched.
 assert.equal(state.sheets[1].columns[2].connectionColumnId,ids.link);
});

test('duplicate options: files keep their stored ids, forms and automations follow the copy, rows and links can be left out',()=>{
 const {state,ids}=project();
 const all=duplicateSheet(state,ids.poId,{name:'All of it',include:{rows:true,links:true,attachments:true,comments:true,automations:true},makeId:U});
 const a=all.rows[0],files=all.columns.find(c=>c.type==='image');
 assert.equal(a.attachments[0].id,ids.file);assert.equal(a.attachments[0].fileId,ids.file,'stored file ids are shared, not renumbered');
 assert.deepEqual(a.cells[files.id],[ids.file]);assert.equal(a.comments.length,1);
 assert.equal(all.forms.length,1);assert.deepEqual(all.forms[0].columnIds,[all.columns[0].id,all.columns[1].id]);assert.notEqual(all.forms[0].id,state.sheets[1].forms[0].id);
 assert.equal(all.automations[0].trigger.columnId,all.columns[0].id);
 const noLinks=duplicateSheet(state,ids.poId,{name:'No links',include:{rows:true,links:false},makeId:U});
 assert.deepEqual(noLinks.rows[0].cells[noLinks.columns[1].id],[]);
 const empty=duplicateSheet(state,ids.poId,{name:'Structure',include:{rows:false},makeId:U});
 assert.deepEqual(empty.rows,[]);assert.equal(empty.columns.length,5);
});

test('duplicate names: a free default, and a clash names where the other sheet lives',()=>{
 const {state,ids}=project();
 assert.equal(copyName(state,'HV – Procurement / POs'),'HV – Procurement / POs copy');
 state.sheets.push({...state.sheets[1],id:U(),name:'HV – Procurement / POs copy'});
 assert.equal(copyName(state,'HV – Procurement / POs'),'HV – Procurement / POs copy 2');
 assert.throws(()=>duplicateSheet(state,ids.poId,{name:'hv – finish schedule',makeId:U}),/already the name of a sheet in Harbor View Residences › Preconstruction & procurement/);
 assert.match(sheetNameTaken(state,'HV – Finish schedule'),/unique across all workspaces/);
 assert.throws(()=>duplicateSheet(state,ids.poId,{name:'  ',makeId:U}),/Enter a name/);
 assert.throws(()=>duplicateSheet(state,ids.poId,{name:'X',workspaceId:'rv',folderId:'pre',makeId:U}),/folder in that workspace/);
});

test('summary and place choices for the dialog',()=>{
 const {state,ids}=project();
 const s=duplicateSummary(state,state.sheets[1]);
 assert.equal(s.rows,2);assert.equal(s.rollups,2);assert.equal(s.links,3);assert.deepEqual(s.linkedSheets,['HV – Finish schedule','HV – Procurement / POs']);assert.equal(s.attachments,1);assert.equal(s.automations,1);
 const places=placeChoices(state);assert.deepEqual(places.map(p=>p.label),['Harbor View Residences','Harbor View Residences › Preconstruction & procurement','Riverside Senior Living','Riverside Senior Living › Preconstruction']);
 assert.deepEqual(parsePlace(places[1].value),{workspaceId:'hv',folderId:'pre'});assert.deepEqual(parsePlace('rv|'),{workspaceId:'rv',folderId:null});
 assert.equal(placeChoices(state,w=>w.id==='rv').length,2);
 void ids;
});

test('save as template makes a template folder with a copy; "clear" keeps rows and formulas, drops values',()=>{
 const {state,ids}=project();
 const {folder,sheet}=sheetTemplate(state,ids.poId,{name:'PO log template',workspaceId:'hv',mode:'clear',makeId:U});
 assert.equal(folder.template,true);assert.equal(folder.workspaceId,'hv');assert.equal(sheet.folderId,folder.id);assert.equal(sheet.name,'HV – Procurement / POs template');
 assert.equal(sheet.rows.length,2);assert.equal(sheet.rows[0].cells[sheet.columns[0].id],'PO-1','the row title stays');assert.deepEqual(sheet.rows[0].cells[sheet.columns[1].id],[]);
 assert.equal(sheet.forms.length,1);
 assert.equal(sheetTemplate(state,ids.poId,{name:'S',mode:'structure',makeId:U}).sheet.rows.length,0);
 assert.throws(()=>sheetTemplate(state,ids.poId,{name:'Preconstruction & procurement',makeId:U}),/already has a folder/);
});

test('connected column: source sheet, shown column, one or several rows, and the summary line',()=>{
 const {state,ids}=project();const pos=state.sheets[1],col=pos.columns[1];
 const info=connectionInfo(state,pos,col);
 assert.equal(info.source.name,'HV – Finish schedule');assert.equal(info.guessed,true);assert.equal(info.links,3);assert.equal(info.otherSheets,1);
 assert.equal(connectionSummary(info),'Linked to HV – Finish schedule · 3 links · used by the rollups “Linked quantity” and “Linked lines”.');
 assert.ok(typeSections('connected').has('connection'));assert.ok(!typeSections('connected').has('formula'),'no column formula on connected columns');
 const html=connectionSettings(state,pos,col,(k,h)=>`<div data-section="${k}">${h}</div>`);assert.match(html,/Source sheet/);assert.match(html,/Allow several linked rows per PO/);assert.match(html,/3 links/);
 // Choosing "Finish code": the cells show it.
 const built=buildColumn({name:col.name,type:'connected',connectionSheetId:ids.fsId,connectionShowColumn:ids.fsId+'|'+ids.code,connectionMultiple:'on',formula:''},pos.columns,col,U);
 assert.equal(built.connectionSheetId,ids.fsId);assert.equal(built.connectionShowColumnId,ids.code);assert.equal(built.connectionMultiple,true);
 assert.equal(cellValue(state,pos,pos.rows[0],built),'T-1, T-2');assert.equal(linkedRowText(state,built,{sheetId:ids.fsId,rowId:ids.fr2}),'T-2');
 assert.equal(cellValue(state,pos,pos.rows[0],col),'Kitchen – Floor, Bath – Floor','default: the row title');
 // One row only: refused while a row holds several links; the server refuses such cells too.
 assert.throws(()=>connectionColumnFields({connectionSheetId:ids.fsId,connectionShowColumn:''},col,pos),/1 row links to several rows/);
 const single={...col,connectionMultiple:false};
 assert.throws(()=>validateCell(single,[{sheetId:'a',rowId:'b'},{sheetId:'a',rowId:'c'}]),/links to one row only/);
 assert.doesNotThrow(()=>validateCell(single,[{sheetId:'a',rowId:'b'}]));
 assert.doesNotThrow(()=>validateCell(col,[{sheetId:'a',rowId:'b'},{sheetId:'a',rowId:'c'}]));
});

test('Format menu: currency, percent, decimals, thousands and date formats',()=>{
 assert.equal(displayCell(1234.5,{type:'number',decimals:2}),'1,234.50');
 assert.equal(displayCell(1234.5,{type:'number',decimals:0,thousands:false}),'1235');
 assert.equal(displayCell(62666,{type:'currency',decimals:0}),'$62,666');
 assert.equal(displayCell(62666,{type:'text',numericFormat:'currency',decimals:1}),'$62,666.0');
 assert.equal(displayCell(0.256,{type:'percent',decimals:1}),'25.6%');
 assert.equal(formatChoice(5,{type:'number'}),null,'no choice made: unchanged');
 assert.equal(displayCell('2026-03-04',{type:'date',dateFormat:'short'}),'Mar 4, 2026');
 assert.equal(displayCell('2026-03-04',{type:'date',dateFormat:'us'}),'03/04/2026');
 assert.equal(displayCell('2026-03-04',{type:'date',dateFormat:'day'}),'4 Mar 2026');
 assert.equal(displayCell('2026-03-04',{type:'date'}),'2026-03-04');
 for(const t of ['Mar 4, 2026','4 Mar 2026','March 4 2026','03/04/2026','2026-03-04'])assert.equal(normalizeDate(t),'2026-03-04',t);
 assert.throws(()=>normalizeDate('Foo 4, 2026'));
 void rollupValue;
});
