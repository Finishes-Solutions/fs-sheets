import {pgEnv} from './helpers/pg.mjs';// v0.15 J: Postgres per test
// v0.15 viewer: preview converters (golden snippets + sanitization), data helpers, file-kind detection, the stub
// store and GET /api/files/:id/preview (in-process and through server.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {makeDocx,makePptx,makeXlsx} from './helpers/ooxml-fixtures.mjs';
import {sanitizeHtml,esc} from '../lib/file-preview/html.mjs';
import {docxToHtml} from '../lib/file-preview/docx.mjs';
import {pptxToHtml} from '../lib/file-preview/pptx.mjs';
import {xlsxToHtml} from '../lib/file-preview/xlsx.mjs';
import {markdownToHtml,markdownBody} from '../lib/file-preview/markdown.mjs';
import {parseCsv,detectDelimiter,csvPreview,textPreview,jsonPreview,decodeText,looksBinary} from '../lib/file-preview/data.mjs';
import {renderPreview,buildPreview,buildHtmlPreview,PREVIEW_CSP} from '../lib/file-preview/index.mjs';
import {handleFilePreview} from '../lib/file-preview/http.mjs';
import {createStubStore,stubId} from '../lib/file-store-stub.mjs';
import {fileKind,typeLabel,formatSize,extOf,fileUrl,codeLanguage} from '../lib/file-kind.mjs';

// No executable markup may survive: no script/iframe/object/style elements, no on* handlers, no javascript: URLs.
const assertInert=page=>{
 const html=page.includes('<body>')?page.slice(page.indexOf('<body>')):page;// our own page shell (meta, base, style) is trusted
 assert.doesNotMatch(page,/<script/i,'no script anywhere');
 assert.doesNotMatch(html,/<\s*(script|iframe|object|embed|link|meta|base|form)\b/i,'dangerous element');
 assert.doesNotMatch(html,/<[^>]+\son[a-z]+\s*=/i,'event handler attribute');
 assert.doesNotMatch(html,/(href|src)\s*=\s*["']?\s*(javascript|vbscript|data:text)/i,'script URL');
};

test('sanitizeHtml keeps document markup and removes everything executable',()=>{
 const dirty=`<h1 class="t" onclick="x()">Title</h1><p style="color:red">a<script>alert(1)</script>b</p><img src="x" onerror="alert(2)"><img src="data:image/png;base64,iVBORw0KGgo=" alt="ok"><a href="javascript:alert(3)">j</a><a href="JaVa&#115;cript:alert(4)">k</a><a href=" https://example.com/?a=1&amp;b=2">w</a><iframe src="https://evil"></iframe><svg><script>alert(5)</script></svg><style>body{}</style><table><tr><td colspan="2" onmouseover="y">c</td></tr></table><!-- <script>x</script> --><input type="text" value="v"><input type="checkbox" checked>`;
 const out=sanitizeHtml(dirty);assertInert(out);
 assert.match(out,/<h1 class="t">Title<\/h1>/);
 assert.match(out,/<p>ab<\/p>/,'script content dropped, style attribute removed');
 assert.match(out,/<img alt="ok" src="data:image\/png;base64,iVBORw0KGgo="|<img src="data:image\/png;base64,iVBORw0KGgo=" alt="ok">/);
 assert.doesNotMatch(out,/src="x"/);
 assert.match(out,/<a>j<\/a><a>k<\/a>/);
 assert.doesNotMatch(out,/<svg|<style|alert\(5\)/);
 assert.match(out,/<td colspan="2">c<\/td>/);
 assert.doesNotMatch(out,/type="text"/);
 assert.match(out,/<input type="checkbox" checked="" disabled>/);
 assert.equal(sanitizeHtml('a < b > c'),'a &lt; b &gt; c');
});

test('docx → sanitized HTML page with headings, emphasis, tables and safe links',async()=>{
 const html=await docxToHtml(await makeDocx(),'Report <1>.docx');
 assertInert(html);
 assert.match(html,/<title>Report &lt;1&gt;\.docx<\/title>/);
 assert.match(html,/<article class="doc"><h1>Site report<\/h1><p>Pour done\. <strong>No incidents\.<\/strong><\/p>/);
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/,'text that looks like markup stays text');
 assert.match(html,/<a>bad link<\/a>/,'javascript: link loses its href');
 assert.match(html,/<a href="https:\/\/example\.com\/a\?b=1" rel="noopener noreferrer">good link<\/a>/);
 assert.match(html,/<table><tr><td><p>Trade<\/p><\/td><td><p>Hours<\/p><\/td><\/tr><tr><td><p>Concrete<\/p><\/td><td><p>112<\/p><\/td><\/tr><\/table>/);
 assert.match(html,/<base target="_blank">/);
});

test('pptx → one figure per slide, shapes placed in %, charts flagged, text escaped',async()=>{
 const html=await pptxToHtml(await makePptx(),'Deck');
 assertInert(html);
 assert.equal((html.match(/<figure class="slide-wrap">/g)||[]).length,2);
 assert.match(html,/<figcaption>Slide 1<\/figcaption>/);
 assert.match(html,/left:5%;top:4\.005%;width:90%;height:16\.667%/);
 assert.match(html,/background:#262626/);
 assert.match(html,/color:#ffffff;font-weight:700">Harbor View<\/span>/);
 assert.match(html,/border-radius:50%/,'ellipse');
 assert.match(html,/>•<\/span><span style="[^"]*">Topped out &lt;script&gt;x\(\)&lt;\/script&gt;<\/span>/);
 assert.match(html,/<div class="sp missing"[^>]*><span>Chart<\/span><\/div>/);
 assert.match(html,/This slide has a chart the preview doesn’t draw|This slide has a chart the preview doesn't draw/);
 assert.match(html,/\.slide\{aspect-ratio:9144000\/6858000\}/);
});

test('xlsx → sheet tabs, number formats, cached formula values with the formula as a tooltip',async()=>{
 const html=await xlsxToHtml(await makeXlsx(),'Budget');
 assertInert(html);
 assert.match(html,/<input type="radio" name="sheet" id="s0" checked><input type="radio" name="sheet" id="s1">/);
 assert.match(html,/<label for="s0">Budget<\/label><label for="s1">Sched&lt;ule&gt;<\/label>/);
 assert.match(html,/<td>&lt;b onclick=x&gt;Concrete<\/td>/,'shared strings are escaped');
 assert.match(html,/<td style="text-align:right">1234\.5<\/td>/);
 assert.match(html,/<td class="f" title="=SUM\(B2:B2\)" style="font-weight:600;text-align:right">\$1,234\.50<\/td>/);
 assert.match(html,/<td>Foundations<\/td><td style="text-align:center">TRUE<\/td>/);
});

test('markdown → GFM rendered, raw HTML shown as text, unsafe links dropped',()=>{
 const md='# Notes\n\n| A | B |\n|---|--:|\n| x | 1 |\n\n- [x] done\n- [ ] todo\n\n```js\nconst a = "<b>";\n```\n\n<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n[ok](https://example.com) [bad](javascript:alert(3)) ![pic](https://example.com/p.png)\n';
 const body=markdownBody(md);assertInert(body);
 assert.match(body,/<h1>Notes<\/h1>/);
 assert.match(body,/<th>A<\/th>\n<th align="right">B<\/th>/);
 assert.match(body,/<li><input checked="" disabled="" type="checkbox"> done<\/li>/);
 assert.match(body,/<pre><code class="language-js">const a = &quot;&lt;b&gt;&quot;;\n<\/code><\/pre>/);
 assert.match(body,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.match(body,/<a href="https:\/\/example\.com" rel="noopener noreferrer">ok<\/a>/);
 assert.match(body,/<a>bad<\/a>/);
 assert.match(body,/<span class="md-img" title="https:\/\/example\.com\/p\.png">pic<\/span>/,'remote images are not loaded');
 assert.match(markdownToHtml(Buffer.from('﻿hi'),'n.md'),/<article class="md"><p>hi<\/p>/);
});

test('a damaged Office file gives the error page, not an exception',async()=>{
 const out=await renderPreview('docx',Buffer.from('not a zip'),'Broken.docx');
 assert.equal(out.ok,false);assert.match(out.html,/This file can’t be shown here/);
 assert.equal((await renderPreview('xlsx',await makeDocx(),'x.xlsx')).ok,false);
});

test('CSV parsing: quotes, embedded newlines, delimiters, truncation',()=>{
 assert.deepEqual(parseCsv('a,b\n"x, y","say ""hi"""\n"multi\nline",3\n').rows,[['a','b'],['x, y','say "hi"'],['multi\nline','3']]);
 assert.deepEqual(parseCsv('a;b\r\n1;2',';').rows,[['a','b'],['1','2']]);
 assert.equal(detectDelimiter('a;b;c\n1;2;3\n'),';');
 assert.equal(detectDelimiter('a\tb\n1\t2\n'),'\t');
 assert.equal(detectDelimiter('a,b\n1,2','x.tsv'),'\t');
 const big=Array.from({length:30},(_,i)=>`${i},x`).join('\n');
 const p=parseCsv(big,',',{maxRows:10});assert.equal(p.rows.length,10);assert.equal(p.truncated,true);
 const c=csvPreview(Buffer.from('h1,h2\n1,2\n'),'t.csv');assert.equal(c.kind,'csv');assert.equal(c.cols,2);assert.equal(c.truncated,false);
});

test('text and JSON helpers: encodings, binary detection, invalid JSON falls back to text',()=>{
 assert.equal(decodeText(Buffer.from([0xef,0xbb,0xbf,0x68,0x69])),'hi');
 assert.equal(decodeText(Buffer.from([0xff,0xfe,0x68,0,0x69,0])),'hi');
 assert.equal(looksBinary(Buffer.from([1,2,0,4])),true);assert.equal(looksBinary(Buffer.from('plain text\n')),false);
 assert.deepEqual(textPreview(Buffer.from('a\nb\nc')),{kind:'text',language:null,text:'a\nb\nc',lines:3,truncated:false});
 assert.equal(textPreview(Buffer.from([0,1,2])).kind,'file');
 const j=jsonPreview(Buffer.from('{"a":[1,2],"b":null}'));assert.equal(j.kind,'json');assert.deepEqual(j.value,{a:[1,2],b:null});assert.match(j.text,/\n  "a": \[/);
 const bad=jsonPreview(Buffer.from('{oops'));assert.equal(bad.kind,'text');assert.match(bad.note,/isn’t valid JSON/);
});

test('fileKind picks the renderer from extension and MIME',()=>{
 const k=(name,mime='')=>fileKind({name,mime});
 assert.equal(k('photo.JPG'),'image');assert.equal(k('a.webp'),'image');assert.equal(k('logo.svg'),'image');assert.equal(k('blob','image/png'),'image');
 assert.equal(k('spec.pdf'),'pdf');assert.equal(k('x','application/pdf'),'pdf');
 assert.equal(k('r.docx'),'docx');assert.equal(k('d.pptx'),'pptx');assert.equal(k('b.xlsx'),'xlsx');assert.equal(k('b.xlsm'),'xlsx');
 assert.equal(k('README.md'),'markdown');assert.equal(k('notes','text/markdown'),'markdown');
 assert.equal(k('a.csv'),'csv');assert.equal(k('a.tsv'),'csv');assert.equal(k('a.json'),'json');assert.equal(k('x','application/json'),'json');
 assert.equal(k('a.txt'),'text');assert.equal(k('x','text/plain'),'text');assert.equal(k('run.py'),'code');assert.equal(k('Dockerfile'),'code');assert.equal(k('a.html','text/html'),'code');
 assert.equal(k('clip.mp4'),'video');assert.equal(k('clip.mov'),'video');assert.equal(k('x','video/webm'),'video');
 assert.equal(k('memo.mp3'),'audio');assert.equal(k('memo.m4a'),'audio');assert.equal(k('x','audio/mpeg'),'audio');
 for(const n of ['plan.dwg','model.rvt','set.zip','old.doc','old.xls','scan.tiff','pic.heic','tool.exe','noext'])assert.equal(k(n),'file',n);
 assert.equal(k('plan.dwg','image/vnd.dwg'),'file','DWG never previews');
 assert.equal(k('a.png','application/octet-stream'),'image','extension beats a generic MIME');
 assert.equal(extOf('a/b/c.tar.GZ'),'gz');assert.equal(codeLanguage('x.ts'),'TypeScript');
 assert.equal(typeLabel({name:'plan.dwg'}),'AutoCAD drawing');assert.equal(typeLabel({name:'a.jpg'}),'JPEG image');assert.equal(typeLabel({name:'r.docx'}),'Word document');assert.equal(typeLabel({name:'x.py'}),'Python file');assert.equal(typeLabel({name:'z.qqq'}),'QQQ file');
 assert.equal(formatSize(0),'0 B');assert.equal(formatSize(1536),'1.5 KB');assert.equal(formatSize(5*1024*1024),'5 MB');assert.equal(formatSize(123.4*1024*1024),'123 MB');assert.equal(formatSize(undefined),'');
 assert.equal(fileUrl({id:'a b'}),'/api/files/a%20b');assert.equal(fileUrl({id:'x'},true),'/api/files/x?download=1');assert.equal(fileUrl({id:'x',data:'data:image/png;base64,AA'}),'data:image/png;base64,AA');
});

async function sampleDir(){
 const dir=await mkdtemp(path.join(os.tmpdir(),'sheets-viewer-'));
 await writeFile(path.join(dir,'report.docx'),await makeDocx());
 await writeFile(path.join(dir,'deck.pptx'),await makePptx());
 await writeFile(path.join(dir,'budget.xlsx'),await makeXlsx());
 await writeFile(path.join(dir,'notes.md'),'# Hi\n\n<script>alert(1)</script>\n');
 await writeFile(path.join(dir,'log.csv'),'a,b\n1,2\n');
 await writeFile(path.join(dir,'cfg.json'),'{"k":[1,2,3]}');
 await writeFile(path.join(dir,'run.py'),'print("hi")\n');
 await writeFile(path.join(dir,'pic.png'),Buffer.from('89504e470d0a1a0a0000','hex'));
 await writeFile(path.join(dir,'plan.dwg'),Buffer.from('AC1032'));
 await writeFile(path.join(dir,'manifest.json'),JSON.stringify([{name:'report.docx',createdBy:'Maria',createdAt:'2026-11-18T09:00:00Z',sheetId:'sheet-secret'}]));
 return dir;
}

test('stub store: stat, ranged reads, preview cache, put',async()=>{
 const dir=await sampleDir();try{
  const s=createStubStore(dir),id=stubId('log.csv');
  const st=await s.stat(id);assert.equal(st.name,'log.csv');assert.equal(st.mime,'text/csv');assert.equal(st.size,8);
  assert.equal((await s.stat(stubId('report.docx'))).createdBy,'Maria');
  const chunks=[];for await(const c of await s.openRead(id,{start:2,end:4}))chunks.push(c);assert.equal(Buffer.concat(chunks).toString(),'b\n1');
  await assert.rejects(s.openRead('nope'),{name:'StoredFileMissingError'});
  assert.equal(await s.cachedPreview(id,'k'),null);await s.cachePreview(id,'k',Buffer.from('v'));assert.equal((await s.cachedPreview(id,'k')).toString(),'v');
  const put=await s.put({name:'new.txt',by:'Sam'},Readable.from([Buffer.from('hello')]));assert.equal(put.size,5);assert.equal((await s.stat(put.id)).createdBy,'Sam');
  assert.equal((await s.list()).length,10);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('buildPreview / buildHtmlPreview per kind, cached through the store',async()=>{
 const dir=await sampleDir();try{
  const s=createStubStore(dir),get=async n=>s.stat(stubId(n));
  assert.deepEqual(await buildPreview(s,await get('report.docx')).then(p=>[p.kind,p.html,p.src]),['docx',true,`/api/files/${stubId('report.docx')}/preview?format=html`]);
  assert.deepEqual(await buildPreview(s,await get('pic.png')).then(p=>[p.kind,p.stream]),['image',true]);
  assert.equal((await buildPreview(s,await get('plan.dwg'))).kind,'file');
  const csv=await buildPreview(s,await get('log.csv'));assert.deepEqual(csv.rows,[['a','b'],['1','2']]);
  assert.ok(await s.cachedPreview(stubId('log.csv'),'data-v1'),'data preview cached');
  const js=await buildPreview(s,await get('cfg.json'));assert.deepEqual(js.value,{k:[1,2,3]});
  const py=await buildPreview(s,await get('run.py'));assert.equal(py.kind,'code');assert.equal(py.language,'Python');
  const h=await buildHtmlPreview(s,await get('notes.md'));assert.equal(h.ok,true);assertInert(h.html);
  const again=await buildHtmlPreview(s,await get('notes.md'));assert.equal(again.cached,true);assert.equal(again.html,h.html);
  for(const n of ['report.docx','deck.pptx','budget.xlsx'])assertInert((await buildHtmlPreview(s,await get(n))).html);
  assert.equal(await buildHtmlPreview(s,await get('log.csv')),null);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('handleFilePreview: JSON, HTML with the strict CSP, ETag, permissions, stub bytes with Range',async()=>{
 const dir=await sampleDir();const store=createStubStore(dir);let allow=sheet=>sheet!=='sheet-secret';
 const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://x');if(!await handleFilePreview(req,res,url,{store,canView:id=>allow(id)})){res.writeHead(418);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const B=`http://127.0.0.1:${server.address().port}`;
 try{
  let r=await fetch(`${B}/api/files/${stubId('log.csv')}/preview`);assert.equal(r.status,200);const j=await r.json();assert.equal(j.kind,'csv');assert.equal(j.name,'log.csv');
  const etag=r.headers.get('etag');assert.ok(etag);
  r=await fetch(`${B}/api/files/${stubId('log.csv')}/preview`,{headers:{'If-None-Match':etag}});assert.equal(r.status,304);
  r=await fetch(`${B}/api/files/${stubId('budget.xlsx')}/preview?format=html`);assert.equal(r.status,200);
  assert.equal(r.headers.get('content-security-policy'),PREVIEW_CSP);assert.match(PREVIEW_CSP,/default-src 'none'/);assert.match(PREVIEW_CSP,/sandbox/);assert.doesNotMatch(PREVIEW_CSP,/script-src|allow-scripts|allow-same-origin/);
  assert.match(r.headers.get('content-type'),/^text\/html/);assert.match(await r.text(),/<label for="s1">/);
  r=await fetch(`${B}/api/files/${stubId('report.docx')}/preview`);assert.equal(r.status,404,'no view access to the sheet → 404');
  allow=()=>true;r=await fetch(`${B}/api/files/${stubId('report.docx')}/preview`);assert.equal(r.status,200);
  r=await fetch(`${B}/api/files/nope/preview`);assert.equal(r.status,404);
  r=await fetch(`${B}/api/files/${stubId('log.csv')}/preview?format=html`);assert.equal(r.status,400);
  r=await fetch(`${B}/api/files/${stubId('log.csv')}`,{headers:{Range:'bytes=0-2'}});assert.equal(r.status,206);assert.equal(await r.text(),'a,b');assert.equal(r.headers.get('content-range'),'bytes 0-2/8');assert.equal(r.headers.get('accept-ranges'),'bytes');
  r=await fetch(`${B}/api/files/${stubId('log.csv')}?download=1`);assert.match(r.headers.get('content-disposition'),/^attachment; filename="log\.csv"/);
  r=await fetch(`${B}/api/files/${stubId('notes.md')}`);assert.equal(r.headers.get('content-type'),'application/octet-stream','active types are never served inline');
  r=await fetch(`${B}/api/files/${stubId('log.csv')}`,{headers:{Range:'bytes=99-'}});assert.equal(r.status,416);
  r=await fetch(`${B}/api/other`);assert.equal(r.status,418,'other routes pass through');
 }finally{server.close();await rm(dir,{recursive:true,force:true});}
});

test('server.mjs hook: preview endpoint, raw stub bytes and the viewer modules are served',async()=>{
 const dir=await sampleDir(),db=await mkdtemp(path.join(os.tmpdir(),'sheets-viewer-db-')),port=String(45000+Math.floor(Math.random()*999));
 const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:port,...pgEnv(path.join(db,'db.sqlite')),SHEETS_AUTO_BACKUP:'0',SHEETS_FILE_STUB_DIR:dir},stdio:['ignore','pipe','pipe']});
 let err='';proc.stderr.on('data',b=>err+=b);
 try{
  await new Promise((ok,bad)=>{const t=setTimeout(()=>bad(Error('timeout '+err)),10000);proc.stdout.on('data',b=>{if(String(b).includes('sheets is ready')){clearTimeout(t);ok();}});proc.on('exit',c=>{clearTimeout(t);bad(Error('exit '+c+err));});});
  const B=`http://127.0.0.1:${port}`;
  let r=await fetch(`${B}/api/files/${stubId('deck.pptx')}/preview`);assert.equal(r.status,200);assert.equal((await r.json()).kind,'pptx');
  r=await fetch(`${B}/api/files/${stubId('deck.pptx')}/preview?format=html`);assert.equal(r.headers.get('content-security-policy'),PREVIEW_CSP);assertInert(await r.text());
  r=await fetch(`${B}/api/files/${stubId('pic.png')}`,{headers:{Range:'bytes=0-3'}});assert.equal(r.status,206);
  for(const f of ['/lib/file-kind.mjs','/file-viewer.mjs','/file-viewer.css','/node_modules/pdfjs-dist/build/pdf.min.mjs','/node_modules/pdfjs-dist/build/pdf.worker.min.mjs']){r=await fetch(B+f);assert.equal(r.status,200,f);await r.arrayBuffer();}
  r=await fetch(`${B}/node_modules/pdfjs-dist/package.json`);assert.ok([403,404].includes(r.status),'only the two pdf.js builds are whitelisted');
 }finally{proc.kill('SIGTERM');await once(proc,'exit').catch(()=>{});await rm(dir,{recursive:true,force:true});await rm(db,{recursive:true,force:true});}
});

test('the viewer module only uses the files API and the shared kind detection',async()=>{
 const src=await readFile(new URL('../public/file-viewer.mjs',import.meta.url),'utf8');
 assert.match(src,/export function openFileViewer\(files,index=0,opts=\{\}\)/);
 assert.match(src,/from '\/lib\/file-kind\.mjs'/);
 assert.match(src,/sandbox','allow-popups allow-popups-to-escape-sandbox'/);
 assert.doesNotMatch(src,/allow-scripts|allow-same-origin/);
 for(const k of ['image','pdf','docx','pptx','xlsx','markdown','text','code','csv','json','video','audio','file'])assert.match(src,new RegExp(`\\b${k}:render`),k);
 assert.equal(esc('<a href="x">'),'&lt;a href=&quot;x&quot;&gt;');
});
