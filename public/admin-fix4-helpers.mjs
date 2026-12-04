// UI/UX review 4 (Admin & sharing): pure browser helpers, no DOM, so node --test can check them.
import {actionOption,entityGroup} from './audit-labels.mjs';

const RANK={viewer:1,commenter:2,editor:3,admin:4,owner:5};
const ROLE_SHORT={viewer:'View',commenter:'Comment',editor:'Edit',admin:'Admin',owner:'Owner'};
const lc=v=>String(v??'').toLowerCase();

// ---- ADM-06: Users list
// "Locked · 14 min" while too many wrong passwords block sign-in, else null.
export function lockState(u,now=Date.now()){
 const t=Date.parse(u?.lockedUntil||'');if(!(t>now))return null;
 const mins=Math.max(1,Math.ceil((t-now)/60000)),n=Number(u.failedAttempts)||0;
 return {mins,until:t,label:`Locked · ${mins} min`,reason:`${n?n+' wrong passwords. ':''}Sign-in opens again by itself in ${mins} minute${mins===1?'':'s'}.`};
}
export const statusRank=(u,now=Date.now())=>u.active===false?2:lockState(u,now)?0:1;// locked first, deactivated last
// key: 'name' | 'status' | 'login'; dir: 1 (ascending) or -1.
export function sortUsers(list,{key='name',dir=1}={},now=Date.now()){
 const name=(a,b)=>String(a.name||'').localeCompare(String(b.name||''));
 const cmp={name,status:(a,b)=>statusRank(a,now)-statusRank(b,now)||name(a,b),login:(a,b)=>(Date.parse(a.lastLoginAt||'')||0)-(Date.parse(b.lastLoginAt||'')||0)||name(a,b)}[key]||name;
 return [...list].sort((a,b)=>cmp(a,b)*(dir<0?-1:1));
}
const csvCell=v=>{const s=String(v??'');const t=/^[=+\-@\t\r]/.test(s)?"'"+s:s;return /[",\n\r]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;};
export function usersCSV(list,now=Date.now()){
 const lines=[['Name','Email','Access','Status','Last sign-in']];
 for(const u of list)lines.push([u.name,u.email,u.isAdmin?'Admin':'Member',u.active===false?'Deactivated':lockState(u,now)?'Locked':'Active',u.lastLoginAt||'Never']);
 return '﻿'+lines.map(l=>l.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

// ---- ADM-04: Audit log
// Action filter: the logged action codes grouped by what they act on, in words. [[groupLabel,[[code,label]]]]
export function actionGroups(actions=[]){
 const g=new Map();for(const a of [...new Set(actions)].filter(Boolean).sort()){const e=a.split('.')[0],k=entityGroup(e);if(!g.has(k))g.set(k,[]);g.get(k).push([a,actionOption(a)]);}
 return [...g].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,l])=>[k,l.sort((x,y)=>x[1].localeCompare(y[1]))]);
}
// Sheet filter: sheets grouped by workspace, each labelled "Workspace › Sheet". [[workspaceName,[[id,label]]]]
export function sheetGroups(state={},workspaceId=''){
 return (state.workspaces||[]).filter(w=>!workspaceId||w.id===workspaceId).map(w=>[w.name,(state.sheets||[]).filter(s=>s.workspaceId===w.id).sort((a,b)=>String(a.name).localeCompare(String(b.name))).map(s=>[s.id,`${w.name} › ${s.name}`])]).filter(([,l])=>l.length);
}
// Before/after of JSON records (user changes): only what changed, in words. null when not two JSON objects.
const FIELD_WORD={name:'Name',email:'Email',isAdmin:'Admin',active:'Active',role:'Role',description:'Description'};
const show=v=>v===true?'Yes':v===false?'No':v===null||v===undefined||v===''?'empty':typeof v==='object'?JSON.stringify(v):String(v);
export function readableChange(before,after){
 const parse=v=>{if(v&&typeof v==='object')return v;if(typeof v!=='string'||!/^\s*\{/.test(v))return null;try{const x=JSON.parse(v);return x&&typeof x==='object'&&!Array.isArray(x)?x:null;}catch{return null;}};
 const b=parse(before),a=parse(after);if(!b||!a)return null;
 const keys=[...new Set([...Object.keys(b),...Object.keys(a)])].filter(k=>JSON.stringify(b[k])!==JSON.stringify(a[k]));
 return keys.map(k=>({field:FIELD_WORD[k]||k,before:show(b[k]),after:show(a[k])}));
}

// ---- ADM-02: Everyone's access, collapsed by workspace
// A person's cell for a workspace: their workspace role, or else their sheet-only access in it as the highest role
// plus a count ("Comment · 3 sheets", "Edit · 2 sheets · Subs – Tile"). cells: that person's cells; sheets: the matrix sheets.
export function collapsedCell(wsCell,sheetCells=[]){
 if(wsCell)return {role:wsCell.role,text:ROLE_SHORT[wsCell.role]||wsCell.role,via:wsCell.via,label:wsCell.label,sheets:0};
 const own=sheetCells.filter(c=>c&&c.via!=='workspace');if(!own.length)return null;
 const top=own.reduce((a,b)=>RANK[b.role]>RANK[a.role]?b:a);
 const groups=[...new Set(own.filter(c=>c.via==='group').map(c=>String(c.label||'').replace(/^Group: /,'')))],direct=own.some(c=>c.via==='direct');
 const n=own.length,via=groups.length===1&&!direct?groups[0]:groups.length&&direct?'direct and groups':groups.length>1?groups.length+' groups':'';
 return {role:top.role,text:`${ROLE_SHORT[top.role]||top.role} · ${n} sheet${n===1?'':'s'}${via&&via!=='direct'?' · '+via:''}`,via:'sheets',label:`${n} sheet${n===1?'':'s'} shared on their own`,sheets:n};
}

// ---- ADM-01: one person's access (Admin › Permissions › By user), grouped for display.
// shares: from GET /api/admin/access/user/:id. Returns {direct:[...], viaGroups:[...], count}.
export function personAccess(shares=[]){
 const direct=shares.filter(s=>s.via==='direct'),viaGroups=shares.filter(s=>s.via==='group');
 const count=new Set(shares.map(s=>s.resourceType+':'+s.resourceId)).size;
 return {direct,viaGroups,count};
}
// Roles offered when sharing each kind of thing (dashboards, reports and forms: Viewer or Editor).
export function shareRolesFor(type,grantable){return ['report','dashboard','form'].includes(type)?grantable.filter(r=>r==='editor'||r==='viewer'):grantable;}
export const SHARE_NOUN={workspace:'workspace',sheet:'sheet',folder:'folder',report:'report',dashboard:'dashboard',form:'form'};
export const matchesQuery=(u,q)=>!q||lc(u.name).includes(lc(q))||lc(u.email).includes(lc(q));
