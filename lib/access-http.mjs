// v0.14 access: HTTP routes for groups, the access overview, request-access and the client's own roles,
// plus clean-up of shares and pending requests when a sheet or workspace is deleted. Wired in from
// lib/auth-http.mjs (handle(), shareRoutes(), saved()); server.mjs only gains one undo/redo hook.
//
//  GET  /api/groups                              everyone signed in: group names for share pickers
//  GET  /api/admin/groups | POST /api/admin/groups | POST /api/admin/groups/:id      system admins
//  GET  /api/admin/access[?format=csv]           system admins: everyone's effective access
//  GET  /api/access/me                           my effective roles + hidden sheets my formulas name
//  GET  /api/access-requests/check?resourceType=&resourceId=
//  GET  /api/access-requests[?resourceType=&resourceId=]   pending requests I can decide
//  POST /api/access-requests {resourceType,resourceId,role,message}
//  POST /api/access-requests/:id {decision:'approve'|'decline',role?}
import {randomUUID} from 'node:crypto';
import {httpError,onAuditEvent,ROLES} from './users.mjs';
import {atLeast,rank,roleFor,filterState,itemRefs} from './permissions.mjs';
import {expandId} from './routes.mjs';
import {findResource,resourceRole} from './access-list.mjs';// ADM-07
import {accessMatrix,matrixCSV,visibleRoles,hiddenSheetRefs} from './access-model.mjs';

export const REQUEST_ROLES=['viewer','commenter','editor'];
// v0.15 J: access_requests is created by migrations/001_core.sql; queries are async (Postgres).
const reqOut=r=>r&&{id:r.id,userId:r.user_id,resourceType:r.resource_type,resourceId:r.resource_id,role:r.role,message:r.message||'',status:r.status,createdAt:r.created_at,decidedAt:r.decided_at||null,decidedBy:r.decided_by||null,decidedRole:r.decided_role||null};

export function createAccessHttp({db,users,groups,perms,readState,saveState,live=null,json,readJSON,currentUser,asSystem,now=()=>Date.now()}){
 const iso=()=>new Date(now()).toISOString();
 const stmt=(kind,sql)=>(...a)=>db[kind](sql,a);
 const q={
  get:{get:stmt('get','SELECT * FROM access_requests WHERE id=?')},
  pending:{all:stmt('all',"SELECT * FROM access_requests WHERE status='pending' ORDER BY created_at")},
  recent:{all:stmt('all',"SELECT * FROM access_requests WHERE status<>'pending' ORDER BY coalesce(decided_at,created_at) DESC LIMIT 30")},// ADM-08: Admin › Access requests
  pendingFor:{all:stmt('all',"SELECT * FROM access_requests WHERE status='pending' AND resource_type=? AND resource_id=? ORDER BY created_at")},
  mine:{get:stmt('get',"SELECT * FROM access_requests WHERE status='pending' AND user_id=? AND resource_type=? AND resource_id=?")},
  insert:{run:stmt('run','INSERT INTO access_requests(id,user_id,resource_type,resource_id,role,message,status,created_at) VALUES (?,?,?,?,?,?,?,?)')},
  refresh:{run:stmt('run','UPDATE access_requests SET role=?,message=?,created_at=? WHERE id=?')},
  decide:{run:stmt('run','UPDATE access_requests SET status=?,decided_at=?,decided_by=?,decided_role=? WHERE id=?')},
  dropPending:{run:stmt('run',"DELETE FROM access_requests WHERE status='pending' AND resource_type=? AND resource_id=?")},
 };
 const state=()=>readState().state;
 const resourceOf=(st,type,id)=>type==='workspace'?st.workspaces.find(w=>w.id===id):type==='sheet'?st.sheets.find(s=>s.id===id):null;
 const resolve=(st,type,raw)=>{if(!['workspace','sheet'].includes(type)||typeof raw!=='string'||!raw||raw.length>200)return null;const list=type==='workspace'?st.workspaces:st.sheets;return list.find(x=>x.id===raw)||list.find(x=>x.id===expandId(raw))||null;};
 const res=(type,id)=>type==='workspace'?{workspaceId:id}:type==='sheet'?{sheetId:id}:{};
 const roleOf=(user,type,id)=>user?.isAdmin?'owner':roleFor(perms.accessFor(user),state(),res(type,id));
 const reload=userId=>{try{live?.notifyKey(userId,'change',{revision:readState().revision,reload:true});}catch{}};
 const sharesFor=userId=>[...users.sharesFor(userId),...groups.sharesFor(userId)];
 const userName=id=>users.getUser(id)?.name||'Unknown user';
 const signedIn=()=>{const me=currentUser();if(!users.usersExist())throw httpError(401,'Create the first account first.');if(!me)throw httpError(401,'Sign in to continue.');return me;};
 const adminOnly=()=>{const me=signedIn();if(!me.isAdmin)throw httpError(403,'Only an admin can do that.');return me;};

 // Writes inbox items as the system (the requester may not see the sheet the item points to).
 async function saveInbox(change,label,by){
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),auto=(cur.state.dataTables||[]).some(t=>(t.connections||[]).some(c=>c.auto));
   const next=auto?structuredClone(cur.state):{...cur.state,inbox:[...(cur.state.inbox||[])]};change(next);
   try{return await asSystem(()=>saveState(next,cur.revision,label,false,by||'Sheets',''));}catch(e){if(e.status!==409||attempt===3)throw e;}
  }
 }
 const inboxItem=x=>({id:randomUUID(),at:iso(),read:false,kind:'access',...x});

 // Owners/admins of the resource, and (ADM-08) the system admins too, so a request never waits on one person.
 function deciders(type,id,exceptId){
  const all=users.list().filter(u=>u.active&&u.id!==exceptId);
  const managers=all.filter(u=>!u.isAdmin&&atLeast(perms.effectiveRole(u.id,res(type,id)),'admin'));
  return [...managers,...all.filter(u=>u.isAdmin)];
 }
 const askedNames=r=>deciders(r.resource_type,r.resource_id,r.user_id).map(u=>u.name);
 const canDecide=(me,r)=>me.isAdmin||atLeast(roleOf(me,r.resource_type,r.resource_id),'admin');
 const requestView=(r,st)=>{const u=users.getUser(r.user_id),x=resourceOf(st,r.resource_type,r.resource_id);return {...reqOut(r),userName:u?.name||'Unknown user',userEmail:u?.email||'',resourceName:x?.name||null,workspaceName:r.resource_type==='sheet'&&x?st.workspaces.find(w=>w.id===x.workspaceId)?.name||null:null,askedNames:r.status==='pending'?askedNames(r):[],decidedByName:r.decided_by?userName(r.decided_by):null};};

 async function requestRoutes(req,res2,url,me){
  const p=url.pathname,m=req.method,st=state();
  if(p==='/api/access-requests/check'&&m==='GET'){
   const type=url.searchParams.get('resourceType')||'sheet',x=resolve(st,type,url.searchParams.get('resourceId'));
   if(!x)return json(res2,200,{exists:false,canView:false,role:null,pending:null});
   const role=roleOf(me,type,x.id),mine=await q.mine.get(me.id,type,x.id);
   // The name is only returned to people who can open it.
   return json(res2,200,{exists:true,resourceType:type,resourceId:x.id,canView:!!role,role:role||null,name:role?x.name:null,pending:mine?{id:mine.id,role:mine.role,createdAt:mine.created_at,message:mine.message||'',askedNames:askedNames(mine)}:null});
  }
  if(p==='/api/access-requests'&&m==='GET'){
   const type=url.searchParams.get('resourceType'),id=url.searchParams.get('resourceId');
   const rows=type&&id?await q.pendingFor.all(type,id):await q.pending.all();
   const out={requests:rows.filter(r=>resourceOf(st,r.resource_type,r.resource_id)&&canDecide(me,r)).map(r=>requestView(r,st))};
   if(url.searchParams.get('recent')==='1'&&me.isAdmin)out.recent=(await q.recent.all()).map(r=>requestView(r,st));// ADM-08: decided lately
   return json(res2,200,out);
  }
  if(m!=='POST')return json(res2,405,{error:'Method not allowed'});
  const input=await readJSON(req);
  if(p==='/api/access-requests'){
   const type=input.resourceType==='workspace'?'workspace':'sheet',x=resolve(st,type,input.resourceId);if(!x)throw httpError(404,'That '+type+' doesn’t exist any more.');
   const role=input.role===undefined||input.role===''?'viewer':String(input.role);if(!REQUEST_ROLES.includes(role))throw httpError(400,'Ask for viewer, commenter or editor access.');
   const message=String(input.message??'').trim().slice(0,500),have=roleOf(me,type,x.id);
   if(have&&rank(have)>=rank(role))throw httpError(409,'You already have '+have+' access.');
   const existing=await q.mine.get(me.id,type,x.id),label=type==='sheet'?'a sheet':'a workspace';
   if(existing){await q.refresh.run(role,message||existing.message||'',iso(),existing.id);onAuditEvent({action:'access.request',userId:me.id,userName:me.name,entityType:type,entityId:x.id,...res(type,x.id),summary:`${me.name} asked again for ${role} access to ${label}`,after:role,details:{requestId:existing.id,role,message,repeat:true}});return json(res2,200,{request:{id:existing.id,status:'pending',role}});}
   const id=randomUUID();await q.insert.run(id,me.id,type,x.id,role,message,'pending',iso());
   const to=deciders(type,x.id,me.id);
   onAuditEvent({action:'access.request',userId:me.id,userName:me.name,entityType:type,entityId:x.id,...res(type,x.id),summary:`${me.name} asked for ${role} access to ${label}`,after:role,details:{requestId:id,role,message,deciders:to.map(u=>u.id)}});
   if(to.length)await saveInbox(n=>{for(const u of to)n.inbox.push(inboxItem({to:u.name,by:me.name,accessRequestId:id,title:`${me.name} requested access`,...(type==='sheet'?{sheetId:x.id}:{}),text:`${me.name} asked for ${role} access to the ${type} “${x.name}”${message?`: “${message}”`:'.'}`.slice(0,500)}));n.inbox=n.inbox.slice(-1000);},'Access requested',me.name);
   return json(res2,200,{request:{id,status:'pending',role},notified:to.length});
  }
  const dm=p.match(/^\/api\/access-requests\/([^/]+)$/);
  if(dm){
   const r=await q.get.get(decodeURIComponent(dm[1]));if(!r)throw httpError(404,'Request not found.');
   // ADM-08: the person who asked can withdraw a pending request.
   if(input.decision==='withdraw'){
    if(r.user_id!==me.id)throw httpError(403,'Only the person who asked can withdraw this request.');
    if(r.status!=='pending')throw httpError(409,'This request was already '+r.status+'.');
    await q.decide.run('withdrawn',iso(),me.id,null,r.id);
    onAuditEvent({action:'access.withdraw',userId:me.id,userName:me.name,entityType:r.resource_type,entityId:r.resource_id,...res(r.resource_type,r.resource_id),summary:`${me.name} withdrew a request for ${r.role} access`,before:r.role,details:{requestId:r.id}});
    await saveInbox(n=>{n.inbox=n.inbox.map(i=>i.accessRequestId===r.id&&!i.read?{...i,read:true}:i);},'Access request withdrawn',me.name);
    return json(res2,200,{request:reqOut(await q.get.get(r.id))});
   }
   const x=resourceOf(st,r.resource_type,r.resource_id);if(!x||!canDecide(me,r))throw httpError(x?403:404,x?'Only an owner or admin can decide this request.':'That item no longer exists.');
   if(r.status!=='pending')throw httpError(409,'This request was already '+r.status+'.');
   const decision=input.decision;if(!['approve','decline'].includes(decision))throw httpError(400,'Choose approve or decline.');
   const requester=users.getUser(r.user_id),label=r.resource_type==='sheet'?'a sheet':'a workspace';
   const markRead=n=>{n.inbox=n.inbox.map(i=>i.accessRequestId===r.id&&!i.read?{...i,read:true}:i);};
   if(decision==='decline'){
    await q.decide.run('declined',iso(),me.id,null,r.id);
    onAuditEvent({action:'access.decline',userId:me.id,userName:me.name,entityType:r.resource_type,entityId:r.resource_id,...res(r.resource_type,r.resource_id),summary:`Declined ${requester?.name||'someone'}'s request for ${r.role} access to “${x.name}”`,before:r.role,details:{requestId:r.id,targetUserId:r.user_id}});
    await saveInbox(n=>{markRead(n);if(requester?.active)n.inbox.push(inboxItem({to:requester.name,by:me.name,title:'Access request declined',text:`Your request for access to ${label} was declined.`}));},'Access request declined',me.name);
    return json(res2,200,{request:reqOut(await q.get.get(r.id))});
   }
   if(!requester||!requester.active)throw httpError(409,'That person’s account is deactivated.');
   const role=input.role?String(input.role):r.role,myRole=roleOf(me,r.resource_type,r.resource_id);
   if(!ROLES.includes(role)||role==='owner')throw httpError(400,'Choose viewer, commenter, editor or admin.');
   if(!me.isAdmin&&rank(role)>rank(myRole))throw httpError(403,'You can’t give more access than you have.');
   const existing=users.getShare(r.user_id,r.resource_type,r.resource_id);
   if(!existing||rank(existing.role)<rank(role))await users.setShare({userId:r.user_id,resourceType:r.resource_type,resourceId:r.resource_id,role,by:me});
   await q.decide.run('approved',iso(),me.id,role,r.id);
   onAuditEvent({action:'access.approve',userId:me.id,userName:me.name,entityType:r.resource_type,entityId:r.resource_id,...res(r.resource_type,r.resource_id),summary:`Approved ${role} access to “${x.name}” for ${requester.name}`,after:role,details:{requestId:r.id,targetUserId:r.user_id,requestedRole:r.role,role}});
   saveInbox(n=>{markRead(n);n.inbox.push(inboxItem({to:requester.name,by:me.name,title:'Access granted',...(r.resource_type==='sheet'?{sheetId:x.id}:{}),text:`${me.name} gave you ${role} access to the ${r.resource_type} “${x.name}”.`}));},'Access request approved',me.name);
   reload(r.user_id);
   return json(res2,200,{request:reqOut(await q.get.get(r.id))});
  }
  return json(res2,404,{error:'Not found'});
 }

 async function groupRoutes(req,res2,url){
  const me=adminOnly(),p=url.pathname,m=req.method;
  const full=g=>g&&{...g,members:g.memberIds.map(id=>users.getUser(id)).filter(Boolean).map(u=>({id:u.id,name:u.name,email:u.email,active:!!u.active})),shares:groups.listShares({groupId:g.id}).length};
  if(p==='/api/admin/groups'&&m==='GET')return json(res2,200,{groups:groups.list().map(full)});
  if(m!=='POST')return json(res2,405,{error:'Method not allowed'});
  const input=await readJSON(req);
  if(p==='/api/admin/groups'){const g=await groups.create({name:input.name,description:input.description,memberIds:input.memberIds||input.addUserIds},{by:me});g.memberIds.forEach(reload);return json(res2,200,{group:full(g)});}
  const gm=p.match(/^\/api\/admin\/groups\/([^/]+)$/);if(!gm)return json(res2,404,{error:'Not found'});
  const r=await groups.update(decodeURIComponent(gm[1]),{name:input.name,description:input.description,addUserIds:input.addUserIds,removeUserIds:input.removeUserIds,delete:!!input.delete},{by:me});
  r.affectedUserIds.forEach(reload);
  return json(res2,200,r.deleted?{deleted:true}:{group:full(r.group)});
 }

 function overview(){return accessMatrix({state:state(),users:users.list(),userShares:users.listShares(),groupShares:groups.listShares(),memberships:groups.memberships()});}

 return {
  sharesFor,groups,
  // Returns true when the request was answered here.
  async handle(req,res2,url){
   const p=url.pathname;
   if(p==='/api/groups'){signedIn();return json(res2,200,{groups:groups.directory()});}
   if(p==='/api/admin/groups'||p.startsWith('/api/admin/groups/'))return groupRoutes(req,res2,url);
   if(p==='/api/admin/access'){adminOnly();const m=overview();if(url.searchParams.get('format')==='csv'){res2.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="access-${new Date(now()).toISOString().slice(0,10)}.csv"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res2.end('﻿'+matrixCSV(m));return true;}return json(res2,200,m);}
   if(p==='/api/access/me'){
    const me=signedIn(),st=state();if(me.isAdmin)return json(res2,200,{isAdmin:true,workspaces:{},sheets:{},hidden:{names:[],ids:[]}});
    const a=perms.accessFor(me),roles=visibleRoles(st,a),seen=new Set(Object.keys(roles.sheets)),all=new Set((st.sheets||[]).map(x=>x.id)),view=filterState(st,a);
    // ADM-07: reports and dashboards shared with this person that read sheets they can't open (they see only the rest).
    const hiddenSources={},itemRoles={};for(const k of ['reports','dashboards'])for(const x of view[k]||[]){const n=itemRefs(x).filter(id=>all.has(id)&&!seen.has(id)).length;if(n)hiddenSources[x.id]=n;itemRoles[x.id]=resourceRole(a,st,findResource(st,k.slice(0,-1),x.id))||'viewer';}
    return json(res2,200,{isAdmin:false,...roles,hidden:hiddenSheetRefs(st,seen),hiddenSources,itemRoles});
   }
   if(p==='/api/access-requests'||p.startsWith('/api/access-requests/'))return requestRoutes(req,res2,url,signedIn());
   return false;
  },
  // Share dialog: extra data for GET /api/shares/:type/:id.
  async shareExtras(type,id,canManage){
   if(!canManage)return {groupShares:[],requests:[]};const st=state();
   return {groupShares:groups.listShares({resourceType:type,resourceId:id}).map(s=>({...s,memberCount:groups.memberIds(s.groupId).length})),requests:(await q.pendingFor.all(type,id)).map(r=>requestView(r,st))};
  },
  // POST /api/shares/:type/:id with {groupId, role}: same limits as sharing with a person.
  async shareGroup({me,type,id,input,myRole}){
   const role=input.role===undefined||input.role===null||input.role===''?null:String(input.role);
   if(role!==null&&!ROLES.includes(role))throw httpError(400,'Choose a role: viewer, commenter, editor, admin or owner.');
   if(!me.isAdmin){const existing=groups.getShare(input.groupId,type,id);if((role==='owner'||existing?.role==='owner')&&myRole!=='owner')throw httpError(403,'Only an owner can add or change owners.');if(role&&rank(role)>rank(myRole))throw httpError(403,'You can’t give more access than you have.');}
   const share=await groups.setShare({groupId:input.groupId,resourceType:type,resourceId:id,role,by:me});
   groups.memberIds(input.groupId).forEach(reload);return share;
  },
  // After a save (and undo/redo): deleting a sheet or workspace removes its shares and pending requests.
  async cleanup(prev,next){
   if(!prev||!next)return;
   const gone=(a,b)=>{const keep=new Set((b||[]).map(x=>x.id));return (a||[]).filter(x=>!keep.has(x.id));};
   const forms=st=>(st.sheets||[]).flatMap(sh=>(sh.forms||[]).map(f=>({id:f.id,name:f.name||'Form'})));
   for(const [type,list] of [['sheet',gone(prev.sheets,next.sheets)],['workspace',gone(prev.workspaces,next.workspaces)],['folder',gone(prev.folders,next.folders)],['report',gone(prev.reports,next.reports)],['dashboard',gone(prev.dashboards,next.dashboards)],['form',gone(forms(prev),forms(next))]/* ADM-07 */])for(const x of list){
    try{const s=await users.shares.drop({resource_type:type,resource_id:x.id}),r=(await q.dropPending.run(type,x.id)).changes;if(s||r)onAuditEvent({action:'share.cleanup',userId:currentUser()?.id||null,userName:currentUser()?.name||null,entityType:type,entityId:x.id,...res(type,x.id),summary:`Removed ${s} share${s===1?'':'s'}${r?` and ${r} pending request${r===1?'':'s'}`:''} of deleted ${type} “${x.name}”`,details:{shares:s,requests:r}});}catch(e){console.error('Could not remove shares: '+e.message);}
   }
  },
 };
}
