// Human-readable "Item" names for audit entries (v0.14 Part F).
//
// "Budget › Status · Row name" for a cell, "Budget · Row name" for a row, the sheet / workspace / report /
// user name otherwise. Names come from the current workspace first, then from what the entry itself
// recorded (details.row, details.column, details.item, before/after of a delete or rename), then from
// older history (a deleted sheet's last name) and Trash. The id is shown only when nothing is known.
const COLLECTION={workspace:'workspaces',folder:'folders',report:'reports',dashboard:'dashboards',scenario:'scenarios',datatable:'dataTables',view:'dynamicViews',portfolio:'portfolios',request:'requests',person:'people'};
const str=v=>v==null?'':typeof v==='string'?v:typeof v==='object'?(typeof v.name==='string'?v.name:JSON.stringify(v)):String(v);
const short=(v,n=80)=>{const s=str(v).replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s;};
const cellText=v=>v==null?'':Array.isArray(v)?v.map(cellText).join(', '):typeof v==='object'?str(v):String(v);

// state: current workspace (read-only). userName(id) -> name. lookup: {sheetName(id), workspaceName(id)} for
// things no longer in the state (each may return null). Returns entry -> string. Build one per query.
export function createItemNamer({state=null,userName=()=>null,lookup={}}={}){
 const sheets=new Map((state?.sheets||[]).map(s=>[s.id,s])),rowMaps=new Map(),cache=new Map();
 const once=(k,f)=>{if(!cache.has(k))cache.set(k,f());return cache.get(k);};
 const rowOf=(s,id)=>{let m=rowMaps.get(s.id);if(!m){m=new Map(s.rows.map((r,i)=>[r.id,[r,i]]));rowMaps.set(s.id,m);}return m.get(id);};
 const primary=s=>s.columns.find(c=>c.primary)||s.columns[0];
 const findIn=(key,id)=>(Array.isArray(state?.[key])?state[key]:[]).find(x=>x&&x.id===id);
 const wsName=id=>id?findIn('workspaces',id)?.name||once('w:'+id,()=>lookup.workspaceName?.(id)||null):null;
 const sheetName=(id,e)=>{if(!id)return null;const s=sheets.get(id);if(s)return s.name;if(e?.entityType==='sheet'&&e.entityId===id){const own=e.action==='sheet.rename'?e.after:e.before??e.after;if(own)return short(own,120);}return once('s:'+id,()=>lookup.sheetName?.(id)||null);};
 const rowName=(e,d)=>{const s=sheets.get(e.sheetId);if(s&&e.rowId){const hit=rowOf(s,e.rowId);if(hit){const p=primary(s);const t=p?short(cellText(hit[0].cells?.[p.id])):'';return t||'Row '+(hit[1]+1);}}return short(d.row)||null;};
 const colName=(e,d)=>{const s=sheets.get(e.sheetId);const c=s?.columns.find(x=>x.id===e.columnId);if(c)return c.name;if(d.column)return short(d.column);if(e.entityType==='column')return short(d.item?.name||(e.action==='column.rename'?e.after:e.before??e.after))||null;return null;};
 return function itemName(e){
  if(!e)return '';
  const d=e.details&&typeof e.details==='object'?e.details:{};
  const type=e.entityType||'';
  if(type==='user'||type==='person'){const n=(e.entityId&&userName(e.entityId))||(type==='person'&&findIn('people',e.entityId)?.name)||d.name||d.email||d.item?.name;if(n)return short(n,120);}
  if(type==='trash'&&d.name)return short(d.name,120);
  const sheet=sheetName(e.sheetId,e),col=e.columnId||type==='column'?colName(e,d):null,row=e.rowId?rowName(e,d):null;
  if(sheet||col||row){
   const sub=type==='form'||type==='automation'?short(sheets.get(e.sheetId)?.[type+'s']?.find(x=>x.id===e.entityId)?.name||d.item?.name||d.form||(/\.rename$/.test(e.action)?e.after:e.before??e.after)||''):'';
   let label=[sheet,col,sub].filter(Boolean).join(' › ');
   if(row)label+=(label?' · ':'')+row;
   if(!sheet&&e.sheetId&&label)label='Deleted sheet › '+label;
   if(label)return label;
  }
  const key=COLLECTION[type];
  if(key&&e.entityId){const x=findIn(key,e.entityId);const n=x?.name??x?.title??(type==='workspace'?wsName(e.entityId):null)??d.item?.name??d.item?.title??(/\.(rename)$/.test(e.action)?e.after:e.before??e.after);if(n)return short(n,120);}
  if(e.workspaceId&&!e.sheetId){const n=wsName(e.workspaceId);if(n)return short(n,120);}
  if(d.name)return short(d.name,120);
  if(e.sheetId)return 'Sheet '+String(e.sheetId).slice(0,8);
  return e.entityId?String(e.entityId).slice(0,40):'';
 };
}


// Names of things that are gone, from Trash and from the audit log itself (indexed by sheet_id).
// v0.15 J: Postgres is async, so load() reads them (once per audit query or export) and the lookups
// answer from what it read.
export function historyLookup(db){
 let trash=new Map(),sheets=new Map();
 return {
  async load(){
   const t=new Map(),s=new Map();
   try{for(const r of await db.all('SELECT DISTINCT ON (item_id) item_id,name FROM trash ORDER BY item_id,deleted_at DESC,seq DESC'))t.set(r.item_id,r.name);}catch(e){console.error('Audit item names (trash): '+e.message);}
   try{for(const r of await db.all("SELECT DISTINCT ON (sheet_id) sheet_id,action,before,after FROM audit_log WHERE sheet_id IS NOT NULL AND action IN ('sheet.create','sheet.rename','sheet.delete') ORDER BY sheet_id,id DESC"))s.set(r.sheet_id,r);}catch(e){console.error('Audit item names (history): '+e.message);}
   trash=t;sheets=s;return this;
  },
  sheetName:id=>{const t=trash.get(id);if(t)return t;const r=sheets.get(id);return r?(r.action==='sheet.delete'?r.before:r.after)||null:null;},
  workspaceName:id=>trash.get(id)||null,
 };
}
