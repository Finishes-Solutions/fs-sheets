// v0.14 access: pure helpers (no database) for the access overview matrix, the roles a client
// shows, and which hidden sheets a visible formula refers to (#NO ACCESS).
import {rank,higher,roleFor} from './permissions.mjs';

const arr=v=>Array.isArray(v)?v:[];
// Best of several {role,...} sources; on a tie the earlier (more specific) source wins.
const best=list=>list.filter(x=>x&&x.role).reduce((a,b)=>!a||rank(b.role)>rank(a.role)?b:a,null);

// Everyone's effective access. users: [{id,name,email,isAdmin,active}]; userShares: [{userId,resourceType,
// resourceId,role}]; groupShares: [{groupId,groupName,resourceType,resourceId,role}]; memberships: Map
// userId -> [groupId]. Cells only for people with access: {userId,resourceType,resourceId,role,via,label,groupId?}
// via: 'admin' | 'direct' | 'group' | 'workspace' (a sheet role that comes from its workspace).
export function accessMatrix({state,users=[],userShares=[],groupShares=[],memberships=new Map()}){
 const workspaces=arr(state?.workspaces).map(w=>({id:w.id,name:w.name}));
 const sheets=arr(state?.sheets).map(s=>({id:s.id,name:s.name,workspaceId:s.workspaceId,folderId:s.folderId||null}));
 const folderName=new Map(arr(state?.folders).map(f=>[f.id,f.name]));// ADM-07: a folder share reaches its sheets
 const own=new Map(),grp=new Map(),key=(t,id)=>t+':'+id;
 for(const s of userShares){const k=s.userId+'|'+key(s.resourceType,s.resourceId);own.set(k,higher(own.get(k),s.role));}
 for(const s of groupShares){const k=key(s.resourceType,s.resourceId);if(!grp.has(k))grp.set(k,[]);grp.get(k).push(s);}
 const sources=(u,t,id)=>{const out=[],d=own.get(u.id+'|'+key(t,id));if(d)out.push({role:d,via:'direct',label:'Direct'});const mine=new Set(memberships.get(u.id)||[]);for(const g of grp.get(key(t,id))||[])if(mine.has(g.groupId))out.push({role:g.role,via:'group',groupId:g.groupId,label:'Group: '+(g.groupName||'?')});return out;};
 const cells=[];
 for(const u of users){
  if(u.isAdmin){for(const w of workspaces)cells.push({userId:u.id,resourceType:'workspace',resourceId:w.id,role:'owner',via:'admin',label:'System admin'});for(const s of sheets)cells.push({userId:u.id,resourceType:'sheet',resourceId:s.id,role:'owner',via:'admin',label:'System admin'});continue;}
  const wsBest=new Map();
  for(const w of workspaces){const b=best(sources(u,'workspace',w.id));if(b){wsBest.set(w.id,b);cells.push({userId:u.id,resourceType:'workspace',resourceId:w.id,...b});}}
  for(const s of sheets){const own=best(sources(u,'sheet',s.id)),ws=wsBest.get(s.workspaceId),inherited=ws&&{role:ws.role,via:'workspace',...(ws.groupId?{groupId:ws.groupId}:{}),label:'Workspace ('+(ws.via==='group'?'group: '+ws.label.replace(/^Group: /,''):'direct')+')'};const fb=s.folderId?best(sources(u,'folder',s.folderId)):null,folder=fb&&{role:fb.role,via:'folder',...(fb.groupId?{groupId:fb.groupId}:{}),label:'Folder '+(folderName.get(s.folderId)||'')+' ('+(fb.via==='group'?'group: '+fb.label.replace(/^Group: /,''):'direct')+')'};const b=best([own,folder,inherited]);if(b)cells.push({userId:u.id,resourceType:'sheet',resourceId:s.id,...b});}
 }
 return {users:users.map(u=>({id:u.id,name:u.name,email:u.email,isAdmin:!!u.isAdmin,active:u.active!==false})),workspaces,sheets:sheets.map(({folderId,...s})=>s),cells};
}
const csvCell=v=>{const s=String(v??'');const t=/^[=+\-@\t\r]/.test(s)?"'"+s:s;return /[",\n\r]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;};
// One line per person and workspace or sheet they can open (people without any access get one 'No access' line).
export function matrixCSV(m){
 const ws=new Map(m.workspaces.map(w=>[w.id,w])),sh=new Map(m.sheets.map(s=>[s.id,s])),byUser=new Map();
 for(const c of m.cells){if(!byUser.has(c.userId))byUser.set(c.userId,[]);byUser.get(c.userId).push(c);}
 const lines=[['User','Email','System admin','Active','Type','Workspace','Sheet','Role','Via']];
 for(const u of [...m.users].sort((a,b)=>String(a.name).localeCompare(String(b.name)))){
  const list=byUser.get(u.id)||[];if(!list.length){lines.push([u.name,u.email,u.isAdmin?'yes':'no',u.active?'yes':'no','','','','No access','']);continue;}
  const where=c=>c.resourceType==='workspace'?[ws.get(c.resourceId)?.name||'',' ']:[ws.get(sh.get(c.resourceId)?.workspaceId)?.name||'',sh.get(c.resourceId)?.name||''];
  for(const c of list.sort((a,b)=>where(a)[0].localeCompare(where(b)[0])||(a.resourceType==='workspace'?-1:b.resourceType==='workspace'?1:where(a)[1].localeCompare(where(b)[1])))){const [w,s]=where(c);lines.push([u.name,u.email,u.isAdmin?'yes':'no',u.active?'yes':'no',c.resourceType,w,s.trim(),c.role,c.label]);}
 }
 return lines.map(l=>l.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

// The roles a signed-in person has on what they can see: {workspaces:{id:role}, sheets:{id:role}} (effective).
export function visibleRoles(state,access){
 const out={workspaces:{},sheets:{}};if(!access)return out;
 for(const w of arr(state?.workspaces)){const r=roleFor(access,state,{workspaceId:w.id});if(r)out.workspaces[w.id]=r;}
 for(const s of arr(state?.sheets)){const r=roleFor(access,state,{workspaceId:s.workspaceId,sheetId:s.id});if(r)out.sheets[s.id]=r;}
 return out;
}

// Sheet names and ids that visible sheets refer to (cross-sheet formulas, connected/mirror cells) but the
// person cannot open. Only names already written in visible formulas are returned, so nothing new leaks.
const CROSS=/\{([^{}]*?)::/g,A1=/(?:'((?:[^']|'')+)'|([A-Za-z_][\w. ]*))!\$?[A-Za-z]{1,3}/g;
export function formulaSheetNames(text){
 const out=new Set(),s=String(text||'');if(!s.startsWith('='))return out;
 for(const m of s.matchAll(CROSS))out.add(m[1]);
 for(const m of s.matchAll(A1))out.add((m[1]||m[2]).replace(/''/g,"'").trim());
 return out;
}
export function hiddenSheetRefs(full,visibleIds){
 const visible=visibleIds instanceof Set?visibleIds:new Set(visibleIds||[]),hidden=arr(full?.sheets).filter(s=>!visible.has(s.id));
 if(!hidden.length)return {names:[],ids:[]};
 const exact=new Map(hidden.map(s=>[s.name,s])),lower=new Map(hidden.map(s=>[String(s.name).toLowerCase(),s])),hiddenIds=new Set(hidden.map(s=>s.id));
 const names=new Set(),ids=new Set();
 const scan=text=>{for(const n of formulaSheetNames(text)){if(exact.has(n)||lower.has(n.toLowerCase()))names.add(n);}};
 for(const s of arr(full.sheets)){if(!visible.has(s.id))continue;
  const connected=new Set();for(const c of arr(s.columns)){scan(c.formula);if(c.type==='connected')connected.add(c.id);}
  for(const r of arr(s.rows))for(const [cid,v] of Object.entries(r.cells||{})){
   if(typeof v==='string'){if(v.startsWith('='))scan(v);}
   else if(connected.has(cid)&&Array.isArray(v))for(const ref of v)if(ref&&hiddenIds.has(ref.sheetId))ids.add(ref.sheetId);
  }
 }
 return {names:[...names],ids:[...ids]};
}
