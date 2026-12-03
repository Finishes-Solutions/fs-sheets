// v0.15 viewer: Markdown preview. marked renders GitHub-flavoured Markdown; raw HTML in the file is shown as text
// (never as markup), and the result goes through the same allowlist sanitizer as Word documents.
import {Marked} from 'marked';
import {esc,page,sanitizeHtml} from './html.mjs';

const md=new Marked({gfm:true,breaks:false,async:false});
md.use({renderer:{
 html({text}){return esc(text);},// raw <script>, <img onerror>… in a .md file stay visible text
 image({href,title,text}){return /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(href||'')?`<img src="${esc(href)}" alt="${esc(text)}"${title?` title="${esc(title)}"`:''}>`:`<span class="md-img" title="${esc(href)}">${esc(text||'Image')}</span>`;},
}});

const CSS=`
body{background:#1c1c1c}
.md{max-width:820px;margin:28px auto;padding:56px 64px;background:#fff;border-radius:10px;box-shadow:0 1px 3px rgba(0,0,0,.3),0 8px 28px rgba(0,0,0,.25);font:15px/1.65 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;color:#1d1d1d;overflow-wrap:break-word}
@media (max-width:860px){.md{margin:0;padding:24px 20px;border-radius:0;box-shadow:none;min-height:100vh}}
.md>:first-child{margin-top:0}
.md h1,.md h2,.md h3,.md h4,.md h5,.md h6{margin:1.5em 0 .5em;line-height:1.25;font-weight:650;color:#111;letter-spacing:-.01em}
.md h1{font-size:2em;padding-bottom:.3em;border-bottom:1px solid #e6e6e6;letter-spacing:-.02em}
.md h2{font-size:1.45em;padding-bottom:.25em;border-bottom:1px solid #eee}
.md h3{font-size:1.2em}.md h4{font-size:1.05em}
.md p,.md ul,.md ol,.md blockquote,.md pre,.md table{margin:0 0 1em}
.md ul,.md ol{padding-left:1.7em}
.md li{margin:.2em 0}
.md li>input{margin:0 .45em 0 -1.3em;vertical-align:-1px;accent-color:#171717}
.md ul:has(>li>input){list-style:none}
.md a{color:#111;text-underline-offset:2px}
.md blockquote{padding:.1em 1em;border-left:3px solid #d4d4d4;color:#555}
.md code{font:.88em/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#f3f3f3;border:1px solid #e8e8e8;border-radius:5px;padding:.1em .35em}
.md pre{background:#f6f6f6;border:1px solid #e6e6e6;border-radius:8px;padding:14px 16px;overflow:auto}
.md pre code{background:none;border:0;padding:0;font-size:.86em;white-space:pre}
.md table{border-collapse:collapse;display:block;overflow:auto;max-width:100%}
.md th,.md td{border:1px solid #dedede;padding:6px 12px;text-align:left}
.md th{background:#f5f5f5;font-weight:600}
.md tr:nth-child(2n) td{background:#fafafa}
.md hr{border:0;border-top:1px solid #e3e3e3;margin:2em 0}
.md img{max-width:100%}
.md .md-img{display:inline-block;padding:2px 8px;border:1px dashed #c4c4c4;border-radius:6px;color:#666;font-size:.9em}
`;

export const markdownBody=text=>sanitizeHtml(md.parse(String(text??'')));
export function markdownToHtml(data,title){
 const text=Buffer.isBuffer(data)?data.toString('utf8'):String(data??'');
 return page(title,CSS,`<article class="md">${markdownBody(text.replace(/^﻿/,''))||'<p style="color:#888">This file is empty.</p>'}</article>`);
}
