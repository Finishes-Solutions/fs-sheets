// v0.13 admin: pure helpers behind the Admin area (public/admin-helpers.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {explainAccess,accessRows,adminGuard,filterUsers,paginate,auditQuery,dayBounds,exportFilename,normalizeEntry,prettyJSON,clip,describeItem,grantableRoles,canManageRole,maxRole,normalizeTab,generatePassword,passwordProblem,validEmail,activeFilterCount,emptyAuditFilters,groupedActions,actionLabel,initials,slug} from '../public/admin-helpers.mjs';

test('effective role explanation: higher of workspace and sheet role',()=>{
 assert.deepEqual(explainAccess({workspaceRole:'editor'}),{role:'editor',via:'workspace',text:'Editor via workspace'});
 assert.deepEqual(explainAccess({sheetRole:'viewer'}),{role:'viewer',via:'sheet',text:'Viewer on this sheet'});
 assert.equal(explainAccess({workspaceRole:'viewer',sheetRole:'admin'}).text,'Admin on this sheet (raises Viewer via workspace)');
 assert.equal(explainAccess({workspaceRole:'viewer',sheetRole:'admin'}).role,'admin');
 assert.equal(explainAccess({workspaceRole:'editor',sheetRole:'viewer'}).text,'Editor via workspace (sheet role Viewer has no effect)');
 assert.equal(explainAccess({workspaceRole:'editor',sheetRole:'editor'}).text,'Editor via workspace');
 assert.deepEqual(explainAccess({}),{role:null,via:null,text:'No access'});
 assert.equal(explainAccess({isSystemAdmin:true,workspaceRole:'viewer'}).via,'system');
 assert.equal(explainAccess({resourceType:'workspace',workspaceRole:'owner'}).text,'Owner on this workspace');
});
test('access rows merge sheet and workspace shares, highest role first',()=>{
 const users=[{id:'a',name:'Ann'},{id:'b',name:'Bob'},{id:'c',name:'Cy'}];
 const rows=accessRows({resourceType:'sheet',sheetShares:[{userId:'b',role:'admin'},{userId:'c',role:'viewer'}],workspaceShares:[{userId:'a',role:'editor'},{userId:'c',role:'commenter'}],users});
 assert.deepEqual(rows.map(r=>[r.user.id,r.role,r.via]),[['b','admin','sheet'],['a','editor','workspace'],['c','commenter','workspace']]);
 assert.equal(rows[2].sheetRole,'viewer');
 assert.equal(accessRows({resourceType:'sheet',sheetShares:[{userId:'zz',role:'viewer'}],users}).at(0).user.name,'Unknown user');
});
test('role helpers',()=>{
 assert.equal(maxRole('viewer','owner'),'owner');assert.equal(maxRole(null,'editor'),'editor');assert.equal(maxRole(null,null),null);
 assert.ok(!grantableRoles('admin',false).includes('owner'));assert.ok(grantableRoles('owner',false).includes('owner'));assert.ok(grantableRoles(null,true).includes('owner'));
 assert.equal(grantableRoles('admin',false)[0],'admin');
 assert.ok(canManageRole('admin'));assert.ok(canManageRole('owner'));assert.ok(!canManageRole('editor'));assert.ok(canManageRole(null,true));
});
test('admin guard rails: own admin, self-deactivation, last active admin',()=>{
 const users=[{id:'me',isAdmin:true,active:true},{id:'b',isAdmin:true,active:true},{id:'c',isAdmin:false,active:true},{id:'d',isAdmin:true,active:false}];
 assert.match(adminGuard({users,currentUserId:'me',targetId:'me',change:{isAdmin:false}}),/own admin/);
 assert.match(adminGuard({users,currentUserId:'me',targetId:'me',change:{active:false}}),/deactivate your own/);
 assert.equal(adminGuard({users,currentUserId:'me',targetId:'b',change:{isAdmin:false}}),null);
 const two=[{id:'me',isAdmin:false,active:true},{id:'b',isAdmin:true,active:true},{id:'d',isAdmin:true,active:false}];
 assert.match(adminGuard({users:two,currentUserId:'me',targetId:'b',change:{active:false}}),/At least one active admin/);
 assert.match(adminGuard({users:two,currentUserId:'me',targetId:'b',change:{isAdmin:false}}),/At least one active admin/);
 assert.equal(adminGuard({users,currentUserId:'me',targetId:'c',change:{active:false}}),null);
 assert.equal(adminGuard({users,currentUserId:'me',targetId:'missing',change:{active:false}}),null);
 assert.equal(adminGuard({users,currentUserId:'me',targetId:'me',change:{name:'x'}}),null);
});
test('user search and status filters',()=>{
 const users=[{id:1,name:'Zed',email:'z@x.com',active:true},{id:2,name:'amy',email:'AMY@corp.com',active:false,isAdmin:true},{id:3,name:'Bo',email:'bo@x.com'}];
 assert.deepEqual(filterUsers(users,'corp').map(u=>u.id),[2]);
 assert.deepEqual(filterUsers(users,'').map(u=>u.id),[3,1,2],'active first, then by name');
 assert.deepEqual(filterUsers(users,'','inactive').map(u=>u.id),[2]);
 assert.deepEqual(filterUsers(users,'','admins').map(u=>u.id),[2]);
 assert.deepEqual(filterUsers(users,'  BO ','active').map(u=>u.id),[3]);
});
test('pagination clamps and reports ranges',()=>{
 assert.deepEqual(paginate(120,50,50),{offset:50,limit:50,from:51,to:100,page:2,pages:3,hasPrev:true,hasNext:true});
 assert.equal(paginate(120,500,50).offset,100);
 assert.deepEqual(paginate(0,0,50),{offset:0,limit:50,from:0,to:0,page:1,pages:1,hasPrev:false,hasNext:false});
 assert.equal(paginate(10,-5,50).offset,0);
});
test('audit query string: blanks skipped, stable order, dates become whole local days',()=>{
 const f={...emptyAuditFilters(),q:' budget ',userId:'u1',sheetId:'s 1',from:'2026-03-01',to:'2026-03-31'};
 const q=new URLSearchParams(auditQuery(f,{limit:50,offset:0,format:'csv'}));
 assert.deepEqual([...q.keys()],['q','userId','sheetId','from','to','hideSignIns','limit','offset','format']);// ADM-04: sign-ins hidden by default
 assert.equal(q.get('q'),'budget');assert.equal(q.get('sheetId'),'s 1');assert.equal(q.get('offset'),'0');
 const b=dayBounds('2026-03-01','2026-03-31');assert.equal(q.get('from'),b.from);assert.equal(q.get('to'),b.to);
 const from=new Date(b.from),to=new Date(b.to);
 assert.equal(from.getDate(),1);assert.equal(from.getHours(),0);assert.equal(to.getDate(),31);assert.equal(to.getHours(),23);assert.equal(to.getMilliseconds(),999);
 assert.equal(auditQuery(emptyAuditFilters()),'hideSignIns=1');assert.equal(auditQuery({...emptyAuditFilters(),hideSignIns:''}),'');
 assert.equal(auditQuery({from:'03/01/2026'}),'','invalid dates are dropped');
 assert.equal(activeFilterCount(f),5);
});
test('export filenames',()=>{
 const now=new Date(2026,11,2,9);
 assert.equal(exportFilename({},'csv',now),'audit-log-2026-12-02.csv');
 assert.equal(exportFilename({from:'2026-11-01'},'json',now,{sheet:'Q4 Budget / Main!'}),'audit-log-q4-budget-main-2026-11-01_to_now-2026-12-02.json');
 assert.equal(exportFilename({to:'2026-11-30'},'xml',now,{workspace:'Field Ops'}),'audit-log-field-ops-start_to_2026-11-30-2026-12-02.csv');
 assert.equal(slug('  Été — Plan  '),'ete-plan');
});
test('audit entries normalize from either casing',()=>{
 const snake=normalizeEntry({id:7,at:'2026-01-01T00:00:00Z',user_id:'u',user_name:'Ann',action:'cell.update',entity_type:'cell',sheet_id:'s',row_id:'r',column_id:'c',before:'1',after:'2',details:'{"a":1}'});
 assert.equal(snake.userName,'Ann');assert.equal(snake.sheetId,'s');assert.equal(snake.columnId,'c');assert.equal(snake.entityType,'cell');
 assert.equal(normalizeEntry({userName:'Bo',action:'auth.login'}).userName,'Bo');
 assert.equal(normalizeEntry({}).action,'');
});
test('JSON pretty printing and clipping',()=>{
 assert.equal(prettyJSON('{"a":1}'),'{\n  "a": 1\n}');
 assert.equal(prettyJSON({b:[1]}),'{\n  "b": [\n    1\n  ]\n}');
 assert.equal(prettyJSON('plain text'),'plain text');
 assert.equal(prettyJSON('{broken'),'{broken');
 assert.equal(prettyJSON(null),'');
 assert.equal(clip('abcdef',4),'abc…');assert.equal(clip(null),'');assert.equal(clip({a:1},50),'{"a":1}');
});
test('item descriptions use names the client knows',()=>{
 const state={workspaces:[{id:'w',name:'Ops'}],sheets:[{id:'s',name:'Budget',workspaceId:'w',columns:[{id:'c',name:'Status'}],rows:[{id:'r0'},{id:'r1'}]}]};
 assert.equal(describeItem({sheetId:'s',columnId:'c',rowId:'r1'},state),'Budget › Status · Row 2');
 assert.equal(describeItem({workspaceId:'w'},state),'Ops');
 assert.equal(describeItem({sheetId:'gone12345678',rowId:'abcdefgh'},state),'Sheet gone1234 · Row abcdef');
 assert.equal(describeItem({entityId:'u-1'},state),'u-1');
 assert.equal(describeItem({},state),'—');
});
test('misc: tabs, passwords, emails, labels',()=>{
 assert.equal(normalizeTab('audit'),'audit');assert.equal(normalizeTab('nope'),'users');assert.equal(normalizeTab(undefined),'users');
 const pw=generatePassword(16);assert.equal(pw.length,16);assert.match(pw,/^[A-Za-z2-9]+$/);assert.doesNotMatch(pw,/[0O1lI]/);
 assert.equal(generatePassword(3,()=>[0,1,2]),'ABC');
 assert.match(passwordProblem('short'),/at least 8/);assert.match(passwordProblem('longenough','other'),/match/);assert.equal(passwordProblem('longenough'),null);
 assert.ok(validEmail(' a@b.co '));assert.ok(!validEmail('a@b'));assert.ok(!validEmail(''));
 assert.equal(actionLabel('auth.login_failed'),'Auth login failed');assert.equal(actionLabel('sheet'),'Sheet');
 assert.ok(groupedActions().some(([g,a])=>g==='cell'&&a.includes('cell.update')));
 assert.equal(initials('dana  whitfield'),'DW');assert.equal(initials(''),'?');
});
