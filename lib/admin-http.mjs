// ADM-01 / ADM-06: extra Admin routes, kept out of lib/auth-http.mjs (one hook line calls handle()).
//
//  GET  /api/admin/access/user/:id         everything shared with a person, directly or through groups, with granters
//  POST /api/admin/users/:id/unlock        clear a wrong-password lock so the person can sign in at once
//  POST /api/admin/users/:id/sign-out      end every session of that person (live streams too)
// All need a system admin.
import {httpError} from './users.mjs';
import {personShares} from './access-list.mjs';

export function createAdminHttp({users,groups,readState,currentUser,live=null,json,readJSON}){
 const adminOnly=()=>{const me=currentUser();if(!users.usersExist())throw httpError(401,'Create the first account first.');if(!me)throw httpError(401,'Sign in to continue.');if(!me.isAdmin)throw httpError(403,'Only an admin can do that.');return me;};
 return {
  // Returns true when the request was answered here.
  async handle(req,res,url){
   const p=url.pathname,m=req.method;
   const am=p.match(/^\/api\/admin\/access\/user\/([^/]+)$/);
   if(am&&m==='GET'){
    adminOnly();const id=decodeURIComponent(am[1]),u=users.getUser(id);if(!u)throw httpError(404,'User not found.');
    const shares=personShares({userId:u.id,userShares:users.listShares(),groupShares:groups.listShares(),memberships:groups.memberships(),users:users.list()});
    return json(res,200,{userId:u.id,groups:groups.groupsOf(u.id),shares});
   }
   const um=p.match(/^\/api\/admin\/users\/([^/]+)\/(unlock|sign-out)$/);
   if(um){
    const me=adminOnly();if(m!=='POST')return json(res,405,{error:'Method not allowed'});await readJSON(req);
    const id=decodeURIComponent(um[1]);
    if(um[2]==='unlock')return json(res,200,{ok:true,...await users.unlock(id,{by:me})});
    if(id===me.id)throw httpError(409,'Use Sign out on your own account menu instead.');
    const r=await users.endSessions(id,{by:me});try{live?.dropKey(id);}catch{}
    return json(res,200,{ok:true,...r});
   }
   return false;
  },
 };
}
