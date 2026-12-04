// v0.14 Part I: field column types (image, signature, time, hours, barcode). Pure, shared by the server,
// the browser (whitelisted in server.mjs) and tests. lib/columns.mjs delegates to these through marked hooks.
//  image     → shown as "Files" since v0.15: array of row-attachment ids; each attachment points at a stored
//              file ({fileId}, lib/files-state.mjs). Any file type, many per cell; old photo cells read the same.
//  signature → {image:'data:image/png;base64,…', name, by, at, method:'draw'|'type'}; locked once signed
//  time      → 'HH:MM' (24-hour) time of day
//  hours     → number of hours (1.5 = 1:30); sums like any number
//  barcode   → code string; rendered as a QR code in the browser (lib/qr.mjs)
export const FIELD_TYPES=['image','signature','time','hours','barcode'];
export const isFieldType=t=>FIELD_TYPES.includes(t);
export const fieldTypeLabels=[['image','Files'/* v0.15 files: was Photo / image */],['signature','Signature'],['time','Time of day'],['hours','Hours (h:mm)'],['barcode','Barcode / QR']];
export const fieldGlyphs={image:'⧉',signature:'✎',time:'◷',hours:'⧖',barcode:'▦'};
export const fieldHints={image:'Any files: photos, PDFs, drawings, videos, documents. Thumbnails in the cell; click to open.'/* v0.15 files */,signature:'Draw or type a signature. Locked once signed; an editor can clear it.',time:'A time of day such as 9:30 AM or 14:30.',hours:'Hours as h:mm (1:30) or decimals (1.5). Sums in selections and reports.',barcode:'A code string shown as a QR code. Scan with the camera where supported.'};
const MAX_IMAGES=200/* v0.15 files */,MAX_SIGNATURE=400000,MAX_CODE=1000,MAX_HOURS=1e6;
const blank=v=>v==null||v==='';
const pad=n=>String(n).padStart(2,'0');

// ---- time of day ----
export function parseTime(v){
 if(typeof v==='number'&&v>=0&&v<1){const m=Math.round(v*1440)%1440;return pad(Math.floor(m/60))+':'+pad(m%60);}
 const s=String(v).trim().toLowerCase().replace(/\./g,'');
 if(s==='noon')return '12:00';if(s==='midnight')return '00:00';
 const m=s.match(/^(\d{1,2})(?::?(\d{2}))?(?::(\d{2}))?\s*(am|pm|a|p)?$/);
 if(!m)throw Error('Enter a time such as 9:30 AM or 14:30');
 let h=Number(m[1]);const min=Number(m[2]||0),ap=m[4];
 if(min>59||(m[3]&&Number(m[3])>59))throw Error('Minutes must be 0–59');
 if(ap){if(h<1||h>12)throw Error('Use 1–12 with AM or PM');h=h%12+(ap[0]==='p'?12:0);}else if(h>23)throw Error('Hours must be 0–23');
 return pad(h)+':'+pad(min);
}
export const timeMinutes=v=>{const m=/^(\d{2}):(\d{2})$/.exec(String(v??''));return m?Number(m[1])*60+Number(m[2]):null;};
export function formatTime(v,format='12h'){const t=timeMinutes(v);if(t==null)return String(v??'');if(format==='24h')return v;const h=Math.floor(t/60);return `${h%12||12}:${pad(t%60)} ${h<12?'AM':'PM'}`;}

// ---- hours (duration as h:mm) ----
export function parseHours(v){
 if(typeof v==='number'){if(!Number.isFinite(v)||v<0)throw Error('Hours must be zero or more');return v;}
 const s=String(v).trim().toLowerCase();let n;
 if(/^\d+(?:\.\d+)?$|^\.\d+$/.test(s))n=Number(s);
 else if(/^\d+:\d{1,2}(?::\d{1,2})?$/.test(s)){const [h,m,sec=0]=s.split(':').map(Number);if(m>59||sec>59)throw Error('Minutes must be 0–59');n=h+m/60+sec/3600;}
 else{const parts=[...s.matchAll(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)\b/g)];if(!parts.length||s.replace(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)\b/g,'').trim())throw Error('Enter hours as 1:30, 1.5 or 1h 30m');n=parts.reduce((t,[,x,u])=>t+Number(x)/(u[0]==='m'?60:1),0);}
 return Math.round(n*1e6)/1e6;
}
export function formatHours(v,format='hmm'){const n=Number(v);if(v===''||v==null||!Number.isFinite(n))return String(v??'');if(format==='decimal')return n.toFixed(2);const total=Math.round(Math.abs(n)*60);return (n<0?'-':'')+Math.floor(total/60)+':'+pad(total%60);}
export const sumHours=values=>Math.round(values.reduce((t,v)=>t+(typeof v==='number'&&Number.isFinite(v)?v:0),0)*1e6)/1e6;

// ---- hooks used by lib/columns.mjs ----
export function fieldParse(c,v){
 if(!isFieldType(c.type))return undefined;
 switch(c.type){
 case 'time':return parseTime(v);
 case 'hours':return parseHours(v);
 case 'barcode':return String(v).trim();
 case 'image':if(Array.isArray(v))return v.map(String);throw Error('Add files with the file picker');
 case 'signature':if(v&&typeof v==='object'&&!Array.isArray(v))return v;throw Error('Use the signature pad to sign');
 }
}
export function fieldValidate(c,v){
 let ok;
 switch(c.type){
 case 'time':ok=typeof v==='string'&&timeMinutes(v)!=null&&timeMinutes(v)<1440&&Number(v.slice(3))<60;break;
 case 'hours':ok=typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=MAX_HOURS;break;
 case 'barcode':ok=typeof v==='string'&&v.length<=MAX_CODE;break;
 case 'image':ok=Array.isArray(v)&&v.length<=Math.min(MAX_IMAGES,Number(c.maxImages)||MAX_IMAGES)&&v.every(x=>typeof x==='string'&&x&&x.length<=100)&&new Set(v).size===v.length;break;
 case 'signature':ok=!!v&&typeof v==='object'&&!Array.isArray(v)&&typeof v.image==='string'&&/^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v.image)&&v.image.length<=MAX_SIGNATURE&&typeof v.name==='string'&&v.name.trim().length>0&&v.name.length<=120&&(v.by==null||typeof v.by==='string'&&v.by.length<=120)&&typeof v.at==='string'&&!Number.isNaN(Date.parse(v.at))&&['draw','type'].includes(v.method);break;
 default:return;
 }
 if(!ok)throw Error(`Invalid ${c.name} value (${c.type})`);
}
export function fieldValue(state,s,r,c,v){
 if(!isFieldType(c.type))return undefined;
 if(c.type==='image'){if(!Array.isArray(v))return '';const by=new Map((r.attachments||[]).map(a=>[a.id,a]));return v.map(id=>by.get(id)?.name).filter(Boolean).join(', ');}
 if(c.type==='signature')return v&&typeof v==='object'?v.name||'':'';
 return v;
}
export function fieldDisplay(v,c){
 if(c.type==='time')return formatTime(v,c.timeFormat);
 if(c.type==='hours')return typeof v==='number'?formatHours(v,c.hoursFormat):String(v);
 if(isFieldType(c.type))return String(v);
 return undefined;
}
// Image ids that still point at a photo in the row (attachments can be deleted from the Files panel).
export const imageAttachments=(r,v)=>{const by=new Map((r.attachments||[]).map(a=>[a.id,a]));return (Array.isArray(v)?v:[]).map(id=>by.get(id)).filter(Boolean);};
export const signatureText=v=>v&&typeof v==='object'&&v.name?`${v.name}${v.by&&v.by!==v.name?', entered by '+v.by:''} · signed ${String(v.at||'').slice(0,16).replace('T',' ')}`:'';// review 4 CEL-06

// ---- sort and filter (lib/sheet-tools.mjs) ----
const rank=(c,v)=>c.type==='hours'?(typeof v==='number'?v:Number.isFinite(Number(v))&&v!==''?Number(v):null):c.type==='time'?timeMinutes(v):undefined;
export function fieldCompare(c,a,b){if(c.type!=='hours'&&c.type!=='time')return undefined;const x=rank(c,a),y=rank(c,b);if(x==null||y==null)return undefined;return x-y;}
export function fieldFilter(c,actual,expected,operator){
 if(c.type!=='hours'&&c.type!=='time'||!['equals','not','gt','gte','lt','lte','before','after'].includes(operator))return undefined;
 let e;try{e=blank(expected)?null:c.type==='time'?timeMinutes(parseTime(expected)):parseHours(expected);}catch{return undefined;}
 const a=rank(c,actual);if(e==null)return undefined;if(a==null)return operator==='not';
 return ({equals:a===e,not:a!==e,gt:a>e,after:a>e,gte:a>=e,lt:a<e,before:a<e,lte:a<=e})[operator];
}

// ---- signatures are locked once signed (server save hook) ----
export function assertSignatures(before,after){
 const prev=new Map(before.sheets.map(s=>[s.id,s]));
 for(const sh of after.sheets){const old=prev.get(sh.id);if(!old||old===sh)continue;const cols=sh.columns.filter(c=>c.type==='signature');if(!cols.length)continue;const rows=new Map(old.rows.map(r=>[r.id,r]));
  for(const r of sh.rows){const o=rows.get(r.id);if(!o||o===r)continue;for(const c of cols){const a=o.cells?.[c.id],b=r.cells?.[c.id];if(a&&typeof a==='object'&&a.image&&b&&typeof b==='object'&&JSON.stringify(a)!==JSON.stringify(b))throw Error(`${c.name} is signed and locked. Clear the signature before signing again.`);}}}
}

// ---- ⌘K: find rows by barcode across sheets ----
export function fieldSearchItems(state){
 const out=[];
 for(const s of state.sheets||[]){const cols=(s.columns||[]).filter(c=>c.type==='barcode');if(!cols.length)continue;const first=s.columns[0];
  s.rows.forEach((r,i)=>{for(const c of cols){const code=r.cells?.[c.id];if(typeof code!=='string'||!code||code.startsWith('='))continue;const title=String(r.cells?.[first.id]??'')||'Untitled row';
   out.push({key:'code:'+s.id+':'+r.id+':'+c.id,kind:'code',label:code,keywords:title,icon:'search',detail:`${c.name} · ${s.name} · Row ${i+1} · ${title}`,workspaceId:s.workspaceId,fuzzy:false,recentable:false,loc:{page:'sheet',sheetId:s.id,workspaceId:s.workspaceId},code:{sheet:s.id,row:r.id}});}});}
 return out;
}

// ---- Excel export (lib/excel-export.mjs) ----
export function fieldNumFmt(c){if(c.type==='time')return c.timeFormat==='24h'?'hh:mm':'h:mm AM/PM';if(c.type==='hours')return '0.00';return undefined;}
export function fieldExcelCell(c,v,raw){
 if(!isFieldType(c.type)||v===''||v==null)return undefined;
 if(c.type==='time'){const t=timeMinutes(v);return t==null?undefined:{v:t/1440,t:'n'};}
 if(c.type==='hours')return typeof v==='number'?{v,t:'n'}:undefined;
 if(c.type==='signature')return {v:signatureText(raw)||String(v),t:'s'};
 return {v:String(v),t:'s'};
}

// ---- column settings (public/column-editor.mjs) ----
export function fieldSections(type){return {time:['fieldTime'],hours:['fieldHours'],image:['fieldImage'],signature:['fieldSignature'],barcode:['fieldBarcode']}[type]||[];}
export function fieldColumnProps(type,f,existing={}){
 const pick=(k,allowed,def)=>allowed.includes(f[k])?f[k]:allowed.includes(existing?.[k])?existing[k]:def;
 if(type==='time')return {timeFormat:pick('timeFormat',['12h','24h'],'12h')};
 if(type==='hours')return {hoursFormat:pick('hoursFormat',['hmm','decimal'],'hmm')};
 if(type==='image'){// v0.15 files: files per cell, allowed types (accept list) and a size limit per file
  const types=String(f.fileTypes??existing?.fileTypes??'').split(',').map(t=>t.trim().toLowerCase()).filter(t=>/^(\.[a-z0-9]{1,12}|[a-z]+\/(\*|[a-z0-9.+-]{1,80}))$/.test(t)).slice(0,30).join(',');
  const mb=Number(f.maxFileMB??existing?.maxFileMB);
  return {maxImages:Math.max(1,Math.min(MAX_IMAGES,Math.round(Number(f.maxImages??existing?.maxImages)||20))),fileTypes:types,maxFileMB:Number.isFinite(mb)&&mb>0?Math.min(1024*1024,Math.round(mb*10)/10):null};}
 if(type==='signature')return {signatureMode:pick('signatureMode',['both','draw','type'],'both')};
 if(type==='barcode')return {barcodeDisplay:pick('barcodeDisplay',['qr','text'],'qr')};
 return {};
}

// ---- report totals for hours columns (public/app.js report page) ----
export function hoursTotals(state,report,rows,columns){
 const sheets=(state.sheets||[]).filter(s=>(report.sheetIds||[]).includes(s.id));
 return columns.filter(name=>!String(name).startsWith('$')&&sheets.some(s=>s.columns.some(c=>c.type==='hours'&&c.name.toLowerCase()===String(name).toLowerCase())))
  .map(name=>{const key=e=>Object.keys(e.values).find(k=>k.toLowerCase()===String(name).toLowerCase());return {column:name,total:sumHours(rows.map(e=>e.values[key(e)]))};});
}
