// v0.14 notify: the Notification settings dialog (profile menu), a read-only summary for Admin → Users,
// and which People entries belong to accounts (their settings are theirs, so the People dialog shows
// them read-only). Uses /api/auth/notifications; styles live in auth.css (monochrome).
import {NOTIFY_OPTIONS,normalizeNotify,hourLabel} from '../lib/notify-prefs.mjs';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function call(method,url,body){
 const r=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 let x={};try{x=await r.json();}catch{}
 if(!r.ok)throw Object.assign(Error(x.error||(r.status===401?'Your session ended. Sign in again.':`Something went wrong (${r.status}).`)),{status:r.status});
 return x;
}

// Plain-language summary rows: [label, value]. Used by Admin (read-only) and tests.
export function notifySummary(prefs,{defaultHour=7}={}){
 const p=normalizeNotify(prefs),on=v=>v?'Email':'Off';
 return [['All email',p.paused?'Paused':'On'],...NOTIFY_OPTIONS.map(o=>[o.label,on(p[o.key])]),['Daily digest',p.digest?'At '+hourLabel(p.digestHour??defaultHour)+(p.digestHour==null?' (default)':''):'Off']];
}
export function notifySummaryHtml(prefs,{defaultHour=7,stored=true}={}){
 return `<div class="notify-summary"><h3>Notification settings</h3>${stored?'':'<p class="notify-note">Not set on the account yet; showing the People entry’s settings (or the defaults).</p>'}<dl>${notifySummary(prefs,{defaultHour}).map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="notify-note">Only they can change these, from their profile menu.</p></div>`;
}
// Reads the dialog form back into settings.
export function readNotifyForm(form){
 const f=new FormData(form),out={paused:f.get('paused')==='on',digest:f.get('digest')==='on'};
 for(const o of NOTIFY_OPTIONS)out[o.key]=f.get(o.key)==='on';
 const h=f.get('digestHour');out.digestHour=h===''||h===null?null:Number(h);return out;
}
export function notifyFormHtml(prefs,{defaultHour=7,emailEnabled=true,email=''}={}){
 const p=normalizeNotify(prefs),check=(name,label,hint,checked)=>`<label class="notify-check"><input type="checkbox" name="${name}" ${checked?'checked':''}><span><b>${esc(label)}</b><small>${esc(hint)}</small></span></label>`;
 const hours=Array.from({length:24},(_,h)=>`<option value="${h}" ${p.digestHour===h?'selected':''}>${hourLabel(h)}</option>`).join('');
 return `<h2 class="auth-brand" style="font-size:18px">Notification settings</h2>
  <p class="auth-lead">Choose what Sheets emails you${email?` at <b>${esc(email)}</b>`:''}. Your inbox in the app still lists everything.</p>
  ${emailEnabled?'':'<p class="notify-note" role="note">Email isn’t set up on this server yet. Your choices are saved and apply once an admin sets it up.</p>'}
  ${check('paused','Pause all email','Stop every email for now. Your choices below are kept.',p.paused)}
  <fieldset class="notify-group"${p.paused?' disabled':''}><legend>Email me about</legend>${NOTIFY_OPTIONS.map(o=>check(o.key,o.label,o.hint,p[o.key])).join('')}
   ${check('digest','Daily digest','One email a day with your unread items.',p.digest)}
   <label class="auth-field notify-hour">Send the digest at<select name="digestHour"${p.digest?'':' disabled'}><option value="" ${p.digestHour==null?'selected':''}>Default (${hourLabel(defaultHour)})</option>${hours}</select></label>
  </fieldset>`;
}

let open=null;
export async function openNotificationSettings(){
 if(open?.isConnected)return;
 const d=document.createElement('dialog');d.className='auth-dialog notify-dialog';open=d;
 d.innerHTML='<form class="auth-card" method="dialog" novalidate><p class="auth-lead" role="status">Loading your notification settings…</p></form>';
 document.body.appendChild(d);d.addEventListener('close',()=>{d.remove();if(open===d)open=null;});d.addEventListener('keydown',e=>e.stopPropagation());d.showModal();
 const form=d.querySelector('form');
 const fail=msg=>{form.innerHTML=`<h2 class="auth-brand" style="font-size:18px">Notification settings</h2><p class="auth-error" role="alert">${esc(msg)}</p><div class="auth-actions"><button type="button" class="auth-cancel">Close</button></div>`;form.querySelector('.auth-cancel').addEventListener('click',()=>d.close());};
 let info;try{info=await call('GET','/api/auth/notifications');}catch(e){return fail(e.message);}
 if(!d.isConnected)return;
 form.innerHTML=notifyFormHtml(info.prefs,info)+'<p class="auth-error" role="alert"></p><div class="auth-actions"><button type="button" class="auth-cancel">Cancel</button><button type="submit" class="auth-submit">Save</button></div>';
 const error=form.querySelector('.auth-error'),submit=form.querySelector('.auth-submit');
 form.querySelector('.auth-cancel').addEventListener('click',()=>d.close());
 form.addEventListener('change',e=>{if(e.target.name==='paused')form.querySelector('.notify-group').disabled=e.target.checked;if(e.target.name==='digest')form.querySelector('[name=digestHour]').disabled=!e.target.checked;});
 form.addEventListener('submit',async e=>{e.preventDefault();error.textContent='';submit.disabled=true;
  // Disabled fields are left out of FormData: read them while enabled so paused keeps the choices.
  const group=form.querySelector('.notify-group'),hour=form.querySelector('[name=digestHour]'),wasG=group.disabled,wasH=hour.disabled;group.disabled=false;hour.disabled=false;const prefs=readNotifyForm(form);group.disabled=wasG;hour.disabled=wasH;
  try{const x=await call('POST','/api/auth/notifications',{prefs});form.innerHTML=`<h2 class="auth-brand" style="font-size:18px">Settings saved</h2><p class="auth-lead">${x.prefs?.paused?'All email is paused.':'Sheets will email you about the things you chose.'}</p><div class="auth-actions"><button type="button" class="auth-submit">Done</button></div>`;form.querySelector('button').addEventListener('click',()=>d.close());form.querySelector('button').focus();}
  catch(err){error.textContent=err.message;submit.disabled=false;}});
 form.querySelector('input')?.focus();
}

// ---- People entries that belong to accounts (ids). Loaded after sign-in; refreshed when People opens.
let accountIds=new Set(),loaded=false;
export const isAccountPerson=id=>accountIds.has(id);
export const accountPeopleLoaded=()=>loaded;
export async function loadAccountPeople(){try{const x=await call('GET','/api/users');const next=new Set((x.users||[]).map(u=>u.id));const changed=!loaded||next.size!==accountIds.size||[...next].some(i=>!accountIds.has(i));accountIds=next;loaded=true;return changed;}catch{return false;}}
export const accountNotifyNote=()=>'<p class="hint notify-account-note">Has an account: they choose their own emails in Notification settings (profile menu).</p>';
