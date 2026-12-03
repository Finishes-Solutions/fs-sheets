// v0.15 viewer: the HTML page every converted preview is served as (ported from AMP's src/lib/preview/html.ts).
// It runs no script and is shown in a sandboxed frame with PREVIEW_CSP, so everything it needs is inline.
const ESCAPES={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>ESCAPES[c]);
/** Only colors we built ourselves reach CSS, but check anyway: a bad value can't break out of a style. */
export const cssColor=hex=>hex&&/^[0-9a-f]{6}$/i.test(hex)?`#${hex}`:null;

/** Monochrome desk (AGENTS.md): documents sit on a charcoal backdrop that matches the viewer around the frame. */
// Office's Calibri text is drawn in Carlito (metric-compatible) when installed, else the system font. Calibri itself is
// not asked for: many Macs carry only some of its faces (e.g. Calibri Bold), which mixes fonts within a paragraph.
const FONT_FACES=[['400','normal','Carlito'],['700','normal','Carlito Bold'],['400','italic','Carlito Italic'],['700','italic','Carlito Bold Italic']].map(([w,s,a])=>`@font-face{font-family:"Doc Sans";src:local("${a}");font-weight:${w};font-style:${s}}`).join('')+`@font-face{font-family:"Doc Sans Light";src:local("Carlito");font-weight:400}`;
export const DOC_FONT='"Doc Sans",Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif';
const BASE_CSS=FONT_FACES+`
*,*::before,*::after{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;background:#1c1c1c;color:#1d1d1d;font:14px/1.55 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
::selection{background:#d4d4d4}
.preview-note{max-width:60rem;margin:12px auto;padding:8px 12px;border-radius:8px;background:#f1f1f1;color:#3a3a3a;font-size:13px;border:1px solid #dcdcdc}
.preview-error{max-width:32rem;margin:15vh auto;padding:28px;text-align:center;background:#fff;border-radius:12px;color:#333}
.preview-error p{margin:4px 0}
`;

export function page(title,css,body){
 // `base target` sends links out of the frame into a new tab instead of loading them inside it.
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><title>${esc(title)}</title><style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}

/** Shown inside the frame when a file can't be read, so the viewer still says what to do next. */
export const errorPage=title=>page(title,'',`<div class="preview-error"><p><strong>This file can’t be shown here.</strong></p><p>It may be damaged or use features the preview doesn’t read. Download it to open it on your computer.</p></div>`);

// ---- Sanitizer -------------------------------------------------------------------------------------------
// An allowlist pass for HTML produced from documents (mammoth, marked). Their output is well-formed, so a
// tag-level filter is enough: unknown tags are dropped (their text kept, except inside script-like elements),
// attributes outside the list are removed, links keep only http(s)/mailto/#anchors, images only data: rasters.
const ALLOWED_TAGS=new Set(['a','abbr','b','blockquote','br','caption','code','col','colgroup','dd','del','details','div','dl','dt','em','figcaption','figure','h1','h2','h3','h4','h5','h6','hr','i','img','input','ins','kbd','li','mark','ol','p','pre','q','s','samp','small','span','strong','sub','summary','sup','table','tbody','td','tfoot','th','thead','tr','u','ul']);
const DROP_WITH_CONTENT=new Set(['script','style','iframe','object','embed','noscript','template','svg','math','textarea','select','title','head','frame','frameset','applet','xmp','plaintext','noembed']);
const ALLOWED_ATTRS={'*':['class','id','title','lang','dir'],a:['href','rel','target','name'],img:['src','alt','width','height'],td:['colspan','rowspan','align'],th:['colspan','rowspan','align','scope'],ol:['start','type'],col:['span'],input:['type','checked','disabled'],details:['open']};
const SAFE_HREF=/^(https?:|mailto:|#)/i,SAFE_SRC=/^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
const attrRe=/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const decode=s=>s.replace(/&#x([0-9a-f]+);?/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\d+);?/g,(_,d)=>String.fromCodePoint(Number(d))).replace(/&(colon|tab|newline);/gi,(_,n)=>({colon:':',tab:'\t',newline:'\n'})[n.toLowerCase()]).replace(/&amp;/g,'&');
function cleanAttrs(tag,raw){
 const ok=new Set([...ALLOWED_ATTRS['*'],...(ALLOWED_ATTRS[tag]||[])]),out=[];
 for(const m of raw.matchAll(attrRe)){
  const name=m[1].toLowerCase(),value=m[2]??m[3]??m[4]??'';
  if(!ok.has(name)||name.startsWith('on'))continue;
  const plain=decode(value).replace(/[\u0000- \u007f-\u009f]/g,'');
  if(name==='href'&&!SAFE_HREF.test(plain))continue;
  if(name==='src'&&!SAFE_SRC.test(value))continue;
  if(name==='type'&&tag==='input'&&value!=='checkbox')continue;
  out.push(` ${name}="${esc(decode(value))}"`);
 }
 if(tag==='input'&&!out.some(a=>a.startsWith(' disabled')))out.push(' disabled');
 if(tag==='a'&&out.some(a=>a.startsWith(' href="http')||a.startsWith(' href="mailto')))out.push(' rel="noopener noreferrer"');
 return [...new Set(out)].join('');
}
export function sanitizeHtml(html){
 let out='',dropping=null,i=0;const s=String(html??'');
 const tagRe=/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>|<\?[\s\S]*?(?:\?>|$)|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
 for(const m of s.matchAll(tagRe)){
  const text=s.slice(i,m.index);i=m.index+m[0].length;
  if(!dropping)out+=text.replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const name=(m[1]||'').toLowerCase(),closing=m[0][1]==='/';
  if(!name)continue;// comments, doctypes, processing instructions
  if(dropping){if(closing&&name===dropping)dropping=null;continue;}
  if(DROP_WITH_CONTENT.has(name)){if(!closing&&!/\/>$/.test(m[0]))dropping=name;continue;}
  if(!ALLOWED_TAGS.has(name))continue;
  out+=closing?`</${name}>`:`<${name}${cleanAttrs(name,m[2]||'')}>`;
 }
 if(!dropping)out+=s.slice(i).replace(/</g,'&lt;').replace(/>/g,'&gt;');
 return out;
}
