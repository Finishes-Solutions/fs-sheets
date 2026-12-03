// v0.15 viewer: writes a folder of realistic sample files for developing the file viewer against the stub store
// (lib/file-store-stub.mjs). Dev only; nothing in the app imports this.
//   node scripts/viewer-samples/make.mjs <out-dir>
//   SHEETS_FILE_STUB_DIR=<out-dir> npm start      → open any sheet, then openFileViewer from the console, or
//   node scripts/viewer-samples/screens.mjs       → the screenshots in docs/screens/viewer/
// Office files and images need python3 with python-docx, python-pptx, openpyxl and Pillow (office.py).
// Video needs Chrome (recorded from a canvas with MediaRecorder, see video.mjs); audio uses macOS `say` when present.
import {mkdir,writeFile,readdir} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';

const here=path.dirname(fileURLToPath(import.meta.url));
const out=path.resolve(process.argv[2]||path.join(here,'../../.viewer-samples'));
await mkdir(out,{recursive:true});

// ---- PDF: a 6-page specification with headings, a table and searchable text ----
await new Promise((ok,bad)=>{
 const doc=new PDFDocument({size:'LETTER',margin:64,info:{Title:'Section 03 30 00 Cast-in-Place Concrete'}});const s=createWriteStream(path.join(out,'spec-03-30-00-concrete.pdf'));doc.pipe(s);s.on('finish',ok);s.on('error',bad);
 const parts=[['PART 1 – GENERAL',['1.1 SUMMARY','This Section includes cast-in-place concrete, including formwork, reinforcement, concrete materials, mixture design, placement procedures, and finishes for the Harbor View Residences project.'],['1.2 SUBMITTALS','Product data for each type of manufactured material. Design mixtures for each concrete mixture. Steel reinforcement shop drawings detailing fabrication, bending, and placement.'],['1.3 QUALITY ASSURANCE','Installer qualifications: an experienced installer who has completed concrete work similar in material, design, and extent to that indicated for this Project.']],
  ['PART 2 – PRODUCTS',['2.1 CONCRETE MATERIALS','Portland cement: ASTM C 150, Type I/II. Fly ash: ASTM C 618, Class F. Normal-weight aggregates: ASTM C 33, Class 3S coarse aggregate.'],['2.2 CONCRETE MIXTURES','Prepare design mixtures for each type and strength of concrete by laboratory trial mixture or field test data bases.']],
  ['PART 3 – EXECUTION',['3.1 FORMWORK','Design, erect, shore, brace, and maintain formwork, according to ACI 301, to support vertical, lateral, static, and dynamic loads.'],['3.2 CONCRETE PLACEMENT','Before placing concrete, verify that installation of formwork, reinforcement, and embedded items is complete and that required inspections have been performed.'],['3.3 CURING','Protect freshly placed concrete from premature drying and excessive cold or hot temperatures. Begin curing immediately after finishing.']]];
 const filler='Comply with ACI 301 and ACI 117. Concrete slump shall not exceed 4 inches before adding high-range water-reducing admixture. Maintain air content of 5.5 percent, plus or minus 1.5 percent, at point of delivery for exterior concrete. Record the slump, air content, temperature and number of cylinders for each composite sample. ';
 const header=n=>{doc.fontSize(8).fillColor('#777').text('HARBOR VIEW RESIDENCES · PROJECT 2611',64,30,{lineBreak:false});doc.text(`03 30 00 – ${n}`,64,30,{align:'right'});doc.fillColor('#111');doc.y=72;};
 let page=1;header(page);
 doc.fontSize(22).font('Helvetica-Bold').text('SECTION 03 30 00',{align:'left'});doc.fontSize(16).font('Helvetica').text('CAST-IN-PLACE CONCRETE');doc.moveDown(1.2);
 for(const [title,...secs] of parts){
  doc.font('Helvetica-Bold').fontSize(13).text(title);doc.moveDown(.5);
  for(const [h,body] of secs){doc.font('Helvetica-Bold').fontSize(11).text(h);doc.font('Helvetica').fontSize(10.5).text(body+' '+filler.repeat(3),{align:'justify',lineGap:2});doc.moveDown(.8);}
  doc.addPage();header(++page);
 }
 doc.font('Helvetica-Bold').fontSize(13).text('SCHEDULE 1 – CONCRETE MIXTURES');doc.moveDown(.6);
 const rows=[['Mix','Use','f\'c (psi)','Max w/cm','Slump (in)'],['A','Footings','4000','0.50','4'],['B','Slabs on grade','4000','0.45','4'],['C','Suspended slabs','5000','0.40','5'],['D','Columns','6000','0.40','5'],['E','Exterior flatwork','4500','0.45','4']];
 let y=doc.y;const xs=[64,124,284,374,454],w=484;
 rows.forEach((r,i)=>{if(i===0){doc.rect(64,y-4,w,20).fill('#262626');doc.fillColor('#fff');}else doc.fillColor('#111');doc.font(i?'Helvetica':'Helvetica-Bold').fontSize(10);r.forEach((c,j)=>doc.text(c,xs[j]+4,y,{lineBreak:false}));y+=22;doc.moveTo(64,y-5).lineTo(64+w,y-5).strokeColor('#ddd').stroke();});
 doc.fillColor('#111');doc.y=y+16;doc.x=64;doc.font('Helvetica').fontSize(10.5).text(filler.repeat(6),{align:'justify',lineGap:2});
 doc.addPage();header(++page);doc.font('Helvetica-Bold').fontSize(13).text('APPENDIX – FIELD TESTING');doc.moveDown(.5);doc.font('Helvetica').fontSize(10.5).text(filler.repeat(10),{align:'justify',lineGap:2});
 doc.moveDown();doc.font('Helvetica-Oblique').text('END OF SECTION 03 30 00',{align:'center'});
 doc.end();
});

// ---- Markdown, CSV, JSON, text and code ----
await writeFile(path.join(out,'README-site-handover.md'),`# Site handover notes

Handover for **Harbor View Residences**, Level 4 → Level 5. See the [project portal](https://example.com/projects/2611) for drawings.

## Checklist

- [x] Slab pour signed off by the engineer
- [x] Cylinders sent to the lab (set 148-A)
- [ ] Crane inspection booked for 08:00
- [ ] Update the look-ahead schedule

## Pour summary

| Area | Volume (m³) | Start | Finish | Notes |
|------|------------:|-------|--------|-------|
| Grid C–D | 64 | 07:10 | 09:40 | Pump delay 25 min |
| Grid D–E | 58 | 09:45 | 11:55 | — |
| Grid E–F | 60 | 12:05 | 14:20 | Finished by 16:30 |

## Sensor export script

Copy this into the logger's console to export the curing temperatures:

\`\`\`js
const readings = await logger.read({ from: '2026-11-18T14:20', every: '15m' });
for (const r of readings) {
  console.log(r.time, r.sensor, r.celsius.toFixed(1));
}
\`\`\`

> Keep the slab above 10 °C for the first 72 hours. Blankets are stored in container 3.

### Contacts

1. Site superintendent — M. Alvarez, ext. 214
2. Concrete supplier dispatch — 555‑0182
3. Testing lab — Coastline Materials

<script>alert('this must not run')</script>
<img src=x onerror="alert('nor this')">

---

*Last updated 18 Nov 2026.*
`);
const trades=['Concrete','Formwork','Electrical','Plumbing','Drywall','Glazing','HVAC','Roofing'],names=['A. Chen','B. Okafor','C. Rossi','D. Patel','E. Novak','F. García','G. Kim','H. Müller'];
await writeFile(path.join(out,'labour-log-november.csv'),['Date,Trade,Foreman,Workers,Hours,Notes',...Array.from({length:60},(_,i)=>{const d=new Date(Date.UTC(2026,10,1+Math.floor(i/2)));return [d.toISOString().slice(0,10),trades[i%8],names[(i*3)%8],4+(i*7)%11,(4+(i*7)%11)*8,i%9===0?'"Rain delay, stood down at 13:00"':i%7===0?'"Inspection: ""passed"""':''].join(',');})].join('\n')+'\n');
await writeFile(path.join(out,'sensor-config.json'),JSON.stringify({project:'Harbor View Residences',version:3,updatedAt:'2026-11-18T14:32:00Z',gateway:{id:'gw-04',ip:'10.20.4.11',firmware:'2.8.1',online:true},sensors:Array.from({length:6},(_,i)=>({id:`T-${401+i}`,type:i<4?'temperature':'humidity',location:{level:4,grid:['C','D','E','F','C','E'][i]+'/'+(2+i%3)},interval:900,thresholds:{min:i<4?10:null,max:i<4?70:85},calibrated:i!==3})),alerts:{email:['site@example.com'],sms:[],quietHours:null}},null,1));
await writeFile(path.join(out,'pour-checklist.txt'),'LEVEL 4 SLAB POUR – PRE-POUR CHECKLIST\n======================================\n\n'+['Formwork levels checked (±5 mm)','Rebar inspected and signed off','Embeds and sleeves located per RFI-212','Pump truck booked for 06:30','Washout area prepared','Cylinder molds on site (12)','Curing blankets staged','Weather forecast reviewed: dry, 9–14 °C'].map((t,i)=>`[${i<6?'x':' '}] ${t}`).join('\n')+'\n\nSigned: M. Alvarez   Date: 2026-11-18\n');
await writeFile(path.join(out,'export-readings.py'),`"""Export curing temperatures from the site logger to CSV."""
import csv
import datetime as dt

from logger import Client

THRESHOLD_C = 10.0


def export(path: str, since: dt.datetime) -> int:
    client = Client("10.20.4.11")
    rows = client.readings(since=since, every=dt.timedelta(minutes=15))
    with open(path, "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["time", "sensor", "celsius", "below_threshold"])
        for r in rows:
            writer.writerow([r.time.isoformat(), r.sensor, f"{r.celsius:.1f}", r.celsius < THRESHOLD_C])
    return len(rows)


if __name__ == "__main__":
    n = export("readings.csv", dt.datetime(2026, 11, 18, 14, 20))
    print(f"Exported {n} readings")
`);

// ---- ZIP and a drawing that only downloads ----
const zip=new JSZip();zip.file('drawings/A-201 North Elevation.pdf','(placeholder)');zip.file('drawings/A-202 South Elevation.pdf','(placeholder)');zip.file('transmittal.txt','Transmittal 0442 – issued for construction');
await writeFile(path.join(out,'issued-for-construction-set.zip'),await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
await writeFile(path.join(out,'S-401-level-4-framing.dwg'),Buffer.concat([Buffer.from('AC1032'),Buffer.alloc(180_000,7)]));

// ---- Office files and images (python), audio (macOS say) ----
try{execFileSync('python3',[path.join(here,'office.py'),out],{stdio:'inherit'});}catch(e){console.warn('Office samples skipped: '+e.message);}
try{const aiff=path.join(out,'.voice.aiff');execFileSync('say',['-o',aiff,'Site walk, eighteenth of November. Level four slab pour is complete on grids C through F. The pump truck was twenty five minutes late. Curing blankets go on at four thirty. Crane inspection is tomorrow at eight.']);execFileSync('afconvert',['-f','m4af','-d','aac',aiff,path.join(out,'site-walk-voice-memo.m4a')]);execFileSync('rm',[aiff]);}catch(e){console.warn('Audio sample skipped (needs macOS say/afconvert): '+e.message);}

// ---- Who uploaded what (the stub reads manifest.json) ----
const people=['Maria Alvarez','Jordan Lee','Sam Patel','Priya Nair'];const files=(await readdir(out)).filter(f=>!f.startsWith('.')&&f!=='manifest.json').sort();
await writeFile(path.join(out,'manifest.json'),JSON.stringify(files.map((name,i)=>({name,createdBy:people[i%people.length],createdAt:new Date(Date.UTC(2026,10,18,9+i%8,(i*13)%60)).toISOString()})),null,1));
console.log(`Samples written to ${out}:\n `+files.join('\n '));
