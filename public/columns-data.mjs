// v0.14 Part H: browser side of the data column types (rollup, quantity, lookupSelect, approval):
// column settings, grid cells, row-detail fields, selection totals and CSV text. app.js calls these
// through one-line hooks; shared rules live in lib/columns-data.mjs.
import {accessRole} from './access-ui.mjs';// v0.14: the signed-in person's role on a sheet
import {shortName} from './cells-format.mjs';// review 4 cells: short approver name in the grid
import {DATA_TYPES,ROLLUP_AGGREGATES,STANDARD_UNITS,APPROVAL_STATUSES,unitsFor,quantityText,unitTotalsText,lookupOptions,lookupOptionValue,lookupStatus,lookupValue,approvalStatus,approversOf,canApprove,csvValue,ASK_FROM} from '../lib/columns-data.mjs';
export {csvValue};

let h={state:()=>null,calc:()=>null,val:()=>'',user:()=>null,esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))};
const CSS=`.approval-chip{display:inline-block;padding:1px 7px;border:1px solid #c7c7cc;border-radius:10px;font-size:12px;line-height:18px;color:#3a3a3c;background:#fff;white-space:nowrap}
.approval-chip[data-status="Approved"]{background:#1d1d1f;border-color:#1d1d1f;color:#fff}
.approval-chip[data-status="Rejected"]{text-decoration:line-through;border-color:#6b6b70}
.approval-chip[data-status="Changes requested"]{border-style:dashed;border-color:#6b6b70}
.approval-select[data-status="Approved"]{font-weight:600}
.approval-meta{display:block;font-size:10.5px;line-height:12px;color:#6b6b70;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lookup-warning{color:#b3261e;font-size:12px;margin-left:3px;cursor:help}
select.cell-input.lookup-missing{color:#6b6b70;font-style:italic}`;
export function initColumnsData(helpers){h={...h,...helpers};if(typeof document!=='undefined'&&!document.getElementById('columns-data-css')){const el=document.createElement('style');el.id='columns-data-css';el.textContent=CSS;document.head.append(el);}}
const esc=v=>h.esc(v);
const opt=(value,label=value,selected=false)=>`<option value="${esc(value)}" ${selected?'selected':''}>${esc(label)}</option>`;
const memo=new WeakMap();
// Live options per calculator (a new calculator is made whenever the workspace changes).
function optionsFor(c){const calc=h.calc(),state=h.state();if(!calc)return lookupOptions(state,c,h.val);let m=memo.get(calc);if(!m)memo.set(calc,m=new Map());const key=c.sourceSheetId+'|'+c.sourceColumnId;if(!m.has(key))m.set(key,lookupOptions(state,c,h.val));return m.get(key);}
const shortDate=at=>{const d=new Date(at);return Number.isNaN(+d)?'':d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});};
export const approvalMeta=raw=>raw&&typeof raw==='object'&&raw.by?`${raw.by}${raw.at?' · '+shortDate(raw.at):''}`:'';
// Client-side guess used only to simplify the UI; the server decides (lib/columns-data.mjs enforceApprovals).
function mayDecide(s,c){const user=h.user(),role=s.myRole||accessRole(s);/* v0.14: role from Part E */if(!user)return true;if(!role&&!approversOf(c).length)return true;return canApprove(c,{user,role});}// review 4 CEL-05: named approvers only, admins included

// ---- Column editor sections ----
export function dataColumnSettings(s,existing,section){
 const state=h.state(),others=state.sheets.filter(x=>x.id!==s.id),ex=existing||{};
 const select=(label,name,inner)=>`<label class="field">${esc(label)}<select name="${name}">${inner}</select></label>`;
 const grouped=(value,makeValue,selected)=>others.map(sh=>`<optgroup label="${esc(sh.name)}">${sh.columns.map(col=>opt(makeValue(sh,col),col.name,makeValue(sh,col)===selected)).join('')}</optgroup>`).join('');
 const rollupNames=[...new Set(others.flatMap(sh=>sh.columns.map(col=>col.name)))];
 return section('rollup',`${select('Connected column','rollupConnectionId',opt('','Choose a connected column')+s.columns.filter(c=>c.type==='connected').map(c=>opt(c.id,c.name,c.id===ex.connectionColumnId)).join(''))}${select('Field to roll up (from the linked rows)','rollupColumn',opt('','Choose a field')+(ex.rollupColumn&&!rollupNames.includes(ex.rollupColumn)?opt(ex.rollupColumn,ex.rollupColumn,true):'')+others.map(sh=>`<optgroup label="${esc(sh.name)}">${sh.columns.map(col=>opt(col.name,col.name,col.name===ex.rollupColumn)).join('')}</optgroup>`).join(''))}${select('Calculation','rollupAggregate',ROLLUP_AGGREGATES.map(([v,l])=>opt(v,l,v===(ex.rollupAggregate||'sum'))).join(''))}<p class="hint">Recalculates whenever the linked rows change. Deleted rows are skipped.</p>`)
 +section('quantity',`<div class="form-two">${select('Default unit','defaultUnit',opt('','No default unit',!ex.defaultUnit)+unitsFor(ex).map(u=>opt(u,u,u===ex.defaultUnit)).join(''))}<label class="field">Custom units (comma separated)<input name="customUnits" value="${esc((ex.units||[]).join(', '))}" placeholder="TON, GAL, LS"></label></div><p class="hint">Standard units: ${STANDARD_UNITS.join(', ')}. Type values such as 120 SF; a number alone uses the default unit. Selecting cells shows totals per unit.</p>`)
 +section('lookupSelect',`${select('Options come from','lookupSource',opt('','Choose a sheet column')+grouped('',(sh,col)=>sh.id+'|'+col.id,ex.sourceSheetId?ex.sourceSheetId+'|'+ex.sourceColumnId:''))}<p class="hint">The dropdown lists the current values of that column. A cell whose value disappears from the source shows a warning.</p>`)
 +section('approval',`<label class="field">Approvers (names or emails, comma separated)<input name="approvers" data-people-picker="multi" data-sheet="${esc(s.id)}" value="${esc(approversOf(ex).join(', '))}" placeholder="${esc((state.people||[]).slice(0,2).map(p=>p.name).join(', ')||'Ada Lovelace, bob@example.com')}"></label><p class="hint">Only the people named here can approve or request changes, whatever their access to the sheet (commenters included). Anyone who can edit can ask for approval, and the approvers are notified. With no one named, sheet owners decide. Only sheet owners can change this list.</p>`);
}

// ---- Grid cells ----
export function dataEditor(s,r,c,attrs){
 if(!DATA_TYPES.includes(c.type)||c.type==='rollup')return null;
 const raw=r.cells[c.id]??'',locked=!!r.locked||!!c.formula;if(typeof raw==='string'&&raw.startsWith('='))return null;
 if(c.type==='quantity'){const text=quantityText(c,raw);if(locked)return `<span class="formula-value" title="Locked row">${esc(text)||'—'}</span>`;return `<input class="cell-input quantity-input" ${attrs} type="text" value="${esc(text)}" data-raw="${esc(text)}" inputmode="decimal" placeholder="${esc(c.defaultUnit?'0 '+c.defaultUnit:'0 SF')}">`;}
 if(c.type==='lookupSelect'){const st=lookupStatus(h.state(),c,raw,h.val),warn=st.missing?`<span class="lookup-warning" title="${esc(st.message)}" aria-label="${esc(st.message)}">⚠</span>`:'';
  if(locked)return `<span class="formula-value">${esc(st.value)||'—'}</span>${warn}`;
  const options=optionsFor(c),current=lookupValue(raw);
  return `<select class="cell-input${st.missing?' lookup-missing':''}" ${attrs} ${st.missing?`title="${esc(st.message)}"`:''}>${opt('','—',!current)}${st.missing?opt(JSON.stringify(typeof raw==='object'?raw:{value:current,rowId:''}),current+' (not in source)',true):''}${options.map(o=>opt(lookupOptionValue(o),o.value,o.value===current)).join('')}</select>${warn}`;}
 if(c.type==='approval'){const status=approvalStatus(raw),meta=approvalMeta(raw),chip=`<span class="approval-chip" data-status="${esc(status)}">${esc(status)||'—'}</span>${meta?`<small class="approval-meta" title="${esc(status+' by '+meta+(raw.note?' · '+raw.note:''))}">${esc(shortName(raw.by))}</small>`:''}`;
  if(locked)return chip;const decide=mayDecide(s,c);if(!decide&&status&&!ASK_FROM.includes(status))return `<span title="Only ${esc(approversOf(c).join(', ')||'sheet owners')} can change this">${chip}</span>`;
  const choices=decide?APPROVAL_STATUSES:status?[status,'Pending']:['Pending'];
  return `<select class="cell-input approval-select" ${attrs} data-status="${esc(status)}">${opt('','—',!status)}${choices.map(x=>opt(x,x,x===status)).join('')}</select>${meta?`<small class="approval-meta" title="${esc(status+' by '+meta+(raw.note?' · '+raw.note:''))}">${esc(shortName(raw.by))}</small>`:''}`;}
 return null;
}

// ---- Row detail fields ----
export function dataCellField(s,r,c,name){
 if(!DATA_TYPES.includes(c.type)||c.type==='rollup'||r.locked||c.formula)return null;
 const raw=r.cells[c.id]??'',label=t=>`<label class="field">${esc(t)}`;
 if(c.type==='quantity')return `${label(c.name)}<input name="${esc(name)}" value="${esc(quantityText(c,raw))}" inputmode="decimal" list="${esc(name)}-units" placeholder="120 ${esc(c.defaultUnit||'SF')}"></label><datalist id="${esc(name)}-units">${unitsFor(c).map(u=>opt('1 '+u)).join('')}</datalist>`;
 if(c.type==='lookupSelect'){const st=lookupStatus(h.state(),c,raw,h.val),current=lookupValue(raw);return `${label(c.name)}<select name="${esc(name)}">${opt('','—',!current)}${st.missing?opt(JSON.stringify(typeof raw==='object'?raw:{value:current,rowId:''}),current+' (not in source)',true):''}${optionsFor(c).map(o=>opt(lookupOptionValue(o),o.value,o.value===current)).join('')}</select>${st.missing?`<small class="lookup-warning">⚠ ${esc(st.message)}</small>`:''}</label>`;}
 if(c.type==='approval'){const status=approvalStatus(raw),meta=approvalMeta(raw),choices=mayDecide(s,c)?APPROVAL_STATUSES:status&&!ASK_FROM.includes(status)?[status]:status?[status,'Pending']:['Pending'];return `<fieldset class="rich-field"><legend>${esc(c.name)}</legend>${label('Status')}<select name="${esc(name)}">${opt('','—',!status)}${choices.map(x=>opt(x,x,x===status)).join('')}</select></label>${label('Note (optional)')}<input name="${esc(name)}-note" maxlength="500" value="${esc(typeof raw==='object'?raw.note||'':'')}"></label>${meta?`<small class="hint">${esc(status)} by ${esc(meta)}</small>`:''}<small class="hint">Approvers: ${esc(approversOf(c).join(', ')||'sheet owners')}${mayDecide(s,c)?'':' · you can ask them for approval'}</small></fieldset>`;}
 return null;
}
// Returns undefined when the column is not a data type (app.js then reads the field itself).
export function readDataCellField(c,name,f){
 if(!DATA_TYPES.includes(c.type))return undefined;
 if(c.type==='approval'){const status=f[name]||'';return status?{status,note:String(f[name+'-note']||'').trim()}:'';}
 return f[name]??'';
}

// ---- Selection summary: totals per unit when every selected column is a quantity ----
export function dataSelectionSummary(s,range){
 if(!range?.columns?.length||!range.columns.every(c=>c.type==='quantity'))return null;
 const raws=[];for(const r of range.rows)for(const c of range.columns)raws.push([c,r.cells[c.id]]);
 const byCol=new Map();for(const [c,v] of raws){if(!byCol.has(c))byCol.set(c,[]);byCol.get(c).push(v);}
 const text=[...byCol].map(([c,vs])=>unitTotalsText(c,vs)).filter(Boolean).join(' · ');const count=raws.filter(([,v])=>v!==''&&v!=null).length;
 return text?` · Totals ${text} · Count ${count.toLocaleString()}`:'';
}
