/* Проявка · js/recolor.js — №222 «Перекрасить героиню»: кожа, губы и соски, волосы — в цвет другого типа героини.
   Файлы грузятся по порядку (index.html), общие переменные и функции — глобальные. */

/* ============ №222 Перекрасить героиню: a small on-device network (MediaPipe «selfie multiclass», Apache 2.0) only MARKS
   the zones — hair, face skin, body skin; lips and nipples are found by colour inside the skin. The colour itself is plain
   maths: per zone, the tones of the frame (quantiles of R, G, B) are mapped onto the tones of the chosen heroine type —
   that is one Curves layer per zone, with the zone as its layer mask, in a pass-through group «✦ Перекраска · …».
   Volume, texture and grain stay hers (curves are smooth), the result is editable like in Photoshop: curves by hand,
   masks by brush, opacity. Types 1…4 are remembered from any frame («Запомнить как тип»); the eyedropper takes a zone's
   colour from a patch of the picture (a ref put next to the heroine works). Nudity does not matter: no cloud, no model
   that draws. ============ */
let rcol=null; // {G, parse, tgt:{skin,pink,hair}, from:{…}, slot, k, str, on:{…}, pick, busy}
const RC_ZONES=[['skin','Кожа'],['pink','Губы и соски'],['hair','Волосы']];
const RC_P=[0.02,0.08,0.18,0.32,0.5,0.68,0.82,0.92,0.98];
const RC_KEY='proyavka.recolor';
function rcTypes(){ let t=null; try{ t=JSON.parse(localStorage.getItem(RC_KEY)||'null'); }catch(_){ } t=Array.isArray(t)?t:[]; while (t.length<4) t.push(null); return t.slice(0,4); }
function rcTypesSave(t){ try{ localStorage.setItem(RC_KEY, JSON.stringify(t)); }catch(e){ toast('Не смогла сохранить тип: '+e.message,3000); } }
const rcAlive=()=> !!(rcol && rcol.G && doc && doc.layers.includes(rcol.G));
const rcKids=()=> rcAlive() ? doc.layers.filter(L=>L.parent===rcol.G && L._rc) : [];

/* ---- panel ---- */
function rcOpen(){
  if (!doc) return;
  if (!rcol) rcol={G:null, parse:null, tgt:{}, from:{}, slot:-1, k:0.5, str:1, on:{skin:true, pink:true, hair:true}, pick:null, busy:false};
  if (!rcAlive()){ const L=AL(), G=isGroup(L)&&L._rcG ? L : L&&L.parent&&L.parent._rcG ? L.parent : null; // she picked an older «✦ Перекраска» group — continue it
    rcol.G=G; if (G && G._rcState) Object.assign(rcol, JSON.parse(JSON.stringify(G._rcState))); }
  rcBuild(); $('#rcbar').hidden=false; dockPlace($('#rcbar'));
}
function rcClose(){ if (!rcol) return; rcol.pick=null; $('#rcbar').hidden=true; }
function rcSwatch(st){ if (!st) return null; const m=RC_P.indexOf(0.5), c=[0,1,2].map(i=>Math.round(st.q[i][m])); return 'rgb('+c.join(',')+')'; }
function rcBuild(){
  const R=rcol, box=$('#rcbar'); if (!R) return; box.textContent=''; const alive=rcAlive();
  const btn=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if (cls) b.className=cls; b.disabled=!!R.busy; return b; };
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Перекрасить героиню <span></span>';
  head.lastChild.textContent = R.busy ? R.busy : R.pick ? 'тапни по картинке — возьму цвет: '+RC_ZONES.find(z=>z[0]===R.pick)[1].toLowerCase() : alive ? 'группа «'+R.G.name.replace(/^✦\s*/,'')+'»' : 'кожа и волосы в цвет другого типа';
  box.append(head);
  // types 1…4
  const types=rcTypes(), tr=document.createElement('div'); tr.className='rctypes';
  types.forEach((t,i)=>{ const b=btn('',()=>rcPickType(i)); b.className='rct'+(R.slot===i?' on':'')+(t?'':' empty');
    const sw=document.createElement('i'); for (const z of ['skin','hair']){ const s=document.createElement('b'); const c=t&&rcSwatch(t.zones[z]); if (c) s.style.background=c; sw.append(s); }
    const nm=document.createElement('span'); nm.textContent = t ? (t.name||('Тип '+(i+1))) : 'Тип '+(i+1)+' · пусто'; b.append(sw,nm);
    b.title = t ? 'Взять цвет этого типа' : 'Пусто — открой кадр с этой героиней и нажми «Запомнить как тип»';
    tr.append(b); });
  box.append(tr);
  // zones
  for (const [z,nm] of RC_ZONES){ const r=document.createElement('div'); r.className='er rcz';
    const lb=document.createElement('label'); lb.textContent=nm; r.append(lb);
    const mid=document.createElement('div'); mid.className='rczm';
    const on=btn(R.on[z]?'вкл':'выкл',()=>{ R.on[z]=!R.on[z]; rcRefresh(true); rcBuild(); },'chk'+(R.on[z]?' on':''));
    const pk=btn('Пипетка',()=>{ R.pick = R.pick===z ? null : z; rcBuild(); },'chk'+(R.pick===z?' on':'')); pk.title='Взять цвет зоны с куска картинки (можно с рефа рядом с героиней)';
    const sw=document.createElement('span'); sw.className='rcsw'; const c=rcSwatch(R.tgt[z]); if (c) sw.style.background=c; else sw.classList.add('none');
    mid.append(on,pk,sw); r.append(mid);
    const v=document.createElement('span'); v.className='v'; v.textContent = R.from[z]||(z==='pink'&&R.tgt.skin?'как кожа':'—'); r.append(v);
    box.append(r); }
  // sliders
  const sl=(label,get,set,end)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label;
    const show=()=>{ r.lastChild.textContent=Math.round(get()*100)+'%'; };
    hslider(r.children[1], {min:0, max:1, get, set:x=>{ set(x); show(); }, start:()=>{ if (rcAlive() && !R._snap0) R._snap0=rcSnap(); }, end}); show(); box.append(r); };
  sl('Светлота образца', ()=>R.k, x=>{ R.k=x; rcRefresh(false); }, ()=>rcRefresh(true));
  sl('Сила', ()=>R.str, x=>{ R.str=x; if (rcAlive()){ R.G.opacity=x; requestRender(); } }, ()=>rcRefresh(true));
  if (!R.busy){ const g=document.createElement('div'); g.className='gh';
    g.textContent = alive ? 'Это обычные Кривые с масками: маски правь кистью, кривые — щелчком по значку слоя. Тип, пипетка и ползунки меняют эту же группу.'
      : 'Нейросеть только размечает кожу и волосы, цвет считает математика — объём, фактура и зерно остаются твои. '+(sel?'Есть выделение — перекрашу только в нём.':'Если в кадре двое — сначала выдели героиню.')+' «Светлота образца» — 0 %: свет кадра свой, 100 %: как на образце.';
    box.append(g); }
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  foot.append(btn('Запомнить как тип…', rcRemember));
  if (alive) foot.append(btn('Разметить заново', ()=>rcGo(true)));
  foot.append(sp, btn('Закрыть', rcClose));
  if (!alive) foot.append(btn('✦ Перекрасить', ()=>rcGo(false), 'pri'));
  box.append(foot);
}
function rcPickType(i){ const R=rcol, t=rcTypes()[i];
  if (!t){ toast('Тип '+(i+1)+' пустой: открой кадр с этой героиней, выдели её и нажми «Запомнить как тип…»',4200); return; }
  R.slot=i; const nm=t.name||('Тип '+(i+1)); for (const [z] of RC_ZONES){ R.tgt[z]=t.zones[z]||null; R.from[z]=t.zones[z]?nm:''; }
  if (rcAlive()) rcRefresh(true); rcBuild(); }

/* ---- the eyedropper: a patch around the tap → that zone's target tones ---- */
function rcPickAt(dx,dy){ const R=rcol, z=R.pick; R.pick=null; if (!doc) return;
  const r0=Math.max(6, Math.round(Math.min(doc.w,doc.h)*0.02)), r=clipRect(dx-r0, dy-r0, 2*r0, 2*r0); if (!r.w||!r.h){ rcBuild(); return; }
  const W=Math.min(r.w,96), H=Math.min(r.h,96), c=regionImage(r, W, H, rcAlive()?[R.G]:[]), d=ctx2(c,{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const m=new Float32Array(W*H).fill(1), st=rcStats(d, m, W*H, 0.5);
  if (!st){ toast('Не взяла цвет — попробуй ещё раз',2000); rcBuild(); return; }
  R.tgt[z]=st; R.from[z]='пипетка'; R.slot=-1; if (rcAlive()) rcRefresh(true); rcBuild(); toast('Цвет взят: '+RC_ZONES.find(q=>q[0]===z)[1].toLowerCase(),1300); }

/* ---- statistics: quantiles of R, G, B over a zone ---- */
function rcStats(px, m, N, thr){
  const h=[new Float64Array(256),new Float64Array(256),new Float64Array(256)]; let n=0, wsum=0;
  for (let i=0;i<N;i++){ const w=m[i]; if (w<thr) continue; const j=i*4; h[0][px[j]]+=w; h[1][px[j+1]]+=w; h[2][px[j+2]]+=w; wsum+=w; n++; }
  if (n<60) return null;
  const q=h.map(H=>{ const out=[]; let acc=0, k=0; for (let v=0; v<256 && k<RC_P.length; v++){ const nx=acc+H[v];
      while (k<RC_P.length && nx>=RC_P[k]*wsum){ const f=H[v]>0 ? (RC_P[k]*wsum-acc)/H[v] : 0; out.push(v-0.5+f); k++; } acc=nx; }
    while (out.length<RC_P.length) out.push(255); return out.map(x=>Math.round(clamp(x,0,255)*10)/10); });
  return {q, n}; }
const rcLum=c=>0.299*c[0]+0.587*c[1]+0.114*c[2];
function rcCurves(S, T, k){ // zone tones S → target tones T; k: how much of the target's lightness to take
  const out={};
  const tp=RC_P.map((_,i)=>{ const s=[0,1,2].map(c=>S.q[c][i]), t=[0,1,2].map(c=>T.q[c][i]), Ys=rcLum(s), Yt=rcLum(t), f=Math.pow((Ys+2)/(Yt+2), 1-k);
    return t.map(v=>clamp(v*f,0,255)); });
  ['red','green','blue'].forEach((ch,c)=>{
    let xs=[], ys=[]; RC_P.forEach((_,i)=>{ const x=S.q[c][i], y=tp[i][c]; if (xs.length && x<xs[xs.length-1]+3) return; xs.push(x); ys.push(y); });
    const mid=xs.length>>1;
    for (let i=mid+1;i<xs.length;i++){ const dx=xs[i]-xs[i-1]; ys[i]=clamp(ys[i], ys[i-1]+0.3*dx, ys[i-1]+3.5*dx); }
    for (let i=mid-1;i>=0;i--){ const dx=xs[i+1]-xs[i]; ys[i]=clamp(ys[i], ys[i+1]-3.5*dx, ys[i+1]-0.3*dx); }
    const n=xs.length, P=[];
    if (n>=2){ const s0=clamp((ys[1]-ys[0])/Math.max(1,xs[1]-xs[0]),0.5,2), s1=clamp((ys[n-1]-ys[n-2])/Math.max(1,xs[n-1]-xs[n-2]),0.5,2);
      if (xs[0]>2) P.push([0, clamp(ys[0]-xs[0]*s0,0,255)]);
      for (let i=0;i<n;i++) P.push([xs[i], clamp(ys[i],0,255)]);
      if (xs[n-1]<253) P.push([255, clamp(ys[n-1]+(255-xs[n-1])*s1,0,255)]); }
    const m=new Map(); for (const [a,b] of P) m.set(Math.round(a), Math.round(b));
    let pts=[...m].sort((a,b)=>a[0]-b[0]).map(([input,output])=>({input,output}));
    if (pts.length<2) pts=[{input:0,output:0},{input:255,output:255}];
    out[ch]=pts.slice(0,14); });
  return out; }

/* ---- marking the zones ---- */
function rcBox(src,W,H,r){ // mean over a (2r+1)² square, edges clamped — two running sums
  const t=new Float32Array(W*H), o=new Float32Array(W*H);
  for (let y=0;y<H;y++){ const row=y*W; let s=0; for (let x=-r;x<=r;x++) s+=src[row+clamp(x,0,W-1)];
    for (let x=0;x<W;x++){ t[row+x]=s; s+=src[row+Math.min(W-1,x+r+1)]-src[row+Math.max(0,x-r)]; } }
  const k=1/((2*r+1)*(2*r+1));
  for (let x=0;x<W;x++){ let s=0; for (let y=-r;y<=r;y++) s+=t[clamp(y,0,H-1)*W+x];
    for (let y=0;y<H;y++){ o[y*W+x]=s*k; s+=t[Math.min(H-1,y+r+1)*W+x]-t[Math.max(0,y-r)*W+x]; } }
  return o; }
function rcGuided(I,p,W,H,r,eps){ // He's guided filter: the soft zone hugs the edges of the picture
  const N=W*H, Ip=new Float32Array(N), II=new Float32Array(N); for (let i=0;i<N;i++){ Ip[i]=I[i]*p[i]; II[i]=I[i]*I[i]; }
  const mI=rcBox(I,W,H,r), mp=rcBox(p,W,H,r), mIp=rcBox(Ip,W,H,r), mII=rcBox(II,W,H,r), a=new Float32Array(N), b=new Float32Array(N);
  for (let i=0;i<N;i++){ const v=mII[i]-mI[i]*mI[i], cv=mIp[i]-mI[i]*mp[i]; a[i]=cv/(v+eps); b[i]=mp[i]-a[i]*mI[i]; }
  const ma=rcBox(a,W,H,r), mb=rcBox(b,W,H,r), q=new Float32Array(N); for (let i=0;i<N;i++) q[i]=clamp(ma[i]*I[i]+mb[i],0,1); return q; }
async function rcNet(){ return await mlSession('parse', MODELS.parse, 'Загружаю разметку персонажа', false); }
async function rcTile(sess, img, tx,ty,tw,th){ // one 256×256 look → softmax of 6 classes: 0 фон, 1 волосы, 2 кожа тела, 3 кожа лица, 4 одежда, 5 прочее
  const c=mk(256,256), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(img, tx,ty,tw,th, 0,0,256,256);
  const d=x.getImageData(0,0,256,256).data, N=65536, inp=new Float32Array(N*3);
  for (let i=0;i<N;i++){ inp[i*3]=d[i*4]/255; inp[i*3+1]=d[i*4+1]/255; inp[i*3+2]=d[i*4+2]/255; }
  const res=await sess.run({[sess.inputNames[0]]: new ort.Tensor('float32', inp, [1,256,256,3])}), o=res[sess.outputNames[0]].data, pr=new Float32Array(N*6);
  for (let i=0;i<N;i++){ let mx=-1e9; for (let k=0;k<6;k++) mx=Math.max(mx,o[i*6+k]); let s=0; for (let k=0;k<6;k++){ const e=Math.exp(o[i*6+k]-mx); pr[i*6+k]=e; s+=e; } for (let k=0;k<6;k++) pr[i*6+k]/=s; }
  return pr; }
function rcAccum(acc, pr, W, tx,ty,tw,th, wmul){ // bilinear 256 → work pixels, a tent weight that fades to the tile's edges
  const x0=Math.max(0,Math.floor(tx)), y0=Math.max(0,Math.floor(ty)), x1=Math.min(acc.W,Math.ceil(tx+tw)), y1=Math.min(acc.H,Math.ceil(ty+th)), fx=256/tw, fy=256/th, ew=0.15*Math.min(tw,th);
  for (let y=y0;y<y1;y++){ const v=clamp((y-ty+0.5)*fy-0.5,0,255), vi=Math.min(254,v|0), vf=v-vi;
    for (let x=x0;x<x1;x++){ const u=clamp((x-tx+0.5)*fx-0.5,0,255), ui=Math.min(254,u|0), uf=u-ui;
      const e=Math.min(x-tx, tx+tw-x, y-ty, ty+th-y), w=wmul*(0.05+Math.min(1, Math.max(0,e)/Math.max(1,ew)));
      const i00=(vi*256+ui)*6, i01=i00+6, i10=i00+1536, i11=i10+6, w00=(1-uf)*(1-vf), w01=uf*(1-vf), w10=(1-uf)*vf, w11=uf*vf, j=y*acc.W+x;
      const P=k=>pr[i00+k]*w00+pr[i01+k]*w01+pr[i10+k]*w10+pr[i11+k]*w11;
      acc.bg[j]+=w*P(0); acc.hair[j]+=w*P(1); acc.skin[j]+=w*(P(2)+P(3)); acc.face[j]+=w*P(3); acc.w[j]+=w; } } }
async function rcParse(){
  const R=rcol, sv=sel ? snapshotSel() : null;
  const reg = sel && sel.box && sel.box.w>8 && sel.box.h>8 ? regionFor(sel.box, 0.02) : {x:0,y:0,w:doc.w,h:doc.h};
  const k=Math.min(1, 1280/Math.max(reg.w,reg.h)), W=Math.max(16,Math.round(reg.w*k)), H=Math.max(16,Math.round(reg.h*k)), N=W*H;
  const img=regionImage(reg, W, H, rcAlive()?[R.G]:[]), px=ctx2(img,{willReadFrequently:true}).getImageData(0,0,W,H).data;
  let sm=null; if (sel){ const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(sel.mask, reg.x,reg.y,reg.w,reg.h, 0,0,W,H);
    const d=x.getImageData(0,0,W,H).data; sm=new Float32Array(N); for (let i=0;i<N;i++) sm[i]=d[i*4+3]/255; }
  const sess=await rcNet(); busy(true,'Размечаю кожу и волосы…'); await nextFrame();
  const acc={W,H, bg:new Float32Array(N), hair:new Float32Array(N), skin:new Float32Array(N), face:new Float32Array(N), w:new Float32Array(N)};
  rcAccum(acc, await rcTile(sess, img, 0,0,W,H), W, 0,0,W,H, 0.25);
  // where is the person: a closer look in square tiles along the body
  let bx0=W,by0=H,bx1=-1,by1=-1; for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const j=y*W+x; if ((sm?sm[j]>0.3:true) && acc.bg[j]/acc.w[j]<0.5){ if(x<bx0)bx0=x; if(x>bx1)bx1=x; if(y<by0)by0=y; if(y>by1)by1=y; } }
  if (bx1<0){ busy(false); return null; }
  { const pw=(bx1-bx0+1), ph=(by1-by0+1), m=0.08*Math.max(pw,ph); bx0=Math.max(0,bx0-m); by0=Math.max(0,by0-m); bx1=Math.min(W,bx1+1+m); by1=Math.min(H,by1+1+m); }
  const bw=bx1-bx0, bh=by1-by0, lg=Math.max(bw,bh), sh=Math.min(bw,bh);
  let n=Math.max(1, Math.ceil(lg/(sh*0.9)-0.15)), len=sh; if (n>5){ n=5; len=Math.min(lg, sh*1.5); } if (n===1) len=lg;
  for (let i=0;i<n;i++){ const off = n===1 ? 0 : (lg-len)*i/(n-1);
    const t = bw>=bh ? [bx0+off, by0, len, bh] : [bx0, by0+off, bw, len];
    busy(true,'Размечаю кожу и волосы… '+(i+1)+' из '+n); await nextFrame();
    rcAccum(acc, await rcTile(sess, img, ...t), W, ...t, 1); }
  busy(true,'Уточняю края…'); await nextFrame();
  const gray=new Float32Array(N); for (let i=0;i<N;i++){ const j=i*4; gray[i]=(0.299*px[j]+0.587*px[j+1]+0.114*px[j+2])/255; }
  const r=Math.max(2, Math.round(Math.max(W,H)*0.004)), eps=1.5e-3;
  const raw=(a)=>{ const o=new Float32Array(N); for (let i=0;i<N;i++){ o[i]=acc.w[i]>0 ? a[i]/acc.w[i] : 0; if (sm) o[i]*=sm[i]; } return o; };
  const sharpen=a=>{ for (let i=0;i<N;i++){ const t=clamp((a[i]-0.2)/0.6,0,1); a[i]=t*t*(3-2*t); } return a; };
  const hair=sharpen(rcGuided(gray, raw(acc.hair), W,H, r, eps)), skin=sharpen(rcGuided(gray, raw(acc.skin), W,H, r, eps));
  // lips and nipples: redder than the skin around them (Lab a*), inside the skin
  const lab=new Float32Array(N*2); let sa=0, sa2=0, sw=0;
  for (let i=0;i<N;i++){ if (skin[i]<0.15) continue; const j=i*4, l=(v=>{ v/=255; return v<=0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055,2.4); });
    const R_=l(px[j]), G_=l(px[j+1]), B_=l(px[j+2]), X=(0.4124*R_+0.3576*G_+0.1805*B_)/0.9505, Y=0.2126*R_+0.7152*G_+0.0722*B_, f=t=>t>0.008856?Math.cbrt(t):7.787*t+16/116;
    const a=500*(f(X)-f(Y)), L=116*f(Y)-16; lab[i*2]=a; lab[i*2+1]=L; if (skin[i]>0.6){ sa+=a; sa2+=a*a; sw++; } }
  let pink=new Float32Array(N);
  if (sw>200){ const ma=sa/sw, sd=Math.max(2, Math.sqrt(Math.max(0, sa2/sw-ma*ma)));
    for (let i=0;i<N;i++){ if (skin[i]<0.15) continue; const z=(lab[i*2]-ma)/sd, t=clamp((z-1.3)/1.1,0,1); pink[i]=t*t*(3-2*t)*Math.min(1,skin[i]*1.4); }
    pink=rcGuided(gray, rcBox(pink,W,H,1), W,H, Math.max(1,r>>1), eps); for (let i=0;i<N;i++){ pink[i]=clamp(pink[i]*1.25,0,1)*Math.min(1,skin[i]*1.4); } }
  const skinOnly=new Float32Array(N); for (let i=0;i<N;i++) skinOnly[i]=skin[i]*(1-pink[i]);
  const maps={skin:skinOnly, pink, hair}, stats={};
  for (const [z] of RC_ZONES) stats[z]=rcStats(px, maps[z], N, 0.6);
  busy(false);
  return {reg, W, H, maps, stats, hadSel:!!sv};
}
function rcMaskOf(map, P){ // work-size zone → full-size layer mask
  const c=mk(P.W,P.H), x=ctx2(c), id=x.createImageData(P.W,P.H);
  for (let i=0;i<P.W*P.H;i++){ const j=i*4; id.data[j]=id.data[j+1]=id.data[j+2]=255; id.data[j+3]=Math.round(map[i]*255); } x.putImageData(id,0,0); // masks are white × alpha
  const m=mk(doc.w,doc.h), mx=ctx2(m); mx.imageSmoothingQuality='high'; mx.drawImage(c, P.reg.x,P.reg.y,P.reg.w,P.reg.h);
  return {canvas:m, ctx:mx, enabled:true}; }

/* ---- curves on the layers; one undo per change ---- */
const rcSnap=()=>JSON.stringify(rcKids().map(L=>({adj:L.adj, v:L.visible})).concat([{o:rcol.G?rcol.G.opacity:1}]));
function rcRefresh(commit){ const R=rcol; if (!rcAlive() || !R.parse) return; const before=R._snap0 || rcSnap();
  for (const L of rcKids()){ const z=L._rc, own=!!(R.parse.stats[z] && R.tgt[z]), q = own || z!=='pink' ? z : 'skin'; // lips and nipples without their own sample follow the skin
    const Sz=R.parse.stats[q], T=R.tgt[q];
    const a=adjDefaults('curves'); if (Sz && T) Object.assign(a, rcCurves(Sz, T, R.k)); L.adj=a; L.visible=!!(R.on[z] && Sz && T); adjChanged(L); }
  R.G.opacity=R.str; R.G._rcState=rcState(); requestRender();
  if (!commit){ R._snap0=before; return; }
  R._snap0=null; const after=rcSnap(); if (after===before) return; const G=R.G, kids=rcKids();
  const set=s=>{ const o=JSON.parse(s); kids.forEach((L,i)=>{ L.adj=o[i].adj; L.visible=o[i].v; adjChanged(L); }); G.opacity=o[o.length-1].o; layersChanged(); requestRender(); };
  pushHist({undo(){ set(before); }, redo(){ set(after); }}); layersChanged(); markDirty(); }
const rcState=()=>{ const R=rcol; return JSON.parse(JSON.stringify({tgt:R.tgt, from:R.from, slot:R.slot, k:R.k, str:R.str, on:R.on, parse:null})); };

/* ---- one press: mark the zones → group of three Curves layers ---- */
async function rcGo(again){
  const R=rcol; if (!doc || !R || R.busy) return;
  if (!R.tgt.skin && !R.tgt.hair && !R.tgt.pink){ toast('Выбери тип героини или возьми цвет пипеткой',2600); return; }
  R.busy='размечаю…'; rcBuild(); let P=null;
  try{ P=await rcParse(); }
  catch(e){ busy(false); R.busy=false; rcBuild(); if (e.message!=='cancel'){ console.error(e); toast('Разметка не получилась: '+(e.message||'ошибка'),4500); } return; }
  R.busy=false; if (rcol!==R || !doc) return;
  if (!P){ rcBuild(); toast(sel ? 'В выделении не нашла человека' : 'Не нашла в кадре человека',3000); return; }
  R.parse=P;
  const kids=RC_ZONES.map(([z,nm])=>{ const L=newAdj('curves', nm); L._rc=z; L.mask=rcMaskOf(P.maps[z], P); return L; }); // bottom to top: Кожа, Губы и соски, Волосы
  const old=again && rcAlive() ? R.G : null, b=structSnap(), nm='✦ Перекраска'+(R.slot>=0 ? ' · '+((rcTypes()[R.slot]||{}).name||'Тип '+(R.slot+1)) : '');
  let G=old; if (!G){ G=newGroup(nm); G.blend='pass'; G._rcG=true; doc.layers.push(G); }
  else for (const x of doc.layers.filter(x=>isDesc(x,G))) doc.layers.splice(doc.layers.indexOf(x),1);
  const gi=doc.layers.indexOf(G); kids.forEach(L=>L.parent=G); doc.layers.splice(gi,0,...kids);
  G.collapsed=false; G.name=old ? G.name : nm; R.G=G; doc.active=doc.layers.indexOf(G); doc.editMask=false;
  R._snap0=null; rcRefresh(false); R._snap0=null;
  const a=structSnap();
  pushHist({undo(){ structLoad(b); if (rcol && rcol.G===G && !old) rcol.G=null; layersChanged(); requestRender(); if (rcol && !$('#rcbar').hidden) rcBuild(); },
            redo(){ structLoad(a); if (rcol) rcol.G=G; layersChanged(); requestRender(); if (rcol && !$('#rcbar').hidden) rcBuild(); }, bytes: kids.length*doc.w*doc.h*4});
  layersChanged(); requestRender(); markDirty(); rcBuild();
  const miss=RC_ZONES.filter(([z])=>!P.stats[z] && z!=='pink').map(q=>q[1].toLowerCase());
  if (miss.length) toast('Не нашла: '+miss.join(', ')+' — эту зону не трогаю',3200);
}

/* ---- «Запомнить как тип…»: the heroine of this frame becomes Type N ---- */
async function rcRemember(){
  const R=rcol; if (!doc || R.busy) return;
  let P=null; R.busy='смотрю, какая она…'; rcBuild();
  try{ P=await rcParse(); }catch(e){ busy(false); R.busy=false; rcBuild(); if (e.message!=='cancel'){ console.error(e); toast('Разметка не получилась: '+(e.message||'ошибка'),4500); } return; }
  R.busy=false; rcBuild(); if (!P || !P.stats.skin){ toast(sel ? 'В выделении не нашла кожу' : 'Не нашла в кадре кожу',3000); return; }
  const types=rcTypes();
  const d=dialog('<h3>Запомнить как тип</h3><p>Кожа, губы и соски, волосы этой героини станут образцом'+(sel?' (взяла только выделенное)':'')+'. Можно назвать, например «Тип 2 · смуглая».</p><input id="rcN" type="text" style="width:100%;height:40px;box-sizing:border-box">',
    [['Отмена',null]].concat(types.map((t,i)=>['Тип '+(i+1)+(t?' · заменить':''), dd=>{ const n=dd.querySelector('#rcN').value.trim();
      types[i]={name:n||('Тип '+(i+1)), zones:P.stats, at:Date.now()}; rcTypesSave(types); toast('Запомнила: '+types[i].name,1600); if (rcol) rcBuild(); }, i===0?true:null])), {list:true});
  const inp=d.querySelector('#rcN'); if (inp){ inp.addEventListener('keydown',e=>e.stopPropagation()); setTimeout(()=>inp.focus(),50); }
}

/* a mask drawn in grey (black hides, white shows) → the way Проявка keeps masks: white with alpha. №222: «Правка словами»
   drew its oval / linear masks in opaque grey, so they showed everywhere. */
function maskGrayToAlpha(m){ const c=m.canvas, W=c.width, H=c.height, x=m.ctx, d=x.getImageData(0,0,W,H), p=d.data;
  for (let i=0;i<p.length;i+=4){ const v=Math.round((p[i]+p[i+1]+p[i+2])/3*p[i+3]/255); p[i]=p[i+1]=p[i+2]=255; p[i+3]=v; } x.putImageData(d,0,0); return m; }
