// v0.14 access: Admin → Groups tab, Admin → Permissions → "Everyone's access" matrix (+ CSV), and the
// group-sharing and pending-request sections of the Share dialog. admin.mjs passes its helpers in via
// initAdminAccess() and calls groupsTab(), matrixView(), shareGroupsSection() and the header-action helpers.
import {ROLES,ROLE_LABELS,roleLabel,grantableRoles,canManageRole,initials} from './admin-helpers.mjs';
import {decideRequest} from './access-ui.mjs';
import {ROLE_SHORT,matrixColumns,matrixRows,viaText} from './access-helpers.mjs';
import {collapsedCell} from './admin-fix4-helpers.mjs';// ADM-02

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let d={api:async()=>({}),openDialog:()=>{},paint:()=>{},paintShare:()=>{},reloadShare:async()=>{},users:()=>({status:'idle',list:[]}),loadUsers:()=>{},share:()=>({}),isSysAdmin:()=>false,toast:m=>console.info(m),ic:()=>'',stateBox:()=>'',st:()=>({workspaces:[],sheets:[]})};
export function initAdminAccess(deps){d={...d,...deps};}
const btn=(label,action,attrs='',cls='')=>`<button type="button" class="${cls}" data-access-admin="${action}" ${attrs}>${label}</button>`;
const avatar=n=>`<span class="admin-avatar" aria-hidden="true">${esc(initials(n))}</span>`;
const roleSelect=(value,attrs,roles=[...ROLES].reverse())=>`<select ${attrs}>${roles.map(r=>`<option value="${r}" ${r===value?'selected':''}>${ROLE_LABELS[r]}</option>`).join('')}</select>`;

// ---- Groups tab
const groups={status:'idle',list:[],error:'',code:0};
async function loadGroups(){groups.status='loading';d.paint();try{groups.list=(await d.api('GET','/api/admin/groups')).groups||[];groups.status='ready';groups.error='';groups.code=0;}catch(e){groups.status='error';groups.error=e.message;groups.code=e.status||0;}d.paint();}
export const groupsHeaderActions=()=>btn(d.ic('plus',15)+' New group','group-create','','primary');
export function groupsTab(){
 if(groups.status==='idle')queueMicrotask(loadGroups);
 const u=d.users();if(u.status!=='ready')return d.stateBox(u,'people','users-retry');
 if(groups.status!=='ready')return d.stateBox(groups,'groups','groups-retry').replace('data-admin-action="groups-retry"','data-access-admin="groups-retry"');
 const intro='<p class="admin-note">Share a workspace or sheet with a group and everyone in it gets that role. A person’s access is the highest of their own and their groups’ roles.</p>';
 if(!groups.list.length)return intro+`<div class="admin-empty"><h2>No groups yet</h2><p>Groups make it easy to share with a team, like Estimators or Field.</p>${groupsHeaderActions()}</div>`;
 return intro+`<div class="access-groups-grid">${groups.list.map(g=>`<article class="access-group-card"><h3>${d.ic('user',15)}${esc(g.name)}</h3>${g.description?`<p>${esc(g.description)}</p>`:''}<div class="access-group-members">${g.members.length?g.members.slice(0,12).map(m=>`<span class="admin-tag" title="${esc(m.email)}">${esc(m.name)}${m.active?'':' (off)'}</span>`).join('')+(g.members.length>12?`<span class="admin-tag">+${g.members.length-12}</span>`:''):'<span class="admin-muted">No members yet</span>'}</div><p>${g.members.length} member${g.members.length===1?'':'s'} · shared on ${g.shares} item${g.shares===1?'':'s'}</p><div class="access-group-actions">${btn('Members','group-members',`data-id="${esc(g.id)}"`,'admin-small')}${btn('Rename','group-edit',`data-id="${esc(g.id)}"`,'admin-small')}${btn('Delete','group-delete',`data-id="${esc(g.id)}"`,'admin-small')}</div></article>`).join('')}</div>`;
}
const memberPicker=(selected=new Set())=>{const people=d.users().list.filter(u=>u.active!==false||selected.has(u.id));return `<div class="field">Members<div class="access-member-list" role="group" aria-label="Members">${people.map(u=>`<label><input type="checkbox" name="member" value="${esc(u.id)}" ${selected.has(u.id)?'checked':''}>${avatar(u.name)}<span>${esc(u.name)}</span><small>${esc(u.email)}</small></label>`).join('')||'<p class="admin-muted">No users yet.</p>'}</div></div>`;};
const field=(label,name,value='',more='')=>`<label class="field">${esc(label)}<input name="${name}" value="${esc(value)}" ${more}></label>`;
const checked=form=>[...form.querySelectorAll('input[name="member"]:checked')].map(i=>i.value);
function groupDialog(g){
 d.openDialog({title:g?'Rename group':'New group',submit:g?'Save':'Create group',body:field('Name','name',g?.name||'','required maxlength="80" autocomplete="off"')+field('Description (optional)','description',g?.description||'','maxlength="300" autocomplete="off"')+(g?'':memberPicker()),
  onSubmit:async(f,form)=>{const name=String(f.name||'').trim();if(!name)throw Error('Enter a group name.');
   if(g)await d.api('POST','/api/admin/groups/'+encodeURIComponent(g.id),{name,description:f.description});else await d.api('POST','/api/admin/groups',{name,description:f.description,memberIds:checked(form)});
   d.toast(g?'Group saved':`Created ${name}`);await loadGroups();}});
}
function membersDialog(g){
 const before=new Set(g.memberIds||g.members.map(m=>m.id));
 d.openDialog({title:`Members of ${g.name}`,submit:'Save members',body:memberPicker(before),onSubmit:async(f,form)=>{const now=new Set(checked(form)),add=[...now].filter(x=>!before.has(x)),remove=[...before].filter(x=>!now.has(x));if(!add.length&&!remove.length)return true;await d.api('POST','/api/admin/groups/'+encodeURIComponent(g.id),{addUserIds:add,removeUserIds:remove});d.toast('Members saved');await loadGroups();}});
}
function deleteDialog(g){d.openDialog({title:'Delete group',submit:'Delete group',body:`<p class="admin-lede"><b>${esc(g.name)}</b> will be deleted and everything shared with it will be unshared. Members keep the access they were given directly.</p>`,onSubmit:async()=>{await d.api('POST','/api/admin/groups/'+encodeURIComponent(g.id),{delete:true});d.toast(`Deleted ${g.name}`);await loadGroups();}});}

// ---- Everyone's access
const matrix={status:'idle',data:null,error:'',code:0,expanded:new Set(),q:'',ws:''};// ADM-02: ws = workspace filter
async function loadMatrix(){matrix.status='loading';d.paint();try{matrix.data=await d.api('GET','/api/admin/access');matrix.status='ready';matrix.error='';matrix.code=0;}catch(e){matrix.status='error';matrix.error=e.message;matrix.code=e.status||0;}d.paint();}
export const matrixHeaderActions=()=>btn(d.ic('download',15)+' Export CSV','matrix-export');
export function matrixView(){
 if(matrix.status==='idle')queueMicrotask(loadMatrix);
 if(matrix.status!=='ready'||!matrix.data)return d.stateBox(matrix,'everyone’s access','matrix-retry').replace('data-admin-action="matrix-retry"','data-access-admin="matrix-retry"');
 // ADM-02: a workspace filter, narrow columns, sheet-only access summed up in the workspace cell, and in the expanded
 // view a two-row header so every sheet column keeps its workspace name.
 const all=matrix.data,data=matrix.ws?{...all,workspaces:all.workspaces.filter(w=>w.id===matrix.ws)}:all;
 const cols=matrixColumns(data,matrix.expanded),rows=matrixRows(all,matrix.q),anyOpen=cols.some(c=>c.type==='sheet');
 const sheetsOf=new Map();for(const sh of all.sheets){if(!sheetsOf.has(sh.workspaceId))sheetsOf.set(sh.workspaceId,[]);sheetsOf.get(sh.workspaceId).push(sh);}
 const toggle=c=>c.sheetCount?` <button type="button" class="access-matrix-toggle" data-access-admin="matrix-toggle" data-id="${esc(c.id)}" aria-expanded="${c.open}" title="${c.open?'Hide':'Show'} its sheets">${c.open?'▾':'▸'} ${c.sheetCount}</button>`:'';
 const wsTh=(c,extra='')=>`<th scope="col" class="access-matrix-ws" ${extra}><span class="access-matrix-wsname" title="${esc(c.name)}">${d.ic('folder',13)} ${esc(c.name)}</span>${toggle(c)}</th>`;
 const wsName=id=>all.workspaces.find(w=>w.id===id)?.name||'';
 let head;
 if(!anyOpen)head=`<tr><th class="access-matrix-user" scope="col">Person</th>${cols.map(c=>wsTh(c)).join('')}</tr>`;
 else{
  const top=[],second=[];
  for(const c of cols){if(c.type==='workspace'){if(c.open){top.push(`<th scope="colgroup" class="access-matrix-group" colspan="${c.sheetCount+1}"><span class="access-matrix-sticky">${d.ic('folder',13)} ${esc(c.name)}${toggle(c)}</span></th>`);second.push(`<th scope="col" class="access-matrix-ws is-whole">Whole workspace</th>`);}else top.push(wsTh(c,'rowspan="2"'));}
   else second.push(`<th scope="col" class="is-sheet" title="${esc(wsName(c.workspaceId)+' › '+c.name)}"><span class="access-matrix-sheet">${d.ic('sheet',12)} ${esc(c.name)}</span><small class="access-matrix-in">${esc(wsName(c.workspaceId))}</small></th>`);}
  head=`<tr class="access-matrix-top"><th class="access-matrix-user" scope="col" rowspan="2">Person</th>${top.join('')}</tr><tr class="access-matrix-second">${second.join('')}</tr>`;
 }
 const cellHtml=(x,cls)=>x?`<td class="${cls} ${x.via==='admin'?'is-admin':''} ${x.via==='sheets'?'is-partial':''}" title="${esc(roleLabel(x.role)+' · '+(x.label||''))}"><span class="access-role">${esc(x.text||ROLE_SHORT[x.role]||x.role)}</span>${x.via==='sheets'?'':`<span class="access-via">${esc(viaText(x))}</span>`}</td>`:`<td class="${cls} is-none" title="No access">—</td>`;
 const body=rows.map(({user:u,cell})=>`<tr class="${u.active?'':'is-inactive'}"><th class="access-matrix-user" scope="row"><div class="admin-person">${avatar(u.name)}<span><b>${esc(u.name)}</b><small>${esc(u.email)}${u.isAdmin?' · Admin':''}${u.active?'':' · Deactivated'}</small></span></div></th>${cols.map(c=>{
   if(c.type==='sheet')return cellHtml(cell('sheet',c.id),'is-sheet');
   const w=cell('workspace',c.id);return cellHtml(collapsedCell(w,(sheetsOf.get(c.id)||[]).map(sh=>cell('sheet',sh.id)).filter(Boolean)),'');
  }).join('')}</tr>`).join('');
 const wsFilter=`<label class="admin-filter-ws"><span class="admin-sr">Workspace</span><select id="access-matrix-ws" data-access-admin-change="matrix-ws" aria-label="Show workspace"><option value="">All workspaces (${all.workspaces.length})</option>${all.workspaces.map(w=>`<option value="${esc(w.id)}" ${matrix.ws===w.id?'selected':''}>${esc(w.name)}</option>`).join('')}</select></label>`;
 const toolbar=`<div class="admin-toolbar"><label class="admin-search">${d.ic('search',15)}<input id="access-matrix-search" type="search" placeholder="Find a person" aria-label="Find a person" value="${esc(matrix.q)}" data-access-admin-input="matrix-q" autocomplete="off"></label>${wsFilter}${btn(matrix.expanded.size?'Collapse all sheets':'Show all sheets','matrix-expand-all','','admin-small')}${btn('Refresh','matrix-retry','','admin-small')}</div>`;
 return toolbar+`<div class="access-legend"><span><b>Direct</b>: shared with the person</span><span><b>Group name</b>: through a group</span><span><b>via workspace</b>: a sheet inherits its workspace role</span><span><b>Edit · 2 sheets</b>: no workspace role, but sheets in it are shared</span><span><b>admin</b>: system admin</span></div><div class="access-matrix-wrap"><table class="access-matrix ${anyOpen?'is-expanded':''}"><caption class="admin-sr">Everyone’s access: people by workspace and sheet</caption><thead>${head}</thead><tbody>${body||`<tr><td colspan="${cols.length+1}" class="admin-muted">Nobody matches.</td></tr>`}</tbody></table></div>`;
}

// ---- Share dialog: groups with access and pending requests
let directory={status:'idle',list:[]};
async function loadDirectory(){directory.status='loading';try{directory.list=(await d.api('GET','/api/groups')).groups||[];directory.status='ready';}catch{directory.status='error';}d.paintShare();}
export function resetShareGroups(){directory.status='idle';}
export function shareGroupsSection(){
 const s=d.share();if(s.status!=='ready')return '';
 const manage=s.canManage||canManageRole(s.myRole,d.isSysAdmin());
 // ADM-01: every group that reaches this item (here, or on its folder or workspace), with its members. Groups shared
 // somewhere else are read-only here; managers can change the ones shared on this item.
 const all=s.groups||[],nounOf={workspace:'workspace',sheet:'sheet',folder:'folder',report:'report',dashboard:'dashboard',form:'form'},noun=nounOf[s.type]||s.type;
 if(manage&&directory.status==='idle')queueMicrotask(loadDirectory);
 const grantable=grantableRoles(s.myRole,d.isSysAdmin()),roles=['report','dashboard','form'].includes(s.type)?grantable.filter(r=>r==='editor'||r==='viewer'):grantable,have=new Set(all.filter(g=>g.own).map(g=>g.groupId));
 const list=all.map(g=>{const can=manage&&g.own&&roles.includes(g.role),where=g.own?`on this ${noun}`:`via ${g.scope==='workspace'?'workspace':g.scope+' '+g.scopeName}`;
  const members=g.members?.length?`<details class="access-group-who"><summary>${g.memberCount} member${g.memberCount===1?'':'s'}</summary><span>${esc(g.members.map(m=>m.name+(m.active?'':' (deactivated)')).join(', '))}</span></details>`:'<small>No members yet</small>';
  return `<li class="admin-share-row"><span class="admin-avatar" aria-hidden="true">${d.ic('user',13)}</span><span class="admin-share-who"><b>${esc(g.groupName||'Deleted group')}</b><small>Group · ${esc(roleLabel(g.role))} ${esc(where)}</small>${members}</span>${can?roleSelect(g.role,`aria-label="Role for group ${esc(g.groupName)}" data-access-admin-change="group-role" data-id="${esc(g.groupId)}"`,roles):`<span class="admin-tag">${esc(roleLabel(g.role))}</span>`}${can?btn('×','group-unshare',`data-id="${esc(g.groupId)}" aria-label="Remove group ${esc(g.groupName)}" title="Remove access"`,'admin-icon-btn'):'<span class="admin-icon-btn is-placeholder"></span>'}</li>`;}).join('');
 const options=directory.list.filter(g=>!have.has(g.id));
 const add=manage?`<div class="admin-add-row is-share"><select id="access-share-group" aria-label="Group to share with"><option value="">${directory.status==='ready'?(directory.list.length?'Add a group…':'No groups yet (Admin → Groups)'):'Loading groups…'}</option>${options.map(g=>`<option value="${esc(g.id)}">${esc(g.name)} · ${g.memberCount} member${g.memberCount===1?'':'s'}</option>`).join('')}</select>${roleSelect(roles.includes('editor')?'editor':roles[roles.length-1],'id="access-share-group-role" aria-label="Role for the group"',roles)}${btn('Share','group-share','','primary')}</div>`:'';
 const reqs=manage?s.requests||[]:[];
 const pending=reqs.length?`<div class="access-share-section"><h3 class="admin-h3">Waiting for approval <span>${reqs.length}</span></h3>${reqs.map(r=>`<div class="access-request-row">${avatar(r.userName)}<span><b>${esc(r.userName)}</b> asked for <b>${esc(roleLabel(r.role))}</b><small>${esc(r.userEmail)} · ${esc(new Date(r.createdAt).toLocaleString())}</small>${r.message?`<small>“${esc(r.message)}”</small>`:''}</span><span class="access-request-actions">${btn('Decline','request-decide',`data-id="${esc(r.id)}" data-decision="decline"`,'admin-small')}${btn('Approve','request-decide',`data-id="${esc(r.id)}" data-decision="approve" data-role="${esc(r.role)}"`,'admin-small primary')}</span></div>`).join('')}</div>`:'';
 return pending+`<div class="access-share-section"><h3 class="admin-h3">Groups with access <span>${all.length}</span></h3>${list?`<ul class="admin-share-list">${list}</ul>`:'<p class="admin-muted">Not shared with any group.</p>'}${add}</div>`;
}
const shareGroup=async(groupId,role)=>{const s=d.share();await d.api('POST',`/api/shares/${s.type}/${encodeURIComponent(s.id)}`,{groupId,role});};

// ---- Events
const handlers={
 'groups-retry':()=>loadGroups(),'group-create':()=>groupDialog(null),
 'group-edit':el=>{const g=groups.list.find(x=>x.id===el.dataset.id);if(g)groupDialog(g);},
 'group-members':el=>{const g=groups.list.find(x=>x.id===el.dataset.id);if(g)membersDialog(g);},
 'group-delete':el=>{const g=groups.list.find(x=>x.id===el.dataset.id);if(g)deleteDialog(g);},
 'matrix-retry':()=>loadMatrix(),
 'matrix-toggle':el=>{const id=el.dataset.id;if(matrix.expanded.has(id))matrix.expanded.delete(id);else matrix.expanded.add(id);d.paint();},
 'matrix-expand-all':()=>{if(matrix.expanded.size)matrix.expanded.clear();else for(const w of matrix.data?.workspaces||[])if(!matrix.ws||w.id===matrix.ws)matrix.expanded.add(w.id);d.paint();},
 'matrix-export':()=>{const a=document.createElement('a');a.href='/api/admin/access?format=csv';a.download='';document.body.append(a);a.click();a.remove();d.toast('Exporting everyone’s access as CSV…');},
 'group-share':async()=>{const g=document.getElementById('access-share-group')?.value,role=document.getElementById('access-share-group-role')?.value;if(!g)return d.toast('Choose a group to share with.');await shareGroup(g,role);d.toast('Shared with the group');await d.reloadShare();},
 'group-unshare':async el=>{await shareGroup(el.dataset.id,null);d.toast('Group access removed');await d.reloadShare();},
 'request-decide':async el=>{await decideRequest(el.dataset.id,el.dataset.decision,el.dataset.role||null);d.toast(el.dataset.decision==='approve'?'Access approved':'Request declined');await d.reloadShare();},
};
const run=(fn,el)=>Promise.resolve().then(()=>fn(el)).catch(e=>{d.toast(e.message);d.paintShare();});
document.addEventListener('click',e=>{const el=e.target.closest?.('[data-access-admin]');if(!el||el.disabled)return;const fn=handlers[el.dataset.accessAdmin];if(fn){e.preventDefault();run(fn,el);}});
document.addEventListener('change',e=>{const el=e.target.closest?.('[data-access-admin-change]');if(el?.dataset.accessAdminChange==='matrix-ws'){matrix.ws=el.value;d.paint();return;}if(el?.dataset.accessAdminChange==='group-role')run(async()=>{await shareGroup(el.dataset.id,el.value);d.toast(`Group role set to ${roleLabel(el.value)}`);await d.reloadShare();},el);});
document.addEventListener('input',e=>{const el=e.target.closest?.('[data-access-admin-input]');if(el?.dataset.accessAdminInput==='matrix-q'){matrix.q=el.value;d.paint();}});
