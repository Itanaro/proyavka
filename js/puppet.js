"use strict";
/* Проявка · js/puppet.js — марионеточная деформация. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ Марионеточная деформация (как Puppet Warp в фотошопе) ============
   The layer content (or the selected part of it) gets a triangle mesh; pins are placed on it and dragged, the rest of
   the mesh follows as-rigid-as-possible (Sorkine & Alexa local/global iterations, banded Cholesky of the pinned
   Laplacian, refactored only when the pin set changes). The picture is drawn through the mesh on the GPU (WebGL2):
   preview at ≤2048 px while dragging, full resolution on «Применить» — one undo step. */
let pup=null;
const PUP_DENS={less:24, normal:38, more:56}, PUP_MODES={rigid:'Жёстко', normal:'Обычно', distort:'Искажение'};
function pupOpen(){
  if (!doc) return; if (xf) xfApply(); // №126 (P, flyout, Островок too): a placed picture is kept and the puppet opens on it
  if (!pup && !settle()) return; // №189
  if (filt||harm||dep||gen||(lift&&lift.open)||aip||edge||crop){ toast('Сначала закрой открытую панель'); return; }
  const L=AL(); if (!pixelOnly(false, !!L.smart)) return; if (doc.editMask){ toast('Марионетка работает с пикселями слоя — выбери миниатюру слоя, не маски',2600); return; }
  const selMask = sel ? (()=>{ const c=mk(doc.w,doc.h); ctx2(c).drawImage(sel.mask,0,0); return c; })() : null;
  // source: the layer (only the selected part, if there is a selection) — its alpha decides where the mesh goes
  const k0=Math.min(1, 640/Math.max(doc.w,doc.h)), sw=Math.max(1,Math.round(doc.w*k0)), sh=Math.max(1,Math.round(doc.h*k0));
  const a=mk(sw,sh), ax=ctx2(a,{willReadFrequently:true}); ax.imageSmoothingQuality='high'; ax.drawImage(L.canvas,0,0,sw,sh);
  if (selMask){ ax.globalCompositeOperation='destination-in'; ax.drawImage(selMask,0,0,sw,sh); ax.globalCompositeOperation='source-over'; }
  const ad=ax.getImageData(0,0,sw,sh).data, m=new Uint8Array(sw*sh); let x0=sw,y0=sh,x1=-1,y1=-1;
  for (let y=0;y<sh;y++) for (let x=0;x<sw;x++){ if (ad[(y*sw+x)*4+3]>10){ m[y*sw+x]=1; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } }
  if (x1<0){ toast(sel ? 'В выделении на этом слое пусто' : 'Слой пустой — нечего деформировать'); return; }
  pup={ layer:L, selMask, k0, sw, sh, m, box:{x:Math.floor(x0/k0), y:Math.floor(y0/k0), w:Math.ceil((x1-x0+1)/k0), h:Math.ceil((y1-y0+1)/k0)},
        mode:'normal', dens:'normal', expand:Math.round(Math.max(4, Math.min(24, Math.max(doc.w,doc.h)/250))), showMesh:true, pins:[], selPin:-1, drag:null, dirty:true };
  groupCur.warp='@puppet'; try{ localStorage.setItem('proyavka.groups', JSON.stringify(groupCur)); }catch(e){}
  pupBuildMesh(); pupGPU(); $('#pupbar').hidden=false; syncGroups(); updateCursor(); updateSelBar(); pupBuild(); pupRender(); requestRender();
  toast(IS_DESK ? 'Клик — булавка, тяни — деформация. Alt+клик по булавке — убрать' : 'Тап карандашом — булавка, тяни — деформация. Пальцы двигают холст',3200);
}
function pupBuildMesh(){
  const P=pup, k0=P.k0, sw=P.sw, sh=P.sh, b=P.box;
  const h=Math.max(b.w,b.h)/PUP_DENS[P.dens], ex=P.expand;
  // dilated source mask in work pixels — the mesh covers the content plus «Расширение»
  const r=Math.max(1, Math.round(ex*k0)), dm=new Uint8Array(sw*sh), tmp=new Uint8Array(sw*sh);
  for (let y=0;y<sh;y++){ let last=-1e9; for (let x=0;x<sw;x++){ if (P.m[y*sw+x]) last=x; tmp[y*sw+x]= x-last<=r ? 1 : 0; } last=1e9; for (let x=sw-1;x>=0;x--){ if (P.m[y*sw+x]) last=x; if (last-x<=r) tmp[y*sw+x]=1; } }
  for (let x=0;x<sw;x++){ let last=-1e9; for (let y=0;y<sh;y++){ if (tmp[y*sw+x]) last=y; dm[y*sw+x]= y-last<=r ? 1 : 0; } last=1e9; for (let y=sh-1;y>=0;y--){ if (tmp[y*sw+x]) last=y; if (last-y<=r) dm[y*sw+x]=1; } }
  const inside=(x,y)=>{ const X=Math.floor(x*k0), Y=Math.floor(y*k0); return X>=0&&Y>=0&&X<sw&&Y<sh&&dm[Y*sw+X]; };
  // triangular lattice over the box + margin
  const dy=h*Math.sqrt(3)/2, ox=b.x-ex-h, oy=b.y-ex-h, cols=Math.ceil((b.w+2*ex+2*h)/h)+2, rows=Math.ceil((b.h+2*ex+2*h)/dy)+1;
  const id=new Int32Array(cols*rows).fill(-1), VX=[], VY=[], T=[];
  const vx=(i,j)=>ox+i*h+(j&1?h/2:0), vy=j=>oy+j*dy;
  const tri=(a,b2,c)=>{ const [ai,aj]=a,[bi,bj]=b2,[ci,cj]=c; const xs=[vx(ai,aj),vx(bi,bj),vx(ci,cj)], ys=[vy(aj),vy(bj),vy(cj)];
    const cx=(xs[0]+xs[1]+xs[2])/3, cy=(ys[0]+ys[1]+ys[2])/3; let hit=inside(cx,cy);
    for (let q=0;q<3&&!hit;q++) hit=inside(xs[q],ys[q])||inside((xs[q]+cx)/2,(ys[q]+cy)/2);
    if (!hit) return; const v=[a,b2,c].map(([i,j])=>{ const n=j*cols+i; if (id[n]<0){ id[n]=VX.length; VX.push(vx(i,j)); VY.push(vy(j)); } return id[n]; }); T.push(v[0],v[1],v[2]); };
  for (let j=0;j<rows-1;j++) for (let i=0;i<cols-1;i++){
    if (j&1){ tri([i,j],[i+1,j+1],[i,j+1]); tri([i,j],[i+1,j],[i+1,j+1]); }
    else { tri([i,j],[i+1,j],[i,j+1]); tri([i+1,j],[i+1,j+1],[i,j+1]); } }
  const n=VX.length; P.n=n; P.rest=new Float64Array(2*n); for (let i=0;i<n;i++){ P.rest[2*i]=VX[i]; P.rest[2*i+1]=VY[i]; }
  P.cur=Float64Array.from(P.rest); P.tris=Uint32Array.from(T); P.h=h;
  // neighbours (each edge once per direction)
  const nb=Array.from({length:n},()=>new Set()); for (let t=0;t<T.length;t+=3){ const a=T[t],b2=T[t+1],c=T[t+2]; nb[a].add(b2); nb[a].add(c); nb[b2].add(a); nb[b2].add(c); nb[c].add(a); nb[c].add(b2); }
  P.nb=nb.map(s=>Int32Array.from(s)); // and the same as one flat list (CSR) for the solver's hot loops
  P.off=new Int32Array(n+1); for (let i=0;i<n;i++) P.off[i+1]=P.off[i]+P.nb[i].length; P.adj=new Int32Array(P.off[n]); for (let i=0;i<n;i++) P.adj.set(P.nb[i], P.off[i]);
  // connected parts: a part without a pin stays where it is
  const comp=new Int32Array(n).fill(-1); let nc=0; for (let s=0;s<n;s++){ if (comp[s]>=0) continue; const st=[s]; comp[s]=nc; while(st.length){ const v=st.pop(); for (const u of P.nb[v]) if (comp[u]<0){ comp[u]=nc; st.push(u); } } nc++; }
  P.comp=comp; P.pins=[]; P.selPin=-1; P.fact=null;
  // source texture: the layer (∩ selection) over the mesh bounds; outside the document stays transparent
  let mx0=1e9,my0=1e9,mx1=-1e9,my1=-1e9; for (let i=0;i<n;i++){ mx0=Math.min(mx0,VX[i]); my0=Math.min(my0,VY[i]); mx1=Math.max(mx1,VX[i]); my1=Math.max(my1,VY[i]); }
  const tb={x:Math.floor(mx0)-1, y:Math.floor(my0)-1, w:Math.ceil(mx1-mx0)+3, h:Math.ceil(my1-my0)+3}; P.tb=tb;
  const src=mk(tb.w,tb.h), sx=ctx2(src); sx.drawImage(P.layer.canvas,-tb.x,-tb.y);
  if (P.selMask){ sx.globalCompositeOperation='destination-in'; sx.drawImage(P.selMask,-tb.x,-tb.y); sx.globalCompositeOperation='source-over'; }
  P.src=src; P.texDirty=true;
  if (P.layer.mask){ const ms=mk(tb.w,tb.h); ctx2(ms).drawImage(P.layer.mask.canvas,-tb.x,-tb.y); P.maskSrc=ms; P.mtexDirty=true; } else P.maskSrc=null;
}
/* ---- solver ---- */
function pupFactor(){
  const P=pup, n=P.n, fixed=new Uint8Array(n);
  for (const p of P.pins){ fixed[p.v]=1; if (p.rot!=null) for (const j of P.nb[p.v]) fixed[j]=1; }
  const pinned=new Set(P.pins.map(p=>P.comp[p.v])); for (let i=0;i<n;i++) if (!pinned.has(P.comp[i])) fixed[i]=1; // no pin in this part — it holds still
  const fidx=new Int32Array(n).fill(-1), free=[]; for (let i=0;i<n;i++) if (!fixed[i]){ fidx[i]=free.length; free.push(i); }
  const m=free.length; let bw=0; for (const i of free) for (const j of P.nb[i]) if (fidx[j]>=0) bw=Math.max(bw, Math.abs(fidx[i]-fidx[j]));
  const W=bw+1, A=new Float64Array(m*W); // row r keeps columns r-bw..r at A[r*W + (c-r+bw)]
  for (let r=0;r<m;r++){ const i=free[r]; A[r*W+bw]=P.nb[i].length; for (const j of P.nb[i]){ const c=fidx[j]; if (c>=0 && c<r) A[r*W+(c-r+bw)]=-1; } }
  for (let r=0;r<m;r++){ // banded Cholesky, in place
    for (let c=Math.max(0,r-bw); c<=r; c++){ let s=A[r*W+(c-r+bw)]; const lo=Math.max(0,r-bw,c-bw);
      for (let k=lo;k<c;k++) s-=A[r*W+(k-r+bw)]*A[c*W+(k-c+bw)];
      if (c===r) A[r*W+bw]=Math.sqrt(Math.max(s,1e-12)); else A[r*W+(c-r+bw)]=s/A[c*W+bw]; } }
  P.fact={free, fidx, fixed, A, bw, W, m};
}
function pupSolveBand(F, b){ const {A,bw,W,m}=F; const y=b;
  for (let r=0;r<m;r++){ let s=y[r]; for (let k=Math.max(0,r-bw);k<r;k++) s-=A[r*W+(k-r+bw)]*y[k]; y[r]=s/A[r*W+bw]; }
  for (let r=m-1;r>=0;r--){ let s=y[r]; for (let k=r+1;k<=Math.min(m-1,r+bw);k++) s-=A[k*W+(r-k+bw)]*y[k]; y[r]=s/A[r*W+bw]; }
  return y; }
function pupSolve(iters, budget){
  const P=pup; if (!P.pins.length) return; if (!P.fact) pupFactor(); const F=P.fact, n=P.n, R=P.rest, X=P.cur, off=P.off, adj=P.adj, t0=performance.now();
  if (P.needInit){ P.needInit=false; // a turned pin: start from the pins' own rigid motions (blended by distance) — ARAP alone spreads a turn slowly
    const T=P.pins.map(p=>{ const a=p.rot||0; return {c:Math.cos(a), s:Math.sin(a), rx:R[2*p.v], ry:R[2*p.v+1], x:p.x, y:p.y}; });
    for (let i=0;i<n;i++){ if (F.fixed[i]) continue; let sw=0, sx=0, sy=0; const px=R[2*i], py=R[2*i+1];
      for (const t of T){ const ex=px-t.rx, ey=py-t.ry, w=1/(ex*ex+ey*ey+1); sx+=w*(t.x+t.c*ex-t.s*ey); sy+=w*(t.y+t.s*ex+t.c*ey); sw+=w; }
      X[2*i]=sx/sw; X[2*i+1]=sy/sw; } }
  for (let i=0;i<n;i++) if (F.fixed[i]){ X[2*i]=R[2*i]; X[2*i+1]=R[2*i+1]; }
  for (const p of P.pins) if (p.rot!=null){ const c=Math.cos(p.rot), sn=Math.sin(p.rot); // a rotated pin carries its ring around it, rigidly
    for (const j of P.nb[p.v]){ const ex=R[2*j]-R[2*p.v], ey=R[2*j+1]-R[2*p.v+1]; X[2*j]=p.x+c*ex-sn*ey; X[2*j+1]=p.y+sn*ex+c*ey; } }
  for (const p of P.pins){ X[2*p.v]=p.x; X[2*p.v+1]=p.y; }
  const rot=new Float64Array(4*n), bx=new Float64Array(F.m), by=new Float64Array(F.m);
  for (let it=0; it<iters; it++){
    // local: best rotation (rigid), rotation+uniform scale (normal), or none (distort) per vertex
    for (let i=0;i<n;i++){ let a=0,b=0,c=0,d=0, ee=0, ff=0; const px=R[2*i],py=R[2*i+1],qx=X[2*i],qy=X[2*i+1];
      for (let e=off[i];e<off[i+1];e++){ const j=adj[e]; const ex=px-R[2*j], ey=py-R[2*j+1], fx=qx-X[2*j], fy=qy-X[2*j+1]; a+=ex*fx; b+=ex*fy; c+=ey*fx; d+=ey*fy; ee+=ex*ex+ey*ey; ff+=fx*fx+fy*fy; }
      if (P.mode==='distort'){ rot[4*i]=1; rot[4*i+1]=0; rot[4*i+2]=0; rot[4*i+3]=1; continue; }
      const th=Math.atan2(b-c, a+d), cs=Math.cos(th), sn=Math.sin(th);
      let s=1; if (P.mode==='normal' && ee>0){ s=Math.sqrt(ff/ee); s=clamp(1+(s-1)*0.5, 0.7, 1.4); }
      rot[4*i]=cs*s; rot[4*i+1]=-sn*s; rot[4*i+2]=sn*s; rot[4*i+3]=cs*s; }
    // global: L x = Σ ½(Ri+Rj)(pi−pj), pinned / still vertices moved to the right side
    for (let r=0;r<F.m;r++){ const i=F.free[r]; let sx=0, sy=0; const px=R[2*i],py=R[2*i+1];
      for (let e=off[i];e<off[i+1];e++){ const j=adj[e]; const ex=px-R[2*j], ey=py-R[2*j+1];
        const m0=(rot[4*i]+rot[4*j])/2, m1=(rot[4*i+1]+rot[4*j+1])/2, m2=(rot[4*i+2]+rot[4*j+2])/2, m3=(rot[4*i+3]+rot[4*j+3])/2;
        sx+=m0*ex+m1*ey; sy+=m2*ex+m3*ey; if (F.fidx[j]<0){ sx+=X[2*j]; sy+=X[2*j+1]; } }
      bx[r]=sx; by[r]=sy; }
    pupSolveBand(F,bx); pupSolveBand(F,by);
    for (let r=0;r<F.m;r++){ const i=F.free[r]; X[2*i]=bx[r]; X[2*i+1]=by[r]; }
    if (P.mode==='distort') break; // linear: one solve is the answer
    if (budget && performance.now()-t0>budget) break; // while dragging: as many rounds as fit in a frame, it converges over the next frames
  }
}
/* ---- GPU drawing through the mesh ---- */
function pupGPU(){
  if (pupGPU.gl && !pupGPU.gl.isContextLost()) return pupGPU;
  const c=document.createElement('canvas'); c.width=c.height=1;
  const gl=c.getContext('webgl2',{premultipliedAlpha:true, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
  if (!gl) throw new Error('нет WebGL2');
  const sh=(t,s)=>{ const o=gl.createShader(t); gl.shaderSource(o,s); gl.compileShader(o); if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const pr=gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; in vec2 t; uniform vec4 box; uniform vec4 tb; out vec2 uv;
void main(){ uv=(t-tb.xy)/tb.zw; vec2 q=(p-box.xy)/box.zw; gl_Position=vec4(q.x*2.0-1.0, 1.0-q.y*2.0, 0.0, 1.0); }`));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D tex; uniform int solid; in vec2 uv; out vec4 o; void main(){ o = solid==1 ? vec4(1.0) : texture(tex, uv); }`));
  gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  Object.assign(pupGPU, {gl, c, pr, pb:gl.createBuffer(), tbuf:gl.createBuffer(), ib:gl.createBuffer(), tex:gl.createTexture(), mtex:gl.createTexture(), lp:gl.getAttribLocation(pr,'p'), lt:gl.getAttribLocation(pr,'t')});
  return pupGPU;
}
function pupDraw(box, scale, kind){ // the warped picture of box (doc coords) at scale; kind 'mask' — the layer mask, 'cover' — where the mesh lies
  const G=pupGPU(), gl=G.gl, P=pup, W=Math.max(1,Math.round(box.w*scale)), H=Math.max(1,Math.round(box.h*scale));
  if (G.c.width!==W || G.c.height!==H){ G.c.width=W; G.c.height=H; }
  gl.viewport(0,0,W,H); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(G.pr);
  const texParams=()=>{ gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE); };
  if (P.maskSrc && P.mtexDirty){ gl.bindTexture(gl.TEXTURE_2D, G.mtex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,P.maskSrc); gl.generateMipmap(gl.TEXTURE_2D); texParams(); P.mtexDirty=false; }
  gl.bindTexture(gl.TEXTURE_2D, G.tex);
  if (P.texDirty){ gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,P.src); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindBuffer(gl.ARRAY_BUFFER,G.tbuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(P.rest), gl.STATIC_DRAW); P.texDirty=false; P.idxDirty=true; }
  // triangles in pin-depth order: a triangle takes the depth of its nearest pin (rest space), equal depths keep mesh order
  if (P.idxDirty){ let idx=P.tris; if (P.pins.some(p=>p.z)){ const nt=P.tris.length/3, dz=new Float32Array(nt);
      for (let t=0;t<nt;t++){ const a=P.tris[3*t]; let best=1e18, z=0; for (const p of P.pins){ const d=(P.rest[2*a]-P.rest[2*p.v])**2+(P.rest[2*a+1]-P.rest[2*p.v+1])**2; if (d<best){ best=d; z=p.z; } } dz[t]=z; }
      const ord=[...Array(nt).keys()].sort((i,j)=>dz[i]-dz[j]||i-j); idx=new Uint32Array(P.tris.length); ord.forEach((t,k)=>{ idx[3*k]=P.tris[3*t]; idx[3*k+1]=P.tris[3*t+1]; idx[3*k+2]=P.tris[3*t+2]; }); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,G.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); P.idxDirty=false; }
  gl.bindBuffer(gl.ARRAY_BUFFER,G.pb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(P.cur), gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(G.lp); gl.vertexAttribPointer(G.lp,2,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,G.tbuf); gl.enableVertexAttribArray(G.lt); gl.vertexAttribPointer(G.lt,2,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,G.ib);
  gl.uniform4f(gl.getUniformLocation(G.pr,'box'), box.x, box.y, box.w, box.h); gl.uniform4f(gl.getUniformLocation(G.pr,'tb'), P.tb.x, P.tb.y, P.tb.w, P.tb.h);
  gl.uniform1i(gl.getUniformLocation(G.pr,'solid'), kind==='cover'?1:0); if (kind==='mask') gl.bindTexture(gl.TEXTURE_2D, G.mtex);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.drawElements(gl.TRIANGLES, P.tris.length, gl.UNSIGNED_INT, 0);
  if (kind==='mask') gl.bindTexture(gl.TEXTURE_2D, G.tex);
  return G.c;
}
function pupRender(){ // preview of the whole document area at ≤2048 px, swapped in for the layer by drawLayer
  const P=pup; if (!P) return; const k=Math.min(1, 2048/Math.max(doc.w,doc.h));
  const g=pupDraw({x:0,y:0,w:doc.w,h:doc.h}, k); if (!P.prev || P.prev.width!==g.width || P.prev.height!==g.height) P.prev=mk(g.width,g.height);
  const x=ctx2(P.prev); x.clearRect(0,0,g.width,g.height); x.drawImage(g,0,0);
  if (P.maskSrc){ const W=g.width, H=g.height; if (!P.prevMask || P.prevMask.width!==W || P.prevMask.height!==H) P.prevMask=mk(W,H);
    const m=ctx2(P.prevMask); m.globalCompositeOperation='source-over'; m.clearRect(0,0,W,H); m.drawImage(P.layer.mask.canvas,0,0,W,H);
    m.globalCompositeOperation='destination-out'; m.drawImage(pupDraw({x:0,y:0,w:doc.w,h:doc.h},k,'cover'),0,0); m.globalCompositeOperation='source-over'; m.drawImage(pupDraw({x:0,y:0,w:doc.w,h:doc.h},k,'mask'),0,0); }
  requestRender();
}
let pupRaf=0; function pupKick(){ if (!pupRaf) pupRaf=requestAnimationFrame(()=>{ pupRaf=0; if (!pup) return; pupSolve(pup.drag?12:30, pup.drag?14:0); pupRender(); if (!pup.drag && !pup.settled){ pup.settled=true; pupKick(); } }); }
/* ---- pins under the pen ---- */
function pupHit(sx,sy){ const P=pup; let best=-1, bd=(IS_DESK?11:18)**2; P.pins.forEach((p,i)=>{ const [x,y]=toScr(p.x,p.y), d=(x-sx)**2+(y-sy)**2; if (d<bd){ bd=d; best=i; } }); return best; }
function pupDown(e,p){
  const P=pup, hit=pupHit(p[0],p[1]), [dx,dy]=toDoc(...p);
  if (hit>=0 && (altDown || e.altKey)){ pupDelPin(hit); return; }
  { const near = hit>=0 && P.rotMode ? hit : (altDown||e.altKey||P.rotMode) ? pupNear(p[0],p[1]) : -1;
    if (near>=0){ const q=P.pins[near], [qx,qy]=toScr(q.x,q.y); P.selPin=near; if (q.rot==null){ q.rot=0; P.fact=null; }
      P.drag={i:near, rot:true, a0:Math.atan2(p[1]-qy, p[0]-qx), r0:q.rot}; pupBuild(); renderOverlay(); return; } }
  if (hit>=0){ P.selPin=hit; P.drag={i:hit, ox:P.pins[hit].x-dx, oy:P.pins[hit].y-dy}; pupBuild(); renderOverlay(); return; }
  // new pin on the nearest mesh vertex (deformed position), only on the mesh
  let v=-1, bd=(P.h*0.9)**2; for (let i=0;i<P.n;i++){ const d=(P.cur[2*i]-dx)**2+(P.cur[2*i+1]-dy)**2; if (d<bd){ bd=d; v=i; } }
  if (v<0){ toast('Булавки ставятся на сетку — по самому изображению'); return; }
  if (P.pins.some(q=>q.v===v)){ P.selPin=P.pins.findIndex(q=>q.v===v); }
  else { P.pins.push({v, x:P.cur[2*v], y:P.cur[2*v+1], z:0}); P.selPin=P.pins.length-1; P.fact=null; P.idxDirty=true; }
  const q=P.pins[P.selPin]; P.drag={i:P.selPin, ox:q.x-dx, oy:q.y-dy}; pupBuild(); renderOverlay();
}
function pupBuildHead(){ const h=$('#pupbar .eh span'), P=pup; if (h && P && P.selPin>=0 && P.pins[P.selPin].rot!=null) h.textContent='поворот '+Math.round(P.pins[P.selPin].rot*180/Math.PI)+'°'; }
function pupNear(sx,sy){ const P=pup; let best=-1, bd=(IS_DESK?80:110)**2; P.pins.forEach((q,i)=>{ const [x,y]=toScr(q.x,q.y), d=(x-sx)**2+(y-sy)**2; if (d<bd){ bd=d; best=i; } }); return best; }
function pupMove(p){ const P=pup; if (!P.drag) return; P.settled=false;
  if (P.drag.rot){ const q=P.pins[P.drag.i], [qx,qy]=toScr(q.x,q.y); let a=P.drag.r0+Math.atan2(p[1]-qy,p[0]-qx)-P.drag.a0; a=Math.atan2(Math.sin(a),Math.cos(a)); q.rot=a; P.moved=true; P.needInit=true; pupKick(); requestOverlay(); pupBuildHead(); return; } const [dx,dy]=toDoc(...p), q=P.pins[P.drag.i]; q.x=dx+P.drag.ox; q.y=dy+P.drag.oy; P.moved=true; pupKick(); requestOverlay(); }
function pupUp(){ const P=pup; if (!P.drag) return; P.drag=null; P.settled=false; pupKick(); renderOverlay(); }
function pupDelPin(i){ const P=pup; if (i<0||i>=P.pins.length) return; P.pins.splice(i,1); P.selPin=P.pins.length?Math.min(i,P.pins.length-1):-1; P.fact=null; P.idxDirty=true;
  if (!P.pins.length) P.cur=Float64Array.from(P.rest); pupKick(); pupBuild(); renderOverlay(); }
function pupOverlay(ox){ const P=pup; if (!P) return; const m=viewM(), T=(x,y)=>[m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];
  if (P.showMesh){ ox.beginPath(); const t=P.tris, X=P.cur;
    for (let i=0;i<t.length;i+=3){ const [ax,ay]=T(X[2*t[i]],X[2*t[i]+1]), [bx,by]=T(X[2*t[i+1]],X[2*t[i+1]+1]), [cx,cy]=T(X[2*t[i+2]],X[2*t[i+2]+1]); ox.moveTo(ax,ay); ox.lineTo(bx,by); ox.lineTo(cx,cy); ox.closePath(); }
    const dens=P.h*view.s<9 ? 0.5 : 1; ox.lineWidth=0.6; ox.strokeStyle='rgba(0,0,0,'+(.28*dens)+')'; ox.stroke(); ox.lineWidth=0.4; ox.strokeStyle='rgba(255,255,255,'+(.4*dens)+')'; ox.stroke(); ox.lineWidth=1; }
  P.pins.forEach((p,i)=>{ const [x,y]=T(p.x,p.y), on=i===P.selPin; ox.beginPath(); ox.arc(x,y,on?7:5.5,0,7); ox.fillStyle=on?'#e2a65a':'#fff'; ox.fill(); ox.lineWidth=1.5; ox.strokeStyle='#111'; ox.stroke();
    if (on){ ox.beginPath(); ox.arc(x,y,2,0,7); ox.fillStyle='#111'; ox.fill(); }
    if (p.rot!=null || (on && (altDown||P.rotMode))){ const R=26, a=p.rot||0; ox.beginPath(); ox.arc(x,y,R,0,7); ox.lineWidth=1.2; ox.strokeStyle='rgba(255,255,255,.7)'; ox.setLineDash([3,3]); ox.stroke(); ox.setLineDash([]);
      ox.beginPath(); ox.moveTo(x,y); ox.lineTo(x+Math.cos(a-Math.PI/2)*R, y+Math.sin(a-Math.PI/2)*R); ox.strokeStyle='#e2a65a'; ox.lineWidth=2; ox.stroke(); if (p.rot){ ox.font='600 11px system-ui'; ox.fillStyle='#fff'; ox.fillText(Math.round(p.rot*180/Math.PI)+'°', x+R+4, y+4); } } if (p.z){ ox.font='600 10px system-ui'; ox.fillStyle='#fff'; ox.fillText((p.z>0?'+':'')+p.z, x+8, y-7); } }); ox.lineWidth=1; }
/* ---- the panel ---- */
function pupBuild(){
  const P=pup, box=$('#pupbar'); if (!P) return; box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='Марионеточная деформация <span></span>';
  head.lastChild.textContent = P.pins.length ? P.pins.length+' '+plur(P.pins.length,'булавка','булавки','булавок')+(P.selPin>=0?' · выбрана '+(P.selPin+1):'') : (IS_DESK?'клик по изображению — булавка':'тап карандашом — булавка'); box.append(head);
  const seg=(label,opts,cur,set)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>'+label+'</label><div class="seg"></div><span></span>';
    for (const [k,t] of opts){ const b=document.createElement('button'); b.textContent=t; b.classList.toggle('on',k===cur); b.onclick=()=>set(k); r.children[1].append(b); } box.append(r); };
  seg('Режим', Object.entries(PUP_MODES), P.mode, k=>{ P.mode=k; pupKick(); pupBuild(); });
  seg('Булавка', [['drag','Тянуть'],['rot','Вращать']], P.rotMode?'rot':'drag', k=>{ P.rotMode = k==='rot'; pupBuild(); renderOverlay(); });
  seg('Сетка', [['less','Реже'],['normal','Обычная'],['more','Чаще']], P.dens, k=>{ if (P.pins.length && k!==P.dens) toast('Новая плотность — булавки сброшены',1600); P.dens=k; pupRemesh(); });
  const er=document.createElement('div'); er.className='er'; er.innerHTML='<label>Расширение</label><div></div><span class="v"></span>'; const v=er.lastChild; v.textContent=P.expand+' px';
  hslider(er.children[1],{min:0,max:60,get:()=>P.expand,set:x=>{ P.expand=Math.round(x); v.textContent=P.expand+' px'; },end:()=>{ pupRemesh(); }}); box.append(er);
  const foot=document.createElement('div'); foot.className='eb';
  const B=(t,fn,cls,dis)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; if(dis) b.disabled=true; return b; };
  const sp=P.selPin;
  foot.append(
    B('Вперёд',()=>{ P.pins[sp].z++; P.idxDirty=true; pupKick(); pupBuild(); renderOverlay(); },'',sp<0),
    B('Назад',()=>{ P.pins[sp].z--; P.idxDirty=true; pupKick(); pupBuild(); renderOverlay(); },'',sp<0),
    B('Убрать булавку',()=>pupDelPin(sp),'',sp<0),
    ...(sp>=0 && P.pins[sp].rot!=null ? [B('Без поворота',()=>{ P.pins[sp].rot=null; P.fact=null; P.needInit=true; pupKick(); pupBuild(); renderOverlay(); })] : []),
    B('Сбросить',()=>{ P.pins=[]; P.selPin=-1; P.fact=null; P.cur=Float64Array.from(P.rest); P.idxDirty=true; pupRender(); pupBuild(); renderOverlay(); },'',!P.pins.length));
  const foot2=document.createElement('div'); foot2.className='eb'; const s2=document.createElement('span'); s2.style.flex='1';
  foot2.append(B(P.showMesh?'Скрыть сетку':'Показать сетку',()=>{ P.showMesh=!P.showMesh; pupBuild(); renderOverlay(); }), s2, B('Отмена',()=>pupClose()), B('Применить',pupApply,'pri'));
  const hint=document.createElement('div'); hint.className='gh';
  hint.textContent=(IS_DESK?'Alt+тяни рядом с булавкой — поворот вокруг неё. ':'«Вращать» — тяни рядом с булавкой, чтобы повернуть вокруг неё. ')+'Вперёд / Назад — что окажется сверху, если части наедут друг на друга.'+(P.maskSrc?' Маска слоя гнётся вместе с картинкой.':'');
  box.append(hint, foot, foot2);
}
function pupRemesh(){ if (!pup) return; pupBuildMesh(); pupRender(); pupBuild(); renderOverlay(); }
function pupClose(){ pup=null; syncGroups(); updateCursor(); $('#pupbar').hidden=true; updateSelBar(); bumpContent(); requestRender(); renderOverlay(); }
function pupApply(){
  const P=pup; if (!P) return; if (!P.pins.length || !P.moved){ pupClose(); return; }
  pupSolve(60);
  // the warped picture at full resolution over its own bounds
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; for (let i=0;i<P.n;i++){ const x=P.cur[2*i], y=P.cur[2*i+1]; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
  const ob=clipRect(x0-2,y0-2,x1-x0+4,y1-y0+4); if (!ob.w||!ob.h){ pupClose(); return; }
  const src=clipRect(P.tb.x,P.tb.y,P.tb.w,P.tb.h), u={x:Math.min(ob.x,src.x), y:Math.min(ob.y,src.y)}; u.w=Math.max(ob.x+ob.w,src.x+src.w)-u.x; u.h=Math.max(ob.y+ob.h,src.y+src.h)-u.y;
  const L=P.layer, before=grabH(L.canvas,u), x=L.ctx;
  const out=mk(ob.w,ob.h); ctx2(out).drawImage(pupDraw(ob,1),0,0);
  if (P.selMask){ x.globalCompositeOperation='destination-out'; x.drawImage(P.selMask, src.x,src.y,src.w,src.h, src.x,src.y,src.w,src.h); }
  else x.clearRect(src.x,src.y,src.w,src.h);
  x.globalCompositeOperation='source-over'; x.drawImage(out, ob.x, ob.y);
  const ents=[pxEntry(L.canvas,u.x,u.y,u.w,u.h,before)];
  if (P.maskSrc && L.mask){ const mb=grabH(L.mask.canvas,u), mx=L.mask.ctx, cov=mk(ob.w,ob.h), wm=mk(ob.w,ob.h); ctx2(cov).drawImage(pupDraw(ob,1,'cover'),0,0); ctx2(wm).drawImage(pupDraw(ob,1,'mask'),0,0);
    mx.globalCompositeOperation='destination-out'; mx.drawImage(cov,ob.x,ob.y); mx.globalCompositeOperation='source-over'; mx.drawImage(wm,ob.x,ob.y); ents.push(pxEntry(L.mask.canvas,u.x,u.y,u.w,u.h,mb)); }
  pushHist(ents.length>1 ? compound(...ents) : ents[0]); L.dirty=true; thumbSoon(L);
  pupClose(); layersChanged(); toast('Деформация применена'+(ents.length>1?' (вместе с маской)':''),1200);
}

$('#xfPuppet').onclick=()=>pupOpen(); // №118/126: pupOpen applies the transform first — the puppet works on that layer, not the one under it
