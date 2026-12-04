// v0.14 access: user groups. A group share (shares.principal_type='group', shares.user_id = group id)
// applies to every member; the effective role is the highest of a person's own and their groups' shares.
import {randomUUID} from 'node:crypto';
import {onAuditEvent,httpError,ROLES,RESOURCE_TYPES} from './users.mjs';
import {createSerial} from './db.mjs';// v0.15 J
export function cleanGroupName(v){const n=String(v??'').trim().replace(/\s+/g,' ');if(!n||n.length>80)throw httpError(400,'Enter a group name (up to 80 characters).');return n;}
const cleanDescription=v=>String(v??'').trim().slice(0,300);
const ids=v=>Array.isArray(v)?[...new Set(v.filter(x=>typeof x==='string'&&x))]:[];
export const groupShareOut=(s,name)=>s&&{principalType:'group',groupId:s.user_id,groupName:name??null,resourceType:s.resource_type,resourceId:s.resource_id,role:s.role,createdAt:s.created_at,createdBy:s.created_by||null};


// v0.15 J: groups and memberships are mirrored in memory like accounts and shares (lib/users.mjs): reads are
// synchronous, every change is written to Postgres first and applied to the mirror after it commits.
// `shares` is the share table from createShareTable() (the same object the user store uses).
export function createGroupStore(db,{getUser,shares,now=()=>Date.now()}){
 const iso=t=>new Date(t).toISOString();
 const groups=new Map(),members=new Map();// group id -> row; group id -> Set(user id)
 const lc=v=>String(v??'').toLowerCase();
 const nocase=(a,b)=>{const x=lc(a.name),y=lc(b.name);return x<y?-1:x>y?1:0;};
 const q={
  all:()=>[...groups.values()].sort(nocase),
  byId:id=>groups.get(id)||null,
  byName:name=>{const n=lc(name);for(const g of groups.values())if(lc(g.name)===n)return g;return null;},
  groupsOf:userId=>[...groups.values()].filter(g=>members.get(g.id)?.has(userId)).sort(nocase),
 };
 const serial=createSerial();
 const memberIds=id=>[...(members.get(id)||[])];
 const out=g=>g&&{id:g.id,name:g.name,description:g.description||'',createdAt:g.created_at,createdBy:g.created_by||null,memberIds:memberIds(g.id)};
 const raw=id=>q.byId(String(id||''));
 const who=by=>({userId:by?.id||null,userName:by?.name||null});
 const nameOf=id=>getUser(id)?.name||id;
 const checkUsers=list=>{for(const u of list)if(!getUser(u))throw httpError(404,'User not found.');return list;};
 const audit=(action,g,summary,extra={},by)=>onAuditEvent({action,...who(by),entityType:'group',entityId:g.id,summary,...extra});
 const groupShares=f=>shares.where({...f,principal_type:'group'});
 const named=s=>groupShareOut(s,raw(s.user_id)?.name??null);

 const api={
  async load(){
   groups.clear();members.clear();
   for(const g of await db.all('SELECT id,name,description,created_at,created_by FROM groups'))groups.set(g.id,{...g});
   for(const m of await db.all('SELECT group_id,user_id FROM group_members ORDER BY group_id,user_id')){if(!members.has(m.group_id))members.set(m.group_id,new Set());members.get(m.group_id).add(m.user_id);}
  },
  list:()=>q.all().map(out),
  get:id=>out(raw(id)),
  // Everyone signed in sees group names (for share pickers); members only for admins.
  directory:()=>q.all().map(g=>({id:g.id,name:g.name,description:g.description||'',memberCount:memberIds(g.id).length})),
  memberships:()=>{const m=new Map();for(const [gid,set] of members)for(const uid of set){if(!m.has(uid))m.set(uid,[]);m.get(uid).push(gid);}return m;},
  groupsOf:userId=>q.groupsOf(String(userId||'')).map(g=>({id:g.id,name:g.name})),
  memberIds,
  async create({name,description='',memberIds:add=[]},{by=null}={}){
   name=cleanGroupName(name);description=cleanDescription(description);const list=checkUsers(ids(add));
   return serial(async()=>{
    if(q.byName(name))throw httpError(409,'A group with that name already exists.');
    const id='grp_'+randomUUID(),row={id,name,description,created_at:iso(now()),created_by:by?.id||null};
    await db.tx(async t=>{
     try{await t.run('INSERT INTO groups(id,name,description,created_at,created_by) VALUES (?,?,?,?,?)',[id,name,description,row.created_at,row.created_by]);}
     catch(e){throw e.code==='23505'?httpError(409,'A group with that name already exists.'):e;}
     for(const u of list)await t.run('INSERT INTO group_members(group_id,user_id) VALUES (?,?) ON CONFLICT DO NOTHING',[id,u]);
    });
    groups.set(id,row);members.set(id,new Set(list));
    const g=raw(id);audit('group.create',g,`Created group ${name}`,{after:name,details:{name,description,memberIds:list}},by);
    for(const u of list)audit('group.member_add',g,`Added ${nameOf(u)} to ${name}`,{details:{targetUserId:u}},by);
    return out(g);
   });
  },
  // patch: {name?,description?,addUserIds?,removeUserIds?,delete?}. Returns {group|null, deleted, affectedUserIds}.
  async update(id,patch={},{by=null}={}){
   return serial(async()=>{
    const g=raw(id);if(!g)throw httpError(404,'Group not found.');
    if(patch.delete){
     const affected=memberIds(g.id);
     await db.tx(async t=>{await shares.drop({principal_type:'group',user_id:g.id},t);await t.run('DELETE FROM group_members WHERE group_id=?',[g.id]);await t.run('DELETE FROM groups WHERE id=?',[g.id]);}).catch(async e=>{await shares.load();throw e;});
     groups.delete(g.id);members.delete(g.id);
     audit('group.delete',g,`Deleted group ${g.name}`,{before:g.name,details:{name:g.name,memberIds:affected}},by);return {group:null,deleted:true,affectedUserIds:affected};
    }
    const name=patch.name!==undefined?cleanGroupName(patch.name):g.name,description=patch.description!==undefined?cleanDescription(patch.description):g.description||'';
    const add=checkUsers(ids(patch.addUserIds)),remove=ids(patch.removeUserIds),before=new Set(memberIds(g.id));
    const renamed=name!==g.name||description!==(g.description||'');
    if(renamed){const other=q.byName(name);if(other&&other.id!==g.id)throw httpError(409,'A group with that name already exists.');}
    const added=add.filter(u=>!before.has(u)),removed=remove.filter(u=>before.has(u));
    await db.tx(async t=>{
     if(renamed){try{await t.run('UPDATE groups SET name=?,description=? WHERE id=?',[name,description,g.id]);}catch(e){throw e.code==='23505'?httpError(409,'A group with that name already exists.'):e;}}
     for(const u of added)await t.run('INSERT INTO group_members(group_id,user_id) VALUES (?,?) ON CONFLICT DO NOTHING',[g.id,u]);
     for(const u of removed)await t.run('DELETE FROM group_members WHERE group_id=? AND user_id=?',[g.id,u]);
    });
    if(renamed){groups.set(g.id,{...g,name,description});audit('group.update',{id:g.id},name!==g.name?`Renamed group ${g.name} to ${name}`:`Updated group ${name}`,{before:JSON.stringify({name:g.name,description:g.description||''}),after:JSON.stringify({name,description})},by);}
    const set=members.get(g.id)||new Set();members.set(g.id,set);const affected=[];
    for(const u of added){set.add(u);affected.push(u);audit('group.member_add',{id:g.id},`Added ${nameOf(u)} to ${name}`,{details:{targetUserId:u}},by);}
    for(const u of removed){set.delete(u);affected.push(u);audit('group.member_remove',{id:g.id},`Removed ${nameOf(u)} from ${name}`,{details:{targetUserId:u}},by);}
    return {group:out(raw(g.id)),deleted:false,affectedUserIds:affected};
   });
  },
  // ---- Group shares
  // A person's shares through the groups they belong to.
  sharesFor:userId=>{const uid=String(userId||''),mine=new Set([...members].filter(([,s])=>s.has(uid)).map(([gid])=>gid));return mine.size?groupShares().filter(s=>mine.has(s.user_id)&&groups.has(s.user_id)).map(named):[];},
  listShares({groupId,resourceType,resourceId}={}){
   if(groupId)return groupShares({user_id:String(groupId)}).map(named);
   if(resourceType&&resourceId)return groupShares({resource_type:String(resourceType),resource_id:String(resourceId)}).map(named);
   return groupShares().map(named);
  },
  getShare:(groupId,resourceType,resourceId)=>{const s=shares.one({principal_type:'group',user_id:String(groupId),resource_type:String(resourceType),resource_id:String(resourceId)});return s?named(s):null;},
  // role null removes the share.
  async setShare({groupId,resourceType,resourceId,role,by=null}){
   if(!RESOURCE_TYPES.includes(resourceType))throw httpError(400,'Share a workspace, folder, sheet, report, dashboard or form.');
   if(typeof resourceId!=='string'||!resourceId||resourceId.length>200)throw httpError(400,'Choose what to share.');
   const g=raw(groupId);if(!g)throw httpError(404,'Group not found.');
   const f={principal_type:'group',user_id:g.id,resource_type:resourceType,resource_id:resourceId};
   const before=shares.one(f),scope={entityType:resourceType,entityId:resourceId,workspaceId:resourceType==='workspace'?resourceId:undefined,sheetId:resourceType==='sheet'?resourceId:undefined};
   if(role===null||role===undefined||role===''){if(before){await shares.drop(f);onAuditEvent({action:'share.remove',...who(by),...scope,summary:`Removed group ${g.name}'s ${before.role} access`,before:before.role,details:{targetGroupId:g.id,role:before.role}});}return null;}
   if(!ROLES.includes(role))throw httpError(400,'Choose a role: viewer, commenter, editor, admin or owner.');
   if(before?.role===role)return groupShareOut(before,g.name);
   await shares.put({...f,role,created_at:iso(now()),created_by:by?.id||null});
   onAuditEvent({action:'share.set',...who(by),...scope,summary:`Gave group ${g.name} ${role} access`,before:before?.role||null,after:role,details:{targetGroupId:g.id,role,previousRole:before?.role||null}});
   return groupShareOut(shares.one(f),g.name);
  },
 };
 return api;
}
export async function openGroupStore(db,opts){const store=createGroupStore(db,opts);await store.load();return store;}
