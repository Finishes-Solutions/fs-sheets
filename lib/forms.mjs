// Shareable forms: a standalone page at /f/<form id> that anyone with the link can fill in (on this
// computer, or on the office network when the form allows it), with conditional questions and file
// uploads. Submissions are validated on the server against the sheet's column types and add a row.
// v0.16 P: settings from lib/form-settings.mjs — hidden defaults, name/files columns, update-an-existing-row
import {brandHTML} from './form-layout.mjs';// v0.16 Q: logo / cover (served at /f/<id>?brand=logo|cover)
// mode (row picker, prefilled answers, row filter, append-to-log column), files uploaded to storage before
// submit (lib/files-http.mjs form uploads) and notifications (inbox item + email) on every response.
// The HTTP side lives in lib/forms-http.mjs.
import {parseCell,validateCell,isReadOnly,displayCell} from './columns.mjs';
import {formSettings,formQuestionIds,formSections,rowMatches,appendLine,notifyTargets} from './form-settings.mjs';
import {wantsEmail} from './notify-prefs.mjs';
import {urlId} from './routes.mjs';
import {randomUUID} from 'node:crypto';
import {resolvePerson,isEmail} from './people.mjs';// review 4 FRM-05

// FRM-05: a Contact answer names a person (saved as their name, like the grid) or is an email for
// someone outside the project.
export function contactAnswer(people,v){const p=resolvePerson(people,v);if(p)return p.name;const t=String(v??'').trim();if(isEmail(t))return t;throw Error('choose a person from the list or enter an email address');}
export const MAX_FILES=5,MAX_FILE_BYTES=2*1024*1024;// old base64 files (pages loaded before v0.16)
// v0.16 P: every path that belongs to one form (auth-http and the access-code gate in server.mjs use it).
export const FORM_PATH=/^\/(?:f|api\/forms)\/([0-9A-Za-z-]{8,80})(?:\/(?:submit|rows(?:\/[^/]{1,100})?|uploads(?:\/[0-9a-f-]{36}(?:\/(?:complete|thumb))?)?))?$/;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isObj=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const blankCell=v=>v==null||v===''||v===false||(Array.isArray(v)&&!v.length);
const NOT_ASKED=['image','signature'];

export function findForm(state,formId){for(const sheet of state.sheets)for(const form of sheet.forms||[])if(form.id===formId)return {sheet,form};return null;}
export function formFields(sheet,form){
 const set=formSettings(form,{sheet});
 return formQuestionIds(form).map(id=>sheet.columns.find(c=>c.id===id)).filter(c=>c&&!isReadOnly(c)&&!NOT_ASKED.includes(c.type)&&c.id!==set.nameColumnId).map(c=>({id:c.id,name:c.name,type:c.type,options:c.options||[],required:(form.requiredIds||[]).includes(c.id),help:form.help?.[c.id]||'',condition:form.conditions?.[c.id]||null,append:c.id===set.appendColumnId}));
}
const asText=v=>Array.isArray(v)?v.join(', '):v===true?'true':v===false?'false':String(v??'');
// condition: {columnId, op:'equals'|'not'|'filled'|'empty', value}
export function conditionMet(cond,answers){
 if(!cond?.columnId)return true;const v=answers[cond.columnId],t=asText(v).trim().toLowerCase(),want=String(cond.value??'').trim().toLowerCase();
 if(cond.op==='filled')return t!==''&&t!=='false';if(cond.op==='empty')return t===''||t==='false';
 // Checkbox answers are true/false; the builder's value can be written as Yes/No, checked, 1/0…
 const truthy=/^(yes|y|true|checked|on|1|x)$/,falsy=/^(no|n|false|unchecked|off|0|)$/;
 const hit=typeof v==='boolean'||(v==null&&(truthy.test(want)||falsy.test(want))&&want!=='')?(truthy.test(want)?v===true:falsy.test(want)?v!==true:t===want):Array.isArray(v)?v.map(x=>String(x).toLowerCase()).includes(want):t===want;
 return cond.op==='not'?!hit:hit;
}
// Order matters: a question can depend on an earlier one that is itself hidden.
export function visibleFields(fields,answers){const shown=new Set(),out=[];for(const f of fields){const c=f.condition;if(c?.columnId&&!shown.has(c.columnId)&&fields.some(x=>x.id===c.columnId))continue;if(conditionMet(c,answers)){shown.add(f.id);out.push(f);}}return out;}

// v0.16 P: a cell as the form page's input wants it (update mode prefill).
export function inputValue(c,v){
 if(v==null)return c.type==='checkbox'?false:'';
 if(c.type==='checkbox')return v===true;
 if(c.type==='multiselect')return Array.isArray(v)?v.map(String):String(v).split(/\s*,\s*/).filter(Boolean);
 if(Array.isArray(v))return v.map(x=>isObj(x)?x.label||x.name||'':String(x)).join(', ');
 if(c.type==='datetime'&&typeof v==='string')return v.slice(0,16);
 if(isObj(v))return String(v.url||v.address||v.label||v.name||'');
 return String(v);
}
const rowTitle=(sheet,row)=>{const c=sheet.columns[0];return (c?displayCell(row.cells?.[c.id],c):'')||'Untitled row';};
// v0.16 P: rows an update form offers (filtered, searched by the primary + lookup columns).
export function formRows(sheet,form,{q='',limit=50}={}){
 const set=formSettings(form,{sheet}),looks=set.lookupColumnIds.map(id=>sheet.columns.find(c=>c.id===id)).filter(Boolean),words=String(q||'').toLowerCase().split(/\s+/).filter(Boolean);
 const out=[];let total=0;
 for(const r of sheet.rows){if(r.locked||!rowMatches(sheet,r,set.rowFilter))continue;
  const title=rowTitle(sheet,r),lookups=looks.map(c=>({name:c.name,text:displayCell(r.cells?.[c.id],c)})),hay=[title,...lookups.map(l=>l.text)].join(' ').toLowerCase();
  if(words.some(w=>!hay.includes(w)))continue;total++;if(out.length<limit)out.push({id:r.id,title,lookups});}
 return {rows:out,total,more:total>out.length};
}
// v0.16 P: one row's current answers for the questions of an update form.
export function formRowValues(sheet,form,rowId){
 const set=formSettings(form,{sheet}),r=sheet.rows.find(x=>x.id===rowId);
 if(!r||r.locked||!rowMatches(sheet,r,set.rowFilter))throw Object.assign(Error('That row isn’t available on this form.'),{status:404});
 const values={};let log='';
 for(const f of formFields(sheet,form)){const c=sheet.columns.find(x=>x.id===f.id);if(f.append){log=String(r.cells?.[c.id]??'');continue;}values[f.id]=inputValue(c,r.cells?.[c.id]);}
 const looks=set.lookupColumnIds.map(id=>sheet.columns.find(c=>c.id===id)).filter(Boolean);
 return {id:r.id,title:rowTitle(sheet,r),lookups:looks.map(c=>({name:c.name,text:displayCell(r.cells?.[c.id],c)})),values,log:log.split('\n').slice(-8).join('\n')};
}

// input: {answers:{colId:value}, submitter, rowId? (update mode), fileIds? (resolved by the caller into storedFiles),
//         files? (old base64 data: URLs)}
// storedFiles: [{id,name,mime,size}] files uploaded to storage for this response (checked by lib/forms-http.mjs).
// user: the signed-in submitter ({name}) or null. Returns the next state and what changed; throws 400 with
// `problems` (text) and `fieldErrors` ({colId|'__files'|'__name': text}).
export function buildSubmission(state,formId,input,{now=new Date().toISOString(),makeId=randomUUID,user=null,storedFiles=[]}={}){
 const found=findForm(state,formId);if(!found)throw Object.assign(Error('This form no longer exists.'),{status:404});
 const {sheet,form}=found,set=formSettings(form,{sheet}),update=set.mode==='update';
 if(set.closed)throw Object.assign(Error('This form is closed and isn’t accepting responses.'),{status:403});
 const fields=formFields(sheet,form),answers=input&&isObj(input.answers)?input.answers:{};
 let target=null;
 if(update){const rid=String(input?.rowId||'');target=sheet.rows.find(r=>r.id===rid)||null;
  if(!rid)throw Object.assign(Error('Choose the row to update first.'),{status:400,problems:['Choose the row to update first.'],fieldErrors:{__row:'Choose the row to update first.'}});
  if(!target||!rowMatches(sheet,target,set.rowFilter))throw Object.assign(Error('That row isn’t available on this form any more. Choose it again.'),{status:404});
  if(target.locked)throw Object.assign(Error('That row is locked, so it can’t be updated.'),{status:409});}
 const name=user?.name?String(user.name).trim().slice(0,60):String(input?.submitter||'').trim().slice(0,60);
 const merged=update?{...Object.fromEntries(fields.map(f=>[f.id,f.append?'':target.cells?.[f.id]])),...answers}:answers;
 const visible=visibleFields(fields,merged),cells={},problems=[],fieldErrors={},answered=[];
 const fail=(id,msg)=>{problems.push(msg);if(id&&!fieldErrors[id])fieldErrors[id]=msg;};
 for(const f of visible){const c=sheet.columns.find(x=>x.id===f.id),given=Object.hasOwn(answers,f.id);let v=answers[f.id];
  if(update&&!given){if(f.required&&(f.append||blankCell(target.cells?.[c.id])))fail(f.id,`${f.name} is required.`);continue;}
  if(v===undefined||v===null||v===''||(Array.isArray(v)&&!v.length)||(c.type==='checkbox'&&v===false)){
   if(f.required)fail(f.id,`${f.name} is required.`);
   else if(update&&!f.append&&given&&!blankCell(target.cells?.[c.id])){cells[c.id]=c.type==='checkbox'?false:'';answered.push({id:c.id,name:c.name,text:'(cleared)'});}
   continue;}
  try{if(typeof v==='string')v=v.slice(0,5000);if(c.type==='contact')v=contactAnswer(state.people,v);// FRM-05
   const parsed=c.type==='multiselect'?(Array.isArray(v)?v.map(String):String(v).split(/\s*,\s*/).filter(Boolean)):parseCell(c,typeof v==='boolean'?v:String(v));validateCell(c,parsed);if(['select','symbol','multiselect'].includes(c.type)&&c.options?.length){const opts=new Set(c.options.map(String));for(const x of [parsed].flat())if(x!==''&&!opts.has(String(x)))throw Error('choose one of the listed options');}
   if(f.append){cells[c.id]=appendLine(update?target.cells?.[c.id]:'',String(parsed),{at:now,by:name});answered.push({id:c.id,name:c.name,text:String(parsed)});}
   else{if(update&&JSON.stringify(parsed)===JSON.stringify(target.cells?.[c.id]??(c.type==='checkbox'?false:'')))continue;cells[c.id]=parsed;answered.push({id:c.id,name:c.name,text:displayCell(parsed,c)});}
  }catch(e){fail(f.id,`${f.name}: ${e.message}`);}}
 // Files: stored uploads (v0.16) and old base64 data: URLs (pages loaded before the upgrade).
 const acceptsFiles=!!form.allowFiles||!!set.filesColumnId,legacy=Array.isArray(input?.files)?input.files:[],stored=Array.isArray(storedFiles)?storedFiles:[];
 if((legacy.length||stored.length)&&!acceptsFiles)fail('__files','This form does not accept files.');
 if(legacy.length>MAX_FILES)fail('__files',`Attach up to ${MAX_FILES} files.`);
 if(stored.length>set.maxFiles)fail('__files',`Attach up to ${set.maxFiles} file${set.maxFiles===1?'':'s'}.`);
 const attachments=[];
 for(const file of legacy.slice(0,MAX_FILES)){const fname=String(file?.name||'file').replace(/[\\/\r\n]/g,'-').slice(0,200),data=String(file?.data||''),m=data.match(/^data:([\w.+\/-]{1,100});base64,([A-Za-z0-9+/=]+)$/);
  if(!m){fail('__files',`${fname}: could not read the file.`);continue;}
  if(Math.floor(m[2].length*3/4)>MAX_FILE_BYTES){fail('__files',`${fname} is larger than 2 MB.`);continue;}
  attachments.push({id:makeId(),name:fname,type:m[1],data,source:{form:form.id}});}
 for(const f of stored.slice(0,set.maxFiles))attachments.push({id:f.id,fileId:f.id,name:String(f.name||'file').slice(0,240),type:f.mime||'application/octet-stream',size:Number(f.size)||0,at:now,by:name||'Form',...(set.filesColumnId?{columnId:set.filesColumnId}:{}),source:{form:form.id}});
 if(!update&&form.requireFiles&&acceptsFiles&&!attachments.length)fail('__files','Attach at least one file.');
 if(update&&!Object.keys(cells).length&&!attachments.length&&!problems.length)fail(null,'Nothing changed. Change an answer or add a file before sending.');
 if(problems.length)throw Object.assign(Error(problems.join(' ')),{status:400,problems,fieldErrors});
 // The submitter's name goes into the name column (signed-in: their account name).
 if(set.nameColumnId&&name){const c=sheet.columns.find(x=>x.id===set.nameColumnId);try{const v=parseCell(c,name);validateCell(c,v);cells[c.id]=v;}catch{}}
 const filesCol=set.filesColumnId?sheet.columns.find(c=>c.id===set.filesColumnId):null,storedIds=attachments.filter(a=>a.fileId).map(a=>a.id);
 const withFiles=(prev)=>{if(!filesCol||!storedIds.length)return;const cap=Math.min(200,Number(filesCol.maxImages)||200),cur=Array.isArray(prev)?prev:[];cells[filesCol.id]=[...new Set([...cur,...storedIds])].slice(0,cap);};
 const next=structuredClone(state),tsheet=next.sheets.find(s=>s.id===sheet.id);let row;
 if(update){
  row=tsheet.rows.find(r=>r.id===target.id);withFiles(row.cells?.[filesCol?.id]);
  Object.assign(row.cells,cells);row.attachments=[...(row.attachments||[]),...attachments];row.updatedAt=now;
  row.comments=[...(row.comments||[]),{id:makeId(),text:`Updated by ${name||'someone'} through “${form.name}”.`,by:'Form',at:now}];
 }else{
  for(const [k,v] of Object.entries(set.defaults))if(cells[k]===undefined)cells[k]=structuredClone(v);// hidden defaults fill what was not answered
  withFiles([]);
  row={id:makeId(),parentId:null,cells:Object.fromEntries(sheet.columns.map(c=>[c.id,cells[c.id]??(c.type==='checkbox'?false:'')])),comments:name?[{id:makeId(),text:`Submitted by ${name} through “${form.name}”.`,by:'Form',at:now}]:[],attachments,createdAt:now,updatedAt:now,source:{form:form.id,submittedAt:now}};
  if(form.addToTop)tsheet.rows.unshift(row);else tsheet.rows.push(row);
 }
 // Notifications: an inbox item per person to tell (their email is queued by lib/forms-http.mjs).
 const targets=notifyTargets(form,next.people||[]).filter(t=>!(user&&t.person&&String(t.person.name).toLowerCase()===name.toLowerCase())),title=rowTitle(sheet,row);
 if(targets.some(t=>t.person)){next.inbox||=[];for(const t of targets)if(t.person)next.inbox.push({id:makeId(),sheetId:sheet.id,rowId:row.id,to:t.person.name,by:name||'Someone',at:now,kind:'form',read:false,text:`${name||'Someone'} ${update?'updated':'submitted'} “${form.name}” in ${sheet.name}: ${title.slice(0,80)}`.slice(0,500)});next.inbox=next.inbox.slice(-1000);}
 const fileNames=attachments.map(a=>a.name);
 return {state:next,rowId:row.id,mode:set.mode,sheetId:sheet.id,sheetName:sheet.name,formName:form.name,rowTitle:title,submitter:name,actor:name?`${name} (form)`:`Form: ${form.name}`,changed:Object.keys(cells),answers:answered,fileIds:storedIds,fileNames,targets,includeAnswers:set.notify.includeAnswers};
}

// v0.16 P: emails for a response. Recipients who are people follow their `formSubmissions` setting; plain
// addresses on the form always get it. Returns outbox messages {person,to,subject,text,html,kind:'form'}.
export function formEmails(sub,{appUrl=''}={}){
 const url=appUrl?`${appUrl.replace(/\/$/,'')}/sheets/${urlId(sub.sheetId)}?row=${encodeURIComponent(sub.rowId)}`:'';
 const who=sub.submitter||'Someone',verb=sub.mode==='update'?'updated a row through':'submitted';
 const lines=sub.includeAnswers?[...sub.answers.map(a=>`${a.name}: ${a.text}`),...(sub.fileNames.length?[`Files: ${sub.fileNames.join(', ')}`]:[])]:[];
 const subject=`New response: ${sub.formName}`.slice(0,200);
 const text=[`${who} ${verb} “${sub.formName}” (${sub.sheetName}).`,`Row: ${sub.rowTitle}`,'',...(lines.length?['Answers',...lines.map(l=>'  '+l),'']:[]),url?`Open the row: ${url}`:'','','You get this because the form notifies you. People with an account can turn these off in Notification settings (profile menu).'].join('\n');
 const html=`<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#1d1d1f"><p><b>${esc(who)}</b> ${esc(verb)} “${esc(sub.formName)}” <span style="color:#6b6b70">(${esc(sub.sheetName)})</span>.</p><p style="margin:0 0 12px">Row: <b>${esc(sub.rowTitle)}</b></p>${lines.length?`<table style="border-collapse:collapse;margin:0 0 16px">${sub.answers.map(a=>`<tr><td style="padding:4px 12px 4px 0;color:#6b6b70;vertical-align:top">${esc(a.name)}</td><td style="padding:4px 0;white-space:pre-wrap">${esc(a.text)}</td></tr>`).join('')}${sub.fileNames.length?`<tr><td style="padding:4px 12px 4px 0;color:#6b6b70;vertical-align:top">Files</td><td style="padding:4px 0">${esc(sub.fileNames.join(', '))}</td></tr>`:''}</table>`:''}${url?`<p><a href="${esc(url)}" style="display:inline-block;background:#1d1d1f;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open the row</a></p>`:''}<p style="color:#8a8a8f;font-size:12px">You get this because the form notifies you. People with an account can turn these off in Notification settings (profile menu).</p></div>`;
 const out=[];for(const t of sub.targets){if(!t.email)continue;if(t.person&&!wantsEmail(t.person.notify,'form'))continue;out.push({person:t.person?.name||t.email,to:t.email,subject,text,html,kind:'form'});}
 return out;
}

const input=(f,prefix='q-')=>{const id=`${prefix}${f.id}`,req=f.required?' required':'',name=`name="${esc(f.id)}"`,desc=` aria-describedby="err-${esc(f.id)}"`;
 switch(f.type){
  case 'longText':return `<textarea id="${id}" ${name} rows="4"${req}${desc}${f.append?' placeholder="Add today’s entry…"':''}></textarea>`;
  case 'number':case 'currency':case 'percent':case 'rating':case 'duration':return `<input id="${id}" ${name} type="text" inputmode="decimal" autocomplete="off"${req}${desc}>`;
  case 'date':return `<input id="${id}" ${name} type="date"${req}${desc}>`;
  case 'datetime':return `<input id="${id}" ${name} type="datetime-local"${req}${desc}>`;
  case 'checkbox':return `<label class="check big"><input id="${id}" ${name} type="checkbox"${desc}> <span>Yes</span></label>`;
  case 'select':case 'symbol':return f.options.length&&f.options.length<=5?`<div class="choices" id="${id}" data-choice="${esc(f.id)}" role="radiogroup"${desc}>${f.options.map(o=>`<label class="choice"><input type="radio" name="${esc(f.id)}" value="${esc(o)}"> <span>${esc(o)}</span></label>`).join('')}</div>`:`<select id="${id}" ${name}${req}${desc}><option value="">Choose…</option>${f.options.map(o=>`<option>${esc(o)}</option>`).join('')}</select>`;
  case 'multiselect':return `<div class="multi" id="${id}" data-multi="${esc(f.id)}"${desc}>${f.options.map(o=>`<label class="check"><input type="checkbox" value="${esc(o)}"> <span>${esc(o)}</span></label>`).join('')}</div>`;
  case 'contact':return `<input id="${id}" ${name} type="text" autocomplete="off" autocapitalize="words" data-person="contact" placeholder="Type a name or an email" role="combobox" aria-autocomplete="list" aria-expanded="false"${req}${desc}>`;// FRM-05: people picker (public/form.js)
  case 'email':return `<input id="${id}" ${name} type="email" autocomplete="email" inputmode="email"${req}${desc}>`;
  case 'phone':return `<input id="${id}" ${name} type="tel" autocomplete="tel" inputmode="tel"${req}${desc}>`;
  default:return `<input id="${id}" ${name} type="text"${req}${desc}>`;}};

const shell=(title,body)=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5f5f6"><title>${esc(title)}</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/form.css"></head><body>${body}</body></html>`;
// user: the signed-in person ({name}) or null. maxBytes: the server's per-file limit (SHEETS_MAX_FILE_MB).
// filesColumn: the form's Files column (its fileTypes / maxFileMB also apply).
export function renderFormPage(sheet,form,{user=null,maxBytes=Infinity}={}){
 const set=formSettings(form,{sheet,maxFileMB:maxBytes/1024/1024});
 const brand=brandHTML(form);// v0.16 Q
 if(set.closed)return shell(form.name,`<main class="form-shell"><section class="done closed">${brand.cover+brand.logo/* v0.16 Q */}<p class="eyebrow">${esc(sheet.name)}</p><h1>${esc(form.name)}</h1><p>This form isn’t accepting responses right now.</p></section></main>`);
 const fields=formFields(sheet,form),sections=formSections(form),update=set.mode==='update';
 const filesCol=set.filesColumnId?sheet.columns.find(c=>c.id===set.filesColumnId):null,acceptsFiles=!!form.allowFiles||!!filesCol;
 const colMB=Number(filesCol?.maxFileMB)>0?Number(filesCol.maxFileMB):Infinity,fileBytes=Math.round(Math.min(set.maxFileMB,colMB)*1024*1024);
 const askName=form.askName!==false||!!set.nameColumnId;
 const looks=set.lookupColumnIds.map(id=>sheet.columns.find(c=>c.id===id)?.name).filter(Boolean);
 const config={id:form.id,mode:set.mode,fields:fields.map(f=>({id:f.id,type:f.type,name:f.name,required:f.required,condition:f.condition,append:f.append})),askName,user:user?.name?{name:String(user.name).slice(0,60)}:null,
  files:acceptsFiles?{required:!!form.requireFiles&&!update,maxFiles:set.maxFiles,maxBytes:fileBytes,shrinkPhotos:set.shrinkPhotos,photoMaxPx:set.photoMaxPx,accept:filesCol?.fileTypes||''}:null,
  lookups:looks,primary:sheet.columns[0]?.name||'Row',success:form.successMessage||(update?'Thanks — the row was updated.':'Thanks — your response was recorded.')};
 const mb=b=>b>=1024**3?(b/1024**3).toFixed(b%1024**3?1:0)+' GB':Math.round(b/1024/1024)+' MB';
 const sectionHTML=s=>`<div class="form-section"><h2>${esc(s.title||'Section')}</h2>${s.description?`<p>${esc(s.description)}</p>`:''}</div>`;
 const question=f=>sections.filter(s=>s.beforeColumnId===f.id).map(sectionHTML).join('')+`<div class="q" data-q="${esc(f.id)}"${f.condition?' hidden':''}><label for="q-${esc(f.id)}">${esc(f.name)}${f.required?' <span class="req" aria-label="required">*</span>':''}</label>${f.help?`<p class="help">${esc(f.help)}</p>`:''}${f.append&&update?'<div class="log" data-log hidden><p class="log-title">Earlier entries</p><pre></pre></div>':''}${input(f)}<p class="field-error" id="err-${esc(f.id)}" hidden></p></div>`;
 const nameQ=askName?`<div class="q" data-q="__name"><label for="q-__name">Your name</label>${user?.name?`<input id="q-__name" name="__name" type="text" value="${esc(String(user.name).slice(0,60))}" readonly aria-readonly="true" class="locked"><p class="help">Signed in as ${esc(user.name)}.</p>`:`<input id="q-__name" name="__name" type="text" autocomplete="name" maxlength="60" aria-describedby="err-__name">`}<p class="field-error" id="err-__name" hidden></p></div>`:'';
 const filesQ=acceptsFiles?`<div class="q files-q" data-q="__files"><label id="files-label">${esc(form.filesLabel||(update?'Add photos or files':'Photos and files'))}${config.files.required?' <span class="req" aria-label="required">*</span>':''}</label><p class="help">Up to ${set.maxFiles} file${set.maxFiles===1?'':'s'}, ${mb(fileBytes)} each.${set.shrinkPhotos?' Large photos are resized before sending.':''}</p>
<div class="drop" id="drop"><button type="button" class="take-photo" id="take-photo"><svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>Take photo</button><button type="button" class="choose-files" id="choose-files">Choose files</button><p class="drop-hint">or drag files here</p></div>
<input type="file" id="camera-input" accept="image/*" capture="environment" hidden><input type="file" id="file-input" multiple hidden${config.files.accept?` accept="${esc(config.files.accept)}"`:''}>
<ul id="uploads" class="uploads" aria-live="polite"></ul><p class="field-error" id="err-__files" hidden></p></div>`:'';
 const lead=sections.filter(s=>!s.beforeColumnId);
 const picker=update?`<section class="row-step" id="row-step"><label for="row-search">Find the ${esc(config.primary.toLowerCase())} to update</label><p class="help">Search by ${esc([config.primary,...looks].join(', '))}.</p><input id="row-search" type="search" autocomplete="off" enterkeyhint="search" placeholder="Search…" aria-controls="row-results"><ul id="row-results" class="row-results" role="listbox" aria-label="Rows"></ul><p class="field-error" id="err-__row" hidden></p></section>
<div class="row-chosen" id="row-chosen" hidden><div><span class="eyebrow">Updating</span><b id="row-title"></b><span id="row-sub" class="row-sub"></span></div><button type="button" id="row-change">Change</button></div>`:'';
 return shell(form.name,`<main class="form-shell"><form id="public-form" novalidate${update?' class="update-form"':''}>${brand.cover/* v0.16 Q */}<header>${brand.logo/* v0.16 Q */}<p class="eyebrow">${esc(sheet.name)}</p><h1>${esc(form.name)}</h1>${form.description?`<p class="desc">${esc(form.description)}</p>`:''}</header>
${picker}<div id="questions"${update?' hidden':''}>${nameQ}
${fields.map(question).join('')}
${filesQ}${lead.length&&!fields.length?lead.map(sectionHTML).join(''):''}</div>
<p id="form-error" class="error" role="alert" hidden></p><div class="submit-bar" id="submit-bar"${update?' hidden':''}><button type="submit">${update?'Save update':'Submit'}</button></div></form>
<section id="form-done" class="done" hidden><div class="done-mark" aria-hidden="true">✓</div><h1>${esc(form.name)}</h1><p>${esc(config.success)}</p><button type="button" id="again">${update?'Update another row':'Submit another response'}</button></section></main>
<script type="application/json" id="form-config">${JSON.stringify(config).replace(/</g,'\\u003c')}</script><script src="/form.js"></script>`);
}
