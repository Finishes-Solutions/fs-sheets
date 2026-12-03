// v0.15 viewer: the one in-app file viewer, used wherever files appear (Files cells, row attachments, forms, comments).
//   openFileViewer(files, index, opts) → {close, show(i), index}
//   files: [{id, name, mime, size, createdBy, createdAt}]; bytes come from GET /api/files/:id (Range), previews from
//   GET /api/files/:id/preview. Old base64 attachments may pass {data:'data:…'} instead of an id (images and PDFs show).
//   opts: {context?: 'Row title · Column', onClose?(), toast?(msg), canDownload?: true}
// Renderers: image (zoom/pan/rotate/pinch), PDF (pdf.js: thumbnails, page n/N, zoom, search), Word/PowerPoint/Excel/
// Markdown (server HTML in a sandboxed frame), text/code (line numbers, wrap), CSV (table), JSON (tree), video/audio
// (custom controls), and a file card for everything else. Monochrome chrome per AGENTS.md.
import {fileKind,typeLabel,formatSize,extOf,fileUrl,htmlKinds,codeLanguage} from '/lib/file-kind.mjs';

const PDFJS='/node_modules/pdfjs-dist/build/pdf.min.mjs',PDFJS_WORKER='/node_modules/pdfjs-dist/build/pdf.worker.min.mjs';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const P={
 close:'<path d="M6 6l12 12M18 6 6 18"/>',prev:'<path d="m15 5-7 7 7 7"/>',next:'<path d="m9 5 7 7-7 7"/>',
 download:'<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M5 19h14"/>',external:'<path d="M14 5h5v5M19 5l-8 8"/><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>',
 link:'<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
 zoomIn:'<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4M8.5 11h5M11 8.5v5"/>',zoomOut:'<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4M8.5 11h5"/>',
 rotate:'<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.5h-4.5"/>',fit:'<path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4"/>',
 rail:'<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9 4.5v15"/>',search:'<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
 up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',play:'<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',pause:'<path d="M8 5v14M16 5v14" stroke-width="3"/>',
 volume:'<path d="M4 10v4h3.5L12 18V6L7.5 10z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',mute:'<path d="M4 10v4h3.5L12 18V6L7.5 10z"/><path d="m16 10 4 4m0-4-4 4"/>',
 full:'<path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4"/>',wrap:'<path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m0 0 2-2m-2 2 2 2M4 18h5"/>',copy:'<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2"/>',
 expand:'<path d="m7 10 5 5 5-5"/>',collapse:'<path d="m7 14 5-5 5 5"/>',raw:'<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',file:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
};
const ico=(n,s=18)=>`<svg class="fv-ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]||P.file}</svg>`;
const tbtn=(icon,label,attrs='',text='')=>`<button type="button" class="fv-btn${text?' fv-btn-text':''}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${ico(icon)}${text?`<span>${esc(text)}</span>`:''}</button>`;
const badgeText=f=>{const e=extOf(f.name);return (e&&e.length<=4?e:fileKind(f)==='file'?'FILE':fileKind(f)).toUpperCase();};
const fmtDate=v=>{if(!v)return '';const d=new Date(v);return Number.isNaN(+d)?String(v):d.toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});};
const fmtTime=s=>{if(!Number.isFinite(s))return '0:00';s=Math.max(0,Math.floor(s));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=String(s%60).padStart(2,'0');return h?`${h}:${String(m).padStart(2,'0')}:${x}`:`${m}:${x}`;};
const isData=f=>/^data:/i.test(f?.data||f?.url||'');
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Row attachments and image cells → viewer files. Old attachments carry base64 `data`; Part K's carry a file id. */
export const attachmentFiles=list=>(list||[]).map(a=>({id:a.fileId||a.id,name:a.name||'File',mime:a.mime||a.type||'',size:a.size??(a.data?Math.floor((String(a.data).length-String(a.data).indexOf(',')-1)*3/4):null),createdBy:a.createdBy||a.by||null,createdAt:a.createdAt||a.at||null,...(a.fileId||!a.data?{}:{data:a.data})}));
let V=null;// the open viewer
function ensureCss(){if(!document.querySelector('link[data-file-viewer]')){const l=document.createElement('link');l.rel='stylesheet';l.href='/file-viewer.css';l.dataset.fileViewer='1';document.head.append(l);}}

export function openFileViewer(files,index=0,opts={}){
 ensureCss();
 const list=(files||[]).filter(f=>f&&(f.id||f.data||f.url));if(!list.length)return null;
 if(V)V.destroy(false);
 const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
 const dlg=document.createElement('dialog');dlg.className='fv';dlg.setAttribute('aria-labelledby','fv-title');dlg.setAttribute('aria-describedby','fv-meta');
 dlg.innerHTML=`<div class="fv-shell">
  <div class="fv-id"><span class="fv-badge" aria-hidden="true"></span><div class="fv-names"><h2 id="fv-title"></h2><p id="fv-meta" class="fv-meta"></p></div></div>
  <div class="fv-tools" role="toolbar" aria-label="View"></div>
  <div class="fv-actions"><span class="fv-count" aria-hidden="true"></span>
   <a class="fv-btn" data-fv="download" download>${ico('download')}<span class="fv-sr">Download</span></a>
   <a class="fv-btn fv-wide" data-fv="open" target="_blank" rel="noopener">${ico('external')}<span class="fv-sr">Open in new tab</span></a>
   ${tbtn('link','Copy link','data-fv="copy"')}${tbtn('info','Details','data-fv="details" aria-pressed="false" aria-controls="fv-details"')}<span class="fv-sep"></span>${tbtn('close','Close (Esc)','data-fv="close"')}</div>
  <div class="fv-main">
   <div class="fv-stage" tabindex="-1"></div>
   <button type="button" class="fv-nav fv-prev" data-fv="prev" aria-label="Previous file">${ico('prev',22)}</button>
   <button type="button" class="fv-nav fv-next" data-fv="next" aria-label="Next file">${ico('next',22)}</button>
   <aside class="fv-details" id="fv-details" aria-label="File details" hidden></aside>
  </div>
  <div class="fv-live fv-sr" aria-live="polite"></div><div class="fv-toast" role="status"></div>
 </div>`;
 document.body.append(dlg);
 const $=s=>dlg.querySelector(s),stage=$('.fv-stage'),tools=$('.fv-tools'),details=$('.fv-details');
 let i=clamp(Number(index)||0,0,list.length-1),cleanup=null,keyHandler=null,extras=[],gen=0,toastTimer=0;
 const prevOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';
 const toast=msg=>{if(opts.toast)return opts.toast(msg);const t=$('.fv-toast');t.textContent=msg;t.classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('on'),2600);};
 const showDetails=on=>{details.hidden=!on;$('[data-fv="details"]').setAttribute('aria-pressed',String(on));dlg.classList.toggle('fv-with-details',on);try{localStorage.setItem('fv.details',on?'1':'0');}catch{}};
 const renderDetails=()=>{const f=list[i];const rows=[['Name',f.name],['Type',typeLabel(f)],['Size',formatSize(f.size)],['Added by',f.createdBy],['Added',fmtDate(f.createdAt)],['Location',opts.context],...extras];
  details.innerHTML=`<div class="fv-details-head"><h3>Details</h3>${tbtn('close','Hide details','data-fv="details"')}</div><dl>${rows.filter(r=>r[1]!=null&&r[1]!=='').map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;};
 const api={
  get file(){return list[i];},stage,tools,toast,
  setExtra(k,v){extras=extras.filter(x=>x[0]!==k);if(v!=null&&v!=='')extras.push([k,v]);renderDetails();},
  loading(on,label='Loading…'){let el=stage.querySelector(':scope>.fv-loading');if(on&&!el){el=document.createElement('div');el.className='fv-loading';el.innerHTML=`<span class="fv-spinner"></span><span>${esc(label)}</span>`;stage.append(el);}else if(!on)el?.remove();},
 };
 async function show(n){
  const my=++gen;cleanup?.();cleanup=null;keyHandler=null;extras=[];
  i=(n+list.length)%list.length;const f=list[i],kind=fileKind(f);
  stage.innerHTML='';tools.innerHTML='';stage.className='fv-stage fv-k-'+kind;dlg.dataset.kind=kind;
  $('#fv-title').textContent=f.name||'Untitled file';$('#fv-title').title=f.name||'';
  $('.fv-badge').textContent=badgeText(f);
  $('#fv-meta').textContent=[typeLabel(f),formatSize(f.size),f.createdBy,f.createdAt&&new Date(f.createdAt).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})].filter(Boolean).join(' · ');
  $('.fv-count').textContent=list.length>1?`${i+1} / ${list.length}`:'';
  for(const b of dlg.querySelectorAll('.fv-nav'))b.hidden=list.length<2;
  const dl=$('[data-fv="download"]'),open=$('[data-fv="open"]');
  dl.hidden=opts.canDownload===false;dl.href=fileUrl(f,true);dl.download=f.name||'file';dl.title=dl.ariaLabel='Download '+(f.name||'file');
  open.hidden=isData(f);open.href=htmlKinds.has(kind)&&!isData(f)?fileUrl(f)+'/preview?format=html':fileUrl(f);open.title='Open in new tab';
  $('[data-fv="copy"]').hidden=isData(f);
  renderDetails();
  $('.fv-live').textContent=`${f.name}, ${typeLabel(f)}${list.length>1?`, file ${i+1} of ${list.length}`:''}`;
  const r=RENDER[kind]||renderCard;
  try{const out=await r(api,f,()=>my!==gen);if(my!==gen){out?.cleanup?.();return;}cleanup=out?.cleanup||null;keyHandler=out?.onKey||null;}
  catch(e){if(my!==gen)return;console.warn('Viewer:',e);stage.innerHTML='';tools.innerHTML='';renderCard(api,f,null,'This file couldn’t be shown here. '+(e?.userMessage||'Download it to open it on your computer.'));}
 }
 const go=d=>{if(list.length>1)show(i+d);};
 dlg.addEventListener('click',e=>{const a=e.target.closest('[data-fv]');if(!a)return;const k=a.dataset.fv;
  if(k==='close')close();else if(k==='prev')go(-1);else if(k==='next')go(1);else if(k==='details')showDetails(details.hidden);
  else if(k==='copy'){const url=new URL(fileUrl(list[i]),location.href).href;(navigator.clipboard?.writeText(url)||Promise.reject()).then(()=>toast('Link copied'),()=>{prompt('Copy this link',url);});}
 });
 dlg.addEventListener('cancel',e=>{e.preventDefault();close();});
 dlg.addEventListener('keydown',e=>{
  if(e.defaultPrevented)return;
  const t=e.target,typing=t.closest?.('input,textarea,select,[contenteditable="true"]');
  if(keyHandler&&keyHandler(e,!!typing)){e.preventDefault();return;}
  if(typing||e.metaKey||e.ctrlKey||e.altKey)return;
  if(e.key==='ArrowLeft'){e.preventDefault();go(-1);}else if(e.key==='ArrowRight'){e.preventDefault();go(1);}
  else if(e.key==='i'){showDetails(details.hidden);}
 });
 function destroy(restore=true){cleanup?.();cleanup=null;clearTimeout(toastTimer);if(dlg.open)dlg.close();dlg.remove();document.documentElement.style.overflow=prevOverflow;if(V===ctl)V=null;if(restore&&opener?.isConnected)opener.focus({preventScroll:true});}
 function close(){destroy(true);opts.onClose?.();}
 const ctl={close,show:n=>show(n),get index(){return i;},destroy,dialog:dlg};V=ctl;
 dlg.showModal();
 let wantDetails=false;try{wantDetails=localStorage.getItem('fv.details')==='1'&&innerWidth>900;}catch{}showDetails(wantDetails);
 $('[data-fv="close"]').focus({preventScroll:true});
 show(i);
 return ctl;
}

// ---- file card (ZIP, DWG, RVT, unsupported formats and failures) -----------------------------------------------
function renderCard(api,f=api.file,_stale,message){
 const kind=fileKind(f),ext=extOf(f.name);
 const why=message||(['dwg','dxf','rvt','rfa','ifc','skp'].includes(ext)?'Drawings and models don’t preview here. Download the file to open it in its design app.':kind==='file'?'This kind of file doesn’t preview in Sheets. Download it to open it on your computer.':isData(f)?'This file preview will be available once it is moved to file storage. Download it to open it.':'Download the file to open it on your computer.');
 api.stage.insertAdjacentHTML('beforeend',`<div class="fv-card"><div class="fv-card-icon" aria-hidden="true">${ico('file',64)}<span>${esc(badgeText(f))}</span></div><h3>${esc(f.name||'File')}</h3><p class="fv-card-meta">${esc([typeLabel(f),formatSize(f.size)].filter(Boolean).join(' · '))}</p><p class="fv-card-note">${esc(why)}</p><a class="fv-primary" href="${esc(fileUrl(f,true))}" download="${esc(f.name||'file')}">${ico('download')}<span>Download</span></a></div>`);
 return {};
}
const json=async(url,signal)=>{const r=await fetch(url,{headers:{Accept:'application/json'},credentials:'same-origin',signal});const body=await r.json().catch(()=>({}));if(!r.ok){const e=Error(body.error||('HTTP '+r.status));e.userMessage=body.error;throw e;}return body;};
const delayedLoading=(api,label)=>{const t=setTimeout(()=>api.loading(true,label),160);return ()=>{clearTimeout(t);api.loading(false);};};

// ---- images ------------------------------------------------------------------------------------------------------
function renderImage(api,f){
 const {stage,tools}=api;
 stage.innerHTML=`<div class="fv-canvas"><img class="fv-img" alt="${esc(f.name)}" draggable="false" decoding="async"></div>`;
 tools.innerHTML=`${tbtn('zoomOut','Zoom out (−)','data-z="out"')}<button type="button" class="fv-btn fv-zoomlabel" data-z="toggle" title="Fit / actual size (0)" aria-label="Zoom level, press to fit">Fit</button>${tbtn('zoomIn','Zoom in (+)','data-z="in"')}<span class="fv-sep"></span>${tbtn('rotate','Rotate (R)','data-z="rot"')}${tbtn('fit','Fit to screen (0)','data-z="fit"')}`;
 const box=stage.querySelector('.fv-canvas'),img=stage.querySelector('img'),label=tools.querySelector('.fv-zoomlabel');
 let s=1,x=0,y=0,rot=0,fitS=1,nw=0,nh=0,anim=false;
 const done=delayedLoading(api,'Loading image…');
 const dims=()=>rot%180?[nh,nw]:[nw,nh];
 const computeFit=()=>{const [w,h]=dims(),r=box.getBoundingClientRect();fitS=Math.min(1,(r.width-48)/w,(r.height-48)/h)||1;};
 const apply=()=>{img.style.transition=anim&&!reduced()?'transform .18s ease':'none';img.style.transform=`translate(-50%,-50%) translate(${x}px,${y}px) rotate(${rot}deg) scale(${s})`;label.textContent=Math.abs(s-fitS)<.001?'Fit':Math.round(s*100)+'%';box.classList.toggle('fv-pannable',s>fitS+.001);};
 const bound=()=>{const [w,h]=dims(),r=box.getBoundingClientRect(),mx=Math.max(0,(w*s-r.width)/2+24),my=Math.max(0,(h*s-r.height)/2+24);x=clamp(x,-mx,mx);y=clamp(y,-my,my);};
 const zoomTo=(ns,cx,cy,animate=true)=>{const r=box.getBoundingClientRect();ns=clamp(ns,Math.min(fitS,.05),Math.max(8,fitS));const px=(cx??r.left+r.width/2)-(r.left+r.width/2),py=(cy??r.top+r.height/2)-(r.top+r.height/2);x=px-(px-x)*ns/s;y=py-(py-y)*ns/s;s=ns;if(s<=fitS+.001){x=0;y=0;}bound();anim=animate;apply();};
 const fit=()=>{computeFit();s=fitS;x=y=0;anim=true;apply();};
 const step=dir=>{const levels=[.05,.1,.25,.33,.5,.67,.75,1,1.5,2,3,4,6,8];const cur=s;const next=dir>0?levels.find(l=>l>cur+.001)??8:[...levels].reverse().find(l=>l<cur-.001)??levels[0];const target=dir>0&&cur<fitS-.001&&next>fitS?fitS:dir<0&&cur>fitS+.001&&next<fitS?fitS:next;zoomTo(target);};
 tools.addEventListener('click',e=>{const z=e.target.closest('[data-z]')?.dataset.z;if(!z)return;if(z==='in')step(1);else if(z==='out')step(-1);else if(z==='fit')fit();else if(z==='toggle')Math.abs(s-fitS)<.001?zoomTo(1):fit();else if(z==='rot'){rot=(rot+90)%360;api.setExtra('Rotation',rot?rot+'°':'');fit();}});
 box.addEventListener('wheel',e=>{e.preventDefault();const k=e.ctrlKey?.012:.0022;zoomTo(s*Math.exp(-e.deltaY*k),e.clientX,e.clientY,false);},{passive:false});
 box.addEventListener('dblclick',e=>{Math.abs(s-fitS)<.001?zoomTo(Math.max(1,fitS*2.5),e.clientX,e.clientY):fit();});
 // Pointers: drag to pan, two fingers to pinch, a quick horizontal swipe at fit size moves to the next file.
 const pts=new Map();let pinch=null,drag=null,swipe=null;
 box.addEventListener('pointerdown',e=>{box.setPointerCapture(e.pointerId);pts.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pts.size===2){const [a,b]=[...pts.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y),s,cx:(a.x+b.x)/2,cy:(a.y+b.y)/2};drag=null;swipe=null;}else{drag={x:e.clientX,y:e.clientY,ox:x,oy:y};swipe=s<=fitS+.001&&e.pointerType!=='mouse'?{x:e.clientX,y:e.clientY,t:performance.now()}:null;}});
 box.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pinch&&pts.size===2){const [a,b]=[...pts.values()];zoomTo(pinch.s*Math.hypot(a.x-b.x,a.y-b.y)/pinch.d,pinch.cx,pinch.cy,false);}
  else if(drag&&s>fitS+.001){x=drag.ox+e.clientX-drag.x;y=drag.oy+e.clientY-drag.y;bound();anim=false;apply();}});
 const up=e=>{if(swipe&&pts.size===1){const dx=e.clientX-swipe.x,dy=e.clientY-swipe.y;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5&&performance.now()-swipe.t<600)api.stage.closest('.fv').querySelector(dx<0?'[data-fv="next"]':'[data-fv="prev"]')?.click();}pts.delete(e.pointerId);if(pts.size<2)pinch=null;if(!pts.size){drag=null;swipe=null;}else{const [p]=pts.values();drag={x:p.x,y:p.y,ox:x,oy:y};}};
 box.addEventListener('pointerup',up);box.addEventListener('pointercancel',up);
 const ro=new ResizeObserver(()=>{if(!nw)return;const wasFit=Math.abs(s-fitS)<.001;computeFit();if(wasFit){s=fitS;x=y=0;}bound();anim=false;apply();});ro.observe(box);
 img.onload=()=>{done();nw=img.naturalWidth;nh=img.naturalHeight;api.setExtra('Dimensions',`${nw.toLocaleString()} × ${nh.toLocaleString()} px`);img.classList.add('fv-in');computeFit();s=fitS;anim=false;apply();};
 img.onerror=()=>{done();stage.innerHTML='';tools.innerHTML='';renderCard(api,f,null,'This image couldn’t be shown in the browser. Download it to open it.');};
 img.src=fileUrl(f);
 return {cleanup:()=>{ro.disconnect();done();},onKey:(e,typing)=>{if(typing||e.metaKey||e.ctrlKey)return false;if(e.key==='+'||e.key==='='){step(1);return true;}if(e.key==='-'||e.key==='_'){step(-1);return true;}if(e.key==='0'){fit();return true;}if(e.key==='1'){zoomTo(1);return true;}if(e.key==='r'||e.key==='R'){tools.querySelector('[data-z="rot"]').click();return true;}return false;}};
}

// ---- PDF (pdf.js, rendered in the app) ---------------------------------------------------------------------------
let pdfjsPromise=null;
const loadPdfjs=()=>pdfjsPromise??=import(PDFJS).then(m=>{m.GlobalWorkerOptions.workerSrc=PDFJS_WORKER;return m;});
const CSS_UNITS=96/72;
async function renderPdf(api,f,stale){
 const {stage,tools}=api;const done=delayedLoading(api,'Opening PDF…');
 const pdfjs=await loadPdfjs();if(stale())return done();
 const src=isData(f)?{data:Uint8Array.from(atob((f.data||f.url).split(',')[1]||''),c=>c.charCodeAt(0))}:{url:fileUrl(f),withCredentials:true,rangeChunkSize:262144,disableAutoFetch:true};
 const task=pdfjs.getDocument({...src,isEvalSupported:false,enableXfa:false,useSystemFonts:true});
 task.onPassword=()=>{task.destroy();};
 let doc;try{doc=await task.promise;}catch(e){done();if(stale())return;const pw=e?.name==='PasswordException';e.userMessage=pw?'This PDF is password protected. Download it to open it with its password.':'This PDF couldn’t be opened. It may be damaged.';throw e;}
 done();if(stale()){doc.destroy();return;}
 const N=doc.numPages;api.setExtra('Pages',N.toLocaleString());
 const first=await doc.getPage(1),base=first.getViewport({scale:1});
 const sizes=new Array(N).fill(null);sizes[0]={w:base.width,h:base.height};
 const railOpen=innerWidth>900&&N>1;
 stage.innerHTML=`<div class="fv-pdf${railOpen?' fv-rail-open':''}"><nav class="fv-rail" aria-label="Pages"></nav><div class="fv-pdf-scroll" tabindex="0" aria-label="Document"><div class="fv-pages"></div></div>
  <form class="fv-find" role="search" hidden><input type="search" placeholder="Find in document" aria-label="Find in document" autocomplete="off" spellcheck="false"><span class="fv-find-count" aria-live="polite"></span>${tbtn('up','Previous match (Shift+Enter)','data-find="-1"')}${tbtn('down','Next match (Enter)','data-find="1"')}${tbtn('close','Close search (Esc)','data-find="x"')}</form></div>`;
 tools.innerHTML=`${N>1?tbtn('rail','Page thumbnails','data-p="rail" aria-pressed="'+railOpen+'"'):''}<span class="fv-pageno"><input type="text" inputmode="numeric" value="1" aria-label="Page number" size="3"><span>/ ${N}</span></span><span class="fv-sep"></span>${tbtn('zoomOut','Zoom out (−)','data-p="out"')}<button type="button" class="fv-btn fv-zoomlabel" data-p="mode" title="Fit width / fit page">Width</button>${tbtn('zoomIn','Zoom in (+)','data-p="in"')}<span class="fv-sep"></span>${tbtn('search','Find (Ctrl+F)','data-p="find"')}`;
 const root=stage.querySelector('.fv-pdf'),scroller=root.querySelector('.fv-pdf-scroll'),pagesEl=root.querySelector('.fv-pages'),rail=root.querySelector('.fv-rail'),pageInput=tools.querySelector('.fv-pageno input'),label=tools.querySelector('.fv-zoomlabel'),findForm=root.querySelector('.fv-find'),findInput=findForm.querySelector('input'),findCount=findForm.querySelector('.fv-find-count');
 let mode='width',scale=1,cur=1,destroyed=false;const rendered=new Map(),pageObjs=new Map([[1,first]]);
 const getPage=async n=>{if(!pageObjs.has(n))pageObjs.set(n,doc.getPage(n));const p=await pageObjs.get(n);if(!sizes[n-1]){const v=p.getViewport({scale:1});sizes[n-1]={w:v.width,h:v.height};}return p;};
 const sz=n=>sizes[n-1]||sizes[0];
 const fitScale=m=>{const r=scroller.getBoundingClientRect(),pad=innerWidth<720?16:48;const w=Math.min((r.width-pad)/base.width,1000/base.width);// fit width, but never wider than a comfortable 1000 px page
 return m==='page'?Math.min(w,(r.height-pad)/base.height):w;};
 const pageEls=[];
 for(let n=1;n<=N;n++){const d=document.createElement('div');d.className='fv-page';d.dataset.n=n;d.setAttribute('role','img');d.setAttribute('aria-label',`Page ${n}`);pagesEl.append(d);pageEls.push(d);}
 const layout=()=>{for(let n=1;n<=N;n++){const s=sz(n),d=pageEls[n-1];d.style.width=Math.floor(s.w*scale)+'px';d.style.height=Math.floor(s.h*scale)+'px';d.style.setProperty('--total-scale-factor',scale);}label.textContent=mode==='width'?'Width':mode==='page'?'Page':Math.round(scale/CSS_UNITS*100)+'%';};
 const renderPage=async n=>{
  const d=pageEls[n-1],key=n+'@'+scale.toFixed(4);if(d.dataset.key===key||destroyed)return;d.dataset.key=key;
  const page=await getPage(n);if(destroyed||d.dataset.key!==key)return;
  const vp=page.getViewport({scale});const s=sz(n);d.style.width=Math.floor(s.w*scale)+'px';d.style.height=Math.floor(s.h*scale)+'px';
  const dpr=Math.min(devicePixelRatio||1,2),max=16e6,k=Math.min(dpr,Math.sqrt(max/(vp.width*vp.height)));
  const canvas=document.createElement('canvas');canvas.width=Math.floor(vp.width*k);canvas.height=Math.floor(vp.height*k);canvas.style.width=Math.floor(vp.width)+'px';canvas.style.height=Math.floor(vp.height)+'px';
  rendered.get(n)?.task?.cancel();const task=page.render({canvas,viewport:vp,transform:k!==1?[k,0,0,k,0,0]:null});rendered.set(n,{task});
  try{await task.promise;}catch(e){if(e?.name!=='RenderingCancelledException')console.warn(e);return;}
  if(d.dataset.key!==key)return;
  const tl=document.createElement('div');tl.className='textLayer';
  d.replaceChildren(canvas,tl);d.classList.add('fv-rendered');
  try{const layer=new pdfjs.TextLayer({textContentSource:page.streamTextContent(),container:tl,viewport:vp});await layer.render();if(find.q)highlight(n);}catch{}
 };
 const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting)renderPage(Number(e.target.dataset.n));},{root:scroller,rootMargin:'800px 0px'});
 pageEls.forEach(d=>io.observe(d));
 const setScale=(m,keep=true)=>{const ratio=scroller.scrollTop/(scroller.scrollHeight||1);mode=m;scale=typeof m==='number'?m:fitScale(m);scale=clamp(scale,.25,8);layout();if(keep)scroller.scrollTop=ratio*scroller.scrollHeight;for(const d of pageEls){if(d.dataset.key){const r=d.getBoundingClientRect(),sr=scroller.getBoundingClientRect();if(r.bottom>sr.top-800&&r.top<sr.bottom+800)renderPage(Number(d.dataset.n));}}};
 const zoomStep=dir=>{const levels=[.5,.67,.75,.9,1,1.1,1.25,1.5,1.75,2,2.5,3,4].map(v=>v*CSS_UNITS);const c=scale;setScale(dir>0?levels.find(l=>l>c+.01)??levels.at(-1):[...levels].reverse().find(l=>l<c-.01)??levels[0]);};
 const goPage=(n,smooth=false)=>{n=clamp(n,1,N);const d=pageEls[n-1];scroller.scrollTo({top:d.offsetTop-12,behavior:smooth&&!reduced()?'smooth':'auto'});setCur(n);};
 const setCur=n=>{if(n===cur&&pageInput.value===String(n))return;cur=n;if(document.activeElement!==pageInput)pageInput.value=n;for(const t of rail.querySelectorAll('.fv-thumb'))t.classList.toggle('on',Number(t.dataset.n)===n);rail.querySelector(`.fv-thumb[data-n="${n}"]`)?.scrollIntoView({block:'nearest'});};
 let raf=0;scroller.addEventListener('scroll',()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>{const mid=scroller.scrollTop+scroller.clientHeight*.35;let n=1;for(const d of pageEls){if(d.offsetTop<=mid)n=Number(d.dataset.n);else break;}setCur(n);});},{passive:true});
 pageInput.addEventListener('change',()=>goPage(parseInt(pageInput.value,10)||cur));
 pageInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();goPage(parseInt(pageInput.value,10)||cur);scroller.focus({preventScroll:true});}});
 pageInput.addEventListener('focus',()=>pageInput.select());
 // Thumbnails, drawn lazily as the rail scrolls.
 for(let n=1;n<=N;n++)rail.insertAdjacentHTML('beforeend',`<button type="button" class="fv-thumb${n===1?' on':''}" data-n="${n}" aria-label="Page ${n}"><span class="fv-thumb-img" style="aspect-ratio:${sz(n).w}/${sz(n).h}"></span><span class="fv-thumb-n">${n}</span></button>`);
 const tio=new IntersectionObserver(async es=>{for(const e of es){if(!e.isIntersecting)continue;const b=e.target;tio.unobserve(b);const n=Number(b.dataset.n);const page=await getPage(n);if(destroyed)return;const vp=page.getViewport({scale:(112*2)/page.getViewport({scale:1}).width});const c=document.createElement('canvas');c.width=Math.floor(vp.width);c.height=Math.floor(vp.height);try{await page.render({canvas:c,viewport:vp}).promise;b.querySelector('.fv-thumb-img').replaceChildren(c);}catch{}}},{root:rail,rootMargin:'400px 0px'});
 rail.querySelectorAll('.fv-thumb').forEach(b=>tio.observe(b));
 rail.addEventListener('click',e=>{const b=e.target.closest('.fv-thumb');if(b)goPage(Number(b.dataset.n));});
 // Search: text of every page (fetched once), matches counted per text item, highlighted in the text layer.
 const find={q:'',hits:[],at:-1,texts:null};
 const pageTexts=async()=>{if(find.texts)return find.texts;const out=[];for(let n=1;n<=N;n++){const p=await getPage(n);const tc=await p.getTextContent();out.push(tc.items.map(it=>it.str||''));if(destroyed)return [];}return find.texts=out;};
 const highlight=n=>{const d=pageEls[n-1];const spans=d.querySelectorAll('.textLayer span:not(.markedContent)');const q=find.q.toLowerCase();let k=0;const base0=find.hits.findIndex(h=>h.page===n);
  for(const sp of spans){if(sp.dataset.orig==null)sp.dataset.orig=sp.textContent;const t=sp.dataset.orig;if(!q||!t.toLowerCase().includes(q)){if(sp.querySelector('mark'))sp.textContent=t;continue;}
   let html='',pos=0,low=t.toLowerCase(),idx;while((idx=low.indexOf(q,pos))!==-1){const hitIndex=base0+k;html+=esc(t.slice(pos,idx))+`<mark class="fv-hit${hitIndex===find.at?' fv-hit-on':''}" data-hit="${hitIndex}">${esc(t.slice(idx,idx+q.length))}</mark>`;pos=idx+q.length;k++;}sp.innerHTML=html+esc(t.slice(pos));}};
 const runFind=async()=>{const q=findInput.value.trim();find.q=q;find.hits=[];find.at=-1;if(!q){findCount.textContent='';pageEls.forEach((_,j)=>highlight(j+1));return;}findCount.textContent='…';const texts=await pageTexts();if(find.q!==q)return;const lq=q.toLowerCase();
  texts.forEach((items,j)=>{for(const s of items){let p=0,low=s.toLowerCase(),x;while((x=low.indexOf(lq,p))!==-1){find.hits.push({page:j+1});p=x+lq.length;}}});
  if(!find.hits.length){findCount.textContent='No matches';pageEls.forEach((_,j)=>highlight(j+1));return;}
  find.at=Math.max(0,find.hits.findIndex(h=>h.page>=cur));showHit();};
 const showHit=()=>{const h=find.hits[find.at];findCount.textContent=`${find.at+1} of ${find.hits.length}`;for(let n=1;n<=N;n++)if(pageEls[n-1].classList.contains('fv-rendered'))highlight(n);
  const mark=pageEls[h.page-1].querySelector(`mark[data-hit="${find.at}"]`);if(mark){const r=mark.getBoundingClientRect(),sr=scroller.getBoundingClientRect();if(r.top<sr.top+40||r.bottom>sr.bottom-40)scroller.scrollBy({top:r.top-sr.top-sr.height/3});}else{goPage(h.page);const n=h.page;setTimeout(()=>{const m=pageEls[n-1].querySelector(`mark[data-hit="${find.at}"]`);if(m){const r=m.getBoundingClientRect(),sr=scroller.getBoundingClientRect();scroller.scrollBy({top:r.top-sr.top-sr.height/3});}},350);}};
 const stepHit=d=>{if(!find.hits.length)return runFind();find.at=(find.at+d+find.hits.length)%find.hits.length;showHit();};
 let findTimer=0;findInput.addEventListener('input',()=>{clearTimeout(findTimer);findTimer=setTimeout(runFind,220);});
 findForm.addEventListener('submit',e=>{e.preventDefault();});
 findInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();find.q===findInput.value.trim()?stepHit(e.shiftKey?-1:1):runFind();}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeFind();}});
 const openFind=()=>{findForm.hidden=false;findInput.focus();findInput.select();tools.querySelector('[data-p="find"]').setAttribute('aria-pressed','true');};
 const closeFind=()=>{findForm.hidden=true;findInput.value='';runFind();tools.querySelector('[data-p="find"]').setAttribute('aria-pressed','false');scroller.focus({preventScroll:true});};
 findForm.addEventListener('click',e=>{const k=e.target.closest('[data-find]')?.dataset.find;if(k==='x')closeFind();else if(k)stepHit(Number(k));});
 tools.addEventListener('click',e=>{const k=e.target.closest('[data-p]')?.dataset.p;if(!k)return;if(k==='in')zoomStep(1);else if(k==='out')zoomStep(-1);else if(k==='mode')setScale(mode==='width'?'page':'width');else if(k==='find')findForm.hidden?openFind():closeFind();else if(k==='rail'){const on=!root.classList.contains('fv-rail-open');root.classList.toggle('fv-rail-open',on);e.target.closest('[data-p]').setAttribute('aria-pressed',String(on));requestAnimationFrame(()=>{if(typeof mode!=='number')setScale(mode);});}});
 // Pinch / ctrl+wheel zoom on the pages.
 scroller.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();clearTimeout(scroller._z);scroller._pending=(scroller._pending??scale)*Math.exp(-e.deltaY*.01);scroller._z=setTimeout(()=>{setScale(clamp(scroller._pending,.25,8));scroller._pending=null;},60);},{passive:false});
 const ro=new ResizeObserver(()=>{if(typeof mode!=='number')setScale(mode);});ro.observe(scroller);
 setScale('width',false);
 return {cleanup:()=>{destroyed=true;io.disconnect();tio.disconnect();ro.disconnect();for(const r of rendered.values())r.task?.cancel?.();doc.destroy();},
  onKey:(e,typing)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){openFind();return true;}if(typing)return false;if(e.metaKey||e.ctrlKey||e.altKey)return false;
   if(e.key==='+'||e.key==='='){zoomStep(1);return true;}if(e.key==='-'){zoomStep(-1);return true;}if(e.key==='0'){setScale('width');return true;}
   if(e.key==='Home'){goPage(1);return true;}if(e.key==='End'){goPage(N);return true;}if(e.key==='n'||e.key==='j'){goPage(cur+1);return true;}if(e.key==='p'||e.key==='k'){goPage(cur-1);return true;}return false;}};
}

// ---- Word, PowerPoint, Excel, Markdown: the server's sanitized page in a sandboxed frame --------------------------
function renderFrame(api,f){
 if(isData(f))return renderCard(api,f);
 const done=delayedLoading(api,'Preparing preview…');
 const frame=document.createElement('iframe');frame.className='fv-frame';frame.title=`Preview of ${f.name}`;
 frame.setAttribute('sandbox','allow-popups allow-popups-to-escape-sandbox');frame.referrerPolicy='no-referrer';frame.loading='eager';
 frame.addEventListener('load',()=>{done();frame.classList.add('fv-in');},{once:true});
 frame.src=fileUrl(f)+'/preview?format=html';api.stage.append(frame);
 if(fileKind(f)==='markdown')api.setExtra('Shown as','Formatted Markdown');
 return {cleanup:done};
}

// ---- text and code -----------------------------------------------------------------------------------------------
const MAX_LINES=20000;
async function loadData(api,f,stale){
 if(isData(f)){const b=atob((f.data||f.url).split(',')[1]||'');const text=new TextDecoder().decode(Uint8Array.from(b,c=>c.charCodeAt(0)));return {kind:fileKind(f),text};}
 const done=delayedLoading(api,'Loading…');try{const out=await json(fileUrl(f)+'/preview');return out;}finally{done();if(stale())void 0;}
}
const note=t=>t?`<p class="fv-note">${esc(t)}</p>`:'';
function textTools(api,getText,{wrapDefault=false}={}){
 api.tools.innerHTML=`${tbtn('wrap','Wrap lines (W)','data-t="wrap" aria-pressed="'+wrapDefault+'"','Wrap')}${tbtn('copy','Copy text','data-t="copy"','Copy')}`;
 api.tools.addEventListener('click',e=>{const k=e.target.closest('[data-t]')?.dataset.t;if(k==='wrap'){const el=api.stage.querySelector('.fv-text');const on=!el.classList.contains('fv-wrap');el.classList.toggle('fv-wrap',on);e.target.closest('[data-t]').setAttribute('aria-pressed',String(on));}if(k==='copy')navigator.clipboard?.writeText(getText()).then(()=>api.toast('Copied to the clipboard'),()=>api.toast('Couldn’t copy'));});
}
async function renderText(api,f,stale){
 const data=await loadData(api,f,stale);if(stale())return;
 if(data.kind==='file')return renderCard(api,f,null,'This file looks like binary data, not text. Download it to open it.');
 if(data.kind==='json'&&data.value!==undefined)return renderJsonData(api,f,data);
 const lines=String(data.text??'').split(/\r\n|\r|\n/),shown=lines.slice(0,MAX_LINES);const lang=data.language||codeLanguage(f.name);
 api.setExtra('Lines',lines.length.toLocaleString());if(lang)api.setExtra('Language',lang);
 const wrapDefault=fileKind(f)==='text';
 api.stage.innerHTML=`<div class="fv-doc">${note(data.note)}${note(data.truncated||lines.length>MAX_LINES?`Showing the first ${shown.length.toLocaleString()} lines. Download the file to see all of it.`:'')}<div class="fv-text${wrapDefault?' fv-wrap':''}" style="--gutter:${String(shown.length).length+1}ch" tabindex="0" aria-label="File contents">${shown.map(l=>`<div class="fv-line">${esc(l)||' '}</div>`).join('')}</div></div>`;
 textTools(api,()=>data.text,{wrapDefault});
 return {onKey:(e,typing)=>{if(!typing&&!e.metaKey&&!e.ctrlKey&&e.key==='w'){api.tools.querySelector('[data-t="wrap"]').click();return true;}return false;}};
}

// ---- CSV / TSV -----------------------------------------------------------------------------------------------
async function renderCsv(api,f,stale){
 let data=await loadData(api,f,stale);if(stale())return;
 if(!data.rows)data={rows:String(data.text||'').split(/\r?\n/).filter(Boolean).map(l=>l.split(data.text.includes('\t')?'\t':',')),truncated:false};// old base64 attachments: a simple split
 const rows=data.rows||[],cols=Math.max(0,...rows.map(r=>r.length));let header=rows.length>1;
 api.setExtra('Rows',(rows.length-(header?1:0)).toLocaleString()+(data.truncated?'+':''));api.setExtra('Columns',cols);
 if(data.delimiter)api.setExtra('Separator',{',':'Comma',';':'Semicolon','\t':'Tab','|':'Pipe'}[data.delimiter]||data.delimiter);
 const draw=()=>{const head=header?rows[0]:null,body=header?rows.slice(1):rows;const num=v=>/^-?[\d,]*\.?\d+%?$/.test(String(v).trim())&&String(v).trim()!=='';
  api.stage.innerHTML=`<div class="fv-tablewrap" tabindex="0" aria-label="Table">${note(data.truncated?`Showing the first ${body.length.toLocaleString()} rows. Download the file to see all of it.`:'')}<table class="fv-table">${head?`<thead><tr><th class="fv-rn" scope="col"></th>${Array.from({length:cols},(_,c)=>`<th scope="col">${esc(head[c]??'')}</th>`).join('')}</tr></thead>`:''}<tbody>${body.map((r,ri)=>`<tr><th class="fv-rn" scope="row">${ri+1}</th>${Array.from({length:cols},(_,c)=>`<td${num(r[c]??'')?' class="fv-num"':''}>${esc(r[c]??'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;};
 api.tools.innerHTML=`<label class="fv-check"><input type="checkbox" ${header?'checked':''}> First row is a header</label>`;
 api.tools.querySelector('input').addEventListener('change',e=>{header=e.target.checked;draw();});
 draw();return {};
}

// ---- JSON tree -----------------------------------------------------------------------------------------------
function jsonNode(v,key,depth){
 const k=key!=null?`<span class="fv-jk">${esc(key)}</span><span class="fv-jp">: </span>`:'';
 if(v===null||typeof v!=='object'){const cls=v===null?'null':typeof v;const txt=typeof v==='string'?`"${v}"`:String(v);return `<div class="fv-jl">${k}<span class="fv-j-${cls}">${esc(txt)}</span></div>`;}
 const arr=Array.isArray(v),entries=arr?v.map((x,j)=>[j,x]):Object.entries(v),n=entries.length,[o,c]=arr?['[',']']:['{','}'];
 if(!n)return `<div class="fv-jl">${k}<span class="fv-jb">${o}${c}</span></div>`;
 const shown=entries.slice(0,500),more=n-shown.length;
 return `<details class="fv-jd"${depth<2?' open':''}><summary>${k}<span class="fv-jb">${o}</span><span class="fv-jsum">${arr?n+' item'+(n===1?'':'s'):n+' key'+(n===1?'':'s')}</span><span class="fv-jb fv-jclose">${c}</span></summary><div class="fv-jc">${shown.map(([kk,x])=>jsonNode(x,arr?null:kk,depth+1)).join('')}${more>0?`<div class="fv-jl fv-jmore">… ${more.toLocaleString()} more</div>`:''}</div><div class="fv-jb">${c}</div></details>`;
}
function renderJsonData(api,f,data){
 let raw=false;
 const draw=()=>{api.stage.innerHTML=raw?`<div class="fv-doc"><div class="fv-text" style="--gutter:${String(data.text.split('\n').length).length+1}ch" tabindex="0">${data.text.split('\n').slice(0,MAX_LINES).map(l=>`<div class="fv-line">${esc(l)||' '}</div>`).join('')}</div></div>`:`<div class="fv-doc"><div class="fv-json" tabindex="0" aria-label="JSON tree">${jsonNode(data.value,null,0)}</div></div>`;};
 api.tools.innerHTML=`${tbtn('expand','Expand all','data-j="open"','Expand')}${tbtn('collapse','Collapse all','data-j="close"','Collapse')}<span class="fv-sep"></span>${tbtn('raw','Show formatted text','data-j="raw" aria-pressed="false"','Text')}${tbtn('copy','Copy JSON','data-j="copy"','Copy')}`;
 api.tools.addEventListener('click',e=>{const b=e.target.closest('[data-j]'),k=b?.dataset.j;if(!k)return;if(k==='open'||k==='close'){if(raw){raw=false;draw();api.tools.querySelector('[data-j="raw"]').setAttribute('aria-pressed','false');}api.stage.querySelectorAll('details').forEach(d=>d.open=k==='open');}if(k==='raw'){raw=!raw;b.setAttribute('aria-pressed',String(raw));draw();}if(k==='copy')navigator.clipboard?.writeText(data.text).then(()=>api.toast('Copied to the clipboard'),()=>{});});
 const top=data.value;api.setExtra('Top level',Array.isArray(top)?`List of ${top.length}`:top&&typeof top==='object'?`Object with ${Object.keys(top).length} keys`:typeof top);
 draw();return {};
}
async function renderJson(api,f,stale){const data=await loadData(api,f,stale);if(stale())return;if(data.kind==='json'&&data.value!==undefined)return renderJsonData(api,f,data);if(isData(f)){try{const value=JSON.parse(data.text);return renderJsonData(api,f,{value,text:JSON.stringify(value,null,2)});}catch{}}return renderText(api,{...f,name:f.name},()=>stale()).catch(()=>renderCard(api,f));}

// ---- video and audio: custom monochrome controls ------------------------------------------------------------------
function renderMedia(api,f){
 const video=fileKind(f)==='video';
 if(isData(f))return renderCard(api,f);
 api.stage.innerHTML=`<div class="fv-media ${video?'fv-video':'fv-audio'}">${video?'<video playsinline preload="metadata"></video>':`<div class="fv-audio-art" aria-hidden="true">${ico('volume',56)}</div><div class="fv-audio-name">${esc(f.name)}</div><audio preload="metadata"></audio>`}
  <div class="fv-mbar" role="group" aria-label="Playback">
   <button type="button" class="fv-btn fv-play" aria-label="Play (Space)" title="Play (Space)">${ico('play',20)}</button>
   <span class="fv-time">0:00</span>
   <input class="fv-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="Seek" aria-valuetext="0:00">
   <span class="fv-time fv-dur">0:00</span>
   <button type="button" class="fv-btn fv-speed" aria-label="Playback speed" title="Playback speed">1×</button>
   <button type="button" class="fv-btn fv-mute" aria-label="Mute (M)" title="Mute (M)">${ico('volume')}</button>
   <input class="fv-vol" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volume">
   ${video?tbtn('full','Full screen (F)','data-m="full"'):''}
  </div></div>`;
 const wrap=api.stage.querySelector('.fv-media'),m=wrap.querySelector(video?'video':'audio'),play=wrap.querySelector('.fv-play'),seek=wrap.querySelector('.fv-seek'),t=wrap.querySelector('.fv-time'),dur=wrap.querySelector('.fv-dur'),mute=wrap.querySelector('.fv-mute'),vol=wrap.querySelector('.fv-vol'),speed=wrap.querySelector('.fv-speed');
 const done=delayedLoading(api,video?'Loading video…':'Loading audio…');let seeking=false,hideT=0;
 const paint=()=>{const d=m.duration||0,p=d?m.currentTime/d:0;if(!seeking)seek.value=Math.round(p*1000);let b=0;try{if(m.buffered.length)b=m.buffered.end(m.buffered.length-1)/(d||1);}catch{}seek.style.setProperty('--p',(p*100).toFixed(2)+'%');seek.style.setProperty('--b',(b*100).toFixed(2)+'%');t.textContent=fmtTime(m.currentTime);seek.setAttribute('aria-valuetext',`${fmtTime(m.currentTime)} of ${fmtTime(d)}`);};
 const toggle=()=>{m.paused?m.play().catch(()=>{}):m.pause();};
 const showBar=()=>{wrap.classList.remove('fv-idle');clearTimeout(hideT);if(video&&!m.paused)hideT=setTimeout(()=>wrap.classList.add('fv-idle'),2400);};
 m.addEventListener('loadedmetadata',()=>{done();dur.textContent=fmtTime(m.duration);api.setExtra('Duration',fmtTime(m.duration));if(video&&m.videoWidth)api.setExtra('Dimensions',`${m.videoWidth} × ${m.videoHeight} px`);paint();});
 m.addEventListener('canplay',done);
 m.addEventListener('timeupdate',paint);m.addEventListener('progress',paint);
 m.addEventListener('play',()=>{play.innerHTML=ico('pause',20);play.ariaLabel=play.title='Pause (Space)';wrap.classList.add('fv-playing');showBar();});
 m.addEventListener('pause',()=>{play.innerHTML=ico('play',20);play.ariaLabel=play.title='Play (Space)';wrap.classList.remove('fv-playing','fv-idle');});
 m.addEventListener('ended',()=>{wrap.classList.remove('fv-idle');});
 m.addEventListener('volumechange',()=>{mute.innerHTML=ico(m.muted||m.volume===0?'mute':'volume');vol.value=m.muted?0:m.volume;vol.style.setProperty('--p',(m.muted?0:m.volume*100)+'%');});
 m.addEventListener('error',()=>{done();api.stage.innerHTML='';api.tools.innerHTML='';renderCard(api,f,null,`This ${video?'video':'audio'} format can’t play in this browser. Download it to play it on your computer.`);});
 play.addEventListener('click',toggle);if(video)m.addEventListener('click',toggle);
 seek.addEventListener('input',()=>{seeking=true;const d=m.duration||0;m.currentTime=seek.value/1000*d;seek.style.setProperty('--p',seek.value/10+'%');t.textContent=fmtTime(m.currentTime);});
 seek.addEventListener('change',()=>{seeking=false;});
 mute.addEventListener('click',()=>{m.muted=!m.muted;});
 vol.addEventListener('input',()=>{m.volume=Number(vol.value);m.muted=m.volume===0;});
 const speeds=[1,1.25,1.5,2,.5,.75];speed.addEventListener('click',()=>{const n=speeds[(speeds.indexOf(m.playbackRate)+1)%speeds.length];m.playbackRate=n;speed.textContent=n+'×';});
 const full=()=>{document.fullscreenElement?document.exitFullscreen():(wrap.requestFullscreen?.()||m.webkitEnterFullscreen?.());};
 wrap.querySelector('[data-m="full"]')?.addEventListener('click',full);
 wrap.addEventListener('pointermove',showBar);if(video)m.addEventListener('dblclick',full);
 m.src=fileUrl(f);
 return {cleanup:()=>{done();clearTimeout(hideT);m.pause();m.removeAttribute('src');m.load();},
  onKey:(e,typing)=>{if(typing&&!e.target.matches?.('input[type=range]'))return false;if(e.metaKey||e.ctrlKey||e.altKey)return false;
   if(e.key===' '&&!e.target.matches?.('button')||e.key==='k'){toggle();showBar();return true;}if(e.key==='m'){m.muted=!m.muted;return true;}if(e.key==='f'&&video){full();return true;}
   if(e.key==='j'){m.currentTime=Math.max(0,m.currentTime-10);return true;}if(e.key==='l'){m.currentTime=Math.min(m.duration||0,m.currentTime+10);return true;}return false;}};
}

const RENDER={image:renderImage,pdf:renderPdf,docx:renderFrame,pptx:renderFrame,xlsx:renderFrame,markdown:renderFrame,text:renderText,code:renderText,csv:renderCsv,json:renderJson,video:renderMedia,audio:renderMedia,file:renderCard};
