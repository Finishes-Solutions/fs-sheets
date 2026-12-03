// v0.15 viewer: text, CSV/TSV and JSON previews. The endpoint reads at most MAX_TEXT_BYTES of the file and sends
// the result as JSON; the browser draws line numbers, the table and the collapsible tree.
export const MAX_TEXT_BYTES=2*1024*1024,MAX_CSV_ROWS=5000,MAX_CSV_COLS=200,MAX_JSON_BYTES=8*1024*1024;

/** Bytes to text: UTF-8 (BOM stripped) or UTF-16 by its BOM. A cut multi-byte character at the end is dropped. */
export function decodeText(buf){
 if(buf.length>=2&&buf[0]===0xff&&buf[1]===0xfe)return new TextDecoder('utf-16le').decode(buf.subarray(2));
 if(buf.length>=2&&buf[0]===0xfe&&buf[1]===0xff)return new TextDecoder('utf-16be').decode(buf.subarray(2));
 const s=new TextDecoder('utf-8').decode(buf);return s.replace(/^﻿/,'').replace(/�$/,'');
}
/** True when the bytes look like a binary file (NUL bytes or many control characters), not text. */
export function looksBinary(buf){const n=Math.min(buf.length,8192);let bad=0;for(let i=0;i<n;i++){const b=buf[i];if(b===0)return true;if(b<7||(b>13&&b<32&&b!==27))bad++;}return n>0&&bad/n>.1;}

/** Comma, semicolon, tab or pipe: whichever splits the first lines most evenly. */
export function detectDelimiter(text,name=''){
 if(/\.tsv$/i.test(name))return '\t';
 const lines=text.split(/\r?\n/).filter(l=>l.trim()).slice(0,10);let best=',',score=0;
 for(const d of [',',';','\t','|']){const counts=lines.map(l=>splitRow(l,d).length);const min=Math.min(...counts);if(min>1&&counts.every(c=>c===counts[0])&&min>score){best=d;score=min;}else if(!score&&min>1&&min>score){best=d;score=min-.5;}}
 return best;
}
const splitRow=(line,d)=>parseCsv(line,d,{maxRows:1}).rows[0]||[];
/** RFC 4180 CSV: quoted fields with doubled quotes and line breaks inside quotes. */
export function parseCsv(text,delimiter=',',{maxRows=MAX_CSV_ROWS,maxCols=MAX_CSV_COLS}={}){
 const rows=[];let row=[],field='',q=false,i=0,truncated=false,cols=0;const n=text.length;
 const endRow=()=>{row.push(field);field='';if(row.length>maxCols){row.length=maxCols;truncated=true;}cols=Math.max(cols,row.length);rows.push(row);row=[];};
 while(i<n){
  const c=text[i];
  if(q){if(c==='"'){if(text[i+1]==='"'){field+='"';i+=2;continue;}q=false;i++;continue;}field+=c;i++;continue;}
  if(c==='"'&&field===''){q=true;i++;continue;}
  if(c===delimiter){row.push(field);field='';i++;continue;}
  if(c==='\r'||c==='\n'){endRow();if(c==='\r'&&text[i+1]==='\n')i++;i++;if(rows.length>=maxRows){truncated=i<n;break;}continue;}
  field+=c;i++;
 }
 if(i>=n&&(field!==''||row.length))endRow();
 return {rows,cols,truncated};
}

export function csvPreview(buf,name){
 const cut=buf.length>MAX_TEXT_BYTES,text=decodeText(cut?buf.subarray(0,MAX_TEXT_BYTES):buf),delimiter=detectDelimiter(text,name);
 const {rows,cols,truncated}=parseCsv(text,delimiter);
 // A cut file ends mid-row: drop the partial last row.
 if(cut&&rows.length>1)rows.pop();
 return {kind:'csv',delimiter,rows,cols,truncated:truncated||cut};
}
export function textPreview(buf,{kind='text',language=null}={}){
 if(looksBinary(buf))return {kind:'file',reason:'binary'};
 const cut=buf.length>MAX_TEXT_BYTES,text=decodeText(cut?buf.subarray(0,MAX_TEXT_BYTES):buf);
 return {kind,language,text,lines:text.split(/\r\n|\r|\n/).length,truncated:cut};
}
/** JSON: parsed and pretty-printed when it is valid and not too big; otherwise shown as text with the parse error. */
export function jsonPreview(buf){
 if(buf.length>MAX_JSON_BYTES)return {...textPreview(buf,{kind:'text',language:'JSON'}),note:'This JSON file is too large to show as a tree.'};
 const text=decodeText(buf);
 try{const value=JSON.parse(text);return {kind:'json',value,text:JSON.stringify(value,null,2)};}
 catch(e){return {kind:'text',language:'JSON',text,lines:text.split(/\r\n|\r|\n/).length,truncated:false,note:'This file isn’t valid JSON: '+String(e.message).slice(0,200)};}
}
