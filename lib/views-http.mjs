// UI/UX review 4 (VEW-04): a link to a dashboard, report, portfolio or scenario that this person can't
// open shows "You don't have access to “…”" instead of silently opening another one.
//  GET  /api/items/check?kind=dashboards|reports|portfolios|scenarios&id=<id>
//       → {exists, canView, name, workspaceName}. The name is returned only for an exact (full) id, which
//         someone can only have from a link they were given.
//  POST /api/items/request-access {kind,id,role,message}
//       → tells the owners/admins of the item's home workspace (or the system admins) in their inbox.
import {randomUUID} from 'node:crypto';
import {filterState,roleFor,atLeast} from './permissions.mjs';
import {expandId,urlId} from './routes.mjs';

const KINDS={dashboards:'dashboard',reports:'report',portfolios:'portfolio',scenarios:'scenario'};
const httpError=(status,message)=>Object.assign(Error(message),{status});

export function createViewsHttp({users,perms,readState,saveState,json,readJSON,currentUser,asSystem,now=()=>Date.now()}){
 const find=(st,kind,raw)=>{if(!KINDS[kind]||typeof raw!=='string'||!raw||raw.length>200)return null;const list=Array.isArray(st[kind])?st[kind]:[];return list.find(x=>x.id===raw)||list.find(x=>x.id===expandId(raw))||list.find(x=>urlId(x.id)===encodeURIComponent(raw))||null;};
 const canView=(me,st,kind,item)=>{if(me.isAdmin)return true;const v=filterState(st,perms.accessFor(me));return (v[kind]||[]).some(x=>x.id===item.id);};
 function deciders(st,item,exceptId){
  const all=users.list().filter(u=>u.active&&u.id!==exceptId);
  const managers=all.filter(u=>!u.isAdmin&&atLeast(roleFor(perms.accessFor(u),st,{workspaceId:item.workspaceId}),'admin'));
  return managers.length?managers:all.filter(u=>u.isAdmin);
 }
 async function handle(req,res,url){
  const p=url.pathname;if(p!=='/api/items/check'&&p!=='/api/items/request-access')return false;
  const me=currentUser();if(!me)return json(res,401,{error:'Sign in to continue.'});
  const st=readState().state;
  if(p==='/api/items/check'){
   if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
   const kind=url.searchParams.get('kind'),raw=url.searchParams.get('id')||'',item=find(st,kind,raw);
   if(!item)return json(res,200,{exists:false,canView:false});
   const ok=canView(me,st,kind,item),exact=item.id===raw||item.id===expandId(raw);
   return json(res,200,{exists:true,canView:ok,id:item.id,kind,name:ok||exact?item.name:null,workspaceName:ok||exact?(st.workspaces||[]).find(w=>w.id===item.workspaceId)?.name||null:null});
  }
  if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
  const input=await readJSON(req),kind=input.kind,item=find(st,kind,input.id);
  if(!item)throw httpError(404,'That item doesn’t exist any more.');
  const role=['viewer','editor'].includes(input.role)?input.role:'viewer',message=String(input.message??'').trim().slice(0,500);
  if(role==='viewer'&&canView(me,st,kind,item))throw httpError(409,'You can already open it.');
  const to=deciders(st,item,me.id),label=KINDS[kind],at=new Date(now()).toISOString();
  if(to.length)for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),auto=(cur.state.dataTables||[]).some(t=>(t.connections||[]).some(c=>c.auto)),next=auto?structuredClone(cur.state):{...cur.state,inbox:[...(cur.state.inbox||[])]};
   for(const u of to)next.inbox.push({id:randomUUID(),at,read:false,kind:'access',to:u.name,by:me.name,title:`${me.name} requested access`,text:`${me.name} asked for ${role==='editor'?'edit':'view'} access to the ${label} “${item.name}”. Share its home workspace or its source sheets with them${message?`: “${message}”`:'.'}`.slice(0,500)});
   next.inbox=next.inbox.slice(-1000);
   try{await asSystem(()=>saveState(next,cur.revision,'Access requested',false,me.name,''));break;}catch(e){if(e.status!==409||attempt===3)throw e;}
  }
  return json(res,200,{ok:true,notified:to.length});
 }
 return {handle};
}
