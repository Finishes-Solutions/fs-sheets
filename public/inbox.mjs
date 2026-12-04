// UI/UX review 4 (FRM-04): the Inbox. Filters with counts (Unread, Requests, Mentions, Reminders, Assigned), each
// item names its sheet and row, and every Inbox button (desktop rail, phone tab bar) shows the unread count.
// app.js keeps inboxModal() as a wrapper and passes its helpers once with initInbox(ctx).
let ctx=null,filter='all';
const esc=v=>ctx.esc(v);
export const INBOX_FILTERS=[
 ['all','All',()=>true],
 ['unread','Unread',x=>!x.read],
 ['requests','Requests',x=>x.kind==='access'||!!x.requestId&&['update','approval'].includes(x.kind)],
 ['mentions','Mentions',x=>x.kind==='mention'],
 ['reminders','Reminders',x=>x.kind==='notify'],
 ['assigned','Assigned',x=>x.kind==='assignment'],
];
const KIND_LABEL={mention:'Mention',notify:'Reminder',assignment:'Assigned',update:'Update request',approval:'Approval request',response:'Response',access:'Access request',watch:'Watched row',form:'Form response'};
const LOCATION=/^(location|unit|room|area|space|level|floor|address)$/i;

export function myInbox(state,me){const m=String(me||'').toLowerCase();return (state?.inbox||[]).filter(x=>String(x.to||'').toLowerCase()===m);}
export const unreadCount=(state,me)=>myInbox(state,me).filter(x=>!x.read).length;
// "Seam lifting at corner · Unit 608 – Kitchen": the row's title, then a location-like column when the sheet has one.
export function rowLabel(s,r,show){
 if(!s||!r)return '';const first=s.columns[0],t=first?String(show(s,r,first)||'').trim():'';
 const loc=s.columns.find(c=>c!==first&&LOCATION.test(String(c.name).trim())),lv=loc?String(show(s,r,loc)||'').trim():'';
 return [t||'Untitled row',lv].filter(Boolean).join(' · ');
}

export function initInbox(c){
 ctx=c;
 Object.assign(c.actions,{
  'inbox-filter':el=>{filter=el.dataset.filter||'all';paint();},
  'open-request':async el=>{const item=el.dataset.item;ctx.openRequest(el.dataset.id);if(item)markRead([item]);},
 });
 if(typeof MutationObserver!=='undefined'&&typeof document!=='undefined'){
  let queued=false;const run=()=>{queued=false;try{decorate();}catch{}};
  new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(run);}}).observe(document.body,{childList:true,subtree:true});
 }
}
async function markRead(ids){
 const me=String(ctx.me()).toLowerCase(),set=new Set(ids),st=ctx.getState();
 if(!(st.inbox||[]).some(x=>set.has(x.id)&&!x.read&&String(x.to||'').toLowerCase()===me))return;
 await ctx.mutate('Read notification',n=>{for(const x of n.inbox||[])if(set.has(x.id)&&String(x.to||'').toLowerCase()===me)x.read=true;});
}

// The unread number on every Inbox button.
function decorate(){
 if(!ctx)return;const st=ctx.getState();if(!st)return;
 const n=unreadCount(st,ctx.me()),text=n>99?'99+':String(n);
 for(const b of document.querySelectorAll('[data-action="local-inbox"]')){
  let badge=b.querySelector('.inbox-badge');
  if(!n){if(badge)badge.remove();if(b.getAttribute('aria-label')!=='Inbox')b.setAttribute('aria-label','Inbox');continue;}
  if(!badge){badge=document.createElement('span');badge.className='inbox-badge';badge.setAttribute('aria-hidden','true');b.appendChild(badge);}
  if(badge.textContent!==text)badge.textContent=text;
  const label=`Inbox, ${n} unread`;if(b.getAttribute('aria-label')!==label)b.setAttribute('aria-label',label);
 }
}

function itemHTML(x,st){
 const s=st.sheets.find(y=>y.id===x.sheetId),r=s?.rows.find(y=>y.id===x.rowId),q=x.requestId?(st.requests||[]).find(y=>y.id===x.requestId):null;
 const where=s?`<p class="inbox-where">${ctx.icon('sheet',12)}<span>${esc(s.name)}${r?` › <b>${esc(rowLabel(s,r,ctx.val))}</b>`:x.rowId?' › (row deleted)':''}</span></p>`:'';
 const status=q?`<span class="inbox-status is-${esc(String(q.status).toLowerCase())}">${esc(q.status)}</span>`:'';
 const action=x.kind==='access'?ctx.accessInboxButton(x):x.requestId&&q?ctx.button('View request','open-request',`data-id="${x.requestId}" data-item="${x.id}"`):x.sheetId&&x.rowId?ctx.button('Open row','inbox-row',`data-sheet="${x.sheetId}" data-row="${x.rowId}" data-id="${x.id}"`):'';
 return `<article class="inbox-item ${x.read?'':'unread'}"><div><p class="inbox-text">${ctx.mentionText(x.text||x.title||'')}</p>${where}<small>${esc(KIND_LABEL[x.kind]||'Notice')} · ${esc(x.by||'')} · ${new Date(x.at).toLocaleString()}</small></div>${status}${action}</article>`;
}
function bodyHTML(){
 const st=ctx.getState(),items=myInbox(st,ctx.me()).slice().reverse(),pick=INBOX_FILTERS.find(f=>f[0]===filter)||INBOX_FILTERS[0];
 const chips=INBOX_FILTERS.map(([id,label,test])=>{const n=items.filter(test).length;return `<button type="button" class="inbox-chip${id===pick[0]?' is-on':''}" data-action="inbox-filter" data-filter="${id}" aria-pressed="${id===pick[0]}">${label} <b>${n}</b></button>`;}).join('');
 const shown=items.filter(pick[2]),unread=items.filter(x=>!x.read).length;
 const empty=filter==='all'?'You’re all caught up.':`Nothing under ${pick[1]}.`;
 return `<div class="inbox-bar"><div class="inbox-chips" role="group" aria-label="Show">${chips}</div>${unread?ctx.button('Mark all read','read-inbox','','text-button'):''}</div><div class="inbox-list">${shown.slice(0,300).map(x=>itemHTML(x,st)).join('')||`<p class="quiet-empty">${empty}</p>`}${shown.length>300?`<p class="hint">Showing the newest 300 of ${shown.length}.</p>`:''}</div>`;
}
function paint(){const w=ctx.dialog.querySelector('.inbox-wrap');if(w)w.innerHTML=bodyHTML();else inboxModal();}
export function inboxModal(){
 ctx.modal('Inbox',`<p class="hint">Requests, mentions, reminders and assignments for ${esc(ctx.me())}.</p><div class="inbox-wrap">${bodyHTML()}</div>`,()=>true,'Done');
 ctx.dialog.classList.add('wide-dialog','inbox-dialog');
 ctx.dialog.querySelector('.modal-foot button[data-action="close"]:not([aria-label])')?.remove();
}
