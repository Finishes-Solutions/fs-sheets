// ADM-01 / ADM-07: who can open something, and why. Pure (no database) so tests can call it directly.
//
// Access to a sheet can come from the sheet itself, its folder or its workspace, each shared with a person or a
// group. Access to a report or dashboard comes from the item or its workspace; to a form, from the form or its
// sheet (and so on up). accessList() walks those scopes and returns one row per person (highest role first, with
// every route listed) and one row per group share, so the Share dialog and Admin can show the same full answer.
import {rank,roleFor,itemShareRole} from './permissions.mjs';

const arr=v=>Array.isArray(v)?v:[];
export const RESOURCE_NOUN={workspace:'workspace',sheet:'sheet',folder:'folder',report:'report',dashboard:'dashboard',form:'form'};
const ROLE_WORD={viewer:'Viewer',commenter:'Commenter',editor:'Editor',admin:'Admin',owner:'Owner'};

// Finds the thing being shared. Returns {type,id,name,workspaceId,sheetId?,folderId?} or null.
export function findResource(state,type,id){
 const st=state||{};
 if(type==='workspace'){const w=arr(st.workspaces).find(x=>x.id===id);return w&&{type,id,name:w.name,workspaceId:w.id};}
 if(type==='sheet'){const s=arr(st.sheets).find(x=>x.id===id);return s&&{type,id,name:s.name,workspaceId:s.workspaceId,folderId:s.folderId||null};}
 if(type==='folder'){const f=arr(st.folders).find(x=>x.id===id);return f&&{type,id,name:f.name,workspaceId:f.workspaceId};}
 if(type==='report'||type==='dashboard'){const x=arr(st[type+'s']).find(r=>r.id===id);return x&&{type,id,name:x.name,workspaceId:x.workspaceId||null,sheetIds:arr(x.sheetIds)};}
 if(type==='form'){for(const s of arr(st.sheets))for(const f of arr(s.forms))if(f.id===id)return {type,id,name:f.name||'Form',workspaceId:s.workspaceId,sheetId:s.id,sheetName:s.name,folderId:s.folderId||null};return null;}
 return null;
}

// The scopes whose shares reach a resource, most specific first: [{type,id,name}].
export function accessScopes(state,res){
 if(!res)return [];
 const st=state||{},out=[{type:res.type,id:res.id,name:res.name}];
 const folder=id=>{const f=arr(st.folders).find(x=>x.id===id);if(f)out.push({type:'folder',id:f.id,name:f.name});};
 const ws=id=>{const w=arr(st.workspaces).find(x=>x.id===id);if(w)out.push({type:'workspace',id:w.id,name:w.name});};
 if(res.type==='form'){out.push({type:'sheet',id:res.sheetId,name:res.sheetName});if(res.folderId)folder(res.folderId);ws(res.workspaceId);}
 else if(res.type==='sheet'){if(res.folderId)folder(res.folderId);ws(res.workspaceId);}
 else if(res.type==='folder'||res.type==='report'||res.type==='dashboard'){if(res.workspaceId)ws(res.workspaceId);}
 return out;
}

const routeText=(r,resType)=>{
 const where=r.scope===resType?`this ${RESOURCE_NOUN[resType]}`:r.scope==='workspace'?'workspace':`${RESOURCE_NOUN[r.scope]} ${r.scopeName}`;
 const how=r.groupName?` (${r.groupName})`:'';
 return r.scope===resType&&!r.groupName?`${ROLE_WORD[r.role]} on this ${RESOURCE_NOUN[resType]}`:`${ROLE_WORD[r.role]} via ${where}${how}`;
};

// users: [{id,name,email,active,isAdmin}]; userShares: [{userId,resourceType,resourceId,role,createdBy,createdAt}];
// groupShares: [{groupId,groupName,resourceType,resourceId,role,createdBy,createdAt}]; members: Map groupId -> [userId].
// Returns {resource, people:[{userId,name,email,active,isAdmin,role,own,routes,text}], groups:[...], admins:[{id,name}], total}.
export function accessList({state,type,id,users=[],userShares=[],groupShares=[],members=new Map()}){
 const res=findResource(state,type,id);if(!res)return null;
 const scopes=accessScopes(state,res),byUser=new Map(users.map(u=>[u.id,u])),nameOf=uid=>byUser.get(uid)?.name||null;
 const at=(list,s)=>list.filter(x=>x.resourceType===s.type&&x.resourceId===s.id);
 const routes=new Map(),add=(uid,r)=>{if(!routes.has(uid))routes.set(uid,[]);routes.get(uid).push(r);};
 const groups=[];
 for(const s of scopes){
  for(const x of at(userShares,s))add(x.userId,{role:x.role,scope:s.type,scopeName:s.name,direct:true,createdBy:x.createdBy||null,createdByName:nameOf(x.createdBy),createdAt:x.createdAt||null});
  for(const g of at(groupShares,s)){
   const ids=arr(members.get(g.groupId));
   groups.push({groupId:g.groupId,groupName:g.groupName||'Deleted group',role:g.role,scope:s.type,scopeName:s.name,own:s.type===type,memberCount:ids.length,members:ids.map(u=>({id:u,name:nameOf(u)||'Unknown user',active:byUser.get(u)?.active!==false})).sort((a,b)=>a.name.localeCompare(b.name)),createdByName:nameOf(g.createdBy),createdAt:g.createdAt||null});
   for(const u of ids)add(u,{role:g.role,scope:s.type,scopeName:s.name,groupId:g.groupId,groupName:g.groupName||'Deleted group',createdByName:nameOf(g.createdBy),createdAt:g.createdAt||null});
  }
 }
 const people=[];
 for(const [uid,list] of routes){
  const u=byUser.get(uid);if(!u||u.active===false)continue;// deactivated people can't open anything
  // Highest role first; on a tie the more specific scope (earlier) wins, and a person's own share before a group's.
  const order=new Map(scopes.map((s,i)=>[s.type,i]));
  list.sort((a,b)=>rank(b.role)-rank(a.role)||order.get(a.scope)-order.get(b.scope)||(a.direct?0:1)-(b.direct?0:1));
  const own=list.find(r=>r.direct&&r.scope===type)||null;
  people.push({userId:uid,name:u.name,email:u.email||'',active:true,isAdmin:!!u.isAdmin,role:list[0].role,own:own?{role:own.role,createdByName:own.createdByName,createdAt:own.createdAt}:null,routes:list,text:routeText(list[0],type)+(list.length>1?` · ${list.length-1} more way${list.length===2?'':'s'}`:'')});
 }
 people.sort((a,b)=>rank(b.role)-rank(a.role)||String(a.name).localeCompare(String(b.name)));
 const order=new Map(scopes.map((s,i)=>[s.type,i]));
 groups.sort((a,b)=>order.get(a.scope)-order.get(b.scope)||rank(b.role)-rank(a.role)||a.groupName.localeCompare(b.groupName));
 const listed=new Set(people.map(p=>p.userId));
 const admins=users.filter(u=>u.isAdmin&&u.active!==false&&!listed.has(u.id)).map(u=>({id:u.id,name:u.name}));
 return {resource:res,scopes,people,groups,admins,total:people.length};
}

// Everything shared with one person, directly or through their groups: [{resourceType,resourceId,role,via,groupId?,
// groupName?,createdBy,createdByName,createdAt}]. Used by Admin › Permissions › By user.
export function personShares({userId,userShares=[],groupShares=[],memberships=new Map(),users=[]}){
 const nameOf=uid=>users.find(u=>u.id===uid)?.name||null,mine=new Set(arr(memberships.get(userId)));
 const out=userShares.filter(s=>s.userId===userId).map(s=>({resourceType:s.resourceType,resourceId:s.resourceId,role:s.role,via:'direct',createdBy:s.createdBy||null,createdByName:nameOf(s.createdBy),createdAt:s.createdAt||null}));
 for(const g of groupShares)if(mine.has(g.groupId))out.push({resourceType:g.resourceType,resourceId:g.resourceId,role:g.role,via:'group',groupId:g.groupId,groupName:g.groupName||'Deleted group',createdBy:g.createdBy||null,createdByName:nameOf(g.createdBy),createdAt:g.createdAt||null});
 return out;
}

// The signed-in person's role on a resource of any shareable type (system admins: owner). Mirrors the save checks
// in lib/permissions.mjs: a folder share reaches its sheets; a report or dashboard is also editable by someone who can
// edit every sheet it reads (so they may share it too, as they could share those sheets).
export function resourceRole(access,state,res){
 if(!access||!res)return null;if(access.isAdmin)return 'owner';
 const best=(...l)=>l.filter(Boolean).reduce((a,b)=>!a||rank(b)>rank(a)?b:a,null);
 const ws=res.workspaceId?access.ws.get(res.workspaceId)||null:null,item=itemShareRole(access,res.type,res.id);
 if(res.type==='workspace')return ws;
 if(res.type==='sheet')return roleFor(access,state,{workspaceId:res.workspaceId,sheetId:res.id,folderId:res.folderId||null});
 if(res.type==='folder')return best(ws,item);
 if(res.type==='form')return best(item,roleFor(access,state,{workspaceId:res.workspaceId,sheetId:res.sheetId,folderId:res.folderId||null}));
 const ids=new Set(arr(state?.sheets).map(s=>s.id)),refs=arr(res.sheetIds).filter(id=>ids.has(id));
 let derived=null;if(refs.length){const roles=refs.map(id=>roleFor(access,state,{sheetId:id}));if(roles.every(Boolean))derived=roles.reduce((a,b)=>rank(b)<rank(a)?b:a);}
 return best(item,ws,derived);
}
