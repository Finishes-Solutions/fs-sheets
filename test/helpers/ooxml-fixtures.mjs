// v0.15 viewer: tiny but valid .docx / .pptx / .xlsx packages for the preview converter tests.
import JSZip from 'jszip';
const W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const zip=async files=>{const z=new JSZip();for(const [k,v] of Object.entries(files))z.file(k,v);return z.generateAsync({type:'nodebuffer'});};
const rels=list=>`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id,type,target,ext])=>`<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${ext?' TargetMode="External"':''}/>`).join('')}</Relationships>`;

export async function makeDocx({extraBody=''}={}){
 const p=(text,style)=>`<w:p>${style?`<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`:''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
 const body=p('Site report','Heading1')+`<w:p><w:r><w:t xml:space="preserve">Pour done. </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>No incidents.</w:t></w:r></w:p>`
  +p('&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(2)&gt;')
  +`<w:p><w:hyperlink r:id="rIdBad"><w:r><w:t>bad link</w:t></w:r></w:hyperlink> <w:hyperlink r:id="rIdGood"><w:r><w:t>good link</w:t></w:r></w:hyperlink></w:p>`
  +`<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Trade</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Hours</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Concrete</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>112</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`+extraBody;
 return zip({
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  '_rels/.rels':rels([['rId1','officeDocument','word/document.xml']]),
  'word/_rels/document.xml.rels':rels([['rIdS','styles','styles.xml'],['rIdBad','hyperlink','javascript:alert(3)',true],['rIdGood','hyperlink','https://example.com/a?b=1',true]]),
  'word/styles.xml':`<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
  'word/document.xml':`<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
 });
}

const A='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const slide=(title,body)=>`<?xml version="1.0" encoding="UTF-8"?><p:sld ${A}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
 <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274638"/><a:ext cx="8229600" cy="1143000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="262626"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="4400" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>
 <p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="1600200"/><a:ext cx="8229600" cy="4525963"/></a:xfrm><a:prstGeom prst="ellipse"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:pPr><a:buChar char="•"/></a:pPr><a:r><a:rPr sz="2400"/><a:t>${body}</a:t></a:r></a:p></p:txBody></p:sp>
 <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>
 </p:spTree></p:cSld></p:sld>`;
export async function makePptx(){
 return zip({
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
  '_rels/.rels':rels([['rId1','officeDocument','ppt/presentation.xml']]),
  'ppt/_rels/presentation.xml.rels':rels([['rId2','slide','slides/slide1.xml'],['rId3','slide','slides/slide2.xml']]),
  'ppt/presentation.xml':`<?xml version="1.0" encoding="UTF-8"?><p:presentation ${A}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`,
  'ppt/slides/slide1.xml':slide('Harbor View','Topped out &lt;script&gt;x()&lt;/script&gt;'),
  'ppt/slides/slide2.xml':slide('Next month','Pour Level 5'),
 });
}

const S='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export async function makeXlsx(){
 return zip({
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
  '_rels/.rels':rels([['rId1','officeDocument','xl/workbook.xml']]),
  'xl/_rels/workbook.xml.rels':rels([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','worksheet','worksheets/sheet2.xml'],['rId3','sharedStrings','sharedStrings.xml'],['rId4','styles','styles.xml']]),
  'xl/workbook.xml':`<?xml version="1.0" encoding="UTF-8"?><workbook ${S}><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/><sheet name="Sched&lt;ule&gt;" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  'xl/sharedStrings.xml':`<?xml version="1.0" encoding="UTF-8"?><sst ${S}><si><t>Item</t></si><si><t>Total</t></si><si><t>&lt;b onclick=x&gt;Concrete</t></si></sst>`,
  'xl/styles.xml':`<?xml version="1.0" encoding="UTF-8"?><styleSheet ${S}><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts><font/><font><b/></font></fonts><fills><fill/></fills><cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="164" fontId="1"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet1.xml':`<?xml version="1.0" encoding="UTF-8"?><worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1234.5</v></c></row><row r="3"><c r="B3" s="1"><f>SUM(B2:B2)</f><v>1234.5</v></c></row></sheetData></worksheet>`,
  'xl/worksheets/sheet2.xml':`<?xml version="1.0" encoding="UTF-8"?><worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Foundations</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>`,
 });
}
