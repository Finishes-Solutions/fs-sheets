// v0.16 P: the HTTP side of forms, kept out of server.mjs (one hook line calls handle()).
//
//  GET  /f/:formId                          the form page (signed-in people: name prefilled and locked)
//  GET  /api/forms/:formId/rows?q=          update forms: rows to choose from (row filter + search by the primary
//                                           and lookup columns) → {rows:[{id,title,lookups}], total, more}
//  GET  /api/forms/:formId/rows/:rowId      update forms: the row's current answers → {id,title,lookups,values,log}
//  *    /api/forms/:formId/uploads…         resumable uploads from the page (lib/files-http.mjs handleForm())
//  POST /api/forms/:formId/submit           {answers, submitter?, rowId? (update), fileIds?[], files? (old base64)}
//                                           → {ok,rowId,revision} | 400 {error, problems, fieldErrors}
//
// Who may use them: anyone who may submit the form — auth-http (FORM_PATH) lets public forms through signed out and
// needs view access to the sheet otherwise; server.mjs's access-code gate (before the first account) does the same.
// Audit: form.submit / form.update (with the row's cell changes, so the row history shows them), file.upload.
// Notifications: inbox items (in the same save) and emails (outbox, when email is set up) to form.notify.to.
import {findForm,renderFormPage,buildSubmission,formRows,formRowValues,formEmails,FORM_PATH} from './forms.mjs';
import {formSettings} from './form-settings.mjs';

const err=(status,message,extra={})=>Object.assign(Error(message),{status},extra);
const CSP="default-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const notFound='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Form not found</title><p style="font:16px/1.5 -apple-system,Segoe UI,sans-serif;padding:40px">This form no longer exists.</p>';

export function createFormsHttp({readState,save,files,maxBytes,appUrl='',mail=null,log=console}){
 const owner=(req,client)=>req.user?.id?'user:'+req.user.id:'client:'+(client||'local');
 // What the upload code needs to know about a form.
 function uploadRules(sheet,form){
  const set=formSettings(form,{sheet,maxFileMB:maxBytes/1024/1024}),col=set.filesColumnId?sheet.columns.find(c=>c.id===set.filesColumnId):null;
  if(!form.allowFiles&&!col)throw err(403,'This form does not accept files.');
  if(set.closed)throw err(403,'This form is closed and isn’t accepting responses.');
  const colLimit=Number(col?.maxFileMB)>0?Number(col.maxFileMB)*1024*1024:Infinity;
  return {formId:form.id,sheetId:sheet.id,columnId:col?.id||null,limit:Math.round(Math.min(set.maxFileMB*1024*1024,colLimit,maxBytes)),accept:col?.fileTypes||'',maxFiles:set.maxFiles};
 }
 async function readBody(req,limit){
  if(!String(req.headers['content-type']||'').startsWith('application/json'))throw err(415,'JSON required');
  let body='',size=0;const decoder=new TextDecoder();
  for await(const chunk of req){size+=chunk.length;if(size>limit){req.resume();throw err(413,'This response is too large.');}body+=decoder.decode(chunk,{stream:true});}
  body+=decoder.decode();try{return JSON.parse(body||'{}');}catch{throw err(400,'Could not read the response.');}
 }
 async function submit(req,fid,{client}){
  if(req.headers.origin){let host='';try{host=new URL(req.headers.origin).host;}catch{}if(host!==req.headers.host)throw err(403,'Origin rejected');}
  const input=await readBody(req,15*1024*1024);// old pages still send base64 files (5 × 2 MB)
  const first=findForm(readState().state,fid);if(!first)throw err(404,'This form no longer exists.');
  const storedFiles=Array.isArray(input.fileIds)&&input.fileIds.length?await files.formFiles(input.fileIds,{formId:fid,req,client}):[];
  if(Array.isArray(input.files)&&input.files.length&&readState().body.length>56*1024*1024)throw err(413,'The workspace is nearly full, so this form can’t take files right now. Submit without files, or ask the owner to free up space.');
  const user=req.user?{name:req.user.name}:null;
  for(let attempt=0;attempt<4;attempt++){
   const cur=readState(),sub=buildSubmission(cur.state,fid,input,{user,storedFiles});
   try{
    const result=await save(sub.state,cur.revision,`${sub.mode==='update'?'Form update':'Form submission'}: ${sub.formName}`,false,sub.actor,'form',false,null,{action:sub.mode==='update'?'form.update':'form.submit',entityType:'form',entityId:fid,sheetId:sub.sheetId,details:{rowId:sub.rowId,form:sub.formName,mode:sub.mode,changed:sub.changed.length,files:sub.fileNames.length}});
    if(sub.fileIds.length){const set=formSettings(first.form,{sheet:first.sheet});await files.claimFormFiles(sub.fileIds,{sheetId:sub.sheetId,rowId:sub.rowId,columnId:set.filesColumnId}).catch(e=>log.error('Could not file form uploads under their row: '+e.message));}
    if(mail?.configured()){const msgs=formEmails(sub,{appUrl});if(msgs.length)Promise.all(msgs.map(m=>mail.enqueue(m))).then(()=>mail.deliver(),e=>log.error('Could not queue form email: '+e.message));}
    return {ok:true,rowId:sub.rowId,revision:result.revision,mode:sub.mode};
   }catch(e){if(e.status!==409||attempt===3)throw e;}
  }
 }
 async function handle(req,res,url,send,{actor='Local',client=''}={}){
  const p=url.pathname,m=req.method,match=p.match(FORM_PATH);if(!match)return false;
  const fid=match[1],rest=p.split('/').slice(p.startsWith('/f/')?3:4);// [] | ['submit'] | ['rows', id?] | ['uploads', …]
  if(p.startsWith('/f/')){
   if(m!=='GET'&&m!=='HEAD')return false;
   const hit=findForm(readState().state,fid);
   res.writeHead(hit?200:404,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Content-Security-Policy':url.searchParams.get('embed')==='1'?CSP.replace("frame-ancestors 'none'","frame-ancestors 'self'"):CSP/* FRM-07: “Fill in here” shows this page in a dialog of the app */});
   res.end(m==='HEAD'?undefined:hit?renderFormPage(hit.sheet,hit.form,{user:req.user||null,maxBytes}):notFound);return true;
  }
  try{
   const hit=findForm(readState().state,fid);
   if(rest[0]==='uploads'){if(!hit)return send(404,{error:'This form no longer exists.'}),true;let form;try{form=uploadRules(hit.sheet,hit.form);}catch(e){if(!req.complete)req.resume();return send(e.status||400,{error:e.message}),true;}return await files.handleForm(req,res,url,send,{actor,client,form});}
   if(rest[0]==='rows'&&m==='GET'){
    if(!hit)return send(404,{error:'This form no longer exists.'}),true;
    if(formSettings(hit.form).mode!=='update')return send(404,{error:'This form adds new rows.'}),true;
    if(formSettings(hit.form).closed)return send(403,{error:'This form is closed and isn’t accepting responses.'}),true;
    if(rest.length===1)return send(200,formRows(hit.sheet,hit.form,{q:String(url.searchParams.get('q')||'').slice(0,200),limit:Math.max(1,Math.min(100,Number(url.searchParams.get('limit'))||50))})),true;
    return send(200,formRowValues(hit.sheet,hit.form,decodeURIComponent(rest[1]))),true;
   }
   if(rest[0]==='submit'&&m==='POST')return send(200,await submit(req,fid,{actor,client})),true;
   return send(m==='GET'||m==='POST'?404:405,{error:'Not found'}),true;
  }catch(e){
   if(!req.complete)req.resume();
   return send(e.status||400,{error:e.message,...(e.problems?{problems:e.problems}:{}),...(e.fieldErrors?{fieldErrors:e.fieldErrors}:{})}),true;
  }
 }
 return {handle,owner};
}
