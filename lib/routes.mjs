// Clean URL paths (no #). App pages get readable slugs (/home, /reports); items get their id
// (/sheets/<id>), with UUID dashes removed. The workspace comes from the item, or stays as-is.
export const pageSlugs={home:'home',sheet:'sheets',reports:'reports',dashboards:'dashboards',forms:'forms',automations:'automations',activity:'activity',testing:'test-lab',portfolios:'portfolios',scenarios:'scenarios',dataTables:'datatables',dynamicViews:'dynamic-views',admin:'admin'/* v0.13 admin */,trash:'trash'/* v0.14 trash */};
const slugPages=Object.fromEntries(Object.entries(pageSlugs).map(([p,s])=>[s,p]));
export const planningPages=['portfolios','scenarios','dataTables','dynamicViews'];
export const isAppPath=pathname=>{const seg=String(pathname||'').split('/')[1]||'';return pathname==='/'||Object.hasOwn(slugPages,seg);};

const UUIDS=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,COMPACT=/(^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/gi;
// Any UUID inside an id loses its dashes (source-<uuid> -> source-<32 hex>); expandId undoes it.
export const urlId=id=>encodeURIComponent(String(id).replace(UUIDS,u=>u.replace(/-/g,'').toLowerCase()));
export const expandId=seg=>String(seg).replace(COMPACT,(m,pre,h)=>pre+[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-'));
const findById=(list,seg)=>(list||[]).find(x=>x&&(urlId(x.id)===encodeURIComponent(seg)||String(x.id)===seg));

export const adminTabs=['users','groups'/* v0.14 access */,'permissions','audit','requests'/* ADM-08 */]; // v0.13 admin
export function buildPath({page,sheetId,reportId,dashboardId,planningSelection,adminTab}={}){
 const base='/'+(pageSlugs[page]||'home');
 if(page==='sheet')return sheetId?base+'/'+urlId(sheetId):'/home';
 if(page==='reports'&&reportId&&reportId!=='all-work')return base+'/'+urlId(reportId);
 if(page==='dashboards'&&dashboardId&&dashboardId!=='workspace-overview')return base+'/'+urlId(dashboardId);
 if(planningPages.includes(page)&&planningSelection)return base+'/'+urlId(planningSelection);
 if(page==='admin'&&adminTabs.includes(adminTab))return base+'/'+adminTab; // v0.13 admin: /admin/users|permissions|audit
 return base;
}

// Returns null for an unknown path. Otherwise the page plus whatever the path names; ids are
// resolved to the stored ids, and workspaceId is set when the named item belongs to one.
export function parsePath(pathname,state){
 const [,slug='',raw='']=String(pathname||'').split('/'),page=slug===''?'home':slugPages[slug];
 if(!page)return null;
 const seg=raw?decodeURIComponent(raw):'',out={page};if(!seg)return out;
 if(page==='admin'){if(adminTabs.includes(seg))out.adminTab=seg;return out;} // v0.13 admin
 if(page==='sheet'){const s=findById(state.sheets,seg);if(!s)return {page:'home'};out.sheetId=s.id;out.workspaceId=s.workspaceId;}
 else if(page==='reports'){const r=findById(state.reports,seg);out.reportId=r?r.id:expandId(seg);if(r?.workspaceId)out.workspaceId=r.workspaceId;}
 else if(page==='dashboards'){const d=findById(state.dashboards,seg);out.dashboardId=d?d.id:expandId(seg);if(d?.workspaceId)out.workspaceId=d.workspaceId;}
 else if(planningPages.includes(page)){const x=findById(state[page],seg);out.planningSelection=x?x.id:expandId(seg);if(x?.workspaceId)out.workspaceId=x.workspaceId;}
 return out;
}

// Old hash links: #/sheet?workspace=..&sheet=..&report=..&item=..
export function parseLegacyHash(hash){
 const [p,search='']=String(hash||'').replace(/^#\/?/,'').split('?');if(!p||!Object.hasOwn(pageSlugs,p))return null;
 const q=new URLSearchParams(search),out={page:p};
 if(q.get('workspace'))out.workspaceId=q.get('workspace');if(q.get('sheet'))out.sheetId=q.get('sheet');if(q.get('report'))out.reportId=q.get('report');if(q.get('item'))out.planningSelection=q.get('item');
 return out;
}
