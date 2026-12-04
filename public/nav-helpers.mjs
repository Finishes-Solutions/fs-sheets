// Review 4 nav: pure helpers for the sidebar tree, create rights, moving items between workspaces and
// links to things that don't exist. No DOM and no absolute imports, so node --test and the server can use them.
const ORDER=['viewer','commenter','editor','admin','owner'];
const rank=r=>ORDER.indexOf(r)+1;
const lc=v=>String(v??'').toLowerCase();
const arr=v=>Array.isArray(v)?v:[];

// ---- Rights (the server applies the same rules in lib/permissions.mjs; this only decides what to show).
// `who` is {user, info} where info is GET /api/access/me ({loaded, workspaces:{id:role}, sheets:{id:role}}).
// While info hasn't loaded, non-admins are shown nothing they might be refused.
export function navWorkspaceRole(wsId,{user,info}={}){
 if(!user||user.isAdmin)return 'owner';
 if(!info?.loaded)return null;
 return info.workspaces?.[wsId]||null;
}
export function navSheetRole(sheet,{user,info}={}){
 if(!sheet)return null;if(!user||user.isAdmin)return 'owner';
 if(!info?.loaded)return null;
 const ws=info.workspaces?.[sheet.workspaceId]||null,own=info.sheets?.[sheet.id]||null;
 return rank(own)>=rank(ws)?own||ws:ws;
}
export const navAtLeast=(role,min)=>!!role&&rank(role)>=rank(min);
// NAV-04 (owner decision): system admins and internal staff may create workspaces. The app has no
// internal/external marker, so staff = editor or above on at least one workspace (sheet-level shares don't count).
export function navCanCreateWorkspace(who={}){
 if(!who.user||who.user.isAdmin)return true;
 if(!who.info?.loaded)return false;
 return Object.values(who.info.workspaces||{}).some(r=>navAtLeast(r,'editor'));
}
export const navIsStaff=navCanCreateWorkspace;
export const navCanEditWorkspace=(wsId,who)=>navAtLeast(navWorkspaceRole(wsId,who),'editor');
export const navCanManageWorkspace=(wsId,who)=>navAtLeast(navWorkspaceRole(wsId,who),'admin');
// Sheets this person can edit (for "what you can do instead" in the Create menu).
export function navEditableSheets(state,who={}){
 return arr(state?.sheets).filter(s=>navAtLeast(navSheetRole(s,who),'editor'));
}

// ---- Sidebar tree (NAV-01): every workspace, each collapsible, with its folders and sheets.
// collapsed: Set of workspace/folder ids the person closed; open: Set of workspace ids they opened.
// A workspace is open when the person opened it, or it is the current one and they haven't closed it.
// With a filter, only matching sheets (or sheets in a matching folder/workspace) show, all expanded.
export function navTreeModel(state,{query='',collapsed=new Set(),open=new Set(),currentWs=null}={}){
 const q=lc(query).trim(),out=[];
 const sheets=arr(state?.sheets),folders=arr(state?.folders);
 for(const w of arr(state?.workspaces)){
  const wsHit=q&&lc(w.name).includes(q);
  const mine=sheets.filter(s=>s.workspaceId===w.id),fl=folders.filter(f=>f.workspaceId===w.id),known=new Set(fl.map(f=>f.id));
  const keep=s=>!q||wsHit||lc(s.name).includes(q);
  const root=mine.filter(s=>!s.folderId||!known.has(s.folderId)).filter(keep);
  const fs=fl.map(f=>{const fHit=q&&lc(f.name).includes(q);const inside=mine.filter(s=>s.folderId===f.id);const shown=q&&!wsHit&&!fHit?inside.filter(keep):inside;return {folder:f,sheets:shown,total:inside.length,open:q?true:!collapsed.has(f.id),hit:!q||wsHit||fHit||shown.length>0};}).filter(x=>x.hit);
  const count=q?root.length+fs.reduce((n,f)=>n+f.sheets.length,0):mine.length;
  if(q&&!wsHit&&!count&&!fs.length)continue;
  const isOpen=q?true:open.has(w.id)||(w.id===currentWs&&!collapsed.has(w.id));
  out.push({workspace:w,open:isOpen,sheets:root,folders:fs,count,total:mine.length});
 }
 return out;
}
// How many tree rows a model shows (workspace rows, folder rows, sheet rows).
export const navTreeRows=model=>model.reduce((n,w)=>n+1+(w.open?w.sheets.length+w.folders.reduce((m,f)=>m+1+(f.open?f.sheets.length:0),0):0),0);

// ---- Names (NAV-07, owner decision): sheet names stay unique company-wide; the clash names where the other sheet is.
export function navNameClash(state,name,exceptId){
 const n=lc(String(name||'').trim());if(!n)return null;
 const other=arr(state?.sheets).find(s=>s.id!==exceptId&&lc(s.name)===n);if(!other)return null;
 const ws=arr(state?.workspaces).find(w=>w.id===other.workspaceId),folder=other.folderId?arr(state?.folders).find(f=>f.id===other.folderId):null;
 return {sheet:other,workspaceName:ws?.name||'',folderName:folder?.name||''};
}
export function navClashMessage(c,name){
 if(!c)return '';
 const where=[c.workspaceName,c.folderName].filter(Boolean).join(' › ');
 return `“${String(name||c.sheet.name).trim()}” is already the name of a sheet${where?` in ${where}`:''}. Sheet names are unique across all workspaces so formulas can find them. Choose another name.`;
}

// ---- Moving to another workspace (NAV-07). Both work on a draft state (the one mutate() hands you).
// The sheet object moves as it is, so its rows, history, forms, automations and shares stay with it.
export function navMoveSheet(n,sheetId,toWorkspaceId,toFolderId=null){
 const s=arr(n.sheets).find(x=>x.id===sheetId);if(!s)throw Error('That sheet no longer exists.');
 if(!arr(n.workspaces).some(w=>w.id===toWorkspaceId))throw Error('Choose a workspace.');
 const folder=toFolderId?arr(n.folders).find(f=>f.id===toFolderId&&f.workspaceId===toWorkspaceId):null;
 s.workspaceId=toWorkspaceId;s.folderId=folder?folder.id:null;return s;
}
// A folder moves with every sheet in it.
export function navMoveFolder(n,folderId,toWorkspaceId){
 const f=arr(n.folders).find(x=>x.id===folderId);if(!f)throw Error('That folder no longer exists.');
 if(!arr(n.workspaces).some(w=>w.id===toWorkspaceId))throw Error('Choose a workspace.');
 const moved=[];f.workspaceId=toWorkspaceId;
 for(const s of arr(n.sheets))if(s.folderId===folderId){s.workspaceId=toWorkspaceId;moved.push(s.id);}
 return moved;
}

// ---- Links to things that don't exist (NAV-08). Returns null when the path names something real.
// known: {report:id=>bool, dashboard:id=>bool, planning:(page,id)=>bool} for ids the app makes up (presets).
export function navMissingTarget(route,pathname,state,known={}){
 const seg=decodeSeg(String(pathname||'').split('/')[2]||'');
 if(!route)return {type:'page',path:String(pathname||'')};
 if(String(pathname||'').split('/')[1]==='sheets'&&seg&&!route.sheetId)return {type:'sheet',id:seg};// parsePath turns a missing sheet into Home
 if(route.page==='reports'&&route.reportId&&route.reportId!=='all-work'&&!arr(state?.reports).some(r=>r.id===route.reportId)&&!known.report?.(route.reportId))return {type:'report',id:route.reportId};
 if(route.page==='dashboards'&&route.dashboardId&&route.dashboardId!=='workspace-overview'&&!arr(state?.dashboards).some(d=>d.id===route.dashboardId)&&!known.dashboard?.(route.dashboardId))return {type:'dashboard',id:route.dashboardId};
 if(route.planningSelection&&!arr(state?.[route.page]).some(x=>x.id===route.planningSelection)&&!known.planning?.(route.page,route.planningSelection))return {type:'planning',page:route.page,id:route.planningSelection};
 return null;
}
function decodeSeg(s){try{return decodeURIComponent(s);}catch{return s;}}
export const NAV_MISSING_NOUN={page:'page',sheet:'sheet',report:'report',dashboard:'dashboard',planning:'item'};
