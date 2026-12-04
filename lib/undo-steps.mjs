// TBX-02: personal undo. Every saved change is stored as an undo step that belongs to the person who made it
// (history.person). Undo on a sheet reverts that person's newest step on that sheet, field by field: a cell,
// row or setting is put back only if it still holds the value this person gave it. Anything someone else has
// changed since is left alone and reported ("Marcus Bell changed ETA on HV-PO-1055 after you; Undo skipped it.").
//
// Pure functions (no database); server.mjs reads and writes the history tables.
import {rowJSON} from './state-patch.mjs';
import {rowLabel} from './audit-diff.mjs';

const J=v=>v===undefined?undefined:JSON.stringify(v);
const has=(o,k)=>o!=null&&Object.hasOwn(o,k)&&o[k]!==undefined;
const sameField=(x,y)=>x===y||(x===undefined&&(y==='[]'||y==='{}'))||(y===undefined&&(x==='[]'||x==='{}'));
const SYSTEM=new Set(['form','folder-import','automation']);
// Bookkeeping the server rewrites on every save (lib/workflows.mjs normalizeMetadata, lib/change-log.mjs): when someone
// else's later edit changed them, they keep their current value and are not reported as skipped.
const BOOKKEEPING=new Set(['updatedAt','updatedBy','cellHistory','nextItemNumber']);

// Who an undo step belongs to. Signed-in people by account; without sign-in, by the tester name, else the tab.
export function personKey({user=null,actor='',client='',scheduled=false}={}){
 if(SYSTEM.has(client))return 's:'+client;
 if(scheduled)return 's:scheduled';
 if(user?.id)return 'u:'+user.id;
 if(actor&&actor!=='Local')return 't:'+actor;
 return 'c:'+(client||'');
}

// Sheet ids a patch touches.
export const patchSheets=p=>[...new Set((p?.sheets||[]).map(x=>x?.id).filter(Boolean))];

// Splits `patch` (a reverse patch: b = the value the step left, a = the value to put back) into the parts that
// still apply to `state` and the parts someone has changed since. Returns {patch, skipped, applied}:
// `patch` can be given to applyPatch without conflicts; `skipped` lists {sheetId,rowId,colId,field,kind};
// `applied` counts the fields that will change.
// `changedLater(item)` (optional) says whether someone else's later step changed an item. When it is given, a field that
// drifted without any recorded change (a file moved to storage, a data migration) is put back anyway, as undo always did.
export function splitPatch(state,patch,changedLater=null){
 const out={},skipped=[];let applied=0;
 const conflict=item=>{if(!changedLater||changedLater(item)){skipped.push(item);return false;}return true;};
 const fields=(target,diff,ctx)=>{const keep={};let n=0;
  for(const [k,e] of Object.entries(diff||{})){
   const cur=has(target,k)?J(target[k]):undefined,want=has(e,'a')?J(e.a):undefined,was=has(e,'b')?J(e.b):undefined;
   if(cur===want||sameField(cur,want))continue;
   if(sameField(cur,was)){keep[k]=e;n++;if(!BOOKKEEPING.has(k))applied++;}else if(BOOKKEEPING.has(k)&&ctx(k).kind!=='cell'&&ctx(k).kind!=='top')continue;else if(conflict(ctx(k))){const f={...e};if(has(target,k))f.b=target[k];else delete f.b;keep[k]=f;n++;applied++;}
  }
  return n?keep:null;};
 if(patch.top){const t=fields(state,patch.top,k=>({kind:'top',field:k}));if(t)out.top=t;}
 if(patch.sheetOrder){const cur=J(state.sheets.map(s=>s.id));if(cur===J(patch.sheetOrder.b)){out.sheetOrder=patch.sheetOrder;applied++;}else if(cur!==J(patch.sheetOrder.a))skipped.push({kind:'sheetOrder'});}
 const sheets=[];
 for(const sp of patch.sheets||[]){
  const s=state.sheets.find(x=>x.id===sp.id);
  if(sp.add){if(!s){sheets.push(sp);applied++;}continue;}
  if(sp.remove){if(!s)continue;if(J(s)===J(sp.remove)||conflict({kind:'sheet',sheetId:sp.id})){sheets.push({...sp,remove:s});applied++;}continue;}
  if(!s){skipped.push({kind:'sheet',sheetId:sp.id,gone:true});continue;}
  const keep={id:sp.id};
  if(sp.props){const p=fields(s,sp.props,k=>({kind:'prop',sheetId:sp.id,field:k}));if(p)keep.props=p;}
  if(sp.rows){const rows=[],byId=new Map(s.rows.map(r=>[r.id,r]));
   for(const rp of sp.rows){const r=byId.get(rp.id);
    if(rp.remove){if(!r)continue;if(rowJSON(r)===J(rp.remove)||conflict({kind:'row',sheetId:sp.id,rowId:rp.id,removing:true})){rows.push({...rp,remove:r});applied++;}continue;}
    if(rp.add){if(!r){rows.push(rp);applied++;}continue;}
    if(!r){skipped.push({kind:'row',sheetId:sp.id,rowId:rp.id,gone:true});continue;}
    const e={id:rp.id};
    if(rp.cells){const c=fields(r.cells||{},rp.cells,k=>({kind:'cell',sheetId:sp.id,rowId:rp.id,colId:k}));if(c)e.cells=c;}
    if(rp.fields){const f=fields(r,rp.fields,k=>({kind:'rowField',sheetId:sp.id,rowId:rp.id,field:k}));if(f)e.fields=f;}
    if(e.cells||e.fields)rows.push(e);
   }
   if(rows.length)keep.rows=rows;}
  if(sp.order){const cur=J(s.rows.map(r=>r.id));
   // The order can only be put back when the rows are the same ones as when the step was saved.
   if(cur===J(sp.order.b)){const removing=new Set((keep.rows||[]).filter(r=>r.remove).map(r=>r.id)),adding=(keep.rows||[]).filter(r=>r.add).map(r=>r.id);const after=s.rows.map(r=>r.id).filter(id=>!removing.has(id)).concat(adding);if(J([...after].sort())===J([...sp.order.a].sort())){keep.order=sp.order;applied++;}else skipped.push({kind:'order',sheetId:sp.id});}
   else if(cur!==J(sp.order.a))skipped.push({kind:'order',sheetId:sp.id});}
  if(keep.props||keep.rows||keep.order)sheets.push(keep);
 }
 if(sheets.length)out.sheets=sheets;
 return {patch:out,skipped,applied};
}

// Does `patch` (any step) change the thing a skipped item points at?
export function touches(patch,item){
 if(item.kind==='top')return !!patch?.top&&has(patch.top,item.field);
 if(item.kind==='sheetOrder')return !!patch?.sheetOrder;
 const sp=(patch?.sheets||[]).find(x=>x.id===item.sheetId);if(!sp)return false;
 if(item.kind==='sheet')return true;
 if(item.kind==='prop')return !!sp.props&&has(sp.props,item.field);
 if(item.kind==='order')return !!sp.order||!!sp.rows?.some(r=>r.add||r.remove);
 const rp=sp.rows?.find(r=>r.id===item.rowId);if(!rp)return false;
 if(item.kind==='cell')return !!rp.cells&&has(rp.cells,item.colId)||!!rp.remove;
 return true;
}

const clip=(s,n=60)=>{s=String(s??'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s;};
function rowName(sheet,rowId,patch){
 if(!sheet)return 'a row';const i=sheet.rows.findIndex(r=>r.id===rowId);
 if(i>=0)return rowLabel(sheet,sheet.rows[i],i);
 const sp=(patch?.sheets||[]).find(x=>x.id===sheet.id),rp=sp?.rows?.find(r=>r.id===rowId),r=rp?.add||rp?.remove;
 return r?rowLabel(sheet,r,null):'a row';
}
const colName=(sheet,colId)=>sheet?.columns?.find(c=>c.id===colId)?.name||'a cell';
const PROP_NAMES={columns:'the columns',name:'the sheet name',automations:'the workflows',conditionalFormats:'the format rules',savedFilters:'the saved filters',sorts:'the sort',summary:'the summary fields'};

// Plain words for one skipped item: "ETA on HV-PO-1055".
export function itemName(state,item,patch){
 const sheet=item.sheetId?state.sheets.find(s=>s.id===item.sheetId):null;
 switch(item.kind){
  case 'cell':return colName(sheet,item.colId)+' on '+rowName(sheet,item.rowId,patch);
  case 'rowField':return item.field==='parentId'?'the indent of '+rowName(sheet,item.rowId,patch):rowName(sheet,item.rowId,patch);
  case 'row':return item.gone?'a row that was deleted':rowName(sheet,item.rowId,patch);
  case 'order':return 'the row order';
  case 'prop':return PROP_NAMES[item.field]||'the sheet settings';
  case 'sheet':return item.gone?'a sheet that was deleted':(sheet?.name||'the sheet');
  case 'sheetOrder':return 'the sheet list';
  default:return 'a workspace setting';
 }
}

// Plain words for what a step changes (on `state`, the workspace before undo): "Item on HV-PO-1055",
// "3 cells", "a new row", "2 deleted rows", "the columns".
export function describe(state,patch,redo=false){
 const parts=[];let cells=[];
 for(const sp of patch?.sheets||[]){
  const sheet=state.sheets.find(s=>s.id===sp.id)||sp.add||sp.remove;
  if(sp.add)parts.push('the deleted sheet '+clip(sp.add.name));
  else if(sp.remove)parts.push('the new sheet '+clip(sp.remove.name));
  for(const rp of sp.rows||[]){
   if(rp.remove)parts.push(redo?'*row':'+row');else if(rp.add)parts.push(redo?'*row':'-row');
   else{for(const k of Object.keys(rp.cells||{}))cells.push([sheet,rp.id,k]);if(rp.fields&&!rp.cells)parts.push('~row');}
  }
  for(const k of Object.keys(sp.props||{}))parts.push(PROP_NAMES[k]||'the sheet settings');
  if(sp.order&&!sp.rows?.length)parts.push('the row order');
 }
 const out=[];
 if(cells.length===1){const [sheet,rowId,colId]=cells[0];out.push(colName(sheet,colId)+' on '+rowName(sheet,rowId,patch));}
 else if(cells.length){const rows=new Set(cells.map(c=>c[1])).size;out.push(cells.length+' cells'+(rows>1?' in '+rows+' rows':''));}
 const count=t=>parts.filter(p=>p===t).length,plural=(n,one,many)=>n===1?one:n+' '+many;
 if(count('+row'))out.push(plural(count('+row'),'a new row','new rows'));
 if(count('-row'))out.push(plural(count('-row'),'a deleted row','deleted rows'));
 if(count('*row'))out.push(plural(count('*row'),'a row','rows'));
 if(count('~row')&&!cells.length)out.push(plural(count('~row'),'a row’s position','rows’ positions'));
 for(const p of new Set(parts.filter(p=>!['+row','-row','~row','*row'].includes(p))))out.push(p);
 if(!out.length&&patch?.top)out.push('a workspace setting');
 return out.join(', ')||'your last change';
}

// Message for the toast after undo/redo.
export function resultMessage({verb,state,step,skipped=[],names=[],sheetName='',nothing=false}){
 const what=describe(state,step,verb==='Redo'),past=verb==='Undo'?'Undid':'Redid';
 const skip=skipped.slice(0,2).map((it,i)=>(names[i]||'Someone')+' changed '+itemName(state,it,step)+' after you');
 const more=skipped.length>2?' (and '+(skipped.length-2)+' more)':'';
 if(nothing)return skip.join('; ')+more+', so '+verb+' skipped your change to '+what+'. Press '+verb+' again for your earlier change.';
 return past+' your change to '+what+(sheetName?' on '+sheetName:'')+'.'+(skip.length?' '+skip.join('; ')+more+'; '+verb+' skipped '+(skipped.length===1?'it':'them')+'.':'');
}
