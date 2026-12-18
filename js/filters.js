"use strict";
/* Проявка · js/filters.js — фильтры: глубина, свет, размытие при малой глубине резкости, шум, Гаусс/резкость, софт-фокус, размытие маски, пластика. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ depth map (Depth Anything V2 Small, on the iPad): select by depth, haze, depth blur ============
   The map is computed once per picture state from the visible composite (long side 518 px), then reused:
   near ∈ [0..1], 1 = closest to the camera. */
let depthMap=null, depthBelowMap=null, depthLoading=null, dep=null, depPrev=null, depRaf=0;
const DEP_DEF={oref:null, otol:0.02, osoft:0.04, lx:null, ly:null, lplan:'all', lstr:0.7, lh:0.35, lrad:0.6, lrel:0.5, lrim:false, lshad:0.85, lsoft:0.03, lspec:0.25, mode:'sel', ref:null, href:null, htol:0.25, grow:0.4, pickColor:false, near:0.08, far:0.08, soft:0.06, start:0.45, dens:0.75, hsoft:0.5, blur:0.5, dof:0.06, bright:0.45, blades:0, cat:0, show:false};
// below: a layer — the depth is taken from the picture under it (for putting that layer behind things)
async function depthCompute(below){
  const idx = below ? doc.layers.indexOf(below) : -1, key=contentVer+'|'+idx, have = below ? depthBelowMap : depthMap;
  if (have && have.key===key && have.w0===doc.w && have.h0===doc.h) return have;
  if (depthLoading){ await depthLoading.catch(()=>{}); return depthCompute(below); }
  const flatFn = below ? (k=>{ const w=Math.max(1,Math.round(doc.w*k)), h=Math.max(1,Math.round(doc.h*k)), c=mk(w,h), x=ctx2(c); x.fillStyle='#fff'; x.fillRect(0,0,w,h); x.drawImage(compositeBelow({x:0,y:0,w:doc.w,h:doc.h},w,h,idx),0,0); return c; }) : (k=>flatten(k,true));
  depthLoading=(async()=>{
    const sess=await mlSession('depth', MODELS.depth, 'Загружаю модель глубины (один раз, ~27 МБ)', false);
    busy(true,'Считаю глубину…'); await nextFrame();
    const k=518/Math.max(doc.w,doc.h), w=Math.max(14,Math.round(doc.w*k/14)*14), h=Math.max(14,Math.round(doc.h*k/14)*14), N=w*h;
    const c=mk(w,h), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(flatFn(Math.min(1,2*k)),0,0,w,h);
    const d=x.getImageData(0,0,w,h).data, inp=new Float32Array(3*N), M=[0.485,0.456,0.406], SD=[0.229,0.224,0.225];
    for (let i=0;i<N;i++) for (let ch=0;ch<3;ch++) inp[ch*N+i]=(d[i*4+ch]/255-M[ch])/SD[ch];
    const res=await sess.run({[sess.inputNames[0]]: new ort.Tensor('float32',inp,[1,3,h,w])});
    const y=res[sess.outputNames[0]].data;
    const smp=Float32Array.from(y).sort(), lo=smp[Math.floor(N*0.01)], hi=smp[Math.floor(N*0.995)], near=new Float32Array(N);
    for (let i=0;i<N;i++) near[i]=clamp((y[i]-lo)/Math.max(1e-6,hi-lo),0,1);
    busy(true,'Уточняю края по картинке…'); await nextFrame();
    const dm=Object.assign({ver:contentVer, key, w0:doc.w, h0:doc.h}, depthRefine(near,w,h,flatFn));
    if (below) depthBelowMap=dm; else depthMap=dm;
    busy(false); return dm;
  })();
  try{ return await depthLoading; } finally{ depthLoading=null; }
}
/* the network sees the picture at 518 px, so its edges are soft and blocky. A guided filter (He et al.) at up to 1536 px
   snaps them to the real edges of the picture — otherwise haze and blur leave a halo around figures */
function boxMean(src,W,H,r){ const t=new Float32Array(W*H), o=new Float32Array(W*H);
  for (let y=0;y<H;y++){ const row=y*W; let acc=0; for (let x=-r-1;x<r;x++) acc+= x>=0&&x<W ? src[row+x] : (x<0?src[row]:src[row+W-1]);
    for (let x=0;x<W;x++){ const a=x+r, b=x-r-1; acc+= (a<W?src[row+a]:src[row+W-1]) - (b>=0?src[row+b]:src[row]); t[row+x]=acc/(2*r+1); } }
  for (let x=0;x<W;x++){ let acc=0; for (let y=-r-1;y<r;y++) acc+= t[(y<0?0:y>=H?H-1:y)*W+x];
    for (let y=0;y<H;y++){ const a=Math.min(H-1,y+r), b=y-r-1; acc+= t[a*W+x] - t[(b<0?0:b)*W+x]; o[y*W+x]=acc/(2*r+1); } }
  return o; }
/* joint bilateral upsampling with a "farther" bias: each pixel takes the depth of nearby low-res samples that look like it
   (similar colour), leaning to the far ones. The network smears a figure's depth onto the background around it; background
   pixels there look like background, so they get the background's depth back — no clearing in the haze, no glow in the blur */
function depthJBU(near,w,h,gLow,W,H,gHigh){
  const out=new Float32Array(W*H), R=8, ST=2, ss=2*5*5, sr=2*0.07*0.07, sx=w/W, sy=h/H, vals=new Float32Array(100), wts=new Float32Array(100);
  for (let y=0;y<H;y++){ const fy=(y+0.5)*sy-0.5, cy=Math.round(fy);
    for (let x=0;x<W;x++){ const fx=(x+0.5)*sx-0.5, cx=Math.round(fx), j=(y*W+x)*4, r0=gHigh[j]/255, g0=gHigh[j+1]/255, b0=gHigh[j+2]/255;
      let ws=0, vs=0, n=0;
      for (let dy=-R; dy<=R; dy+=ST){ const yy=cy+dy; if (yy<0||yy>=h) continue;
        for (let dx=-R; dx<=R; dx+=ST){ const xx=cx+dx; if (xx<0||xx>=w) continue; const q=yy*w+xx, k=q*4;
          const dr=gLow[k]/255-r0, dg=gLow[k+1]/255-g0, db=gLow[k+2]/255-b0, ddx=xx-fx, ddy=yy-fy;
          const wt=Math.exp(-(ddx*ddx+ddy*ddy)/ss-(dr*dr+dg*dg+db*db)/sr)+1e-6; ws+=wt; vs+=wt*near[q]; vals[n]=near[q]; wts[n]=wt; n++; } }
      const m=vs/ws; let wl=0, vl=0; for (let i=0;i<n;i++) if (vals[i]<=m){ wl+=wts[i]; vl+=wts[i]*vals[i]; }
      out[y*W+x] = wl>0 ? 0.35*m+0.65*(vl/wl) : m; } }
  return out;
}
function depthRefine(near,w,h,flatFn){
  const k=Math.min(1,1024/Math.max(doc.w,doc.h)), W=Math.max(1,Math.round(doc.w*k)), H=Math.max(1,Math.round(doc.h*k)), N=W*H;
  const flat=(flatFn||(q=>flatten(q,true)))(k), gd=ctx2(flat,{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const lc=mk(w,h), lx=ctx2(lc,{willReadFrequently:true}); lx.imageSmoothingQuality='high'; lx.drawImage(flat,0,0,w,h);
  const p=depthJBU(near,w,h,lx.getImageData(0,0,w,h).data,W,H,gd);
  // guide: the picture itself (luminance with a bit of chroma so a blue cloth on a dark wall still has an edge)
  const I=new Float32Array(N);
  for (let i=0;i<N;i++){ const r=gd[i*4]/255, g=gd[i*4+1]/255, b=gd[i*4+2]/255; I[i]=0.5*(0.299*r+0.587*g+0.114*b)+0.25*(b-r+1)*0.5+0.25*(r-g+1)*0.5; }
  const R=Math.max(3,Math.round(Math.max(W,H)/150)), eps=0.0012;
  const mI=boxMean(I,W,H,R), mP=boxMean(p,W,H,R), II=new Float32Array(N), IP=new Float32Array(N);
  for (let i=0;i<N;i++){ II[i]=I[i]*I[i]; IP[i]=I[i]*p[i]; }
  const mII=boxMean(II,W,H,R), mIP=boxMean(IP,W,H,R), A=new Float32Array(N), B=new Float32Array(N);
  for (let i=0;i<N;i++){ const v=mII[i]-mI[i]*mI[i], c=mIP[i]-mI[i]*mP[i], a=c/(v+eps); A[i]=a; B[i]=mP[i]-a*mI[i]; }
  const mA=boxMean(A,W,H,R), mB=boxMean(B,W,H,R), out=new Float32Array(N);
  for (let i=0;i<N;i++) out[i]=clamp(mA[i]*I[i]+mB[i],0,1);
  return {w:W, h:H, near:out};
}
const smooth01 = (a,b,v) => { if (b<=a) return v>=b?1:0; const t=clamp((v-a)/(b-a),0,1); return t*t*(3-2*t); };
function depthAt(m, dx, dy){ // bilinear, doc coords
  const fx=clamp(dx/m.w0*m.w-0.5,0,m.w-1), fy=clamp(dy/m.h0*m.h-0.5,0,m.h-1), x0=fx|0, y0=fy|0, x1=Math.min(m.w-1,x0+1), y1=Math.min(m.h-1,y0+1), tx=fx-x0, ty=fy-y0, n=m.near;
  return (n[y0*m.w+x0]*(1-tx)+n[y0*m.w+x1]*tx)*(1-ty)+(n[y1*m.w+x0]*(1-tx)+n[y1*m.w+x1]*tx)*ty; }
function depSelW(v,t){ const r=t.ref??0.5; return smooth01(r-t.far-t.soft-0.001, r-t.far, v) * (1-smooth01(r+t.near, r+t.near+t.soft+0.001, v)); }
/* the tapped object, grown over the depth map from the tap: neighbours join while depth changes smoothly,
   a jump in depth (the silhouette against the background) stops it. Arms, legs, cloth that touch the body come along. */
function depthObject(t){
  const m=depthMap, key=t.hx+','+t.hy+','+t.htol+','+m.ver; if (t._objKey===key) return t._obj;
  const W=m.w, H=m.h, n=m.near, obj=new Uint8Array(W*H), q=new Int32Array(W*H), step=0.012+t.htol*0.08;
  const sx=clamp(Math.floor(t.hx/m.w0*W),0,W-1), sy=clamp(Math.floor(t.hy/m.h0*H),0,H-1); let qh=0, qt=0; obj[sy*W+sx]=1; q[qt++]=sy*W+sx;
  const floorV=t.href-0.45;
  while (qh<qt){ const i=q[qh++], x=i%W, y=(i/W)|0, v=n[i];
    for (const j of [x>0?i-1:-1, x<W-1?i+1:-1, y>0?i-W:-1, y<H-1?i+W:-1]){ if (j<0||obj[j]) continue; const u=n[j]; if (Math.abs(u-v)<=step && u>floorV){ obj[j]=1; q[qt++]=j; } } }
  // soften by a pixel so the edge is not stair-stepped
  const f=new Float32Array(W*H); for (let i=0;i<f.length;i++) f[i]=obj[i]; gauss(f,W,H,0.7);
  t._obj=f; t._objKey=key; return f;
}
function depHazeW(v,t,i){
  if (t.href!=null){ // object protected: haze right behind it, growing with distance by «Нарастание»
    const o = i!=null ? depthObject(t)[i] : 0, nearer=smooth01(t.href-0.02, t.href+0.01, v), keep=Math.max(o,nearer);
    const far=clamp((t.href-v)/Math.max(0.05,t.href),0,1);
    return t.dens*(1-keep)*((1-t.grow)+t.grow*Math.sqrt(far)); }
  const f=1-v, a=t.start, b=a+(1-a)*t.hsoft+0.02; return t.dens*smooth01(a,b,f); }
function depRadius(v,t,maxR){ const r=t.ref??depthMap.focusGuess; return maxR*smooth01(t.dof, t.dof+0.3, Math.abs(v-r)); }
function depBg(v,t){ const r=t.ref??depthMap.focusGuess; return v < r-t.dof-0.04 ? 1 : 0; }
async function depthOpen(){
  if (!doc) return; if (!settle()) return;
  try{ await depthCompute(); }
  catch(err){ if (err.message!=='cancel') console.error(err); busy(false);
    if (err.message==='cancel') toast('Загрузка модели отменена. Скачанные части сохранятся');
    else if (err.message==='stall' || /fetch|http|network|Load failed/i.test(err.message)) toast('Модель глубины не скачалась: соединение оборвалось. Попробуй ещё раз, скачанные части сохранятся',6000);
    else toast('Глубина не посчиталась: '+(err.message||'ошибка'),5000);
    return; }
  if (S.tool!=='depth') return;
  const m=depthMap; if (m.focusGuess==null){ let best=0; for (let i=0;i<m.near.length;i++) if (m.near[i]>best) best=m.near[i]; m.focusGuess=best*0.92; }
  dep={ t:Object.assign({}, DEP_DEF, dep && dep.t.mode!=='light' ? {mode:dep.t.mode}:{}, RELIGHT.open ? {mode:'light'} : {}, {lamps:[], cur:0}), pv:null }; RELIGHT.open=false; lampRestore(); // №195 «Свет» lives only in «Фильтр»
  $('#depthbar').hidden=false; if (dep.t.mode==='occl') occlLoad(); depthBuild(); depthPreview(); updateSelBar();
}
function depthClose(){ lightDrop(); dep=null; depPrev=null; $('#depthbar').hidden=true; updateSelBar(); renderOverlay(); }
function depthTap(dx,dy){ if(!dep){ depthOpen().then(()=>{ if(dep) depthTap(dx,dy); }); return; } if(!depthMap) return;
  if (dep.t.mode==='haze'){
    if (dep.t.pickColor){ const c=samplePixel(dx,dy); dep.t.pickColor=false; if(c){ setColor(c,false); pushRecent(S.color); toast('Цвет дымки взят с картинки',1200); } depthBuild(); return; }
    dep.t.href=depthAt(depthMap,dx,dy); dep.t.hx=dx; dep.t.hy=dy; depthBuild(); depthPreview(); return; }
  if (dep.t.mode==='occl'){ if (!dep.occ) return; dep.t.oref=depthAt(dep.occ,dx,dy); depthBuild(); depthPreview(); return; }
  if (dep.t.mode==='light'){
    if (dep.t.pickColor){ const c=samplePixel(dx,dy); dep.t.pickColor=false; if(c){ setColor(c,false); pushRecent(S.color); toast('Цвет света взят с картинки',1200); } depthBuild(); return; }
    const vm=viewM(), sc=Math.hypot(vm[0],vm[1]), hit=(dep.t.lamps||[]).findIndex((o,i)=>o && o.lx!=null && i!==dep.t.cur && Math.hypot(o.lx-dx,o.ly-dy)*sc<26);
    if (hit>=0){ lampPick(hit); return; }
    dep.t.lx=dx; dep.t.ly=dy; depthBuild(); depthPreview(); return; }
  dep.t.ref=depthAt(depthMap,dx,dy); depthBuild(); depthPreview(); }
function depthBuild(){
  const box=$('#depthbar'), t=dep.t; box.textContent=''; box.classList.toggle('lp', t.mode==='light'); if (t.mode==='light'){ lightBuild(box); return; }
  if (t.mode==='occl' && occlOk() && dep.occL!==AL()) occlLoad();
  const head=document.createElement('div'); head.className='eh'; head.innerHTML=(t.mode==='light'?'Свет':'Глубина')+' <span></span>';
  head.lastChild.textContent = t.mode==='occl' ? (!occlOk() ? 'выбери слой со вставленным объектом (не нижний)' : !dep.occ ? 'считаю глубину под слоем…' : t.oref==null ? 'тапни туда, где объект стоит (опора, ноги, низ)' : 'красным — где объект уйдёт за ближние предметы')
    : t.mode==='light' ? (t.pickColor ? 'тапни по картинке — возьму оттуда цвет' : t.lx==null ? 'тапни, откуда идёт свет лампы '+(t.cur+1) : 'тап — передвинуть лампу '+(t.cur+1)+', тап по другой — выбрать её') : t.mode==='sel' ? (t.ref==null?'тапни по объекту — выделится всё на его глубине':'тап по другому месту — новая глубина')
    : t.mode==='haze' ? (t.pickColor ? 'тапни по картинке — возьму оттуда цвет' : t.href==null ? 'тап по объекту — дымка встанет сразу за ним' : 'дымка прилегает к объекту; тап по другому — сменить') : (t.ref==null?'тапни по тому, что должно остаться резким':'тап — другая точка фокуса');
  box.append(head);
  const seg=document.createElement('div'); seg.className='seg';
  for (const [k,l] of [['sel','Выделение'],['haze','Дымка'],['blur','Размытие'],['occl','За объект']]){ const b=document.createElement('button'); b.textContent=l; b.className=t.mode===k?'on':''; b.onclick=()=>{ if (t.mode==='light' && k!=='light') lightDrop(); t.mode=k; if (k==='occl') occlLoad(); depthBuild(); depthPreview(); }; seg.append(b); }
  if (t.mode!=='light') box.append(seg);
  const row=(label,key,min,max,fmt)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label;
    const v=r.lastChild, show=()=>v.textContent=fmt(t[key]); show();
    hslider(r.children[1], {min, max, get:()=>t[key], set:x=>{ t[key]=x; show(); if(!depRaf) depRaf=requestAnimationFrame(depthPreview); }}); box.append(r); };
  const colorRow=()=>{ const sw=document.createElement('div'); sw.className='er'; sw.innerHTML='<label>Цвет</label><div style="display:flex;gap:6px"><button id="dpSwatch" class="pickHere" aria-label="Выбрать цвет" style="flex:1"></button><button class="chk" id="dpPick">Пипетка</button></div><span></span>';
    const b=sw.querySelector('#dpSwatch'); b.style.cssText+='height:30px;border-radius:8px;border:1px solid var(--line);background:'+S.color;
    b.onclick=e=>{ e.stopPropagation(); openPickerAt(b); };
    const pk=sw.querySelector('#dpPick'); pk.classList.toggle('on',!!t.pickColor); pk.onclick=()=>{ t.pickColor=!t.pickColor; depthBuild(); };
    box.append(sw); };
  const pc=x=>Math.round(x*100)+'%';
  if (t.mode==='sel'){ row('Ближе','near',0,0.6,pc); row('Дальше','far',0,0.6,pc); row('Мягкость края','soft',0,0.3,pc); }
  else if (t.mode==='haze'){
    if (t.href==null){ row('Начало','start',0,0.95,pc); row('Плотность','dens',0.05,1,pc); row('Переход','hsoft',0,1,pc); }
    else { row('Захват объекта','htol',0,0.6,pc); row('Плотность','dens',0.05,1,pc); row('Нарастание','grow',0,1,pc);
      const rr=document.createElement('div'); rr.className='er'; rr.innerHTML='<label>Объект</label><button class="chk">Сбросить — дымка по всей глубине</button><span></span>';
      rr.children[1].onclick=()=>{ t.href=null; depthBuild(); depthPreview(); }; box.append(rr); }
    colorRow(); }
  else if (t.mode==='occl'){ if (dep.occ && t.oref!=null){ row('Запас','otol',0,0.2,pc); row('Мягкость края','osoft',0.005,0.2,pc); } }
  else if (t.mode==='light'){
    const sg=document.createElement('div'); sg.className='er'; sg.innerHTML='<label>Свет</label><div class="seg"></div><span></span>';
    for (const [k,l] of [[false,'Спереди'],[true,'Контровой']]){ const b=document.createElement('button'); b.textContent=l; b.className=t.lrim===k?'on':''; b.onclick=()=>{ t.lrim=k; depthBuild(); depthPreview(); }; sg.children[1].append(b); }
    box.append(sg);
    const lr=document.createElement('div'); lr.className='er'; lr.innerHTML='<label>Лампа</label><div class="seg" id="lampSeg"></div><span></span>';
    const nL=Math.max((t.lamps||[]).length, t.cur+1);
    for (let i=0;i<nL;i++){ const b=document.createElement('button'); b.textContent=String(i+1); b.className=i===t.cur?'on':''; b.onclick=()=>lampPick(i); lr.children[1].append(b); }
    if (nL<3){ const b=document.createElement('button'); b.textContent='＋'; b.title='Ещё лампа (до трёх)'; b.onclick=lampAdd; lr.children[1].append(b); }
    if (nL>1 || t.lx!=null){ const b=document.createElement('button'); b.textContent='×'; b.title='Убрать эту лампу'; b.onclick=lampDel; lr.children[1].append(b); }
    box.append(lr);
    const pl=document.createElement('div'); pl.className='er'; pl.innerHTML='<label>План</label><div class="seg" id="lampPlan"></div><span></span>';
    for (const [k,l] of [['all','Весь'],['front','Передний'],['mid','Средний'],['back','Задний']]){ const b=document.createElement('button'); b.textContent=l; b.dataset.p=k; b.className=(t.lplan||'all')===k?'on':''; b.onclick=()=>{ t.lplan=k; depthBuild(); depthPreview(); }; pl.children[1].append(b); }
    pl.title='Какой план подсвечивает эта лампа — по карте глубины'; box.append(pl);
    row('Сила','lstr',0.05,1,pc); row('Высота','lh',0,1,pc); row('Дальность','lrad',0.05,1.5,pc); row('Рельеф','lrel',0,1,pc);
    if (!t.lrim){ row('Тени','lshad',0,1,pc); row('Размер источника','lsoft',0,0.2,pc); row('Блики','lspec',0,1,pc); } colorRow(); }
  else { row('Сила','blur',0.05,1,pc); row('Резкая зона','dof',0,0.5,pc); row('Блики','bright',0,1,pc); row('Кошачий глаз','cat',0,1,pc);
    const sg=document.createElement('div'); sg.className='er'; sg.innerHTML='<label>Диафрагма</label><div class="seg"></div><span></span>';
    for (const [k,l] of [[0,'Круг'],[6,'6 лепестков'],[8,'8']]){ const b=document.createElement('button'); b.textContent=l; b.className=t.blades===k?'on':''; b.onclick=()=>{ t.blades=k; depthBuild(); depthPreview(); }; sg.children[1].append(b); }
    box.append(sg); }
  const foot=document.createElement('div'); foot.className='eb';
  const mapB=document.createElement('button'); mapB.className='chk'+(t.show?' on':''); mapB.textContent='Карта'; mapB.onclick=()=>{ t.show=!t.show; mapB.classList.toggle('on',t.show); depthPreview(); };
  const sp=document.createElement('span'); sp.style.flex='1';
  const cancel=document.createElement('button'); cancel.textContent='Закрыть'; cancel.onclick=()=>{ depthClose(); setTool('tap'); };
  const ok=document.createElement('button'); ok.className='pri'; ok.textContent = t.mode==='sel' ? 'Выделить' : t.mode==='haze' ? 'Добавить дымку' : t.mode==='occl' ? 'Спрятать за ближним' : t.mode==='light' ? 'Добавить свет' : 'Размыть'; ok.onclick=depthApply;
  foot.append(mapB, sp);
  if (t.mode==='sel'){ const adj=document.createElement('button'); adj.textContent='＋ Коррекция'; adj.title='Корректирующий слой с маской по этой глубине'; adj.onclick=()=>{ if(t.ref==null){ toast('Сначала тапни по объекту'); return; }
      dialog('<h3>Коррекция по глубине</h3><p>Корректирующий слой ляжет сверху с маской по выбранной глубине — её можно докрасить.</p>',
        [['Кривые',()=>depthAdj('curves'),false,'свет и контраст'],['Цветовой баланс',()=>depthAdj('balance'),false,'тёплее / холоднее'],['Цветовой тон / Насыщенность',()=>depthAdj('hue'),false,'приглушить или оживить цвет'],['Уровни',()=>depthAdj('levels'),false,'чёрная и белая точки'],['Отмена',null]],{list:true}); };
    foot.append(adj); }
  if (t.mode==='light'){ const rl=document.createElement('button'); rl.className='ai'; rl.id='relightGo'; rl.textContent='✦ Переосветить'; rl.title='Нейросеть перерисует свет кадра по этим лампам: родной свет можно приглушить, тени и блики — настоящие'; rl.onclick=relightAI; foot.append(rl); }
  foot.append(cancel, ok); box.append(foot);
}
function depthPreview(){ depRaf=0; if(!dep||!depthMap) return; const m=depthMap, t=dep.t, N=m.w*m.h;
  if (t.show){ const c=mk(m.w,m.h), x=ctx2(c), id=x.createImageData(m.w,m.h); for (let i=0;i<N;i++){ const g=m.near[i]*255; id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=g; id.data[i*4+3]=235; } x.putImageData(id,0,0); depPrev=c; renderOverlay(); return; }
  if (t.mode==='blur'){ depPrev=depthBlurPreview(); renderOverlay(); return; }
  if (t.mode==='light'){ depPrev=null; lightUpdate(); renderOverlay(); return; }
  if (t.mode==='occl'){ const o=dep.occ; if (!o || t.oref==null || !occlOk()){ depPrev=null; renderOverlay(); return; }
    const la=occlLayerAlpha(o), c2=mk(o.w,o.h), x2=ctx2(c2), id2=x2.createImageData(o.w,o.h), d2=id2.data;
    for (let i=0;i<o.w*o.h;i++){ const h=1-occlW(o.near[i],t); d2[i*4]=235; d2[i*4+1]=50; d2[i*4+2]=50; d2[i*4+3]=h*la[i]*170; }
    x2.putImageData(id2,0,0); depPrev=c2; renderOverlay(); return; }
  const c=mk(m.w,m.h), x=ctx2(c), id=x.createImageData(m.w,m.h), d=id.data;
  if (t.mode==='sel'){ if (t.ref==null){ depPrev=null; renderOverlay(); return; }
    for (let i=0;i<N;i++){ const w=depSelW(m.near[i],t); d[i*4]=235; d[i*4+1]=50; d[i*4+2]=50; d[i*4+3]=(1-w)*140; } }
  else { const col=hexRGB(S.color); for (let i=0;i<N;i++){ d[i*4]=col[0]; d[i*4+1]=col[1]; d[i*4+2]=col[2]; d[i*4+3]=depHazeW(m.near[i],t,i)*255; } }
  x.putImageData(id,0,0); depPrev=c; renderOverlay();
}
function hexRGB(h){ const v=parseInt(String(h).replace('#',''),16); return [(v>>16)&255,(v>>8)&255,v&255]; }
/* depth blur: a few blur levels (premultiplied), per pixel mixed by the radius its depth asks for */
function blurMix(src, W, H, radiusAt, maxR, bgAt){
  const N=W*H, lv=[0, maxR/4, maxR/2, maxR], P=[0,1,2,3].map(()=>new Float32Array(N));
  for (let i=0;i<N;i++){ const a=src[i*4+3]/255; P[0][i]=src[i*4]*a; P[1][i]=src[i*4+1]*a; P[2][i]=src[i*4+2]*a; P[3][i]=src[i*4+3]; }
  const L=lv.map((s,l)=> l===0 ? P : P.map(ch=>gauss(Float32Array.from(ch),W,H,s/2)));
  // background behind the sharp subject is blurred only from background (normalised convolution) — the subject does not glow into it
  let LB=null, BG=null;
  if (bgAt){ BG=new Float32Array(N); for (let y=0;y<H;y++) for (let x=0;x<W;x++) BG[y*W+x]=bgAt(x,y);
    LB=lv.map((s,l)=>{ if (l===0) return P; const wb=gauss(Float32Array.from(BG),W,H,s/2);
      return P.map(ch=>{ const t=new Float32Array(N); for (let i=0;i<N;i++) t[i]=ch[i]*BG[i]; gauss(t,W,H,s/2); for (let i=0;i<N;i++) t[i]= wb[i]>0.02 ? t[i]/wb[i] : ch[i]; return t; }); }); }
  const out=new Uint8ClampedArray(N*4);
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x, r=Math.min(maxR, radiusAt(x,y)); let l=0; while (l<lv.length-2 && r>lv[l+1]) l++;
    const LL = BG && BG[i]>0.5 ? LB : L;
    const t = lv[l+1]>lv[l] ? clamp((r-lv[l])/(lv[l+1]-lv[l]),0,1) : 0, A=LL[l], B=LL[l+1];
    const a=A[3][i]+(B[3][i]-A[3][i])*t, ia=a>0.5?255/a:0;
    out[i*4]=(A[0][i]+(B[0][i]-A[0][i])*t)*ia; out[i*4+1]=(A[1][i]+(B[1][i]-A[1][i])*t)*ia; out[i*4+2]=(A[2][i]+(B[2][i]-A[2][i])*t)*ia; out[i*4+3]=a; }
  return out;
}
function depthRadCanvas(t, maxR){ const m=depthMap, c=mk(m.w,m.h), x=ctx2(c), id=x.createImageData(m.w,m.h), N=m.w*m.h;
  for (let i=0;i<N;i++){ const v=Math.round(clamp(depRadius(m.near[i],t,maxR)/maxR,0,1)*255); id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=v; id.data[i*4+3]=255; }
  x.putImageData(id,0,0); return c; }
function depthBlurPreview(){ const m=depthMap, t=dep.t;
  if (lglGet()){ if (!dep.pvC){ const k=Math.min(1,900/Math.max(doc.w,doc.h)); dep.pvC=flatten(k); dep.pvK=k; }
    const maxR=Math.max(1,t.blur*0.02*Math.max(doc.w,doc.h)), out=lensBlurGL(dep.pvC, depthRadCanvas(t,maxR), {r:maxR*dep.pvK, bright:t.bright, thr:0.8, blades:t.blades, rot:0.3, cat:t.cat});
    if (out) return out; }
  if (!dep.pv){ const k=Math.min(1,900/Math.max(doc.w,doc.h)), c=flatten(k); dep.pv={k, w:c.width, h:c.height, data:ctx2(c,{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data}; }
  const {k,w,h,data}=dep.pv, maxR=t.blur*0.02*Math.max(doc.w,doc.h)*k;
  const out=blurMix(data,w,h,(x,y)=>depRadius(depthAt(m,(x+0.5)/k,(y+0.5)/k),t,maxR),Math.max(0.5,maxR),(x,y)=>depBg(depthAt(m,(x+0.5)/k,(y+0.5)/k),t));
  const c=mk(w,h); ctx2(c).putImageData(new ImageData(out,w,h),0,0); return c;
}
function minmax(f,W,H,r,max){ const t=new Float32Array(f.length), o=new Float32Array(f.length), pick=max?Math.max:Math.min;
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ let v=f[y*W+x]; for (let d=1;d<=r;d++){ if(x-d>=0) v=pick(v,f[y*W+x-d]); if(x+d<W) v=pick(v,f[y*W+x+d]); } t[y*W+x]=v; }
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ let v=t[y*W+x]; for (let d=1;d<=r;d++){ if(y-d>=0) v=pick(v,t[(y-d)*W+x]); if(y+d<H) v=pick(v,t[(y+d)*W+x]); } o[y*W+x]=v; }
  return o; }
function depthSmallMask(fn, fillHoles){ const m=depthMap, c=mk(m.w,m.h), x=ctx2(c), id=x.createImageData(m.w,m.h), N=m.w*m.h, a8=new Uint8Array(N);
  let F=new Float32Array(N); for (let i=0;i<N;i++) F[i]=clamp(fn(m.near[i],i),0,1);
  if (fillHoles){ // specks the network took for "near" (dust, sparks, small lights) would punch holes in the haze: close them
    const r=Math.max(2,Math.round(Math.max(m.w,m.h)/450)); F=minmax(minmax(F,m.w,m.h,r,true),m.w,m.h,r,false); gauss(F,m.w,m.h,0.8); }
  for (let i=0;i<N;i++){ const v=Math.round(clamp(F[i],0,1)*255); a8[i]=v; id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=255; id.data[i*4+3]=v; }
  x.putImageData(id,0,0); return {c,a8}; }
/* ---- «За объект»: the active layer goes behind whatever in the picture under it is nearer than where it stands ---- */
function occlOk(){ const L=doc && AL(); return !!L && !isGroup(L) && L.kind!=='adj' && doc.layers.indexOf(L)>0; }
function occlLoad(){ if (!dep || !occlOk()) return; const L=AL(); if (dep.occ && dep.occL===L) return; dep.occ=null; dep.occL=L; dep.t.oref=null;
  depthCompute(L).then(m=>{ if (dep && dep.occL===L){ dep.occ=m; dep.occA=null; depthBuild(); depthPreview(); } }).catch(e=>{ console.error(e); busy(false); toast('Глубина под слоем не посчиталась'); }); }
const occlW=(v,t)=>1-smooth01(t.oref+t.otol, t.oref+t.otol+t.osoft, v);   // 1 = the layer stays visible
function occlLayerAlpha(o){ if (dep.occA && dep.occA.ver===contentVer) return dep.occA.a;
  const c=mk(o.w,o.h), x=ctx2(c,{willReadFrequently:true}); x.drawImage(dep.occL.canvas,0,0,o.w,o.h); const d=x.getImageData(0,0,o.w,o.h).data, a=new Float32Array(o.w*o.h); for (let i=0;i<a.length;i++) a[i]=d[i*4+3]/255;
  dep.occA={ver:contentVer,a}; return a; }
function depthMaskFrom(o, fn){ const c=mk(o.w,o.h), x=ctx2(c), id=x.createImageData(o.w,o.h); for (let i=0;i<o.w*o.h;i++){ id.data[i*4]=id.data[i*4+1]=id.data[i*4+2]=255; id.data[i*4+3]=Math.round(clamp(fn(o.near[i],i),0,1)*255); } x.putImageData(id,0,0); return c; }
function occlApply(){
  const t=dep.t, o=dep.occ, L=dep.occL; if (!o || !L || t.oref==null){ toast('Сначала тапни туда, где стоит объект'); return; }
  const small=depthMaskFrom(o, v=>occlW(v,t));
  if (L.mask){ const m=L.mask.canvas, before=grabH(m,{x:0,y:0,w:doc.w,h:doc.h}), mx=L.mask.ctx; mx.save(); mx.globalCompositeOperation='destination-in'; mx.imageSmoothingQuality='high'; mx.drawImage(small,0,0,doc.w,doc.h); mx.restore();
    pushHist(pxEntry(m,0,0,doc.w,doc.h,before)); }
  else { const m=newMask(L); m.ctx.clearRect(0,0,doc.w,doc.h); m.ctx.imageSmoothingQuality='high'; m.ctx.drawImage(small,0,0,doc.w,doc.h); L.mask=m; pushHist({undo(){ L.mask=null; layersChanged(); }, redo(){ L.mask=m; layersChanged(); }, bytes:doc.w*doc.h*4}); }
  L.dirty=true; thumbSoon(L); depthClose(); doc.editMask=false; layersChanged(); markDirty(); requestRender();
  toast('Слой ушёл за ближние предметы — это маска, её можно докрасить',3000); }
/* ---- «Коррекция»: an adjustment layer masked by the chosen depth ---- */
function depthAdj(type){ if (!dep||!depthMap) return; const t=dep.t, small=depthMaskFrom(depthMap, v=>depSelW(v,t));
  const L=newAdj(type, ADJ_NAMES[type]+' · глубина'); L.mask=newMask(L); L.mask.ctx.clearRect(0,0,doc.w,doc.h); L.mask.ctx.imageSmoothingQuality='high'; L.mask.ctx.drawImage(small,0,0,doc.w,doc.h);
  depthClose(); topInsert(L,'Коррекция по глубине'); markDirty(); adjOpen(L); }
/* ---- «Свет»: light that follows the shape of the scene — surfaces are read from the depth map ---- */
function lightNormals(){ const m=depthMap; if (dep.nrm && dep.nrm.ver===m.ver) return dep.nrm;
  const W=m.w, H=m.h, z=Float32Array.from(m.near); gauss(z,W,H,1.6); const gx=new Float32Array(W*H), gy=new Float32Array(W*H);
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x; gx[i]=(z[y*W+Math.min(W-1,x+1)]-z[y*W+Math.max(0,x-1)])*0.5; gy[i]=(z[Math.min(H-1,y+1)*W+x]-z[Math.max(0,y-1)*W+x])*0.5; }
  dep.nrm={ver:m.ver, gx, gy, z}; return dep.nrm; }
function lightMap(t=dep.t){ const m=depthMap, W=m.w, H=m.h, n=lightNormals(), out=new Float32Array(W*H), ZS=0.25, sc=W; // X,Y in widths, Z = near·ZS
  const rel=t.lrel*2*ZS*sc, Lx=t.lx/doc.w, Ly=t.ly/doc.w, base=depthAt(m,t.lx,t.ly)*ZS, Lz = t.lrim ? base-0.03-t.lh*0.25 : base+0.02+t.lh*0.6, R=t.lrad;
  for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x;
    let nx=-n.gx[i]*rel, ny=-n.gy[i]*rel, nz=1; const nl=Math.hypot(nx,ny,nz); nx/=nl; ny/=nl; nz/=nl;
    const X=(x+0.5)/W, Y=(y+0.5)/W, Z=n.z[i]*ZS, dx=Lx-X, dy=Ly-Y, dz=Lz-Z, d=Math.hypot(dx,dy,dz)||1e-4, att=1/(1+(d/R)*(d/R));
    let I;
    if (!t.lrim) I=Math.max(0,(nx*dx+ny*dy+nz*dz)/d)*att;
    else { const e=1-nz, hl=Math.hypot(nx,ny)||1, dl=Math.hypot(dx,dy)||1, side=Math.max(0,(nx*dx+ny*dy)/(hl*dl)); I=Math.pow(e,0.7)*side*att*3*smooth01(Lz,Lz+0.02,Z); }
    out[i]=clamp(I*t.lstr*1.6,0,1); }
  return out; }
/* physical-ish light on the GPU: Lambert + Blinn-Phong highlight, inverse-square falloff, and shadows — for every pixel a
   ray is marched over the depth map toward the light (several points of a sized source → soft penumbra) */
const LTG={};
function ltgGet(){
  if (LTG.failed) return null; if (LTG.gl && !LTG.gl.isContextLost()) return LTG;
  try{ const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:false, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false}); if(!gl) throw new Error('no webgl2');
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr=gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position=vec4(p,0.0,1.0); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
uniform sampler2D dep; uniform vec2 px; uniform float asp, zs, rel, range, str, rim, soft, spec, shad; uniform vec3 Lp; in vec2 uv; out vec4 o;
float Z(vec2 q){ vec4 t=texture(dep,clamp(q,vec2(0.0),vec2(1.0))); return (t.r+t.g/255.0)*zs; }
void main(){
  float z=Z(uv);
  float gx=(Z(uv+vec2(px.x,0.0))-Z(uv-vec2(px.x,0.0)))/(2.0*px.x), gy=(Z(uv+vec2(0.0,px.y))-Z(uv-vec2(0.0,px.y)))/(2.0*px.y*asp);
  vec3 N=normalize(vec3(-gx*rel,-gy*rel,1.0)), P=vec3(uv.x,uv.y*asp,z), D=Lp-P; float d=max(length(D),1e-4); vec3 l=D/d;
  float att=1.0/(1.0+(d/range)*(d/range)), I=0.0;
  if (rim<0.5){
    float vis=1.0;
    if (shad>0.0){ float acc=0.0;
      float rot=fract(sin(dot(uv,vec2(12.9898,78.233)))*43758.5453)*6.2832, jit=fract(sin(dot(uv,vec2(39.35,11.13)))*24634.63);
      for (int k=0;k<9;k++){ float a=float(k)*2.39996+rot, r=soft*sqrt((float(k)+0.5)/9.0); vec3 Lk=Lp+vec3(cos(a),sin(a),0.0)*r; float v=1.0;
        for (int i=1;i<=40;i++){ float t=(float(i)-jit)/41.0; vec3 Q=mix(P,Lk,t); vec2 qu=vec2(Q.x,Q.y/asp);
          if (qu.x<0.0||qu.y<0.0||qu.x>1.0||qu.y>1.0) break;
          float h=Z(qu)-Q.z; if (h>0.006){ v=0.0; break; } }
        acc+=v; }
      vis=mix(1.0, acc/9.0, shad); }
    float diff=max(0.0,dot(N,l)); vec3 H=normalize(l+vec3(0.0,0.0,1.0)); float sp=pow(max(dot(N,H),0.0),48.0)*spec*3.0;
    I=(diff+sp)*vis*att;
  } else {
    float e=1.0-N.z, hl=max(length(N.xy),1e-4), dl=max(length(D.xy),1e-4), side=max(0.0,dot(N.xy/hl, D.xy/dl));
    I=pow(e,0.7)*side*att*3.0*smoothstep(Lp.z,Lp.z+0.02,z);
  }
  o=vec4(1.0,1.0,1.0,clamp(I*str*1.6,0.0,1.0));
}`));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr)); gl.useProgram(pr);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const tex=gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,tex);
    for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v);
    const U={}; for (const n of ['dep','px','asp','zs','rel','range','str','rim','soft','spec','shad','Lp']) U[n]=gl.getUniformLocation(pr,n);
    gl.uniform1i(U.dep,0); c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: свет по глубине)'); LTG.gl=null; });
    Object.assign(LTG,{gl,canvas:c,tex,U,key:null}); return LTG;
  }catch(e){ console.warn('light: no WebGL2',e); LTG.failed=true; return null; }
}
function lightGL(t=dep.t){
  const G=ltgGet(); if (!G) return null; const gl=G.gl, m=depthMap, W=m.w, H=m.h, n=lightNormals(), ZS=0.25;
  if (G.canvas.width!==W || G.canvas.height!==H){ G.canvas.width=W; G.canvas.height=H; }
  gl.viewport(0,0,W,H); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tex);
  if (G.key!==m.ver+'|'+W){ const d=new Uint8Array(W*H*4); for (let i=0;i<W*H;i++){ const v=clamp(n.z[i],0,1)*255, hi=Math.floor(v); d[i*4]=hi; d[i*4+1]=Math.round((v-hi)*255); d[i*4+3]=255; }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,H,0,gl.RGBA,gl.UNSIGNED_BYTE,d); G.key=m.ver+'|'+W; }
  const U=G.U, asp=H/W, base=depthAt(m,t.lx,t.ly)*ZS, Lz = t.lrim ? base-0.03-t.lh*0.25 : base+0.02+t.lh*0.6;
  gl.uniform2f(U.px,1/W,1/H); gl.uniform1f(U.asp,asp); gl.uniform1f(U.zs,ZS); gl.uniform1f(U.rel,t.lrel*2); gl.uniform1f(U.range,t.lrad); gl.uniform1f(U.str,t.lstr);
  gl.uniform1f(U.rim,t.lrim?1:0); gl.uniform1f(U.soft,t.lsoft); gl.uniform1f(U.spec,t.lspec); gl.uniform1f(U.shad,t.lshad); gl.uniform3f(U.Lp,t.lx/doc.w,t.ly/doc.h*asp,Lz);
  gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3); return G.canvas;
}
/* №183 up to 3 lamps. The sliders edit the picked lamp (t.lx… and the current colour); every lamp lives in t.lamps.
   Each lamp: its light map (depth → shading + shadows) × the picture tinted by its colour, all added up in one «Свет» layer («Линейный осветлитель»). */
const LAMP_KEYS=['lx','ly','lstr','lh','lrad','lrim','lplan'];
let lampMem=null; // the lamps of the last «Свет», per document — coming back to «Свет» brings them back
function lampSave(){ const t=dep.t; if (t.lx==null) return; t.lamps=t.lamps||[]; const o=t.lamps[t.cur]||(t.lamps[t.cur]={}); for (const k of LAMP_KEYS) o[k]=t[k]; o.col=S.color; lampMem={doc, lamps:t.lamps.map(x=>Object.assign({},x))}; }
function lampLoad(i){ const t=dep.t, o=t.lamps[i]; t.cur=i; for (const k of LAMP_KEYS) t[k]=o[k]; if (o.col && o.col!==S.color) setColor(o.col,false); }
function lampPick(i){ const t=dep.t; lampSave(); if (!t.lamps || !t.lamps[i]) return; lampLoad(i); depthBuild(); depthPreview(); }
function lampAdd(){ const t=dep.t; lampSave(); const n=(t.lamps||[]).length; if (!n){ toast(IS_DESK?'Сначала кликни, откуда идёт свет':'Сначала тапни, откуда идёт свет'); return; } if (n>=3){ toast('Ламп не больше трёх'); return; }
  t.cur=n; t.lx=null; t.ly=null; depthBuild(); depthPreview(); }
function lampDel(){ const t=dep.t; if (t.lamps && t.lamps[t.cur]) t.lamps.splice(t.cur,1);
  if (t.lamps && t.lamps.length) lampLoad(Math.min(t.cur, t.lamps.length-1)); else { t.cur=0; t.lx=null; t.ly=null; t.lamps=[]; lightDrop(); }
  lampMem={doc, lamps:(t.lamps||[]).map(x=>Object.assign({},x))}; depthBuild(); depthPreview(); }
function lampRestore(){ const t=dep.t; if (!lampMem || lampMem.doc!==doc || !lampMem.lamps.length) return; t.lamps=lampMem.lamps.map(x=>Object.assign({},x)); lampLoad(0); }
function lampMarks(ox){ const t=dep.t, m=viewM(), ls=(t.lamps||[]).slice(); if (t.lx!=null) ls[t.cur]={lx:t.lx, ly:t.ly, col:S.color};
  ls.forEach((o,i)=>{ if (!o || o.lx==null) return; const on=i===t.cur, R=on?13:10, X=m[0]*o.lx+m[2]*o.ly+m[4], Y=m[1]*o.lx+m[3]*o.ly+m[5], c=hexRGB(o.col||'#ffffff');
    ox.save(); const gl=ox.createRadialGradient(X,Y,R*0.6,X,Y,R*(on?3.4:2.6)); gl.addColorStop(0,'rgba('+c.join(',')+','+(on?0.55:0.35)+')'); gl.addColorStop(1,'rgba('+c.join(',')+',0)'); ox.fillStyle=gl; ox.beginPath(); ox.arc(X,Y,R*(on?3.4:2.6),0,Math.PI*2); ox.fill();
    ox.beginPath(); ox.arc(X,Y,R,0,Math.PI*2); ox.fillStyle=o.col||'#fff'; ox.fill(); ox.lineWidth=on?2.5:1.5; ox.strokeStyle='#fff'; ox.stroke();
    ox.beginPath(); ox.arc(X,Y,R+2,0,Math.PI*2); ox.lineWidth=1; ox.strokeStyle='rgba(0,0,0,.55)'; ox.stroke();
    ox.font='600 11px system-ui,sans-serif'; ox.textAlign='center'; ox.textBaseline='middle'; ox.fillStyle=(c[0]*.3+c[1]*.59+c[2]*.11)>150?'#000':'#fff'; ox.fillText(String(i+1),X,Y+0.5); ox.restore(); }); }
/* №186 lamps are dragged: press on a lamp's circle (mouse, pen or finger) and move — the light follows live */
let lampDrag=null, lampDragRaf=0;
function lampHit(p, R){ if (!dep || dep.t.mode!=='light' || dep.t.pickColor) return null; const t=dep.t, m=viewM(), ls=(t.lamps||[]).slice(); if (t.lx!=null) ls[t.cur]={lx:t.lx, ly:t.ly};
  let best=null, bd=R; ls.forEach((o,i)=>{ if (!o || o.lx==null) return; const X=m[0]*o.lx+m[2]*o.ly+m[4], Y=m[1]*o.lx+m[3]*o.ly+m[5], d=Math.hypot(X-p[0],Y-p[1]); if (d<bd){ bd=d; best={i}; } }); return best; }
function lampDragMove(p){ const g=lampDrag, t=dep && dep.t; if (!t){ lampDrag=null; return; }
  if (!g.on){ if (Math.hypot(p[0]-g.p[0],p[1]-g.p[1])<4) return; g.on=true; if (g.i!==t.cur) lampPick(g.i); }
  const [x,y]=toDoc(...p); t.lx=clamp(x,-doc.w*0.5,doc.w*1.5); t.ly=clamp(y,-doc.h*0.5,doc.h*1.5); // a lamp may stand off the canvas, as in Photoshop
  requestOverlay(); if (!lampDragRaf) lampDragRaf=requestAnimationFrame(()=>{ lampDragRaf=0; if (dep && dep.t.mode==='light') depthPreview(); }); }
function lampDragEnd(){ const g=lampDrag; lampDrag=null; if (!dep) return;
  if (!g.on){ if (g.i!==dep.t.cur) lampPick(g.i); return; } // a click on a lamp just picks it
  depthBuild(); depthPreview(); }
/* №204 the «Свет» panel, redone: lamps as coloured chips, a mood row (one tap — colour), three main sliders
   (Сила, Мягкость, Где: за спиной ↔ у камеры), plan, the rest under «Тонко». The engine is the same as №183–195. */
const LIGHT_MOODS=[['Свеча','#ff9a3d'],['Лампа','#ffc27a'],['День','#fff3e2'],['Закат','#ff6a3d'],['Луна','#9db7ff'],['Неон','#ff4fc8'],['Бирюза','#3fe0d0']];
const lpPref={fine:false}; try{ lpPref.fine=localStorage.getItem('kadr.lightFine')==='1'; }catch(_){}
function lightBuild(box){
  const t=dep.t, has=t.lx!=null, el=(tag,cls,txt)=>{ const e=document.createElement(tag); if(cls) e.className=cls; if(txt!=null) e.textContent=txt; return e; };
  const soon=()=>{ if(!depRaf) depRaf=requestAnimationFrame(depthPreview); };
  const head=el('div','eh lph'); head.innerHTML='<b>Свет</b><span></span>';
  head.lastChild.textContent = t.pickColor ? (IS_DESK?'кликни по картинке — возьму цвет':'тапни по картинке — возьму цвет') : !has ? '' : (IS_DESK?'тяни лампу за кружок · клик мимо — переставить':'тяни лампу за кружок · тап мимо — переставить');
  box.append(head);
  // lamps
  const lr=el('div','lprow'); lr.id='lampSeg'; const nL=Math.max((t.lamps||[]).length, t.cur+1);
  for (let i=0;i<nL;i++){ const o=i===t.cur?{col:S.color, lx:t.lx}:(t.lamps[i]||{}), b=el('button','lchip'+(i===t.cur?' on':''), String(i+1)), c=hexRGB(o.col||'#ffffff');
    b.style.setProperty('--lc', o.col||'#fff'); b.style.color=(c[0]*.3+c[1]*.59+c[2]*.11)>150?'#1a1a1a':'#fff'; if (o.lx==null) b.classList.add('empty');
    b.title='Лампа '+(i+1); b.onclick=()=> i===t.cur ? openPickerAt(b) : lampPick(i); lr.append(b); }
  if (nL<3 && has){ const b=el('button','lchip add','＋'); b.title='Ещё лампа (до трёх)'; b.onclick=lampAdd; lr.append(b); }
  lr.append(el('span','lpsp'));
  if (nL>1 || has){ const b=el('button','lpx','Убрать'); b.title='Убрать эту лампу'; b.onclick=lampDel; lr.append(b); }
  box.append(lr);
  if (!has){ const e=el('div','lpempty'); e.innerHTML='<i></i><span></span>'; e.lastChild.textContent=(IS_DESK?'Кликни':'Тапни')+' по кадру — там встанет лампа '+(t.cur+1); box.append(e); }
  // mood = colour
  const mr=el('div','lpmood');
  for (const [n,c] of LIGHT_MOODS){ const b=el('button','mood'+(S.color===c?' on':'')); b.innerHTML='<i></i><span></span>'; b.firstChild.style.background=c; b.lastChild.textContent=n; b.onclick=()=>{ setColor(c,false); pushRecent(c); }; mr.append(b); }
  const own=el('button','mood own'+(LIGHT_MOODS.some(m=>m[1]===S.color)?'':' on')); own.id='dpSwatch'; own.innerHTML='<i></i><span>Свой</span>'; own.firstChild.style.background=S.color; own.onclick=e=>{ e.stopPropagation(); openPickerAt(own); }; mr.append(own);
  const pk=el('button','mood pick'+(t.pickColor?' on':''),'Пипетка'); pk.id='dpPick'; pk.onclick=()=>{ t.pickColor=!t.pickColor; depthBuild(); }; mr.append(pk);
  box.append(mr);
  if (!has){ lightFoot(box,false); return; }
  // main sliders
  const pc=x=>Math.round(x*100)+'%';
  const srow=(label,get,set,fmt)=>{ const r=el('div','er'); r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label; const v=r.lastChild, show=()=>v.textContent=fmt(get()); show();
    hslider(r.children[1], {min:0, max:1, get, set:x=>{ set(x); show(); soon(); }}); box.append(r); return r; };
  srow('Сила', ()=>t.lstr, x=>t.lstr=Math.max(0.05,x), pc);
  srow('Мягкость', ()=>t.lsoft/0.2, x=>t.lsoft=x*0.2, pc);
  const wr=el('div','er lpwhere'); wr.innerHTML='<label>Где</label><div class="lpw"><div></div><small>за спиной</small><small>у камеры</small></div><span class="v"></span>';
  const wv=wr.lastChild, wget=()=>t.lrim ? 0.5-Math.min(1,t.lh)*0.5 : 0.5+t.lh*0.5, wshow=()=>{ const x=wget(); wv.textContent = x<0.5 ? 'сзади' : x<0.62 ? 'сбоку' : x<0.85 ? 'спереди' : 'у камеры'; }; wshow();
  hslider(wr.querySelector('.lpw>div'), {min:0, max:1, get:wget, set:x=>{ if (x<0.5){ t.lrim=true; t.lh=(0.5-x)*2; } else { t.lrim=false; t.lh=(x-0.5)*2; } wshow(); soon(); }});
  wr.title='Слева — лампа за персонажем (контровой, обводит силуэт), справа — ближе к камере (светит в лицо)'; box.append(wr);
  const pl=el('div','er'); pl.innerHTML='<label>План</label><div class="seg" id="lampPlan"></div><span></span>';
  for (const [k,l] of [['all','Весь'],['front','Перед.'],['mid','Сред.'],['back','Задн.']]){ const b=el('button',(t.lplan||'all')===k?'on':'',l); b.dataset.p=k; b.title={all:'весь кадр',front:'передний план',mid:'средний план',back:'задний план'}[k]; b.onclick=()=>{ t.lplan=k; depthBuild(); depthPreview(); }; pl.children[1].append(b); }
  pl.title='Какой план подсвечивает эта лампа — по карте глубины'; box.append(pl);
  // fine
  const fb=el('button','lpfine'+(lpPref.fine?' open':''), 'Тонко'); fb.onclick=()=>{ lpPref.fine=!lpPref.fine; try{ localStorage.setItem('kadr.lightFine',lpPref.fine?'1':'0'); }catch(_){} depthBuild(); }; box.append(fb);
  if (lpPref.fine){ srow('Дальность', ()=>t.lrad/1.5, x=>t.lrad=Math.max(0.05,x*1.5), pc); srow('Рельеф', ()=>t.lrel, x=>t.lrel=x, pc);
    srow('Тени', ()=>t.lshad, x=>t.lshad=x, pc); srow('Блики', ()=>t.lspec, x=>t.lspec=x, pc);
    const mb=el('button','chk lpmap'+(t.show?' on':''),'Показать карту глубины'); mb.onclick=()=>{ t.show=!t.show; mb.classList.toggle('on',t.show); depthPreview(); }; box.append(mb); }
  lightFoot(box,true);
}
function lightColSync(){ const box=$('#depthbar'); if (!box.classList.contains('lp')) return; if (dep) lampSave(); const c=hexRGB(S.color), ch=box.querySelector('.lchip.on');
  if (ch){ ch.style.setProperty('--lc',S.color); ch.style.color=(c[0]*.3+c[1]*.59+c[2]*.11)>150?'#1a1a1a':'#fff'; }
  box.querySelectorAll('.lpmood .mood:not(.pick)').forEach(b=>{ const m=LIGHT_MOODS.find(x=>x[0]===b.lastChild.textContent); b.classList.toggle('on', m ? m[1]===S.color : !LIGHT_MOODS.some(x=>x[1]===S.color)); });
  const o=$('#dpSwatch'); if (o) o.firstChild.style.background=S.color; }
function lightFoot(box, ready){
  const foot=document.createElement('div'); foot.className='eb lpfoot'; const B=(txt,fn,cls,id)=>{ const b=document.createElement('button'); b.textContent=txt; b.onclick=fn; if(cls) b.className=cls; if(id) b.id=id; return b; };
  const sp=document.createElement('span'); sp.style.flex='1';
  foot.append(B('Закрыть',()=>{ depthClose(); setTool('tap'); }), sp);
  if (ready){ const rl=B('✦ Переосветить',relightAI,'ai','relightGo'); rl.title='Нейросеть перерисует свет кадра по этим лампам: родной свет можно приглушить, тени и блики — настоящие'; foot.append(rl, B('Добавить свет',depthApply,'pri')); }
  box.append(foot); }
function lampTint(col){ const T=dep.tint||(dep.tint={}); if (T[col]) return T[col]; const ks=Object.keys(T); if (ks.length>=4) delete T[ks[0]];
  const c=mk(doc.w,doc.h), x=ctx2(c); x.drawImage(dep.lightAlb,0,0); x.globalCompositeOperation='multiply'; x.fillStyle=col; x.fillRect(0,0,doc.w,doc.h);
  x.globalCompositeOperation='destination-in'; x.drawImage(dep.lightAlb,0,0); return T[col]=c; }
/* №195 «План»: a lamp lights only the foreground, the middle ground or the background — split of the depth map by its thirds
   (percentiles, so it works whatever the depth range of the shot), with a soft seam */
function planCuts(){ const m=depthMap; if (m._cuts) return m._cuts; const a=Float32Array.from(m.near).sort(); return m._cuts=[a[Math.floor(a.length*0.4)], a[Math.floor(a.length*0.72)]]; }
function planW(plan, v, s=0.035){ if (!plan || plan==='all') return 1; const [lo,hi]=planCuts();
  const front=smooth01(hi-s,hi+s,v), back=1-smooth01(lo-s,lo+s,v);
  return plan==='front' ? front : plan==='back' ? back : Math.max(0,1-front-back); }
/* №205 the plan light without a halo: (1) a narrow seam; (2) the edge is snapped to the picture itself with a guided filter
   (luminance), so it follows hair and cloth, not the blurry depth; (3) the silhouette band — where depth jumps (hair, shoulder
   against the wall) the depth map is smeared, its normals are steep and the lamp lit them as a bright rim — there the lamp
   lights the wall as a flat surface (planBand, used in lampLight) */
function planMask(plan){ const m=depthMap, K=(m._pm||(m._pm={})); if (K[plan]) return K[plan];
  const W=m.w, H=m.h, N=W*H, z=m.near, r=Math.max(2,Math.round(Math.max(W,H)/256)), p=new Float32Array(N);
  for (let i=0;i<N;i++) p[i]=planW(plan,z[i],0.012);
  const I=m._lum || (m._lum=(()=>{ const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.fillStyle='#fff'; x.fillRect(0,0,W,H); x.imageSmoothingQuality='high'; x.drawImage((dep&&dep.lightAlb)||flatten(Math.min(1,W/doc.w*2),true),0,0,W,H);
    const d=x.getImageData(0,0,W,H).data, L=new Float32Array(N); for (let i=0;i<N;i++) L[i]=(d[i*4]*.3+d[i*4+1]*.59+d[i*4+2]*.11)/255; return L; })());
  const R=r+1, eps=0.002, mI=boxMean(I,W,H,R), mP=boxMean(p,W,H,R), II=new Float32Array(N), IP=new Float32Array(N);
  for (let i=0;i<N;i++){ II[i]=I[i]*I[i]; IP[i]=I[i]*p[i]; }
  const mII=boxMean(II,W,H,R), mIP=boxMean(IP,W,H,R), A=new Float32Array(N), B=new Float32Array(N);
  for (let i=0;i<N;i++){ const a=(mIP[i]-mI[i]*mP[i])/(mII[i]-mI[i]*mI[i]+eps); A[i]=a; B[i]=mP[i]-a*mI[i]; }
  const mA=boxMean(A,W,H,R), mB=boxMean(B,W,H,R), n=new Float32Array(N); for (let i=0;i<N;i++) n[i]=clamp(mA[i]*I[i]+mB[i],0,1);
  return K[plan]=depthMaskFrom(m,(v,i)=>n[i]); }
function planBand(){ const m=depthMap; if (m._band) return m._band; const W=m.w, H=m.h, N=W*H, nr=lightNormals(), n=new Float32Array(N);
  for (let i=0;i<N;i++) n[i]=smooth01(0.001,0.0035,Math.hypot(nr.gx[i],nr.gy[i])); // steep depth = a silhouette, not a real surface
  gauss(n,W,H,Math.max(1.5,Math.max(W,H)/400)); return m._band=depthMaskFrom(m,(v,i)=>Math.min(1,n[i]*1.6)); }
function lampLight(o){ const p=Object.assign({}, dep.t, o), g=lightGL(p); let b;
  if (!g){ const lm=lightMap(p); b=depthMaskFrom(depthMap,(v,i)=>lm[i]); }
  else { b=mk(Math.max(1,g.width>>1),Math.max(1,g.height>>1)); const bx=ctx2(b); bx.imageSmoothingQuality='high'; bx.drawImage(g,0,0,b.width,b.height); } // half size: melts the sampling grain of soft shadows
  if (o.lplan && o.lplan!=='all'){ // the silhouette band: light as if the surface were flat (no rim from smeared depth)
    const g2=lightGL(Object.assign({}, p, {lrel:0})); let f; if (g2){ f=mk(b.width,b.height); const fx=ctx2(f); fx.imageSmoothingQuality='high'; fx.drawImage(g2,0,0,f.width,f.height); } else { const lm=lightMap(Object.assign({}, p, {lrel:0})); f=depthMaskFrom(depthMap,(v,i)=>lm[i]); }
    const band=planBand(), fx=ctx2(f), bx0=ctx2(b); fx.globalCompositeOperation='destination-in'; fx.drawImage(band,0,0,f.width,f.height);
    bx0.globalCompositeOperation='destination-out'; bx0.drawImage(band,0,0,b.width,b.height); bx0.globalCompositeOperation='lighter'; bx0.drawImage(f,0,0,b.width,b.height); bx0.globalCompositeOperation='source-over'; }
  if (o.lplan && o.lplan!=='all'){ const bx=ctx2(b); bx.globalCompositeOperation='destination-in'; bx.imageSmoothingQuality='high'; bx.drawImage(planMask(o.lplan),0,0,b.width,b.height); bx.globalCompositeOperation='source-over'; }
  return b; } // half size: melts the sampling grain of soft shadows
function lightUpdate(){ const t=dep.t; lampSave(); const ls=(t.lamps||[]).filter(o=>o && o.lx!=null); if (!ls.length) return;
  let L=dep.lightL;
  if (!L){ try{ dep.lightAlb=dep.lightAlb||flatten(1); L=newLayer('Свет'); }catch(e){ toast('Не хватает памяти'); return; }
    L.blend='lighter'; L.mask=newMask(L); doc.layers.push(L); L.parent=null; dep.lightL=L; }
  const x=L.ctx, tmp=dep.ltmp && dep.ltmp.width===doc.w && dep.ltmp.height===doc.h ? dep.ltmp : (dep.ltmp=mk(doc.w,doc.h)), tx=ctx2(tmp);
  x.clearRect(0,0,doc.w,doc.h); dep.lampI=[];
  for (const o of ls){ const src=lampLight(o); dep.lampI.push({o:Object.assign({},o), c:src});
    tx.globalCompositeOperation='copy'; tx.drawImage(lampTint(o.col),0,0); tx.globalCompositeOperation='destination-in'; tx.imageSmoothingQuality='high'; tx.drawImage(src,0,0,doc.w,doc.h); tx.globalCompositeOperation='source-over';
    x.globalCompositeOperation='lighter'; x.drawImage(tmp,0,0); x.globalCompositeOperation='source-over'; }
  L.dirty=true; requestRender(); }
function lightDrop(){ if (!dep || !dep.lightL) return; const i=doc.layers.indexOf(dep.lightL); if (i>=0) doc.layers.splice(i,1); dep.lightL=null; requestRender(); }
function lightApply(){ if (!dep.lightL){ toast(IS_DESK?'Сначала кликни, откуда идёт свет':'Сначала тапни, откуда идёт свет'); return; }
  const L=dep.lightL; dep.lightL=null; doc.layers.splice(doc.layers.indexOf(L),1); depthClose(); topInsert(L,'Свет лёг слоем «Линейный осветлитель» с маской — силу меняй прозрачностью, лишнее стирай маской'); dep=null; L.dirty=true; L.saved=false; markDirty(); requestRender(); }
function topInsert(L, msg){ insertLayer(L, doc.layers.length, msg); L.parent=null; layersChanged(); }
async function depthApply(){
  if (!dep||!depthMap) return; const m=depthMap, t=dep.t;
  if (t.mode==='sel'){
    if (t.ref==null){ toast('Сначала тапни по объекту'); return; }
    const {c,a8}=depthSmallMask(v=>depSelW(v,t)), sx=doc.w/m.w, sy=doc.h/m.h;
    let x0=m.w,y0=m.h,x1=-1,y1=-1; for (let i=0;i<a8.length;i++) if (a8[i]>127){ const xx=i%m.w, yy=(i/m.w)|0; if(xx<x0)x0=xx; if(xx>x1)x1=xx; if(yy<y0)y0=yy; if(yy>y1)y1=yy; }
    if (x1<0){ toast('На этой глубине ничего не нашлось — расширь «Ближе» / «Дальше»'); return; }
    const full=mk(doc.w,doc.h), fx=ctx2(full); fx.imageSmoothingQuality='high'; fx.drawImage(c,0,0,doc.w,doc.h);
    const before=snapshotSel(), segs=marchingSegs(a8,m.w,m.h,127,sx,sy), box=clipRect(x0*sx-4,y0*sy-4,(x1-x0+1)*sx+8,(y1-y0+1)*sy+8);
    const mode = sel ? S.selMode : 'new';
    if (mode==='new' || !sel) sel={mask:full, polys:[], inverted:false, segs, box};
    else { const mm=ctx2(sel.mask); mm.globalCompositeOperation = mode==='sub' ? 'destination-out' : 'source-over'; mm.drawImage(full,0,0); mm.globalCompositeOperation='source-over';
      const joined=new Float32Array((sel.segs?sel.segs.length:0)+segs.length); if(sel.segs) joined.set(sel.segs); joined.set(segs,sel.segs?sel.segs.length:0); sel.segs=joined; sel.box=selBBox(); }
    pushSelHist(before); depthClose(); updateSelBar(); requestRender(); toast('Выделено по глубине. Край мягкий — подправь краем выделения или лассо',3200);
    return;
  }
  if (t.mode==='occl'){ occlApply(); return; }
  if (t.mode==='light'){ lightApply(); return; }
  if (t.mode==='haze'){
    let L; try{ L=newLayer('Дымка'); }catch(e){ toast('Не хватает памяти'); return; }
    L.ctx.fillStyle=S.color; L.ctx.fillRect(0,0,doc.w,doc.h);
    const {c}=depthSmallMask((v,i)=>depHazeW(v,t,i), true); L.mask=newMask(L); L.mask.ctx.clearRect(0,0,doc.w,doc.h); L.mask.ctx.imageSmoothingQuality='high'; L.mask.ctx.drawImage(c,0,0,doc.w,doc.h);
    depthClose(); topInsert(L,'Дымка добавлена слоем с маской — маску можно докрасить, силу менять прозрачностью'); markDirty(); requestRender(); return;
  }
  busy(true,'Размываю по глубине…'); await nextFrame();
  if (lglGet()){ // lens renderer on the GPU
    try{ const maxR=Math.max(1,t.blur*0.02*Math.max(doc.w,doc.h)), out=lensBlurGL(flatten(1), depthRadCanvas(t,maxR), {r:maxR, bright:t.bright, thr:0.8, blades:t.blades, rot:0.3, cat:t.cat, N:224});
      if (out){ const L=newLayer('Размытие по глубине'); L.ctx.drawImage(out,0,0); depthClose(); topInsert(L,'Размытие легло новым слоем сверху — лишнее можно стереть или скрыть маской'); markDirty(); busy(false); requestRender(); return; } }
    catch(e){ console.error(e); } }
  // fallback without WebGL2: CPU blur in horizontal bands so memory stays small
  try{
    const src=flatten(1), sx=ctx2(src,{willReadFrequently:true}), maxR=Math.max(0.5,t.blur*0.02*Math.max(doc.w,doc.h)), mg=Math.ceil(maxR*1.6)+2, BAND=256;
    let L; L=newLayer('Размытие по глубине');
    for (let y0=0; y0<doc.h; y0+=BAND){ const y1=Math.min(doc.h,y0+BAND), a=Math.max(0,y0-mg), b=Math.min(doc.h,y1+mg), H=b-a;
      const dta=sx.getImageData(0,a,doc.w,H).data, out=blurMix(dta,doc.w,H,(x,y)=>depRadius(depthAt(depthMap,x+0.5,a+y+0.5),t,maxR),maxR,(x,y)=>depBg(depthAt(depthMap,x+0.5,a+y+0.5),t));
      L.ctx.putImageData(new ImageData(out.subarray((y0-a)*doc.w*4,(y1-a)*doc.w*4),doc.w,y1-y0),0,y0);
      busy(true,'Размываю по глубине… '+Math.round(y1/doc.h*100)+'%'); await nextFrame(); }
    depthClose(); topInsert(L,'Размытие легло новым слоем сверху — лишнее можно стереть или скрыть маской'); markDirty();
  }catch(e){ console.error(e); toast('Не хватило памяти на размытие'); }
  busy(false); requestRender();
}
/* ============ lens blur (like Photoshop's): a real aperture on the GPU ============
   Gather blur over a disc / polygon (golden-angle spiral of samples), done in linear light, with highlights boosted
   so bright points open up into bokeh discs. Per-pixel radius from the depth map: a sample only counts if its own
   circle of confusion reaches this pixel — so a sharp subject does not glow into the background, while a blurred
   foreground spreads over what is behind it. Mip levels keep big radii smooth. */
const LGL={};
function lglGet(){
  if (LGL.failed) return null; if (LGL.gl) return LGL;
  try{
    const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:false, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
    if (!gl) throw new Error('no webgl2');
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr=gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position=vec4(p,0.0,1.0); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
uniform sampler2D src; uniform sampler2D rad; uniform vec2 texel; uniform float maxR, bright, thr, blades, rot, grain, seed, cat, aspect; uniform int useRad, N;
in vec2 uv; out vec4 o;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))+seed)*43758.5453); }
vec3 unp(vec4 s){ return s.a>0.0001 ? s.rgb/s.a : vec3(0.0); }
void main(){
  float rc = maxR * (useRad==1 ? texture(rad, uv).r : 1.0);
  vec4 c0 = texture(src, uv);
  if (rc < 0.6){ o = vec4(unp(c0), c0.a); }
  else {
    float lod = max(0.0, log2(rc*1.7724539/sqrt(float(N))) - 0.5);
    vec3 acc=vec3(0.0); float ah=0.0, cov=0.0, wsum=0.0;
    float seg = blades>=3.0 ? 6.2831853/blades : 0.0;
    vec2 pn=(uv-0.5)*2.0*(aspect>=1.0 ? vec2(1.0,1.0/aspect) : vec2(aspect,1.0)); // position in the frame, -1..1 on the long side
    float pl=length(pn); vec2 pd = pl>1e-4 ? pn/pl : vec2(1.0,0.0);                 // cat's eye: the aperture is cut by the lens barrel towards the edges
    float cd=min(1.7, cat*1.7*pow(pl,1.4));                                          // distance between the two cutting circles (0 = round)
    float ca=1.0-cd*0.5, cb=sqrt(max(0.0,1.0-cd*cd*0.25));                             // the cut shape is a lens: narrow along the radius, long across it
    for (int i=0;i<256;i++){ if (i>=N) break;
      float t=(float(i)+0.5)/float(N), rr=sqrt(t), a=float(i)*2.39996323;
      float k=1.0; if (seg>0.0){ float ang=mod(a+rot,seg)-seg*0.5; k=cos(seg*0.5)/cos(ang); }
      vec2 un=vec2(cos(a),sin(a))*rr*k;
      if (cd>0.0){ float ur=dot(un,pd), ut=dot(un,vec2(-pd.y,pd.x)); un=pd*ur*ca+vec2(-pd.y,pd.x)*ut*cb;   // squeeze the samples into the lens so none are wasted
        if (length(un-pd*cd*0.5)>1.0 || length(un+pd*cd*0.5)>1.0) continue; }
      vec2 off=un*rc;
      vec2 q=uv+off*texel;
      vec4 s=textureLod(src, q, lod);
      float w=1.0;
      if (useRad==1){ float sr=maxR*texture(rad,q).r; w=smoothstep(-1.5, 0.5, sr-length(off)); }
      vec3 l=pow(unp(s), vec3(2.2)); float lum=dot(l, vec3(0.2126,0.7152,0.0722));
      float hb = 1.0 + bright*12.0*smoothstep(thr, 1.0, lum);
      acc += l*hb*w*s.a; ah += hb*w*s.a; cov += w*s.a; wsum += w;
    }
    if (wsum < 0.5){ o = vec4(unp(c0), c0.a); }
    else { vec3 col = ah>1e-5 ? acc/ah : vec3(0.0); o = vec4(pow(col, vec3(1.0/2.2)), clamp(cov/wsum,0.0,1.0)); }
  }
  if (grain>0.0){ float g=(hash(uv*vec2(4096.0,4096.0))-0.5)*grain*0.12; o.rgb=clamp(o.rgb+g,0.0,1.0); }
}`));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const tex=(unit,mip)=>{ const t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER, mip?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); return t; };
    const tSrc=tex(0,true), tRad=tex(1,false);
    const U={}; for (const n of ['src','rad','texel','maxR','bright','thr','blades','rot','grain','seed','useRad','N','cat','aspect']) U[n]=gl.getUniformLocation(pr,n);
    gl.uniform1i(U.src,0); gl.uniform1i(U.rad,1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: размытие объективом)'); LGL.gl=null; });
    Object.assign(LGL,{gl, canvas:c, tSrc, tRad, U}); return LGL;
  }catch(e){ console.warn('lens blur: no WebGL2', e); LGL.failed=true; return null; }
}
// src: canvas; radC: canvas whose red channel is the radius 0..1 (null = full radius everywhere); p: {r (px), bright, thr, blades, rot, grain, N}
function lensBlurGL(src, radC, p){
  const G=lglGet(); if (!G) return null; const gl=G.gl, w=src.width, h=src.height;
  if (G.canvas.width!==w || G.canvas.height!==h){ G.canvas.width=w; G.canvas.height=h; }
  gl.viewport(0,0,w,h);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tSrc); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src); gl.generateMipmap(gl.TEXTURE_2D);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,G.tRad);
  if (radC) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,radC); else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
  const U=G.U; gl.uniform2f(U.texel,1/w,1/h); gl.uniform1f(U.maxR,p.r); gl.uniform1f(U.bright,p.bright||0); gl.uniform1f(U.thr,p.thr??0.75);
  gl.uniform1f(U.blades,p.blades||0); gl.uniform1f(U.rot,p.rot||0); gl.uniform1f(U.grain,p.grain||0); gl.uniform1f(U.seed,Math.random()*100); gl.uniform1f(U.cat,p.cat||0); gl.uniform1f(U.aspect,(p.fw||w)/(p.fh||h));
  gl.uniform1i(U.useRad, radC?1:0); gl.uniform1i(U.N, Math.min(256, p.N||Math.round(clamp(48+p.r*6,64,224))));
  gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3);
  const out=mk(w,h); ctx2(out).drawImage(G.canvas,0,0);
  if (w*h>4e6){ G.canvas.width=G.canvas.height=1; gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)); }
  return out;
}
/* ============ №177 «Добавить шум» like Photoshop: amount %, uniform / Gaussian, monochrome (+ grain size, new pattern) ============
   On the GPU at full size: the preview is the result pixel for pixel. The noise is tied to document pixels and the seed,
   so moving a slider never reshuffles the pattern, and the applied layer matches what was on screen. */
const NGL={};
function nglGet(){
  if (NGL.failed) return null; if (NGL.gl && !NGL.gl.isContextLost()) return NGL;
  try{
    const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:false, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
    if (!gl) throw new Error('no webgl2');
    const sh=(type,src)=>{ const x=gl.createShader(type); gl.shaderSource(x,src); gl.compileShader(x); if(!gl.getShaderParameter(x,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const pr=gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.0,1.0); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; precision highp int;
uniform sampler2D src; uniform sampler2D msk; uniform int useMsk, gauss, mono; uniform ivec2 org; uniform int H; uniform uint seed; uniform float amp, size;
out vec4 o;
uvec3 pcg3(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v; }
vec3 cell(ivec2 c){ // one noise value per channel at a lattice point, std 1
  uvec3 a=pcg3(uvec3(uint(c.x), uint(c.y), seed)); vec3 u=(vec3(a>>8u)+0.5)/16777216.0;
  if (gauss==0) return (u-0.5)*3.4641016;
  uvec3 b=pcg3(uvec3(uint(c.x), uint(c.y), seed^0x9E3779B9u)); vec3 w=(vec3(b>>8u)+0.5)/16777216.0;
  return sqrt(-2.0*log(u))*cos(6.2831853*w); }
void main(){
  ivec2 t=ivec2(int(gl_FragCoord.x), H-1-int(gl_FragCoord.y)); vec4 c=texelFetch(src, t, 0);
  vec2 d=vec2(org+t)+0.5; vec3 n;
  if (size<=1.001) n=cell(org+t);
  else { vec2 q=d/size-0.5; ivec2 i=ivec2(floor(q)); vec2 f=q-floor(q); f=f*f*(3.0-2.0*f);
    float w00=(1.0-f.x)*(1.0-f.y), w10=f.x*(1.0-f.y), w01=(1.0-f.x)*f.y, w11=f.x*f.y;
    n=(cell(i)*w00+cell(i+ivec2(1,0))*w10+cell(i+ivec2(0,1))*w01+cell(i+ivec2(1,1))*w11)/sqrt(w00*w00+w10*w10+w01*w01+w11*w11); } // the same strength between the grains as on them
  if (mono==1) n=vec3(n.x);
  vec3 r=clamp(c.rgb+n*amp, 0.0, 1.0);
  float k = useMsk==1 ? texelFetch(msk, t, 0).a : 1.0;
  o=vec4(mix(c.rgb, r, k), c.a); }`));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const tex=unit=>{ const x=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,x);
      for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v); return x; };
    const tSrc=tex(0), tMsk=tex(1), U={}; for (const n of ['src','msk','useMsk','gauss','mono','org','H','seed','amp','size']) U[n]=gl.getUniformLocation(pr,n);
    gl.uniform1i(U.src,0); gl.uniform1i(U.msk,1);
    c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: шум)'); NGL.gl=null; NGL.owner=null; });
    Object.assign(NGL,{gl, canvas:c, tSrc, tMsk, U, owner:null}); return NGL;
  }catch(e){ console.warn('noise: no WebGL2', e); NGL.failed=true; return null; }
}
const noisePct = t => Math.round(t*t*4000)/10;                    // slider 0..1 → 0…400 %, fine steps at the low end
const noiseT = pct => Math.sqrt(clamp(pct,0,400)/400);
const noiseSize = t => Math.round((1+t*t*7)*10)/10;               // 1…8 px; 1 = Photoshop
function noiseGL(f){ // f: the open filter (box, srcC, maskC, t) → the GL canvas with the result of the whole box
  const G=nglGet(); if (!G) return null; const gl=G.gl, w=f.box.w, h=f.box.h, t=f.t;
  if (G.owner!==f){ // upload the layer piece (and the selection) once per opened dialog
    if (G.canvas.width!==w || G.canvas.height!==h){ G.canvas.width=w; G.canvas.height=h; }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tSrc); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,f.srcC);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,G.tMsk);
    if (f.maskC) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,f.maskC); else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
    G.owner=f; }
  const U=G.U, pct=noisePct(t.amt); gl.viewport(0,0,w,h);
  gl.uniform1i(U.useMsk, f.maskC?1:0); gl.uniform1i(U.gauss, t.dist==='g'?1:0); gl.uniform1i(U.mono, t.mono?1:0);
  gl.uniform2i(U.org, f.box.x, f.box.y); gl.uniform1i(U.H, h); gl.uniform1ui(U.seed, t.seed>>>0);
  gl.uniform1f(U.amp, pct/100*0.29*(t.dist==='g'?1.3:1)); gl.uniform1f(U.size, noiseSize(t.size));
  gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3); return G.canvas; }
function noiseSepOn(f){ // the grain goes onto a 50 % grey layer in Overlay right above, clipped to the layer; shown live while the window is open
  if (f.temp) return; const L=f.layer, T=newLayer('Шум'); T.ctx.fillStyle='#808080'; T.ctx.fillRect(0,0,doc.w,doc.h);
  T.blend='overlay'; T.clip=true; T.parent=L.parent; doc.layers.splice(doc.layers.indexOf(L)+1, 0, T); doc.active=doc.layers.indexOf(L);
  if (!f.greyC){ f.greyC=mk(f.box.w,f.box.h); const g=ctx2(f.greyC); g.fillStyle='#808080'; g.fillRect(0,0,f.box.w,f.box.h); }
  f.temp=T; f.srcC=f.greyC; f.prev=null; if (NGL.owner===f) NGL.owner=null; layersChanged(); }
function noiseSepOff(f, quiet){ const T=f.temp; if (!T) return; const i=doc.layers.indexOf(T); if (i>=0) doc.layers.splice(i,1); doc.active=Math.max(0, doc.layers.indexOf(f.layer));
  f.temp=null; f.srcC=f.layC; if (NGL.owner===f) NGL.owner=null; if (!quiet && filt===f) filtPreview(); layersChanged(); requestRender(); }
function noiseFree(){ const G=NGL; if (!G.gl) return; G.owner=null; if (G.canvas.width*G.canvas.height>4e6){ G.canvas.width=G.canvas.height=1; const gl=G.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tSrc); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)); } }
/* ============ №218 Гаусс, Резкость, Софт-фокус и gauss() на видеокарте ============
   The very same arithmetic as the processor path — three box passes (boxesForGauss: same radii, same clamp at the edges),
   then the same per-pixel formulas — so the picture is the same (±1 level from rounding), only ~50–100× faster.
   Float textures need EXT_color_buffer_float; without it (or on any error / lost context) everything quietly runs on the
   processor as before. Big jobs go in bands (filtApply) so the video memory stays bounded; textures live only for one call
   (a live preview keeps one set of its own size until the panel closes — fglFree). */
const FGL={}, FGL_MIN=40000, GAUSS_GPU_MIN=250000; var FILT_GPU=true; // FILT_GPU=false — everything on the processor (tests compare both)
function fglGet(){
  if (FGL.failed) return null; if (FGL.gl) return FGL;
  try{
    const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:false, antialias:false, alpha:true, depth:false, stencil:false, preserveDrawingBuffer:false});
    if (!gl) throw new Error('no webgl2');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no float render targets');
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const VS=sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.0,1.0); }`);
    const HEAD=`#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
out vec4 o;
`;
    const prog=src=>{ const pr=gl.createProgram(); gl.attachShader(pr,VS); gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,HEAD+src)); gl.bindAttribLocation(pr,0,'p'); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr)); const u={}; return {pr, src, u:n=>(n in u)?u[n]:(u[n]=gl.getUniformLocation(pr,n))}; };
    const P={
      // premultiplied channels like filtProcess: rgb·a/255, alpha 0..255
      prep: prog(`uniform usampler2D src;
void main(){ vec4 c=vec4(texelFetch(src,ivec2(gl_FragCoord.xy),0)); o=vec4(c.rgb*(c.a/255.0), c.a); }`),
      // one box pass: the mean of 2r+1 neighbours along dir, the edge pixel repeated beyond the border (as boxH / boxV)
      box: prog(`uniform sampler2D t; uniform int r; uniform ivec2 dir, size;
void main(){ ivec2 q=ivec2(gl_FragCoord.xy), hi=size-1; vec4 s=vec4(0.0);
  for (int i=-r;i<=r;i++) s+=texelFetch(t, clamp(q+dir*i, ivec2(0), hi), 0);
  o=s/float(2*r+1); }`),
      // the per-pixel part of filtProcess / softProcess; out: bytes as Uint8ClampedArray would round them (half to even)
      fin: prog(`uniform usampler2D src, wt; uniform sampler2D bl; uniform int kind, hasW;
uniform float amt, thr, am, gl, vg, vgEl, rsp, cx, cy, rx, ry, mr, mg, mb, sat, sa, tc; uniform vec3 geo;
float B(float v){ return (clamp(roundEven(v),0.0,255.0)+0.25)/255.0; }
uniform int dith; uniform ivec2 dof;
// №243/245 dither, the same arithmetic as ditherPut() on the processor
float H32(ivec2 q, uint s){ uint n=(uint(q.x+dof.x)*0x8da6b343u)^(uint(q.y+dof.y)*0xd8163841u)^(s*0xcb1ab31fu);
  n^=n>>16; n*=0x7feb352du; n^=n>>15; n*=0x846ca68bu; n^=n>>16; return float(n>>8)/16777216.0; }
float SN(float v){ float r=floor(v+0.5); return abs(v-r)<0.002 ? r : v; }
vec4 DT(vec3 c, float a, ivec2 q){ float A=clamp(floor(SN(a)+H32(q,1u)),0.0,255.0); if (A<0.5) return vec4(B(0.0));
  float u=H32(q,2u), f=a/255.0, s=255.0/A; vec3 P=vec3(SN(c.r*f),SN(c.g*f),SN(c.b*f)); P=clamp(floor(P+u),0.0,A)*s;
  return vec4(B(P.r),B(P.g),B(P.b),B(A)); }
void main(){ ivec2 q=ivec2(gl_FragCoord.xy); vec4 d=vec4(texelFetch(src,q,0)); float k = hasW==1 ? float(texelFetch(wt,q,0).r)/255.0 : 1.0;
  if (k<0.004){ o=vec4(B(d.r),B(d.g),B(d.b),B(d.a)); return; }
  vec4 b=texelFetch(bl,q,0);
  if (kind==0){ float a=b.a, ia=a>0.5?255.0/a:0.0; vec4 n=d+(vec4(b.rgb*ia, a)-d)*k;
    o = dith==1 ? DT(n.rgb,n.a,q) : vec4(B(n.r),B(n.g),B(n.b),B(n.a)); return; }
  if (d.a==0.0){ o=vec4(B(d.r),B(d.g),B(d.b),0.0); return; }
  float ia=255.0/d.a; vec3 ch=d.rgb*(d.a/255.0);
  if (kind==1){ vec3 n=d.rgb; for (int c=0;c<3;c++){ float v=ch[c], df=v-b[c]; if (abs(df*ia)<thr) continue; float nv=clamp((v+amt*df)*ia,0.0,255.0); n[c]=d[c]+(nv-d[c])*k; }
    o=vec4(B(n.r),B(n.g),B(n.b),B(d.a)); return; }
  vec3 c=ch*ia;
  if (b.a>0.5){ vec3 br=min(vec3(255.0), b.rgb*(255.0/b.a)); c+=(br-c)*am;
    if (gl>0.0){ float lb=dot(br,vec3(0.299,0.587,0.114))/255.0, x=(lb-0.4)/0.6, h=lb<=0.4?0.0:lb>=1.0?1.0:x*x*(3.0-2.0*x), qq=h*gl/255.0; c=255.0-(255.0-c)*(1.0-br*qq); } }
  if (vg>0.0){ float x=(geo.x+(gl_FragCoord.x)*geo.z-cx)/rx, y=(geo.y+(gl_FragCoord.y)*geo.z-cy)/ry, rr=sqrt(x*x+y*y);
    float qv = vgEl>0.5 ? (rsp>0.001 && rr>1.0 ? min(1.0,(rr-1.0)/rsp) : 0.0) : min(1.0,rr*0.7071); c*=1.0-vg*qv*qv*(1.6-0.6*qv); }
  if (tc>0.5){ float L0=dot(c,vec3(0.299,0.587,0.114)); c*=vec3(mr,mg,mb); float L1=dot(c,vec3(0.299,0.587,0.114)); if (L1>0.001) c*=L0/L1;
    if (sa!=0.0) c=L0+(c-L0)*sat; }
  vec3 n=d.rgb+(clamp(c,0.0,255.0)-d.rgb)*k; o = dith==1 ? DT(n,d.a,q) : vec4(B(n.r),B(n.g),B(n.b),B(d.a)); }`),
    };
    // 16 бит/канал: те же расчёты, но вход — числа с плавающей точкой (0…255), выход без округления и без дизеринга
    P.prepF=prog(P.prep.src.replace('uniform usampler2D src;','uniform sampler2D src;'));
    P.finF=prog(P.fin.src.replace('uniform usampler2D src, wt;','uniform sampler2D src; uniform usampler2D wt;').replace('float B(float v){ return (clamp(roundEven(v),0.0,255.0)+0.25)/255.0; }','float B(float v){ return clamp(v,0.0,255.0); }')
      .replace('float a=b.a, ia=a>0.5?255.0/a:0.0;','float a=b.a, ia=a>1e-4?255.0/a:0.0;').replace('if (b.a>0.5){','if (b.a>1e-4){')); // самые слабые хвосты размытия не обнуляются
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1); gl.pixelStorei(gl.PACK_ALIGNMENT,1);
    const fb=gl.createFramebuffer();
    c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: фильтры)'); FGL.gl=null; FGL.set=null; });
    let ren=''; try{ ren=String(gl.getParameter(gl.RENDERER)||''); const x=gl.getExtension('WEBGL_debug_renderer_info'); if (x) ren=String(gl.getParameter(x.UNMASKED_RENDERER_WEBGL)||ren); }catch(_){}
    // a software «video card» (SwiftShader, llvmpipe) is slower than the processor path for big radii — then the processor works (tests force it)
    Object.assign(FGL,{gl, canvas:c, P, fb, max:gl.getParameter(gl.MAX_TEXTURE_SIZE), set:null, ren, soft:/swiftshader|llvmpipe|softpipe|software|basic render/i.test(ren)}); return FGL;
  }catch(e){ console.warn('filters: no float WebGL2, processor path', e); FGL.failed=true; return null; }
}
function fglTex(G, ifmt, fmt, type, W, H, data){ const gl=G.gl, t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
  for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v);
  gl.texImage2D(gl.TEXTURE_2D,0,ifmt,W,H,0,fmt,type,data||null); return t; }
function fglFree(){ const G=FGL, s=G.set; G.set=null; if (!G.gl || !s) return; for (const k of ['A','Bt','src','wt','out']) if (s[k]) G.gl.deleteTexture(s[k]); }
function fglSet(G, W, H, rgba, keep, fl){ // working textures of this size: two float ping-pong targets (+ bytes in / out for the filters; fl — floats in / out, 16 бит)
  const gl=G.gl; let s=G.set; fl=!!fl;
  if (s && (s.W!==W || s.H!==H || s.rgba!==rgba || (rgba && s.fl!==fl))){ fglFree(); s=null; }
  if (!s){ const F = rgba ? gl.RGBA32F : gl.R32F, f = rgba ? gl.RGBA : gl.RED;
    s={W, H, rgba, fl, A:fglTex(G,F,f,gl.FLOAT,W,H), Bt:fglTex(G,F,f,gl.FLOAT,W,H)};
    if (rgba){ s.src = fl ? fglTex(G,gl.RGBA32F,gl.RGBA,gl.FLOAT,W,H) : fglTex(G,gl.RGBA8UI,gl.RGBA_INTEGER,gl.UNSIGNED_BYTE,W,H); s.wt=fglTex(G,gl.R8UI,gl.RED_INTEGER,gl.UNSIGNED_BYTE,W,H);
      s.out = fl ? fglTex(G,gl.RGBA32F,gl.RGBA,gl.FLOAT,W,H) : fglTex(G,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,W,H); }
    G.set=s; }
  s.keep=keep; return s; }
function fglDraw(G, P, target){ const gl=G.gl; gl.bindFramebuffer(gl.FRAMEBUFFER,G.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
  gl.useProgram(P.pr); gl.drawArrays(gl.TRIANGLES,0,3); }
function fglBlur(G, s, sigma){ // s.A → three box passes (H then V each) → s.A
  const gl=G.gl, P=G.P.box; gl.useProgram(P.pr); gl.uniform1i(P.u('t'),0); gl.uniform2i(P.u('size'),s.W,s.H); gl.viewport(0,0,s.W,s.H); gl.activeTexture(gl.TEXTURE0);
  if (sigma<0.3) return;
  for (const r of boxesForGauss(sigma)){ const ri=Math.round(r); if (ri<1) continue;
    for (const [dx,dy,from,to] of [[1,0,s.A,s.Bt],[0,1,s.Bt,s.A]]){ gl.useProgram(P.pr); gl.uniform1i(P.u('r'),ri); gl.uniform2i(P.u('dir'),dx,dy); gl.bindTexture(gl.TEXTURE_2D,from); fglDraw(G,P,to); } } }
function fglOk(G){ const gl=G.gl; if (gl.isContextLost()) { FGL.gl=null; FGL.set=null; return false; } return true; }
// filtProcess on the video card: d (RGBA bytes) rewritten in place. false = not done, the caller does it on the processor.
function filtGL(d, W, H, kind, t, sig, wts, geo, keep){
  if (W*H<FGL_MIN || !FILT_GPU) return false;
  const G=fglGet(); if (!G || W>G.max || H>G.max || (G.soft && FILT_GPU!=='force')) return false;
  try{
    const fl=d instanceof Float32Array, gl=G.gl, s=fglSet(G,W,H,true,keep,fl);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,s.src);
    if (fl) gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RGBA,gl.FLOAT,d); else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RGBA_INTEGER,gl.UNSIGNED_BYTE,new Uint8Array(d.buffer,d.byteOffset,W*H*4));
    if (wts){ const w8=new Uint8Array(W*H); for (let i=0;i<w8.length;i++) w8[i]=Math.round(wts[i]*255); gl.bindTexture(gl.TEXTURE_2D,s.wt); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RED_INTEGER,gl.UNSIGNED_BYTE,w8); }
    gl.viewport(0,0,W,H);
    const Pp=fl?G.P.prepF:G.P.prep; gl.useProgram(Pp.pr); gl.uniform1i(Pp.u('src'),0); gl.bindTexture(gl.TEXTURE_2D,s.src); fglDraw(G,Pp,s.A);
    fglBlur(G,s,sig);
    const F=fl?G.P.finF:G.P.fin; gl.useProgram(F.pr);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,s.src); gl.uniform1i(F.u('src'),0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,s.A); gl.uniform1i(F.u('bl'),1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,s.wt); gl.uniform1i(F.u('wt'),2);
    gl.uniform1i(F.u('hasW'), wts?1:0); gl.uniform1i(F.u('kind'), kind==='blur'?0:kind==='sharp'?1:2);
    { const dz=fl?null:filtDitherOff(kind,geo); gl.uniform1i(F.u('dith'), dz?1:0); gl.uniform2i(F.u('dof'), dz?dz[0]:0, dz?dz[1]:0); }
    if (kind==='sharp'){ gl.uniform1f(F.u('amt'), t.amt*2.5); gl.uniform1f(F.u('thr'), t.thr*40); }
    if (kind==='soft'){ const p=softParams(t); geo=geo||{ox:0,oy:0,s:1};
      gl.uniform1f(F.u('am'),p.am); gl.uniform1f(F.u('gl'),p.gl); gl.uniform1f(F.u('vg'),p.vg); gl.uniform1f(F.u('vgEl'),p.el?1:0); gl.uniform1f(F.u('rsp'),p.rsp);
      gl.uniform1f(F.u('cx'),p.cx); gl.uniform1f(F.u('cy'),p.cy); gl.uniform1f(F.u('rx'),p.rx); gl.uniform1f(F.u('ry'),p.ry);
      gl.uniform1f(F.u('mr'),p.mr); gl.uniform1f(F.u('mg'),p.mg); gl.uniform1f(F.u('mb'),p.mb); gl.uniform1f(F.u('sat'),p.sat); gl.uniform1f(F.u('sa'),p.sa);
      gl.uniform1f(F.u('tc'), (p.tk||p.tn||p.sa)?1:0); gl.uniform3f(F.u('geo'), geo.ox, geo.oy, geo.s); }
    fglDraw(G,F,s.out); if (!fglOk(G)) return false;
    if (fl) gl.readPixels(0,0,W,H,gl.RGBA,gl.FLOAT,d); else gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(d.buffer,d.byteOffset,W*H*4));
    gl.activeTexture(gl.TEXTURE0);
    if (!keep) fglFree(); G.used=true; return true;
  }catch(e){ console.warn('filters on the video card failed, processor path', e); fglFree(); return false; }
}
// gauss() for big single-channel arrays: same box passes on the video card; false = not done (the processor does it)
function gaussGL(f, W, H, sigma){
  if (W*H<GAUSS_GPU_MIN || !FILT_GPU) return false;
  const G=fglGet(); if (!G || W>G.max || H>G.max || (G.soft && FILT_GPU!=='force')) return false;
  try{
    const gl=G.gl, keepSet=G.set && G.set.keep ? G.set : null; if (keepSet) G.set=null; // a live preview's textures stay as they are
    const s=fglSet(G,W,H,false,false);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,s.A); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RED,gl.FLOAT,f);
    fglBlur(G,s,sigma);
    gl.bindFramebuffer(gl.FRAMEBUFFER,G.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,s.A,0);
    if (!fglOk(G)){ if (keepSet) G.set=keepSet; return false; }
    if (gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT)===gl.RED && gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE)===gl.FLOAT) gl.readPixels(0,0,W,H,gl.RED,gl.FLOAT,f);
    else { const rows=Math.max(1,Math.floor(4194304/W)), tmp=new Float32Array(W*rows*4);
      for (let y=0;y<H;y+=rows){ const h=Math.min(rows,H-y); gl.readPixels(0,y,W,h,gl.RGBA,gl.FLOAT,tmp); const o=y*W; for (let i=0;i<W*h;i++) f[o+i]=tmp[i*4]; } }
    fglFree(); if (keepSet) G.set=keepSet; return true;
  }catch(e){ console.warn('gauss on the video card failed, processor path', e); fglFree(); return false; }
}
/* ============ layer filters: Gaussian blur and unsharp mask on the whole layer (or the selection on it) ============ */
let filt=null, filtRaf=0;
const FILT_DEF={blur:{r:0.25}, sharp:{amt:0.5, r:0.2, thr:0}, lens:{r:0.35, bright:0.45, thr:0.7, blades:0, grain:0, cat:0}, noise:{amt:noiseT(10), dist:'g', mono:false, size:0, seed:1, sep:false},
  soft:{amt:0.45, r:0.45, glow:0.35, temp:0.5, tint:0.5, sat:0.5, vig:0, ve:{cx:0.5, cy:0.5, a:0.2, b:0.24}}};
const SOFT_KEYS=['amt','r','glow','temp','tint','sat','vig'];
/* №229 up to five «Софт-фокус» presets: every slider + the vignette oval. Kept on this device (localStorage), like the last settings.
   Empty slot — tap saves what is on the sliders now (asks a name); a filled one — tap applies it;
   right click / long press — overwrite with the current, rename, delete. */
const SOFT_PRESETS=5;
function softPresetsGet(){ let a=null; try{ a=JSON.parse(localStorage.getItem('proyavka.softPresets')||'null'); }catch(_){} a=Array.isArray(a)?a.slice(0,SOFT_PRESETS):[]; while (a.length<SOFT_PRESETS) a.push(null); return a; }
function softPresetsPut(a, t){ try{ localStorage.setItem('proyavka.softPresets', JSON.stringify(a)); localStorage.setItem('proyavka.softPresetsT', String(t||Math.max(Date.now(), (+localStorage.getItem('proyavka.softPresetsT')||0)+1))); }catch(_){ /* a change is always newer than what was last seen, even if the iPad's clock is behind the PC's */ toast('Не получилось сохранить пресет — память браузера занята'); return false; }
  if (!t) softSync(); return true; }
/* №230 the presets are shared by the iPad and the PC through the bridge (/prefs/softpresets): the newer set wins as a whole.
   Pulled when «Софт-фокус» opens, pushed after every change; without the PC each device keeps working with its own copy. */
let softSyncing=null, softSyncAgain=false;
function softSync(){ if (softSyncing){ softSyncAgain=true; return softSyncing; } if ( typeof sdBase!=='function' || !sdBase() || !(BR.prefs|0)) return softSyncing; softSyncing=(async()=>{
  try{ const a=softPresetsGet(); let lt=+localStorage.getItem('proyavka.softPresetsT')||0; if (!lt && a.some(Boolean)) lt=1; // presets made before №230 still go up
    const r=await (await sdFetch('/prefs/softpresets',{},6000)).json(), rt=+r.t||0;
    if (rt>lt && Array.isArray(r.v)){ softPresetsPut(r.v.slice(0,SOFT_PRESETS), rt); if (filt && filt.kind==='soft') filtBuild(); }
    else if (lt>rt) await sdFetch('/prefs/softpresets',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({v:a, t:lt})},8000);
  }catch(e){ console.warn('soft presets sync', e); }
  finally{ softSyncing=null; if (softSyncAgain){ softSyncAgain=false; softSync(); } } })(); return softSyncing; }
const softSnap = t => { const v={ve:Object.assign({},t.ve)}; for (const k of SOFT_KEYS) v[k]=t[k]; return v; };
async function softPresetSave(i, ask){ const f=filt; if (!f || f.kind!=='soft') return; const a=softPresetsGet(), old=a[i];
  let name = old ? old.name : 'Пресет '+(i+1);
  if (ask){ const n=await askText('Название пресета', name); if (!n) return; name=n.slice(0,40); }
  if (filt!==f) return; a[i]={name, v:softSnap(f.t)}; if (!softPresetsPut(a)) return; f.preset=i; filtBuild(); toast('«'+name+'» сохранён в ячейку '+(i+1),1600); }
function softPresetLoad(i){ const f=filt, P=softPresetsGet()[i]; if (!f || f.kind!=='soft' || !P) return; const t=f.t, v=P.v||{};
  for (const k of SOFT_KEYS) if (typeof v[k]==='number') t[k]=v[k]; else t[k]=FILT_DEF.soft[k];
  t.ve = v.ve && typeof v.ve.a==='number' ? Object.assign({}, v.ve) : JSON.parse(JSON.stringify(FILT_DEF.soft.ve));
  f.preset=i; filtBuild(); filtPreview(); requestOverlay(); }
function softPresetMenu(i){ const P=softPresetsGet()[i]; if (!P){ softPresetSave(i, true); return; }
  dialog('<h3></h3>', [['Применить', ()=>softPresetLoad(i), true],
    ['Перезаписать текущими', ()=>{ softPresetSave(i, false); }, false, 'положить сюда то, что сейчас на ползунках'],
    ['Переименовать', ()=>{ (async()=>{ const n=await askText('Название пресета', P.name); if (!n) return; const a=softPresetsGet(); if (!a[i]) return; a[i].name=n.slice(0,40); softPresetsPut(a); if (filt && filt.kind==='soft') filtBuild(); })(); }],
    ['Удалить', ()=>{ const a=softPresetsGet(); a[i]=null; softPresetsPut(a); if (filt && filt.kind==='soft'){ if (filt.preset===i) filt.preset=null; filtBuild(); } }, 'dg'],
    ['Отмена', null]], {list:true}).querySelector('h3').textContent='Пресет '+(i+1)+' · «'+P.name+'»'; }
const lensPx = r => 1+r*r*0.035*Math.max(doc.w,doc.h);
const filtSigma = (kind,t) => kind==='blur' ? 0.3+t.r*t.r*60 : kind==='soft' ? 1+t.r*t.r*150 : 0.4+t.r*4;        // px at full size
/* №243 dither after the Gaussian blur: a very transparent brush blurred wide leaves an alpha slope of only a few 8-bit levels
   that shows as stripes on a flat background. №245: the float result is rounded up or down at random (a fixed noise tied to
   the document pixel, so the processor, the video card, bands and redo give the same bytes) — the average stays exact and the
   steps dissolve into invisible grain, like the gradient's «Дизеринг». It is done in the premultiplied form the canvas keeps
   (colour·opacity): at 1–3 % opacity the colour's own contribution is dithered too, not only the opacity (№243 added noise to
   the unpremultiplied colour, which the canvas then rounded away). Values already whole (an untouched opaque area, an empty
   one) stay exactly as they were — no grain on a flat background. Also in «Софт-фокус» (its halo and vignette). */
// 16 бит: кусок float16 (0…1) ⇄ числа 0…255 (Float32) — так фильтры считают и на процессоре, и на видеокарте, только без округления
function f16To255(id){ const s=id.data, f=new Float32Array(s.length); for (let i=0;i<s.length;i++) f[i]=s[i]*255; return {data:f, width:id.width, height:id.height}; }
function f255To16(o){ const s=o.data, f=new Float16Array(s.length); for (let i=0;i<s.length;i++) f[i]=s[i]/255; return new ImageData(f, o.width, o.height, {pixelFormat:'rgba-float16'}); }
function filtDitherOff(kind, geo){ if (kind!=='blur' && kind!=='soft') return null; geo=geo||{ox:0,oy:0,s:1}; const s=geo.s||1; return [Math.round(geo.ox/s)|0, Math.round(geo.oy/s)|0]; }
function dith32(x,y,s){ let n=(Math.imul(x,0x8da6b343)^Math.imul(y,0xd8163841)^Math.imul(s,0xcb1ab31f))>>>0;
  n^=n>>>16; n=Math.imul(n,0x7feb352d)>>>0; n^=n>>>15; n=Math.imul(n,0x846ca68b)>>>0; n^=n>>>16; return (n>>>8)/16777216; }
const dSnap = v => { const r=Math.floor(v+0.5); return Math.abs(v-r)<0.002 ? r : v; };
function ditherPut(d, j, r, g, b, a, x, y, salt=0){ // r,g,b unpremultiplied 0..255, a 0..255, floats → bytes (d: Uint8ClampedArray, rounds half to even)
  const A=Math.min(255,Math.max(0,Math.floor(dSnap(a)+dith32(x,y,1+salt)))); if (!A){ d[j]=d[j+1]=d[j+2]=d[j+3]=0; return; }
  const u=dith32(x,y,2+salt), f=a/255, s=255/A;
  let v=Math.floor(dSnap(r*f)+u); d[j]=(v<0?0:v>A?A:v)*s; v=Math.floor(dSnap(g*f)+u); d[j+1]=(v<0?0:v>A?A:v)*s; v=Math.floor(dSnap(b*f)+u); d[j+2]=(v<0?0:v>A?A:v)*s; d[j+3]=A; }
/* №246 the same dither for a low-opacity brush stroke, the gradient on «Прозрачность»/«Непрозрачность» < 100 %:
   the canvas would draw the piece at, say, 3 % and round every pixel to whole levels — a soft brush edge of 0…8 levels
   of opacity became 8 rings. Here the piece is laid «Обычный» (source-over) or erased (destination-out) by hand in float
   and dithered into the layer. reg: the piece (r.w×r.h, its alpha = how much), op: opacity 0..1; salt: a new noise per stroke
   (many strokes over one place must not round the same way every time). */
function ditherOver(tgt, reg, r, op, erase, salt){
  const tx=ctx2(tgt,{willReadFrequently:true}), T=tx.getImageData(r.x,r.y,r.w,r.h), t=T.data, s=ctx2(reg,{willReadFrequently:true}).getImageData(0,0,r.w,r.h).data, W=r.w;
  for (let i=0,j=0;j<t.length;i++,j+=4){ const sa=s[j+3]/255*op; if (sa<=0) continue; const x=i%W+r.x, y=((i/W)|0)+r.y, da=t[j+3]/255;
    if (erase){ ditherPut(t,j,t[j],t[j+1],t[j+2],t[j+3]*(1-sa),x,y,salt); continue; }
    const oa=sa+da*(1-sa), ks=sa/oa, kd=1-ks;
    ditherPut(t,j, s[j]*ks+t[j]*kd, s[j+1]*ks+t[j+1]*kd, s[j+2]*ks+t[j+2]*kd, oa*255, x,y,salt); }
  tx.putImageData(T,r.x,r.y); }
const ditherSalt = () => 3+((Math.random()*1e6)|0)*2;
function filtProcess(d, W, H, kind, t, sig, wts, geo, keep){ // RGBA bytes in place; wts: per-pixel blend (selection), null = 1
  if (filtGL(d, W, H, kind, t, sig, wts, geo, keep)) return; // №218 the video card; the same picture
  const N=W*H, ch=[0,1,2,3].map(()=>new Float32Array(N));
  for (let i=0;i<N;i++){ const a=d[i*4+3]/255; ch[0][i]=d[i*4]*a; ch[1][i]=d[i*4+1]*a; ch[2][i]=d[i*4+2]*a; ch[3][i]=d[i*4+3]; }
  const fl=d instanceof Float32Array; // 16 бит: d — числа 0…255 с дробной частью, дизеринг не нужен
  if (kind==='blur'){ const bl=ch.map(f=>gauss(Float32Array.from(f),W,H,sig)), dz=fl?null:filtDitherOff(kind,geo);
    const th=fl?1e-4:0.5; for (let i=0;i<N;i++){ const k=wts?wts[i]:1; if (k<0.004) continue; const a=bl[3][i], ia=a>th?255/a:0, j=i*4;
      const v=[d[j]+(bl[0][i]*ia-d[j])*k, d[j+1]+(bl[1][i]*ia-d[j+1])*k, d[j+2]+(bl[2][i]*ia-d[j+2])*k, d[j+3]+(a-d[j+3])*k];
      if (dz){ const x=i%W; ditherPut(d, j, v[0], v[1], v[2], v[3], x+dz[0], (i-x)/W+dz[1]); } else { d[j]=v[0]; d[j+1]=v[1]; d[j+2]=v[2]; d[j+3]=v[3]; } } }
  else if (kind==='soft'){ softProcess(d,N,ch,W,H,t,sig,wts,geo,fl?null:filtDitherOff(kind,geo)); }
  else { const bl=[0,1,2].map(c=>gauss(Float32Array.from(ch[c]),W,H,sig)), amt=t.amt*2.5, thr=t.thr*40;
    for (let i=0;i<N;i++){ const k=wts?wts[i]:1, a=d[i*4+3]; if (k<0.004 || !a) continue; const ia=255/a, j=i*4;
      for (let c=0;c<3;c++){ const v=ch[c][i], diff=v-bl[c][i]; if (Math.abs(diff*ia)<thr) continue; const nv=clamp((v+amt*diff)*ia,0,255); d[j+c]+=(nv-d[j+c])*k; } } }
}
/* ============ №191 «Софт-фокус»: a diffusion filter on the lens, like Topaz's soft focus — a soft halo laid over the sharp picture ============
   Мягкость — how much of the blurred copy is mixed in (the picture keeps its drawing underneath, never fully blurred);
   Радиус — size of the halo; Сияние — light areas bloom (Screen of the blurred highlights);
   Температура / Оттенок / Насыщенность — colour of the result, brightness kept (like «Фотофильтр» with «Сохранить свечение»).
   Виньетка — a very soft darkening of the frame's edges around the document centre (her huge 5 % black brush, blurred again):
   no visible ring, it starts right from the centre; at 100 % the farthest corner goes black (№257; before — −50 %). geo maps the piece to document pixels. */
function softParams(t){ // №218 shared by the processor and the video card
  const am=t.amt*0.8, gl=t.glow*1.1,
    tk=(t.temp-0.5)*2, tn=(t.tint-0.5)*2, sa=(t.sat-0.5)*2,
    mr=(1+0.2*tk)*(1+0.05*tn), mg=(1+0.03*tk)*(1-0.12*tn), mb=(1-0.24*tk)*(1+0.05*tn), sat=sa>=0 ? 1+sa*0.8 : 1+sa,
    vg=(t.vig||0), ve=t.ve, // №257 twice as dense: 100 % — black corners (was −50 %)
    el=!!(ve && ve.a>0.005 && ve.b>0.005), cx=el?ve.cx*doc.w:doc.w/2, cy=el?ve.cy*doc.h:doc.h/2,
    rx=el?ve.a*doc.w:doc.w/2, ry=el?ve.b*doc.h:doc.h/2;
  // №194 with the ellipse: inside it nothing darkens; outside the darkening starts from zero with zero slope (no seam) and is fullest in the farthest corner
  let rmax=1; if (el) for (const [X,Y] of [[0,0],[doc.w,0],[0,doc.h],[doc.w,doc.h]]) rmax=Math.max(rmax, Math.hypot((X-cx)/rx,(Y-cy)/ry));
  const rsp=rmax-1;
  return {am, gl, tk, tn, sa, mr, mg, mb, sat, vg, el, cx, cy, rx, ry, rsp}; }
function softProcess(d,N,ch,W,H,t,sig,wts,geo,dz){
  const bl=ch.map(f=>gauss(Float32Array.from(f),W,H,sig)), {am, gl, tk, tn, sa, mr, mg, mb, sat, vg, el, cx, cy, rx, ry, rsp}=softParams(t);
  geo=geo||{ox:0, oy:0, s:1}; const th=d instanceof Float32Array?1e-4:0.5;
  for (let i=0;i<N;i++){ const k=wts?wts[i]:1, a=d[i*4+3]; if (k<0.004 || !a) continue; const j=i*4, ia=255/a, ba=bl[3][i];
    let r=ch[0][i]*ia, g=ch[1][i]*ia, b=ch[2][i]*ia;
    if (ba>th){ const bi=255/ba, br=Math.min(255,bl[0][i]*bi), bg=Math.min(255,bl[1][i]*bi), bb=Math.min(255,bl[2][i]*bi);
      r+=(br-r)*am; g+=(bg-g)*am; b+=(bb-b)*am;
      if (gl>0){ const lb=(0.299*br+0.587*bg+0.114*bb)/255, h=lb<=0.4?0:lb>=1?1:((lb-0.4)/0.6)*((lb-0.4)/0.6)*(3-2*(lb-0.4)/0.6), q=h*gl/255;
        r=255-(255-r)*(1-br*q); g=255-(255-g)*(1-bg*q); b=255-(255-b)*(1-bb*q); } }
    if (vg){ const x=(geo.ox+(i%W+0.5)*geo.s-cx)/rx, y=(geo.oy+(((i/W)|0)+0.5)*geo.s-cy)/ry, rr=Math.sqrt(x*x+y*y),
      q = el ? (rsp>0.001 && rr>1 ? Math.min(1,(rr-1)/rsp) : 0) : Math.min(1,rr*0.7071), m=1-vg*q*q*(1.6-0.6*q); r*=m; g*=m; b*=m; }
    if (tk || tn || sa){ const L0=0.299*r+0.587*g+0.114*b; r*=mr; g*=mg; b*=mb;
      const L1=0.299*r+0.587*g+0.114*b; if (L1>0.001){ const s=L0/L1; r*=s; g*=s; b*=s; }
      if (sa){ r=L0+(r-L0)*sat; g=L0+(g-L0)*sat; b=L0+(b-L0)*sat; } }
    const R=d[j]+(clamp(r,0,255)-d[j])*k, G=d[j+1]+(clamp(g,0,255)-d[j+1])*k, Bv=d[j+2]+(clamp(b,0,255)-d[j+2])*k;
    if (dz){ const x=i%W; ditherPut(d, j, R, G, Bv, a, x+dz[0], (i-x)/W+dz[1]); } else { d[j]=R; d[j+1]=G; d[j+2]=Bv; } }
}
/* №194 the vignette's untouched zone: an ellipse on the canvas while «Софт-фокус» is open and «Виньетка» > 0.
   Drag inside — move; the four squares — width / height; the outline — size. Stored as fractions of the document. */
let veDrag=null, veRaf=0;
const softOpen = () => !!(typeof filt!=='undefined' && filt && filt.kind==='soft'); // №201 while it is open the canvas belongs to it: no tool, a plain cursor
function veCursor(){ const k = veDrag ? veDrag.k : (hover && veOn() ? (veHit(hover,14)||{}).k : null);
  return k==='m' ? 'move' : k==='a' ? 'ew-resize' : k==='b' ? 'ns-resize' : k==='s' ? 'nwse-resize' : 'default'; }
const veOn = () => !!(filt && filt.kind==='soft' && filt.t.vig>0 && filt.t.ve && !filt.applying);
function veGeom(){ const v=filt.t.ve; return {cx:v.cx*doc.w, cy:v.cy*doc.h, A:Math.max(1,v.a*doc.w), B:Math.max(1,v.b*doc.h)}; }
function veMarks(ox){ if (!veOn()) return; const g=veGeom(), m=viewM(), S2=(x,y)=>[m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];
  ox.save(); ox.beginPath(); for (let k=0;k<=96;k++){ const a=k/96*Math.PI*2, [X,Y]=S2(g.cx+Math.cos(a)*g.A, g.cy+Math.sin(a)*g.B); k?ox.lineTo(X,Y):ox.moveTo(X,Y); } ox.closePath();
  ox.lineWidth=1.5; ox.setLineDash([]); ox.strokeStyle='rgba(0,0,0,.6)'; ox.stroke(); ox.setLineDash([6,5]); ox.strokeStyle='#fff'; ox.stroke(); ox.setLineDash([]);
  const [cX,cY]=S2(g.cx,g.cy); ox.beginPath(); ox.moveTo(cX-6,cY); ox.lineTo(cX+6,cY); ox.moveTo(cX,cY-6); ox.lineTo(cX,cY+6); ox.lineWidth=1; ox.strokeStyle='#fff'; ox.stroke();
  for (const [x,y] of [[g.cx-g.A,g.cy],[g.cx+g.A,g.cy],[g.cx,g.cy-g.B],[g.cx,g.cy+g.B]]){ const [X,Y]=S2(x,y); ox.fillStyle='#fff'; ox.strokeStyle='rgba(0,0,0,.7)'; ox.fillRect(X-4.5,Y-4.5,9,9); ox.strokeRect(X-4.5,Y-4.5,9,9); }
  ox.restore(); }
function veHit(p, R){ if (!veOn()) return null; const g=veGeom(), m=viewM(), S2=(x,y)=>[m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];
  const hs=[['a',g.cx-g.A,g.cy],['a',g.cx+g.A,g.cy],['b',g.cx,g.cy-g.B],['b',g.cx,g.cy+g.B]];
  for (const [k,x,y] of hs){ const [X,Y]=S2(x,y); if (Math.hypot(X-p[0],Y-p[1])<R) return {k}; }
  const [x,y]=toDoc(...p), rr=Math.hypot((x-g.cx)/g.A,(y-g.cy)/g.B), sc=Math.hypot(m[0],m[1]);
  if (Math.abs(rr-1)*Math.min(g.A,g.B)*sc<R) return {k:'s'}; if (rr<1) return {k:'m'}; return null; }
function veDown(h,p){ const [x,y]=toDoc(...p), g=veGeom(); veDrag={k:h.k, x0:x, y0:y, v:Object.assign({},filt.t.ve), r0:Math.max(0.05,Math.hypot((x-g.cx)/g.A,(y-g.cy)/g.B))}; }
function veMove(p){ const d=veDrag; if (!d || !veOn()){ veDrag=null; return; } const [x,y]=toDoc(...p), v=filt.t.ve, o=d.v;
  if (d.k==='m'){ v.cx=clamp(o.cx+(x-d.x0)/doc.w,-0.5,1.5); v.cy=clamp(o.cy+(y-d.y0)/doc.h,-0.5,1.5); }
  else if (d.k==='a') v.a=clamp(Math.abs(x-o.cx*doc.w)/doc.w,0.02,1.5);
  else if (d.k==='b') v.b=clamp(Math.abs(y-o.cy*doc.h)/doc.h,0.02,1.5);
  else { const r=Math.hypot((x-o.cx*doc.w)/(o.a*doc.w),(y-o.cy*doc.h)/(o.b*doc.h))/d.r0; v.a=clamp(o.a*r,0.02,1.5); v.b=clamp(o.b*r,0.02,1.5); }
  requestOverlay(); if (!veRaf) veRaf=requestAnimationFrame(()=>{ veRaf=0; if (filt && filt.kind==='soft') filtPreview(); }); }
function veUp(){ veDrag=null; updateCursor(); if (filt && filt.kind==='soft') filtPreview(); requestOverlay(); }
function filtOpen(kind){
  if (kind==='blur' && doc && doc.editMask && AL() && AL().mask) return maskBlurOpen(); // №151: like Photoshop — a filter on the picked mask blurs the mask
  if (!doc || xf || edge || stroke || harm || filt || mblur) return; if (dep) depthClose(); if (adjEdit) adjClose();
  const L=AL(); if (!L || isGroup(L) || L.kind==='adj'){ toast('Выбери обычный слой'); return; }
  if (!shown(L)){ toast('Слой скрыт'); return; }
  const useSel=!!sel, box = useSel ? (sel.box && sel.box.w ? sel.box : {x:0,y:0,w:doc.w,h:doc.h}) : {x:0,y:0,w:doc.w,h:doc.h};
  filt={kind, layer:L, useSel, box, t:JSON.parse(JSON.stringify(FILT_DEF[kind])), prev:null};
  if (kind==='noise'){ // №177 full size, on the GPU; the last settings are remembered (as Photoshop does), the pattern is new each time
    if (!nglGet()){ filt=null; toast('Шуму нужна WebGL2 — в этом браузере её нет'); return; }
    try{ const o=JSON.parse(localStorage.getItem('proyavka.noise')||'null'); if (o) for (const k of ['amt','dist','mono','size','sep']) if (k in o) filt.t[k]=o[k]; }catch(_){}
    filt.t.seed=(Math.random()*4294967295)>>>0; filt.pk=1; filt.pw=box.w; filt.ph=box.h;
    filt.layC=mk(box.w,box.h); ctx2(filt.layC).drawImage(L.canvas,-box.x,-box.y); filt.srcC=filt.layC;
    if (filt.t.sep) noiseSepOn(filt);
    if (useSel){ filt.maskC=mk(box.w,box.h); ctx2(filt.maskC).drawImage(sel.mask,-box.x,-box.y); }
    filtBuild(); $('#filtbar').hidden=false; filtPreview(); updateSelBar(); return; }
  if (kind==='soft') softSync();
  if (kind==='soft') try{ const o=JSON.parse(localStorage.getItem('proyavka.soft')||'null'); if (o){ for (const k of SOFT_KEYS) if (typeof o[k]==='number') filt.t[k]=o[k]; if (o.ve && typeof o.ve.a==='number') filt.t.ve=Object.assign({}, filt.t.ve, o.ve); } }catch(_){}
  const G=FILT_GPU && fglGet(), gpu=G && !G.soft, pk=Math.min(1,(gpu && IS_DESK ? 2048 : 1200)/Math.max(box.w,box.h)); filt.pk=pk; /* №218 on the PC's video card the live preview is sharper */ filt.pw=Math.max(1,Math.round(box.w*pk)); filt.ph=Math.max(1,Math.round(box.h*pk));
  const pc=mk(filt.pw,filt.ph), px=ctx2(pc,{willReadFrequently:true}); px.imageSmoothingQuality='high'; px.drawImage(L.canvas,box.x,box.y,box.w,box.h,0,0,filt.pw,filt.ph);
  filt.src=px.getImageData(0,0,filt.pw,filt.ph);
  if (useSel){ const m=mk(filt.pw,filt.ph), mx=ctx2(m,{willReadFrequently:true}); mx.drawImage(sel.mask,box.x,box.y,box.w,box.h,0,0,filt.pw,filt.ph); const md=mx.getImageData(0,0,filt.pw,filt.ph).data; filt.pw8=new Float32Array(filt.pw*filt.ph); for (let i=0;i<filt.pw8.length;i++) filt.pw8[i]=md[i*4+3]/255; }
  filtBuild(); $('#filtbar').hidden=false; filtPreview(); updateSelBar();
}
function filtBuild(){
  const f=filt, t=f.t, box=$('#filtbar'); box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='<b></b> <span></span>'; head.firstChild.textContent = f.kind==='blur' ? 'Размытие по Гауссу' : f.kind==='lens' ? 'Размытие объектива' : f.kind==='noise' ? 'Добавить шум' : f.kind==='soft' ? 'Софт-фокус' : 'Резкость';
  head.lastChild.textContent = (f.useSel ? 'выделенное на слое «' : 'слой «')+f.layer.name+'»'; box.append(head);
  const row=(label,key,fmt)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label;
    const v=r.lastChild, show=()=>v.textContent=fmt(t[key]); show();
    hslider(r.children[1],{min:0,max:1,get:()=>t[key],set:x=>{ t[key]=x; show(); if(!filtRaf) filtRaf=requestAnimationFrame(filtPreview); if (key==='vig') requestOverlay(); }}); box.append(r); };
  const pxf=()=>filtSigma(f.kind,t).toFixed(1)+' px', pc=x=>Math.round(x*100)+'%';
  if (f.kind==='lens'){ row('Радиус','r',()=>Math.round(lensPx(t.r))+' px'); row('Блики','bright',pc); row('Порог бликов','thr',x=>Math.round(x*100)+'%'); row('Кошачий глаз','cat',pc); row('Зерно','grain',pc);
    const sg=document.createElement('div'); sg.className='er'; sg.innerHTML='<label>Диафрагма</label><div class="seg"></div><span></span>';
    for (const [k,l] of [[0,'Круг'],[6,'6 лепестков'],[8,'8']]){ const b=document.createElement('button'); b.textContent=l; b.className=t.blades===k?'on':''; b.onclick=()=>{ t.blades=k; filtBuild(); filtPreview(); }; sg.children[1].append(b); }
    box.append(sg); }
  else if (f.kind==='blur') row('Радиус','r',pxf);
  else if (f.kind==='noise'){ const soon=()=>{ if(!filtRaf) filtRaf=requestAnimationFrame(filtPreview); };
    const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Эффект</label><div></div><span class="v num"><input type="number" min="0" max="400" step="0.1"> %</span>';
    const inp=r.querySelector('input'); inp.value=noisePct(t.amt);
    const draw=hslider(r.children[1],{min:0,max:1,get:()=>t.amt,set:x=>{ t.amt=x; inp.value=noisePct(x); soon(); }});
    inp.addEventListener('input',()=>{ const v=parseFloat(String(inp.value).replace(',','.')); if (!isFinite(v)) return; t.amt=noiseT(v); draw(); soon(); });
    inp.addEventListener('keydown',e=>{ if (e.key==='Enter'){ e.preventDefault(); inp.blur(); filtApply(); } else if (e.key==='Escape'){ e.preventDefault(); inp.blur(); filtClose(); } });
    box.append(r);
    const seg=(label,items,get,set)=>{ const g=document.createElement('div'); g.className='er'; g.innerHTML='<label></label><div class="seg"></div><span></span>'; g.firstChild.textContent=label;
      for (const [k,l] of items){ const b=document.createElement('button'); b.textContent=l; b.className=get()===k?'on':''; b.onclick=()=>{ set(k); g.children[1].querySelectorAll('button').forEach((x,i)=>x.className=items[i][0]===get()?'on':''); filtPreview(); }; g.children[1].append(b); }
      box.append(g); };
    seg('Куда',[[false,'На этот слой'],[true,'Отдельным слоем']],()=>t.sep,k=>{ if (k===t.sep) return; t.sep=k; k ? noiseSepOn(f) : noiseSepOff(f); });
    seg('Распределение',[['u','Равномерное'],['g','По Гауссу']],()=>t.dist,k=>t.dist=k);
    seg('Цвет',[[true,'Монохромный'],[false,'Цветной']],()=>t.mono,k=>t.mono=k);
    row('Размер зерна','size',x=>{ const v=noiseSize(x); return v<=1 ? '1 px' : v.toFixed(1)+' px'; });
    const nx=document.createElement('div'); nx.className='er'; nx.innerHTML='<label>Узор</label><div class="seg"><button>Другой узор</button></div><span></span>';
    nx.querySelector('button').onclick=()=>{ t.seed=(Math.random()*4294967295)>>>0; filtPreview(); }; box.append(nx); }
  else if (f.kind==='soft'){ const sg=x=>{ const v=Math.round((x-0.5)*200); return (v>0?'+':'')+v; };
    row('Мягкость','amt',pc); row('Радиус','r',()=>Math.round(filtSigma('soft',t))+' px'); row('Сияние','glow',pc);
    row('Температура','temp',sg); row('Оттенок','tint',sg); row('Насыщенность','sat',sg); row('Виньетка','vig',pc);
    const vh=document.createElement('div'); vh.className='aih'; vh.style.cssText='font-size:11px;color:var(--muted);padding:2px 2px 6px';
    vh.textContent='Овал на холсте — нетронутая зона: тяни внутри — двигать, за квадратики — ширина и высота, за край — размер'; box.append(vh);
    const rs=document.createElement('div'); rs.className='er'; rs.innerHTML='<label></label><div class="seg"><button>Сбросить</button><button>Только цвет</button></div><span></span>';
    const [b0,b1]=rs.querySelectorAll('button'); b1.title='убрать мягкость и сияние — останутся температура, оттенок, насыщенность и виньетка';
    b0.onclick=()=>{ Object.assign(t, JSON.parse(JSON.stringify(FILT_DEF.soft))); filtBuild(); filtPreview(); requestOverlay(); };
    b1.onclick=()=>{ t.amt=0; t.glow=0; filtBuild(); filtPreview(); }; box.append(rs);
    const pr=document.createElement('div'); pr.className='er sfpre'; pr.innerHTML='<label>Пресеты</label><div class="seg"></div><span></span>'; const ps=softPresetsGet();
    ps.forEach((P,i)=>{ const b=document.createElement('button'); b.dataset.i=i;
      if (P){ b.textContent=P.name; b.title='«'+P.name+'» — нажми, чтобы применить; '+(IS_DESK?'правый клик':'удержание')+' — перезаписать, переименовать, удалить'; if (f.preset===i) b.className='on'; }
      else { b.textContent='＋'; b.className='empty'; b.title='Пустая ячейка '+(i+1)+' — сохранить сюда текущие настройки'; }
      let hold=null, held=false;
      b.addEventListener('pointerdown', e=>{ if (e.pointerType==='mouse' || IS_DESK) return; held=false; /* №233 on PC a pen pressed a little longer must not open the menu — there it is the right click */ clearTimeout(hold); hold=setTimeout(()=>{ held=true; softPresetMenu(i); }, 500); });
      for (const ev of ['pointerup','pointercancel','pointerleave']) b.addEventListener(ev, ()=>clearTimeout(hold));
      b.addEventListener('contextmenu', e=>{ e.preventDefault(); if (e.pointerType && e.pointerType!=='mouse') return; softPresetMenu(i); });
      b.onclick=()=>{ if (held){ held=false; return; } P ? softPresetLoad(i) : softPresetSave(i, true); };
      pr.children[1].append(b); });
    const ph=document.createElement('div'); ph.className='aih'; ph.style.cssText='font-size:11px;color:var(--muted);padding:0 2px 6px';
    ph.textContent='＋ — сохранить текущие настройки; имя — применить; '+(IS_DESK?'правый клик':'удержание')+' — перезаписать, переименовать, удалить';
    box.insertBefore(ph, box.children[1]); box.insertBefore(pr, ph); } // presets right under the title
  else { row('Сила','amt',x=>Math.round(x*250)+'%'); row('Радиус','r',pxf); row('Порог','thr',x=>Math.round(x*40)); }
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  const c=document.createElement('button'); c.textContent='Отмена'; c.onclick=()=>filtClose();
  const ok=document.createElement('button'); ok.className='pri'; ok.textContent='Применить'; ok.onclick=filtApply;
  foot.append(sp,c,ok); box.append(foot); updateCursor(); renderOverlay();
}
/* ============ №151 mask blur: Gaussian on the layer mask — live on the mask itself, one undo ============
   «Размытие маски…» (mask menu, right click on the mask, layer menus, «Размытие / резкость» while the mask is picked).
   Slider in px (like Photoshop's Gaussian Blur radius) or typed exactly; with a selection — only inside it, with its soft edge. */
let mblur=null, mblurRaf=0; const MBLUR_MAX=250;
const mblurPx = t => Math.round(t*t*MBLUR_MAX*10)/10, mblurT = px => Math.sqrt(clamp(px,0,MBLUR_MAX)/MBLUR_MAX);
function maskBlurOpen(){
  if (!doc) return; if (!settle()) return;
  if (!mblur && !settle()) return; // №189
  if (mblur || edge || stroke || harm || filt || pup || crop || gen || aip){ if (!mblur) toast('Сначала закрой открытую панель',2000); return; }
  if (dep) depthClose(); if (adjEdit) adjClose();
  const L=AL(); if (!L || !L.mask){ toast('У слоя нет маски'); return; }
  if (!L.mask.enabled){ toast('Маска выключена — включи её (Shift + клик по маске)',2400); return; }
  const W=doc.w, H=doc.h, F=!!L.mask.canvas._f16, orig=ctx2(L.mask.canvas,{willReadFrequently:true}).getImageData(0,0,W,H,pxf(L.mask.canvas)), a0=new Float32Array(W*H), K=F?255:1; // №255 16-bit mask: float, no dither
  for (let i=0;i<a0.length;i++) a0[i]=orig.data[i*4+3]*K;
  let w=null, sb=null; if (sel){ const md=ctx2(sel.mask,{willReadFrequently:true}).getImageData(0,0,W,H).data; w=new Float32Array(W*H); for (let i=0;i<w.length;i++) w[i]=md[i*4+3]/255; sb=selBBox(); }
  // №159 a flat mask stays flat under the blur: only around its edges (and inside the selection's box) is there anything to compute
  let x0=W, y0=H, x1=-1, y1=-1;
  for (let y=0;y<H;y++){ const o=y*W, dn=y+1<H; for (let x=0;x<W;x++){ const v=a0[o+x]; if ((x+1<W && a0[o+x+1]!==v) || (dn && a0[o+W+x]!==v)){ if (x<x0) x0=x; if (x+1>x1) x1=x+1; if (y<y0) y0=y; if (y+1>y1) y1=y+1; } } }
  const edgeR = x1<0 ? null : {x:x0, y:y0, w:Math.min(W,x1+1)-x0, h:Math.min(H,y1+1)-y0};
  let last=0; try{ last=+localStorage.getItem('proyavka.mblur')||0; }catch(_){}
  mblur={L, orig, a0, w, sb, edgeR, last:null, dirty:null, px:last>0?last:8, shown:0};
  doc.editMask=true; layersChanged(); mblurBuild(); $('#mblurbar').hidden=false; updateSelBar(); mblurPreview();
}
function mblurBuild(){
  const m=mblur, box=$('#mblurbar'); box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='<b>Размытие маски</b> <span></span>'; head.lastChild.textContent=(m.w?'в выделении · ':'')+'«'+m.L.name+'»'; box.append(head);
  const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Радиус</label><div></div><span class="v"><input type="number" min="0" max="'+MBLUR_MAX+'" step="0.5"> px</span>';
  const inp=r.querySelector('input'); inp.value=m.px;
  const draw=hslider(r.children[1],{min:0,max:1,get:()=>mblurT(m.px),set:x=>{ m.px=mblurPx(x); inp.value=m.px; mblurSoon(); }});
  inp.addEventListener('input',()=>{ const v=parseFloat(String(inp.value).replace(',','.')); if (!isFinite(v)) return; m.px=clamp(v,0,MBLUR_MAX); draw(); mblurSoon(); });
  inp.addEventListener('keydown',e=>{ if (e.key==='Enter'){ e.preventDefault(); inp.blur(); maskBlurApply(); } else if (e.key==='Escape'){ e.preventDefault(); inp.blur(); maskBlurClose(true); } });
  box.append(r);
  const q=document.createElement('div'); q.className='er'; q.innerHTML='<label>Быстро</label><div class="seg"></div><span></span>';
  for (const v of [1,3,8,20,50]){ const b=document.createElement('button'); b.textContent=v; b.title=v+' px'; b.onclick=()=>{ m.px=v; inp.value=v; draw(); mblurSoon(); }; q.children[1].append(b); }
  box.append(q);
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  const c=document.createElement('button'); c.textContent='Отмена'; c.onclick=()=>maskBlurClose(true);
  const ok=document.createElement('button'); ok.className='pri'; ok.textContent='Применить'; ok.onclick=maskBlurApply;
  foot.append(sp,c,ok); box.append(foot);
}
const mblurSoon=()=>{ if (!mblurRaf) mblurRaf=requestAnimationFrame(mblurPreview); };
const gaussReach = s => s<0.3 ? 0 : boxesForGauss(s).reduce((a,r)=>a+Math.round(r),0)+2; // how far the three box passes carry a pixel
function rectAnd(a,b){ const x=Math.max(a.x,b.x), y=Math.max(a.y,b.y); return {x, y, w:Math.max(0,Math.min(a.x+a.w,b.x+b.w)-x), h:Math.max(0,Math.min(a.y+a.h,b.y+b.h)-y)}; }
function mblurWrite(px){ // the mask itself shows the result: original alpha → blurred, weighted by the selection
  // №159: computed and written only around the mask's edges (was the whole frame every frame — 0.6 s at 3000×4000)
  const m=mblur, W=doc.w, H=doc.h, od=m.orig.data; let R=null;
  if (px>=0.3 && m.edgeR){ const k=gaussReach(px), e=m.edgeR; R=clipRect(e.x-k, e.y-k, e.w+2*k, e.h+2*k); if (m.sb) R=rectAnd(R, m.sb); if (!R.w || !R.h) R=null; }
  const A = R && m.last ? rectUnion(R, m.last) : (R || m.last); // the last frame's area goes back to the original where it is no longer blurred
  m.shown=px; if (!A) return;
  const F=!!m.L.mask.canvas._f16, id=F ? new ImageData(new Float16Array(A.w*A.h*4), A.w, A.h, {pixelFormat:'rgba-float16'}) : new ImageData(A.w, A.h), d=id.data;
  for (let y=0;y<A.h;y++){ const s0=((A.y+y)*W+A.x)*4; d.set(od.subarray(s0, s0+A.w*4), y*A.w*4); }
  if (R){ const k=gaussReach(px), C=clipRect(R.x-k, R.y-k, R.w+2*k, R.h+2*k), f=new Float32Array(C.w*C.h), a0=m.a0, w=m.w;
    for (let y=0;y<C.h;y++) f.set(a0.subarray((C.y+y)*W+C.x, (C.y+y)*W+C.x+C.w), y*C.w);
    gauss(f, C.w, C.h, px);
    for (let y=0;y<R.h;y++){ const gy=R.y+y, fo=(gy-C.y)*C.w-C.x, dofs=(gy-A.y)*A.w-A.x;
      for (let x=R.x;x<R.x+R.w;x++){ const i=gy*W+x, kk=w?w[i]:1; if (kk<0.004) continue; const v=a0[i]+(f[fo+x]-a0[i])*kk; d[(dofs+x)*4+3]=F ? clamp(v/255,0,1) : Math.floor(dSnap(v)+dith32(x,gy,7)); } } } // №246 dither (8 bit)
  ctx2(m.L.mask.canvas).putImageData(id, A.x, A.y); m.last=R; m.dirty = m.dirty ? rectUnion(m.dirty, A) : A; m.L.dirty=true; requestRender(); }
function mblurPreview(){ mblurRaf=0; if (!mblur || mblur.shown===mblur.px) return; mblurWrite(mblur.px); }
function maskBlurClose(cancel){ const m=mblur; if (!m) return; cancelAnimationFrame(mblurRaf); mblurRaf=0;
  if (cancel && m.dirty){ const r=m.dirty; ctx2(m.L.mask.canvas).putImageData(m.orig,0,0,r.x,r.y,r.w,r.h); m.L.dirty=true; }
  mblur=null; $('#mblurbar').hidden=true; thumbSoon(m.L); updateSelBar(); requestRender(); }
function maskBlurApply(){ const m=mblur; if (!m) return;
  if (m.px<0.3){ maskBlurClose(true); return; }
  if (m.shown!==m.px) mblurWrite(m.px);
  try{ localStorage.setItem('proyavka.mblur', String(m.px)); }catch(_){}
  const r=m.dirty; if (r){ const b=m.orig.data instanceof Float16Array ? new ImageData(new Float16Array(r.w*r.h*4), r.w, r.h, {pixelFormat:'rgba-float16'}) : new ImageData(r.w,r.h); for (let y=0;y<r.h;y++){ const s0=((r.y+y)*doc.w+r.x)*4; b.data.set(m.orig.data.subarray(s0, s0+r.w*4), y*r.w*4); }
    pushHist(pxEntry(m.L.mask.canvas,r.x,r.y,r.w,r.h,b)); markDirty(); } // №159 undo keeps only the changed box, not the whole frame
  const px=m.px, inSel=!!m.w;
  maskBlurClose(false);
  toast('Маска размыта на '+px+' px'+(inSel?' в выделении':'')+' · Ctrl+Z вернёт',1600); }
function lensParams(t, scale){ return {r:lensPx(t.r)*scale, bright:t.bright, thr:0.45+t.thr*0.5, blades:t.blades, rot:0.3, grain:t.grain, cat:t.cat}; }
function blendByMask(base, over, mask){ // base canvas := lerp(base, over, mask alpha) — all the same size
  const w=base.width, h=base.height, t=mk(w,h), tx=ctx2(t); tx.drawImage(over,0,0); tx.globalCompositeOperation='destination-in'; tx.drawImage(mask,0,0,w,h);
  const bx=ctx2(base); bx.save(); bx.globalCompositeOperation='destination-out'; bx.drawImage(mask,0,0,w,h); bx.globalCompositeOperation='lighter'; bx.drawImage(t,0,0); bx.restore(); }
function filtPreview(){ filtRaf=0; const f=filt; if(!f) return;
  if (f.kind==='noise'){ const c=noiseGL(f); if (!c){ toast('Шуму нужна WebGL2'); filtClose(); return; }
    if (f.temp){ const T=f.temp, b=f.box; T.ctx.clearRect(b.x,b.y,b.w,b.h); T.ctx.drawImage(c,b.x,b.y); T.dirty=true; f.prev=null; } else f.prev=c;
    requestRender(); return; }
  if (f.kind==='lens'){ if (!f.srcC){ f.srcC=mk(f.pw,f.ph); ctx2(f.srcC).putImageData(f.src,0,0); if (f.useSel){ f.maskC=mk(f.pw,f.ph); ctx2(f.maskC).drawImage(sel.mask,f.box.x,f.box.y,f.box.w,f.box.h,0,0,f.pw,f.ph); } }
    const out=lensBlurGL(f.srcC, null, lensParams(f.t, f.pk)); if (!out){ toast('Размытие объектива требует WebGL2'); filtClose(); return; }
    if (!f.prev || f.prev.width!==f.pw || f.prev.height!==f.ph) f.prev=mk(f.pw,f.ph);
    const px=ctx2(f.prev); px.clearRect(0,0,f.pw,f.ph);
    if (f.maskC){ px.drawImage(f.srcC,0,0); blendByMask(f.prev,out,f.maskC); } else px.drawImage(out,0,0);
    requestRender(); return; }
  const d=new Uint8ClampedArray(f.src.data); filtProcess(d,f.pw,f.ph,f.kind,f.t,filtSigma(f.kind,f.t)*f.pk,f.pw8||null,{ox:f.box.x, oy:f.box.y, s:f.box.w/f.pw}, true);
  if (!f.prev || f.prev.width!==f.pw || f.prev.height!==f.ph) f.prev=mk(f.pw,f.ph);
  ctx2(f.prev).putImageData(new ImageData(d,f.pw,f.ph),0,0); requestRender(); }
function filtClose(force){ if (filt && filt.applying && !force) return; fglFree(); if (filt && filt.kind==='noise'){ if (filt.temp) noiseSepOff(filt, true); noiseFree(); } filt=null; $('#filtbar').hidden=true; updateSelBar(); requestRender(); updateCursor(); }
function filtBusyNow(){ // №159: while a filter is being written into the layer (it goes in strips), undo / delete / cut wait — otherwise the undone step came back baked in
  if (typeof filt!=='undefined' && filt && filt.applying){ toast('Подожди секунду — фильтр ещё применяется',1400); return true; } return false; }
// №218 how long the last filters took (and on what) — «Файл → Проверка памяти» shows it
function filtSpeedNote(kind, w, h, ms, gpu){ try{ const a=JSON.parse(localStorage.getItem('proyavka.fspeed')||'[]');
  a.push((kind==='blur'?'Гаусс':kind==='sharp'?'Резкость':kind==='soft'?'Софт-фокус':kind)+' '+w+'×'+h+' — '+(ms/1000).toFixed(2)+' с, '+(gpu?'видеокарта':'процессор'));
  while (a.length>6) a.shift(); localStorage.setItem('proyavka.fspeed', JSON.stringify(a)); }catch(_){} }
// №218 rows per strip: 256 on the processor; on the video card as many as fit ~128 MB per float texture (iPad ~48 MB) — 1–4 strips for a 4K frame
function filtBand(W, mg, h){ const G=FILT_GPU && fglGet(); if (!G || (G.soft && FILT_GPU!=='force')) return 256;
  const px=(IS_DESK?128e6:48e6)/16; return Math.max(256, Math.min(h, Math.floor(px/W)-2*mg, G.max-2*mg)); }
async function filtApply(){
  const f=filt; if(!f || f.applying) return; f.applying=true; const D=doc; $('#filtbar').querySelectorAll('button,input').forEach(b=>b.disabled=true);
  busyChip(true, f.kind==='sharp'?'Добавляю резкость…':f.kind==='noise'?'Добавляю шум…':f.kind==='soft'?'Софт-фокус…':'Размываю слой…'); await nextFrame();
  if (doc!==D || filt!==f){ busyChip(false); return; } // №159 the document changed meanwhile — nothing is written
  if (f.kind==='noise'){
    try{ const L=f.layer, r=f.box, c=noiseGL(f); if (!c) throw new Error('webgl');
      if (f.temp){ // №178 a 50 % grey layer in Overlay, clipped to the layer — like the usual Photoshop grain layer; one undo removes it
        const T=f.temp; T.ctx.clearRect(r.x,r.y,r.w,r.h); T.ctx.drawImage(c,r.x,r.y); noiseSepOff(f, true); f.temp=null;
        insertLayer(T, doc.layers.indexOf(L)+1); T.clip=true; T.dirty=true; thumbSoon(T); layersChanged(); markDirty();
        toast('Шум — отдельным слоем «'+T.name+'» в Перекрытии · ослабь непрозрачностью',2200); }
      else { const before=grabH(L.canvas,r); L.ctx.clearRect(r.x,r.y,r.w,r.h); L.ctx.drawImage(c,r.x,r.y);
        pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); markDirty(); }
      try{ localStorage.setItem('proyavka.noise', JSON.stringify({amt:f.t.amt, dist:f.t.dist, mono:f.t.mono, size:f.t.size, sep:f.t.sep})); }catch(_){}
    }catch(e){ console.error(e); toast('Не получилось: '+(e.message==='webgl'?'нужна WebGL2':'не хватило памяти — попробуй с выделением')); }
    busyChip(false); filtClose(true); return; }
  if (f.kind==='lens'){
    try{ const L=f.layer, r=f.box, before=grabH(L.canvas,r), m=Math.ceil(lensPx(f.t.r))+2, rr=clipRect(r.x-m,r.y-m,r.w+2*m,r.h+2*m);
      const src=mk(rr.w,rr.h); ctx2(src).drawImage(L.canvas,-rr.x,-rr.y);
      const out=lensBlurGL(src, null, Object.assign(lensParams(f.t,1),{fw:doc.w,fh:doc.h})); if(!out) throw new Error('webgl');
      const res=mk(r.w,r.h), rx=ctx2(res);
      if (f.useSel){ rx.drawImage(L.canvas,-r.x,-r.y); const o2=mk(r.w,r.h); ctx2(o2).drawImage(out,rr.x-r.x,rr.y-r.y); const mc=mk(r.w,r.h); ctx2(mc).drawImage(sel.mask,-r.x,-r.y); blendByMask(res,o2,mc); }
      else rx.drawImage(out,rr.x-r.x,rr.y-r.y);
      L.ctx.clearRect(r.x,r.y,r.w,r.h); L.ctx.drawImage(res,r.x,r.y);
      pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); markDirty();
    }catch(e){ console.error(e); toast('Не получилось: '+(e.message==='webgl'?'нужен WebGL2':'не хватило памяти')); }
    busyChip(false); filtClose(true); return; }
  try{
    const t0=performance.now(); FGL.used=false;
    const L=f.layer, r=f.box, sig=filtSigma(f.kind,f.t), mg=Math.ceil(sig*3)+2, BAND=filtBand(r.w+2*mg, mg, r.h), before=grabH(L.canvas,r), lx=ctx2(L.canvas,{willReadFrequently:true});
    const work=mk(r.w,r.h), wx=ctx2(work); wx.drawImage(L.canvas,-r.x,-r.y);
    for (let y0=0; y0<r.h; y0+=BAND){ const y1=Math.min(r.h,y0+BAND), a=Math.max(0,r.y+y0-mg), b=Math.min(doc.h,r.y+y1+mg), x0=Math.max(0,r.x-mg), x1=Math.min(doc.w,r.x+r.w+mg), W=x1-x0, H=b-a;
      const F16=!!L.canvas._f16, id=F16 ? f16To255(lx.getImageData(x0,a,W,H,{pixelFormat:'rgba-float16'})) : lx.getImageData(x0,a,W,H); let w=null;
      if (f.useSel){ const md=ctx2(sel.mask,{willReadFrequently:true}).getImageData(x0,a,W,H).data; w=new Float32Array(W*H); for (let i=0;i<w.length;i++) w[i]=md[i*4+3]/255; }
      filtProcess(id.data,W,H,f.kind,f.t,sig,w,{ox:x0, oy:a, s:1});
      wx.putImageData(F16 ? f255To16(id) : id, x0-r.x, a-r.y, r.x-x0, r.y+y0-a, r.w, y1-y0);
      busyChip(true,(f.kind==='blur'?'Размываю слой… ':f.kind==='soft'?'Софт-фокус… ':'Добавляю резкость… ')+Math.round(y1/r.h*100)+'%'); await nextFrame();
      if (doc!==D || filt!==f) throw new Error('gone'); }
    L.ctx.clearRect(r.x,r.y,r.w,r.h); L.ctx.drawImage(work,r.x,r.y);
    pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); markDirty();
    filtSpeedNote(f.kind, r.w, r.h, performance.now()-t0, FGL.used);
    if (f.kind==='soft') try{ const o={ve:f.t.ve}; for (const k of SOFT_KEYS) o[k]=f.t[k]; localStorage.setItem('proyavka.soft', JSON.stringify(o)); }catch(_){}
  }catch(e){ if (e.message==='gone'){ busyChip(false); return; } console.error(e); toast('Не хватило памяти — попробуй с выделением'); }
  busyChip(false); filtClose(true);
}
/* ============ liquify («Пластика»): push, bloat, pinch, twirl and reconstruct with the Pencil ============
   A session keeps the layer as it was when liquify started plus a displacement field (a coarse grid of offsets);
   every stroke edits the field and the layer is redrawn from the untouched original on the GPU, so many strokes
   never smear the picture more than one. Each stroke is one undo step (it keeps only the changed piece of the field).
   The selection works as a freeze mask: outside it nothing moves. */
let liq=null, liqStroke=null, liqRaf=0;
const LQ={};
function lqGet(){
  if (LQ.failed) return null; if (LQ.gl && !LQ.gl.isContextLost()) return LQ;
  try{
    const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:true, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
    if (!gl) throw new Error('no webgl2');
    const lin=!!gl.getExtension('OES_texture_float_linear');
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr=gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.0,1.0); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
uniform sampler2D src; uniform sampler2D fld; uniform vec2 size; out vec4 o;
void main(){
  vec2 pos=vec2(gl_FragCoord.x, size.y-gl_FragCoord.y);          // document pixels, y down
  vec2 d=texture(fld, pos/size).rg;                                // where this pixel takes its colour from
  o=texture(src, (pos+d)/size);                                    // premultiplied, trilinear (squeezed areas use the mips)
}`));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const tex=(unit,minF,magF)=>{ const t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,minF); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,magF);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); return t; };
    const tSrc=tex(0,gl.LINEAR_MIPMAP_LINEAR,gl.LINEAR), tFld=tex(1,gl.LINEAR,gl.LINEAR);
    const U={src:gl.getUniformLocation(pr,'src'), fld:gl.getUniformLocation(pr,'fld'), size:gl.getUniformLocation(pr,'size')};
    gl.uniform1i(U.src,0); gl.uniform1i(U.fld,1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: пластика)'); LQ.gl=null; LQ.sess=null; });
    Object.assign(LQ,{gl, canvas:c, tSrc, tFld, U, ffmt: lin ? gl.RG32F : gl.RG16F, sess:null}); return LQ;
  }catch(e){ console.warn('liquify: no WebGL2', e); LQ.failed=true; return null; }
}
function lqBind(s){ // make the GPU hold this session's original layer and its whole field
  const G=lqGet(); if (!G) return null; const gl=G.gl;
  if (G.sess===s) return G;
  if (G.canvas.width!==doc.w || G.canvas.height!==doc.h){ G.canvas.width=doc.w; G.canvas.height=doc.h; }
  gl.viewport(0,0,doc.w,doc.h); gl.uniform2f(G.U.size,doc.w,doc.h);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tSrc);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,s.src); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,G.tFld);
  gl.texImage2D(gl.TEXTURE_2D,0,G.ffmt,s.fw,s.fh,0,gl.RG,gl.FLOAT,s.f);
  G.sess=s; return G;
}
// redraw the field cells [x0,x1)×[y0,y1) of session s into its layer
function lqRender(s, x0,y0,x1,y1){
  const G=lqBind(s); if (!G) return false; const gl=G.gl;
  x0=Math.max(0,x0-1); y0=Math.max(0,y0-1); x1=Math.min(s.fw,x1+1); y1=Math.min(s.fh,y1+1); if (x1<=x0||y1<=y0) return true;
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,G.tFld);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH,s.fw); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS,x0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS,y0);
  gl.texSubImage2D(gl.TEXTURE_2D,0,x0,y0,x1-x0,y1-y0,gl.RG,gl.FLOAT,s.f);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH,0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS,0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS,0);
  // document pixels touched: the cells plus half a cell of interpolation around
  const px=Math.max(0,Math.floor((x0-0.5)*s.cx)), py=Math.max(0,Math.floor((y0-0.5)*s.cy)), qx=Math.min(doc.w,Math.ceil((x1+0.5)*s.cx)), qy=Math.min(doc.h,Math.ceil((y1+0.5)*s.cy));
  const w=qx-px, h=qy-py; if (w<=0||h<=0) return true;
  gl.enable(gl.SCISSOR_TEST); gl.scissor(px, doc.h-qy, w, h); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3); gl.disable(gl.SCISSOR_TEST);
  const c=s.layer.ctx; c.save(); c.globalAlpha=1; c.globalCompositeOperation='copy'; c.beginPath(); c.rect(px,py,w,h); c.clip(); c.drawImage(G.canvas,px,py,w,h,px,py,w,h); c.restore();
  addLiveDirty(px,py,px+w,py+h);
  s.layer.dirty=true; return true;
}
function lqSession(L){
  if (liq && liq.layer===L && liq.cv===contentVer && liq.w===doc.w && liq.h===doc.h) return liq;
  const g=Math.max(1, Math.max(doc.w,doc.h)/1280), fw=Math.max(2,Math.round(doc.w/g)), fh=Math.max(2,Math.round(doc.h/g));
  const src=mk(doc.w,doc.h); ctx2(src).drawImage(L.canvas,0,0);
  liq={layer:L, src, w:doc.w, h:doc.h, fw, fh, cx:doc.w/fw, cy:doc.h/fh, f:new Float32Array(fw*fh*2), cv:contentVer};
  return liq;
}
const LIQ_MODES=[['push','Сдвиг'],['bloat','Вздутие'],['pinch','Сжатие'],['twirl','Скручивание'],['smooth','Сгладить'],['rec','Восстановление'],['freeze','Заморозить'],['thaw','Разморозить']]; // №197: + Сгладить, Заморозить, Разморозить
/* №197 freeze mask («Заморозить» / «Разморозить»), like Photoshop: a red brush mask at the field's resolution, kept per layer
   (WeakMap — it survives leaving the tool and other edits while the layer and the canvas size stay the same). Frozen = nothing moves there. */
const liqFrzMap=new WeakMap(); let liqFrzCv=null, liqFrzKey=null;
function liqFrz(s, create){
  let z=liqFrzMap.get(s.layer); if (z && (z.fw!==s.fw || z.fh!==s.fh)) { liqFrzMap.delete(s.layer); z=null; }
  if (!z && create){ z={fw:s.fw, fh:s.fh, a:new Uint8Array(s.fw*s.fh), ver:0}; liqFrzMap.set(s.layer,z); }
  return z||null;
}
const liqFrzAny = z => !!z && z.a.some(v=>v>0);
/* №198 «Защитить фон»: the person is found by the same network as «Удалить фон» (BiRefNet on the PC, ISNet here).
   «Заморозить фон» — everything around the person gets the freeze mask (instant, nothing else changes).
   «Отделить человека» — the person goes onto its own layer (real transparency, so liquify moves the soft edge too) and the
   layer below gets the person's place (a little wider) repainted by the removal network — narrowing a waist then reveals clean
   background instead of stretched pixels. */
function liqCanStart(L){
  if (filt||harm){ toast('Сначала примени или отмени фильтр'); return false; }
  if (!pixelOnly()) return false;
  if (!L || isGroup(L) || L.kind==='adj'){ toast('Выбери слой с картинкой',2000); return false; }
  if (doc.editMask){ toast('Пластика двигает картинку, а не маску — тапни миниатюру слоя'); return false; }
  if (!shown(L)){ toast('Слой скрыт, включи видимость'); return false; }
  return true;
}
async function liqPersonAlpha(L){ // the person on layer L → canvas doc.w×doc.h, alpha = person
  const b=aeMaskBounds(aeM(L.canvas,{x:0,y:0,w:doc.w,h:doc.h})); if (!b){ toast('Слой пустой'); return null; }
  const src=mk(b.w,b.h); ctx2(src).drawImage(L.canvas, b.x,b.y,b.w,b.h, 0,0,b.w,b.h);
  const r=await matteOf(src,'matting');
  const m=mk(r.W,r.H), mx=ctx2(m), id=mx.createImageData(r.W,r.H); for (let i=0,j=0;i<r.a8.length;i++,j+=4){ id.data[j]=id.data[j+1]=id.data[j+2]=255; id.data[j+3]=r.a8[i]; } mx.putImageData(id,0,0);
  const full=mk(doc.w,doc.h), fx=ctx2(full); fx.imageSmoothingQuality='high'; fx.drawImage(m, b.x,b.y,b.w,b.h); full._by=r.by; return full;
}
let liqBgBusy=false;
async function liqFreezeBg(){
  if (!doc || liqBgBusy || liqStroke) return; const L=AL(); if (!liqCanStart(L)) return; if (!lqGet()){ toast('Пластике нужен WebGL2'); return; }
  liqBgBusy=true; let full;
  try{ busy(true,'Ищу человека…'); await nextFrame(); full=await liqPersonAlpha(L); }
  catch(e){ console.error(e); toast('Человек не нашёлся: '+(e.message||'ошибка'),4000); }
  finally{ busy(false); liqBgBusy=false; }
  if (!full || AL()!==L) return;
  const s=lqSession(L), z=liqFrz(s,true), c=mk(s.fw,s.fh), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(full,0,0,s.fw,s.fh);
  const d=x.getImageData(0,0,s.fw,s.fh).data, before=z.a.slice(); let n=0;
  for (let i=0;i<z.a.length;i++){ const v=255-d[i*4+3]; if (v>z.a[i]){ z.a[i]=v; } if (d[i*4+3]>127) n++; }
  if (n<z.a.length*0.002){ z.a.set(before); toast('Не нашла человека в кадре',2400); return; }
  z.ver++; const after=z.a.slice(), set=a=>{ z.a.set(a); z.ver++; renderOverlay(); };
  pushHist({ undo(){ set(before); }, redo(){ set(after); }, bytes:before.byteLength*2, sel:true });
  renderOpts(); renderOverlay(); toast('Фон заморожен ('+full._by+'). Подправить — кистью «Заморозить» / «Разморозить»',3200);
}
// square dilation of a 0/1 mask by rad pixels (two separable passes)
function dilate01(m, W, H, rad){
  const t=new Uint8Array(W*H), o=new Uint8Array(W*H);
  for (let y=0;y<H;y++){ const r=y*W; let last=-1e9; for (let x=0;x<W;x++){ if (m[r+x]) last=x; if (x-last<=rad) t[r+x]=1; } last=1e9; for (let x=W-1;x>=0;x--){ if (m[r+x]) last=x; if (last-x<=rad) t[r+x]=1; } }
  for (let x=0;x<W;x++){ let last=-1e9; for (let y=0;y<H;y++){ if (t[y*W+x]) last=y; if (y-last<=rad) o[y*W+x]=1; } last=1e9; for (let y=H-1;y>=0;y--){ if (t[y*W+x]) last=y; if (last-y<=rad) o[y*W+x]=1; } }
  return o;
}
async function liqSplitPerson(){
  if (!doc || liqBgBusy || liqStroke) return; const L=AL(); if (!liqCanStart(L)) return;
  liqBgBusy=true;
  try{
    busy(true,'Ищу человека…'); await nextFrame();
    const full=await liqPersonAlpha(L); if (!full || AL()!==L) return;
    const fa=ctx2(full,{willReadFrequently:true}).getImageData(0,0,doc.w,doc.h).data;
    let x0=doc.w,y0=doc.h,x1=-1,y1=-1; const N=doc.w*doc.h, m=new Uint8Array(N);
    for (let i=0;i<N;i++) if (fa[i*4+3]>12){ m[i]=1; const x=i%doc.w, y=(i/doc.w)|0; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
    if (x1<0 || (x1-x0)*(y1-y0)<N*0.002){ toast('Не нашла человека в кадре',2400); return; }
    // the hole: the person a little wider (so its soft edge and the shadow line go too), in a box with room around it
    const rad=Math.max(6, Math.round(Math.max(doc.w,doc.h)*0.008)), pad=rad*4;
    const r=clipRect(x0-pad, y0-pad, x1-x0+1+pad*2, y1-y0+1+pad*2);
    const sub=new Uint8Array(r.w*r.h); for (let y=0;y<r.h;y++) for (let x=0;x<r.w;x++) sub[y*r.w+x]=m[(y+r.y)*doc.w+x+r.x];
    const dil=dilate01(sub, r.w, r.h, rad), hole=new Uint8Array(r.w*r.h); for (let i=0;i<hole.length;i++) hole[i]=dil[i]?255:0;
    const D=L.ctx.getImageData(r.x,r.y,r.w,r.h).data;
    busy(true,'Дорисовываю фон за человеком…'); await nextFrame();
    const G=await generateFill(r, D, hole, 'ai');
    if (AL()!==L) return;
    // 1) the person — its own layer above, pixels × person alpha
    const P=newLayer(L.name+' · человек'); P.ctx.drawImage(L.canvas,0,0); P.ctx.globalCompositeOperation='destination-in'; P.ctx.drawImage(full,0,0); P.ctx.globalCompositeOperation='source-over';
    P.opacity=L.opacity; P.blend=L.blend;
    // 2) the layer below — the person's place repainted
    writeFill(r, D, G, hole, 'Фон без человека', L, false);
    insertLayer(P, doc.layers.indexOf(L)+1);
    if (L.mask){ P.mask={canvas:mk(doc.w,doc.h), enabled:L.mask.enabled}; P.mask.ctx=ctx2(P.mask.canvas); P.mask.ctx.drawImage(L.mask.canvas,0,0); }
    P.dirty=L.dirty=true; thumbSoon(P); thumbSoon(L); layersChanged(); requestRender();
    if (S.tool!=='liquify') setTool('liquify'); else renderOpts();
    toast('Человек — отдельным слоем, фон под ним дорисован. Пластика теперь двигает только человека',3600);
  }catch(e){ console.error(e); toast('Не вышло отделить человека: '+(e.message||'ошибка'),4000); }
  finally{ busy(false); liqBgBusy=false; }
}
function liqThawAll(){
  const L=AL(); if (!doc||!L) return; const z=liqFrzMap.get(L); if (!liqFrzAny(z)){ toast('Ничего не заморожено',1200); return; }
  const before=z.a.slice(); const set=a=>{ z.a.set(a); z.ver++; renderOverlay(); };
  set(new Uint8Array(z.a.length));
  pushHist({ undo(){ set(before); }, redo(){ set(new Uint8Array(z.a.length)); }, bytes:before.byteLength, sel:true });
  renderOpts(); toast('Всё разморожено',1100);
}
// mode under the brush right now: Alt flips it on the PC (Photoshop: Alt — twirl the other way, bloat ↔ pinch; here also freeze ↔ thaw)
function liqModeNow(m){ if (IS_DESK && typeof altDown!=='undefined' && altDown) return ({bloat:'pinch', pinch:'bloat', freeze:'thaw', thaw:'freeze'})[m]||m; return m; }
// red freeze mask and (optionally) the mesh, drawn over the canvas while the tool is on
function liqOverlay(o){
  if (S.tool!=='liquify' || !doc) return; const L=AL(); if (!L) return;
  const z=liqFrzMap.get(L), m=viewM();
  if (z && liqFrzAny(z)){
    const key=z.ver+'|'+z.fw+'|'+z.fh;
    if (!liqFrzCv || liqFrzKey!==key || liqFrzCv._z!==z){ const c=liqFrzCv && liqFrzCv.width===z.fw && liqFrzCv.height===z.fh ? liqFrzCv : mk(z.fw,z.fh); const x=ctx2(c); const id=x.createImageData(z.fw,z.fh), d=id.data, a=z.a;
      for (let i=0;i<a.length;i++){ const v=a[i]; if (!v) continue; const k=i*4; d[k]=235; d[k+1]=40; d[k+2]=40; d[k+3]=v*0.5; }
      x.putImageData(id,0,0); c._z=z; liqFrzCv=c; liqFrzKey=key; }
    o.save(); o.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); o.imageSmoothingEnabled=true; o.drawImage(liqFrzCv,0,0,doc.w,doc.h); o.restore(); o.setTransform(dpr,0,0,dpr,0,0);
  }
  if (S.liqMesh){
    const s=(liq && liq.layer===L && liq.w===doc.w && liq.h===doc.h) ? liq : null;
    const fw=s?s.fw:Math.max(2,Math.round(doc.w/Math.max(1,Math.max(doc.w,doc.h)/1280))), fh=s?s.fh:Math.max(2,Math.round(doc.h/Math.max(1,Math.max(doc.w,doc.h)/1280))), cx=doc.w/fw, cy=doc.h/fh;
    let st=Math.max(1, Math.round(26/(view.s*cx))); while (fw/st>160 || fh/st>160) st++;
    const f=s?s.f:null, pt=(i,j)=>{ const q=(j*fw+i)*2, x=(i+0.5)*cx-(f?f[q]:0), y=(j+0.5)*cy-(f?f[q+1]:0); return [m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]]; };
    o.beginPath();
    for (let j=0;j<fh;j+=st){ for (let i=0;i<fw;i+=st){ const [a,b]=pt(i,j); i?o.lineTo(a,b):o.moveTo(a,b); } }
    for (let i=0;i<fw;i+=st){ for (let j=0;j<fh;j+=st){ const [a,b]=pt(i,j); j?o.lineTo(a,b):o.moveTo(a,b); } }
    o.lineWidth=1; o.strokeStyle='rgba(0,0,0,.35)'; o.stroke(); o.strokeStyle='rgba(255,255,255,.22)'; o.stroke();
  }
}
function liqBegin(p, pressure){ if (typeof pup!=='undefined' && pup) return;
  if (liqStroke) liqEnd(false);
  if (filt||harm){ toast('Сначала примени или отмени фильтр'); return false; }
  if (!pixelOnly()) return false; const L=AL();
  if (L.kind==='adj'){ toast('Пластика работает на обычном слое'); return false; }
  if (doc.editMask){ toast('Пластика двигает картинку, а не маску — тапни миниатюру слоя'); return false; }
  if (!shown(L)){ toast('Слой скрыт, включи видимость'); return false; }
  if (!lqGet()){ toast('Пластике нужен WebGL2'); return false; }
  const s=lqSession(L);
  let selW=null; if (sel){ const m=mk(s.fw,s.fh), mx=ctx2(m,{willReadFrequently:true}); mx.imageSmoothingQuality='high'; mx.drawImage(sel.mask,0,0,s.fw,s.fh);
    const md=mx.getImageData(0,0,s.fw,s.fh).data; selW=new Float32Array(s.fw*s.fh); for (let i=0;i<selW.length;i++) selW[i]=md[i*4+3]/255; }
  const [x,y]=toDoc(...p);
  const fz=S.liqMode==='freeze'||S.liqMode==='thaw', frz=liqFrz(s, fz);
  liqStroke={s, start:fz?null:s.f.slice(), selW, frz, frzStart:fz?frz.a.slice():null, fz, last:[x,y], cur:[x,y], pr:pressure, box:[1e9,1e9,-1e9,-1e9], dirty:null, mode:S.liqMode, hold:null, scr:p, acc:0};
  if (fz){ liqDab(x,y,pressure,null); return true; }
  if (S.liqMode!=='push'){ liqDab(x,y,pressure,null); liqStroke.hold=setInterval(()=>{ if(liqStroke){ liqDab(liqStroke.cur[0],liqStroke.cur[1],liqStroke.pr,null); } },33); }
  return true;
}
function liqMove(p, pressure){
  const ls=liqStroke; if(!ls) return; const [x,y]=toDoc(...p); ls.scr=p; ls.cur=[x,y]; ls.pr=pressure;
  const R=S.liqSize/2;
  if (ls.mode==='push'){ // dabs along the path, each pushing by the distance travelled since the last
    const dx=x-ls.last[0], dy=y-ls.last[1], d=Math.hypot(dx,dy), step=Math.max(1,R*0.12);
    if (d<step) return; const n=Math.ceil(d/step);
    for (let i=1;i<=n;i++){ const ax=ls.last[0]+dx*i/n, ay=ls.last[1]+dy*i/n; liqDab(ax,ay,pressure,[dx/n,dy/n]); }
    ls.last=[x,y];
  } else if (ls.fz){ // freeze / thaw: paint along the path like a brush
    const dx=x-ls.last[0], dy=y-ls.last[1], d=Math.hypot(dx,dy), step=Math.max(1,R*0.15); if (d<step) return;
    const n=Math.ceil(d/step); for (let i=1;i<=n;i++) liqDab(ls.last[0]+dx*i/n, ls.last[1]+dy*i/n, pressure, null); ls.last=[x,y];
  } else { const d=Math.hypot(x-ls.last[0],y-ls.last[1]); if (d>R*0.25){ liqDab(x,y,pressure,null); ls.last=[x,y]; } }
}
// one dab of the brush on the field
function liqDab(x,y,pressure,v){
  const ls=liqStroke, s=ls.s, f=s.f, R=S.liqSize/2, amt=S.liqAmt*(0.15+0.85*clamp(pressure,0,1));
  const cx=s.cx, cy=s.cy, gx=x/cx-0.5, gy=y/cy-0.5, rx=R/cx, ry=R/cy;
  let x0=Math.max(0,Math.floor(gx-rx)), x1=Math.min(s.fw-1,Math.ceil(gx+rx)), y0=Math.max(0,Math.floor(gy-ry)), y1=Math.min(s.fh-1,Math.ceil(gy+ry));
  if (x1<x0||y1<y0) return;
  const mode=liqModeNow(ls.mode), sw=ls.selW, fw=s.fw, fa=ls.frz?ls.frz.a:null;
  const pw=2*Math.pow(3, 1-2*clamp(S.liqDens??0.5,0,1)); // №197 «Плотность»: 0 % — очень мягкий край, 50 % — как было, 100 % — почти плоская кисть
  if (mode==='freeze'||mode==='thaw'){ // №197: paint the freeze mask (selection still limits where it goes)
    const z=ls.frz, a=z.a, cap=clamp(amt*2.2,0,1);
    for (let j=y0;j<=y1;j++) for (let i=x0;i<=x1;i++){
      const px=(i+0.5)*cx, py=(j+0.5)*cy, r2=((px-x)*(px-x)+(py-y)*(py-y))/(R*R); if (r2>=1) continue;
      const idx=j*fw+i; let w=Math.pow(1-r2,pw)*2; if (sw) w*=sw[idx]; const v=Math.round(255*clamp(w,0,1)*cap); if (!v) continue;
      if (mode==='freeze'){ if (v>a[idx]) a[idx]=v; } else a[idx]=Math.max(0,a[idx]-v);
    }
    z.ver++; ls.box[0]=0; ls.box[2]=1; if (!liqRaf) liqRaf=requestAnimationFrame(()=>{ liqRaf=0; renderOverlay(); }); return;
  }
  const tdir=(S.liqCCW?-1:1)*(mode==='twirl' && IS_DESK && typeof altDown!=='undefined' && altDown ? -1 : 1); // №197: twirl direction (Alt — the other way)
  // every dab reads the field as it was before it (writing in place would feed back into itself)
  let old=null, ox0=0, oy0=0, ow=0, oh=0;
  if (mode!=='rec'){ const m=Math.ceil(mode==='push' ? Math.hypot(v[0]/cx,v[1]/cy) : mode==='smooth' ? 0 : R*0.1/Math.min(cx,cy))+2; ox0=Math.max(0,x0-m); oy0=Math.max(0,y0-m); const ox1=Math.min(s.fw-1,x1+m), oy1=Math.min(s.fh-1,y1+m); ow=ox1-ox0+1; oh=oy1-oy0+1;
    old=new Float32Array(ow*oh*2); for (let j=0;j<oh;j++) old.set(f.subarray(((oy0+j)*fw+ox0)*2, ((oy0+j)*fw+ox0+ow)*2), j*ow*2); }
  const samp=(px,py,out)=>{ // bilinear read of the old field at cell coords
    let fx=clamp(px-ox0,0,ow-1), fy=clamp(py-oy0,0,oh-1); const ix=Math.min(ow-2,Math.floor(fx)), iy=Math.min(oh-2,Math.floor(fy)); const tx=fx-ix, ty=fy-iy;
    if (ow<2||oh<2){ const k=(iy*ow+ix)*2; out[0]=old[k]; out[1]=old[k+1]; return; }
    const a=(iy*ow+ix)*2, b=a+2, c=a+ow*2, d=c+2;
    out[0]=(old[a]*(1-tx)+old[b]*tx)*(1-ty)+(old[c]*(1-tx)+old[d]*tx)*ty; out[1]=(old[a+1]*(1-tx)+old[b+1]*tx)*(1-ty)+(old[c+1]*(1-tx)+old[d+1]*tx)*ty; };
  const tmp=[0,0];
  const k = mode==='push' ? Math.min(1, amt*1.25) : mode==='rec' ? amt*0.22 : mode==='smooth' ? amt*0.35 : amt*0.035; // per-dab strength
  const oget=(i,j,c)=>old[((clamp(j,oy0,oy0+oh-1)-oy0)*ow+(clamp(i,ox0,ox0+ow-1)-ox0))*2+c];
  for (let j=y0;j<=y1;j++) for (let i=x0;i<=x1;i++){
    const px=(i+0.5)*cx, py=(j+0.5)*cy, ddx=px-x, ddy=py-y, r2=(ddx*ddx+ddy*ddy)/(R*R); if (r2>=1) continue;
    let w=Math.pow(1-r2,pw); const idx=j*fw+i; if (sw) w*=sw[idx]; if (fa) w*=1-fa[idx]/255; if (w<1e-4) continue;
    const q=idx*2;
    if (mode==='rec'){ const t=Math.min(1,k*w); f[q]-=f[q]*t; f[q+1]-=f[q+1]*t; continue; }
    if (mode==='smooth'){ // №197: the field relaxes towards its neighbours — kinks and sharp creases after a push soften, the overall shift stays
      const t=Math.min(1,k*w); for (let c=0;c<2;c++){ let sum=0; for (let b=-1;b<=1;b++) for (let a2=-1;a2<=1;a2++) sum+=oget(i+a2,j+b,c)*(a2||b?1:0); f[q+c]=oget(i,j,c)+(sum/8-oget(i,j,c))*t; } continue; }
    let mx, my; // how far the content under this point moves during this dab
    if (mode==='push'){ mx=v[0]*k*w; my=v[1]*k*w; }
    else if (mode==='bloat'){ mx=ddx*k*w; my=ddy*k*w; }
    else if (mode==='pinch'){ mx=-ddx*k*w; my=-ddy*k*w; }
    else { const a=k*w*1.8*tdir, c=Math.cos(a), sn=Math.sin(a); mx=ddx*c-ddy*sn-ddx; my=ddx*sn+ddy*c-ddy; }
    samp((px-mx)/cx-0.5, (py-my)/cy-0.5, tmp); f[q]=tmp[0]-mx; f[q+1]=tmp[1]-my;   // new(p) = old(p − m) − m, read from the field as it was before this dab
  }
  const b=ls.box; b[0]=Math.min(b[0],x0); b[1]=Math.min(b[1],y0); b[2]=Math.max(b[2],x1+1); b[3]=Math.max(b[3],y1+1);
  const dd=ls.dirty||(ls.dirty=[1e9,1e9,-1e9,-1e9]); dd[0]=Math.min(dd[0],x0); dd[1]=Math.min(dd[1],y0); dd[2]=Math.max(dd[2],x1+1); dd[3]=Math.max(dd[3],y1+1);
  if (!liqRaf) liqRaf=requestAnimationFrame(liqFlush);
}
function liqFlush(){ liqRaf=0; const ls=liqStroke; if (!ls||!ls.dirty) return; const d=ls.dirty; ls.dirty=null; lqRender(ls.s,d[0],d[1],d[2],d[3]); requestStrokeRender(); }
function liqEnd(cancel){
  const ls=liqStroke; if (!ls) return; clearInterval(ls.hold); liqStroke=null; if (liqRaf){ cancelAnimationFrame(liqRaf); liqRaf=0; }
  if (ls.fz){ const z=ls.frz, before=ls.frzStart; if (cancel){ z.a.set(before); z.ver++; renderOverlay(); return; }
    if (before.every((v,i)=>v===z.a[i])) return; const after=z.a.slice(), set=a=>{ z.a.set(a); z.ver++; renderOverlay(); };
    pushHist({ undo(){ set(before); }, redo(){ set(after); }, bytes:before.byteLength*2, sel:true }); renderOpts(); renderOverlay(); return; }
  const s=ls.s, b=ls.box; if (b[2]<=b[0]) return;
  const piece=(arr)=>{ const w=b[2]-b[0], h=b[3]-b[1], o=new Float32Array(w*h*2); for (let j=0;j<h;j++) o.set(arr.subarray(((b[1]+j)*s.fw+b[0])*2, ((b[1]+j)*s.fw+b[2])*2), j*w*2); return o; };
  const put=(o)=>{ const w=b[2]-b[0], h=b[3]-b[1]; for (let j=0;j<h;j++) s.f.set(o.subarray(j*w*2,(j+1)*w*2), ((b[1]+j)*s.fw+b[0])*2); };
  const before=piece(ls.start);
  if (cancel){ put(before); lqRender(s,b[0],b[1],b[2],b[3]); requestRender(); return; }
  lqRender(s,b[0],b[1],b[2],b[3]);
  const after=piece(s.f), L=s.layer;
  const keep=()=>{};
  pushHist({ liq:s, undo(){ put(before); lqRender(s,b[0],b[1],b[2],b[3]); keep(); }, redo(){ put(after); lqRender(s,b[0],b[1],b[2],b[3]); keep(); }, bytes:before.byteLength*2 });
  thumbSoon(L); s.cv=contentVer; requestRender();
}
function liqLeave(){ if (liqStroke) liqEnd(false); liq=null; if (LQ.gl && LQ.canvas){ LQ.sess=null; LQ.canvas.width=LQ.canvas.height=1; const gl=LQ.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,LQ.tSrc); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)); } }
function liqReset(){ // the whole session back to how the layer was
  const s=liq; if (!s || s.layer!==AL() || s.cv!==contentVer){ toast('Пластика на этом слое ещё не применялась',1600); return; }
  const before=s.f.slice(); if (!before.some(v=>v!==0)){ toast('Нечего сбрасывать',1200); return; }
  const set=a=>{ s.f.set(a); lqRender(s,0,0,s.fw,s.fh); };
  set(new Float32Array(s.f.length)); thumbSoon(s.layer);
  pushHist({ liq:s, undo(){ set(before); }, redo(){ set(new Float32Array(s.f.length)); }, bytes:before.byteLength });
  s.cv=contentVer; requestRender(); toast('Пластика сброшена',1200);
}
