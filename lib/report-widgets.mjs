// UI/UX review 4 (VEW-01): a dashboard chart or total can read a saved report, so one chart covers every
// sheet the report reads (for example the punch lists of five project workspaces). Columns are report
// columns by name ('$status', 'Trade', …), not column ids. Shared by the browser and the server.
import {runReport,valueOf,reportDisplay} from './reporting.mjs';
import {withSources} from './views-scope.mjs';

const blank=v=>v===''||v==null||(Array.isArray(v)&&!v.length);
const num=v=>{if(typeof v==='number')return v;if(v&&typeof v==='object'&&typeof v.valueOf()==='number')return v.valueOf();const n=Number(String(v??'').replace(/[$,%\s]/g,''));return String(v??'').trim()!==''&&Number.isFinite(n)?n:null;};
const reduce=(agg,vals)=>{const n=vals.map(num).filter(v=>v!=null);if(agg==='count')return vals.length;if(!n.length)return 0;if(agg==='sum')return n.reduce((a,b)=>a+b,0);if(agg==='avg')return n.reduce((a,b)=>a+b,0)/n.length;return agg==='min'?Math.min(...n):Math.max(...n);};

export function reportWidgetData(state,w,{limit=8}={}){
 const report=(state.reports||[]).find(r=>r.id===w.reportId);if(!report)return {error:'Report not found. It was deleted or isn’t shared with you.'};
 const agg=w.agg||'count',{rows:all}=runReport(state,withSources(state,report));
 let rows=all;
 if(w.filterColumn&&String(w.filterValue??'')!==''){const want=String(w.filterValue).trim().toLowerCase();rows=rows.filter(e=>reportDisplay(valueOf(e,w.filterColumn)).trim().toLowerCase()===want);}
 const value=e=>w.valueColumn?valueOf(e,w.valueColumn):1,sheets=new Set(rows.map(e=>e.sheetId)).size;
 const base={rows:rows.length,sheet:report.name+` (${sheets} sheet${sheets===1?'':'s'})`,valueColumn:w.valueColumn?{name:w.valueColumn,type:''}:null};
 if(w.type==='metric'||!w.groupBy)return {...base,value:agg==='count'?rows.filter(e=>!w.valueColumn||!blank(valueOf(e,w.valueColumn))).length:reduce(agg,rows.map(value))};
 const groups=new Map(),blanks=[];let dates=true,any=false;
 for(const e of rows){const raw=valueOf(e,w.groupBy);if(blank(raw)){blanks.push(value(e));continue;}any=true;let key=reportDisplay(raw);if(/^\d{4}-\d{2}-\d{2}/.test(key))key=key.slice(0,7);else dates=false;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(value(e));}
 dates=dates&&any;if(!dates&&blanks.length)groups.set('(blank)',blanks);
 let points=[...groups].map(([label,vals])=>({label,value:reduce(agg,vals)}));
 if(dates&&points.length){points.sort((a,b)=>a.label.localeCompare(b.label));points=points.map(p=>({...p,label:new Date(p.label+'-01T00:00:00Z').toLocaleDateString('en-US',{month:'short',year:'2-digit',timeZone:'UTC'})}));}
 else if(w.type==='line')points.sort((a,b)=>a.label.localeCompare(b.label));
 else{points.sort((a,b)=>b.value-a.value);if(points.length>limit){const rest=points.slice(limit-1);points=[...points.slice(0,limit-1),{label:`Other (${rest.length})`,value:agg==='count'||agg==='sum'?rest.reduce((a,p)=>a+p.value,0):reduce(agg,rest.map(p=>p.value))}];}}
 return {...base,points};
}
