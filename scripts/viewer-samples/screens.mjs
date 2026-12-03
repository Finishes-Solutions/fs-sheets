// v0.15 viewer: screenshots of every renderer for docs/screens/viewer/ (dev only).
//   1. node scripts/viewer-samples/make.mjs <dir>   (+ video.mjs for the MP4)
//   2. DB_PATH=<tmp>/x.sqlite PORT=45123 SHEETS_FILE_STUB_DIR=<dir> node server.mjs
//   3. PLAYWRIGHT=…/playwright/index.mjs node scripts/viewer-samples/screens.mjs <dir> http://localhost:45123
import {readFile,readdir,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {stubId,mimeFor} from '../../lib/file-store-stub.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT||'playwright');
const here=path.dirname(fileURLToPath(import.meta.url));
const dir=path.resolve(process.argv[2]),base=process.argv[3]||'http://localhost:45123',shots=path.join(here,'../../docs/screens/viewer');
await mkdir(shots,{recursive:true});
let manifest=[];try{manifest=JSON.parse(await readFile(path.join(dir,'manifest.json'),'utf8'));}catch{}
const meta=new Map(manifest.map(m=>[m.name,m]));
const {statSync}=await import('node:fs');
const files=(await readdir(dir)).filter(n=>!n.startsWith('.')&&n!=='manifest.json').sort().map(name=>({id:stubId(name),name,mime:mimeFor(name),size:statSync(path.join(dir,name)).size,createdBy:meta.get(name)?.createdBy||'Sample files',createdAt:meta.get(name)?.createdAt||null}));
const only=process.env.ONLY?new RegExp(process.env.ONLY):null;
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome'});
const errors=[];
async function session(viewport){const ctx=await browser.newContext({viewport,deviceScaleFactor:2,colorScheme:'light',hasTouch:viewport.width<800,isMobile:viewport.width<800});const page=await ctx.newPage();page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});await page.goto(base+'/');await page.waitForTimeout(800);return page;}
const open=async(page,name,opts={})=>{const i=files.findIndex(f=>f.name===name);if(i<0)throw Error('No sample '+name);await page.evaluate(async([fs,i,o])=>{const m=await import('/file-viewer.mjs');window.__fv=m.openFileViewer(fs,i,o);},[files,i,opts]);};
const settle=(page,ms=900)=>page.waitForTimeout(ms);
const snap=async(page,file)=>{if(only&&!only.test(file))return;await page.screenshot({path:path.join(shots,file)});console.log('saved',file);};
const find=n=>files.find(f=>f.name.startsWith(n))?.name;

const page=await session({width:1440,height:900});
const plan=[
 ['01-image-fit.png',find('level-4'),async p=>{}],
 ['02-image-6000px-zoomed.png',find('north-elevation'),async p=>{await p.waitForSelector('.fv-img.fv-in');await settle(p,400);await p.keyboard.press('1');await settle(p,500);}],
 ['03-pdf.png',find('spec-'),async p=>{await p.waitForSelector('.fv-page.fv-rendered');await settle(p,1200);}],
 ['04-pdf-search.png',find('spec-'),async p=>{await p.waitForSelector('.fv-page.fv-rendered');await p.keyboard.press('Control+f');await p.keyboard.type('curing');await settle(p,1500);await p.keyboard.press('Enter');await settle(p,900);}],
 ['05-word-docx.png',find('daily-site'),async p=>{await p.waitForSelector('.fv-frame.fv-in');await settle(p,600);}],
 ['06-powerpoint-pptx.png',find('monthly-progress'),async p=>{await p.waitForSelector('.fv-frame.fv-in');await settle(p,600);}],
 ['07-excel-xlsx.png',find('project-budget'),async p=>{await p.waitForSelector('.fv-frame.fv-in');await settle(p,500);}],
 ['08-excel-second-sheet.png',find('project-budget'),async p=>{await p.waitForSelector('.fv-frame.fv-in');await p.frameLocator('.fv-frame').locator('label[for="s1"]').click();await settle(p,400);}],
 ['09-markdown.png',find('README'),async p=>{await p.waitForSelector('.fv-frame.fv-in');await settle(p,500);}],
 ['10-code-python.png',find('export-readings'),async p=>{await p.waitForSelector('.fv-text');}],
 ['11-text.png',find('pour-checklist'),async p=>{await p.waitForSelector('.fv-text');}],
 ['12-csv-table.png',find('labour-log'),async p=>{await p.waitForSelector('.fv-table');}],
 ['13-json-tree.png',find('sensor-config'),async p=>{await p.waitForSelector('.fv-json');}],
 ['14-video.png',find('site-timelapse'),async p=>{await p.waitForSelector('.fv-media video');await p.evaluate(async()=>{const v=document.querySelector('.fv-media video');await new Promise(r=>v.readyState>=1?r():v.addEventListener('loadedmetadata',r,{once:true}));v.currentTime=Math.min(5,(isFinite(v.duration)?v.duration:8)*.6);await new Promise(r=>v.addEventListener('seeked',r,{once:true}));});await settle(p,400);}],
 ['15-audio.png',find('site-walk'),async p=>{await p.waitForSelector('.fv-audio');await settle(p,800);}],
 ['16-file-card-zip.png',find('issued-for'),async p=>{await p.waitForSelector('.fv-card');}],
 ['17-file-card-dwg.png',find('S-401'),async p=>{await p.waitForSelector('.fv-card');}],
 ['18-details-panel.png',find('daily-site'),async p=>{await p.waitForSelector('.fv-frame.fv-in');await p.click('[data-fv="details"]');await settle(p,500);}],
];
for(const [file,name,prep] of plan){
 if(only&&!only.test(file))continue;
 if(!name){console.warn('skip',file);continue;}
 await open(page,name,{context:'Harbor View · Level 4 slab pour · Files'});await settle(page,300);
 try{await prep(page);}catch(e){errors.push(file+': '+e.message);}
 await settle(page,350);await snap(page,file);
 await page.evaluate(()=>{window.__fv?.close();try{localStorage.setItem('fv.details','0');}catch{}});
}
// Phone width
const phone=await session({width:390,height:844});
for(const [file,name,prep] of [
 ['20-phone-image.png',find('level-4'),async p=>{await p.waitForSelector('.fv-img.fv-in');}],
 ['21-phone-pdf.png',find('spec-'),async p=>{await p.waitForSelector('.fv-page.fv-rendered');await settle(p,900);}],
 ['22-phone-docx.png',find('daily-site'),async p=>{await p.waitForSelector('.fv-frame.fv-in');}],
 ['23-phone-video.png',find('site-timelapse'),async p=>{await p.waitForSelector('.fv-media video');await settle(p,800);}],
]){if(only&&!only.test(file))continue;await open(phone,name,{context:'Harbor View · Files'});try{await prep(phone);}catch(e){errors.push(file+': '+e.message);}await settle(phone,400);await snap(phone,file);await phone.evaluate(()=>window.__fv?.close());}
// iPad
const pad=await session({width:1024,height:1366});
if(!only||only.test('24-ipad-pptx.png')){await open(pad,find('monthly-progress'));await pad.waitForSelector('.fv-frame.fv-in');await settle(pad,700);await snap(pad,'24-ipad-pptx.png');}
await browser.close();
if(errors.length){console.log('Page errors:\n'+[...new Set(errors)].join('\n'));process.exitCode=1;}
