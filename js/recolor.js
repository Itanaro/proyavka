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
const rcKids=()=> rcAlive() ? doc.layers.filter(L=>L._rc && !isGroup(L) && isDesc(L,rcol.G)) : [];
const rcMasked=()=> rcAlive() ? doc.layers.filter(L=>L._rc && isDesc(L,rcol.G)) : []; // №241 + the «Кожа» group that carries the one skin mask
const rcMapFor=(L,P)=> L._rc==='skingrp' ? rcSkinAll(P) : L._rc==='skincb' ? null : P.maps[L._rc]; // the skin Curves keep a nearly white mask (skin without lips/nipples), so the lips' own Curves never stack on it

/* ---- panel ---- */
// №240 her Photoshop script «Кожа VEAS» (Кожа_афро.jsx): one fixed recipe over the skin mask — Curves RGB + Color Balance with Preserve Luminosity; hair untouched
const RC_AFRO={name:'Тёмная кожа', curve:[[0,0],[60,20],[128,60],[200,140],[255,232]], cb:{shadows:[12,0,-8], midtones:[16,-2,-14], highlights:[4,0,-4]}};
function rcPickPreset(){ const R=rcol; R.preset='afro'; R.slot=-1; R.tgt={}; R.from={};
  if (rcAlive() && !rcMasked().some(L=>L._rc==='skingrp')){ rcGo(true); return; } // a group from before №241 — mark again into the new layout
  if (rcAlive()) rcRefresh(true); rcBuild(); }
/* №241 her decision: the script itself, straight from «Фильтр» — the selection becomes the group's one mask, inside Curves + Color Balance of the script; no window, no types, no automatic skin search */
function afroApply(){
  if (!doc) return; if (!sel){ toast('Сначала выдели кожу героини (без волос и партнёра) — как для скрипта в Фотошопе',4000); return; }
  if (typeof settle==='function' && !settle()) return;
  const b=structSnap(), A=AL(), par=A ? (isGroup(A) && !A.collapsed ? A : A.parent) : null, idx = A ? (isGroup(A) && !A.collapsed ? doc.layers.indexOf(A) : doc.active+1) : doc.layers.length;
  const G=newGroup('Кожа VEAS'); G.blend='pass'; G.parent=par; G.mask=newMask(G,true); G.collapsed=false;
  const c=newAdj('curves','Тон кожи'); c.adj.rgb=RC_AFRO.curve.map(([i,o])=>({input:i, output:o})); c.parent=G; adjChanged(c);
  const t=v=>({cyanRed:v[0], magentaGreen:v[1], yellowBlue:v[2]}), cb=newAdj('balance','Подтон кожи');
  Object.assign(cb.adj, {shadows:t(RC_AFRO.cb.shadows), midtones:t(RC_AFRO.cb.midtones), highlights:t(RC_AFRO.cb.highlights), preserveLuminosity:true}); cb.parent=G; adjChanged(cb);
  doc.layers.splice(idx,0,c,cb,G); doc.active=doc.layers.indexOf(G); doc.editMask=false;
  const a=structSnap();
  pushHist({undo(){ structLoad(b); layersChanged(); requestRender(); }, redo(){ structLoad(a); layersChanged(); requestRender(); }, bytes: doc.w*doc.h*4});
  deselect(); thumbSoon(G); layersChanged(); requestRender(); markDirty();
  toast('Готово: группа «Кожа VEAS». Силу — непрозрачностью группы, край — кистью по её маске',3600); }
const rcBaseGet=()=>{ const t=localStorage.getItem(RC_KEY+'.base'), v = t===null||t==='' ? -1 : +t; return Number.isInteger(v)&&v>=0&&v<4 ? v : -1; }; // №239 who the heroine is now (her own type)
function rcOpen(){
  if (!doc) return;
  if (!rcol) rcol={G:null, parse:null, tgt:{}, from:{}, slot:-1, preset:'afro', base:rcBaseGet(), k:0.6, str:1, on:{skin:true, pink:true, hair:false}, pick:null, busy:false, adv:localStorage.getItem(RC_KEY+'.adv')==='1'}; // №241 her script is the main path, hair only when she turns it on
  if (!rcAlive()){ const L=AL(), G=isGroup(L)&&L._rcG ? L : L&&L.parent&&L.parent._rcG ? L.parent : null; // she picked an older «✦ Перекраска» group — continue it
    rcol.G=G; if (G && G._rcState) Object.assign(rcol, JSON.parse(JSON.stringify(G._rcState))); }
  rcBuild(); $('#rcbar').hidden=false; dockPlace($('#rcbar'));
}
function rcClose(){ if (!rcol) return; rcol.pick=null; $('#rcbar').hidden=true; updateCursor(); }
function rcSwatch(st){ if (!st) return null; const m=RC_P.indexOf(0.5), c=[0,1,2].map(i=>Math.round(st.q[i][m])); return 'rgb('+c.join(',')+')'; }
function rcBuild(){
  const R=rcol, box=$('#rcbar'); if (!R) return; box.textContent=''; const alive=rcAlive(); updateCursor(); requestRender();
  const btn=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if (cls) b.className=cls; b.disabled=!!R.busy; return b; };
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Перекрасить героиню <span></span>';
  head.lastChild.textContent = R.busy ? R.busy : R.pick==='hairtap' ? 'тапай по волосам · Alt+тап — убрать лишнее' : R.pick ? 'тапни по картинке — возьму цвет: '+RC_ZONES.find(z=>z[0]===R.pick)[1].toLowerCase() : alive ? 'группа «'+R.G.name.replace(/^✦\s*/,'')+'»' : 'кожа и волосы в цвет другого типа';
  box.append(head);
  { const b=btn('✦ '+RC_AFRO.name+' (как в ФШ)',()=>rcPickPreset()); b.className='rct rcpre'+(R.preset==='afro'?' on':'');
    b.title='Твой скрипт «Кожа VEAS» из Фотошопа: Кривые RGB (0·0, 60·20, 128·60, 200·140, 255·232) и Цветовой баланс с сохранением светимости (тени +12 0 −8, средние +16 −2 −14, света +4 0 −4) под одной маской кожи. Волосы не трогает, типы не нужны. Насколько темнее — ползунок «Сила»';
    const w=document.createElement('div'); w.className='rctypes'; b.style.gridColumn='1 / -1'; w.append(b); box.append(w); }
  { const t=btn((R.adv?'▾':'▸')+' Типы и пипетка (дополнительно)',()=>{ R.adv=!R.adv; try{ localStorage.setItem(RC_KEY+'.adv', R.adv?'1':'0'); }catch(_){ } rcBuild(); },'rcadv'); box.append(t); }
  // types 1…4
  const types=rcTypes(), tr=document.createElement('div'); tr.className='rctypes'; const adv=R.adv;
  types.forEach((t,i)=>{ const b=btn('',()=>rcPickType(i)); b.className='rct'+(R.slot===i?' on':'')+(t?'':' empty');
    const sw=document.createElement('i'); for (const z of ['skin','hair']){ const s=document.createElement('b'); const c=t&&rcSwatch(t.zones[z]); if (c) s.style.background=c; sw.append(s); }
    const old = !!(t && t.zones && t.zones.skin && !t.zones.skin.lab); // №228 remembered before №227 — the sample may hold background and clothes
    const nm=document.createElement('span'); nm.textContent = t ? (old?'⚠ ':'')+(t.name||('Тип '+(i+1))) : 'Тип '+(i+1)+' · пусто'; b.append(sw,nm);
    b.title = !t ? 'Пусто — открой кадр с этой героиней и нажми «Запомнить как тип»' : old ? 'Запомнен старой версией — в образец мог попасть фон и одежда. Открой эталон и «Запомнить как тип…» в этот же номер' : 'Взять цвет этого типа';
    tr.append(b); });
  if (adv) box.append(tr);
  if (adv){ const br=document.createElement('div'); br.className='er rcbase'; const lb=document.createElement('label'); lb.textContent='Она сейчас'; br.append(lb);
    const m=document.createElement('div'); m.className='rczm';
    const pickB=i=>{ R.base=i; try{ localStorage.setItem(RC_KEY+'.base', String(i)); }catch(_){ } if (rcAlive()) rcRefresh(true); rcBuild(); };
    const b0=btn('—',()=>pickB(-1),'chk'+(R.base<0?' on':'')); b0.title='Не знаю — беру цвет образца как есть (свет кадра и образца должен быть похож)'; m.append(b0);
    types.forEach((t,i)=>{ const b=btn(String(i+1),()=>pickB(i),'chk'+(R.base===i?' on':'')); if (!t) b.disabled=true; b.title = t ? 'Сейчас она — '+(t.name||('Тип '+(i+1)))+': перекраска возьмёт разницу между её типом и нужным, свет кадра не мешает' : 'Тип '+(i+1)+' пустой'; m.append(b); });
    br.append(m); const v=document.createElement('span'); v.className='v'; const bt=R.base>=0&&types[R.base]; v.textContent = bt ? (bt.name||('Тип '+(R.base+1))) : ''; br.append(v);
    br.title='Её родной тип в этом кадре. С ним перекраска переносит разницу «её тип → нужный тип» (как ретушёр: темнее во столько-то раз, теплее на столько-то), а не цвет образца напрямую — образец и кадр могут быть сняты при разном свете';
    box.append(br); }
  // zones
  if (adv) for (const [z,nm] of RC_ZONES){ const r=document.createElement('div'); r.className='er rcz';
    const lb=document.createElement('label'); lb.textContent=nm; r.append(lb);
    const mid=document.createElement('div'); mid.className='rczm';
    const on=btn(R.on[z]?'вкл':'выкл',()=>{ R.on[z]=!R.on[z]; rcRefresh(true); rcBuild(); },'chk'+(R.on[z]?' on':''));
    const pk=btn('Пипетка',()=>{ R.pick = R.pick===z ? null : z; rcBuild(); },'chk pk'+(R.pick===z?' on':'')); pk.title='Взять цвет зоны с куска картинки (можно с рефа рядом с героиней)';
    const sw=document.createElement('span'); sw.className='rcsw'; const c=rcSwatch(R.tgt[z]); if (c) sw.style.background=c; else sw.classList.add('none');
    mid.append(on,pk);
    if (z==='hair' && alive){ const ht=btn('Тап',()=>{ R.pick = R.pick==='hairtap' ? null : 'hairtap'; rcBuild(); },'chk pk'+(R.pick==='hairtap'?' on':'')); ht.title='Показать волосы тапами по ним (Alt+тап — убрать лишнее): нейросеть выделит пряди, кожа подстроится'; mid.append(ht); }
    mid.append(sw); r.append(mid);
    const v=document.createElement('span'); v.className='v'; v.textContent = R.from[z]||(z==='pink'&&R.tgt.skin?'как кожа':'—'); r.append(v);
    box.append(r); }
  // sliders
  const sl=(label,get,set,end)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label;
    const show=()=>{ r.lastChild.textContent=Math.round(get()*100)+'%'; };
    hslider(r.children[1], {min:0, max:1, get, set:x=>{ set(x); show(); }, start:()=>{ if (rcAlive() && !R._snap0) R._snap0=rcSnap(); }, end}); show(); box.append(r); };
  if (adv) sl('Светлота образца', ()=>R.k, x=>{ R.k=x; rcRefresh(false); }, ()=>rcRefresh(true));
  sl('Сила', ()=>R.str, x=>{ R.str=x; if (rcAlive()){ R.G.opacity=x; requestRender(); } }, ()=>rcRefresh(true));
  if (!R.busy){ const g=document.createElement('div'); g.className='gh';
    g.textContent = alive ? 'Как в твоём скрипте: группа «Кожа» с одной маской на всю кожу — край правь кистью только по ней. Внутри — Кривые и Цветовой баланс.'
      : 'Маска кожи — героиня целиком без волос, одним куском. '+(sel?'Есть выделение — героиню ищу внутри него, можно обводить свободно.':'Без выделения сама возьму «Выделить объект»; если в кадре двое — обведи героиню лассо.')+' Насколько темнее — «Сила».';
    box.append(g); }
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  if (adv) foot.append(btn('Запомнить как тип…', rcRemember));
  if (alive) foot.append(btn('Разметить заново', ()=>rcGo(true)));
  foot.append(sp, btn('Закрыть', rcClose));
  if (!alive) foot.append(btn('✦ Перекрасить', ()=>rcGo(false), 'pri'));
  box.append(foot);
}
function rcPickType(i){ const R=rcol, t=rcTypes()[i];
  if (!t){ toast('Тип '+(i+1)+' пустой: открой кадр с этой героиней, выдели её и нажми «Запомнить как тип…»',4200); return; }
  R.slot=i; R.preset=null; const nm=t.name||('Тип '+(i+1)); for (const [z] of RC_ZONES){ R.tgt[z]=t.zones[z]||null; R.from[z]=t.zones[z]?nm:''; }
  if (rcAlive()) rcRefresh(true); rcBuild(); }

/* ---- the eyedropper: a patch around the tap → that zone's target tones ---- */
function rcPickAt(dx,dy,alt){ const R=rcol; if (R.pick==='hairtap'){ rcHairTap(dx,dy,!!alt); return; } const z=R.pick; R.pick=null; if (!doc) return;
  const r0=Math.max(6, Math.round(Math.min(doc.w,doc.h)*0.02)), r=clipRect(dx-r0, dy-r0, 2*r0, 2*r0); if (!r.w||!r.h){ rcBuild(); return; }
  const W=Math.min(r.w,96), H=Math.min(r.h,96), c=regionImage(r, W, H, rcAlive()?[R.G]:[]), d=ctx2(c,{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const m=new Float32Array(W*H).fill(1), st=rcStats(d, m, W*H, 0.5);
  if (!st){ toast('Не взяла цвет — попробуй ещё раз',2000); rcBuild(); return; }
  R.tgt[z]=st; R.from[z]='пипетка'; R.slot=-1; if (R.preset){ R.preset=null; for (const [q] of RC_ZONES) if (q!==z && R.from[q]!=='пипетка'){ R.tgt[q]=null; R.from[q]=''; } } if (rcAlive()) rcRefresh(true); rcBuild(); toast('Цвет взят: '+RC_ZONES.find(q=>q[0]===z)[1].toLowerCase(),1300); }

/* ---- colour maths: sRGB ↔ Lab ---- */
const RC_LIN=(()=>{ const t=new Float32Array(256); for (let v=0;v<256;v++){ const c=v/255; t[v]=c<=0.04045 ? c/12.92 : Math.pow((c+0.055)/1.055,2.4); } return t; })();
const rcF=t=>t>0.008856?Math.cbrt(t):7.787*t+16/116;
function rcToLab(r,g,b,o,j){ const R_=RC_LIN[r], G_=RC_LIN[g], B_=RC_LIN[b];
  const fx=rcF((0.4124*R_+0.3576*G_+0.1805*B_)/0.9505), fy=rcF(0.2126*R_+0.7152*G_+0.0722*B_), fz=rcF((0.0193*R_+0.1192*G_+0.9505*B_)/1.089);
  o[j]=116*fy-16; o[j+1]=500*(fx-fy); o[j+2]=200*(fy-fz); }
function rcFromLab(L,a,b,o){ const fy=(L+16)/116, fx=fy+a/500, fz=fy-b/200, inv=t=>{ const t3=t*t*t; return t3>0.008856 ? t3 : (t-16/116)/7.787; };
  const X=inv(fx)*0.9505, Y=inv(fy), Z=inv(fz)*1.089;
  const r= 3.2406*X-1.5372*Y-0.4986*Z, g=-0.9689*X+1.8758*Y+0.0415*Z, bb=0.0557*X-0.2040*Y+1.0570*Z, gm=v=>255*(v<=0.0031308 ? 12.92*Math.max(0,v) : 1.055*Math.pow(v,1/2.4)-0.055);
  o[0]=clamp(gm(r),0,255); o[1]=clamp(gm(g),0,255); o[2]=clamp(gm(bb),0,255); return o; }

/* ---- statistics of a zone: quantiles of R, G, B (for the curve points) and its typical colour in Lab (trimmed mean) ---- */
function rcStats(px, m, N, thr){
  const h=[new Float64Array(256),new Float64Array(256),new Float64Array(256)]; let n=0, wsum=0;
  for (let i=0;i<N;i++){ const w=m[i]; if (w<thr) continue; const j=i*4; h[0][px[j]]+=w; h[1][px[j+1]]+=w; h[2][px[j+2]]+=w; wsum+=w; n++; }
  if (n<60) return null;
  const q=h.map(H=>{ const out=[]; let acc=0, k=0; for (let v=0; v<256 && k<RC_P.length; v++){ const nx=acc+H[v];
      while (k<RC_P.length && nx>=RC_P[k]*wsum){ const f=H[v]>0 ? (RC_P[k]*wsum-acc)/H[v] : 0; out.push(v-0.5+f); k++; } acc=nx; }
    while (out.length<RC_P.length) out.push(255); return out.map(x=>Math.round(clamp(x,0,255)*10)/10); });
  const st=Math.max(1, Math.floor(n/60000)), L=[]; let c=0; const t=[0,0,0];
  for (let i=0;i<N;i++){ if (m[i]<thr) continue; if ((c++)%st) continue; const j=i*4; rcToLab(px[j],px[j+1],px[j+2],t,0); L.push(t[0],t[1],t[2]); }
  const lab=rcTrim(L); return {q, n, lab, v:2}; }
function rcTrim(L){ const n=L.length/3, mean=(skip)=>{ const m=[0,0,0]; let k=0; for (let i=0;i<n;i++){ if (skip&&skip(i)) continue; m[0]+=L[i*3]; m[1]+=L[i*3+1]; m[2]+=L[i*3+2]; k++; } return k ? m.map(v=>v/k) : m; };
  const m0=mean(), sd=[0,0,0]; for (let i=0;i<n;i++) for (let c=0;c<3;c++) sd[c]+=(L[i*3+c]-m0[c])**2; for (let c=0;c<3;c++) sd[c]=Math.sqrt(sd[c]/Math.max(1,n))+0.5;
  const m1=mean(i=>[0,1,2].some(c=>Math.abs(L[i*3+c]-m0[c])>2.2*sd[c])); return m1.map(v=>Math.round(v*100)/100); }
function rcLabOf(st){ if (!st) return null; if (st.lab) return st.lab; const md=RC_P.indexOf(0.5), o=[0,0,0]; rcToLab(...[0,1,2].map(c=>Math.round(st.q[c][md])), o, 0); return o; } // types saved before №227
const rcLum=c=>0.299*c[0]+0.587*c[1]+0.114*c[2];
function rcPts(xs, ys){ // control points → a calm monotone curve (no tearing of texture and grain)
  const X=[], Y=[]; xs.forEach((x,i)=>{ if (X.length && x<X[X.length-1]+3) return; X.push(x); Y.push(ys[i]); });
  const mid=X.length>>1;
  for (let i=mid+1;i<X.length;i++){ const dx=X[i]-X[i-1]; Y[i]=clamp(Y[i], Y[i-1]+0.3*dx, Y[i-1]+3.5*dx); }
  for (let i=mid-1;i>=0;i--){ const dx=X[i+1]-X[i]; Y[i]=clamp(Y[i], Y[i+1]-3.5*dx, Y[i+1]-0.3*dx); }
  const n=X.length, P=[];
  if (n>=2){ const s0=clamp((Y[1]-Y[0])/Math.max(1,X[1]-X[0]),0.5,2), s1=clamp((Y[n-1]-Y[n-2])/Math.max(1,X[n-1]-X[n-2]),0.5,2);
    if (X[0]>2) P.push([0, clamp(Y[0]-X[0]*s0,0,255)]);
    for (let i=0;i<n;i++) P.push([X[i], clamp(Y[i],0,255)]);
    if (X[n-1]<253) P.push([255, clamp(Y[n-1]+(255-X[n-1])*s1,0,255)]); }
  const m=new Map(); for (const [a,b] of P) m.set(Math.round(a), Math.round(b));
  let pts=[...m].sort((a,b)=>a[0]-b[0]).map(([input,output])=>({input,output}));
  if (pts.length<2) pts=[{input:0,output:0},{input:255,output:255}];
  return pts.slice(0,14); }
function rcSamp(px, m, N){ // ≤ 50 000 pixels of the zone: their RGB and Lab, for fitting the curves
  let n=0; for (let i=0;i<N;i++) if (m[i]>=0.5) n++; if (n<60) return null;
  const st=Math.max(1, Math.floor(n/50000)), k=Math.ceil(n/st), rgb=new Uint8Array(k*3), lab=new Float32Array(k*3), w=new Float32Array(k); let c=0, o=0;
  for (let i=0;i<N && o<k;i++){ if (m[i]<0.5) continue; if ((c++)%st) continue; const j=i*4; rgb[o*3]=px[j]; rgb[o*3+1]=px[j+1]; rgb[o*3+2]=px[j+2]; rcToLab(px[j],px[j+1],px[j+2],lab,o*3); w[o]=m[i]; o++; }
  return {rgb, lab, w, n:o}; }
/* №227 the transfer a retoucher would do: move the zone's typical colour onto the type's (Lab: a, b shifted; lightness scaled
   by «Светлота образца»), every pixel keeps its own difference from the typical colour — light, shade, warm rim light and
   reflections stay. The per-pixel result is then fitted with three RGB curves (red, green, blue), so it stays an
   ordinary, editable Curves layer. */
function rcFit(sm, S, T, k){
  const ls=rcLabOf(S), lt=rcLabOf(T), f=Math.pow(Math.max(4,lt[0])/Math.max(4,ls[0]), k), da=lt[1]-ls[1], db=lt[2]-ls[2];
  const sum=[new Float64Array(256),new Float64Array(256),new Float64Array(256)], cnt=[new Float64Array(256),new Float64Array(256),new Float64Array(256)], o=[0,0,0];
  for (let i=0;i<sm.n;i++){ const L=sm.lab[i*3], s=clamp(Math.sqrt(Math.max(1,L)/Math.max(4,ls[0])),0.35,1.3), w=sm.w[i];
    rcFromLab(clamp(L*f,0,100), sm.lab[i*3+1]+da*s, sm.lab[i*3+2]+db*s, o);
    for (let c=0;c<3;c++){ const x=sm.rgb[i*3+c]; sum[c][x]+=w*o[c]; cnt[c][x]+=w; } }
  const out={};
  ['red','green','blue'].forEach((ch,c)=>{ const xs=S.q[c], ys=xs.map((x,i)=>{ const h=Math.max(3, ((xs[Math.min(8,i+1)]-xs[Math.max(0,i-1)])/4)|0); let a=0, b=0;
      for (let v=Math.max(0,Math.round(x)-h); v<=Math.min(255,Math.round(x)+h); v++){ a+=sum[c][v]; b+=cnt[c][v]; }
      return b>0 ? a/b : x; });
    out[ch]=rcPts(xs, ys); });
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
      acc.bg[j]+=w*P(0); acc.cloth[j]+=w*(P(4)+P(5)); acc.hair[j]+=w*P(1); acc.skin[j]+=w*(P(2)+P(3)); acc.face[j]+=w*P(3); acc.w[j]+=w; } } }
async function rcParse(){
  const R=rcol, hide=rcAlive()?[R.G]:[];
  // №223 the heroine's silhouette comes first: her selection, or «Выделить объект» (BiRefNet on the PC) — the small
  // network alone missed whole legs and arms on full-body frames and found nobody on dark ones
  const own=!!sel; // №239 her own selection is a loose lasso «around her» — inside it the person is found again, the sofa and the wall stay out
  if (!sel){ const was=hide.map(L=>L.visible); hide.forEach(L=>L.visible=false);
    try{ await selectSubject(); } finally{ hide.forEach((L,i)=>L.visible=was[i]); requestRender(); }
    if (!sel){ busy(false); return null; } }
  const reg = sel.box && sel.box.w>8 && sel.box.h>8 ? regionFor(sel.box, 0.02) : {x:0,y:0,w:doc.w,h:doc.h};
  const k=Math.min(1, 1280/Math.max(reg.w,reg.h)), W=Math.max(16,Math.round(reg.w*k)), H=Math.max(16,Math.round(reg.h*k)), N=W*H;
  const img=regionImage(reg, W, H, hide), px=ctx2(img,{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const sm=new Float32Array(N); { const c=mk(W,H), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(sel.mask, reg.x,reg.y,reg.w,reg.h, 0,0,W,H);
    const d=x.getImageData(0,0,W,H).data; for (let i=0;i<N;i++) sm[i]=d[i*4+3]/255; }
  if (own){ busy(true,'Ищу героиню в выделении…'); await nextFrame();
    try{ const sj=await rcSubjectOf(img, sm, W, H); if (sj){ let s0=0, s1=0; for (let i=0;i<N;i++){ s0+=sm[i]; s1+=sm[i]*sj[i]; }
        if (s1>0.05*s0) for (let i=0;i<N;i++) sm[i]*=rcS(0.05,0.3,sj[i]); } }
    catch(e){ console.warn('rc subject', e); } }
  let bx0=W,by0=H,bx1=-1,by1=-1; for (let y=0;y<H;y++) for (let x=0;x<W;x++) if (sm[y*W+x]>0.4){ if(x<bx0)bx0=x; if(x>bx1)bx1=x; if(y<by0)by0=y; if(y>by1)by1=y; }
  if (bx1<0){ busy(false); return null; }
  const sess=await rcNet(); busy(true,'Размечаю кожу и волосы…'); await nextFrame();
  const acc={W,H, bg:new Float32Array(N), cloth:new Float32Array(N), hair:new Float32Array(N), skin:new Float32Array(N), face:new Float32Array(N), w:new Float32Array(N)};
  rcAccum(acc, await rcTile(sess, img, 0,0,W,H), W, 0,0,W,H, 0.25);
  { const pw=(bx1-bx0+1), ph=(by1-by0+1), m=0.06*Math.max(pw,ph); bx0=Math.max(0,bx0-m); by0=Math.max(0,by0-m); bx1=Math.min(W,bx1+1+m); by1=Math.min(H,by1+1+m); }
  const bw=bx1-bx0, bh=by1-by0, lg=Math.max(bw,bh), sh=Math.min(bw,bh);
  let n=Math.max(1, Math.ceil(lg/(sh*0.9)-0.15)), len=sh; if (n>5){ n=5; len=Math.min(lg, sh*1.5); } if (n===1) len=lg;
  for (let i=0;i<n;i++){ const off = n===1 ? 0 : (lg-len)*i/(n-1);
    const t = bw>=bh ? [bx0+off, by0, len, bh] : [bx0, by0+off, bw, len];
    busy(true,'Размечаю кожу и волосы… '+(i+1)+' из '+n); await nextFrame();
    rcAccum(acc, await rcTile(sess, img, ...t), W, ...t, 1); }
  busy(true,'Уточняю края…'); await nextFrame();
  const P=rcZones(px, sm, acc, W, H); busy(false);
  return Object.assign({reg, W, H, px, sm}, P);
}
async function rcSubjectOf(img, sm, W, H){ // the people in the region (her loose lasso cuts off the partner): BiRefNet on the PC, else the device model; → 0..1 at W×H
  const c=img;
  const out=new Float32Array(W*H), back=(src,sw,sh)=>{ const o=mk(W,H), ox=ctx2(o,{willReadFrequently:true}); ox.imageSmoothingQuality='high'; ox.drawImage(src,0,0,sw,sh,0,0,W,H); const q=ox.getImageData(0,0,W,H).data; for (let i=0;i<W*H;i++) out[i]=q[i*4]/255; return out; };
  const st=typeof PC!=='undefined' && PC.caps && PC.caps.subject;
  if (st && st.status!=='error' && st.status!=='downloading' && await pcML()){
    try{ const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.95)), ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),240000); let r;
      try{ r=await fetch(sdBase()+'/proyavka/subject',{method:'POST', headers:{'Content-Type':'image/jpeg'}, body:blob, signal:ctl.signal}); } finally{ clearTimeout(T); }
      if (r.ok){ const bm=await createImageBitmap(await r.blob()); back(bm, bm.width, bm.height); bm.close&&bm.close(); return out; } }
    catch(e){ console.warn('rc pc subject', e); } }
  const sess=await loadSeg(), n=SEG_SIZE, s=mk(n,n), sx=ctx2(s,{willReadFrequently:true}); sx.imageSmoothingQuality='high'; sx.drawImage(c,0,0,n,n);
  const p=sx.getImageData(0,0,n,n).data, inp=new Float32Array(3*n*n); for (let i=0,j=0;i<n*n;i++,j+=4){ inp[i]=p[j]/255-.5; inp[i+n*n]=p[j+1]/255-.5; inp[i+2*n*n]=p[j+2]/255-.5; }
  const res=await sess.run({[sess.inputNames[0]]: new ort.Tensor('float32',inp,[1,3,n,n])}), y=res[sess.outputNames[0]].data; let mn=Infinity, mx=-Infinity; for (let i=0;i<n*n;i++){ if(y[i]<mn)mn=y[i]; if(y[i]>mx)mx=y[i]; }
  if (!(mx>mn)) return null; const od=sx.createImageData(n,n); for (let i=0;i<n*n;i++){ const v=(y[i]-mn)/(mx-mn)*255; od.data[i*4]=od.data[i*4+1]=od.data[i*4+2]=v; od.data[i*4+3]=255; } sx.putImageData(od,0,0);
  return back(s, n, n); }
function rcLab(px, N){ const lin=new Float32Array(256); for (let v=0;v<256;v++){ const c=v/255; lin[v]=c<=0.04045 ? c/12.92 : Math.pow((c+0.055)/1.055,2.4); }
  const f=t=>t>0.008856?Math.cbrt(t):7.787*t+16/116, o=new Float32Array(N*3);
  for (let i=0;i<N;i++){ const j=i*4, R_=lin[px[j]], G_=lin[px[j+1]], B_=lin[px[j+2]];
    const fx=f((0.4124*R_+0.3576*G_+0.1805*B_)/0.9505), fy=f(0.2126*R_+0.7152*G_+0.0722*B_), fz=f((0.0193*R_+0.1192*G_+0.9505*B_)/1.089);
    o[i*3]=116*fy-16; o[i*3+1]=500*(fx-fy); o[i*3+2]=200*(fy-fz); } return o; }
function rcFeat(lab, N){ // for the colour models: shading moves lightness and shrinks colour — weigh L little, colour relative to L
  const o=new Float32Array(N*3); for (let i=0;i<N;i++){ const L=lab[i*3], k=50/Math.max(18,L); o[i*3]=L*0.15; o[i*3+1]=lab[i*3+1]*k; o[i*3+2]=lab[i*3+2]*k; } return o; }
function rcGauss(lab, idx){ // mean and inverse covariance of (L, a, b) over the seed pixels (every k-th, ≤ 40 000)
  const st=Math.max(1, Math.floor(idx.length/40000)), m=[0,0,0], C=[0,0,0,0,0,0,0,0,0]; let n=0;
  for (let q=0;q<idx.length;q+=st){ const i=idx[q]*3; m[0]+=lab[i]; m[1]+=lab[i+1]; m[2]+=lab[i+2]; n++; } m[0]/=n; m[1]/=n; m[2]/=n;
  for (let q=0;q<idx.length;q+=st){ const i=idx[q]*3, d=[lab[i]-m[0],lab[i+1]-m[1],lab[i+2]-m[2]]; for (let r=0;r<3;r++) for (let c=0;c<3;c++) C[r*3+c]+=d[r]*d[c]; }
  for (let t=0;t<9;t++) C[t]/=n; C[0]+=1; C[4]+=4; C[8]+=4; // never trust a too-narrow model
  const [a,b,c,d,e,f,g,h,k]=C, A=e*k-f*h, B=-(d*k-f*g), Cc=d*h-e*g, det=a*A+b*B+c*Cc;
  const inv=[A,-(b*k-c*h),b*f-c*e, B,a*k-c*g,-(a*f-c*d), Cc,-(a*h-b*g),a*e-b*d].map(v=>v/det);
  return {m, inv, d2(i){ const x=lab[i*3]-m[0], y=lab[i*3+1]-m[1], z=lab[i*3+2]-m[2];
    return x*(inv[0]*x+inv[1]*y+inv[2]*z)+y*(inv[3]*x+inv[4]*y+inv[5]*z)+z*(inv[6]*x+inv[7]*y+inv[8]*z); }}; }
const rcS=(a,b,x)=>{ const t=clamp((x-a)/(b-a),0,1); return t*t*(3-2*t); };
function rcZones(px, sm, acc, W, H){ // №227 inside her silhouette everything is skin except hair and what clearly is not skin-coloured
  const N=W*H, lab=rcLab(px,N), gray=new Float32Array(N); for (let i=0;i<N;i++){ const j=i*4; gray[i]=(0.299*px[j]+0.587*px[j+1]+0.114*px[j+2])/255; }
  const r=Math.max(2, Math.round(Math.max(W,H)*0.004)), eps=1.5e-3;
  const net=k=>{ const o=new Float32Array(N); for (let i=0;i<N;i++) o[i]=acc.w[i]>0 ? acc[k][i]/acc.w[i] : 0; return o; };
  const nHair=net('hair'), nCloth=net('cloth'), ft=rcFeat(lab,N);
  // skin colour model: the silhouette without hair, then again without the outliers (nails, metal, fabric)
  // start from where the network is sure it sees skin (a clothed half must not dilute the model), else the whole silhouette; then grow over the silhouette by colour
  const nSkin=net('skin'), body=[]; for (let i=0;i<N;i++) if (sm[i]>0.8 && nHair[i]<0.3) body.push(i);
  const sure=body.filter(i=>nSkin[i]>0.5), mn=Math.min(150, Math.max(40, body.length>>5));
  let gS = sure.length>=mn ? rcGauss(ft, sure) : body.length>=mn ? rcGauss(ft, body) : null;
  for (let it=0; gS && it<2; it++){ const s2=body.filter(i=>gS.d2(i)<6); if (s2.length>=mn) gS=rcGauss(ft, s2); }
  const hSeed=[]; for (let i=0;i<N;i++) if (sm[i]>0.8 && nHair[i]>0.6) hSeed.push(i);
  const gH = hSeed.length>=150 ? rcGauss(ft, hSeed) : null;
  // hair: the network, plus pixels of hair colour right next to it (backlit curls), unless they look more like skin
  const near=rcBox(nHair, W,H, Math.max(3, Math.round(Math.max(W,H)*0.03)));
  const hair0=new Float32Array(N), keep=new Float32Array(N);
  for (let i=0;i<N;i++){ if (sm[i]<0.02) continue;
    const dS = gS ? gS.d2(i) : 0, dH = gH ? gH.d2(i) : 99;
    let h=nHair[i]; // №241 no growth by colour: a blonde's hair is skin-coloured in warm light and ate her shoulders
    hair0[i]=h*sm[i];
    keep[i]=(1-rcS(14,30,dS))*(1-0.9*rcS(0.6,0.9,nCloth[i])*rcS(6,12,dS)); }
  const hair=rcGuided(gray, hair0, W,H, r, eps); for (let i=0;i<N;i++) hair[i]=rcS(0.2,0.8,hair[i])*sm[i];
  let kp=rcGuided(gray, keep, W,H, r, eps); const fill=rcBox(kp, W,H, 2*r); // solid skin: small holes close
  const skinBase=new Float32Array(N); for (let i=0;i<N;i++) skinBase[i]=Math.max(rcS(0.3,0.7,kp[i]), rcS(0.7,0.92,fill[i]))*sm[i];
  // lips and nipples: redder than the skin around them and not brighter (backlit rims are red and bright)
  const sk=new Float32Array(N), Lk=new Float32Array(N); for (let i=0;i<N;i++){ const v=skinBase[i]*(1-hair[i]); sk[i]=v; Lk[i]=v*lab[i*3]; }
  let sa=0, sa2=0, sw=0; for (let i=0;i<N;i++){ if (sk[i]>0.6){ const a=lab[i*3+1]; sa+=a; sa2+=a*a; sw++; } }
  let pinkRaw=new Float32Array(N);
  if (sw>200){ const ma=sa/sw, sd=Math.max(2, Math.sqrt(Math.max(0, sa2/sw-ma*ma))), R2=Math.max(4, Math.round(Math.max(W,H)*0.02)), bs=rcBox(sk,W,H,R2), bl=rcBox(Lk,W,H,R2);
    for (let i=0;i<N;i++){ if (sk[i]<0.15) continue; const loc=bs[i]>0.05 ? bl[i]/bs[i] : lab[i*3];
      pinkRaw[i]=rcS(1.3,2.4,(lab[i*3+1]-ma)/sd)*rcS(8,-2,lab[i*3]-loc); }
    pinkRaw=rcGuided(gray, rcBox(pinkRaw,W,H,1), W,H, Math.max(1,r>>1), eps); for (let i=0;i<N;i++) pinkRaw[i]=clamp(pinkRaw[i]*1.25,0,1); }
  return rcCompose({skinBase, pinkRaw, maps:{hair}}, px, W, H);
}
function rcCompose(P, px, W, H){ // hair → skin and lips/nipples around it; stats of every zone
  const N=W*H, hair=P.maps.hair, skin=new Float32Array(N), pink=new Float32Array(N);
  for (let i=0;i<N;i++){ const s=P.skinBase[i]*(1-hair[i]); pink[i]=P.pinkRaw[i]*Math.min(1,s*1.4); skin[i]=s*(1-pink[i]); }
  P.maps={skin, pink, hair}; P.stats={}; P.samp={};
  for (const [z] of RC_ZONES) P.stats[z]=rcStats(px, P.maps[z], N, 0.6);
  return P; }
const rcSkinAll=P=>{ const a=P.maps.skin, b=P.maps.pink, o=new Float32Array(a.length); for (let i=0;i<a.length;i++) o[i]=Math.min(1,a[i]+(b?b[i]:0)); return o; };
function rcMaskOf(map, P){ // work-size zone → full-size layer mask
  const c=mk(P.W,P.H), x=ctx2(c), id=x.createImageData(P.W,P.H);
  for (let i=0;i<P.W*P.H;i++){ const j=i*4; id.data[j]=id.data[j+1]=id.data[j+2]=255; id.data[j+3]=Math.round(map[i]*255); } x.putImageData(id,0,0); // masks are white × alpha
  const m=mk(doc.w,doc.h), mx=ctx2(m); mx.imageSmoothingQuality='high'; mx.drawImage(c, P.reg.x,P.reg.y,P.reg.w,P.reg.h);
  return {canvas:m, ctx:mx, enabled:true}; }

/* ---- curves on the layers; one undo per change ---- */
const rcSampOf=z=>{ const P=rcol.parse; P.samp=P.samp||{}; if (!(z in P.samp)) P.samp[z]=rcSamp(P.px, P.maps[z], P.W*P.H); return P.samp[z]; };
const rcSnap=()=>JSON.stringify(rcKids().map(L=>({adj:L.adj, v:L.visible})).concat([{o:rcol.G?rcol.G.opacity:1}]));
function rcRefresh(commit){ const R=rcol; if (!rcAlive() || !R.parse) return; const before=R._snap0 || rcSnap();
  for (const L of rcKids()){ const z=L._rc;
    if (z==='skincb'){ const a=adjDefaults('balance'), on=R.preset==='afro'; if (on){ const t=v=>({cyanRed:v[0], magentaGreen:v[1], yellowBlue:v[2]}); a.shadows=t(RC_AFRO.cb.shadows); a.midtones=t(RC_AFRO.cb.midtones); a.highlights=t(RC_AFRO.cb.highlights); a.preserveLuminosity=true; }
      L.adj=a; L.visible=!!(on && R.on.skin && R.parse.stats.skin); adjChanged(L); continue; }
    if (R.preset==='afro'){ const a=adjDefaults('curves'); if (z!=='hair') a.rgb=RC_AFRO.curve.map(([i,o])=>({input:i, output:o})); L.adj=a; L.visible=z!=='hair' && !!(R.on[z==='pink'?'pink':'skin'] && R.parse.stats[z]); adjChanged(L); continue; }
    const own=!!(R.parse.stats[z] && R.tgt[z]), q = own || z!=='pink' ? z : 'skin'; // lips and nipples without their own sample follow the skin
    const Sz=R.parse.stats[q], T=R.tgt[q];
    const B = R.base>=0 && R.from[q]!=='пипетка' ? (rcTypes()[R.base]||{zones:{}}).zones[q] : null; // №239 relative: her type → the wanted type, on top of this frame's light
    let Te=T, k=R.k; if (B && T && Sz){ const ls=rcLabOf(Sz), lt=rcLabOf(T), lb=rcLabOf(B), kk=Math.min(1.5, R.k/0.6);
      Te={lab:[clamp(ls[0]*Math.pow(Math.max(4,lt[0])/Math.max(4,lb[0]), kk),0,100), ls[1]+lt[1]-lb[1], ls[2]+lt[2]-lb[2]]}; k=1; }
    const sp=Sz && T ? rcSampOf(q) : null, a=adjDefaults('curves'); if (sp) Object.assign(a, rcFit(sp, Sz, Te, k)); L.adj=a; L.visible=!!(R.on[z] && Sz && T); adjChanged(L); }
  R.G.opacity=R.str; R.G._rcState=rcState(); requestRender();
  if (!commit){ R._snap0=before; return; }
  R._snap0=null; const after=rcSnap(); if (after===before) return; const G=R.G, kids=rcKids();
  const set=s=>{ const o=JSON.parse(s); kids.forEach((L,i)=>{ L.adj=o[i].adj; L.visible=o[i].v; adjChanged(L); }); G.opacity=o[o.length-1].o; layersChanged(); requestRender(); };
  pushHist({undo(){ set(before); }, redo(){ set(after); }}); layersChanged(); markDirty(); }
const rcState=()=>{ const R=rcol; return JSON.parse(JSON.stringify({tgt:R.tgt, from:R.from, slot:R.slot, preset:R.preset||null, base:R.base, k:R.k, str:R.str, on:R.on, parse:null})); };

/* ---- one press: mark the zones → group of three Curves layers ---- */
async function rcGo(again){
  const R=rcol; if (!doc || !R || R.busy) return;
  if (!R.preset && !R.tgt.skin && !R.tgt.hair && !R.tgt.pink){ toast('Выбери тип героини или возьми цвет пипеткой',2600); return; }
  R.busy='размечаю…'; rcBuild(); let P=null;
  try{ P=await rcParse(); }
  catch(e){ busy(false); R.busy=false; rcBuild(); if (e.message!=='cancel'){ console.error(e); toast('Разметка не получилась: '+(e.message||'ошибка'),4500); } return; }
  R.busy=false; if (rcol!==R || !doc) return;
  if (!P){ rcBuild(); toast(sel ? 'В выделении не нашла человека' : 'Не нашла в кадре человека',3000); return; }
  R.parse=P; R.hairPts=[]; if (R.pick==='hairtap') R.pick=null;
  // №241 like her script: group «Кожа» with ONE mask (all the skin), inside Color Balance «Подтон кожи» without a mask; lips/nipples and hair keep small own masks
  const mkA=(t,nm,z)=>{ const L=newAdj(t,nm); L._rc=z; const m=rcMapFor(L,P); L.mask = m ? rcMaskOf(m,P) : null; return L; };
  const SG=newGroup('Кожа'); SG.blend='pass'; SG._rc='skingrp'; SG.mask=rcMaskOf(rcSkinAll(P), P); SG.collapsed=false;
  const sk=[mkA('curves','Тон кожи','skin'), mkA('balance','Подтон кожи','skincb'), mkA('curves','Губы и соски','pink')], hr=mkA('curves','Волосы','hair');
  const kids=[...sk, SG, hr]; sk.forEach(L=>L.parent=SG);
  const old=again && rcAlive() ? R.G : null, b=structSnap(), nm='✦ Перекраска'+(R.preset==='afro' ? ' · '+RC_AFRO.name : R.slot>=0 ? ' · '+((rcTypes()[R.slot]||{}).name||'Тип '+(R.slot+1)) : '');
  let G=old; if (!G){ G=newGroup(nm); G.blend='pass'; G._rcG=true; doc.layers.push(G); }
  else for (const x of doc.layers.filter(x=>isDesc(x,G))) doc.layers.splice(doc.layers.indexOf(x),1);
  const gi=doc.layers.indexOf(G); SG.parent=G; hr.parent=G; doc.layers.splice(gi,0,...kids);
  G.collapsed=false; G.name=old ? G.name : nm; R.G=G; doc.active=doc.layers.indexOf(G); doc.editMask=false;
  R._snap0=null; rcRefresh(false); R._snap0=null;
  const a=structSnap();
  pushHist({undo(){ structLoad(b); if (rcol && rcol.G===G && !old) rcol.G=null; layersChanged(); requestRender(); if (rcol && !$('#rcbar').hidden) rcBuild(); },
            redo(){ structLoad(a); if (rcol) rcol.G=G; layersChanged(); requestRender(); if (rcol && !$('#rcbar').hidden) rcBuild(); }, bytes: kids.length*doc.w*doc.h*4});
  layersChanged(); requestRender(); markDirty(); rcBuild();
  const miss=RC_ZONES.filter(([z])=>!P.stats[z] && z!=='pink').map(q=>q[1].toLowerCase());
  if (miss.length) toast('Не нашла: '+miss.join(', ')+' — эту зону не трогаю',3200);
}

/* ---- №227 hair by taps: the «tap to select object» network (MobileSAM) — tap the hair, Alt+tap takes away; the skin follows ---- */
async function rcHairTap(dx,dy,neg){
  const R=rcol, P=R&&R.parse; if (!P || !rcAlive() || R.busy) return;
  if (neg && !(R.hairPts||[]).length){ toast('Сначала тапни по волосам, Alt+тап убирает лишнее',2600); return; }
  R.busy='смотрю на волосы…'; rcBuild();
  try{ await loadSam(); const emb=await samEmbed(); busy(true,'Выделяю волосы…'); await nextFrame();
    R.hairPts=(R.hairPts||[]).concat([[dx,dy,neg?0:1]]);
    const g=samGeom(), n=R.hairPts.length, pc=new Float32Array((n+1)*2), pl=new Float32Array(n+1);
    R.hairPts.forEach((q,i)=>{ pc[i*2]=q[0]*g.k; pc[i*2+1]=q[1]*g.k; pl[i]=q[2]; }); pl[n]=-1;
    const res=await samDec.run({ image_embeddings:emb, point_coords:new ort.Tensor('float32',pc,[1,n+1,2]), point_labels:new ort.Tensor('float32',pl,[1,n+1]),
      mask_input:new ort.Tensor('float32',new Float32Array(256*256),[1,1,256,256]), has_mask_input:new ort.Tensor('float32',new Float32Array([0]),[1]),
      orig_im_size:new ort.Tensor('float32',new Float32Array([g.h,g.w]),[2]) });
    const m=res.masks.data, W=P.W, H=P.H, N=W*H, h0=new Float32Array(N), gray=new Float32Array(N);
    for (let y=0;y<H;y++) for (let x=0;x<W;x++){ const i=y*W+x, sx=Math.min(g.w-1, Math.floor((P.reg.x+(x+0.5)*P.reg.w/W)*g.k)), sy=Math.min(g.h-1, Math.floor((P.reg.y+(y+0.5)*P.reg.h/H)*g.k));
      h0[i]=1/(1+Math.exp(-m[sy*g.w+sx]*3)); const j=i*4; gray[i]=(0.299*P.px[j]+0.587*P.px[j+1]+0.114*P.px[j+2])/255; }
    const r=Math.max(2, Math.round(Math.max(W,H)*0.004)), hair=rcGuided(gray, h0, W,H, r, 1.5e-3); for (let i=0;i<N;i++) hair[i]=rcS(0.25,0.75,hair[i])*P.sm[i];
    const mapsB=P.maps, statsB=P.stats, sampB=P.samp, kids=rcKids(), mk_=rcMasked(), masksB=mk_.map(L=>L.mask), adjB=rcSnap();
    P.maps={hair}; rcCompose(P, P.px, W, H);
    mk_.forEach(L=>{ const m=rcMapFor(L,P); L.mask = m ? rcMaskOf(m,P) : null; }); rcRefresh(false); R._snap0=null;
    const mapsA=P.maps, statsA=P.stats, sampA=P.samp, masksA=mk_.map(L=>L.mask), adjA=rcSnap();
    const set=(maps,stats,samp,masks,snap)=>{ P.maps=maps; P.stats=stats; P.samp=samp; mk_.forEach((L,i)=>{ L.mask=masks[i]; thumbSoon(L); }); kids.forEach((L,i)=>{ const o=JSON.parse(snap)[i]; L.adj=o.adj; L.visible=o.v; adjChanged(L); thumbSoon(L); }); layersChanged(); requestRender(); };
    pushHist({undo(){ set(mapsB,statsB,sampB,masksB,adjB); }, redo(){ set(mapsA,statsA,sampA,masksA,adjA); }, bytes: mk_.length*doc.w*doc.h*4});
    mk_.forEach(L=>thumbSoon(L)); layersChanged(); requestRender(); markDirty();
  }catch(e){ console.error(e); if (e.message!=='cancel') toast('Волосы не выделились: '+(e.message||'ошибка'),4000); }
  busy(false); R.busy=false; R.pick='hairtap'; rcBuild(); }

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
