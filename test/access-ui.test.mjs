// v0.14 access: browser-side rules for view-only sheets, the no-access route and the access matrix.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {roleOnSheet,isReadOnlyRole,canDeleteRole,blockedAction,sheetSegment,hiddenCheck,matrixColumns,matrixRows,viaText,EDIT_ACTIONS} from '../public/access-helpers.mjs';
import {ADMIN_TABS,normalizeTab} from '../public/admin-helpers.mjs';
import {buildPath,parsePath} from '../lib/routes.mjs';

test('the role on a sheet: admins and no-accounts mode are owners; otherwise the higher of workspace and sheet roles',()=>{
 const s={id:'s1',workspaceId:'w1'},info={loaded:true,workspaces:{w1:'viewer'},sheets:{s1:'editor'}};
 assert.equal(roleOnSheet(s,{user:null,info}),'owner');assert.equal(roleOnSheet(s,{user:{isAdmin:true},info}),'owner');
 assert.equal(roleOnSheet(s,{user:{id:'u'},info}),'editor');
 assert.equal(roleOnSheet({id:'s2',workspaceId:'w1'},{user:{id:'u'},info}),'viewer','a sheet created since the last refresh uses the workspace role');
 assert.equal(roleOnSheet(s,{user:{id:'u'},info:{...info,sheets:{s1:'commenter'},workspaces:{w1:'admin'}}}),'admin');
 assert.equal(roleOnSheet(s,{user:{id:'u'},info:{loaded:false}}),null,'unknown until loaded');assert.equal(roleOnSheet(null,{user:{id:'u'},info}),null);
 assert.deepEqual(['viewer','commenter','editor','admin','owner',null].map(isReadOnlyRole),[true,true,false,false,false,false]);
 assert.deepEqual(['viewer','commenter','editor','admin','owner',null].map(canDeleteRole),[false,false,false,true,true,true]);
});

test('viewers and commenters cannot start edits; only owners and admins can delete a sheet',()=>{
 for(const a of ['add-row','add-column-start','edit-column','delete-rows','paste-format','rich-cell','toggle-row-lock','sheet-settings'])assert.ok(EDIT_ACTIONS.has(a),a);
 assert.match(blockedAction('add-row','viewer'),/view-only/);assert.match(blockedAction('add-row','commenter'),/only add comments/);
 assert.equal(blockedAction('add-row','editor'),'');assert.equal(blockedAction('row-panel','viewer'),'','reading rows and comments stays open');
 assert.equal(blockedAction('row-comments','commenter'),'');assert.equal(blockedAction('toggle-watch-row','commenter'),'');
 assert.match(blockedAction('delete-sheet','editor'),/owners and admins/);assert.equal(blockedAction('delete-sheet','admin'),'');assert.equal(blockedAction('delete-sheet','owner'),'');
});

test('the request-access page is shown for /sheets/<id>; hidden-sheet checks match names case-insensitively',()=>{
 assert.equal(sheetSegment('/sheets/abc123'),'abc123');assert.equal(sheetSegment('/sheets/a%20b'),'a b');assert.equal(sheetSegment('/home'),null);assert.equal(sheetSegment('/sheets/'),null);
 const check=hiddenCheck({names:new Set(['payroll']),ids:new Set(['s9'])});
 assert.equal(check({name:'Payroll'}),true);assert.equal(check({name:'Plan'}),false);assert.equal(check({id:'s9'}),true);assert.equal(check({}),false);
});

test('everyone’s access: workspace columns expand into their sheets; people filter and sort; via text',()=>{
 const data={users:[{id:'b',name:'Bob',email:'bob@x',active:true},{id:'a',name:'Ann',email:'ann@x',active:false},{id:'c',name:'Cy',email:'cy@x',active:true}],workspaces:[{id:'w1',name:'Ops'},{id:'w2',name:'Fin'}],sheets:[{id:'s1',name:'Plan',workspaceId:'w1'},{id:'s2',name:'Log',workspaceId:'w1'}],
  cells:[{userId:'b',resourceType:'sheet',resourceId:'s1',role:'editor',via:'group',label:'Group: Field'}]};
 assert.deepEqual(matrixColumns(data).map(c=>[c.type,c.id,c.sheetCount]),[['workspace','w1',2],['workspace','w2',0]]);
 assert.deepEqual(matrixColumns(data,new Set(['w1'])).map(c=>c.id),['w1','s1','s2','w2']);
 assert.deepEqual(matrixRows(data).map(r=>r.user.name),['Bob','Cy','Ann'],'active people first, then by name');
 assert.deepEqual(matrixRows(data,'CY').map(r=>r.user.id),['c']);
 const bob=matrixRows(data)[0];assert.equal(bob.cell('sheet','s1').role,'editor');assert.equal(bob.cell('sheet','s2'),null);
 assert.deepEqual([{via:'admin'},{via:'direct'},{via:'workspace',label:'Workspace (direct)'},{via:'group',label:'Group: Field'}].map(viaText),['admin','direct','via workspace','Field']);
});

test('Admin has a Groups tab with its own URL; the app wires the access hooks',async()=>{
 assert.deepEqual(ADMIN_TABS,['users','groups','permissions','audit','requests']);assert.equal(normalizeTab('groups'),'groups');
 assert.equal(buildPath({page:'admin',adminTab:'groups'}),'/admin/groups');assert.equal(parsePath('/admin/groups',{}).adminTab,'groups');
 const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8')+await readFile(new URL('../public/inbox.mjs',import.meta.url),'utf8');// review 4: the Inbox moved to inbox.mjs
 for(const hook of ['applyAccessUI(','accessReadOnly(s)','checkNoAccessRoute(','accessInboxButton(x)','initAccessUI(','noAccessTitle(v)'])assert.ok(app.includes(hook),hook);
 const admin=await readFile(new URL('../public/admin.mjs',import.meta.url),'utf8');
 for(const hook of ['groupsTab()','matrixView()','shareGroupsSection()','initAdminAccess('])assert.ok(admin.includes(hook),hook);
});
