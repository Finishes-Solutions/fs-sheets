// v0.14 access: groups store, group shares in effective roles, the access matrix and hidden-sheet references.
import test from 'node:test';
import assert from 'node:assert/strict';
import {testDb} from './helpers/pg.mjs';// v0.15 J
import {openUserStore,setAuditHook} from '../lib/users.mjs';
import {openGroupStore} from '../lib/groups.mjs';
import {createPermissions,buildAccess,roleFor} from '../lib/permissions.mjs';
import {accessMatrix,matrixCSV,visibleRoles,hiddenSheetRefs,formulaSheetNames} from '../lib/access-model.mjs';
import {createCalculator,setHiddenSheetCheck,NO_ACCESS} from '../lib/formulas.mjs';

const audit=()=>{const log=[];setAuditHook(e=>log.push(e));return log;};
async function world(){
 const db=await testDb(),users=await openUserStore(db),groups=await openGroupStore(db,{getUser:users.getUser,shares:users.shares});
 const ada=await users.create({name:'Ada',email:'ada@x.co',password:'password123',isAdmin:true});
 const bob=await users.create({name:'Bob',email:'bob@x.co',password:'password123'});
 const cy=await users.create({name:'Cy',email:'cy@x.co',password:'password123'});
 return {db,users,groups,ada,bob,cy};
}
const st={workspaces:[{id:'w1',name:'Ops'},{id:'w2',name:'Finance'}],sheets:[{id:'s1',name:'Plan',workspaceId:'w1'},{id:'s2',name:'Budget',workspaceId:'w2'},{id:'s3',name:'Salaries',workspaceId:'w2'}]};

test('groups: create, rename, members, delete; names are unique; every change is audited',async()=>{
 const {groups,bob,cy,ada}=await world(),log=audit();
 const g=await groups.create({name:' Estimators ',description:'Bid team',memberIds:[bob.id]},{by:ada});
 assert.equal(g.name,'Estimators');assert.match(g.id,/^grp_/);assert.deepEqual(g.memberIds,[bob.id]);
 await assert.rejects(groups.create({name:'estimators'}),/already exists/);await assert.rejects(groups.create({name:''}),/group name/);
 await assert.rejects(groups.create({name:'X',memberIds:['nobody']}),/User not found/);
 let r=await groups.update(g.id,{name:'Estimating',addUserIds:[cy.id],removeUserIds:[bob.id]},{by:ada});
 assert.equal(r.group.name,'Estimating');assert.deepEqual(r.group.memberIds,[cy.id]);assert.deepEqual(r.affectedUserIds.sort(),[bob.id,cy.id].sort());
 assert.deepEqual(groups.groupsOf(cy.id).map(x=>x.name),['Estimating']);assert.deepEqual(groups.directory()[0],{id:g.id,name:'Estimating',description:'Bid team',memberCount:1});
 await groups.setShare({groupId:g.id,resourceType:'workspace',resourceId:'w1',role:'editor',by:ada});
 r=await groups.update(g.id,{delete:true},{by:ada});assert.equal(r.deleted,true);assert.deepEqual(r.affectedUserIds,[cy.id]);
 assert.equal(groups.list().length,0);assert.deepEqual(groups.listShares(),[],'a deleted group’s shares go too');assert.deepEqual(groups.sharesFor(cy.id),[]);
 const actions=log.map(e=>e.action);for(const a of ['group.create','group.member_add','group.update','group.member_remove','group.delete','share.set'])assert.ok(actions.includes(a),a);
 assert.ok(log.every(e=>e.entityType!=='group'||e.userName==='Ada'));
});

test('a group share applies to every member; the effective role is the highest of user and group shares',async()=>{
 const {users,groups,bob,cy,ada}=await world();audit();
 const g=await groups.create({name:'Finance team',memberIds:[bob.id,cy.id]},{by:ada});
 await groups.setShare({groupId:g.id,resourceType:'workspace',resourceId:'w2',role:'viewer',by:ada});
 await groups.setShare({groupId:g.id,resourceType:'sheet',resourceId:'s3',role:'editor',by:ada});
 await users.setShare({userId:bob.id,resourceType:'workspace',resourceId:'w2',role:'admin',by:ada});
 assert.deepEqual(users.listShares({resourceType:'workspace',resourceId:'w2'}).map(s=>s.userId),[bob.id],'user share lists never include group rows');
 assert.deepEqual(groups.listShares({resourceType:'workspace',resourceId:'w2'}).map(s=>[s.groupName,s.role]),[['Finance team','viewer']]);
 const perms=createPermissions({sharesFor:id=>[...users.sharesFor(id),...groups.sharesFor(id)],getUser:users.get,getState:()=>st});
 assert.equal(perms.effectiveRole(cy.id,{sheetId:'s2'}),'viewer');assert.equal(perms.effectiveRole(cy.id,{sheetId:'s3'}),'editor');
 assert.equal(perms.effectiveRole(bob.id,{sheetId:'s3'}),'admin');assert.equal(perms.effectiveRole(cy.id,{sheetId:'s1'}),null);
 await groups.update(g.id,{removeUserIds:[cy.id]});assert.equal(perms.effectiveRole(cy.id,{sheetId:'s3'}),null,'leaving the group removes the access');
 await groups.setShare({groupId:g.id,resourceType:'sheet',resourceId:'s3',role:null});assert.equal(groups.getShare(g.id,'sheet','s3'),null);
 await assert.rejects(groups.setShare({groupId:g.id,resourceType:'sheet',resourceId:'s3',role:'boss'}),/Choose a role/);
 await assert.rejects(groups.setShare({groupId:'nope',resourceType:'sheet',resourceId:'s3',role:'viewer'}),/Group not found/);
});

test('access matrix: effective role and its source (direct, group, workspace, admin) and CSV export',async()=>{
 const {users,groups,bob,cy,ada}=await world();audit();
 const g=await groups.create({name:'Field',memberIds:[cy.id]});
 await groups.setShare({groupId:g.id,resourceType:'workspace',resourceId:'w1',role:'commenter'});
 await users.setShare({userId:bob.id,resourceType:'sheet',resourceId:'s2',role:'editor'});
 await users.setShare({userId:cy.id,resourceType:'sheet',resourceId:'s1',role:'editor'});
 const m=accessMatrix({state:st,users:users.list(),userShares:users.listShares(),groupShares:groups.listShares(),memberships:groups.memberships()});
 const cell=(u,t,id)=>m.cells.find(c=>c.userId===u&&c.resourceType===t&&c.resourceId===id);
 assert.deepEqual([m.workspaces.length,m.sheets.length,m.users.length],[2,3,3]);
 assert.equal(cell(ada.id,'sheet','s3').via,'admin');assert.equal(cell(ada.id,'sheet','s3').role,'owner');
 assert.deepEqual(cell(bob.id,'sheet','s2'),{userId:bob.id,resourceType:'sheet',resourceId:'s2',role:'editor',via:'direct',label:'Direct'});
 assert.equal(cell(bob.id,'workspace','w2'),undefined,'a sheet share does not open the workspace');
 assert.deepEqual([cell(cy.id,'workspace','w1').via,cell(cy.id,'workspace','w1').label,cell(cy.id,'workspace','w1').groupId],['group','Group: Field',g.id]);
 assert.deepEqual([cell(cy.id,'sheet','s1').role,cell(cy.id,'sheet','s1').via],['editor','direct'],'a higher sheet role wins');
 await users.setShare({userId:cy.id,resourceType:'sheet',resourceId:'s1',role:null});
 const m2=accessMatrix({state:{...st,sheets:[...st.sheets,{id:'s4',name:'Log',workspaceId:'w1'}]},users:users.list(),userShares:users.listShares(),groupShares:groups.listShares(),memberships:groups.memberships()});
 const c4=m2.cells.find(c=>c.userId===cy.id&&c.resourceId==='s4');assert.deepEqual([c4.role,c4.via,c4.label],['commenter','workspace','Workspace (group: Field)']);
 const csv=matrixCSV(m2);assert.match(csv,/^User,Email,System admin,Active,Type,Workspace,Sheet,Role,Via\r\n/);
 assert.match(csv,/Cy,cy@x.co,no,yes,sheet,Ops,Log,commenter,Workspace \(group: Field\)/);assert.match(csv,/Bob,bob@x.co,no,yes,sheet,Finance,Budget,editor,Direct/);
 const nobody=matrixCSV({...m2,users:[...m2.users,{id:'z',name:'=Zed',email:'z@x.co',isAdmin:false,active:false}]});assert.match(nobody,/'=Zed,z@x.co,no,no,,,,No access,/,'formula-looking cells are neutralised');
});

test('visible roles and hidden-sheet references never reveal more than the formulas already say',()=>{
 const full={workspaces:st.workspaces,sheets:[
  {id:'s1',name:'Plan',workspaceId:'w1',columns:[{id:'a',name:'Total',type:'text',formula:'=SUM({Salaries::Pay})'},{id:'k',name:'Link',type:'connected'}],rows:[{id:'r1',cells:{a:'',b:"='Budget'!A1+Missing!B2",k:[{sheetId:'s3',rowId:'x'},{sheetId:'s1',rowId:'r1'}]}}]},
  {id:'s2',name:'Budget',workspaceId:'w2',columns:[],rows:[]},{id:'s3',name:'Salaries',workspaceId:'w2',columns:[{id:'p',name:'Pay',type:'number',formula:'=Secret!A1'}],rows:[]}]};
 assert.deepEqual([...formulaSheetNames("=SUM({Other Sheet::Col}) + 'It''s'!A1 + Plain!B")].sort(),["It's",'Other Sheet','Plain']);
 const refs=hiddenSheetRefs(full,new Set(['s1']));
 assert.deepEqual(refs.names.sort(),['Budget','Salaries'],'only hidden sheets named in visible formulas (not Missing, not names inside hidden sheets)');
 assert.deepEqual(refs.ids,['s3']);assert.deepEqual(hiddenSheetRefs(full,new Set(['s1','s2','s3'])),{names:[],ids:[]});
 const a=buildAccess({id:'u',name:'U'},[{resourceType:'workspace',resourceId:'w2',role:'viewer'},{resourceType:'sheet',resourceId:'s3',role:'editor'}]);
 assert.deepEqual(visibleRoles(full,a),{workspaces:{w2:'viewer'},sheets:{s2:'viewer',s3:'editor'}});assert.equal(roleFor(a,full,{sheetId:'s1'}),null);
});

test('formulas that read a hidden sheet show #NO ACCESS; unknown sheets stay #REF!',()=>{
 const sheet={id:'s1',name:'Plan',workspaceId:'w1',columns:[{id:'a',name:'A',type:'text',formula:'',options:[]},{id:'m',name:'Pay',type:'mirror',connectionColumnId:'k',mirrorColumn:'Pay',options:[],formula:''},{id:'k',name:'Link',type:'connected',options:[],formula:''}],
  rows:[{id:'r1',cells:{a:'=SUM({Salaries::Pay})',k:[{sheetId:'s3',rowId:'x'}]}},{id:'r2',cells:{a:'=Gone!A1',k:[]}},{id:'r3',cells:{a:"=IFERROR('Salaries'!A1, 0)",k:[]}}]};
 const state={workspaces:[{id:'w1',name:'Ops'}],sheets:[sheet]},hidden={names:new Set(['salaries']),ids:new Set(['s3'])};
 try{
  setHiddenSheetCheck(({name,id})=>name?hidden.names.has(String(name).toLowerCase()):hidden.ids.has(id));
  const calc=createCalculator(state),[c,m]=[sheet.columns[0],sheet.columns[1]];
  assert.equal(calc.get(sheet,sheet.rows[0],c),NO_ACCESS);assert.equal(calc.get(sheet,sheet.rows[0],m),NO_ACCESS);
  assert.equal(calc.get(sheet,sheet.rows[1],c),'#REF!');assert.equal(calc.get(sheet,sheet.rows[2],c),0);
 }finally{setHiddenSheetCheck(null);}
 assert.equal(createCalculator(state).get(sheet,sheet.rows[0],sheet.columns[0]),'#REF!','without the browser hook nothing changes');
});
