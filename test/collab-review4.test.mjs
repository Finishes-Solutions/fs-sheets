// Review 4 (CEL-04, CEL-05, CEL-06, FRM-05): people picker helpers, comment rules, named approvers,
// signer and reviewer stamps, Contact answers on forms. Pure tests (no server).
import test from 'node:test';
import assert from 'node:assert/strict';
import {matchPeople,encodeMentions,decodeMentions,mentionQuery,insertMention,resolvePerson,sheetPeople,mentionNames} from '../lib/people.mjs';
import {commentViolation,proofAppendOnly,approverOnlyCells,applyCollabRules} from '../lib/comments.mjs';
import {canApprove,enforceApprovals} from '../lib/columns-data.mjs';
import {checkWrite,buildAccess} from '../lib/permissions.mjs';
import {diffState} from '../lib/state-patch.mjs';
import {collectMentions} from '../lib/workflows.mjs';
import {contactAnswer} from '../lib/forms.mjs';
import {signatureText} from '../lib/columns-field.mjs';

const PEOPLE=[{id:'1',name:'Marcus Bell',email:'marcus@x.test',role:'owner'},{id:'2',name:'Maria Lopez',email:'ml@x.test',role:'editor'},{id:'3',name:'Ray Delgado',email:'ray@x.test',role:'editor'},{id:'4',name:'Nora Kim',email:'nkim@x.test',role:'commenter'},{id:'5',name:'Tom Marsh',email:'tom@x.test',role:'viewer'}];

test('people picker: matches name starts first, then later words and emails; empty query lists everyone',()=>{
 assert.deepEqual(matchPeople(PEOPLE,'Mar').map(p=>p.name),['Marcus Bell','Maria Lopez','Tom Marsh']);
 assert.deepEqual(matchPeople(PEOPLE,'@marc').map(p=>p.name),['Marcus Bell']);
 assert.deepEqual(matchPeople(PEOPLE,'nkim').map(p=>p.name),['Nora Kim']);
 assert.deepEqual(matchPeople(PEOPLE,'zz'),[]);
 assert.equal(matchPeople(PEOPLE,'').length,5);
 assert.deepEqual(matchPeople(PEOPLE,'',{exclude:['Ray Delgado'],limit:2}).map(p=>p.name),['Marcus Bell','Maria Lopez']);
 assert.equal(resolvePerson(PEOPLE,'RAY@x.test').name,'Ray Delgado');assert.equal(resolvePerson(PEOPLE,'ray'),null);
});

test('mentions: people see "@Name", storage keeps @[Name]; the query before the caret allows one space',()=>{
 const stored=encodeMentions('Done – @Marcus Bell and @nora kim, thanks @Someone',['Marcus Bell','Nora Kim']);
 assert.equal(stored,'Done – @[Marcus Bell] and @[Nora Kim], thanks @Someone');
 assert.deepEqual(mentionNames(stored),['Marcus Bell','Nora Kim']);
 assert.equal(decodeMentions(stored),'Done – @Marcus Bell and @Nora Kim, thanks @Someone');
 assert.equal(encodeMentions('mail me@Marcus Bell.com',['Marcus Bell']),'mail me@Marcus Bell.com');// not a mention inside a word
 assert.equal(encodeMentions('@[Marcus Bell] again',['Marcus Bell']),'@[Marcus Bell] again');// already stored
 assert.equal(mentionQuery('Done – @Mar'),'Mar');assert.equal(mentionQuery('Hi @Marcus B'),'Marcus B');assert.equal(mentionQuery('a@b'),null);assert.equal(mentionQuery('no mention'),null);
 const r=insertMention('Done – @Mar',11,'Marcus Bell');assert.equal(r.text,'Done – @Marcus Bell ');assert.equal(r.caret,r.text.length);
});

test('people for a sheet: only active accounts with a role there; without accounts, the People list',()=>{
 const users=[{id:'a',name:'Ann',email:'a@x'},{id:'b',name:'Bob',email:'b@x'},{id:'c',name:'Cy',email:'c@x',isAdmin:true}];
 assert.deepEqual(sheetPeople({users,roleOf:u=>u.id==='a'?'commenter':null}).map(p=>p.name+'/'+p.role),['Ann/commenter','Cy/admin']);
 assert.deepEqual(sheetPeople({people:[{id:'p',name:'Zed'},{id:'q',name:'Al'}]}).map(p=>p.name),['Al','Zed']);
});

const C=(id,by,extra={})=>({id,text:'hi '+id,by,at:'2026-12-01T00:00:00.000Z',...extra});
test('comments: post as yourself, edit your own, anyone resolves, author or owner deletes',()=>{
 const before=[C('1','Ann'),C('2','Bob')];
 assert.equal(commentViolation(before,[...before,C('3','Ann')],{me:'Ann'}),'');
 assert.match(commentViolation(before,[...before,C('3','Bob')],{me:'Ann'}),/own name/);
 assert.equal(commentViolation(before,[{...before[0],text:'edited',editedAt:'x'},before[1]],{me:'Ann'}),'');
 assert.match(commentViolation(before,[before[0],{...before[1],text:'hacked'}],{me:'Ann'}),/only your own/);
 assert.equal(commentViolation(before,[before[0],{...before[1],resolved:{by:'Ann',at:'x'}}],{me:'Ann'}),'');
 assert.match(commentViolation(before,[before[0]],{me:'Ann'}),/author or a sheet owner/);
 assert.equal(commentViolation(before,[before[0]],{me:'Ann',moderate:true}),'');
 assert.equal(commentViolation(before,[before[1]],{me:'Ann'}),'');
 assert.equal(commentViolation(before,[{...before[0],deleted:true,text:''},before[1]],{me:'Ann'}),'');
 assert.match(commentViolation(before,[before[0],{...before[1],by:'Ann'}],{me:'Ann'}),/isn’t allowed/);
 assert.equal(commentViolation(before,[...before,C('3','Ann',{parentId:'2'})],{me:'Ann'}),'');// reply
});

test('commenters reply, resolve and edit their own comments; editing someone else’s is refused (checkWrite)',()=>{
 const sheet={id:'s',workspaceId:'w',name:'Punch',columns:[{id:'t',name:'Item',type:'text'},{id:'ap',name:'Approval',type:'approval',approvers:['Nora Kim']}],rows:[{id:'r',cells:{t:'Leak',ap:{status:'Pending'}},comments:[C('1','Luis'),C('2','Nora Kim')]}],forms:[],automations:[]};
 const prev={workspaces:[{id:'w',name:'W'}],folders:[],sheets:[sheet]};
 const nora=buildAccess({id:'n',name:'Nora Kim',email:'nkim@x.test'},[{resourceType:'sheet',resourceId:'s',role:'commenter'}]);
 const edit=fn=>{const next=structuredClone(prev);fn(next.sheets[0].rows[0]);return next;};
 assert.doesNotThrow(()=>checkWrite(prev,edit(r=>r.comments.push(C('3','Nora Kim',{parentId:'1'}))),nora));
 assert.doesNotThrow(()=>checkWrite(prev,edit(r=>{r.comments[0].resolved={by:'Nora Kim',at:'x'};}),nora));
 assert.doesNotThrow(()=>checkWrite(prev,edit(r=>{r.comments[1].text='fixed';}),nora));
 assert.throws(()=>checkWrite(prev,edit(r=>{r.comments[0].text='hacked';}),nora),/only your own/);
 // CEL-05: a commenter who is a named approver may decide the approval cell, but nothing else.
 assert.doesNotThrow(()=>checkWrite(prev,edit(r=>{r.cells.ap={status:'Approved'};}),nora));
 assert.throws(()=>checkWrite(prev,edit(r=>{r.cells.t='Changed';}),nora),/only add comments/);
 const viewer=buildAccess({id:'n',name:'Nora Kim'},[{resourceType:'sheet',resourceId:'s',role:'viewer'}]);
 assert.doesNotThrow(()=>checkWrite(prev,edit(r=>{r.cells.ap={status:'Approved'};}),viewer));
 const other=buildAccess({id:'o',name:'Greg'},[{resourceType:'sheet',resourceId:'s',role:'commenter'}]);
 assert.throws(()=>checkWrite(prev,edit(r=>{r.cells.ap={status:'Approved'};}),other),/only add comments/);
 assert.equal(approverOnlyCells({ap:{b:'',a:'x'}},sheet.columns,{name:'nora kim'}),true);
 assert.equal(approverOnlyCells({ap:{b:'',a:'x'},t:{b:'',a:'y'}},sheet.columns,{name:'nora kim'}),false);
});

test('approvals: only named approvers decide (sheet owners and admins included); others may ask again',()=>{
 const c={id:'ap',name:'Approval',type:'approval',approvers:['Marcus Bell','nkim@x.test']};
 assert.equal(canApprove(c,{user:{name:'Dana',isAdmin:true},role:'owner'}),false);
 assert.equal(canApprove(c,{user:{name:'Nora Kim',email:'NKim@x.test'},role:'commenter'}),true);
 assert.equal(canApprove({...c,approvers:[]},{user:{name:'Dana'},role:'owner'}),true);
 assert.equal(canApprove({...c,approvers:[]},{user:{name:'Ray'},role:'editor'}),false);
 assert.equal(canApprove(c,{user:null}),true);
 const mk=v=>({sheets:[{id:'s',name:'Finish',columns:[{id:'t',name:'Item',type:'text'},c],rows:[{id:'r',cells:{t:'Floor',ap:v}}]}],people:[{id:'1',name:'Marcus Bell'},{id:'2',name:'Nora Kim',email:'nkim@x.test'}],inbox:[]});
 const owner={actor:'Dana',user:{name:'Dana',isAdmin:true},roleOn:()=>'owner',now:'2026-12-04T00:00:00.000Z'};
 assert.throws(()=>enforceApprovals(mk({status:'Pending'}),mk({status:'Approved'}),owner),/Only Marcus Bell or nkim@x.test can decide/);
 const after=mk({status:'Approved',note:'ok'});enforceApprovals(mk({status:'Pending'}),after,{actor:'Nora Kim',user:{name:'Nora Kim',email:'nkim@x.test'},roleOn:()=>'commenter',now:'2026-12-04T00:00:00.000Z'});
 assert.deepEqual(after.sheets[0].rows[0].cells.ap,{status:'Approved',by:'Nora Kim',at:'2026-12-04T00:00:00.000Z',note:'ok'});
 const again=mk({status:'Pending'});enforceApprovals(mk({status:'Changes requested',by:'Nora Kim'}),again,{...owner,actor:'Ray',user:{name:'Ray'},roleOn:()=>'editor'});
 assert.equal(again.sheets[0].rows[0].cells.ap.status,'Pending');assert.deepEqual(again.inbox.map(i=>i.to),['Marcus Bell','Nora Kim']);
 assert.throws(()=>enforceApprovals(mk({status:'Approved',by:'Nora Kim'}),mk({status:'Pending'}),{...owner,actor:'Ray',user:{name:'Ray'},roleOn:()=>'editor'}),/can decide/);
});

const base=()=>({sheets:[{id:'s',name:'Logs',columns:[{id:'t',name:'Day',type:'text'},{id:'sg',name:'Signature',type:'signature'}],rows:[{id:'r',cells:{t:'Mon',sg:''},comments:[C('1','Jess')],proofs:[{id:'p',name:'Tile',reviewers:['Nora Kim'],versions:[{id:'v1',file:{name:'a.png'},by:'Ray',at:'x',comments:[],decisions:[]}]}]}]}],inbox:[]});
test('save pipeline: comment authors, signer and reviewer are the signed-in person',()=>{
 const opts={actor:'Ray Delgado',signedIn:true,now:'2026-12-04T10:00:00.000Z',newId:()=>'id'};
 // New comment stamped; editing someone else's is refused even for editors.
 let b=base(),a=structuredClone(b);a.sheets[0].rows[0].comments.push(C('2','Ray Delgado',{at:'1999-01-01T00:00:00Z'}));applyCollabRules(b,a,opts);
 assert.equal(a.sheets[0].rows[0].comments[1].at,'2026-12-04T10:00:00.000Z');
 b=base();a=structuredClone(b);a.sheets[0].rows[0].comments[0].text='rewritten';assert.throws(()=>applyCollabRules(b,a,opts),/only your own/);
 b=base();a=structuredClone(b);a.sheets[0].rows[0].comments=[];assert.throws(()=>applyCollabRules(b,a,opts),/author or a sheet owner/);
 b=base();a=structuredClone(b);a.sheets[0].rows[0].comments=[];assert.doesNotThrow(()=>applyCollabRules(b,a,{...opts,moderate:()=>true}));
 // Signature: a typed "signed for" name is kept; the real signer and the time are always recorded.
 b=base();a=structuredClone(b);a.sheets[0].rows[0].cells.sg={image:'data:image/png;base64,AA==',name:'Greg Hanley',by:'Greg Hanley',at:'2020-01-01T00:00:00Z',method:'type'};applyCollabRules(b,a,opts);
 assert.deepEqual({...a.sheets[0].rows[0].cells.sg,image:undefined},{image:undefined,name:'Greg Hanley',by:'Ray Delgado',at:'2026-12-04T10:00:00.000Z',method:'type'});
 assert.equal(signatureText(a.sheets[0].rows[0].cells.sg),'Greg Hanley, entered by Ray Delgado · signed 2026-12-04 10:00');
 // Proof decisions: own name, named reviewers only.
 b=base();a=structuredClone(b);a.sheets[0].rows[0].proofs[0].versions[0].decisions.push({id:'d',by:'Nora Kim',text:'',decision:'Approved',at:'x'});assert.throws(()=>applyCollabRules(b,a,opts),/own name/);
 {const x=structuredClone(a);x.sheets[0].rows[0].proofs[0].versions[0].decisions[0].by='Ann';assert.throws(()=>applyCollabRules(b,x,{...opts,signedIn:false}),/Only Nora Kim/);}
 assert.doesNotThrow(()=>applyCollabRules(b,a,{...opts,actor:'Nora Kim'}));
 // A new version tells the reviewers.
 b=base();a=structuredClone(b);a.sheets[0].rows[0].proofs[0].versions.push({id:'v2',file:{name:'b.png'},by:'Ray Delgado',at:'x',comments:[],decisions:[]});applyCollabRules(b,a,opts);
 assert.equal(a.inbox.length,1);assert.equal(a.inbox[0].to,'Nora Kim');assert.match(a.inbox[0].text,/asked you to review “Tile” \(new version\)/);
 assert.equal(proofAppendOnly(b.sheets[0].rows[0].proofs,(()=>{const x=structuredClone(b.sheets[0].rows[0].proofs);x[0].versions[0].comments.push({id:'c',by:'Nora Kim',text:'hm',at:'x'});return x;})(),'Nora Kim'),true);
 assert.equal(proofAppendOnly(b.sheets[0].rows[0].proofs,(()=>{const x=structuredClone(b.sheets[0].rows[0].proofs);x[0].reviewers=['Nora Kim','Ann'];return x;})(),'Nora Kim'),false);
});

test('mentions only reach people who can open the sheet; an edit tells only the newly mentioned',()=>{
 const people=[{id:'1',name:'Marcus Bell'},{id:'2',name:'Phil Sanders'},{id:'3',name:'Ray Delgado'}];
 const b={sheets:[{id:'s',name:'Punch',rows:[{id:'r',comments:[]}]}],people,inbox:[]},a=structuredClone(b);
 a.sheets[0].rows[0].comments.push({id:'c',text:'Done @[Marcus Bell] @[Phil Sanders]',by:'Luis',at:'x'});
 collectMentions(b,a,'Luis','now',p=>p.name!=='Phil Sanders');
 assert.deepEqual(a.inbox.map(i=>i.to),['Marcus Bell']);assert.equal(a.inbox[0].text,'Luis mentioned you: Done @Marcus Bell @Phil Sanders');
 const c=structuredClone(a);c.sheets[0].rows[0].comments[0].text+=' @[Ray Delgado]';collectMentions(a,c,'Luis','now',p=>p.name!=='Phil Sanders');
 assert.deepEqual(c.inbox.slice(1).map(i=>i.to),['Ray Delgado']);
});

test('form Contact answers: a person by name or email is saved as their name; an outsider’s email stays',()=>{
 const people=[{id:'1',name:'Ray Delgado',email:'ray.delgado@finishes-demo.test'}];
 assert.equal(contactAnswer(people,'ray delgado'),'Ray Delgado');
 assert.equal(contactAnswer(people,'RAY.DELGADO@finishes-demo.test'),'Ray Delgado');
 assert.equal(contactAnswer(people,'sub@outside.test'),'sub@outside.test');
 assert.throws(()=>contactAnswer(people,'Ray'),/choose a person from the list or enter an email address/);
});
