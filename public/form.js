// Standalone form page (served at /f/<id>): conditional questions, files, submission.
// v0.16 P: files upload to storage while the form is filled in (resumable /api/forms/:id/uploads, progress,
// thumbnails, remove, retry, camera, drag and drop, photos shrunk in the browser when the form says so);
// update forms pick a row first (search) and prefill its answers, then send only what changed;
// errors show next to their question; signed-in people's name is filled in and locked.
(()=>{
 const cfg=JSON.parse(document.getElementById('form-config').textContent),form=document.getElementById('public-form'),err=document.getElementById('form-error');
 if(!form)return;
 const api=`/api/forms/${encodeURIComponent(cfg.id)}`,update=cfg.mode==='update';
 const clientId=(()=>{try{let v=sessionStorage.getItem('sheets-form-client');if(!v){v=crypto.randomUUID?crypto.randomUUID():String(Math.random()).slice(2)+Date.now();sessionStorage.setItem('sheets-form-client',v);}return v;}catch{return 'form-'+Math.random().toString(36).slice(2)+Date.now();}})();
 const headers=(extra={})=>({'X-Sheets-Client':clientId,...extra});
 const $=id=>document.getElementById(id),box=id=>form.querySelector(`[data-q="${CSS.escape(id)}"]`);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const size=b=>b<1024?b+' B':b<1048576?Math.max(1,Math.round(b/1024))+' KB':b<1073741824?(b/1048576).toFixed(1)+' MB':(b/1073741824).toFixed(2)+' GB';

 // ---- answers ----
 const read=id=>{const b=box(id);if(!b)return '';const multi=b.querySelector('[data-multi]');if(multi)return [...multi.querySelectorAll('input:checked')].map(i=>i.value);const choice=b.querySelector('[data-choice]');if(choice)return choice.querySelector('input:checked')?.value||'';const el=b.querySelector('input,select,textarea');if(!el)return '';return el.type==='checkbox'?el.checked:el.value.trim();};
 const write=(id,v)=>{const b=box(id);if(!b)return;const multi=b.querySelector('[data-multi]');if(multi){const set=new Set((Array.isArray(v)?v:[]).map(String));multi.querySelectorAll('input').forEach(i=>i.checked=set.has(i.value));return;}const choice=b.querySelector('[data-choice]');if(choice){choice.querySelectorAll('input').forEach(i=>i.checked=i.value===String(v??''));return;}const el=b.querySelector('input,select,textarea');if(!el)return;if(el.type==='checkbox')el.checked=v===true;else{if(el.tagName==='SELECT'&&v&&![...el.options].some(o=>o.value===String(v)))el.add(new Option(String(v),String(v)));el.value=v??'';}};
 const answers=()=>Object.fromEntries(cfg.fields.map(f=>[f.id,read(f.id)]));
 const met=(c,a)=>{if(!c?.columnId)return true;const v=a[c.columnId],t=(Array.isArray(v)?v.join(', '):String(v??'')).trim().toLowerCase(),want=String(c.value??'').trim().toLowerCase();if(c.op==='filled')return t!==''&&t!=='false';if(c.op==='empty')return t===''||t==='false';const truthy=/^(yes|y|true|checked|1|on|x)$/.test(want),falsy=/^(no|n|false|unchecked|0|off)$/.test(want);const hit=typeof v==='boolean'&&(truthy||falsy)?v===truthy:Array.isArray(v)?v.map(x=>String(x).toLowerCase()).includes(want):t===want;return c.op==='not'?!hit:hit;};
 const refresh=()=>{const a=answers(),shown=new Set();for(const f of cfg.fields){const c=f.condition;const ok=(!c?.columnId||!cfg.fields.some(x=>x.id===c.columnId)||shown.has(c.columnId))&&met(c,a);const b=box(f.id);if(b)b.hidden=!ok;if(ok)shown.add(f.id);}};
 form.addEventListener('input',e=>{refresh();clearError(e.target.closest('.q')?.dataset.q);});form.addEventListener('change',e=>{refresh();clearError(e.target.closest('.q')?.dataset.q);});refresh();

 // ---- errors next to the question ----
 const show=m=>{err.textContent=m;err.hidden=!m;if(m)err.scrollIntoView({block:'center',behavior:'smooth'});};
 function fieldError(id,msg){const b=id==='__row'?$('row-step'):box(id),p=$('err-'+id);if(!b||!p)return false;b.classList.add('invalid');p.textContent=msg;p.hidden=false;b.querySelectorAll('input,select,textarea').forEach(el=>el.setAttribute('aria-invalid','true'));return true;}
 function clearError(id){if(!id)return;const b=box(id),p=$('err-'+id);b?.classList.remove('invalid');if(p){p.hidden=true;p.textContent='';}b?.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));}
 const clearErrors=()=>{form.querySelectorAll('.invalid').forEach(b=>b.classList.remove('invalid'));form.querySelectorAll('.field-error').forEach(p=>{p.hidden=true;p.textContent='';});form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));show('');};
 const focusFirstError=()=>{const b=form.querySelector('.invalid');if(!b)return;b.scrollIntoView({block:'center',behavior:'smooth'});setTimeout(()=>b.querySelector('input:not([type=file]),select,textarea,button')?.focus({preventScroll:true}),250);};

 // ---- files ----
 const fc=cfg.files,list=$('uploads');let items=[],seq=0;
 const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
 async function call(method,url,body){const r=await fetch(url,{method,headers:headers(body!==undefined?{'Content-Type':'application/json'}:{}),body:body!==undefined?JSON.stringify(body):undefined});const x=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(x.error||`Upload failed (${r.status})`),{status:r.status,data:x});return x;}
 const ext=n=>{const i=String(n).lastIndexOf('.');return i>0?String(n).slice(i+1).toUpperCase().slice(0,4):'FILE';};
 function paint(){if(!list)return;
  list.innerHTML=items.map(it=>`<li class="upload ${it.status}" data-key="${it.key}"><span class="thumb">${it.preview?`<img src="${esc(it.preview)}" alt="">`:`<span class="badge">${esc(ext(it.name))}</span>`}</span><span class="upload-body"><span class="upload-name">${esc(it.name)}</span><span class="upload-meta">${it.status==='error'?esc(it.error):it.status==='done'?size(it.size)+' · Uploaded':it.status==='preparing'?'Preparing…':`${Math.floor(it.progress*100)}% of ${size(it.size)}${it.note?' · '+esc(it.note):''}`}</span>${it.status==='uploading'||it.status==='preparing'?`<span class="bar" role="progressbar" aria-label="${esc(it.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(it.progress*100)}"><span data-w="${(it.progress*100).toFixed(1)}"></span></span>`:''}</span>${it.status==='error'&&it.file?`<button type="button" class="retry" data-retry="${it.key}">Retry</button>`:''}<button type="button" class="remove" data-remove="${it.key}" aria-label="Remove ${esc(it.name)}">×</button></li>`).join('');
  list.querySelectorAll('[data-w]').forEach(el=>{el.style.width=el.dataset.w+'%';});// CSSOM, not a style attribute (the page's CSP has no 'unsafe-inline')
  const active=items.filter(i=>i.status!=='error').length,full=fc&&active>=fc.maxFiles;['take-photo','choose-files'].forEach(id=>{const b=$(id);if(b)b.disabled=full;});
  const hint=document.querySelector('#drop .drop-hint');if(hint)hint.textContent=full?`That’s the most this form takes (${fc.maxFiles}).`:'or drag files here';
 }
 let painting=false;const repaint=()=>{if(painting)return;painting=true;requestAnimationFrame(()=>{painting=false;paint();});};
 const canvasBlob=(c,type,q)=>new Promise(ok=>c.toBlob(ok,type,q));
 async function bitmap(file){try{return await createImageBitmap(file,{imageOrientation:'from-image'});}catch{return null;}}
 // Photos larger than the form's limit are resized here (JPEG; PNG stays PNG when it has transparency). GIFs and anything unreadable go as they are.
 async function shrink(file){
  if(!fc.shrinkPhotos||!/^image\/(jpeg|png|webp)$/i.test(file.type))return file;
  const bmp=await bitmap(file);if(!bmp)return file;
  try{const k=Math.min(1,fc.photoMaxPx/Math.max(bmp.width,bmp.height));if(k>=1)return file;
   const w=Math.round(bmp.width*k),h=Math.round(bmp.height*k),c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.drawImage(bmp,0,0,w,h);
   const base=file.name.replace(/\.[^.]+$/,'')||'photo';
   if(/png|webp/i.test(file.type)){let alpha=false;try{const d=g.getImageData(0,0,w,h).data;for(let i=3;i<d.length;i+=4)if(d[i]<255){alpha=true;break;}}catch{}if(alpha){const b=await canvasBlob(c,'image/png');return b&&b.size<file.size?new File([b],base+'.png',{type:'image/png'}):file;}}
   g.globalCompositeOperation='destination-over';g.fillStyle='#fff';g.fillRect(0,0,w,h);
   const b=await canvasBlob(c,'image/jpeg',0.86);return b&&b.size<file.size?new File([b],base+'.jpg',{type:'image/jpeg',lastModified:file.lastModified}):file;
  }finally{bmp.close?.();}
 }
 async function thumbBlob(file){if(!/^image\//i.test(file.type)||/gif|svg/i.test(file.type))return null;const bmp=await bitmap(file);if(!bmp)return null;try{const k=Math.min(1,480/Math.max(bmp.width,bmp.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(bmp.width*k));c.height=Math.max(1,Math.round(bmp.height*k));const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(bmp,0,0,c.width,c.height);return await canvasBlob(c,'image/jpeg',0.82);}finally{bmp.close?.();}}
 function putChunk(it,offset,blob){return new Promise((ok,bad)=>{const x=new XMLHttpRequest();it.xhr=x;x.open('PUT',`${api}/uploads/${it.uploadId}?offset=${offset}`);x.setRequestHeader('Content-Type','application/octet-stream');x.setRequestHeader('X-Sheets-Client',clientId);
  x.upload.onprogress=e=>{it.progress=Math.min(0.99,(offset+e.loaded)/Math.max(1,it.size));repaint();};x.onload=()=>{let b={};try{b=JSON.parse(x.responseText||'{}');}catch{}ok({status:x.status,body:b});};x.onerror=()=>bad(Object.assign(Error('The connection dropped.'),{network:true}));x.onabort=()=>bad(Object.assign(Error('Cancelled'),{cancelled:true}));x.send(blob);});}
 async function upload(it){
  it.status='preparing';it.error='';it.progress=0;repaint();
  try{
   const file=it.file=await shrink(it.original);it.size=file.size;it.name=file.name;
   if(file.size>fc.maxBytes)throw Error(`${size(file.size)} is over this form’s ${size(fc.maxBytes)} limit.`);
   it.status='uploading';repaint();
   const start=await call('POST',`${api}/uploads`,{name:file.name,size:file.size});it.uploadId=start.id;
   const chunk=start.chunkBytes||8*1048576;let offset=0,failures=0;
   while(offset<file.size){if(it.cancelled)throw Object.assign(Error('Cancelled'),{cancelled:true});
    try{const r=await putChunk(it,offset,file.slice(offset,Math.min(file.size,offset+chunk)));
     if(r.status===200){offset=r.body.offset;failures=0;it.note='';}
     else if(r.status===409&&Number.isFinite(r.body.offset))offset=r.body.offset;
     else if(r.status>=500||(r.status===400&&Number.isFinite(r.body.offset)))throw Object.assign(Error(r.body.error||'Server error'),{network:true});
     else throw Error(r.body.error||`Upload failed (${r.status})`);
    }catch(e){if(!e.network||it.cancelled)throw e;if(++failures>6)throw Error('The connection keeps dropping. Tap Retry.');it.note=`Connection lost, retrying (${failures})…`;repaint();await wait(Math.min(15000,700*2**failures));try{offset=(await call('GET',`${api}/uploads/${it.uploadId}`)).offset;}catch(e2){if(e2.status===404||e2.status===410)throw Error('The upload expired. Tap Retry.');}}
    it.progress=offset/Math.max(1,file.size);repaint();}
   it.note='Finishing…';repaint();
   const rec=await call('POST',`${api}/uploads/${it.uploadId}/complete`,{});it.fileId=rec.id;it.uploadId=null;it.status='done';it.progress=1;it.note='';repaint();
   thumbBlob(file).then(t=>t&&fetch(`${api}/uploads/${rec.id}/thumb`,{method:'PUT',headers:headers({'Content-Type':'image/jpeg'}),body:t})).catch(()=>{});
  }catch(e){
   if(it.uploadId){fetch(`${api}/uploads/${it.uploadId}`,{method:'DELETE',headers:headers()}).catch(()=>{});it.uploadId=null;}
   if(e.cancelled)return;it.status='error';it.error=e.message||'Upload failed.';repaint();
  }
 }
 function addFiles(fileList){
  if(!fc)return;clearError('__files');
  const room=fc.maxFiles-items.filter(i=>i.status!=='error').length,picked=[...fileList];
  if(picked.length>room)fieldError('__files',room>0?`Only ${room} more file${room===1?'':'s'} can be added (this form takes ${fc.maxFiles}).`:`This form takes up to ${fc.maxFiles} files.`);
  for(const f of picked.slice(0,Math.max(0,room))){
   const it={key:String(++seq),original:f,file:f,name:f.name,size:f.size,status:'preparing',progress:0,preview:/^image\//i.test(f.type)&&!/heic|heif/i.test(f.type)?URL.createObjectURL(f):'',note:''};
   if(!fc.shrinkPhotos&&f.size>fc.maxBytes||(!/^image\//i.test(f.type)&&f.size>fc.maxBytes)){it.status='error';it.error=`${size(f.size)} is over this form’s ${size(fc.maxBytes)} limit.`;it.file=null;items.push(it);continue;}
   items.push(it);it.job=upload(it);}
  repaint();
 }
 function removeItem(key){const it=items.find(i=>i.key===key);if(!it)return;it.cancelled=true;it.xhr?.abort();
  if(it.fileId)fetch(`${api}/uploads/${it.fileId}`,{method:'DELETE',headers:headers()}).catch(()=>{});
  if(it.preview)URL.revokeObjectURL(it.preview);items=items.filter(i=>i!==it);clearError('__files');repaint();}
 if(fc){
  const camera=$('camera-input'),picker=$('file-input'),drop=$('drop'),q=box('__files');
  $('take-photo')?.addEventListener('click',()=>camera.click());$('choose-files')?.addEventListener('click',()=>picker.click());
  for(const inp of [camera,picker])inp?.addEventListener('change',()=>{addFiles(inp.files);inp.value='';});
  list?.addEventListener('click',e=>{const r=e.target.closest('[data-remove]');if(r)return removeItem(r.dataset.remove);const t=e.target.closest('[data-retry]');if(t){const it=items.find(i=>i.key===t.dataset.retry);if(it){it.job=upload(it);}}});
  let depth=0;
  q?.addEventListener('dragenter',e=>{if(![...(e.dataTransfer?.types||[])].includes('Files'))return;e.preventDefault();depth++;drop.classList.add('over');});
  q?.addEventListener('dragover',e=>{if([...(e.dataTransfer?.types||[])].includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
  q?.addEventListener('dragleave',()=>{if(--depth<=0){depth=0;drop.classList.remove('over');}});
  q?.addEventListener('drop',e=>{e.preventDefault();depth=0;drop.classList.remove('over');addFiles(e.dataTransfer?.files||[]);});
  // Files dropped anywhere else on the page shouldn't navigate away from the form.
  window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>{if(!e.target.closest?.('[data-q="__files"]'))e.preventDefault();});
  window.addEventListener('beforeunload',e=>{if(items.some(i=>i.status==='uploading'||i.status==='preparing')){e.preventDefault();e.returnValue='';}});
 }

 // ---- update forms: pick the row first ----
 let chosen=null,initial={};
 const results=$('row-results'),search=$('row-search');
 async function findRows(){if(!results)return;const q=search.value.trim();results.setAttribute('aria-busy','true');
  try{const r=await fetch(`${api}/rows?q=${encodeURIComponent(q)}`,{headers:headers()});const x=await r.json().catch(()=>({}));if(!r.ok)throw Error(x.error||'Could not load the rows.');if(q!==search.value.trim())return;
   results.innerHTML=x.rows.length?x.rows.map(row=>`<li><button type="button" class="row-option" data-row="${esc(row.id)}" role="option"><b>${esc(row.title)}</b>${row.lookups.filter(l=>l.text).length?`<span>${row.lookups.filter(l=>l.text).map(l=>`${esc(l.name)}: ${esc(l.text)}`).join(' · ')}</span>`:''}</button></li>`).join('')+(x.more?`<li class="row-more">Showing ${x.rows.length} of ${x.total}. Keep typing to narrow it down.</li>`:''):`<li class="row-more">${q?'No rows match “'+esc(q)+'”.':'There are no rows to update.'}</li>`;
  }catch(e){results.innerHTML=`<li class="row-more">${esc(e.message)}</li>`;}finally{results.removeAttribute('aria-busy');}}
 let timer=null;search?.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(findRows,180);});
 search?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();results.querySelector('.row-option')?.click();}if(e.key==='ArrowDown'){e.preventDefault();results.querySelector('.row-option')?.focus();}});
 results?.addEventListener('keydown',e=>{const all=[...results.querySelectorAll('.row-option')],i=all.indexOf(document.activeElement);if(e.key==='ArrowDown'&&i>=0){e.preventDefault();all[Math.min(all.length-1,i+1)].focus();}if(e.key==='ArrowUp'&&i>=0){e.preventDefault();(i?all[i-1]:search).focus();}});
 results?.addEventListener('click',async e=>{const b=e.target.closest('[data-row]');if(!b)return;b.disabled=true;
  try{const r=await fetch(`${api}/rows/${encodeURIComponent(b.dataset.row)}`,{headers:headers()});const x=await r.json().catch(()=>({}));if(!r.ok)throw Error(x.error||'Could not open that row.');choose(x);}
  catch(e2){fieldError('__row',e2.message);}finally{b.disabled=false;}});
 function choose(row){chosen=row;clearErrors();
  for(const f of cfg.fields){if(f.append){write(f.id,'');const b=box(f.id),log=b?.querySelector('[data-log]');if(log){log.hidden=!row.log;log.querySelector('pre').textContent=row.log||'';}continue;}write(f.id,row.values[f.id]);}
  refresh();initial=Object.fromEntries(cfg.fields.map(f=>[f.id,JSON.stringify(read(f.id))]));
  $('row-title').textContent=row.title;$('row-sub').textContent=row.lookups.filter(l=>l.text).map(l=>`${l.name}: ${l.text}`).join(' · ');
  $('row-step').hidden=true;$('row-chosen').hidden=false;$('questions').hidden=false;$('submit-bar').hidden=false;window.scrollTo({top:0,behavior:'smooth'});
 }
 function unchoose(){chosen=null;initial={};form.reset();if(cfg.user)$('q-__name')&&($('q-__name').value=cfg.user.name);clearErrors();refresh();$('row-step').hidden=false;$('row-chosen').hidden=true;$('questions').hidden=true;$('submit-bar').hidden=true;search.focus();}
 $('row-change')?.addEventListener('click',()=>{if(items.some(i=>i.status==='uploading'))return show('Wait for the uploads to finish, or remove them, before choosing another row.');unchoose();});
 if(update)findRows();

 // ---- send ----
 // review 4 FRM-05: Contact questions suggest people on the project (name and role) as you type; an email stays allowed.
 let contactPeople=[];if(form.querySelector('input[data-person]'))import('/people-picker.mjs').then(m=>{const src=()=>m.loadPeople({formId:cfg.id});src().then(l=>{contactPeople=l;});for(const i of form.querySelectorAll('input[data-person]'))m.attachPicker(i,{mode:'single',source:src});}).catch(()=>{});
 const btn=form.querySelector('button[type=submit]'),label=btn?.textContent||'Submit';
 form.addEventListener('submit',async e=>{e.preventDefault();clearErrors();
  if(update&&!chosen){fieldError('__row','Choose the row to update first.');return focusFirstError();}
  let bad=0;for(const b of form.querySelectorAll('#questions .q:not([hidden])')){const id=b.dataset.q,f=cfg.fields.find(x=>x.id===id);if(!f?.required)continue;const v=read(id),empty=v===''||v===false||(Array.isArray(v)&&!v.length);if(!empty)continue;fieldError(id,'This question needs an answer.');bad++;}
  for(const i of form.querySelectorAll('#questions .q:not([hidden]) input[data-person]')){const v=i.value.trim();if(!v||/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v))continue;const hit=contactPeople.find(p=>p.name.toLowerCase()===v.toLowerCase());if(hit){i.value=hit.name;continue;}fieldError(i.closest('.q').dataset.q,contactPeople.length?'Choose a person from the list, or enter an email address.':'Enter an email address like name@example.com.');bad++;}// review 4 FRM-05
  const contact=[...form.querySelectorAll('#questions .q:not([hidden]) input[type=email]')].filter(i=>i.value.trim()&&!/^[^@\s]+@[^@\s]+$/.test(i.value.trim()));for(const i of contact){fieldError(i.closest('.q').dataset.q,'Enter an email address like name@example.com.');bad++;}
  if(fc){const failed=items.filter(i=>i.status==='error');if(failed.length){fieldError('__files',`Remove or retry ${failed.length===1?'the file that failed':'the files that failed'}.`);bad++;}
   else if(fc.required&&!items.length){fieldError('__files','Add at least one file.');bad++;}}
  if(bad)return focusFirstError();
  btn.disabled=true;
  try{
   const busy=items.filter(i=>i.status==='uploading'||i.status==='preparing');
   if(busy.length){btn.textContent=`Finishing ${busy.length} upload${busy.length===1?'':'s'}…`;await Promise.all(busy.map(i=>i.job));if(items.some(i=>i.status==='error')){fieldError('__files','Some files didn’t upload. Remove or retry them.');focusFirstError();return;}}
   btn.textContent='Sending…';
   const all=answers(),payload={answers:update?Object.fromEntries(Object.entries(all).filter(([id,v])=>{const f=cfg.fields.find(x=>x.id===id);if(box(id)?.hidden)return false;return f?.append?v!=='':JSON.stringify(v)!==initial[id];})):all,submitter:read('__name'),fileIds:items.filter(i=>i.status==='done').map(i=>i.fileId),...(update?{rowId:chosen.id}:{})};
   const r=await fetch(`${api}/submit`,{method:'POST',headers:headers({'Content-Type':'application/json'}),body:JSON.stringify(payload)});const x=await r.json().catch(()=>({}));
   if(!r.ok){let placed=0;for(const [id,msg] of Object.entries(x.fieldErrors||{}))if(fieldError(id,msg))placed++;if(placed){focusFirstError();const rest=(x.problems||[]).filter(p=>!Object.values(x.fieldErrors||{}).includes(p));if(rest.length)show(rest.join(' '));return;}throw Error(x.error||'Could not send the form ('+r.status+').');}
   for(const it of items)if(it.preview)URL.revokeObjectURL(it.preview);items=[];paint();
   form.hidden=true;$('form-done').hidden=false;window.scrollTo(0,0);$('again')?.focus();if(window.parent!==window)try{parent.postMessage({type:'sheets-form-done',rowId:x.rowId},location.origin);}catch{}/* FRM-07: tell the app's “Fill in here” dialog */
  }catch(e2){show(e2.message);}finally{btn.disabled=false;btn.textContent=label;}
 });
 $('again')?.addEventListener('click',()=>{form.reset();if(cfg.user&&$('q-__name'))$('q-__name').value=cfg.user.name;items=[];paint();clearErrors();refresh();form.hidden=false;$('form-done').hidden=true;if(update){unchoose();findRows();}window.scrollTo(0,0);});
})();
// v0.16 Q: on a phone, each section of a create form is its own page (Back / Next, step n of N). Self-contained:
// it only reads the page's markup (#questions, .form-section, .q, #submit-bar) and #form-config, and uses
// Part P's error look (.invalid + #err-<id>) when Next finds an unanswered required question.
(()=>{
 const form=document.getElementById('public-form'),qs=document.getElementById('questions');
 if(!form||!qs||form.classList.contains('update-form'))return;
 const parts=[...qs.children].filter(el=>el.matches('.q,.form-section'));if(!parts.some(el=>el.matches('.form-section')))return;
 let cfg={fields:[]};try{cfg=JSON.parse(document.getElementById('form-config').textContent);}catch{}
 const req=new Set((cfg.fields||[]).filter(f=>f.required).map(f=>f.id)),bar=document.getElementById('submit-bar'),files=qs.querySelector('.q[data-q="__files"]'),mq=matchMedia('(max-width: 640px)');
 const value=b=>{const ch=b.querySelectorAll('input[type=checkbox],input[type=radio]');if(ch.length&&!b.querySelector('input[type=text],input[type=email],input[type=date],select,textarea'))return [...ch].some(x=>x.checked);const el=b.querySelector('input:not([type=file]),select,textarea');return !!el&&!!el.value.trim();};
 const nav=document.createElement('div');nav.className='form-pager';nav.hidden=true;nav.innerHTML='<button type="button" class="pager-back">Back</button><span class="pager-step" aria-live="polite"></span><button type="button" class="pager-next">Next</button>';
 (bar||form.querySelector('button[type=submit]')).before(nav);
 const back=nav.querySelector('.pager-back'),next=nav.querySelector('.pager-next'),step=nav.querySelector('.pager-step');
 let pages=[],at=0;
 const visible=p=>p.some(el=>el.matches('.q')&&!el.hidden);
 const pageOf=el=>Math.max(0,pages.findIndex(p=>p.includes(el)));
 function show(i){if(!pages.length)return;at=Math.max(0,Math.min(i,pages.length-1));pages.forEach((p,k)=>p.forEach(el=>el.classList.toggle('page-off',k!==at)));
  const live=pages.map((p,k)=>k).filter(k=>visible(pages[k])),last=at>=Math.max(...live,0);
  step.textContent=`Step ${Math.max(1,live.indexOf(at)+1)} of ${Math.max(1,live.length)}`;back.hidden=at<=(live[0]??0);next.hidden=last;bar?.classList.toggle('page-off',!last);files?.classList.toggle('page-off',!last);}
 function layout(){parts.forEach(el=>el.classList.remove('page-off'));bar?.classList.remove('page-off');files?.classList.remove('page-off');pages=[];nav.hidden=true;
  if(!mq.matches)return;const list=[[]];for(const el of parts){if(el===files)continue;if(el.matches('.form-section')&&list.at(-1).some(x=>x.matches('.q')))list.push([]);list.at(-1).push(el);}
  const ps=list.filter(p=>p.some(x=>x.matches('.q')));if(ps.length<2)return;pages=ps;nav.hidden=false;show(0);}
 const move=d=>{let i=at+d;while(i>=0&&i<pages.length&&!visible(pages[i]))i+=d;if(i<0||i>=pages.length)return;show(i);form.scrollIntoView({block:'start'});pages[at].find(el=>el.matches('.q')&&!el.hidden)?.querySelector('input:not([type=file]),select,textarea')?.focus({preventScroll:true});};
 next.addEventListener('click',()=>{const miss=pages[at].filter(b=>b.matches('.q')&&!b.hidden&&req.has(b.dataset.q)&&!value(b));
  for(const b of miss){b.classList.add('invalid');const p=document.getElementById('err-'+b.dataset.q);if(p){p.textContent='Please answer this question.';p.hidden=false;}b.querySelectorAll('input,select,textarea').forEach(el=>el.setAttribute('aria-invalid','true'));}
  if(miss.length){miss[0].querySelector('input:not([type=file]),select,textarea')?.focus();return;}move(1);});
 back.addEventListener('click',()=>move(-1));
 // An error found on submit (or any focus) inside another page brings that page up.
 form.addEventListener('focusin',e=>{if(pages.length&&e.target.closest?.('.page-off')){const b=e.target.closest('.q,.form-section');if(b)show(pageOf(b));}});
 new MutationObserver(()=>{if(!pages.length)return;const bad=qs.querySelector('.q.invalid.page-off');if(bad)show(pageOf(bad));}).observe(qs,{subtree:true,attributes:true,attributeFilter:['class']});
 form.addEventListener('change',()=>{if(pages.length)show(at);});
 mq.addEventListener?.('change',layout);layout();
 document.getElementById('again')?.addEventListener('click',()=>setTimeout(layout,0));
})();
