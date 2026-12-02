// v0.13 admin: DEV-ONLY in-memory stand-in for the Part A/B APIs, so the Admin UI can be exercised before
// those backends merge. Loaded only when the page is opened with ?mock=admin (or ?mock=forbidden to see the
// 403 screen); ?mock=off turns it off again. Safe to delete this file once the real APIs exist.
import {normalizeEntry,ROLES} from './admin-helpers.mjs';
const iso=(daysAgo,mins=0)=>new Date(Date.now()-daysAgo*864e5-mins*6e4).toISOString();

export function createAdminMock(getState,{forbidden=false}={}){
 const st=()=>getState()||{workspaces:[],sheets:[]};
 const users=[
  {id:'u-admin',name:'Dana Whitfield',email:'dana@example.com',isAdmin:true,active:true,provider:'password',createdAt:iso(120),lastLoginAt:iso(0,12)},
  {id:'u-ops',name:'Marcus Lee',email:'marcus@example.com',isAdmin:true,active:true,provider:'password',createdAt:iso(90),lastLoginAt:iso(1,40)},
  {id:'u-pm',name:'Priya Natarajan',email:'priya@example.com',isAdmin:false,active:true,provider:'password',createdAt:iso(60),lastLoginAt:iso(0,200)},
  {id:'u-fin',name:'Tom Becker',email:'tom@example.com',isAdmin:false,active:true,provider:'password',createdAt:iso(45),lastLoginAt:iso(3)},
  {id:'u-site',name:'Alicia Gómez',email:'alicia@example.com',isAdmin:false,active:true,provider:'password',createdAt:iso(30),lastLoginAt:null},
  {id:'u-old',name:'Kevin Shaw',email:'kevin@example.com',isAdmin:false,active:false,provider:'password',createdAt:iso(200),lastLoginAt:iso(80)},
  ...Array.from({length:58},(_,i)=>({id:'u-gen'+i,name:`Field User ${String(i+1).padStart(2,'0')}`,email:`field${i+1}@example.com`,isAdmin:false,active:i%9!==0,provider:'password',createdAt:iso(20-i/4),lastLoginAt:i%3?iso(i%14,i*7):null}))
 ];
 let shares=null;
 const seedShares=()=>{if(shares)return shares;shares=[];const s=st(),ws=s.workspaces||[],sh=s.sheets||[];
  ws.forEach((w,i)=>{shares.push({userId:'u-pm',resourceType:'workspace',resourceId:w.id,role:i===0?'owner':'editor',createdAt:iso(50),createdBy:'Dana Whitfield'});if(i%2===0)shares.push({userId:'u-fin',resourceType:'workspace',resourceId:w.id,role:'viewer',createdAt:iso(40),createdBy:'Priya Natarajan'});shares.push({userId:'u-site',resourceType:'workspace',resourceId:w.id,role:'commenter',createdAt:iso(20),createdBy:'Dana Whitfield'});});
  sh.slice(0,6).forEach((x,i)=>{shares.push({userId:'u-fin',resourceType:'sheet',resourceId:x.id,role:i%2?'editor':'admin',createdAt:iso(10),createdBy:'Priya Natarajan'});if(i<3)shares.push({userId:'u-site',resourceType:'sheet',resourceId:x.id,role:'viewer',createdAt:iso(8),createdBy:'Marcus Lee'});});
  return shares;};
 let audit=null;
 const seedAudit=()=>{if(audit)return audit;audit=[];const s=st(),sh=s.sheets||[],people=users.slice(0,5);let id=1;
  const push=(e)=>audit.push({id:id++,client:'web',ip:'127.0.0.1',details:null,before:null,after:null,rowId:null,columnId:null,...e});
  for(let i=0;i<420;i++){const u=people[i%people.length],x=sh[i%Math.max(1,sh.length)],at=iso(i/9,i*3);
   const col=x?.columns?.[i%Math.max(1,x.columns.length)],row=x?.rows?.[i%Math.max(1,x.rows?.length||1)];
   const kind=i%11;
   if(!x||kind===0)push({at,userId:u.id,userName:u.name,action:i%4?'auth.login':'auth.login_failed',entityType:'auth',entityId:u.id,summary:i%4?`${u.name} signed in`:`Failed sign-in for ${u.email}`,details:JSON.stringify({ip:'10.0.0.'+(i%200),userAgent:'Safari 18'})});
   else if(kind===1)push({at,userId:u.id,userName:u.name,action:'row.add',entityType:'row',entityId:row?.id,workspaceId:x.workspaceId,sheetId:x.id,rowId:row?.id,summary:`Added a row to ${x.name}`,details:JSON.stringify({parentId:null,cells:{note:'Mock row'}})});
   else if(kind===2)push({at,userId:u.id,userName:u.name,action:'share.set',entityType:'share',entityId:x.id,workspaceId:x.workspaceId,sheetId:x.id,summary:`Shared ${x.name} with Tom Becker as Editor`,before:'viewer',after:'editor'});
   else if(kind===3)push({at,userId:u.id,userName:u.name,action:'column.update',entityType:'column',entityId:col?.id,workspaceId:x.workspaceId,sheetId:x.id,columnId:col?.id,summary:`Changed column ${col?.name} in ${x.name}`,details:JSON.stringify({before:{type:'text'},after:{type:col?.type||'text',options:col?.options||[]}})});
   else push({at,userId:u.id,userName:u.name,action:'cell.update',entityType:'cell',entityId:row?.id,workspaceId:x.workspaceId,sheetId:x.id,rowId:row?.id,columnId:col?.id,summary:`Edited ${col?.name||'a cell'} in ${x.name}`,before:i%5?String(1000+i):'',after:i%7?String(1200+i):'In progress — '+'x'.repeat(i%3?0:180)});}
  push({at:iso(0,1),userId:'u-admin',userName:'Dana Whitfield',action:'user.update',entityType:'user',entityId:'u-old',summary:'Deactivated Kevin Shaw',before:'active',after:'inactive'});
  audit.sort((a,b)=>b.at.localeCompare(a.at));return audit;};
 const filterAudit=q=>{const f=k=>q.get(k)||'',text=f('q').toLowerCase();return seedAudit().map(normalizeEntry).filter(e=>(!f('userId')||e.userId===f('userId'))&&(!f('action')||e.action===f('action'))&&(!f('entityType')||e.entityType===f('entityType'))&&(!f('workspaceId')||e.workspaceId===f('workspaceId'))&&(!f('sheetId')||e.sheetId===f('sheetId'))&&(!f('from')||e.at>=f('from'))&&(!f('to')||e.at<=f('to'))&&(!text||[e.summary,e.before,e.after,e.userName,e.action].some(v=>String(v||'').toLowerCase().includes(text))));};
 const fail=(status,error)=>{const e=Error(error);e.status=status;throw e;};
 const actor=users[0];
 const auditLog=(action,summary,extra={})=>{seedAudit().unshift({id:audit.length+1,at:new Date().toISOString(),userId:actor.id,userName:actor.name,action,entityType:action.split('.')[0],summary,...extra});};
 async function handle(method,url,body){
  await new Promise(r=>setTimeout(r,120+Math.random()*180));
  const u=new URL(url,location.origin),p=u.pathname,q=u.searchParams;
  if(forbidden)fail(403,'Admins only');
  if(p==='/api/admin/users'&&method==='GET')return {users:users.map(x=>({...x}))};
  if(p==='/api/admin/users'&&method==='POST'){if(users.some(x=>x.email.toLowerCase()===String(body.email).toLowerCase()))fail(409,'A user with that email already exists.');const x={id:'u-'+Math.random().toString(36).slice(2,8),name:body.name,email:body.email,isAdmin:!!body.isAdmin,active:true,provider:'password',createdAt:new Date().toISOString(),lastLoginAt:null};users.push(x);auditLog('user.create',`Created user ${x.name}`,{entityId:x.id});return {user:x};}
  const m=p.match(/^\/api\/admin\/users\/([^/]+)$/);
  if(m&&method==='POST'){const x=users.find(y=>y.id===m[1]);if(!x)fail(404,'User not found');const next={...x,...Object.fromEntries(Object.entries(body).filter(([k])=>['name','email','isAdmin','active'].includes(k)))};if(x.isAdmin&&x.active&&!(next.isAdmin&&next.active)&&users.filter(y=>y.isAdmin&&y.active&&y.id!==x.id).length===0)fail(400,'Cannot remove the last active admin.');Object.assign(x,next);auditLog('user.update',body.password?`Reset the password for ${x.name}`:`Updated user ${x.name}`,{entityId:x.id});return {user:{...x}};}
  if(p==='/api/admin/shares'){const list=seedShares();return {shares:q.get('userId')?list.filter(s=>s.userId===q.get('userId')):list.filter(s=>s.resourceType===q.get('resourceType')&&s.resourceId===q.get('resourceId'))};}
  const sm=p.match(/^\/api\/shares\/(workspace|sheet)\/([^/]+)$/);
  if(sm){const [,type,id]=sm,list=seedShares();if(method==='GET')return {shares:list.filter(s=>s.resourceType===type&&s.resourceId===decodeURIComponent(id)),myRole:'owner'};
   if(body.role!==null&&!ROLES.includes(body.role))fail(400,'Unknown role');const i=list.findIndex(s=>s.userId===body.userId&&s.resourceType===type&&s.resourceId===decodeURIComponent(id));
   if(body.role===null){if(i>=0)list.splice(i,1);auditLog('share.remove','Removed access',{entityId:id});}else if(i>=0)list[i].role=body.role;else list.push({userId:body.userId,resourceType:type,resourceId:decodeURIComponent(id),role:body.role,createdAt:new Date().toISOString(),createdBy:actor.name});
   if(body.role!==null)auditLog('share.set',`Set ${type} access to ${body.role}`,{entityId:id});
   return {shares:list.filter(s=>s.resourceType===type&&s.resourceId===decodeURIComponent(id)),myRole:'owner'};}
  if(p==='/api/audit'){const all=filterAudit(q),off=+q.get('offset')||0,lim=+q.get('limit')||50;return {entries:all.slice(off,off+lim),total:all.length};}
  fail(404,'Not found (mock)');
 }
 // Builds the export file locally, standing in for GET /api/audit/export.
 function exportBlob(query,format){const rows=filterAudit(new URLSearchParams(query));if(format==='json')return new Blob([JSON.stringify(rows,null,2)],{type:'application/json'});const cols=['at','userName','action','entityType','workspaceId','sheetId','rowId','columnId','summary','before','after'],cell=v=>{const s=v===null||v===undefined?'':String(v);return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};return new Blob([[cols.join(','),...rows.map(r=>cols.map(c=>cell(r[c])).join(','))].join('\n')],{type:'text/csv'});}
 return {me:{id:actor.id,email:actor.email,name:actor.name,isAdmin:true},handle,exportBlob};
}
