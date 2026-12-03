// v0.14 Part F: the Trash store (lib/trash.mjs) on its own: write in the save transaction, revive on
// undo, purge after SHEETS_TRASH_DAYS, permissions from shares at delete time, and audit item names.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createTrash,trashDays} from '../lib/trash.mjs';
import {createItemNamer} from '../lib/audit-items.mjs';
import {createPermissions} from '../lib/permissions.mjs';

const col=(id,name)=>({id,name,type:'text',options:[],formula:''});
function base(){return {schemaVersion:1,workspaces:[{id:'w1',name:'Office'},{id:'w2',name:'Field'}],folders:[],sheets:[{id:'s1',workspaceId:'w1',name:'Budget',columns:[col('c1','Task')],rows:[{id:'r1',parentId:null,cells:{c1:'Framing'},comments:[],attachments:[]},{id:'r2',parentId:null,cells:{c1:'Paint'},comments:[],attachments:[]}],forms:[],automations:[]},{id:'s2',workspaceId:'w2',name:'Crew',columns:[col('c2','Name')],rows:[],forms:[],automations:[]}],reports:[],activity:[]};}

function harness({user=null,usersExist=false}={}){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE shares (user_id TEXT, resource_type TEXT, resource_id TEXT, role TEXT, created_at TEXT, created_by TEXT, PRIMARY KEY(user_id,resource_type,resource_id))");
 let cur={revision:1,state:base()},clock=Date.parse('2026-12-01T12:00:00Z');const audits=[];let me=user;
 const users={u1:{id:'u1',name:'Una'},u2:{id:'u2',name:'Vic'},u3:{id:'u3',name:'Wes'}};
 const sharesFor=id=>db.prepare('SELECT * FROM shares WHERE user_id=?').all(id).map(s=>({userId:s.user_id,resourceType:s.resource_type,resourceId:s.resource_id,role:s.role}));
 const perms=createPermissions({sharesFor,getUser:id=>users[id]||null,getState:()=>cur.state});
 const auth={user:()=>me,usersExist:()=>usersExist,perms};
 let trash;
 // A save like server.mjs: plan before, write inside the transaction.
 const save=(next,revision,label,undo,actor,client,scheduled,preread,cause)=>{if(revision!==cur.revision)throw Object.assign(Error('changed'),{status:409});const plan=trash.plan(cur.state,next,actor);db.exec('BEGIN');try{trash.write(plan);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}const prev=cur.state;cur={revision:revision+1,state:next};if(cause)audits.push({...cause,label});return {revision:cur.revision,state:next,previous:prev};};
 trash=createTrash({db,readState:()=>cur,save,auth,audit:e=>audits.push(e),days:30,now:()=>clock});
 return {db,trash,save:(mut,label='x',actor='Una')=>{const next=structuredClone(cur.state);mut(next);return save(next,cur.revision,label,false,actor,'');},get state(){return cur.state;},audits,tick:ms=>{clock+=ms;},as:u=>{me=u?users[u]:null;},share:(u,type,id,role)=>db.prepare('INSERT OR REPLACE INTO shares VALUES (?,?,?,?,?,?)').run(u,type,id,role,'t','x')};
}

test('SHEETS_TRASH_DAYS: default 30, positive numbers only',()=>{
 assert.equal(trashDays({}),30);assert.equal(trashDays({SHEETS_TRASH_DAYS:'7'}),7);assert.equal(trashDays({SHEETS_TRASH_DAYS:'0'}),30);assert.equal(trashDays({SHEETS_TRASH_DAYS:'soon'}),30);
});

test('deleted rows are kept; undo (the row comes back) clears the entry; restore records trash.restore',()=>{
 const h=harness();
 h.save(s=>{s.sheets[0].rows.shift();},'Deleted row');
 let items=h.trash.list(null).items;assert.equal(items.length,1);assert.equal(items[0].name,'Framing');assert.equal(items[0].deletedBy,'Una');assert.equal(items[0].location,'Budget · Office');
 const removed=base().sheets[0].rows[0];h.save(s=>{s.sheets[0].rows.unshift(structuredClone(removed));},'Undo');
 assert.deepEqual(h.trash.list(null).items,[]);
 h.save(s=>{s.sheets[0].rows.pop();},'Deleted row');items=h.trash.list(null).items;
 const r=h.trash.restore(items[0].id,{actor:'Una'});assert.equal(r.restored.kind,'row');assert.deepEqual(h.state.sheets[0].rows.map(x=>x.id),['r1','r2']);
 assert.equal(h.audits.at(-1).action,'trash.restore');assert.equal(h.audits.at(-1).entityId,'r2');
 assert.deepEqual(h.trash.list(null).items,[]);
});

test('purge after the configured days, with a trash.purge audit entry; delete forever',()=>{
 const h=harness();
 h.save(s=>{s.sheets=s.sheets.filter(x=>x.id!=='s2');},'Deleted sheet');
 h.tick(10*86400000);h.save(s=>{s.sheets[0].rows.pop();},'Deleted row');
 assert.equal(h.trash.list(null).items.length,2);
 h.tick(21*86400000);// the sheet is now 31 days old, the row 21
 assert.equal(h.trash.purgeExpired(),1);
 assert.deepEqual(h.trash.list(null).items.map(i=>i.kind),['row']);
 const p=h.audits.find(a=>a.action==='trash.purge');assert.equal(p.details.reason,'expired');assert.equal(p.details.name,'Crew');assert.match(p.summary,/after 30 days/);
 h.trash.purge(h.trash.list(null).items[0].id,{actor:'Una'});assert.deepEqual(h.trash.list(null).items,[]);
 assert.equal(h.audits.filter(a=>a.action==='trash.purge').at(-1).details.reason,'manual');
 assert.throws(()=>h.trash.purge('nope'),e=>e.status===404);
});

test('permissions: owners/admins see and manage; managers at delete time keep access after shares go; others see nothing',()=>{
 const h=harness({usersExist:true});
 h.share('u1','workspace','w2','owner');h.share('u2','workspace','w2','editor');h.share('u3','workspace','w1','admin');
 h.as('u1');h.save(s=>{s.workspaces=s.workspaces.filter(w=>w.id!=='w2');s.sheets=s.sheets.filter(x=>x.workspaceId!=='w2');},'Deleted workspace','Una');
 const item=h.trash.list({id:'u1'}).items[0];assert.equal(item.kind,'workspace');assert.equal(item.canPurge,true);
 // The workspace's shares are removed (as Part E does): its owner can still restore it from the snapshot.
 h.db.exec("DELETE FROM shares WHERE resource_id='w2'");
 assert.equal(h.trash.list({id:'u1'}).items.length,1);
 assert.deepEqual(h.trash.list({id:'u2'}).items,[],'an editor of a deleted workspace does not see it');
 assert.deepEqual(h.trash.list({id:'u3'}).items,[],'nothing from other workspaces');
 h.as('u2');assert.throws(()=>h.trash.restore(item.id),e=>e.status===403);
 h.as('u1');h.trash.restore(item.id,{actor:'Una'});
 assert.ok(h.state.workspaces.some(w=>w.id==='w2'));
 assert.equal(h.db.prepare("SELECT count(*) n FROM shares WHERE resource_id='w2'").get().n,2,'shares come back with the workspace');
 assert.deepEqual(h.trash.list({id:'u1',isAdmin:true}).items,[]);
});

test('audit item names: current names first, then what the entry recorded, then history; id only as a last resort',()=>{
 const state=base();
 const name=createItemNamer({state,userName:id=>id==='u1'?'Una Admin':null,lookup:{sheetName:id=>id==='gone'?'Old sheet':null,workspaceName:()=>null}});
 assert.equal(name({action:'cell.update',entityType:'cell',sheetId:'s1',rowId:'r1',columnId:'c1',details:{row:'x',column:'y'}}),'Budget › Task · Framing');
 assert.equal(name({action:'row.delete',entityType:'row',sheetId:'s1',rowId:'zz',details:{row:'Demo'}}),'Budget · Demo');
 assert.equal(name({action:'sheet.delete',entityType:'sheet',entityId:'s9',sheetId:'s9',before:'Bids 2025'}),'Bids 2025');
 assert.equal(name({action:'cell.update',entityType:'cell',sheetId:'gone',rowId:'q',columnId:'k',details:{row:'Lobby',column:'Area'}}),'Old sheet › Area · Lobby');
 assert.equal(name({action:'user.create',entityType:'user',entityId:'u1'}),'Una Admin');
 assert.equal(name({action:'workspace.rename',entityType:'workspace',entityId:'w2',workspaceId:'w2'}),'Field');
 assert.equal(name({action:'report.delete',entityType:'report',entityId:'r9',details:{item:{name:'Weekly'}}}),'Weekly');
 assert.equal(name({action:'share.set',entityType:'sheet',entityId:'s1',sheetId:'s1'}),'Budget');
 assert.equal(name({action:'auth.login',entityType:'user',entityId:'u-unknown',details:{email:'x@y.z'}}),'x@y.z');
 assert.equal(name({action:'odd',entityType:'thing',entityId:'id-123'}),'id-123');
});
