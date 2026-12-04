// TBX-08: the Connection section of a "Connected sheet" column: which sheet it links to, which column of the
// linked rows the cells show, whether a row may link to one row or several, and a summary of what depends on
// it ("Linked to HV – Finish schedule · 75 links · used by the rollups …"). Pure helpers (node:test runs them);
// the browser editor calls connectionSettings() and buildColumn() calls connectionColumnFields().
// Stored on the column: connectionSheetId, connectionShowColumnId, connectionMultiple (false = one row).
// lib/columns.mjs shows the chosen column and refuses several links when connectionMultiple is false.

const arr=v=>Array.isArray(v)?v:[];
const escHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Facts about a connected column, from the rows of its sheet.
export function connectionInfo(state,sheet,column){
 const counts=new Map();let links=0,maxPerRow=0;
 for(const r of arr(sheet?.rows)){const refs=arr(r.cells?.[column?.id]);maxPerRow=Math.max(maxPerRow,refs.length);for(const ref of refs){links++;if(ref?.sheetId)counts.set(ref.sheetId,(counts.get(ref.sheetId)||0)+1);}}
 // The source is the stored one, else the sheet most links point at (older columns never stored it).
 const guessed=[...counts.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||'';
 const sourceId=column?.connectionSheetId||guessed;
 const source=arr(state?.sheets).find(s=>s.id===sourceId)||null;
 const dependents=arr(sheet?.columns).filter(c=>(c.type==='rollup'||c.type==='mirror')&&c.connectionColumnId===column?.id);
 const showColumn=source?(source.columns.find(c=>c.id===column?.connectionShowColumnId)||source.columns[0]):null;
 return {sourceId,source,guessed:!column?.connectionSheetId&&!!guessed,links,maxPerRow,otherSheets:[...counts.keys()].filter(id=>id!==sourceId).length,
  dependents:dependents.map(c=>({id:c.id,name:c.name,type:c.type})),showColumn,multiple:column?.connectionMultiple!==false};
}

export function connectionSummary(info){
 const parts=[];
 parts.push(info.source?`Linked to ${info.source.name}`:info.sourceId?'Linked to a sheet you can’t open':'No source sheet yet');
 parts.push(`${info.links} link${info.links===1?'':'s'}`);
 if(info.dependents.length){const names=info.dependents.map(d=>`“${d.name}”`);parts.push(`used by the ${info.dependents.every(d=>d.type==='rollup')?'rollup':'column'}${names.length===1?'':'s'} ${names.length>1?names.slice(0,-1).join(', ')+' and '+names.at(-1):names[0]}`);}
 else parts.push('no rollups use it');
 return parts.join(' · ')+'.';
}

// Editor HTML. `section(key, html)` is the column editor's section wrapper (shown for the connected type).
export function connectionSettings(state,sheet,existing,section,esc=escHtml){
 const info=connectionInfo(state,sheet,existing||{}),sheets=arr(state?.sheets);
 const opt=(v,l,sel)=>`<option value="${esc(v)}" ${sel?'selected':''}>${esc(l)}</option>`;
 const showId=existing?.connectionShowColumnId||'';
 const showOptions=sheets.map(sh=>`<optgroup label="${esc(sh.name)}" data-sheet="${esc(sh.id)}" ${sh.id===info.sourceId?'':'hidden'}>${sh.columns.map((c,i)=>opt(sh.id+'|'+c.id,c.name+(i===0?' (row title)':''),sh.id===info.sourceId&&(showId?c.id===showId:i===0))).join('')}</optgroup>`).join('');
 const rowNoun=(sheet?.name||'').match(/PO/i)?'PO':'row';
 return section('connection',`<fieldset class="connection-settings"><legend>Connection</legend><div class="form-two">
<label class="field">Source sheet<select name="connectionSheetId" id="connection-sheet">${opt('','Choose a sheet',!info.sourceId)}${sheets.map(sh=>opt(sh.id,sh.name+(sh.id===sheet?.id?' (this sheet)':''),sh.id===info.sourceId)).join('')}</select></label>
<label class="field">Show this column<select name="connectionShowColumn" id="connection-show">${showOptions}</select></label></div>
<label class="check-field"><input type="checkbox" name="connectionMultiple" ${info.multiple?'checked':''}> Allow several linked rows per ${esc(rowNoun)}</label>
<p class="hint connection-summary" id="connection-summary">${esc(connectionSummary(info))}${info.guessed?' The source was worked out from the existing links.':''}${info.otherSheets?` ${info.otherSheets} other sheet${info.otherSheets===1?'':'s'} also have links here; they stay until you change them.`:''}</p></fieldset>`);
}

// Column properties from the editor form. `sheet` (optional) lets the editor refuse "one row" while rows still
// hold several links; the server refuses those cells too.
export function connectionColumnFields(f,existing={},sheet=null){
 const sheetId=String(f.connectionSheetId??existing.connectionSheetId??'');
 let show=String(f.connectionShowColumn??'');
 const [showSheet,showCol]=show.split('|');
 const multiple=f.connectionMultiple===undefined?existing.connectionMultiple!==false&&!('connectionSheetId' in f):!!f.connectionMultiple&&f.connectionMultiple!=='false';
 const out={connectionSheetId:sheetId,connectionShowColumnId:showSheet===sheetId&&showCol?showCol:'',connectionMultiple:multiple};
 if(!multiple&&sheet&&existing?.id){const many=arr(sheet.rows).filter(r=>arr(r.cells?.[existing.id]).length>1).length;if(many)throw Error(`${many} row${many===1?' links':'s link'} to several rows. Remove the extra links before allowing one row only.`);}
 return out;
}

// The text a connected cell shows for one linked row: the chosen column, else the row title.
export function linkedRowText(state,column,ref){
 const sh=arr(state?.sheets).find(x=>x.id===ref?.sheetId),row=sh?.rows.find(x=>x.id===ref.rowId);if(!row)return '[Deleted row]';
 const col=(column?.connectionShowColumnId&&sh.columns.find(c=>c.id===column.connectionShowColumnId))||sh.columns[0];
 const v=row.cells?.[col.id];return v===undefined||v===null||v===''?'Untitled':Array.isArray(v)?v.join(', '):typeof v==='object'?String(v.label||v.address||v.url||v.start||''):String(v);
}

// The browser sets the open sheet so buildColumn() can check existing links; node:test leaves it empty.
let sheetContext=()=>null;
export const setConnectionSheetContext=fn=>{sheetContext=typeof fn==='function'?fn:()=>null;};
export const connectionSheet=()=>sheetContext();
