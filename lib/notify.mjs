import {urlId} from './routes.mjs';
// Notifications outside the app. In-app inbox items (mentions, requests, workflow reminders, and
// now row watching) are turned into emails for people who have an email address and want them;
// a daily digest summarizes unread items. Delivery runs from an outbox table (see server.mjs).
import {randomUUID} from 'node:crypto';
import {personName} from './workflow-rules.mjs';// FRM-04: "Name (form)" is still that person

import {DEFAULT_NOTIFY,normalizeNotify,wantsEmail,wantsDigest,digestHourOf} from './notify-prefs.mjs';
// v0.14 notify: settings come from lib/notify-prefs.mjs (per account, mirrored into person.notify).
export const DEFAULT_PREFS=DEFAULT_NOTIFY;
export const prefsFor=person=>normalizeNotify(person?.notify);
const cellText=v=>v==null?'':Array.isArray(v)?v.join(', '):typeof v==='object'?JSON.stringify(v):String(v);
const escHtml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Row watching: people listed in row.watchers get an inbox item when someone else changes the row's
// cells or adds a comment or file. Runs inside the save pipeline (after workflows).
export function collectWatchers(before,after,actor,now=new Date().toISOString()){
 after.inbox||=[];let added=0;
 const oldSheets=new Map(before.sheets.map(s=>[s.id,s]));
 for(const s of after.sheets){const old=oldSheets.get(s.id);if(!old||old===s)continue;const oldRows=new Map(old.rows.map(r=>[r.id,r]));
  for(const r of s.rows){if(!Array.isArray(r.watchers)||!r.watchers.length)continue;const prev=oldRows.get(r.id);if(!prev)continue;
   const changed=s.columns.filter(c=>cellText(prev.cells[c.id])!==cellText(r.cells[c.id]));
   const newComments=(r.comments||[]).length>(prev.comments||[]).length,newFiles=(r.attachments||[]).length>(prev.attachments||[]).length;
   if(!changed.length&&!newComments&&!newFiles)continue;
   const parts=[...changed.slice(0,4).map(c=>`${c.name}: ${cellText(prev.cells[c.id])||'blank'} → ${cellText(r.cells[c.id])||'blank'}`),...(changed.length>4?[`+${changed.length-4} more`]:[]),...(newComments?['new comment']:[]),...(newFiles?['new file']:[])];
   const title=cellText(r.cells[s.columns[0]?.id])||'a row';
   for(const name of r.watchers){if(String(name).toLowerCase()===personName(actor).toLowerCase())continue;
    after.inbox.push({id:randomUUID(),sheetId:s.id,rowId:r.id,to:name,by:actor,at:now,kind:'watch',read:false,text:`${actor} changed “${title.slice(0,80)}” in ${s.name}: ${parts.join('; ')}`.slice(0,500)});added++;}
  }}
 after.inbox=after.inbox.slice(-1000);collectAssignments(before,after,actor,now);/* v0.14 notify: people-column assignments ride along */return added;
}

export function newInboxItems(before,after){const seen=new Set((before.inbox||[]).map(i=>i.id));return (after.inbox||[]).filter(i=>!seen.has(i.id));}

const link=(appUrl,item,state)=>{if(!appUrl)return '';const s=state?.sheets.find(x=>x.id===item.sheetId);return s?`${appUrl.replace(/\/$/,'')}/sheets/${urlId(s.id)}`:appUrl;};
// Turns new inbox items into emails for people who have an address and want this kind.
export function emailsForItems(items,state,{appUrl=''}={}){
 const people=new Map((state.people||[]).map(p=>[p.name.toLowerCase(),p])),out=[];
 for(const item of items){if(item.kind==='form')continue;/* v0.16 P: form responses send their own email (lib/forms.mjs formEmails) */const p=people.get(String(item.to).toLowerCase());if(!p?.email||!/^[^@\s]+@[^@\s]+$/.test(p.email))continue;if(!wantsEmail(p.notify,item.kind))continue;
  const sheet=state.sheets.find(s=>s.id===item.sheetId),url=link(appUrl,item,state);
  const subject=(item.kind==='access'?String(item.title||'Access request')/* v0.14 access */:item.kind==='mention'?`${item.by} mentioned you`:item.kind==='watch'?`Row changed in ${sheet?.name||'Sheets'}`:item.kind==='approval'?`Approval requested: ${sheet?.name||''}`:item.kind==='update'?`Update requested: ${sheet?.name||''}`:item.kind==='response'?`Response from ${item.by}`:item.kind==='assignment'?`${item.by} assigned you in ${sheet?.name||'Sheets'}`:`Reminder: ${sheet?.name||'Sheets'}`).trim();
  const text=`${item.text}\n\n${sheet?'Sheet: '+sheet.name+'\n':''}${url?'Open: '+url+'\n':''}\nYou get this because of your notification settings in Sheets (profile menu, Notification settings).`;
  const html=`<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#1d1d1f"><p>${escHtml(item.text)}</p>${sheet?`<p style="color:#6b6b70">Sheet: ${escHtml(sheet.name)}</p>`:''}${url?`<p><a href="${escHtml(url)}" style="display:inline-block;background:#1d1d1f;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open in Sheets</a></p>`:''}<p style="color:#8a8a8f;font-size:12px">You get this because of your notification settings in Sheets (profile menu, Notification settings).</p></div>`;
  out.push({person:p.name,to:p.email,subject,text,html,kind:item.kind,itemId:item.id});}
 return out;
}

// Daily digest: unread items for one person since `since`, grouped by sheet.
export function digestFor(person,state,{since,appUrl=''}={}){
 if(!person?.email||!wantsDigest(person.notify))return null;
 const items=(state.inbox||[]).filter(i=>String(i.to).toLowerCase()===person.name.toLowerCase()&&!i.read&&(!since||i.at>=since));
 if(!items.length)return null;
 const bySheet=new Map();for(const i of items){const n=state.sheets.find(s=>s.id===i.sheetId)?.name||'Other';if(!bySheet.has(n))bySheet.set(n,[]);bySheet.get(n).push(i);}
 const text=[`You have ${items.length} unread item${items.length===1?'':'s'} in Sheets.`,'',...[...bySheet].flatMap(([n,list])=>[n+':',...list.slice(0,20).map(i=>'  • '+i.text),list.length>20?`  …and ${list.length-20} more`:'','']),appUrl?'Open Sheets: '+appUrl:''].join('\n');
 const html=`<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#1d1d1f"><p><b>${items.length} unread item${items.length===1?'':'s'}</b> in Sheets.</p>${[...bySheet].map(([n,list])=>`<h3 style="font-size:14px;margin:16px 0 4px">${escHtml(n)}</h3><ul style="margin:0;padding-left:18px">${list.slice(0,20).map(i=>`<li>${escHtml(i.text)}${link(appUrl,i,state)?` — <a href="${escHtml(link(appUrl,i,state))}">open</a>`:''}</li>`).join('')}</ul>`).join('')}${appUrl?`<p><a href="${escHtml(appUrl)}">Open Sheets</a></p>`:''}</div>`;
 return {person:person.name,to:person.email,subject:`Sheets daily digest: ${items.length} unread`,text,html,kind:'digest'};
}

// v0.14 notify: assignments. Someone newly named in a People or Contact column (by name, or by email in
// a Contact cell) gets one inbox item per sheet per save, never for their own edits. Only people in
// state.people are told (anyone else has no inbox or address).
export function collectAssignments(before,after,actor,now=new Date().toISOString()){
 const people=after.people||[];if(!people.length)return 0;
 const lc=v=>String(v??'').trim().toLowerCase(),byKey=new Map();for(const p of people){if(p.name)byKey.set(lc(p.name),p);if(p.email&&!byKey.has(lc(p.email)))byKey.set(lc(p.email),p);}
 const named=(c,v)=>v==null||v===''?[]:(c.type==='people'?(Array.isArray(v)?v:String(v).split(',')):[v]).map(x=>byKey.get(lc(x))).filter(Boolean);
 const oldSheets=new Map((before.sheets||[]).map(s=>[s.id,s]));let added=0;after.inbox||=[];
 for(const s of after.sheets||[]){const old=oldSheets.get(s.id);if(old===s)continue;const cols=s.columns.filter(c=>c.type==='people'||c.type==='contact');if(!cols.length)continue;
  const oldRows=new Map((old?.rows||[]).map(r=>[r.id,r])),perPerson=new Map();
  for(const r of s.rows){const prev=oldRows.get(r.id);if(prev===r)continue;
   for(const c of cols){const had=new Set(prev?named(c,prev.cells[c.id]).map(p=>p.id):[]);
    for(const p of named(c,r.cells[c.id])){if(had.has(p.id)||lc(p.name)===lc(personName(actor)))continue;had.add(p.id);if(!perPerson.has(p.id))perPerson.set(p.id,{person:p,rows:[]});const e=perPerson.get(p.id);if(!e.rows.includes(r))e.rows.push(r);}}}
  for(const {person,rows} of perPerson.values()){const t=cellText(rows[0].cells[s.columns[0]?.id])||'a row';
   after.inbox.push({id:randomUUID(),sheetId:s.id,rowId:rows[0].id,to:person.name,by:actor,at:now,kind:'assignment',read:false,text:(rows.length===1?`${actor} assigned you to “${t.slice(0,80)}” in ${s.name}`:`${actor} assigned you to ${rows.length} rows in ${s.name}, starting with “${t.slice(0,80)}”`).slice(0,500)});added++;}
 }
 if(added)after.inbox=after.inbox.slice(-1000);return added;
}

// v0.14 notify: per-person daily digest. Each person gets theirs once a day, at or after their hour
// (digestHour, else defaultHour). lastDay(key) reads the day already sent ('digest_day:<personId>',
// falling back to the old global 'digest_day' so nobody gets two on the day of the upgrade).
// Returns [{key, day, message|null}]: store `day` under `key` for each, and send `message` when set.
export function dueDigests(state,{now=new Date(),defaultHour=7,lastDay=()=>undefined,appUrl=''}={}){
 const day=now.toLocaleDateString('en-CA'),since=new Date(now-86400000).toISOString(),legacy=lastDay('digest_day'),out=[];
 for(const p of state.people||[]){if(!p?.id||!p.email)continue;const key='digest_day:'+p.id;
  if(now.getHours()<digestHourOf(p.notify,defaultHour))continue;if((lastDay(key)??legacy)===day)continue;
  out.push({key,day,message:digestFor(p,state,{since,appUrl})});}
 return out;
}
