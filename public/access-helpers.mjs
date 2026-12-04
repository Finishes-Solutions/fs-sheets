// v0.14 access: pure browser helpers (no DOM, no absolute imports) so node --test can check them.
export const ROLE_ORDER=['viewer','commenter','editor','admin','owner'];
const rank=r=>ROLE_ORDER.indexOf(r)+1;
// ---- Roles (pure: exported for tests)
export function roleOnSheet(sheet,{user,info:i}={}){
 if(!sheet)return null;if(!user||user.isAdmin)return 'owner';
 if(!i?.loaded)return null;// unknown yet: the UI stays as it is, the server still checks every save
 const ws=i.workspaces?.[sheet.workspaceId]||null,own=i.sheets?.[sheet.id]||null;
 return rank(own)>=rank(ws)?own||ws:ws;
}
export const isReadOnlyRole=r=>r==='viewer'||r==='commenter';
export const canDeleteRole=r=>r===null||rank(r)>=rank('admin');
export const hiddenCheck=hidden=>({name,id})=>name?hidden.names.has(String(name).toLowerCase()):id?hidden.ids.has(id):false;
export const EDIT_ACTIONS=new Set(['add-row','new-column','add-column-start','edit-column','delete-column','delete-rows','move-column','order-column','show-all-columns','quick-align','quick-format','paste-format','new-format-rule','edit-format-rule','rule-toggle','rule-up','rule-down','duplicate-format-rule','delete-format-rule','budget-format-rule','toggle-row-lock','row-operation','column-operation','fill-formula-down','formula-restore','formula-release','rich-cell','pick-multi','vote-cell','time-toggle','remove-row-file','remove-attachment','new-proof','new-proof-version','sheet-schedule','capture-baseline','create-sheet-workflow','edit-sheet-workflow','toggle-sheet-workflow','delete-sheet-workflow','new-automation','toggle-automation','delete-automation','new-form','edit-form','delete-form','duplicate-form','toggle-form-closed'/* v0.16 Q */,'import','smartsheet-import','formula-editor','formula-starter','formula-complete','insert-reference','add-summary-field','remove-summary-field','cell-hyperlink','widget-add','widget-edit','widget-remove','sheet-settings','approval-request-row']);
export function blockedAction(action,r){
 if(action==='delete-sheet'&&!canDeleteRole(r))return 'Only owners and admins can delete this sheet.';
 if(isReadOnlyRole(r)&&EDIT_ACTIONS.has(action))return r==='viewer'?'You have view-only access to this sheet.':'You can only add comments in this sheet.';
 return '';
}
export function sheetSegment(pathname){const m=String(pathname||'').match(/^\/sheets\/([^/?#]+)/);if(!m)return null;try{return decodeURIComponent(m[1]);}catch{return null;}}

// ---- Everyone's access matrix (Admin → Permissions)
export const ROLE_SHORT={viewer:'View',commenter:'Comment',editor:'Edit',admin:'Admin',owner:'Owner'};
// Columns: each workspace, then its sheets when expanded. Pure (exported for tests).
export function matrixColumns(data,expanded=new Set()){const out=[];for(const w of data.workspaces){const sheets=data.sheets.filter(s=>s.workspaceId===w.id);out.push({type:'workspace',id:w.id,name:w.name,sheetCount:sheets.length,open:expanded.has(w.id)});if(expanded.has(w.id))for(const s of sheets)out.push({type:'sheet',id:s.id,name:s.name,workspaceId:w.id});}return out;}
export function matrixRows(data,q=''){const t=String(q).trim().toLowerCase(),cells=new Map(data.cells.map(c=>[c.userId+'|'+c.resourceType+'|'+c.resourceId,c]));return data.users.filter(u=>!t||String(u.name).toLowerCase().includes(t)||String(u.email).toLowerCase().includes(t)).sort((a,b)=>(b.active-a.active)||String(a.name).localeCompare(String(b.name))).map(u=>({user:u,cell:(type,id)=>cells.get(u.id+'|'+type+'|'+id)||null}));}
export const viaText=x=>x.via==='admin'?'admin':x.via==='direct'?'direct':x.via==='workspace'?'via workspace':x.via==='folder'?'via folder':String(x.label||'').replace(/^Group: /,'');
