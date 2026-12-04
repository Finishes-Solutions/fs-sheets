// ADM-04: audit actions in words. Shared by the Admin audit log (browser) and the CSV export (lib/audit.mjs).
// actionWords('dashboard.delete') → 'Deleted dashboard' (rows); actionOption('form.submit') → 'Form submitted' (filter).
// The code itself stays in tooltips and in the export's "Action code" column.
const NOUN={access:'access request',attachment:'attachment',audit:'audit',automation:'automation',approval:'approval',cell:'cell',column:'column',comment:'comment',dashboard:'dashboard',datatable:'data table',dataTable:'data table',dynamicView:'dynamic view',file:'file',folder:'folder',form:'form',group:'group',history:'change',import:'import',portfolio:'portfolio',proof:'proof',report:'report',row:'row',scenario:'scenario',settings:'settings',share:'access',sheet:'sheet',trash:'Trash',user:'user',version:'version',view:'view',widget:'chart',workflow:'workflow',workspace:'workspace',auth:'sign-in',person:'person',request:'request'};
// verb → [verb-first past tense, noun-first participle]
const VERB={create:['Created','created'],add:['Added','added'],update:['Changed','changed'],edit:['Edited','edited'],delete:['Deleted','deleted'],remove:['Removed','removed'],rename:['Renamed','renamed'],move:['Moved','moved'],reorder:['Reordered','reordered'],restore:['Restored','restored'],purge:['Emptied','emptied'],submit:['Submitted','submitted'],upload:['Uploaded','uploaded'],migrate:['Moved storage of','storage moved'],run:['Ran','ran'],sync:['Synced','synced'],apply:['Applied','applied'],request:['Requested','requested'],approve:['Approved','approved'],decline:['Declined','declined'],withdraw:['Withdrew','withdrawn'],set:['Set','set'],cleanup:['Cleaned up','cleaned up'],unlock:['Unlocked','unlocked'],send:['Sent','sent'],complete:['Completed','completed'],enable:['Turned on','turned on'],disable:['Turned off','turned off'],duplicate:['Duplicated','duplicated'],copy:['Copied','copied'],import:['Imported','imported'],export:['Exported','exported']};
const EXACT={
 'auth.login':['Signed in','Signed in'],'auth.logout':['Signed out','Signed out'],'auth.login_failed':['Sign-in failed','Sign-in failed'],
 'share.set':['Shared','Access given'],'share.remove':['Removed access','Access removed'],'share.cleanup':['Removed access to a deleted item','Access to deleted item removed'],
 'cell.bulk_update':['Changed many cells','Cells changed in bulk'],'history.undo':['Undid a change','Undo'],'history.redo':['Redid a change','Redo'],
 'user.notify_update':['Changed notification settings','Notification settings changed'],'user.sign_out_all':['Signed out everywhere','Signed out everywhere'],'user.unlock':['Unlocked sign-in','Sign-in unlocked'],
 'group.member_add':['Added to group','Member added'],'group.member_remove':['Removed from group','Member removed'],
 'access.request':['Requested access','Access requested'],'access.approve':['Approved access','Access approved'],'access.decline':['Declined access','Access declined'],'access.withdraw':['Withdrew access request','Access request withdrawn'],
 'trash.purge':['Deleted from Trash forever','Deleted forever'],'trash.restore':['Restored from Trash','Restored from Trash'],
 'import.excel':['Imported Excel file','Excel imported'],'import.smartsheet':['Imported from Smartsheet','Smartsheet imported'],'import.folder':['Imported folder','Folder imported'],'import.config_delete':['Deleted import settings','Import settings deleted'],
 'view.edit_row':['Edited row from a view','Row edited from a view'],'audit.error':['Changes not recorded','Recording error'],'version.restore':['Restored a version','Version restored'],'version.create':['Saved a version','Version saved'],
 'automation.run':['Automation ran','Automation ran'],'datatable.sync':['Synced data table','Data table synced'],'scenario.apply':['Applied scenario','Scenario applied'],'file.migrate':['Moved file storage','File storage moved'],
};
const words=s=>String(s||'').replace(/_/g,' ');
const cap=s=>s?s[0].toUpperCase()+s.slice(1):s;
export const entityWord=e=>NOUN[e]||words(e);
// Group label for the filter ('form' → 'Forms').
export const entityGroup=e=>{const n=entityWord(e);return cap(e==='auth'?'Sign-ins':e==='share'?'Sharing':e==='history'?'Undo and redo':n.endsWith('s')?n:n+'s');};
function split(a){const s=String(a||''),i=s.indexOf('.');return i<0?[s,'']:[s.slice(0,i),s.slice(i+1)];}
export function actionWords(a){
 const code=String(a||'');if(!code)return '—';if(EXACT[code])return EXACT[code][0];
 const [e,v]=split(code),verb=VERB[v];if(verb)return verb[0]+' '+entityWord(e);
 return cap(entityWord(e))+(v?' '+words(v):'');
}
export function actionOption(a){
 const code=String(a||'');if(!code)return '—';if(EXACT[code])return EXACT[code][1];
 const [e,v]=split(code),verb=VERB[v];if(verb)return cap(entityWord(e))+' '+verb[1];
 return cap(entityWord(e))+(v?' '+words(v):'');
}
export const SIGN_IN_ACTIONS=['auth.login','auth.logout','auth.login_failed'];
