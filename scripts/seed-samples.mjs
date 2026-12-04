#!/usr/bin/env node
// Adds sample workspaces, folders and sheets (with indented rows, one outline 18 levels deep) to a Sheets
// database, for trying the grid. Writes straight to Postgres, so the app must be stopped first:
//
//   docker compose stop app
//   DATABASE_URL=postgres://sheets:sheets-local-dev@127.0.0.1:5433/sheets node scripts/seed-samples.mjs
//   docker compose start app
//
//   --remove   takes the sample workspaces (and everything in them) out again
//
// Every sample workspace carries sample:true. Nothing outside those workspaces is touched. Running it twice
// does nothing the second time, and a sample whose workspace name is already taken is skipped. Stays under the local edition's 100-sheet limit.
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../lib/db.mjs';
import {readStored,writeState} from '../lib/store.mjs';
import {acquireLock} from '../lib/instance-lock.mjs';

const remove=process.argv.includes('--remove');
const url=process.env.DATABASE_URL;
if(!url){console.error('Set DATABASE_URL (see the top of this file).');process.exit(2);}

let lock;
try{lock=await acquireLock(url,{port:0,log:{log(){},warn(){},error(){}},heartbeatMs:3_600_000});}
catch(e){if(e.code==='SHEETS_LOCKED'){console.error('Sheets is running on this database. Stop it first: docker compose stop app');process.exit(1);}throw e;}
const db=await openDatabase(url);

const uid=()=>randomUUID();
let seedN=20261203;const rnd=()=>{seedN|=0;seedN=seedN+0x6D2B79F5|0;let t=Math.imul(seedN^seedN>>>15,1|seedN);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
const pick=a=>a[Math.floor(rnd()*a.length)],int=(a,b)=>a+Math.floor(rnd()*(b-a+1)),chance=p=>rnd()<p;
const NOW=new Date();
const day=n=>{const x=new Date(NOW.getFullYear(),NOW.getMonth(),NOW.getDate()+n);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;};
const stamp=new Date().toISOString();

const col=(name,type,x={})=>({id:uid(),name,type,width:x.width||(type==='longText'?280:150),options:x.options||[],formula:x.formula||''});
function makeSheet(ws,folder,name,description,columns){return {id:uid(),workspaceId:ws.id,folderId:folder?.id||null,name,description,columns,rows:[],automations:[],forms:[],createdAt:stamp};}
function addRow(s,values,parent=null){const cells={};for(const [k,v] of Object.entries(values)){if(v===undefined||v===null||v==='')continue;const c=s.columns.find(x=>x.name===k);if(!c)throw Error(`No column ${k} in ${s.name}`);cells[c.id]=v;}
 const r={id:uid(),parentId:parent?.id||null,cells,comments:[],attachments:[],createdAt:stamp,updatedAt:stamp,itemNumber:s.rows.length+1,createdBy:'Sample data',updatedBy:'Sample data'};s.rows.push(r);return r;}

const PEOPLE=['Marcus Bell','Priya Natarajan','Ray Delgado','Jess Moreno','Kevin Tran','Alicia Grant','Tom Okafor','Lena Fischer','Luis Ortega','Brianna Cole'];
const TRADES=['Tile','Flooring','Paint','Ceilings','Millwork','Wallcovering'];
const TASK_STATUS=['Not started','In progress','In review','Complete','Blocked'];
const ROOMS=['Kitchen','Primary bath','Guest bath','Living / dining','Primary bedroom','Bedroom 2','Laundry','Entry / hall'];

// ---------- one sheet builder per kind ----------
const builders={
 finish(ws,f,label){const s=makeSheet(ws,f,`${label} – Finish schedule`,'Every finish by level, unit and room, with quantities and approvals.',[col('Room / surface','text',{width:300}),col('Trade','select',{options:TRADES}),col('Finish code','text',{width:110}),col('Product','text',{width:260}),col('Quantity','number',{width:110}),col('Unit cost','currency',{width:110}),col('Approval','select',{options:['Pending','In review','Approved','Changes requested']}),col('Notes','text',{width:220})]);
  for(let lv=2;lv<=int(4,6);lv++){const L=addRow(s,{'Room / surface':`Level ${lv}`},null);
   for(let u=1;u<=int(2,4);u++){const U=addRow(s,{'Room / surface':`Unit ${lv}0${u}`},L);
    for(const room of ROOMS.slice(0,int(3,6))){const R=addRow(s,{'Room / surface':room},U);
     for(let k=0;k<int(1,3);k++){const t=pick(TRADES);addRow(s,{'Room / surface':`${room} – ${pick(['floor','walls','ceiling','base','backsplash'])}`,Trade:t,'Finish code':`${t.slice(0,2).toUpperCase()}-${int(1,9)}`,Product:pick(['Porcelain 12x24 matte','LVT plank – oak','Eggshell latex – SW 7008','ACT 2x2 tegular','Quartz – Calacatta','Type II vinyl wallcovering']),Quantity:int(20,600),'Unit cost':int(2,48),Approval:pick(['Pending','In review','Approved','Approved','Changes requested']),Notes:chance(.15)?'Verify dye lot before install.':''},R);}}}}
  return s;},
 schedule(ws,f,label){const s=makeSheet(ws,f,`${label} – Schedule`,'Finishes schedule by phase and area.',[col('Task','text',{width:320}),col('Status','select',{options:TASK_STATUS}),col('Assigned to','contact'),col('Start','date',{width:120}),col('Finish','date',{width:120}),col('% Complete','percent',{width:110}),col('Trade','select',{options:TRADES})]);
  let d=-30;for(const phase of ['Mobilization','Rough-in support','Finishes – units','Finishes – common areas','Punch & closeout']){const P=addRow(s,{Task:phase,Start:day(d)},null);
   for(const area of ['Building A','Building B'].slice(0,int(1,2))){const A=addRow(s,{Task:area},P);
    for(let t=0;t<int(2,4);t++){d+=int(1,4);const st=d<0?pick(['Complete','Complete','In review']):d<10?pick(['In progress','Not started','Blocked']):'Not started';const T=addRow(s,{Task:pick(['Layout & prep','Install','Grout & seal','Prime walls','Finish coat','Ceiling grid','Base & trim','Protection']),Status:st,'Assigned to':pick(PEOPLE),Start:day(d),Finish:day(d+int(2,6)),'% Complete':st==='Complete'?1:st==='In progress'?int(1,9)/10:0,Trade:pick(TRADES)},A);
     if(chance(.4))for(let k=0;k<int(1,3);k++)addRow(s,{Task:pick(['Order material','Confirm access','Inspection','Touch-up']),Status:pick(TASK_STATUS),Start:day(d),Finish:day(d+1)},T);}}}
  return s;},
 punch(ws,f,label){const s=makeSheet(ws,f,`${label} – Punch list`,'Punch items from field walks, by building, level and unit.',[col('Item','text',{width:320}),col('Trade','select',{options:TRADES}),col('Severity','select',{options:['Low','Medium','High']}),col('Status','select',{options:['Open','In progress','Ready for review','Closed','Blocked']}),col('Assigned to','contact'),col('Due','date',{width:120})]);
  for(const b of ['Building A','Building B']){const B=addRow(s,{Item:b},null);
   for(let lv=1;lv<=int(2,4);lv++){const L=addRow(s,{Item:`Level ${lv}`},B);
    for(let u=1;u<=int(1,3);u++){const U=addRow(s,{Item:`Unit ${lv}0${u}`},L);
     for(let k=0;k<int(1,4);k++){const it=addRow(s,{Item:pick(['Grout haze at shower wall','Paint on outlet cover plate','Seam lifting at corner','Chipped bullnose at niche','Base gap at door casing','Stained ACT tile – replace','Wavy cut line at ceiling','Carpet seam peaking']),Trade:pick(TRADES),Severity:pick(['Low','Medium','High']),Status:pick(['Open','Open','In progress','Ready for review','Closed','Blocked']),'Assigned to':pick(PEOPLE),Due:day(int(-5,14))},U);
      if(chance(.25)){const a=addRow(s,{Item:'Fix',Status:'In progress'},it);addRow(s,{Item:'Photo for sign-off',Status:'Open'},a);}}}}}
  return s;},
 submittals(ws,f,label){const s=makeSheet(ws,f,`${label} – Submittals log`,'Product data, shop drawings and samples.',[col('Submittal','text',{width:320}),col('Status','select',{options:['Not submitted','Submitted','In review','Approved','Revise & resubmit']}),col('Ball in court','select',{options:['Finishes Co.','GC','Architect','Owner']}),col('Due back','date',{width:120}),col('Spec section','text',{width:120})]);
  for(const div of ['09 30 00 – Tiling','09 65 00 – Resilient flooring','09 91 00 – Painting','09 51 00 – Acoustical ceilings','06 40 00 – Architectural woodwork']){const D=addRow(s,{Submittal:div},null);
   for(let k=1;k<=int(2,4);k++){const st=pick(['Submitted','In review','Approved','Revise & resubmit','Not submitted']);const S=addRow(s,{Submittal:`${div.slice(0,8)}-${k} ${pick(['Product data','Shop drawings','Samples','Mock-up'])}`,Status:st,'Ball in court':pick(['GC','Architect','Finishes Co.']),'Due back':day(int(-3,20)),'Spec section':div.slice(0,8)},D);
    if(st==='Revise & resubmit'||chance(.2))addRow(s,{Submittal:'Revision 1',Status:pick(['Submitted','In review'])},S);}}
  return s;},
 procurement(ws,f,label){const s=makeSheet(ws,f,`${label} – Procurement / POs`,'Purchase orders, line items and deliveries.',[col('Item','text',{width:300}),col('Status','select',{options:['Draft','Ordered','In transit','Delivered','Backordered']}),col('Qty','number',{width:90}),col('Amount','currency',{width:120}),col('Need by','date',{width:120})]);
  for(const v of ['Daltile','Shaw Contract','Sherwin-Williams','Armstrong','Mohawk']){const V=addRow(s,{Item:v},null);
   for(let p=1;p<=int(1,3);p++){const P=addRow(s,{Item:`PO-${int(1000,9999)}`,Status:pick(['Ordered','In transit','Delivered','Backordered','Draft']),'Need by':day(int(-10,30))},V);
    for(let k=0;k<int(2,5);k++)addRow(s,{Item:pick(['Field tile','Bullnose trim','Setting material','Grout – charcoal','Primer 5 gal','Grid main tee','Carpet tile box']),Qty:int(4,400),Amount:int(80,9000)},P);}}
  return s;},
 daily(ws,f,label){const s=makeSheet(ws,f,`${label} – Daily logs`,'Superintendent daily reports.',[col('Log','text',{width:240}),col('Superintendent','contact'),col('Weather','select',{options:['Clear','Cloudy','Rain','Wind']}),col('Crew size','number',{width:100}),col('Work performed','text',{width:340})]);
  for(let w=3;w>=0;w--){const W=addRow(s,{Log:`Week of ${day(-7*w-6)}`},null);for(let d=0;d<5;d++)addRow(s,{Log:day(-7*w-6+d),Superintendent:pick(PEOPLE.slice(2,5)),Weather:pick(['Clear','Clear','Cloudy','Rain']),'Crew size':int(3,14),'Work performed':pick(['Tile L3 units 301–304.','Prime and first coat corridor L2.','Ceiling grid L1 lobby.','Protection and cleanup.','LVT install units 201–203.'])},W);}
  return s;},
 rfis(ws,f,label){const s=makeSheet(ws,f,`${label} – RFIs`,'Requests for information to the GC and architect.',[col('RFI','text',{width:320}),col('Status','select',{options:['Draft','Open','Answered','Closed']}),col('Priority','select',{options:['Low','Normal','High','Urgent']}),col('Asked','date',{width:120}),col('Response due','date',{width:120})]);
  for(let k=1;k<=int(6,14);k++)addRow(s,{RFI:`RFI-${String(k).padStart(3,'0')} ${pick(['Grout color at amenity','Transition at corridor','Paint sheen in stairs','Ceiling height at soffit','Base at casework'])}`,Status:pick(['Open','Answered','Closed','Draft']),Priority:pick(['Low','Normal','High','Urgent']),Asked:day(-int(1,40)),'Response due':day(int(-3,10))},null);
  return s;},
 closeout(ws,f,label){const s=makeSheet(ws,f,`${label} – Closeout documents`,'Warranties, O&M manuals and attic stock.',[col('Document','text',{width:320}),col('Type','select',{options:['Warranty','O&M manual','Attic stock receipt','As-built','Lien waiver']}),col('Status','select',{options:['Not started','In progress','Submitted','Accepted']}),col('Sent to GC','date',{width:120}),col('Accepted','checkbox',{width:100})]);
  for(const t of TRADES){const T=addRow(s,{Document:t},null);for(const ty of ['Warranty','O&M manual','Attic stock receipt'].slice(0,int(1,3))){const st=pick(['Not started','In progress','Submitted','Accepted']);addRow(s,{Document:`${t} ${ty.toLowerCase()}`,Type:ty,Status:st,'Sent to GC':st==='Submitted'||st==='Accepted'?day(-int(1,20)):'',Accepted:st==='Accepted'},T);}}
  return s;},
 warranty(ws,f,label){const s=makeSheet(ws,f,`${label} – Warranty calls`,'Calls after turnover.',[col('Call','text',{width:320}),col('Status','select',{options:['Open','Scheduled','Complete']}),col('Trade','select',{options:TRADES}),col('Reported','date',{width:120})]);
  for(let k=0;k<int(3,8);k++)addRow(s,{Call:pick(['Cracked tile at entry','Paint peeling at bath ceiling','Loose base at closet','Cupping LVT near slider']),Status:pick(['Open','Scheduled','Complete']),Trade:pick(TRADES),Reported:day(-int(1,90))},null);
  return s;},
 overview(ws,f,label,name){const s=makeSheet(ws,f,`${label} – Project overview`,`${name}: milestones, contacts and contract values.`,[col('Item','text',{width:320}),col('Status','select',{options:['Not started','In progress','Complete','At risk']}),col('Date','date',{width:120}),col('Value','currency',{width:130}),col('Owner','contact')]);
  const M=addRow(s,{Item:'Milestones'},null);for(const m of ['Contract signed','Submittals approved','Mobilize','Substantial completion','Final completion'])addRow(s,{Item:m,Status:pick(['Complete','In progress','Not started','At risk']),Date:day(int(-60,90)),Owner:pick(PEOPLE)},M);
  const C=addRow(s,{Item:'Contract'},null);addRow(s,{Item:'Base contract',Value:int(400,2400)*1000},C);const CO=addRow(s,{Item:'Change orders'},C);for(let k=1;k<=int(2,5);k++)addRow(s,{Item:`CO-${k} ${pick(['Added amenity tile','Upgrade carpet','Extra coat in corridors','Revised ceiling layout'])}`,Status:pick(['Complete','In progress']),Value:int(2,40)*1000},CO);
  return s;}
};

const PROJECTS=[['Harbor View Residences','HV','#207a69'],['Midtown Clinic TI','MC','#3b6fd4'],['Lakeside Office Fit-out','LK','#8a5a00'],['Riverside Senior Living','RS','#b42318'],['Northgate Elementary Renovation','NE','#6b4fc4']];

function sampleData(state){
 const workspaces=[],folders=[],sheets=[];
 // A workspace with the same name already here is skipped, so the samples never duplicate real or seeded ones.
 const taken=new Set(state.workspaces.map(w=>w.name.trim().toLowerCase())),free=n=>!taken.has(n.toLowerCase());
 const W=(name,color)=>{const w={id:uid(),name,color,sample:true};workspaces.push(w);return w;};
 const F=(ws,name)=>{const f={id:uid(),workspaceId:ws.id,name};folders.push(f);return f;};
 for(const [name,label,color] of PROJECTS){if(!free(name))continue;const ws=W(name,color);
  const pre=F(ws,'Preconstruction'),field=F(ws,'Field'),close=F(ws,'Closeout');
  sheets.push(builders.overview(ws,null,label,name),builders.finish(ws,pre,label),builders.submittals(ws,pre,label),builders.procurement(ws,pre,label),
   builders.schedule(ws,field,label),builders.punch(ws,field,label),builders.daily(ws,field,label),builders.rfis(ws,field,label),builders.closeout(ws,close,label),builders.warranty(ws,close,label));}
 // Estimating
 if(free("Estimating & Bids")){const ws=W('Estimating & Bids','#5c5c5c');const active=F(ws,'Active bids'),tpl=F(ws,'Templates'),arch=F(ws,'Archive');
  const bid=makeSheet(ws,active,'Bid log','Every bid we price.',[col('Project','text',{width:300}),col('Status','select',{options:['Invited','Estimating','Submitted','Won','Lost','No bid']}),col('Bid due','date',{width:120}),col('Estimator','contact'),col('Bid value','currency',{width:130}),col('Win probability','percent',{width:120})]);
  for(const q of ['Q1','Q2','Q3','Q4']){const Q=addRow(bid,{Project:`2026 ${q}`},null);for(let k=0;k<int(3,6);k++)addRow(bid,{Project:pick(['Bayline Lofts','Cedar Park Library','Eastside Medical','Mission Hotel','Westfield Apartments','Union Station Retail']),Status:pick(['Invited','Estimating','Submitted','Won','Lost']),'Bid due':day(int(-90,60)),Estimator:pick(['Tom Okafor','Lena Fischer']),'Bid value':int(80,1800)*1000,'Win probability':int(1,9)/10},Q);}
  const rates=makeSheet(ws,tpl,'Labor & unit rates','Crew and production rates used in estimates.',[col('Item','text',{width:300}),col('Unit','select',{options:['SF','LF','EA','HR']}),col('Production / day','number'),col('Labor rate','currency')]);
  for(const t of TRADES){const T=addRow(rates,{Item:t},null);for(let k=0;k<int(2,4);k++)addRow(rates,{Item:`${t} – ${pick(['standard','premium','repair','prep'])}`,Unit:pick(['SF','LF','EA']),'Production / day':int(80,900),'Labor rate':int(38,95)},T);}
  const est=makeSheet(ws,tpl,'Estimate template','Copy for a new estimate.',[col('Line','text',{width:300}),col('Qty','number'),col('Unit cost','currency'),col('Total','currency',{formula:'=[Qty]@row * [Unit cost]@row'})]);
  for(const t of TRADES.slice(0,4)){const T=addRow(est,{Line:t},null);addRow(est,{Line:'Material',Qty:100,'Unit cost':5},T);addRow(est,{Line:'Labor',Qty:40,'Unit cost':62},T);}
  const old=makeSheet(ws,arch,'2025 bid log','Last year’s bids.',[col('Project','text',{width:300}),col('Status','select',{options:['Won','Lost','No bid']}),col('Bid value','currency')]);
  for(let k=0;k<12;k++)addRow(old,{Project:pick(['Harbor View Residences','Lakeside Office','Pine Ridge School','Market Street Lofts']),Status:pick(['Won','Lost','No bid']),'Bid value':int(80,1500)*1000},null);
  sheets.push(bid,rates,est,old);}
 // Operations
 if(free("Operations")){const ws=W('Operations','#1f7a45');const safety=F(ws,'Safety'),equip=F(ws,'Equipment'),hr=F(ws,'HR & training');
  const inc=makeSheet(ws,safety,'Safety incidents','Near misses, first aid and recordables.',[col('Incident','text',{width:300}),col('Type','select',{options:['Near miss','First aid','Recordable','Observation']}),col('Status','select',{options:['New','Investigating','Closed']}),col('Date','date',{width:120})]);
  for(let k=0;k<10;k++)addRow(inc,{Incident:pick(['Slip on wet floor','Cut from utility knife','Ladder not tied off','Dust exposure']),Type:pick(['Near miss','First aid','Observation']),Status:pick(['New','Investigating','Closed']),Date:day(-int(1,120))},null);
  const tb=makeSheet(ws,safety,'Toolbox talks','Weekly safety topics by crew.',[col('Topic','text',{width:300}),col('Date','date',{width:120}),col('Crew','text'),col('Signed','checkbox',{width:90})]);
  for(let m=0;m<3;m++){const M=addRow(tb,{Topic:['October','November','December'][m]},null);for(let k=0;k<4;k++)addRow(tb,{Topic:pick(['Silica dust','Ladder safety','Hand tools','PPE','Housekeeping']),Date:day(-90+m*30+k*7),Crew:pick(['Tile','Paint','Flooring']),Signed:chance(.8)},M);}
  const eq=makeSheet(ws,equip,'Equipment','Company tools and equipment.',[col('Equipment','text',{width:300}),col('Status','select',{options:['Available','In use','Needs service','Out of service']}),col('Location','select',{options:['Shop',...PROJECTS.map(p=>p[0])]}),col('Next service','date',{width:120})]);
  for(const cat of ['Floor prep','Spray equipment','Access / lift','Power tools']){const C=addRow(eq,{Equipment:cat},null);for(let k=0;k<int(2,5);k++)addRow(eq,{Equipment:`${cat} #${int(10,99)}`,Status:pick(['Available','In use','Needs service']),Location:pick(['Shop',...PROJECTS.map(p=>p[0])]),'Next service':day(int(-10,90))},C);}
  const veh=makeSheet(ws,equip,'Vehicles','Trucks and vans.',[col('Vehicle','text',{width:240}),col('Driver','contact'),col('Registration due','date',{width:140})]);
  for(let k=1;k<=6;k++)addRow(veh,{Vehicle:`Truck ${k}`,Driver:pick(PEOPLE),'Registration due':day(int(10,300))},null);
  const tr=makeSheet(ws,hr,'Training & certifications','Who holds what, and when it expires.',[col('Person','text',{width:260}),col('Certification','select',{options:['OSHA 10','OSHA 30','Lift operator','First aid / CPR','Silica competent person']}),col('Expires','date',{width:120}),col('Status','select',{options:['Current','Expiring','Expired']})]);
  for(const p of PEOPLE){const P=addRow(tr,{Person:p},null);for(let k=0;k<int(1,3);k++)addRow(tr,{Certification:pick(['OSHA 10','OSHA 30','Lift operator','First aid / CPR']),Expires:day(int(-30,400)),Status:pick(['Current','Current','Expiring','Expired'])},P);}
  sheets.push(inc,tb,eq,veh,tr);}
 // Outline test lab: deep and large outlines.
 if(free("Outline test lab")){const ws=W('Outline test lab','#8a8a8a');const f=F(ws,'Deep outlines');
  const deep=makeSheet(ws,f,'Deep outline – 18 levels','One branch goes 18 levels deep; others are wide. For testing indents, guide lines, collapse and the path bar.',[col('Item','text',{width:380}),col('Status','select',{options:TASK_STATUS}),col('Owner','contact'),col('Due','date',{width:120})]);
  const names=['Program','Project','Building','Level','Unit','Room','Surface','Issue','Fix','Step','Sub-step','Check','Detail','Note','Follow-up','Sign-off','Record','Archive'];
  for(let b=1;b<=3;b++){let p=null;for(let d=0;d<(b===1?18:int(6,12));d++){p=addRow(deep,{Item:`${names[d]} ${b}.${d+1}`,Status:pick(TASK_STATUS),Owner:pick(PEOPLE),Due:day(int(-5,30))},p);if(d%3===1)for(let k=0;k<2;k++)addRow(deep,{Item:`${names[d]} ${b}.${d+1} – side item ${k+1}`,Status:pick(TASK_STATUS)},p);}}
  for(let k=0;k<4;k++){const T=addRow(deep,{Item:`Wide parent ${k+1}`},null);for(let j=0;j<12;j++)addRow(deep,{Item:`Child ${k+1}.${j+1}`,Status:pick(TASK_STATUS),Owner:pick(PEOPLE)},T);}
  const big=makeSheet(ws,f,'Large takeoff – 1,500 rows','Five levels, about 1,500 rows. For testing scrolling and collapse on a big outline.',[col('Line','text',{width:320}),col('Trade','select',{options:TRADES}),col('Qty','number'),col('Unit cost','currency'),col('Status','select',{options:['Pending','Approved','In review']})]);
  for(let lv=1;lv<=6&&big.rows.length<1500;lv++){const L=addRow(big,{Line:`Level ${lv}`},null);for(let u=1;u<=10;u++){const U=addRow(big,{Line:`Unit ${lv}${String(u).padStart(2,'0')}`},L);for(const room of ROOMS.slice(0,4)){const R=addRow(big,{Line:room},U);for(let k=0;k<4;k++){const t=pick(TRADES);const S=addRow(big,{Line:`${room} – ${t.toLowerCase()}`,Trade:t,Status:pick(['Pending','Approved','In review'])},R);addRow(big,{Line:'Material',Qty:int(10,400),'Unit cost':int(2,40)},S);}}}}
  sheets.push(deep,big);}
 return {workspaces,folders,sheets};
}

try{
 const stored=await readStored(db);if(!stored)throw Error('This database has no workspace yet. Start Sheets once, then run this.');
 const state=JSON.parse(stored.body);
 const had=state.workspaces.filter(w=>w.sample);
 if(remove){
  if(!had.length){console.log('No sample workspaces to remove.');}
  else{const ids=new Set(had.map(w=>w.id));state.workspaces=state.workspaces.filter(w=>!ids.has(w.id));state.folders=state.folders.filter(f=>!ids.has(f.workspaceId));const gone=state.sheets.filter(s=>ids.has(s.workspaceId)).length;state.sheets=state.sheets.filter(s=>!ids.has(s.workspaceId));
   await db.tx(async t=>{await writeState(t,stored.revision+1,state,stored.known);await t.exec('DELETE FROM redo_history');});console.log(`Removed ${had.length} sample workspaces and ${gone} sheets.`);}
 }else if(had.length){console.log(`Sample workspaces are already here (${had.length}). Nothing to do. Use --remove to take them out.`);}
 else{
  const add=sampleData(state);
  if(!add.workspaces.length){console.log("Every sample workspace name is already taken. Nothing to add.");process.exit(0);}
  if(state.sheets.length+add.sheets.length>100)throw Error(`That would make ${state.sheets.length+add.sheets.length} sheets; this edition allows 100.`);
  state.workspaces.push(...add.workspaces);state.folders.push(...add.folders);state.sheets.push(...add.sheets);
  await db.tx(async t=>{await writeState(t,stored.revision+1,state,stored.known);await t.exec('DELETE FROM redo_history');});
  const rows=add.sheets.reduce((n,s)=>n+s.rows.length,0);
  console.log(`Added ${add.workspaces.length} workspaces, ${add.folders.length} folders, ${add.sheets.length} sheets and ${rows} rows (revision ${stored.revision+1}).`);
 }
}finally{await db.close().catch(()=>{});await lock?.release?.().catch?.(()=>{});}
process.exit(0);
