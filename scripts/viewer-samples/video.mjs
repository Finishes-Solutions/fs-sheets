// v0.15 viewer: records a short sample video (a drawn site time-lapse) with Chrome's MediaRecorder. Dev only.
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs node scripts/viewer-samples/video.mjs <out-dir>
// MP4 (H.264) when this Chrome can record it, otherwise WebM.
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT||'playwright');
const out=path.resolve(process.argv[2]||'.viewer-samples');
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome'});
const page=await browser.newPage();
const result=await page.evaluate(async()=>{
 const c=document.createElement('canvas');c.width=1280;c.height=720;document.body.append(c);const g=c.getContext('2d');
 const type=['video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp9','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
 const rec=new MediaRecorder(c.captureStream(30),{mimeType:type,videoBitsPerSecond:4e6});const chunks=[];rec.ondataavailable=e=>chunks.push(e.data);
 const t0=performance.now(),D=8000;rec.start(250);
 await new Promise(done=>{const frame=()=>{const t=(performance.now()-t0)/D;if(t>=1){rec.onstop=done;rec.stop();return;}
  const sky=g.createLinearGradient(0,0,0,720);sky.addColorStop(0,`hsl(210,45%,${70-20*Math.sin(t*Math.PI)}%)`);sky.addColorStop(1,'#d8d2c4');g.fillStyle=sky;g.fillRect(0,0,1280,720);
  g.fillStyle='#7a7062';g.fillRect(0,540,1280,180);
  const floors=Math.min(8,Math.floor(t*10)+1);for(let f=0;f<floors;f++){g.fillStyle=f===floors-1?'#a8a196':'#c4beb2';g.fillRect(360,500-f*52,520,48);g.fillStyle='#4f5b66';for(let w=0;w<9;w++)g.fillRect(380+w*56,512-f*52,30,22);}
  g.strokeStyle='#e0b02a';g.lineWidth=8;g.beginPath();g.moveTo(1040,540);g.lineTo(1040,90);g.lineTo(560+300*Math.sin(t*6),90);g.stroke();
  g.fillStyle='rgba(20,20,20,.65)';g.fillRect(32,32,420,64);g.fillStyle='#fff';g.font='600 26px -apple-system,Helvetica,Arial';g.fillText(`Harbor View · Day ${1+Math.floor(t*120)}`,52,74);
  setTimeout(frame,33);};frame();});
 const blob=new Blob(chunks,{type});const buf=new Uint8Array(await blob.arrayBuffer());
 let s='';for(let i=0;i<buf.length;i+=0x8000)s+=String.fromCharCode(...buf.subarray(i,i+0x8000));return {type,b64:btoa(s)};
});
const ext=result.type.startsWith('video/mp4')?'mp4':'webm';
await writeFile(path.join(out,'site-timelapse.'+ext),Buffer.from(result.b64,'base64'));
console.log('Recorded site-timelapse.'+ext,result.type);
await browser.close();
