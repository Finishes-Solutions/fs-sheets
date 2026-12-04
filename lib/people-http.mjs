// Review 4 (CEL-04, FRM-05): GET /api/people?sheetId=<id> | ?formId=<id>
// The people a picker may offer on one sheet: active accounts that can open the sheet, with their
// role there. Deactivated accounts and people without access never appear. Without accounts (first
// run), everyone in the People list. A form filler who can't open the form's sheet gets an empty
// list (they type an email instead), so a public form never reveals who works on the project.
import {sheetPeople} from './people.mjs';

export function createPeopleHttp({readState,auth,findForm}){
 return {
  async handle(req,res,url,send){
   if(req.method!=='GET'||url.pathname!=='/api/people')return false;
   const state=readState().state,sheetId=url.searchParams.get('sheetId'),formId=url.searchParams.get('formId');
   let sheet=null;
   if(sheetId)sheet=state.sheets.find(s=>s.id===sheetId)||null;
   else if(formId)sheet=findForm(state,formId)?.sheet||null;
   if(!sheet){send(404,{error:'Not found'});return true;}
   if(!auth.usersExist()){send(200,{people:sheetPeople({people:state.people})});return true;}
   const me=auth.user();
   const canOpen=!!me&&(me.isAdmin||auth.perms.canView(me,{sheetId:sheet.id}));
   if(!canOpen){if(formId){send(200,{people:[]});return true;}send(403,{error:'You don’t have access to this sheet.'});return true;}
   const users=auth.users.directory().map(u=>({...u,isAdmin:!!auth.users.getUser(u.id)?.is_admin}));
   send(200,{people:sheetPeople({users,roleOf:u=>auth.perms.effectiveRole(u.id,{workspaceId:sheet.workspaceId,sheetId:sheet.id})})});
   return true;
  },
  // For the save pipeline: may this person (from state.people) be told about this sheet?
  canSee(person,sheet){
   if(!auth.usersExist())return true;
   const u=person?.id?auth.users.getUser(person.id):null;
   return !!u&&!!u.active&&(!!u.is_admin||auth.perms.canView(u.id,{workspaceId:sheet.workspaceId,sheetId:sheet.id}));
  }
 };
}
