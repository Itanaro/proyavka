"use strict";
/* Проявка · js/adjust.js — корректирующие слои (кривые, уровни, тон, баланс, карта градиента, выборочная) и гармонизация. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ adjustment layers: curves, levels, hue/saturation, colour balance ============
   A layer of kind 'adj' has no pixels (a 1×1 stub canvas). When the tree is composited it takes what lies
   under it, passes it through a 64³ colour LUT (WebGL2; CPU fallback) and mixes the result back through
   its mask × opacity (optionally clipped to the layer right below). Parameters use ag-psd's format,
   so PSD export / import keeps them as real Photoshop adjustment layers. */
const isAdj = L => !!L && L.kind==='adj';
const ADJ_NAMES={curves:'Кривые', levels:'Уровни', hue:'Цветовой тон', balance:'Цветовой баланс', gmap:'Карта градиента', selc:'Выборочная коррекция'};
const ADJ_PSD={curves:'curves', levels:'levels', hue:'hue/saturation', balance:'color balance', gmap:'gradient map', selc:'selective color'};
const ADJ_FROM_PSD={'curves':'curves','levels':'levels','hue/saturation':'hue','color balance':'balance','gradient map':'gmap','selective color':'selc'};
const LV0=()=>({shadowInput:0, highlightInput:255, shadowOutput:0, highlightOutput:255, midtoneInput:1});
const CV0=()=>[{input:0,output:0},{input:255,output:255}];
const CB0=()=>({cyanRed:0, magentaGreen:0, yellowBlue:0});
const SC0=()=>({c:0, m:0, y:0, k:0});
const SELC_KEYS=['reds','yellows','greens','cyans','blues','magentas','whites','neutrals','blacks'];
const hexCol=h=>{ const [r,g,b]=hexToRgb(h); return {r,g,b}; };
const colHex=c=>'#'+[c.r,c.g,c.b].map(v=>Math.round(clamp(v||0,0,255)).toString(16).padStart(2,'0')).join('');
function adjDefaults(t){
  if (t==='curves') return {type:'curves', rgb:CV0(), red:CV0(), green:CV0(), blue:CV0()};
  if (t==='levels') return {type:'levels', rgb:LV0(), red:LV0(), green:LV0(), blue:LV0()};
  if (t==='hue') return {type:'hue/saturation', master:{hue:0, saturation:0, lightness:0}};
  if (t==='gmap') return {type:'gradient map', gradientType:'solid', name:'', reverse:false, dither:false, smoothness:1,
    colorStops:[{location:0, midpoint:0.5, color:hexCol(S.color)}, {location:1, midpoint:0.5, color:hexCol(S.bgColor)}],
    opacityStops:[{location:0, midpoint:0.5, opacity:1}, {location:1, midpoint:0.5, opacity:1}]};
  if (t==='selc'){ const d={type:'selective color', mode:'relative'}; for (const k of SELC_KEYS) d[k]=SC0(); return d; }
  return {type:'color balance', shadows:CB0(), midtones:CB0(), highlights:CB0(), preserveLuminosity:true};
}
function adjNormalize(a){ // fill the gaps of a PSD-read adjustment
  const t=ADJ_FROM_PSD[a&&a.type]; if(!t) return null; const d=adjDefaults(t);
  if (t==='curves'){ for (const k of ['rgb','red','green','blue']) if (Array.isArray(a[k]) && a[k].length>=2) d[k]=a[k].map(p=>({input:p.input,output:p.output})).sort((p,q)=>p.input-q.input); }
  else if (t==='levels'){ for (const k of ['rgb','red','green','blue']) if (a[k]) d[k]=Object.assign(LV0(), a[k]); }
  else if (t==='hue'){ if (a.master) d.master=Object.assign(d.master, a.master); }
  else if (t==='gmap'){ const x=JSON.parse(JSON.stringify(a)); Object.assign(d, x);
    const cs=(x.colorStops||[]).filter(p=>p&&p.color&&'r' in p.color).map(p=>({location:clamp(+p.location||0,0,1), midpoint:clamp(p.midpoint??0.5,0.05,0.95), color:{r:p.color.r,g:p.color.g,b:p.color.b}}));
    d.colorStops = cs.length>=2 ? cs : adjDefaults('gmap').colorStops; d.reverse=!!x.reverse; }
  else if (t==='selc'){ d.mode = a.mode==='absolute' ? 'absolute' : 'relative'; for (const k of SELC_KEYS) if (a[k]) d[k]=Object.assign(SC0(), a[k]); }
  else { for (const k of ['shadows','midtones','highlights']) if (a[k]) d[k]=Object.assign(CB0(), a[k]); d.preserveLuminosity = a.preserveLuminosity!==false; }
  return d;
}
const adjType = L => ADJ_FROM_PSD[L.adj.type];
function newAdj(t, name){ const c=mk(1,1);
  return { id:uid++, kind:'adj', name:name||ADJ_NAMES[t], canvas:c, ctx:ctx2(c), visible:true, opacity:1, blend:'source-over', mask:null, parent:null, dirty:true, saved:false, adj:adjDefaults(t), clip:false }; }

/* ---- the colour function of each kind ---- */
function curveTable(pts){ // monotone cubic through the points → 256 values 0..1
  const P=pts.slice().sort((a,b)=>a.input-b.input), n=P.length, out=new Float32Array(256);
  if (n<2){ for (let i=0;i<256;i++) out[i]=i/255; return out; }
  const x=P.map(p=>p.input), y=P.map(p=>p.output), d=[], m=new Array(n);
  for (let i=0;i<n-1;i++) d.push((y[i+1]-y[i])/Math.max(1e-6,x[i+1]-x[i]));
  m[0]=d[0]; m[n-1]=d[n-2]; for (let i=1;i<n-1;i++) m[i]= d[i-1]*d[i]<=0 ? 0 : (d[i-1]+d[i])/2;
  for (let i=0;i<n-1;i++){ if (d[i]===0){ m[i]=0; m[i+1]=0; continue; } const a=m[i]/d[i], b=m[i+1]/d[i], s=a*a+b*b; if (s>9){ const t=3/Math.sqrt(s); m[i]=t*a*d[i]; m[i+1]=t*b*d[i]; } }
  for (let v=0; v<256; v++){
    let y0;
    if (v<=x[0]) y0=y[0]; else if (v>=x[n-1]) y0=y[n-1];
    else { let i=0; while (v>x[i+1]) i++; const h=x[i+1]-x[i], t=(v-x[i])/h, t2=t*t, t3=t2*t;
      y0=(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*h*m[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*h*m[i+1]; }
    out[v]=clamp(y0,0,255)/255; }
  return out;
}
function levelsTable(c){ const out=new Float32Array(256), lo=c.shadowInput, hi=Math.max(lo+1,c.highlightInput), g=clamp(c.midtoneInput||1,0.1,9.99);
  for (let v=0; v<256; v++){ const t=clamp((v-lo)/(hi-lo),0,1); out[v]=(c.shadowOutput+(c.highlightOutput-c.shadowOutput)*Math.pow(t,1/g))/255; } return out; }
const tab = (T,v) => { const f=clamp(v,0,1)*255, i=Math.min(254,f|0), r=f-i; return T[i]+(T[i+1]-T[i])*r; };
function rgb2hsl(r,g,b,o){ const mx=Math.max(r,g,b), mn=Math.min(r,g,b), l=(mx+mn)/2; let h=0,s=0;
  if (mx>mn){ const d=mx-mn; s = l>0.5 ? d/(2-mx-mn) : d/(mx+mn); h = mx===r ? (g-b)/d+(g<b?6:0) : mx===g ? (b-r)/d+2 : (r-g)/d+4; h/=6; } o[0]=h; o[1]=s; o[2]=l; }
function hue2c(p,q,t){ if(t<0)t+=1; if(t>1)t-=1; return t<1/6 ? p+(q-p)*6*t : t<1/2 ? q : t<2/3 ? p+(q-p)*(2/3-t)*6 : p; }
function hsl2rgb(h,s,l,o){ if (!s){ o[0]=o[1]=o[2]=l; return; } const q = l<0.5 ? l*(1+s) : l+s-l*s, p=2*l-q; o[0]=hue2c(p,q,h+1/3); o[1]=hue2c(p,q,h); o[2]=hue2c(p,q,h-1/3); }
function adjFn(a){ // → f(rgb 0..1 in place)
  const t=ADJ_FROM_PSD[a.type];
  if (t==='curves' || t==='levels'){
    const mk_ = t==='curves' ? curveTable : levelsTable, M=mk_(a.rgb), R=mk_(a.red), G=mk_(a.green), B=mk_(a.blue);
    return o=>{ o[0]=tab(M,tab(R,o[0])); o[1]=tab(M,tab(G,o[1])); o[2]=tab(M,tab(B,o[2])); };
  }
  if (t==='hue'){ const hu=(a.master.hue||0)/360, sa=(a.master.saturation||0)/100, li=(a.master.lightness||0)/100, h=[0,0,0];
    return o=>{ rgb2hsl(o[0],o[1],o[2],h); let s=h[1];
      if (sa<0) s*=1+sa; else if (sa>0) s = s + (1-s)*sa*Math.min(1,s*3);
      hsl2rgb((h[0]+hu+1)%1, clamp(s,0,1), h[2], o);
      if (li>0) for (let c=0;c<3;c++) o[c]=o[c]+(1-o[c])*li; else if (li<0) for (let c=0;c<3;c++) o[c]*=1+li; };
  }
  if (t==='gmap'){ const T=gmapTable(a);
    return o=>{ let l=0.299*o[0]+0.587*o[1]+0.114*o[2]; const f=clamp(l,0,1)*255, i=Math.min(254,f|0), r=f-i, j=i*3;
      for (let c=0;c<3;c++) o[c]=T[j+c]+(T[j+3+c]-T[j+c])*r; }; }
  if (t==='selc') return selcFn(a);
  const S=a.shadows, Mi=a.midtones, H=a.highlights, keep=a.preserveLuminosity!==false, k=0.0045;
  return o=>{ const L=0.299*o[0]+0.587*o[1]+0.114*o[2], ws=(1-L)*(1-L), wm=4*L*(1-L), wh=L*L;
    o[0]+=k*(ws*S.cyanRed+wm*Mi.cyanRed+wh*H.cyanRed); o[1]+=k*(ws*S.magentaGreen+wm*Mi.magentaGreen+wh*H.magentaGreen); o[2]+=k*(ws*S.yellowBlue+wm*Mi.yellowBlue+wh*H.yellowBlue);
    if (keep){ const L2=0.299*o[0]+0.587*o[1]+0.114*o[2], dl=L-L2; o[0]+=dl; o[1]+=dl; o[2]+=dl; } };
}
const ADJ_N=64;
/* №106: gradient map — the brightness of a pixel picks a colour on the gradient (Photoshop's «Карта градиента») */
function gmapTable(a){ // 256 × rgb 0..1
  const P=(a.colorStops||[]).slice().sort((p,q)=>p.location-q.location), T=new Float32Array(256*3);
  for (let i=0;i<256;i++){ let v=i/255; if (a.reverse) v=1-v; let c;
    if (!P.length) c={r:i,g:i,b:i};
    else if (v<=P[0].location) c=P[0].color; else if (v>=P[P.length-1].location) c=P[P.length-1].color;
    else { let k=0; while (v>P[k+1].location) k++; const p=P[k], q=P[k+1], span=Math.max(1e-6,q.location-p.location); let u=(v-p.location)/span;
      const m=clamp(q.midpoint??0.5,0.05,0.95); u = u<m ? 0.5*u/m : 0.5+0.5*(u-m)/(1-m);
      c={r:p.color.r+(q.color.r-p.color.r)*u, g:p.color.g+(q.color.g-p.color.g)*u, b:p.color.b+(q.color.b-p.color.b)*u}; }
    T[i*3]=c.r/255; T[i*3+1]=c.g/255; T[i*3+2]=c.b/255; }
  return T; }
/* №106: selective colour — CMYK shifts inside one colour family (reds, yellows … whites, neutrals, blacks).
   How much a pixel belongs to a family is Photoshop's usual split (max−mid for primaries, mid−min for the mixes,
   distance from grey for whites / blacks / neutrals); «Относительно» scales by the ink already there */
function selcFn(a){ const rel=a.mode!=='absolute', A={}; let any=false;
  for (const k of SELC_KEYS){ const v=a[k]||SC0(); A[k]=[v.c/100, v.m/100, v.y/100, v.k/100]; if (v.c||v.m||v.y||v.k) any=true; }
  if (!any) return ()=>{};
  const shift=(o,adj,w,d)=>{ if (w<=0) return; const k=adj[3];
    for (let c=0;c<3;c++){ const ink=1-o[c], p=adj[c];
      let di = rel ? p*ink : p;        // cyan / magenta / yellow
      di += rel ? k*ink : k*(k>0 ? 1-ink : ink);  // black darkens (or lightens) all three
      d[c]-=w*di; } };
  const d=[0,0,0];
  return o=>{ const r=o[0], g=o[1], b=o[2], mx=Math.max(r,g,b), mn=Math.min(r,g,b), md=r+g+b-mx-mn; d[0]=d[1]=d[2]=0;
    if (mx>mn){ const wp=mx-md, ws=md-mn;
      if (r===mx) shift(o,A.reds,wp,d); else if (g===mx) shift(o,A.greens,wp,d); else shift(o,A.blues,wp,d);
      if (b===mn) shift(o,A.yellows,ws,d); else if (r===mn) shift(o,A.cyans,ws,d); else shift(o,A.magentas,ws,d); }
    if (mn>0.5) shift(o,A.whites,(mn-0.5)*2,d);
    if (mx<0.5) shift(o,A.blacks,(0.5-mx)*2,d);
    shift(o,A.neutrals,clamp(1-(Math.abs(mx-0.5)+Math.abs(mn-0.5)),0,1),d);
    o[0]=clamp(r+d[0],0,1); o[1]=clamp(g+d[1],0,1); o[2]=clamp(b+d[2],0,1); }; }
function adjLut(L){
  const key=JSON.stringify(L.adj); if (L._lutKey===key) return L._lut;
  const f=adjFn(L.adj), N=ADJ_N, out=new Uint8Array(N*N*N*4), o=[0,0,0]; let p=0;
  for (let b=0;b<N;b++) for (let g=0;g<N;g++) for (let r=0;r<N;r++){ o[0]=r/(N-1); o[1]=g/(N-1); o[2]=b/(N-1); f(o);
    out[p++]=clamp(o[0],0,1)*255+0.5; out[p++]=clamp(o[1],0,1)*255+0.5; out[p++]=clamp(o[2],0,1)*255+0.5; out[p++]=255; }
  L._lut={bytes:out, key:key+'#'+L.id, fn:f}; L._lutKey=key; return L._lut;
}
function adjLutF(lut){ // №255 16 bit: the same table without rounding to 8 bits (built on first use in a 16-bit document)
  if (lut.f) return lut.f; const N=ADJ_N, out=new Float32Array(N*N*N*4), o=[0,0,0]; let p=0;
  for (let b=0;b<N;b++) for (let g=0;g<N;g++) for (let r=0;r<N;r++){ o[0]=r/(N-1); o[1]=g/(N-1); o[2]=b/(N-1); lut.fn(o);
    out[p++]=clamp(o[0],0,1); out[p++]=clamp(o[1],0,1); out[p++]=clamp(o[2],0,1); out[p++]=1; }
  return lut.f=out;
}
function lutApplyCPU(d, n, lut){ const N=ADJ_N, S=(N-1)/255, N2=N*N;
  for (let i=0;i<n;i++){ const j=i*4; if (!d[j+3]) continue;
    const fr=d[j]*S, fg=d[j+1]*S, fb=d[j+2]*S, r0=Math.min(N-2,fr|0), g0=Math.min(N-2,fg|0), b0=Math.min(N-2,fb|0), dr=fr-r0, dg=fg-g0, db=fb-b0;
    for (let c=0;c<3;c++){ const v=(x,y,z)=>lut[((z*N2+y*N+x)<<2)+c];
      const c00=v(r0,g0,b0)+(v(r0+1,g0,b0)-v(r0,g0,b0))*dr, c10=v(r0,g0+1,b0)+(v(r0+1,g0+1,b0)-v(r0,g0+1,b0))*dr, c01=v(r0,g0,b0+1)+(v(r0+1,g0,b0+1)-v(r0,g0,b0+1))*dr, c11=v(r0,g0+1,b0+1)+(v(r0+1,g0+1,b0+1)-v(r0,g0+1,b0+1))*dr;
      d[j+c]=(c00+(c10-c00)*dg)*(1-db)+(c01+(c11-c01)*dg)*db; } } }

/* ---- WebGL2: one small program, reused ---- */
const AGL={};
function aglGet(){
  if (AGL.failed) return null; if (AGL.gl) return AGL;
  try{
    const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:false, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
    if (!gl) throw new Error('no webgl2');
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr=gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position=vec4(p,0.0,1.0); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D src; uniform sampler3D lut; uniform float dith; in vec2 uv; out vec4 o;
float hash(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p.yx+19.19); return fract((p.x+p.y)*p.x); }
void main(){ vec4 c=texture(src,uv); if (c.a<=0.0){ o=vec4(0.0); return; }
  vec3 t=c.rgb*(${ADJ_N-1}.0/${ADJ_N}.0)+0.5/${ADJ_N}.0; o=vec4(texture(lut,t).rgb, c.a);
  if (dith>0.0) o.rgb=clamp(o.rgb+(hash(gl_FragCoord.xy)-0.5)/255.0, 0.0, 1.0); }`));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const src=gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,src);
    for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v);
    const lut=gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D,lut);
    for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_R,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D,k,v);
    gl.uniform1i(gl.getUniformLocation(pr,'src'),0); gl.uniform1i(gl.getUniformLocation(pr,'lut'),1); const uD=gl.getUniformLocation(pr,'dith');
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: корректирующие слои)'); AGL.gl=null; });
    Object.assign(AGL,{gl, canvas:c, lutKey:null, uD}); return AGL;
  }catch(e){ console.warn('adjustments: no WebGL2, CPU path', e); AGL.failed=true; return null; }
}
function aglRun(srcCanvas, lut, hqCtx){ // hqCtx: №255 a 16-bit document canvas — the result is written there in full precision (returns true)
  const A=AGL, gl=A.gl, w=srcCanvas.width, h=srcCanvas.height, F=!!srcCanvas._f16;
  gl.activeTexture(gl.TEXTURE0); glUp(gl, srcCanvas);
  const lk=lut.key+(F?'|f':''); if (A.lutKey!==lk){ gl.activeTexture(gl.TEXTURE1);
    if (F) gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA16F,ADJ_N,ADJ_N,ADJ_N,0,gl.RGBA,gl.FLOAT,adjLutF(lut)); else gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,ADJ_N,ADJ_N,ADJ_N,0,gl.RGBA,gl.UNSIGNED_BYTE,lut.bytes); A.lutKey=lk; }
  const hq = !!hqCtx && glHQ(A,w,h);
  if (!hq){ if (A.canvas.width!==w || A.canvas.height!==h){ A.canvas.width=w; A.canvas.height=h; } gl.viewport(0,0,w,h); }
  gl.uniform1f(A.uD, F && !hq ? 1 : 0); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3);
  if (hq){ glHQRead(A,w,h,false,hqCtx); return true; }
  return A.canvas;
}
function aglShrink(){ const A=AGL; if(!A.gl) return; const gl=A.gl; A.canvas.width=A.canvas.height=1;
  gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)); }
const adjPool=[];
function adjBuf(i,w,h,f16){ // screen-size buffers are kept, other sizes are throwaway (big exports must not stay in memory)
  const keep = typeof comp!=='undefined' && comp && w===comp.width && h===comp.height;
  if (keep){ let c=adjPool[i]; if(!c||c.width!==w||c.height!==h||!!c._f16!==!!f16){ c=mk(w,h,!!f16); adjPool[i]=c; } return c; }
  return mk(w,h,!!f16);
}
function clipBase(L){ const i=doc.layers.indexOf(L);
  for (let j=i-1;j>=0;j--){ const b=doc.layers[j]; if (b.parent!==L.parent) continue; if (isAdj(b) || b.clip) continue; return b; } // №173: a group is a base too (its whole content is the shape)
  return null; }
function adjComposite(ctx, L, opt){
  const cw=ctx.canvas.width, ch=ctx.canvas.height; if (!cw||!ch) return;
  const lut=adjLut(L), g=aglGet(), map=opt.map||mapIdentity, screen = typeof comp!=='undefined' && comp && cw===comp.width && ch===comp.height;
  const F=!!ctx.canvas._f16, t=adjBuf(0,cw,ch,F), tx=ctx2(t); tx.setTransform(1,0,0,1,0,0); tx.globalAlpha=1;
  if (g){ if (!(F && !ctx.canvas._scr && aglRun(ctx.canvas,lut,tx)===true)){ tx.globalCompositeOperation='copy'; tx.drawImage(aglRun(ctx.canvas,lut),0,0); } if (!screen) aglShrink(); }
  else if (F){ const id=f16To255(ctx2(ctx.canvas).getImageData(0,0,cw,ch,{pixelFormat:'rgba-float16'})), L8=Float32Array.from(adjLutF(lut), v=>v*255); lutApplyCPU(id.data,cw*ch,L8); tx.putImageData(f255To16(id),0,0); }
  else { const id=ctx2(ctx.canvas,{willReadFrequently:true}).getImageData(0,0,cw,ch); lutApplyCPU(id.data,cw*ch,lut.bytes); tx.globalCompositeOperation='copy'; tx.putImageData(id,0,0); }
  tx.globalCompositeOperation='source-over';
  if (L.blend && L.blend!=='source-over' && L.blend!=='pass'){ // №106: the corrected picture is blended onto what is under it
    const u=adjBuf(2,cw,ch,F), ux=ctx2(u); u._scr=ctx.canvas._scr; ux.setTransform(1,0,0,1,0,0); ux.globalAlpha=1; ux.globalCompositeOperation='copy'; ux.drawImage(ctx.canvas,0,0); ux.globalCompositeOperation='source-over';
    blendDraw(ux, L.blend, t, 0, 0); ux.globalCompositeOperation='destination-in'; ux.drawImage(ctx.canvas,0,0); ux.globalCompositeOperation='source-over';
    tx.globalCompositeOperation='copy'; tx.drawImage(u,0,0); tx.globalCompositeOperation='source-over'; }
  let m=null; const base = L.clip ? clipBase(L) : null;
  if ((L.mask && L.mask.enabled) || base){
    m=adjBuf(1,cw,ch,F); const mx=ctx2(m); mx.setTransform(1,0,0,1,0,0); mx.globalAlpha=1; mx.globalCompositeOperation='source-over'; mx.clearRect(0,0,cw,ch);
    if (L.mask && L.mask.enabled) map(mx, L.mask.canvas, L); else { mx.fillStyle='#fff'; mx.fillRect(0,0,cw,ch); }
    if (base){ for (const [cv, owner] of clipMasks(base)){
      mx.save(); mx.setTransform(1,0,0,1,0,0); mx.globalCompositeOperation='destination-in'; map(mx, cv, owner); mx.restore(); } }
    mx.setTransform(1,0,0,1,0,0); mx.globalCompositeOperation='source-over';
    tx.globalCompositeOperation='destination-in'; tx.drawImage(m,0,0); tx.globalCompositeOperation='source-over';
  }
  // replace what is under the layer by the adjusted version, weighted by mask × opacity
  ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=L.opacity;
  ctx.globalCompositeOperation='destination-out'; if (m) ctx.drawImage(m,0,0); else { ctx.fillStyle='#000'; ctx.fillRect(0,0,cw,ch); }
  ctx.globalCompositeOperation='lighter'; ctx.drawImage(t,0,0);
  ctx.restore();
}

/* ---- creating and editing ---- */
let adjEdit=null;
function addAdj(t){
  if (!doc || xf) return; const L=newAdj(t, ADJ_NAMES[t]+' '+(doc.layers.filter(x=>isAdj(x)&&adjType(x)===t).length+1));
  if (sel){ L.mask=newMask(L,true); }
  insertLayer(L, doc.active+1); markDirty(); adjOpen(L);
}
function adjMenu(){
  dialog('<h3>Корректирующий слой</h3><p>Меняет всё, что под ним, не трогая пиксели. Маской можно оставить эффект только там, где нужно.</p>',
    [['Кривые', ()=>addAdj('curves'), false, 'свет и контраст по точкам, по каналам'], ['Уровни', ()=>addAdj('levels'), false, 'чёрная, белая точка и гамма'],
     ['Цветовой тон / Насыщенность', ()=>addAdj('hue'), false, 'сдвиг оттенка, сочность, яркость'], ['Цветовой баланс', ()=>addAdj('balance'), false, 'тёплее / холоднее в тенях, средних и светах'],
     ['Карта градиента', ()=>addAdj('gmap'), false, 'тени → света по своим цветам; в «Мягком свете» на 20–40 % — быстрая цветокоррекция'], ['Выборочная коррекция цвета', ()=>addAdj('selc'), false, 'подвинуть только красные, только тени, только белые… в CMYK, как в Фотошопе'],
     ['Отмена', null]], {list:true});
}
function adjForPsd(a){ const x=JSON.parse(JSON.stringify(a)); if (x.type==='gradient map' && x.colorStops) x.colorStops.sort((p,q)=>p.location-q.location); return x; }
function adjChanged(L){ L._lutKey=null; markDirty(); requestRender(); }
const adjSnap = L => JSON.stringify({adj:L.adj, clip:!!L.clip});
function adjOpen(L){
  if (adjEdit) adjClose(); if (harm) harmClose();
  adjEdit={L, before:adjSnap(L), ch:'rgb', range:'midtones', hist:null};
  try{ adjEdit.hist=adjHistogram(L); }catch(e){ adjEdit.hist=null; }
  adjBuild(); $('#adjbar').hidden=false; updateSelBar();
}
function adjClose(){
  const e=adjEdit; if(!e) return; if (e.unpeek) e.unpeek(); adjEdit=null; $('#adjbar').hidden=true; $('#adjbar').classList.remove('cvwin');
  const L=e.L, a=e.before, b=adjSnap(L);
  if (a!==b && doc.layers.includes(L)){ const set=s=>{ const o=JSON.parse(s); L.adj=o.adj; L.clip=o.clip; adjChanged(L); layersChanged(); };
    pushHist({undo(){ set(a); }, redo(){ set(b); }}); }
  updateSelBar(); layersChanged();
}
function adjHistogram(L){ // of what lies under the layer, small
  const idx=doc.layers.indexOf(L), k=Math.min(1,256/Math.max(doc.w,doc.h)), w=Math.max(1,Math.round(doc.w*k)), h=Math.max(1,Math.round(doc.h*k));
  const d=ctx2(compositeBelow({x:0,y:0,w:doc.w,h:doc.h},w,h,idx),{willReadFrequently:true}).getImageData(0,0,w,h).data;
  const H={rgb:new Float32Array(256), red:new Float32Array(256), green:new Float32Array(256), blue:new Float32Array(256)};
  for (let i=0;i<d.length;i+=4){ if (d[i+3]<8) continue; H.red[d[i]]++; H.green[d[i+1]]++; H.blue[d[i+2]]++; H.rgb[Math.round(0.299*d[i]+0.587*d[i+1]+0.114*d[i+2])]++; }
  for (const k2 in H){ const a=H[k2]; let mx=1; for (let i=1;i<255;i++) mx=Math.max(mx,a[i]); for (let i=0;i<256;i++) a[i]=Math.min(1,Math.sqrt(a[i]/mx)); }
  return H;
}
const CH_LABELS=[['rgb','RGB'],['red','К'],['green','З'],['blue','С']];
const CH_COL={rgb:'#e6e7ea', red:'#ff6b6b', green:'#5fd38a', blue:'#5aa2ff'};
const CB_COL={cyan:['Голубой','#37c8e0'], red:['Красный','#ff5c5c'], magenta:['Пурпурный','#e054d6'], green:['Зелёный','#4fcf7c'], yellow:['Жёлтый','#ffd23f'], blue:['Синий','#4f86ff']}; // №172
function adjBuild(){
  const e=adjEdit, L=e.L, t=adjType(L), box=$('#adjbar'); box.textContent=''; e.redraw=null; box.classList.add('cvwin'); // №214: every kind like Curves
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='<b></b> <span></span>'; head.firstChild.textContent=ADJ_NAMES[t]; head.lastChild.textContent='слой «'+L.name+'»';
  box.append(head);
  const segOf=(opts,get,set)=>{ const s=document.createElement('div'); s.className='seg'; for (const [k,l] of opts){ const b=document.createElement('button'); b.textContent=l; b.className=get()===k?'on':''; b.onclick=()=>{ set(k); adjBuild(); }; s.append(b); } return s; };
  const row=(label, min, max, get, set, fmt)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label></label><div></div><span class="v"></span>'; r.firstChild.textContent=label;
    const v=r.lastChild, show=()=>v.textContent=fmt(get()); show();
    hslider(r.children[1], {min, max, get, set:x=>{ set(x); show(); adjChanged(L); if (e.redraw) e.redraw(); }}); box.append(r); return r; };
  if (t==='curves'){ curvesBuild(box, L); return; } // №211: its own look, like Photoshop's Properties panel
  else if (t==='levels'){
    box.append(adjTabs(CH_LABELS.map(([k])=>[k,CV_NAMES[k],k==='rgb'?null:CH_COL[k]]), ()=>e.ch, k=>e.ch=k, k=>{ const v=L.adj[k]; return v.shadowInput!==0||v.highlightInput!==255||Math.abs(v.midtoneInput-1)>0.004||v.shadowOutput!==0||v.highlightOutput!==255; }));
    const cv=document.createElement('canvas'); cv.className='curve lv'; box.append(cv);
    const lv=()=>L.adj[e.ch], int=x=>String(Math.round(x));
    e.redraw=()=>drawLevels(cv);
    row('Чёрная точка',0,253, ()=>lv().shadowInput, x=>{ lv().shadowInput=Math.round(Math.min(x, lv().highlightInput-2)); }, int);
    row('Гамма',-1,1, ()=>Math.log10(lv().midtoneInput), x=>{ lv().midtoneInput=+Math.pow(10,Math.abs(x)<0.03?0:x).toFixed(2); }, ()=>lv().midtoneInput.toFixed(2));
    row('Белая точка',2,255, ()=>lv().highlightInput, x=>{ lv().highlightInput=Math.round(Math.max(x, lv().shadowInput+2)); }, int);
    row('Выход: чёрный',0,255, ()=>lv().shadowOutput, x=>{ lv().shadowOutput=Math.round(x); }, int);
    row('Выход: белый',0,255, ()=>lv().highlightOutput, x=>{ lv().highlightOutput=Math.round(x); }, int);
    drawLevels(cv); }
  else if (t==='hue'){ const M=L.adj.master, sg=x=>(x>0?'+':'')+Math.round(x);
    row('Цветовой тон',-180,180, ()=>M.hue, x=>{ M.hue=Math.abs(x)<3?0:Math.round(x); }, x=>sg(x)+'°');
    row('Насыщенность',-100,100, ()=>M.saturation, x=>{ M.saturation=Math.abs(x)<2?0:Math.round(x); }, sg);
    row('Яркость',-100,100, ()=>M.lightness, x=>{ M.lightness=Math.abs(x)<2?0:Math.round(x); }, sg); }
  else if (t==='gmap') gmapEditor(box, L, row);
  else if (t==='selc'){ const sg=x=>(x>0?'+':'')+Math.round(x)+'%', snap=x=>Math.abs(x)<2?0:Math.round(x); e.sc=e.sc||'reds';
    const fam=document.createElement('div'); fam.className='seg selcfam';
    for (const [k,l,c] of SELC_FAM){ const b=document.createElement('button'); b.innerHTML='<i></i>'; b.append(l); b.firstChild.style.background=c; const v=L.adj[k]; if (v.c||v.m||v.y||v.k) b.classList.add('used'); b.className+=(e.sc===k?' on':''); b.onclick=()=>{ e.sc=k; adjBuild(); }; fam.append(b); }
    box.append(fam); const C=()=>L.adj[e.sc];
    row('Голубой',-100,100, ()=>C().c, x=>{ C().c=snap(x); }, sg); row('Пурпурный',-100,100, ()=>C().m, x=>{ C().m=snap(x); }, sg);
    row('Жёлтый',-100,100, ()=>C().y, x=>{ C().y=snap(x); }, sg); row('Чёрный',-100,100, ()=>C().k, x=>{ C().k=snap(x); }, sg);
    box.append(segOf([['relative','Относительно'],['absolute','Абсолютно']], ()=>L.adj.mode, k=>{ L.adj.mode=k; adjChanged(L); })); }
  else { const R=()=>L.adj[e.range], sg=x=>(x>0?'+':'')+Math.round(x), snap=x=>Math.abs(x)<2?0:Math.round(x);
    box.append(adjTabs([['shadows','Тени','#2a2c31'],['midtones','Средние','#8a8d94'],['highlights','Света','#f2f2f2']], ()=>e.range, k=>e.range=k, k=>{ const v=L.adj[k]; return !!(v.cyanRed||v.magentaGreen||v.yellowBlue); }));
    // №172: colours instead of words — the track runs from one colour to the other through grey, a dot at each end (name on hover)
    const cb=(r, a, b)=>{ r.classList.add('cb'); const lb=r.firstChild, hs=r.children[1]; lb.textContent=''; lb.title=a[0]+' ↔ '+b[0];
      const dot=c=>{ const i=document.createElement('i'); i.title=c[0]; i.style.background=c[1]; return i; };
      lb.append(dot(a)); hs.after(dot(b)); hs.style.setProperty('--ca', a[1]); hs.style.setProperty('--cb', b[1]); hs.setAttribute('aria-label', a[0]+' ↔ '+b[0]); };
    cb(row('Голубой ↔ Красный',-100,100, ()=>R().cyanRed, x=>{ R().cyanRed=snap(x); }, sg), CB_COL.cyan, CB_COL.red);
    cb(row('Пурпурный ↔ Зелёный',-100,100, ()=>R().magentaGreen, x=>{ R().magentaGreen=snap(x); }, sg), CB_COL.magenta, CB_COL.green);
    cb(row('Жёлтый ↔ Синий',-100,100, ()=>R().yellowBlue, x=>{ R().yellowBlue=snap(x); }, sg), CB_COL.yellow, CB_COL.blue);
    const pl=document.createElement('button'); pl.className='chk'+(L.adj.preserveLuminosity?' on':''); pl.textContent='Сохранять яркость';
    pl.onclick=()=>{ L.adj.preserveLuminosity=!L.adj.preserveLuminosity; pl.classList.toggle('on',L.adj.preserveLuminosity); adjChanged(L); }; box.append(pl); }
  adjFoot(box, L); // №214: the same bottom as Curves — icons, no «Готово»
}

const SELC_FAM=[['reds','Красные','#e5484d'],['yellows','Жёлтые','#f2c94c'],['greens','Зелёные','#46a758'],['cyans','Голубые','#3fc7d4'],['blues','Синие','#3e63dd'],['magentas','Пурпурные','#c94fc4'],['whites','Белые','#f4f4f4'],['neutrals','Нейтральные','#8a8d94'],['blacks','Чёрные','#111']];
const GMAP_PRESETS=[['Основной → фоновый',null],['Ч/Б',['#000000','#ffffff']],['Тил-оранж',['#0b2830','#3d6f73','#d08b5b','#fff1dc']],['Закат',['#1a0b33','#a3325c','#f2a35e','#fff3d6']],['Холод',['#060f1c','#3c6587','#d9ecf7']],['Сепия',['#1c120b','#8c6239','#f3e2c2']]];
function gmapEditor(box, L, row){ // gradient bar with stops, then a row per stop: colour · position · ×
  const A=L.adj, e=adjEdit, ch=()=>{ adjChanged(L); draw(); };
  const pre=document.createElement('div'); pre.className='seg gmpre';
  for (const [n,cols] of GMAP_PRESETS){ const b=document.createElement('button'); b.textContent=n;
    b.onclick=()=>{ const cs=cols || [S.color,S.bgColor]; A.colorStops=cs.map((h,i)=>({location:i/(cs.length-1), midpoint:0.5, color:hexCol(h)})); A.reverse=false; adjChanged(L); adjBuild(); }; pre.append(b); }
  const bar=document.createElement('canvas'); bar.className='gmbar'; box.append(pre, bar);
  const draw=()=>{ const d2=window.devicePixelRatio||1, W=bar.clientWidth||400, H=bar.clientHeight||34; bar.width=W*d2; bar.height=H*d2; const x=ctx2(bar); x.setTransform(d2,0,0,d2,0,0);
    const T=gmapTable(A), pd=7, BW=W-pd*2; for (let i=0;i<BW;i++){ const k=Math.round(i/(BW-1)*255)*3; x.fillStyle='rgb('+(T[k]*255|0)+','+(T[k+1]*255|0)+','+(T[k+2]*255|0)+')'; x.fillRect(pd+i,0,1.5,H-12); }
    for (const p of A.colorStops){ const px=pd+(A.reverse?1-p.location:p.location)*BW; x.beginPath(); x.moveTo(px,H-12); x.lineTo(px-6,H-1); x.lineTo(px+6,H-1); x.closePath(); x.fillStyle=colHex(p.color); x.fill(); x.strokeStyle='#e6e7ea'; x.lineWidth=1.2; x.stroke(); } };
  e.redraw=draw;
  A.colorStops.forEach((p,i)=>{ const r=row('',0,100, ()=>p.location*100, x=>{ p.location=clamp(Math.round(x)/100,0,1); draw(); }, x=>Math.round(x)+'%');
    const lab=r.firstChild; lab.textContent=''; lab.className='gmst';
    const inp=document.createElement('input'); inp.type='color'; inp.value=colHex(p.color); inp.title='Цвет точки'; inp.oninput=()=>{ p.color=hexCol(inp.value); ch(); };
    const fromFg=document.createElement('button'); fromFg.className='gmfg'; fromFg.title='Взять основной цвет (кружок — какой он сейчас)'; fromFg.innerHTML='<svg viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="5.5" fill="'+S.color+'" stroke="currentColor" stroke-width="1.2"/></svg>'; fromFg.onclick=()=>{ p.color=hexCol(S.color); inp.value=S.color; ch(); };
    const del=document.createElement('button'); del.className='gmdel'; del.innerHTML='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>'; del.title='Убрать точку'; del.disabled=A.colorStops.length<=2;
    del.onclick=()=>{ A.colorStops.splice(i,1); adjChanged(L); adjBuild(); };
    lab.append(inp, fromFg, del); });
  const tools=document.createElement('div'); tools.className='gmtools';
  const add=document.createElement('button'); add.textContent='+ Точка'; add.onclick=()=>{ const P=A.colorStops.slice().sort((p,q)=>p.location-q.location); let best=0, at=0.5;
    for (let i=0;i<P.length-1;i++){ const g=P[i+1].location-P[i].location; if (g>best){ best=g; at=(P[i].location+P[i+1].location)/2; } }
    const T=gmapTable(Object.assign({},A,{reverse:false})), k=Math.round(at*255)*3; A.colorStops.push({location:at, midpoint:0.5, color:{r:Math.round(T[k]*255), g:Math.round(T[k+1]*255), b:Math.round(T[k+2]*255)}}); adjChanged(L); adjBuild(); };
  const rv=document.createElement('button'); rv.className='chk'+(A.reverse?' on':''); rv.textContent='Наоборот'; rv.onclick=()=>{ A.reverse=!A.reverse; rv.classList.toggle('on',A.reverse); ch(); };
  const hint=document.createElement('span'); hint.className='gmhint'; hint.textContent='Наложение слоя — в панели слоёв (Мягкий свет, Цветность…)';
  tools.append(add, rv, hint); box.append(tools);
  requestAnimationFrame(draw); }
function drawHistInto(x, W, H, hist, col){ if(!hist) return; x.fillStyle=col; x.globalAlpha=0.22; x.beginPath(); x.moveTo(0,H);
  for (let i=0;i<256;i++) x.lineTo(i/255*W, H-hist[i]*H*0.92); x.lineTo(W,H); x.closePath(); x.fill(); x.globalAlpha=1; }
function drawLevels(cv){ const e=adjEdit; if(!e) return; const dpr2=window.devicePixelRatio||1, W=cv.clientWidth||400, H=cv.clientHeight||70;
  cv.width=W*dpr2; cv.height=H*dpr2; const x=ctx2(cv); x.setTransform(dpr2,0,0,dpr2,0,0); x.clearRect(0,0,W,H);
  x.fillStyle='rgba(255,255,255,.04)'; x.fillRect(0,0,W,H); drawHistInto(x,W,H,e.hist&&e.hist[e.ch],CH_COL[e.ch]);
  const lv=e.L.adj[e.ch], mark=(v,c)=>{ x.fillStyle=c; x.fillRect(v/255*W-1,0,2,H); };
  mark(lv.shadowInput,'#000'); mark(lv.highlightInput,'#fff');
  const mid=lv.shadowInput+(lv.highlightInput-lv.shadowInput)*Math.pow(0.5,lv.midtoneInput); mark(mid,'#9a9ca3'); }
/* №211 Curves like Photoshop's Properties panel: quiet channel tabs (a dot on the ones that are bent), a square-ish graph with
   tone strips along the bottom and the left, small square points (the picked one filled), «Вход / Выход» of the picked point
   (type a number), icons at the bottom: only on the layer below · hold to see without the curve · reset.
   No «Готово»: every change is live, a click anywhere outside closes the window (the next action applies, like №189);
   Esc / Enter close too. Picked point: arrows move it (Shift ×10), Delete removes it. */
const CV_NAMES={rgb:'RGB', red:'Красный', green:'Зелёный', blue:'Синий'};
const SVG_I=(d,w)=>'<svg viewBox="0 0 20 20" width="'+(w||18)+'" height="'+(w||18)+'" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'+d+'</svg>';
const curveFlat=P=>P.length===2 && P[0].input===0&&P[0].output===0&&P[1].input===255&&P[1].output===255;
/* №214: the bottom of every adjustment window (was Curves only, №213): only on the layer below · hold to see without it · reset.
   No «Готово» — a click anywhere outside closes the window. */
function adjFoot(box, L, onReset){
  const e=adjEdit, t=adjType(L);
  const foot=document.createElement('div'); foot.className='cvfoot';
  const ib=(svg,title,cls)=>{ const b=document.createElement('button'); b.className='cvib'+(cls?' '+cls:''); b.innerHTML=svg; b.title=title; b.setAttribute('aria-label',title); return b; };
  const clipB=ib(SVG_I('<rect x="7" y="11" width="10" height="6" rx="1.2"/><rect x="3" y="3" width="10" height="6" rx="1.2"/><path d="M5 9v4.5h3.5M6.6 11.9 8.5 13.5 6.6 15.1"/>'), 'Только на слой ниже (обтравочная маска, Ctrl+Alt+G)', L.clip?'on':'');
  clipB.onclick=()=>{ L.clip=!L.clip; clipB.classList.toggle('on',L.clip); adjChanged(L); layersChanged(); if (L.clip && !clipBase(L)) toast('Ниже нет обычного слоя — эффект на всё'); };
  const peekB=ib(SVG_I('<path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z"/><circle cx="10" cy="10" r="2.4"/>'), 'Удерживай — показать без коррекции');
  const peek=on=>{ if (!adjEdit || adjEdit.L!==L) return; if (on){ if (e.peek) return; e.peek=true; e.peekVis=L.visible; L.visible=false; } else { if (!e.peek) return; e.peek=false; L.visible=e.peekVis; } peekB.classList.toggle('on',on); requestRender(); };
  e.unpeek=()=>peek(false);
  peekB.addEventListener('pointerdown', ev=>{ ev.preventDefault(); try{ peekB.setPointerCapture(ev.pointerId); }catch(_){} peek(true); });
  for (const n of ['pointerup','pointercancel','lostpointercapture']) peekB.addEventListener(n, ()=>peek(false));
  const rs=ib(SVG_I('<path d="M4 10a6 6 0 1 0 1.8-4.3"/><path d="M4 3.5v3.2h3.2"/>'), 'Сбросить «'+ADJ_NAMES[t]+'»');
  rs.onclick=()=>{ L.adj=adjDefaults(t); if (onReset) onReset(); adjChanged(L); adjBuild(); };
  const sp=document.createElement('span'); sp.style.flex='1';
  const hint=document.createElement('span'); hint.className='cvhint'; hint.textContent=IS_DESK?'щелчок мимо окна — закрыть':'нажми мимо окна — закрыть';
  foot.append(clipB, peekB, sp, hint, rs); box.append(foot); }
/* №214: quiet tabs (channels, ranges) — a dot of colour, lit when that one is changed */
function adjTabs(opts, get, set, used){
  const tabs=document.createElement('div'); tabs.className='cvtabs';
  for (const [k,l,c] of opts){ const b=document.createElement('button'); b.textContent=l; b.dataset.k=k; if (k===get()) b.className='on';
    if (c){ const i=document.createElement('i'); i.style.background=c; b.prepend(i); }
    if (used && used(k)) b.classList.add('used');
    b.onclick=()=>{ if (get()===k) return; set(k); adjBuild(); }; tabs.append(b); }
  return tabs; }
function curvesBuild(box, L){
  const e=adjEdit; box.classList.add('cvwin');
  box.append(adjTabs(CH_LABELS.map(([k])=>[k,CV_NAMES[k],k==='rgb'?null:CH_COL[k]]), ()=>e.ch, k=>{ e.ch=k; e.pt=null; }, k=>k!=='rgb' && !curveFlat(L.adj[k])));
  const cv=document.createElement('canvas'); cv.className='curve cvgraph'; box.append(cv);
  const io=document.createElement('div'); io.className='cvio';
  const fld=(lab)=>{ const w=document.createElement('label'); w.textContent=lab; const i=document.createElement('input'); i.type='number'; i.min=0; i.max=255; i.step=1; i.inputMode='numeric'; w.append(i); io.append(w); return i; };
  const inI=fld('Вход:'), outI=fld('Выход:'); box.append(io);
  adjFoot(box, L, ()=>{ e.pt=null; });
  curveEditor(cv, {inI, outI});
}
function curveEditor(cv, io){
  const e=adjEdit, L=e.L, pts=()=>L.adj[e.ch];
  let drag=null;
  const PADL=10, PADB=10, PADT=6, PADR=6; // tone strips: left (output) and bottom (input); room for the corner points
  const size=()=>({W:cv.clientWidth||300, H:cv.clientHeight||240});
  const css=n=>getComputedStyle(cv).getPropertyValue(n).trim();
  const showIO=()=>{ if (!io) return; const p=e.pt && pts().includes(e.pt) ? e.pt : null;
    for (const [i,k] of [[io.inI,'input'],[io.outI,'output']]){ i.disabled=!p; if (document.activeElement!==i) i.value = p ? p[k] : ''; i.placeholder = p ? '' : '—'; } };
  const draw=()=>{ if (!adjEdit || adjEdit.L!==L || adjType(L)!=='curves') return; const dpr2=window.devicePixelRatio||1, {W,H}=size(); cv.width=W*dpr2; cv.height=H*dpr2; const x=ctx2(cv); x.setTransform(dpr2,0,0,dpr2,0,0);
    const fg=css('--fg')||'#e6e7ea', line=css('--line')||'rgba(255,255,255,.1)', field=css('--field')||'rgba(0,0,0,.2)';
    const gx=PADL+3, gw=W-gx-PADR, gh=H-PADB-3-PADT, X=v=>gx+v/255*gw, Y=v=>PADT+gh-v/255*gh;
    x.clearRect(0,0,W,H);
    // tone strips (what Photoshop draws along the edges)
    const gb=x.createLinearGradient(gx,0,gx+gw,0); gb.addColorStop(0,'#000'); gb.addColorStop(1, e.ch==='rgb'?'#fff':CH_COL[e.ch]); x.fillStyle=gb; x.fillRect(gx,H-PADB,gw,PADB);
    const gl=x.createLinearGradient(0,PADT+gh,0,PADT); gl.addColorStop(0,'#000'); gl.addColorStop(1, e.ch==='rgb'?'#fff':CH_COL[e.ch]); x.fillStyle=gl; x.fillRect(0,PADT,PADL,gh);
    x.fillStyle=field; x.fillRect(gx,PADT,gw,gh);
    x.save(); x.beginPath(); x.rect(gx-1,PADT-1,gw+2,gh+2); x.clip();
    // histogram — neutral, like Photoshop
    const hs=e.hist&&e.hist[e.ch]; if (hs){ x.fillStyle=e.ch==='rgb'?fg:CH_COL[e.ch]; x.globalAlpha=e.ch==='rgb'?0.16:0.22; x.beginPath(); x.moveTo(gx,PADT+gh); for (let i=0;i<256;i++) x.lineTo(X(i), PADT+gh-hs[i]*gh*0.92); x.lineTo(gx+gw,PADT+gh); x.closePath(); x.fill(); x.globalAlpha=1; }
    x.strokeStyle=line; x.lineWidth=1; x.beginPath(); for (let i=1;i<4;i++){ const px=Math.round(gx+i*gw/4)+0.5, py=Math.round(PADT+i*gh/4)+0.5; x.moveTo(px,PADT); x.lineTo(px,PADT+gh); x.moveTo(gx,py); x.lineTo(gx+gw,py); } x.stroke();
    x.strokeStyle=fg; x.globalAlpha=0.22; x.beginPath(); x.moveTo(X(0),Y(0)); x.lineTo(X(255),Y(255)); x.stroke(); x.globalAlpha=1;
    for (const [k] of CH_LABELS){ if (k===e.ch || k==='rgb') continue; const P=L.adj[k]; if (curveFlat(P)) continue;
      const T=curveTable(P); x.strokeStyle=CH_COL[k]; x.globalAlpha=0.45; x.lineWidth=1; x.beginPath(); for (let i=0;i<256;i++){ const px=X(i), py=Y(T[i]*255); i?x.lineTo(px,py):x.moveTo(px,py); } x.stroke(); x.globalAlpha=1; }
    const T=curveTable(pts()); x.strokeStyle=e.ch==='rgb'?fg:CH_COL[e.ch]; x.lineWidth=1.5; x.beginPath(); for (let i=0;i<256;i++){ const px=X(i), py=Y(T[i]*255); i?x.lineTo(px,py):x.moveTo(px,py); } x.stroke();
    x.restore();
    for (const p of pts()){ const px=Math.round(X(p.input))+0.5, py=Math.round(Y(p.output))+0.5, on=p===e.pt, r=on?4:3.5;
      x.fillStyle = on ? fg : field; x.strokeStyle=fg; x.lineWidth=1.2; x.fillRect(px-r,py-r,r*2,r*2); x.strokeRect(px-r,py-r,r*2,r*2); }
    showIO(); };
  e.redraw=draw;
  const pos=ev=>{ const r=cv.getBoundingClientRect(), gw=r.width-PADL-3-PADR, gh=r.height-PADB-3-PADT, cx=ev.clientX-r.left-PADL-3, cy=ev.clientY-r.top-PADT;
    return [cx/gw*255, (1-cy/gh)*255, cx, cy, {width:gw, height:gh}]; };
  cv.addEventListener('pointerdown', ev=>{ ev.preventDefault(); ev.stopPropagation(); try{ cv.setPointerCapture(ev.pointerId); }catch(_){}
    const [vx,vy,cx,cy,r]=pos(ev), P=pts(); let best=null, bd=1e9; const grab=ev.pointerType==='mouse'?12:20;
    for (const p of P){ const dx=p.input/255*r.width-cx, dy=(1-p.output/255)*r.height-cy, dd=Math.hypot(dx,dy); if (dd<bd){ bd=dd; best=p; } }
    if (best && bd<=grab) drag={p:best};
    else { const p={input:Math.round(clamp(vx,1,254)), output:Math.round(clamp(vy,0,255))}; if (P.some(q=>Math.abs(q.input-p.input)<3)) return; P.push(p); P.sort((a,b)=>a.input-b.input); drag={p}; adjChanged(L); }
    e.pt=drag.p; draw(); });
  cv.addEventListener('pointermove', ev=>{ if(!drag) return; ev.preventDefault(); const [vx,vy,cx,cy,r]=pos(ev), P=pts(), p=drag.p, i=P.indexOf(p);
    const end = i===0 || i===P.length-1, out = cy<-30 || cy>r.height+30 || cx<-30 || cx>r.width+30;
    if (out && !end && P.length>2){ drag.gone=true; } else drag.gone=false;
    const lo = i>0 ? P[i-1].input+2 : 0, hi = i<P.length-1 ? P[i+1].input-2 : 255;
    p.input=Math.round(clamp(vx,lo,hi)); p.output=Math.round(clamp(vy,0,255)); adjChanged(L); draw(); });
  const up=()=>{ if(!drag) return; if (drag.gone){ const P=pts(), i=P.indexOf(drag.p); if (i>0 && i<P.length-1){ P.splice(i,1); e.pt=null; } adjChanged(L); } drag=null; curvesTabsMark(); draw(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  if (io) for (const [inp,k] of [[io.inI,'input'],[io.outI,'output']]){
    const put=()=>{ const p=e.pt, P=pts(), i=P.indexOf(p); if (i<0) return; let v=Math.round(+inp.value); if (!isFinite(v)) return;
      if (k==='input'){ const lo=i>0?P[i-1].input+2:0, hi=i<P.length-1?P[i+1].input-2:255; v=clamp(v,lo,hi); } else v=clamp(v,0,255);
      p[k]=v; adjChanged(L); curvesTabsMark(); draw(); };
    inp.addEventListener('input', put); inp.addEventListener('change', ()=>{ put(); inp.value = e.pt ? e.pt[k] : ''; });
    inp.addEventListener('keydown', ev=>{ ev.stopPropagation(); if (ev.key==='Enter' || ev.key==='Escape'){ ev.preventDefault(); inp.blur(); } }); }
  requestAnimationFrame(draw);
}
function curvesTabsMark(){ const e=adjEdit; if (!e || adjType(e.L)!=='curves') return; for (const b of document.querySelectorAll('#adjbar .cvtabs button')) b.classList.toggle('used', b.dataset.k!=='rgb' && !curveFlat(e.L.adj[b.dataset.k])); }
function curvesKey(ev){ const e=adjEdit; if (!e || $('#adjbar').hidden) return false;
  const t=ev.target; if (t && t.closest && t.closest('input,textarea,select,[contenteditable]')) return false;
  if (ev.key==='Escape' || ev.key==='Enter'){ adjClose(); return true; }
  if (adjType(e.L)!=='curves') return false;
  const P=e.L.adj[e.ch], p=e.pt, i=P.indexOf(p); if (i<0 || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  if ((ev.key==='Delete' || ev.key==='Backspace')){ if (i>0 && i<P.length-1){ P.splice(i,1); e.pt=null; adjChanged(e.L); curvesTabsMark(); if (e.redraw) e.redraw(); } return true; }
  const st=ev.shiftKey?10:1, mv={ArrowLeft:[-st,0], ArrowRight:[st,0], ArrowUp:[0,st], ArrowDown:[0,-st]}[ev.key]; if (!mv) return false;
  const lo=i>0?P[i-1].input+2:0, hi=i<P.length-1?P[i+1].input-2:255;
  p.input=clamp(p.input+mv[0],lo,hi); p.output=clamp(p.output+mv[1],0,255); adjChanged(e.L); curvesTabsMark(); if (e.redraw) e.redraw(); return true; }
document.addEventListener('keydown', ev=>{ if (curvesKey(ev)){ ev.preventDefault(); ev.stopImmediatePropagation(); } }, true);
/* №211: a press anywhere outside the Curves window closes it (the change is already live). On the canvas — at once, so the stroke
   that follows goes on as usual; elsewhere — right after the click, so a click on a layer row / menu still lands where it was meant
   (a click on another adjustment layer opens that one instead; on this one — keeps the window). */
(function(){ let pend=null;
  document.addEventListener('pointerdown', ev=>{ pend=null; const e=adjEdit; if (!e || $('#adjbar').hidden) return; // №214: every adjustment kind
    const t=ev.target; if (!t || !t.closest || t.closest('#adjbar')) return;
    if (t.closest('#ovl')){ adjClose(); return; }
    pend=e; }, true);
  const later=()=>{ const e=pend; pend=null; if (!e) return; setTimeout(()=>{ if (adjEdit===e) adjClose(); }, 0); };
  document.addEventListener('pointerup', later, true); document.addEventListener('pointercancel', later, true); })();
/* ============ harmonization: fit the colour and light of a pasted fragment to what is around it ============
   Fragment = the active layer's visible pixels (or the selection on it). Reference = what lies under / around it.
   Statistics are matched in Oklab (light: mean + contrast; colour: cast + chroma), baked into a 33³ LUT. */
let harm=null, harmRaf=0;
const HARM_DEF={str:0.7, lum:1, col:1, sat:0, mode:'ring'};
const SRGB2LIN=new Float32Array(256); for (let i=0;i<256;i++){ const c=i/255; SRGB2LIN[i]= c<=0.04045 ? c/12.92 : Math.pow((c+0.055)/1.055,2.4); }
function lin2srgb(x){ x=x<0?0:x>1?1:x; return 255*(x<=0.0031308 ? 12.92*x : 1.055*Math.pow(x,1/2.4)-0.055); }
function toOklab(R,G,B,o){ const r=SRGB2LIN[R], g=SRGB2LIN[G], b=SRGB2LIN[B];
  const l=Math.cbrt(0.4122214708*r+0.5363325363*g+0.0514459929*b), m=Math.cbrt(0.2119034982*r+0.6806995451*g+0.1073969566*b), s=Math.cbrt(0.0883024619*r+0.2817188376*g+0.6299787005*b);
  o[0]=0.2104542553*l+0.7936177850*m-0.0040720468*s; o[1]=1.9779984951*l-2.4285922050*m+0.4505937099*s; o[2]=0.0259040371*l+0.7827717662*m-0.8086757660*s; }
function fromOklab(L,a,b,o){ const l=(L+0.3963377774*a+0.2158037573*b)**3, m=(L-0.1055613458*a-0.0638541728*b)**3, s=(L-0.0894841775*a-1.2914855480*b)**3;
  o[0]=lin2srgb(4.0767416621*l-3.3077115913*m+0.2309699292*s); o[1]=lin2srgb(-1.2684380046*l+2.6097574011*m-0.3413193965*s); o[2]=lin2srgb(-0.0041960863*l-0.7034186147*m+1.7076147010*s); }
function labStats(d, w, n){ // d: RGBA bytes, w: weights 0..1
  let W=0, sL=0, sa=0, sb=0, sL2=0, sC=0; const o=[0,0,0];
  for (let i=0;i<n;i++){ const k=w[i]; if (k<0.02) continue; const j=i*4; toOklab(d[j],d[j+1],d[j+2],o);
    W+=k; sL+=k*o[0]; sL2+=k*o[0]*o[0]; sa+=k*o[1]; sb+=k*o[2]; sC+=k*Math.hypot(o[1],o[2]); }
  if (W<1) return null; const mL=sL/W; return {W, mL, sL:Math.sqrt(Math.max(1e-6,sL2/W-mL*mL)), ma:sa/W, mb:sb/W, mC:sC/W};
}
function harmLUT(f, r, t){
  const N=33, lut=new Float32Array(N*N*N*3), o=[0,0,0], q=[0,0,0];
  const kL=clamp(r.sL/f.sL, 0.7, 1.45), kC=clamp((r.mC+0.004)/(f.mC+0.004), 0.55, 1.6);
  const sL=t.str*t.lum, sC=t.str*t.col, sat=1+t.sat;
  let p=0;
  for (let bi=0;bi<N;bi++) for (let gi=0;gi<N;gi++) for (let ri=0;ri<N;ri++){
    toOklab(Math.round(ri*255/(N-1)), Math.round(gi*255/(N-1)), Math.round(bi*255/(N-1)), o);
    const Lt = r.mL + (o[0]-f.mL)*(1+(kL-1)*0.7), L = o[0] + (Lt-o[0])*sL;
    const at = o[1]*kC + (r.ma - f.ma*kC), bt = o[2]*kC + (r.mb - f.mb*kC);
    const a = (o[1] + (at-o[1])*sC)*sat, b = (o[2] + (bt-o[2])*sC)*sat;
    fromOklab(L,a,b,q); lut[p++]=q[0]; lut[p++]=q[1]; lut[p++]=q[2];
  }
  return lut;
}
function applyHarm(d, w, n, lut){ // in place on RGBA bytes; w: per-pixel blend (null = 1)
  const N=33, S=(N-1)/255, N2=N*N;
  for (let i=0;i<n;i++){ const j=i*4; if (!d[j+3]) continue; const k = w ? w[i] : 1; if (k<0.004) continue;
    const fr=d[j]*S, fg=d[j+1]*S, fb=d[j+2]*S, r0=fr|0, g0=fg|0, b0=fb|0, r1=Math.min(N-1,r0+1), g1=Math.min(N-1,g0+1), b1=Math.min(N-1,b0+1), dr=fr-r0, dg=fg-g0, db=fb-b0;
    for (let c=0;c<3;c++){
      const v = (x,y,z)=>lut[(z*N2+y*N+x)*3+c];
      const c00=v(r0,g0,b0)*(1-dr)+v(r1,g0,b0)*dr, c10=v(r0,g1,b0)*(1-dr)+v(r1,g1,b0)*dr, c01=v(r0,g0,b1)*(1-dr)+v(r1,g0,b1)*dr, c11=v(r0,g1,b1)*(1-dr)+v(r1,g1,b1)*dr;
      const nv=(c00*(1-dg)+c10*dg)*(1-db)+(c01*(1-dg)+c11*dg)*db;
      d[j+c]=d[j+c]+(nv-d[j+c])*k;
    }
  }
}
function compositeBelow(r, cw, ch, idx){ // like compositeRegion, but only layers under index idx
  const c=mk(cw,ch), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high';
  const below = (L)=>doc.layers.indexOf(L)>=idx && !isGroup(L);
  composeTree(x, (x,L)=>{ let src=L.canvas;
    if (L.mask&&L.mask.enabled){ const t=mk(r.w,r.h), tx=ctx2(t); tx.drawImage(L.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h); tx.globalCompositeOperation='destination-in'; tx.drawImage(L.mask.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
      x.globalAlpha=L.opacity; blendDraw(x, L.blend, t,0,0,cw,ch); return; }
    x.globalAlpha=L.opacity; blendDraw(x, L.blend, src,r.x,r.y,r.w,r.h,0,0,cw,ch); }, {map:(c,cv)=>c.drawImage(cv,r.x,r.y,r.w,r.h,0,0,cw,ch), skip:below});
  x.globalAlpha=1; x.globalCompositeOperation='source-over'; return c;
}
function smallRGBA(src, r, sw, sh, maskCanvas){ const c=mk(sw,sh), x=ctx2(c,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(src,r.x,r.y,r.w,r.h,0,0,sw,sh);
  if (maskCanvas){ x.globalCompositeOperation='destination-in'; x.drawImage(maskCanvas,r.x,r.y,r.w,r.h,0,0,sw,sh); } return x.getImageData(0,0,sw,sh).data; }
function harmOpen(){
  if (!doc || xf || edge || stroke || harm) return;
  const L=AL(); if (!L || isGroup(L) || L.kind==='adj'){ toast('Выбери слой с вставленным фрагментом'); return; }
  const idx=doc.layers.indexOf(L), useSel=!!sel;
  // 1) where the fragment is
  let box;
  if (useSel) box = sel.box && sel.box.w ? sel.box : {x:0,y:0,w:doc.w,h:doc.h};
  else { const k=Math.min(1,512/Math.max(doc.w,doc.h)), sw=Math.max(1,Math.round(doc.w*k)), sh=Math.max(1,Math.round(doc.h*k));
    const a=smallRGBA(L.canvas,{x:0,y:0,w:doc.w,h:doc.h},sw,sh,L.mask&&L.mask.enabled?L.mask.canvas:null);
    let x0=sw,y0=sh,x1=-1,y1=-1; for (let y=0;y<sh;y++) for (let x=0;x<sw;x++) if (a[(y*sw+x)*4+3]>8){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; }
    if (x1<0){ toast('Слой пустой'); return; }
    box=clipRect(x0/k-2, y0/k-2, (x1-x0+1)/k+4, (y1-y0+1)/k+4);
    if (box.w*box.h > doc.w*doc.h*0.97 && !doc.layers.slice(0,idx).some(l=>!isGroup(l)&&l.visible)){ toast('Под слоем ничего нет. Выдели вставленный кусок и запусти ещё раз — он подгонится под окружение',3600); return; } }
  harm={ layer:L, idx, useSel, box, t:Object.assign({},HARM_DEF), prev:null };
  harmAnalyze();
  if (!harm) return;
  $('#harmbar').hidden=false; $('#hmHint').textContent = useSel ? 'выделенное под окружение' : 'слой «'+L.name+'» под то, что под ним';
  harmDraw(); harmPreview(); updateSelBar();
}
function harmAnalyze(){
  const h=harm, L=h.layer, box=h.box, all=h.t.mode==='all';
  const m = all ? 0 : Math.round(Math.max(box.w,box.h)*0.18)+8;
  const R = all ? {x:0,y:0,w:doc.w,h:doc.h} : clipRect(box.x-m, box.y-m, box.w+2*m, box.h+2*m);
  const k=Math.min(1,512/Math.max(R.w,R.h)), sw=Math.max(1,Math.round(R.w*k)), sh=Math.max(1,Math.round(R.h*k)), n=sw*sh;
  const lay=smallRGBA(L.canvas,R,sw,sh,L.mask&&L.mask.enabled?L.mask.canvas:null);
  const sm = h.useSel ? smallRGBA(sel.mask,R,sw,sh,null) : null;
  const wf=new Float32Array(n); for (let i=0;i<n;i++){ const a=lay[i*4+3]/255; wf[i]= sm ? a*sm[i*4+3]/255 : a; }
  const comp = h.useSel ? ctx2(compositeRegion(R,sw,sh),{willReadFrequently:true}).getImageData(0,0,sw,sh).data
                        : ctx2(compositeBelow(R,sw,sh,h.idx),{willReadFrequently:true}).getImageData(0,0,sw,sh).data;
  // reference: around the fragment (a ring), or everything else
  const wr=new Float32Array(n), inside = i => (h.useSel ? sm[i*4+3]>25 : wf[i]>0.1);
  if (all){ for (let i=0;i<n;i++) wr[i] = inside(i) ? 0 : comp[i*4+3]/255; }
  else { const g=new Float32Array(n); for (let i=0;i<n;i++) g[i]=inside(i)?0:1e20; edt2d(g,sw,sh); const ring=m*k;
    for (let i=0;i<n;i++){ const dd=Math.sqrt(g[i]); wr[i] = (dd>1.5 && dd<=ring) ? comp[i*4+3]/255 : 0; } }
  const f=labStats(lay,wf,n), r=labStats(comp,wr,n);
  if (!f){ toast('Не нашла фрагмент'); harmClose(); return; }
  if (!r){ toast(all?'Под слоем пусто — не с чем сравнивать':'Вокруг фрагмента пусто — попробуй «Весь фон»'); if(!all){ h.t.mode='all'; harmAnalyze(); } else harmClose(); return; }
  h.f=f; h.r=r;
  // preview source: the box at screen-friendly size
  const pk=Math.min(1,1200/Math.max(box.w,box.h)); h.pw=Math.max(1,Math.round(box.w*pk)); h.ph=Math.max(1,Math.round(box.h*pk));
  const pc=mk(h.pw,h.ph), px=ctx2(pc,{willReadFrequently:true}); px.imageSmoothingQuality='high'; px.drawImage(L.canvas,box.x,box.y,box.w,box.h,0,0,h.pw,h.ph);
  h.src=px.getImageData(0,0,h.pw,h.ph); h.pwts=null;
  if (h.useSel){ const s=smallRGBA(sel.mask,box,h.pw,h.ph,null); h.pwts=new Float32Array(h.pw*h.ph); for (let i=0;i<h.pwts.length;i++) h.pwts[i]=s[i*4+3]/255; }
}
function harmPreview(){ harmRaf=0; const h=harm; if(!h||!h.f) return;
  const lut=harmLUT(h.f,h.r,h.t), d=new Uint8ClampedArray(h.src.data); applyHarm(d,h.pwts,h.pw*h.ph,lut);
  if (!h.prev || h.prev.width!==h.pw || h.prev.height!==h.ph) h.prev=mk(h.pw,h.ph);
  ctx2(h.prev).putImageData(new ImageData(d,h.pw,h.ph),0,0); requestRender(); }
function harmClose(){ harm=null; $('#harmbar').hidden=true; updateSelBar(); requestRender(); }
async function harmApply(){
  const h=harm; if(!h) return; if(!h.f){ harmClose(); return; }
  busy(true,'Подгоняю цвет…'); await nextFrame();
  try{
    const L=h.layer, r=h.box, before=grabH(L.canvas,r), id=grab(L.canvas,r), n=r.w*r.h;
    let w=null; if (h.useSel){ const md=grab(sel.mask,r).data; w=new Float32Array(n); for (let i=0;i<n;i++) w[i]=md[i*4+3]/255; }
    applyHarm(id.data, w, n, harmLUT(h.f,h.r,h.t));
    L.ctx.putImageData(id,r.x,r.y); pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); markDirty();
    toast('Цвет подогнан',1400);
  }catch(e){ console.error(e); toast('Не хватило памяти, попробуй с выделением поменьше'); }
  busy(false); harmClose();
}
const harmSl={};
function harmDraw(){ for (const k of ['str','lum','col','sat']){ harmSl[k](); $('#hm_'+k+'V').textContent = (k==='sat' ? (harm&&harm.t.sat>0?'+':'') : '') + Math.round((harm?harm.t[k]:0)*100) + (k==='sat'?'':'%'); }
  document.querySelectorAll('#hmMode button').forEach(b=>b.classList.toggle('on', !!harm && b.dataset.m===harm.t.mode)); }
for (const [k,min] of [['str',0],['lum',0],['col',0],['sat',-1]]){
  harmSl[k]=hslider($('#hm_'+k), {min, max:1, get:()=>harm?harm.t[k]:0,
    set:v=>{ if(!harm) return; if (k==='sat' && Math.abs(v)<0.04) v=0; harm.t[k]=v; harmDraw(); if(!harmRaf) harmRaf=requestAnimationFrame(harmPreview); }});
}
document.querySelectorAll('#hmMode button').forEach(b=>b.onclick=()=>{ if(!harm || harm.t.mode===b.dataset.m) return; harm.t.mode=b.dataset.m; harmAnalyze(); if(harm){ harmDraw(); harmPreview(); } });
$('#hmApply').onclick=harmApply; $('#hmCancel').onclick=harmClose;
$('#hmReset').onclick=()=>{ if(!harm) return; const m=harm.t.mode; harm.t=Object.assign({},HARM_DEF,{mode:m}); harmDraw(); harmPreview(); };
