// node firstlook.mjs tilesAcross tilesDown pixelsPerCell seconds [layers]
// many random contents, a fresh decoder each: is the code found on the first picture, and is every tile read?
import fs from "node:fs"; import { randomBytes } from "node:crypto";
import { FrameDecoder, loadCodec } from "../app/codec.js"; import { StreamSender } from "../app/sender-core.js";
await loadCodec(fs.readFileSync(new URL("../app/turbo.wasm", import.meta.url)));
const [tx,ty,s,secs,planes=3]=process.argv.slice(2).map(Number);
const gw=tx*40+4,gh=ty*40+4,b=6; const w=((gw+2*b)*s+1)&~1,h=((gh+2*b)*s+1)&~1; const out=new Uint32Array(w*h);
const snd=new StreamSender(); let n=0,miss=0,part=0; const t0=Date.now(); const dec=new FrameDecoder();
while(Date.now()-t0<secs*1000){
  await snd.open({blob:new Blob([randomBytes(300000)]),name:"a",mime:"b"}); snd.configure({tx,ty,planes,rate:1,fps:30}); await snd.hashing;
  for(let f=0;f<12;f++){ const px=await snd.nextFrame(); const src=new Uint32Array(px.buffer,px.byteOffset,gw*gh); out.fill(0xffffffff);
    for(let y=0;y<gh*s;y++)for(let x=0;x<gw*s;x++)out[(b*s+y)*w+b*s+x]=src[Math.floor(y/s)*gw+Math.floor(x/s)];
    const d=dec; for(let q=0;q<10;q++){d.buffer(96*96*4).fill(255);d.decode('RGBA',[{offset:0,stride:384}],96,96);} d.buffer(w*h*4).set(new Uint8Array(out.buffer)); const r=d.decode("RGBA",[{offset:0,stride:w*4}],w,h); n++;
    if(!r.found)miss++;
    else if((r.packets?.length??0)/r.size<tx*ty*planes-12)part++; } }
console.log(tx,ty,s,planes,"pictures",n,"missed",miss,"partly read",part);
