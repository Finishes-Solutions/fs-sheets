// Review 4 "cells" fixes: CEL-03 parsing, CEL-07 cell text, GRD-07 pill colours, GRD-08 number columns,
// FLD-05 default frozen columns.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseCell,validateCell,numberFromText,optionValue} from '../lib/columns.mjs';
import {normalizeDate,expandDateShortcut} from '../public/date-values.mjs';
import {pastePlan} from '../public/grid-clipboard.mjs';
import {buildColumn} from '../public/column-editor.mjs';
import {guessTone,optionTone,cellsToneAttr,cellsBadgeTone,optionColorsFrom,optionColorsHTML,cellsText,cellsTitle,cellsEditText,cellsRawText,cellsDateAttrs,stampText,mentionText,usDateTime,shortName,cellsFrozenCount,cellsFrozenWidths,isIdColumn,cellsNumericCols} from '../public/cells-format.mjs';

test('CEL-03: numbers and money are accepted the way cells display them', () => {
 const cur={type:'currency',name:'Unit cost'},num={type:'number',name:'Quantity'};
 assert.equal(parseCell(cur,'$1,234.50'),1234.5);
 assert.equal(parseCell(num,'1,234'),1234);
 assert.equal(parseCell(cur,'($1,234.50)'),-1234.5);
 assert.equal(parseCell(cur,'-$5'),-5);
 assert.equal(parseCell(cur,'$-5'),-5);
 assert.equal(parseCell(cur,'1234.5 USD'),1234.5);
 assert.equal(parseCell(num,' 12 '),12);
 assert.equal(parseCell(num,'.5'),0.5);
 assert.equal(parseCell(num,0),0);
 for(const bad of ['1,2345','12,34','abc','$','1.2.3','--5'])assert.throws(()=>parseCell(num,bad),/enter a number/,bad);
 assert.throws(()=>parseCell(cur,'ten'),/Unit cost: enter a number, e\.g\. 1,234\.50/);
 assert.ok(Number.isNaN(numberFromText('')));
});

test('CEL-03: durations take words ("2 days", "1 week 2 days", "3 hrs")', () => {
 const d={type:'duration',name:'Lead time'};
 assert.equal(parseCell(d,'2 days'),2);
 assert.equal(parseCell(d,'1 day'),1);
 assert.equal(parseCell(d,'1 week 2 days'),7);
 assert.equal(parseCell(d,'1 week and 2 days'),7);
 assert.equal(parseCell(d,'4 hours'),0.5);
 assert.equal(parseCell(d,'3 hrs'),0.375);
 assert.equal(parseCell(d,'2d 4h'),2.5);
 assert.equal(parseCell({...d,workDaysPerWeek:6},'1w'),6);
 assert.equal(parseCell(d,'3'),3);
 assert.throws(()=>parseCell(d,'soon'),/2 days/);
});

test('CEL-03: dates and date-times take US text, with or without AM/PM', () => {
 const day={type:'date',name:'Due'},dt={type:'datetime',name:'Walk'};
 assert.equal(parseCell(day,'12/25/2026'),'2026-12-25');
 assert.equal(parseCell(day,'2026-12-25'),'2026-12-25');
 assert.equal(parseCell(day,'1/5/26'),'2026-01-05');
 assert.throws(()=>parseCell(day,'2/30/2026'),/doesn't exist/);
 assert.throws(()=>parseCell(day,'next tuesdya'),/Due: enter a date as MM\/DD\/YYYY/);
 assert.throws(()=>parseCell(day,'12/25/2026 2:30 PM'),/date only/);
 assert.equal(parseCell(dt,'12/25/2026 2:30 PM'),'2026-12-25T14:30');
 assert.equal(parseCell(dt,'12/25/2026 12:05am'),'2026-12-25T00:05');
 assert.equal(parseCell(dt,'12/25/2026 12 pm'),'2026-12-25T12:00');
 assert.equal(parseCell(dt,'2026-12-25 14:30'),'2026-12-25T14:30');
 assert.equal(parseCell(dt,'12/25/2026'),'2026-12-25T00:00');
 assert.equal(parseCell(dt,'2026-12-25T14:30'),'2026-12-25T14:30');
 assert.throws(()=>parseCell(dt,'12/25/2026 13:00 pm'));
 for(const v of ['12/25/2026 2:30 PM','2026-12-25 14:30'])validateCell(dt,parseCell(dt,v));
 assert.equal(parseCell(day,'=TODAY()'),'=TODAY()');
});

test('CEL-03: the date picker reads AM/PM times and plain words', () => {
 assert.equal(normalizeDate('12/25/2026 2:30 PM',true),'2026-12-25T14:30');
 assert.equal(normalizeDate('12/25/2026 9:05am',true),'2026-12-25T09:05');
 assert.equal(normalizeDate('2026-12-25 14:30',true),'2026-12-25T14:30');
 assert.throws(()=>normalizeDate('12/25/2026 13:30 PM',true));
 assert.throws(()=>normalizeDate('12/25/2026 2:30 PM'));// a date column takes no time
 const fri=new Date(2026,11,4);// Friday
 assert.equal(expandDateShortcut('next tuesday',fri),'2026-12-08');
 assert.equal(expandDateShortcut('this friday',fri),'2026-12-04');
 assert.equal(expandDateShortcut('next friday',fri),'2026-12-11');
 assert.equal(expandDateShortcut('last monday',fri),'2026-11-30');
 assert.equal(expandDateShortcut('today',fri),'2026-12-04');
 assert.equal(expandDateShortcut('tomorrow',fri),'2026-12-05');
 assert.equal(expandDateShortcut('yesterday',fri),'2026-12-03');
 assert.equal(expandDateShortcut('tue',fri),'2026-12-01');// unchanged: a bare weekday is this week's
 assert.equal(expandDateShortcut('saturn',fri),'saturn');
});

test('CEL-03: pasting a value that is not a dropdown choice is refused; case is forgiven', () => {
 const status={id:'s',name:'Status',type:'select',options:['Open','Closed']};
 assert.throws(()=>optionValue(status,'Bogus'),/“Bogus” is not a Status option/);
 assert.equal(optionValue(status,'closed'),'Closed');
 assert.equal(optionValue(status,''),'');
 assert.equal(optionValue({...status,options:[]},'Anything'),'Anything');
 const rows=[{id:'r1',cells:{}}];
 assert.throws(()=>pastePlan({matrix:[['Bogus']],rows,columns:[status],rowIndex:0,columnIndex:0}),/not a Status option/);
 assert.deepEqual(pastePlan({matrix:[['open']],rows,columns:[status],rowIndex:0,columnIndex:0}),[{id:'r1',cells:{s:'Open'}}]);
 const cost={id:'c',name:'Cost',type:'currency'};
 assert.deepEqual(pastePlan({matrix:[['$2,500.00']],rows,columns:[cost],rowIndex:0,columnIndex:0}),[{id:'r1',cells:{c:2500}}]);
});

test('CEL-07: automatic values read on one line, in local time, without markup', () => {
 const now=new Date(2026,11,4,12);
 const at=new Date(2026,11,3,18,0).toISOString();
 assert.equal(stampText(at,now),'Dec 3 · 6:00 PM');
 assert.equal(stampText(new Date(2025,0,9,9,5).toISOString(),now),'Jan 9, 2025 · 9:05 AM');
 assert.equal(cellsText(at,{type:'updatedAt'}).includes('T'),false);
 assert.match(cellsText(at,{type:'createdAt'}),/^[A-Z][a-z]{2} \d{1,2}(, \d{4})? · \d{1,2}:\d{2} [AP]M$/);
 assert.equal(mentionText('@[Greg Hanley] leak is\nfrom the plumbing'),'@Greg Hanley leak is from the plumbing');
 assert.equal(cellsText('@[Greg Hanley] see\nabove',{type:'latestComment'}),'@Greg Hanley see above');
 assert.equal(cellsText('2026-11-17',{type:'date'}),'11/17/2026');
 assert.equal(cellsText('2026-12-25T14:30',{type:'datetime'}),'12/25/2026 2:30 PM');
 assert.equal(usDateTime('2026-12-25T00:05'),'12/25/2026 12:05 AM');
 assert.equal(cellsText('',{type:'date'}),'');
 assert.equal(cellsText(1234.5,{type:'currency'}),'$1,234.50');
 assert.equal(cellsEditText('2026-11-17',{type:'date'}),'11/17/2026');
 assert.equal(cellsRawText({type:'date'},'2026-11-17'),'11/17/2026');
 assert.equal(cellsRawText({type:'date'},'=TODAY()'),'=TODAY()');
 assert.equal(cellsRawText({type:'percent'},0.25),'25%');
 assert.equal(cellsDateAttrs({type:'date'},'2026-11-17'),' data-date-kind="date" data-us-date=""');
 assert.equal(cellsDateAttrs({type:'date'},'=TODAY()'),'');
 assert.equal(cellsDateAttrs({type:'text'},'x'),'');
 assert.match(cellsTitle(at,{type:'updatedAt'}),/2026/);
 assert.equal(shortName('Marcus Bell'),'M. Bell');
 assert.equal(shortName('nora@example.com'),'nora@example.com');
 // Every displayed value is ISO-free and markup-free.
 for(const [v,c] of [[at,{type:'updatedAt'}],['2026-11-17',{type:'date'}],['@[A B] hi',{type:'latestComment'}]]){const t=cellsText(v,c);assert.doesNotMatch(t,/@\[|T\d{2}:\d{2}.*Z|^\d{4}-\d{2}-\d{2}$/);}
});

test('GRD-07: colours come from whole words, and a per-choice colour wins', () => {
 assert.equal(guessTone('Backordered'),'amber');
 assert.equal(guessTone('Ordered'),'blue');
 assert.equal(guessTone('Critical'),'red');
 assert.equal(guessTone('High'),'rose');
 assert.notEqual(guessTone('Critical'),guessTone('High'));
 for(const v of ['Slate grey','High-gloss','Chocolate','Inactive?'])assert.equal(guessTone(v),'gray',v);
 assert.equal(guessTone('Not started'),'gray');
 assert.equal(guessTone('Ready for review'),'amber');
 assert.equal(guessTone('Closed'),'green');
 assert.equal(guessTone('a long free text value with many words in it'),'gray');
 const c={type:'select',options:['Backordered','Ordered'],optionColors:{Ordered:'purple',Backordered:'nonsense'}};
 assert.equal(optionTone(c,'Ordered'),'purple');
 assert.equal(optionTone(c,'Backordered'),'amber');
 assert.equal(cellsToneAttr(c,'Ordered'),'data-tone="purple"');
 assert.equal(cellsToneAttr(c,''),'data-tone="gray" data-empty=""');
 assert.equal(cellsToneAttr({type:'text'},'Open'),'');
 assert.equal(cellsToneAttr({type:'approval'},'Approved'),'data-tone="green"');
 assert.equal(cellsBadgeTone('Critical'),'rose');
 const f={'optcolor-0':'amber','optcolor-1':'auto'};
 assert.deepEqual(optionColorsFrom(f,['Backordered','Ordered'],{}),{optionColors:{Backordered:'amber'}});
 assert.deepEqual(optionColorsFrom({},['Ordered'],{optionColors:{Ordered:'blue',Gone:'red'}}),{optionColors:{Ordered:'blue'}});
 const html=optionColorsHTML(['Backordered'],{});assert.match(html,/name="optcolor-0"/);assert.match(html,/Automatic \(amber\)/);
 const cols=[{id:'a',name:'Item',type:'text'}];
 const built=buildColumn({name:'Status',type:'select',options:'Backordered, Ordered','optcolor-0':'amber','optcolor-1':'auto'},cols,null,()=>'id1');
 assert.deepEqual(built.optionColors,{Backordered:'amber'});
 const plain=buildColumn({name:'Status',type:'select',options:'Open'},cols,null,()=>'id2');
 assert.equal(plain.optionColors,undefined);
});

test('FLD-05: the primary column (and an ID column beside it) is frozen by default; narrow screens cap it', () => {
 const item={id:'i',name:'Item',type:'text',width:300},num={id:'n',name:'#',type:'autoNumber',width:90},loc={id:'l',name:'Location',type:'text'};
 assert.equal(cellsFrozenCount({},[item,num,loc]),2);
 assert.equal(cellsFrozenCount({},[item,loc]),1);
 assert.equal(cellsFrozenCount({frozenColumns:0},[item,num,loc]),0);
 assert.equal(cellsFrozenCount({frozenColumns:3},[item,num,loc]),3);
 assert.equal(cellsFrozenCount({},[]),0);
 for(const n of ['#','ID','No.','RFI #','Item #','Ref'])assert.ok(isIdColumn({name:n,type:'text'}),n);
 assert.ok(!isIdColumn({name:'Location',type:'text'}));
 const wide=cellsFrozenWidths([item,num],{viewport:1440});assert.deepEqual([...wide.values()],[300,90]);
 const ipad=cellsFrozenWidths([item,num],{viewport:768});const total=[...ipad.values()].reduce((a,b)=>a+b,0);
 assert.ok(total<=Math.round(768*.45)-60,'capped at about 45% of the screen');
 assert.ok(ipad.get('n')>=80,'the ID column keeps room for its value');
 assert.deepEqual([...cellsFrozenWidths([item,num],{viewport:1024}).values()],[300,90]);
});

test('GRD-08: number, currency and numeric formula columns are right-aligned', () => {
 const s={rows:[{id:'r1',cells:{}},{id:'r2',cells:{}}]};
 const cols=[{id:'q',type:'number'},{id:'c',type:'currency'},{id:'f',type:'text',formula:'=[q]@row*2'},{id:'t',type:'text',formula:'=[x]@row'},{id:'x',type:'text'},{id:'r',type:'rating'}];
 const val=(s,r,c)=>c.id==='f'?4:c.id==='t'?'abc':'';
 assert.deepEqual([...cellsNumericCols(s,cols,val)].sort(),['c','f','q']);
});

test('app.js wires the cells helpers in with marked lines', async () => {
 const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
 assert.match(app,/from '\/cells-format\.mjs'/);
 assert.match(app,/cellsToneAttr\(c,val\(s,r,c\)\)/);
 assert.match(app,/cellsPanelErrors\(form,bad\)/);
 assert.match(app,/sh\.frozenColumns=next;/);
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/grid-cells\.css/);
});

test('a date or number format chosen in the Format menu wins over the cells defaults; parsing accepts both', async () => {
 const {dateShown,cellsPanelDate}=await import('../public/cells-format.mjs');
 const {DATE_FORMATS}=await import('../lib/columns.mjs');
 const short={type:'date',name:'Due',dateFormat:'short'};
 assert.equal(cellsText('2026-10-05',short),'Oct 5, 2026');
 assert.equal(cellsText('2026-10-05',{type:'date'}),'10/05/2026');
 assert.equal(cellsText('2026-10-05',{type:'date',dateFormat:'iso'}),'2026-10-05');
 assert.equal(cellsEditText('2026-10-05',short),'Oct 5, 2026');
 assert.equal(cellsRawText(short,'2026-10-05'),'Oct 5, 2026');
 assert.match(cellsDateAttrs(short,'2026-10-05'),/data-date-format="short"/);
 assert.equal(dateShown('2026-10-05','day'),'5 Oct 2026');
 assert.equal(dateShown('2026-10-05',''),'10/05/2026');
 assert.deepEqual(cellsPanelDate(short,'2026-10-05',false),{value:'Oct 5, 2026',type:'text',attrs:' data-date-kind="date" data-us-date="" data-date-format="short"'});
 assert.deepEqual(cellsPanelDate(short,'2026-10-05',true),{value:'2026-10-05',type:'date',attrs:''});
 for(const t of ['Oct 5, 2026','5 Oct 2026','10/05/2026','2026-10-05','October 5 2026'])assert.equal(parseCell(short,t),'2026-10-05',t);
 assert.equal(DATE_FORMATS[0][1],'03/04/2026 (standard)');
 assert.equal(cellsText(1234.5,{type:'currency',decimals:0}),'$1,235');
 assert.equal(parseCell({type:'currency',name:'Cost',decimals:0},'$1,235'),1235);
 assert.equal(normalizeDate('Oct 5, 2026'),'2026-10-05');
});
