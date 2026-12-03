// v0.15 files: what a stored file really is, from its first bytes (the idea of AMP's src/lib/fileSniff.ts,
// but for a store that takes any file). The type the browser claims is never used. sniffMime(head, name)
// looks at magic bytes; containers whose bytes don't say what's inside (ZIP → docx/xlsx/pptx, OLE → doc/
// xls/ppt, plain text → csv/md/json/code) use the name's extension only when the bytes agree with it.
// Unknown binary data is application/octet-stream. Pure: no I/O.
//
// inlineSafe(mime): whether GET /api/files/:id may show the file in the browser (images other than SVG,
// PDF, audio, video, plain text). Everything else is sent as a download; SVG/HTML/XML never run as pages.
export const SNIFF_BYTES=4100;
const at=(b,sig,o=0)=>{if(typeof sig==='string')sig=Buffer.from(sig,'latin1');return b.length>=o+sig.length&&b.subarray(o,o+sig.length).equals(Buffer.from(sig));};
export const extOf=name=>{const s=String(name||''),i=s.lastIndexOf('.');return i>0&&i<s.length-1?s.slice(i+1).toLowerCase():'';};

const OOXML='application/vnd.openxmlformats-officedocument';
const ZIP_TYPES={docx:OOXML+'.wordprocessingml.document',xlsx:OOXML+'.spreadsheetml.sheet',pptx:OOXML+'.presentationml.presentation',docm:'application/vnd.ms-word.document.macroEnabled.12',xlsm:'application/vnd.ms-excel.sheet.macroEnabled.12',pptm:'application/vnd.ms-powerpoint.presentation.macroEnabled.12',odt:'application/vnd.oasis.opendocument.text',ods:'application/vnd.oasis.opendocument.spreadsheet',odp:'application/vnd.oasis.opendocument.presentation',epub:'application/epub+zip',jar:'application/java-archive',apk:'application/vnd.android.package-archive',kmz:'application/vnd.google-earth.kmz',rvt:'application/octet-stream'};
const OLE_TYPES={doc:'application/msword',xls:'application/vnd.ms-excel',ppt:'application/vnd.ms-powerpoint',msg:'application/vnd.ms-outlook',rvt:'application/octet-stream',rfa:'application/octet-stream'};
const TEXT_TYPES={txt:'text/plain',log:'text/plain',csv:'text/csv',tsv:'text/tab-separated-values',md:'text/markdown',markdown:'text/markdown',json:'application/json',geojson:'application/geo+json',xml:'application/xml',html:'text/html',htm:'text/html',svg:'image/svg+xml',css:'text/css',js:'text/javascript',mjs:'text/javascript',ts:'text/plain',jsx:'text/plain',tsx:'text/plain',py:'text/x-python',rb:'text/plain',java:'text/plain',c:'text/plain',h:'text/plain',cpp:'text/plain',cs:'text/plain',go:'text/plain',rs:'text/plain',sh:'text/plain',sql:'text/plain',yml:'text/yaml',yaml:'text/yaml',toml:'text/plain',ini:'text/plain',ics:'text/calendar',vcf:'text/vcard',rtf:'application/rtf',kml:'application/vnd.google-earth.kml+xml',dxf:'image/vnd.dxf'};

// ISO base media ("....ftyp<brand>"): video, HEIC/AVIF images.
function ftyp(b){
 if(!at(b,'ftyp',4))return null;const brand=b.subarray(8,12).toString('latin1');
 if(/^(heic|heix|hevc|hevx|heim|heis)$/.test(brand))return 'image/heic';
 if(/^(mif1|msf1)$/.test(brand))return b.subarray(16,64).toString('latin1').includes('avif')?'image/avif':'image/heif';
 if(/^(avif|avis)$/.test(brand))return 'image/avif';
 if(brand==='qt  ')return 'video/quicktime';
 if(/^(M4A |M4B )$/.test(brand))return 'audio/mp4';
 if(/^3g2/.test(brand))return 'video/3gpp2';if(/^3gp/.test(brand))return 'video/3gpp';
 if(brand==='crx ')return 'image/x-canon-cr3';
 return 'video/mp4';
}
function looksText(b){
 if(!b.length)return true;if(b.includes(0))return false;
 // Valid UTF-8 (a cut multi-byte character at the very end is fine).
 let i=at(b,[0xef,0xbb,0xbf])?3:0;const n=b.length;
 while(i<n){const c=b[i];let k=c<0x80?0:(c&0xe0)===0xc0?1:(c&0xf0)===0xe0?2:(c&0xf8)===0xf0?3:-1;if(k<0)return false;if(c<0x80&&c<0x20&&![9,10,12,13,27].includes(c))return false;if(i+k>=n)break;for(let j=1;j<=k;j++)if((b[i+j]&0xc0)!==0x80)return false;i+=k+1;}
 return true;
}
export function sniffMime(head,name=''){
 const b=Buffer.isBuffer(head)?head:Buffer.from(head||[]),ext=extOf(name);
 if(at(b,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))return 'image/png';
 if(at(b,[0xff,0xd8,0xff]))return 'image/jpeg';
 if(at(b,'GIF87a')||at(b,'GIF89a'))return 'image/gif';
 if(at(b,'RIFF')&&at(b,'WEBP',8))return 'image/webp';
 if(at(b,'RIFF')&&at(b,'WAVE',8))return 'audio/wav';
 if(at(b,'RIFF')&&at(b,'AVI ',8))return 'video/x-msvideo';
 if(at(b,'BM')&&b.length>14&&['bmp','dib'].includes(ext))return 'image/bmp';
 if(at(b,[0x49,0x49,0x2a,0x00])||at(b,[0x4d,0x4d,0x00,0x2a]))return /^(dng|cr2|nef|arw)$/.test(ext)?'image/x-raw':'image/tiff';
 if(at(b,[0,0,1,0])&&ext==='ico')return 'image/x-icon';
 if(at(b,'8BPS'))return 'image/vnd.adobe.photoshop';
 if(at(b,'%PDF-'))return 'application/pdf';
 {const f=ftyp(b);if(f)return f;}
 if(at(b,[0x1a,0x45,0xdf,0xa3]))return ext==='mkv'?'video/x-matroska':b.subarray(0,64).toString('latin1').includes('webm')||ext==='webm'?'video/webm':'video/x-matroska';
 if(at(b,'OggS'))return ext==='opus'?'audio/opus':b.subarray(28,40).toString('latin1').includes('theora')||ext==='ogv'?'video/ogg':'audio/ogg';
 if(at(b,'fLaC'))return 'audio/flac';
 if(at(b,'ID3')||(b[0]===0xff&&(b[1]&0xe0)===0xe0&&ext!=='aac'))return 'audio/mpeg';
 if(b[0]===0xff&&(b[1]&0xf6)===0xf0)return 'audio/aac';
 if(at(b,[0x30,0x26,0xb2,0x75,0x8e,0x66,0xcf,0x11]))return ext==='wma'?'audio/x-ms-wma':'video/x-ms-wmv';
 if(at(b,[0x50,0x4b,0x03,0x04])||at(b,[0x50,0x4b,0x05,0x06]))return ZIP_TYPES[ext]||'application/zip';
 if(at(b,[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]))return OLE_TYPES[ext]||'application/x-ole-storage';
 if(at(b,[0x1f,0x8b]))return 'application/gzip';
 if(at(b,"7z\xbc\xaf\x27\x1c"))return 'application/x-7z-compressed';
 if(at(b,'Rar!\x1a\x07'))return 'application/vnd.rar';
 if(at(b,'ustar',257))return 'application/x-tar';
 if(at(b,'AC10'))return 'image/vnd.dwg';
 if(at(b,'{\\rtf'))return 'application/rtf';
 if(at(b,'SQLite format 3\0'))return 'application/vnd.sqlite3';
 if(at(b,[0x00,0x61,0x73,0x6d]))return 'application/wasm';
 if(at(b,'MZ'))return 'application/x-msdownload';
 if(at(b,[0x7f,0x45,0x4c,0x46]))return 'application/x-executable';
 if(at(b,'wOFF'))return 'font/woff';if(at(b,'wOF2'))return 'font/woff2';
 if(at(b,[0,1,0,0,0])&&['ttf'].includes(ext))return 'font/ttf';if(at(b,'OTTO'))return 'font/otf';
 if(looksText(b)){
  const t=b.subarray(0,1024).toString('utf8').replace(/^﻿/,'').trimStart().toLowerCase();
  if(t.startsWith('<svg')||(t.startsWith('<?xml')&&t.includes('<svg')))return 'image/svg+xml';
  if(/^<!doctype html|^<html|^<head|^<body|^<script|^<iframe/.test(t))return 'text/html';
  if(t.startsWith('<?xml'))return TEXT_TYPES[ext]&&/xml|kml|svg/.test(TEXT_TYPES[ext])?TEXT_TYPES[ext]:'application/xml';
  const known=TEXT_TYPES[ext];
  // A text name for text bytes; markup types only when the bytes really are markup (checked above).
  if(known&&!/html|svg|xml/.test(known))return known;
  return 'text/plain';
 }
 return 'application/octet-stream';
}

const INLINE=/^(image\/(png|jpeg|gif|webp|avif|bmp|heic|heif|x-icon)|application\/pdf|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|flac|aac|opus)|text\/plain|text\/csv|text\/markdown|text\/tab-separated-values|application\/json)$/;
export const inlineSafe=mime=>INLINE.test(String(mime||''));
// What the browser is told the bytes are when shown inline: text types as UTF-8 plain text (never run as code).
export const servedType=mime=>/^text\/|^application\/json$/.test(mime||'')?'text/plain; charset=utf-8':mime||'application/octet-stream';
export const isImageMime=m=>/^image\/(png|jpeg|gif|webp|avif|bmp|heic|heif)$/.test(m||'');

