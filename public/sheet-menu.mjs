// Review 4 (sheetmenu): the sheet "···" menu, Duplicate / Save as template / Move dialogs, rename in place,
// favourites, the clickable page path (Workspace / Folder / Sheet), More tools without duplicates, the column
// menu on right-click and rename on double-click, and number/date formats in the Format menu.
// app.js hooks: initSheetMenu(ctx) once; sheetmenuPath(), sheetmenuMoreTools(), sheetmenuStar(),
// sheetmenuNumberSection(), sheetmenuHubFilter()/sheetmenuFolderChip()/sheetmenuFavourites() while rendering;
// connectionSettings() in the column editor. The server checks every save (lib/permissions.mjs).
import {duplicateSheet,duplicateSummary,copyName,sheetTemplate,placeChoices,parsePlace,DEFAULT_INCLUDE,sheetNameTaken} from './sheet-duplicate.mjs';
import {connectionSettings as connectionSettingsHTML,setConnectionSheetContext} from './column-connection.mjs';
import {accessRole,isReadOnlyRole,canDeleteRole} from './access-ui.mjs';
import {EDIT_ACTIONS} from './access-helpers.mjs';
import {currentUser} from './auth.mjs';
import {buildPath} from '/lib/routes.mjs';
import {applySheetRename,applyColumnRename,renameColumnInFormula} from '/lib/formula-rename.mjs';
import {DATE_FORMATS} from '/lib/columns.mjs';
import {PROJECT_MODES} from '/lib/templates.mjs';

let h={};
let hubFolder=null;// folder shown on Home after clicking it in the path
const RANK={viewer:1,commenter:2,editor:3,admin:4,owner:5};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const st=()=>h.getState?.();
const sheetRole=s=>s?accessRole(s):null;// null: not known yet (the server still checks)
const wsRole=id=>accessRole({id:'',workspaceId:id});
const atLeast=(r,min)=>r==null||RANK[r]>=RANK[min];
const canEditSheet=s=>{const r=sheetRole(s);return r==null||!isReadOnlyRole(r);};
const canAdminSheet=s=>{const r=sheetRole(s);return r==null||canDeleteRole(r);};
function creatablePlaces(state,extraWs){
 const user=currentUser();const all=placeChoices(state);if(!user||user.isAdmin)return all;
 if(!rolesKnown())return all;// roles not loaded yet: offer everything, the server decides
 const ok=placeChoices(state,w=>!!wsRole(w.id)&&atLeast(wsRole(w.id),'editor'));
 return ok.length?ok:all.filter(p=>p.workspaceId===extraWs);
}
// Roles are known once the open sheet has one (everyone who can open a sheet has a role on it).
const rolesKnown=()=>sheetRole(h.sheet?.())!=null;
const canCreateSomewhere=()=>{const user=currentUser();if(!user||user.isAdmin||!rolesKnown())return true;const state=st();return (state?.workspaces||[]).some(w=>{const r=wsRole(w.id);return !!r&&atLeast(r,'editor');});};

// ---------- favourites (personal, kept in this browser) ----------
const favKey=()=>'sheets-favourites:'+(currentUser()?.id||'local');
const favourites=()=>{try{const v=JSON.parse(localStorage.getItem(favKey())||'[]');return Array.isArray(v)?v:[];}catch{return [];}};
const isFavourite=id=>favourites().includes(id);
function toggleFavourite(id){const list=favourites(),on=!list.includes(id);try{localStorage.setItem(favKey(),JSON.stringify(on?[...list,id]:list.filter(x=>x!==id)));}catch{}return on;}

// ---------- a toast with an Undo button ----------
function toastUndo(message,onUndo){
 h.toast(message);const t=document.getElementById('toast');if(!t||!onUndo)return;
 const b=document.createElement('button');b.type='button';b.className='toast-undo';b.textContent='Undo';
 b.addEventListener('click',async e=>{e.stopPropagation();b.disabled=true;t.classList.remove('visible');try{await onUndo();}catch(err){h.toast(err.message);}});
 t.append(' ',b);clearTimeout(h.toast.timer);clearTimeout(toastUndo.timer);toastUndo.timer=setTimeout(()=>t.classList.remove('visible'),9000);
}

// ---------- the sheet "···" menu ----------
function closeSheetMenu(){document.querySelector('.sheet-context-menu')?.remove();document.querySelectorAll('[data-action="sheet-menu"][aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'));}
function openSheetMenu(el){
 if(document.querySelector('.sheet-context-menu')){closeSheetMenu();return;}
 const s=h.sheet();if(!s)return;
 const edit=canEditSheet(s),admin=canAdminSheet(s),create=canCreateSomewhere(),fav=isFavourite(s.id);
 const item=(label,action,extra='',kbd='',cls='')=>h.menuItem('',label,action,`role="menuitem" ${extra}`,kbd,cls);
 const groups=[
  [edit?item('Rename','sheetmenu-rename'):'',item(fav?'Remove from favourites':'Add to favourites','sheetmenu-favourite'),item('Copy link','sheetmenu-copy-link')],
  [create?item('Duplicate…','duplicate'):'',create?item('Save as template…','sheetmenu-template'):'',admin?item('Move to…','sheetmenu-move'):''],
  [item('Print or save as PDF…','sheetmenu-print','',/Mac|iP/.test(navigator.platform)?'⌘P':'Ctrl+P'),edit?item('Versions','versions'):'',edit?item('Properties','sheet-settings'):''],
  [admin?item('Delete sheet…','delete-sheet','','','danger'):'']
 ].map(g=>g.filter(Boolean).join('')).filter(Boolean);
 const menu=document.createElement('div');menu.className='grid-context-menu sheet-context-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','Sheet menu for '+s.name);
 menu.innerHTML=groups.join('<hr>')+(edit?'':`<p class="sheet-menu-note">${sheetRole(s)==='commenter'?'You can read and comment.':'You can view this sheet.'} Ask its owner for edit access.</p>`);
 document.body.append(menu);const r=el.getBoundingClientRect();
 menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-menu.offsetHeight-8))+'px';
 el.setAttribute('aria-expanded','true');menu.querySelector('button')?.focus();
}
document.addEventListener('pointerdown',e=>{const m=document.querySelector('.sheet-context-menu');if(m&&!m.contains(e.target)&&!e.target.closest?.('[data-action="sheet-menu"]'))closeSheetMenu();},true);
document.addEventListener('click',e=>{const m=document.querySelector('.sheet-context-menu');if(m&&e.target.closest?.('.sheet-context-menu [data-action]'))setTimeout(closeSheetMenu,0);});
document.addEventListener('keydown',e=>{
 const m=document.querySelector('.sheet-context-menu');if(!m)return;
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeSheetMenu();document.querySelector('[data-action="sheet-menu"]')?.focus();return;}
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const items=[...m.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}
},true);

// ---------- rename in place ----------
function renameInPlace(){
 const s=h.sheet(),h1=document.querySelector('.sheet-heading h1');if(!s||!h1)return;
 const input=document.createElement('input');input.className='sheet-title-input';input.value=s.name;input.setAttribute('aria-label','Sheet name');input.maxLength=200;
 h1.hidden=true;h1.after(input);input.focus();input.select();let done=false;
 const finish=async save=>{if(done)return;done=true;const name=input.value.trim();
  if(!save||!name||name===s.name){input.remove();h1.hidden=false;return;}
  const state=st();if(state.sheets.some(x=>x.id!==s.id&&x.name.toLowerCase()===name.toLowerCase())){h.toast(sheetNameTaken(state,name));done=false;input.focus();return;}
  let updated=0;const ok=await h.mutate('Renamed sheet '+s.name+' to '+name,n=>{updated=applySheetRename(n,s.name,name);n.sheets.find(x=>x.id===s.id).name=name;});
  input.remove();h1.hidden=false;if(ok)h.toast(updated?`Renamed · ${updated} formula reference${updated===1?'':'s'} updated`:'Renamed to '+name);};
 input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.preventDefault();finish(false);}});
 input.addEventListener('blur',()=>finish(true));
}

// ---------- Duplicate sheet… ----------
const placeLabel=(state,wsId,folderId)=>{const w=state.workspaces.find(x=>x.id===wsId)?.name||'',f=state.folders.find(x=>x.id===folderId)?.name;return f?w+' › '+f:w;};
function placeSelect(state,places,current,name='place'){return `<label class="field">Put it in<select name="${name}">${places.map(p=>`<option value="${esc(p.value)}" ${p.value===current?'selected':''}>${esc(p.label)}</option>`).join('')}</select></label>`;}
async function shareInfo(sheetId){try{const r=await fetch('/api/shares/sheet/'+encodeURIComponent(sheetId),{credentials:'same-origin'});if(!r.ok)return null;return await r.json();}catch{return null;}}
async function copySharing(fromId,toId){
 const info=await shareInfo(fromId);if(!info?.canManage)return {copied:0,failed:0};const me=currentUser()?.id;let copied=0,failed=0;
 const post=async body=>{try{const r=await fetch('/api/shares/sheet/'+encodeURIComponent(toId),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(r.ok)copied++;else failed++;}catch{failed++;}};
 for(const s of info.shares||[])if(s.userId&&s.userId!==me&&s.role)await post({userId:s.userId,role:s.role});
 for(const g of info.groupShares||[])if(g.groupId&&g.role)await post({groupId:g.groupId,role:g.role});
 return {copied,failed};
}
async function openDuplicate(){
 const s=h.sheet(),state=st();if(!s)return;
 const sum=duplicateSummary(state,s),places=creatablePlaces(state,s.workspaceId),here=s.workspaceId+'|'+(s.folderId||'');
 const share=currentUser()?await shareInfo(s.id):null,canShare=!currentUser()||!!share?.canManage;
 const linkText=sum.connected?`Links${sum.linkedSheets.length?' to '+sum.linkedSheets.slice(0,2).join(', ')+(sum.linkedSheets.length>2?' and others':''):''}${sum.rollups?` and the ${sum.rollups} rollup column${sum.rollups===1?'':'s'}`:''}`:'Links and rollups (this sheet has none)';
 const check=(name,label,on,disabled=false,hint='')=>`<label class="check-field"><input type="checkbox" name="inc-${name}" ${on&&!disabled?'checked':''} ${disabled?'disabled':''}> ${esc(label)}${hint?` <small>${esc(hint)}</small>`:''}</label>`;
 const body=`<label class="field">Name<input name="name" required maxlength="200" id="duplicate-name" value="${esc(copyName(state,s.name))}" autocomplete="off"></label>${placeSelect(state,places,places.some(p=>p.value===here)?here:places[0]?.value)}
 <fieldset class="duplicate-include"><legend>Include</legend>
 ${check('rows',`Rows and cell data (${sum.rows} row${sum.rows===1?'':'s'})`,DEFAULT_INCLUDE.rows)}
 ${check('links',linkText,DEFAULT_INCLUDE.links,!sum.connected)}
 ${check('attachments',`Attachments and files${sum.attachments?` (${sum.attachments})`:''}`,DEFAULT_INCLUDE.attachments,!sum.attachments)}
 ${check('comments',`Comments${sum.comments?` (${sum.comments})`:''}`,DEFAULT_INCLUDE.comments,!sum.comments)}
 ${check('automations',`Automations and forms${sum.automations+sum.forms?` (${sum.automations} automation${sum.automations===1?'':'s'}, ${sum.forms} form${sum.forms===1?'':'s'})`:''}`,DEFAULT_INCLUDE.automations,!(sum.automations+sum.forms))}
 ${check('sharing','Sharing',DEFAULT_INCLUDE.sharing,!canShare,canShare?'':'Only the sheet’s owners and admins can copy who it is shared with.')}
 </fieldset><p class="hint">Links and rollups are re-pointed at the copy. The copy opens when it’s ready, and you can undo it from the message that follows.</p>`;
 h.modal('Duplicate sheet',body,async f=>{
  const {workspaceId,folderId}=parsePlace(f.place);
  const include={rows:!!f['inc-rows'],links:!!f['inc-links'],attachments:!!f['inc-attachments'],comments:!!f['inc-comments'],automations:!!f['inc-automations']};
  const copy=duplicateSheet(st(),s.id,{name:f.name,workspaceId,folderId,include,makeId:h.uid});
  const ok=await h.mutate(`Duplicated ${s.name} as ${copy.name}`,n=>{n.sheets.push(copy);});if(!ok)return false;
  const after=h.revision();let shared=null;if(f['inc-sharing'])shared=await copySharing(s.id,copy.id);
  h.navigateTo({page:'sheet',sheetId:copy.id,workspaceId});
  toastUndo(`Duplicated as “${copy.name}” in ${placeLabel(st(),workspaceId,folderId)}${shared?.failed?` · ${shared.failed} share${shared.failed===1?'':'s'} could not be copied`:''}`,async()=>{
   if(h.revision()===after)await h.actions.undo();else await h.mutate('Removed '+copy.name,n=>{n.sheets=n.sheets.filter(x=>x.id!==copy.id);});
   h.navigateTo({page:'sheet',sheetId:s.id,workspaceId:s.workspaceId});
  });
  return true;
 },'Duplicate');
 h.dialog.classList.add('duplicate-dialog');const n=document.getElementById('duplicate-name');n?.focus();n?.select();
}

// ---------- Save as template… ----------
function openTemplate(){
 const s=h.sheet(),state=st();if(!s)return;
 const places=creatablePlaces(state,s.workspaceId).filter(p=>!p.folderId),base=s.name+' template';
 let name=base,k=2;while(state.folders.some(f=>f.workspaceId===s.workspaceId&&f.name.toLowerCase()===name.toLowerCase()))name=base+' '+k++;
 const body=`<label class="field">Template name<input name="name" required maxlength="120" value="${esc(name)}" id="template-name"></label>
 <label class="field">Keep it in<select name="workspace">${places.map(p=>`<option value="${esc(p.workspaceId)}" ${p.workspaceId===s.workspaceId?'selected':''}>${esc(p.label)}</option>`).join('')}</select></label>
 <label class="field">What to keep<select name="mode">${Object.entries(PROJECT_MODES).map(([k,v])=>`<option value="${k}" ${k==='clear'?'selected':''}>${esc(v)}</option>`).join('')}</select></label>
 <p class="hint">The template is a folder holding a copy of this sheet. Start a project from it with Create › Project from template.</p>`;
 h.modal('Save as template',body,async f=>{
  const {folder,sheet}=sheetTemplate(st(),s.id,{name:f.name,workspaceId:f.workspace,mode:f.mode,makeId:h.uid});
  const ok=await h.mutate(`Saved ${s.name} as template ${folder.name}`,n=>{n.folders.push(folder);n.sheets.push(sheet);});if(!ok)return false;
  const after=h.revision();
  toastUndo(`Saved as template “${folder.name}”. Find it in Create › Project from template.`,async()=>{if(h.revision()===after)await h.actions.undo();else await h.mutate('Removed template '+folder.name,n=>{n.sheets=n.sheets.filter(x=>x.id!==sheet.id);n.folders=n.folders.filter(x=>x.id!==folder.id);});});
  return true;
 },'Save template');
 document.getElementById('template-name')?.select();
}

// ---------- Move to… ----------
function openMove(){
 const s=h.sheet(),state=st();if(!s)return;
 const places=creatablePlaces(state,s.workspaceId),here=s.workspaceId+'|'+(s.folderId||'');
 h.modal('Move sheet',`<p>Move <b>${esc(s.name)}</b> to another workspace or folder. Its rows, links and history come along; people keep the access the new workspace gives them.</p>${placeSelect(state,places,here)}`,async f=>{
  const {workspaceId,folderId}=parsePlace(f.place);if(workspaceId===s.workspaceId&&(folderId||null)===(s.folderId||null))return true;
  const from={workspaceId:s.workspaceId,folderId:s.folderId||null};
  const ok=await h.mutate(`Moved ${s.name} to ${placeLabel(st(),workspaceId,folderId)}`,n=>{const x=n.sheets.find(y=>y.id===s.id);x.workspaceId=workspaceId;x.folderId=folderId;});if(!ok)return false;
  h.navigateTo({page:'sheet',sheetId:s.id,workspaceId});
  toastUndo(`Moved to ${placeLabel(st(),workspaceId,folderId)}`,async()=>{const back=await h.mutate(`Moved ${s.name} back`,n=>{const x=n.sheets.find(y=>y.id===s.id);if(x){x.workspaceId=from.workspaceId;x.folderId=from.folderId;}});if(back)h.navigateTo({page:'sheet',sheetId:s.id,workspaceId:from.workspaceId});});
  return true;
 },'Move');
}

// ---------- the page path (NAV-02) ----------
const COMPANY_PAGES=new Set(['trash','activity','admin','testing','reports','dashboards','portfolios','scenarios']);
export function sheetmenuPath({page,ws,sheet,label,hubScope}){
 const state=st(),sep='<span class="crumb-sep" aria-hidden="true">/</span>';
 const link=(text,action,extra,title)=>`<button type="button" class="crumb-link" data-action="${action}" ${extra} title="${esc(title)}">${esc(text)}</button>`;
 const here=text=>`<b aria-current="page">${esc(text)}</b>`;
 const wsLink=w=>w?link(w.name,'sheetmenu-open-workspace',`data-id="${esc(w.id)}"`,'Open '+w.name):'';
 const parts=[];
 if(page==='sheet'&&sheet){const w=state.workspaces.find(x=>x.id===sheet.workspaceId),f=state.folders.find(x=>x.id===sheet.folderId);
  if(w)parts.push(wsLink(w));if(f)parts.push(link(f.name,'sheetmenu-open-folder',`data-id="${esc(f.id)}"`,'Open the folder '+f.name));parts.push(here(sheet.name));}
 else if(page==='home'){const w=state.workspaces.find(x=>x.id===hubScope),f=hubFolder&&state.folders.find(x=>x.id===hubFolder);
  if(!w)parts.push(here('All workspaces'));else{parts.push(link('All workspaces','hub-scope','data-id="all"','Show every workspace'));if(f){parts.push(wsLink(w));parts.push(here(f.name));}else parts.push(here(w.name));}}
 else if(COMPANY_PAGES.has(page))parts.push(here(label));
 else{if(ws)parts.push(wsLink(ws));parts.push(here(label));}
 return `<nav class="page-path" aria-label="Page path">${parts.join(sep)}</nav>`;
}
export const sheetmenuHubFilter=s=>!hubFolder||s.folderId===hubFolder;
export function sheetmenuFolderChip(){const f=hubFolder&&st()?.folders.find(x=>x.id===hubFolder);if(!f)return '';return `<div class="hub-folder-chip" role="status">${h.icon('folder',15)} <span>Folder <b>${esc(f.name)}</b> · ${st().sheets.filter(s=>s.folderId===f.id).length} sheets</span><button type="button" data-action="sheetmenu-clear-folder">Show the whole workspace</button></div>`;}
export function sheetmenuFavourites(){
 const state=st(),list=favourites().map(id=>state?.sheets.find(s=>s.id===id)).filter(Boolean);if(!list.length)return '';
 return `<section class="hub-favourites" aria-labelledby="hub-fav-heading"><h2 id="hub-fav-heading"><span aria-hidden="true">★</span> Favourites</h2><div class="hub-fav-list">${list.map(s=>`<button type="button" class="hub-fav" data-action="sheet" data-id="${esc(s.id)}"><b>${esc(s.name)}</b><small>${esc(placeLabel(state,s.workspaceId,s.folderId))}</small></button>`).join('')}</div></section>`;
}
export const sheetmenuStar=s=>s&&isFavourite(s.id)?'<span class="sheet-fav-star" title="In your favourites" aria-label="In your favourites">★</span>':'';

// ---------- More tools: only what is nowhere else (TBX-07) ----------
export function sheetmenuMoreTools(s){
 const RO_HIDE=new Set(['folder-imports','sheet-automations','sheet-requests','team-people','sheet-schedule','open-feature','view-options']);// change the sheet or its setup
 const ro=!canEditSheet(s),item=(label,action,extra='')=>ro&&(EDIT_ACTIONS.has(action)||RO_HIDE.has(action))?'':h.button(label,action,extra,'sheet-menu-item');
 const groups=[
  ['Import',item('Import Excel / CSV','import')+item('Import from Smartsheet','smartsheet-import')+item('Automatic import from a folder…','folder-imports')],
  ['Automate',item('Automations','sheet-automations')+item('Update & approval requests','sheet-requests')+item('People & mentions','team-people')+item('Dependencies & baseline','sheet-schedule')],
  ['Data',item('Formula audit','formula-audit')+(s.source?item('Excel import notes','import-notes'):'')+item('DataTables','open-feature','data-page="dataTables"')+item('Dynamic View','open-feature','data-page="dynamicViews"')+item('Board & calendar settings','view-options')],
  ['Help',item('Keyboard shortcuts','keyboard-help')]
 ].filter(([,html])=>html);
 return `<div class="more-tools-list">${groups.map(([name,html])=>`<div class="more-tools-group" role="group" aria-label="${name}"><div class="more-tools-label">${name}</div>${html}</div>`).join('')}</div>`;
}

// ---------- Format menu: number and date formats (TBX-08) ----------
const NUMERIC_OK=new Set(['text','number','currency','percent']);
export function sheetmenuNumberSection(s){
 const cols=formatTargets(s),c=cols[0],dis=!cols.length||!canEditSheet(s)?'disabled':'';
 const kind=c?.numericFormat||(['currency','percent'].includes(c?.type)?c.type:'');
 const tb=(label,fmt,title,pressed)=>`<button type="button" class="format-tool seg" data-action="sheetmenu-numfmt" data-format="${fmt}" title="${esc(title)}" aria-label="${esc(title)}" ${pressed==null?'':`aria-pressed="${pressed}"`} ${dis}>${label}</button>`;
 const dateCol=cols.find(x=>x.type==='date');
 return `<div class="format-section sheetmenu-number"><span class="format-label">Number</span><div class="sheetmenu-number-body"><div class="format-row"><div class="tool-group segmented">${tb('$','currency','Currency',kind==='currency')}${tb('%','percent','Percent',kind==='percent')}${tb('1,000','thousands','Thousands separator',c?c.thousands!==false:false)}</div><div class="tool-group segmented">${tb('.0←','dec-','Fewer decimal places')}${tb('.00→','dec+','More decimal places')}</div></div>
 <label class="format-date">Date format<select data-sheetmenu-datefmt ${dateCol&&!dis?'':'disabled'} aria-label="Date format">${DATE_FORMATS.map(([v,l])=>`<option value="${v}" ${(dateCol?.dateFormat||'')===v?'selected':''}>${esc(l)}</option>`).join('')}</select></label>
 <span class="format-note">${cols.length?`Applies to the whole ${cols.length===1?'column “'+esc(c.name)+'”':cols.length+' columns'}.`:'Select cells first.'}</span></div></div>`;
}
function formatTargets(s){const ids=h.formatColumns?.()||[];return ids.map(id=>s?.columns.find(c=>c.id===id)).filter(Boolean);}
async function applyNumberFormat(fmt){
 const s=h.sheet(),cols=formatTargets(s);if(!cols.length)throw Error('Select cells in the columns to format first.');
 const numeric=cols.filter(c=>NUMERIC_OK.has(c.type));if(!numeric.length)throw Error('Number formats apply to text, number, currency and percent columns.');
 const ok=await h.mutate(`Changed number format of ${numeric.map(c=>c.name).join(', ')}`,n=>{const sh=n.sheets.find(x=>x.id===s.id);for(const c0 of numeric){const c=sh.columns.find(x=>x.id===c0.id);if(!c)continue;
  const kind=c.numericFormat||(['currency','percent'].includes(c.type)?c.type:'');
  if(fmt==='currency'||fmt==='percent'){if(kind===fmt&&c.type!==fmt)delete c.numericFormat;else if(c.type!==fmt)c.numericFormat=fmt;}
  else if(fmt==='thousands'){if(c.thousands===false)delete c.thousands;else c.thousands=false;if(!kind&&c.type==='text')c.numericFormat='number';}
  else{const cur=Number.isInteger(c.decimals)?c.decimals:(kind==='currency'?2:0);c.decimals=Math.max(0,Math.min(6,cur+(fmt==='dec+'?1:-1)));if(!kind&&c.type==='text')c.numericFormat='number';}}});
 if(ok)h.toast('Number format updated');
}
async function applyDateFormat(value){
 const s=h.sheet(),cols=formatTargets(s).filter(c=>c.type==='date');if(!cols.length)throw Error('Select cells in a date column first.');
 const ok=await h.mutate(`Changed date format of ${cols.map(c=>c.name).join(', ')}`,n=>{const sh=n.sheets.find(x=>x.id===s.id);for(const c0 of cols){const c=sh.columns.find(x=>x.id===c0.id);if(!c)continue;if(value)c.dateFormat=value;else delete c.dateFormat;}});
 if(ok)h.toast('Date format updated');
}
// The popover is drawn with the page; refresh this section when Format opens so it names the current selection.
document.addEventListener('toggle',e=>{const d=e.target;if(!d?.matches?.('details.command-format')||!d.open)return;const old=d.querySelector('.sheetmenu-number'),s=h.sheet?.();if(old&&s)old.outerHTML=sheetmenuNumberSection(s);},true);
document.addEventListener('change',e=>{const sel=e.target.closest?.('[data-sheetmenu-datefmt]');if(sel)applyDateFormat(sel.value).catch(err=>h.toast(err.message));});

// ---------- column header: right-click opens the column menu, double-click renames (TBX-08) ----------
document.addEventListener('contextmenu',e=>{
 const th=e.target.closest?.('.grid thead th[data-grid-col]');if(!th||e.target.closest('input'))return;
 const trigger=th.querySelector('.column-menu-trigger');if(!trigger)return;e.preventDefault();h.openColumnMenu?.(trigger,e.clientX,e.clientY);
});
document.addEventListener('dblclick',e=>{
 const th=e.target.closest?.('.grid thead th[data-grid-col]');if(!th||e.target.closest('.column-resizer,.column-menu-trigger,input'))return;
 e.preventDefault();e.stopPropagation();const id=th.dataset.gridCol;
 // The first click selects the column and may redraw the grid: find the header again.
 setTimeout(()=>{const now=document.querySelector(`.grid thead th[data-grid-col="${CSS.escape(id)}"]`);if(now)renameColumnInPlace(now);},0);
},true);
function renameColumnInPlace(th){
 const s=h.sheet(),c=s?.columns.find(x=>x.id===th.dataset.gridCol),label=th.querySelector('.column-label');if(!c||!label)return;
 if(!canEditSheet(s)){h.toast(sheetRole(s)==='viewer'?'You have view-only access to this sheet.':'You can only add comments in this sheet.');return;}
 const input=document.createElement('input');input.className='column-rename-input';input.value=c.name;input.maxLength=80;input.setAttribute('aria-label','Column name');
 const btn=label.closest('button');btn.hidden=true;btn.after(input);input.focus();input.select();let done=false;
 const finish=async save=>{if(done)return;done=true;const name=input.value.trim();const restore=()=>{input.remove();btn.hidden=false;};
  if(!save||!name||name===c.name){restore();return;}
  if(s.columns.some(x=>x.id!==c.id&&x.name.toLowerCase()===name.toLowerCase())){h.toast('Use a unique column name.');done=false;input.focus();return;}
  let renamed=0;const ok=await h.mutate(`Renamed column ${c.name} to ${name}`,n=>{renamed=applyColumnRename(n,s.id,c.name,name);const col=n.sheets.find(x=>x.id===s.id).columns.find(x=>x.id===c.id);col.name=name;if(col.formula)col.formula=renameColumnInFormula(col.formula,c.name,name);});
  restore();if(ok)h.toast(renamed?`Renamed · ${renamed} reference${renamed===1?'':'s'} updated in formulas and reports`:'Renamed column to '+name);};
 input.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.preventDefault();finish(false);}});
 input.addEventListener('click',e=>e.stopPropagation());input.addEventListener('blur',()=>finish(true));
}

// ---------- column editor: Connection section ----------
export const connectionSettings=(s,existing,section)=>connectionSettingsHTML(st(),s,existing,section,esc);
document.addEventListener('change',e=>{
 if(e.target.id!=='connection-sheet')return;const id=e.target.value,show=document.getElementById('connection-show');if(!show)return;
 for(const g of show.querySelectorAll('optgroup'))g.hidden=g.dataset.sheet!==id;
 const first=show.querySelector(`optgroup[data-sheet="${CSS.escape(id)}"] option`);if(first)show.value=first.value;
});

// ---------- styles ----------
const STYLES=`.page-path{display:inline-flex;align-items:center;gap:6px;min-width:0;flex-wrap:nowrap;overflow:hidden}
.page-path .crumb-link{border:0;background:transparent;padding:2px 4px;margin:0 -4px;border-radius:4px;font:inherit;color:var(--ui-muted,#6b6b70);cursor:pointer;white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
.page-path .crumb-link:hover{color:var(--ui-ink,#1d1d1f);text-decoration:underline;background:var(--ui-hover,#f2f2f2)}
.page-path .crumb-link:focus-visible{outline:2px solid var(--ui-focus,#1d1d1f);outline-offset:1px}
.page-path b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.page-path .crumb-sep{color:#b8b8bd}
.sheet-context-menu{min-width:260px}.sheet-context-menu .menu-item.danger{color:#b3261e}.sheet-context-menu .menu-item.danger:hover,.sheet-context-menu .menu-item.danger:focus{background:#b3261e;color:#fff}
.sheet-context-menu .mi-icon{display:none}.sheet-menu-note{margin:6px 10px 4px;font-size:11.5px;color:var(--ui-muted,#6b6b70)}
.sheet-title-input{font:inherit;font-size:24px;font-weight:650;padding:2px 6px;border:1px solid var(--ui-line,#ddd);border-radius:6px;min-width:320px}
.sheet-fav-star{font-size:15px;color:var(--ui-ink,#1d1d1f);margin-left:2px;vertical-align:middle}
.column-rename-input{width:calc(100% - 26px);font:inherit;font-size:12px;padding:3px 5px;border:1px solid var(--ui-ink,#1d1d1f);border-radius:4px}
#toast.visible:has(.toast-undo){pointer-events:auto}#toast .toast-undo{margin-left:10px;border:1px solid currentColor;background:transparent;color:inherit;border-radius:5px;padding:2px 10px;font:inherit;font-weight:600;cursor:pointer}
.duplicate-include{border:0;padding:0;margin:14px 0 4px;display:grid;gap:10px}.duplicate-include legend{font-weight:600;margin-bottom:8px}
.duplicate-include small{display:block;margin-left:24px;color:var(--ui-muted,#6b6b70)}
.connection-settings{border:0;padding:0;margin:12px 0 0;display:grid;gap:10px}.connection-settings legend{font-weight:600;margin-bottom:6px}
.more-tools-group+.more-tools-group{border-top:1px solid var(--ui-line,#e5e5e5);margin-top:4px;padding-top:4px}
.more-tools-label{font-size:11px;font-weight:600;color:var(--ui-muted,#6b6b70);padding:6px 10px 2px}
.page-sheet .command-popover .more-tools-list .sheet-menu-item{display:block;width:100%;text-align:left;border:0;background:transparent}
.sheetmenu-number-body{display:flex;flex-direction:column;gap:6px;min-width:0}.sheetmenu-number .format-date{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--ui-muted,#6b6b70)}.sheetmenu-number .format-date select,.sheetmenu-number .format-date .app-select{font-size:12px;min-width:150px}
.sheetmenu-number .format-note{display:block;font-size:11px;color:var(--ui-muted,#6b6b70);margin-top:4px}
.hub-folder-chip{display:flex;align-items:center;gap:8px;margin:0 0 14px;padding:8px 12px;border:1px solid var(--ui-line,#e5e5e5);border-radius:8px;font-size:13px}
.hub-folder-chip button{margin-left:auto;border:1px solid var(--ui-line,#ddd);background:#fff;border-radius:6px;padding:4px 10px;font:inherit;font-size:12px;cursor:pointer}
.hub-favourites{margin:0 0 22px}.hub-favourites h2{font-size:15px;margin:0 0 10px}.hub-fav-list{display:flex;flex-wrap:wrap;gap:8px}
.hub-fav{display:flex;flex-direction:column;align-items:flex-start;gap:2px;border:1px solid var(--ui-line,#e5e5e5);background:#fff;border-radius:8px;padding:8px 12px;cursor:pointer;text-align:left}.hub-fav small{color:var(--ui-muted,#6b6b70)}`;

export function initSheetMenu(ctx){
 h={...ctx};
 if(!document.getElementById('sheet-menu-css')){const el=document.createElement('style');el.id='sheet-menu-css';el.textContent=STYLES;document.head.append(el);}
 setConnectionSheetContext(()=>h.sheet());
 const a=h.actions,orig={hubScope:a['hub-scope'],openWorkspace:a['open-workspace'],page:a.page};
 Object.assign(a,{
  'sheet-menu':openSheetMenu,
  'sheetmenu-rename':renameInPlace,
  'sheetmenu-favourite':()=>{const s=h.sheet();const on=toggleFavourite(s.id);h.render();h.toast(on?`Added “${s.name}” to your favourites`:`Removed “${s.name}” from your favourites`);},
  'sheetmenu-copy-link':async()=>{const s=h.sheet(),url=location.origin+buildPath({page:'sheet',sheetId:s.id});try{await navigator.clipboard.writeText(url);h.toast('Link copied');}catch{prompt('Copy this link',url);}},
  'sheetmenu-print':()=>{closeSheetMenu();(a.print||(()=>window.print()))();},
  duplicate:openDuplicate,
  'sheetmenu-template':openTemplate,
  'sheetmenu-move':openMove,
  'sheetmenu-open-workspace':el=>{hubFolder=null;orig.openWorkspace(el);},
  'sheetmenu-open-folder':el=>{const f=st().folders.find(x=>x.id===el.dataset.id);if(!f)return h.toast('That folder no longer exists.');orig.openWorkspace({dataset:{id:f.workspaceId}});hubFolder=f.id;h.render();},
  'sheetmenu-clear-folder':()=>{hubFolder=null;h.render();},
  'sheetmenu-numfmt':el=>applyNumberFormat(el.dataset.format),
  'hub-scope':el=>{hubFolder=null;return orig.hubScope(el);},
  'open-workspace':el=>{hubFolder=null;return orig.openWorkspace(el);},
  page:el=>{hubFolder=null;return orig.page(el);}
 });
}
