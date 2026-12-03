// v0.15 viewer: which renderer a file opens in, shared by the browser viewer (public/file-viewer.mjs) and the
// preview endpoint (lib/file-preview). Pure functions only: the browser loads this file through the static whitelist.
const EXT_KIND={
 png:'image',jpg:'image',jpeg:'image',gif:'image',webp:'image',avif:'image',bmp:'image',svg:'image',ico:'image',
 pdf:'pdf',docx:'docx',docm:'docx',pptx:'pptx',pptm:'pptx',xlsx:'xlsx',xlsm:'xlsx',
 md:'markdown',markdown:'markdown',mdown:'markdown',
 csv:'csv',tsv:'csv',json:'json',geojson:'json',
 mp4:'video',m4v:'video',webm:'video',mov:'video',ogv:'video',
 mp3:'audio',m4a:'audio',aac:'audio',wav:'audio',oga:'audio',ogg:'audio',opus:'audio',flac:'audio',
 txt:'text',log:'text',ini:'text',cfg:'text',conf:'text',env:'text',rtf:'file',
};
// Text files shown with line numbers; the value is the language label in the details panel.
const CODE={js:'JavaScript',mjs:'JavaScript',cjs:'JavaScript',ts:'TypeScript',tsx:'TypeScript',jsx:'JavaScript',py:'Python',rb:'Ruby',go:'Go',rs:'Rust',java:'Java',kt:'Kotlin',swift:'Swift',c:'C',h:'C',cpp:'C++',hpp:'C++',cs:'C#',php:'PHP',sh:'Shell',bash:'Shell',zsh:'Shell',ps1:'PowerShell',sql:'SQL',html:'HTML',htm:'HTML',css:'CSS',scss:'SCSS',xml:'XML',yaml:'YAML',yml:'YAML',toml:'TOML',vue:'Vue',svelte:'Svelte',dockerfile:'Dockerfile',makefile:'Makefile',gradle:'Gradle',lua:'Lua',r:'R',pl:'Perl'};
const MIME_KIND=[
 [/^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/,'image'],
 [/^application\/pdf$/,'pdf'],
 [/^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document$/,'docx'],
 [/^application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation$/,'pptx'],
 [/^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet$/,'xlsx'],
 [/^text\/(markdown|x-markdown)$/,'markdown'],
 [/^text\/(csv|tab-separated-values)$/,'csv'],
 [/^application\/(json|geo\+json|ld\+json)$/,'json'],
 [/^video\/(mp4|webm|ogg|quicktime)$/,'video'],
 [/^audio\/(mpeg|mp3|mp4|x-m4a|aac|wav|x-wav|wave|ogg|webm|flac|opus)$/,'audio'],
];
const LABEL={image:'Image',pdf:'PDF document',docx:'Word document',pptx:'PowerPoint presentation',xlsx:'Excel workbook',markdown:'Markdown',text:'Text',code:'Code',csv:'Table (CSV)',json:'JSON',video:'Video',audio:'Audio',file:'File'};
const FILE_LABEL={zip:'ZIP archive','7z':'7-Zip archive',rar:'RAR archive',tar:'Archive',gz:'Archive',dwg:'AutoCAD drawing',dxf:'AutoCAD exchange file',rvt:'Revit model',rfa:'Revit family',ifc:'IFC model',skp:'SketchUp model',doc:'Word 97–2003 document',xls:'Excel 97–2003 workbook',ppt:'PowerPoint 97–2003 presentation',heic:'HEIC photo',tif:'TIFF image',tiff:'TIFF image',psd:'Photoshop document',ai:'Illustrator file',eps:'EPS file',exe:'Program',dmg:'Disk image',msg:'Outlook message',eml:'Email message',key:'Keynote presentation',numbers:'Numbers spreadsheet',pages:'Pages document',rtf:'Rich text document'};
export const extOf=name=>{const n=String(name||'').toLowerCase().split(/[\\/]/).pop();if(['dockerfile','makefile'].includes(n))return n;const i=n.lastIndexOf('.');return i>0?n.slice(i+1):'';};
// The renderer: image, pdf, docx, pptx, xlsx, markdown, text, code, csv, json, video, audio, or file (a card with Download).
// The extension wins over a generic MIME (uploads often arrive as application/octet-stream or text/plain).
export function fileKind(file){
 const ext=extOf(file?.name),mime=String(file?.mime||file?.type||'').toLowerCase().split(';')[0].trim();
 if(['dwg','dxf','rvt','rfa','heic','heif','tif','tiff','zip','doc','xls','ppt'].includes(ext))return 'file';
 if(CODE[ext])return 'code';
 if(EXT_KIND[ext])return EXT_KIND[ext];
 for(const [re,k] of MIME_KIND)if(re.test(mime))return k;
 if(/^text\//.test(mime))return 'text';
 return 'file';
}
export const codeLanguage=name=>CODE[extOf(name)]||null;
// Kinds whose preview the server builds as a sandboxed HTML page.
export const htmlKinds=new Set(['docx','pptx','xlsx','markdown']);
// Kinds the server sends as JSON ({text}/{rows}).
export const dataKinds=new Set(['text','code','csv','json']);
export function typeLabel(file){const ext=extOf(file?.name),k=fileKind(file);if(k==='file')return FILE_LABEL[ext]||(ext?ext.toUpperCase()+' file':'File');if(k==='image'&&ext)return ext==='svg'?'SVG image':(ext==='jpg'?'JPEG':ext.toUpperCase())+' image';if(k==='code')return (codeLanguage(file?.name)||'Code')+' file';return LABEL[k];}
export function formatSize(bytes){const n=Number(bytes);if(!Number.isFinite(n)||n<0)return '';if(n<1024)return n+' B';const u=['KB','MB','GB','TB'];let v=n/1024,i=0;while(v>=1024&&i<u.length-1){v/=1024;i++;}return (v>=100?Math.round(v):v>=10?v.toFixed(1):v.toFixed(1)).toString().replace(/\.0$/,'')+' '+u[i];}
// What the URL of a file's bytes is: an explicit url/data URL (old base64 attachments) or the files API.
export const fileUrl=(file,download=false)=>file?.url||file?.data||('/api/files/'+encodeURIComponent(file?.id)+(download?'?download=1':''));
