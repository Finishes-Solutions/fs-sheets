// Shared typed-cell contract. Display values remain useful to formulas and reports.
import {DATA_TYPES,parseDataCell,validDataCell,dataCellValue,displayDataCell} from './columns-data.mjs';// v0.14 columns-data
import {isFieldType,fieldParse,fieldValidate,fieldValue,fieldDisplay} from './columns-field.mjs';// v0.14 columns-field
export const columnTypes = [
 ['text','Text / number'],['longText','Long text'],['number','Number'],['currency','Currency'],['percent','Percent'],['date','Date'],['datetime','Date and time'],['checkbox','Checkbox'],['select','Dropdown / status'],['multiselect','Multi-select dropdown'],['contact','Contact'],['people','People / multiple contacts'],['symbol','Symbols'],['itemId','Item ID'],['autoNumber','Auto-number'],['timeline','Timeline'],['connected','Connected sheet'],['link','Link'],['location','Location'],['email','Email'],['phone','Phone'],['rating','Rating'],['tags','Tags'],['duration','Duration (days)'],['createdAt','Created date'],['createdBy','Created by'],['updatedAt','Modified date'],['updatedBy','Modified by'],['formula','Formula'],['files','Files / row attachments'],['latestComment','Latest comment'],['mirror','Mirror'],['dependency','Dependencies'],['timeTracking','Time tracking'],['worldClock','World clock'],['country','Country'],['color','Color picker'],['vote','Vote'],['button','Button'],['week','Week'],['progress','Progress tracking']
,['rollup','Rollup'] // v0.14 columns-data
,['quantity','Quantity with unit'] // v0.14 columns-data
,['lookupSelect','Dropdown from another sheet'] // v0.14 columns-data
,['approval','Approval status'] // v0.14 columns-data
 ,['image','Photo / image'],['signature','Signature'],['time','Time of day'],['hours','Hours (h:mm)'],['barcode','Barcode / QR'] // v0.14 columns-field
];
for(const t of columnTypes){if(t[0]==='files')t[1]='Row attachments (all files)';if(t[0]==='image')t[1]='Files';}// v0.15 files: the Files column is the editable `image` type now
export const systemTypes = ['itemId','autoNumber','createdAt','createdBy','updatedAt','updatedBy','files','latestComment','mirror','progress'];
systemTypes.push('rollup');// v0.14 columns-data: rollups are calculated, read-only
export const richTypes = ['longText','multiselect','people','tags','timeline','connected','link','location','dependency','timeTracking','worldClock','country','color','vote','button','week'];
export const numericTypes = ['number','currency','percent','rating','duration'];
// ROW-01: the text an editor shows for a stored percent (0.25 → "25%"), so saving it unchanged keeps the value.
export const percentEditText=v=>typeof v==='number'&&Number.isFinite(v)?String(+(v*100).toPrecision(12))+'%':v;
export const isReadOnly = c => !!c.formula || systemTypes.includes(c.type) || c.type==='formula';
const blank = v => v==null||v==='';
export function parseCell(c,v){
 if(blank(v))return c.type==='checkbox'?false:'';
 if(typeof v==='string'&&v.startsWith('=')&&!systemTypes.includes(c.type))return v;
 if(DATA_TYPES.includes(c.type))return parseDataCell(c,v);// v0.14 columns-data
 if(isFieldType(c.type))return fieldParse(c,v);// v0.14 columns-field
 if(c.numericFormat&&typeof v==='string'){let text=v.trim(),negative=/^\(.*\)$/.test(text);if(negative)text=text.slice(1,-1);const percent=text.endsWith('%');text=text.replace(/^[$£€]\s*/,'').replace(/%$/,'');if(/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+|\d*\.\d+)(?:\.\d+)?$/.test(text)){const n=Number(text.replaceAll(',',''))*(negative?-1:1);return percent?n/100:n;}}
 if(c.type==='duration'&&typeof v==='string'&&!Number.isFinite(Number(v))){let total=0,rest=v.trim().toLowerCase();const pieces=[...rest.matchAll(DURATION_PIECE)];if(!pieces.length||rest.replace(DURATION_PIECE,'').replace(/[\s,]+|\band\b/g,'').trim())throw Error('Use a number of days or units such as 2d 4h or 2 days');for(const [,n,word] of pieces)total+=Number(n)*({w:c.workDaysPerWeek||5,d:1,h:1/(c.hoursPerDay||8),m:1/((c.hoursPerDay||8)*60)})[durationUnit(word)];if(total<0)throw Error('Duration must be nonnegative');return total;}
 // ROW-01: typing a percent: "25%" and "25" both mean 25 %; a bare value from -1 to 1 (0.25) is a fraction, as stored. Same rule as paste.
 if(c.type==='percent'&&typeof v==='string'){let t=v.trim().replaceAll(',',''),neg=/^\(.*\)$/.test(t);if(neg)t=t.slice(1,-1).trim();const pct=t.endsWith('%');if(pct)t=t.slice(0,-1).trim();const n=Number(t);if(t===''||!Number.isFinite(n))throw Error(`${c.name}: enter a number, e.g. 25 or 25%`);const out=pct||Math.abs(n)>1?+(n/100).toPrecision(15):n;return neg?-out:out;}
 if(numericTypes.includes(c.type)){const n=typeof v==='string'?numberFromText(v):Number(v);if(!Number.isFinite(n))throw Error(`${c.name}: enter a number`+(c.type==='currency'?', e.g. 1,234.50':c.type==='number'?', e.g. 1,234':''));if(c.type==='rating'&&(n<0||n>5))throw Error('Rating must be between 0 and 5');return n;}
 if((c.type==='date'||c.type==='datetime')&&typeof v==='string')return dateFromText(c,v);// CEL-03: 12/25/2026, 12/25/2026 2:30 PM
 if(c.type==='checkbox')return v===true||/^(true|yes|1|on)$/i.test(String(v));
 if(['people','tags','multiselect'].includes(c.type))return [...new Set((Array.isArray(v)?v:String(v).split(',')).map(x=>String(x).trim()).filter(Boolean))];
 if(c.type==='vote')return Array.isArray(v)?v:String(v).split(',').map(x=>x.trim()).filter(Boolean);
 if(c.type==='button')return typeof v==='object'?v:{url:String(v),label:'Open'};
 if(c.type==='dependency'){if(!Array.isArray(v))throw Error('Choose predecessor rows with the dependency editor');return v;}
 if(c.type==='timeTracking'){if(typeof v!=='object')throw Error('Use the time tracking controls');return v;}
 if(c.type==='week'){if(typeof v==='object')return v;const m=String(v).match(/^(\d{4})-W(\d{2})$/);if(!m||Number(m[2])<1||Number(m[2])>53)throw Error('Choose an ISO week');const jan=new Date(Date.UTC(Number(m[1]),0,4)),start=new Date(+jan-((jan.getUTCDay()+6)%7)*864e5+(Number(m[2])-1)*7*864e5);if(new Date(+start+3*864e5).getUTCFullYear()!==Number(m[1]))throw Error('Choose a valid ISO week for that year');return {start:start.toISOString().slice(0,10),end:new Date(+start+6*864e5).toISOString().slice(0,10)};}
 if(c.type==='timeline'){if(typeof v==='object')return v;const [start,end]=String(v).split(/\s*\.\.\s*/);return {start:start||'',end:end||''};}
 if(c.type==='link')return typeof v==='object'?v:{url:String(v),label:''};
 if(c.type==='location')return typeof v==='object'?v:{address:String(v),lat:'',lng:''};
 if(c.type==='connected'){if(!Array.isArray(v))throw Error('Choose connected rows using the cell picker');return v;}
 return String(v);
}
export function validateCell(c,v){
 if(blank(v))return;
 if(typeof v==='string'&&v.startsWith('='))return;
 if(DATA_TYPES.includes(c.type)){if(!validDataCell(c,v))throw Error(`Invalid ${c.name} value (${c.type})`);return;}// v0.14 columns-data
 if(isFieldType(c.type))return fieldValidate(c,v);// v0.14 columns-field
 const strings=a=>Array.isArray(a)&&a.length<=100&&a.every(x=>typeof x==='string'&&x.length<=1000);
 const day=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 let ok=true;
 if(numericTypes.includes(c.type))ok=typeof v==='number'&&Number.isFinite(v)&&(c.type!=='rating'||(v>=0&&v<=5));
 else if(c.type==='checkbox')ok=typeof v==='boolean';
 else if(c.type==='date')ok=day(v);
 else if(c.type==='datetime')ok=typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(v)&&day(v.slice(0,10))&&!Number.isNaN(Date.parse(v));
 else if(['people','tags','multiselect'].includes(c.type))ok=strings(v);
 else if(c.type==='vote')ok=strings(v)&&new Set(v).size===v.length;
 else if(c.type==='dependency')ok=Array.isArray(v)&&v.length<=100&&v.every(x=>x&&typeof x.rowId==='string'&&['FS','SS','FF','SF'].includes(x.type)&&Number.isFinite(x.lag)&&Math.abs(x.lag)<=10000);
 else if(c.type==='timeTracking')ok=v&&typeof v==='object'&&Number.isFinite(v.totalSeconds)&&v.totalSeconds>=0&&(!v.runningSince||!Number.isNaN(Date.parse(v.runningSince)))&&Array.isArray(v.sessions)&&v.sessions.length<=1000&&v.sessions.every(x=>x&&typeof x.start==='string'&&typeof x.end==='string'&&!Number.isNaN(Date.parse(x.start))&&!Number.isNaN(Date.parse(x.end))&&Number.isFinite(x.seconds)&&x.seconds>=0);
 else if(c.type==='worldClock'){try{new Intl.DateTimeFormat('en-US',{timeZone:v});ok=typeof v==='string';}catch{ok=false;}}
 else if(c.type==='color')ok=typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
 else if(c.type==='country')ok=typeof v==='string'&&v.length<=120;
 else if(c.type==='week')ok=v&&day(v.start)&&day(v.end)&&(Date.parse(v.end)-Date.parse(v.start))===6*864e5&&new Date(v.start).getUTCDay()===1;
 else if(c.type==='button')ok=v&&typeof v.url==='string'&&/^https?:\/\//i.test(v.url)&&typeof v.label==='string';
 else if(c.type==='timeline')ok=v&&typeof v==='object'&&!Array.isArray(v)&&day(v.start)&&day(v.end)&&v.end>=v.start;
 else if(c.type==='link')ok=v&&typeof v.url==='string'&&/^https?:\/\//i.test(v.url)&&typeof v.label==='string';
 else if(c.type==='location')ok=v&&typeof v.address==='string'&&['lat','lng'].every(k=>v[k]===''||(typeof v[k]==='number'&&Number.isFinite(v[k])&&Math.abs(v[k])<=(k==='lat'?90:180)));
 else if(c.type==='connected')ok=Array.isArray(v)&&v.length<=100&&v.every(x=>x&&typeof x.sheetId==='string'&&typeof x.rowId==='string');
 else ok=['string','number','boolean'].includes(typeof v);
 if(!ok)throw Error(`Invalid ${c.name} value (${c.type})`);
 if(c.type==='connected'&&c.connectionMultiple===false&&v.length>1)throw Error(`${c.name} links to one row only`);// TBX-08
}
export function cellValue(state,s,r,c){
 const v=r.cells[c.id]??'';
 if(typeof v==='string'&&v.startsWith('=')&&!systemTypes.includes(c.type))return v;
 if(DATA_TYPES.includes(c.type))return dataCellValue(c,v);// v0.14 columns-data: quantity→number, dropdown→value, approval→status
 if(isFieldType(c.type))return fieldValue(state,s,r,c,v);// v0.14 columns-field
 switch(c.type){
 case 'itemId':return r.id;
 case 'autoNumber':return r.itemNumber==null?'':`${c.prefix||''}${String(r.itemNumber).padStart(c.digits||1,'0')}`;
 case 'createdAt':case 'updatedAt':return r[c.type]||'';
 case 'createdBy':case 'updatedBy':return r[c.type]||'Local';
 case 'latestComment':return r.comments?.at(-1)?.text||'';
 case 'files':return (r.attachments||[]).map(a=>a.name).join(', ');
 case 'connected':return Array.isArray(v)?v.map(ref=>{const sh=state.sheets.find(x=>x.id===ref.sheetId),row=sh?.rows.find(x=>x.id===ref.rowId),shown=(c.connectionShowColumnId&&sh?.columns.find(x=>x.id===c.connectionShowColumnId))||sh?.columns[0];/* TBX-08: the column chosen under Connection */return row?String(row.cells[shown.id]||'Untitled'):'[Deleted row]';}).join(', '):'';
 case 'timeTracking':return v&&typeof v==='object'?v.totalSeconds+(v.runningSince?Math.max(0,(Date.now()-Date.parse(v.runningSince))/1000):0):0;
 case 'vote':return Array.isArray(v)?v.length:0;
 case 'button':return v?.label||v?.url||'';
 case 'dependency':return Array.isArray(v)?v.map(ref=>{const i=s.rows.findIndex(row=>row.id===ref.rowId);return i<0?'[Deleted row]':`${i+1}${ref.type}${ref.lag?` ${ref.lag>0?'+':''}${ref.lag}d`:''}`;}).join(', '):'';
 case 'week':return v&&typeof v==='object'?`Week of ${v.start}`:'';
 case 'worldClock':return v?`${new Intl.DateTimeFormat(undefined,{timeZone:v,hour:'2-digit',minute:'2-digit'}).format(new Date())} · ${v}`:'';
 case 'timeline':return v&&typeof v==='object'?`${v.start} → ${v.end}`:v;
 case 'link':return v&&typeof v==='object'?v.label||v.url:v;
 case 'location':return v&&typeof v==='object'?v.address:v;
 default:return Array.isArray(v)?v.join(', '):v;
 }
}
// TBX-08: a column's number format (Format menu: $, %, 1,000, decimals) and date format.
export const DATE_FORMATS=[['','03/04/2026 (standard)'],['iso','2026-03-04'],['short','Mar 4, 2026'],['day','4 Mar 2026']];// CEL-07: the grid's standard is MM/DD/YYYY
const MONTH_SHORT=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function formatChoice(v,c){
 if(c.type==='date'&&c.dateFormat&&typeof v==='string'){const m=v.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return null;const [,y,mo,d]=m;
  return c.dateFormat==='us'?`${mo}/${d}/${y}`:c.dateFormat==='iso'?v:c.dateFormat==='short'?`${MONTH_SHORT[mo-1]} ${Number(d)}, ${y}`:c.dateFormat==='day'?`${Number(d)} ${MONTH_SHORT[mo-1]} ${y}`:null;}
 const dp=Number.isInteger(c.decimals)&&c.decimals>=0&&c.decimals<=6?c.decimals:null;
 if(typeof v!=='number'||!Number.isFinite(v)||(dp==null&&c.thousands!==false))return null;
 const kind=c.numericFormat||(['currency','percent','number'].includes(c.type)?c.type:null);if(!kind)return null;
 const opts={useGrouping:c.thousands!==false,...(dp==null?{}:{minimumFractionDigits:dp,maximumFractionDigits:dp})};
 if(kind==='currency')return new Intl.NumberFormat('en-US',{style:'currency',currency:c.currency||'USD',...(dp==null?{maximumFractionDigits:2}:{}),...opts}).format(v);
 if(kind==='percent')return new Intl.NumberFormat('en-US',{style:'percent',...(dp==null?{maximumFractionDigits:2}:{}),...opts}).format(v);
 return new Intl.NumberFormat('en-US',{...(dp==null?{maximumFractionDigits:4}:{}),...opts}).format(v);
}
export function displayCell(v,c){
 if(v===''||v==null)return '';
 {const d=displayDataCell(v,c);if(d!=null)return d;}// v0.14 columns-data: quantity shows its unit
 if(isFieldType(c.type))return fieldDisplay(v,c);// v0.14 columns-field
 {const d=formatChoice(v,c);if(d!=null)return d;}// TBX-08: decimals, thousands and date formats set from the Format menu
 if(c.numericFormat&&typeof v==='number'){if(c.numericFormat==='number')return new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(v);return new Intl.NumberFormat('en-US',c.numericFormat==='percent'?{style:'percent',maximumFractionDigits:2}:{style:'currency',currency:c.currency||'USD',maximumFractionDigits:2}).format(v);}
 if(c.type==='timeTracking'&&Number.isFinite(Number(v))){const n=Math.floor(Number(v));return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,'0')).join(':');}
 if(c.type==='progress'&&Number.isFinite(Number(v)))return Math.round(Number(v)*100)+'%';
 if(c.type==='currency'&&Number.isFinite(Number(v)))return new Intl.NumberFormat(undefined,{style:'currency',currency:c.currency||'USD'}).format(Number(v));
 if(c.type==='percent'&&Number.isFinite(Number(v)))return new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:2}).format(Number(v));
 if(c.type==='rating'&&Number.isFinite(Number(v)))return '★'.repeat(Math.round(Number(v)))+'☆'.repeat(5-Math.round(Number(v)));
 // Display only: hide binary floating-point noise (0.1+0.2) at Excel's 15 significant digits. Stored values are untouched.
 if(typeof v==='number'&&Number.isFinite(v)&&!Number.isInteger(v))return String(Number(v.toPrecision(15)));
 return String(v);
}

// CEL-03: what people type, read the way cells display it. "$1,234.50", "(1,200)", "-$5" → numbers; "2 days", "3 hrs" → durations;
// "12/25/2026", "12/25/2026 2:30 PM", "2026-12-25 14:30" → stored ISO dates (date-time without a zone, as the picker stores it).
const DURATION_PIECE=/([+-]?\d+(?:\.\d+)?)\s*(weeks?|wks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m)\b/g;
const durationUnit=w=>w[0]==='w'?'w':w[0]==='d'?'d':w[0]==='h'?'h':'m';
export function numberFromText(text){
 let t=String(text).trim().replace(/\s+/g,'');if(!t)return NaN;let neg=false;
 if(/^\(.*\)$/.test(t)){neg=true;t=t.slice(1,-1);}
 if(/^-/.test(t)){neg=!neg;t=t.slice(1);}
 const bare=t.replace(/^(?:[$£€]|USD|CAD|EUR|GBP|AUD)/i,'');if(bare!==t&&/^-/.test(bare)){neg=!neg;t=bare.slice(1);}else t=bare;
 t=t.replace(/(?:[$£€]|USD|CAD|EUR|GBP|AUD)$/i,'');if(t.startsWith('+'))t=t.slice(1);
 if(!/^(?:\d{1,3}(?:,\d{3})+|\d+|)(?:\.\d+)?$/.test(t)||t===''||t==='.')return NaN;
 const n=Number(t.replaceAll(',',''));return neg?-n:n;
}
const pad2=n=>String(n).padStart(2,'0');
export function dateFromText(c,text){
 let t=String(text).trim();if(!t)return '';const withTime=c.type==='datetime';
 {const mn=t.match(/^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i)||null,dn=mn?null:t.match(/^(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i);const [mon,dd,yy]=mn?[mn[1],mn[2],mn[3]]:dn?[dn[2],dn[1],dn[3]]:[];const mi=mon?['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(mon.slice(0,3).toLowerCase()):-1;if(mi>=0)t=`${mi+1}/${dd}/${yy}`;}// TBX-08 formats: "Mar 4, 2026", "4 Mar 2026"
 if(/^\d{4}-\d{2}-\d{2}T/.test(t))return t;// already stored form (validateCell checks it)
 const m=t.match(/^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2}))(?:,?\s+(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])?\.?m?\.?)?$/i);
 const fail=()=>Error(`${c.name}: enter a date as MM/DD/YYYY${withTime?' and a time such as 2:30 PM':''}`);
 if(!m)throw fail();
 let y=Number(m[1]||m[6]);if(!m[1]&&m[6].length===2)y+=2000;const mo=Number(m[2]||m[4]),d=Number(m[3]||m[5]);
 let h=m[7]==null?0:Number(m[7]);const min=m[8]==null?0:Number(m[8]),ap=m[9]?.toLowerCase();
 if(m[7]!=null&&m[8]==null&&!ap)throw fail();
 if(ap){if(h<1||h>12)throw fail();h=h%12+(ap==='p'?12:0);}
 const dt=new Date(Date.UTC(2000,0,1));dt.setUTCFullYear(y,mo-1,d);
 if(dt.getUTCFullYear()!==y||dt.getUTCMonth()!==mo-1||dt.getUTCDate()!==d||h>23||min>59)throw Error(`${c.name}: that date doesn't exist`);
 if(!withTime&&m[7]!=null)throw Error(`${c.name}: enter a date only (MM/DD/YYYY)`);
 const date=`${String(y).padStart(4,'0')}-${pad2(mo)}-${pad2(d)}`;return withTime?`${date}T${pad2(h)}:${pad2(min)}`:date;
}
// CEL-03: a pasted value must be one of a dropdown's options (any case); returns the option as written.
export function optionValue(c,v){
 if(!['select','symbol'].includes(c?.type)||v===''||v==null||typeof v!=='string'||v.startsWith('=')||!(c.options||[]).length)return v;
 const hit=c.options.find(o=>o===v)??c.options.find(o=>String(o).toLowerCase()===v.trim().toLowerCase());
 if(hit==null)throw Error(`“${v.length>40?v.slice(0,40)+'…':v}” is not a ${c.name} option. Choose one of: ${c.options.slice(0,6).join(', ')}${c.options.length>6?'…':''}`);
 return hit;
}
