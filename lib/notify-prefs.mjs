// v0.14 notify: per-user email notification settings. Shared by the server (lib/notify.mjs, lib/users.mjs)
// and the browser (public/notify-settings.mjs, Admin). Stored on the account (users.notify_prefs, JSON)
// and mirrored into state.people[].notify so the inbox/email/digest code reads one place.
//
// Keys: one switch per kind of email, the daily digest (on/off + hour, null = the server default hour)
// and `paused`, which stops every email without losing the individual choices.
export const NOTIFY_OPTIONS=[
 {key:'mention',label:'Mentions',hint:'Someone @mentions you in a comment.'},
 {key:'assignment',label:'Assignments',hint:'You are added to a People or Contact column on a row.'},
 {key:'watch',label:'Watched rows',hint:'A row you watch changes, or gets a comment or file.'},
 {key:'request',label:'Approval and update requests',hint:'You are asked to approve or update rows, or someone answers your request.'},
 {key:'reminder',label:'Reminders and automations',hint:'Automation alerts and date reminders sent to you.'},
 {key:'accessRequests',label:'Access requests',hint:'Someone asks for access to a sheet or workspace you manage.'},
 {key:'formSubmissions',label:'Form responses',hint:'Someone submits a form that is set to notify you.'},// v0.16 P
];
export const NOTIFY_KEYS=NOTIFY_OPTIONS.map(o=>o.key);
export const DEFAULT_NOTIFY=Object.freeze({mention:true,assignment:true,watch:true,request:true,reminder:true,accessRequests:true,formSubmissions:true/* v0.16 P */,digest:true,digestHour:null,paused:false});
const ACCESS_KINDS=new Set(['access','access_request','accessRequest','access-request','accessRequests']);
// Which switch an inbox item kind falls under.
export const kindPref=kind=>kind==='form'?'formSubmissions'/* v0.16 P */:kind==='mention'?'mention':kind==='watch'?'watch':kind==='assignment'?'assignment':ACCESS_KINDS.has(kind)?'accessRequests':['update','approval','response'].includes(kind)?'request':'reminder';
const err=m=>Object.assign(Error(m),{status:400});
const hourOf=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);if(!Number.isInteger(n)||n<0||n>23)throw err('Choose a digest hour from 0 to 23.');return n;};
// Lenient: fills defaults and drops unknown keys (for stored or legacy values; never throws).
export function normalizeNotify(v){
 const src=v&&typeof v==='object'&&!Array.isArray(v)?v:{},out={...DEFAULT_NOTIFY};
 for(const k of [...NOTIFY_KEYS,'digest','paused'])if(typeof src[k]==='boolean')out[k]=src[k];
 try{out.digestHour=hourOf(src.digestHour);}catch{out.digestHour=null;}
 return out;
}
// Strict: for input from the API. Merges a partial change over `base`; wrong types are a 400.
export function parseNotify(input,base=DEFAULT_NOTIFY){
 if(!input||typeof input!=='object'||Array.isArray(input))throw err('Send notification settings as an object.');
 const out=normalizeNotify(base);
 for(const k of [...NOTIFY_KEYS,'digest','paused'])if(k in input){if(typeof input[k]!=='boolean')throw err(`“${k}” must be true or false.`);out[k]=input[k];}
 if('digestHour' in input)out.digestHour=hourOf(input.digestHour);
 return out;
}
export const wantsEmail=(prefs,kind)=>{const p=normalizeNotify(prefs);return !p.paused&&!!p[kindPref(kind)];};
export const wantsDigest=prefs=>{const p=normalizeNotify(prefs);return !p.paused&&p.digest;};
export const digestHourOf=(prefs,defaultHour=7)=>normalizeNotify(prefs).digestHour??defaultHour;
export const hourLabel=h=>{const n=Number(h);return `${n%12||12}:00 ${n<12?'AM':'PM'}`;};
