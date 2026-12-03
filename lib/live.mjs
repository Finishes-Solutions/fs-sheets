// Live updates over Server-Sent Events: every saved change is pushed to open browsers as a patch,
// and each browser reports which sheet/row it is looking at (presence). Each browser tab is identified
// by its client id. v0.13 auth: a connection may carry a `view` (state => what that user may see) and
// then gets patches computed from those filtered states, so hidden sheets never reach it.
import {diffState} from './state-patch.mjs';

const MAX_PATCH_CHARS=4*1024*1024,PRESENCE_TTL=45_000;
export function createLive({now=()=>Date.now()}={}){
 const clients=new Map(),presence=new Map();// clients: res -> {key, view, canSee}
 const write=(res,event,data)=>{try{res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);}catch{clients.delete(res);}};
 const presenceList=()=>{const t=now();for(const [k,v] of presence)if(t-v.at>PRESENCE_TTL)presence.delete(k);return [...presence.entries()].map(([client,v])=>({client,name:v.name,sheetId:v.sheetId,rowId:v.rowId,colId:v.colId,editing:!!v.editing}));};
 // People looking at a sheet this connection can't see are listed without the sheet.
 const presenceFor=(c,list)=>c?.canSee?list.map(p=>p.sheetId&&!c.canSee(p.sheetId)?{...p,sheetId:null,rowId:null,colId:null,editing:false}:p):list;
 const broadcastPresence=()=>{const list=presenceList();for(const [res,c] of clients)write(res,'presence',presenceFor(c,list));};
 const patchData=(revision,previous,state)=>{try{const patch=diffState(previous,state);const text=JSON.stringify(patch);return text.length>MAX_PATCH_CHARS?{revision,reload:true}:{revision,patch};}catch{return {revision,reload:true};}};
 const timer=setInterval(()=>{for(const res of clients.keys()){try{res.write(': ping\n\n');}catch{clients.delete(res);}}const before=presence.size;const list=presenceList();if(list.length!==before)broadcastPresence();},20_000);timer.unref();
 return {
  get size(){return clients.size;},
  // key: user id (one user's connections share filtered patches); view: state => filtered state, or
  // null when the user lost access (the browser is told to reload); canSee: sheetId => boolean.
  connect(req,res,{revision,key=null,view=null,canSee=null}){
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
   const c={key,view,canSee};res.write('retry: 3000\n\n');clients.set(res,c);write(res,'hello',{revision,presence:presenceFor(c,presenceList())});
   req.on('close',()=>clients.delete(res));
  },
  // result: {revision, previous, state}; meta: {actor, client, label}
  changed(result,meta){
   if(!clients.size||!result?.previous)return;
   setImmediate(()=>{let full=null;const perKey=new Map(),by=String(meta.actor||'Someone').slice(0,60),label=String(meta.label||'').slice(0,200),client=meta.client||'';
    const fullData=()=>full||=patchData(result.revision,result.previous,result.state);
    for(const [res,c] of clients){
     if(!c.view){write(res,'change',{...fullData(),by,client,label});continue;}
     if(!perKey.has(c.key)){let d;try{const a=c.view(result.previous),b=c.view(result.state);d=!a||!b?{revision:result.revision,reload:true}:a===result.previous&&b===result.state?fullData():patchData(result.revision,a,b);}catch{d={revision:result.revision,reload:true};}
      // A change this user can't see still moves the revision on, but says nothing about who or what.
      const quiet=d.patch&&!d.patch.top&&!d.patch.sheets&&!d.patch.sheetOrder;perKey.set(c.key,{...d,by:quiet?'':by,client:quiet?'':client,label:quiet?'':label});}
     write(res,'change',perKey.get(c.key));}});
  },
  presence(client,info){
   if(!client)return;
   if(!info){presence.delete(client);}else presence.set(client,{name:String(info.name||'Someone').slice(0,60),sheetId:typeof info.sheetId==='string'?info.sheetId:null,rowId:typeof info.rowId==='string'?info.rowId:null,colId:typeof info.colId==='string'?info.colId:null,editing:!!info.editing,at:now()});
   broadcastPresence();
  },
  // v0.13 auth: send one user's browsers an event (e.g. reload after their access changed), or close them.
  notifyKey(key,event,data){for(const [res,c] of clients)if(c.key===key)write(res,event,data);},
  dropKey(key){for(const [res,c] of clients)if(c.key===key){clients.delete(res);try{res.end();}catch{}}},
  close(){clearInterval(timer);for(const res of clients.keys()){try{res.end();}catch{}}clients.clear();}
 };
}
