// v0.15 viewer: Word (.docx) preview (ported from AMP's src/lib/preview/docx.ts). mammoth turns the document into
// plain semantic HTML (headings, lists, tables, emphasis, pictures), which is sanitized and set on a white page.
import mammoth from 'mammoth';
import {imageType} from './ooxml.mjs';
import {page,sanitizeHtml,DOC_FONT} from './html.mjs';

const STYLE_MAP=["p[style-name='Title'] => h1.doc-title:fresh","p[style-name='Subtitle'] => p.doc-subtitle:fresh","p[style-name='Quote'] => blockquote:fresh","p[style-name='Intense Quote'] => blockquote:fresh","u => u","strike => s"];

const CSS=`
.doc{max-width:816px;margin:28px auto;padding:72px 84px;background:#fff;border-radius:2px;box-shadow:0 1px 3px rgba(0,0,0,.3),0 8px 28px rgba(0,0,0,.25);font:15px/1.6 ${DOC_FONT};overflow-wrap:break-word;color:#1d1d1d}
@media (max-width:860px){.doc{margin:0;padding:28px 22px;border-radius:0;box-shadow:none;min-height:100vh}}
.doc h1,.doc h2,.doc h3,.doc h4,.doc h5,.doc h6{line-height:1.25;margin:1.3em 0 .45em;color:#111;font-weight:650;letter-spacing:-.01em}
.doc h1{font-size:1.8em}.doc h2{font-size:1.4em}.doc h3{font-size:1.2em}.doc h4,.doc h5,.doc h6{font-size:1em}
.doc h1.doc-title{font-size:2.3em;margin-top:0;letter-spacing:-.02em}
.doc .doc-subtitle{font-size:1.2em;color:#666;margin-top:-.2em}
.doc p{margin:0 0 .75em}
.doc ul,.doc ol{margin:0 0 .75em;padding-left:1.8em}
.doc li{margin:.15em 0}
.doc blockquote{margin:0 0 .9em;padding:.2em 0 .2em 1em;border-left:3px solid #cfcfcf;color:#444}
.doc table{border-collapse:collapse;margin:.4em 0 1.1em;max-width:100%}
.doc td,.doc th{border:1px solid #cfcfcf;padding:5px 9px;vertical-align:top;text-align:left}
.doc tr:first-child td{background:#f4f4f4;font-weight:600}
.doc td p:last-child,.doc th p:last-child{margin-bottom:0}
.doc img{max-width:100%;height:auto;border-radius:2px}
.doc a{color:#111;text-underline-offset:2px}
.doc sup a{text-decoration:none}
.doc-empty{color:#888;text-align:center;font-style:italic}
`;

/** Links only to the web or email; in-document anchors (footnotes, bookmarks) stay in the frame. */
const anchorsInFrame=html=>html.replace(/<a href="#/g,'<a target="_self" href="#');

export async function docxToHtml(data,title){
 const {value}=await mammoth.convertToHtml({buffer:data},{styleMap:STYLE_MAP,convertImage:mammoth.images.imgElement(async image=>{
  const type=image.contentType&&imageType(`x.${image.contentType.split('/').pop()}`)&&image.contentType!=='image/svg+xml'?image.contentType:null;
  if(!type)return {src:'',alt:'Picture that can’t be shown here'};
  return {src:`data:${type};base64,${await image.read('base64')}`};
 })});
 const body=value.trim()?anchorsInFrame(sanitizeHtml(value)):'<p class="doc-empty">This document is empty.</p>';
 return page(title,CSS,`<article class="doc">${body}</article>`);
}
