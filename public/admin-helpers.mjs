// v0.13 admin: pure helpers for the Admin area (public/admin.mjs). No DOM, so node --test can import them.
export const ROLES=['viewer','commenter','editor','admin','owner'];
export const ROLE_LABELS={viewer:'Viewer',commenter:'Commenter',editor:'Editor',admin:'Admin',owner:'Owner'};
export const ADMIN_TABS=['users','groups'/* v0.14 access */,'permissions','audit','requests'/* ADM-08 */];
export const normalizeTab=t=>ADMIN_TABS.includes(t)?t:'users';
export const roleRank=r=>ROLES.indexOf(r);
export const roleLabel=r=>ROLE_LABELS[r]||'No access';
export const maxRole=(a,b)=>roleRank(a)>=roleRank(b)?(roleRank(a)<0?null:a):b;
// Roles a person may hand out: only owners (and system admins) can make other owners.
export const grantableRoles=(myRole,isSystemAdmin)=>isSystemAdmin||myRole==='owner'?[...ROLES].reverse():ROLES.filter(r=>r!=='owner').reverse();
export const canManageRole=(myRole,isSystemAdmin)=>!!isSystemAdmin||myRole==='owner'||myRole==='admin';

// Effective role on a resource and a one-line reason (contract: effective sheet role = higher of workspace and sheet role).
export function explainAccess({resourceType='sheet',workspaceRole=null,sheetRole=null,isSystemAdmin=false}={}){
 if(isSystemAdmin)return {role:'owner',via:'system',text:'Full access (system admin)'};
 if(resourceType==='workspace')return workspaceRole?{role:workspaceRole,via:'workspace',text:`${roleLabel(workspaceRole)} on this workspace`}:{role:null,via:null,text:'No access'};
 const w=roleRank(workspaceRole),s=roleRank(sheetRole);
 if(w<0&&s<0)return {role:null,via:null,text:'No access'};
 if(s<0)return {role:workspaceRole,via:'workspace',text:`${roleLabel(workspaceRole)} via workspace`};
 if(w<0)return {role:sheetRole,via:'sheet',text:`${roleLabel(sheetRole)} on this sheet`};
 if(s>w)return {role:sheetRole,via:'sheet',text:`${roleLabel(sheetRole)} on this sheet (raises ${roleLabel(workspaceRole)} via workspace)`};
 return {role:workspaceRole,via:'workspace',text:`${roleLabel(workspaceRole)} via workspace`+(s<w?` (sheet role ${roleLabel(sheetRole)} has no effect)`:'')};
}

// Combines a sheet's own shares with its workspace's shares into one row per person, highest role first.
export function accessRows({resourceType,sheetShares=[],workspaceShares=[],users=[]}){
 const byId=new Map(users.map(u=>[u.id,u])),ids=new Set([...workspaceShares,...sheetShares].map(s=>s.userId));
 const ws=new Map(workspaceShares.map(s=>[s.userId,s.role])),sh=new Map(sheetShares.map(s=>[s.userId,s.role]));
 return [...ids].map(id=>{const u=byId.get(id)||{id,name:'Unknown user',email:''};const x=resourceType==='workspace'?explainAccess({resourceType,workspaceRole:ws.get(id)||null}):explainAccess({workspaceRole:ws.get(id)||null,sheetRole:sh.get(id)||null});return {user:u,workspaceRole:ws.get(id)||null,sheetRole:sh.get(id)||null,...x};})
  .sort((a,b)=>roleRank(b.role)-roleRank(a.role)||String(a.user.name).localeCompare(String(b.user.name)));
}

// UI guard rails (the server enforces the same): no removing your own admin, no deactivating yourself,
// never leave zero active admins.
export function adminGuard({users=[],currentUserId,targetId,change={}}){
 const target=users.find(u=>u.id===targetId);if(!target)return null;
 const losesAdmin=target.isAdmin&&target.active!==false&&(change.isAdmin===false||change.active===false);
 if(targetId===currentUserId&&change.active===false)return 'You can’t deactivate your own account.';
 if(targetId===currentUserId&&change.isAdmin===false)return 'You can’t remove your own admin access. Ask another admin.';
 if(losesAdmin&&users.filter(u=>u.isAdmin&&u.active!==false&&u.id!==targetId).length===0)return 'At least one active admin is required.';
 return null;
}

export function filterUsers(users,query='',status='all'){
 const q=String(query).trim().toLowerCase();
 return users.filter(u=>(status==='all'||(status==='active'&&u.active!==false)||(status==='inactive'&&u.active===false)||(status==='admins'&&u.isAdmin))&&(!q||String(u.name||'').toLowerCase().includes(q)||String(u.email||'').toLowerCase().includes(q)))
  .sort((a,b)=>(b.active!==false)-(a.active!==false)||String(a.name||'').localeCompare(String(b.name||'')));
}

export function paginate(total,offset,limit){
 total=Math.max(0,total|0);limit=Math.max(1,limit|0);offset=Math.max(0,Math.min(offset|0,Math.max(0,(Math.ceil(total/limit)-1)*limit)));
 return {offset,limit,from:total?offset+1:0,to:Math.min(total,offset+limit),page:Math.floor(offset/limit)+1,pages:Math.max(1,Math.ceil(total/limit)),hasPrev:offset>0,hasNext:offset+limit<total};
}

export const AUDIT_FILTER_KEYS=['q','userId','action','entityType','workspaceId','sheetId','from','to','hideSignIns'/* ADM-04: on by default */];
export const emptyAuditFilters=()=>({...Object.fromEntries(AUDIT_FILTER_KEYS.map(k=>[k,''])),hideSignIns:'1'});
export const activeFilterCount=f=>AUDIT_FILTER_KEYS.filter(k=>k!=='hideSignIns'&&String(f?.[k]??'').trim()).length;
// Date inputs give local days; the API gets ISO instants covering the whole local day.
export function dayBounds(from,to){
 const ok=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'');
 return {from:ok(from)?new Date(from+'T00:00:00').toISOString():'',to:ok(to)?new Date(to+'T23:59:59.999').toISOString():''};
}
// Query string for GET /api/audit and /api/audit/export, skipping blanks, in a stable order.
export function auditQuery(filters={},extra={}){
 const p=new URLSearchParams(),b=dayBounds(filters.from,filters.to);
 for(const k of AUDIT_FILTER_KEYS){const v=k==='from'||k==='to'?b[k]:String(filters[k]??'').trim();if(v)p.set(k,v);}
 for(const [k,v] of Object.entries(extra))if(v!==undefined&&v!==null&&v!=='')p.set(k,String(v));
 return p.toString();
}
export const slug=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g,'').trim().replace(/[\s_-]+/g,'-').slice(0,40).replace(/-+$/,'');
// audit-log[-<sheet or workspace>][-<from>_to_<to>]-<today>.csv
export function exportFilename(filters={},format='csv',now=new Date(),names={}){
 const pad=n=>String(n).padStart(2,'0'),day=`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;
 const scope=slug(names.sheet||names.workspace||''),range=filters.from||filters.to?`${filters.from||'start'}_to_${filters.to||'now'}`:'';
 return ['audit-log',scope,range,day].filter(Boolean).join('-')+'.'+(format==='json'?'json':'csv');
}

// The API may answer in camelCase or in the table's snake_case; the UI reads one shape.
export function normalizeEntry(e={}){
 const g=(a,b)=>e[a]??e[b]??null;
 return {id:g('id','id'),at:g('at','at'),userId:g('userId','user_id'),userName:g('userName','user_name'),action:g('action','action')||'',entityType:g('entityType','entity_type')||'',entityId:g('entityId','entity_id'),workspaceId:g('workspaceId','workspace_id'),sheetId:g('sheetId','sheet_id'),rowId:g('rowId','row_id'),columnId:g('columnId','column_id'),summary:g('summary','summary')||'',before:g('before','before'),after:g('after','after'),details:g('details','details'),client:g('client','client'),ip:g('ip','ip'),item:g('item','item')/* v0.14 audit: server-resolved name */};
}
export function parseMaybeJSON(v){if(typeof v!=='string')return v;const t=v.trim();if(!/^[[{"]/.test(t)&&!/^(true|false|null|-?\d)/.test(t))return v;try{return JSON.parse(t);}catch{return v;}}
export function prettyJSON(v){if(v===null||v===undefined||v==='')return '';const x=parseMaybeJSON(v);return typeof x==='string'?x:JSON.stringify(x,null,2);}
export function clip(v,n=60){const s=v===null||v===undefined?'':typeof v==='string'?v:JSON.stringify(v);return s.length>n?s.slice(0,n-1)+'…':s;}

// "Budget › Status · Row 12" from ids in an entry, using the names the client already has.
export function describeItem(e,state={}){
 const ws=(state.workspaces||[]).find(w=>w.id===e.workspaceId),sh=(state.sheets||[]).find(s=>s.id===e.sheetId);
 const parts=[];if(sh)parts.push(sh.name);else if(e.sheetId)parts.push('Sheet '+String(e.sheetId).slice(0,8));else if(ws)parts.push(ws.name);
 const col=sh?.columns?.find(c=>c.id===e.columnId);if(col)parts.push(col.name);
 let label=parts.join(' › ');
 if(e.rowId){const i=sh?.rows?.findIndex(r=>r.id===e.rowId)??-1;label+=(label?' · ':'')+(i>=0?'Row '+(i+1):'Row '+String(e.rowId).slice(0,6));}
 if(!label&&e.entityId)label=String(e.entityId).slice(0,24);
 return label||'—';
}
export const initials=n=>String(n||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase()||'?';
const PW='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function generatePassword(len=14,rand=n=>crypto.getRandomValues(new Uint32Array(n))){return [...rand(len)].map(x=>PW[x%PW.length]).join('');}
export const MIN_PASSWORD=8;
export function passwordProblem(p,confirm){if(String(p||'').length<MIN_PASSWORD)return `Use at least ${MIN_PASSWORD} characters.`;if(confirm!==undefined&&p!==confirm)return 'The passwords don’t match.';return null;}
export const validEmail=e=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e||'').trim());

// Filter choices for the audit log (contract Part B action names), grouped by entity.
export const AUDIT_ACTIONS=['auth.login','auth.login_failed','auth.logout','user.create','user.update','share.set','share.remove','workspace.create','workspace.rename','workspace.delete','sheet.create','sheet.rename','sheet.delete','row.add','row.delete','row.move','cell.update','cell.bulk_update','column.add','column.update','column.delete','comment.add','attachment.add','report.create','report.update','report.delete','dashboard.create','dashboard.update','dashboard.delete','form.create','form.update','form.delete','automation.create','automation.update','automation.delete','history.undo','history.redo'];
AUDIT_ACTIONS.push('group.create','group.update','group.delete','group.member_add','group.member_remove','access.request','access.approve','access.decline','share.cleanup');// v0.14 access
export const ENTITY_TYPES=[...new Set(AUDIT_ACTIONS.map(a=>a.split('.')[0]))];
export function groupedActions(actions=AUDIT_ACTIONS){const g=new Map();for(const a of actions){const k=a.split('.')[0];if(!g.has(k))g.set(k,[]);g.get(k).push(a);}return [...g];}
export const actionLabel=a=>{const [e,v='']=String(a||'').split('.');return e?(e[0].toUpperCase()+e.slice(1))+(v?' '+v.replace(/_/g,' '):''):'—';};
