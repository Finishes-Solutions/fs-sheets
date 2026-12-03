// v0.15 files: PLACEHOLDER for Part L's in-app viewer. Part L's public/file-viewer.mjs replaces this file on
// merge; every place that opens a file (Files cells, row attachments, proofs) calls only this export, through
// openFiles() in public/files.mjs.
//
// openFileViewer(files, index): files is an array of
//   {id, attachmentId, name, mime, size, url, downloadUrl, thumbUrl, createdBy, createdAt, legacy}
// where id is the stored file id (GET /api/files/:id streams it, with Range; /meta, /thumb, ?download=1),
// url is what to show (same-origin /api/files/<id>, or an old data: URL when legacy is true), and index is
// the file to open first (prev/next go through the rest).
export function openFileViewer(files,index=0){
 const f=files?.[index];if(!f)return;
 if(f.legacy&&f.url.startsWith('data:')){const a=document.createElement('a');a.href=f.url;a.download=f.name||'file';a.click();return;}
 window.open(f.url,'_blank','noopener');
}
