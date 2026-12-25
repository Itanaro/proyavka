"use strict";
/* Проявка · js/retouch.js — ретушь: заплатка, штамп, удаление нейросетью, «Сдвинуть объект», осветлитель/затемнитель, заливка с учётом содержимого. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ retouch: seamless (Poisson) blending, patch, healing brush, clone stamp ============ */
let retouchCache=null, cloneSrc=null, cloneOff=null, clonePick=false, patchDrag=null, patchPrev=null, srcDrag=null;
function retouchSource(){
  const L=AL(), key=contentVer+'|'+(S.retouchAll?'all':L.id);
  if (retouchCache && retouchCache.key===key) return retouchCache.c;
  let c; if (S.retouchAll) c=flatten(1); else { c=mk(doc.w,doc.h); ctx2(c).drawImage(L.canvas,0,0); }
  retouchCache={key,c}; return c;
}
function setCloneSrc(x,y){ cloneSrc={x,y}; cloneOff=null; clonePick=false; if (S.tool==='clone'||S.tool==='heal') renderOpts(); toast('Источник задан. Теперь рисуй карандашом',1600); renderOverlay(); }
/* membrane solver: f holds D−S on known pixels; fills unknown ones with a smooth (harmonic) interpolation. coarse-to-fine, 4 channels interleaved */
function solveMembrane(f, known, W, H){
  const N=W*H;
  let anyK=false, anyU=false; for (let i=0;i<N;i++){ if(known[i]) anyK=true; else anyU=true; }
  if (!anyU) return; if (!anyK){ f.fill(0); return; }
  const relax=(iters)=>{ for (let it=0; it<iters; it++) for (let par=0; par<2; par++) for (let y=0;y<H;y++){ for (let x=(y+par)&1; x<W; x+=2){ const i=y*W+x; if (known[i]) continue;
      let n=0, a0=0,a1=0,a2=0,a3=0;
      if (x>0){ const j=(i-1)*4; a0+=f[j];a1+=f[j+1];a2+=f[j+2];a3+=f[j+3]; n++; }
      if (x<W-1){ const j=(i+1)*4; a0+=f[j];a1+=f[j+1];a2+=f[j+2];a3+=f[j+3]; n++; }
      if (y>0){ const j=(i-W)*4; a0+=f[j];a1+=f[j+1];a2+=f[j+2];a3+=f[j+3]; n++; }
      if (y<H-1){ const j=(i+W)*4; a0+=f[j];a1+=f[j+1];a2+=f[j+2];a3+=f[j+3]; n++; }
      const j=i*4; f[j]=a0/n; f[j+1]=a1/n; f[j+2]=a2/n; f[j+3]=a3/n; } } };
  if (W<=6 || H<=6 || N<=64){ let m=[0,0,0,0],c=0; for(let i=0;i<N;i++) if(known[i]){ for(let k=0;k<4;k++) m[k]+=f[i*4+k]; c++; }
    for (let i=0;i<N;i++) if(!known[i]) for(let k=0;k<4;k++) f[i*4+k]=m[k]/c; relax(200); return; }
  const w2=(W+1)>>1, h2=(H+1)>>1, f2=new Float32Array(w2*h2*4), k2=new Uint8Array(w2*h2), cnt=new Float32Array(w2*h2);
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x; if(!known[i]) continue; const c=(y>>1)*w2+(x>>1); for(let k=0;k<4;k++) f2[c*4+k]+=f[i*4+k]; cnt[c]++; }
  for (let c=0;c<w2*h2;c++) if (cnt[c]){ k2[c]=1; for(let k=0;k<4;k++) f2[c*4+k]/=cnt[c]; }
  solveMembrane(f2,k2,w2,h2);
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x; if(known[i]) continue;
    // bilinear from the coarse grid
    const gx=Math.min(w2-1,Math.max(0,(x-0.5)/2)), gy=Math.min(h2-1,Math.max(0,(y-0.5)/2)), x0=Math.floor(gx), y0=Math.floor(gy), x1=Math.min(w2-1,x0+1), y1=Math.min(h2-1,y0+1), tx=gx-x0, ty=gy-y0;
    for (let k=0;k<4;k++){ const a=f2[(y0*w2+x0)*4+k], b=f2[(y0*w2+x1)*4+k], c=f2[(y1*w2+x0)*4+k], d=f2[(y1*w2+x1)*4+k]; f[i*4+k]=(a*(1-tx)+b*tx)*(1-ty)+(c*(1-tx)+d*tx)*ty; } }
  relax(N>400000?12:20);
}
/* S, D: RGBA of the same region; M: 0..255 how much of the region gets replaced. returns S with D's colour and light carried in from the border */
function seamless(Sd, Dd, M, W, H){
  const N=W*H, f=new Float32Array(N*4), known=new Uint8Array(N);
  for (let i=0;i<N;i++) if (M[i]<=10){ known[i]=1; const j=i*4; f[j]=Dd[j]-Sd[j]; f[j+1]=Dd[j+1]-Sd[j+1]; f[j+2]=Dd[j+2]-Sd[j+2]; f[j+3]=Dd[j+3]-Sd[j+3]; }
  solveMembrane(f, known, W, H);
  const out=new Uint8ClampedArray(N*4); for (let j=0;j<N*4;j++) out[j]=Sd[j]+f[j];
  return out;
}
function regionPixels(src, rx, ry, w, h){ const c=mk(w,h), x=ctx2(c,{willReadFrequently:true}); x.drawImage(src,-rx,-ry); return x.getImageData(0,0,w,h).data; }
function destPixels(r){ return S.retouchAll ? ctx2(compositeRegion(r,r.w,r.h),{willReadFrequently:true}).getImageData(0,0,r.w,r.h).data : regionPixels(AL().canvas, r.x, r.y, r.w, r.h); }
function healRegion(rx, r, c){ // rx: ctx of region canvas holding the stroke alpha; becomes blended pixels with that alpha
  const id=rx.getImageData(0,0,r.w,r.h), d=id.data, N=r.w*r.h, M=new Uint8Array(N); for (let i=0;i<N;i++) M[i]=d[i*4+3];
  const Sd=regionPixels(c.src, r.x+c.ox, r.y+c.oy, r.w, r.h), Dd=destPixels(r), out=seamless(Sd,Dd,M,r.w,r.h);
  for (let i=0;i<N;i++){ const j=i*4; d[j]=out[j]; d[j+1]=out[j+1]; d[j+2]=out[j+2]; d[j+3]=Math.round(M[i]*out[j+3]/255); }
  rx.putImageData(id,0,0);
}
/* patch: drag the selection onto a clean area; the selected spot takes that texture, blended into its surroundings */
const t_patchLasso = () => activeTool==='patch' && !!lassoPts;
function selAlphaAt(x,y){ if(!sel) return 0; x=Math.floor(x); y=Math.floor(y); if(x<0||y<0||x>=doc.w||y>=doc.h) return 0; return ctx2(sel.mask,{willReadFrequently:true}).getImageData(x,y,1,1).data[3]; }
function patchDown(p){
  const [x,y]=toDoc(...p);
  if (!sel || selAlphaAt(x,y)<20){ lassoPts=[[x,y]]; return; } // no selection under the pen: draw one, like the lasso
  if (!pixelOnly()) { toolPtr=null; return; }
  if (!S.retouchAll && !shown(AL())){ toast('Слой скрыт'); toolPtr=null; return; }
  const b=sel.box&&sel.box.w?sel.box:{x:0,y:0,w:doc.w,h:doc.h};
  let src; try{ src=retouchSource(); }catch(e){ toast('Не хватает памяти'); toolPtr=null; return; }
  const k=Math.min(1, 700/Math.max(b.w,b.h)), pw=Math.max(1,Math.round(b.w*k)), ph=Math.max(1,Math.round(b.h*k));
  const selMask=sel.mask, mk_=mk(pw,ph); ctx2(mk_).drawImage(selMask,b.x,b.y,b.w,b.h,0,0,pw,ph);
  const Mh=ctx2(mk_,{willReadFrequently:true}).getImageData(0,0,pw,ph).data;
  // small grid for the colour/light correction: region with a margin, so the border ring exists
  const mg=Math.max(4,Math.round(Math.max(b.w,b.h)*0.04)), rb=clipRect(b.x-mg,b.y-mg,b.w+2*mg,b.h+2*mg), ks=Math.min(1,150/Math.max(rb.w,rb.h)), sw=Math.max(4,Math.round(rb.w*ks)), sh=Math.max(4,Math.round(rb.h*ks));
  const ms=mk(sw,sh); ctx2(ms).drawImage(sel.mask,rb.x,rb.y,rb.w,rb.h,0,0,sw,sh);
  const Msd=ctx2(ms,{willReadFrequently:true}).getImageData(0,0,sw,sh).data, Ms=new Uint8Array(sw*sh); for(let i=0;i<Ms.length;i++) Ms[i]=Msd[i*4+3];
  const dc=S.retouchAll ? compositeRegion(rb,sw,sh) : (()=>{ const c=mk(sw,sh); ctx2(c).drawImage(AL().canvas,rb.x,rb.y,rb.w,rb.h,0,0,sw,sh); return c; })();
  const Ds=ctx2(dc,{willReadFrequently:true}).getImageData(0,0,sw,sh).data;
  patchDrag={x0:x,y0:y,dx:0,dy:0,b,src,k,pw,ph,mask:mk_,Mh,rb,sw,sh,Ms,Ds,selMask}; patchPrev=mk(pw,ph); patchPreview();
}
function patchMove(p){ if(lassoPts){ const q=toDoc(...p), l=lassoPts[lassoPts.length-1]; if(Math.hypot(q[0]-l[0],q[1]-l[1])*view.s>2) lassoPts.push(q); return; }
  if(!patchDrag) return; const [x,y]=toDoc(...p); patchDrag.dx=x-patchDrag.x0; patchDrag.dy=y-patchDrag.y0; patchPreview(); }
let patchRaf=0;
function patchPreview(){ if(!patchRaf) patchRaf=requestAnimationFrame(patchPreviewNow); }
function patchPreviewNow(){
  patchRaf=0; const P=patchDrag; if(!P||!patchPrev) return;
  const x=ctx2(patchPrev,{willReadFrequently:true}); x.globalCompositeOperation='source-over'; x.clearRect(0,0,P.pw,P.ph);
  x.drawImage(P.src, P.b.x+P.dx, P.b.y+P.dy, P.b.w, P.b.h, 0,0,P.pw,P.ph);
  const id=x.getImageData(0,0,P.pw,P.ph), d=id.data;
  // correction field on the small grid, then added to the sharp donor
  const sc=mk(P.sw,P.sh), sx=ctx2(sc,{willReadFrequently:true}); sx.drawImage(P.src, P.rb.x+P.dx, P.rb.y+P.dy, P.rb.w, P.rb.h, 0,0,P.sw,P.sh);
  const Ss=sx.getImageData(0,0,P.sw,P.sh).data, out=seamless(Ss,P.Ds,P.Ms,P.sw,P.sh);
  const fx=(P.b.x-P.rb.x)/P.rb.w*P.sw, fy=(P.b.y-P.rb.y)/P.rb.h*P.sh, fsx=P.b.w/P.rb.w*P.sw/P.pw, fsy=P.b.h/P.rb.h*P.sh/P.ph;
  for (let y=0;y<P.ph;y++){ const gy=Math.min(P.sh-1,Math.max(0,fy+(y+0.5)*fsy-0.5)), y0=gy|0, y1=Math.min(P.sh-1,y0+1), ty=gy-y0;
    for (let xx=0;xx<P.pw;xx++){ const j=(y*P.pw+xx)*4, a=P.Mh[j+3]; if(!a){ d[j+3]=0; continue; }
      const gx=Math.min(P.sw-1,Math.max(0,fx+(xx+0.5)*fsx-0.5)), x0=gx|0, x1=Math.min(P.sw-1,x0+1), tx=gx-x0;
      for (let k=0;k<3;k++){ const q=(i)=>out[i*4+k]-Ss[i*4+k];
        const v=(q(y0*P.sw+x0)*(1-tx)+q(y0*P.sw+x1)*tx)*(1-ty)+(q(y1*P.sw+x0)*(1-tx)+q(y1*P.sw+x1)*tx)*ty; d[j+k]=d[j+k]+v; }
      d[j+3]=a; } }
  x.putImageData(id,0,0); renderOverlay();
}
async function patchUp(){
  if (lassoPts){ const pts=lassoPts; lassoPts=null; if (pts.length<3){ if (sel) quickDeselect(); return; } if (pts.length>=3){ const m=S.selMode; S.selMode='new'; applySelPoly(pts); S.selMode=m; toast('Теперь потяни выделение на чистое место',2000); } return; }
  const P=patchDrag; patchDrag=null; if(!P){ return; }
  setTimeout(()=>{ retouchCache=null; }, 0);
  patchPrev=null; renderOverlay();
  const dx=Math.round(P.dx), dy=Math.round(P.dy); if (Math.hypot(dx,dy)*view.s<6){ requestRender(); return; }
  busy(true,'Ставлю заплатку…'); await nextFrame();
  try{
    const r=clipRect(P.b.x-6,P.b.y-6,P.b.w+12,P.b.h+12), N=r.w*r.h;
    const Md=regionPixels(P.selMask,r.x,r.y,r.w,r.h), M=new Uint8Array(N); for(let i=0;i<N;i++) M[i]=Md[i*4+3]; // the mask the drag started with (an undo meanwhile may have cleared sel)
    const Sd=regionPixels(P.src, r.x+dx, r.y+dy, r.w, r.h), Dd=destPixels(r), out=seamless(Sd,Dd,M,r.w,r.h);
    const res=new ImageData(r.w,r.h), d=res.data;
    if (S.retouchAll){
      for (let i=0;i<N;i++){ const j=i*4; d[j]=out[j]; d[j+1]=out[j+1]; d[j+2]=out[j+2]; d[j+3]=Math.round(M[i]*out[j+3]/255); }
      const L=newLayer('Заплатка'); L.ctx.putImageData(res,r.x,r.y); insertLayer(L, doc.active+1, 'Заплатка — на новом слое');
    } else {
      const L=AL(), before=grabH(L.canvas,r);
      for (let i=0;i<N;i++){ const j=i*4, a=M[i]/255; for (let k=0;k<4;k++) d[j+k]=Dd[j+k]+(out[j+k]-Dd[j+k])*a; }
      L.ctx.putImageData(res,r.x,r.y); pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); toast('Заплатка поставлена',1000);
    }
    markDirty(); requestRender();
  }catch(err){ console.error(err); toast('Заплатка не получилась: '+(err.message||'ошибка'),4000); }
  busy(false);
}
function retouchOverlay(cur){
  if (patchDrag && patchPrev){ const P=patchDrag, m=viewM();
    ox.save(); ox.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); ox.drawImage(patchPrev,P.b.x,P.b.y,P.b.w,P.b.h); ox.restore(); ox.setTransform(dpr,0,0,dpr,0,0);
    if (sel && sel.outline){ ox.beginPath(); for (const ln of sel.outline){ const q=(i)=>toScr(ln[i]+P.dx, ln[i+1]+P.dy); let a=q(0); ox.moveTo(a[0],a[1]); for(let i=2;i<ln.length;i+=2){ a=q(i); ox.lineTo(a[0],a[1]); } }
      ox.setLineDash([6,4]); ox.strokeStyle='#000'; ox.lineWidth=2.5; ox.stroke(); ox.strokeStyle=cssVar('--accent'); ox.lineWidth=1.3; ox.stroke(); ox.setLineDash([]); } }
  if ((S.tool==='clone'||S.tool==='heal') && cloneSrc){
    let sx=cloneSrc.x, sy=cloneSrc.y;
    if (stroke && stroke.clone && stroke.sm){ sx=stroke.sm[0]+stroke.clone.ox; sy=stroke.sm[1]+stroke.clone.oy; }
    const [a,b]=toScr(sx,sy), r=srcRadius(), acc=cssVar('--accent');
    ox.beginPath(); ox.arc(a,b,r,0,Math.PI*2); ox.strokeStyle='rgba(0,0,0,.65)'; ox.lineWidth=4; ox.stroke(); ox.strokeStyle=acc; ox.lineWidth=2; ox.stroke();
    ox.beginPath(); ox.moveTo(a-7,b); ox.lineTo(a+7,b); ox.moveTo(a,b-7); ox.lineTo(a,b+7); ox.strokeStyle='rgba(0,0,0,.7)'; ox.lineWidth=3; ox.stroke(); ox.strokeStyle='#fff'; ox.lineWidth=1.2; ox.stroke();
    if (!stroke){ // grab knob
      const kx=a+r*0.7071, ky=b+r*0.7071; ox.beginPath(); ox.arc(kx,ky,6,0,Math.PI*2); ox.fillStyle=acc; ox.fill(); ox.strokeStyle='#000'; ox.lineWidth=1; ox.stroke(); }
    if (srcDrag) drawLoupe(sx,sy,a,b);
  }
}
function srcRadius(){ return Math.max(18, curSize()/2*view.s); }
function srcHit(p){ const [a,b]=toScr(cloneSrc.x,cloneSrc.y); return Math.hypot(p[0]-a,p[1]-b) <= srcRadius()+12; }
function drawLoupe(sx,sy,a,b){ // magnified view of the source spot, placed away from the pen
  const R=70, zoom=Math.max(4, 4*view.s), half=R/zoom, src=retouchCache&&retouchCache.c; if(!src) return;
  const W=oc.width/dpr, H=oc.height/dpr; let lx=a-R-40, ly=b-R-40; if (lx<R+8) lx=a+R+40; if (ly<R+8) ly=b+R+40; lx=clamp(lx,R+8,W-R-8); ly=clamp(ly,R+8,H-R-8);
  ox.save(); ox.beginPath(); ox.arc(lx,ly,R,0,Math.PI*2); ox.fillStyle='#000'; ox.fill(); ox.clip();
  ox.imageSmoothingEnabled = zoom<8; ox.drawImage(src, sx-half, sy-half, half*2, half*2, lx-R, ly-R, R*2, R*2); ox.restore();
  ox.beginPath(); ox.arc(lx,ly,R,0,Math.PI*2); ox.strokeStyle=cssVar('--accent'); ox.lineWidth=2.5; ox.stroke();
  const rr=Math.max(3, curSize()/2*zoom); ox.beginPath(); ox.arc(lx,ly,Math.min(rr,R-4),0,Math.PI*2); ox.moveTo(lx-8,ly); ox.lineTo(lx+8,ly); ox.moveTo(lx,ly-8); ox.lineTo(lx,ly+8);
  ox.strokeStyle='rgba(0,0,0,.7)'; ox.lineWidth=3; ox.stroke(); ox.strokeStyle='#fff'; ox.lineWidth=1.2; ox.stroke();
}
/* ============ removal: neural (MI-GAN, on device) and content-aware (PatchMatch) ============ */
let miganSess=null, miganLoading=null, inpaintBusy=false;
/* ---- all neural networks live in one disposable worker ("ML compartment"). After a pause it is closed
   and Safari gets every byte of its memory back; the next use quietly reopens it from the local model cache. ---- */
const ML_IDLE_MS=40000;
const ML_WORKER=`let sessions={}, inited=false;
onmessage=async e=>{ const m=e.data;
  try{
    if(m.type==='init'){ if(!inited){ importScripts(m.ortUrl); ort.env.wasm.numThreads=1; ort.env.wasm.proxy=false; ort.env.wasm.wasmPaths={mjs:m.mjs}; ort.env.wasm.wasmBinary=m.wasm; inited=true; } postMessage({id:m.id}); }
    else if(m.type==='load'){ let sess=null, ep='wasm';
      if(m.gpu && self.navigator && navigator.gpu){ try{ sess=await ort.InferenceSession.create(m.model,{executionProviders:['webgpu'],graphOptimizationLevel:'all'}); ep='webgpu'; }catch(_){ sess=null; } }
      if(!sess) sess=await ort.InferenceSession.create(m.model,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
      sessions[m.name]=sess; postMessage({id:m.id, inputNames:sess.inputNames, outputNames:sess.outputNames, ep}); }
    else if(m.type==='drop'){ const s=sessions[m.name]; if(s){ try{ await s.release(); }catch(_){ } delete sessions[m.name]; } postMessage({id:m.id}); }
    else if(m.type==='run'){ const sess=sessions[m.name], feeds={};
      for(const k in m.feeds){ const f=m.feeds[k]; feeds[k]=new ort.Tensor(f.type,f.data,f.dims); }
      const r=await sess.run(feeds), out={}, tr=[];
      for(const k in r){ const t=r[k]; let d=(t.location&&t.location!=='cpu')?await t.getData():t.data; out[k]={type:t.type,data:d,dims:Array.from(t.dims)}; tr.push(d.buffer); }
      postMessage({id:m.id,out},tr); }
  }catch(err){ postMessage({id:m.id, err:String(err&&err.message||err)}); } };`;
const ML={w:null, ready:null, sess:{}, T:null, pending:new Map(), seq:0, broken:false};
function mlCall(msg, transfer){ return new Promise((res,rej)=>{ const id=++ML.seq; ML.pending.set(id,{res,rej}); ML.w.postMessage(Object.assign({},msg,{id}), transfer||[]); }); }
function mlClose(){
  clearTimeout(ML.T); if (ML.w) ML.w.terminate(); ML.w=null; ML.ready=null; ML.sess={};
  for (const p of ML.pending.values()) p.rej(new Error('closed')); ML.pending.clear();
  // sessions that pointed into the worker are gone; the SAM picture embedding stays (it lives here)
  segSess=null; samEnc=null; samDec=null;
}
function mlIdle(){ clearTimeout(ML.T); const heavy = doc && memMB()>220; // big document: give the memory back sooner
  ML.T=setTimeout(()=>{ if(!ML.pending.size) mlClose(); }, heavy ? 12000 : ML_IDLE_MS); }
async function mlWorker(){
  clearTimeout(ML.T); if (!ML.w) trimHistory(histLimit()/1048576);
  if (ML.ready) return ML.ready;
  ML.ready=(async()=>{
    const rt=await downloadAll(MODELS.runtime,'Готовлю нейросети'); const wasm=joinParts(rt).buffer;
    const w=new Worker(URL.createObjectURL(new Blob([ML_WORKER],{type:'text/javascript'})));
    w.onmessage=e=>{ const p=ML.pending.get(e.data.id); if(!p) return; ML.pending.delete(e.data.id); e.data.err ? p.rej(new Error(e.data.err)) : p.res(e.data); };
    w.onerror=e=>{ const err=new Error(e.message||'worker'); for (const p of ML.pending.values()) p.rej(err); ML.pending.clear(); };
    ML.w=w;
    await mlCall({type:'init', ortUrl:new URL('vendor/ort.min.js',location.href).href, mjs:new URL('vendor/ort-wasm-simd-threaded.jsep.mjs',location.href).href, wasm},[wasm]);
    return w;
  })();
  try{ return await ML.ready; }catch(e){ if(ML.w) ML.w.terminate(); ML.w=null; ML.ready=null; throw e; }
}
function mlProxy(name, info){
  return { inputNames:info.inputNames, outputNames:info.outputNames, __ep:info.ep,
    async run(feeds){
      clearTimeout(ML.T); const f={}, tr=[];
      for (const k in feeds){ const t=feeds[k], data=t.data.slice(); f[k]={type:t.type, data, dims:Array.from(t.dims)}; tr.push(data.buffer); }
      try{ return (await mlCall({type:'run', name, feeds:f}, tr)).out; } finally{ mlIdle(); } } };
}
/* ---- the same networks on the home PC (through the bridge): Safari keeps its memory, the PC does the work ---- */
const PC={alive:null, at:0, sess:{}, failAt:0};
const TA={float32:Float32Array, uint8:Uint8Array, int32:Int32Array, int64:BigInt64Array, bool:Uint8Array, float16:Uint16Array, int8:Int8Array};
async function pcML(){
  if (!sdBase() || genCfg.pcML===false) return false;
  if (Date.now()-PC.failAt<60000) return false;
  if (PC.alive!==null && Date.now()-PC.at<60000) return PC.alive;
  try{ const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),2500);
    const j=await (await fetch(sdBase()+'/bridge/ping',{signal:ctl.signal, cache:'no-store'})).json(); clearTimeout(T); PC.alive=!!j.ml; PC.caps=j; }
  catch(e){ PC.alive=false; }
  PC.at=Date.now(); return PC.alive;
}
async function pcSession(name){
  if (PC.sess[name]) return PC.sess[name];
  busy(true,'Готовлю нейросеть на компьютере…'); await nextFrame();
  const r=await fetch(sdBase()+'/proyavka/meta/'+name,{cache:'no-store'}); const m=await r.json(); if (!r.ok) throw new Error(m.error||('http '+r.status));
  const sess={ inputNames:m.inputs, outputNames:m.outputs, __ep:'pc',
    async run(feeds){
      const head={feeds:{}}, parts=[];
      for (const k in feeds){ const t=feeds[k], d=t.data, b=new Uint8Array(d.buffer, d.byteOffset, d.byteLength); head.feeds[k]={type:t.type, dims:Array.from(t.dims), len:b.byteLength}; parts.push(b); }
      const hb=new TextEncoder().encode(JSON.stringify(head)), len=new Uint8Array(4); new DataView(len.buffer).setUint32(0,hb.length,true);
      const res=await fetch(sdBase()+'/proyavka/ort/'+name,{method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:new Blob([len,hb,...parts])});
      const buf=await res.arrayBuffer(); if (!res.ok){ let e='ошибка'; try{ e=JSON.parse(new TextDecoder().decode(buf)).error; }catch(_){ } throw new Error('ПК: '+e); }
      const hl=new DataView(buf).getUint32(0,true), h=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,hl))); let off=4+hl; const out={};
      // an ordered list: names like «1890» would jump ahead in a JS object and the bytes would land in the wrong tensor
      for (const t of h.out){ const C=TA[t.type]||Float32Array; out[t.name]={type:t.type, dims:t.dims, data:new C(buf.slice(off, off+t.len))}; off+=t.len; }
      return out; } };
  PC.sess[name]=sess; return sess;
}
// returns a session-like object; models load from the local cache, so reopening after an idle close is fast
async function mlSession(name, files, label, gpu){
  if (!window.ort) await loadScript('vendor/ort.min.js'); // callers build ort.Tensor feeds either way
  if (await pcML()){
    try{ return await pcSession(name); }
    catch(e){ console.warn('PC model failed, using the iPad', e); PC.failAt=Date.now(); PC.sess={}; toast('Компьютер не взял нейросеть ('+e.message+') — считаю на iPad',3200); }
  }
  if (!window.ort) await loadScript('vendor/ort.min.js');
  if (!ML.broken){
    try{
      await mlWorker();
      if (ML.sess[name]) return ML.sess[name];
      const parts=await downloadAll(files,label); const model=joinParts(parts);
      busy(true,'Готовлю нейросеть…'); await nextFrame();
      const info=await mlCall({type:'load', name, model, gpu:!!gpu},[model.buffer]);
      ML.sess[name]=mlProxy(name, info); mlIdle(); return ML.sess[name];
    }catch(e){ if (e.message==='cancel' || e.message==='stall' || /fetch|network|Load failed/i.test(e.message)) throw e;
      console.warn('ML worker failed, main thread fallback', e); memNote('нейросети в отсеке не запустились: '+e.message); mlClose(); ML.broken=true; }
  }
  const parts=await ensureOrt(files,label); busy(true,'Готовлю нейросеть…'); await nextFrame();
  return await makeSession(joinParts(parts), gpu);
}
async function mlDropGPU(){ // encoder misbehaved on the GPU: reload it on the CPU
  if (ML.w && ML.sess.sam_enc){ try{ await mlCall({type:'drop', name:'sam_enc'}); }catch(_){ } delete ML.sess.sam_enc; }
  samEnc=await (async()=>{ const p=await downloadAll(MODELS.sam_enc,'Перезапускаю модель'); const m=joinParts(p);
    if (ML.w){ const info=await mlCall({type:'load', name:'sam_enc', model:m, gpu:false},[m.buffer]); return ML.sess.sam_enc=mlProxy('sam_enc',info); }
    return await makeSession(m,false); })();
}
async function miganRun(img, msk, w, h){
  const sess=await loadMigan();
  const res=await sess.run({image:new ort.Tensor('uint8',img,[1,3,h,w]), mask:new ort.Tensor('uint8',msk,[1,1,h,w])});
  return res[sess.outputNames[0]].data;
}
async function loadMigan(){
  if (miganLoading) return miganLoading;
  miganLoading=(async()=>{ busy(true,'Загружаю нейросеть удаления…'); await nextFrame();
    return await mlSession('migan', MODELS.migan, 'Загружаю нейросеть удаления', false); })();
  try{ return await miganLoading; } finally{ miganLoading=null; }
}
// hole: Uint8 0..255 over region r. returns generated RGBA (r-sized) — only meaningful inside the hole
/* №125 film grain back into a generated patch: the network paints it smooth, the photo around has grain.
   Measure the fine noise in a ring around the hole, add the missing part as matching grain inside the hole. */
function distOut(m, W, H, on){ const g=new Float32Array(W*H); for (let i=0;i<g.length;i++) g[i]=on(m[i])?0:1e20; edt2d(g,W,H); for (let i=0;i<g.length;i++) g[i]=Math.sqrt(g[i]); return g; }
function regrain(D, G, hole, W, H){ // D original RGBA, G generated RGBA (changed in place), hole: Uint8 0/1
  // №126: only around the hole (its box + the donor ring + blur margin) — a long stroke over the whole picture won't eat the iPad's memory
  let x0=W,y0=H,x1=-1,y1=-1; for (let y=0;y<H;y++){ const o=y*W; for (let x=0;x<W;x++) if (hole[o+x]){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } }
  if (x1<0) return G; const M=76; x0=Math.max(0,x0-M); y0=Math.max(0,y0-M); x1=Math.min(W-1,x1+M); y1=Math.min(H-1,y1+M);
  const w=x1-x0+1, h=y1-y0+1, N=w*h, sub=(A,k)=>{ const o=new (A.constructor)(N*k); for (let y=0;y<h;y++) o.set(A.subarray(((y+y0)*W+x0)*k, ((y+y0)*W+x0+w)*k), y*w*k); return o; };
  const d4=sub(D,4), g4=sub(G,4), hs=sub(hole,1), g0=g4.slice(), em=edgeMap(g4, w, h);
  regrainReal(d4, g4, hs, w, h, em) || regrain0(d4, g4, hs, w, h, em);
  /* №169 contours: where the patch runs along an edge (a finger against its shadow), the network's own pixels stay —
     the de-speckle blur, colour calming and carried grain smeared the contour («палец поплыл»). Flat skin — as in №149. */
  for (let i=0;i<N;i++) if (hs[i]){ let t=(EDGE_HI-em[i])/(EDGE_HI-EDGE_LO); t=t<0?0:t>1?1:t; t=t*t*(3-2*t);
    if (t<1) for (let c=0;c<3;c++) g4[i*4+c]=g0[i*4+c]+(g4[i*4+c]-g0[i*4+c])*t; }
  for (let y=0;y<h;y++) G.set(g4.subarray(y*w*4, (y+1)*w*4), ((y+y0)*W+x0)*4);
  return G;
}
/* №149 grain from the photo itself, not made up: the network's patch loses its own fine texture (it painted coarse speckle and
   colour blotches — «dirty, grain bigger than around»), and real grain is carried in from the skin around the hole in small
   soft-edged pieces (edges and details around are skipped). Colour inside the patch is smoothed — no coloured dirt.
   Returns false when there's too little clean surface around — then the old synthetic grain (regrain0) does it. */
const EDGE_LO=2.5, EDGE_HI=6; // №169 contour strength (brightness step per pixel after a light blur): below LO — surface, above HI — edge
function edgeMap(G, W, H){ const N=W*H, L=new Float32Array(N), e=new Float32Array(N);
  for (let i=0;i<N;i++) L[i]=(G[i*4]+G[i*4+1]+G[i*4+2])/3; gauss(L,W,H,1.5);
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x, xa=x>0?i-1:i, xb=x<W-1?i+1:i, ya=y>0?i-W:i, yb=y<H-1?i+W:i;
    const gx=(L[xb]-L[xa])/((xb-xa)||1), gy=(L[yb]-L[ya])/(((yb-ya)/W)||1); e[i]=Math.sqrt(gx*gx+gy*gy); }
  return gauss(e,W,H,1.0); }
function regrainReal(D, G, hole, W, H, em){
  const N=W*H, SB=2.0, dd=distOut(hole,W,H,v=>v>0);
  const lp=(src,s)=>{ const o=[]; for (let c=0;c<3;c++){ const f=new Float32Array(N); for (let i=0;i<N;i++) f[i]=src[i*4+c]; o.push(gauss(f,W,H,s)); } return o; };
  const bo=lp(D,SB), ho=[0,1,2].map(c=>{ const f=bo[c]; for (let i=0;i<N;i++) f[i]=D[i*4+c]-f[i]; return f; }); // the photo's own grain
  const donor=new Uint8Array(N), E=new Float32Array(N);
  const BM=8; for (let y=BM;y<H-BM;y++) for (let x=BM;x<W-BM;x++){ const i=y*W+x; if (dd[i]>4 && dd[i]<=48 && D[i*4+3]>200) donor[i]=1; }
  for (let i=0;i<N;i++) E[i]=ho[0][i]*ho[0][i]+ho[1][i]*ho[1][i]+ho[2][i]*ho[2][i]; gauss(E,W,H,4);
  if (em) for (let i=0;i<N;i++) if (donor[i] && em[i]>=EDGE_LO) donor[i]=0; // №169 contours nearby are not grain
  let cnt=0; for (let i=0;i<N;i++) cnt+=donor[i]; if (cnt<256) return false;
  const stp=Math.max(1,Math.floor(cnt/20000)), smp=[]; let q=0; for (let i=0;i<N;i++) if (donor[i] && (q++%stp)===0) smp.push(E[i]);
  smp.sort((a,b)=>a-b); const lim=2.2*smp[smp.length>>1];
  for (let i=0;i<N;i++) if (donor[i] && E[i]>=lim) donor[i]=0; // edges, jewellery, seams: not grain
  /* №221 pieces shrink until they fit: near hair, glasses, a face edge the clean skin around a small stroke comes in narrow strips,
     24 px pieces found no place (cen 0) and the old made-up colour grain (regrain0) went in — the coloured dirt on a cheek.
     Grain is 1–3 px, so 16/12/8 px pieces carry it just as well. */
  const cd=distOut(donor,W,H,v=>!v); let P=0, cen=null;
  for (const p of [24,16,12,8]){ const c=[]; for (let i=0;i<N;i++) if (cd[i]>p*0.72) c.push(i); if (c.length>=20){ P=p; cen=c; break; } }
    if (!cen) return false;
  const hP=P>>1;
  const win=new Float32Array(P*P); for (let y=0;y<P;y++) for (let x=0;x<P;x++) win[y*P+x]=Math.sin(Math.PI*(y+1)/(P+1))*Math.sin(Math.PI*(x+1)/(P+1));
  const acc=[new Float32Array(N),new Float32Array(N),new Float32Array(N)], ws=new Float32Array(N), R=rngSeed(149);
  let hx0=W,hy0=H,hx1=-1,hy1=-1; for (let y=0;y<H;y++) for (let x=0;x<W;x++) if (hole[y*W+x]){ if(x<hx0)hx0=x; if(x>hx1)hx1=x; if(y<hy0)hy0=y; if(y>hy1)hy1=y; }
  for (let ty=hy0-hP; ty<=hy1; ty+=hP) for (let tx=hx0-hP; tx<=hx1; tx+=hP){
    const a0=Math.max(0,ty), a1=Math.min(H,ty+P), b0=Math.max(0,tx), b1=Math.min(W,tx+P); if (a0>=a1 || b0>=b1) continue;
    let need=false; for (let y=a0;y<a1&&!need;y++) for (let x=b0;x<b1;x++) if (hole[y*W+x]){ need=true; break; }
    if (!need) continue;
    const k=cen[Math.floor(R()*cen.length)], sy=Math.floor(k/W)-hP, sx=k%W-hP;
    for (let y=a0;y<a1;y++) for (let x=b0;x<b1;x++){ const wv=win[(y-ty)*P+(x-tx)], i=y*W+x, j=(sy+y-ty)*W+(sx+x-tx);
      acc[0][i]+=wv*ho[0][j]; acc[1][i]+=wv*ho[1][j]; acc[2][i]+=wv*ho[2][j]; ws[i]+=wv*wv; }
  }
  // the patch without its own speckle; colour calmed, brightness kept
  const bg=lp(G,SB), Lb=new Float32Array(N); for (let i=0;i<N;i++) Lb[i]=(bg[0][i]+bg[1][i]+bg[2][i])/3;
  for (let c=0;c<3;c++){ const f=bg[c]; for (let i=0;i<N;i++) f[i]-=Lb[i]; gauss(f,W,H,3); }
  for (let i=0;i<N;i++) if (hole[i]){ const n=1/Math.sqrt(Math.max(ws[i],1e-6)); for (let c=0;c<3;c++) G[i*4+c]=Lb[i]+bg[c][i]+acc[c][i]*n; }
  return true;
}
function regrain0(D, G, hole, W, H, em){
  const N=W*H, dd=distOut(hole,W,H,v=>v>0);
  /* №221 the last resort got calmer: the patch's own colour blotches are smoothed (brightness kept, as in regrainReal),
     contours in the ring don't count as grain, and the made-up grain is nearly grey — its separate colour noise per channel
     was the green-red dirt on skin. */
  { const bl=[0,1,2].map(c=>{ const f=new Float32Array(N); for (let i=0;i<N;i++) f[i]=G[i*4+c]; return gauss(f,W,H,1.5); }), Lb=new Float32Array(N);
    for (let i=0;i<N;i++) Lb[i]=(bl[0][i]+bl[1][i]+bl[2][i])/3;
    for (let c=0;c<3;c++){ const f=bl[c]; for (let i=0;i<N;i++) f[i]-=Lb[i]; gauss(f,W,H,3); }
    for (let i=0;i<N;i++) if (hole[i]) for (let c=0;c<3;c++) G[i*4+c]=Lb[i]+bl[c][i]; }
  const hp=(src)=>{ const o=[]; for (let c=0;c<3;c++){ const f=new Float32Array(N); for (let i=0;i<N;i++) f[i]=src[i*4+c]; const b=gauss(Float32Array.from(f),W,H,1.2); for (let i=0;i<N;i++) f[i]-=b[i]; o.push(f); } return o; };
  const ho=hp(D), hg=hp(G), add=[0,0,0];
  for (let c=0;c<3;c++){ let so=0,no=0,sg=0,ng=0;
    for (let i=0;i<N;i++){ const d=dd[i]; if (d>2 && d<=14 && D[i*4+3]>200 && !(em && em[i]>=EDGE_LO)){ so+=ho[c][i]*ho[c][i]; no++; } else if (hole[i]){ sg+=hg[c][i]*hg[c][i]; ng++; } }
    if (no>50 && ng>0) add[c]=Math.sqrt(Math.max(0, so/no - sg/ng)); }
  if (add[0]+add[1]+add[2]<0.3) return G;
  const R=rngSeed(12345), nrm=()=>{ let u=0,v=0; while(!u) u=R(); v=R(); return Math.sqrt(-2*Math.log(u))*Math.cos(6.2831853*v); };
  const mkN=()=>{ const f=new Float32Array(N); for (let i=0;i<N;i++) f[i]=nrm(); gauss(f,W,H,0.6); let s=0; for (let i=0;i<N;i++) s+=f[i]*f[i]; const k=1/Math.sqrt(s/N||1); for (let i=0;i<N;i++) f[i]*=k; return f; };
  const L=mkN(), ch=[mkN(),mkN(),mkN()]; // grain is mostly brightness, a little colour
  for (let i=0;i<N;i++) if (hole[i]) for (let c=0;c<3;c++) G[i*4+c]+=add[c]*(0.97*L[i]+0.24*ch[c][i]);
  return G;
}
/* №125 thin strokes (hairs, wires, scratches): the network works at the picture's own scale, tile by tile
   (256 px, 128 px of context around each); before it shrank the whole area to one 512 crop — soft, smeared, lighter. */
async function migaNative(r, D, hole){
  const W=r.w, H=r.h, T=256, OV=32, MG=128, step=T-OV;
  /* №126: 8-bit work buffer (memory on the iPad) */ const out=new Uint8ClampedArray(W*H*4); for (let i=0;i<W*H;i++){ const a=D[i*4+3]/255; out[i*4]=D[i*4]*a; out[i*4+1]=D[i*4+1]*a; out[i*4+2]=D[i*4+2]*a; out[i*4+3]=255; }
  let x0=W,y0=H,x1=-1,y1=-1; for (let y=0;y<H;y++) for (let x=0;x<W;x++) if (hole[y*W+x]){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
  if (x1<0) return out;
  const done=new Uint8Array(W*H);
  for (let ty=y0; ty<=y1; ty+=step) for (let tx=x0; tx<=x1; tx+=step){
    const bx1=Math.min(W,tx+T), by1=Math.min(H,ty+T);
    let need=false; for (let y=ty;y<by1&&!need;y++) for (let x=tx;x<bx1;x++){ const i=y*W+x; if (hole[i]&&!done[i]){ need=true; break; } }
    if (!need) continue;
    const rx0=Math.max(0,tx-MG), ry0=Math.max(0,ty-MG), rx1=Math.min(W,bx1+MG), ry1=Math.min(H,by1+MG), cw=rx1-rx0, chh=ry1-ry0, M=cw*chh;
    const img=new Uint8Array(3*M), msk=new Uint8Array(M);
    for (let y=0;y<chh;y++) for (let x=0;x<cw;x++){ const gx=x+rx0, gy=y+ry0, i=gy*W+gx, k=y*cw+x;
      img[k]=Math.max(0,Math.min(255,out[i*4]+0.5)); img[k+M]=Math.max(0,Math.min(255,out[i*4+1]+0.5)); img[k+2*M]=Math.max(0,Math.min(255,out[i*4+2]+0.5));
      const inT=gx>=tx&&gx<bx1&&gy>=ty&&gy<by1; msk[k]=(hole[i]&&(!done[i]||inT))?0:255; }
    const o=await miganRun(img, msk, cw, chh);
    for (let gy=ty; gy<by1; gy++){ const wy=(ty>y0 && gy-ty<OV)?(gy-ty+1)/(OV+1):1;
      for (let gx=tx; gx<bx1; gx++){ const i=gy*W+gx; if (!hole[i]) continue;
        const wx=(tx>x0 && gx-tx<OV)?(gx-tx+1)/(OV+1):1, w=done[i]?wx*wy:1, k=(gy-ry0)*cw+(gx-rx0);
        out[i*4]+=(o[k]-out[i*4])*w; out[i*4+1]+=(o[k+M]-out[i*4+1])*w; out[i*4+2]+=(o[k+2*M]-out[i*4+2])*w; done[i]=1; } }
    await nextFrame();
  }
  return out;
}
/* №150 LaMa on the home PC (through the bridge): a square crop ~1.5× the hole (never under 512 — small holes stay at full scale),
   squeezed to the network's 512, back up; only the hole's pixels are taken from it. */
let lamaBad=0, lamaNote=false;
async function lamaFill(r, D, hb){
  if (!window.ort) await loadScript('vendor/ort.min.js');
  const W=r.w, H=r.h, S=512; let x0=W,y0=H,x1=-1,y1=-1;
  for (let y=0;y<H;y++){ const o=y*W; for (let x=0;x<W;x++) if (hb[o+x]){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } }
  const G=new Uint8ClampedArray(D); if (x1<0) return G;
  const side=Math.max(x1-x0+1, y1-y0+1), C=Math.max(S, Math.round(side*1.5)), cw=Math.min(W,C), ch=Math.min(H,C);
  const cx=Math.max(0, Math.min(W-cw, Math.round((x0+x1+1)/2-cw/2))), cy=Math.max(0, Math.min(H-ch, Math.round((y0+y1+1)/2-ch/2)));
  const cc=mk(cw,ch), cx_=ctx2(cc), cid=cx_.createImageData(cw,ch), hc=mk(cw,ch), hx=ctx2(hc), hid=hx.createImageData(cw,ch);
  for (let y=0;y<ch;y++) for (let x=0;x<cw;x++){ const i=(y+cy)*W+x+cx, k=(y*cw+x)*4, a=D[i*4+3]/255;
    cid.data[k]=D[i*4]*a; cid.data[k+1]=D[i*4+1]*a; cid.data[k+2]=D[i*4+2]*a; cid.data[k+3]=255; hid.data[k+3]=hb[i]?255:0; }
  cx_.putImageData(cid,0,0); hx.putImageData(hid,0,0);
  const sc=mk(S,S), sx=ctx2(sc,{willReadFrequently:true}); sx.imageSmoothingQuality='high'; sx.drawImage(cc,0,0,S,S);
  const hs=mk(S,S), hsx=ctx2(hs,{willReadFrequently:true}); hsx.drawImage(hc,0,0,S,S);
  const px=sx.getImageData(0,0,S,S).data, hp=hsx.getImageData(0,0,S,S).data, M=S*S, img=new Float32Array(3*M), msk=new Float32Array(M);
  for (let i=0;i<M;i++){ img[i]=px[i*4]/255; img[i+M]=px[i*4+1]/255; img[i+2*M]=px[i*4+2]/255; msk[i]=hp[i*4+3]>20?1:0; }
  const sess=await pcSession('lama');
  const res=await sess.run({image:new ort.Tensor('float32',img,[1,3,S,S]), mask:new ort.Tensor('float32',msk,[1,1,S,S])}), o=res[sess.outputNames[0]].data;
  let mx=0; for (let i=0;i<o.length;i+=97) if (o[i]>mx) mx=o[i]; const f=mx<=1.5?255:1;
  const oc=mk(S,S), ox_=ctx2(oc), oid=ox_.createImageData(S,S);
  for (let i=0;i<M;i++){ oid.data[i*4]=o[i]*f; oid.data[i*4+1]=o[i+M]*f; oid.data[i*4+2]=o[i+2*M]*f; oid.data[i*4+3]=255; } ox_.putImageData(oid,0,0);
  const bc=mk(cw,ch), bx=ctx2(bc,{willReadFrequently:true}); bx.imageSmoothingQuality='high'; bx.drawImage(oc,0,0,cw,ch);
  const B=bx.getImageData(0,0,cw,ch).data;
  for (let y=0;y<ch;y++) for (let x=0;x<cw;x++){ const i=(y+cy)*W+x+cx; if (!hb[i]) continue; const k=(y*cw+x)*4; G[i*4]=B[k]; G[i*4+1]=B[k+1]; G[i*4+2]=B[k+2]; G[i*4+3]=255; }
  // hole pixels outside the crop (huge hole near a small picture edge) — none in practice; leave them as they were
  return G;
}
async function generateFill(r, D, hole, method, opt){
  const N=r.w*r.h;
  if (method==='ai' && opt && opt.hole){ busy(true,'Нейросеть дорисовывает…'); await nextFrame();
    return regrain(D, await migaNative(r, D, opt.hole), opt.hole, r.w, r.h); }
  if (method==='ai'){
    // №150 the PC has LaMa: it keeps the surroundings going (leaf edges, bokeh) instead of MI-GAN's smeared mush on wide holes
    if (await pcML() && PC.caps && PC.caps.lama==='ready' && Date.now()-lamaBad>300000){
      try{ busy(true,'Нейросеть дорисовывает…'); await nextFrame();
        const hb=new Uint8Array(N); for (let i=0;i<N;i++) hb[i]=hole[i]>20?1:0;
        return regrain(D, await lamaFill(r, D, hb), hb, r.w, r.h); }
      catch(e){ console.warn('LaMa failed, MI-GAN instead', e); lamaBad=Date.now(); }
    } else if (PC.caps && PC.caps.lama==='loading' && !lamaNote){ lamaNote=true; toast('Новая нейросеть удаления скачивается на компьютер (~200 МБ) — пока убираю прежней',4000); }
    const cap = (await pcML()) ? 1280 : 768; // the PC has memory to spare: the patch comes out sharper
    const k=Math.min(1, cap/Math.max(r.w,r.h)), cw=Math.max(8,Math.round(r.w*k)), ch=Math.max(8,Math.round(r.h*k));
    const sc=mk(r.w,r.h), sx=ctx2(sc); const sid=new ImageData(new Uint8ClampedArray(D),r.w,r.h); sx.putImageData(sid,0,0);
    const small=mk(cw,ch), smx=ctx2(small,{willReadFrequently:true}); smx.imageSmoothingQuality='high'; smx.drawImage(sc,0,0,cw,ch);
    const hc=mk(r.w,r.h), hx=ctx2(hc), hid=hx.createImageData(r.w,r.h); for(let i=0;i<N;i++){ hid.data[i*4+3]=hole[i]; } hx.putImageData(hid,0,0);
    const hs=mk(cw,ch), hsx=ctx2(hs,{willReadFrequently:true}); hsx.drawImage(hc,0,0,cw,ch);
    const px=smx.getImageData(0,0,cw,ch).data, hp=hsx.getImageData(0,0,cw,ch).data, M=cw*ch;
    const img=new Uint8Array(3*M), msk=new Uint8Array(M);
    for (let i=0;i<M;i++){ const a=px[i*4+3]/255; img[i]=px[i*4]*a+255*(1-a)*0; img[i+M]=px[i*4+1]*a; img[i+2*M]=px[i*4+2]*a; msk[i]=hp[i*4+3]>20?0:255; }
    busy(true,'Нейросеть дорисовывает…'); await nextFrame();
    const o=await miganRun(img, msk, cw, ch); busy(true,'Вклеиваю…');
    const oc_=mk(cw,ch), ox_=ctx2(oc_), oid=ox_.createImageData(cw,ch);
    for (let i=0;i<M;i++){ oid.data[i*4]=o[i]; oid.data[i*4+1]=o[i+M]; oid.data[i*4+2]=o[i+2*M]; oid.data[i*4+3]=255; }
    ox_.putImageData(oid,0,0);
    const big=mk(r.w,r.h), bx=ctx2(big,{willReadFrequently:true}); bx.imageSmoothingQuality='high'; bx.drawImage(oc_,0,0,r.w,r.h);
    const G=Float32Array.from(bx.getImageData(0,0,r.w,r.h).data), hb=new Uint8Array(N); for (let i=0;i<N;i++) hb[i]=hole[i]>20?1:0;
    return regrain(D, G, hb, r.w, r.h); // big holes still go through one shrunk crop — at least the grain comes back
  }
  // PatchMatch in the worker (same engine as content-aware fill)
  const k=Math.min(1, 1200/Math.max(r.w,r.h)), cw=Math.max(8,Math.round(r.w*k)), ch=Math.max(8,Math.round(r.h*k));
  const sc=mk(r.w,r.h); ctx2(sc).putImageData(new ImageData(new Uint8ClampedArray(D),r.w,r.h),0,0);
  const small=mk(cw,ch), smx=ctx2(small,{willReadFrequently:true}); smx.imageSmoothingQuality='high'; smx.drawImage(sc,0,0,cw,ch);
  const hc=mk(r.w,r.h), hx=ctx2(hc), hid=hx.createImageData(r.w,r.h); for(let i=0;i<N;i++) hid.data[i*4+3]=hole[i]; hx.putImageData(hid,0,0);
  const hs=mk(cw,ch), hsx=ctx2(hs,{willReadFrequently:true}); hsx.drawImage(hc,0,0,cw,ch);
  const hp=hsx.getImageData(0,0,cw,ch).data, hm=new Uint8Array(cw*ch); for(let i=0;i<cw*ch;i++) hm[i]=hp[i*4+3]>20?1:0;
  const rgba=smx.getImageData(0,0,cw,ch).data;
  const out=await new Promise((res,rej)=>{ const w=pmWorker();
    w.onmessage=e=>{ if(e.data.done){ w.terminate(); res(e.data.out); } }; w.onerror=err=>{ w.terminate(); rej(err); };
    w.postMessage({W:cw,H:ch,rgba:new Uint8ClampedArray(rgba),mask:hm,opts:{r:3,minSize:24,sig:0.5,itCoarse:10,itMid:6,itFine:4}}); });
  const oc2=mk(cw,ch), o2=ctx2(oc2), oid=o2.createImageData(cw,ch); oid.data.set(out); for(let i=0;i<cw*ch;i++) oid.data[i*4+3]=255; o2.putImageData(oid,0,0);
  const big=mk(r.w,r.h), bx=ctx2(big,{willReadFrequently:true}); bx.imageSmoothingQuality='high'; bx.drawImage(oc2,0,0,r.w,r.h);
  const G=bx.getImageData(0,0,r.w,r.h).data;
  // PatchMatch at reduced size may drift in tone — pull it to the surroundings
  // healing: tone and gradients come from the hole's border (smooth membrane), only fine texture comes from the borrowed patches
  const N4=r.w*r.h, base=seamless(new Uint8ClampedArray(N4*4), D, hole, r.w, r.h);
  let side=0; { let x0=r.w,y0=r.h,x1=0,y1=0; for(let y=0;y<r.h;y++) for(let x=0;x<r.w;x++) if(hole[y*r.w+x]>20){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } side=Math.max(x1-x0,y1-y0); }
  const sig=Math.max(2, Math.min(14, side/10)), res4=new Uint8ClampedArray(N4*4);
  for (let c=0;c<4;c++){ const f=new Float32Array(N4); for(let i=0;i<N4;i++) f[i]=G[i*4+c]; const bl=gauss(Float32Array.from(f),r.w,r.h,sig);
    for (let i=0;i<N4;i++) res4[i*4+c]= c===3 ? 255 : base[i*4+c] + (f[i]-bl[i]); }
  return res4;
}
function writeFill(r, D, G, soft, name, LT, allT){ const ALL = allT===undefined ? S.retouchAll : allT; setTimeout(()=>{ clearTimeout(saveT); saveT=setTimeout(autosave,1500); },0); // soft: 0..255 blend mask
  const N=r.w*r.h, res=new ImageData(r.w,r.h), d=res.data;
  if (ALL){
    for (let i=0;i<N;i++){ const j=i*4; d[j]=G[j]; d[j+1]=G[j+1]; d[j+2]=G[j+2]; d[j+3]=soft[i]; }
    const L=newLayer(name); L.ctx.putImageData(res,r.x,r.y); insertLayer(L, doc.active+1, name+' — на новом слое');
  } else {
    const L=LT||AL(), before=grabH(L.canvas,r);
    for (let i=0;i<N;i++){ const j=i*4, a=soft[i]/255; d[j]=D[j]+(G[j]-D[j])*a; d[j+1]=D[j+1]+(G[j+1]-D[j+1])*a; d[j+2]=D[j+2]+(G[j+2]-D[j+2])*a; d[j+3]=D[j+3]+(255-D[j+3])*a; }
    L.ctx.putImageData(res,r.x,r.y); pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L);
  }
  markDirty(); requestRender();
}
/* №231 the selection-bar removal: the patch (G through the soft hole) goes onto the top «✦ Убрано» layer — the sources stay untouched.
   The next run reads everything visible again, this layer included, so runs follow one another with nothing to switch or merge;
   while that layer is still on top and plain, the patches gather on it (each run — its own undo step) */
const REMOVED_NAME='✦ Убрано';
function writeFillTop(r, G, soft){ setTimeout(()=>{ clearTimeout(saveT); saveT=setTimeout(autosave,1500); },0);
  const N=r.w*r.h, pc=mk(r.w,r.h), px=ctx2(pc), im=px.createImageData(r.w,r.h), d=im.data;
  for (let i=0;i<N;i++){ const j=i*4; d[j]=G[j]; d[j+1]=G[j+1]; d[j+2]=G[j+2]; d[j+3]=soft[i]; } px.putImageData(im,0,0);
  const T=doc.layers[doc.layers.length-1];
  if (T && T.removed && T.name===REMOVED_NAME && !T.parent && shown(T) && T.opacity===1 && T.blend==='source-over' && !T.smart && T.kind!=='adj' && !isGroup(T) && !(T.mask&&T.mask.enabled)){
    const before=grabH(T.canvas,r); T.ctx.drawImage(pc, r.x, r.y); pushHist(pxEntry(T.canvas,r.x,r.y,r.w,r.h,before)); T.dirty=true; thumbSoon(T);
  } else {
    const L=newLayer(REMOVED_NAME); L.removed=true; L.ctx.drawImage(pc, r.x, r.y);
    const act=doc.active; insertLayer(L, doc.layers.length); L.parent=null; // always at the very top, outside any group
    if (doc.layers[act]){ doc.active=act; layersChanged(); } // the layer she works on stays selected
  }
  markDirty(); requestRender();
}
/* №126 removals go one after another (a series of quick strokes queues up), and each result goes back to the document and layer
   it was taken from — work goes on while it computes, so the active layer or tab may have changed meanwhile. */
let removalQ=Promise.resolve(), removalN=0;
function runRemoval(holeDoc, bb, method, name, lite, top){ removalN++;
  const p=removalQ.then(()=>runRemoval0(holeDoc, bb, method, name, lite, top)).catch(e=>console.error(e)).finally(()=>{ removalN--; if (lite && !removalN) inpaintPendEnd(); });
  removalQ=p; return p; }
async function runRemoval0(holeDoc, bb, method, name, lite, top){
  // top: №231 «Убрать» on the selection bar — reads everything visible, the patch goes onto the «✦ Убрано» layer at the very top
  if (method==='ai'){ trimHistory(100); retouchCache=null; wandCache=null; } // holeDoc(x,y region reader): Uint8 alpha over bb
  if (!doc) return;
  if (!top && !S.retouchAll && !pixelOnly()) return;
  if (!top && !S.retouchAll && !shown(AL())){ toast('Слой скрыт'); return; }
  const D0=doc, L0=(top||S.retouchAll) ? null : AL(), all=!!S.retouchAll;
  inpaintBusy=true; if (lite) busyLite=true;
  try{
    const side=Math.max(bb.w,bb.h);
    // №125 how thick is the hole? hairs and thin strokes go tile by tile at full scale, wide areas through one crop
    let thin=false;
    if (method==='ai'){ const r0=clipRect(bb.x-2, bb.y-2, bb.w+4, bb.h+4), a0=holeDoc(r0), din=distOut(a0, r0.w, r0.h, v=>v===0);
      let mx=0; for (let i=0;i<din.length;i++) if (a0[i] && din[i]>mx) mx=din[i]; thin = !!lite && !top && mx>0 && mx<=100; } // brush strokes only: a selected object keeps the wider halo
    const mg = thin ? 160 : Math.round(Math.max(48, side*(method==='ai'?0.9:0.7)));
    const r=clipRect(bb.x-mg, bb.y-mg, bb.w+2*mg, bb.h+2*mg), N=r.w*r.h;
    const raw=holeDoc(r);
    let soft, opt;
    if (thin){ // only 2 px around the stroke goes (the hair's soft edge), seam softened by 1 px — no wide smudge
      const d=distOut(raw, r.w, r.h, v=>v>0), hb=new Uint8Array(N), f=new Float32Array(N);
      for (let i=0;i<N;i++){ hb[i]=d[i]<=2?1:0; f[i]=d[i]<=3?255:0; } gauss(f, r.w, r.h, 0.8);
      soft=new Uint8Array(N); for (let i=0;i<N;i++) soft[i]=hb[i]?255:Math.min(255,f[i]+0.5); opt={hole:hb};
    } else { // grow a little and soften: covers halos and hides the seam
      const grow=Math.max(2, Math.round(side*0.03)); soft=edgeProcess(raw, r.w, r.h, 0, 3, grow); }
    let any=false; for (let i=0;i<N;i+=5) if (soft[i]>20){ any=true; break; } if(!any){ return; }
    const D=top ? ctx2(compositeRegion(r,r.w,r.h),{willReadFrequently:true}).getImageData(0,0,r.w,r.h).data : destPixels(r);
    busy(true, method==='ai'?'Нейросеть дорисовывает…':'Заполняю…'); await nextFrame();
    const G=await generateFill(r, D, soft, method, opt);
    busy(false);
    if (doc!==D0 || (L0 && !D0.layers.includes(L0))){ toast(name+': документ или слой сменился — результат не вставлен',3000); return; }
    if (top){ writeFillTop(r, G, soft); return; }
    // fresh pixels outside the hole: a stroke painted meanwhile next to it stays
    writeFill(r, all ? destPixels(r) : regionPixels(L0.canvas, r.x, r.y, r.w, r.h), G, soft, name, L0, all);
  }catch(err){ console.error(err); busy(false);
    toast(err&&err.message==='cancel' ? 'Загрузка модели отменена' : 'Не получилось: '+(err&&err.message||'ошибка'),4500); }
  finally{ inpaintBusy=false; if (lite) busyLite=false; requestRender(); }
}
/* №112 while the brush removal is computing, its red mark stays on the picture and gently pulses — no dimmed screen */
let inpaintPend=null; // {marks:[{c,r,doc}], t0, t}
function inpaintPendEnd(){ if (inpaintPend){ clearInterval(inpaintPend.t); inpaintPend=null; requestOverlay(); } }
function inpaintPendAdd(c, r){ if (!inpaintPend) inpaintPend={marks:[], t0:performance.now(), t:setInterval(()=>requestOverlay(), 50)}; inpaintPend.marks.push({c, r, doc}); requestOverlay(); }
function inpaintPendDraw(){ const p=inpaintPend; if (!p) return; const m=viewM();
  ox.save(); ox.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); ox.imageSmoothingEnabled=true;
  ox.globalAlpha=0.32+0.22*Math.sin((performance.now()-p.t0)/260); for (const k of p.marks) if (k.doc===doc) ox.drawImage(k.c, k.r.x, k.r.y); ox.restore(); ox.setTransform(dpr,0,0,dpr,0,0); }
function inpaintFromStroke(st, r){
  // read the stroke as the hole (limited by the selection, if any) before the buffer is reused
  const sc=mk(r.w,r.h), sx=ctx2(sc,{willReadFrequently:true}); sx.drawImage(strokeBuf, r.x,r.y,r.w,r.h, 0,0,r.w,r.h);
  if (sel){ sx.globalCompositeOperation='destination-in'; sx.drawImage(sel.mask, r.x,r.y,r.w,r.h, 0,0,r.w,r.h); }
  const a=sx.getImageData(0,0,r.w,r.h).data, bb=r;
  { const mc=mk(r.w,r.h), mx=ctx2(mc); mx.drawImage(sc,0,0); mx.globalCompositeOperation='source-in'; mx.fillStyle='#ff3b30'; mx.fillRect(0,0,r.w,r.h); inpaintPendAdd(mc, r); }
  const reader=rr=>{ const out=new Uint8Array(rr.w*rr.h); for (let y=0;y<r.h;y++){ const yy=y+r.y-rr.y; if(yy<0||yy>=rr.h) continue; for (let x=0;x<r.w;x++){ const xx=x+r.x-rr.x; if(xx<0||xx>=rr.w) continue; out[yy*rr.w+xx]=a[(y*r.w+x)*4+3]>25?255:0; } } return out; };
  requestRender();
  runRemoval(reader, bb, st.inpaint==='remove'?'ai':'pm', st.inpaint==='remove'?'Удаление':'Восстановление', true);
}
/* ============ object move (Stardust-like): the selected object is lifted onto its own layer,
   the spot behind it is filled by the on-device network at once, and the object follows the finger ============ */
let lift=null;
const liftAlive=()=> lift && doc.layers.includes(lift.OL);
function objOpen(){ if (!liftAlive()){ lift=null; return; } lift.open=true; lift.bb=undefined; if (lift.sh.op>0) objShadow(); objBuild(); $('#objbar').hidden=false; updateSelBar(); }
function objDone(silent){ const l=lift; lift=null; $('#objbar').hidden=true; if (l && l.busy){ l.cancelled=true; try{ l.abort&&l.abort.abort(); }catch(e){} } updateSelBar(); if(!silent) requestRender(); }
function objBuild(){
  const l=lift, box=$('#objbar'); if (!l) return; box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Объект на новом месте <span></span>';
  head.lastChild.textContent = l.busy || (l.vars.length ? 'вариант фона '+(l.vi+1)+' из '+l.vars.length : 'фон за ним дорисован'+(PC.alive?' на компьютере':' на iPad')); box.append(head);
  const row=(name,key,min,max,fmt)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>'+name+'</label><div></div><span class="v"></span>';
    const v=r.lastChild, show=()=>v.textContent=fmt(l.sh[key]); show();
    hslider(r.children[1],{min,max,get:()=>l.sh[key],set:x=>{ const was=l.sh.op>0; l.sh[key]=x; show(); objShadow(); if (key==='op' && was!==(x>0)) objBuild(); }}); box.append(r); };
  row('Тень','op',0,1,x=>Math.round(x*100)+'%');
  if (l.sh.op>0){ row('Мягкость','soft',0,1,x=>Math.round(x*100)+'%'); row('Длина','len',0,0.6,x=>Math.round(x*100)+'%'); row('Направление','ang',0,360,x=>Math.round(x)+'°'); }
  if (l.vars.length>1){ const vr=document.createElement('div'); vr.className='gvars';
    l.vars.forEach((c,i)=>{ const b=document.createElement('button'); b.className='gvar'+(i===l.vi?' on':''); const t=mk(96,Math.max(1,Math.round(96*c.height/c.width))); ctx2(t).drawImage(c,0,0,t.width,t.height); b.append(t); b.onclick=()=>{ objCloudPick(i); objBuild(); }; vr.append(b); }); box.append(vr); }
  const foot=document.createElement('div'); foot.className='eb';
  const mk_=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; return b; };
  if (l.busy){ foot.append(mk_('Остановить',()=>{ l.cancelled=true; try{ l.abort&&l.abort.abort(); }catch(e){} })); box.append(foot); return; }
  foot.append(mk_('Сдвинуть ещё',objMoveAgain), mk_('Гармонизация',()=>{ const L=lift.OL; objDone(); doc.active=doc.layers.indexOf(L); layersChanged(); harmOpen(); }), mk_('✦ Вписать',()=>{ const L=lift.OL; objDone(); doc.active=doc.layers.indexOf(L); sel=null; layersChanged(); fitIntoScene(); },'ai'),
    mk_(l.vars.length?'✦ Ещё':'✦ Перерисовать фон', objCloud, 'ai'));
  const sp=document.createElement('span'); sp.style.flex='1'; foot.append(sp, mk_('Готово',()=>objDone(),'pri'));
  const hint=document.createElement('div'); hint.className='gh'; hint.textContent='«Перерисовать фон» — нейросеть через интернет ('+PROV_NAME[genCloud()?genCfg.provider:'fal']+'), платно, несколько центов за вариант. Быстрая заплатка уже сделана бесплатно.'; box.append(hint, foot);
}
function objMoveAgain(){ if (!liftAlive()){ objDone(); return; } lift.open=false; $('#objbar').hidden=true; doc.active=doc.layers.indexOf(lift.OL); layersChanged(); beginTransform({prevTool:S.tool==='transform'?'brush':S.tool}); }
function softBlur(c, rad){ // cheap wide blur that also works where ctx.filter does not: down- and up-scaling
  if (rad<1) return c; const f=Math.max(1, rad/1.5), w=Math.max(1,Math.round(c.width/f)), h=Math.max(1,Math.round(c.height/f));
  const sm=mk(w,h), sx=ctx2(sm); sx.imageSmoothingQuality='high'; sx.drawImage(c,0,0,w,h);
  const s2=mk(w,h), s2x=ctx2(s2); for (const [dx,dy] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]){ s2x.globalAlpha= dx||dy ? 0.5 : 1; s2x.drawImage(sm,dx,dy); }
  const out=mk(c.width,c.height), ox=ctx2(out); ox.imageSmoothingQuality='high'; ox.drawImage(s2,0,0,c.width,c.height); return out;
}
let objShT=0;
function objShadow(){ if (!objShT) objShT=requestAnimationFrame(()=>{ objShT=0; objShadowNow(); }); } // one redraw per frame while a slider is dragged
function objShadowNow(){ // a soft cast shadow from the object's silhouette, on its own Multiply layer right under it
  const l=lift; if (!liftAlive()) return; const OL=l.OL;
  if (l.sh.op<=0){ if (l.shL){ l.shL.visible=false; layersChanged(); requestRender(); } return; }
  if (!l.shL || !doc.layers.includes(l.shL)){ const L=newLayer('Тень объекта'); L.blend='multiply'; insertLayer(L, doc.layers.indexOf(OL)); l.shL=L; doc.active=doc.layers.indexOf(OL); layersChanged(); }
  const S_=l.shL; S_.visible=true; S_.opacity=l.sh.op;
  if (l.bb===undefined) l.bb=contentBBox(OL.canvas); // the object only changes between moves
  const b=l.bb; S_.ctx.clearRect(0,0,doc.w,doc.h); if (!b){ requestRender(); return; }
  const size=Math.max(b.w,b.h), d=l.sh.len*size, a=l.sh.ang*Math.PI/180, rad=size*(0.01+l.sh.soft*0.08);
  const pad=Math.ceil(rad*3+d), r=clipRect(b.x-pad, b.y-pad, b.w+2*pad, b.h+2*pad); if(!r.w||!r.h) return;
  const c=mk(r.w,r.h), x=ctx2(c); x.drawImage(OL.canvas, r.x-Math.cos(a)*d, r.y-Math.sin(a)*d, r.w, r.h, 0,0,r.w,r.h);
  x.globalCompositeOperation='source-in'; x.fillStyle='#000'; x.fillRect(0,0,r.w,r.h);
  S_.ctx.drawImage(softBlur(c, rad), r.x, r.y); S_.dirty=true; thumbSoon(S_); bumpContent(); requestRender();
}
async function objCloud(){
  const l=lift; if (!liftAlive() || l.busy) return;
  if (!genCloud() || !genReady()){ toast('Чтобы перерисовать фон, нужен ключ OpenRouter, Google AI Studio или fal.ai — открываю настройки',2800); genSettings(); return; }
  if (!l.r){ toast('Нет данных о дыре — сдвинь объект заново'); return; }
  const r0=l.r; const k=orK(r0.w*r0.h, 3);
  const W=Math.max(64,Math.round(r0.w*k/16)*16), H=Math.max(64,Math.round(r0.h*k/16)*16);
  const hide=[l.OL,l.shL,l.cl].filter(Boolean), was=hide.map(L=>L.visible); hide.forEach(L=>L.visible=false);
  let img; try{ img=mk(W,H); const ix=ctx2(img); ix.fillStyle='#fff'; ix.fillRect(0,0,W,H); ix.imageSmoothingQuality='high'; ix.drawImage(compositeRegion(r0,W,H),0,0); }
  finally{ hide.forEach((L,i)=>L.visible=was[i]); }
  const sc=mk(r0.w,r0.h), sx=ctx2(sc), sid=sx.createImageData(r0.w,r0.h); for (let i=0;i<l.soft.length;i++){ sid.data[i*4]=sid.data[i*4+1]=sid.data[i*4+2]=255; sid.data[i*4+3]=l.soft[i]>20?255:0; } sx.putImageData(sid,0,0);
  const mask=mk(W,H), mx=ctx2(mask); mx.fillStyle='#000'; mx.fillRect(0,0,W,H); mx.imageSmoothingQuality='high';
  const g=Math.max(2,Math.round(Math.max(W,H)*0.01)); for (let a=0;a<8;a++) mx.drawImage(sc, Math.round(Math.cos(a*Math.PI/4)*g), Math.round(Math.sin(a*Math.PI/4)*g), W, H); mx.drawImage(sc,0,0,W,H);
  const P={r:r0, W, H, img, mask};
  l.cancelled=false; netSess=l;
  try{
    let prompt=null;
    if (genCfg.provider==='fal' && genCfg.gemKey){ l.busy='смотрю на кадр…'; objBuild(); try{ prompt=await gemPrompt(P,''); }catch(e){ if (e.message==='cancel') throw e; } }
    if (!prompt) prompt='Seamless natural continuation of the surrounding background, matching texture, lighting, perspective and grain; nothing new in this area.';
    l.busy='перерисовываю фон…'; objBuild();
    const res=await cloudFill(P, '', prompt, 3);
    const soft=mk(r0.w,r0.h), so=ctx2(soft), sd=so.createImageData(r0.w,r0.h); for (let i=0;i<l.soft.length;i++){ sd.data[i*4+3]=l.soft[i]; } so.putImageData(sd,0,0);
    const first=l.vars.length;
    for (const bm of res.bitmaps){ const c=mk(r0.w,r0.h), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(bm,0,0,r0.w,r0.h); bm.close&&bm.close(); x.globalCompositeOperation='destination-in'; x.drawImage(soft,0,0); l.vars.push(c); }
    l.busy=null; if (lift!==l) return;
    if (!l.cl || !doc.layers.includes(l.cl)){ const L=newLayer('Фон · перерисован'); insertLayer(L, doc.layers.indexOf(l.BL)+1); l.cl=L; doc.active=doc.layers.indexOf(l.OL); layersChanged(); }
    objCloudPick(first); toast('Готово — выбери вариант фона',1500);
  }catch(e){ l.busy=null; if (e.message!=='cancel'){ console.error(e); toast('Перерисовать фон не вышло: '+e.message,4500); } }
  finally{ netSess=null; if (lift===l) objBuild(); }
}
function objCloudPick(i){ const l=lift; if (!l || !l.vars[i] || !l.cl) return; l.vi=i; const L=l.cl;
  L.ctx.clearRect(0,0,doc.w,doc.h); L.ctx.drawImage(l.vars[i], l.r.x, l.r.y); L.dirty=true; thumbSoon(L); bumpContent(); requestRender(); }
async function objLift(){
  if (!sel){ toast('Сначала тапни по объекту'); return; }
  if (inpaintBusy || xf) return;
  if (!S.retouchAll && !pixelOnly()) return;
  const L0=AL(); if (!S.retouchAll && !shown(L0)){ toast('Слой скрыт'); return; }
  const bb=selBBox(); if (!bb.w||!bb.h){ toast('Пустое выделение'); return; }
  // 1) the object itself, taken before the fill changes the pixels
  const obj=mk(doc.w,doc.h), ox=ctx2(obj);
  if (S.retouchAll) ox.drawImage(compositeRegion(bb,bb.w,bb.h), bb.x, bb.y); else ox.drawImage(L0.canvas, bb.x,bb.y,bb.w,bb.h, bb.x,bb.y,bb.w,bb.h);
  ox.globalCompositeOperation='destination-in'; ox.drawImage(sel.mask,0,0);
  trimHistory(100);
  let holeR=null, holeSoft=null; const n0=undoStack.length, b0=histBytes;
  // 2) the hole: a bit wider than the object so its halo and contact edge go too
  inpaintBusy=true; retouchCache=null; wandCache=null;
  try{
    const side=Math.max(bb.w,bb.h), mg=Math.round(Math.max(48, side*0.9));
    const r=clipRect(bb.x-mg, bb.y-mg, bb.w+2*mg, bb.h+2*mg), N=r.w*r.h;
    const d=regionPixels(sel.mask, r.x, r.y, r.w, r.h), raw=new Uint8Array(N); for (let i=0;i<N;i++) raw[i]=d[i*4+3]>24?255:0;
    const soft=edgeProcess(raw, r.w, r.h, 0, 3, Math.max(3, Math.round(side*0.04)));
    const D=destPixels(r);
    busy(true,'Убираю объект с фона…'); await nextFrame();
    const G=await generateFill(r, D, soft, 'ai');
    writeFill(r, D, G, soft, 'Фон за объектом'); busy(false);
    holeR=r; holeSoft=soft;
  }catch(err){ console.error(err); busy(false); inpaintBusy=false;
    toast(err&&err.message==='cancel' ? 'Загрузка модели отменена' : 'Не получилось: '+(err&&err.message||'ошибка'),4500); return; }
  inpaintBusy=false;
  // 3) the object on its own layer right above
  const OL=newLayer('Объект'); OL.ctx.drawImage(obj,0,0); OL.dirty=true; insertLayer(OL, doc.active+1);
  // one undo step for lift + fill (the move itself is the next one)
  const parts=undoStack.splice(n0); histBytes=b0;
  pushHist({ undo(){ for (let i=parts.length-1;i>=0;i--) parts[i].undo(); }, redo(){ for (const e of parts) e.redo(); }, bytes:parts.reduce((a,e)=>a+(e.bytes||0),0) });
  layersChanged(); thumbSoon(OL); requestRender();
  // 4) straight into moving; the panel with shadow / cloud / harmonize opens when the move is applied
  if (lift) objDone(true);
  lift={ OL, BL:doc.layers[doc.layers.indexOf(OL)-1], r:holeR, soft:holeSoft, shL:null, cl:null, vars:[], vi:0, sh:{op:0, soft:0.5, len:0.12, ang:100}, open:false, busy:null };
  setTool('transform');
  toast('Двигай объект — фон за ним уже дорисован',1800);
}
function inpaintFromSel(){
  if (!sel){ toast('Сначала выдели то, что убрать'); return; }
  const b=selBBox(); if(!b.w||!b.h){ toast('Пустое выделение'); return; }
  // №231 the selection is read now (it may change while the queue runs); no dimmed screen — the selected area pulses red, work goes on
  const mc=mk(b.w,b.h), mx=ctx2(mc,{willReadFrequently:true}); mx.drawImage(sel.mask, b.x,b.y,b.w,b.h, 0,0,b.w,b.h);
  const a=mx.getImageData(0,0,b.w,b.h).data; mx.globalCompositeOperation='source-in'; mx.fillStyle='#ff3b30'; mx.fillRect(0,0,b.w,b.h); inpaintPendAdd(mc, b);
  const reader=rr=>{ const out=new Uint8Array(rr.w*rr.h); for (let y=0;y<b.h;y++){ const yy=y+b.y-rr.y; if(yy<0||yy>=rr.h) continue; for (let x=0;x<b.w;x++){ const xx=x+b.x-rr.x; if(xx<0||xx>=rr.w) continue; out[yy*rr.w+xx]=a[(y*b.w+x)*4+3]>100?255:0; } } return out; };
  requestRender();
  runRemoval(reader, b, 'ai', 'Удаление', true, true);
}
/* ============ dodge / burn / blur / sharpen: the effect is computed tile by tile only where the brush goes,
   then revealed through the brush (same compositing path as the clone stamp, offset 0) ============ */
const FX_TILE=256;
function fxEnsure(c, x0, y0, x1, y1){
  const tx0=Math.max(0,Math.floor(x0/FX_TILE)), ty0=Math.max(0,Math.floor(y0/FX_TILE)), tx1=Math.min(Math.ceil(doc.w/FX_TILE)-1,Math.floor(x1/FX_TILE)), ty1=Math.min(Math.ceil(doc.h/FX_TILE)-1,Math.floor(y1/FX_TILE));
  for (let ty=ty0; ty<=ty1; ty++) for (let tx=tx0; tx<=tx1; tx++){ const key=ty*10000+tx; if (c.tiles.has(key)) continue; c.tiles.add(key); fxTile(c, tx*FX_TILE, ty*FX_TILE); }
}
function fxTile(c, x, y){
  const t=c.fx, r=clipRect(x,y,FX_TILE,FX_TILE); if(!r.w||!r.h) return;
  const sig = t==='blur' ? 0.6+S.blurAmt*14 : t==='sharpen' ? 1.1 : 0, m=Math.ceil(sig*3);
  const rr=clipRect(r.x-m, r.y-m, r.w+2*m, r.h+2*m), W=rr.w, H=rr.h, N=W*H;
  const src = c.all ? ctx2(compositeRegion(rr,W,H),{willReadFrequently:true}).getImageData(0,0,W,H) : ctx2(c.layer.canvas,{willReadFrequently:true}).getImageData(rr.x,rr.y,W,H), d=src.data;
  if (t==='smudge'){ /* raw copy: the finger moves these pixels around */ }
  else if (t==='sponge'){
    const k=S.spAmt*0.9, up=S.spMode==='sat', vib=S.spVib;
    for (let i=0;i<N*4;i+=4){
      const R=d[i], G=d[i+1], B=d[i+2], L=0.299*R+0.587*G+0.114*B;
      let f;
      if (up){ const mx=Math.max(R,G,B), mn=Math.min(R,G,B), sat = mx>0 ? (mx-mn)/mx : 0;
        f = 1 + k*1.5*(vib ? (1-sat)*(1-sat) : 1);
        if (vib){ // stop before a channel clips
          let lim=8; for (const v of [R,G,B]){ const dv=v-L; if (dv>0.5) lim=Math.min(lim,(255-L)/dv); else if (dv<-0.5) lim=Math.min(lim,L/(-dv)); }
          f=Math.min(f, Math.max(1,lim)); } }
      else f = 1-k;
      d[i]=L+(R-L)*f; d[i+1]=L+(G-L)*f; d[i+2]=L+(B-L)*f;
    }
  }
  else if (t==='dodge'||t==='burn'){
    const e=S.dbExp*1.6, sign = t==='dodge' ? 1 : -1, rg=S.dbRange, prot=S.dbProtect;
    for (let i=0;i<N*4;i+=4){
      const R=d[i]/255, G=d[i+1]/255, B=d[i+2]/255, L=0.299*R+0.587*G+0.114*B;
      const w = rg==='shadow' ? (1-L)*(1-L) : rg==='high' ? L*L : 4*L*(1-L);
      const k=e*w; if (k<0.002) continue;
      const g = sign>0 ? 1/(1+k) : 1+k; // gamma: <1 lifts, >1 lowers
      if (prot){ const L2=Math.pow(L,g); const f = L>0.002 ? L2/L : (sign>0?1+k:1);
        d[i]=Math.min(255,d[i]*f); d[i+1]=Math.min(255,d[i+1]*f); d[i+2]=Math.min(255,d[i+2]*f); }
      else { d[i]=255*Math.pow(R,g); d[i+1]=255*Math.pow(G,g); d[i+2]=255*Math.pow(B,g); }
    }
  } else {
    // premultiplied blur so transparent edges do not darken
    const ch=[0,1,2,3].map(()=>new Float32Array(N));
    for (let i=0;i<N;i++){ const a=d[i*4+3]/255; ch[0][i]=d[i*4]*a; ch[1][i]=d[i*4+1]*a; ch[2][i]=d[i*4+2]*a; ch[3][i]=d[i*4+3]; }
    const bl=ch.map(f=>gauss(Float32Array.from(f),W,H,sig));
    if (t==='blur'){
      for (let i=0;i<N;i++){ const a=bl[3][i]; d[i*4+3]=a; const ia=a>0.5?255/a:0; d[i*4]=bl[0][i]*ia; d[i*4+1]=bl[1][i]*ia; d[i*4+2]=bl[2][i]*ia; }
    } else {
      const amt=S.sharpAmt*2.2;
      for (let i=0;i<N;i++){ const a=d[i*4+3]; if(!a) continue; const ia=255/a;
        for (let k=0;k<3;k++){ const v=ch[k][i], b=bl[k][i]; d[i*4+k]=(v+amt*(v-b))*ia; } }
    }
  }
  // keep only the inner tile (the margin was there for the blur)
  const out=ctx2(c.src); const tmp=new ImageData(W,H); tmp.data.set(d);
  out.putImageData(tmp, rr.x, rr.y, r.x-rr.x, r.y-rr.y, r.w, r.h);
}
/* smudge (finger): each dab lays down the paint it carries, then picks up what is under it.
   Done in float, premultiplied — canvas compositing of soft 8-bit edges darkens the paint over hundreds of dabs */
function smudgeDab(c, x, y, dd, a){
  const r=dd/2, x0=Math.max(0,Math.floor(x-r)), y0=Math.max(0,Math.floor(y-r)), x1=Math.min(doc.w,Math.ceil(x+r)), y1=Math.min(doc.h,Math.ceil(y+r)), W=x1-x0, H=y1-y0; if (W<1||H<1) return;
  const cs=c.cs, car=c.carry, sx=c.sx || (c.sx=ctx2(c.src,{willReadFrequently:true}));
  const im=sx.getImageData(x0,y0,W,H), d=im.data, h=clamp(S.hardness,0,0.98);
  const keep = c.started ? Math.pow(0.1, 1/(11*(0.15 + S.smudge*3*a))) : 0; // dabs are ~0.09 d apart
  for (let j=0;j<H;j++){ const py=y0+j+0.5, v=Math.min(cs-1,Math.max(0,((py-(y-r))/dd*cs)|0));
    for (let i=0;i<W;i++){ const px=x0+i+0.5, t=Math.hypot(px-x,py-y)/r; if (t>=1) continue;
      const fall = t<=h ? 1 : (Math.cos((t-h)/(1-h)*Math.PI)+1)/2;
      const u=Math.min(cs-1,Math.max(0,((px-(x-r))/dd*cs)|0)), q=(v*cs+u)*4, k=(j*W+i)*4;
      const al=d[k+3]/255; let R=d[k]*al, G=d[k+1]*al, B=d[k+2]*al, A=d[k+3];
      if (c.started && car[q+3]>=0){ const w=fall*keep; R+= (car[q]-R)*w; G+=(car[q+1]-G)*w; B+=(car[q+2]-B)*w; A+=(car[q+3]-A)*w; }
      car[q]=R; car[q+1]=G; car[q+2]=B; car[q+3]=A;
      const ia = A>0.5 ? 255/A : 0; d[k]=Math.round(R*ia); d[k+1]=Math.round(G*ia); d[k+2]=Math.round(B*ia); d[k+3]=Math.round(A);
    } }
  sx.putImageData(im,x0,y0); c.started=true;
}
function marchingSegs(a, W, H, thr, sx, sy){ // outline of mask a (W×H, 0..255) as segments in doc coords
  const out=[]; const v=(x,y)=> (x<0||y<0||x>=W||y>=H) ? 0 : a[y*W+x];
  for (let y=-1;y<H;y++) for (let x=-1;x<W;x++){
    const tl=v(x,y)>thr, tr=v(x+1,y)>thr, br=v(x+1,y+1)>thr, bl=v(x,y+1)>thr;
    const c=(tl?8:0)|(tr?4:0)|(br?2:0)|(bl?1:0); if(c===0||c===15) continue;
    const T=[x+.5,y], R=[x+1,y+.5], B=[x+.5,y+1], L=[x,y+.5], seg=(p,q)=>out.push((p[0]+.5)*sx,(p[1]+.5)*sy,(q[0]+.5)*sx,(q[1]+.5)*sy);
    switch(c){ case 1: case 14: seg(L,B); break; case 2: case 13: seg(B,R); break; case 3: case 12: seg(L,R); break; case 4: case 11: seg(T,R); break;
      case 5: seg(L,T); seg(B,R); break; case 6: case 9: seg(T,B); break; case 7: case 8: seg(L,T); break; case 10: seg(T,R); seg(L,B); break; }
  }
  return new Float32Array(out);
}
/* «Удалить фон с мягким краем» (like Photoshop's Remove Background): a soft mask on the active layer.
   On the PC — BiRefNet_HR matting (true semi-transparency of hair and sheer fabric); without the PC — ISNet here. */
function pcModelNote(status, ready){ // what the PC does with the model now: it downloads once, later it only goes from disk or memory to the video card
  return status==='ready' ? ready : status==='no-weights' ? 'Скачиваю модель выделения на компьютер (~420 МБ, один раз)…' : 'Загружаю модель выделения в видеокарту…';
}
async function matteOf(src, kind){ // src canvas → {a8, W, H} soft alpha at (up to) 2560 px
  const k=Math.min(1, 2560/Math.max(src.width,src.height)), W=Math.max(1,Math.round(src.width*k)), H=Math.max(1,Math.round(src.height*k));
  const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.fillStyle='#fff'; x.fillRect(0,0,W,H); x.imageSmoothingQuality='high'; x.drawImage(src,0,0,W,H);
  if (await pcML()){
    const st=PC.caps && (PC.caps[kind]||PC.caps.subject); let use=kind;
    if (kind==='matting' && (!PC.caps.matting || PC.caps.matting.status==='downloading' || PC.caps.matting.status==='error')) use='general';
    const ok=st && (PC.caps[use]||{}).status!=='error' && (PC.caps[use]||{}).status!=='downloading';
    if (ok){ try{
      busy(true, pcModelNote((PC.caps[use]||{}).status, 'Отделяю фон на компьютере…')); await nextFrame();
      const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.95)); const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),240000); let r;
      try{ r=await fetch(sdBase()+'/proyavka/subject?kind='+use,{method:'POST', headers:{'Content-Type':'image/jpeg'}, body:blob, signal:ctl.signal}); } finally{ clearTimeout(T); }
      if (!r.ok){ let e='ошибка'; try{ e=(await r.json()).error; }catch(_){ } throw new Error(e); }
      if (PC.caps && PC.caps[use]) PC.caps[use].status='ready'; // loaded now — the next run shows no «loading»
      const bm=await createImageBitmap(await r.blob()); const m=mk(W,H), mx=ctx2(m,{willReadFrequently:true}); mx.drawImage(bm,0,0,W,H); bm.close&&bm.close();
      const d=mx.getImageData(0,0,W,H).data, a8=new Uint8Array(W*H); for (let i=0,j=0;i<a8.length;i++,j+=4) a8[i]=d[j];
      return {a8, W, H, by: use==='matting' ? 'BiRefNet matting' : 'BiRefNet'}; }
    catch(e){ console.warn('pc matte', e); toast('На компьютере не вышло ('+e.message+') — считаю здесь',3000); } }
  }
  const sess=await loadSeg(); busy(true,'Отделяю фон…'); await nextFrame();
  const N=SEG_SIZE, q=mk(N,N), qx=ctx2(q,{willReadFrequently:true}); qx.imageSmoothingQuality='high'; qx.drawImage(c,0,0,N,N);
  const px=qx.getImageData(0,0,N,N).data, inp=new Float32Array(3*N*N); for (let i=0,j=0;i<N*N;i++,j+=4){ inp[i]=px[j]/255-.5; inp[i+N*N]=px[j+1]/255-.5; inp[i+2*N*N]=px[j+2]/255-.5; }
  const res=await sess.run({[sess.inputNames[0]]: new ort.Tensor('float32',inp,[1,3,N,N])}); const y=res[sess.outputNames[0]].data;
  let mn=Infinity,mx=-Infinity; for (let i=0;i<N*N;i++){ if(y[i]<mn)mn=y[i]; if(y[i]>mx)mx=y[i]; }
  const kk=mx>mn?255/(mx-mn):0, m=mk(N,N), mc=ctx2(m), id=mc.createImageData(N,N); for (let i=0,j=0;i<N*N;i++,j+=4){ id.data[j]=id.data[j+1]=id.data[j+2]=Math.round((y[i]-mn)*kk); id.data[j+3]=255; } mc.putImageData(id,0,0);
  const big=mk(W,H), bx=ctx2(big,{willReadFrequently:true}); bx.imageSmoothingQuality='high'; bx.drawImage(m,0,0,W,H);
  const d=bx.getImageData(0,0,W,H).data, a8=new Uint8Array(W*H); for (let i=0,j=0;i<a8.length;i++,j+=4) a8[i]=d[j];
  return {a8, W, H, by:'ISNet'};
}
function rmbgOpen(){ if (!doc || panelBusy()) return; const L=AL(); if (!L || isGroup(L) || L.kind==='adj'){ toast('Выбери слой с картинкой',2000); return; }
  aiOpen({ title:'Удалить фон', local:true, sub:'слой «'+L.name+'»', goLabel:'Удалить фон', busyText:'отделяю фон…',
    hint:'Фон прячется маской слоя с мягким краем (волосы, ткань) — пиксели не трогаются, маску можно докрасить кистью. На компьютере — точная модель BiRefNet, без него — модель здесь.',
    run: async()=>{ const a=aip; await removeBackground(); setTimeout(()=>{ if (aip===a) aiDone(); },0); return {bitmaps:[]}; }, apply:()=>{} }); }
async function removeBackground(){
  if (!doc) return; if (!settle()) return;
  const L=AL(); if (isGroup(L) || L.kind==='adj'){ toast('Выбери слой с картинкой',2000); return; }
  const b=aeMaskBounds(aeM(L.canvas,{x:0,y:0,w:doc.w,h:doc.h})); if (!b){ toast('Слой пустой'); return; }
  const src=mk(b.w,b.h); ctx2(src).drawImage(L.canvas, b.x,b.y,b.w,b.h, 0,0,b.w,b.h);
  let r; try{ r=await matteOf(src,'matting'); }catch(e){ busy(false); console.error(e); toast('Фон не отделился: '+(e.message||'ошибка'),4000); return; }
  const m=mk(r.W,r.H), mx=ctx2(m), id=mx.createImageData(r.W,r.H); for (let i=0,j=0;i<r.a8.length;i++,j+=4){ id.data[j]=id.data[j+1]=id.data[j+2]=255; id.data[j+3]=r.a8[i]; } mx.putImageData(id,0,0);
  const full=mk(doc.w,doc.h), fx=ctx2(full); fx.imageSmoothingQuality='high'; fx.drawImage(m, b.x,b.y,b.w,b.h);
  if (L.mask){ const before=grabH(L.mask.canvas,{x:0,y:0,w:doc.w,h:doc.h}), t=L.mask.ctx; t.globalCompositeOperation='destination-in'; t.drawImage(full,0,0); t.globalCompositeOperation='source-over'; pushHist(pxEntry(L.mask.canvas,0,0,doc.w,doc.h,before)); }
  else { const mask={canvas:full, ctx:fx, enabled:true}; L.mask=mask; pushHist({undo(){ L.mask=null; doc.editMask=false; }, redo(){ L.mask=mask; }, bytes:doc.w*doc.h*4}); }
  L.dirty=true; thumbSoon(L); busy(false); layersChanged(); requestRender();
  toast('Фон спрятан маской ('+r.by+') — край мягкий; маску можно поправить кистью',3200);
}
/* «Выделить объект». On the home PC: BiRefNet_HR at 2048 px on the video card (the bridge, birefnet/subject.py) — hair,
   sheer fabric and thin details hold far better than ISNet. Without the PC: ISNet here, as before. */
function subjectComposite(W,H){ const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high';
  composeTree(x, (x,L)=>{ let src=L.canvas;
    if (L.mask&&L.mask.enabled){ src=mk(doc.w,doc.h); const t=ctx2(src); t.drawImage(L.canvas,0,0); t.globalCompositeOperation='destination-in'; t.drawImage(L.mask.canvas,0,0); }
    x.globalAlpha=L.opacity; blendDraw(x, L.blend, src,0,0,W,H); }, {map:(c,cv)=>c.drawImage(cv,0,0,W,H)});
  x.globalAlpha=1; x.globalCompositeOperation='destination-over'; x.fillStyle='#fff'; x.fillRect(0,0,W,H); x.globalCompositeOperation='source-over'; return c; }
function subjectApply(a8, W, H){ // a8: 0..255 per pixel at W×H → the selection (new / add / subtract like the other tools)
  const mc=mk(W,H), mx2=ctx2(mc), md=mx2.createImageData(W,H); let bx0=W,by0=H,bx1=-1,by1=-1;
  for (let i=0;i<W*H;i++){ const v=a8[i], j=i*4; md.data[j]=md.data[j+1]=md.data[j+2]=255; md.data[j+3]=v;
    if (v>127){ const xx=i%W, yy=(i/W)|0; if(xx<bx0)bx0=xx; if(xx>bx1)bx1=xx; if(yy<by0)by0=yy; if(yy>by1)by1=yy; } }
  if (bx1<0){ busy(false); toast('Не нашла выраженного главного объекта'); return false; }
  mx2.putImageData(md,0,0);
  const before=snapshotSel(), mode = sel ? S.selMode : 'new', sxk=doc.w/W, syk=doc.h/H;
  const full=mk(doc.w,doc.h), fx=ctx2(full); fx.imageSmoothingQuality='high'; fx.drawImage(mc,0,0,doc.w,doc.h);
  const segs=marchingSegs(a8,W,H,127,sxk,syk);
  const box=clipRect(bx0*sxk-4, by0*syk-4, (bx1-bx0+1)*sxk+8, (by1-by0+1)*syk+8);
  if (mode==='new' || !sel){ sel={mask:full, polys:[], inverted:false, segs, box}; }
  else {
    const m=ctx2(sel.mask); m.globalCompositeOperation = mode==='sub' ? 'destination-out' : 'source-over'; m.drawImage(full,0,0); m.globalCompositeOperation='source-over';
    const joined=new Float32Array((sel.segs?sel.segs.length:0)+segs.length); if(sel.segs) joined.set(sel.segs); joined.set(segs,sel.segs?sel.segs.length:0);
    const ob=selBBox(); sel.segs=joined; sel.box = mode==='add' ? clipRect(Math.min(ob.x,box.x),Math.min(ob.y,box.y),Math.max(ob.x+ob.w,box.x+box.w)-Math.min(ob.x,box.x),Math.max(ob.y+ob.h,box.y+box.h)-Math.min(ob.y,box.y)) : ob;
  }
  pushSelHist(before); updateSelBar(); requestRender(); busy(false); return true;
}
async function pcSubject(){ // true — done on the PC; false — use the iPad model
  const st=PC.caps && PC.caps.subject; if (!st || st.status==='error') return false;
  if (st.status==='downloading'){ toast('Точная модель выделения ещё скачивается на компьютер ('+(st.note||'')+') — пока выделяю обычной',3200); return false; }
  const k=Math.min(1, 2560/Math.max(doc.w,doc.h)), W=Math.max(1,Math.round(doc.w*k)), H=Math.max(1,Math.round(doc.h*k));
  busy(true, pcModelNote(st.status, 'Ищу главный объект на компьютере…')); await nextFrame();
  const img=subjectComposite(W,H), blob=await new Promise(r=>img.toBlob(r,'image/jpeg',0.95));
  const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(), 240000); let r;
  try{ r=await fetch(sdBase()+'/proyavka/subject',{method:'POST', headers:{'Content-Type':'image/jpeg'}, body:blob, signal:ctl.signal}); } finally{ clearTimeout(T); }
  if (!r.ok){ let e='ошибка'; try{ e=(await r.json()).error; }catch(_){ } throw new Error(e); }
  const bm=await createImageBitmap(await r.blob()); const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.drawImage(bm,0,0,W,H); bm.close&&bm.close();
  const d=x.getImageData(0,0,W,H).data, a8=new Uint8Array(W*H); for (let i=0,j=0;i<a8.length;i++,j+=4) a8[i]=d[j];
  PC.caps.subject={status:'ready', note:st.note};
  if (subjectApply(a8,W,H)) toast('Объект выделен на компьютере (BiRefNet). Край можно поправить лассо или «Край…»',3200);
  return true;
}
async function selectSubject(){
  if (!doc || xf || stroke) return;
  if (await pcML()){ try{ if (await pcSubject()) return; }catch(e){ console.warn('pc subject', e); busy(false); toast('На компьютере не вышло ('+e.message+') — выделяю обычной моделью',3600); } }
  let sess;
  try{ sess=await loadSeg(); }
  catch(err){ console.error(err); busy(false);
    if (err.message==='cancel'){ toast('Загрузка модели отменена. Скачанные части сохранятся'); return; }
    if (err.message==='stall' || /fetch|http|network|Load failed/i.test(err.message)) toast('Модель не скачалась: соединение оборвалось или очень медленное. Попробуй ещё раз, скачанные части сохранятся.',6000);
    else toast('Модель выделения не запустилась в этом окне ('+(err.message||'ошибка')+'). Сработает, когда Проявка будет жить на ПК.',6000);
    return; }
  busy(true,'Ищу главный объект…'); await nextFrame();
  try{
    const N=SEG_SIZE, c=subjectComposite(N,N), x=ctx2(c,{willReadFrequently:true});
    const px=x.getImageData(0,0,N,N).data, inp=new Float32Array(3*N*N);
    for (let i=0,j=0;i<N*N;i++,j+=4){ inp[i]=px[j]/255-.5; inp[i+N*N]=px[j+1]/255-.5; inp[i+2*N*N]=px[j+2]/255-.5; }
    const res=await sess.run({[sess.inputNames[0]]: new ort.Tensor('float32',inp,[1,3,N,N])});
    const y=res[sess.outputNames[0]].data; let mn=Infinity,mx=-Infinity; for(let i=0;i<N*N;i++){ if(y[i]<mn)mn=y[i]; if(y[i]>mx)mx=y[i]; }
    const k=mx>mn?255/(mx-mn):0, a8=new Uint8Array(N*N); for (let i=0;i<N*N;i++) a8[i]=Math.round((y[i]-mn)*k);
    if (subjectApply(a8,N,N)) toast('Объект выделен. Край можно поправить лассо в режиме «Добавить» или «Вычесть»',3200);
  }catch(err){ console.error(err); busy(false); toast('Выделение не получилось: '+(err.message||'ошибка'),4000); }
}
$('#bSubject').onclick=()=>{ if (!settle()) return; selectSubject(); };

/* ============ content-aware fill (PatchMatch in a worker, result on a new layer) ============ */
let pmWorkerURL=null;
function pmWorker(){ if(!pmWorkerURL) pmWorkerURL=URL.createObjectURL(new Blob([document.getElementById('pmSrc').textContent],{type:'text/javascript'})); return new Worker(pmWorkerURL); }
function compositeRegion(r, cw, ch){
  const c=mk(cw,ch), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high';
  composeTree(x, (x,L)=>{ let src=L.canvas;
    if (L.mask&&L.mask.enabled){ const t=mk(r.w,r.h), tx=ctx2(t); tx.drawImage(L.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h); tx.globalCompositeOperation='destination-in'; tx.drawImage(L.mask.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
      x.globalAlpha=L.opacity; blendDraw(x, L.blend, t,0,0,cw,ch); return; }
    x.globalAlpha=L.opacity; blendDraw(x, L.blend, src,r.x,r.y,r.w,r.h,0,0,cw,ch); }, {map:(c,cv)=>c.drawImage(cv,r.x,r.y,r.w,r.h,0,0,cw,ch)});
  x.globalAlpha=1; x.globalCompositeOperation='source-over'; return c;
}
async function contentAwareFill(){
  if (!sel){ toast('Сначала выдели то, что нужно убрать'); return; }
  const b=selBBox(); if(!b.w||!b.h){ toast('Пустое выделение'); return; }
  // context around the hole: generous margin so the algorithm has material to borrow from
  const mg=Math.max(64, Math.round(Math.max(b.w,b.h)*0.6));
  const r=clipRect(b.x-mg, b.y-mg, b.w+2*mg, b.h+2*mg);
  const k=Math.min(1, 1200/Math.max(r.w,r.h)), cw=Math.max(8,Math.round(r.w*k)), ch=Math.max(8,Math.round(r.h*k));
  busy(true,'Заливаю с учётом содержимого…'); await nextFrame();
  const img=compositeRegion(r,cw,ch), rgba=ctx2(img).getImageData(0,0,cw,ch).data;
  const mc=mk(cw,ch), mx=ctx2(mc,{willReadFrequently:true}); mx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,cw,ch);
  const ma=mx.getImageData(0,0,cw,ch).data; let hole=new Uint8Array(cw*ch); for(let i=0;i<cw*ch;i++) hole[i]=ma[i*4+3]>100?1:0;
  // grow the hole a little so no halo of the removed object survives
  const rd=Math.max(2,Math.round(6*k)+1), tmp=new Uint8Array(cw*ch);
  for (let y=0;y<ch;y++){ let run=-1e9; for(let x=0;x<cw;x++){ if(hole[y*cw+x]) run=x; tmp[y*cw+x]= x-run<=rd ?1:0; } run=1e9; for(let x=cw-1;x>=0;x--){ if(hole[y*cw+x]) run=x; if(run-x<=rd) tmp[y*cw+x]=1; } }
  hole=new Uint8Array(cw*ch);
  for (let x=0;x<cw;x++){ let run=-1e9; for(let y=0;y<ch;y++){ if(tmp[y*cw+x]) run=y; if(y-run<=rd) hole[y*cw+x]=1; } run=1e9; for(let y=ch-1;y>=0;y--){ if(tmp[y*cw+x]) run=y; if(run-y<=rd) hole[y*cw+x]=1; } }
  let known=0; for(let i=0;i<cw*ch;i++) if(!hole[i]) known++;
  if (known < cw*ch*0.15){ busy(false); toast('Выделение почти на весь кадр — заливке не из чего брать фон'); return; }
  let out;
  try{
    out = await new Promise((res,rej)=>{ const w=pmWorker();
      w.onmessage=e=>{ if(e.data.progress!=null) busy(true,`Заливаю с учётом содержимого… ${Math.round(e.data.progress*100)}%`); if(e.data.done){ w.terminate(); res(e.data.out); } };
      w.onerror=err=>{ w.terminate(); rej(err); };
      w.postMessage({W:cw,H:ch,rgba:new Uint8ClampedArray(rgba),mask:hole,opts:{r:3,minSize:32,sig:0.5,itCoarse:14,itMid:7,itFine:4}}); });
  }catch(err){ console.error(err); busy(false); toast('Заливка не получилась'); return; }
  // keep only the filled hole, scale back to document pixels, put on its own layer above the current one
  const rc=mk(cw,ch), rx=ctx2(rc), id=rx.createImageData(cw,ch); id.data.set(out); for(let i=0;i<cw*ch;i++) id.data[i*4+3]=hole[i]?255:0; rx.putImageData(id,0,0);
  const L=newLayer('Заливка'); L.ctx.imageSmoothingQuality='high'; L.ctx.drawImage(rc,0,0,cw,ch,r.x,r.y,r.w,r.h);
  insertLayer(L, doc.active+1, 'Готово: заливка на отдельном слое'); busy(false); thumbSoon(L);
}

