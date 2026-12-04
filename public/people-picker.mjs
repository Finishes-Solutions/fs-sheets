// Review 4 (CEL-04, CEL-06, FRM-05): the one people picker. An inline suggestion list under a text
// box that filters as you type and lists only active people who can open the sheet (name and role,
// from GET /api/people). Used by comment @mentions, People and Contact cells, proof reviewers and form
// Contact questions.
//
// Any input or textarea with data-people-picker="mention|single|multi" (plus data-sheet="<sheet id>"
// or data-form="<form id>") gets the picker when it is first focused; attachPicker() does it directly.
//   mention: after "@", inserts "@Full Name " (stored as @[Full Name], see lib/people.mjs encodeMentions)
//   single:  the box holds one person's name (Contact cells and questions; an email stays allowed)
//   multi:   comma-separated names (People cells, proof reviewers)
import {matchPeople,roleLabel,mentionQuery,insertMention,lc} from '/lib/people.mjs';


let styled=false;
function style(){if(styled||typeof document==='undefined')return;styled=true;if(document.getElementById('people-picker-css'))return;const el=document.createElement('link');el.id='people-picker-css';el.rel='stylesheet';el.href='/people-picker.css';document.head.append(el);}

// ---- people lists (cached per sheet or form for the page's life; refreshed after a minute) ----
const cache=new Map();
export function loadPeople({sheetId='',formId='',fallback=null}={}){
 const key=sheetId?'s:'+sheetId:formId?'f:'+formId:'';if(!key)return Promise.resolve(fallback?.()||[]);
 const hit=cache.get(key);if(hit&&Date.now()-hit.at<60000)return hit.promise;
 const promise=fetch('/api/people?'+(sheetId?'sheetId='+encodeURIComponent(sheetId):'formId='+encodeURIComponent(formId)),{credentials:'same-origin',headers:{Accept:'application/json'}})
  .then(r=>r.ok?r.json():Promise.reject(Error(String(r.status)))).then(x=>Array.isArray(x.people)?x.people:[])
  .catch(()=>fallback?.()||[]);
 const entry={at:Date.now(),promise,list:null};promise.then(l=>{entry.list=l;});cache.set(key,entry);return promise;
}
// The list already loaded for a sheet (or null), for code that needs it synchronously.
export const peopleNow=sheetId=>cache.get('s:'+sheetId)?.list||null;
export const clearPeople=()=>cache.clear();
export const initials=name=>String(name||'?').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'?';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// ---- the suggestion list ----
let list=null,current=null;// current: {input, opts, items, active}
function listEl(){style();if(list&&list.isConnected)return list;list=document.createElement('ul');list.className='pp-list';list.id='people-picker-list';list.setAttribute('role','listbox');list.hidden=true;
 list.addEventListener('mousedown',e=>{e.preventDefault();const li=e.target.closest('.pp-opt');if(li&&current)choose(Number(li.dataset.i));});
 // Inside an open <dialog>, the list must live in the dialog's top layer to show above it.
 document.body.append(list);return list;}
function hide(){if(list)list.hidden=true;if(current?.input)current.input.setAttribute('aria-expanded','false');current=null;}
function place(input){const el=listEl(),host=input.closest('dialog[open]')||document.body;if(el.parentElement!==host)host.append(el);
 const b=input.getBoundingClientRect(),vh=window.innerHeight,below=vh-b.bottom,h=Math.min(el.scrollHeight||200,300);
 el.style.left=Math.max(8,Math.min(b.left,window.innerWidth-Math.max(220,b.width)-8))+'px';el.style.minWidth=Math.max(220,Math.min(b.width,360))+'px';
 if(below<h+12&&b.top>below){el.style.top='';el.style.bottom=(vh-b.top+4)+'px';}else{el.style.bottom='';el.style.top=(b.bottom+4)+'px';}}
function queryFor(input,mode){const v=input.value,caret=input.selectionStart??v.length;
 if(mode==='mention')return mentionQuery(v.slice(0,caret));
 if(mode==='multi'){const before=v.slice(0,caret),i=before.lastIndexOf(',');return before.slice(i+1).trimStart();}
 return v.trim();}
function render(){const el=listEl(),{items,active,query,opts}=current;
 el.innerHTML=items.length?items.map((p,i)=>`<li class="pp-opt" role="option" id="pp-opt-${i}" data-i="${i}" aria-selected="${i===active}"><span class="pp-avatar" aria-hidden="true">${esc(initials(p.name))}</span><span class="pp-name">${esc(p.name)}</span>${p.role?`<span class="pp-role">${esc(roleLabel(p.role))}</span>`:''}</li>`).join('')
  :`<li class="pp-empty" role="presentation">${query?`No one who can open this sheet matches “${esc(query)}”.${opts.mode==='single'?' You can type an email address instead.':''}`:'No one to suggest.'}</li>`;
 el.hidden=false;current.input.setAttribute('aria-expanded','true');current.input.setAttribute('aria-controls','people-picker-list');
 if(items.length)current.input.setAttribute('aria-activedescendant','pp-opt-'+active);else current.input.removeAttribute('aria-activedescendant');
 place(current.input);}
async function update(input,opts,{force=false}={}){
 const query=queryFor(input,opts.mode);
 if(query==null||(!force&&opts.mode!=='mention'&&!query)){if(current?.input===input)hide();return;}
 const people=await opts.source();if(document.activeElement!==input)return;
 const exclude=opts.mode==='multi'?input.value.split(',').map(x=>x.trim()).filter(x=>x&&lc(x)!==lc(query)):[];
 const items=matchPeople(people,query,{limit:8,exclude});
 if(!items.length&&!query&&opts.mode!=='mention'){hide();return;}
 // An exact, complete single value needs no list.
 if(opts.mode==='single'&&items.length===1&&lc(items[0].name)===lc(query)){hide();return;}
 current={input,opts,items,active:0,query};render();}
function choose(i){const c=current;if(!c)return;const p=c.items[i];if(!p)return;const {input,opts}=c;
 if(opts.mode==='mention'){const caret=input.selectionStart??input.value.length,{text,caret:at}=insertMention(input.value,caret,p.name);input.value=text;input.setSelectionRange(at,at);}
 else if(opts.mode==='multi'){const caret=input.selectionStart??input.value.length,before=input.value.slice(0,caret),after=input.value.slice(caret),i2=before.lastIndexOf(',');const prefix=i2<0?'':before.slice(0,i2+1).replace(/^[\s,]+/,''),head=(prefix?prefix+' ':'')+p.name+', ';const tail=after.replace(/^[^,]*,?\s*/,'');input.value=(head+tail).replace(/,\s*$/,tail?'':', ');input.setSelectionRange(head.length,head.length);}
 else input.value=p.name;
 hide();input.dispatchEvent(new Event('input',{bubbles:true}));
 if(opts.mode==='single')input.dispatchEvent(new Event('change',{bubbles:true}));
 opts.onPick?.(p,input);input.focus();}

export function attachPicker(input,{mode='single',source,onPick}={}){
 if(!input||input._peoplePicker)return;const opts={mode,source:source||(()=>loadPeople({sheetId:input.dataset.sheet,formId:input.dataset.form})),onPick};input._peoplePicker=opts;
 input.setAttribute('autocomplete','off');if(!input.hasAttribute('role')&&input.tagName==='INPUT')input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');
 style();opts.source();// start loading now
 input.addEventListener('input',e=>{if(e.isTrusted||!current)update(input,opts);});
 input.addEventListener('click',()=>{if(mode==='mention')update(input,opts);});
 input.addEventListener('blur',()=>setTimeout(()=>{if(current?.input===input&&document.activeElement!==input)hide();},120));
 opts.keydown=e=>{
  if(e.key==='ArrowDown'&&!current){e.preventDefault();e.stopPropagation();update(input,opts,{force:true});return;}
  if(!current||current.input!==input)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();e.stopPropagation();if(!current.items.length)return;current.active=(current.active+(e.key==='ArrowDown'?1:-1)+current.items.length)%current.items.length;render();return;}
  if((e.key==='Enter'&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey)||e.key==='Tab'){if(current.items.length){e.preventDefault();e.stopPropagation();choose(current.active);}else if(e.key==='Enter'&&mode==='mention')hide();return;}
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hide();}
 };
}
if(typeof document!=='undefined'){
 document.addEventListener('focusin',e=>{const el=e.target?.closest?.('[data-people-picker]');if(el&&!el._peoplePicker)attachPicker(el,{mode:el.dataset.peoplePicker});});
 // Keys go to the picker before the grid's or a dialog's own shortcuts (window capture runs first).
 window.addEventListener('keydown',e=>{const o=e.target?._peoplePicker;if(o?.keydown)o.keydown(e);},true);
 window.addEventListener('resize',()=>{if(current)place(current.input);});
 document.addEventListener('scroll',e=>{if(current&&!list?.contains(e.target))place(current.input);},true);
}
