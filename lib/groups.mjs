// v0.14 access: user groups. A group share (shares.principal_type='group', shares.user_id = group id)
// applies to every member; the effective role is the highest of a person's own and their groups' shares.
import {randomUUID} from 'node:crypto';
import {onAuditEvent,httpError,ROLES,RESOURCE_TYPES} from './users.mjs';

export function ensureGroupSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by TEXT);
 CREATE TABLE IF NOT EXISTS group_members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (group_id,user_id));
 CREATE INDEX IF NOT EXISTS group_members_user ON group_members(user_id);`);
 if(!db.prepare('PRAGMA table_info(shares)').all().some(c=>c.name==='principal_type'))db.exec("ALTER TABLE shares ADD COLUMN principal_type TEXT NOT NULL DEFAULT 'user'");
}
export function cleanGroupName(v){const n=String(v??'').trim().replace(/\s+/g,' ');if(!n||n.length>80)throw httpError(400,'Enter a group name (up to 80 characters).');return n;}
const cleanDescription=v=>String(v??'').trim().slice(0,300);
const ids=v=>Array.isArray(v)?[...new Set(v.filter(x=>typeof x==='string'&&x))]:[];
export const groupShareOut=(s,name)=>s&&{principalType:'group',groupId:s.user_id,groupName:name??null,resourceType:s.resource_type,resourceId:s.resource_id,role:s.role,createdAt:s.created_at,createdBy:s.created_by||null};

export function createGroupStore(db,{getUser,now=()=>Date.now()}){
 ensureGroupSchema(db);
 const iso=t=>new Date(t).toISOString();
 const q={
  all:db.prepare('SELECT * FROM groups ORDER BY name COLLATE NOCASE'),
  byId:db.prepare('SELECT * FROM groups WHERE id=?'),
  byName:db.prepare('SELECT * FROM groups WHERE name=? COLLATE NOCASE'),
  insert:db.prepare('INSERT INTO groups(id,name,description,created_at,created_by) VALUES (?,?,?,?,?)'),
  rename:db.prepare('UPDATE groups SET name=?,description=? WHERE id=?'),
  drop:db.prepare('DELETE FROM groups WHERE id=?'),
  members:db.prepare('SELECT user_id FROM group_members WHERE group_id=?'),
  allMembers:db.prepare('SELECT group_id,user_id FROM group_members'),
  groupsOf:db.prepare('SELECT g.* FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.name COLLATE NOCASE'),
  addMember:db.prepare('INSERT OR IGNORE INTO group_members(group_id,user_id) VALUES (?,?)'),
  dropMember:db.prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?'),
  dropMembers:db.prepare('DELETE FROM group_members WHERE group_id=?'),
  sharesForUser:db.prepare("SELECT s.*,g.name group_name FROM group_members m JOIN shares s ON s.user_id=m.group_id AND s.principal_type='group' JOIN groups g ON g.id=m.group_id WHERE m.user_id=?"),
  sharesForGroup:db.prepare("SELECT * FROM shares WHERE principal_type='group' AND user_id=? ORDER BY created_at"),
  sharesForResource:db.prepare("SELECT s.*,g.name group_name FROM shares s LEFT JOIN groups g ON g.id=s.user_id WHERE s.principal_type='group' AND s.resource_type=? AND s.resource_id=? ORDER BY s.created_at"),
  allShares:db.prepare("SELECT s.*,g.name group_name FROM shares s LEFT JOIN groups g ON g.id=s.user_id WHERE s.principal_type='group' ORDER BY s.created_at"),
  share:db.prepare("SELECT * FROM shares WHERE principal_type='group' AND user_id=? AND resource_type=? AND resource_id=?"),
  putShare:db.prepare("INSERT INTO shares(user_id,resource_type,resource_id,role,created_at,created_by,principal_type) VALUES (?,?,?,?,?,?,'group') ON CONFLICT(user_id,resource_type,resource_id) DO UPDATE SET role=excluded.role"),
  dropShare:db.prepare("DELETE FROM shares WHERE principal_type='group' AND user_id=? AND resource_type=? AND resource_id=?"),
  dropGroupShares:db.prepare("DELETE FROM shares WHERE principal_type='group' AND user_id=?"),
 };
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const memberIds=id=>q.members.all(id).map(m=>m.user_id);
 const out=g=>g&&{id:g.id,name:g.name,description:g.description||'',createdAt:g.created_at,createdBy:g.created_by||null,memberIds:memberIds(g.id)};
 const raw=id=>q.byId.get(String(id||''))||null;
 const who=by=>({userId:by?.id||null,userName:by?.name||null});
 const nameOf=id=>getUser(id)?.name||id;
 const checkUsers=list=>{for(const u of list)if(!getUser(u))throw httpError(404,'User not found.');return list;};
 const audit=(action,g,summary,extra={},by)=>onAuditEvent({action,...who(by),entityType:'group',entityId:g.id,summary,...extra});

 const api={
  list:()=>q.all.all().map(out),
  get:id=>out(raw(id)),
  // Everyone signed in sees group names (for share pickers); members only for admins.
  directory:()=>q.all.all().map(g=>({id:g.id,name:g.name,description:g.description||'',memberCount:q.members.all(g.id).length})),
  memberships:()=>{const m=new Map();for(const r of q.allMembers.all()){if(!m.has(r.user_id))m.set(r.user_id,[]);m.get(r.user_id).push(r.group_id);}return m;},
  groupsOf:userId=>q.groupsOf.all(String(userId||'')).map(g=>({id:g.id,name:g.name})),
  memberIds,
  create({name,description='',memberIds:add=[]},{by=null}={}){
   name=cleanGroupName(name);description=cleanDescription(description);const members=checkUsers(ids(add));
   return tx(()=>{
    if(q.byName.get(name))throw httpError(409,'A group with that name already exists.');
    const id='grp_'+randomUUID();q.insert.run(id,name,description,iso(now()),by?.id||null);
    for(const u of members)q.addMember.run(id,u);
    const g=raw(id);audit('group.create',g,`Created group ${name}`,{after:name,details:{name,description,memberIds:members}},by);
    for(const u of members)audit('group.member_add',g,`Added ${nameOf(u)} to ${name}`,{details:{targetUserId:u}},by);
    return out(g);
   });
  },
  // patch: {name?,description?,addUserIds?,removeUserIds?,delete?}. Returns {group|null, deleted, affectedUserIds}.
  update(id,patch={},{by=null}={}){
   const g=raw(id);if(!g)throw httpError(404,'Group not found.');
   if(patch.delete){const affected=memberIds(g.id);tx(()=>{q.dropGroupShares.run(g.id);q.dropMembers.run(g.id);q.drop.run(g.id);});audit('group.delete',g,`Deleted group ${g.name}`,{before:g.name,details:{name:g.name,memberIds:affected}},by);return {group:null,deleted:true,affectedUserIds:affected};}
   const name=patch.name!==undefined?cleanGroupName(patch.name):g.name,description=patch.description!==undefined?cleanDescription(patch.description):g.description||'';
   const add=checkUsers(ids(patch.addUserIds)),remove=ids(patch.removeUserIds),before=new Set(memberIds(g.id));
   return tx(()=>{
    if(name!==g.name||description!==(g.description||'')){const other=q.byName.get(name);if(other&&other.id!==g.id)throw httpError(409,'A group with that name already exists.');q.rename.run(name,description,g.id);audit('group.update',{id:g.id},name!==g.name?`Renamed group ${g.name} to ${name}`:`Updated group ${name}`,{before:JSON.stringify({name:g.name,description:g.description||''}),after:JSON.stringify({name,description})},by);}
    const affected=[];
    for(const u of add)if(!before.has(u)){q.addMember.run(g.id,u);affected.push(u);audit('group.member_add',{id:g.id},`Added ${nameOf(u)} to ${name}`,{details:{targetUserId:u}},by);}
    for(const u of remove)if(before.has(u)){q.dropMember.run(g.id,u);affected.push(u);audit('group.member_remove',{id:g.id},`Removed ${nameOf(u)} from ${name}`,{details:{targetUserId:u}},by);}
    return {group:out(raw(g.id)),deleted:false,affectedUserIds:affected};
   });
  },
  // ---- Group shares
  sharesFor:userId=>q.sharesForUser.all(String(userId||'')).map(s=>groupShareOut(s,s.group_name)),
  listShares({groupId,resourceType,resourceId}={}){
   if(groupId){const g=raw(groupId);return q.sharesForGroup.all(String(groupId)).map(s=>groupShareOut(s,g?.name));}
   if(resourceType&&resourceId)return q.sharesForResource.all(String(resourceType),String(resourceId)).map(s=>groupShareOut(s,s.group_name));
   return q.allShares.all().map(s=>groupShareOut(s,s.group_name));
  },
  getShare:(groupId,resourceType,resourceId)=>{const s=q.share.get(String(groupId),String(resourceType),String(resourceId));return s?groupShareOut(s,raw(groupId)?.name):null;},
  // role null removes the share.
  setShare({groupId,resourceType,resourceId,role,by=null}){
   if(!RESOURCE_TYPES.includes(resourceType))throw httpError(400,'Share a workspace or a sheet.');
   if(typeof resourceId!=='string'||!resourceId||resourceId.length>200)throw httpError(400,'Choose what to share.');
   const g=raw(groupId);if(!g)throw httpError(404,'Group not found.');
   const before=q.share.get(g.id,resourceType,resourceId),scope={entityType:resourceType,entityId:resourceId,workspaceId:resourceType==='workspace'?resourceId:undefined,sheetId:resourceType==='sheet'?resourceId:undefined};
   if(role===null||role===undefined||role===''){if(before){q.dropShare.run(g.id,resourceType,resourceId);onAuditEvent({action:'share.remove',...who(by),...scope,summary:`Removed group ${g.name}'s ${before.role} access`,before:before.role,details:{targetGroupId:g.id,role:before.role}});}return null;}
   if(!ROLES.includes(role))throw httpError(400,'Choose a role: viewer, commenter, editor, admin or owner.');
   if(before?.role===role)return groupShareOut(before,g.name);
   q.putShare.run(g.id,resourceType,resourceId,role,iso(now()),by?.id||null);
   onAuditEvent({action:'share.set',...who(by),...scope,summary:`Gave group ${g.name} ${role} access`,before:before?.role||null,after:role,details:{targetGroupId:g.id,role,previousRole:before?.role||null}});
   return groupShareOut(q.share.get(g.id,resourceType,resourceId),g.name);
  },
 };
 return api;
}
