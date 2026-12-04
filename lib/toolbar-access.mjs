// TBX-05: who a viewer or commenter can ask for edit access ("Ask Marcus Bell to edit."). The owners and admins
// shared directly on the sheet, then on its workspace (active accounts only, owners first). Names only: no emails,
// no roles, so a viewer learns nothing more than who runs the sheet.
const ORDER={owner:0,admin:1};
export function askNames({users,state,type,id,limit=3}){
 const sheet=type==='sheet'?(state?.sheets||[]).find(s=>s.id===id):null,wsId=type==='workspace'?id:sheet?.workspaceId;
 const shares=[...(sheet?users.listShares({resourceType:'sheet',resourceId:id}):[]),...(wsId?users.listShares({resourceType:'workspace',resourceId:wsId}):[])]
  .filter(s=>s&&s.role in ORDER).sort((a,b)=>ORDER[a.role]-ORDER[b.role]);
 const names=[];
 for(const s of shares){const u=users.getUser(s.userId);if(u&&u.active!==false&&u.active!==0&&u.name&&!names.includes(u.name))names.push(u.name);if(names.length>=limit)break;}
 return names;
}
