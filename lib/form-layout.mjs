// v0.16 Q: form layout helpers shared by the builder (public/form-builder.mjs), the /f/<id> page
// (lib/forms.mjs renderFormPage) and the server. Pure: served to the browser as /lib/form-layout.mjs.
//
// A form's questions and sections are stored in order as
//   items: [{type:'section', id, title, description} | {type:'question', columnId}]
// and `columnIds` is kept in the same order for code that only knows questions (older forms have no items).
// Branding: brand: {logo: {fileId, name} | null, cover: {fileId, name} | null}, files in v0.15 storage,
// served to respondents at /f/<form id>?brand=logo|cover. closed: true → the page says it isn't
// accepting responses and the server refuses submissions.

const arr=v=>Array.isArray(v)?v:[];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const SYSTEM_TYPES=['autonumber','created','modified','createdBy','modifiedBy'];
export const askable=c=>!!c&&!c.formula&&!SYSTEM_TYPES.includes(c.type);
export const primaryColumn=sheet=>arr(sheet?.columns).find(c=>c.primary)||arr(sheet?.columns)[0]||null;

// The form's items, normalised: sections keep a title, questions point at a column in columnIds (or in the
// sheet when no sheet is given), no duplicates. Forms saved before v0.16 get one question per columnId.
export function formItems(form,sheet=null){
 const ids=arr(form?.columnIds),ok=id=>ids.includes(id)&&(!sheet||arr(sheet.columns).some(c=>c.id===id));
 const seen=new Set(),out=[];
 const src=Array.isArray(form?.items)&&form.items.length?form.items:ids.map(columnId=>({type:'question',columnId}));
 for(const it of src){
  if(it?.type==='section'){out.push({type:'section',id:String(it.id||'sec-'+out.length),title:String(it.title||'').slice(0,200),description:String(it.description||'').slice(0,1000)});continue;}
  const id=it?.columnId;if(typeof id!=='string'||seen.has(id)||!ok(id))continue;seen.add(id);out.push({type:'question',columnId:id});
 }
 // Questions listed in columnIds but missing from items (old code added them): keep them, at the end.
 for(const id of ids)if(!seen.has(id)&&ok(id)){seen.add(id);out.push({type:'question',columnId:id});}
 return out;
}
export const questionIds=items=>arr(items).filter(i=>i.type==='question').map(i=>i.columnId);

// Move the item at `from` to position `to` (indexes in the list before the move). Returns a new list.
export function moveItem(items,from,to){
 const list=[...arr(items)];if(from<0||from>=list.length)return list;
 const [it]=list.splice(from,1);list.splice(Math.max(0,Math.min(to,list.length)),0,it);return list;
}

// New forms ask only the primary column (VIEW-24); people tick the rest.
export function defaultQuestionIds(sheet){const p=primaryColumn(sheet);return p&&askable(p)?[p.id]:arr(sheet?.columns).filter(askable).slice(0,1).map(c=>c.id);}

// Conditions may only depend on a question asked earlier. Returns [text] problems.
export function conditionProblems(form,sheet){
 const order=questionIds(formItems(form)),out=[],name=id=>arr(sheet?.columns).find(c=>c.id===id)?.name||'A question';
 for(const [id,c] of Object.entries(form?.conditions||{})){if(!c?.columnId||!order.includes(id))continue;const at=order.indexOf(c.columnId);
  if(at<0)out.push(`“${name(id)}” depends on a question that is no longer on the form.`);else if(at>order.indexOf(id))out.push(`“${name(id)}” can only depend on a question asked before it.`);}
 return out;
}

// Responses recorded through a form (rows created by it).
export const responseCount=(sheet,formId)=>arr(sheet?.rows).filter(r=>r?.source?.form===formId).length;

// A copy of a form for "Duplicate": new id, "(copy)" name, open, same questions and settings.
export function duplicateForm(form,{makeId,names=[]}){
 const copy=structuredClone(form);copy.id=makeId();
 const base=String(form.name||'Form').replace(/ \(copy(?: \d+)?\)$/,'');let name=base+' (copy)',n=2;
 while(names.includes(name))name=`${base} (copy ${n++})`;
 copy.name=name;copy.closed=false;delete copy.createdAt;return copy;
}

// ---- Branding ----
export const BRAND_KINDS=['logo','cover'];
export const BRAND_MIME=/^image\/(png|jpeg|webp|gif)$/;
export function brandFile(form,kind){const b=form?.brand?.[kind];return b&&typeof b.fileId==='string'&&/^[0-9a-f-]{36}$/.test(b.fileId)?b:null;}
export const brandUrl=(form,kind)=>{const b=brandFile(form,kind);return b?`/f/${encodeURIComponent(form.id)}?brand=${kind}&v=${b.fileId.slice(0,8)}`:'';};
// HTML for the top of the form card (the respondent page and the builder's preview use the same markup).
export function brandHTML(form,{src=brandUrl}={}){
 const cover=brandFile(form,'cover')?`<div class="form-cover"><img src="${esc(src(form,'cover'))}" alt=""></div>`:'';
 const logo=brandFile(form,'logo')?`<img class="form-logo" src="${esc(src(form,'logo'))}" alt="">`:'';
 return {cover,logo};
}

// ---- The respondent page ----
export const sectionHTML=it=>`<section class="form-section" data-section="${esc(it.id)}"><h2>${esc(it.title||'Section')}</h2>${it.description?`<p>${esc(it.description)}</p>`:''}</section>`;
// questions: [{id, html}] in the form's order. Sections are placed where the builder put them; a section
// with no question after it is left out.
export function withSections(form,questions){
 const byId=new Map(questions.map(q=>[q.id,q.html])),items=formItems(form),out=[];let pending=null;
 for(const it of items){if(it.type==='section'){pending=it;continue;}const html=byId.get(it.columnId);if(html==null)continue;if(pending){out.push(sectionHTML(pending));pending=null;}out.push(html);byId.delete(it.columnId);}
 for(const html of byId.values())out.push(html);
 return out.join('');
}
export const closedMessage=form=>String(form?.closedMessage||'').trim()||'This form isn’t accepting responses right now.';
export function closedPageHTML(sheet,form){
 const {cover,logo}=brandHTML(form);
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(form.name)} · closed</title><link rel="stylesheet" href="/form.css"></head><body>
<main class="form-shell"><section class="done form-closed">${cover}<div class="form-card-body">${logo}<p class="eyebrow">${esc(sheet.name)}</p><h1>${esc(form.name)}</h1><p class="closed-note" role="status">${esc(closedMessage(form))}</p></div></section></main></body></html>`;
}
export function assertFormOpen(form){if(form?.closed)throw Object.assign(Error(closedMessage(form)),{status:403,closed:true});}
