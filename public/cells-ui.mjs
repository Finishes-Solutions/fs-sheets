// Review 4 "cells" fixes, browser side (CEL-03, GRD-07).
//  - Inline errors: a value that can't be saved keeps its text, gets a red outline and one sentence on what to
//    type, right at the cell (grid) or under the field (row panel, forms). Enter / Tab / arrows don't leave a
//    grid cell that holds an unsaved bad value; Esc puts the saved value back.
//  - Row panel: every field that needs a fix is marked and listed at the top of the panel.
//  - Column editor: a colour per dropdown choice, previewed as a pill.
import {normalizeDate} from './date-values.mjs';
import {optionColorsHTML,optionTone} from './cells-format.mjs';

let checker=null;// (input) => throws when the grid cell's text can't be saved; set by app.js
export const cellsSetChecker=fn=>{checker=fn;};
const gridInput=el=>el?.matches?.('input.cell-input,textarea.cell-input')&&el.closest('td[data-grid-row]');
let tip=null,tipFor=null;
function placeTip(){if(!tip||!tipFor)return;if(!tipFor.isConnected){hideTip();return;}const td=tipFor.closest('td')||tipFor,r=td.getBoundingClientRect();tip.style.left=Math.max(8,Math.min(r.left,innerWidth-tip.offsetWidth-8))+'px';const below=r.bottom+4;tip.style.top=(below+tip.offsetHeight>innerHeight-8?r.top-tip.offsetHeight-4:below)+'px';}
function hideTip(){tip?.remove();tip=null;tipFor=null;}
function showTip(el,msg){hideTip();tip=document.createElement('div');tip.className='cell-error-tip';tip.setAttribute('role','alert');tip.id='cell-error-tip';tip.textContent=msg;(el.closest('dialog')||document.body).append(tip);tipFor=el;el.setAttribute('aria-describedby','cell-error-tip');placeTip();}
// Marks a field as needing a fix and says why. Returns true when shown inline (no toast needed).
export function cellsShowError(el,msg){
 if(!el||!el.isConnected)return false;
 el.setAttribute('aria-invalid','true');el.classList.add('cell-invalid');el.dataset.error=msg;
 if(gridInput(el)){el.closest('td')?.classList.add('cell-has-error');showTip(el,msg);return true;}
 const host=el.closest('.date-control')||el,label=el.closest('label,.field,fieldset')||host.parentElement;if(!label)return false;
 let note=label.querySelector(':scope > .field-error');if(!note){note=document.createElement('small');note.className='field-error';note.id='fe-'+Math.random().toString(36).slice(2,9);host.after(note);}
 note.textContent=msg;el.setAttribute('aria-describedby',note.id);return true;
}
export function cellsClearError(el){
 if(!el||!el.classList?.contains('cell-invalid'))return;
 el.removeAttribute('aria-invalid');el.classList.remove('cell-invalid');delete el.dataset.error;el.removeAttribute('aria-describedby');
 el.closest('td')?.classList.remove('cell-has-error');
 const label=el.closest('label,.field,fieldset');label?.querySelector(':scope > .field-error')?.remove();
 if(tipFor===el)hideTip();
}
// The reason a grid cell's text can't be saved, or '' when it can.
function problem(el){
 const v=el.value;if(v===(el.dataset.raw??'')||v===el.dataset.cancelValue)return '';
 try{if(el.dataset.dateKind&&!v.startsWith('='))normalizeDate(v,el.dataset.dateKind==='datetime-local');/* the picker turns shortcuts into dates on change */else checker?.(el);return '';}catch(e){return e.message;}
}
// Keyboard: runs before the grid's own handler (this module loads first).
window.addEventListener('keydown',e=>{
 if(e.isComposing||e.altKey||e.metaKey||e.ctrlKey)return;
 const el=e.target;
 if(gridInput(el)&&el.dataset.editing==='true'&&['Enter','Tab'].includes(e.key)){
  const msg=problem(el);if(msg){e.preventDefault();e.stopImmediatePropagation();cellsShowError(el,msg+' · Esc puts back the saved value.');}
  return;
 }
 if(gridInput(el)&&e.key==='Escape'){cellsClearError(el);return;}
 // A focused cell (not typing) that still shows an unsaved bad value: stay until it's fixed or undone.
 const td=el.closest?.('td[data-grid-row]');if(!td||el!==td)return;const bad=td.querySelector('.cell-invalid');if(!bad)return;
 if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();bad.value=bad.dataset.cancelValue??bad.dataset.raw??'';cellsClearError(bad);return;}
 if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter','Tab'].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();showTip(bad,(bad.dataset.error||'This value isn\'t saved.').replace(/ · Esc puts back the saved value\.$/,'')+' · Fix it, or press Esc to put back the saved value.');}
},true);
// Typing again clears the mark; leaving keeps it (the cell still shows what was typed, outlined in red).
document.addEventListener('input',e=>{const el=e.target;if(el?.classList?.contains('cell-invalid')){el.removeAttribute('aria-invalid');el.classList.remove('cell-invalid');el.closest('td')?.classList.remove('cell-has-error');if(tipFor===el)hideTip();const n=el.closest('label,.field,fieldset')?.querySelector(':scope > .field-error');if(n)n.remove();}},true);
document.addEventListener('scroll',()=>placeTip(),true);window.addEventListener('resize',()=>placeTip());
document.addEventListener('focusin',e=>{if(tip&&tipFor&&!tipFor.closest('td')?.contains(e.target))hideTip();});

// Row panel: mark each field that needs a fix and list them at the top. bad = [[column, message], …].
export function cellsPanelErrors(form,bad){
 if(!form)return;for(const el of form.querySelectorAll('.cell-invalid'))cellsClearError(el);form.querySelector('.panel-fix-list')?.remove();
 if(!bad.length)return;
 const items=[];for(const [c,msg] of bad){const el=form.querySelector(`[name="pd-${CSS.escape(c.id)}"]`)||form.querySelector(`[name^="pd-${CSS.escape(c.id)}-"]`);if(el){const m=msg.startsWith(c.name+': ')?msg.slice(c.name.length+2):msg;cellsShowError(el,m.charAt(0).toUpperCase()+m.slice(1)+(/[.!?]$/.test(m)?'':'.'));}items.push(`<li><button type="button" class="text-button" data-fix-field="${el?.name||''}">${escHTML(c.name)}</button></li>`);}
 form.insertAdjacentHTML('afterbegin',`<div class="panel-fix-list" role="alert"><b>${bad.length===1?'1 field needs':bad.length+' fields need'} a fix before this row can be saved</b><ul>${items.join('')}</ul></div>`);
 const first=form.querySelector('.cell-invalid');first?.scrollIntoView({block:'nearest'});
}
const escHTML=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-fix-field]');if(!b)return;const f=b.closest('form')?.querySelector(`[name="${CSS.escape(b.dataset.fixField)}"]`);if(f){f.focus();f.select?.();}});

// Column editor (GRD-07): keep the colour list in step with the typed choices, and preview each pill.
document.addEventListener('input',e=>{
 const box=e.target.closest?.('#modal-form')?.querySelector('#option-colors');if(!box||e.target.name!=='options')return;
 const chosen=JSON.parse(box.dataset.chosen||'{}');for(const s of box.querySelectorAll('select[data-option]'))chosen[s.dataset.option]=s.value;box.dataset.chosen=JSON.stringify(chosen);
 box.innerHTML=optionColorsHTML(String(e.target.value||'').split(',').map(x=>x.trim()).filter(Boolean),chosen);
});
document.addEventListener('change',e=>{const s=e.target.closest?.('#option-colors select[data-option]');if(!s)return;const pill=s.parentElement.querySelector('.option-pill');if(pill)pill.dataset.tone=s.value==='auto'?optionTone({},s.dataset.option):s.value;const box=s.closest('#option-colors'),chosen=JSON.parse(box.dataset.chosen||'{}');chosen[s.dataset.option]=s.value;box.dataset.chosen=JSON.stringify(chosen);});
