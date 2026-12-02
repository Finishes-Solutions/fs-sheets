import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPath,parsePath,parseLegacyHash,isAppPath,urlId} from '../lib/routes.mjs';
const uuid='3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c';
const state={sheets:[{id:uuid,workspaceId:'w2'},{id:'sample',workspaceId:'w1'}],reports:[{id:'r-1',workspaceId:'w2'}],dashboards:[],portfolios:[{id:'p1',workspaceId:'w1'}],scenarios:[],dataTables:[],dynamicViews:[]};
test('app pages get readable slugs and sheets get compact ids',()=>{
 assert.equal(buildPath({page:'home'}),'/home');
 assert.equal(buildPath({page:'testing'}),'/test-lab');
 assert.equal(buildPath({page:'dataTables'}),'/datatables');
 assert.equal(buildPath({page:'sheet',sheetId:uuid}),'/sheets/3f2b8c1e9a4d4e7b8c2a1d5e6f7a8b9c');
 assert.equal(buildPath({page:'reports',reportId:'all-work'}),'/reports');
 assert.equal(buildPath({page:'reports',reportId:'r-1'}),'/reports/r-1');
 assert.equal(buildPath({page:'portfolios',planningSelection:'p1'}),'/portfolios/p1');
});
test('paths resolve back to stored ids and the item workspace',()=>{
 assert.deepEqual(parsePath('/sheets/'+urlId(uuid),state),{page:'sheet',sheetId:uuid,workspaceId:'w2'});
 assert.deepEqual(parsePath('/sheets/'+uuid,state),{page:'sheet',sheetId:uuid,workspaceId:'w2'});
 assert.deepEqual(parsePath('/sheets/missing',state),{page:'home'});
 assert.deepEqual(parsePath('/reports/r-1',state),{page:'reports',reportId:'r-1',workspaceId:'w2'});
 assert.deepEqual(parsePath('/portfolios/p1',state),{page:'portfolios',planningSelection:'p1',workspaceId:'w1'});
 assert.deepEqual(parsePath('/',state),{page:'home'});
 assert.equal(parsePath('/nope',state),null);
});
test('round trip for every page',()=>{for(const page of ['home','reports','dashboards','forms','automations','activity','testing','portfolios','scenarios','dataTables','dynamicViews'])assert.equal(parsePath(buildPath({page}),state).page,page);});
test('UUIDs inside preset ids are shortened and restored',()=>{const id='source-'+uuid;assert.equal(buildPath({page:'reports',reportId:id}),'/reports/source-3f2b8c1e9a4d4e7b8c2a1d5e6f7a8b9c');assert.equal(parsePath(buildPath({page:'reports',reportId:id}),state).reportId,id);});
test('legacy hash links still parse',()=>{assert.deepEqual(parseLegacyHash('#/sheet?workspace=w1&sheet=sample'),{page:'sheet',workspaceId:'w1',sheetId:'sample'});assert.equal(parseLegacyHash('#/bogus'),null);});
test('server treats app paths as the page and leaves assets alone',()=>{for(const p of ['/','/home','/sheets/abc','/test-lab'])assert.ok(isAppPath(p),p);for(const p of ['/app.js','/lib/routes.mjs','/api/state','/f/abcdefgh','/favicon.svg'])assert.ok(!isAppPath(p),p);});
// v0.13 admin
test('admin page and its tabs have clean paths',()=>{
 assert.equal(buildPath({page:'admin'}),'/admin');
 assert.equal(buildPath({page:'admin',adminTab:'audit'}),'/admin/audit');
 assert.equal(buildPath({page:'admin',adminTab:'bogus'}),'/admin');
 assert.deepEqual(parsePath('/admin',state),{page:'admin'});
 assert.deepEqual(parsePath('/admin/permissions',state),{page:'admin',adminTab:'permissions'});
 assert.deepEqual(parsePath('/admin/bogus',state),{page:'admin'});
 assert.ok(isAppPath('/admin/users'));
});
