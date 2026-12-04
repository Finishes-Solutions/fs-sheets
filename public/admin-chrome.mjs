// ADM-05 / ADM-07: small changes to the app frame after each render, kept out of app.js (one hook line).
// - Admin pages: the sidebar shows Admin sections instead of a workspace, and the breadcrumb reads
//   "Admin / Audit log" with Admin as a link. Trash, Activity and Test lab name no workspace.
// - Dashboards, reports, forms and folders get a Share button (the same dialog as sheets), and a note when some
//   of a shared dashboard's or report's source sheets are hidden from the person looking at it.
import {accessHiddenSources,accessItemRole} from './access-ui.mjs';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let ctx={getState:()=>null,openShareDialog:()=>{},adminGo:()=>{},adminTab:()=>'users',isAdmin:()=>false,icon:()=>''};
const TABS=[['users','Users','user'],['groups','Groups','user'],['permissions','Permissions','lock'],['audit','Audit log','activity'],['requests','Access requests','bell']];
export const ADMIN_TAB_LABEL=Object.fromEntries(TABS.map(([k,l])=>[k,l]));
const PAGE_LABEL={trash:'Trash',activity:'Activity',testing:'Test lab'};
let pendingRequests=null,pendingAt=0;

export function initAdminChrome(c){ctx={...ctx,...c};loadCss();}
function loadCss(){if(document.querySelector('link[data-admin-fix4]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/admin-fix4.css?v=1';l.dataset.adminFix4='';document.head.appendChild(l);}

// How many access requests wait (Admin sidebar badge). Refreshed at most every 30 s.
export function refreshPendingRequests(force=false){
 if(!ctx.isAdmin())return;if(!force&&Date.now()-pendingAt<30000)return;pendingAt=Date.now();
 fetch('/api/access-requests',{credentials:'same-origin',cache:'no-store'}).then(r=>r.ok?r.json():null).then(x=>{if(!x)return;const n=(x.requests||[]).length;if(n!==pendingRequests){pendingRequests=n;const b=document.querySelector('.admin-side-nav [data-admin-nav="requests"] .nav-count');if(b){b.textContent=n||'';b.hidden=!n;}}}).catch(()=>{});
}

function adminSidebar(tab){
 const ic=ctx.icon;
 return `<nav class="admin-side-nav" aria-label="Admin"><div class="nav-group-label">ADMIN</div>${TABS.map(([k,l,i])=>`<a href="/admin/${k}" class="nav-item ${tab===k?'active':''}" data-admin-nav="${k}" ${tab===k?'aria-current="page"':''}>${ic(i,16)}<span>${l}</span>${k==='requests'?`<span class="nav-count" ${pendingRequests?'':'hidden'}>${pendingRequests||''}</span>`:''}</a>`).join('')}<button type="button" class="nav-item" data-action="page" data-page="trash">${ic('trash',16)}<span>Trash</span></button><div class="admin-side-sep"></div><button type="button" class="nav-item admin-side-back" data-action="page" data-page="home">${ic('chevron',14)}<span>Back to workspaces</span></button></nav>`;
}

// After every render of app.js.
export function adminChrome({page,dashboardId,reportId}={}){
 try{
  const crumbs=document.querySelector('.topbar .breadcrumbs');
  if(page==='admin'){
   const tab=ctx.adminTab(),side=document.querySelector('#app .sidebar');
   if(side&&!side.dataset.adminNav){
    const keep=new Set([...side.querySelectorAll(':scope>.phone-nav-close,:scope>.brand,:scope>.sidebar-bottom')]);
    for(const el of [...side.children])if(!keep.has(el))el.remove();
    side.querySelector(':scope>.brand')?.insertAdjacentHTML('afterend',adminSidebar(tab));side.dataset.adminNav='1';side.classList.add('is-admin-nav');
   }
   if(crumbs)crumbs.innerHTML=`<a href="/admin/users" data-admin-nav="users" class="crumb-link">Admin</a> <span>/</span> <b>${esc(ADMIN_TAB_LABEL[tab]||'Users')}</b>`;
   refreshPendingRequests();
  }else if(PAGE_LABEL[page]&&crumbs)crumbs.innerHTML=`<b>${esc(PAGE_LABEL[page])}</b>`;
  if(page==='dashboards')itemTools('dashboard',document.querySelector('.views-item-link.active[data-id],.dashboard-tabs .selected[data-id]')?.dataset.id/* VEW-01: company-wide list */||dashboardId);
  if(page==='reports')itemTools('report',document.querySelector('.report-link.active[data-id]')?.dataset.id||reportId);
  if(page==='forms'||page==='sheet')formShareButtons();
 }catch(e){console.error('Admin chrome: '+e.message);}
}

const shareBtn=(type,id,label='Share')=>`<button type="button" class="secondary item-share-btn" data-share-item="${type}" data-id="${esc(id)}" title="Share this ${type}">${ctx.icon('user',15)} ${label}</button>`;
function itemTools(type,id){
 const st=ctx.getState();if(!st||!id)return;const list=type==='dashboard'?st.dashboards:st.reports,item=(list||[]).find(x=>x.id===id);if(!item)return;// built-in views can't be shared
 const anchor=document.querySelector(type==='dashboard'?'[data-action="configure-dashboard"]':'[data-action="configure-report"]');
 if(anchor&&!anchor.parentElement.querySelector('.item-share-btn'))anchor.insertAdjacentHTML('beforebegin',shareBtn(type,id));
 // Viewers of a shared dashboard or report aren't offered changes the server would refuse.
 const r=accessItemRole(id);if(r==='viewer'||r==='commenter')for(const b of document.querySelectorAll(type==='dashboard'?'[data-action="widget-add"],[data-action="configure-dashboard"]':'[data-action="configure-report"]'))b.hidden=true;
 const n=accessHiddenSources()[id];
 if(n&&!document.querySelector('.hidden-sources-note')){
  const note=`<p class="hidden-sources-note" role="note">${ctx.icon('lock',14)} <span><b>Some sources are hidden.</b> ${n} source sheet${n===1?' is':'s are'} left out because you don’t have access ${n===1?'to it':'to them'}. Totals count only the sheets you can open.</span></p>`;
  const at=document.querySelector(type==='dashboard'?'.dashboard-canvas':'.report-summary');
  if(at)at.insertAdjacentHTML('beforebegin',note);else document.querySelector('#content')?.insertAdjacentHTML('afterbegin',note);
 }
}
function formShareButtons(){
 for(const b of document.querySelectorAll('[data-action="copy-form-link"][data-id]')){
  if(b.parentElement.querySelector('.item-share-btn'))continue;b.insertAdjacentHTML('afterend',shareBtn('form',b.dataset.id).replace('class="secondary item-share-btn"','class="secondary item-share-btn is-small"'));
 }
}
// Folder settings (app.js dialog): add "Share folder…" once it opens.
function folderShare(id){
 const d=document.getElementById('dialog');if(!d?.open||d.querySelector('.item-share-btn'))return;
 const row=d.querySelector('.action-row')||d.querySelector('.modal-body');if(row)row.insertAdjacentHTML('beforeend',shareBtn('folder',id,'Share folder…'));
}

document.addEventListener('click',e=>{
 const nav=e.target.closest?.('[data-admin-nav]');
 if(nav&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();ctx.adminGo(nav.dataset.adminNav);return;}
 const s=e.target.closest?.('[data-share-item]');
 if(s){e.preventDefault();e.stopPropagation();if(s.closest('#dialog'))document.getElementById('dialog')?.close();ctx.openShareDialog(s.dataset.shareItem,s.dataset.id);return;}
 const f=e.target.closest?.('[data-action="folder-settings"][data-id]');
 if(f)setTimeout(()=>folderShare(f.dataset.id),0);
});
