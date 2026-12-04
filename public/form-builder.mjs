// v0.16 Q: the Forms page and the form builder (moved out of app.js).
//
// app.js imports formsPage() for page==='forms' and calls initFormBuilder(ctx) once; this module registers
// the form actions (new-form, edit-form, delete-form, duplicate-form, toggle-form-closed, form-share).
// The builder has three tabs: Questions (order by drag or ↑/↓, sections, branding, conditions),
// Settings (Part P's options, from lib/form-settings.mjs) and Share (link, QR code, who can respond,
// Close form). A live preview shows the form as respondents see it. Saving writes one form object:
// items (questions + sections, in order) with columnIds kept in the same order for older code.
import {FORM_SETTINGS_DEFAULTS,FILTER_OPS,FORM_LIMITS,formSettings,validateFormSettings,parseDefault,eligibleColumns} from '/lib/form-settings.mjs';// Part P owns what each setting does
import {formItems,questionIds,moveItem,defaultQuestionIds,conditionProblems,responseCount,duplicateForm,brandHTML,brandFile,BRAND_MIME,askable,primaryColumn,sectionHTML} from '/lib/form-layout.mjs';
import {qrSVG} from '/lib/qr.mjs';
import {fileUrl} from '/lib/files-state.mjs';
import {uploadFile} from '/files.mjs';
import {accessRole} from '/access-ui.mjs';import {isReadOnlyRole} from '/access-helpers.mjs';// FRM-08: viewers only see Open page and Copy link
const canEditForms=s=>!!s&&!isReadOnlyRole(accessRole(s));

let ctx={getState:()=>null,workspaceId:()=>null,sheetId:()=>null,modal:()=>{},mutate:async()=>false,toast:m=>console.info(m),esc:s=>String(s??''),icon:()=>'',uid:()=>crypto.randomUUID(),dialog:null,actions:null,pageHeader:null,trashDays:()=>30};
const esc=v=>ctx.esc(v),ic=(n,s=16)=>ctx.icon(n,s);
let cssLoaded=false;
const loadCSS=()=>{if(cssLoaded||typeof document==='undefined'||document.querySelector('link[href^="/form-builder.css"]'))return;cssLoaded=true;const l=document.createElement('link');l.rel='stylesheet';l.href='/form-builder.css?v=0.16';document.head.appendChild(l);};

// Settings come from Part P's lib/form-settings.mjs: defaults, which columns each setting may use, validation.
const SETTINGS_DEFAULTS=FORM_SETTINGS_DEFAULTS;
const eligible=role=>eligibleColumns(B.sheet,role);
const defaultText=v=>Array.isArray(v)?v.join(', '):v===true?'true':v===false?'false':v&&typeof v==='object'?String(v.label||v.name||v.address||''):String(v??'');

const TYPE_LABEL={text:'Text',longText:'Long text',number:'Number',currency:'Currency',percent:'Percent',date:'Date',datetime:'Date & time',checkbox:'Checkbox',select:'Dropdown',multiselect:'Multi-select',symbol:'Symbol',contact:'Contact',image:'Files',files:'Files',duration:'Duration',tags:'Tags'};
const typeLabel=c=>TYPE_LABEL[c?.type]||String(c?.type||'Text').replace(/^./,x=>x.toUpperCase());
const OPS=[['equals','is'],['not','is not'],['filled','is answered'],['empty','is empty']];
const DRAG_SVG='<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
const X_SVG='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const FORM_SVG='<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>';

export function initFormBuilder(c){
 ctx={...ctx,...c};
 Object.assign(ctx.actions,{
  'new-form':newForm,
  'edit-form':el=>{const s=sheetById(el.dataset.sheet),f=s?.forms?.find(x=>x.id===el.dataset.id);if(!f)return ctx.toast('That form no longer exists.');if(!canEditForms(s))return ctx.toast(`Only editors of “${s.name}” can change this form.`);formBuilder(s,f,{tab:el.dataset.tab});},
  'form-share':el=>{const s=sheetById(el.dataset.sheet),f=s?.forms?.find(x=>x.id===el.dataset.id);if(f)formBuilder(s,f,{tab:'share'});},
  'delete-form':confirmDelete,
  'duplicate-form':duplicate,
  'toggle-form-closed':toggleClosed,
  'open-form':fillHere,// FRM-07: the real form page, in a dialog
 });
 if(typeof window!=='undefined')window.addEventListener('message',e=>{if(e.origin===location.origin&&e.data?.type==='sheets-form-done'&&ctx.dialog.classList.contains('fb-fill-dialog')){const s=sheetById(ctx.dialog.dataset.fillSheet);ctx.toast(`Response added to ${s?.name||'the sheet'}.`);}});
 const d=ctx.dialog;
 d.addEventListener('input',onInput);d.addEventListener('change',onChange);d.addEventListener('click',onClick);
 d.addEventListener('keydown',onKey);d.addEventListener('pointerdown',onPointerDown);
 d.addEventListener('click',e=>{if(B&&e.target.closest('[data-action="close"]')&&dirty()&&!confirm('Discard your changes to this form?')){e.stopImmediatePropagation();e.preventDefault();}},true);
 d.addEventListener('cancel',e=>{if(B&&dirty()&&!confirm('Discard your changes to this form?'))e.preventDefault();});
 d.addEventListener('close',()=>{if(!d.open){B=null;d.classList.remove('form-builder-dialog');}});
 document.addEventListener('click',e=>{for(const m of document.querySelectorAll('details.fb-menu[open]'))if(!m.contains(e.target)||e.target.closest('.fb-menu-pop button'))m.open=false;});
}
const state=()=>ctx.getState();
const sheetById=id=>state()?.sheets.find(s=>s.id===id)||null;
const wsSheets=()=>(state()?.sheets||[]).filter(s=>s.workspaceId===ctx.workspaceId());

// ---- Forms page -------------------------------------------------------------------------------------
export function formsPage(){
 loadCSS();
 const can=wsSheets().some(canEditForms);
 const head=ctx.pageHeader?ctx.pageHeader('LESS CHASING. MORE DOING.','Forms','Collect structured information directly into your sheets.',can?`<button type="button" class="primary" data-action="new-form">+ Create form</button>`:''):'';
 const cards=wsSheets().flatMap(s=>(s.forms||[]).map(f=>formCard(s,f)));
 if(!cards.length)return head+`<div class="page-body"><section class="fb-empty">${FORM_SVG}<h2>Turn requests into rows</h2><p>Build an intake form from a sheet’s columns — punch items, RFIs, daily logs. Crews can fill it in on a phone without an account.</p>${can?'<button type="button" class="primary" data-action="new-form">+ Create form</button>':'<p class="fb-card-note">Sheet editors can create forms here.</p>'}</section></div>`;
 return head+`<div class="page-body sheet-cards fb-cards">${cards.join('')}</div>`;
}
function formCard(s,f){
 const ids=`data-sheet="${esc(s.id)}" data-id="${esc(f.id)}"`,n=questionIds(formItems(f,s)).length,resp=responseCount(s,f.id);
 const status=f.closed?'<span class="fb-chip is-closed">Closed</span>':f.public?'<span class="fb-chip">Anyone with the link</span>':'<span class="fb-chip">Signed-in people</span>';
 return `<article class="panel fb-card${f.closed?' is-closed':''}"><div class="fb-card-top"><span class="eyebrow">${esc(s.name)}</span>${status}</div>
 <h2>${esc(f.name)}</h2><p>${esc(f.description||'Adds a new row to this sheet for each response.')}</p>
 <div class="fb-card-meta">${n} question${n===1?'':'s'} · ${resp.toLocaleString()} response${resp===1?'':'s'}${f.allowFiles?' · files':''}${f.mode==='update'?' · updates rows':''}</div>
 ${canEditForms(s)?'':`<div class="fb-card-actions"><button type="button" class="primary" data-action="open-form-page" data-id="${esc(f.id)}">Open page</button><button type="button" class="secondary" data-action="copy-form-link" data-id="${esc(f.id)}">${ic('link',14)} Copy link</button></div><p class="fb-card-note">Only editors of “${esc(s.name)}” can change this form.</p></article>`}${!canEditForms(s)?'':`<div class="fb-card-actions"><button type="button" class="primary" data-action="edit-form" ${ids}>Edit</button><button type="button" class="secondary" data-action="open-form-page" data-id="${esc(f.id)}">Open page</button><button type="button" class="secondary" data-action="copy-form-link" data-id="${esc(f.id)}">${ic('link',14)} Copy link</button>
 <details class="fb-menu"><summary aria-label="More actions for ${esc(f.name)}">${ic('more',16)}</summary><div class="fb-menu-pop" role="menu">
  <button type="button" role="menuitem" data-action="form-share" ${ids}>Share &amp; QR code</button>
  <button type="button" role="menuitem" data-action="open-form" ${ids}>Fill in here</button>
  <button type="button" role="menuitem" data-action="duplicate-form" ${ids}>Duplicate</button>
  <button type="button" role="menuitem" data-action="toggle-form-closed" ${ids}>${f.closed?'Reopen form':'Close form'}</button>
  <hr><button type="button" role="menuitem" class="fb-danger-item" data-action="delete-form" ${ids}>Delete…</button></div></details></div></article>`}`;
}

// ---- Card actions ----------------------------------------------------------------------------------
function newForm(){
 const ss=wsSheets().filter(canEditForms);if(!ss.length)return ctx.toast(wsSheets().length?'Only sheet editors can create forms.':'Create a sheet first.');
 if(ss.length===1)return formBuilder(ss[0]);
 const cur=ss.some(s=>s.id===ctx.sheetId())?ctx.sheetId():ss[0].id;
 ctx.modal('Choose a destination sheet',`<p class="hint">Each response adds a row to this sheet.</p><label class="field">Sheet<select name="sheet">${ss.map(s=>`<option value="${esc(s.id)}" ${s.id===cur?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`,f=>{setTimeout(()=>formBuilder(sheetById(f.sheet)),0);},'Continue');
 ctx.dialog.classList.remove('form-builder-dialog');
}
// FRM-07: "Fill in here" shows the form page itself (required marks, help, conditions, photos), not a second renderer.
function fillHere(el){
 const s=sheetById(el.dataset.sheet),f=s?.forms?.find(x=>x.id===el.dataset.id);if(!f)return ctx.toast('That form no longer exists.');
 ctx.modal(f.name,`<iframe class="fb-fill-frame" src="/f/${encodeURIComponent(f.id)}?embed=1" title="${esc(f.name)}"></iframe>`,()=>true,'Done');
 const d=ctx.dialog;d.classList.add('wide-dialog','fb-fill-dialog');d.dataset.fillSheet=s.id;
 d.querySelector('.modal-foot button[data-action="close"]:not([aria-label])')?.remove();
 d.addEventListener('close',()=>{d.classList.remove('fb-fill-dialog');delete d.dataset.fillSheet;},{once:true});
}
function find(el){const s=sheetById(el.dataset.sheet),f=s?.forms?.find(x=>x.id===el.dataset.id);if(!f)throw Error('That form no longer exists.');return {s,f};}
function confirmDelete(el){
 const {s,f}=find(el),resp=responseCount(s,f.id),days=ctx.trashDays();
 ctx.modal(`Delete “${f.name}”?`,`<div class="fb-confirm"><p>The ${f.public?'public ':''}link <b>/f/${esc(f.id.slice(0,8))}…</b> will stop working for anyone who has it, including printed QR codes and links sent to crews.</p>
 <p>${resp?`The <b>${resp.toLocaleString()} response${resp===1?'':'s'}</b> already submitted stay`:'Rows already submitted stay'} in <b>${esc(s.name)}</b>.</p>
 <p>You can restore it from Trash for ${days} days, with the same link.</p>
 ${f.closed?'':`<p class="fb-confirm-alt">Only want to stop new responses? <button type="button" class="fb-link" data-action="toggle-form-closed" data-sheet="${esc(s.id)}" data-id="${esc(f.id)}" data-then="close-dialog">Close the form instead</button></p>`}</div>`,async()=>{
  const ok=await ctx.mutate('Deleted form '+f.name,n=>{const sh=n.sheets.find(x=>x.id===s.id);sh.forms=(sh.forms||[]).filter(x=>x.id!==f.id);});
  if(ok)ctx.toast(`Moved “${f.name}” to Trash. Restore it there to bring the link back.`);
  return ok;
 },'Delete form');
 ctx.dialog.classList.remove('form-builder-dialog');
 ctx.dialog.querySelector('.modal-foot button[type="submit"]')?.classList.add('fb-danger');
}
async function duplicate(el){
 const {s,f}=find(el),copy=duplicateForm(f,{makeId:ctx.uid,names:(s.forms||[]).map(x=>x.name)});
 const ok=await ctx.mutate('Duplicated form '+f.name,n=>{const sh=n.sheets.find(x=>x.id===s.id);const i=sh.forms.findIndex(x=>x.id===f.id);sh.forms.splice(i<0?sh.forms.length:i+1,0,copy);});
 if(ok)ctx.toast(`Duplicated as “${copy.name}”. It has its own link.`);
}
async function toggleClosed(el){
 const {s,f}=find(el),closed=!f.closed;
 if(el.dataset.then==='close-dialog'&&ctx.dialog.open)ctx.dialog.close();
 const ok=await ctx.mutate((closed?'Closed form ':'Reopened form ')+f.name,n=>{const x=n.sheets.find(y=>y.id===s.id)?.forms?.find(y=>y.id===f.id);if(x)x.closed=closed;});
 if(ok)ctx.toast(closed?`“${f.name}” is closed. Its link stays, and says it isn’t accepting responses.`:`“${f.name}” is accepting responses again.`);
}

// ---- Builder ---------------------------------------------------------------------------------------
let B=null;// {sheet, draft, saved (JSON at open), isNew, tab, conds:Set, view:'edit'|'preview', device, url}
const dirty=()=>!!B&&JSON.stringify(B.draft)!==B.savedJSON;
const cols=()=>{const ok=new Set(eligible('question').map(c=>c.id));return B.sheet.columns.filter(c=>askable(c)&&ok.has(c.id));};
const col=id=>B.sheet.columns.find(c=>c.id===id);

export function formBuilder(s,existing=null,{tab='questions'}={}){
 if(!s)return;loadCSS();
 const p=primaryColumn(s),base={...SETTINGS_DEFAULTS};
 const draft=existing?structuredClone(existing):{id:ctx.uid(),name:'',description:'',columnIds:defaultQuestionIds(s),requiredIds:p?[p.id]:[],conditions:{},help:{},allowFiles:false,requireFiles:false,filesLabel:'Attach files',askName:true,successMessage:base.successMessage||'Thanks — your response was recorded.',public:false,closed:false};
 for(const [k,v] of Object.entries(base))if(draft[k]===undefined)draft[k]=structuredClone(v);
 draft.items=formItems(draft,s);draft.columnIds=questionIds(draft.items);draft.requiredIds=[...(draft.requiredIds||[])];draft.conditions={...(draft.conditions||{})};draft.help={...(draft.help||{})};draft.brand={...(draft.brand||{})};
 draft.defaults=Object.fromEntries(Object.entries(draft.defaults||{}).map(([k,v])=>[k,defaultText(v)]));draft.rowFilter=Array.isArray(draft.rowFilter)?draft.rowFilter.map(f=>({...f})):[];draft.lookupColumnIds=[...(draft.lookupColumnIds||[])];draft.notify={to:[...(draft.notify?.to||[])],includeAnswers:draft.notify?.includeAnswers!==false};
 B={sheet:s,draft,savedJSON:'',isNew:!existing,tab:['questions','settings','share'].includes(tab)?tab:'questions',conds:new Set(Object.keys(draft.conditions)),view:'edit',device:'desktop',url:location.origin+'/f/'+draft.id,busy:{}};
 B.savedJSON=JSON.stringify(draft);
 ctx.modal(existing?'Edit form':'New form','<div class="fb" id="fb-root"></div>',save,existing?'Save form':'Create form');
 ctx.dialog.classList.add('wide-dialog','form-builder-dialog');
 paint();resolveUrl();
 if(!existing)setTimeout(()=>ctx.dialog.querySelector('[data-fb="name"]')?.focus(),30);
}
async function resolveUrl(){const id=B.draft.id;let base=location.origin;try{const x=await (await fetch('/api/server-info')).json();if(x.shared&&x.urls?.length&&/^(localhost|127\.)/.test(location.hostname))base=x.urls[0];}catch{}if(B&&B.draft.id===id){B.url=base+'/f/'+id;if(B.tab==='share')paintEditor();}}

function paint(){const root=ctx.dialog.querySelector('#fb-root');if(!root||!B)return;
 const tabs=[['questions','Questions'],['settings','Settings'],['share','Share']];
 root.innerHTML=`<div class="fb-bar"><div class="fb-tabs" role="tablist" aria-label="Form builder">${tabs.map(([k,l])=>`<button type="button" role="tab" id="fb-tab-${k}" aria-controls="fb-panel" aria-selected="${B.tab===k&&B.view==='edit'}" tabindex="${B.tab===k?0:-1}" data-fb-tab="${k}">${l}</button>`).join('')}</div>
 <button type="button" class="fb-preview-toggle" data-fb-act="toggle-preview" aria-pressed="${B.view==='preview'}">${B.view==='preview'?'Back to editing':'Preview'}</button></div>
 <div class="fb-main${B.view==='preview'?' show-preview':''}"><div class="fb-editor" id="fb-panel" role="tabpanel" aria-labelledby="fb-tab-${B.tab}"></div><aside class="fb-preview" aria-label="Preview of the form"></aside></div><p class="fb-sr" aria-live="polite" id="fb-live"></p>`;
 paintEditor();paintPreview();}
function paintEditor(){const el=ctx.dialog.querySelector('.fb-editor');if(!el||!B)return;const top=el.scrollTop;el.innerHTML=B.tab==='settings'?settingsTab():B.tab==='share'?shareTab():questionsTab();el.scrollTop=top;}
function paintPreview(){const el=ctx.dialog.querySelector('.fb-preview');if(el&&B)el.innerHTML=previewHTML();}
const announce=t=>{const el=ctx.dialog.querySelector('#fb-live');if(el)el.textContent=t;};
const refresh=()=>{paintEditor();paintPreview();};

// ---- Questions tab
function questionsTab(){
 const d=B.draft,items=d.items,order=questionIds(items),used=new Set(order),unused=cols().filter(c=>!used.has(c.id));
 const brand=['logo','cover'].map(kind=>{const b=brandFile(d,kind),label=kind==='logo'?'Logo':'Cover image';
  return `<div class="fb-brand-slot${b?' has-image':''}">${b?`<img src="${esc(fileUrl(b.fileId))}" alt="${label}">`:`<span class="fb-brand-empty">${kind==='logo'?'Logo':'Cover'}</span>`}<div><b>${label}</b><small>${kind==='logo'?'Shown above the title. PNG with a transparent background works best.':'A wide photo across the top of the form.'}</small>
  <span class="fb-brand-actions">${B.busy[kind]?'<span class="fb-muted">Uploading…</span>':`<button type="button" class="secondary" data-fb-act="pick-brand" data-kind="${kind}">${b?'Replace':'Upload'}</button>${b?`<button type="button" class="fb-link" data-fb-act="remove-brand" data-kind="${kind}">Remove</button>`:''}`}</span></div>
  <input type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" data-fb-file="${kind}" aria-label="Choose a ${label.toLowerCase()}"></div>`;}).join('');
 const list=items.map((it,i)=>it.type==='section'?sectionCard(it,i,items.length):questionCard(it,i,items.length,order)).join('');
 return `<section class="fb-block"><label class="fb-field">Form name<input data-fb="name" value="${esc(d.name)}" maxlength="120" placeholder="e.g. Report a punch item" required></label>
 <label class="fb-field"><span>Description <span class="fb-opt">optional</span></span><textarea data-fb="description" rows="2" maxlength="1000" placeholder="Who fills this in, and when">${esc(d.description||'')}</textarea></label>
 <div class="fb-brand">${brand}</div><p class="fb-note">Colours stay black and white so every form matches the app.</p></section>
 <section class="fb-block"><div class="fb-block-head"><h3>Questions <span class="fb-count">${order.length}</span></h3><span class="fb-muted">Drag ${DRAG_SVG} to reorder, or focus it and press ↑ ↓</span></div>
 ${items.length?`<ol class="fb-items">${list}</ol>`:'<p class="fb-empty-list">No questions yet. Add one below.</p>'}
 <div class="fb-add">${unused.length?`<select data-fb-add aria-label="Add a question"><option value="">+ Add a question…</option>${unused.map(c=>`<option value="${esc(c.id)}">${esc(c.name)} · ${esc(typeLabel(c))}</option>`).join('')}</select>`:'<span class="fb-muted">Every column is on the form.</span>'}
 <button type="button" class="secondary" data-fb-act="add-section">+ Add section</button>${unused.length>1?`<button type="button" class="fb-link" data-fb-act="add-all">Add all ${unused.length}</button>`:''}</div>
 <p class="fb-note">Sections split a long form: on a phone each section is its own page.</p></section>`;
}
const handle=(i,n,name)=>`<button type="button" class="fb-handle" data-fb-handle="${i}" aria-label="Reorder ${esc(name)}, position ${i+1} of ${n}. Press up or down arrow to move." title="Drag to reorder">${DRAG_SVG}</button>`;
function questionCard(it,i,n,order){
 const c=col(it.columnId),d=B.draft;if(!c)return '';
 const req=d.requiredIds.includes(c.id),k=d.conditions[c.id],earlier=order.slice(0,order.indexOf(c.id)),primary=primaryColumn(B.sheet)?.id===c.id;
 const late=k?.columnId&&!earlier.includes(k.columnId);
 const cond=k||B.conds.has(c.id)?`<div class="fb-cond"><span>Show only when</span><select data-fb-cond="${esc(c.id)}" data-part="columnId" aria-label="Question this depends on"><option value="">Choose a question…</option>${order.filter(id=>id!==c.id).map(id=>`<option value="${esc(id)}" ${k?.columnId===id?'selected':''} ${earlier.includes(id)?'':'disabled'}>${esc(col(id)?.name||'')}</option>`).join('')}</select>
  <select data-fb-cond="${esc(c.id)}" data-part="op" aria-label="Condition">${OPS.map(([v,l])=>`<option value="${v}" ${(k?.op||'equals')===v?'selected':''}>${l}</option>`).join('')}</select>${['filled','empty'].includes(k?.op)?'':condValue(c.id,k)}
  <button type="button" class="fb-icon" data-fb-act="remove-cond" data-col="${esc(c.id)}" aria-label="Remove condition">${X_SVG}</button>${late?`<p class="fb-warn">“${esc(col(k.columnId)?.name||'')}” is asked after this question. Move this question below it.</p>`:''}</div>`
  :earlier.length?`<button type="button" class="fb-link fb-add-cond" data-fb-act="add-cond" data-col="${esc(c.id)}">+ Add condition</button>`:'';
 return `<li class="fb-item fb-q${late?' has-warning':''}" data-index="${i}">${handle(i,n,c.name)}<div class="fb-item-body"><div class="fb-q-top"><b>${esc(c.name)}</b><span class="fb-type">${esc(typeLabel(c))}</span>${primary?'<span class="fb-type">Primary</span>':''}${k?.columnId?'<span class="fb-type">Conditional</span>':''}
 <label class="fb-req"><input type="checkbox" data-fb-req="${esc(c.id)}" ${req?'checked':''}> Required</label><button type="button" class="fb-icon" data-fb-act="remove" data-index="${i}" aria-label="Remove ${esc(c.name)} from the form">${X_SVG}</button></div>
 <input class="fb-help" data-fb-help="${esc(c.id)}" value="${esc(d.help[c.id]||'')}" maxlength="300" placeholder="Help text (optional)" aria-label="Help text for ${esc(c.name)}">${cond}</div></li>`;
}
function condValue(id,k){
 const src=col(k?.columnId),value=k?.value||'',opts=!src?null:src.type==='checkbox'?['Yes','No']:['select','multiselect','symbol','tags'].includes(src.type)&&src.options?.length?src.options.map(String):null;
 if(!opts)return `<input data-fb-cond="${esc(id)}" data-part="value" value="${esc(value)}" placeholder="value" aria-label="Condition value">`;
 const norm=src.type==='checkbox'?(/^(yes|true|checked|1)$/i.test(value)?'Yes':/^(no|false|unchecked|0)$/i.test(value)?'No':value):value,list=norm&&!opts.includes(norm)?[norm,...opts]:opts;
 return `<select data-fb-cond="${esc(id)}" data-part="value" aria-label="Condition value">${list.map(o=>`<option ${o===norm?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
}
function sectionCard(it,i,n){
 return `<li class="fb-item fb-sec" data-index="${i}">${handle(i,n,it.title||'Section')}<div class="fb-item-body"><div class="fb-q-top"><span class="fb-type">Section</span><button type="button" class="fb-icon" data-fb-act="remove" data-index="${i}" aria-label="Remove section ${esc(it.title||'')}">${X_SVG}</button></div>
 <input class="fb-sec-title" data-fb-sec="${i}" data-part="title" value="${esc(it.title)}" maxlength="200" placeholder="Section title" aria-label="Section title">
 <input class="fb-help" data-fb-sec="${i}" data-part="description" value="${esc(it.description)}" maxlength="1000" placeholder="Description (optional)" aria-label="Section description"></div></li>`;
}

// ---- Settings tab (Part P owns what each option does; this is only the UI)
const opt=(v,l,sel)=>`<option value="${esc(v)}" ${sel?'selected':''}>${esc(l)}</option>`;
const colSelect=(attr,value,list,none,label)=>`<select ${attr} aria-label="${esc(label)}">${opt('',none,!value)}${list.map(c=>opt(c.id,c.name,c.id===value)).join('')}</select>`;
const check=(key,on,label,hint='')=>`<label class="fb-check"><input type="checkbox" data-fb="${key}" ${on?'checked':''}><span>${label}${hint?`<small>${hint}</small>`:''}</span></label>`;
function settingsTab(){
 const d=B.draft,people=state()?.people||[],personName=v=>people.find(p=>p.id===v)?.name||v;
 const update=d.mode==='update',defCols=eligible('default'),defaults=Object.entries(d.defaults||{}),filters=d.rowFilter||[],filterCols=eligible('filter');
 const filterRow=(f,i)=>`<div class="fb-cond fb-filter">${colSelect(`data-fb-filter="${i}" data-part="columnId"`,f.columnId||'',filterCols,'Choose a column…','Filter column')}<select data-fb-filter="${i}" data-part="op" aria-label="Filter condition">${FILTER_OPS.map(([v,l])=>opt(v,l,(f.op||'equals')===v)).join('')}</select>${['filled','empty'].includes(f.op)?'':`<input data-fb-filter="${i}" data-part="value" value="${esc(f.value||'')}" placeholder="value" aria-label="Filter value">`}<button type="button" class="fb-icon" data-fb-act="remove-filter" data-index="${i}" aria-label="Remove condition">${X_SVG}</button></div>`;
 return `<section class="fb-block"><h3>What a response does</h3><div class="fb-modes" role="radiogroup" aria-label="What a response does">
  <label class="fb-mode"><input type="radio" name="fb-mode" data-fb="mode" value="create" ${update?'':'checked'}><span><b>Add a new row</b><small>Requests, punch items, sign-ups.</small></span></label>
  <label class="fb-mode"><input type="radio" name="fb-mode" data-fb="mode" value="update" ${update?'checked':''}><span><b>Update an existing row</b><small>Daily progress: pick a line item, change only what’s answered.</small></span></label></div>
  ${update?`<div class="fb-sub"><div class="fb-grid2"><label class="fb-field">Also search rows by<span class="fb-pair">${Array.from({length:FORM_LIMITS.lookups},(_,k)=>colSelect(`data-fb-lookup="${k}"`,(d.lookupColumnIds||[])[k]||'',eligible('lookup').filter(c=>c.id!==B.sheet.columns[0]?.id),'—',`Lookup column ${k+1}`)).join('')}</span></label>
  <label class="fb-field">Progress log column ${colSelect('data-fb="appendColumnId"',d.appendColumnId||'',eligible('append'),'None','Progress log column')}<small class="fb-muted">Each response adds a dated line here instead of replacing it.</small></label></div>
  <label class="fb-field">Only offer rows where</label>${filters.map(filterRow).join('')||'<p class="fb-note">Every row is offered.</p>'}${filters.length<FORM_LIMITS.filters?'<button type="button" class="fb-link" data-fb-act="add-filter">+ Add a condition</button>':''}</div>`:''}
 </section>
 <section class="fb-block"><h3>Hidden values</h3><p class="fb-note">Filled in on every new row, never shown on the form — for example Status = Open.${update?' Not used when updating rows.':''}</p>
  ${defaults.map(([id,v])=>`<div class="fb-default">${colSelect(`data-fb-default-col="${esc(id)}"`,id,defCols.filter(c=>c.id===id||!(c.id in d.defaults)),'Choose a column…','Column')}${defaultInput(id,v)}<button type="button" class="fb-icon" data-fb-act="remove-default" data-col="${esc(id)}" aria-label="Remove hidden value">${X_SVG}</button></div>`).join('')}
  ${defCols.some(c=>!(c.id in d.defaults))?`<select data-fb-add-default aria-label="Add a hidden value"><option value="">+ Add a hidden value…</option>${defCols.filter(c=>!(c.id in d.defaults)).map(c=>opt(c.id,c.name,false)).join('')}</select>`:''}</section>
 <section class="fb-block"><h3>People</h3>${check('askName',d.askName!==false,'Ask for the person’s name','Signed-in people get their name filled in.')}
  <label class="fb-field">Put the name in ${colSelect('data-fb="nameColumnId"',d.nameColumnId||'',eligible('name'),'A comment on the row only','Name column')}</label></section>
 <section class="fb-block"><h3>Files &amp; photos</h3>${check('allowFiles',d.allowFiles||!!d.filesColumnId,'Allow file and photo uploads','Phones get a large Take photo button.')}
  ${d.allowFiles||d.filesColumnId?`<div class="fb-sub">${check('requireFiles',d.requireFiles,'Require at least one file')}${check('shrinkPhotos',d.shrinkPhotos!==false,'Shrink large photos before sending','Faster on a weak signal.')}
  <div class="fb-grid2"><label class="fb-field">Upload label<input data-fb="filesLabel" value="${esc(d.filesLabel||'Attach files')}" maxlength="80"></label><label class="fb-field">Save files in ${colSelect('data-fb="filesColumnId"',d.filesColumnId||'',eligible('files'),'Row attachments only','Files column')}</label>
  <label class="fb-field">Most files per response<input type="number" min="1" max="${FORM_LIMITS.maxFiles}" data-fb="maxFiles" value="${esc(d.maxFiles??10)}"></label><label class="fb-field">Largest file (MB)<input type="number" min="1" data-fb="maxFileMB" value="${esc(d.maxFileMB??200)}"></label>${d.shrinkPhotos!==false?`<label class="fb-field">Shrink photos to (px, longest side)<input type="number" min="${FORM_LIMITS.minPhotoPx}" max="${FORM_LIMITS.maxPhotoPx}" step="160" data-fb="photoMaxPx" value="${esc(d.photoMaxPx??2560)}"></label>`:''}</div></div>`:''}</section>
 <section class="fb-block"><h3>Email on each response</h3><div class="fb-chips">${(d.notify?.to||[]).map(v=>`<span class="fb-chip">${esc(personName(v))}<button type="button" data-fb-act="remove-notify" data-value="${esc(v)}" aria-label="Stop emailing ${esc(personName(v))}">${X_SVG}</button></span>`).join('')||'<span class="fb-muted">Nobody yet.</span>'}</div>
  <div class="fb-row"><input list="fb-people" data-fb-notify-input placeholder="Name or email address" aria-label="Add someone to email"><datalist id="fb-people">${people.map(p=>`<option value="${esc(p.name)}">${esc(p.email||'')}</option>`).join('')}</datalist><button type="button" class="secondary" data-fb-act="add-notify">Add</button></div>
  ${check('notify.includeAnswers',d.notify?.includeAnswers!==false,'Include the answers in the email')}<p class="fb-note">People can turn these emails off in their notification settings.</p></section>
 <section class="fb-block"><h3>After submitting</h3><label class="fb-field">Message<input data-fb="successMessage" value="${esc(d.successMessage||'')}" maxlength="300"></label>${check('addToTop',!!d.addToTop,'Add new rows at the top of the sheet')}</section>
 <section class="fb-block"><h3>Who can respond</h3>${accessChoice()}</section>`;
}
function defaultInput(id,v){
 const c=col(id),attr=`data-fb-default="${esc(id)}" aria-label="Value for ${esc(c?.name||'')}"`;
 if(!c)return `<input ${attr} value="${esc(v)}">`;
 if(['select','symbol'].includes(c.type)&&c.options?.length)return `<select ${attr}>${opt('','Choose…',!v)}${c.options.map(o=>opt(o,o,String(o)===String(v))).join('')}</select>`;
 if(c.type==='checkbox')return `<select ${attr}>${opt('true','Checked',v===true||v==='true')}${opt('false','Unchecked',!(v===true||v==='true'))}</select>`;
 if(c.type==='date')return `<input type="date" ${attr} value="${esc(v)}">`;
 return `<input ${attr} value="${esc(Array.isArray(v)?v.join(', '):v)}" placeholder="Value">`;
}
const accessChoice=()=>`<div class="fb-modes" role="radiogroup" aria-label="Who can respond"><label class="fb-mode"><input type="radio" name="fb-public" data-fb="public" value="1" ${B.draft.public?'checked':''}><span><b>Anyone with the link</b><small>No account needed. The link only opens this form, never the sheet.</small></span></label>
 <label class="fb-mode"><input type="radio" name="fb-public" data-fb="public" value="" ${B.draft.public?'':'checked'}><span><b>Signed-in people</b><small>Only people who can open “${esc(B.sheet.name)}”.</small></span></label></div>`;

// ---- Share tab
function shareTab(){
 const d=B.draft,url=B.url;let qr='';try{qr=qrSVG(url,{size:184,label:'QR code for '+(d.name||'this form')});}catch{}
 return `<section class="fb-block"><h3>Responses</h3><label class="fb-switch"><input type="checkbox" role="switch" data-fb="accepting" ${d.closed?'':'checked'}><span><b>${d.closed?'Closed':'Accepting responses'}</b><small>${d.closed?'The link stays and says the form isn’t accepting responses.':'Close the form to pause it without breaking its link.'}</small></span></label>
 <section class="fb-block"><h3>Link</h3><div class="fb-row fb-link-row"><input readonly value="${esc(url)}" aria-label="Form link" data-fb-select><button type="button" class="secondary" data-fb-act="copy-link">${ic('link',14)} Copy</button><button type="button" class="secondary" data-fb-act="open-link" ${B.isNew?'disabled':''}>Open</button></div>
  ${B.isNew?'<p class="fb-note">Create the form to start using this link.</p>':''}</section>
 <section class="fb-block fb-qr-block"><h3>QR code</h3><div class="fb-qr"><div class="fb-qr-code">${qr}</div><div><p class="fb-note">Print it for the site office or a door, or put it in a text. It opens this form on a phone.</p><div class="fb-row"><button type="button" class="secondary" data-fb-act="qr-png">${ic('download',14)} Download PNG</button><button type="button" class="fb-link" data-fb-act="qr-svg">SVG</button></div></div></div></section>
 <section class="fb-block"><h3>Who can respond</h3>${accessChoice()}</section>`;
}

// ---- Live preview (the respondent's view)
function previewHTML(){
 const d=B.draft,src=(f,k)=>fileUrl(brandFile(f,k).fileId),{cover,logo}=brandHTML(d,{src});
 const fields=questionIds(d.items).map(id=>col(id)).filter(Boolean);
 const qHTML=c=>{const req=d.requiredIds.includes(c.id),help=d.help[c.id],cond=d.conditions[c.id]?.columnId;
  return {id:c.id,html:`<div class="pv-q${cond?' is-conditional':''}"><label>${esc(c.name)}${req?' <span aria-hidden="true">*</span>':''}${cond?` <em>shown when ${esc(col(cond)?.name||'')} ${esc((OPS.find(o=>o[0]===(d.conditions[c.id].op||'equals'))||OPS[0])[1])}${['filled','empty'].includes(d.conditions[c.id].op)?'':' '+esc(d.conditions[c.id].value||'…')}</em>`:''}</label>${help?`<p class="pv-help">${esc(help)}</p>`:''}${pvInput(c)}</div>`};};
 const qs=fields.map(qHTML),byId=new Map(qs.map(q=>[q.id,q.html]));
 let body='',pending=null;for(const it of d.items){if(it.type==='section'){pending=it;continue;}const h=byId.get(it.columnId);if(!h)continue;if(pending){body+=sectionHTML(pending);pending=null;}body+=h;}
 if(pending)body+=sectionHTML(pending);
 const closed=d.closed?`<div class="pv-closed"><b>Closed</b> · respondents see “This form isn’t accepting responses right now.”</div>`:'';
 return `<div class="pv-head"><span>Preview</span><div class="pv-device" role="group" aria-label="Preview size">${[['desktop','Desktop'],['phone','Phone']].map(([k,l])=>`<button type="button" data-fb-act="device" data-device="${k}" aria-pressed="${B.device===k}">${l}</button>`).join('')}</div></div>
 <div class="pv-stage${B.device==='phone'?' is-phone':''}">${closed}<div class="pv-card">${cover}<div class="pv-top">${logo}<p class="pv-eyebrow">${esc(B.sheet.name)}</p><h1>${esc(d.name||'Untitled form')}</h1>${d.description?`<p class="pv-desc">${esc(d.description)}</p>`:''}</div>
 ${d.askName!==false?'<div class="pv-q"><label>Your name</label><input type="text" tabindex="-1" aria-hidden="true"></div>':''}${body||'<p class="pv-none">Add a question to see it here.</p>'}
 ${d.allowFiles?`<div class="pv-q"><label>${esc(d.filesLabel||'Attach files')}${d.requireFiles?' *':''}</label><div class="pv-files"><span>Take photo</span><span>Choose files</span></div></div>`:''}
 <div class="pv-submit">Submit</div></div></div>`;
}
function pvInput(c){
 const a='tabindex="-1" aria-hidden="true"';
 if(c.type==='longText')return `<textarea rows="3" ${a}></textarea>`;
 if(c.type==='checkbox')return `<span class="pv-check"><input type="checkbox" ${a}> Yes</span>`;
 if(['select','symbol'].includes(c.type))return `<div class="pv-select" ${a}>Choose…</div>`;
 if(c.type==='multiselect')return `<div class="pv-multi">${(c.options||[]).slice(0,6).map(o=>`<span class="pv-check"><input type="checkbox" ${a}> ${esc(o)}</span>`).join('')}</div>`;
 if(c.type==='date')return `<input type="date" ${a}>`;
 return `<input type="text" ${a}>`;
}

// ---- Events
const markDirtyPreview=()=>paintPreview();
function setPath(key,val){const d=B.draft;if(key==='notify.includeAnswers'){d.notify.includeAnswers=val;return;}d[key]=val;}
function onInput(e){
 if(!B||!e.target.closest('.fb'))return;const t=e.target,d=B.draft;
 if(t.matches('[data-fb]')&&!['checkbox','radio'].includes(t.type)&&t.tagName!=='SELECT'){const k=t.dataset.fb;setPath(k,t.type==='number'?(t.value===''?undefined:Number(t.value)):t.value);return markDirtyPreview();}
 if(t.matches('[data-fb-help]')){const id=t.dataset.fbHelp;if(t.value.trim())d.help[id]=t.value;else delete d.help[id];return markDirtyPreview();}
 if(t.matches('[data-fb-sec]')){const it=d.items[Number(t.dataset.fbSec)];if(it){it[t.dataset.part]=t.value;markDirtyPreview();}return;}
 if(t.matches('[data-fb-cond][data-part="value"]')&&t.tagName==='INPUT'){d.conditions[t.dataset.fbCond]={...d.conditions[t.dataset.fbCond],value:t.value};return markDirtyPreview();}
 if(t.matches('[data-fb-default]')&&t.tagName==='INPUT'){d.defaults[t.dataset.fbDefault]=t.value;return;}
 if(t.matches('[data-fb-filter][data-part="value"]')){const f=d.rowFilter[Number(t.dataset.fbFilter)];if(f)f.value=t.value;return;}
}
function onChange(e){
 if(!B||!e.target.closest('.fb'))return;const t=e.target,d=B.draft;
 if(t.matches('[data-fb-file]')){const file=t.files?.[0];t.value='';if(file)uploadBrand(t.dataset.fbFile,file);return;}
 if(t.matches('[data-fb]')){const k=t.dataset.fb;
  if(k==='accepting')d.closed=!t.checked;
  else if(k==='public')d.public=!!t.value;
  else if(k==='mode')d.mode=t.value==='update'?'update':'create';
  else if(t.type==='checkbox')setPath(k,t.checked);
  else if(t.tagName==='SELECT')setPath(k,t.value||null);
  else return;
  if(k==='requireFiles'&&t.checked)d.allowFiles=true;
  return refresh();}
 if(t.matches('[data-fb-req]')){const id=t.dataset.fbReq;d.requiredIds=t.checked?[...new Set([...d.requiredIds,id])]:d.requiredIds.filter(x=>x!==id);return paintPreview();}
 if(t.matches('[data-fb-add]')){if(!t.value)return;d.items.push({type:'question',columnId:t.value});sync();refresh();announce(`Added ${col(t.value)?.name||'question'}.`);focusLast();return;}
 if(t.matches('[data-fb-cond]')){const id=t.dataset.fbCond,part=t.dataset.part,k={op:'equals',value:'',...d.conditions[id]};k[part]=t.value;if(part==='columnId')k.value='';if(!k.columnId){delete d.conditions[id];}else d.conditions[id]=k;return refresh();}
 if(t.matches('[data-fb-lookup]')){const l=[...(d.lookupColumnIds||[])];l[Number(t.dataset.fbLookup)]=t.value;d.lookupColumnIds=[...new Set(l.filter(Boolean))].slice(0,2);return paintEditor();}
 if(t.matches('[data-fb-filter]')){const f=d.rowFilter[Number(t.dataset.fbFilter)];if(f){f[t.dataset.part]=t.value;if(['empty','filled'].includes(f.op))f.value='';}return paintEditor();}
 if(t.matches('[data-fb-add-default]')){if(t.value){const c=col(t.value);d.defaults[t.value]=c?.type==='checkbox'?'true':'';}return paintEditor();}
 if(t.matches('[data-fb-default-col]')){const from=t.dataset.fbDefaultCol,to=t.value;const v=d.defaults[from];delete d.defaults[from];if(to)d.defaults[to]=col(to)?.type===col(from)?.type?v:(col(to)?.type==='checkbox'?'true':'');return paintEditor();}
 if(t.matches('[data-fb-default]')){d.defaults[t.dataset.fbDefault]=t.value;return;}
}
function sync(){const d=B.draft;d.columnIds=questionIds(d.items);const on=new Set(d.columnIds);d.requiredIds=d.requiredIds.filter(id=>on.has(id));for(const id of Object.keys(d.conditions))if(!on.has(id))delete d.conditions[id];}
function focusLast(){setTimeout(()=>{const h=[...ctx.dialog.querySelectorAll('[data-fb-handle]')].pop();h?.scrollIntoView({block:'nearest'});ctx.dialog.querySelector('[data-fb-add]')?.focus();},0);}
async function onClick(e){
 if(!B)return;const t=e.target.closest('[data-fb-tab],[data-fb-act],[data-fb-select]');if(!t||!t.closest('.fb'))return;const d=B.draft;
 if(t.dataset.fbTab){B.tab=t.dataset.fbTab;B.view='edit';paint();ctx.dialog.querySelector(`[data-fb-tab="${B.tab}"]`)?.focus();return;}
 if(t.matches('[data-fb-select]'))return t.select();
 const a=t.dataset.fbAct;
 if(a==='toggle-preview'){B.view=B.view==='preview'?'edit':'preview';return paint();}
 if(a==='device'){B.device=t.dataset.device;return paintPreview();}
 if(a==='remove'){const i=Number(t.dataset.index),it=d.items[i];d.items.splice(i,1);sync();refresh();announce(`Removed ${it?.type==='section'?'section':col(it?.columnId)?.name||'question'}.`);return;}
 if(a==='add-section'){d.items.push({type:'section',id:'sec-'+ctx.uid().slice(0,8),title:'',description:''});sync();refresh();setTimeout(()=>{const x=[...ctx.dialog.querySelectorAll('.fb-sec-title')].pop();x?.focus();x?.scrollIntoView({block:'nearest'});},0);return;}
 if(a==='add-all'){const used=new Set(questionIds(d.items));for(const c of cols())if(!used.has(c.id))d.items.push({type:'question',columnId:c.id});sync();return refresh();}
 if(a==='add-cond'){B.conds.add(t.dataset.col);paintEditor();ctx.dialog.querySelector(`[data-fb-cond="${CSS.escape(t.dataset.col)}"]`)?.focus();return;}
 if(a==='remove-cond'){B.conds.delete(t.dataset.col);delete d.conditions[t.dataset.col];return refresh();}
 if(a==='pick-brand')return ctx.dialog.querySelector(`[data-fb-file="${t.dataset.kind}"]`)?.click();
 if(a==='remove-brand'){d.brand={...d.brand,[t.dataset.kind]:null};return refresh();}
 if(a==='remove-default'){delete d.defaults[t.dataset.col];return paintEditor();}
 if(a==='add-filter'){d.rowFilter.push({columnId:'',op:'equals',value:''});return paintEditor();}
 if(a==='remove-filter'){d.rowFilter.splice(Number(t.dataset.index),1);return paintEditor();}
 if(a==='add-notify')return addNotify();
 if(a==='remove-notify'){d.notify.to=d.notify.to.filter(v=>v!==t.dataset.value);return paintEditor();}
 if(a==='copy-link'){try{await navigator.clipboard.writeText(B.url);ctx.toast('Link copied: '+B.url);}catch{prompt('Copy this link',B.url);}return;}
 if(a==='open-link'){const w=window.open(B.url,'_blank','noopener');if(!w)location.href=B.url;return;}
 if(a==='qr-svg')return download(new Blob([qrSVG(B.url,{size:512})],{type:'image/svg+xml'}),fileBase()+'-qr.svg');
 if(a==='qr-png')return qrPNG();
}
function addNotify(){
 const input=ctx.dialog.querySelector('[data-fb-notify-input]'),v=(input?.value||'').trim();if(!v)return input?.focus();
 const p=(state()?.people||[]).find(x=>x.name.toLowerCase()===v.toLowerCase()||(x.email||'').toLowerCase()===v.toLowerCase());
 const val=p?p.id:/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)?v:null;
 if(!val)return ctx.toast('Choose a person from the list or enter an email address.');
 if(!B.draft.notify.to.includes(val))B.draft.notify.to.push(val);paintEditor();ctx.dialog.querySelector('[data-fb-notify-input]')?.focus();
}
function onKey(e){
 if(!B||!e.target.closest?.('.fb'))return;const t=e.target;
 if(e.key==='Enter'&&t.matches('[data-fb-notify-input]')){e.preventDefault();return addNotify();}
 if(e.key==='Enter'&&t.tagName==='INPUT'&&!['checkbox','radio','button','submit'].includes(t.type)){e.preventDefault();return;}// Enter in a field doesn't save the whole form
 if(t.matches('[role="tab"]')&&['ArrowLeft','ArrowRight'].includes(e.key)){const tabs=['questions','settings','share'],i=tabs.indexOf(B.tab)+(e.key==='ArrowRight'?1:-1);B.tab=tabs[(i+3)%3];B.view='edit';paint();ctx.dialog.querySelector(`[data-fb-tab="${B.tab}"]`)?.focus();e.preventDefault();return;}
 if(t.matches('[data-fb-handle]')&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();const i=Number(t.dataset.fbHandle),j=i+(e.key==='ArrowUp'?-1:1);if(j<0||j>=B.draft.items.length)return;reorder(i,j,true);}
}
function reorder(from,to,keyboard=false){
 const d=B.draft,it=d.items[from];d.items=moveItem(d.items,from,to);sync();refresh();
 const name=it.type==='section'?(it.title||'Section'):col(it.columnId)?.name||'Question';announce(`${name} moved to position ${to+1} of ${d.items.length}.`);
 if(keyboard)ctx.dialog.querySelector(`[data-fb-handle="${to}"]`)?.focus();
}
// Drag with mouse, pen or finger (pointer events, so it works on an iPad): the item moves between slots as
// the pointer passes the middle of its neighbours; the list scrolls near its edges.
function onPointerDown(e){
 if(!B||e.button!==0)return;const h=e.target.closest?.('[data-fb-handle]');if(!h)return;
 const li=h.closest('.fb-item'),list=li?.parentElement,scroller=ctx.dialog.querySelector('.fb-editor');if(!li||!list)return;
 e.preventDefault();h.focus({preventScroll:true});
 const from=Number(li.dataset.index),startY=e.clientY,id=e.pointerId;let moved=false,timer=null,lastY=e.clientY;
 // The dragged item itself never leaves the DOM (that would drop the pointer): its neighbours move around it.
 const place=y=>{for(let i=0;i<50;i++){const prev=li.previousElementSibling,next=li.nextElementSibling;
  if(prev){const r=prev.getBoundingClientRect();if(y<r.top+r.height/2){li.after(prev);continue;}}
  if(next){const r=next.getBoundingClientRect();if(y>r.top+r.height/2){li.before(next);continue;}}break;}};
 const edge=()=>{const r=scroller.getBoundingClientRect(),dy=lastY<r.top+48?-12:lastY>r.bottom-48?12:0;if(dy){scroller.scrollTop+=dy;place(lastY);}};
 const move=ev=>{if(ev.pointerId!==id)return;lastY=ev.clientY;if(!moved&&Math.abs(ev.clientY-startY)<4)return;ev.preventDefault();if(!moved){moved=true;li.classList.add('is-dragging');list.classList.add('is-sorting');timer=setInterval(edge,30);}place(ev.clientY);};
 const up=ev=>{if(ev.pointerId!==id)return;removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);clearInterval(timer);
  li.classList.remove('is-dragging');list.classList.remove('is-sorting');if(!moved)return;const to=[...list.children].indexOf(li);if(to===from||to<0)return refresh();reorder(from,to);ctx.dialog.querySelector(`[data-fb-handle="${to}"]`)?.focus({preventScroll:true});};
 addEventListener('pointermove',move,{passive:false});addEventListener('pointerup',up);addEventListener('pointercancel',up);
}

// ---- Branding upload (v0.15 file storage; images over the size are scaled down in the browser first)
async function uploadBrand(kind,file){
 if(!BRAND_MIME.test(file.type||''))return ctx.toast('Choose a PNG, JPEG, WebP or GIF image.');
 if(file.size>25*1024*1024)return ctx.toast('Choose an image smaller than 25 MB.');
 B.busy[kind]=true;paintEditor();const id=B.draft.id;
 try{const small=await shrink(file,kind==='logo'?800:2400);const rec=await uploadFile(small,{sheetId:B.sheet.id});
  if(!B||B.draft.id!==id)return;B.draft.brand={...B.draft.brand,[kind]:{fileId:rec.id,name:rec.name}};}
 catch(e){if(!e.cancelled)ctx.toast(e.message);}
 finally{if(B&&B.draft.id===id){B.busy[kind]=false;refresh();}}
}
async function shrink(file,max){
 if(/gif/i.test(file.type))return file;
 const url=URL.createObjectURL(file);
 try{const img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>bad(Error('Could not read '+file.name));i.src=url;});
  const k=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));if(k>=1&&file.size<=2*1024*1024)return file;
  const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  const png=/png|webp/i.test(file.type),blob=await new Promise(ok=>c.toBlob(ok,png?'image/png':'image/jpeg',0.88));
  return blob?new File([blob],file.name.replace(/\.[^.]+$/,'')+(png?'.png':'.jpg'),{type:blob.type}):file;}
 finally{URL.revokeObjectURL(url);}
}
const fileBase=()=>(B.draft.name||'form').replace(/[^\w-]+/g,'-').replace(/^-|-$/g,'').toLowerCase()||'form';
function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}
async function qrPNG(){
 const svg=qrSVG(B.url,{size:1024}),img=new Image(),url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
 try{await new Promise((ok,bad)=>{img.onload=ok;img.onerror=()=>bad(Error('Could not draw the QR code.'));img.src=url;});
  const c=document.createElement('canvas');c.width=c.height=1024;const g=c.getContext('2d');g.imageSmoothingEnabled=false;g.drawImage(img,0,0,1024,1024);
  c.toBlob(b=>b&&download(b,fileBase()+'-qr.png'),'image/png');}
 catch(e){ctx.toast(e.message);}finally{URL.revokeObjectURL(url);}
}

// ---- Save
function finalForm(){
 const d=structuredClone(B.draft),s=B.sheet,have=new Set(s.columns.map(c=>c.id));
 d.name=String(d.name||'').trim().slice(0,120);d.description=String(d.description||'').trim().slice(0,1000);
 d.items=d.items.filter(it=>it.type==='section'||have.has(it.columnId)).map(it=>it.type==='section'?{type:'section',id:it.id,title:String(it.title||'').trim().slice(0,200)||'Section',description:String(it.description||'').trim().slice(0,1000)}:{type:'question',columnId:it.columnId});
 d.columnIds=questionIds(d.items);const on=new Set(d.columnIds);
 d.requiredIds=d.requiredIds.filter(id=>on.has(id));
 d.conditions=Object.fromEntries(Object.entries(d.conditions).filter(([id,k])=>on.has(id)&&k?.columnId&&on.has(k.columnId)).map(([id,k])=>[id,{columnId:k.columnId,op:k.op||'equals',value:String(k.value??'').trim()}]));
 d.help=Object.fromEntries(Object.entries(d.help).filter(([id,v])=>on.has(id)&&String(v).trim()).map(([id,v])=>[id,String(v).trim().slice(0,300)]));
 d.filesLabel=String(d.filesLabel||'').trim().slice(0,80)||'Attach files';d.requireFiles=!!d.requireFiles&&!!d.allowFiles;d.askName=d.askName!==false;
 d.successMessage=String(d.successMessage||'').trim().slice(0,300);d.public=!!d.public;d.closed=!!d.closed;
 for(const k of ['logo','cover'])if(!brandFile(d,k))delete d.brand[k];if(!Object.keys(d.brand).length)delete d.brand;
 return d;
}
async function save(){
 if(!B)return;const s=B.sheet,f=finalForm();
 const fail=(tab,msg,sel)=>{if(B.tab!==tab||B.view!=='edit'){B.tab=tab;B.view='edit';paint();}if(sel)setTimeout(()=>ctx.dialog.querySelector(sel)?.focus(),0);throw Error(msg);};
 if(!f.name)fail('questions','Give the form a name.','[data-fb="name"]');
 if(!f.columnIds.length)fail('questions','Add at least one question.','[data-fb-add]');
 const cond=conditionProblems(f,s);if(cond.length)fail('questions',cond[0]);
 const typed={};for(const [id,raw] of Object.entries(f.defaults||{})){if(String(raw).trim()==='')continue;const c=col(id);if(!c)continue;try{typed[id]=parseDefault(c,c.type==='checkbox'?raw==='true':raw);}catch(e){fail('settings',`Hidden value for “${c.name}”: ${e.message}`);}}
 f.defaults=typed;f.rowFilter=(f.rowFilter||[]).filter(x=>x.columnId);f.lookupColumnIds=(f.lookupColumnIds||[]).filter(Boolean);
 for(const k of ['nameColumnId','filesColumnId','appendColumnId'])if(!f[k])delete f[k];
 for(const k of ['maxFiles','photoMaxPx'])if(f[k]!==undefined)f[k]=Math.round(Number(f[k]));
 if(f.filesColumnId)f.allowFiles=true;
 const probs=validateFormSettings(f,s);if(probs.length)fail('settings',probs[0].replace(/^Form “[^”]*”: /,''));
 const saved={...f,...formSettings(f,{sheet:s})},label=(B.isNew?'Created form: ':'Saved form: ')+f.name,isNew=B.isNew;
 const ok=await ctx.mutate(label,n=>{const sh=n.sheets.find(x=>x.id===s.id);if(!sh)throw Error('The sheet this form belongs to no longer exists.');sh.forms||=[];const i=sh.forms.findIndex(x=>x.id===saved.id);if(i<0)sh.forms.push(saved);else sh.forms[i]=saved;});
 if(ok){if(B)B.savedJSON=JSON.stringify(B.draft);ctx.toast(isNew?`Created “${f.name}”. Share it from the Share tab or Copy link.`:`Saved “${f.name}”.`);}
 return ok;
}
