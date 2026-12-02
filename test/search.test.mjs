import test from 'node:test';
import assert from 'node:assert/strict';
import {fold,scoreText,TIER,rankItems,groupResults,emptyResults,searchAll,highlight,pushRecent,loadRecents,saveRecents,recentBoost,moveActive,KINDS} from '../lib/search.mjs';

const tier=(q,t,o)=>scoreText(fold(q),fold(t),o)?.tier??null;
const item=(kind,label,extra={})=>({key:kind+':'+label,kind,label,...extra});

test('fold lowercases and strips accents without shifting indices',()=>{
 assert.equal(fold('Café Déjà'),'cafe deja');
 assert.equal(fold('Café').length,'Café'.length);
 assert.equal(fold('ABC'),'abc');
 assert.equal(fold(null),'');
});

test('match tiers: exact > prefix > word-start > all words > substring > subsequence',()=>{
 assert.equal(tier('budget','Budget'),TIER.exact);
 assert.equal(tier('bud','Budget 2026'),TIER.prefix);
 assert.equal(tier('track','Project tracker'),TIER.word);
 assert.equal(tier('2026','Budget2026'),TIER.word);// a digit run after letters counts as a word start
 assert.equal(tier('tracker proj','Project tracker'),TIER.words);
 assert.equal(tier('rack','Project tracker'),TIER.substring);
 assert.equal(tier('prtr','Project tracker'),TIER.fuzzy);
 assert.equal(tier('zz','Project tracker'),null);
 assert.ok(TIER.exact>TIER.prefix&&TIER.prefix>TIER.word&&TIER.word>TIER.words&&TIER.words>TIER.substring&&TIER.substring>TIER.fuzzy);
});

test('fuzzy matching prefers word starts, rejects scattered letters and can be disabled',()=>{
 const m=scoreText('nw',fold('New workspace'));
 assert.deepEqual(m.indices,[0,4]);
 assert.equal(scoreText('aaa',fold('a long sentence about many unrelated things and a cat')),null);
 assert.equal(scoreText('prtr',fold('Project tracker'),{fuzzy:false}),null);
 assert.ok(scoreText('sht',fold('Sheets')).quality>0);
});

test('ranking orders by tier first, then shorter names, and accents are ignored',()=>{
 const items=[item('sheet','Project tracker'),item('sheet','Tracker'),item('sheet','Retracking'),item('sheet','Tracker archive'),item('sheet','Café tracker')];
 const r=rankItems(items,'track').map(m=>m.item.label);
 assert.deepEqual(r.slice(0,2),['Tracker','Tracker archive']);// prefix, shortest first
 assert.equal(r.at(-1),'Retracking');// substring last
 assert.equal(rankItems([item('sheet','Café')],'cafe').length,1);
});

test('recents and the current workspace boost within a tier but never across tiers',()=>{
 const a=item('sheet','Budget A',{workspaceId:'w1'}),b=item('sheet','Budget B',{workspaceId:'w2'}),c=item('sheet','Old budget',{workspaceId:'w2'});
 assert.equal(rankItems([a,b],'budget')[0].item,a);
 assert.equal(rankItems([a,b],'budget',{workspaceId:'w2'})[0].item,b);
 assert.equal(rankItems([a,b],'budget',{recents:[b.key]})[0].item,b);
 // c is a word-start match; even as the most recent item it stays below prefix matches.
 assert.equal(rankItems([a,b,c],'budget',{recents:[c.key],workspaceId:'w2'}).at(-1).item,c);
 assert.ok(recentBoost('x',['x','y'])>recentBoost('y',['x','y']));
 assert.equal(recentBoost('z',['x']),0);
});

test('keyword-only matches (emails, synonyms) rank one tier lower and highlight nothing',()=>{
 const p=item('person','Dana Ortiz',{keywords:'dana@example.com'}),q=item('person','Example Ltd');
 const r=rankItems([p,q],'example');
 assert.equal(r[0].item,q);
 assert.equal(r[1].item,p);assert.deepEqual(r[1].indices,[]);
});

test('grouping orders groups by best match, caps each and adds a show-more option',()=>{
 const items=[...Array.from({length:9},(_,i)=>item('row','Steel beam '+i,{fuzzy:false})),item('sheet','Steel'),item('report','Steel costs')];
 const {groups,options}=groupResults(rankItems(items,'steel'));
 assert.deepEqual(groups.map(g=>g.kind),['sheet','report','row']);
 const rows=groups.find(g=>g.kind==='row');
 assert.equal(rows.matches.length,KINDS.row.cap);assert.equal(rows.total,9);assert.equal(rows.hidden,4);
 assert.deepEqual(options.at(-1),{type:'more',group:'row',count:4});
 const open=groupResults(rankItems(items,'steel'),{expanded:new Set(['row'])});
 assert.equal(open.groups.find(g=>g.kind==='row').matches.length,9);
 assert.ok(!open.options.some(o=>o.type==='more'));
});

test('empty query shows recent items first, then quick pages and actions without duplicates',()=>{
 const items=[item('sheet','Budget'),item('page','Home',{key:'page:home'}),item('action','New sheet',{key:'action:new-sheet'}),item('page','Reports',{key:'page:reports'})];
 const {groups,options}=emptyResults(items,['sheet:Budget','page:home','gone:1'],{quick:['page:home','page:reports','action:new-sheet']});
 assert.deepEqual(groups.map(g=>g.kind),['recent','page','action']);
 assert.deepEqual(groups[0].matches.map(m=>m.item.label),['Budget','Home']);// unknown recents are dropped
 assert.deepEqual(groups[1].matches.map(m=>m.item.label),['Reports']);// Home is already in Recent
 assert.equal(options.length,4);
 assert.equal(searchAll(items,'   ',{recents:[],quick:['page:home']}).groups[0].kind,'page');
});

test('highlight wraps matched characters, merges runs and escapes HTML',()=>{
 const esc=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
 assert.equal(highlight('Project tracker',[8,9,10,11,12],esc),'Project <mark>track</mark>er');
 assert.equal(highlight('a<b',[0,2],esc),'<mark>a</mark>&lt;<mark>b</mark>');
 assert.equal(highlight('New workspace',scoreText('nw',fold('New workspace')).indices),'<mark>N</mark>ew <mark>w</mark>orkspace');
 assert.equal(highlight('<x>',[],esc),'&lt;x&gt;');
});

test('recents keep the newest ten, unique, and survive bad storage',()=>{
 let r=[];for(let i=0;i<12;i++)r=pushRecent(r,'sheet:'+i);
 assert.equal(r.length,10);assert.equal(r[0],'sheet:11');
 r=pushRecent(r,'sheet:5');assert.equal(r[0],'sheet:5');assert.equal(r.filter(k=>k==='sheet:5').length,1);
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 saveRecents(storage,r);assert.deepEqual(loadRecents(storage),r);
 store.set('sheets-palette-recents','{not json');assert.deepEqual(loadRecents(storage),[]);
 store.set('sheets-palette-recents','[1,"a"]');assert.deepEqual(loadRecents(storage),['a']);
 assert.deepEqual(loadRecents(null),[]);
 assert.doesNotThrow(()=>saveRecents({setItem(){throw Error('quota');}},['a']));
});

test('arrow keys wrap and Tab jumps between groups',()=>{
 const o=[{group:'a'},{group:'a'},{group:'b'},{group:'c'},{group:'c'}];
 assert.equal(moveActive(o,4,'ArrowDown'),0);
 assert.equal(moveActive(o,0,'ArrowUp'),4);
 assert.equal(moveActive(o,1,'Tab'),2);
 assert.equal(moveActive(o,2,'Tab'),3);
 assert.equal(moveActive(o,4,'Tab'),0);
 assert.equal(moveActive(o,3,'Tab',true),2);
 assert.equal(moveActive(o,0,'Tab',true),3);
 assert.equal(moveActive([],0,'ArrowDown'),-1);
});

test('stays fast: 1,000 items plus 11,000 rows per keystroke',()=>{
 const words=['steel','beam','paint','tile','floor','door','frame','glass','roof','pipe','wire','panel'];
 const items=[];for(let i=0;i<1000;i++)items.push(item(['sheet','report','dashboard','form'][i%4],words[i%12]+' '+words[(i*7)%12]+' '+i,{workspaceId:'w'+(i%5)}));
 for(let i=0;i<11000;i++)items.push(item('row',words[(i*5)%12]+' '+words[(i*3)%12]+' unit '+i,{fuzzy:false}));
 searchAll(items,'s');// warm-up also folds every label once
 const queries=['s','st','ste','stee','steel','steel b','steel be','pnl','zzz'],t0=performance.now();
 for(const q of queries)searchAll(items,q,{workspaceId:'w1',recents:['sheet:x']});
 const per=(performance.now()-t0)/queries.length;
 assert.ok(per<16,'per keystroke '+per.toFixed(1)+'ms');
});
