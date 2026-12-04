// Review 4 "cells" fixes (CEL-03, CEL-07, GRD-07, GRD-08, FLD-05): how grid cells read and look.
// Pure functions (no DOM) so they run in the browser and in node:test.
//  - cellsText / cellsEditText / cellsRawText: dates as 11/17/2026, times as "Dec 3 · 6:00 PM" in local time,
//    mentions as "@Greg Hanley", all on one line.
//  - optionTone / cellsToneAttr: dropdown pill colours, set per option in the column editor (optionColors),
//    otherwise an automatic guess from whole words ("Backordered" is amber, "Critical" is strong red).
//  - cellsFrozenCount / cellsFrozenWidths: the primary column (and an ID column next to it) frozen by default,
//    capped at about 45% of a narrow screen.
//  - cellsNumericCols: number, currency and numeric formula columns (right-aligned).
import {numericTypes,displayCell,percentEditText} from '../lib/columns.mjs';

// ---- Pill colours (GRD-07) ----
export const TONES=[['auto','Automatic'],['gray','Gray'],['green','Green'],['blue','Blue'],['amber','Amber'],['rose','Red'],['red','Strong red'],['purple','Purple']];
const TONE_KEYS=new Set(TONES.map(t=>t[0]).filter(t=>t!=='auto'));
// Whole words or phrases only, so "Slate grey", "High-gloss" or "Ordered" never pick up "late", "high" or "backordered".
const TONE_WORDS=[
 ['gray',['draft','not started','none','n/a','na','low','open','new','todo','to do','invited','normal','tbd']],
 ['red',['critical','urgent','emergency','blocked','overdue','stopped','stop work','severe','fail']],
 ['rose',['high','rejected','lost','late','failed','void','voided','cancelled','canceled','denied','declined','back-charge','backcharge','damaged','deficient','behind']],
 ['amber',['backordered','back-ordered','backorder','back order','delayed','pending','review','in review','ready for review','submitted','waiting','on hold','hold','revise','revise and resubmit','resubmit','requested','changes requested','medium','partial','partially','at risk','risk','needs info','estimating','quoted','awaiting']],
 ['green',['complete','completed','done','approved','closed','won','paid','delivered','accepted','answered','resolved','installed','passed','signed','received','finished','ok','verified','released']],
 ['blue',['in progress','progress','started','active','working','ordered','scheduled','underway','in production','shipped','fabricating','ongoing','assigned']]
];
const words=v=>String(v??'').toLowerCase().replace(/[^\p{L}\p{N}\s\-\/&']/gu,' ').split(/[\s\/&]+/).filter(Boolean);
export function guessTone(value){
 const w=words(value);if(!w.length||w.length>5)return 'gray';
 if(w[0]==='not'||w[0]==='no')return 'gray';
 const text=' '+w.join(' ')+' ';
 for(const [tone,list] of [TONE_WORDS[1],TONE_WORDS[2],TONE_WORDS[3],TONE_WORDS[4],TONE_WORDS[5],TONE_WORDS[0]])
  if(list.some(p=>text.includes(' '+p+' ')))return tone;
 return 'gray';
}
export function optionTone(c,value){
 const v=String(value??'');if(!v)return 'gray';
 const set=c?.optionColors?.[v];if(set&&TONE_KEYS.has(set))return set;
 return guessTone(v);
}
// Attributes for a grid <td>: pills for editable, read-only and locked dropdown cells alike.
export function cellsToneAttr(c,value){
 if(c?.type!=='select'&&c?.type!=='approval')return '';const v=Array.isArray(value)?value.join(', '):String(value??'');
 return `data-tone="${optionTone(c,v)}"${v?'':' data-empty=""'}`;
}
// CEL-07: approval cells show a short name next to the pill: "Marcus Bell" → "M. Bell".
export const shortName=n=>{const p=String(n??'').trim().split(/\s+/);return p.length>1&&!/@/.test(n)?`${p[0][0]}. ${p.at(-1)}`:String(n??'');};
// Old badge classes (board lanes, cards) know five colours.
export const cellsBadgeTone=v=>({red:'rose',purple:'blue'})[guessTone(v)]||guessTone(v);
// Column editor: the colour stored per option. Fields are optcolor-<index> in the order of the options list.
export function optionColorsFrom(f,options,existing){
 const has=Object.keys(f).some(k=>k.startsWith('optcolor-'));const out={};
 if(has){options.forEach((o,i)=>{const t=f['optcolor-'+i];if(t&&TONE_KEYS.has(t))out[o]=t;});}
 else for(const o of options){const t=existing?.optionColors?.[o];if(t&&TONE_KEYS.has(t))out[o]=t;}
 return {optionColors:out};
}
const escHTML=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function optionColorsHTML(options,chosen={}){
 if(!options.length)return '<p class="hint">Add choices above to give each one a colour.</p>';
 return options.map((o,i)=>{const pick=TONE_KEYS.has(chosen[o])?chosen[o]:'auto',auto=guessTone(o);
  return `<div class="option-color-row"><span class="option-pill" data-tone="${pick==='auto'?auto:pick}">${escHTML(o)}</span><select name="optcolor-${i}" data-option="${escHTML(o)}" aria-label="Colour for ${escHTML(o)}">${TONES.map(([t,l])=>`<option value="${t}"${t===pick?' selected':''}>${t==='auto'?`Automatic (${escHTML(TONES.find(x=>x[0]===auto)[1].toLowerCase())})`:l}</option>`).join('')}</select></div>`;}).join('');
}
export function optionColorsSection(existing){
 const opts=existing?.options||[];
 return `<fieldset class="option-colors"><legend>Choice colours</legend><div id="option-colors" data-chosen="${escHTML(JSON.stringify(existing?.optionColors||{}))}">${optionColorsHTML(opts,existing?.optionColors||{})}</div><p class="hint">Pills use these colours for everyone, including people with view-only access. Automatic picks a colour from the words.</p></fieldset>`;
}

// ---- Cell text (CEL-07) ----
const pad=n=>String(n).padStart(2,'0');
// A stored date in the column's chosen format (Format menu), or MM/DD/YYYY.
export const dateShown=(iso,fmt)=>fmt?displayCell(iso,{type:'date',dateFormat:fmt}):usDate(iso);
export function usDate(v){const m=String(v??'').match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?`${m[2]}/${m[3]}/${m[1]}`:String(v??'');}
const clock=(h,min)=>`${h%12||12}:${pad(min)} ${h<12?'AM':'PM'}`;
export function usDateTime(v){
 const s=String(v??'');const m=s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/);if(!m)return s;
 if(m[6]){const d=new Date(s);if(Number.isNaN(+d))return s;return `${pad(d.getMonth()+1)}/${pad(d.getDate())}/${d.getFullYear()} ${clock(d.getHours(),d.getMinutes())}`;}
 return `${m[2]}/${m[3]}/${m[1]} ${clock(Number(m[4]),Number(m[5]))}`;
}
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
// Created / Modified stamps: "Dec 3 · 6:00 PM" in local time; another year adds it ("Dec 3, 2025 · 6:00 PM").
export function stampText(v,now=new Date()){
 const d=new Date(v);if(!v||Number.isNaN(+d))return String(v??'');
 return `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear()!==now.getFullYear()?', '+d.getFullYear():''} · ${clock(d.getHours(),d.getMinutes())}`;
}
export const mentionText=t=>String(t??'').replace(/@\[([^\]\n]{1,80})\]/g,'@$1').replace(/\s+/g,' ').trim();
// What a cell shows when it is not being typed in.
export function cellsText(v,c){
 if(v===''||v==null)return '';
 if(typeof v==='string'&&v.startsWith('#'))return displayCell(v,c);
 switch(c?.type){
  case 'date':return typeof v==='string'&&!c.dateFormat?usDate(v):displayCell(v,c);// a format chosen in the Format menu wins
  case 'datetime':return typeof v==='string'?usDateTime(v):displayCell(v,c);
  case 'createdAt':case 'updatedAt':return stampText(v);
  case 'latestComment':return mentionText(v);
 }
 return displayCell(v,c);
}
// Full text for a hover title (stamps keep the exact time).
export function cellsTitle(v,c){
 if(v===''||v==null)return '';
 if(['createdAt','updatedAt'].includes(c?.type)){const d=new Date(v);return Number.isNaN(+d)?String(v):d.toLocaleString();}
 if(c?.type==='latestComment')return String(v).replace(/@\[([^\]\n]{1,80})\]/g,'@$1');
 return cellsText(v,c);
}
// The value an input shows (grid cell or row panel) before editing.
export function cellsEditText(v,c){
 if(['date','datetime'].includes(c?.type)&&typeof v==='string'&&!v.startsWith('='))return cellsText(v,c);
 return displayCell(v,c);
}
// The text an editor starts from (data-raw / row panel value): a stored formula stays a formula.
export function cellsRawText(c,raw){
 if(typeof raw==='string'&&raw.startsWith('='))return raw;
 if(c?.type==='percent')return percentEditText(raw??'');
 if(c?.type==='date'&&typeof raw==='string')return c.dateFormat?displayCell(raw,c):usDate(raw);
 if(c?.type==='datetime'&&typeof raw==='string')return usDateTime(raw);
 return raw??'';
}
// Date inputs that take US text: the picker reads data-date-kind and writes 11/17/2026 back (data-us-date).
export function cellsDateAttrs(c,raw){
 if(typeof raw==='string'&&raw.startsWith('='))return '';
 return c?.type==='date'?` data-date-kind="date" data-us-date=""${c.dateFormat?` data-date-format="${escHTML(c.dateFormat)}"`:''}`:c?.type==='datetime'?' data-date-kind="datetime-local" data-us-date=""':'';
}

// Row panel date field: US text with the app's picker, or (on phones, FLD-02) the native date input with ISO.
export function cellsPanelDate(c,v,phone=typeof matchMedia==='function'&&matchMedia('(max-width: 640px)').matches){
 const kind=c?.type==='datetime'?'datetime-local':'date';
 if(typeof v==='string'&&v.startsWith('='))return {value:v,type:'text',attrs:''};
 if(phone)return {value:kind==='date'?String(v??'').slice(0,10):String(v??'').slice(0,16),type:kind,attrs:''};
 return {value:cellsRawText(c,v),type:'text',attrs:cellsDateAttrs(c,v)};
}

// ---- Frozen columns (FLD-05) ----
const ID_NAME=/^(?:#|no\.?|num(?:ber)?|id|ref(?:erence)?(?:\s*#)?|item\s*(?:#|no\.?|id|number)|[a-z]{1,8}\s*#)$/i;
export const isIdColumn=c=>!!c&&(['autoNumber','itemId'].includes(c.type)||ID_NAME.test(String(c.name||'').trim()));
// Visible columns frozen on the left: the sheet's own choice (0 means none), or the primary column plus an
// ID column right after it.
export function cellsFrozenCount(s,visible){
 const n=s?.frozenColumns;
 if(Number.isInteger(n)&&n>=0)return Math.min(n,6,visible.length);
 if(!visible.length)return 0;
 return isIdColumn(visible[1])?2:1;
}
// Widths of the frozen columns. On narrow screens (under 1100 px) the frozen columns are kept to about 45% of
// the screen (less a little for the row tools) so other columns still have room; the ID column keeps 80 px and the
// wider columns give way first.
export function cellsFrozenWidths(frozen,{viewport=1440}={}){
 const out=new Map(),w=frozen.map(c=>c.width||150),total=w.reduce((a,b)=>a+b,0);
 const cap=viewport<1100?Math.max(180,Math.round(viewport*.45)-60):Infinity;
 if(total<=cap){frozen.forEach((c,i)=>out.set(c.id,w[i]));return out;}
 const floor=frozen.map((c,i)=>Math.min(w[i],isIdColumn(c)?80:72));
 let scaled=w.slice(),over=total-cap;
 while(over>0){const room=scaled.map((x,i)=>x-floor[i]),free=room.reduce((a,b)=>a+b,0);if(free<=0)break;const take=Math.min(over,free);scaled=scaled.map((x,i)=>x-Math.floor(take*room[i]/free));over=scaled.reduce((a,b)=>a+b,0)-cap;if(over>0&&over<frozen.length){const k=room.indexOf(Math.max(...room));scaled[k]-=over;over=0;}}
 frozen.forEach((c,i)=>out.set(c.id,scaled[i]));return out;
}

// ---- Number alignment (GRD-08) ----
// Columns whose values line up on the right: number types, numeric formats, quantities, and formula or rollup
// columns whose filled values are all numbers.
export function cellsNumericCols(s,visible,val){
 const out=new Set(),rows=(s?.rows||[]).slice(0,25);
 for(const c of visible){
  if(numericTypes.includes(c.type)&&c.type!=='rating'||c.numericFormat||c.type==='quantity'){out.add(c.id);continue;}
  if(c.formula||['formula','rollup'].includes(c.type)){let seen=0,ok=true;for(const r of rows){let v;try{v=val(s,r,c);}catch{v='';}if(v===''||v==null)continue;seen++;if(typeof v!=='number'){ok=false;break;}}if(ok&&seen)out.add(c.id);}
 }
 return out;
}
