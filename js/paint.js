"use strict";
/* Проявка · js/paint.js — кисть, библиотека кистей, пипетка, выделение, «Выделить объект», тап, волшебная палочка, край выделения. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ brush ============ */
let sprite=null, spriteKey='';
function getSprite(color, hard){
  const big = curSize()>1000 ? 1024 : curSize()>256 ? 512 : 256, hd=hard??S.hardness;
  const key = color+'|'+hd+'|'+big; if (key===spriteKey) return sprite;
  const c=mk(big,big), x=ctx2(c), r=big/2, g=x.createRadialGradient(r,r,0,r,r,r);
  const h=clamp(hd,0,0.98);
  g.addColorStop(0, color); g.addColorStop(h, color);
  for (let i=1;i<=6;i++){ const t=i/6; g.addColorStop(h+(1-h)*t, hexA(color, i===6?0:Math.max(0,(Math.cos(t*Math.PI)+1)/2))); }
  x.fillStyle=g; x.fillRect(0,0,big,big); sprite=c; spriteKey=key; return c;
}
function hexA(hex,a){ const n=parseInt(hex.slice(1),16); return `rgba(${n>>16&255},${n>>8&255},${n&255},${a})`; }
const curSize = () => S.tool==='eraser' ? S.eraserSize : S.tool==='liquify' ? S.liqSize : ((S.toolSizes||{})[S.tool] ?? S.size);
function setCurSize(s){ s=Math.round(s); if(S.tool==='eraser') S.eraserSize=s; else if(S.tool==='liquify') S.liqSize=Math.max(8,s); else { if(!S.toolSizes||typeof S.toolSizes!=='object') S.toolSizes={}; S.toolSizes[S.tool]=s; } spriteKey=''; }
function penAzimuth(ev, prev){ if (!ev || ev.pointerType!=='pen') return prev;
  let a = typeof ev.azimuthAngle==='number' ? ev.azimuthAngle : (ev.tiltX||ev.tiltY ? Math.atan2(ev.tiltY||0, ev.tiltX||0) : null);
  return a==null ? prev : a-view.r; }

/* ============ brush library: built-in brushes, imported Photoshop (.abr) and Procreate (.brush / .brushset) brushes ============
   A brush = a tip (alpha mask; null = the round brush with the «Жёсткость» slider) + dynamics + an optional grain.
   The grain is «texturized» like in Procreate: it stays fixed on the canvas and the stroke reveals it. */
const BRUSH_DEF={ spacing:0.08, scatter:0, rot:'fixed', angle:0, sizeMin:0.12, opMin:0.15, taper:0, jitterSize:0, jitterOp:0, grainScale:1, grainDepth:0 };
let brushLib=[], brushLibReady=false, brushTint={key:'',c:null};
function rngSeed(a){ return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
function alphaCanvas(w,h,fn){ const c=mk(w,h), x=ctx2(c), id=x.createImageData(w,h), d=id.data; for(let y=0;y<h;y++) for(let i=0;i<w;i++){ const k=(y*w+i)*4, a=fn(i,y); d[k]=d[k+1]=d[k+2]=255; d[k+3]=clamp(Math.round(a*255),0,255); } x.putImageData(id,0,0); return c; }
function tileNoise(N, oct, seed, base=4){ // seamless value noise 0..1
  const R=rngSeed(seed), layers=[]; for(let o=0;o<oct;o++){ const g=Math.min(N,base<<o), v=new Float32Array(g*g); for(let i=0;i<v.length;i++) v[i]=R(); layers.push([g,v]); }
  const out=new Float32Array(N*N); let tot=0;
  layers.forEach(([g,v],o)=>{ const amp=Math.pow(0.55,o); tot+=amp; for(let y=0;y<N;y++){ const fy=y/N*g, iy=Math.floor(fy), ty=fy-iy, sy=ty*ty*(3-2*ty); for(let x=0;x<N;x++){ const fx=x/N*g, ix=Math.floor(fx), tx=fx-ix, sx=tx*tx*(3-2*tx);
    const a=v[iy%g*g+ix%g], b=v[iy%g*g+(ix+1)%g], c=v[(iy+1)%g*g+ix%g], d=v[(iy+1)%g*g+(ix+1)%g]; out[y*N+x]+=amp*((a*(1-sx)+b*sx)*(1-sy)+(c*(1-sx)+d*sx)*sy); } } });
  for(let i=0;i<out.length;i++) out[i]/=tot; return out; }
function builtinBrushes(){
  const paper=(()=>{ const N=256, n=tileNoise(N,3,7,32), m=tileNoise(N,2,8,8), R=rngSeed(11); return {w:N,h:N,f:(x,y)=>clamp((n[y*N+x]-0.5)*3.2+0.62+(m[y*N+x]-0.5)*0.5+(R()-0.5)*0.35,0,1)}; })();
  const canvasGrain=(()=>{ const N=256, n=tileNoise(N,3,23); return {w:N,h:N,f:(x,y)=>{ const w=0.5+0.5*Math.sin(x*Math.PI/4)*Math.sin(y*Math.PI/4); return clamp(0.25+0.6*w+0.5*(n[y*N+x]-0.5),0,1); }}; })();
  const pencilTip=(()=>{ const N=64, R=rngSeed(3); return alphaCanvas(N,N,(x,y)=>{ const r=Math.hypot(x-N/2+0.5,y-N/2+0.5)/(N/2); return r>1?0:(R()<0.55?1:0.35)*Math.min(1,(1-r)*4); }); })();
  const chalkTip=(()=>{ const N=128, n=tileNoise(N,4,5); return alphaCanvas(N,N,(x,y)=>{ const r=Math.hypot(x-N/2,y-N/2)/(N/2)+(n[y*N+x]-0.5)*0.55; return r>1?0:clamp((n[(y*3%N)*N+(x*3%N)]-0.25)*2.2,0,1)*Math.min(1,(1-r)*3); }); })();
  const bristle=(()=>{ const N=160, R=rngSeed(17), c=mk(N,N), x=ctx2(c); x.fillStyle='#fff';
    for(let i=0;i<70;i++){ const a=R()*Math.PI*2, rr=Math.sqrt(R()); const px=N/2+Math.cos(a)*rr*N*0.46, py=N/2+Math.sin(a)*rr*N*0.16; x.globalAlpha=0.35+R()*0.65; x.beginPath(); x.arc(px,py,1.2+R()*3.2,0,7); x.fill(); } return c; })();
  const cloud=(()=>{ const N=256, R=rngSeed(29), n=tileNoise(N,5,31), c=alphaCanvas(N,N,(x,y)=>{ const r=Math.hypot(x-N/2,y-N/2)/(N/2); const e=Math.max(0,1-r); return clamp(e*e*1.4*(0.35+n[y*N+x]*1.1)-0.08,0,1); }); return c; })();
  const g=(o)=>({ ...BRUSH_DEF, ...o });
  return [
    {id:'round', name:'Круглая', set:'Стандартные', builtin:true, p:g({spacing:0.08}), tip:null},
    {id:'airbrush', name:'Аэрограф', set:'Стандартные', builtin:true, p:g({spacing:0.05, hardness:0, sizeMin:0.6, opMin:0.02}), tip:null},
    {id:'ink', name:'Чернила', set:'Стандартные', builtin:true, p:g({spacing:0.04, hardness:0.92, sizeMin:0.05, opMin:1, taper:0.6}), tip:null},
    {id:'pencil', name:'Карандаш', set:'Стандартные', builtin:true, p:g({spacing:0.12, rot:'random', sizeMin:0.5, opMin:0.08, grainDepth:0.75, grainScale:0.6}), tip:pencilTip, grain:paper},
    {id:'chalk', name:'Мел', set:'Стандартные', builtin:true, p:g({spacing:0.14, rot:'random', sizeMin:0.4, opMin:0.2, grainDepth:0.85, grainScale:1.2, jitterSize:0.15}), tip:chalkTip, grain:paper},
    {id:'dry', name:'Сухая кисть', set:'Стандартные', builtin:true, p:g({spacing:0.03, rot:'stroke', angle:90, sizeMin:0.55, opMin:0.3, grainDepth:0.35, grainScale:1.5}), tip:bristle, grain:canvasGrain},
    {id:'soft-tex', name:'Мягкая текстурная', set:'Стандартные', builtin:true, p:g({spacing:0.06, hardness:0.1, sizeMin:0.4, opMin:0.05, grainDepth:0.6, grainScale:2}), tip:null, grain:paper},
    {id:'cloud', name:'Облака и дым', set:'Стандартные', builtin:true, p:g({spacing:0.22, rot:'random', scatter:0.35, sizeMin:0.45, opMin:0.05, jitterSize:0.35, jitterOp:0.4}), tip:cloud},
  ];
}
function brushInit(){
  if (brushLibReady) return; brushLibReady=true;
  brushLib=builtinBrushes();
  try{ const over=JSON.parse(localStorage.getItem('proyavka.brushOver')||'{}'); for (const b of brushLib) if (over[b.id]) Object.assign(b.p, over[b.id]); }catch(e){}
  idbGet('brushlib').then(list=>{ if(!Array.isArray(list)) return; for (const it of list){ brushLib.push(brushFromStore(it)); } if (!$('#brushPop')?.hidden) brushPopRender(); renderOpts(); }).catch(()=>{});
}
function brushFromStore(it){ const toC=t=>{ if(!t) return null; const c=mk(t.w,t.h), x=ctx2(c), id=x.createImageData(t.w,t.h); for(let i=0;i<t.w*t.h;i++){ id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=255; id.data[i*4+3]=t.a[i]; } x.putImageData(id,0,0); return c; };
  return {id:it.id, name:it.name, set:it.set, p:{...BRUSH_DEF, ...it.p}, tip:toC(it.tip), grain: it.grain ? {w:it.grain.w,h:it.grain.h,a:it.grain.a} : null}; }
function brushToStore(b){ const fromC=c=>{ if(!c) return null; const d=ctx2(c,{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data, a=new Uint8Array(c.width*c.height); for(let i=0;i<a.length;i++) a[i]=d[i*4+3]; return {w:c.width,h:c.height,a}; };
  return {id:b.id, name:b.name, set:b.set, p:b.p, tip:fromC(b.tip), grain:b.grain && b.grain.a ? b.grain : null}; }
async function brushSaveLib(){ try{ await idbPut({brushlib: brushLib.filter(b=>!b.builtin).map(brushToStore)}); }catch(e){ console.warn(e); toast('Не получилось сохранить кисти'); } }
function brushSaveOver(b){ if (!b.builtin){ brushSaveLib(); return; } try{ const o=JSON.parse(localStorage.getItem('proyavka.brushOver')||'{}'); o[b.id]=b.p; localStorage.setItem('proyavka.brushOver',JSON.stringify(o)); }catch(e){} }
const brushKey = () => S.tool==='eraser' ? 'eraserBrush' : 'brushId';
function curBrush(tool){ brushInit(); const id = (tool||S.tool)==='eraser' ? S.eraserBrush : S.brushId; return brushLib.find(b=>b.id===id) || brushLib[0]; }
// grain → a canvas whose alpha is how much paint passes (depth baked in)
function grainCanvas(b){ const g=b.grain; if(!g) return null; const dep=b.p.grainDepth; if (dep<=0.001) return null;
  const key=dep.toFixed(3); if (g.cache && g.cache.key===key) return g.cache.c;
  const c = g.f ? alphaCanvas(g.w,g.h,(x,y)=>1-dep*(1-g.f(x,y))) : alphaCanvas(g.w,g.h,(x,y)=>1-dep*(1-g.a[y*g.w+x]/255));
  g.cache={key,c}; return c; }
function grainPattern(ctx, b){ const gc=grainCanvas(b); if(!gc) return null; const p=ctx.createPattern(gc,'repeat'); return p; }
function tintTip(b, color){ const key=b.id+'|'+color+'|'+b.tip.width; if (brushTint.key===key) return brushTint.c;
  const c=mk(b.tip.width,b.tip.height), x=ctx2(c); x.fillStyle=color; x.fillRect(0,0,c.width,c.height); x.globalCompositeOperation='destination-in'; x.drawImage(b.tip,0,0);
  brushTint={key,c}; return c; }

/* ---------- small strokes for previews ---------- */
function brushPreview(b, W, H, color){
  const c=mk(W,H), x=ctx2(c), d=H*0.62, hard=b.p.hardness??S.hardness;
  let spr; if (b.tip){ spr=mk(b.tip.width,b.tip.height); const sx=ctx2(spr); sx.fillStyle=color; sx.fillRect(0,0,spr.width,spr.height); sx.globalCompositeOperation='destination-in'; sx.drawImage(b.tip,0,0); }
  else { const n=128; spr=mk(n,n); const sx=ctx2(spr), r=n/2, gg=sx.createRadialGradient(r,r,0,r,r,r), h=clamp(hard,0,0.98); gg.addColorStop(0,color); gg.addColorStop(h,color); for(let i=1;i<=6;i++){ const t=i/6; gg.addColorStop(h+(1-h)*t, hexA(color, i===6?0:(Math.cos(t*Math.PI)+1)/2)); } sx.fillStyle=gg; sx.fillRect(0,0,n,n); }
  const R=rngSeed(5), N=160; let last=null, carry=0, travel=0;
  const P=t=>[W*0.06+t*W*0.88, H/2+Math.sin(t*Math.PI*2)*H*0.18], pr=t=>Math.sin(Math.PI*Math.min(1,t*1.05))*0.9+0.1;
  for (let i=0;i<=N;i++){ const t=i/N, [px,py]=P(t), p=pr(t);
    if (last){ const dist=Math.hypot(px-last[0],py-last[1]); let pos=0;
      while(true){ const size=d*(b.p.sizeMin+(1-b.p.sizeMin)*p), sp=Math.max(0.5,size*b.p.spacing), need=sp-carry; if (pos+need>dist){ carry+=dist-pos; break; } pos+=need; carry=0; travel+=need;
        const g=pos/dist, qx=last[0]+(px-last[0])*g, qy=last[1]+(py-last[1])*g, ang=Math.atan2(py-last[1],px-last[0]);
        dabTo(x, spr, b, qx, qy, size, (b.p.opMin+(1-b.p.opMin)*p)*0.9, ang, null, R, travel, d); } }
    last=[px,py]; }
  const pat=grainPattern(x,b); if (pat){ try{ pat.setTransform(new DOMMatrix().scale(b.p.grainScale*0.5)); }catch(e){} x.globalAlpha=1; x.globalCompositeOperation='destination-in'; x.fillStyle=pat; x.fillRect(0,0,W,H); }
  return c; }
// one dab of brush b on ctx (shared by the preview and the real stroke)
function dabTo(x, spr, b, cx, cy, size, a, moveAng, az, R, travel, base){
  const p=b.p; if (p.taper>0){ const tl=p.taper*base*3; if (travel<tl) size*=0.2+0.8*travel/tl; }
  if (p.jitterSize) size*=1-p.jitterSize*R();
  if (p.jitterOp) a*=1-p.jitterOp*R();
  if (p.scatter){ const s=(R()*2-1)*p.scatter*size*1.5, n=moveAng+Math.PI/2; cx+=Math.cos(n)*s; cy+=Math.sin(n)*s; }
  let ang=p.angle*Math.PI/180; if (p.rot==='stroke') ang+=moveAng; else if (p.rot==='random') ang+=R()*Math.PI*2; else if (p.rot==='azimuth' && az!=null) ang+=az;
  const w=spr.width>=spr.height ? size : size*spr.width/spr.height, h=spr.width>=spr.height ? size*spr.height/spr.width : size;
  x.globalAlpha=clamp(a,0,1);
  if (ang){ const c=Math.cos(ang), s=Math.sin(ang); const T=x.getTransform(); x.transform(c,s,-s,c,cx,cy); x.drawImage(spr,-w/2,-h/2,w,h); x.setTransform(T); }
  else x.drawImage(spr,cx-w/2,cy-h/2,w,h);
  return Math.max(w,h)*(ang?0.71:0.5)+1; // radius for the dirty box
}

/* ---------- import ---------- */
function abrParse(buf){
  const dv=new DataView(buf), u8=new Uint8Array(buf); let o=0; const out=[];
  const u16=()=>{ const v=dv.getUint16(o); o+=2; return v; }, u32=()=>{ const v=dv.getUint32(o); o+=4; return v; }, i32=()=>{ const v=dv.getInt32(o); o+=4; return v; }, i16=()=>{ const v=dv.getInt16(o); o+=2; return v; };
  const rle=(w,h,depth)=>{ const bpp=depth>>3, rowB=w*bpp, counts=[]; for(let i=0;i<h;i++) counts.push(u16()); const data=new Uint8Array(rowB*h); let p=0;
    for(let y=0;y<h;y++){ const end=o+counts[y]; while(o<end && p<(y+1)*rowB){ let n=dv.getInt8(o++); if(n>=0){ n++; data.set(u8.subarray(o,o+n),p); p+=n; o+=n; } else if(n>-128){ n=1-n; data.fill(u8[o++],p,p+n); p+=n; } } o=end; p=(y+1)*rowB; } return data; };
  const toTip=(w,h,depth,data)=>{ if(w<=0||h<=0||w>6000||h>6000) return null; const bpp=depth>>3; return {w,h,a:Uint8Array.from({length:w*h},(_,i)=>data[i*bpp])}; };
  const ver=u16();
  if (ver===1||ver===2){ const n=u16();
    for (let i=0;i<n;i++){ const type=u16(), size=u32(), next=o+size;
      if (type===2){ o+=4; const spacing=u16(); let name='';
        if (ver===2){ const len=u32(); for(let k=0;k<len;k++){ const ch=u16(); if(ch) name+=String.fromCharCode(ch); } }
        o+=1; o+=8; const top=i32(), left=i32(), bottom=i32(), right=i32(), depth=u16(), comp=u8[o++]; const w=right-left, h=bottom-top;
        const data = comp ? rle(w,h,depth) : u8.slice(o,o+w*h*(depth>>3));
        const t=toTip(w,h,depth,data); if (t) out.push({name:name||('Кисть '+(out.length+1)), tip:t, spacing:spacing/100||0.25}); }
      o=next; }
    return out; }
  // v6+: 8BIM sections
  const sub=dv.getUint16(2); o=4; const samples=[]; let desc=null;
  while (o+12<=buf.byteLength){ const sig=String.fromCharCode(...u8.subarray(o,o+4)); if (sig!=='8BIM') break; o+=4; const key=String.fromCharCode(...u8.subarray(o,o+4)); o+=4; const len=u32(), end=o+len;
    if (key==='samp'){ while (o<end-4){ const bl=u32(), bend=o+((bl+3)&~3); try{ const idLen=u8[o]; const id=String.fromCharCode(...u8.subarray(o+1,o+1+idLen)); o+=1+idLen;
          // then 10 (subversion 1) or 264 (subversion 2) bytes of metadata, the bounds (4×int32), depth (2) and compression (1)
          let found=false; for (const s of [o+(sub===1?10:264), o+(sub===1?264:10), ...Array.from({length:400},(_,k)=>o+k)]){ if (s+19>bend) continue; const t=dv.getInt32(s), l=dv.getInt32(s+4), b2=dv.getInt32(s+8), r=dv.getInt32(s+12), dp=dv.getUint16(s+16), cm=u8[s+18];
            if (t>=0&&l>=0&&b2>t&&r>l&&b2-t<=6000&&r-l<=6000&&(dp===8||dp===16)&&(cm===0||cm===1)){ o=s+19; const w=r-l, h=b2-t; const data= cm ? rle(w,h,dp) : u8.slice(o,o+w*h*(dp>>3)); const tip=toTip(w,h,dp,data); if(tip) samples.push({id,tip}); found=true; break; } }
        }catch(e){} o=bend; } }
    else if (key==='desc') desc=u8.slice(o,end);
    o=end; }
  // presets from the descriptor: each one starts with the class «brushPreset»; inside it the first name is the preset's,
  // the first spacing and sampledData belong to its tip (later ones are the dual brush / texture)
  const presets=[]; if (desc){ const D=new DataView(desc.buffer, desc.byteOffset, desc.byteLength), n=desc.length; const str=(i,l)=>String.fromCharCode(...desc.subarray(i,i+l));
    const utf=(i)=>{ const len=D.getUint32(i); let t=''; for(let k=0;k<len;k++){ const ch=D.getUint16(i+4+k*2); if(ch) t+=String.fromCharCode(ch); } return [t, 4+len*2]; };
    const starts=[]; for (let i=0;i<n-11;i++) if (desc[i]===98 && str(i,11)==='brushPreset') starts.push(i);
    const scan=(from,to,pr)=>{ for (let i=from;i<to-12;i++){
        if (pr.name==null && str(i,8)==='Nm  TEXT'){ const [t,l]=utf(i+8); pr.name=t; i+=8+l-1; continue; }
        if (pr.spacing==null && str(i,8)==='SpcnUntF'){ pr.spacing=D.getFloat64(i+12)/100; i+=19; continue; }
        if (pr.angle==null && str(i,8)==='AnglUntF'){ pr.angle=D.getFloat64(i+12); i+=19; continue; }
        if (pr.sid==null && desc[i]===115 && str(i,15)==='sampledDataTEXT'){ const [t,l]=utf(i+15); pr.sid=t; i+=15+l-1; continue; } } };
    if (starts.length){ starts.forEach((st,k)=>{ const pr={}; scan(st, k+1<starts.length?starts[k+1]:n, pr); presets.push(pr); }); }
    else { let cur=null; // no preset classes: walk names in order, skipping the name of the tip object inside a preset
      for (let i=0;i<n-12;i++){
        if (str(i,8)==='Nm  TEXT'){ const [t,l]=utf(i+8); if (cur && cur.inBrush && !cur.sid && !cur.computed && !cur.inner) cur.inner=true; else { cur={name:t}; presets.push(cur); } i+=8+l-1; continue; }
        if (!cur) continue;
        if (str(i,8)==='BrshObjc'){ cur.inBrush=true; continue; }
        if (str(i,8)==='HrdnUntF'){ cur.computed=true; continue; }
        if (cur.spacing==null && str(i,8)==='SpcnUntF'){ cur.spacing=D.getFloat64(i+12)/100; i+=19; continue; }
        if (cur.sid==null && desc[i]===115 && str(i,15)==='sampledDataTEXT'){ const [t,l]=utf(i+15); cur.sid=t; i+=15+l-1; continue; } } } }
  const used=new Set();
  for (const pr of presets){ if (!pr.sid) continue; const sm=samples.find(s=>s.id===pr.sid); if(!sm) continue; used.add(sm); out.push({name:pr.name||('Кисть '+(out.length+1)), tip:sm.tip, spacing:pr.spacing||0.25, angle:pr.angle||0}); }
  if (!out.length) for (const sm of samples) out.push({name:'Кисть '+(out.length+1), tip:sm.tip, spacing:0.25}); // tips without presets (the rest are dual-brush tips of presets)
  return out;
}
function bplistParse(u8){ // binary plist → JS (UIDs as {uid:n})
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength), L=u8.length; if (String.fromCharCode(...u8.subarray(0,6))!=='bplist') throw new Error('не plist');
  const offSize=u8[L-26], refSize=u8[L-25], num=Number(dv.getBigUint64(L-24)), top=Number(dv.getBigUint64(L-16)), tbl=Number(dv.getBigUint64(L-8));
  const rdN=(p,n)=>{ let v=0; for(let i=0;i<n;i++) v=v*256+u8[p+i]; return v; };
  const offs=[]; for(let i=0;i<num;i++) offs.push(rdN(tbl+i*offSize,offSize));
  const cache=new Map();
  const obj=i=>{ if (cache.has(i)) return cache.get(i); let p=offs[i]; const m=u8[p], t=m>>4, inf=m&15; p++;
    const len=()=>{ if (inf!==15) return inf; const im=u8[p]&15; p++; const n=1<<im, v=rdN(p,n); p+=n; return v; };
    let r;
    if (t===0) r = inf===8?false:inf===9?true:null;
    else if (t===1){ const n=1<<inf; r = n===8 ? Number(dv.getBigInt64(p)) : rdN(p,n); }
    else if (t===2) r = inf===2 ? dv.getFloat32(p) : dv.getFloat64(p);
    else if (t===3) r = dv.getFloat64(p);
    else if (t===4){ const n=len(); r=u8.slice(p,p+n); }
    else if (t===5){ const n=len(); r=String.fromCharCode(...u8.subarray(p,p+n)); }
    else if (t===6){ const n=len(); let s=''; for(let k=0;k<n;k++) s+=String.fromCharCode(dv.getUint16(p+k*2)); r=s; }
    else if (t===8){ r={uid:rdN(p,inf+1)}; }
    else if (t===10){ const n=len(); r=[]; cache.set(i,r); for(let k=0;k<n;k++) r.push(obj(rdN(p+k*refSize,refSize))); }
    else if (t===13){ const n=len(); r={}; cache.set(i,r); for(let k=0;k<n;k++){ const kk=obj(rdN(p+k*refSize,refSize)); r[kk]=obj(rdN(p+(n+k)*refSize,refSize)); } }
    else r=null;
    cache.set(i,r); return r; };
  return obj(top);
}
function keyedRoot(pl){ const objs=pl.$objects||[], rootRef=pl.$top && (pl.$top.root||pl.$top.$0); const res=v=>v && typeof v==='object' && 'uid' in v ? objs[v.uid] : v;
  const root=res(rootRef)||{}; const out={}; for (const [k,v] of Object.entries(root)){ const r=res(v); out[k]= r && typeof r==='object' && 'NS.string' in r ? r['NS.string'] : r; } return out; }
async function imgAlpha(bytes, invert){ const bm=await createImageBitmap(new Blob([bytes])); let w=bm.width, h=bm.height; const k=Math.min(1,512/Math.max(w,h)); w=Math.max(1,Math.round(w*k)); h=Math.max(1,Math.round(h*k));
  const c=mk(w,h), x=ctx2(c,{willReadFrequently:true}); x.drawImage(bm,0,0,w,h); bm.close&&bm.close(); const d=x.getImageData(0,0,w,h).data, a=new Uint8Array(w*h);
  let opaque=true; for(let i=0;i<w*h;i++) if(d[i*4+3]<250){ opaque=false; break; }
  for(let i=0;i<w*h;i++){ const l=(d[i*4]*0.299+d[i*4+1]*0.587+d[i*4+2]*0.114); let v = opaque ? l : d[i*4+3]*(l/255); if (invert) v=255-v; a[i]=v; } return {w,h,a}; }
async function procreateParse(u8, fileName){
  const files=fflate.unzipSync(u8), out=[]; const dirs=new Map();
  for (const [path,data] of Object.entries(files)){ const m=path.match(/^(.*?)([^/]+)$/); const dir=m[1], base=m[2]; if(!dirs.has(dir)) dirs.set(dir,{}); dirs.get(dir)[base]=data; }
  for (const [dir,f] of dirs){ if (!f['Brush.archive'] || /(^|\/)Reset\/$/.test(dir)) continue; // Reset/ keeps the factory copy of the same brush
    let r={}; try{ r=keyedRoot(bplistParse(f['Brush.archive'])); }catch(e){ console.warn('brush archive',e); }
    const num=(k,d)=>typeof r[k]==='number'&&isFinite(r[k]) ? r[k] : d;
    const shapeF=f['Shape.png']||Object.entries(f).find(([k])=>/^shape/i.test(k)&&/\.png$/i.test(k))?.[1];
    const grainF=f['Grain.png']||Object.entries(f).find(([k])=>/^grain/i.test(k)&&/\.png$/i.test(k))?.[1];
    let tip=null, grain=null, hardness; try{ if (shapeF) tip=await imgAlpha(shapeF, !!r.shapeInverted); }catch(e){} try{ if (grainF) grain=await imgAlpha(grainF, !!r.textureInverted); }catch(e){}
    if (!tip){ const bs=String(r.bundledShapePath||''); hardness = /Soft/i.test(bs) ? 0 : /Medium/i.test(bs) ? 0.6 : /Hard/i.test(bs) ? 0.95 : 0.8; } // Procreate's own built-in shapes are not inside the file: the nearest round one
    const name=(typeof r.name==='string'&&r.name) || dir.replace(/\/$/,'').split('/').pop() || fileName.replace(/\.\w+$/,'');
    const rot = r.shapeAzimuth===true ? 'azimuth' : num('shapeRotation',0)>=0.5 ? 'stroke' : (r.shapeRandomise===true || num('shapeScatter',0)>0 ? 'random' : 'fixed');
    const taper = Math.max(num('pencilTaperStartLength',0), num('taperStartLength',0));
    out.push({ name, tip, grain, hardness, spacing: clamp(num('plotSpacing',0.1),0.02,2), scatter: clamp(num('plotJitter',0),0,2), rot, angle: num('shapeAngle',0)*360,
      sizeMin: clamp(1-num('dynamicsPressureSize',0.8),0,1), opMin: clamp(1-num('dynamicsPressureOpacity',0.5),0,1),
      grainDepth: grain ? clamp(num('grainDepth',num('textureDepth',0.8)),0,1) : 0, grainScale: clamp(0.25+num('textureScale',1)*0.12,0.2,3),
      jitterSize: clamp(num('dynamicsJitterSize',0),0,1), jitterOp: clamp(num('dynamicsJitterOpacity',0),0,1), taper: clamp(taper,0,1) }); }
  return out;
}
async function brushImportFiles(files){
  brushInit(); let added=0, failed=[];
  busy(true,'Загружаю кисти…'); await nextFrame();
  for (const file of files){ const ext=(file.name.split('.').pop()||'').toLowerCase(), set=file.name.replace(/\.[^.]+$/,'');
    try{ const buf=await file.arrayBuffer(); let list=[];
      if (ext==='abr') list=abrParse(buf).map(b=>({ ...b, set }));
      else if (ext==='brush'||ext==='brushset'||ext==='zip') list=(await procreateParse(new Uint8Array(buf), file.name)).map(b=>({ ...b, set: ext==='brush' ? 'Procreate' : set }));
      else { failed.push(file.name); continue; }
      if (!list.length){ failed.push(file.name); continue; }
      for (const it of list){ let tip=it.tip; if (tip && Math.max(tip.w,tip.h)>512){ const k=512/Math.max(tip.w,tip.h), c=brushFromStore({id:'t',name:'',set:'',p:{},tip}).tip, w=Math.max(1,Math.round(tip.w*k)), h=Math.max(1,Math.round(tip.h*k)); const s=mk(w,h); const sx=ctx2(s); sx.imageSmoothingQuality='high'; sx.drawImage(c,0,0,w,h); tip=brushToStore({tip:s}).tip; }
        const st={ id:'u'+Date.now().toString(36)+Math.random().toString(36).slice(2,7), name:it.name, set:it.set,
          p:{ ...BRUSH_DEF, ...(it.hardness!=null && !it.tip ? {hardness:it.hardness} : {}), taper:it.taper||0, spacing:clamp(it.spacing??0.25,0.01,3), scatter:it.scatter||0, rot:it.rot||'fixed', angle:it.angle||0, sizeMin:it.sizeMin??0.3, opMin:it.opMin??0.25, grainDepth:it.grainDepth||0, grainScale:it.grainScale||1, jitterSize:it.jitterSize||0, jitterOp:it.jitterOp||0 },
          tip, grain: it.grain||null };
        brushLib.push(brushFromStore(st)); added++; }
    }catch(e){ console.warn('brush import', file.name, e); failed.push(file.name); }
    await nextFrame(); }
  await brushSaveLib(); busy(false);
  toast((added?'Добавлено кистей: '+added:'Кисти не нашлись')+(failed.length?' · не прочитала: '+failed.join(', '):''), 3200);
  if ($('#brushPop') && !$('#brushPop').hidden) brushPopRender(); renderOpts();
}

/* ---------- library popover ---------- */
function brushButton(){ const b=curBrush(), btn=document.createElement('button'); btn.className='brushBtn'; btn.id='brushBtn'; btn.title='Библиотека кистей';
  const pv=brushPreview(b, 84, 26, cssVar('--fg')||'#e9e9ea'); pv.className='bpv'; const nm=document.createElement('span'); nm.textContent=b.name;
  btn.append(pv,nm); btn.onclick=e=>{ e.stopPropagation(); const p=$('#brushPop'); if (p && !p.hidden){ p.hidden=true; return; } brushPopOpen(btn); }; return btn; }
function brushPopOpen(anchor){
  let p=$('#brushPop'); if (!p){ p=document.createElement('div'); p.id='brushPop'; p.className='pop'; p.hidden=true; $('#app').appendChild(p);
    document.addEventListener('pointerdown', e=>{ const q=$('#brushPop'); if (q && !q.hidden && !q.contains(e.target) && !e.target.closest('#brushBtn')) q.hidden=true; }, true); }
  p.hidden=false; brushPopRender();
  const r=anchor.getBoundingClientRect(), ar=$('#app').getBoundingClientRect(); p.style.left=Math.max(8, Math.min(r.left-ar.left, ar.width-p.offsetWidth-8))+'px'; p.style.top=(r.bottom-ar.top+8)+'px';
}
let brushSetOpen=false;
function brushPopRender(){
  const p=$('#brushPop'); if(!p) return; const keep=p.querySelector('.blist')?.scrollTop||0; p.textContent=''; const cur=curBrush(), fg=cssVar('--fg')||'#e9e9ea';
  const head=document.createElement('div'); head.className='bhead'; head.innerHTML='<b></b>'; head.firstChild.textContent = S.tool==='eraser' ? 'Кисть ластика' : 'Кисти'; p.append(head);
  const list=document.createElement('div'); list.className='blist';
  const sets=[]; for (const b of brushLib) if (!sets.includes(b.set)) sets.push(b.set);
  for (const s of sets){ const h=document.createElement('div'); h.className='bset'; h.textContent=s; list.append(h);
    for (const b of brushLib.filter(x=>x.set===s)){ const row=document.createElement('div'); row.className='brow'+(b===cur?' on':'');
      const pv=brushPreview(b, 150, 34, fg); const nm=document.createElement('span'); nm.textContent=b.name; row.append(pv,nm);
      if (!b.builtin){ const del=document.createElement('button'); del.className='bdel'; del.textContent='✕'; del.title='Удалить кисть'; del.onclick=ev=>{ ev.stopPropagation(); if(!confirm('Удалить кисть «'+b.name+'»?')) return; brushLib.splice(brushLib.indexOf(b),1); if (S.brushId===b.id) S.brushId='round'; if (S.eraserBrush===b.id) S.eraserBrush='round'; brushSaveLib(); savePrefs(); brushPopRender(); renderOpts(); }; row.append(del); }
      row.onclick=()=>{ S[brushKey()]=b.id; savePrefs(); spriteKey=''; brushPopRender(); renderOpts(); };
      list.append(row); } }
  p.append(list); list.scrollTop=keep;
  // settings of the current brush
  const st=document.createElement('button'); st.className='bset btog'; st.textContent=(brushSetOpen?'▾ ':'▸ ')+'Настройки «'+cur.name+'»'; st.onclick=()=>{ brushSetOpen=!brushSetOpen; brushPopRender(); }; p.append(st);
  const foot=document.createElement('div'); foot.className='bfoot';
  const imp=document.createElement('button'); imp.className='pri'; imp.textContent='＋ Импорт: .abr, .brush, .brushset';
  imp.onclick=()=>{ const i=document.createElement('input'); i.type='file'; i.multiple=true; i.onchange=()=>{ if(i.files.length) brushImportFiles([...i.files]); }; i.click(); };
  foot.append(imp);
  if (!brushSetOpen){ p.append(foot); return; }
  const row=(label,key,min,max,fmt)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label; const v=r.lastChild, show=()=>v.textContent=fmt(cur.p[key]); show();
    hslider(r.children[1],{min,max,get:()=>cur.p[key],set:x=>{ cur.p[key]=x; show(); },end:()=>{ brushSaveOver(cur); const pv=p.querySelector('.brow.on canvas'); if(pv){ const n=brushPreview(cur,150,34,fg); pv.replaceWith(n); } renderOpts(); }}); p.append(r); };
  const pc=x=>Math.round(x*100)+'%';
  row('Интервал','spacing',0.01,1,pc); row('Разброс','scatter',0,1,pc); row('Мин. размер','sizeMin',0,1,pc); row('Мин. поток','opMin',0,1,pc);
  if (cur.grain) row('Текстура','grainDepth',0,1,pc), row('Масштаб текст.','grainScale',0.1,4,x=>x.toFixed(1)+'×');
  const sg=document.createElement('div'); sg.className='er'; sg.innerHTML='<label>Поворот</label><div class="seg"></div><span></span>';
  for (const [k,l] of [['fixed','Нет'],['stroke','По штриху'],['random','Случайно'],['azimuth','Наклон пера']]){ const b=document.createElement('button'); b.textContent=l; b.className=cur.p.rot===k?'on':''; b.onclick=()=>{ cur.p.rot=k; brushSaveOver(cur); brushPopRender(); }; sg.children[1].append(b); }
  p.append(sg, foot);
}

function strokeBegin(p){
  if (filt||mblur){ toast('Сначала примени или отмени '+(mblur?'размытие маски':'фильтр')); return false; }
  { const A=AL(); if (A && A.kind==='adj' && (S.tool==='brush'||S.tool==='eraser')){
      if (!A.mask){ const m=newMask(A); A.mask=m; A.dirty=true; pushHist({undo(){A.mask=null;}, redo(){A.mask=m;}}); }
      if (!doc.editMask){ doc.editMask=true; layersChanged(); } } }
  if (harm){ toast('Сначала примени или отмени гармонизацию'); return false; }
  if (!pixelOnly(true)) return false;
  const L=AL();
  if (!shown(L)){ toast(L.visible?'Группа со слоем скрыта, включи её видимость':'Слой скрыт, включи видимость'); return false; }
  const cloning = S.tool==='clone'||S.tool==='heal', masking = S.tool==='spot'||S.tool==='remove';
  if (masking && doc.editMask){ toast('Удаление работает по картинке, а не по маске — тапни миниатюру слоя'); return false; }
  let fxing = FX_TOOLS.includes(S.tool);
  const dbPaint = (S.tool==='dodge'||S.tool==='burn') && isDB(L) && !doc.editMask; // grey D&B layer: paint lighter/darker grey instead
  if (dbPaint) fxing=false;
  if (fxing && doc.editMask){ toast('Тон и резкость работают по картинке, а не по маске — тапни миниатюру слоя'); return false; }
  if (masking && inpaintBusy){ toast('Ещё считаю прошлый мазок…',1200); return false; }
  if (cloning && doc.editMask){ toast('Штамп и восстанавливающая кисть работают по картинке, а не по маске'); return false; }
  if (cloning && !cloneSrc){ toast('Сначала задай источник: тап пальцем по чистому месту (на клавиатуре — Alt + клик)',3200); return false; }
  const target = doc.editMask && L.mask ? 'mask' : 'content';
  const erase = S.tool==='eraser';
  let op;
  if (target==='content') op = erase ? 'destination-out' : 'source-over';
  else op = erase ? 'source-over' : 'destination-out'; // mask: brush hides, eraser reveals
  if (!strokeBuf || strokeBuf.width!==doc.w || strokeBuf.height!==doc.h || !!strokeBuf._f16!==doc16()){ strokeBuf=mk(doc.w,doc.h); if(!ctx2(strokeBuf)){ toast('Не хватает памяти для кисти'); strokeBuf=null; return false; } }
  const sb=ctx2(strokeBuf); sb.setTransform(1,0,0,1,0,0); sb.clearRect(0,0,doc.w,doc.h);
  const usesLib = S.tool==='brush'||S.tool==='eraser', B = usesLib ? curBrush() : null, col = target==='mask'||cloning ? '#ffffff' : S.color;
  stroke = { layer:L, target, op, opacity:S.opacity, sprite: B && B.tip ? tintTip(B, col) : getSprite(col, B ? B.p.hardness : undefined),
    last:null, carry:0, bbox:null, sm:null, cursor:null, size:curSize(), brush:B, spacing: B ? B.p.spacing : 0.09, R:rngSeed((Math.random()*1e9)|0), travel:0, pts:null, m:null, az:null, pr:null,
    grain: B ? grainCanvas(B) : null, grainScale: B ? B.p.grainScale : 1 };
  if (target==='mask'){ // like Photoshop: on a mask the brush paints its grey — black hides, white shows; the eraser shows
    const c=hexRGB(S.color), g = erase ? 1 : (0.299*c[0]+0.587*c[1]+0.114*c[2])/255; stroke.lerp=true; stroke.lerpK=g; }
  if (dbPaint){ stroke.sprite=getSprite(S.tool==='dodge'?'#ffffff':'#000000'); stroke.opacity=S.dbExp; stroke.db=true; }
  if (fxing){ stroke.opacity=1; stroke.lerp=true;
    try{ stroke.clone={ src:mk(doc.w,doc.h), ox:0, oy:0, heal:false, fx:S.tool, tiles:new Set(), layer:L, all:S.fxAll }; }catch(e){ stroke=null; toast('Не хватает памяти'); return false; }
    if (S.tool==='smudge'){ const cs=Math.max(2,Math.min(512,Math.ceil(stroke.size))); stroke.clone.cs=cs; stroke.clone.sx=ctx2(stroke.clone.src,{willReadFrequently:true}); stroke.clone.carry=new Float32Array(cs*cs*4).fill(-1); } }
  if (masking){ stroke.inpaint=S.tool; stroke.sprite=getSprite('#ff3b30'); stroke.opacity=0.5; }
  if (cloning){ const [x0,y0]=toDoc(...p);
    if (!S.cloneAligned || !cloneOff) cloneOff=[cloneSrc.x-x0, cloneSrc.y-y0];
    try{ stroke.clone={ src:retouchSource(), ox:Math.round(cloneOff[0]), oy:Math.round(cloneOff[1]), heal:S.tool==='heal' }; }catch(e){ stroke=null; toast('Не хватает памяти'); return false; } }
  return true;
}
function strokeMove(px,py,pressure,ev){
  if (!stroke) return;
  stroke.cursor=[px,py];
  let [x,y]=toDoc(px,py); stroke.raw=[x,y];
  stroke.az=penAzimuth(ev, stroke.az);
  const p=clamp(pressure,0,1); stroke.pr = stroke.pr==null ? p : stroke.pr+(p-stroke.pr)*0.55;   // Pencil pressure is a little jumpy: smooth it
  if (stroke.sm){ const k=S.smooth*0.85; x=stroke.sm[0]+(x-stroke.sm[0])*(1-k); y=stroke.sm[1]+(y-stroke.sm[1])*(1-k); }
  stroke.sm=[x,y];
  strokeFeed(x,y,stroke.pr);
  stroke.lastT=performance.now(); strokeIdleArm();
  requestStrokeRender();
}
/* №256: the pen stands still (or creeps by a hair) — the line catches up with its tip without waiting for the next event.
   The smoothing and the curve through midpoints always kept the end of the line a little behind the pen; a pen that sends
   a steady stream (the old Wacom) hid that, a pen that sends events only when it moves (XP-Pen X3) left the tail hanging
   until the next move. Like Photoshop's «catch up» in Smoothing. */
function strokeIdleArm(){ const st=stroke; if (st && !st.idleT) st.idleT=setTimeout(()=>strokeIdle(st), 16); }
function strokeIdle(st){
  st.idleT=0; if (stroke!==st || !st.raw || !st.sm) return;
  if (performance.now()-(st.lastT||0) < 14){ strokeIdleArm(); return; } // events are still coming: nothing to catch up
  const k=S.smooth*0.85;
  if (k>0 && Math.hypot(st.raw[0]-st.sm[0], st.raw[1]-st.sm[1])>=0.25){
    for (let i=0;i<2;i++){ const x=st.sm[0]+(st.raw[0]-st.sm[0])*(1-k), y=st.sm[1]+(st.raw[1]-st.sm[1])*(1-k); st.sm=[x,y]; strokeFeed(x,y,st.pr); }
    requestStrokeRender(); strokeIdleArm(); return; }
  const P=st.pts; if (P && P.length>1 && st.m){ const last=P[P.length-1]; // close the curve up to the pen tip; the next move starts from here
    if (Math.hypot(last.x-st.m.x, last.y-st.m.y)>=0.25){ strokeDabs(st.m,last); st.pts=[last]; st.m=null; requestStrokeRender(); } }
}
// smoothed points → a curve through their midpoints (no corners on fast strokes) → dabs
function strokeFeed(x,y,p){
  const st=stroke, q={x,y,p}; let P=st.pts;
  if (!P){ st.pts=[q]; strokeDabs(q,q,true); return; }
  const a=P[P.length-1]; if (Math.hypot(x-a.x,y-a.y)<0.25){ a.p=p; return; }
  P.push(q); if (P.length>3) P.shift();
  if (P.length===2){ const m=pmid(P[0],P[1]); strokeDabs(P[0],m); st.m=m; }
  else { const m=pmid(P[1],P[2]), a0=st.m, c=P[1], len=Math.hypot(c.x-a0.x,c.y-a0.y)+Math.hypot(m.x-c.x,m.y-c.y), n=Math.max(1,Math.ceil(len/2.5));
    let prev=a0; for (let i=1;i<=n;i++){ const t=i/n, u=1-t, pt={x:u*u*a0.x+2*u*t*c.x+t*t*m.x, y:u*u*a0.y+2*u*t*c.y+t*t*m.y, p:u*u*a0.p+2*u*t*c.p+t*t*m.p}; strokeDabs(prev,pt); prev=pt; }
    st.m=m; }
}
const pmid=(a,b)=>({x:(a.x+b.x)/2, y:(a.y+b.y)/2, p:(a.p+b.p)/2});
function strokeFinish(){ // the pen is lifted: let the smoothing catch up with it and close the curve
  const st=stroke; if (!st || !st.pts || !st.raw) return;
  if (S.smooth>0 && st.sm){ const k=S.smooth*0.85; for (let i=0;i<60;i++){ const x=st.sm[0]+(st.raw[0]-st.sm[0])*(1-k), y=st.sm[1]+(st.raw[1]-st.sm[1])*(1-k); st.sm=[x,y]; strokeFeed(x,y,st.pr); if (Math.hypot(st.raw[0]-x,st.raw[1]-y)<0.4) break; } }
  const P=st.pts, last=P[P.length-1]; if (st.m && P.length>1) strokeDabs(st.m,last);
}
function strokeDabs(a,b,first){
  const st=stroke, sb=ctx2(strokeBuf), B=st.brush;
  const fxStroke = !!(st.clone && st.clone.fx) || !!st.db; // tone tools: the pencil alone doses the effect
  const baseA = st.inpaint ? 1 : (st.clone ? (st.clone.fx==='smudge' ? 1 : st.clone.fx ? FX_FLOW : S.cloneFlow) : st.db ? FX_FLOW : S.flow);
  const sMin = B ? B.p.sizeMin : 0.12, oMin = B ? B.p.opMin : 0.15;
  const sizeAt = p => Math.max(1, st.size*(S.pSize ? sMin+(1-sMin)*p : 1));
  const alphaAt = p => st.inpaint ? 1 : baseA*((S.pOpac || fxStroke) ? clamp(oMin+(1-oMin)*p,0,1) : 1);
  const fancy = B && (B.tip || B.p.rot!=='fixed' || B.p.scatter || B.p.jitterSize || B.p.jitterOp || B.p.taper);
  const ang = Math.atan2(b.y-a.y, b.x-a.x); if (!first) st.ang=ang;
  const dab=(dx,dy,dd,al)=>{ let r=dd/2;
    if (st.clone && st.clone.fx){ fxEnsure(st.clone, dx-r-2, dy-r-2, dx+r+2, dy+r+2); if (st.clone.fx==='smudge'){ smudgeDab(st.clone, dx, dy, dd, al); al=1; } }
    if (fancy){ const sc=B.p.scatter?dd*B.p.scatter*1.5:0; r=dabTo(sb, st.sprite, B, dx, dy, dd, al, st.ang??0, st.az, st.R, st.travel, st.size)+sc; }
    else { sb.globalAlpha=al; sb.drawImage(st.sprite,dx-r,dy-r,dd,dd); }
    const bx=st.bbox; if(!bx) st.bbox={x0:dx-r,y0:dy-r,x1:dx+r,y1:dy+r}; else { bx.x0=Math.min(bx.x0,dx-r); bx.y0=Math.min(bx.y0,dy-r); bx.x1=Math.max(bx.x1,dx+r); bx.y1=Math.max(bx.y1,dy+r); }
    addLiveDirty(dx-r,dy-r,dx+r,dy+r); };
  if (first){ const d=sizeAt(b.p); dab(b.x,b.y,d,alphaAt(b.p)); st.last={x:b.x,y:b.y}; return; }
  const dist=Math.hypot(b.x-a.x,b.y-a.y); if (dist<=0) return;
  let pos=0, carry=st.carry||0;
  while (true){
    const f=pos/dist, d=sizeAt(a.p+(b.p-a.p)*f), spacing=Math.max(0.6, d*st.spacing), need=spacing-carry;
    if (pos+need>dist){ carry+=dist-pos; break; }
    pos+=need; carry=0; st.travel+=need; const g=pos/dist, pp=a.p+(b.p-a.p)*g;
    dab(a.x+(b.x-a.x)*g, a.y+(b.y-a.y)*g, sizeAt(pp), alphaAt(pp));
  }
  st.carry=carry; st.last={x:b.x,y:b.y};
}
function strokeEnd(cancel){
  if (!stroke) return;
  if (!cancel) strokeFinish();
  const st=stroke; stroke=null; strokeCacheDrop();
  if (cancel || !st.bbox){ requestRender(); return; }
  const r=clipRect(st.bbox.x0-2, st.bbox.y0-2, st.bbox.x1-st.bbox.x0+4, st.bbox.y1-st.bbox.y0+4);
  if (r.w<1||r.h<1){ requestRender(); return; }
  if (st.inpaint){ inpaintFromStroke(st, r); return; }
  const tgt = st.target==='mask' ? st.layer.mask.canvas : st.layer.canvas;
  const before = grabH(tgt,r);
  const reg=mk(r.w,r.h), rx=ctx2(reg); rx.drawImage(strokeBuf, r.x,r.y,r.w,r.h, 0,0,r.w,r.h);
  if (st.grain){ const pat=rx.createPattern(st.grain,'repeat'); try{ pat.setTransform(new DOMMatrix().translate(-r.x,-r.y).scale(st.grainScale)); }catch(e){} rx.globalCompositeOperation='destination-in'; rx.fillStyle=pat; rx.fillRect(0,0,r.w,r.h); rx.globalCompositeOperation='source-over'; }
  if (sel){ rx.globalCompositeOperation='destination-in'; rx.drawImage(sel.mask, r.x,r.y,r.w,r.h, 0,0,r.w,r.h); }
  if (st.clone) setTimeout(()=>{ if(!stroke) retouchCache=null; }, 0);
  if (st.clone && !st.clone.fx && S.cloneAligned && st.last) cloneSrc={x:clamp(st.last.x+st.clone.ox,0,doc.w-1), y:clamp(st.last.y+st.clone.oy,0,doc.h-1)};
  if (st.clone){ const c=st.clone;
    if (c.heal){ try{ healRegion(rx, r, c); }catch(e){ console.error(e); toast('Смешивание не удалось, оставила как штамп'); c.heal=false; } }
    if (!c.heal){ if (st.lerp){ const tx0=ctx2(tgt); tx0.save(); tx0.globalAlpha=st.opacity; tx0.globalCompositeOperation='destination-out'; tx0.drawImage(reg,r.x,r.y); tx0.restore(); }
      rx.globalCompositeOperation='source-in'; rx.drawImage(c.src, -(r.x+c.ox), -(r.y+c.oy)); rx.globalCompositeOperation='source-over'; } }
  if (st.lerp && !st.clone){ const tx0=ctx2(tgt); tx0.save(); tx0.globalAlpha=st.opacity; tx0.globalCompositeOperation='destination-out'; tx0.drawImage(reg,r.x,r.y); tx0.restore(); }
  // №246 a see-through stroke («Непрозрачность» under ~40 %) is laid in float with dither — no rings on the soft edge
  if (!st.lerp && st.target==='content' && st.opacity<0.4 && !tgt._f16 && (st.op==='source-over'||st.op==='destination-out')) ditherOver(tgt, reg, r, st.opacity, st.op==='destination-out', ditherSalt());
  else { const tx=ctx2(tgt); tx.save(); tx.globalAlpha=st.opacity*(st.lerpK??1); tx.globalCompositeOperation=st.lerp?'lighter':st.op; tx.drawImage(reg,r.x,r.y); tx.restore(); }
  pushHist(pxEntry(tgt, r.x,r.y,r.w,r.h, before));
  st.layer.dirty=true; thumbSoon(st.layer); requestRender();
}

/* ============ eyedropper ============ */
function samplePixel(x,y){
  x=Math.floor(x); y=Math.floor(y); if(x<0||y<0||x>=doc.w||y>=doc.h) return null;
  const c=mk(1,1), cx=ctx2(c,{willReadFrequently:true}), t=mk(1,1), tx=ctx2(t);
  composeTree(cx, (cx,L)=>{
    tx.clearRect(0,0,1,1); tx.globalCompositeOperation='source-over'; tx.drawImage(L.canvas,x,y,1,1,0,0,1,1);
    if (L.mask&&L.mask.enabled){ tx.globalCompositeOperation='destination-in'; tx.drawImage(L.mask.canvas,x,y,1,1,0,0,1,1); }
    cx.globalAlpha=L.opacity; blendDraw(cx, L.blend, t,0,0); }, {map:(c,cv)=>c.drawImage(cv,x,y,1,1,0,0,1,1)});
  const d=cx.getImageData(0,0,1,1).data; if(d[3]===0) return null;
  return '#'+[d[0],d[1],d[2]].map(v=>v.toString(16).padStart(2,'0')).join('');
}
function pickAt(px,py){ const [x,y]=toDoc(px,py); const c=samplePixel(x,y); if(c){ setColor(c,false); } }
/* Procreate-style eyedropper: a ring around the touch point, top half — the colour under it, bottom half — the current one; applied on release */
let eye=null, pickerBack=null;
function eyeStart(p, finger){ eye={p, finger, old:S.color, cur:S.color}; eyeMove(p); }
function eyeMove(p){ if(!eye) return; eye.p=p; const [x,y]=toDoc(...p); const c=samplePixel(x,y); if(c) eye.cur=c; renderOverlay(); }
function eyeEnd(cancel){ if(!eye) return; const e=eye; eye=null; if(!cancel && e.cur!==e.old){ setColor(e.cur,false); pushRecent(S.color); } renderOverlay(); return e; }
function drawEye(){
  const e=eye, [a,b]=e.p, R=62, r=36; // centred on the point; the finger sits inside the hole
  ox.save();
  ox.beginPath(); ox.arc(a,b,R,Math.PI,0); ox.arc(a,b,r,0,Math.PI,true); ox.closePath(); ox.fillStyle=e.cur; ox.fill();
  ox.beginPath(); ox.arc(a,b,R,0,Math.PI); ox.arc(a,b,r,Math.PI,0,true); ox.closePath(); ox.fillStyle=e.old; ox.fill();
  ox.lineWidth=1.5; ox.strokeStyle='rgba(0,0,0,.55)'; ox.beginPath(); ox.arc(a,b,R+1,0,7); ox.stroke(); ox.beginPath(); ox.arc(a,b,r-1,0,7); ox.stroke();
  ox.strokeStyle='rgba(255,255,255,.85)'; ox.lineWidth=1; ox.beginPath(); ox.arc(a,b,R+2.5,0,7); ox.stroke();
  ox.beginPath(); ox.moveTo(a-R,b); ox.lineTo(a-r,b); ox.moveTo(a+r,b); ox.lineTo(a+R,b); ox.strokeStyle='rgba(0,0,0,.35)'; ox.stroke();
  // exact sample point
  ox.beginPath(); ox.arc(a,b,3,0,7); ox.fillStyle='#fff'; ox.fill(); ox.strokeStyle='#000'; ox.lineWidth=1; ox.stroke();
  ox.restore();
}

/* ============ selection ============ */
const normRect = r => { const x0=r.rx0??r.x0, y0=r.ry0??r.y0; let ax=Math.min(x0,r.x1), bx=Math.max(x0,r.x1), ay=Math.min(y0,r.y1), by=Math.max(y0,r.y1);
  if (doc){ const sn=8/Math.max(view.s,1e-6), W=doc.w, H=doc.h, s1=v=>Math.abs(v)<sn?0:v, s2=(v,m)=>Math.abs(v-m)<sn?m:v; // №99: sticks to the canvas edges and never leaves it, like Photoshop
    ax=Math.max(0,Math.min(W,s1(ax))); bx=Math.max(0,Math.min(W,s2(bx,W))); ay=Math.max(0,Math.min(H,s1(ay))); by=Math.max(0,Math.min(H,s2(by,H))); }
  return { x:ax, y:ay, w:bx-ax, h:by-ay }; }; // rx0/ry0 — the far corner when drawn from the centre
function applySelPoly(pts){
  if (pts.length<3) { if(S.selMode==='new') deselect(); return; }
  if (!sel && S.selMode==='sub') return;
  const before = snapshotSel();
  if (!sel || S.selMode==='new'){ sel={ mask:mk(doc.w,doc.h), polys:[], inverted:false }; }
  const x=ctx2(sel.mask);
  x.globalCompositeOperation = S.selMode==='sub' ? 'destination-out' : 'source-over';
  x.fillStyle='#fff'; x.beginPath(); pts.forEach((p,i)=>i?x.lineTo(p[0],p[1]):x.moveTo(p[0],p[1])); x.closePath(); x.fill();
  x.globalCompositeOperation='source-over';
  sel.polys.push(pts);
  pushSelHist(before); updateSelBar(); requestRender();
}
/* Selection history keeps the mask packed: only its alpha, deflated (a lasso mask of a 3000×4000 picture is tens of KB
   instead of a 48 MB canvas — every selection step used to keep two full canvases and Safari ran out of memory).
   .mask unpacks a fresh canvas on demand, so a restored selection never shares pixels with the history. */
function snapshotSel(){ if(!sel) return null; const w=doc.w, h=doc.h;
  let z=null; try{ const d=ctx2(sel.mask).getImageData(0,0,w,h).data, a=new Uint8Array(w*h); for (let i=0,j=3;i<a.length;i++,j+=4) a[i]=d[j]; z=fflate.deflateSync(a,{level:1}); }catch(e){ console.warn('sel pack',e); }
  const snap={w, h, z, polys:sel.polys.slice(), inverted:sel.inverted, box:sel.box, segs:sel.segs, outline:sel.outline};
  if (!z){ const c=mk(w,h); ctx2(c).drawImage(sel.mask,0,0); snap.raw=c; }
  Object.defineProperty(snap,'mask',{get(){ return selUnpack(this); }}); return snap; }
function selUnpack(b){ const c=mk(b.w,b.h), x=ctx2(c); if (b.raw){ x.drawImage(b.raw,0,0); return c; }
  const a=fflate.inflateSync(b.z), id=x.createImageData(b.w,b.h), d=id.data; for (let i=0,j=0;i<a.length;i++,j+=4){ d[j]=d[j+1]=d[j+2]=255; d[j+3]=a[i]; } x.putImageData(id,0,0); return c; }
const selBytes = b => b ? (b.z ? b.z.length : b.w*b.h*4) : 0;
const selFrom = b => b ? {mask:b.mask, polys:b.polys.slice(), inverted:b.inverted, box:b.box, segs:b.segs, outline:b.outline} : null;
/* one outline for the whole selection, traced from the actual mask, so added pieces merge into a single border like in Photoshop */
function refreshSelOutline(){
  if (!sel) return;
  const k=Math.min(1, 1536/Math.max(doc.w,doc.h)), W=Math.max(1,Math.round(doc.w*k)), H=Math.max(1,Math.round(doc.h*k));
  const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='medium'; x.drawImage(sel.mask,0,0,W,H);
  const d=x.getImageData(0,0,W,H).data, on=new Uint8Array((W+2)*(H+2)); // padded by one empty pixel on every side
  let x0=W,y0=H,x1=-1,y1=-1;
  for (let yy=0;yy<H;yy++) for (let xx=0;xx<W;xx++){ if (d[(yy*W+xx)*4+3]>127){ on[(yy+1)*(W+2)+xx+1]=1; if(xx<x0)x0=xx; if(xx>x1)x1=xx; if(yy<y0)y0=yy; if(yy>y1)y1=yy; } }
  const PW=W+2, sx=doc.w/W, sy=doc.h/H;
  sel.empty = x1<0 && selMaskEmpty(sel.mask); // №208: nothing selected at all (e.g. Alt took everything away)
  sel.box = x1<0 ? {x:0,y:0,w:0,h:0} : clipRect(x0*sx-2, y0*sy-2, (x1-x0+1)*sx+4, (y1-y0+1)*sy+4);
  if (sel.inverted && x1<0) sel.box={x:0,y:0,w:doc.w,h:doc.h};
  // marching squares over the padded grid; points are edge midpoints in doubled integer coordinates
  const segA=[], segB=[], key=(X,Y)=>X*65536+Y;
  for (let yy=0;yy<H+1;yy++) for (let xx=0;xx<W+1;xx++){
    const tl=on[yy*PW+xx], tr=on[yy*PW+xx+1], br=on[(yy+1)*PW+xx+1], bl=on[(yy+1)*PW+xx];
    const cse=(tl<<3)|(tr<<2)|(br<<1)|bl; if(!cse||cse===15) continue;
    const T=key(2*xx+1,2*yy), R=key(2*xx+2,2*yy+1), B=key(2*xx+1,2*yy+2), L=key(2*xx,2*yy+1);
    const sg=(a,b)=>{ segA.push(a); segB.push(b); };
    switch(cse){ case 1: case 14: sg(L,B); break; case 2: case 13: sg(B,R); break; case 3: case 12: sg(L,R); break; case 4: case 11: sg(T,R); break;
      case 5: sg(L,T); sg(B,R); break; case 6: case 9: sg(T,B); break; case 7: case 8: sg(L,T); break; case 10: sg(T,R); sg(L,B); break; }
  }
  const adj=new Map(); const add=(k,i)=>{ const a=adj.get(k); if(a) a.push(i); else adj.set(k,[i]); };
  for (let i=0;i<segA.length;i++){ add(segA[i],i); add(segB[i],i); }
  const used=new Uint8Array(segA.length), lines=[];
  const toDocPt=(k,arr)=>{ const X=Math.floor(k/65536), Y=k%65536; arr.push((X/2-0.5)*sx, (Y/2-0.5)*sy); };
  for (let i=0;i<segA.length;i++){ if(used[i]) continue; used[i]=1;
    const pts=[]; toDocPt(segA[i],pts); let cur=segB[i], start=segA[i];
    for (let guard=0; guard<1e6; guard++){ toDocPt(cur,pts); if(cur===start) break;
      const cand=adj.get(cur); let nx=-1; if(cand) for(const j of cand){ if(!used[j]){ nx=j; break; } }
      if (nx<0) break; used[nx]=1; cur = segA[nx]===cur ? segB[nx] : segA[nx]; }
    // drop points lying on a straight run to keep drawing cheap
    const out=[pts[0],pts[1]];
    for (let p=2;p<pts.length-2;p+=2){ const ax=out[out.length-2], ay=out[out.length-1], bx=pts[p], by=pts[p+1], cx=pts[p+2], cy=pts[p+3];
      if (Math.abs((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))>1e-6) out.push(bx,by); }
    out.push(pts[pts.length-2],pts[pts.length-1]);
    if (out.length>=6) lines.push(new Float32Array(out));
  }
  sel.outline=lines;
}
/* №208: a selection with no pixels left is dropped, like Photoshop («Ни один пиксел не выделен»): before, an empty selection hung on —
   the bar stayed at the canvas corner and the brushes, clipped to it, painted nothing. The full-size mask is checked only when the
   small copy shows nothing, so a tiny selection is not lost. */
function selMaskEmpty(m){ try{ const d=ctx2(m).getImageData(0,0,m.width,m.height).data; for (let i=3;i<d.length;i+=4) if (d[i]>127) return false; return true; }catch(e){ return false; } }
function dropEmptySel(){ if (!sel || !sel.empty) return false; sel=null; toast('Ничего не выделено — выделение снято',1600); return true; }
function pushSelHist(before){
  refreshSelOutline(); dropEmptySel();
  if (!before && !sel){ updateSelBar(); return; }
  const after = snapshotSel();
  pushHist({ undo(){ sel = selFrom(before); updateSelBar(); },
             redo(){ sel = selFrom(after); updateSelBar(); }, sel:true,
             bytes: selBytes(before)+selBytes(after) });
}
/* move the selection outline (not the pixels), like Photoshop: drag inside it with a selection tool, or the arrows (Shift — by 10) */
let selMv={skip:false};
function selHit(x,y){ if (!sel || sel.inverted) return false; x=Math.floor(x); y=Math.floor(y); if (x<0||y<0||x>=doc.w||y>=doc.h) return false;
  const b=sel.box; if (b && b.w && (x<b.x||y<b.y||x>b.x+b.w||y>b.y+b.h)) return false;
  try{ return ctx2(sel.mask).getImageData(x,y,1,1).data[3]>127; }catch(e){ return false; } }
/* №165: the outline moves only when grabbed by its edge (the marching ants), not anywhere inside — iPad and PC alike */
function selEdgeR(){ return Math.min(80, (IS_DESK?6:16)/Math.max(view.s,1e-3)); } // grab width: screen px → doc px
function selEdgeHit(x,y){ if (!sel || sel.inverted) return false; const r=selEdgeR();
  const x0=Math.max(0,Math.floor(x-r)), y0=Math.max(0,Math.floor(y-r)), x1=Math.min(doc.w,Math.ceil(x+r)+1), y1=Math.min(doc.h,Math.ceil(y+r)+1);
  if (x1<=x0||y1<=y0) return false; let d; try{ d=ctx2(sel.mask).getImageData(x0,y0,x1-x0,y1-y0).data; }catch(e){ return false; }
  const w=x1-x0, r2=r*r; let inn=false, out=false;
  for (let Y=y0;Y<y1;Y++) for (let X=x0;X<x1;X++){ const dx=X+.5-x, dy=Y+.5-y; if (dx*dx+dy*dy>r2) continue;
    if (d[((Y-y0)*w+(X-x0))*4+3]>127) inn=true; else out=true; if (inn&&out) return true; }
  if (inn && (x-r<0||y-r<0||x+r>doc.w||y+r>doc.h)) return true; // the edge lies on the canvas border
  return false; }
function selEdgeHitFast(x,y){ if (!sel || sel.inverted) return false; selHitFast(x,y); /* builds the small copy */ const h=sel._hit; if (!h) return false;
  const R=Math.max(1,Math.ceil(selEdgeR()*h.k)), X=Math.floor(x*h.k), Y=Math.floor(y*h.k); let inn=false, out=false;
  for (let j=-R;j<=R;j++) for (let i=-R;i<=R;i++){ if (i*i+j*j>R*R) continue; const a=X+i, b=Y+j;
    const v=(a<0||b<0||a>=h.w||b>=h.h) ? false : h.d[(b*h.w+a)*4+3]>127; if (v) inn=true; else out=true; if (inn&&out) return true; }
  return false; }
function selShift(dx,dy){ dx=Math.round(dx); dy=Math.round(dy); if (!sel){ return; } delete sel.mv; if (!dx && !dy){ requestOverlay(); return; }
  const before=snapshotSel(), nm=mk(doc.w,doc.h), x=ctx2(nm); x.drawImage(sel.mask,dx,dy);
  sel={mask:nm, polys:sel.polys.map(p=>p.map(([a,b])=>[a+dx,b+dy])), inverted:false, segs:null, box:sel.box?{x:sel.box.x+dx,y:sel.box.y+dy,w:sel.box.w,h:sel.box.h}:null};
  pushSelHist(before); updateSelBar(); requestRender(); }
function deselect(silent){ if(!sel) return; const b=snapshotSel(); lastDesel=b; sel=null; if(!silent) pushSelHist(b); updateSelBar(); requestRender(); }
function invertSel(){
  const b=snapshotSel();
  if(!sel){ sel={mask:mk(doc.w,doc.h),polys:[],inverted:false}; }
  const x=ctx2(sel.mask); x.globalCompositeOperation='xor'; x.fillStyle='#fff'; x.fillRect(0,0,doc.w,doc.h); x.globalCompositeOperation='source-over';
  sel.inverted=!sel.inverted;
  if (!sel.polys.length) sel.polys=[[[0,0],[doc.w,0],[doc.w,doc.h],[0,doc.h]]];
  pushSelHist(b); updateSelBar(); requestRender();
}
function selBBox(){
  if (!sel) return {x:0,y:0,w:doc.w,h:doc.h};
  if (sel.inverted) return {x:0,y:0,w:doc.w,h:doc.h};
  if (sel.outline && sel.box) return sel.box;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  if (sel.box){ x0=sel.box.x; y0=sel.box.y; x1=sel.box.x+sel.box.w; y1=sel.box.y+sel.box.h; }
  if (x0===Infinity && !sel.polys.length) return {x:0,y:0,w:doc.w,h:doc.h};
  for (const p of sel.polys) for (const [x,y] of p){ x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y); }
  return clipRect(x0,y0,x1-x0,y1-y0);
}
function selTarget(){ const L=AL(); return doc.editMask&&L.mask ? L.mask.canvas : L.canvas; }
function selFill(){
  if(!sel || !pixelOnly(true)) return; const r=selBBox(); if(!r.w||!r.h) return; const tgt=selTarget(), before=grabH(tgt,r);
  const reg=mk(r.w,r.h), rx=ctx2(reg); rx.fillStyle = doc.editMask ? '#fff' : S.color; rx.fillRect(0,0,r.w,r.h);
  rx.globalCompositeOperation='destination-in'; rx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
  const t=ctx2(tgt); if(doc.editMask){ t.globalCompositeOperation='destination-out'; } t.drawImage(reg,r.x,r.y); t.globalCompositeOperation='source-over';
  pushHist(pxEntry(tgt,r.x,r.y,r.w,r.h,before)); AL().dirty=true; thumbSoon(AL()); requestRender();
}
function selDelete(){
  if (mblur){ toast('Сначала примени или отмени размытие маски'); return; } if (filtBusyNow()) return;
  if(!sel || !pixelOnly(true)) return; const r=selBBox(); if(!r.w||!r.h) return; const tgt=selTarget(), before=grabH(tgt,r);
  const t=ctx2(tgt);
  if (doc.editMask){ const reg=mk(r.w,r.h), rx=ctx2(reg); rx.fillStyle='#fff'; rx.fillRect(0,0,r.w,r.h); rx.globalCompositeOperation='destination-in'; rx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h); t.drawImage(reg,r.x,r.y); }
  else { t.globalCompositeOperation='destination-out'; t.drawImage(sel.mask,r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h); t.globalCompositeOperation='source-over'; }
  pushHist(pxEntry(tgt,r.x,r.y,r.w,r.h,before)); AL().dirty=true; thumbSoon(AL()); requestRender();
}
/* Ctrl+C / Ctrl+Shift+C (merged) and Ctrl+V, like Photoshop. The copy also goes to the system clipboard as PNG;
   our own copy wins while the window keeps focus (nothing else could have been copied meanwhile). */
let clip=null;
addEventListener('blur', ()=>{ if (clip) clip.stale=true; });
function copySel(merged){
  if (!doc) return; const L=AL();
  if (!merged && (isGroup(L) || L.kind==='adj' || !L.canvas)){ toast('Выбери слой с пикселями (или Ctrl+Shift+C — всё видимое)'); return; }
  const src = merged ? compositeRegion({x:0,y:0,w:doc.w,h:doc.h}, doc.w, doc.h) : L.canvas;
  const r0 = sel ? selBBox() : (merged ? {x:0,y:0,w:doc.w,h:doc.h} : contentBBox(src)); if (!r0 || r0.w<1 || r0.h<1){ toast(sel?'Пустое выделение':'Слой пустой'); return; }
  const r={x:Math.max(0,Math.floor(r0.x)), y:Math.max(0,Math.floor(r0.y))}; r.w=Math.min(doc.w,Math.ceil(r0.x+r0.w))-r.x; r.h=Math.min(doc.h,Math.ceil(r0.y+r0.h))-r.y;
  const c=mk(r.w,r.h), x=ctx2(c); x.drawImage(src, r.x,r.y,r.w,r.h, 0,0,r.w,r.h);
  if (sel){ x.globalCompositeOperation='destination-in'; x.drawImage(sel.mask, r.x,r.y,r.w,r.h, 0,0,r.w,r.h); x.globalCompositeOperation='source-over'; }
  if (!merged && L.mask && L.mask.enabled){ x.globalCompositeOperation='destination-in'; x.drawImage(L.mask.canvas, r.x,r.y,r.w,r.h, 0,0,r.w,r.h); x.globalCompositeOperation='source-over'; }
  clip={c, x:r.x, y:r.y, name: merged ? 'Вставка' : L.name, stale:false, ref: merged ? null : refUnder(c, L, r.x, r.y)};
  try{ if (navigator.clipboard && window.ClipboardItem) navigator.clipboard.write([new ClipboardItem({'image/png': new Promise(res=>c.toBlob(res,'image/png'))})]).catch(()=>{}); }catch(e){}
  toast((merged?'Видимое скопировано':'Скопировано')+' · '+r.w+'×'+r.h+(aip&&aip.detail?' · Ctrl+V — в рефы':''),1500); }
function selCut(){ // №151 Ctrl+X like Photoshop: the selected part goes to the clipboard and is erased from the layer — one undo; Ctrl+V puts it back on a new layer in the same place
  if (!doc) return; if (mblur){ toast('Сначала примени или отмени размытие маски'); return; } if (filtBusyNow()) return; if (!sel){ toast('Сначала выдели, что вырезать'); return; }
  if (doc.editMask && AL().mask){ toast('Сейчас выбрана маска — Ctrl+X вырезает картинку слоя: кликни по миниатюре слоя',2600); return; }
  if (!pixelOnly()) return; const r=selBBox(); if (!r.w||!r.h) return;
  const was=clip; copySel(false); if (!clip || clip===was) return;
  const L=AL(), before=grabH(L.canvas,r), x=L.ctx; x.globalCompositeOperation='destination-out'; x.drawImage(sel.mask,r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h); x.globalCompositeOperation='source-over';
  pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); requestRender();
  toast('Вырезано · '+clip.c.width+'×'+clip.c.height+' · Ctrl+V — вставить на новый слой на то же место',1800); }
function clipCopy(c){ const q=mk(c.width,c.height); ctx2(q).drawImage(c,0,0); return q; }
function pasteClip(){ // new layer, in the place it was copied from
  if (!doc || !clip) return; if (!settle()) return;
  const L=newLayer(clip.name+' · копия'); L.ctx.drawImage(clip.c, clip.x, clip.y); L.parent=isGroup(AL())?AL():AL().parent; insertLayer(L, doc.active+1, 'Вставлено на новый слой'); }
function selCopyToLayer(){
  if(!sel || !pixelOnly(false, true)) return; const src=AL();
  const L=newLayer(src.name+' · фрагмент'); L.ctx.drawImage(src.canvas,0,0);
  L.ctx.globalCompositeOperation='destination-in'; L.ctx.drawImage(sel.mask,0,0); L.ctx.globalCompositeOperation='source-over';
  insertLayer(L, doc.active+1, 'Фрагмент на новом слое');
}
function selToMask(){
  if(!sel) return; const L=AL();
  if (L.mask){ const before=grabH(L.mask.canvas,{x:0,y:0,w:doc.w,h:doc.h}); const m=L.mask.ctx; m.globalCompositeOperation='destination-in'; m.drawImage(sel.mask,0,0); m.globalCompositeOperation='source-over'; pushHist(pxEntry(L.mask.canvas,0,0,doc.w,doc.h,before)); }
  else { const mask=newMask(L,true); L.mask=mask; doc.editMask=true; pushHist({undo(){L.mask=null;doc.editMask=false;},redo(){L.mask=mask;}}); }
  L.dirty=true; deselect(); layersChanged(); requestRender(); toast('Маска создана из выделения');
}
function updateSelBar(){ $('#selbar').hidden = !sel || !!xf || !!edge || !!(typeof harm!=='undefined' && harm) || !!(typeof adjEdit!=='undefined' && adjEdit) || !!(typeof dep!=='undefined' && dep) || !!(typeof filt!=='undefined' && filt) || !!(typeof mblur!=='undefined' && mblur) || !!(typeof gen!=='undefined' && gen) || !!(typeof lift!=='undefined' && lift && lift.open) || !!(typeof aip!=='undefined' && aip) || !!(typeof pup!=='undefined' && pup); $('#bDesel').hidden = !sel || !!xf || !!edge; $('#bDesel').parentElement.hidden = $('#bDesel').hidden; requestAnimationFrame(fitOpts); requestAnimationFrame(placeCtxBars); syncSelModes(); }
/* №133 the selection bar and the fill bar hang under the selection (Photoshop's contextual task bar); «⋯ → Закрепить внизу» puts them back to the bottom */
const ctxPinned=()=>lsGet('proyavka.ctxPin')==='1';
/* №171: while she works on the canvas with a selection (stroke, Shift/Alt to add / subtract) the bar fades out and lets the pen through;
   back 1.2 s after the last stroke / release — a run of Shift-strokes keeps it away, it does not blink between them. */
let selShyT=null;
function selShy(on){ const el=$('#selbar'); if (!el) return; clearTimeout(selShyT); selShyT=null;
  if (on){ if (!sel) return; el.classList.add('shy'); } else if (!el.classList.contains('shy')) return; // the timer runs from «on» too: a stroke that ends without toolUp cannot leave the bar invisible
  selShyT=setTimeout(function back(){ selShyT=null; if (shiftDown || altDown || toolPtr!==null){ selShyT=setTimeout(back, 400); return; } el.classList.remove('shy'); }, 1200); }
function placeCtxBars(){ for (const id of ['selbar','genbar']){ const el=$('#'+id); if (el && !el.hidden && el.classList.contains('ctx')) placeCtx(el); } }
function placeCtx(el){
  const box = el.id==='genbar' && gen && gen.box ? gen.box : (sel ? selBBox() : null);
  if (!doc || !box || ctxPinned()){ el.classList.remove('at'); el.style.left=el.style.top=''; return; }
  const F=viewFree(), M=10, pts=[[box.x,box.y],[box.x+box.w,box.y],[box.x,box.y+box.h],[box.x+box.w,box.y+box.h]].map(p=>toScr(p[0],p[1]));
  const xs=pts.map(p=>p[0]), ys=pts.map(p=>p[1]), x0=Math.min(...xs), x1=Math.max(...xs), y0=Math.min(...ys), y1=Math.max(...ys);
  const w=el.offsetWidth, h=el.offsetHeight, top0=F.T+M, bot=F.T+F.H-M;
  let top=y1+14; if (top+h>bot){ top=y0-14-h; if (top<top0) top=bot-h; } // below → above → over the bottom of the selection
  const left=Math.max(F.L+M, Math.min(F.L+F.W-w-M, (x0+x1)/2-w/2));
  el.classList.add('at'); el.style.left=Math.round(left)+'px'; el.style.top=Math.round(Math.max(top0,top))+'px';
}
function selMore(x, y){
  const m=$('#lyCtx'); m.textContent=''; const head=document.createElement('div'); head.className='aih'; head.textContent='Выделение'; m.append(head);
  const B=(t,k,fn,cls)=>{ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=t; b.lastChild.textContent=k||''; if (cls) b.className=cls; b.onclick=()=>{ m.hidden=true; fn(); }; m.append(b); };
  B('На слой','',selCopyToLayer); if (IS_DESK) B('Вырезать','Ctrl+X',selCut); else B('Вырезать на слой','',selCutToLayer); B('Залить…','',selFill); B('Удалить','Delete',selDelete); B('Умная заливка','',contentAwareFill);
  B('✦ Сдвинуть объект','',objLift); B('✦ Отрисовать набросок','',sketchRender); B('✦ SD Inpaint','свой ПК',()=>genOpen('sd'));
  B('Трансформ','Ctrl+T',()=>setTool('transform')); B('Снять выделение','Ctrl+D',()=>deselect());
  B(ctxPinned() ? 'Менюшку — под выделение' : 'Менюшку — закрепить внизу','',()=>{ lsSet('proyavka.ctxPin', ctxPinned()?'0':'1'); placeCtxBars(); });
  closePops('lyCtx'); m.hidden=false; const r=m.getBoundingClientRect(); m.style.left=Math.max(8,Math.min(x-r.width/2, innerWidth-r.width-8))+'px'; m.style.top=(y+r.height+8>innerHeight ? Math.max(8,y-r.height-48) : y)+'px';
}
function quickDeselect(){ if(!sel) return; deselect(); toast('Выделение снято · вернуть — тап двумя пальцами',1500); }
function syncSelModes(){ document.querySelectorAll('#selModes button').forEach(b=>b.classList.toggle('on', b.dataset.mode===S.selMode)); }
function setSelMode(k){ S.selMode=k; updateCursor(); if(S.tool!=='lasso'&&S.tool!=='rect') setTool('lasso'); renderOpts(); syncSelModes();
  if(k!=='new') toast(k==='add'?'Обводи — участок добавится к выделению':'Обводи — участок вычтется из выделения',1600); }
document.querySelectorAll('#selModes button').forEach(b=>b.onclick=()=>setSelMode(b.dataset.mode));

/* ============ select subject (on-device ISNet, int8) ============ */
const ORT_VER='1.22.0', SEG_PARTS=4, SEG_SIZE=1024;
let segSess=null, segLoading=null;
function loadScript(src){ return new Promise((res,rej)=>{ const sc=document.createElement('script'); sc.src=src; sc.onload=res; sc.onerror=()=>rej(new Error('script')); document.head.appendChild(sc); }); }
async function fetchBytes(url){ const r=await fetch(url); if(!r.ok) throw new Error('fetch '+url); return new Uint8Array(await r.arrayBuffer()); }
/* download with live byte progress, a stall watchdog, and a copy kept in the browser cache for next time */
const SEG_CACHE='proyavka-seg-v1';
function b64ToBytes(str){
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(str);
  const bin=atob(str), out=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i); return out;
}
/* model storage: IndexedDB blobs first (Safari keeps them on disk), Cache API as a second place */
const MDB='proyavka-models';
function mdb(){ return new Promise((res,rej)=>{ const r=indexedDB.open(MDB,1); r.onupgradeneeded=()=>r.result.createObjectStore('m'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
async function mdbGet(k){ try{ const d=await mdb(); return await new Promise((res)=>{ const r=d.transaction('m').objectStore('m').get(k); r.onsuccess=()=>res(r.result||null); r.onerror=()=>res(null); }); }catch(_){ return null; } }
async function mdbPut(k,blob){ const d=await mdb(); return new Promise((res,rej)=>{ const t=d.transaction('m','readwrite'); t.objectStore('m').put(blob,k); t.oncomplete=()=>res(true); t.onerror=()=>rej(t.error); t.onabort=()=>rej(t.error||new Error('abort')); }); }
let persistAsked=false, storeWarned=false;
// drop leftovers from older versions (the runtime used to be a separate 11 MB file)
(async()=>{ try{ const c=await caches.open(SEG_CACHE); for (const r of await c.keys()){ if(/\/seg\/ort\.wasm$/.test(r.url)) await c.delete(r); } }catch(_){ } })();
async function askPersist(){ if(persistAsked) return; persistAsked=true; try{ if(navigator.storage&&navigator.storage.persist) await navigator.storage.persist(); }catch(_){ } }
async function keepModel(key, bytes, cache){
  let ok=false;
  try{ await mdbPut(key, new Blob([bytes])); const back=await mdbGet(key); ok=!!(back && back.size===bytes.length); }catch(e){ console.warn('idb put', e); }
  if (!ok && cache){ try{ await cache.put(key,new Response(bytes.slice(0),{headers:{'content-type':'application/octet-stream'}})); ok=!!(await cache.match(key)); }catch(e){ console.warn('cache put', e); } }
  if (!ok && !storeWarned){ storeWarned=true; let q=''; try{ const e=await navigator.storage.estimate(); q=` (занято ${Math.round(e.usage/1048576)} из ${Math.round(e.quota/1048576)} МБ)`; }catch(_){ }
    toast('Браузер не дал сохранить модель на iPad'+q+', поэтому она скачается снова при следующем запуске',6000); }
}
async function fetchCached(key, url, onBytes){
  await askPersist();
  const fromIdb=await mdbGet(key); if (fromIdb){ const b=new Uint8Array(await fromIdb.arrayBuffer()); onBytes(b.length,true); return b; }
  let cache=null; try{ cache=await caches.open(SEG_CACHE); const hit=await cache.match(key); if(hit){ const b=new Uint8Array(await hit.arrayBuffer()); onBytes(b.length,true);
      mdbPut(key,new Blob([b])).then(()=>cache.delete(key)).catch(()=>{}); return b; } }catch(_){ cache=null; }
  const ctrl=new AbortController(); segCtrls.add(ctrl); let last=Date.now();
  const dog=setInterval(()=>{ if(Date.now()-last>45000) ctrl.abort(); },2000);
  try{
    const r=await fetch(url,{signal:ctrl.signal}); if(!r.ok) throw new Error('http '+r.status);
    const rd=r.body.getReader(), chunks=[]; let n=0;
    for(;;){ const {done,value}=await rd.read(); if(done) break; chunks.push(value); n+=value.length; last=Date.now(); onBytes(value.length,false); }
    const out=new Uint8Array(n); let o=0; for(const c of chunks){ out.set(c,o); o+=c.length; }
    await keepModel(key, out, cache);
    return out;
  } catch(e){ if(segCancelled) throw new Error('cancel'); if(ctrl.signal.aborted) throw new Error('stall'); throw e; }
  finally{ clearInterval(dog); segCtrls.delete(ctrl); }
}
const segCtrls=new Set(); let segCancelled=false;
function cancelSeg(){ segCancelled=true; for(const c of segCtrls) c.abort(); }
/* shared ONNX runtime: one GPU-capable build; models download once and stay in the browser cache */
let ortReady=null, gpuOK=null;
async function downloadAll(files, label){
  const TOTAL=files.reduce((a,f)=>a+f[2],0); let got=0;
  segCancelled=false;
  const show=()=>{ busy(true,`${label}… ${(got/1048576).toFixed(0)} из ${(TOTAL/1048576).toFixed(0)} МБ · тап — отменить`); const b=$('#busy'); if(b) b.onclick=cancelSeg; };
  show();
  const all=await Promise.all(files.map(f=>fetchCached(f[0],f[1],n=>{ got+=n; show(); })));
  const b=$('#busy'); if(b) b.onclick=null; return all;
}
const joinParts = arr => { const n=arr.reduce((a,b)=>a+b.length,0), out=new Uint8Array(n); let o=0; for(const b of arr){ out.set(b,o); o+=b.length; } return out; };
const BLOBS = {"isnet": ["edae84ce995d55833e459d6da5821f52", "ae88c6b3a326670bf67a8c7055db59a1", "b992299927704b38eff29fa910ad9368", "04b47cf243730e614f0d908a72c18f60"], "msam_dec": ["1a7557e4459a12827091dfd706b1bebc", "c7c0eaa6a9d56575c522bc8b593d3b58"], "msam_enc": ["9cc248073526fa99bd27def09e70e9f3", "184007f0d9dc239924236984e30c2e45", "8185890256c2a32e2d318ee3d7acb4ff"], "ortjsep": ["2da73f032069a86f0348e7ed95477fad", "f944dd5a5205e9a196da8360d44c6b0e"]};
// [cache key, served url (base64 text in the artifact's asset store), binary size]
const partList = (name,sizes) => sizes.map((sz,i)=>[`seg/${name}.${i}.wasm`, `models/${name}.${i}.wasm`, sz]);
const MODELS = {
  runtime:  partList('ortjsep',  [12582912, 9289304]),
  isnet:    partList('isnet',    [12582912,12582912,12582912,8611981]),
  sam_enc:  partList('msam_enc', [12582912,12582912,2817274]),
  sam_dec:  partList('msam_dec', [12582912,3918806]),
  migan:    partList('migan',    [12582912,12582912,2913357]),
  depth:    partList('depth',    [12582912,12582912,2092977]),
};
async function ensureOrt(extraFiles=[], label='Загружаю модель'){
  if (!window.ort) await loadScript('vendor/ort.min.js');
  if (ortReady) return (await downloadAll(extraFiles,label));
  const all=await downloadAll([...MODELS.runtime, ...extraFiles], label);
  const nrt=MODELS.runtime.length;
  ort.env.wasm.numThreads=1; ort.env.wasm.proxy=false;
  ort.env.wasm.wasmPaths={ mjs:new URL('vendor/ort-wasm-simd-threaded.jsep.mjs', location.href).href };
  ort.env.wasm.wasmBinary = joinParts(all.slice(0,nrt)).buffer;
  ortReady=true;
  return all.slice(nrt);
}
async function hasGPU(){
  if (gpuOK!==null) return gpuOK;
  try{ gpuOK = !!(navigator.gpu && await navigator.gpu.requestAdapter()); }catch(_){ gpuOK=false; }
  return gpuOK;
}
async function makeSession(bytes, preferGPU){
  if (preferGPU && await hasGPU()){
    try{ const s=await ort.InferenceSession.create(bytes,{executionProviders:['webgpu'], graphOptimizationLevel:'all'}); s.__ep='webgpu'; return s; }
    catch(e){ console.warn('webgpu failed, using cpu', e); gpuOK=false; }
  }
  const s=await ort.InferenceSession.create(bytes,{executionProviders:['wasm'], graphOptimizationLevel:'all'}); s.__ep='wasm'; return s;
}
async function loadSeg(){
  if (segSess) return segSess;
  if (segLoading) return segLoading;
  segLoading=(async()=>{
    busy(true,'Загружаю модель выделения…'); await nextFrame();
    segSess=await mlSession('isnet', MODELS.isnet, 'Загружаю модель выделения', false);
    return segSess;
  })();
  try{ return await segLoading; } finally{ segLoading=null; }
}

/* ============ tap to select object (MobileSAM: encoder once per picture, decoder per tap) ============ */
let samEnc=null, samDec=null, samLoading=null, samEmb=null, tapSess=null;
async function loadSam(){
  if (samDec && (samEnc || (samEmb && samEmb.ver===contentVer && samEmb.w===doc.w && samEmb.h===doc.h))) return;
  if (samLoading) return samLoading;
  samLoading=(async()=>{
    busy(true,'Загружаю модель «тап по объекту»…'); await nextFrame();
    // the decoder is small and enough for new taps on the same picture; the encoder only when the picture changed
    if (!samDec) samDec=await mlSession('sam_dec', MODELS.sam_dec, 'Загружаю модель «тап по объекту»', false);
    if (!samEnc && !(samEmb && samEmb.ver===contentVer && samEmb.w===doc.w && samEmb.h===doc.h)) samEnc=await mlSession('sam_enc', MODELS.sam_enc, 'Загружаю модель «тап по объекту»', true);
  })();
  try{ return await samLoading; } finally{ samLoading=null; }
}
function samGeom(){ const k=1024/Math.max(doc.w,doc.h); return {k, w:Math.round(doc.w*k), h:Math.round(doc.h*k)}; }
function compositeTo(ctx, w, h){
  composeTree(ctx, (ctx,L)=>{ let src=L.canvas;
    if (L.mask&&L.mask.enabled){ src=mk(doc.w,doc.h); const t=ctx2(src); t.drawImage(L.canvas,0,0); t.globalCompositeOperation='destination-in'; t.drawImage(L.mask.canvas,0,0); }
    ctx.globalAlpha=L.opacity; blendDraw(ctx, L.blend, src,0,0,w,h); }, {map:(c,cv)=>c.drawImage(cv,0,0,w,h)});
  ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';
}
async function samEmbed(){
  if (samEmb && samEmb.ver===contentVer && samEmb.w===doc.w && samEmb.h===doc.h) return samEmb.t;
  if (!samEnc) samEnc=await mlSession('sam_enc', MODELS.sam_enc, 'Загружаю модель «тап по объекту»', true);
  busy(true, samEnc.__ep==='webgpu' ? 'Разбираю кадр на видеокарте…' : 'Разбираю кадр…'); await nextFrame();
  const g=samGeom(), c=mk(1024,1024), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high';
  compositeTo(x, g.w, g.h);
  const px=x.getImageData(0,0,1024,1024).data, N=1024*1024, inp=new Float32Array(3*N);
  for (let i=0,j=0;i<N;i++,j+=4){ const xx=i&1023, yy=i>>10;
    if (xx>=g.w||yy>=g.h){ inp[i]=123.675; inp[i+N]=116.28; inp[i+2*N]=103.53; continue; } // SAM pads with the mean colour
    const a=px[j+3]/255; inp[i]=px[j]*a; inp[i+N]=px[j+1]*a; inp[i+2*N]=px[j+2]*a; }
  let out;
  try{ out=(await samEnc.run({image:new ort.Tensor('float32',inp,[1,3,1024,1024])})).embeddings; }
  catch(e){ if(samEnc.__ep!=='webgpu') throw e; console.warn(e); gpuOK=false; samEnc=null; await mlDropGPU(); return samEmbed(); }
  const d=out.data; let bad=false; for(let i=0;i<d.length;i+=997){ if(!Number.isFinite(d[i])){ bad=true; break; } }
  if (bad && samEnc.__ep==='webgpu'){ gpuOK=false; samEnc=null; await mlDropGPU(); return samEmbed(); }
  const t=new ort.Tensor('float32', new Float32Array(d), [1,256,64,64]);
  samEmb={ver:contentVer, w:doc.w, h:doc.h, t}; return t;
}
async function tapSelect(dx,dy){
  if (!doc || xf) return;
  if (dx<0||dy<0||dx>=doc.w||dy>=doc.h) return;
  try{ await loadSam(); }catch(err){ if (err.message!=='cancel') console.error(err); busy(false); toast(err.message==='cancel'?'Загрузка отменена':'Модель не загрузилась: '+(err.message||'ошибка'),5000); return; }
  try{
    const emb=await samEmbed();
    if (!tapSess || tapSess.ver!==contentVer){ tapSess={ver:contentVer, points:[], base:snapshotSel(), mode: sel ? S.selMode : 'new'}; if(tapSess.mode==='sub') tapSess.mode='new'; }
    const label = S.selMode==='sub' ? 0 : 1;
    if (label===0 && !tapSess.points.length){ busy(false); toast('Сначала тапни по объекту, потом «Вычесть» убирает лишнее точками'); return; }
    tapSess.points.push([dx,dy,label]);
    busy(true,'Выделяю…');
    const g=samGeom(), n=tapSess.points.length;
    const pc=new Float32Array((n+1)*2), pl=new Float32Array(n+1);
    tapSess.points.forEach((q,i)=>{ pc[i*2]=q[0]*g.k; pc[i*2+1]=q[1]*g.k; pl[i]=q[2]; }); pl[n]=-1;
    const r=await samDec.run({ image_embeddings:emb, point_coords:new ort.Tensor('float32',pc,[1,n+1,2]), point_labels:new ort.Tensor('float32',pl,[1,n+1]),
      mask_input:new ort.Tensor('float32',new Float32Array(256*256),[1,1,256,256]), has_mask_input:new ort.Tensor('float32',new Float32Array([0]),[1]),
      orig_im_size:new ort.Tensor('float32',new Float32Array([g.h,g.w]),[2]) });
    const m=r.masks.data, mc=mk(g.w,g.h), mx=ctx2(mc), id=mx.createImageData(g.w,g.h), a8=new Uint8Array(g.w*g.h);
    let x0=g.w,y0=g.h,x1=-1,y1=-1;
    for (let i=0;i<g.w*g.h;i++){ const v=Math.round(255/(1+Math.exp(-m[i]*3))); a8[i]=v; const j=i*4; id.data[j]=id.data[j+1]=id.data[j+2]=255; id.data[j+3]=v;
      if (v>127){ const xx=i%g.w, yy=(i/g.w)|0; if(xx<x0)x0=xx; if(xx>x1)x1=xx; if(yy<y0)y0=yy; if(yy>y1)y1=yy; } }
    mx.putImageData(id,0,0);
    const before=snapshotSel(), sk=1/g.k;
    const full=mk(doc.w,doc.h), fx=ctx2(full); fx.imageSmoothingQuality='high'; fx.drawImage(mc,0,0,doc.w,doc.h);
    const segs=marchingSegs(a8,g.w,g.h,127,doc.w/g.w,doc.h/g.h);
    const box = x1<0 ? {x:0,y:0,w:0,h:0} : clipRect(x0*sk-4,y0*sk-4,(x1-x0+1)*sk+8,(y1-y0+1)*sk+8);
    const base=tapSess.base;
    if (tapSess.mode==='add' && base){
      const bm=mk(doc.w,doc.h), bx=ctx2(bm); bx.drawImage(base.mask,0,0); bx.drawImage(full,0,0);
      const bs=base.segs?base.segs:new Float32Array(0), js=new Float32Array(bs.length+segs.length); js.set(bs); js.set(segs,bs.length);
      sel={mask:bm, polys:base.polys.slice(), inverted:base.inverted, segs:js, box:base.box&&box.w?clipRect(Math.min(base.box.x,box.x),Math.min(base.box.y,box.y),Math.max(base.box.x+base.box.w,box.x+box.w)-Math.min(base.box.x,box.x),Math.max(base.box.y+base.box.h,box.y+box.h)-Math.min(base.box.y,box.y)):undefined};
    } else sel={mask:full, polys:[], inverted:false, segs, box};
    pushSelHist(before); updateSelBar(); requestRender(); busy(false);
  }catch(err){ console.error(err); busy(false); toast('Не получилось: '+(err.message||'ошибка'),4000); }
}
/* ============ magic wand: select by colour (on-device, plain JS) ============ */
let wandCache=null, wandPrev=null, wandDrag=null, wandRaf=0;
function wandSource(){
  const L=AL(), key=contentVer+'|'+(S.wandAll?'all':L.id);
  if (wandCache && wandCache.key===key) return wandCache;
  let c;
  if (S.wandAll) c=flatten(1);
  else if (isGroup(L)){ c=mk(doc.w,doc.h); composeTree(ctx2(c), leafFull, {P:L}); }
  else c=L.canvas;
  const full=ctx2(c,{willReadFrequently:true}).getImageData(0,0,doc.w,doc.h).data;
  const k=Math.min(1, 1024/Math.max(doc.w,doc.h)), sw=Math.max(1,Math.round(doc.w*k)), sh=Math.max(1,Math.round(doc.h*k));
  const sc=mk(sw,sh), sx=ctx2(sc,{willReadFrequently:true}); sx.imageSmoothingQuality='medium'; sx.drawImage(c,0,0,sw,sh);
  wandCache={key, full, small:sx.getImageData(0,0,sw,sh).data, sw, sh, k};
  return wandCache;
}
// colours are compared premultiplied, so transparent pixels match each other whatever their hidden RGB
function wandMask(img, W, H, px, py, tol, soft, contig){
  px=clamp(px|0,0,W-1); py=clamp(py|0,0,H-1);
  let r=0,g=0,b=0,a=0,n=0;
  for (let y=Math.max(0,py-1);y<=Math.min(H-1,py+1);y++) for (let x=Math.max(0,px-1);x<=Math.min(W-1,px+1);x++){ const j=(y*W+x)*4, al=img[j+3]; r+=img[j]*al; g+=img[j+1]*al; b+=img[j+2]*al; a+=al; n++; }
  r/=n*255; g/=n*255; b/=n*255; a/=n;
  const t=tol*255, w=soft?Math.max(2,3+t*0.35):0.0001, hi=t+w, N=W*H, out=new Uint8Array(N);
  const val=i=>{ const j=i*4, al=img[j+3], k=al/255;
    const d=Math.max(Math.abs(al-a), Math.abs(img[j]*k-r), Math.abs(img[j+1]*k-g), Math.abs(img[j+2]*k-b));
    return d<=t ? 255 : d<hi ? Math.round(255*(hi-d)/w) : 0; };
  if (!contig){ for (let i=0;i<N;i++) out[i]=val(i); return out; }
  const stack=new Int32Array(N), seen=new Uint8Array(N); let sp=0; const s0=py*W+px; stack[sp++]=s0; seen[s0]=1;
  while (sp){ const i=stack[--sp], v=val(i); if(!v) continue; out[i]=v; if(v<255) continue; // soft edge pixels are kept but not grown from
    const x=i%W;
    if (x>0 && !seen[i-1]){ seen[i-1]=1; stack[sp++]=i-1; }
    if (x<W-1 && !seen[i+1]){ seen[i+1]=1; stack[sp++]=i+1; }
    if (i>=W && !seen[i-W]){ seen[i-W]=1; stack[sp++]=i-W; }
    if (i<N-W && !seen[i+W]){ seen[i+W]=1; stack[sp++]=i+W; } }
  return out;
}
function wandPreview(){
  wandRaf=0; if(!wandDrag) return;
  const c=wandSource(), out=wandMask(c.small, c.sw, c.sh, wandDrag.x*c.k, wandDrag.y*c.k, S.wandTol, S.wandSoft, S.wandContig);
  if (!wandPrev || wandPrev.width!==c.sw || wandPrev.height!==c.sh) wandPrev=mk(c.sw,c.sh);
  const x=ctx2(wandPrev), id=x.createImageData(c.sw,c.sh), d=id.data, sub=S.selMode==='sub'&&sel;
  const [R,G,B]= sub ? [248,81,73] : [226,166,90];
  for (let i=0,j=0;i<out.length;i++,j+=4){ d[j]=R; d[j+1]=G; d[j+2]=B; d[j+3]=out[i]*0.55; }
  x.putImageData(id,0,0); renderOverlay();
}
function wandDown(p){
  if (xf) return; const [x,y]=toDoc(...p);
  if (x<0||y<0||x>=doc.w||y>=doc.h){ toolPtr=null; return; }
  wandDrag={p0:p, x, y, tol0:S.wandTol, moved:false};
  try{ wandPreview(); }catch(err){ console.error(err); wandDrag=null; toast('Не хватило памяти на выделение'); }
}
function wandMove(p){
  const d=wandDrag, dx=p[0]-d.p0[0]; if (!d.moved && Math.abs(dx)<8) return; d.moved=true;
  S.wandTol=clamp(d.tol0+dx/600,0,1); toast('Допуск '+Math.round(S.wandTol*255),700);
  if (!wandRaf) wandRaf=requestAnimationFrame(wandPreview);
}
async function wandUp(){
  const d=wandDrag, selMode=S.selMode; wandDrag=null; if(!d) return;
  if (d.moved){ savePrefs(); renderOpts(); }
  const big=doc.w*doc.h>3e6; if (big){ busy(true,'Выделяю…'); await nextFrame(); }
  try{
    const c=wandSource(), out=wandMask(c.full, doc.w, doc.h, d.x, d.y, S.wandTol, S.wandSoft, S.wandContig);
    let any=false; for (let i=0;i<out.length;i+=7) if(out[i]){ any=true; break; }
    wandPrev=null;
    if (!any){ busy(false); renderOverlay(); toast('Ничего не попало в допуск'); return; }
    const full=mk(doc.w,doc.h), fx=ctx2(full), id=fx.createImageData(doc.w,doc.h), dd=id.data;
    for (let i=0,j=0;i<out.length;i++,j+=4){ dd[j]=dd[j+1]=dd[j+2]=255; dd[j+3]=out[i]; }
    fx.putImageData(id,0,0);
    const before=snapshotSel(), mode = sel ? selMode : 'new';
    if (mode==='new') sel={mask:full, polys:[], inverted:false, segs:null};
    else { const m=ctx2(sel.mask); m.globalCompositeOperation = mode==='sub' ? 'destination-out' : 'source-over'; m.drawImage(full,0,0); m.globalCompositeOperation='source-over'; sel.segs=null; }
    pushSelHist(before); updateSelBar(); busy(false); requestRender();
  }catch(err){ console.error(err); wandPrev=null; busy(false); toast('Выделение не получилось: '+(err.message||'ошибка'),4000); }
  finally{ if (wandCache) wandCache.full=null; wandCache=null; }
}
/* ============ selection edge: smooth, feather, contract / expand ============ */
let edge=null, edgePrev=null, edgeRaf=0;
const EDGE_MAX={smooth:50, feather:250, shift:150};
function boxesForGauss(sigma){ const n=3, wI=Math.floor(Math.sqrt(12*sigma*sigma/n+1)); let wl=wI%2?wI:wI-1; const wu=wl+2, m=Math.round((12*sigma*sigma-n*wl*wl-4*n*wl-3*n)/(-4*wl-4)); return [0,1,2].map(i=>((i<m?wl:wu)-1)/2); }
function boxH(a,b,W,H,r){ if(r<1){ b.set(a); return; } const iarr=1/(2*r+1);
  for (let y=0;y<H;y++){ const o=y*W; let acc=(r+1)*a[o]; for(let i=1;i<=r;i++) acc+=a[o+Math.min(i,W-1)];
    for (let x=0;x<W;x++){ b[o+x]=acc*iarr; acc+=a[o+Math.min(x+r+1,W-1)]-a[o+Math.max(x-r,0)]; } } }
function boxV(a,b,W,H,r){ if(r<1){ b.set(a); return; } const iarr=1/(2*r+1);
  for (let x=0;x<W;x++){ let acc=(r+1)*a[x]; for(let i=1;i<=r;i++) acc+=a[Math.min(i,H-1)*W+x];
    for (let y=0;y<H;y++){ b[y*W+x]=acc*iarr; acc+=a[Math.min(y+r+1,H-1)*W+x]-a[Math.max(y-r,0)*W+x]; } } }
function gauss(f,W,H,sigma){ if(sigma<0.3) return f; if (W*H>=250000 && f instanceof Float32Array && typeof gaussGL==='function' && gaussGL(f,W,H,sigma)) return f; // №218 big ones on the video card
  const t=new Float32Array(f.length); for (const r of boxesForGauss(sigma)){ const ri=Math.round(r); boxH(f,t,W,H,ri); boxV(t,f,W,H,ri); } return f; }
function edt2d(g,W,H){ // g: 0 at features, big elsewhere -> squared distance
  const n=Math.max(W,H), f=new Float32Array(n), d=new Float32Array(n), v=new Int32Array(n), z=new Float32Array(n+1), INF=1e20;
  const pass=(len)=>{ let k=0; v[0]=0; z[0]=-INF; z[1]=INF;
    for (let q=1;q<len;q++){ let s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]); while(s<=z[k]){ k--; s=((f[q]+q*q)-(f[v[k]]+v[k]*v[k]))/(2*q-2*v[k]); } k++; v[k]=q; z[k]=s; z[k+1]=INF; }
    k=0; for (let q=0;q<len;q++){ while(z[k+1]<q) k++; d[q]=(q-v[k])*(q-v[k])+f[v[k]]; } };
  for (let x=0;x<W;x++){ for(let y=0;y<H;y++) f[y]=g[y*W+x]; pass(H); for(let y=0;y<H;y++) g[y*W+x]=d[y]; }
  for (let y=0;y<H;y++){ const o=y*W; for(let x=0;x<W;x++) f[x]=g[o+x]; pass(W); for(let x=0;x<W;x++) g[o+x]=d[x]; }
  return g;
}
function edgeProcess(a, W, H, smooth, feather, shift){ // a: Uint8 alpha; radii in pixels of this grid
  let f=new Float32Array(W*H); for (let i=0;i<f.length;i++) f[i]=a[i];
  if (smooth>=0.5){ gauss(f,W,H,smooth/2); for (let i=0;i<f.length;i++) f[i]=Math.min(255,Math.max(0,(f[i]-127.5)*3+127.5)); }
  if (Math.abs(shift)>=0.5){
    const exp=shift>0, g=new Float32Array(W*H), R=Math.abs(shift);
    for (let i=0;i<g.length;i++) g[i] = ((f[i]>127)===exp) ? 0 : 1e20;
    edt2d(g,W,H);
    for (let i=0;i<g.length;i++){ const dd=Math.sqrt(g[i]); f[i] = exp ? Math.min(1,Math.max(0,R-dd+1))*255 : Math.min(1,Math.max(0,dd-R))*255; }
  }
  if (feather>=0.5) gauss(f,W,H,feather/2);
  const out=new Uint8Array(W*H); for (let i=0;i<out.length;i++) out[i]=Math.min(255,Math.max(0,Math.floor(dSnap(f[i])+dith32(i%W,(i/W)|0,9)))); // №246 dither: a wide feather without steps
  return out;
}
const edgeVal = (t,max) => Math.round(Math.sign(t)*max*t*t);
function edgeOpen(){
  if (!sel || xf || edge) return;
  const k=Math.min(1, 1024/Math.max(doc.w,doc.h)), sw=Math.max(1,Math.round(doc.w*k)), sh=Math.max(1,Math.round(doc.h*k));
  const c=mk(sw,sh), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='medium'; x.drawImage(sel.mask,0,0,sw,sh);
  const d=x.getImageData(0,0,sw,sh).data, small=new Uint8Array(sw*sh); for (let i=0;i<small.length;i++) small[i]=d[i*4+3];
  edge={k,sw,sh,small,t:{smooth:0,feather:0,shift:0}};
  $('#edgebar').hidden=false; updateSelBar(); edgeDraw(); edgePreview();
}
function edgeDraw(){ for (const [key,id] of [['smooth','edSmooth'],['feather','edFeather'],['shift','edShift']]){ edgeSl[key](); $('#'+id+'V').textContent=edgeVal(edge?edge.t[key]:0,EDGE_MAX[key])+' px'; } }
function edgePreview(){
  edgeRaf=0; if(!edge) return; const e=edge, t=e.t;
  const out=edgeProcess(e.small, e.sw, e.sh, edgeVal(t.smooth,EDGE_MAX.smooth)*e.k, edgeVal(t.feather,EDGE_MAX.feather)*e.k, edgeVal(t.shift,EDGE_MAX.shift)*e.k);
  if (!edgePrev || edgePrev.width!==e.sw || edgePrev.height!==e.sh) edgePrev=mk(e.sw,e.sh);
  const x=ctx2(edgePrev), id=x.createImageData(e.sw,e.sh), d=id.data;
  for (let i=0,j=0;i<out.length;i++,j+=4){ d[j]=235; d[j+1]=50; d[j+2]=50; d[j+3]=(255-out[i])*0.55; }
  x.putImageData(id,0,0); renderOverlay();
}
function edgeClose(){ edge=null; edgePrev=null; $('#edgebar').hidden=true; updateSelBar(); requestRender(); }
function edgeCancel(){ edgeClose(); }
async function edgeApply(){
  if (!edge || !sel) return edgeClose();
  const t=edge.t, sm=edgeVal(t.smooth,EDGE_MAX.smooth), fe=edgeVal(t.feather,EDGE_MAX.feather), sh=edgeVal(t.shift,EDGE_MAX.shift);
  if (!sm && !fe && !sh){ edgeClose(); return; }
  busy(true,'Обрабатываю край…'); await nextFrame();
  try{
    // work only around the selection: its box plus room for growth and blur
    const b=sel.box && sel.box.w ? sel.box : {x:0,y:0,w:doc.w,h:doc.h}, mg=Math.ceil(Math.max(0,sh)+fe*1.6+sm+4);
    const r=clipRect(b.x-mg,b.y-mg,b.w+2*mg,b.h+2*mg);
    const mx=ctx2(sel.mask,{willReadFrequently:true}), id=mx.getImageData(r.x,r.y,r.w,r.h), d=id.data, a=new Uint8Array(r.w*r.h);
    for (let i=0;i<a.length;i++) a[i]=d[i*4+3];
    const out=edgeProcess(a, r.w, r.h, sm, fe, sh);
    for (let i=0,j=0;i<out.length;i++,j+=4){ d[j]=d[j+1]=d[j+2]=255; d[j+3]=out[i]; }
    const before=snapshotSel(), nm=mk(doc.w,doc.h), nx=ctx2(nm); nx.drawImage(sel.mask,0,0); nx.clearRect(r.x,r.y,r.w,r.h); nx.putImageData(id,r.x,r.y);
    sel.mask=nm; sel.segs=null; sel.polys=[];
    edgeClose(); pushSelHist(before); updateSelBar(); requestRender(); busy(false);
    toast([sm&&'сглажено '+sm, fe&&'растушёвка '+fe, sh&&(sh>0?'расширено на ':'сужено на ')+Math.abs(sh)].filter(Boolean).join(', ')+' px',1800);
  }catch(err){ console.error(err); busy(false); edgeClose(); toast('Не получилось: '+(err.message||'не хватило памяти'),4000); }
}
const edgeSl={};
for (const [key,id,min] of [['smooth','edSmooth',0],['feather','edFeather',0],['shift','edShift',-1]]){
  edgeSl[key]=hslider($('#'+id), {min, max:1, get:()=>edge?edge.t[key]:0,
    set:v=>{ if(!edge) return; if (key==='shift' && Math.abs(v)<0.04) v=0; edge.t[key]=v; $('#'+id+'V').textContent=edgeVal(v,EDGE_MAX[key])+' px'; if(!edgeRaf) edgeRaf=requestAnimationFrame(edgePreview); }});
}
$('#lyHarm').onclick=()=>harmOpen(); $('#lyAdj').onclick=()=>adjMenu(); $('#edApply').onclick=edgeApply; $('#edCancel').onclick=edgeCancel;
$('#edReset').onclick=()=>{ if(!edge) return; edge.t={smooth:0,feather:0,shift:0}; edgeDraw(); edgePreview(); };
