import test from 'node:test';
import assert from 'node:assert/strict';
import {openSheetHistory,historyQuery} from '../public/sheet-history.mjs';

test('history query strings carry filters and point exports at the export route',()=>{
 assert.equal(historyQuery('s 1',{q:'permit',user:'',rowId:'r1',offset:0}),'/api/sheets/s%201/history?q=permit&rowId=r1&offset=0');
 assert.equal(historyQuery('s1',{action:'cell'},{format:'csv'}),'/api/sheets/s1/history/export?action=cell&format=csv');
});

// A tiny stand-in for the dialog: enough DOM for the panel to render into.
function fakeDom(){
 const els={},el=()=>({innerHTML:'',classList:{add(){}},attrs:{},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},addEventListener(t,f){(this.on||={})[t]=f;},focus(){},scrollTo(){},remove(){}});
 const dialog={classList:{add(){}},close(){},querySelector:sel=>els[sel]||=el(),querySelectorAll:()=>[]};
 globalThis.document={querySelector:()=>null,createElement:()=>({}),head:{appendChild(){}}};
 return {dialog,els};
}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

test('history panel groups a save, resolves current names and shows before → after',async()=>{
 const {dialog,els}=fakeDom();let url='';
 const sheet={id:'s1',name:'Plan',columns:[{id:'c1',name:'Task'},{id:'c2',name:'Status now'}],rows:[{id:'r1',cells:{c1:'Design <b>'}}]};
 const entries=[
  {id:3,at:new Date().toISOString(),userName:'Ann Lee',action:'cell.update',rowId:'r1',columnId:'c2',before:'Open',after:'Done',summary:'x',details:{rev:7,label:'Edited cells',row:'Design',column:'Status'}},
  {id:2,at:new Date().toISOString(),userName:'Ann Lee',action:'row.add',rowId:'r1',after:'Design',summary:'Added row “Design”',details:{rev:7,label:'Edited cells'}},
  {id:1,at:'2026-01-02T10:00:00Z',userName:'Bob',action:'history.undo',summary:'Undo last change',details:{rev:6,label:'Undo last change',changes:0}}];
 globalThis.fetch=async u=>{url=u;return {ok:true,json:async()=>({entries,total:120,offset:0,limit:50,users:['Ann Lee','Bob'],actions:[]})};};
 let title='';openSheetHistory(sheet,{},{modal:t=>{title=t;},dialog,esc,toast:m=>{throw Error(m);},getState:()=>({sheets:[sheet]})});
 await new Promise(r=>setTimeout(r,5));
 assert.equal(title,'History · Plan');assert.match(url,/^\/api\/sheets\/s1\/history\?.*facets=1/);
 const html=els['#hist-list'].innerHTML;
 assert.equal((html.match(/class="hist-group"/g)||[]).length,2,'one group per save');
 assert.match(html,/<b>Ann Lee<\/b><span class="hist-label">Edited cells<\/span>/);
 assert.match(html,/<b>Status now<\/b> <span class="hist-ctx">in Design &lt;b&gt;<\/span> <span class="hist-ctx">\(was “Status”\)<\/span>/,'current column name, escaped row name, old name noted');
 assert.match(html,/hist-before">Open<\/span><span class="hist-arrow" aria-label="changed to">→<\/span><span class="hist-after">Done/);
 assert.match(html,/Row history/);
 assert.match(els['#hist-pager'].innerHTML,/1–3 of 120/);
 assert.match(els['[name=hist-user]'].innerHTML,/<option>Bob<\/option>/);
});
