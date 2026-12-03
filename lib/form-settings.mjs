// v0.16 Q: TEMPORARY STUB of Part P's lib/form-settings.mjs. Part P owns this module (the semantics of
// every form setting); at merge its real file replaces this one. Part Q's builder (public/form-builder.mjs)
// imports only the three exports below, as the v0.16 contract describes them ("defaults, validation,
// normalization"). Shape taken from docs/V016-FORMS-CONTRACT.md, Part P items 1, 2, 4 and 5.
// Pure: no Node or browser APIs (served to the browser as /lib/form-settings.mjs).

export const FORM_SETTINGS_DEFAULTS=Object.freeze({
 mode:'create',                 // 'create' | 'update'
 defaults:{},                   // {columnId: value} hidden values applied to every new row
 nameColumnId:null,             // the submitter's name goes into this column
 filesColumnId:null,            // uploaded files go into this Files column
 maxFiles:10,
 maxFileMB:200,                 // capped by SHEETS_MAX_FILE_MB on the server
 shrinkPhotos:true,             // downscale photos in the browser (max 2560 px)
 lookupColumnIds:[],            // update mode: up to 2 extra columns to search rows by
 rowFilter:null,                // update mode: {columnId, op:'equals'|'not'|'filled'|'empty', value}
 appendColumnId:null,           // update mode: long-text column that gets a dated line per submission
 notify:{to:[],includeAnswers:true},
 public:false,
 successMessage:'Thanks — your response was recorded.',
});

const arr=v=>Array.isArray(v)?v:[];
const str=(v,n)=>String(v??'').trim().slice(0,n);
const colOf=(sheet,id)=>arr(sheet?.columns).find(c=>c.id===id)||null;
const int=(v,d,min,max)=>{const n=Math.round(Number(v));return Number.isFinite(n)?Math.max(min,Math.min(max,n)):d;};

// A copy of the form with every setting present and in range (unknown columns dropped).
export function normalizeFormSettings(form,sheet){
 const f={...FORM_SETTINGS_DEFAULTS,...(form||{})},has=id=>!sheet||!!colOf(sheet,id);
 f.mode=f.mode==='update'?'update':'create';
 f.defaults=Object.fromEntries(Object.entries(f.defaults&&typeof f.defaults==='object'?f.defaults:{}).filter(([id,v])=>has(id)&&v!==''&&v!=null));
 for(const k of ['nameColumnId','filesColumnId','appendColumnId'])f[k]=f[k]&&has(f[k])?f[k]:null;
 f.maxFiles=int(f.maxFiles,10,1,50);f.maxFileMB=int(f.maxFileMB,200,1,100000);f.shrinkPhotos=f.shrinkPhotos!==false;
 f.lookupColumnIds=arr(f.lookupColumnIds).filter(has).slice(0,2);
 f.rowFilter=f.rowFilter?.columnId&&has(f.rowFilter.columnId)?{columnId:f.rowFilter.columnId,op:['equals','not','filled','empty'].includes(f.rowFilter.op)?f.rowFilter.op:'equals',value:str(f.rowFilter.value,200)}:null;
 const n=f.notify&&typeof f.notify==='object'?f.notify:{};
 f.notify={to:[...new Set(arr(n.to).map(x=>str(x,200)).filter(Boolean))].slice(0,20),includeAnswers:n.includeAnswers!==false};
 f.public=!!f.public;f.successMessage=str(f.successMessage,300)||FORM_SETTINGS_DEFAULTS.successMessage;
 return f;
}

// Problems a person must fix before the form can be saved: [text]. Empty when the settings are fine.
export function validateFormSettings(form,sheet){
 const f=form||{},out=[],col=id=>colOf(sheet,id);
 for(const [id,v] of Object.entries(f.defaults||{})){const c=col(id);if(!c){out.push('A default value refers to a column that no longer exists.');continue;}
  if(['select','symbol'].includes(c.type)&&c.options?.length&&v!==''&&!c.options.map(String).includes(String(v)))out.push(`Default for “${c.name}”: choose one of the column’s options.`);
  if(['number','currency','percent'].includes(c.type)&&v!==''&&!Number.isFinite(Number(String(v).replace(/[$,%\s]/g,''))))out.push(`Default for “${c.name}” must be a number.`);
  if(c.type==='date'&&v!==''&&!/^\d{4}-\d{2}-\d{2}$/.test(String(v)))out.push(`Default for “${c.name}” must be a date (YYYY-MM-DD).`);}
 if(f.filesColumnId){const c=col(f.filesColumnId);if(!c||!['image','files'].includes(c.type))out.push('Uploaded files can only go into a Files column.');}
 if(f.appendColumnId){const c=col(f.appendColumnId);if(!c||c.type!=='longText')out.push('The progress log must be a long-text column.');}
 if(f.mode==='update'&&arr(f.lookupColumnIds).length>2)out.push('Choose up to 2 lookup columns.');
 for(const to of arr(f.notify?.to))if(String(to).includes('@')&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(to)))out.push(`“${to}” is not an email address.`);
 if(f.maxFiles!=null&&!(Number(f.maxFiles)>=1))out.push('Allow at least 1 file.');
 if(f.maxFileMB!=null&&!(Number(f.maxFileMB)>=1))out.push('The file size limit must be at least 1 MB.');
 return out;
}
