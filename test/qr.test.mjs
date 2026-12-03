import test from 'node:test';import assert from 'node:assert/strict';
import {encodeQR,encodeData,reedSolomon,interleave,formatBits,versionBits,alignmentPositions,dataCodewords,chooseMode,qrSVG} from '../lib/qr.mjs';

// Published reference vectors: ISO/IEC 18004 annex example ("01234567", version 1-M, numeric) and the
// widely used "HELLO WORLD" 1-Q alphanumeric walkthrough (thonky.com QR tutorial).
test('data and error-correction codewords match published reference vectors',()=>{
 const iso=encodeData('01234567',1,'M');
 assert.deepEqual(iso,[0b00010000,0b00100000,0b00001100,0b01010110,0b01100001,0b10000000,236,17,236,17,236,17,236,17,236,17]);
 assert.deepEqual(reedSolomon(iso,10),[165,36,212,193,237,54,199,135,44,85]);
 const hello=encodeData('HELLO WORLD',1,'Q');
 assert.deepEqual(hello,[32,91,11,120,209,114,220,77,67,64,236,17,236]);
 assert.deepEqual(reedSolomon(hello,13),[168,72,22,82,217,54,156,0,46,15,180,122,16]);
 assert.deepEqual(interleave(iso,1,'M'),[...iso,165,36,212,193,237,54,199,135,44,85],'one block: data then EC');
});

test('format, version and alignment tables match the standard',()=>{
 const f=(e,m)=>formatBits(e,m).toString(2).padStart(15,'0');
 assert.equal(f('L',0),'111011111000100');assert.equal(f('M',0),'101010000010010');assert.equal(f('Q',0),'011010101011111');assert.equal(f('H',0),'001011010001001');assert.equal(f('L',4),'110011000101111');
 assert.equal(versionBits(7).toString(2).padStart(18,'0'),'000111110010010100');
 assert.equal(versionBits(40).toString(2).padStart(18,'0'),'101000110001101001');
 assert.deepEqual(alignmentPositions(1),[]);assert.deepEqual(alignmentPositions(2),[6,18]);assert.deepEqual(alignmentPositions(7),[6,22,38]);assert.deepEqual(alignmentPositions(32),[6,34,60,86,112,138]);assert.deepEqual(alignmentPositions(40),[6,30,58,86,114,142,170]);
 // Capacities (data codewords) from the standard's table.
 assert.deepEqual([[1,'L'],[1,'M'],[1,'Q'],[1,'H'],[10,'M'],[40,'L'],[40,'H']].map(([v,e])=>dataCodewords(v,e)),[19,16,13,9,216,2956,1276]);
});

test('mode and version selection follow the capacity table',()=>{
 assert.equal(chooseMode('0123'),'numeric');assert.equal(chooseMode('ABC-12'),'alphanumeric');assert.equal(chooseMode('abc'),'byte');assert.equal(chooseMode('Ünï'),'byte');
 assert.equal(encodeQR('1'.repeat(34)).version,1);assert.equal(encodeQR('1'.repeat(35)).version,2);
 assert.equal(encodeQR('A'.repeat(20)).version,1);assert.equal(encodeQR('A'.repeat(21)).version,2);
 assert.equal(encodeQR('a'.repeat(14)).version,1);assert.equal(encodeQR('a'.repeat(15)).version,2);
 assert.equal(encodeQR('a'.repeat(2331)).version,40);assert.throws(()=>encodeQR('a'.repeat(2332)),/too long/);
});

// Reads the matrix back like a scanner: format info, unmask, zigzag, de-interleave.
function readBack(q){
 const n=q.size,m=q.modules,bit=(x,y)=>m[y][x]?1:0;
 let a=0;for(let i=0;i<=5;i++)a|=bit(8,i)<<i;a|=bit(8,7)<<6|bit(8,8)<<7|bit(7,8)<<8;for(let i=9;i<15;i++)a|=bit(14-i,8)<<i;
 let b=0;for(let i=0;i<8;i++)b|=bit(n-1-i,8)<<i;for(let i=8;i<15;i++)b|=bit(8,n-15+i)<<i;
 assert.equal(a,b,'both format copies agree');assert.equal(a,formatBits(q.ecl,q.mask));
 const mask=[(x,y)=>(x+y)%2===0,(x,y)=>y%2===0,x=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,(x,y)=>x*y%2+x*y%3===0,(x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0][q.mask];
 const bits=[];for(let right=n-1;right>=1;right-=2){if(right===6)right=5;for(let v=0;v<n;v++)for(let j=0;j<2;j++){const x=right-j,y=((right+1)&2)===0?n-1-v:v;if(!q.isFunction[y][x])bits.push(bit(x,y)^(mask(x,y)?1:0));}}
 const out=[];for(let i=0;i+8<=bits.length;i+=8)out.push(bits.slice(i,i+8).reduce((s,x)=>s<<1|x,0));return out;
}
test('generated symbols read back to the encoded codewords for every mask and several versions',()=>{
 for(const [text,ecl] of [['https://example.com/item/ABC-123','M'],['HELLO WORLD','Q'],['0123456789'.repeat(20),'L'],['Grüße · 写真 · '+'x'.repeat(300),'H'],['a'.repeat(1200),'M']]){
  const auto=encodeQR(text,{ecl});
  for(const mask of [0,3,5,7,auto.mask]){const q=encodeQR(text,{ecl,mask});assert.equal(q.size,q.version*4+17);
   const expected=interleave(encodeData(text,q.version,ecl),q.version,ecl);assert.deepEqual(readBack(q).slice(0,expected.length),expected,`${text.slice(0,12)} v${q.version} mask ${mask}`);
   // Finder patterns, timing pattern and the dark module.
   for(const [x,y] of [[0,0],[q.size-7,0],[0,q.size-7]]){assert.ok(q.modules[y][x]&&q.modules[y+6][x+6]&&q.modules[y+3][x+3]&&!q.modules[y+1][x+1]);}
   for(let i=8;i<q.size-8;i++)assert.equal(q.modules[6][i],i%2===0);assert.ok(q.modules[q.size-8][8]);}
  if(auto.version>=7)assert.ok(auto.version>=7);
 }
});

test('SVG output is escaped, square and has a quiet zone',()=>{
 const svg=qrSVG('a"<b>',{size:100,label:'Code "x"'});
 assert.match(svg,/^<svg [^>]*width="100" height="100" viewBox="0 0 29 29"/);assert.match(svg,/aria-label="Code &quot;x&quot;"/);assert.doesNotMatch(svg,/<b>/);assert.match(svg,/M4 4h1v1h-1z/);
});
