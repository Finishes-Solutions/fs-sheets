// v0.16 P: form settings — the shape, defaults, validation and normalization of a form's options.
// Pure (no Node or DOM APIs). Shared by the server (lib/forms.mjs, lib/forms-http.mjs, server.mjs validate())
// and the browser (Part Q's builder, public/form-builder.mjs) through the server.mjs shared whitelist:
//   import {...} from '/lib/form-settings.mjs';
// Old forms have none of these keys; every key is optional and missing keys mean the defaults below, so no
// migration is needed. Part P owns the semantics (what the form page and the submission pipeline do with each
// key); Part Q owns the builder UI that edits them.
//
// A form (sheet.forms[]) — keys from before v0.16, unchanged:
//   id, name, description, columnIds[], requiredIds[], help{colId:text}, conditions{colId:{columnId,op,value}},
//   allowFiles, requireFiles, filesLabel, askName (default true), addToTop, public, successMessage
// v0.16 keys (FORM_SETTINGS_DEFAULTS):
//   mode            'create' | 'update'      update = pick an existing row, answers are prefilled, only changed
//                                            answers are written
//   defaults        {columnId: value}         hidden values for every NEW row (typed like the column; not shown).
//                                            A question's answer wins; the default fills the column when it is
//                                            not asked, hidden by a condition or left blank. Not used in update mode.
//   nameColumnId    columnId | null           the submitter's name (signed-in: their account name) goes here
//                                            (text, long text, contact, email or people column)
//   filesColumnId   columnId | null           uploaded files go into this Files column (type `image`) as well as
//                                            the row's attachments; setting it also turns file uploads on
//   maxFiles        1..50 (10)                files per response
//   maxFileMB       1..∞ (200)                per file; the server caps it at SHEETS_MAX_FILE_MB (and the Files
//                                            column's own maxFileMB / fileTypes still apply)
//   shrinkPhotos    boolean (true)            photos are downscaled in the browser before upload
//   photoMaxPx      640..8000 (2560)          longest side after shrinking
//   lookupColumnIds [columnId] (≤ 2)          update mode: extra columns shown and searched in the row picker
//                                            (the primary column is always used)
//   rowFilter       [{columnId, op, value}]   update mode: only rows matching every condition are offered
//                   (≤ 5)                     op: FILTER_OPS (equals, not, contains, empty, filled)
//   appendColumnId  columnId | null           a long-text column: each response adds a dated line
//                                            ("2026-12-03 14:05 · Sam: text") instead of overwriting
//   notify          {to:[personId|email], includeAnswers:true}   email + inbox item on every response
//                                            (people follow their `formSubmissions` notification setting)
//   closed          boolean (false)           the page says it isn't accepting responses; submissions are refused
// Part Q keys the form page also reads (Part Q's builder writes them):
//   items           [{type:'section', id, title, description?} | {type:'question', columnId}]
//                   order of questions + section headings; columnIds is kept in sync for old code
//
// Exports:
//   FORM_SETTINGS_DEFAULTS, FORM_SETTING_KEYS, FORM_MODES, FILTER_OPS, FORM_LIMITS
//   formSettings(form, {maxFileMB?}) -> every v0.16 key, normalized (lenient: never throws, bad values → defaults)
//   validateFormSettings(form, sheet) -> [problem text]   strict, for the server on save ([] = fine). References to
//                                       columns that no longer exist are ignored (normalization drops them).
//   parseDefault(column, raw) -> typed value             builder input (text, true/false, array) → stored value;
//                                                        throws Error(message) when the column can't take it
//   defaultProblem(column, value) -> text | null         is a stored default still valid for this column?
//   eligibleColumns(sheet, role) -> columns              role: 'question' | 'default' | 'name' | 'files' | 'append'
//                                                        | 'lookup' | 'filter'  (what the builder may offer)
//   rowMatches(sheet, row, filter) -> boolean            filter = rowFilter (all must match; [] = every row)
//   appendLine(previous, text, {at, by}) -> text         the new long-text value with a dated line added
//   formQuestionIds(form) -> [columnId]                  question order (items when present, else columnIds)
//   formSections(form) -> [{id,title,description,beforeColumnId|null}]   section headings and where they start
//   notifyTargets(form, people) -> [{person|null, email|null, name}]     resolved recipients (deduplicated)
import {parseCell,validateCell,isReadOnly} from './columns.mjs';

export const FORM_MODES=['create','update'];
export const FILTER_OPS=[['equals','is'],['not','is not'],['contains','contains'],['empty','is blank'],['filled','is not blank']];
export const FORM_LIMITS=Object.freeze({maxFiles:50,minFileMB:1,minPhotoPx:640,maxPhotoPx:8000,lookups:2,filters:5,notifyTo:25,defaultText:5000});
export const FORM_SETTINGS_DEFAULTS=Object.freeze({mode:'create',defaults:Object.freeze({}),nameColumnId:null,filesColumnId:null,maxFiles:10,maxFileMB:200,shrinkPhotos:true,photoMaxPx:2560,lookupColumnIds:Object.freeze([]),rowFilter:Object.freeze([]),appendColumnId:null,notify:Object.freeze({to:Object.freeze([]),includeAnswers:true}),closed:false});
export const FORM_SETTING_KEYS=Object.keys(FORM_SETTINGS_DEFAULTS);

const NAME_TYPES=['text','longText','contact','email','people'];
const NO_DEFAULT=['image','signature','dependency','timeTracking','connected','vote','button'];
const isObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const str=v=>typeof v==='string'&&v.length>0&&v.length<=200;
const blank=v=>v==null||v===''||(Array.isArray(v)&&!v.length);
const colOf=(sheet,id)=>(sheet?.columns||[]).find(c=>c.id===id)||null;
const EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Which columns the builder may offer for each setting.
export function eligibleColumns(sheet,role){
 const cols=(sheet?.columns||[]).filter(Boolean);
 switch(role){
  case 'question':return cols.filter(c=>!isReadOnly(c)&&!['image','signature'].includes(c.type));
  case 'default':return cols.filter(c=>!isReadOnly(c)&&!NO_DEFAULT.includes(c.type));
  case 'name':return cols.filter(c=>!isReadOnly(c)&&NAME_TYPES.includes(c.type));
  case 'files':return cols.filter(c=>c.type==='image');
  case 'append':return cols.filter(c=>!isReadOnly(c)&&c.type==='longText');
  case 'lookup':case 'filter':return cols;
  default:return [];
 }
}

// Builder input → the typed value stored in form.defaults. Throws a readable Error.
export function parseDefault(column,raw){
 if(!column)throw Error('That column no longer exists.');
 if(isReadOnly(column)||NO_DEFAULT.includes(column.type))throw Error(`${column.name} can’t have a default value.`);
 let v=raw;if(typeof v==='string'){v=v.trim().slice(0,FORM_LIMITS.defaultText);if(v.startsWith('='))throw Error('A default value can’t be a formula.');}
 if(column.type==='multiselect')v=Array.isArray(v)?v.map(String):String(v??'').split(/\s*,\s*/).filter(Boolean);
 else v=parseCell(column,typeof v==='boolean'||Array.isArray(v)||isObj(v)?v:String(v??''));
 validateCell(column,v);
 if(['select','symbol','multiselect'].includes(column.type)&&column.options?.length){const opts=new Set(column.options.map(String));for(const x of [v].flat())if(x!==''&&!opts.has(String(x)))throw Error(`${column.name}: choose one of the listed options.`);}
 return v;
}
export function defaultProblem(column,value){
 if(!column)return null;
 if(isReadOnly(column)||NO_DEFAULT.includes(column.type))return `${column.name} can’t have a default value.`;
 if(typeof value==='string'&&value.startsWith('='))return `${column.name}: a default value can’t be a formula.`;
 try{validateCell(column,value);}catch(e){return `Default for ${column.name}: ${e.message}`;}
 if(['select','symbol','multiselect'].includes(column.type)&&column.options?.length&&!blank(value)){const opts=new Set(column.options.map(String));for(const x of [value].flat())if(!opts.has(String(x)))return `Default for ${column.name}: “${x}” isn’t one of its options.`;}
 if(typeof value==='string'&&value.length>FORM_LIMITS.defaultText)return `Default for ${column.name} is too long.`;
 return null;
}

const cleanFilter=v=>(Array.isArray(v)?v:[]).filter(f=>isObj(f)&&str(f.columnId)&&FILTER_OPS.some(([op])=>op===f.op)).slice(0,FORM_LIMITS.filters).map(f=>({columnId:f.columnId,op:f.op,value:f.op==='empty'||f.op==='filled'?'':String(f.value??'').slice(0,500)}));
const cleanTo=v=>[...new Set((Array.isArray(v)?v:[]).filter(x=>typeof x==='string').map(x=>x.trim()).filter(x=>x&&x.length<=200))].slice(0,FORM_LIMITS.notifyTo);
const intIn=(v,min,max,d)=>Number.isInteger(v)&&v>=min&&v<=max?v:d;

// Lenient: every v0.16 key with a usable value. maxFileMB: the server's cap (SHEETS_MAX_FILE_MB), when known.
// With a sheet, references to missing or unsuitable columns are dropped.
export function formSettings(form,{maxFileMB=Infinity,sheet=null}={}){
 const f=isObj(form)?form:{},d=FORM_SETTINGS_DEFAULTS,out={};
 out.mode=FORM_MODES.includes(f.mode)?f.mode:d.mode;
 const ok=(id,role)=>str(id)&&(!sheet||eligibleColumns(sheet,role).some(c=>c.id===id));
 out.defaults={};if(isObj(f.defaults))for(const [k,v] of Object.entries(f.defaults)){if(!str(k))continue;if(sheet){const c=colOf(sheet,k);if(!c||defaultProblem(c,v))continue;}out.defaults[k]=v;}
 out.nameColumnId=ok(f.nameColumnId,'name')?f.nameColumnId:null;
 out.filesColumnId=ok(f.filesColumnId,'files')?f.filesColumnId:null;
 out.appendColumnId=ok(f.appendColumnId,'append')?f.appendColumnId:null;
 out.maxFiles=intIn(f.maxFiles,1,FORM_LIMITS.maxFiles,d.maxFiles);
 const mb=Number.isFinite(f.maxFileMB)&&f.maxFileMB>=FORM_LIMITS.minFileMB?f.maxFileMB:d.maxFileMB;out.maxFileMB=Math.min(mb,maxFileMB);
 out.shrinkPhotos=typeof f.shrinkPhotos==='boolean'?f.shrinkPhotos:d.shrinkPhotos;
 out.photoMaxPx=intIn(f.photoMaxPx,FORM_LIMITS.minPhotoPx,FORM_LIMITS.maxPhotoPx,d.photoMaxPx);
 out.lookupColumnIds=[...new Set((Array.isArray(f.lookupColumnIds)?f.lookupColumnIds:[]).filter(id=>str(id)&&(!sheet||colOf(sheet,id))))].slice(0,FORM_LIMITS.lookups);
 out.rowFilter=cleanFilter(f.rowFilter).filter(x=>!sheet||colOf(sheet,x.columnId));
 out.notify={to:cleanTo(f.notify?.to),includeAnswers:typeof f.notify?.includeAnswers==='boolean'?f.notify.includeAnswers:true};
 out.closed=f.closed===true;
 return out;
}

// Strict: problems with the v0.16 keys of one form (the server refuses the save when any). Missing columns
// are not a problem (a column deleted later must not block saves); wrong types and wrong column kinds are.
export function validateFormSettings(form,sheet){
 const p=[],f=isObj(form)?form:{},name=`Form “${String(f.name||'').slice(0,60)}”`;
 const has=k=>f[k]!==undefined&&f[k]!==null;
 if(has('mode')&&!FORM_MODES.includes(f.mode))p.push(`${name}: mode must be “create” or “update”.`);
 if(has('defaults')){if(!isObj(f.defaults))p.push(`${name}: defaults must be an object.`);else for(const [k,v] of Object.entries(f.defaults)){const c=colOf(sheet,k);if(!c)continue;const e=defaultProblem(c,v);if(e)p.push(`${name}: ${e}`);}}
 for(const [key,role,what] of [['nameColumnId','name','a text, contact, email or people column'],['filesColumnId','files','a Files column'],['appendColumnId','append','a long text column']]){
  if(!has(key))continue;if(!str(f[key])){p.push(`${name}: ${key} must be a column id.`);continue;}
  const c=colOf(sheet,f[key]);if(c&&!eligibleColumns(sheet,role).some(x=>x.id===c.id))p.push(`${name}: “${c.name}” must be ${what}.`);
 }
 if(has('maxFiles')&&!(Number.isInteger(f.maxFiles)&&f.maxFiles>=1&&f.maxFiles<=FORM_LIMITS.maxFiles))p.push(`${name}: allow 1 to ${FORM_LIMITS.maxFiles} files.`);
 if(has('maxFileMB')&&!(Number.isFinite(f.maxFileMB)&&f.maxFileMB>=FORM_LIMITS.minFileMB&&f.maxFileMB<=1e6))p.push(`${name}: the file size limit must be at least ${FORM_LIMITS.minFileMB} MB.`);
 if(has('shrinkPhotos')&&typeof f.shrinkPhotos!=='boolean')p.push(`${name}: shrinkPhotos must be true or false.`);
 if(has('photoMaxPx')&&!(Number.isInteger(f.photoMaxPx)&&f.photoMaxPx>=FORM_LIMITS.minPhotoPx&&f.photoMaxPx<=FORM_LIMITS.maxPhotoPx))p.push(`${name}: photo size must be ${FORM_LIMITS.minPhotoPx} to ${FORM_LIMITS.maxPhotoPx} pixels.`);
 if(has('lookupColumnIds')&&!(Array.isArray(f.lookupColumnIds)&&f.lookupColumnIds.length<=FORM_LIMITS.lookups&&f.lookupColumnIds.every(str)))p.push(`${name}: choose up to ${FORM_LIMITS.lookups} lookup columns.`);
 if(has('rowFilter')){if(!Array.isArray(f.rowFilter)||f.rowFilter.length>FORM_LIMITS.filters||cleanFilter(f.rowFilter).length!==f.rowFilter.length)p.push(`${name}: the row filter is not valid (up to ${FORM_LIMITS.filters} conditions).`);}
 if(has('notify')){const n=f.notify;if(!isObj(n)||(n.to!==undefined&&!(Array.isArray(n.to)&&n.to.length<=FORM_LIMITS.notifyTo&&n.to.every(x=>typeof x==='string'&&x.length<=200)))||(n.includeAnswers!==undefined&&typeof n.includeAnswers!=='boolean'))p.push(`${name}: notify must be {to:[people or emails], includeAnswers}.`);
  else for(const x of n.to||[])if(x.includes('@')&&!EMAIL.test(x.trim()))p.push(`${name}: “${x.slice(0,60)}” is not an email address.`);}
 if(has('closed')&&typeof f.closed!=='boolean')p.push(`${name}: closed must be true or false.`);
 if(has('items')){if(!Array.isArray(f.items)||f.items.length>500||f.items.some(i=>!isObj(i)||!['section','question'].includes(i.type)||(i.type==='question'&&!str(i.columnId))||(i.type==='section'&&(typeof (i.title??'')!=='string'||String(i.title??'').length>200||typeof (i.description??'')!=='string'||String(i.description??'').length>2000))))p.push(`${name}: items must be sections and questions.`);}
 return p;
}

// ---- update mode: which rows the picker offers ----
const cellText=v=>v==null?'':Array.isArray(v)?v.map(x=>isObj(x)?x.label||x.name||'':String(x)).join(', '):v===true?'true':v===false?'false':isObj(v)?String(v.label||v.address||v.url||v.name||v.start||''):String(v);
export function rowMatches(sheet,row,filter){
 for(const f of cleanFilter(filter)){const c=colOf(sheet,f.columnId);if(!c)continue;const v=row?.cells?.[c.id],t=cellText(v).trim().toLowerCase(),want=f.value.trim().toLowerCase();
  const empty=t===''||(c.type==='checkbox'&&v!==true);
  let hit;
  if(f.op==='empty')hit=empty;else if(f.op==='filled')hit=!empty;
  else if(f.op==='contains')hit=t.includes(want);
  else{const truthy=/^(yes|true|checked|1|on)$/.test(want);const eq=c.type==='checkbox'?(v===true)===truthy:Array.isArray(v)?v.some(x=>cellText(x).trim().toLowerCase()===want):t===want;hit=f.op==='not'?!eq:eq;}
  if(!hit)return false;}
 return true;
}

// ---- append-to-log column ----
export function appendLine(previous,text,{at=new Date().toISOString(),by=''}={}){
 const line=String(text??'').replace(/\s+$/,'').trim();if(!line)return String(previous??'');
 const d=new Date(at),pad=n=>String(n).padStart(2,'0'),stamp=Number.isNaN(+d)?String(at):`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
 const entry=`${stamp}${by?` · ${String(by).slice(0,60)}`:''}: ${line}`,prev=String(previous??'').replace(/\s+$/,'');
 return (prev?prev+'\n':'')+entry;
}

// ---- question order and sections (Part Q's items) ----
export function formQuestionIds(form){
 const ids=Array.isArray(form?.columnIds)?form.columnIds:[];
 if(!Array.isArray(form?.items)||!form.items.length)return [...ids];
 const set=new Set(ids),out=[];for(const i of form.items)if(i?.type==='question'&&set.has(i.columnId)&&!out.includes(i.columnId))out.push(i.columnId);
 for(const id of ids)if(!out.includes(id))out.push(id);
 return out;
}
export function formSections(form){
 if(!Array.isArray(form?.items))return [];
 const set=new Set(form.columnIds||[]),out=[];let pending=[];
 for(const i of form.items){if(i?.type==='section'){pending.push(i);continue;}if(i?.type==='question'&&set.has(i.columnId)){for(const s of pending)out.push({id:String(s.id||''),title:String(s.title||''),description:String(s.description||''),beforeColumnId:i.columnId});pending=[];}}
 for(const s of pending)out.push({id:String(s.id||''),title:String(s.title||''),description:String(s.description||''),beforeColumnId:null});
 return out;
}

// ---- notifications: who gets told ----
export function notifyTargets(form,people=[]){
 const to=cleanTo(form?.notify?.to),out=[],seen=new Set();
 const byId=new Map(people.filter(p=>p?.id).map(p=>[String(p.id),p])),byEmail=new Map(people.filter(p=>p?.email).map(p=>[String(p.email).toLowerCase(),p]));
 for(const x of to){const person=byId.get(x)||byEmail.get(x.toLowerCase())||null;const email=person?(EMAIL.test(person.email||'')?person.email:null):EMAIL.test(x)?x:null;if(!person&&!email)continue;
  const key=person?'p:'+person.id:'e:'+email.toLowerCase();if(seen.has(key))continue;seen.add(key);out.push({person,email,name:person?.name||email});}
 return out;
}
