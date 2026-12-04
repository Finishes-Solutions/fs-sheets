export function normalizeDate(value,withTime=false){
 const text=monthNameDate(expandDateShortcut(String(value??'').trim()));if(!text)return '';// TBX-08: "Mar 4, 2026" too
 const m=text.match(/^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?:(?:T|,?\s+)(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap])?\.?m?\.?)?$/i);// CEL-03: "12/25/2026 2:30 PM" too
 if(!m||(m[7]&&!m[8]&&!m[9]))throw Error(withTime?'Enter a date and time as MM/DD/YYYY 2:30 PM.':'Enter a date as MM/DD/YYYY.');
 const y=Number(m[1]||m[6]),mo=Number(m[2]||m[4]),d=Number(m[3]||m[5]),ap=m[9]?.toLowerCase(),min=Number(m[8]||0);let h=Number(m[7]||0);
 if(ap){if(h<1||h>12)throw Error('Enter a valid time, such as 2:30 PM.');h=h%12+(ap==='p'?12:0);}
 const dt=new Date(0);dt.setUTCFullYear(y,mo-1,d);dt.setUTCHours(0,0,0,0);
 if(y<1||dt.getUTCFullYear()!==y||dt.getUTCMonth()!==mo-1||dt.getUTCDate()!==d||h>23||min>59||(!withTime&&m[7]))throw Error('Enter a valid calendar date'+(withTime?' and time.':'.'));
 const date=`${String(y).padStart(4,'0')}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
 return date+(withTime?`T${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`:'');
}
export function monthDays(year,month){const first=new Date(0);first.setUTCFullYear(year,month,1);first.setUTCHours(0,0,0,0);return Array.from({length:42},(_,i)=>{const d=new Date(first);d.setUTCDate(i-first.getUTCDay()+1);return {value:d.toISOString().slice(0,10),day:d.getUTCDate(),current:d.getUTCMonth()===month};});}

export function expandDateShortcut(text,now=new Date()){
 const key=text.toLowerCase().trim(),d=new Date(now.getFullYear(),now.getMonth(),now.getDate());let offset=null;
 const offsets={t:0,tom:1,'^yes':-1,'last week':-7,'next week':7};
 if(Object.hasOwn(offsets,key))offset=offsets[key];else if(/^[+-]\d+$/.test(key))offset=Number(key);
 const weekdays={sun:0,mon:1,tue:2,wed:3,thu:4,thurs:4,fri:5,sat:6};if(Object.hasOwn(weekdays,key))offset=weekdays[key]-d.getDay();
 {const named={today:0,tomorrow:1,yesterday:-1};if(Object.hasOwn(named,key))offset=named[key];// CEL-03: plain words and "next tuesday"
  const w=key.match(/^(next|this|last)?\s*(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?$/);if(w&&offset===null&&/^(?:next |this |last )?(?:sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rsday|rs|urday|\.)?$/.test(key)){const t=weekdays[w[2]],cur=d.getDay();offset=w[1]==='next'?((t-cur+7)%7||7):w[1]==='last'?-((cur-t+7)%7||7):w[1]==='this'?(t-cur+7)%7:t-cur;}}
 if(offset!==null){if(Math.abs(offset)>365000)return text;d.setDate(d.getDate()+offset);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
 const m=key.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})$/);if(m)return `${d.getFullYear()}-${String(['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[1])+1).padStart(2,'0')}-${m[2].padStart(2,'0')}`;
 return text;
}

// TBX-08: dates shown as "Mar 4, 2026" or "4 Mar 2026" (a column's date format) are read back as YYYY-MM-DD.
const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
function monthNameDate(text){
 const m=text.match(/^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i)||null,n=m?null:text.match(/^(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i);
 const [mon,day,year]=m?[m[1],m[2],m[3]]:n?[n[2],n[1],n[3]]:[];if(!mon)return text;
 const i=MONTHS.indexOf(mon.slice(0,3).toLowerCase());if(i<0)return text;
 return `${year}-${String(i+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}
