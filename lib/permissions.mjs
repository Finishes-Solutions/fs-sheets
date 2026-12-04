// v0.13 Part A: Smartsheet-style permissions on the one-document workspace state.
//
// Roles (viewer < commenter < editor < admin < owner) are shared on a workspace (covers all its
// sheets) or on a sheet; the effective role on a sheet is the higher of the two. System admins
// (user.isAdmin) bypass everything. Everything here is pure: `access` comes from buildAccess().
//
// Reads:  filterState(state, access) is what a non-admin may see.
// Writes: a non-admin edits that filtered view; mergeView() puts the hidden parts back, so a save
//         can never delete or overwrite what the user cannot see; checkWrite(prev, next, access)
//         then rejects (403) any change to something the user may not edit. checkWrite runs in the
//         one save choke point (server.mjs save() and undo/redo), so every write path is covered.
import {diffState,applyPatch} from './state-patch.mjs';
import {commentViolation,proofAppendOnly,approverOnlyCells} from './comments.mjs';// review 4: CEL-04/05/06
import {navNameClash,navClashMessage} from '../public/nav-helpers.mjs';// review 4 NAV-07

export const ROLES=['viewer','commenter','editor','admin','owner'];
export const rank=r=>ROLES.indexOf(r)+1;
export const atLeast=(role,min)=>!!role&&rank(role)>=rank(min);
export const higher=(a,b)=>rank(b)>rank(a)?b:a;
// ADM-07: things that can be shared on their own (besides workspaces and sheets). A folder share applies to its sheets.
export const ITEM_SHARE_TYPES=['folder','report','dashboard','form'];
export const ITEM_TYPE_OF_KEY={reports:'report',dashboards:'dashboard'};
export const itemShareRole=(access,type,id)=>access?.items?.get(type+':'+id)||null;
const forbidden=message=>Object.assign(Error(message),{status:403});
// NAV-04 (owner decision): system admins and internal staff may create workspaces; staff = editor or above on at least one workspace.
export const canCreateWorkspace=access=>!access||access.isAdmin||[...access.ws.values()].some(r=>atLeast(r,'editor'));

export function buildAccess(user,shares=[]){
 if(!user)return null;
 const ws=new Map(),sh=new Map(),items=new Map();// ADM-07: items = 'folder:id' | 'report:id' | 'dashboard:id' | 'form:id' -> role
 for(const s of shares||[]){if(!ROLES.includes(s.role))continue;const m=s.resourceType==='workspace'?ws:s.resourceType==='sheet'?sh:ITEM_SHARE_TYPES.includes(s.resourceType)?items:null;const k=m===items?s.resourceType+':'+s.resourceId:s.resourceId;if(m)m.set(k,higher(m.get(k),s.role));}
 return {userId:user.id,name:user.name||'',email:user.email||'',isAdmin:!!user.isAdmin,ws,sh,items};
}

// Effective role; system admins are treated as 'owner' everywhere. Returns null for no access.
export function roleFor(access,state,{workspaceId,sheetId,folderId}={}){
 if(!access)return null;if(access.isAdmin)return 'owner';
 const folders=access.items?.size&&[...access.items.keys()].some(k=>k.startsWith('folder:'));
 let w=workspaceId,f=folderId;if(sheetId&&(!w||(folders&&f===undefined))){const s=state?.sheets?.find(s=>s.id===sheetId);w||=s?.workspaceId;if(f===undefined)f=s?.folderId;}
 let r=w?access.ws.get(w):undefined;if(sheetId){r=higher(r,access.sh.get(sheetId));if(folders&&f)r=higher(r,access.items.get('folder:'+f));}
 return r||null;
}

// Sheets an item (report, dashboard, portfolio, scenario, DataTable, Dynamic View) reads from.
export const itemRefs=x=>[...new Set([...(Array.isArray(x?.sheetIds)?x.sheetIds:[]),x?.sheetId,x?.sourceSheetId,...(Array.isArray(x?.connections)?x.connections.map(c=>c?.sheetId):[]),...(Array.isArray(x?.widgets)?x.widgets.map(w=>w?.sheetId):[])].filter(v=>typeof v==='string'&&v))];
export const LIST_KEYS=['workspaces','folders','sheets','reports','dashboards','portfolios','scenarios','dataTables','dynamicViews','requests','inbox','activity'];
export const ITEM_KEYS=['reports','dashboards','portfolios','scenarios','dataTables','dynamicViews'];
const arr=v=>Array.isArray(v)?v:[];
const lc=v=>String(v||'').toLowerCase();

export function visibility(state,access){
 const sheets=new Set(),roles=new Map(),wsFull=new Set(access.ws.keys()),ws=new Set(),all=new Set();
 for(const s of arr(state.sheets)){all.add(s.id);const r=roleFor(access,state,{workspaceId:s.workspaceId,sheetId:s.id,folderId:s.folderId||null});if(r){sheets.add(s.id);roles.set(s.id,r);ws.add(s.workspaceId);}}
 for(const id of wsFull)ws.add(id);
 const sharedFolder=f=>!!itemShareRole(access,'folder',f.id);
 for(const f of arr(state.folders))if(sharedFolder(f))ws.add(f.workspaceId);
 // An item is hidden when it reads from an existing sheet the user cannot view, unless it was shared with them
 // on its own (ADM-07: they then see only rows from the sheets they can open).
 const item=(x,key)=>{if(ITEM_TYPE_OF_KEY[key]&&itemShareRole(access,ITEM_TYPE_OF_KEY[key],x?.id))return true;const refs=itemRefs(x);if(refs.some(id=>all.has(id)&&!sheets.has(id)))return false;if(x.workspaceId!==undefined&&!ws.has(x.workspaceId))return false;return refs.some(id=>sheets.has(id))||wsFull.has(x.workspaceId);};
 const folderHasSheet=new Set(arr(state.sheets).filter(s=>sheets.has(s.id)&&s.folderId).map(s=>s.folderId));
 return {sheets,roles,ws,wsFull,item,folder:f=>wsFull.has(f.workspaceId)||folderHasSheet.has(f.id)||sharedFolder(f)};
}

// The part of the workspace a non-admin may see. Admins (and no access object) get `state` itself.
// Item objects are shared with `state`: treat the result as read-only.
export function filterState(state,access){
 if(!access||access.isAdmin||!state)return state;
 const v=visibility(state,access),out={...state};
 out.workspaces=arr(state.workspaces).filter(w=>v.ws.has(w.id));
 out.folders=arr(state.folders).filter(v.folder);
 out.sheets=arr(state.sheets).filter(s=>v.sheets.has(s.id));
 for(const k of ITEM_KEYS)if(Array.isArray(state[k]))out[k]=state[k].filter(x=>v.item(x,k));
 if(Array.isArray(state.requests))out.requests=state.requests.filter(q=>v.sheets.has(q.sheetId));
 // FLOW-01: a notification goes only to the person it is addressed to (it was filtered in the browser before).
 if(Array.isArray(state.inbox))out.inbox=state.inbox.filter(i=>lc(i.to)===lc(access.name)&&(!i.sheetId||v.sheets.has(i.sheetId)));
 // The activity log is workspace-wide free text that can name hidden sheets: non-admins see their own entries.
 if(Array.isArray(state.activity))out.activity=state.activity.filter(a=>lc(a.by)===lc(access.name));
 return out;
}

// Applies a client patch (made against the filtered view) to a disposable copy of that view.
// Untouched sheets stay the same objects, like the /api/patch fast path in server.mjs.
// `full` (optional): a patch aimed at a sheet that exists but is hidden is a 403, not a conflict.
export function applyPatchToView(view,patch,full=null){
 if(full){const seen=new Set(view.sheets.map(s=>s.id)),all=new Set(arr(full.sheets).map(s=>s.id));for(const sp of arr(patch?.sheets))if(sp&&!seen.has(sp.id)&&all.has(sp.id))throw forbidden('You don’t have access to that sheet.');}
 const touched=new Set(arr(patch?.sheets).map(x=>x?.id)),touchedRows=new Map(arr(patch?.sheets).map(x=>[x?.id,new Set(arr(x?.rows).map(r=>r?.id))]));
 const next={};
 for(const k of Object.keys(view))next[k]=k==='sheets'?view.sheets.map(sh=>{if(!touched.has(sh.id))return sh;const rows=touchedRows.get(sh.id);return {...sh,rows:sh.rows.map(r=>rows.has(r.id)?structuredClone(r):r),automations:structuredClone(sh.automations),forms:structuredClone(sh.forms)};}):structuredClone(view[k]);
 return applyPatch(next,patch);
}

// Visible items take their new order and content from `next`, in the slots visible items held before;
// hidden items keep their place and content; new items are appended. Adding an item with the id of a
// hidden one is refused.
function mergeList(key,fullList,nextList,seenList){
 const full=arr(fullList),seen=arr(seenList);if(nextList===undefined)nextList=seen;
 if(!Array.isArray(nextList)){const e=Error('Invalid '+key);e.status=400;throw e;}
 const seenIds=new Set(seen.map(x=>x?.id)),hiddenIds=new Set(full.filter(x=>!seenIds.has(x?.id)).map(x=>x?.id));
 for(const x of nextList)if(x&&x.id!==undefined&&hiddenIds.has(x.id))throw forbidden('That change touches something you don’t have access to.');
 const queue=nextList.slice(),out=[];
 for(const x of full){if(!seenIds.has(x?.id))out.push(key==='sheets'?x:structuredClone(x));else if(queue.length)out.push(queue.shift());}
 out.push(...queue);return out;
}
export function mergeView(full,viewNext,access){
 if(!access||access.isAdmin)return viewNext;
 if(!viewNext||typeof viewNext!=='object'||Array.isArray(viewNext)){const e=Error('Invalid project file');e.status=400;throw e;}
 const seen=filterState(full,access),out={};
 for(const k of new Set([...Object.keys(full),...Object.keys(viewNext)])){
  if(LIST_KEYS.includes(k))out[k]=mergeList(k,full[k],viewNext[k],seen[k]);
  else if(Object.hasOwn(viewNext,k))out[k]=viewNext[k];
 }
 return out;
}

const J=v=>JSON.stringify(v);
const byId=list=>new Map(arr(list).filter(x=>x&&typeof x==='object').map(x=>[x.id,x]));
function changedItems(entry){if(!entry)return [];const b=byId(entry.b),a=byId(entry.a),out=[];for(const id of new Set([...b.keys(),...a.keys()])){const o=b.get(id),n=a.get(id);if(J(o)!==J(n))out.push({id,o,n});}return out;}
const changedKeys=(o,n)=>[...new Set([...Object.keys(o||{}),...Object.keys(n||{})])].filter(k=>J(o?.[k])!==J(n?.[k]));
const COMMENT_ROW_FIELDS=new Set(['comments','updatedAt','watchers']);
const REQUEST_RESPONSE_FIELDS=new Set(['responses','status','updatedAt']);

// Throws a 403 with a clear message when `next` changes something the user may not change.
// Returns {addedWorkspaces} (workspaces this user created: they become its owner).
export function checkWrite(prev,next,access){
 if(!access||access.isAdmin)return {addedWorkspaces:[]};
 const p=diffState(prev,next),top=p.top||{};
 const prevSheets=new Map(prev.sheets.map(s=>[s.id,s])),nextSheets=new Map(next.sheets.map(s=>[s.id,s]));
 const newWs=new Set();
 const wsRole=id=>newWs.has(id)?'owner':access.ws.get(id)||null;
 const folderRole=id=>id?itemShareRole(access,'folder',id):null;// ADM-07: a folder share applies to its sheets
 const sheetRole=s=>s?higher(higher(wsRole(s.workspaceId),access.sh.get(s.id)),folderRole(s.folderId))||null:null;
 const roleById=id=>sheetRole(prevSheets.get(id)||nextSheets.get(id));
 const exists=id=>prevSheets.has(id)||nextSheets.has(id);
 const wsName=id=>(arr(next.workspaces).find(w=>w.id===id)||arr(prev.workspaces).find(w=>w.id===id))?.name||'this workspace';
 const noAccess=(role,name)=>forbidden(!role?`You don’t have access to “${name}”.`:role==='viewer'?`You have view-only access to “${name}”.`:role==='commenter'?`You can only add comments in “${name}”.`:`You can’t make that change in “${name}”.`);

 for(const {o,n} of changedItems(top.workspaces)){
  if(!o){if(!canCreateWorkspace(access))throw forbidden('Only admins and staff who edit a workspace can create workspaces. Ask an admin to create one for you.');newWs.add(n.id);continue;}
  const r=wsRole(o.id);
  if(!n){if(!atLeast(r,'owner'))throw forbidden(`Only the owner of “${o.name}” can delete it.`);}
  else if(!atLeast(r,'admin'))throw forbidden(`Only an owner or admin of “${o.name}” can change it.`);
 }
 for(const sp of p.sheets||[]){
  if(sp.add){if(!atLeast(wsRole(sp.add.workspaceId),'editor')&&!atLeast(folderRole(sp.add.folderId),'editor'))throw forbidden(`You need editor access to “${wsName(sp.add.workspaceId)}” to create sheets there.`);continue;}
  if(sp.remove){if(!atLeast(sheetRole(sp.remove),'admin'))throw forbidden(`Only an owner or admin of “${sp.remove.name}” can delete it.`);continue;}
  const o=prevSheets.get(sp.id),n=nextSheets.get(sp.id),r=sheetRole(o);
  if(sp.props?.name&&lc(o.name)!==lc(n.name)){const c=navNameClash(next,n.name,n.id);if(c)throw Object.assign(Error(atLeast(roleById(c.sheet.id),'viewer')?navClashMessage(c,n.name):`Another sheet already uses the name “${String(n.name).trim()}”. Choose another name.`),{status:409});}// NAV-07
  if(sp.props?.workspaceId){if(!atLeast(r,'admin'))throw forbidden(`Only an owner or admin of “${o.name}” can move it.`);if(!atLeast(wsRole(n.workspaceId),'editor'))throw forbidden(`You need editor access to “${wsName(n.workspaceId)}” to move sheets there.`);continue;}
  if(atLeast(r,'editor'))continue;
  if(r==='commenter'&&commentOnly(sp,access,o))continue;
  if(r==='viewer'&&approverOnly(sp,access,o))continue;// CEL-05: named approvers decide whatever their sheet role
  throw noAccess(r,o.name);
 }
 if(p.sheetOrder){
  const inA=new Set(p.sheetOrder.a),inB=new Set(p.sheetOrder.b),cb=p.sheetOrder.b.filter(id=>inA.has(id)),ca=p.sheetOrder.a.filter(id=>inB.has(id));
  for(let i=0;i<cb.length;i++)if(cb[i]!==ca[i])for(const id of [cb[i],ca[i]])if(!atLeast(roleById(id),'editor'))throw forbidden('You can only reorder sheets you can edit.');
 }
 for(const k of Object.keys(top)){
  if(k==='workspaces'||k==='feedback'||k==='testing')continue;
  if(k==='folders'){for(const {o,n} of changedItems(top.folders))for(const f of [o,n].filter(Boolean))if(!atLeast(wsRole(f.workspaceId),'editor')&&!(o&&n&&atLeast(folderRole(o.id),'admin')))throw forbidden(`You need editor access to “${wsName(f.workspaceId)}” to change its folders.`);continue;}
  if(ITEM_KEYS.includes(k)){
   for(const {o,n} of changedItems(top[k])){
    // ADM-07: an editor of a shared item may change it, as long as it reads only sheets they could already use.
    if(o&&n&&atLeast(itemShareRole(access,ITEM_TYPE_OF_KEY[k],o.id),'editor')){const old=new Set(itemRefs(o));if(itemRefs(n).filter(exists).some(id=>!old.has(id)&&!atLeast(roleById(id),'viewer')))throw forbidden(`“${n.name||'This item'}” uses a sheet you don’t have access to.`);continue;}
    for(const x of [o,n].filter(Boolean)){
    const refs=itemRefs(x).filter(exists);
    if(refs.some(id=>!atLeast(roleById(id),'viewer')))throw forbidden(`“${x.name||'This item'}” uses a sheet you don’t have access to.`);
    if(!atLeast(wsRole(x.workspaceId),'editor')&&!(refs.length&&refs.every(id=>atLeast(roleById(id),'editor'))))throw forbidden(`You need editor access to change “${x.name||'this item'}”.`);
   }}
   continue;
  }
  if(k==='requests'){
   for(const {o,n} of changedItems(top.requests)){
    const q=n||o,r=roleById(q.sheetId),name=(prevSheets.get(q.sheetId)||nextSheets.get(q.sheetId))?.name||'this sheet';
    if(!o&&lc(n.by)!==lc(access.name))throw forbidden('A request must be sent under your own name.');// FRM-01
    if(atLeast(r,'editor'))continue;
    // Assignees with comment access may respond to (approve/decline) an existing request.
    if(o&&n&&atLeast(r,'commenter')&&arr(o.assignees).some(a=>lc(a)===lc(access.name))&&changedKeys(o,n).every(f=>REQUEST_RESPONSE_FIELDS.has(f)))continue;
    throw noAccess(r,name);
   }
   continue;
  }
  if(k==='inbox'){checkInbox(top.inbox,next,access,id=>exists(id)&&!atLeast(roleById(id),'viewer'));continue;}
  if(k==='people'){
   for(const {o,n} of changedItems(top.people)){
    if(!o||!n)throw forbidden('Only an admin can add or remove people. Ask an admin to create an account.');
    if(o.id!==access.userId||changedKeys(o,n).some(f=>f!=='notify'))throw forbidden('You can change only your own notification settings.');
   }
   continue;
  }
  if(k==='activity')throw forbidden('The activity log can’t be edited.');
  throw forbidden('Only an admin can change workspace settings.');
 }
 return {addedWorkspaces:[...newWs]};
}
// FRM-01: a save may only touch inbox items in these ways. The server writes every other item itself
// (mentions, assignments, watchers, workflows, forms, approvals and access requests run after this check).
// - Mark your own items read (the only field that may change, on items addressed to you).
// - Add an item signed with your own name that belongs to a request: its creator tells the people it
//   was sent to, and those people tell its creator when they respond.
const INBOX_REQUEST_KINDS=new Set(['update','approval','response']);
function checkInbox(entry,next,access,hidden){
 const me=lc(access.name),deny=()=>forbidden('You can only mark your own notifications read. The app sends notifications for you.');
 const requests=byId(next.requests);
 for(const {o,n} of changedItems(entry)){
  for(const x of [o,n].filter(Boolean))if(x.sheetId&&hidden(x.sheetId))throw forbidden('That change touches something you don’t have access to.');
  if(o&&n){if(lc(o.to)!==me||changedKeys(o,n).some(f=>f!=='read'))throw deny();continue;}
  if(o){if(lc(o.to)!==me)throw deny();continue;}
  if(lc(n.by)!==me)throw forbidden('A notification must be sent under your own name.');
  if(lc(n.to)===me)continue;
  const q=requests.get(n.requestId),assignees=arr(q?.assignees).map(lc);
  const ok=q&&INBOX_REQUEST_KINDS.has(n.kind)&&n.sheetId===q.sheetId&&n.rowId===q.rowId&&(
   (lc(q.by)===me&&assignees.includes(lc(n.to)))||(assignees.includes(me)&&lc(n.to)===lc(q.by)));
  if(!ok)throw deny();
 }
}
function commentOnly(sp,access,sheet){
 if(sp.props||sp.order)return false;
 return arr(sp.rows).every(e=>{
  if(e.add||e.remove||!e.fields&&!e.cells)return false;
  if(e.cells&&!approverOnlyCells(e.cells,sheet?.columns,access))return false;// CEL-05: named approvers
  for(const [k,f] of Object.entries(e.fields||{})){
   if(k==='proofs'){if(!proofAppendOnly(f.b,f.a,access.name))return false;continue;}// CEL-06: reviewers with comment access
   if(!COMMENT_ROW_FIELDS.has(k))return false;
   if(k==='comments'){if(!Array.isArray(f.a))return false;const why=commentViolation(f.b,f.a,{me:access.name});if(why)throw forbidden(why);}// CEL-04: reply, edit own, resolve, delete own
   if(k==='watchers'){const b=new Set(arr(f.b)),a=new Set(arr(f.a));for(const x of [...b,...a])if(b.has(x)!==a.has(x)&&lc(x)!==lc(access.name))return false;}
  }
  return true;
 });
}

// CEL-05: a viewer who is a named approver may change only approval cells (and nothing else).
function approverOnly(sp,access,sheet){
 if(sp.props||sp.order)return false;
 return arr(sp.rows).every(e=>!e.add&&!e.remove&&!!e.cells&&approverOnlyCells(e.cells,sheet?.columns,access)&&Object.keys(e.fields||{}).every(k=>k==='updatedAt'));
}

// Server-side helpers with the signatures the other parts use (contract):
// effectiveRole(userId,{workspaceId,sheetId}), canView, canComment, canEdit, canManage.
export function createPermissions({sharesFor,getUser,getState}){
 const accessFor=u=>{const user=typeof u==='string'?getUser(u):u;return user?buildAccess(user,sharesFor(user.id)):null;};
 const effectiveRole=(userId,res={})=>roleFor(accessFor(userId),getState(),res);
 return {accessFor,effectiveRole,
  canView:(userId,res)=>atLeast(effectiveRole(userId,res),'viewer'),
  canComment:(userId,res)=>atLeast(effectiveRole(userId,res),'commenter'),
  canEdit:(userId,res)=>atLeast(effectiveRole(userId,res),'editor'),
  canManage:(userId,res)=>atLeast(effectiveRole(userId,res),'admin')};
}
