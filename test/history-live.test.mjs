// v0.14 Part F: the open History panel refreshes on live changes, keeping its filters; row view of bulk edits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openSheetHistory,refreshSheetHistory} from '../public/sheet-history.mjs';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function fakeDom(){
 const els={},el=()=>({innerHTML:'',scrollTop:0,classList:{add(){}},attrs:{},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},addEventListener(t,f){(this.on||={})[t]=f;},focus(){},scrollTo(){},remove(){},querySelectorAll:()=>[]});
 const dialog={open:true,classList:{add(){}},close(){this.open=false;},contains:x=>Object.values(els).includes(x),querySelector:sel=>els[sel]||=el(),querySelectorAll:()=>[]};
 globalThis.document={querySelector:()=>null,createElement:()=>({}),head:{appendChild(){}}};
 return {dialog,els};
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));

test('live refresh reloads the open panel with the same filters, quietly; closed panels are left alone',async()=>{
 const {dialog,els}=fakeDom();const urls=[];
 const sheet={id:'s1',name:'Plan',columns:[{id:'c1',name:'Task'}],rows:[{id:'r1',cells:{c1:'Design'}}]};
 const bulk={id:9,at:new Date().toISOString(),userName:'Ann',action:'cell.bulk_update',rowId:'r1',summary:'Changed 2 cells in this row (part of a bulk edit of 40 cells)',details:{rev:3,count:2,totalCount:40,changes:[{rowId:'r1',row:'Design',columnId:'c1',column:'Task',before:'a',after:'b'}]}};
 globalThis.fetch=async u=>{urls.push(u);return {ok:true,json:async()=>({entries:[bulk],total:1,offset:0,limit:50,users:['Ann'],actions:[]})};};
 openSheetHistory(sheet,{rowId:'r1'},{modal:()=>{},dialog,esc,toast:m=>{throw Error(m);},getState:()=>({sheets:[sheet]})});
 await wait(5);
 assert.match(urls[0],/rowId=r1/);
 const html=els['#hist-list'].innerHTML;
 assert.match(html,/<details class="hist-bulk" open><summary>Cells in this row<\/summary>/,'row view shows that row’s cells from the bulk edit inline');
 assert.match(html,/data-eid="9"/);
 els['#hist-list'].scrollTop=120;
 refreshSheetHistory();await wait(450);
 assert.equal(urls.length,2);assert.match(urls[1],/rowId=r1/);assert.doesNotMatch(urls[1],/facets=1/);
 assert.equal(els['#hist-list'].scrollTop,120,'scroll kept');assert.equal(els['#hist-list'].attrs['aria-busy'],undefined,'no busy flash');
 dialog.close();refreshSheetHistory();await wait(450);
 assert.equal(urls.length,2,'closed: no reload');
});
