// Review 4 (CEL-04, CEL-05, CEL-06): comments with Reply, Edit, Resolve and Delete, the @mention
// composer (people picker instead of a chip wall), the Approval column as the one approval record in
// the row panel, readable History values and the Contact-cell picker hook. app.js calls these through
// one-line hooks; the server enforces every rule (lib/comments.mjs, lib/columns-data.mjs).
import {accessRole} from './access-ui.mjs';
import {currentUser} from './auth.mjs';
import {encodeMentions,decodeMentions,lc} from '/lib/people.mjs';
import {loadPeople,peopleNow,initials} from '/people-picker.mjs';
import {approvalStatus,approversOf,canApprove,ASK_FROM,quantityText} from '/lib/columns-data.mjs';
import {signatureText} from '/lib/columns-field.mjs';

let h={state:()=>({}),sheet:()=>null,mutate:async()=>false,toast:()=>{},uid:()=>crypto.randomUUID(),me:()=>'',refresh:()=>{},title:()=>'',isPhone:()=>false};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(label,action,extra='',cls='')=>`<button type="button" class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
const ui={row:null,reply:null,edit:null};
const CSS=`.collab-thread{display:grid;gap:10px}
.collab-note{padding:10px 12px;border:1px solid #e5e5ea;border-radius:10px;background:#fff}
.collab-note header{display:flex;align-items:center;justify-content:flex-start;gap:8px;flex-wrap:wrap}
.collab-note header time{color:#6b6b70;font-size:12px;margin-left:auto;order:5}
.collab-actions .collab-more summary{line-height:20px;font-size:16px}
.collab-note .collab-edited{color:#8e8e93;font-size:12px}
.collab-note p{margin:6px 0 2px;white-space:pre-wrap;overflow-wrap:anywhere}
.collab-note.deleted p{color:#8e8e93;font-style:italic}
.collab-replies{display:grid;gap:8px;margin:8px 0 0 14px;padding-left:10px;border-left:2px solid #e5e5ea}
.collab-replies .collab-note{border:none;padding:4px 0;background:none}
.collab-avatar{width:24px;height:24px;border-radius:50%;background:#3a3a3c;color:#fff;font-size:10.5px;font-weight:600;display:inline-grid;place-items:center;flex:none}
.collab-actions{display:flex;align-items:center;gap:2px;margin-top:2px}
.collab-actions button,.collab-more summary{background:none;border:none;color:#3a3a3c;font-size:12.5px;padding:6px 8px;border-radius:6px;cursor:pointer;min-height:32px}
.collab-actions button:hover,.collab-more summary:hover{background:#f2f2f4}
.collab-more{position:relative}.collab-more summary{list-style:none}.collab-more summary::-webkit-details-marker{display:none}
.collab-more>div{position:absolute;right:0;top:100%;z-index:5;background:#fff;border:1px solid #d1d1d6;border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.12);padding:4px;min-width:120px}
.collab-more>div button{width:100%;text-align:left;color:#b3261e}
.collab-resolved-badge{font-size:11.5px;color:#3a3a3c;border:1px solid #c7c7cc;border-radius:10px;padding:0 7px}
.collab-thread-wrap.resolved>.collab-note{background:#fafafa}
.collab-resolved-group summary{cursor:pointer;color:#3a3a3c;font-size:13px;padding:6px 0}
.collab-inline{display:grid;gap:6px;margin-top:6px}.collab-inline textarea{width:100%;min-height:56px;box-sizing:border-box;font:inherit;padding:8px;border:1px solid #c7c7cc;border-radius:8px}
.collab-inline .action-row{display:flex;gap:6px;justify-content:flex-end}
#row-side-panel .panel-compose textarea#comment-composer{min-height:44px;max-height:140px}
.approval-col-card{border:1px solid #e5e5ea;border-radius:10px;padding:12px;margin-bottom:12px;background:#fff}
.approval-col-card header{display:flex;align-items:center;justify-content:space-between;gap:8px}
.approval-col-card h3{margin:0;font-size:15px}
.approval-col-card .approvers{list-style:none;margin:8px 0;padding:0;display:grid;gap:4px}
.approval-col-card .approvers li{display:flex;align-items:center;gap:8px;font-size:13px}
.approval-col-card .decisions{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:6px;font-size:13px}
.approval-col-card .decisions li{border-top:1px solid #f0f0f2;padding-top:6px}
.approval-col-card .decisions small{color:#6b6b70}
.approval-col-card .action-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.field-sig:has(.field-sig-by){align-items:flex-start}.field-sig:has(.field-sig-by) .field-sig-img{max-width:56px}
.field-sig-name small{display:block;color:#6b6b70;font-size:10.5px;line-height:13px;overflow:hidden;text-overflow:ellipsis}
.field-sig-signer{display:grid;gap:2px;margin-bottom:10px}.field-sig-signer span{font-size:12px;color:#6b6b70}.field-sig-signer b{font-size:15px}.field-sig-signer small{color:#6b6b70;font-size:12px}
.field-sig-for{margin:0 0 12px}.field-sig-for summary{cursor:pointer;color:#3a3a3c;font-size:13px;padding:4px 0}`;
export function initCollab(helpers){h={...h,...helpers};Object.assign(helpers.actions,ACTIONS);
 if(typeof document!=='undefined'&&!document.getElementById('collab-css')){const el=document.createElement('style');el.id='collab-css';el.textContent=CSS;document.head.append(el);}
 document.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&['collab-reply-box','collab-edit-box'].includes(e.target.id)){e.preventDefault();ACTIONS[e.target.id==='collab-reply-box'?'collab-post-reply':'collab-save-edit']();}});}

const role=s=>s?accessRole(s):null;
const canComment=s=>role(s)!=='viewer';
const moderate=s=>{const u=currentUser();return !u||!!u.isAdmin||['owner','admin'].includes(role(s));};
const mine=c=>lc(c.by)===lc(h.me());
const when=at=>{const d=new Date(at);return Number.isNaN(+d)?'':d.toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});};
const touch=()=>typeof matchMedia!=='undefined'&&matchMedia('(pointer:coarse)').matches;
const mac=()=>typeof navigator!=='undefined'&&/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent||'');
// "@[Marcus Bell]" (stored) shows as a clean "@Marcus Bell" chip.
export const mentionHTML=text=>esc(text).replace(/@\[([^\]]+)\]/g,'<mark class="mention-chip">@$1</mark>');
function names(s){return (peopleNow(s.id)||h.state().people||[]).map(p=>p.name);}
export const encodeFor=(s,text)=>encodeMentions(text,names(s));

// ---- composer (row panel and row dialog) ----
export function composer(s,{label='Add a comment'}={}){
 if(s&&!canComment(s))return '<p class="hint">You have view-only access, so you can read comments but not add them.</p>';
 if(s)loadPeople({sheetId:s.id,fallback:()=>h.state().people||[]});
 return `<label class="field">${esc(label)}<textarea name="comment" id="comment-composer" rows="2" placeholder="Write a note. Type @ to mention someone." ${s?`data-people-picker="mention" data-sheet="${esc(s.id)}"`:''}></textarea></label>`;
}
export const postHint=()=>`Posting as ${esc(h.me())}${touch()||h.isPhone()?'':` · ${mac()?'⌘':'Ctrl+'}Enter to post`}`;

// ---- thread ----
function noteHTML(s,r,c,{top}){
 const deleted=!!c.deleted,editing=ui.edit===c.id&&!deleted;
 const acts=[];
 if(!deleted&&canComment(s)){if(top)acts.push(btn('Reply','collab-reply',`data-id="${esc(c.id)}"`));if(mine(c))acts.push(btn('Edit','collab-edit',`data-id="${esc(c.id)}"`));if(top)acts.push(c.resolved?btn('Reopen','collab-resolve',`data-id="${esc(c.id)}" data-open="1"`):btn('Resolve','collab-resolve',`data-id="${esc(c.id)}"`));}
 if(!deleted&&(mine(c)||moderate(s))&&role(s)!=='viewer')acts.push(`<details class="collab-more"><summary aria-label="More actions for this comment" title="More">⋯</summary><div>${btn('Delete','collab-delete',`data-id="${esc(c.id)}"`)}</div></details>`);
 const body=editing?`<div class="collab-inline"><textarea id="collab-edit-box" data-people-picker="mention" data-sheet="${esc(s.id)}" aria-label="Edit comment">${esc(decodeMentions(c.text))}</textarea><div class="action-row">${btn('Cancel','collab-cancel','','secondary')}${btn('Save','collab-save-edit',`data-id="${esc(c.id)}"`,'primary')}</div></div>`
  :`<p>${deleted?'This comment was deleted.':mentionHTML(c.text)}</p>`;
 return `<article class="review-note collab-note${deleted?' deleted':''}" data-comment="${esc(c.id)}"><header><span class="collab-avatar" aria-hidden="true">${esc(initials(c.by))}</span><b>${esc(c.by)}</b><time datetime="${esc(c.at)}" title="${esc(new Date(c.at).toLocaleString())}">${esc(when(c.at))}</time>${c.editedAt&&!deleted?'<span class="collab-edited">edited</span>':''}${top&&c.resolved?`<span class="collab-resolved-badge" title="Resolved by ${esc(c.resolved.by)}">Resolved</span>`:''}</header>${body}${acts.length&&!editing?`<div class="collab-actions">${acts.join('')}</div>`:''}</article>`;
}
export function thread(s,r){
 if(ui.row!==r.id){ui.row=r.id;ui.reply=null;ui.edit=null;}
 const all=(r.comments||[]).filter(c=>c&&c.id),ids=new Set(all.map(c=>c.id)),tops=all.filter(c=>!c.parentId||!ids.has(c.parentId));
 const wrap=c=>{const reps=all.filter(x=>x.parentId===c.id);if(c.deleted&&!reps.length)return '';
  const reply=ui.reply===c.id?`<div class="collab-inline"><textarea id="collab-reply-box" data-people-picker="mention" data-sheet="${esc(s.id)}" aria-label="Reply to ${esc(c.by)}" placeholder="Reply… Type @ to mention someone."></textarea><div class="action-row">${btn('Cancel','collab-cancel','','secondary')}${btn('Post reply','collab-post-reply',`data-id="${esc(c.id)}"`,'primary')}</div></div>`:'';
  return `<div class="collab-thread-wrap${c.resolved?' resolved':''}">${noteHTML(s,r,c,{top:true})}${reps.length||reply?`<div class="collab-replies">${reps.map(x=>noteHTML(s,r,x,{top:false})).join('')}${reply}</div>`:''}</div>`;};
 const open=tops.filter(c=>!c.resolved).map(wrap).join(''),done=tops.filter(c=>c.resolved),doneHTML=done.map(wrap).join('');
 if(!open&&!doneHTML)return '';
 return `<div class="collab-thread">${open}${doneHTML?`<details class="collab-resolved-group"${open?'':' open'}><summary>Resolved (${done.length})</summary><div class="collab-thread">${doneHTML}</div></details>`:''}</div>`;
}
export function commentsTab(s,r){
 if(s)loadPeople({sheetId:s.id,fallback:()=>h.state().people||[]});
 return `<div class="panel-thread">${thread(s,r)||'<div class="row-empty">No comments on this row yet.<small>Questions and decisions stay with the work.</small></div>'}</div>${canComment(s)?`<div class="panel-compose">${composer(s)}<div class="panel-actions">${btn('Post comment','panel-post-comment','','primary')}</div><p class="hint">${postHint()}</p></div>`:'<p class="hint">You have view-only access, so you can read comments but not add them.</p>'}`;
}

// ---- comment actions ----
const rowNow=()=>{const s=h.sheet(),id=h.rowId();return {s,r:s?.rows.find(x=>x.id===id)};};
const edit=(label,fn)=>{const {s,r}=rowNow();if(!r)return Promise.resolve(false);return h.mutate(label,n=>{const rr=n.sheets.find(x=>x.id===s.id)?.rows.find(x=>x.id===r.id);if(!rr)throw Error('That row was deleted.');rr.comments||=[];fn(rr.comments,rr);});};
export async function post(){
 const box=document.getElementById('comment-composer'),text=box?.value.trim();if(!text){h.toast('Write a comment first.');box?.focus();return;}
 const {s,r}=rowNow();if(!r)return;box.value='';h.clearDraft?.(r.id);
 const ok=await edit('Commented on '+h.title(s,r),list=>list.push({id:h.uid(),text:encodeFor(s,text),by:h.me(),at:new Date().toISOString()}));
 if(!ok&&box.isConnected)box.value=text;h.refresh();
}
const ACTIONS={
 'collab-reply':el=>{ui.reply=el.dataset.id;ui.edit=null;h.refresh();setTimeout(()=>document.getElementById('collab-reply-box')?.focus(),0);},
 'collab-edit':el=>{ui.edit=el.dataset.id;ui.reply=null;h.refresh();setTimeout(()=>{const b=document.getElementById('collab-edit-box');if(b){b.focus();b.setSelectionRange(b.value.length,b.value.length);}},0);},
 'collab-cancel':()=>{ui.reply=null;ui.edit=null;h.refresh();},
 'collab-post-reply':async el=>{const box=document.getElementById('collab-reply-box'),text=box?.value.trim(),parent=el?.dataset?.id||ui.reply;if(!text){h.toast('Write a reply first.');box?.focus();return;}const {s}=rowNow();
  const ok=await edit('Replied to a comment',list=>{if(!list.some(c=>c.id===parent))throw Error('That comment was deleted.');list.push({id:h.uid(),parentId:parent,text:encodeFor(s,text),by:h.me(),at:new Date().toISOString()});});if(ok!==false){ui.reply=null;h.refresh();}},
 'collab-save-edit':async el=>{const box=document.getElementById('collab-edit-box'),text=box?.value.trim(),id=el?.dataset?.id||ui.edit;if(!text){h.toast('A comment can’t be empty. Use ⋯ → Delete to remove it.');return;}const {s}=rowNow();
  const ok=await edit('Edited a comment',list=>{const c=list.find(x=>x.id===id);if(!c)throw Error('That comment was deleted.');c.text=encodeFor(s,text);c.editedAt=new Date().toISOString();});if(ok!==false){ui.edit=null;h.refresh();}},
 'collab-resolve':el=>{const reopen=!!el.dataset.open;return edit(reopen?'Reopened a comment':'Resolved a comment',list=>{const c=list.find(x=>x.id===el.dataset.id);if(!c)return;if(reopen)delete c.resolved;else c.resolved={by:h.me(),at:new Date().toISOString()};}).then(()=>h.refresh());},
 'collab-delete':el=>{if(!confirm('Delete this comment? This can’t be undone from here.'))return;return edit('Deleted a comment',list=>{const i=list.findIndex(x=>x.id===el.dataset.id);if(i<0)return;if(list.some(x=>x.parentId===el.dataset.id)){const c=list[i];c.deleted=true;c.text='';delete c.editedAt;delete c.mentions;}else list.splice(i,1);}).then(()=>h.refresh());},
 'collab-approve':el=>decide(el,'Approved'),
 'collab-changes':el=>decide(el,'Changes requested'),
 'collab-ask':el=>{const {s,r}=rowNow(),c=s?.columns.find(x=>x.id===el.dataset.col);if(!c)return;return h.mutate(`Asked for approval (${c.name})`,n=>{const rr=n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id);rr.cells[c.id]={status:'Pending'};}).then(ok=>{if(ok!==false)h.toast(approversOf(c).length?'Asked '+approversOf(c).join(', '):'Asked the sheet owners');h.refresh();});},
};

// ---- Approval column: the one approval record (CEL-05) ----
const me=()=>{const u=currentUser();return u?{name:u.name,email:u.email,isAdmin:!!u.isAdmin}:null;};
export const mayDecideApproval=(s,c)=>canApprove(c,{user:me(),role:role(s)});
// Grid hook: a named approver gets the approval cell even with view or comment access.
export const approverCell=(s,c)=>c.type==='approval'&&!!me()&&approversOf(c).length>0&&mayDecideApproval(s,c);
function decide(el,status){const {s,r}=rowNow(),c=s?.columns.find(x=>x.id===el.dataset.col);if(!c)return;const note=document.getElementById('approval-col-note-'+c.id)?.value.trim()||'';
 if(status==='Changes requested'&&!note){h.toast('Say what needs to change.');document.getElementById('approval-col-note-'+c.id)?.focus();return;}
 return h.mutate(`${status} (${c.name})`,n=>{const rr=n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id);rr.cells[c.id]=note?{status,note}:{status};}).then(ok=>{if(ok!==false)h.toast(status==='Approved'?'Approved':'Changes requested');h.refresh();});}
const statusText=v=>approvalStatus(v)||'Not requested';
export function approvalCards(s,r){
 const cols=s.columns.filter(c=>c.type==='approval');if(!cols.length)return '';
 const editor=!['viewer','commenter'].includes(role(s));
 return cols.map(c=>{const raw=r.cells?.[c.id],status=approvalStatus(raw),list=approversOf(c),decider=mayDecideApproval(s,c);
  const decisions=(r.cellHistory||[]).filter(e=>e.col===c.id).slice().reverse().map(e=>{const v=e.to,st=approvalStatus(v);if(!st)return `<li>Cleared <small>· ${esc(e.by||'')} · ${esc(when(e.at))}</small></li>`;return `<li><b>${esc(st==='Pending'?'Approval asked':st)}</b>${v&&typeof v==='object'&&v.by?` by ${esc(v.by)}`:e.by?` by ${esc(e.by)}`:''}${v?.note?` — “${esc(v.note)}”`:''}<br><small>${esc(when(v?.at||e.at))}</small></li>`;}).join('');
  const byLine=raw&&typeof raw==='object'&&raw.by?`<p class="meta">${esc(status)} by ${esc(raw.by)}${raw.at?' · '+esc(when(raw.at)):''}${raw.note?` — “${esc(raw.note)}”`:''}</p>`:'';
  const pending=status==='Pending',canAsk=editor&&ASK_FROM.includes(status)&&!r.locked;
  const respond=decider&&!r.locked?`<label class="field"><span>Note${pending?' (needed to request changes)':''}</span><textarea id="approval-col-note-${esc(c.id)}" rows="2" placeholder="Add a reason or condition"></textarea></label><div class="action-row">${status!=='Approved'?btn('✓ Approve','collab-approve',`data-col="${esc(c.id)}"`,'primary'):''}${status!=='Changes requested'?btn('Request changes','collab-changes',`data-col="${esc(c.id)}"`,'secondary'):''}</div>`:'';
  const ask=canAsk&&!decider?btn(status?'Ask again for approval':'Ask for approval','collab-ask',`data-col="${esc(c.id)}"`,'secondary'):'';
  const waiting=pending&&!decider?`<p class="hint">Waiting on ${esc(list.join(', ')||'the sheet owners')}.</p>`:'';
  return `<article class="approval-col-card" data-approval-col="${esc(c.id)}"><header><h3>${esc(c.name)}</h3><span class="approval-chip" data-status="${esc(status)}">${esc(statusText(raw))}</span></header>${byLine}<ul class="approvers">${list.length?list.map(n=>`<li><span class="collab-avatar" aria-hidden="true">${esc(initials(n))}</span><span>${esc(n)}</span></li>`).join(''):'<li class="hint">No approvers named; sheet owners decide.</li>'}</ul>${waiting}${respond}${ask?`<div class="action-row">${ask}</div>`:''}${decisions?`<h4 class="hint">Decisions</h4><ol class="decisions">${decisions}</ol>`:''}</article>`;}).join('');
}
// Open decisions waiting on me (tab badge).
export const myPendingApprovals=(s,r)=>s.columns.filter(c=>c.type==='approval'&&approvalStatus(r.cells?.[c.id])==='Pending'&&approversOf(c).length&&mayDecideApproval(s,c)).length;

// ---- History values: no more [object Object] (CEL-05) ----
// Returns HTML for a history value, or null to let app.js show it as before.
export function historyText(c,v,r,side){
 if(v===''||v==null)return null;
 if(c?.type==='approval'&&typeof v==='object'){const st=approvalStatus(v);return esc(side==='to'&&v.by?`${st} by ${v.by}${v.note?` — “${v.note}”`:''}`:st);}
 if(c?.type==='quantity'&&typeof v==='object')return esc(quantityText(c,v));
 if(c?.type==='signature'&&typeof v==='object')return esc(signatureText(v)||'Signed');
 if(c?.type==='image'&&Array.isArray(v)){const by=new Map((r?.attachments||[]).map(a=>[a.id,a.name]));const n=v.map(id=>by.get(id)).filter(Boolean);return esc(n.length?n.join(', '):v.length===1?'1 file':v.length+' files');}
 if(Array.isArray(v))return esc(v.map(x=>x&&typeof x==='object'?x.label||x.name||x.value||'':String(x)).filter(Boolean).join(', '));
 if(typeof v==='object'){const t=v.label||v.name||v.value||v.address||v.url||(v.start||v.end?`${v.start||''} – ${v.end||''}`:'');return t?esc(String(t)):esc('(changed)');}
 return null;
}

// ---- Contact cells and fields: the people picker (CEL-04) ----
export const contactAttrs=s=>s?` data-people-picker="single" data-sheet="${esc(s.id)}"`:'';
export const peopleAttrs=s=>s?` data-people-picker="multi" data-sheet="${esc(s.id)}"`:'';
