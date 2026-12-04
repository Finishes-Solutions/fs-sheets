// v0.14 Part H: data column types (rollup, quantity, lookupSelect, approval). Shared by the browser,
// the formula engine, reports, exports and the save pipeline. Pure functions; no imports from
// columns.mjs (it imports this module).
export const dataColumnTypes=[['rollup','Rollup'],['quantity','Quantity with unit'],['lookupSelect','Dropdown from another sheet'],['approval','Approval status']];
export const DATA_TYPES=dataColumnTypes.map(([t])=>t);
export const ROLLUP_AGGREGATES=[['sum','Sum'],['count','Count linked rows'],['avg','Average'],['min','Minimum'],['max','Maximum'],['countFilled','Count filled'],['join','Join values']];
export const STANDARD_UNITS=['SF','LF','EA','SY','CY','HR'];
export const APPROVAL_STATUSES=['Pending','Approved','Rejected','Changes requested'];
const blank=v=>v==null||v==='';
const lc=v=>String(v??'').trim().toLowerCase();
const isObj=v=>v&&typeof v==='object'&&!Array.isArray(v);
const fail=(msg,status)=>{throw Object.assign(Error(msg),status?{status}:{});};

// ---- Quantity ----
export const unitsFor=c=>[...new Set([...STANDARD_UNITS,...(Array.isArray(c?.units)?c.units:[])].map(u=>String(u).trim()).filter(Boolean))];
const canonicalUnit=(c,u)=>unitsFor(c).find(x=>lc(x)===lc(u));
export function parseQuantity(c,v){
 if(isObj(v)){const value=Number(v.value);if(!Number.isFinite(value))fail(`${c.name}: enter a number`);const unit=blank(v.unit)?'':canonicalUnit(c,v.unit);if(unit===undefined)fail(`${c.name}: unknown unit ${v.unit}`);return unit&&unit!==(c.defaultUnit||'')?{value,unit}:value;}
 if(typeof v==='number'){if(!Number.isFinite(v))fail(`${c.name}: enter a number`);return v;}
 const m=String(v).trim().match(/^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?)\s*([A-Za-z][\w./-]{0,11})?$/);
 if(!m||m[1]===''||!Number.isFinite(Number(m[1].replaceAll(',',''))))fail(`${c.name}: enter a quantity such as 120 SF`);
 const value=Number(m[1].replaceAll(',',''));if(!m[2])return value;
 const unit=canonicalUnit(c,m[2]);if(!unit)fail(`${c.name}: unknown unit “${m[2]}”. Add it to the column's custom units.`);
 return unit===(c.defaultUnit||'')?value:{value,unit};
}
export const validQuantity=v=>typeof v==='number'?Number.isFinite(v):isObj(v)&&typeof v.value==='number'&&Number.isFinite(v.value)&&typeof v.unit==='string'&&v.unit.length<=12&&Object.keys(v).every(k=>k==='value'||k==='unit');
export function quantityOf(c,raw){if(blank(raw))return null;if(typeof raw==='number')return {value:raw,unit:c?.defaultUnit||''};if(isObj(raw)&&Number.isFinite(raw.value))return {value:raw.value,unit:raw.unit||c?.defaultUnit||''};return null;}
const fmtNumber=n=>new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(n);
export function quantityText(c,raw){const q=quantityOf(c,raw);if(!q)return typeof raw==='string'?raw:'';return q.unit?`${fmtNumber(q.value)} ${q.unit}`:fmtNumber(q.value);}
// Totals per unit for a list of raw quantity cells (blank and non-quantity values are skipped).
export function sumByUnit(c,raws){const totals=new Map();for(const raw of raws){const q=quantityOf(c,raw);if(!q)continue;totals.set(q.unit,(totals.get(q.unit)||0)+q.value);}return [...totals].map(([unit,total])=>({unit,total:Number(total.toPrecision(15))})).sort((a,b)=>unitsFor(c).indexOf(a.unit)-unitsFor(c).indexOf(b.unit)||a.unit.localeCompare(b.unit));}
export const unitTotalsText=(c,raws)=>sumByUnit(c,raws).map(t=>t.unit?`${fmtNumber(t.total)} ${t.unit}`:fmtNumber(t.total)).join(' · ');
// A number that prints with its unit in report tables, CSV and PDF while still comparing, sorting
// and summing as a number (valueOf/toString return the plain value).
export class Quantity{constructor(value,unit){this.value=value;this.unit=unit;}valueOf(){return this.value;}toString(){return String(this.value);}toJSON(){return {value:this.value,unit:this.unit};}}

// ---- Dropdown from another sheet ----
export function lookupSource(state,c){const s=state?.sheets?.find(x=>x.id===c?.sourceSheetId),col=s?.columns.find(x=>x.id===c.sourceColumnId||x.name===c.sourceColumnId);return s&&col?{sheet:s,column:col}:null;}
// Distinct non-blank values of the source column, in source row order, each with the first row holding it.
export function lookupOptions(state,c,get){const src=lookupSource(state,c);if(!src)return [];const seen=new Set(),out=[];
 for(const r of src.sheet.rows){let v=get?get(src.sheet,r,src.column):r.cells[src.column.id];if(Array.isArray(v))v=v.join(', ');else if(isObj(v))v=v.label||v.value||v.name||v.address||'';v=String(v??'').trim();if(!v||v.startsWith('#')&&get||seen.has(v))continue;seen.add(v);out.push({value:v,rowId:r.id});if(out.length>=2000)break;}
 return out;}
export const lookupValue=raw=>isObj(raw)?String(raw.value??''):blank(raw)?'':String(raw);
export const lookupOptionValue=o=>JSON.stringify({value:o.value,rowId:o.rowId});
export function parseLookup(c,v){
 if(isObj(v))return {value:String(v.value??'').trim(),rowId:String(v.rowId??'')};
 const text=String(v);
 if(text.startsWith('{"value":')){try{const o=JSON.parse(text);if(isObj(o)&&typeof o.value==='string')return o.rowId?{value:o.value,rowId:String(o.rowId)}:o.value;}catch{}}
 return text.trim();
}
export const validLookup=v=>typeof v==='string'?v.length<=1000:isObj(v)&&typeof v.value==='string'&&v.value.length<=1000&&typeof v.rowId==='string'&&v.rowId.length<=100&&Object.keys(v).every(k=>k==='value'||k==='rowId');
// {missing:true} when the stored value no longer appears in the source column.
export function lookupStatus(state,c,raw,get){const value=lookupValue(raw);if(!value)return {missing:false,value};if(!lookupSource(state,c))return {missing:true,value,message:'The source sheet or column was removed.'};const options=lookupOptions(state,c,get);if(options.some(o=>o.value===value))return {missing:false,value};return {missing:true,value,message:`“${value}” is no longer in the source column.`};}

// ---- Approval ----
const STATUS_WORDS={approve:'Approved',approved:'Approved',reject:'Rejected',rejected:'Rejected',pending:'Pending','changes requested':'Changes requested','request changes':'Changes requested',changes:'Changes requested'};
export function parseApproval(c,v){
 if(isObj(v)){const status=APPROVAL_STATUSES.find(s=>lc(s)===lc(v.status))||STATUS_WORDS[lc(v.status)];if(!status)fail(`${c.name}: choose ${APPROVAL_STATUSES.join(', ')}`);const out={status};for(const k of ['by','at'])if(typeof v[k]==='string'&&v[k])out[k]=v[k];if(typeof v.note==='string'&&v.note.trim())out.note=v.note.trim().slice(0,500);return out;}
 const status=APPROVAL_STATUSES.find(s=>lc(s)===lc(v))||STATUS_WORDS[lc(v)];if(!status)fail(`${c.name}: choose ${APPROVAL_STATUSES.join(', ')}`);return {status};
}
export const validApproval=v=>isObj(v)&&APPROVAL_STATUSES.includes(v.status)&&['by','at','note'].every(k=>v[k]===undefined||typeof v[k]==='string'&&v[k].length<=(k==='note'?500:200))&&(v.at===undefined||!Number.isNaN(Date.parse(v.at)))&&Object.keys(v).every(k=>['status','by','at','note'].includes(k));
export const approvalStatus=raw=>isObj(raw)?raw.status||'':typeof raw==='string'?raw:'';
export const approversOf=c=>(Array.isArray(c?.approvers)?c.approvers:[]).map(x=>String(x).trim()).filter(Boolean);
// Who may decide an approval cell (CEL-05): anyone when accounts are off (user null). When the column
// names approvers, only they decide, whatever their sheet role (commenters and viewers included) and
// even if someone else owns the sheet. With no approvers named, system admins and sheet owners/admins.
export function canApprove(c,{user=null,role=null}={}){
 if(!user)return true;
 const me=[lc(user.name),lc(user.email)].filter(Boolean),list=approversOf(c);
 if(list.length)return list.some(a=>me.includes(lc(a)));
 return !!user.isAdmin||role==='owner'||role==='admin';
}
// Asking for approval: set Pending on a blank cell, or again after changes were requested or it was rejected.
export const ASK_FROM=['','Changes requested','Rejected'];
const sameDecision=(a,b)=>approvalStatus(a)===approvalStatus(b)&&(isObj(a)?a.note||'':'')===(isObj(b)?b.note||'':'');
// Save-pipeline rule. Non-approvers may only ask for approval (blank → Pending). Every real change is
// stamped with who and when (the client cannot forge them); approvers get an inbox item (and email,
// through the existing notify machinery) when a row is set to Pending. Only sheet owners/admins may
// change a column's approver list. New sheets (copies, imports, templates) are taken as they are.
export const canManageApprovers=({user=null,role=null}={})=>!user||!!user.isAdmin||role==='owner'||role==='admin';
export function enforceApprovals(before,after,{actor='Local',user=null,roleOn=()=>null,client='',now=new Date().toISOString(),newId=()=>Math.random().toString(36).slice(2)}={}){
 const oldSheets=new Map((before?.sheets||[]).map(s=>[s.id,s]));let changed=0;
 for(const s of after.sheets){const cols=s.columns.filter(c=>c.type==='approval');if(!cols.length)continue;const old=oldSheets.get(s.id);if(!old||old===s)continue;
  let role;const roleNow=()=>role===undefined?(role=roleOn(s)):role;
  for(const c of cols){const oc=old.columns.find(x=>x.id===c.id);if(JSON.stringify(approversOf(oc?.type==='approval'?oc:null))!==JSON.stringify(approversOf(c))&&!canManageApprovers({user,role:roleNow()}))fail(`Only sheet owners can change the approvers of ${c.name}.`,403);}
  const oldRows=new Map(old.rows.map(r=>[r.id,r]));
  for(const r of s.rows){const prev=oldRows.get(r.id);if(prev===r)continue;
   for(const c of cols){const oc=old.columns.find(x=>x.id===c.id),was=oc?.type==='approval'?prev?.cells?.[c.id]??'':'',cur=r.cells?.[c.id]??'';
    if(blank(was)&&blank(cur))continue;
    if(!blank(was)&&!blank(cur)&&sameDecision(was,cur)){if(JSON.stringify(was)!==JSON.stringify(cur))r.cells={...r.cells,[c.id]:was};continue;}
    const asking=ASK_FROM.includes(approvalStatus(was))&&approvalStatus(cur)==='Pending';
    if(client==='form'&&!asking)fail(`${c.name}: forms can only submit an approval as Pending.`,403);
    if(!asking&&!canApprove(c,{user,role:roleNow()}))fail(approversOf(c).length?`Only ${approversOf(c).length>1?approversOf(c).slice(0,-1).join(', ')+' or '+approversOf(c).at(-1):approversOf(c)[0]} can decide ${c.name}. You can ask them for approval.`:`Only sheet owners can change ${c.name}.`,403);
    changed++;if(blank(cur))continue;
    const stamped={status:approvalStatus(cur),by:String(actor||'Local').slice(0,200),at:now};if(isObj(cur)&&cur.note)stamped.note=String(cur.note).slice(0,500);
    r.cells={...r.cells,[c.id]:stamped};
    if(stamped.status==='Pending'&&approversOf(c).length){after.inbox||=[];const title=String(r.cells[s.columns[0]?.id]??'').slice(0,80)||'a row';
     for(const name of approversOf(c)){const person=(after.people||[]).find(p=>lc(p.email)===lc(name)||lc(p.name)===lc(name)),to=person?.name||name;if(lc(to)===lc(actor))continue;
      after.inbox.push({id:newId(),sheetId:s.id,rowId:r.id,to,by:actor,at:now,kind:'approval',read:false,text:`${actor} asked for approval of “${title}” (${c.name}) in ${s.name}`.slice(0,500)});}}
   }}
 }
 return changed;
}

// ---- Rollup ----
const numeric=v=>typeof v==='number'?Number.isFinite(v):typeof v==='string'&&v.trim()!==''&&Number.isFinite(Number(v));
export function rollupAggregate(values,aggregate='sum'){
 const filled=values.filter(v=>!blank(v)&&!(Array.isArray(v)&&!v.length)),nums=filled.filter(numeric).map(Number);
 switch(aggregate){
  case 'count':return values.length;
  case 'countFilled':return filled.length;
  case 'avg':return nums.length?nums.reduce((a,b)=>a+b,0)/nums.length:'';
  case 'min':return nums.length?Math.min(...nums):'';
  case 'max':return nums.length?Math.max(...nums):'';
  case 'join':return filled.map(v=>Array.isArray(v)?v.join(', '):String(v)).join(', ');
  default:return nums.reduce((a,b)=>a+b,0);
 }
}
// get(sheet,row,column) is the calculator's value function, so rollups see formulas and other rollups.
// Deleted rows and sheets without the chosen column are skipped.
export function rollupValue(state,row,c,get){
 const refs=row.cells?.[c.connectionColumnId];if(!Array.isArray(refs))return rollupAggregate([],c.rollupAggregate);const values=[];
 for(const ref of refs){const sh=state.sheets.find(x=>x.id===ref?.sheetId),r=sh?.rows.find(x=>x.id===ref.rowId),col=sh?.columns.find(x=>x.id===c.rollupColumn)||sh?.columns.find(x=>lc(x.name)===lc(c.rollupColumn));if(!r||!col)continue;values.push(get(sh,r,col));}
 return rollupAggregate(values,c.rollupAggregate);
}

// ---- Shared column contract hooks (called from lib/columns.mjs) ----
export function parseDataCell(c,v){switch(c.type){case 'quantity':return parseQuantity(c,v);case 'lookupSelect':return parseLookup(c,v);case 'approval':return parseApproval(c,v);default:return v;}}
export function validDataCell(c,v){switch(c.type){case 'quantity':return validQuantity(v);case 'lookupSelect':return validLookup(v);case 'approval':return validApproval(v);default:return ['string','number','boolean'].includes(typeof v);}}
// The value formulas, filters, sorting and reports see.
export function dataCellValue(c,v){switch(c.type){case 'quantity':return quantityOf(c,v)?.value??(typeof v==='string'?v:'');case 'lookupSelect':return lookupValue(v);case 'approval':return approvalStatus(v);default:return v;}}
export function displayDataCell(v,c){if(c.type==='quantity'&&typeof v==='number')return quantityText(c,v);return null;}
// Column configuration checks (server validateShapes).
export function validateDataColumn(sheet,c){
 if(!DATA_TYPES.includes(c.type))return;
 const strings=(a,max,len)=>a===undefined||Array.isArray(a)&&a.length<=max&&a.every(x=>typeof x==='string'&&x.length<=len);
 if(c.type==='rollup'&&(!sheet.columns.some(x=>x.id===c.connectionColumnId&&x.type==='connected')||typeof c.rollupColumn!=='string'||!c.rollupColumn||!ROLLUP_AGGREGATES.some(([a])=>a===(c.rollupAggregate||'sum'))))throw Error('Invalid rollup configuration');
 if(c.type==='quantity'&&(!strings(c.units,30,12)||c.defaultUnit!==undefined&&c.defaultUnit!==''&&!unitsFor(c).includes(c.defaultUnit)))throw Error('Invalid quantity configuration');
 if(c.type==='lookupSelect'&&(typeof c.sourceSheetId!=='string'||typeof c.sourceColumnId!=='string'||!c.sourceSheetId||!c.sourceColumnId))throw Error('Invalid dropdown source');
 if(c.type==='approval'&&!strings(c.approvers,50,200))throw Error('Invalid approvers');
}
// Column editor: the extra fields each type stores. Throws readable errors.
export function dataColumnFields(type,f,existing={}){
 const list=v=>String(v??'').split(',').map(x=>x.trim()).filter(Boolean);
 if(type==='rollup'){const out={connectionColumnId:f.rollupConnectionId??existing.connectionColumnId??'',rollupColumn:String(f.rollupColumn??existing.rollupColumn??'').trim(),rollupAggregate:f.rollupAggregate||existing.rollupAggregate||'sum'};if(!out.connectionColumnId||!out.rollupColumn)throw Error('Choose a connected column and the field to roll up.');return out;}
 if(type==='quantity'){const units=[...new Set(list(f.customUnits??(existing.units||[]).join(',')).map(u=>u.toUpperCase().slice(0,12)))].filter(u=>!STANDARD_UNITS.includes(u)),defaultUnit=String(f.defaultUnit??existing.defaultUnit??'').trim();if(units.some(u=>!/^[A-Z][\w./-]{0,11}$/i.test(u)))throw Error('Units start with a letter and have up to 12 characters.');if(defaultUnit&&![...STANDARD_UNITS,...units].includes(defaultUnit))throw Error('Choose a default unit from the list.');return {units,defaultUnit};}
 if(type==='lookupSelect'){const [sourceSheetId,sourceColumnId]=String(f.lookupSource??(existing.sourceSheetId?existing.sourceSheetId+'|'+existing.sourceColumnId:'')).split('|');if(!sourceSheetId||!sourceColumnId)throw Error('Choose the sheet column that supplies the dropdown.');return {sourceSheetId,sourceColumnId};}
 if(type==='approval')return {approvers:list(f.approvers??(existing.approvers||[]).join(',')).slice(0,50),options:[...APPROVAL_STATUSES]};
 return {};
}
export const dataSections=type=>DATA_TYPES.includes(type)?[type]:[];
export const dataTypeHints={rollup:'Totals or lists a field from the rows linked in a connected-sheet column.',quantity:'A number with a unit (SF, LF, EA, SY, CY, HR or your own). Type 120 SF.',lookupSelect:'One choice from the live values of a column in another sheet.',approval:'Pending, Approved, Rejected or Changes requested, with who and when. Only the named approvers decide (sheet owners when no one is named).'};
export const dataGlyphs={rollup:'Σ',quantity:'⊞',lookupSelect:'⇣',approval:'✓'};

// ---- Reports and exports ----
export function reportValue(c,raw,computed){if(c?.type==='quantity'){const q=quantityOf(c,raw);return q&&q.unit?new Quantity(q.value,q.unit):computed;}return computed;}
export const reportText=v=>v instanceof Quantity?quantityText({},{value:v.value,unit:v.unit}):null;
// Plain text for CSV export (round-trips through import).
export function csvValue(c,raw,computed){if(c.type==='quantity')return quantityText(c,raw);return computed;}
const excelUnit=u=>String(u).replace(/["\\]/g,'');
// Adjusts an exported Excel cell (lib/excel-export.mjs) for data types.
export function excelDataCell(c,raw,cell){
 if(c.type==='quantity'){const q=quantityOf(c,raw);if(q&&q.unit&&cell.t==='n')cell.numFmt=`General" ${excelUnit(q.unit)}"`;}
 if(c.type==='approval'&&isObj(raw)&&raw.by){const note=`${raw.status} by ${raw.by}${raw.at?' on '+String(raw.at).slice(0,10):''}${raw.note?'\n'+raw.note:''}`;cell.note=cell.note?cell.note+'\n\n'+note:note;}
 return cell;
}
