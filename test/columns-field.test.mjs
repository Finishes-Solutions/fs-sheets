import test from 'node:test';import assert from 'node:assert/strict';
import {columnTypes,parseCell,validateCell,cellValue,displayCell,isReadOnly} from '../lib/columns.mjs';
import {parseTime,formatTime,parseHours,formatHours,sumHours,assertSignatures,fieldSearchItems,hoursTotals,fieldFilter,FIELD_TYPES} from '../lib/columns-field.mjs';
import {sortRows,matchesConditions} from '../lib/sheet-tools.mjs';
import {createCalculator} from '../lib/formulas.mjs';
import {buildWorkbookSpec} from '../lib/excel-export.mjs';
import {rankItems,groupResults} from '../lib/search.mjs';
import {buildColumn,typeSections,typeGroups} from '../public/column-editor.mjs';
import {selectionStats} from '../public/grid-tools.mjs';
import {entriesFor,reportCSV} from '../lib/reporting.mjs';

const T={id:'t',name:'Start',type:'time'},T24={...T,timeFormat:'24h'},H={id:'h',name:'Hours',type:'hours'},HD={...H,hoursFormat:'decimal'},B={id:'b',name:'Code',type:'barcode'},I={id:'i',name:'Photos',type:'image',maxImages:3},S={id:'s',name:'Sign-off',type:'signature'};
const PNG='data:image/png;base64,iVBORw0KGgo=';
const sig=(name='Ana Diaz',extra={})=>({image:PNG,name,by:'Ana',at:'2026-12-02T15:04:05.000Z',method:'draw',...extra});

test('field types are registered once, at the end, and appear in the column picker',()=>{
 const types=columnTypes.map(([t])=>t);for(const t of FIELD_TYPES){assert.equal(types.filter(x=>x===t).length,1,t);assert.ok(typeGroups.some(([,g])=>g.includes(t)));}
 assert.deepEqual(types.slice(-5),FIELD_TYPES);for(const t of FIELD_TYPES)assert.equal(isReadOnly({type:t}),false);
});

test('time of day parses common entries, stores HH:MM and displays 12- or 24-hour',()=>{
 for(const [input,out] of [['9:30','09:30'],['9:30 am','09:30'],['9:30PM','21:30'],['12am','00:00'],['12 PM','12:00'],['1430','14:30'],['930','09:30'],['7p','19:00'],['noon','12:00'],['14:30:59','14:30'],[0.5,'12:00'],['23:59','23:59']])assert.equal(parseCell(T,input),out,String(input));
 for(const bad of ['24:00','13pm','9:75','abc','0am'])assert.throws(()=>parseCell(T,bad),String(bad));
 assert.equal(displayCell('14:05',T),'2:05 PM');assert.equal(displayCell('00:15',T),'12:15 AM');assert.equal(displayCell('14:05',T24),'14:05');
 validateCell(T,'00:00');for(const bad of ['9:30','25:00','12:60',930])assert.throws(()=>validateCell(T,bad));
 assert.equal(parseCell(T,''),'');assert.equal(parseCell(T,'=NOW()'),'=NOW()');
});

test('hours accept h:mm, decimals and units; display h:mm or decimal; formulas and selections add them',()=>{
 for(const [input,out] of [['1:30',1.5],['0:45',0.75],['1.25',1.25],['.5',0.5],['2h 15m',2.25],['90m',1.5],['1h',1],[3,3],['10:00:36',10.01]])assert.equal(parseCell(H,input),out,String(input));
 for(const bad of ['-1','1:75','abc','1x'])assert.throws(()=>parseCell(H,bad),String(bad));
 assert.equal(displayCell(1.5,H),'1:30');assert.equal(displayCell(1/3*3,H),'1:00');assert.equal(displayCell(26.75,H),'26:45');assert.equal(displayCell(1.5,HD),'1.50');
 assert.equal(formatHours(0.999999),'1:00');assert.equal(sumHours([1.5,'',2.25,null,'x']),3.75);
 validateCell(H,0);assert.throws(()=>validateCell(H,-1));assert.throws(()=>validateCell(H,'1:30'));
 const sheet={id:'sh',name:'Log',columns:[{id:'n',name:'Task',type:'text'},H,{id:'tot',name:'Total',type:'number',formula:'=SUM([Hours]:[Hours])'},{id:'pay',name:'Pay',type:'currency',formula:'=[Hours]@row*40'}],rows:[{id:'r1',cells:{n:'A',h:1.5}},{id:'r2',cells:{n:'B',h:2.25}}],forms:[],automations:[]};
 const calc=createCalculator({sheets:[sheet]});
 assert.equal(calc.get(sheet,sheet.rows[0],sheet.columns[2]),3.75);assert.equal(calc.get(sheet,sheet.rows[1],sheet.columns[3]),90);
 assert.equal(selectionStats(sheet.rows.map(r=>calc.get(sheet,r,H))).sum,3.75);
});

test('barcode stores a trimmed code string; image and signature need their own editors',()=>{
 assert.equal(parseCell(B,'  SKU-001 '),'SKU-001');validateCell(B,'SKU-001');assert.throws(()=>validateCell(B,'x'.repeat(1001)));assert.throws(()=>validateCell(B,42));
 assert.throws(()=>parseCell(I,'photo.jpg'),/file picker/ /* v0.15 files */);assert.deepEqual(parseCell(I,['a','b']),['a','b']);
 validateCell(I,['a','b','c']);assert.throws(()=>validateCell(I,['a','b','c','d']),'over the column limit');assert.throws(()=>validateCell(I,['a','a']));assert.throws(()=>validateCell(I,[1]));
 assert.throws(()=>parseCell(S,'Ana'),/signature pad/);validateCell(S,sig());validateCell(S,sig('Bo',{method:'type',by:undefined}));
 for(const bad of [sig('',{}),sig('x'.repeat(121)),{...sig(),image:'javascript:alert(1)'},{...sig(),image:'data:text/html;base64,AAAA'},{...sig(),at:'never'},{...sig(),method:'stamp'},['x']])assert.throws(()=>validateCell(S,bad),JSON.stringify(bad).slice(0,40));
});

test('formula values: photo names, signer name, time text, hours number, code',()=>{
 const sheet={id:'sh',name:'Field',columns:[{id:'n',name:'Item',type:'text'},I,S,T,H,B],rows:[{id:'r',cells:{n:'Pump',i:['a1','gone','a2'],s:sig(),t:'07:15',h:2.5,b:'P-77'},attachments:[{id:'a1',name:'front.jpg',type:'image/jpeg',data:PNG},{id:'a2',name:'back.jpg',type:'image/jpeg',data:PNG}],comments:[]}],forms:[],automations:[]};
 const st={sheets:[sheet]},r=sheet.rows[0],v=c=>cellValue(st,sheet,r,c);
 assert.equal(v(I),'front.jpg, back.jpg','missing attachments are skipped');assert.equal(v(S),'Ana Diaz');assert.equal(v(T),'07:15');assert.equal(v(H),2.5);assert.equal(v(B),'P-77');
 assert.equal(cellValue(st,sheet,{id:'x',cells:{}},S),'');
 // Reports read the same values; CSV export is readable text.
 const [entry]=entriesFor(st,['sh']);assert.equal(entry.values['Sign-off'],'Ana Diaz');assert.match(reportCSV([entry],['Photos','Sign-off','Start','Hours','Code']),/"front.jpg, back.jpg","Ana Diaz","07:15","2.5","P-77"/);
});

test('sorting and filtering compare times and hours numerically',()=>{
 const sheet={id:'sh',columns:[{id:'n',name:'Task',type:'text'},T,H],rows:[['a','9:05 pm',10],['b','08:00',1.5],['c','10:30',1.25],['d','',2]].map(([n,t,h])=>({id:n,cells:{n,t:t?parseCell(T,t):'',h}}))};
 const get=(s,r,c)=>r.cells[c.id]??'';
 assert.deepEqual(sortRows(sheet,sheet.rows,[{columnId:'h',direction:'asc'}],get).map(r=>r.id),['c','b','d','a'],'1.25 < 1.5 < 2 < 10');
 assert.deepEqual(sortRows(sheet,sheet.rows,[{columnId:'t',direction:'asc'}],get).map(r=>r.id),['b','c','a','d'],'blank last');
 const match=(columnId,operator,value)=>sheet.rows.filter(r=>matchesConditions(sheet,r,[{columnId,operator,value}],'all',get)).map(r=>r.id);
 assert.deepEqual(match('t','after','9:00 AM'),['a','c']);assert.deepEqual(match('t','equals','8am'),['b']);assert.deepEqual(match('h','gte','1:30'),['a','b','d']);assert.deepEqual(match('h','lt','2'),['b','c']);
 assert.deepEqual(match('t','empty',''),['d'],'non-numeric operators keep the generic behaviour');
 assert.equal(fieldFilter({type:'text'},'1','1','equals'),undefined);
});

test('a signed cell is locked: re-signing over it is rejected, clearing and first signing are allowed',()=>{
 const make=cell=>({sheets:[{id:'sh',columns:[{id:'n',name:'Task',type:'text'},S],rows:[{id:'r',cells:{n:'x',s:cell}}]}]});
 assert.doesNotThrow(()=>assertSignatures(make(''),make(sig())));
 assert.doesNotThrow(()=>assertSignatures(make(sig()),make('')));
 assert.doesNotThrow(()=>assertSignatures(make(sig()),make(sig())));
 assert.throws(()=>assertSignatures(make(sig()),make(sig('Mallory'))),/locked/);
 const same=make(sig());assert.doesNotThrow(()=>assertSignatures(same,same));
});

test('⌘K finds rows by barcode across sheets',()=>{
 const state={sheets:[{id:'s1',name:'Inventory',workspaceId:'w',columns:[{id:'n',name:'Item',type:'text'},B],rows:[{id:'r1',cells:{n:'Pump',b:'SKU-000123'}},{id:'r2',cells:{n:'Valve',b:'SKU-000999'}},{id:'r3',cells:{n:'Formula',b:'=1'}}]},{id:'s2',name:'Plain',columns:[{id:'n',name:'Item',type:'text'}],rows:[{id:'x',cells:{n:'SKU'}}]}]};
 const items=fieldSearchItems(state);assert.equal(items.length,2);
 const ranked=rankItems(items,'sku-000123');assert.equal(ranked[0].item.code.row,'r1');assert.equal(ranked[0].item.kind,'code');
 assert.equal(groupResults(ranked).groups[0].label,'Barcodes');assert.match(items[0].detail,/Inventory · Row 1 · Pump/);
 assert.equal(rankItems(items,'pump')[0]?.item.code.row,'r1','row title is a keyword');
});

test('Excel export: time as a time value, hours as numbers, signature as text',()=>{
 const sheet={id:'sh',name:'Field',columns:[{id:'n',name:'Item',type:'text',formula:''},{...T,formula:''},{...H,formula:''},{...S,formula:''},{...B,formula:''},{...I,formula:''}],rows:[{id:'r',cells:{n:'Pump',t:'18:00',h:1.5,s:sig(),b:'P-1',i:['a']},attachments:[{id:'a',name:'p.jpg',data:PNG}],comments:[]}],forms:[],automations:[]};
 const spec=buildWorkbookSpec({sheets:[sheet]},['sh']),[row]=spec.sheets[0].rows,cols=spec.sheets[0].columns;
 assert.deepEqual(row.cells[1],{v:0.75,t:'n'});assert.equal(cols[1].numFmt,'h:mm AM/PM');
 assert.deepEqual(row.cells[2],{v:1.5,t:'n'});assert.equal(cols[2].numFmt,'0.00');
 assert.equal(row.cells[3].t,'s');assert.match(row.cells[3].v,/^Ana Diaz, entered by Ana · signed 2026-12-02 15:04$/);
 assert.deepEqual(row.cells[4],{v:'P-1',t:'s'});assert.deepEqual(row.cells[5],{v:'p.jpg',t:'s'});
});

test('column settings are saved per type and only shown for that type',()=>{
 const cols=[{id:'p',name:'Item',type:'text'}];let n=0;const id=()=>'c'+(++n);
 assert.equal(buildColumn({name:'Start',type:'time',timeFormat:'24h'},cols,null,id).timeFormat,'24h');
 assert.equal(buildColumn({name:'Start',type:'time',timeFormat:'bogus'},cols,null,id).timeFormat,'12h');
 assert.equal(buildColumn({name:'H',type:'hours',hoursFormat:'decimal'},cols,null,id).hoursFormat,'decimal');
 assert.equal(buildColumn({name:'P',type:'image',maxImages:'999'},cols,null,id).maxImages,200);// v0.15 files: up to 200 files per cell
 {const f=buildColumn({name:'F',type:'image',fileTypes:'image/*, .PDF, bad type, <x>',maxFileMB:'25'},cols,null,id);assert.equal(f.fileTypes,'image/*,.pdf');assert.equal(f.maxFileMB,25);assert.equal(buildColumn({name:'G',type:'image',maxFileMB:''},cols,null,id).maxFileMB,null);}// v0.15 files
 assert.equal(buildColumn({name:'S',type:'signature',signatureMode:'type'},cols,null,id).signatureMode,'type');
 assert.equal(buildColumn({name:'B',type:'barcode'},cols,null,id).barcodeDisplay,'qr');
 assert.equal(buildColumn({name:'B',type:'barcode'},cols,{id:'b',name:'B',type:'barcode',barcodeDisplay:'text'},id).barcodeDisplay,'text','kept when editing');
 assert.ok(typeSections('time').has('fieldTime'));assert.ok(!typeSections('text').has('fieldTime'));assert.ok(typeSections('barcode').has('fieldBarcode'));
});

test('report totals add hours columns across source sheets',()=>{
 const mk=(id,vals)=>({id,name:id,columns:[{id:'n',name:'Task',type:'text'},{id:'h'+id,name:'Hours',type:'hours'}],rows:vals.map((h,i)=>({id:id+i,cells:{n:'t',['h'+id]:h}})),forms:[],automations:[]});
 const state={sheets:[mk('a',[1.5,0.25]),mk('b',[2,''])]};const rows=entriesFor(state,['a','b']);
 assert.deepEqual(hoursTotals(state,{sheetIds:['a','b']},rows,['$task','Hours','Task']),[{column:'Hours',total:3.75}]);
});

test('time and hours helpers round-trip',()=>{for(const t of ['00:00','11:59','12:00','23:59'])assert.equal(parseTime(formatTime(t)),t);for(const h of [0,0.25,1.5,12.75,100])assert.equal(parseHours(formatHours(h)),h);});
