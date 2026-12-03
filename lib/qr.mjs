// Small dependency-free QR Code encoder (ISO/IEC 18004, model 2): numeric, alphanumeric and byte (UTF-8)
// modes, versions 1–40, error correction L/M/Q/H, automatic mask choice. Shared by the browser and tests.
// Structure follows the well-known reference algorithm (Nayuki's QR Code generator, MIT).
const ECL={L:[0,1],M:[1,0],Q:[2,3],H:[3,2]};// [table index, format bits]
const ECC_PER_BLOCK=[
 [-1,7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
 [-1,10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28],
 [-1,13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30,28,30,30,30,30,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
 [-1,17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28,30,24,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30]];
const BLOCKS=[
 [-1,1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25],
 [-1,1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49],
 [-1,1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68],
 [-1,1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81]];
const ALNUM='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const MODES={numeric:[1,[10,12,14]],alphanumeric:[2,[9,11,13]],byte:[4,[8,16,16]]};
const bit=(x,i)=>((x>>>i)&1)!==0;
const push=(bits,val,len)=>{for(let i=len-1;i>=0;i--)bits.push((val>>>i)&1);};

export function rawModules(ver){let n=(16*ver+128)*ver+64;if(ver>=2){const a=Math.floor(ver/7)+2;n-=(25*a-10)*a-55;if(ver>=7)n-=36;}return n;}
export function dataCodewords(ver,ecl='M'){const e=ECL[ecl][0];return Math.floor(rawModules(ver)/8)-ECC_PER_BLOCK[e][ver]*BLOCKS[e][ver];}

// GF(256) with the QR polynomial 0x11D.
function mul(x,y){let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11D);z^=((y>>>i)&1)*x;}return z;}
function divisor(degree){const r=new Array(degree).fill(0);r[degree-1]=1;let root=1;for(let i=0;i<degree;i++){for(let j=0;j<r.length;j++){r[j]=mul(r[j],root);if(j+1<r.length)r[j]^=r[j+1];}root=mul(root,2);}return r;}
export function reedSolomon(data,degree){const div=divisor(degree),r=new Array(degree).fill(0);for(const b of data){const f=b^r.shift();r.push(0);for(let i=0;i<div.length;i++)r[i]^=mul(div[i],f);}return r;}

export function chooseMode(text){if(/^\d*$/.test(text))return 'numeric';if([...text].every(ch=>ALNUM.includes(ch)))return 'alphanumeric';return 'byte';}
function segmentBits(text,mode){
 const bits=[];
 if(mode==='numeric')for(let i=0;i<text.length;i+=3){const g=text.slice(i,i+3);push(bits,Number(g),g.length*3+1);}
 else if(mode==='alphanumeric')for(let i=0;i<text.length;i+=2){const a=ALNUM.indexOf(text[i]);if(i+1<text.length)push(bits,a*45+ALNUM.indexOf(text[i+1]),11);else push(bits,a,6);}
 else for(const b of new TextEncoder().encode(text))push(bits,b,8);
 return bits;
}
const countOf=(text,mode)=>mode==='byte'?new TextEncoder().encode(text).length:text.length;

// Data codewords (before error correction) for text at a version; null when it does not fit.
export function encodeData(text,ver,ecl='M',mode=chooseMode(text)){
 const [indicator,counts]=MODES[mode],ccBits=counts[ver<10?0:ver<27?1:2],n=countOf(text,mode);if(n>=1<<ccBits)return null;
 const bits=[];push(bits,indicator,4);push(bits,n,ccBits);bits.push(...segmentBits(text,mode));
 const cap=dataCodewords(ver,ecl)*8;if(bits.length>cap)return null;
 push(bits,0,Math.min(4,cap-bits.length));push(bits,0,(8-bits.length%8)%8);
 for(let pad=0xEC;bits.length<cap;pad^=0xEC^0x11)push(bits,pad,8);
 const out=[];for(let i=0;i<bits.length;i+=8)out.push(bits.slice(i,i+8).reduce((a,b)=>a<<1|b,0));return out;
}
export function interleave(data,ver,ecl='M'){
 const e=ECL[ecl][0],nb=BLOCKS[e][ver],ecLen=ECC_PER_BLOCK[e][ver],raw=Math.floor(rawModules(ver)/8),nShort=nb-raw%nb,shortLen=Math.floor(raw/nb),blocks=[];
 for(let i=0,k=0;i<nb;i++){const dat=data.slice(k,k+shortLen-ecLen+(i<nShort?0:1));k+=dat.length;const ecc=reedSolomon(dat,ecLen);if(i<nShort)dat.push(0);blocks.push(dat.concat(ecc));}
 const out=[];for(let i=0;i<blocks[0].length;i++)for(let j=0;j<blocks.length;j++)if(i!==shortLen-ecLen||j>=nShort)out.push(blocks[j][i]);return out;
}
export function formatBits(ecl,mask){const data=ECL[ecl][1]<<3|mask;let r=data;for(let i=0;i<10;i++)r=(r<<1)^((r>>>9)*0x537);return (data<<10|r)^0x5412;}
export function versionBits(ver){let r=ver;for(let i=0;i<12;i++)r=(r<<1)^((r>>>11)*0x1F25);return ver<<12|r;}
export function alignmentPositions(ver){if(ver===1)return [];const n=Math.floor(ver/7)+2,step=ver===32?26:Math.ceil((ver*4+4)/(n*2-2))*2,out=[6];for(let pos=ver*4+10;out.length<n;pos-=step)out.splice(1,0,pos);return out;}

const MASKS=[(x,y)=>(x+y)%2===0,(x,y)=>y%2===0,x=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,(x,y)=>x*y%2+x*y%3===0,(x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0];

function build(ver,ecl,codewords,mask){
 const size=ver*4+17,m=Array.from({length:size},()=>new Array(size).fill(false)),fn=Array.from({length:size},()=>new Array(size).fill(false));
 const set=(x,y,dark)=>{m[y][x]=dark;fn[y][x]=true;};
 for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
 for(const [cx,cy] of [[3,3],[size-4,3],[3,size-4]])for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const x=cx+dx,y=cy+dy,d=Math.max(Math.abs(dx),Math.abs(dy));if(x>=0&&x<size&&y>=0&&y<size)set(x,y,d!==2&&d!==4);}
 const al=alignmentPositions(ver);for(let i=0;i<al.length;i++)for(let j=0;j<al.length;j++){if(i===0&&j===0||i===0&&j===al.length-1||i===al.length-1&&j===0)continue;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(al[i]+dx,al[j]+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);}
 const drawFormat=msk=>{const b=formatBits(ecl,msk);for(let i=0;i<=5;i++)set(8,i,bit(b,i));set(8,7,bit(b,6));set(8,8,bit(b,7));set(7,8,bit(b,8));for(let i=9;i<15;i++)set(14-i,8,bit(b,i));for(let i=0;i<8;i++)set(size-1-i,8,bit(b,i));for(let i=8;i<15;i++)set(8,size-15+i,bit(b,i));set(8,size-8,true);};
 drawFormat(0);
 if(ver>=7){const b=versionBits(ver);for(let i=0;i<18;i++){const a=size-11+i%3,c=Math.floor(i/3);set(a,c,bit(b,i));set(c,a,bit(b,i));}}
 let i=0;for(let right=size-1;right>=1;right-=2){if(right===6)right=5;for(let v=0;v<size;v++)for(let j=0;j<2;j++){const x=right-j,y=((right+1)&2)===0?size-1-v:v;if(!fn[y][x]&&i<codewords.length*8){m[y][x]=bit(codewords[i>>>3],7-(i&7));i++;}}}
 const apply=msk=>{for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(!fn[y][x]&&MASKS[msk](x,y))m[y][x]=!m[y][x];};
 if(mask<0){let best=0,low=Infinity;for(let k=0;k<8;k++){apply(k);drawFormat(k);const p=penalty(m);if(p<low){low=p;best=k;}apply(k);}mask=best;}
 apply(mask);drawFormat(mask);
 return {version:ver,ecl,mask,size,modules:m,isFunction:fn};
}

// Standard penalty score (rules N1–N4); only used to pick the most readable mask.
export function penalty(m){
 const n=m.length;let p=0,dark=0;
 const line=get=>{let run=1,s=0;for(let i=1;i<n;i++){if(get(i)===get(i-1)){run++;if(run===5)s+=3;else if(run>5)s++;}else run=1;}
  for(let i=0;i+10<n;i++){let a=true,b=true;const P=[1,0,1,1,1,0,1,0,0,0,0];for(let k=0;k<11;k++){if(+get(i+k)!==P[k])a=false;if(+get(i+k)!==P[10-k])b=false;}if(a)s+=40;if(b)s+=40;}return s;};
 for(let y=0;y<n;y++){p+=line(x=>m[y][x]);p+=line(x=>m[x][y]);}
 for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){const c=m[y][x];if(c===m[y][x+1]&&c===m[y+1][x]&&c===m[y+1][x+1])p+=3;}
 for(const row of m)for(const v of row)if(v)dark++;
 return p+(Math.ceil(Math.abs(dark*20-n*n*10)/(n*n))-1)*10;
}

// Encode text into the smallest version that fits. Options: ecl ('L'|'M'|'Q'|'H'), mask (0–7, default automatic).
export function encodeQR(text,{ecl='M',mask=-1,minVersion=1}={}){
 text=String(text??'');if(!ECL[ecl])throw Error('Unknown error correction level');
 const mode=chooseMode(text);
 for(let ver=Math.max(1,minVersion);ver<=40;ver++){const data=encodeData(text,ver,ecl,mode);if(data)return build(ver,ecl,interleave(data,ver,ecl),mask);}
 throw Error('Text is too long for a QR code');
}

// SVG markup: one path of dark modules with a quiet zone, scaled to `size` pixels.
export function qrSVG(text,{size=128,border=4,ecl='M',label='QR code'}={}){
 const q=encodeQR(text,{ecl}),n=q.size+border*2;let d='';
 for(let y=0;y<q.size;y++)for(let x=0;x<q.size;x++)if(q.modules[y][x])d+=`M${x+border} ${y+border}h1v1h-1z`;
 const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 return `<svg xmlns="http://www.w3.org/2000/svg" class="qr-svg" width="${size}" height="${size}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
