// Command palette search (v0.13 Part D). Pure functions shared by public/command-palette.mjs and tests.
// Ranking tiers: exact > prefix > word-start > all words > substring > subsequence (fuzzy). Recents and
// the current workspace boost results inside their tier; they never lift a weaker match above a stronger one.

// Lowercase and drop accents one character at a time, so match indices stay valid for the original text.
const ASCII=/^[\x00-\x7f]*$/;
export function fold(s){
 s=String(s??'');if(ASCII.test(s))return s.toLowerCase();
 let out='';for(const ch of s){const n=ch.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();const c=n.length===ch.length?n:ch.length===1?(n[0]||ch):ch;out+=c;}
 return out;
}
const isWordChar=c=>/[a-z0-9À-￿]/.test(c);
const wordStart=(t,i)=>i===0||!isWordChar(t[i-1])||(/[0-9]/.test(t[i])&&!/[0-9]/.test(t[i-1]));

export const TIER={exact:6,prefix:5,word:4,words:3,substring:2,fuzzy:1};
const range=(from,n)=>Array.from({length:n},(_,i)=>from+i);

// Fuzzy: query characters in order. Prefers word starts when the next character isn't adjacent.
function subsequence(q,t){
 const idx=[];let ti=0,prev=-2,starts=0,runs=0;
 for(const ch of q){
  if(ch===' ')continue;
  let j=t.indexOf(ch,ti);if(j<0)return null;
  if(j!==prev+1&&!wordStart(t,j)){for(let k=t.indexOf(ch,j+1);k>=0;k=t.indexOf(ch,k+1))if(wordStart(t,k)){j=k;break;}}
  if(j===prev+1)runs++;if(wordStart(t,j))starts++;
  idx.push(j);prev=j;ti=j+1;
 }
 if(!idx.length)return null;
 const span=idx.at(-1)-idx[0]+1,gaps=span-idx.length;
 // Too scattered to be meaningful: needs some structure once the query has a few letters.
 if(idx.length>=3&&starts===0&&runs<Math.ceil(idx.length/2))return null;
 if(gaps>Math.max(12,idx.length*4))return null;
 return {tier:TIER.fuzzy,quality:Math.max(0,60+starts*12+runs*8-gaps-idx[0]),indices:idx};
}

// Score one folded text against a folded query. Returns {tier, quality, indices} or null.
export function scoreText(q,t,{fuzzy=true}={}){
 if(!q)return {tier:0,quality:0,indices:[]};
 if(!t)return null;
 const short=Math.max(0,40-t.length);// shorter names win ties
 if(t===q)return {tier:TIER.exact,quality:100,indices:range(0,q.length)};
 if(t.startsWith(q))return {tier:TIER.prefix,quality:50+short,indices:range(0,q.length)};
 const first=t.indexOf(q);
 if(first>0){
  for(let i=first;i>=0;i=t.indexOf(q,i+1))if(wordStart(t,i))return {tier:TIER.word,quality:Math.max(0,50+short-i),indices:range(i,q.length)};
 }
 const words=q.split(/\s+/).filter(Boolean);
 if(words.length>1){
  // Every query word appears in the text (any order): words at word starts rank above loose substrings.
  const indices=[];let allStarts=true,ok=true;
  for(const w of words){let hit=-1;for(let i=t.indexOf(w);i>=0;i=t.indexOf(w,i+1))if(wordStart(t,i)){hit=i;break;}if(hit<0){allStarts=false;hit=t.indexOf(w);}if(hit<0){ok=false;break;}indices.push(...range(hit,w.length));}
  if(ok){const u=[...new Set(indices)].sort((a,b)=>a-b);if(allStarts)return {tier:TIER.words,quality:50+short,indices:u};if(first<0)return {tier:TIER.substring,quality:Math.max(0,20+short),indices:u};}
 }
 if(first>=0)return {tier:TIER.substring,quality:Math.max(0,50+short-first),indices:range(first,q.length)};
 return fuzzy?subsequence(q,t):null;
}

// Items: {key, kind, label, detail?, keywords?, workspaceId?, fuzzy?}. `n`/`k` cache folded label/keywords.
export function prepareItem(item){if(item.n===undefined)item.n=fold(item.label);if(item.keywords&&item.k===undefined)item.k=fold(item.keywords);return item;}

// Recents: newest first, keyed "kind:id".
export function recentBoost(key,recents){const i=recents.indexOf(key);return i<0?0:300-i*20;}
export function pushRecent(recents,key,max=10){return [key,...(recents||[]).filter(k=>k!==key)].slice(0,max);}
export function loadRecents(storage,name='sheets-palette-recents'){try{const v=JSON.parse(storage?.getItem(name)||'[]');return Array.isArray(v)?v.filter(k=>typeof k==='string').slice(0,10):[];}catch{return [];}}
export function saveRecents(storage,list,name='sheets-palette-recents'){try{storage?.setItem(name,JSON.stringify(list.slice(0,10)));}catch{}}

// Rank items for a query. Label matches use the tier above; keyword-only matches (emails, synonyms) count
// one tier lower and highlight nothing. Returns [{item, score, tier, indices}] best first.
export function rankItems(items,query,{recents=[],workspaceId=null,kindWeight={}}={}){
 const q=fold(query).trim().replace(/\s+/g,' '),out=[];
 for(const item of items){
  prepareItem(item);
  let m=scoreText(q,item.n,{fuzzy:item.fuzzy!==false});
  if(item.k&&q&&(!m||m.tier<TIER.substring)){const km=scoreText(q,item.k,{fuzzy:false});if(km&&(!m||km.tier-1>m.tier))m={tier:km.tier-1,quality:km.quality/2,indices:[]};}
  if(!m)continue;
  const boost=recentBoost(item.key,recents)+(workspaceId&&item.workspaceId===workspaceId?100:0)+(kindWeight[item.kind]||0);
  out.push({item,tier:m.tier,indices:m.indices,score:m.tier*1000+Math.min(999,Math.max(0,m.quality+boost))});
 }
 return out.sort((a,b)=>(a.item.demote?1:0)-(b.item.demote?1:0)/* FLD-08: templates last */||b.score-a.score||a.item.label.length-b.item.label.length||(a.item.n<b.item.n?-1:a.item.n>b.item.n?1:0));
}

// Kinds in their default order, with group headers and per-group caps.
export const KINDS={
 recent:{label:'Recent',cap:10},page:{label:'Pages',cap:6},action:{label:'Actions',cap:5},
 sheet:{label:'Sheets',cap:8},workspace:{label:'Workspaces',cap:4},folder:{label:'Folders',cap:4},
 report:{label:'Reports',cap:4},dashboard:{label:'Dashboards',cap:4},form:{label:'Forms',cap:4},
 automation:{label:'Automations',cap:4},portfolios:{label:'Portfolios',cap:4},scenarios:{label:'Scenarios',cap:4},
 dataTables:{label:'DataTables',cap:4},dynamicViews:{label:'Dynamic Views',cap:4},person:{label:'People',cap:4},
 row:{label:'Rows in this sheet',cap:5},
 code:{label:'Barcodes',cap:5}// v0.14 columns-field
};
const kindOrder=Object.keys(KINDS);

// Group ranked matches by kind. Groups are ordered by their best match (ties keep the KINDS order), each
// capped unless expanded. Returns {groups:[{kind,label,matches,total,hidden}], options:[...]} where options
// is the flat, navigable list (matches plus one "show more" entry per capped group).
export function groupResults(ranked,{expanded=new Set(),caps={},maxExpanded=50}={}){
 const by=new Map();
 for(const m of ranked){const k=m.item.group||m.item.kind;if(!by.has(k))by.set(k,[]);by.get(k).push(m);}
 const groups=[...by.entries()].map(([kind,list])=>{const cap=expanded.has(kind)?maxExpanded:(caps[kind]??KINDS[kind]?.cap??5),matches=list.slice(0,cap);return {kind,label:KINDS[kind]?.label||kind,matches,total:list.length,hidden:list.length-matches.length,best:list[0].score};})
  .sort((a,b)=>b.best-a.best||kindOrder.indexOf(a.kind)-kindOrder.indexOf(b.kind));
 const options=[];
 for(const g of groups){for(const m of g.matches)options.push({type:'item',group:g.kind,match:m});if(g.hidden>0&&!expanded.has(g.kind))options.push({type:'more',group:g.kind,count:g.hidden});}
 return {groups,options};
}

// Fixed group order for the empty query (recent first, then quick pages and actions).
export function emptyResults(items,recents,{quick=[]}={}){
 const byKey=new Map(items.map(i=>[i.key,i])),rec=recents.map(k=>byKey.get(k)).filter(Boolean).slice(0,10);
 const seen=new Set(rec.map(i=>i.key));
 const groups=[];if(rec.length)groups.push({kind:'recent',label:KINDS.recent.label,matches:rec.map(item=>({item,indices:[],score:0})),total:rec.length,hidden:0});
 for(const kind of ['page','action']){const list=quick.map(k=>byKey.get(k)).filter(i=>i&&i.kind===kind&&!seen.has(i.key));if(list.length)groups.push({kind,label:KINDS[kind].label,matches:list.map(item=>({item,indices:[],score:0})),total:list.length,hidden:0});}
 return {groups,options:groups.flatMap(g=>g.matches.map(m=>({type:'item',group:g.kind,match:m})))};
}

// Wrap matched characters in <mark>, merging adjacent ones. `esc` escapes HTML.
export function highlight(text,indices,esc=s=>s){
 text=String(text??'');if(!indices?.length)return esc(text);
 const set=new Set(indices);let out='',run='';
 for(let i=0;i<text.length;i++){if(set.has(i))run+=text[i];else{if(run){out+='<mark>'+esc(run)+'</mark>';run='';}out+=esc(text[i]);}}
 if(run)out+='<mark>'+esc(run)+'</mark>';
 return out;
}

// Move the active option with wrap-around. Tab jumps to the first option of the next (or previous) group.
export function moveActive(options,current,key,shift=false){
 const n=options.length;if(!n)return -1;
 if(key==='ArrowDown')return current<0?0:(current+1)%n;
 if(key==='ArrowUp')return current<0?n-1:(current-1+n)%n;
 if(key==='Home')return 0;if(key==='End')return n-1;
 if(key==='Tab'){
  const starts=options.map((o,i)=>i===0||options[i-1].group!==o.group?i:-1).filter(i=>i>=0);if(starts.length<2)return current;
  const g=starts.filter(i=>i<=Math.max(0,current)).length-1;return starts[(g+(shift?-1:1)+starts.length)%starts.length];
 }
 return current;
}

// Convenience used by the palette: rank + group in one call.
export function searchAll(items,query,opts={}){
 if(!String(query||'').trim())return emptyResults(items,opts.recents||[],opts);
 return groupResults(rankItems(items,query,opts),opts);
}
