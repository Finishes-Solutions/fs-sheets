// Sheet copies (Duplicate sheet…, Save as template…). Pure functions, shared by the browser and node:test.
//
// Every id inside the copied sheet (columns, rows, forms, automations, rules, comments, …) gets a fresh one, and
// every reference to those ids follows: rollup and mirror columns point at the copy's connected column, forms
// and automations at the copy's columns, links between rows of the same sheet at the copy's rows. Links to
// rows of other sheets keep pointing at those rows. Stored files are shared, never re-numbered: attachment ids
// equal their file ids, and Files cells refer to attachment ids.
import {collectIds,remapIds} from '../lib/templates.mjs';

export const DUPLICATE_PARTS=['rows','links','attachments','comments','automations','sharing'];
export const DEFAULT_INCLUDE={rows:true,links:true,attachments:false,comments:false,automations:false,sharing:false};

const arr=v=>Array.isArray(v)?v:[];
const low=s=>String(s||'').trim().toLowerCase();

// "Name copy", "Name copy 2", … : the first name no other sheet uses (sheet names are unique company-wide).
export function copyName(state,name,suffix='copy'){
 const taken=new Set(arr(state?.sheets).map(s=>low(s.name)));const base=`${name} ${suffix}`;
 if(!taken.has(low(base)))return base;for(let n=2;;n++)if(!taken.has(low(base+' '+n)))return base+' '+n;
}

// What the source sheet has, for the dialog's labels ("Links to HV – Finish schedule and the 2 rollup columns").
export function duplicateSummary(state,sheet){
 const connected=arr(sheet?.columns).filter(c=>c.type==='connected'),ids=new Set(connected.map(c=>c.id));
 const rollups=arr(sheet?.columns).filter(c=>(c.type==='rollup'||c.type==='mirror')&&ids.has(c.connectionColumnId));
 const targets=new Map();let links=0,attachments=0,comments=0;
 for(const r of arr(sheet?.rows)){
  attachments+=arr(r.attachments).length;comments+=arr(r.comments).length;
  for(const c of connected)for(const ref of arr(r.cells?.[c.id])){links++;if(ref?.sheetId)targets.set(ref.sheetId,(targets.get(ref.sheetId)||0)+1);}
 }
 const sheetNames=[...targets.keys()].map(id=>arr(state?.sheets).find(s=>s.id===id)?.name||(id===sheet?.id?sheet.name:null)).filter(Boolean);
 return {rows:arr(sheet?.rows).length,connected:connected.length,rollups:rollups.length,rollupNames:rollups.map(c=>c.name),links,linkedSheets:sheetNames,attachments,comments,
  forms:arr(sheet?.forms).length,automations:arr(sheet?.automations).length};
}

// Ids the copy must keep: attachments (equal to their stored file ids) and every stored file id.
function fileIds(sheet){
 const keep=new Set();
 for(const r of arr(sheet.rows)){
  for(const a of arr(r.attachments)){if(typeof a?.id==='string')keep.add(a.id);if(typeof a?.fileId==='string')keep.add(a.fileId);}
  for(const p of arr(r.proofs))for(const v of arr(p?.versions))if(typeof v?.file?.fileId==='string')keep.add(v.file.fileId);
 }
 return keep;
}

// Builds the copy of `sheetId`. include: {rows, links, attachments, comments, automations} (sharing is copied by
// the caller through the share API, after the save). Throws readable errors.
export function duplicateSheet(state,sheetId,{name,workspaceId,folderId=null,include={},makeId,description}={}){
 const src=arr(state?.sheets).find(s=>s.id===sheetId);if(!src)throw Error('Sheet not found.');
 if(typeof makeId!=='function')throw Error('makeId is required.');
 const inc={...DEFAULT_INCLUDE,...include};
 const newName=String(name??'').trim();if(!newName)throw Error('Enter a name for the copy.');
 if(newName.length>200)throw Error('Sheet names are limited to 200 characters.');
 if(arr(state.sheets).some(s=>low(s.name)===low(newName)))throw Error(sheetNameTaken(state,newName));
 const ws=workspaceId||src.workspaceId;if(!arr(state.workspaces).some(w=>w.id===ws))throw Error('Choose a workspace.');
 if(folderId&&!arr(state.folders).some(f=>f.id===folderId&&f.workspaceId===ws))throw Error('Choose a folder in that workspace.');
 const keep=fileIds(src),ids=collectIds(src,new Set());for(const id of keep)ids.delete(id);
 const mapping=new Map([...ids].map(id=>[id,makeId()]));
 const copy=remapIds(src,mapping);
 Object.assign(copy,{name:newName,workspaceId:ws,folderId:folderId||null,description:description??src.description??'',createdFrom:{sheetId:src.id,name:src.name}});
 delete copy.source;delete copy.budgetAudit;delete copy.formulaSuggestions;
 copy.forms=arr(copy.forms);copy.automations=arr(copy.automations);
 if(!inc.automations){copy.forms=[];copy.automations=[];}
 if(!inc.rows){copy.rows=[];delete copy.nextItemNumber;}
 const connected=new Set(copy.columns.filter(c=>c.type==='connected').map(c=>c.id));
 const filesCols=new Set(copy.columns.filter(c=>c.type==='image').map(c=>c.id));
 for(const r of copy.rows){
  r.cells||={};r.comments=arr(r.comments);r.attachments=arr(r.attachments);
  if(!inc.links)for(const id of connected)if(r.cells[id]!==undefined)r.cells[id]=[];
  if(!inc.attachments){r.attachments=[];r.proofs=[];for(const id of filesCols)if(r.cells[id]!==undefined)r.cells[id]=[];}
  if(!inc.comments){r.comments=[];delete r.cellComments;}
  delete r.cellHistory;delete r.lockedBy;delete r.lockedAt;
 }
 return copy;
}

// The clash message names where the other sheet lives (NAV-07: names are unique company-wide).
export function sheetNameTaken(state,name){
 const other=arr(state?.sheets).find(s=>low(s.name)===low(name));if(!other)return '';
 const ws=arr(state.workspaces).find(w=>w.id===other.workspaceId)?.name,folder=arr(state.folders).find(f=>f.id===other.folderId)?.name;
 return `“${other.name}” is already used${ws?' in '+ws+(folder?' › '+folder:''):''}. Sheet names are unique across the company; choose another.`;
}

// A template is a folder marked as a project template holding a copy of the sheet.
export function sheetTemplate(state,sheetId,{name,workspaceId,mode='clear',makeId}={}){
 const src=arr(state?.sheets).find(s=>s.id===sheetId);if(!src)throw Error('Sheet not found.');
 const folderName=String(name??'').trim();if(!folderName)throw Error('Name the template.');
 const ws=workspaceId||src.workspaceId;
 if(arr(state.folders).some(f=>f.workspaceId===ws&&low(f.name)===low(folderName)))throw Error('That workspace already has a folder with that name.');
 if(!['all','clear','structure'].includes(mode))throw Error('Choose what to keep.');
 const folder={id:makeId(),workspaceId:ws,name:folderName,template:true,createdFrom:src.id};
 const state2={...state,folders:[...arr(state.folders),folder]};
 const copy=duplicateSheet(state2,sheetId,{name:copyName(state,src.name,'template'),workspaceId:ws,folderId:folder.id,include:{rows:mode!=='structure',links:mode==='all',attachments:false,comments:false,automations:true},makeId});
 if(mode==='clear'){const keepCols=copy.columns.slice(1);for(const r of copy.rows)for(const c of keepCols){const v=r.cells[c.id];if(v===undefined||(typeof v==='string'&&v.startsWith('=')))continue;r.cells[c.id]=c.type==='checkbox'?false:c.type==='connected'||c.type==='image'?[]:'';}}
 return {folder,sheet:copy};
}

// "Put it in" choices: every workspace (where the person may create sheets) and its folders.
export function placeChoices(state,canUse=()=>true){
 const out=[];for(const w of arr(state?.workspaces)){if(!canUse(w))continue;out.push({value:w.id+'|',label:w.name,workspaceId:w.id,folderId:null});
  for(const f of arr(state.folders).filter(f=>f.workspaceId===w.id))out.push({value:w.id+'|'+f.id,label:w.name+' › '+f.name,workspaceId:w.id,folderId:f.id});}
 return out;
}
export const parsePlace=v=>{const [workspaceId,folderId]=String(v||'').split('|');return {workspaceId,folderId:folderId||null};};
