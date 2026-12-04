// TBX-03 / TBX-05: pure helpers for the sheet toolbar's personal view (no DOM, no absolute imports, so
// node --test can check them). A sort or filter made from the toolbar is personal: it is kept in this browser
// for the signed-in person and sheet, and only "Save for everyone" writes it into the sheet (sheet.sorts,
// sheet.savedFilters) where everyone sees it.

export const viewKey=(userId,sheetId)=>'sheets-view:'+(userId||'local')+':'+sheetId;
export function readView(storage,key){try{const v=JSON.parse(storage.getItem(key)||'null');return v&&typeof v==='object'?v:{};}catch{return {};}}
export function writeView(storage,key,view){const clean={};if(Array.isArray(view?.sorts))clean.sorts=view.sorts;if(view?.filter&&Array.isArray(view.filter.conditions))clean.filter=view.filter;if(Array.isArray(view?.hiddenColumns)&&view.hiddenColumns.length)clean.hiddenColumns=view.hiddenColumns;try{if(Object.keys(clean).length)storage.setItem(key,JSON.stringify(clean));else storage.removeItem(key);}catch{}return clean;}

const colOf=(sheet,id)=>(sheet?.columns||[]).find(c=>c.id===id);
const validSorts=(sheet,sorts)=>(Array.isArray(sorts)?sorts:[]).filter(x=>x&&colOf(sheet,x.columnId)&&['asc','desc'].includes(x.direction));

// The sort the grid uses: your own if you set one, else the sheet's shared sort.
export function effectiveSorts(sheet,view){return validSorts(sheet,Array.isArray(view?.sorts)?view.sorts:sheet?.sorts);}
export const sortIsPersonal=(sheet,view)=>Array.isArray(view?.sorts);

// The filter the grid uses: your unsaved filter, else the saved filter you applied (by id), else none.
export function effectiveFilter(sheet,view,savedId){
 if(view?.filter&&Array.isArray(view.filter.conditions)&&view.filter.conditions.length)return {...view.filter,personal:true,name:''};
 const f=(sheet?.savedFilters||[]).find(x=>x.id===savedId);return f?{...f,personal:false}:null;
}

export const CHOICE_TYPES=new Set(['select','multiselect','contact','people','checkbox','symbol','tags','approval']);
const MULTI=new Set(['multiselect','people','tags']);
export const isChoiceColumn=c=>!!c&&(CHOICE_TYPES.has(c.type)||Array.isArray(c.options)&&c.options.length>0);
const textOf=v=>v==null?'':typeof v==='object'?String(v.name??v.label??v.email??v.value??''):String(v);
// Values in a cell, as the strings a checklist compares (multi-value columns split on commas).
export function cellTokens(c,v){
 if(c?.type==='checkbox')return [v===true||v==='true'?'true':'false'];
 if(Array.isArray(v))return v.map(textOf).map(s=>s.trim()).filter(Boolean);
 const s=textOf(v).trim();if(!s)return [];
 return MULTI.has(c?.type)?s.split(',').map(x=>x.trim()).filter(Boolean):[s];
}
// The choices a checklist offers for a column: its options, people, or the values already in the sheet.
export function choicesFor(sheet,c,{people=[],get=(s,r,col)=>r.cells?.[col.id]}={}){
 if(!c)return [];
 if(c.type==='checkbox')return [{value:'true',label:'Checked'},{value:'false',label:'Unchecked'}];
 const seen=new Map();const add=(v,l=v)=>{const k=String(v).trim();if(k&&!seen.has(k.toLowerCase()))seen.set(k.toLowerCase(),{value:k,label:String(l).trim()||k});};
 for(const o of Array.isArray(c.options)?c.options:[])add(typeof o==='object'?(o.value??o.label??o.name):o);
 if(c.type==='contact'||c.type==='people')for(const p of people)if(p?.name)add(p.name);
 for(const r of sheet?.rows||[]){if(seen.size>=200)break;for(const t of cellTokens(c,get(sheet,r,c)))add(t);}
 return [...seen.values()];
}
// Operators that make sense for a column. Choice columns use a checklist ("is any of", "is none of").
export function operatorsFor(c,all){
 const pick=keep=>keep.map(k=>all.find(([v])=>v===k)).filter(Boolean);// in this order: the first is the default
 if(isChoiceColumn(c))return pick(['anyOf','noneOf','empty','notEmpty']);
 const num=['number','currency','percent','rating','duration','autoNumber','quantity','rollup'].includes(c?.type),date=['date','datetime','createdAt','updatedAt'].includes(c?.type);
 const keep=num?['equals','not','gt','gte','lt','lte','empty','notEmpty']:date?['equals','before','after','today','past','next7','empty','notEmpty']:['contains','notContains','equals','not','empty','notEmpty'];
 return pick(keep);
}
export const needsValue=op=>!['empty','notEmpty','today','past','next7'].includes(op);
export const listValue=v=>Array.isArray(v)?v.map(String):String(v??'').split(',').map(x=>x.trim()).filter(Boolean);

// "Status is Delivered", "Status is any of Delivered, Shipped", "ETA is in the past".
export function conditionText(sheet,cond,operators=[]){
 const c=colOf(sheet,cond.columnId),name=c?.name||({$locked:'Row is locked',$attachments:'Attachments',$comments:'Comments'}[cond.columnId]||'A column');
 const opLabel=(operators.find(([v])=>v===cond.operator)||[])[1]||cond.operator;
 if(!needsValue(cond.operator))return name+' '+opLabel;
 if(cond.operator==='anyOf'||cond.operator==='noneOf'){const vals=listValue(cond.value).map(v=>c?.type==='checkbox'?(v==='true'?'Checked':'Unchecked'):v);
  if(cond.operator==='anyOf'&&vals.length===1)return name+' is '+vals[0];
  if(cond.operator==='noneOf'&&vals.length===1)return name+' is not '+vals[0];
  return name+' '+opLabel+' '+(vals.length>3?vals.slice(0,3).join(', ')+' +'+(vals.length-3):vals.join(', '));}
 return name+' '+opLabel+' '+String(cond.value??'');
}
// "ETA ↑", "ETA ↑ +1".
export function sortText(sheet,sorts){const v=validSorts(sheet,sorts);if(!v.length)return '';const first=colOf(sheet,v[0].columnId).name+' '+(v[0].direction==='desc'?'↓':'↑');return v.length>1?first+' +'+(v.length-1):first;}

// A saved filter with the same name (ignoring case and spaces), other than `exceptId`.
export function duplicateFilter(sheet,name,exceptId=null){const n=String(name||'').trim().toLowerCase();return n?(sheet?.savedFilters||[]).find(f=>f.id!==exceptId&&String(f.name||'').trim().toLowerCase()===n)||null:null;}

// "Ask Marcus Bell to edit." / "Ask Marcus Bell or Dana Wu to edit." / "Ask the sheet’s owner to edit."
export function askLine(role,names=[]){
 const can=role==='commenter'?'You can view, filter and comment.':'You can view, filter and export.';
 const who=names.length?names.slice(0,2).join(' or '):'the sheet’s owner';
 return can+' Ask '+who+' to edit.';
}

// The phone "More" sheet: what it lists, given the role and whether cells are selected.
export function phoneMoreItems({readOnly=false,hasSelection=false,canEdit=!readOnly}={}){
 const items=[['sort','Sort'],['columns-manager',readOnly?'Show or hide columns':'Columns'],['row-comments','Comments'],['sheet-history','History'],['share-sheet','Share'],['export-menu','Export']];
 if(canEdit&&hasSelection)items.push(['tbx-format','Format cells']);
 items.push(['sheet-summary','Summary']);
 if(canEdit)items.push(['format-rules','Format rules'],['tbx-all-tools','All tools']);
 else items.push(['tbx-print','Print']);
 return items;
}
