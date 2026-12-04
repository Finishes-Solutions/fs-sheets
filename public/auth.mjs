// v0.13 auth: first-run setup, sign-in, the profile menu (change password, sign out) and the
// current user for other client modules: currentUser() or window.sheetsUser ({id,email,name,isAdmin}).
import {openNotificationSettings,loadAccountPeople} from './notify-settings.mjs';// v0.14 notify
let me=null,ended=false;
export const currentUser=()=>me;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function loadCss(){if(document.querySelector('link[data-auth-css]'))return;const l=document.createElement('link');l.rel='stylesheet';l.href='/auth.css?v=0.16.1';l.dataset.authCss='';document.head.appendChild(l);}
async function post(url,body){
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
 let x={};try{x=await r.json();}catch{}
 if(!r.ok)throw Object.assign(Error(x.error||`Something went wrong (${r.status}).`),{status:r.status});return x;
}
// After signing in, go back to the page that asked (?return=/path from a protected link), else reload this one.
function continueToApp(){
 const q=new URLSearchParams(location.search),ret=q.get('return');
 if(ret&&/^\/(?!\/)/.test(ret))return location.replace(ret);
 location.reload();
}
const field=(label,name,type,autocomplete,extra='')=>`<label class="auth-field">${esc(label)}<input name="${name}" type="${type}" autocomplete="${autocomplete}" required ${extra}></label>`;

function showAuth(mode,note='',{overlay=null,onDone=continueToApp}={}){
 loadCss();if(!overlay)document.body.classList.add('auth-mode');
 const setup=mode==='setup',host=overlay||document.getElementById('app')||document.body;
 host.innerHTML=`<main class="auth-screen${overlay?' auth-overlay-screen':''}"><form class="auth-card" id="auth-form" novalidate>
  <h1 class="auth-brand">sheets</h1>
  <p class="auth-lead">${setup?'Welcome. Create the first account. It becomes the administrator, who adds everyone else and shares workspaces.':esc(note||'Sign in to continue.')}</p>
  ${setup?field('Your name','name','text','name','maxlength="80" autofocus'):''}
  ${field('Email','email','email','username',setup?'':'autofocus')}
  ${field('Password','password','password',setup?'new-password':'current-password')}
  ${setup?field('Confirm password','confirm','password','new-password'):''}
  <button class="auth-submit" type="submit">${setup?'Create account':'Sign in'}</button>
  <p class="auth-error" role="alert"></p>
  <p class="auth-hint">${setup?'Use at least 8 characters.':'Forgot your password? Ask an admin to reset it.'}</p>
 </form></main>`;
 const form=host.querySelector('#auth-form'),error=form.querySelector('.auth-error'),submit=form.querySelector('.auth-submit');
 form.querySelector('[autofocus]')?.focus();
 form.addEventListener('submit',async e=>{
  e.preventDefault();error.textContent='';const f=Object.fromEntries(new FormData(form));
  if(setup&&!String(f.name||'').trim())return error.textContent='Enter your name.';
  if(!String(f.email||'').trim()||!f.password)return error.textContent='Enter your email and password.';
  if(setup&&f.password!==f.confirm)return error.textContent='The passwords do not match.';
  submit.disabled=true;
  try{await post(setup?'/api/auth/setup':'/api/auth/login',setup?{name:f.name,email:f.email,password:f.password}:{email:f.email,password:f.password});await onDone();}
  catch(err){error.textContent=err.message;submit.disabled=false;form.querySelector('[name="password"]').select();}
 });
}

// Resolves with the signed-in user. Otherwise shows setup (no accounts yet) or sign-in and never
// resolves: the page reloads once the person is signed in. Resolves null if the server can't be reached.
export async function ensureSignedIn(){
 let info;try{const r=await fetch('/api/auth/me',{cache:'no-store'});if(!r.ok&&r.status!==401)return null;info=await r.json();}catch{return null;}
 if(info?.user){me=info.user;window.sheetsUser=me;loadAccountPeople();/* v0.14 notify */return me;}
 showAuth(info?.needsSetup?'setup':'login');
 return new Promise(()=>{});
}
// Call when an API answers 401 while signed in (session expired, signed out elsewhere, deactivated).
// ADMIN-01: sign in again over the app (not instead of it), so unsaved edits survive. onResume runs after signing back in as
// the same person (it replays the held edits); someone else signing in reloads the page.
export function sessionEnded(onResume=null,unsaved=0){if(!me||ended)return;ended=true;closeMenu();document.querySelectorAll('dialog[open]').forEach(d=>d.close());
 const overlay=document.createElement('div');overlay.className='auth-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');document.body.appendChild(overlay);
 const was=me;showAuth('login','Your session ended'+(unsaved?`, so ${unsaved===1?'1 change wasn’t':unsaved+' changes weren’t'} saved yet. Sign in again and they will be saved.`:'. Sign in again to continue.'),{overlay,onDone:async()=>{let info=null;try{info=await (await fetch('/api/auth/me',{cache:'no-store'})).json();}catch{}if(!info?.user||info.user.id!==was.id)return continueToApp();me=info.user;window.sheetsUser=me;ended=false;overlay.remove();await onResume?.();}});}

let menu=null;
function closeMenu(){menu?.remove();menu=null;document.removeEventListener('mousedown',outside,true);document.removeEventListener('keydown',onKey,true);}
const outside=e=>{if(menu&&!menu.contains(e.target))closeMenu();};
const onKey=e=>{if(e.key==='Escape')closeMenu();};
// extra: [{label, run}] app entries shown above the account items (review 4 nav: Activity, Trash, Admin, Test lab).
export function openProfileMenu(anchor,extra=[]){
 if(!me)return;if(menu)return closeMenu();loadCss();
 menu=document.createElement('div');menu.className='auth-menu';menu.setAttribute('role','menu');
 menu.innerHTML=`<div class="auth-menu-who"><b>${esc(me.name)}</b><small>${esc(me.email)}${me.isAdmin?' · Admin':''}</small></div>${extra.map((x,i)=>`<button type="button" role="menuitem" data-auth-extra="${i}">${esc(x.label)}</button>`).join('')}${extra.length?'<hr class="auth-menu-sep">':''}<button type="button" role="menuitem" data-auth="notifications">Notification settings</button><button type="button" role="menuitem" data-auth="password">Change password</button><button type="button" role="menuitem" data-auth="signout">Sign out</button>`;
 document.body.appendChild(menu);
 const r=anchor?.getBoundingClientRect?.()||{left:16,top:innerHeight-16,bottom:innerHeight-16};
 const place=()=>{if(!menu)return;const w=menu.offsetWidth,h=menu.offsetHeight;menu.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';let top=r.top-h-6;if(top<8)top=r.bottom+6;menu.style.top=Math.max(8,Math.min(top,innerHeight-h-8))+'px';};place();requestAnimationFrame(place);setTimeout(place,120);/* NAV-06: always inside the window, measured again once its styles apply */
 menu.addEventListener('click',e=>{const x=e.target.closest('[data-auth-extra]');if(x){closeMenu();extra[Number(x.dataset.authExtra)]?.run?.();return;}const a=e.target.closest('[data-auth]')?.dataset.auth;if(!a)return;closeMenu();if(a==='notifications')openNotificationSettings();if(a==='password')changePassword();if(a==='signout')signOut();});
 setTimeout(()=>{document.addEventListener('mousedown',outside,true);document.addEventListener('keydown',onKey,true);},0);
 menu.querySelector('button')?.focus({preventScroll:true});/* NAV-06: opening the menu never scrolls the page */
}
export async function signOut(){try{await post('/api/auth/logout',{});}catch{}me=null;window.sheetsUser=null;location.reload();}
export function changePassword(){
 loadCss();const d=document.createElement('dialog');d.className='auth-dialog';
 d.innerHTML=`<form class="auth-card" method="dialog" novalidate><h2 class="auth-brand" style="font-size:18px">Change password</h2><p class="auth-lead">Other devices signed in to your account will need to sign in again.</p>
  ${field('Current password','current','password','current-password','autofocus')}${field('New password','next','password','new-password','minlength="8"')}${field('Confirm new password','confirm','password','new-password')}
  <p class="auth-error" role="alert"></p><div class="auth-actions"><button type="button" class="auth-cancel">Cancel</button><button type="submit" class="auth-submit">Change password</button></div></form>`;
 document.body.appendChild(d);const form=d.querySelector('form'),error=d.querySelector('.auth-error'),submit=d.querySelector('.auth-submit');
 d.addEventListener('close',()=>d.remove());d.querySelector('.auth-cancel').addEventListener('click',()=>d.close());
 form.addEventListener('submit',async e=>{e.preventDefault();error.textContent='';const f=Object.fromEntries(new FormData(form));
  if(String(f.next||'').length<8)return error.textContent='Use a new password of at least 8 characters.';
  if(f.next!==f.confirm)return error.textContent='The new passwords do not match.';
  submit.disabled=true;try{await post('/api/auth/password',{current:f.current,next:f.next});form.innerHTML='<h2 class="auth-brand" style="font-size:18px">Password changed</h2><p class="auth-lead">Use your new password next time you sign in.</p><div class="auth-actions"><button type="button" class="auth-submit">Done</button></div>';form.querySelector('button').addEventListener('click',()=>d.close());}
  catch(err){error.textContent=err.message;submit.disabled=false;}});
 d.showModal();
}
