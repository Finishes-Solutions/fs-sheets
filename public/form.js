// Standalone form page (served at /f/<id>): conditional questions, files, submission.
(()=>{
 const cfg=JSON.parse(document.getElementById('form-config').textContent),form=document.getElementById('public-form'),err=document.getElementById('form-error');
 let files=[];
 const read=id=>{const box=form.querySelector(`[data-q="${CSS.escape(id)}"]`);if(!box)return '';const multi=box.querySelector('[data-multi]');if(multi)return [...multi.querySelectorAll('input:checked')].map(i=>i.value);const el=box.querySelector('input,select,textarea');if(!el)return '';return el.type==='checkbox'?el.checked:el.value.trim();};
 const answers=()=>Object.fromEntries(cfg.fields.map(f=>[f.id,read(f.id)]));
 const met=(c,a)=>{if(!c?.columnId)return true;const v=a[c.columnId],t=(Array.isArray(v)?v.join(', '):String(v??'')).trim().toLowerCase(),want=String(c.value??'').trim().toLowerCase();if(c.op==='filled')return t!==''&&t!=='false';if(c.op==='empty')return t===''||t==='false';const truthy=/^(yes|true|checked|1|on)$/.test(want),falsy=/^(no|false|unchecked|0|off)$/.test(want);const hit=typeof v==='boolean'&&(truthy||falsy)?v===truthy:Array.isArray(v)?v.map(x=>String(x).toLowerCase()).includes(want):t===want;return c.op==='not'?!hit:hit;};
 const refresh=()=>{const a=answers(),shown=new Set();for(const f of cfg.fields){const c=f.condition;const ok=(!c?.columnId||!cfg.fields.some(x=>x.id===c.columnId)||shown.has(c.columnId))&&met(c,a);const box=form.querySelector(`[data-q="${CSS.escape(f.id)}"]`);if(box){box.hidden=!ok;box.querySelectorAll('input,select,textarea').forEach(el=>{if(f.required&&el.type!=='checkbox'&&!box.querySelector('[data-multi]'))el.required=ok;});}if(ok)shown.add(f.id);}};
 form.addEventListener('input',refresh);form.addEventListener('change',refresh);refresh();
 const list=document.getElementById('file-list'),picker=document.getElementById('q-__files');
 const paint=()=>{if(!list)return;list.innerHTML='';files.forEach((f,i)=>{const li=document.createElement('li');li.textContent=f.name+' · '+Math.max(1,Math.round(f.size/1024))+' KB ';const b=document.createElement('button');b.type='button';b.textContent='Remove';b.onclick=()=>{files.splice(i,1);paint();};li.append(b);list.append(li);});};
 // Resize big photos to 2000px. PNG (and transparent WebP) stays PNG when it fits, otherwise JPEG on white; GIFs are not touched.
 const LIMIT=2*1024*1024,blob=(c,type,q)=>new Promise(ok=>c.toBlob(ok,type,q));
 const hasAlpha=c=>{try{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(let i=3;i<d.length;i+=4)if(d[i]<255)return true;}catch{}return false;};
 const shrink=async f=>{if(/gif/i.test(f.type))return f;const url=await new Promise((ok,bad)=>{const r=new FileReader();r.onerror=()=>bad(Error('Could not read '+f.name));r.onload=()=>ok(r.result);r.readAsDataURL(f);});
  const img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>bad(Error('Could not read '+f.name));i.src=url;});
  let w=img.naturalWidth,h=img.naturalHeight;const k=Math.min(1,2000/Math.max(w,h));w=Math.round(w*k);h=Math.round(h*k);const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.drawImage(img,0,0,w,h);const base=f.name.replace(/\.[^.]+$/,'');
  if(/png/i.test(f.type)||(/webp/i.test(f.type)&&hasAlpha(c))){const b=await blob(c,'image/png');if(b&&b.size<=LIMIT)return new File([b],base+'.png',{type:'image/png'});}
  g.globalCompositeOperation='destination-over';g.fillStyle='#fff';g.fillRect(0,0,w,h);g.globalCompositeOperation='source-over';
  for(const q of [0.85,0.75,0.6]){const b=await blob(c,'image/jpeg',q);if(b&&b.size<=LIMIT)return new File([b],base+'.jpg',{type:'image/jpeg'});}
  throw Error(f.name+' is too large.');};
 picker?.addEventListener('change',async()=>{for(let f of picker.files){if(files.length>=5){show('Attach up to 5 files.');break;}if(f.size>1.8*1024*1024&&/^image\//.test(f.type)){try{f=await shrink(f);}catch(e){show(e.message);continue;}}if(f.size>2*1024*1024){show(f.name+' is larger than 2 MB.');continue;}files.push(f);}picker.value='';paint();});
 const show=m=>{err.textContent=m;err.hidden=!m;if(m)err.scrollIntoView({block:'center',behavior:'smooth'});};
 const dataUrl=f=>new Promise((ok,bad)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>bad(Error('Could not read '+f.name));r.readAsDataURL(f);});
 form.addEventListener('submit',async e=>{e.preventDefault();show('');
  const missing=[...form.querySelectorAll('.q:not([hidden])')].filter(box=>{const id=box.dataset.q,f=cfg.fields.find(x=>x.id===id);if(!f?.required)return false;const v=read(id);return v===''||v===false||(Array.isArray(v)&&!v.length);});
  if(missing.length){show('Please answer: '+missing.map(b=>b.querySelector('label').textContent.replace('*','').trim()).join(', '));missing[0].querySelector('input,select,textarea')?.focus();return;}
  if(cfg.requireFiles&&!files.length){show('Attach at least one file.');return;}
  const btn=form.querySelector('button[type=submit]');btn.disabled=true;btn.textContent='Sending…';
  try{const payload={answers:answers(),submitter:read('__name'),files:await Promise.all(files.map(async f=>({name:f.name,data:await dataUrl(f)})))};
   const r=await fetch(`/api/forms/${encodeURIComponent(cfg.id)}/submit`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const x=await r.json().catch(()=>({}));
   if(!r.ok)throw Error(x.error||'Could not send the form ('+r.status+').');
   form.hidden=true;document.getElementById('form-done').hidden=false;window.scrollTo(0,0);
  }catch(e2){show(e2.message);}finally{btn.disabled=false;btn.textContent='Submit';}});
 document.getElementById('again')?.addEventListener('click',()=>{form.reset();files=[];paint();refresh();form.hidden=false;document.getElementById('form-done').hidden=true;});
})();
// v0.16 Q: sections as pages on phones, and invalid required answers marked at the field (VIEW-26).
// Self-contained (reads only the page's markup and #form-config) so the submission code above can change freely.
(()=>{
 const form=document.getElementById('public-form');if(!form)return;
 let cfg={fields:[]};try{cfg=JSON.parse(document.getElementById('form-config').textContent);}catch{}
 const req=new Set((cfg.fields||[]).filter(f=>f.required).map(f=>f.id));
 const boxOf=id=>form.querySelector(`.q[data-q="${CSS.escape(id)}"]`);
 const value=box=>{const multi=box.querySelector('[data-multi]');if(multi)return multi.querySelectorAll('input:checked').length?'x':'';const el=box.querySelector('input,select,textarea');if(!el)return '';return el.type==='checkbox'?(el.checked?'x':''):el.value.trim();};
 const missingIn=boxes=>boxes.filter(b=>!b.hidden&&req.has(b.dataset.q)&&!value(b));
 const label=b=>(b.querySelector('label')?.textContent||'').replace('*','').trim();
 let pages=[],at=0;const pageOf=el=>Math.max(0,pages.findIndex(p=>p.includes(el)));
 function clearMark(b){b.classList.remove('is-invalid');b.querySelector('.q-error')?.remove();b.querySelectorAll('[aria-invalid]').forEach(el=>{el.removeAttribute('aria-invalid');el.removeAttribute('aria-describedby');});}
 function mark(list){
  form.querySelectorAll('.q.is-invalid').forEach(clearMark);
  for(const b of list){b.classList.add('is-invalid');const id='err-'+b.dataset.q,msg=document.createElement('p');msg.className='q-error';msg.id=id;msg.textContent=`Answer “${label(b)}” to continue.`;b.append(msg);
   b.querySelectorAll('input,select,textarea').forEach(el=>{el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',id);});}
 }
 form.addEventListener('input',e=>{const b=e.target.closest?.('.q.is-invalid');if(b&&value(b))clearMark(b);});
 form.addEventListener('change',e=>{const b=e.target.closest?.('.q.is-invalid');if(b&&value(b))clearMark(b);});
 // After the submit handler above has shown its summary: mark each field and turn the summary into links.
 form.addEventListener('submit',()=>{const list=missingIn([...form.querySelectorAll('.q')]);mark(list);if(!list.length)return;
  const err=document.getElementById('form-error');if(err){err.hidden=false;err.textContent=list.length===1?'1 question needs an answer: ':`${list.length} questions need an answer: `;
   list.forEach((b,i)=>{const a=document.createElement('a');a.href='#q-'+b.dataset.q;a.textContent=label(b);a.onclick=ev=>{ev.preventDefault();show(pageOf(b));b.querySelector('input,select,textarea')?.focus();};if(i)err.append(', ');err.append(a);});}
  show(pageOf(list[0]));list[0].scrollIntoView({block:'center'});list[0].querySelector('input,select,textarea')?.focus({preventScroll:true});});

 // ---- Pages: on a phone, each section starts a new page (Back / Next, step n of N).
 const parts=[...form.children].filter(el=>el.matches('.q,.form-section'));
 if(!parts.some(el=>el.matches('.form-section')))return;
 const submit=form.querySelector('button[type=submit]'),mq=matchMedia('(max-width: 640px)');
 const nav=document.createElement('div');nav.className='form-pager';nav.innerHTML='<button type="button" class="pager-back">Back</button><span class="pager-step" aria-live="polite"></span><button type="button" class="pager-next">Next</button>';
 submit.before(nav);
 const back=nav.querySelector('.pager-back'),next=nav.querySelector('.pager-next'),step=nav.querySelector('.pager-step');
 const visible=p=>p.some(el=>el.matches('.q')&&!el.hidden);
 function show(i){if(!pages.length)return;at=Math.max(0,Math.min(i,pages.length-1));
  pages.forEach((p,k)=>p.forEach(el=>el.classList.toggle('page-off',k!==at)));
  const live=pages.map((p,k)=>k).filter(k=>visible(pages[k])),n=live.indexOf(at),last=at>=Math.max(...live,0);
  step.textContent=`Step ${Math.max(1,n+1)} of ${Math.max(1,live.length)}`;back.hidden=at<=(live[0]??0);next.hidden=last;submit.classList.toggle('page-off',!last);
  form.querySelector('#q-__files')?.closest('.q')?.classList.toggle('page-off',!last);}
 function layout(){
  parts.forEach(el=>el.classList.remove('page-off'));submit.classList.remove('page-off');
  if(!mq.matches){pages=[];nav.hidden=true;form.classList.remove('is-paged');form.querySelector('#q-__files')?.closest('.q')?.classList.remove('page-off');return;}
  pages=[[]];for(const el of parts){if(el.matches('.form-section')&&pages.at(-1).some(x=>x.matches('.q')))pages.push([]);pages.at(-1).push(el);}
  pages=pages.filter(p=>p.some(x=>x.matches('.q')));nav.hidden=pages.length<2;form.classList.toggle('is-paged',pages.length>1);if(pages.length<2){pages=[];return;}show(0);
 }
 const move=dir=>{let i=at+dir;while(i>=0&&i<pages.length&&!visible(pages[i]))i+=dir;if(i<0||i>=pages.length)return;show(i);form.scrollIntoView({block:'start'});const first=pages[at].find(el=>el.matches('.q')&&!el.hidden);first?.querySelector('input,select,textarea')?.focus({preventScroll:true});};
 next.addEventListener('click',()=>{const list=missingIn(pages[at].filter(el=>el.matches('.q')));mark(list);if(list.length){list[0].querySelector('input,select,textarea')?.focus();return;}move(1);});
 back.addEventListener('click',()=>move(-1));
 form.addEventListener('focusin',e=>{if(pages.length&&e.target.closest?.('.page-off')){const b=e.target.closest('.q,.form-section');if(b)show(pageOf(b));}});
 form.addEventListener('change',()=>{if(pages.length)show(at);});
 mq.addEventListener?.('change',layout);layout();
 document.getElementById('again')?.addEventListener('click',()=>{form.querySelectorAll('.q.is-invalid').forEach(clearMark);layout();});
})();
