// v0.14 Part I: browser side of the field column types (image, signature, time, hours, barcode).
// app.js calls these through one-line hooks marked `// v0.14 columns-field`. Pure value logic lives in
// /lib/columns-field.mjs; the QR encoder in /lib/qr.mjs. Dialogs use their own <dialog> so they can open
// on top of the row dialog without discarding it.
import {accessRole} from './access-ui.mjs';// v0.14: the signed-in person's role on a sheet
import {imageAttachments,signatureText,formatHours,formatTime,isFieldType} from '/lib/columns-field.mjs';
import {validateCell} from '/lib/columns.mjs';
import {qrSVG} from '/lib/qr.mjs';

let o=null,dlg=null;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(label,action,extra='',cls='')=>`<button type="button" class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
const find=(rowId,colId,sheetId)=>{const st=o.getState(),s=sheetId?st.sheets.find(x=>x.id===sheetId):o.sheet(),r=s?.rows.find(x=>x.id===rowId),c=s?.columns.find(x=>x.id===colId);return {s,r,c};};
const raw=(r,c)=>r?.cells?.[c.id];
const isFormula=v=>typeof v==='string'&&v.startsWith('=');
const canEdit=s=>!['viewer','commenter'].includes(s?.myRole||accessRole(s)||'');// Part E exposes myRole; the server enforces it regardless
const qrCache=new Map();
export function qrMarkup(code,size=20){const k=code+'|'+size;let h=qrCache.get(k);if(h===undefined){try{h=qrSVG(code,{size,border:size<40?1:4,label:'QR code for '+code});}catch{h='';}if(qrCache.size>2000)qrCache.clear();qrCache.set(k,h);}return h;}

export function initColumnsField(options){
 o=options;
 if(!document.querySelector('link[data-columns-field]')){const l=document.createElement('link');l.rel='stylesheet';l.href='/columns-field.css';l.dataset.columnsField='1';document.head.append(l);}
 Object.assign(o.actions,{
  'field-image':el=>imageManager(el.dataset.row,el.dataset.col),
  'field-image-view':el=>imageViewer(el.dataset.row,el.dataset.col,Number(el.dataset.index)||0),
  'field-image-remove':el=>removeImage(el.dataset.row,el.dataset.col,el.dataset.id),
  'field-sign':el=>signatureDialog(el.dataset.row,el.dataset.col),
  'field-sign-clear':el=>clearSignature(el.dataset.row,el.dataset.col),
  'field-barcode':el=>barcodeDialog(el.dataset.row,el.dataset.col),
  'field-scan-into':el=>scanDialog(code=>{const input=document.querySelector(`[name="${CSS.escape(el.dataset.target)}"]`);if(input){input.value=code;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}}),
  'field-dialog-close':()=>closeDialog(),
  'field-open-row':el=>{const d=el.dataset||{};setTimeout(()=>{const {r}=find(d.row,'',d.sheet);if(r)o.openRowPanel(d.row,'details');else o.toast('That row no longer exists.');},0);}
 });
}

// ---- grid cell (hook in app.js editor()) ----
export function fieldCell(s,r,c,v,attrs,locked){
 if(!isFieldType(c.type)||c.type==='time'||c.type==='hours')return null;
 const value=raw(r,c);if(isFormula(value))return null;
 const ids=`data-row="${r.id}" data-col="${c.id}"`;
 if(c.type==='image'){const imgs=imageAttachments(r,value),shown=imgs.slice(0,3);
  return btn(shown.map(a=>o.thumbImg(a,'field-thumb')).join('')+(imgs.length>3?`<span class="field-more">+${imgs.length-3}</span>`:'')+(imgs.length?'':`<span class="muted">${locked?'—':'＋ Photo'}</span>`),'field-image',`${attrs} title="${imgs.length} photo${imgs.length===1?'':'s'}"`,'field-thumbs');}
 if(c.type==='signature'){if(value&&typeof value==='object'&&value.image)return btn(`<img class="field-sig-img" src="${esc(value.image)}" alt="Signature of ${esc(value.name)}"><span class="field-sig-name">${esc(value.name)}</span>`,'field-sign',`${attrs} title="${esc(signatureText(value))}"`,'field-sig');
  return locked?'<span class="formula-value">—</span>':btn('<span class="muted">＋ Sign</span>','field-sign',attrs,'rich-cell field-sign-btn');}
 if(c.type==='barcode'){const code=typeof value==='string'?value:'';const qr=code&&c.barcodeDisplay!=='text'?qrMarkup(code,20):'';
  const scan=btn(qr||'<span class="field-qr-empty" aria-hidden="true">▦</span>','field-barcode',`${ids} aria-label="${code?'QR code for '+esc(code):'Scan or enter a code'}" title="${code?'Show QR code':'Scan a code'}"`,'field-qr-btn');
  if(locked)return `<span class="formula-value">${esc(code)||'—'}</span>${code?scan:''}`;
  return `<input class="cell-input field-code-input" ${attrs} type="text" value="${esc(code)}" data-value="${esc(code)}" data-raw="${esc(code)}" spellcheck="false" autocomplete="off">${scan}`;}
 return null;
}

// ---- row details / row dialog field (hook in app.js cellField()) ----
export function fieldFormField(s,r,c,name,locked){
 if(!isFieldType(c.type))return null;const value=raw(r,c);if(isFormula(value))return null;
 const ids=`data-row="${r.id}" data-col="${c.id}"`,label=`<span class="field-label">${esc(c.name)}</span>`;
 if(c.type==='image'){const imgs=imageAttachments(r,value);return `<div class="field field-image-field">${label}<div class="field-image-strip">${imgs.map((a,i)=>btn(o.thumbImg(a,'field-thumb-lg'),'field-image-view',`${ids} data-index="${i}" aria-label="View ${esc(a.name)}"`,'field-thumb-button')).join('')}${btn(locked?'View photos':imgs.length?'Manage photos':'＋ Add photos','field-image',ids,'secondary')}</div></div>`;}
 if(c.type==='signature'){const signed=value&&typeof value==='object'&&value.image;return `<div class="field field-signature-field">${label}${signed?`<button type="button" class="field-sig-preview" data-action="field-sign" ${ids}><img src="${esc(value.image)}" alt="Signature of ${esc(value.name)}"></button><small>${esc(signatureText(value))}</small>`:locked?'<div class="readonly">Not signed</div>':btn('Sign…','field-sign',ids,'secondary')}</div>`;}
 if(locked)return null;
 if(c.type==='time')return `<label class="field">${esc(c.name)}<input name="${name}" type="time" value="${esc(typeof value==='string'?value:'')}"></label>`;
 if(c.type==='hours')return `<label class="field">${esc(c.name)}<input name="${name}" type="text" inputmode="decimal" placeholder="1:30" value="${esc(typeof value==='number'?formatHours(value,c.hoursFormat):value??'')}"></label>`;
 if(c.type==='barcode'){const code=typeof value==='string'?value:'';return `<div class="field field-barcode-field"><label class="field">${esc(c.name)}<span class="field-inline"><input name="${name}" type="text" value="${esc(code)}" spellcheck="false" autocomplete="off" placeholder="Scan or type a code">${btn('Scan','field-scan-into',`data-target="${esc(name)}"`,'secondary')}</span></label>${code?`<div class="field-qr-preview">${qrMarkup(code,96)}</div>`:''}</div>`;}
 return null;
}
// Image and signature cells are saved by their own dialogs, never by the row form (hook in readCellField()).
export function fieldReadField(c,prior){return c.type==='image'||c.type==='signature'?prior:undefined;}

// ---- column settings (hook in app.js columnModal()) ----
export function fieldColumnSections(existing,sections){
 const sec=(k,html)=>`<div class="column-section" data-section="${k}" ${sections.has(k)?'':'hidden'}>${html}</div>`;
 const sel=(label,name,opts,value)=>`<label class="field">${esc(label)}<select name="${name}">${opts.map(([v,l])=>`<option value="${v}" ${v===value?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
 return sec('fieldTime',sel('Time display','timeFormat',[['12h','12-hour (2:30 PM)'],['24h','24-hour (14:30)']],existing?.timeFormat||'12h'))
  +sec('fieldHours',sel('Hours display','hoursFormat',[['hmm','h:mm (1:30)'],['decimal','Decimal (1.50)']],existing?.hoursFormat||'hmm')+'<p class="hint">Hours are stored as numbers, so formulas, selections and reports add them up.</p>')
  +sec('fieldImage',`<label class="field">Photos per cell<input name="maxImages" type="number" min="1" max="50" value="${Number(existing?.maxImages)||10}"></label><p class="hint">Photos are saved as row attachments. Large photos are resized to 2000 px before upload.</p>`)
  +sec('fieldSignature',sel('Signing method','signatureMode',[['both','Draw or type'],['draw','Draw only'],['type','Type name only']],existing?.signatureMode||'both')+'<p class="hint">A signed cell is locked. Editors can clear it; every change is in the History.</p>')
  +sec('fieldBarcode',sel('Show in cell','barcodeDisplay',[['qr','Code with QR icon'],['text','Code only']],existing?.barcodeDisplay||'qr'));
}

// ---- dialog plumbing ----
function openDialog(title,body,cls=''){
 if(!dlg){dlg=document.createElement('dialog');dlg.className='field-dialog';document.body.append(dlg);dlg.addEventListener('close',()=>{stopCamera();dlg.onkeydown=null;});dlg.addEventListener('click',e=>{if(e.target===dlg)closeDialog();});}
 stopCamera();dlg.className='field-dialog '+cls;
 dlg.innerHTML=`<div class="modal-head"><h2>${esc(title)}</h2><button type="button" data-action="field-dialog-close" aria-label="Close">×</button></div><div class="modal-body">${body}</div>`;
 const f=dlg.querySelector('.modal-body>.modal-foot');if(f)dlg.append(f);
 if(!dlg.open)dlg.showModal();return dlg;
}
function closeDialog(){if(dlg?.open)dlg.close();}
const foot=html=>`<div class="modal-foot">${html}</div>`;

// ---- images ----
function imageManager(rowId,colId){
 const {s,r,c}=find(rowId,colId);if(!r||!c)return;
 const imgs=imageAttachments(r,raw(r,c)),locked=r.locked||!canEdit(s),max=Number(c.maxImages)||10,ids=`data-row="${r.id}" data-col="${c.id}"`;
 const grid=imgs.map((a,i)=>`<figure class="field-photo">${btn(o.thumbImg(a,'field-photo-img'),'field-image-view',`${ids} data-index="${i}" aria-label="View ${esc(a.name)}"`,'field-photo-open')}<figcaption title="${esc(a.name)}">${esc(a.name)}</figcaption>${locked?'':btn('×','field-image-remove',`${ids} data-id="${esc(a.id)}" aria-label="Remove ${esc(a.name)}" title="Remove photo"`,'field-photo-remove')}</figure>`).join('');
 const adders=locked||imgs.length>=max?'':`<div class="field-photo-add"><label class="secondary-button">＋ Add photos<input type="file" accept="image/*" multiple hidden data-field-upload></label><label class="secondary-button">Take photo<input type="file" accept="image/*" capture="environment" hidden data-field-upload></label><small>${imgs.length} of ${max}</small></div>`;
 const d=openDialog(`${c.name} · ${o.title(s,r)}`,`${grid?`<div class="field-photo-grid">${grid}</div>`:`<p class="hint">${locked?'No photos.':'No photos yet. Add photos from your device or camera.'}</p>`}${adders}${r.locked?'<p class="hint">This row is locked.</p>':''}`+foot(btn('Done','field-dialog-close','','primary')),'field-image-dialog');
 for(const input of d.querySelectorAll('[data-field-upload]'))input.addEventListener('change',()=>addImages(rowId,colId,[...input.files]));
}
async function addImages(rowId,colId,files){
 const {s,r,c}=find(rowId,colId);if(!r||!c||!files.length)return;
 const max=Number(c.maxImages)||10,have=imageAttachments(r,raw(r,c)).length,room=max-have;
 if(room<=0)return o.toast(`This cell holds up to ${max} photos.`);
 const take=files.filter(f=>/^image\//.test(f.type)||/\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name)).slice(0,room);
 if(!take.length)return o.toast('Choose image files.');
 o.toast(`Adding ${take.length} photo${take.length===1?'':'s'}…`);
 const items=[];for(const f of take){try{items.push({id:o.uid(),...await downscaleImage(f)});}catch(e){o.toast(f.name+': '+e.message);}}
 if(!items.length)return;
 const ok=await o.mutate(`Added ${items.length} photo${items.length===1?'':'s'} to ${c.name}`,n=>{const rr=n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id);const cur=Array.isArray(rr.cells[c.id])?rr.cells[c.id].filter(id=>rr.attachments.some(a=>a.id===id)):[];rr.attachments.push(...items);rr.cells[c.id]=[...cur,...items.map(a=>a.id)];validateCell(c,rr.cells[c.id]);});
 if(ok!==false&&dlg?.open)imageManager(rowId,colId);
 if(files.length>take.length)o.toast(`Only ${take.length} photo${take.length===1?' was':'s were'} added (limit ${max}).`);
}
async function removeImage(rowId,colId,id){
 const {s,r,c}=find(rowId,colId);if(!r||!c)return;const a=r.attachments.find(x=>x.id===id);
 if(!confirm(`Remove ${a?.name||'this photo'}?`))return;
 const ok=await o.mutate(`Removed a photo from ${c.name}`,n=>{const sh=n.sheets.find(x=>x.id===s.id),rr=sh.rows.find(x=>x.id===r.id);rr.cells[c.id]=(Array.isArray(rr.cells[c.id])?rr.cells[c.id]:[]).filter(x=>x!==id);
  // The photo is a row attachment: delete it too unless another image cell in the row still shows it.
  if(!sh.columns.some(col=>col.type==='image'&&Array.isArray(rr.cells[col.id])&&rr.cells[col.id].includes(id)))rr.attachments=rr.attachments.filter(x=>x.id!==id);});
 if(ok!==false&&dlg?.open)imageManager(rowId,colId);
}
function imageViewer(rowId,colId,index){
 const {s,r,c}=find(rowId,colId);if(!r||!c)return;const imgs=imageAttachments(r,raw(r,c));if(!imgs.length)return;
 let i=Math.max(0,Math.min(index,imgs.length-1));
 const d=openDialog(c.name,`<figure class="field-viewer"><img alt=""><figcaption></figcaption></figure>`+foot(`${btn('← Previous','',`data-nav="-1"`)}<span class="tab-spacer"></span><a class="secondary-button" data-dl download>Download</a>${btn('Next →','',`data-nav="1"`)}${btn('Back to photos','field-image',`data-row="${r.id}" data-col="${c.id}"`)}`),'field-viewer-dialog wide-dialog');
 const show=()=>{const a=imgs[i];const img=d.querySelector('.field-viewer img');img.src=a.data;img.alt=a.name;d.querySelector('.field-viewer figcaption').textContent=`${a.name} · ${i+1} of ${imgs.length} · ${o.title(s,r)}`;const dl=d.querySelector('[data-dl]');dl.href=a.data;dl.download=a.name;for(const b of d.querySelectorAll('[data-nav]'))b.disabled=imgs.length<2;};
 for(const b of d.querySelectorAll('[data-nav]'))b.addEventListener('click',()=>{i=(i+Number(b.dataset.nav)+imgs.length)%imgs.length;show();});
 d.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();i=(i+(e.key==='ArrowRight'?1:-1)+imgs.length)%imgs.length;show();}};
 show();
}
// Photos over 2000 px (or over ~1.5 MB) are redrawn at 2000 px: JPEG for photos, PNG kept when it has
// transparency and fits. GIFs stay as they are (animation). The result always fits the 2 MB attachment limit.
export async function downscaleImage(file,{max=2000,limit=2*1024*1024}={}){
 const url=await new Promise((ok,bad)=>{const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.onerror=()=>bad(Error('Could not read this photo.'));fr.readAsDataURL(file);});
 if(/gif/i.test(file.type)){if(file.size>limit)throw Error('GIFs are limited to 2 MB.');return {name:file.name,type:file.type,data:url};}
 const img=await new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>bad(Error('This browser cannot open that image type.'));i.src=url;});
 let w=img.naturalWidth,h=img.naturalHeight;
 if(Math.max(w,h)<=max&&file.size<=1.5*1024*1024&&/^image\/(jpeg|png|webp)$/i.test(file.type))return {name:file.name,type:file.type,data:url};
 const k=Math.min(1,max/Math.max(w,h));w=Math.max(1,Math.round(w*k));h=Math.max(1,Math.round(h*k));
 const cv=document.createElement('canvas');cv.width=w;cv.height=h;const g=cv.getContext('2d');g.drawImage(img,0,0,w,h);const base=file.name.replace(/\.[a-z0-9]+$/i,'')||'photo';
 if(/png|webp/i.test(file.type)){let alpha=false;try{const px=g.getImageData(0,0,w,h).data;for(let j=3;j<px.length;j+=4)if(px[j]<255){alpha=true;break;}}catch{}if(alpha){const data=cv.toDataURL('image/png');if(data.length*3/4<=limit)return {name:base+'.png',type:'image/png',data};}}
 g.globalCompositeOperation='destination-over';g.fillStyle='#fff';g.fillRect(0,0,w,h);
 for(const q of [0.85,0.75,0.6,0.45]){const data=cv.toDataURL('image/jpeg',q);if(data.length*3/4<=limit)return {name:base+'.jpg',type:'image/jpeg',data};}
 throw Error('This photo is too large even after resizing.');
}

// ---- signatures ----
function signatureDialog(rowId,colId){
 const {s,r,c}=find(rowId,colId);if(!r||!c)return;const v=raw(r,c),ids=`data-row="${r.id}" data-col="${c.id}"`;
 if(v&&typeof v==='object'&&v.image){
  const may=!r.locked&&canEdit(s);
  openDialog(`${c.name} · ${o.title(s,r)}`,`<figure class="field-sig-view"><img src="${esc(v.image)}" alt="Signature of ${esc(v.name)}"><figcaption><b>${esc(v.name)}</b><span>Signed ${esc(new Date(v.at).toLocaleString())}${v.by&&v.by!==v.name?' · entered by '+esc(v.by):''} · ${v.method==='type'?'typed':'drawn'}</span></figcaption></figure><p class="hint">This signature is locked.${may?' Clearing it is recorded in the sheet History.':r.locked?' Unlock the row to change it.':' Only editors can clear it.'}</p>`+foot(`${may?btn('Clear signature…','field-sign-clear',ids,'danger'):''}<span class="tab-spacer"></span>${btn('Close','field-dialog-close','','primary')}`),'field-sig-dialog');
  return;}
 if(r.locked)return o.toast('Unlock this row first.');
 if(!canEdit(s))return o.toast('You need edit access to sign.');
 const mode=c.signatureMode||'both',who=o.user()||'';
 const tabs=mode==='both'?`<div class="field-sig-tabs" role="tablist">${btn('Draw','',`data-mode="draw" role="tab" aria-selected="true"`)}${btn('Type','',`data-mode="type" role="tab" aria-selected="false"`)}</div>`:'';
 const d=openDialog(`Sign · ${c.name}`,`<p class="hint">${esc(o.title(s,r))}</p>${tabs}<label class="field">Signer name<input data-sig-name type="text" maxlength="120" value="${esc(who)}" required autocomplete="name"></label><div class="field-sig-pad" data-pane="draw" ${mode==='type'?'hidden':''}><canvas width="600" height="200" aria-label="Signature pad: draw with a mouse, pen or finger"></canvas><div class="field-sig-line">Sign above</div>${btn('Clear pad','',`data-clear-pad`,'text-button')}</div><div class="field-sig-typed" data-pane="type" ${mode==='type'?'':'hidden'}><div class="field-sig-typed-preview" aria-hidden="true"></div><p class="hint">Your typed name is used as the signature.</p></div><p class="hint">By signing you confirm this entry. A signed cell is locked.</p>`+foot(`${btn('Cancel','field-dialog-close')}<span class="tab-spacer"></span>${btn('Sign','',`data-sign`,'primary')}`),'field-sig-dialog');
 const cv=d.querySelector('canvas'),g=cv.getContext('2d'),name=d.querySelector('[data-sig-name]'),preview=d.querySelector('.field-sig-typed-preview');let current=mode==='type'?'type':'draw',drawn=false,last=null;
 g.lineWidth=3;g.lineCap='round';g.lineJoin='round';g.strokeStyle='#111';
 const pt=e=>{const b=cv.getBoundingClientRect();return [(e.clientX-b.left)*cv.width/b.width,(e.clientY-b.top)*cv.height/b.height];};
 cv.addEventListener('pointerdown',e=>{e.preventDefault();cv.setPointerCapture(e.pointerId);last=pt(e);g.beginPath();g.arc(last[0],last[1],1.4,0,7);g.fillStyle='#111';g.fill();drawn=true;});
 cv.addEventListener('pointermove',e=>{if(!last)return;const p=pt(e);g.beginPath();g.moveTo(...last);g.lineTo(...p);g.stroke();last=p;});
 for(const ev of ['pointerup','pointercancel','pointerleave'])cv.addEventListener(ev,()=>{last=null;});
 d.querySelector('[data-clear-pad]').addEventListener('click',()=>{g.clearRect(0,0,cv.width,cv.height);drawn=false;});
 const syncPreview=()=>{preview.textContent=name.value.trim()||'Your name';};name.addEventListener('input',syncPreview);syncPreview();
 for(const t of d.querySelectorAll('[data-mode]'))t.addEventListener('click',()=>{current=t.dataset.mode;for(const x of d.querySelectorAll('[data-mode]'))x.setAttribute('aria-selected',String(x===t));for(const p of d.querySelectorAll('[data-pane]'))p.hidden=p.dataset.pane!==current;});
 d.querySelector('[data-sign]').addEventListener('click',async()=>{
  const signer=name.value.trim();if(!signer){o.toast('Enter the signer name.');name.focus();return;}
  if(current==='draw'&&!drawn){o.toast('Draw a signature first, or choose Type.');return;}
  const image=current==='draw'?trimCanvas(cv):typedSignature(signer);
  const value={image,name:signer.slice(0,120),by:o.user()||'',at:new Date().toISOString(),method:current};
  try{validateCell(c,value);}catch(e){o.toast(e.message);return;}
  const ok=await o.mutate(`Signed ${c.name}`,n=>{const rr=n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id);const prev=rr.cells[c.id];if(prev&&typeof prev==='object'&&prev.image)throw Error('Already signed.');rr.cells[c.id]=value;});
  if(ok!==false){closeDialog();o.toast('Signed');}
 });
 (mode==='type'?name:cv).focus?.();
}
async function clearSignature(rowId,colId){
 const {s,r,c}=find(rowId,colId);if(!r||!c)return;
 if(!confirm(`Clear the signature in ${c.name}? This is recorded in the sheet History.`))return;
 const ok=await o.mutate(`Cleared signature in ${c.name}`,n=>{n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id).cells[c.id]='';});
 if(ok!==false){closeDialog();o.toast('Signature cleared');}
}
// Crop to the ink (plus a margin) and cap the size so the stored PNG stays small.
function trimCanvas(cv){
 const g=cv.getContext('2d'),{width:w,height:h}=cv,px=g.getImageData(0,0,w,h).data;let x0=w,y0=h,x1=-1,y1=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(px[(y*w+x)*4+3]>8){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
 if(x1<0)return cv.toDataURL('image/png');
 const m=8;x0=Math.max(0,x0-m);y0=Math.max(0,y0-m);x1=Math.min(w-1,x1+m);y1=Math.min(h-1,y1+m);
 const out=document.createElement('canvas');out.width=x1-x0+1;out.height=y1-y0+1;out.getContext('2d').drawImage(cv,x0,y0,out.width,out.height,0,0,out.width,out.height);return out.toDataURL('image/png');
}
function typedSignature(text){
 const cv=document.createElement('canvas'),g=cv.getContext('2d'),font='italic 44px "Snell Roundhand","Segoe Script","Brush Script MT","Apple Chancery",cursive';
 g.font=font;const w=Math.min(1200,Math.ceil(g.measureText(text).width)+24);cv.width=w;cv.height=72;g.font=font;g.fillStyle='#111';g.textBaseline='middle';g.fillText(text,12,38);return cv.toDataURL('image/png');
}

// ---- barcodes ----
function barcodeDialog(rowId,colId){
 const {s,r,c}=find(rowId,colId);if(!r||!c)return;const code=typeof raw(r,c)==='string'?raw(r,c):'',locked=r.locked||!canEdit(s);
 const d=openDialog(`${c.name} · ${o.title(s,r)}`,`<div class="field-qr-large" aria-live="polite">${code?qrMarkup(code,240):'<p class="hint">No code yet.</p>'}</div>${locked?`<p class="field-code-text">${esc(code)||'—'}</p>`:`<label class="field">Code<span class="field-inline"><input data-code type="text" value="${esc(code)}" spellcheck="false" autocomplete="off" placeholder="Scan or type a code">${btn('Scan','',`data-scan`,'secondary')}</span></label><p class="hint">USB and Bluetooth scanners type into this box. Camera scanning uses the browser's barcode reader where available.</p>`}`
  +foot(`${code?`<a class="secondary-button" download="${esc(code.replace(/[^\w.-]+/g,'_').slice(0,60)||'qr')}.svg" href="data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrMarkup(code,512))}">Download QR</a>`:''}<span class="tab-spacer"></span>${btn(locked?'Close':'Cancel','field-dialog-close')}${locked?'':btn('Save','',`data-save`,'primary')}`),'field-barcode-dialog');
 if(locked)return;
 const input=d.querySelector('[data-code]'),big=d.querySelector('.field-qr-large');
 input.addEventListener('input',()=>{const v=input.value.trim();big.innerHTML=v?qrMarkup(v,240):'<p class="hint">No code yet.</p>';});
 d.querySelector('[data-scan]').addEventListener('click',()=>startScan(d,v=>{input.value=v;input.dispatchEvent(new Event('input'));}));
 const save=async()=>{const v=input.value.trim();try{validateCell(c,v);}catch(e){o.toast(e.message);return;}if(v===code){closeDialog();return;}const ok=await o.mutate(`Edited ${c.name} in ${s.name}`,n=>{n.sheets.find(x=>x.id===s.id).rows.find(x=>x.id===r.id).cells[c.id]=v;});if(ok!==false)closeDialog();};
 d.querySelector('[data-save]').addEventListener('click',save);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();save();}});
 input.focus();input.select();
}
function scanDialog(onCode){
 const d=openDialog('Scan a code',`<label class="field">Code<input data-code type="text" spellcheck="false" autocomplete="off" placeholder="Scan or type a code"></label>`+foot(`${btn('Cancel','field-dialog-close')}<span class="tab-spacer"></span>${btn('Use code','',`data-use`,'primary')}`),'field-barcode-dialog');
 const input=d.querySelector('[data-code]'),use=()=>{const v=input.value.trim();if(!v)return o.toast('No code yet.');closeDialog();onCode(v);};
 d.querySelector('[data-use]').addEventListener('click',use);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();use();}});
 startScan(d,v=>{input.value=v;use();});input.focus();
}
let stream=null,scanTimer=0;
function stopCamera(){clearTimeout(scanTimer);scanTimer=0;if(stream){for(const t of stream.getTracks())t.stop();stream=null;}}
export const scanSupported=()=>typeof window!=='undefined'&&'BarcodeDetector' in window&&!!navigator.mediaDevices?.getUserMedia;
// Camera scanning with the BarcodeDetector API; otherwise the manual entry box (which scanners type into) stays.
async function startScan(d,onCode){
 const body=d.querySelector('.modal-body');d.querySelector('.field-scan')?.remove();
 const box=document.createElement('div');box.className='field-scan';body.prepend(box);
 if(!scanSupported()){box.innerHTML='<p class="hint">Camera scanning isn’t available in this browser. Type the code, or use a USB/Bluetooth scanner.</p>';d.querySelector('[data-code]')?.focus();return;}
 box.innerHTML='<video playsinline muted aria-label="Camera preview"></video><p class="hint">Point the camera at a QR code or barcode.</p>';
 try{
  const formats=await window.BarcodeDetector.getSupportedFormats?.().catch(()=>null);
  const detector=new window.BarcodeDetector(formats?.length?{formats}:undefined);
  stopCamera();stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
  const video=box.querySelector('video');video.srcObject=stream;await video.play();
  const tick=async()=>{if(!stream||!d.open)return stopCamera();try{const found=await detector.detect(video);const hit=found.find(x=>x.rawValue);if(hit){stopCamera();box.remove();onCode(hit.rawValue);return;}}catch{}scanTimer=setTimeout(tick,250);};
  tick();
 }catch(e){stopCamera();box.innerHTML=`<p class="hint">Couldn’t start the camera (${esc(e.message||e.name||'blocked')}). Type the code instead.</p>`;d.querySelector('[data-code]')?.focus();}
}

// Report footer: totals for hours columns (hook in app.js reportsPage()).
export function hoursFooter(totals){return totals.length?`<div class="field-report-totals">${totals.map(t=>`<span>${esc(t.column)} total <b>${esc(formatHours(t.total,'hmm'))}</b> <small>(${esc(formatHours(t.total,'decimal'))} h)</small></span>`).join('')}</div>`:'';}
export {formatTime};
