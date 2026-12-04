// UI/UX review 4 (views): dashboards, reports, portfolios and scenarios are company-wide items.
// Each item keeps `workspaceId` as its *home* workspace (shown next to its name; used for edit rights,
// exactly as before), but it is listed from every workspace and its sources can come from any workspace:
//   sheetIds            the sheets chosen one by one (as before)
//   sourceWorkspaceIds  whole workspaces: every sheet in them counts, new sheets join automatically
//   sourceReportIds     saved reports: every sheet those reports read counts
// Nothing stored before changes meaning, so existing items need no migration. Pure: shared by the
// browser and the server.
const arr=v=>Array.isArray(v)?v:[];
const strings=v=>arr(v).filter(x=>typeof x==='string'&&x);

export const COMPANY_KEYS=['reports','dashboards','portfolios','scenarios','dataTables','dynamicViews'];

// Every sheet an item reads, in a stable order (chosen sheets, then whole workspaces, then reports).
export function resolveSheetIds(state,item){
 const sheets=arr(state?.sheets),known=new Set(sheets.map(s=>s.id)),out=[],seen=new Set();
 const add=id=>{if(!seen.has(id)){seen.add(id);out.push(id);}};
 for(const id of strings(item?.sheetIds))add(id);// unknown ids are kept: they may be sheets this person can't open
 for(const ws of strings(item?.sourceWorkspaceIds))for(const s of sheets)if(s.workspaceId===ws)add(s.id);
 for(const rid of strings(item?.sourceReportIds)){const r=arr(state?.reports).find(x=>x.id===rid);if(!r)continue;for(const id of strings(r.sheetIds))if(known.has(id))add(id);for(const ws of strings(r.sourceWorkspaceIds))for(const s of sheets)if(s.workspaceId===ws)add(s.id);}
 return out;
}
// The item with `sheetIds` widened to everything it reads (only the sheets present in `state`).
export function withSources(state,item){
 if(!item)return item;
 const known=new Set(arr(state?.sheets).map(s=>s.id));
 return {...item,sheetIds:resolveSheetIds(state,item).filter(id=>known.has(id))};
}
// Workspaces an item reads from (for labels and the workspace filter).
export function sourceWorkspaces(state,item){
 const ids=new Set(resolveSheetIds(state,item)),ws=new Set(strings(item?.sourceWorkspaceIds));
 for(const s of arr(state?.sheets))if(ids.has(s.id))ws.add(s.workspaceId);
 return ws;
}
// Company-wide lists: everything (the server already removed what this person can't open), optionally
// only the items saved in one workspace (NAV-03: the filter defaults to All workspaces).
export function listItems(state,key,workspaceFilter=''){
 const items=arr(state?.[key]);if(!workspaceFilter)return items;
 return items.filter(x=>x.workspaceId===workspaceFilter);
}
export const homeName=(state,item)=>arr(state?.workspaces).find(w=>w.id===item?.workspaceId)?.name||'';
export function sourceSummary(state,item){
 const ids=resolveSheetIds(state,item),ws=sourceWorkspaces(state,item);
 return `${ids.length} source sheet${ids.length===1?'':'s'}${ws.size>1?` · ${ws.size} workspaces`:''}`;
}

// ---- Edit rights in the browser (the server's checkWrite stays the rule): editor on the home workspace,
// or editor on every sheet the item reads. `roleOfWorkspace(id)` / `roleOfSheet(id)` return a role or null.
const RANK={viewer:1,commenter:2,editor:3,admin:4,owner:5};
const atLeastEditor=r=>(RANK[r]||0)>=3;
export function itemSheetRefs(item){return [...new Set([...strings(item?.sheetIds),...arr(item?.widgets).map(w=>w?.sheetId).filter(v=>typeof v==='string'&&v),item?.sheetId,item?.sourceSheetId].filter(v=>typeof v==='string'&&v))];}
export function canEditItem(item,{isAdmin=false,known=true,roleOfWorkspace=()=>null,roleOfSheet=()=>null}={}){
 if(isAdmin||!known)return true;
 if(atLeastEditor(roleOfWorkspace(item?.workspaceId)))return true;
 const refs=itemSheetRefs(item);return refs.length>0&&refs.every(id=>atLeastEditor(roleOfSheet(id)));
}
// Someone may create a company-wide item when they can edit at least one workspace or sheet.
export function canCreateItems({isAdmin=false,known=true,workspaceRoles={},sheetRoles={}}={}){
 if(isAdmin||!known)return true;
 return Object.values(workspaceRoles).some(atLeastEditor)||Object.values(sheetRoles).some(atLeastEditor);
}
// Home workspace for a new item: the open workspace when this person can edit it, otherwise a workspace
// they can edit that holds one of the chosen sheets, otherwise any workspace they can edit.
export function pickHome(state,{current,sheetIds=[],isAdmin=false,known=true,roleOfWorkspace=()=>null}={}){
 if(isAdmin||!known||atLeastEditor(roleOfWorkspace(current)))return current;
 const sheetWs=arr(state?.sheets).filter(s=>sheetIds.includes(s.id)).map(s=>s.workspaceId);
 return sheetWs.find(id=>atLeastEditor(roleOfWorkspace(id)))||arr(state?.workspaces).map(w=>w.id).find(id=>atLeastEditor(roleOfWorkspace(id)))||sheetWs[0]||current;
}

// ---- Report totals (VEW-06): Completed and Overdue use the report's own visible Status and Due
// columns unless the builder picked others (report.totals = {status, date}).
const isStatus=c=>c==='$status'||/^(status|state|stage)$/i.test(String(c));
const isDate=c=>c==='$due'||/(^|\b)(due|due date|deadline|end|finish|target)(\b|$)/i.test(String(c));
export function totalsColumns(report,override=null){
 const cols=strings(report?.columns),t=override||report?.totals||{};
 const status=t.status||cols.find(isStatus)||report?.statusColumn||'$status';
 const date=t.date||cols.find(isDate)||report?.dateColumn||'$due';
 return {status,date,chosen:!!(t.status||t.date)};
}

// ---- Dashboard layout (VEW-02). Blocks: 'metrics' (the four tiles), 'panel-<name>' (built-in panels)
// and chart ids. `d.layout` keeps order and width (span 1–3 of a 3-column grid); what shows is still
// decided by d.hideMetrics, d.panels and d.widgets, so older dashboards render as before.
export const PANEL_NAMES=['status','owners','schedule','items'];
const DEFAULT_SPAN={metrics:3,'panel-status':2,'panel-owners':1,'panel-schedule':1,'panel-items':2};
export const metricsHidden=d=>d?.hideMetrics===true||(d?.hideMetrics===undefined&&arr(d?.widgets).length>0&&!arr(d?.panels).length);
export function visibleBlocks(d){
 const out=[];if(!metricsHidden(d))out.push('metrics');
 for(const p of PANEL_NAMES)if(arr(d?.panels??PANEL_NAMES).includes(p))out.push('panel-'+p);
 for(const w of arr(d?.widgets))if(w?.id)out.push(w.id);
 return out;
}
export function blockSpan(d,id){const w=arr(d?.widgets).find(x=>x.id===id);return w?(w.wide?3:1):DEFAULT_SPAN[id]||1;}
// Ordered [{id,span}] for the blocks that show: saved order first, new blocks appended.
export function dashboardLayout(d){
 const vis=visibleBlocks(d),set=new Set(vis),saved=arr(d?.layout).filter(b=>b&&set.has(b.id)),seen=new Set(saved.map(b=>b.id));
 const clamp=n=>Math.min(3,Math.max(1,Math.round(Number(n)||1)));
 return [...saved.map(b=>({id:b.id,span:clamp(b.span)})),...vis.filter(id=>!seen.has(id)).map(id=>({id,span:blockSpan(d,id)}))];
}
export function moveBlock(layout,id,targetId,after=false){
 const list=layout.filter(b=>b.id!==id),moving=layout.find(b=>b.id===id);if(!moving)return layout;
 let i=list.findIndex(b=>b.id===targetId);if(i<0)i=list.length;else if(after)i++;
 list.splice(i,0,moving);return list;
}
// Applies an edited layout: removed blocks are hidden (tiles, panels) or deleted (charts).
export function applyLayout(d,layout){
 const keep=new Set(layout.map(b=>b.id));
 const next={...d,layout:layout.map(b=>({id:b.id,span:b.span})),hideMetrics:!keep.has('metrics'),panels:PANEL_NAMES.filter(p=>keep.has('panel-'+p)),widgets:arr(d.widgets).filter(w=>keep.has(w.id)).map(w=>{const b=layout.find(x=>x.id===w.id);return {...w,wide:b.span===3};})};
 return next;
}

// ---- Report rows (VEW-05): the parent path of an outline row ("Unit type A › Primary bath").
export function rowPath(sheet,rowId,titleOf){
 const byId=new Map(arr(sheet?.rows).map(r=>[r.id,r])),out=[];let r=byId.get(rowId),guard=0;
 while(r?.parentId&&guard++<100){r=byId.get(r.parentId);if(r)out.unshift(titleOf(sheet,r));}
 return out;
}

// ---- Server validation of the new fields (unknown references are allowed: a deleted workspace or
// report simply stops counting).
export function validateViewSources(state){
 for(const key of COMPANY_KEYS)for(const x of arr(state?.[key])){
  for(const f of ['sourceWorkspaceIds','sourceReportIds'])if(x[f]!==undefined&&(!Array.isArray(x[f])||x[f].length>500||x[f].some(v=>typeof v!=='string'||v.length>200)))throw Error('Invalid sources on “'+(x.name||'item')+'”');
  if(key==='dashboards'){
   if(x.layout!==undefined&&(!Array.isArray(x.layout)||x.layout.length>60||x.layout.some(b=>!b||typeof b.id!=='string'||![1,2,3].includes(b.span))))throw Error('Invalid dashboard layout');
   if(x.hideMetrics!==undefined&&typeof x.hideMetrics!=='boolean')throw Error('Invalid dashboard layout');
  }
  if(key==='reports'&&x.totals!==undefined&&(!x.totals||typeof x.totals!=='object'||['status','date'].some(k=>x.totals[k]!==undefined&&typeof x.totals[k]!=='string')))throw Error('Invalid report totals');
 }
}
