"use strict";
/* Проявка · js/core.js — основа: состояние, документ и слои, группы, режимы наложения, вид, отрисовка, история. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ basics ============ */
const $ = s => document.querySelector(s);
const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
/* 16 бит/канал (ПК): холст браузера в полуплавающих числах (float16) — кисть, слои, маски, наложение считаются в 16 битах.
   Документ в 16 битах (doc.bits===16) — все холсты, созданные через mk(), такие же; b16 — задать явно. c._f16 — метка такого холста. */
const F16_OK = (()=>{ try{ if (typeof Float16Array==='undefined') return false; const c=document.createElement('canvas'); c.width=c.height=1; const x=c.getContext('2d',{colorType:'float16'});
  if (!x || !x.getContextAttributes || x.getContextAttributes().colorType!=='float16') return false; return x.getImageData(0,0,1,1,{pixelFormat:'rgba-float16'}).data instanceof Float16Array; }catch(_){ return false; } })();
const doc16 = () => { try{ return !!(doc && doc.bits===16); }catch(_){ return false; } };
const mk = (w,h,b16) => { const c = document.createElement('canvas'); c.width = Math.max(1,w|0); c.height = Math.max(1,h|0);
  if (F16_OK && (b16===undefined ? doc16() : b16)){ const x=c.getContext('2d',{colorType:'float16'}); if (x && x.getContextAttributes().colorType==='float16') c._f16=true; }
  return c; };
const pxf = c => c && c._f16 ? {pixelFormat:'rgba-float16'} : undefined; // getImageData без потери точности (история, сон вкладок, хранение)
const ctx2 = (c, opts) => c.getContext('2d', opts);
let toastT;
function toast(msg, ms=2400){ let t=$('#toast'); if(!t){t=document.createElement('div');t.id='toast';$('#app').appendChild(t);} t.textContent=msg; t.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>t.hidden=true,ms); }
let quietBusy=false, busyLite=false; // №112 busyLite: brush-removal runs quietly — only a model download (in МБ) may cover the screen
function busyChip(on, msg){ // №153: a small pill over the canvas instead of the blurred full-screen cover — the picture stays visible
  let b=$('#bchip'); if (on){ if(!b){ b=document.createElement('div'); b.id='bchip'; b.innerHTML='<i></i><span></span>'; $('#app').appendChild(b); } b.lastChild.textContent=msg||'Работаю…'; b.hidden=false; } else if (b) b.hidden=true; }
function busy(on, msg='Работаю…'){ if (quietBusy && on) return; let b=$('#busy'); if (busyLite && on && !/МБ/.test(msg)){ if(b) b.hidden=true; return; } if(on){ if(!b){b=document.createElement('div');b.id='busy';$('#app').appendChild(b);} b.textContent=msg; b.hidden=false; } else if(b) b.hidden=true; }
const nextFrame = () => new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));

// layer blend modes in Photoshop's order; [key, name, ag-psd name, group]. Keys the canvas cannot do itself are drawn by blendDraw on the GPU
const BLENDS = [
  ['source-over','Обычный','normal',0],['dissolve','Растворение','dissolve',0],
  ['darken','Затемнение','darken',1],['multiply','Умножение','multiply',1],['color-burn','Затемнение основы','color burn',1],['linear-burn','Линейный затемнитель','linear burn',1],['darker-color','Темнее','darker color',1],
  ['lighten','Замена светлым','lighten',2],['screen','Экран','screen',2],['color-dodge','Осветление основы','color dodge',2],['lighter','Линейный осветлитель (добавить)','linear dodge',2],['lighter-color','Светлее','lighter color',2],
  ['overlay','Перекрытие','overlay',3],['soft-light','Мягкий свет','soft light',3],['hard-light','Жёсткий свет','hard light',3],['vivid-light','Яркий свет','vivid light',3],['linear-light','Линейный свет','linear light',3],['pin-light','Точечный свет','pin light',3],['hard-mix','Жёсткое смешение','hard mix',3],
  ['difference','Разница','difference',4],['exclusion','Исключение','exclusion',4],['subtract','Вычитание','subtract',4],['divide','Разделить','divide',4],
  ['hue','Цветовой тон','hue',5],['saturation','Насыщенность','saturation',5],['color','Цветность','color',5],['luminosity','Яркость','luminosity',5]];
const BLEND_GROUPS=['Обычные','Затемнение','Осветление','Контраст','Сравнение','Компоненты'];
const blendOptions = withPass => (withPass?'<option value="pass">Сквозной</option>':'')+BLEND_GROUPS.map((g,i)=>`<optgroup label="${g}">`+BLENDS.filter(b=>b[3]===i).map(b=>`<option value="${b[0]}">${b[1]}</option>`).join('')+'</optgroup>').join('');
const blendToPsd = b => (BLENDS.find(x=>x[0]===b)||BLENDS[0])[2];
const psdToBlend = p => (BLENDS.find(x=>x[2]===p)||BLENDS[0])[0];

const FX_TOOLS=['dodge','burn','sponge','blur','sharpen','smudge'], FX_FLOW=0.6;
const isDB = L => !!L && L.kind!=='group' && ['overlay','soft-light','hard-light'].includes(L.blend); // grey dodge&burn layer
/* plain div slider: no <input>, so Apple Pencil never triggers Scribble handwriting on it */
function hslider(el, o){
  el.classList.add('hs'); el.setAttribute('role','slider'); el.tabIndex=0;
  el.innerHTML='<div class="hf"></div><div class="hk"></div>';
  const f=el.firstChild, k=el.lastChild; let on=false;
  const draw=()=>{ const v=o.get(), t=(v-o.min)/(o.max-o.min)*100; f.style.width=t+'%'; k.style.left=t+'%'; el.setAttribute('aria-valuenow',Math.round(v*100)); };
  const at=e=>{ const r=el.getBoundingClientRect(); const t=clamp((e.clientX-r.left)/r.width,0,1); o.set(o.min+t*(o.max-o.min)); draw(); };
  el.addEventListener('pointerdown',e=>{ e.preventDefault(); e.stopPropagation(); on=true; try{el.setPointerCapture(e.pointerId);}catch(_){} o.start&&o.start(); at(e); });
  el.addEventListener('pointermove',e=>{ if(on){ e.preventDefault(); at(e); } });
  const end=()=>{ if(!on) return; on=false; o.end&&o.end(); };
  el.addEventListener('pointerup',end); el.addEventListener('pointercancel',end);
  el.addEventListener('keydown',e=>{ const st=(o.max-o.min)/50; if(e.key==='ArrowRight'||e.key==='ArrowLeft'){ e.preventDefault(); o.start&&o.start(); o.set(clamp(o.get()+(e.key==='ArrowRight'?st:-st),o.min,o.max)); draw(); o.end&&o.end(); } });
  draw(); return draw;
}
/* ============ state ============ */
const S = {
  tool:'brush', color:'#2b2f3a', bgColor:'#ffffff', size:40, opacity:1, hardness:0.6, flow:0.3, smooth:0.35,
  pSize:true, pOpac:true, eraserSize:80, selMode:'new', fingerDraw:false, xfFree:false,
  wandTol:0.13, wandContig:true, wandSoft:true, wandAll:false,
  retouchAll:false, cloneAligned:true, cloneFlow:1, penHoldPick:true,
  dbRange:'mid', dbExp:0.35, dbProtect:true, blurAmt:0.35, sharpAmt:0.4, fxFlow:0.6, spMode:'desat', spAmt:0.4, spVib:true, smudge:0.6, fxAll:false,
  liqMode:'push', liqSize:260, liqAmt:0.6, liqDens:0.5, liqCCW:false, liqMesh:false, // №197 brushId:'round', eraserBrush:'round', toolSizes:{}, // №154: свой размер у каждого инструмента
  gradType:'linear', gradMode:'fgbg', gradRev:false, gradDither:true
};
let doc = null;          // {w,h,name,layers:[], active, editMask}
let view = {x:0,y:0,s:1,r:0};
let penHand=false; // №123 Островок «Рука»: the next pen / mouse drag on the canvas pans, then the tool is back
let bird=null; // №122 «Обзор» (bird's-eye), see birdOpen
let dpr = Math.min(window.devicePixelRatio||1, 2);
let sel = null;          // {mask canvas, polys:[[x,y]...], bbox:{x,y,w,h}, inverted}
let stroke = null;       // active stroke
let xf = null;           // active transform
let lassoPts = null, rectSel = null;
const docClamp = q => doc ? [Math.max(0,Math.min(doc.w,q[0])), Math.max(0,Math.min(doc.h,q[1]))] : q; // №99: the lasso runs along the canvas edge, never past it
let hover = null;        // pen hover position in screen px
let stageRect = null;    // cached; reading layout on every pointer event forces reflow
let uid = 1;

/* ============ canvases ============ */
const vc = $('#view'), oc = $('#ovl'), vx = ctx2(vc), ox = ctx2(oc);
let comp, tLayer, tStroke, tMask, strokeBuf = null;
function sizeStage(){ stageRect=null;
  const st = $('#stage'); dpr = Math.min(window.devicePixelRatio||1, 2);
  const W = Math.round(st.clientWidth*dpr), H = Math.round(st.clientHeight*dpr);
  for (const c of [vc, oc]) { c.width = W; c.height = H; }
  scrMake(W,H);
  requestRender();
}

/* №255 16 bit: the screen buffers follow the document's depth (a 16-bit picture is composed in float and dithered once, on
   the way to the 8-bit screen — no bands on screen either); they are marked _scr: GPU passes on them stay fast (8-bit out,
   dithered on the GPU), passes on document-size canvases of a 16-bit document keep full precision (glHQ) */
function scrMake(W,H){ const b=doc16(); comp=mk(W,H,b); tLayer=mk(W,H,b); tStroke=mk(W,H,b); tMask=mk(W,H,b); for (const c of [comp,tLayer,tStroke,tMask]) c._scr=true; }
function scrRebit(){ scrMake(comp.width, comp.height); liveCacheFree(); previewDrop(); grpPool=[]; clipPool=null; if (typeof adjPool!=='undefined') adjPool.length=0; }
let scrNoise=null;
function scrDither(x, R){ // ±½ level of fixed noise before the float picture becomes 8-bit on screen (like Photoshop's dither)
  if (!x.canvas._f16) return;
  if (!scrNoise){ const N=64, c=mk(N,N,true), f=new Float16Array(N*N*4); let s=0x9e3779b9;
    for (let i=0;i<N*N;i++){ s^=s<<13; s^=s>>>17; s^=s<<5; s>>>=0; f[i*4]=f[i*4+1]=f[i*4+2]=1; f[i*4+3]=(s/4294967296)/255; }
    ctx2(c).putImageData(new ImageData(f,N,N,{pixelFormat:'rgba-float16'}),0,0); scrNoise=x.createPattern(c,'repeat'); }
  x.save(); x.setTransform(1,0,0,1,0,0); x.globalAlpha=1; x.globalCompositeOperation='lighter'; x.fillStyle=scrNoise;
  if (R) x.fillRect(...R); else x.fillRect(0,0,x.canvas.width,x.canvas.height); x.restore(); }
/* 16-bit GPU passes on document canvases: the source goes up as half-float, the pass renders into an RGBA16F target,
   which is read back in bands into the float16 canvas (rows flipped; premultiplied output is un-premultiplied) */
function glUp(gl, c){ if (c._f16) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,gl.RGBA,gl.HALF_FLOAT,c); else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c); }
function glHQ(G, W, H){
  const gl=G.gl; if (G.hq===undefined) G.hq=!!gl.getExtension('EXT_color_buffer_float'); if (!G.hq) return false;
  if (!G.hqT || G.hqW!==W || G.hqH!==H){ if (G.hqT) gl.deleteTexture(G.hqT); const u=gl.getParameter(gl.ACTIVE_TEXTURE); gl.activeTexture(gl.TEXTURE7);
    G.hqT=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,G.hqT); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,W,H,0,gl.RGBA,gl.HALF_FLOAT,null); gl.activeTexture(u);
    G.hqF=G.hqF||gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER,G.hqF); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,G.hqT,0); G.hqW=W; G.hqH=H;
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){ gl.bindFramebuffer(gl.FRAMEBUFFER,null); G.hq=false; return false; } }
  else gl.bindFramebuffer(gl.FRAMEBUFFER,G.hqF);
  gl.viewport(0,0,W,H); return true; }
function glHQRead(G, W, H, premul, ctx){ // replaces ctx's canvas (W×H) by the target, like drawImage with 'copy' (but keeps ctx's clip)
  const gl=G.gl, B=Math.max(1,Math.min(H,Math.floor(1048576/W))), f=new Float32Array(W*B*4), h=new Float16Array(W*B*4), band=mk(W,B,true), bx=ctx2(band);
  ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=1; ctx.globalCompositeOperation='source-over';
  for (let y0=0; y0<H; y0+=B){ const n=Math.min(B,H-y0); gl.readPixels(0,H-y0-n,W,n,gl.RGBA,gl.FLOAT,f);
    for (let r=0;r<n;r++){ const s=(n-1-r)*W*4, d=r*W*4; for (let i=0;i<W*4;i+=4){ const a=f[s+i+3];
      if (!premul){ h[d+i]=f[s+i]; h[d+i+1]=f[s+i+1]; h[d+i+2]=f[s+i+2]; h[d+i+3]=a; }
      else if (a>0){ h[d+i]=f[s+i]/a; h[d+i+1]=f[s+i+1]/a; h[d+i+2]=f[s+i+2]/a; h[d+i+3]=a; } else h[d+i]=h[d+i+1]=h[d+i+2]=h[d+i+3]=0; } }
    bx.putImageData(new ImageData(n===B ? h : h.subarray(0,W*n*4),W,n,{pixelFormat:'rgba-float16'}),0,0);
    ctx.clearRect(0,y0,W,n); ctx.drawImage(band,0,0,W,n,0,y0,W,n); }
  ctx.restore(); gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  if (W*H>4e6){ gl.deleteTexture(G.hqT); G.hqT=null; } }

/* ============ document & layers ============ */
function newLayer(name, fillWhite){
  const c = mk(doc.w, doc.h); const x = ctx2(c);
  if(!x) throw new Error('mem');
  if (fillWhite){ x.fillStyle='#fff'; x.fillRect(0,0,doc.w,doc.h); }
  return { id: uid++, name, canvas:c, ctx:x, visible:true, opacity:1, blend:'source-over', mask:null, parent:null, dirty:true };
}
function newMask(L, fromSel, hide){ // №192 hide: Alt+click «+ Маска» — black mask (with a selection — inverted, like Photoshop)
  const c = mk(doc.w, doc.h), x = ctx2(c);
  if (hide){ if (sel){ x.fillStyle='#fff'; x.fillRect(0,0,doc.w,doc.h); x.globalCompositeOperation='destination-out'; x.drawImage(sel.mask,0,0); x.globalCompositeOperation='source-over'; } }
  else if (fromSel && sel){ x.drawImage(sel.mask,0,0); }
  else { x.fillStyle='#fff'; x.fillRect(0,0,doc.w,doc.h); }
  return { canvas:c, ctx:x, enabled:true };
}
function createDoc(w,h,name='Без названия'){
  tabsLeave();
  clearHistory(); sel=null; xf=null; stroke=null; strokeBuf=null;
  resetDocState();
  doc = { id:newDocId(), owner:acctId(), keys:[], w, h, name, dpi:300, layers:[], active:0, editMask:false }; // №126: 300 ppi by the standard
  doc.layers.push(Object.assign(newLayer('Фон', true)));
  doc.layers.push(newLayer('Слой 1'));
  doc.active = 1;
  fitView(); layersChanged(); updateSelBar(); markDirty(); doc.pristine=true;
}
const AL = () => doc.layers[doc.active];
/* ---- groups: doc.layers stays a flat bottom-to-top list; a group header sits right above its members, every item knows its parent ---- */
const isGroup = L => !!L && L.kind==='group';
let gid=1;
function newGroup(name){ return { id: uid++, kind:'group', name: name||('Группа '+(gid++)), visible:true, opacity:1, blend:'pass', collapsed:false, parent:null, mask:null, dirty:false, saved:true }; }
const kidsOf = P => doc.layers.filter(x=>x.parent===P);
function isDesc(x,G){ for(let p=x.parent;p;p=p.parent) if(p===G) return true; return false; }
function depthOf(x){ let d=0; for(let p=x.parent;p;p=p.parent) d++; return d; }
function shown(x){ for(let p=x;p;p=p.parent) if(!p.visible) return false; return true; }
// №244: really seen on the picture — also not clipped to a hidden layer (Photoshop hides the whole clipped stack with its base)
function seen(x){ for(let p=x;p;p=p.parent){ if(!p.visible) return false; if (p.clip){ const b=clipBase(p); if (b && !b.visible) return false; } } return true; }
function blockStart(X){ let s=doc.layers.indexOf(X); while(s>0 && isDesc(doc.layers[s-1],X)) s--; return s; }
function pixelOnly(maskOk, read){ const L=AL();
  if (L.smart && !read && !(maskOk && doc.editMask && L.mask)){ smartBlocked(L); return false; } // №109: no painting on a smart object (like Photoshop) — the toast offers to rasterise
  if (L.kind==='adj'){ if (maskOk && doc.editMask && L.mask) return true; toast('Это корректирующий слой: на нём рисуется только маска (кисть и ластик)',2600); return false; }
  if(!isGroup(L)) return true; if(maskOk && doc.editMask && L.mask) return true;
  toast(L.mask?'Выбрана группа. Выбери слой внутри или миниатюру маски группы':'Выбрана группа. Выбери слой внутри неё',2400); return false; }
/* ============ Photoshop blend modes the canvas does not have (dissolve, linear burn, darker/lighter colour,
   vivid / linear / pin light, hard mix, subtract, divide) — computed on the GPU against what is already drawn ============ */
const GPU_BLENDS={'dissolve':1,'linear-burn':2,'darker-color':3,'lighter-color':4,'vivid-light':5,'linear-light':6,'pin-light':7,'hard-mix':8,'subtract':9,'divide':10};
const BGL={}; let blendTmp=null;
function bglGet(){
  if (BGL.failed) return null; if (BGL.gl && !BGL.gl.isContextLost()) return BGL;
  try{
    const c=document.createElement('canvas'); c.width=c.height=1;
    const gl=c.getContext('webgl2',{premultipliedAlpha:true, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
    if (!gl) throw new Error('no webgl2');
    const sh=(type,src)=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr=gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position=vec4(p,0.0,1.0); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
uniform sampler2D bd; uniform sampler2D sc; uniform float op; uniform int mode; uniform float dith; in vec2 uv; out vec4 o;
float burn(float b,float s){ return b>=1.0 ? 1.0 : s<=0.0 ? 0.0 : 1.0-min(1.0,(1.0-b)/s); }
float dodge(float b,float s){ return b<=0.0 ? 0.0 : s>=1.0 ? 1.0 : min(1.0,b/(1.0-s)); }
float vivid(float b,float s){ return s<=0.5 ? burn(b,2.0*s) : dodge(b,2.0*(s-0.5)); }
float hash(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p.yx+19.19); return fract((p.x+p.y)*p.x); }
void main(){
  vec4 B=texture(bd,uv), S=texture(sc,uv);                    // straight (not premultiplied) colours
  float as=S.a*op; vec3 cb=B.rgb, cs=S.rgb, r=cs;
  if (mode==1){ as = hash(floor(gl_FragCoord.xy)) < as ? 1.0 : 0.0; }
  else if (mode==2) r=max(cb+cs-1.0,0.0);
  else if (mode==3) r = dot(cs,vec3(1.0)) < dot(cb,vec3(1.0)) ? cs : cb;
  else if (mode==4) r = dot(cs,vec3(1.0)) > dot(cb,vec3(1.0)) ? cs : cb;
  else if (mode==5) r=vec3(vivid(cb.r,cs.r),vivid(cb.g,cs.g),vivid(cb.b,cs.b));
  else if (mode==6) r=clamp(cb+2.0*cs-1.0,0.0,1.0);
  else if (mode==7) r=mix(min(cb,2.0*cs), max(cb,2.0*cs-1.0), step(0.5,cs));
  else if (mode==8) r=step(1.0,cb+cs);
  else if (mode==9) r=max(cb-cs,0.0);
  else if (mode==10) r=vec3(cs.r<=0.0?1.0:min(1.0,cb.r/cs.r), cs.g<=0.0?1.0:min(1.0,cb.g/cs.g), cs.b<=0.0?1.0:min(1.0,cb.b/cs.b));
  vec3 mixd=(1.0-B.a)*cs + B.a*r;                               // where the backdrop is empty the layer shows as it is
  float ao=as+B.a*(1.0-as);
  o=vec4(as*mixd + (1.0-as)*B.a*cb, ao);                        // premultiplied out
  if (dith>0.0) o.rgb=clamp(o.rgb+(hash(gl_FragCoord.xy+vec2(17.31,5.13))-0.5)/255.0, 0.0, o.a); // №255 16-bit screen
}`));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    const tex=unit=>{ const t=gl.createTexture(); gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,t);
      for (const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v); return t; };
    const tB=tex(0), tS=tex(1);
    const U={bd:gl.getUniformLocation(pr,'bd'), sc:gl.getUniformLocation(pr,'sc'), op:gl.getUniformLocation(pr,'op'), mode:gl.getUniformLocation(pr,'mode'), dith:gl.getUniformLocation(pr,'dith')};
    gl.uniform1i(U.bd,0); gl.uniform1i(U.sc,1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    c.addEventListener('webglcontextlost', e=>{ e.preventDefault(); gpuNote('видеочасть сброшена (WebGL: режимы наложения)'); BGL.gl=null; });
    Object.assign(BGL,{gl, canvas:c, tB, tS, U}); return BGL;
  }catch(e){ console.warn('blend modes: no WebGL2', e); BGL.failed=true; return null; }
}
// ctx.drawImage(...args) with a layer blend mode; uses ctx's current transform and globalAlpha
function blendDraw(ctx, mode, ...args){
  const m=GPU_BLENDS[mode];
  if (!m){ ctx.globalCompositeOperation=mode||'source-over'; ctx.drawImage(...args); return; }
  const G=bglGet(); if (!G){ ctx.globalCompositeOperation='source-over'; ctx.drawImage(...args); return; }
  const dst=ctx.canvas, W=dst.width, H=dst.height, op=ctx.globalAlpha;
  const F=!!dst._f16, HQ=F && !dst._scr; // №255: a 16-bit target — the layer goes up in half-float
  if (!blendTmp || !!blendTmp._f16!==F){ blendTmp=F ? mk(1,1,true) : document.createElement('canvas'); }
  if (blendTmp.width!==W || blendTmp.height!==H){ blendTmp.width=W; blendTmp.height=H; }
  const t=ctx2(blendTmp); t.setTransform(1,0,0,1,0,0); t.globalAlpha=1; t.globalCompositeOperation='source-over'; t.clearRect(0,0,W,H);
  t.imageSmoothingEnabled=ctx.imageSmoothingEnabled; t.imageSmoothingQuality=ctx.imageSmoothingQuality; t.setTransform(ctx.getTransform()); t.drawImage(...args); t.setTransform(1,0,0,1,0,0);
  const gl=G.gl;
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,G.tB); glUp(gl,dst);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,G.tS); glUp(gl,blendTmp);
  const hq = HQ && glHQ(G,W,H);
  if (!hq){ if (G.canvas.width!==W || G.canvas.height!==H){ G.canvas.width=W; G.canvas.height=H; } gl.viewport(0,0,W,H); }
  gl.uniform1f(G.U.op,op); gl.uniform1i(G.U.mode,m); gl.uniform1f(G.U.dith, F && !hq ? 1 : 0); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3);
  if (hq) glHQRead(G,W,H,true,ctx);
  else { ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=1; ctx.globalCompositeOperation='copy'; ctx.drawImage(G.canvas,0,0); ctx.restore(); }
  if (W*H>4e6){ t.clearRect(0,0,W,H); }
}

/* composite the tree: pass-through groups at 100% draw straight through, others are flattened on a temp canvas first */
let grpPool=[];
// opt.map(ctx, docCanvas, item) draws a document-sized canvas with the same mapping the leaves use (needed for group masks)
const mapIdentity=(c,cv)=>c.drawImage(cv,0,0);
let clipPool=null;
/* №173: what a clip base lets through, as doc-sized canvases: a layer — its pixels and mask; a group — everything inside it
   (with its mask), rendered once and kept until something changes */
const CLIP_NOL={};
function groupAlpha(G){ const key=contentVer+'|'+structVer+'|'+(G.mask&&G.mask.enabled?1:0);
  if (G._ga && G._ga.k===key && G._ga.c.width===doc.w && G._ga.c.height===doc.h) return G._ga.c;
  const c=(G._ga && G._ga.c.width===doc.w && G._ga.c.height===doc.h) ? G._ga.c : mk(doc.w,doc.h), x=ctx2(c);
  x.setTransform(1,0,0,1,0,0); x.globalAlpha=1; x.globalCompositeOperation='source-over'; x.clearRect(0,0,doc.w,doc.h);
  composeTree(x, leafFull, {}, G, 50);
  if (G.mask && G.mask.enabled){ x.globalCompositeOperation='destination-in'; x.drawImage(G.mask.canvas,0,0); x.globalCompositeOperation='source-over'; }
  G._ga={k:key, c}; return c; }
function clipMasks(base){ return isGroup(base) ? [[groupAlpha(base), CLIP_NOL]] : [[base.canvas, base], ...(base.mask && base.mask.enabled ? [[base.mask.canvas, base]] : [])]; }
function clipComposite(ctx, leaf, opt, L, base){ // №103: draw L alone, keep it only where the base layer (and its mask) has pixels, then blend it in
  const cw=ctx.canvas.width, ch=ctx.canvas.height; let t=clipPool;
  if (!t || t.width!==cw || t.height!==ch || !!t._f16!==!!ctx.canvas._f16){ t=mk(cw,ch,!!ctx.canvas._f16); if (typeof comp!=='undefined' && comp && cw===comp.width && ch===comp.height) clipPool=t; }
  t._scr=ctx.canvas._scr;
  const tx=ctx2(t); tx.setTransform(1,0,0,1,0,0); tx.globalAlpha=1; tx.globalCompositeOperation='source-over'; tx.clearRect(0,0,cw,ch);
  tx.imageSmoothingEnabled=ctx.imageSmoothingEnabled; tx.imageSmoothingQuality=ctx.imageSmoothingQuality; tx.setTransform(ctx.getTransform());
  const bl=L.blend; L.blend='source-over'; try{ leaf(tx, L); } finally{ L.blend=bl; }
  tx.setTransform(1,0,0,1,0,0); tx.globalAlpha=1;
  for (const [cv, owner] of clipMasks(base)){
    tx.save(); tx.setTransform(1,0,0,1,0,0); tx.globalCompositeOperation='destination-in'; (opt.map||mapIdentity)(tx, cv, owner); tx.restore(); }
  tx.globalCompositeOperation='source-over';
  ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=1; blendDraw(ctx, L.blend==='pass'?'source-over':L.blend, t, 0, 0); ctx.restore();
}
function composeTree(ctx, leaf, opt={}, P=opt.P||null, depth=0){
  for (const L of doc.layers){ if (L.parent!==P || !L.visible) continue;
    if (opt.skip && opt.skip(L)) continue;
    if (L.clip && opt.noClip!==L){ const base=clipBase(L); if (base && !base.visible) continue; } // №244: like Photoshop — a hidden base hides its whole clipped stack, corrections too
    if (L.kind==='adj'){ adjComposite(ctx, L, opt); continue; }
    if (L.clip && opt.noClip!==L){ const base=clipBase(L); if (base){
        if (!isGroup(L)){ clipComposite(ctx, leaf, opt, L, base); continue; }
        // №173: a clipped group — rendered alone (as an isolated group), then kept only where the base is
        const P=L.parent, sk=opt.skip; clipComposite(ctx, (tx,G)=>composeTree(tx, leaf, Object.assign({}, opt, {noClip:G, skip:X=>(X.parent===P && X!==G) || !!(sk && sk(X))}), P, depth+1), opt, L, base); continue; } }
    if (!isGroup(L)){ leaf(ctx,L); continue; }
    const gm = L.mask && L.mask.enabled;
    if (L.blend==='pass' && L.opacity>=1 && !gm){ composeTree(ctx, leaf, opt, L, depth+1); continue; }
    const cw=ctx.canvas.width, ch=ctx.canvas.height; let t=grpPool[depth];
    if (!t || t.width!==cw || t.height!==ch || !!t._f16!==!!ctx.canvas._f16){ t=mk(cw,ch,!!ctx.canvas._f16); if (cw===comp.width && ch===comp.height) grpPool[depth]=t; }
    t._scr=ctx.canvas._scr;
    const tx=ctx2(t); tx.setTransform(1,0,0,1,0,0); tx.globalAlpha=1; tx.globalCompositeOperation='source-over'; tx.clearRect(0,0,cw,ch);
    tx.imageSmoothingEnabled=ctx.imageSmoothingEnabled; tx.imageSmoothingQuality=ctx.imageSmoothingQuality;
    if (L.blend==='pass'){ // №148: сквозная группа с непрозрачностью / маской — как в Фотошопе: участники ложатся на то, что под группой,
      // а результат смешивается с подложкой на opacity × маска (было: считалась отдельно — «Перекрытие» внутри ложилось на пустоту, серой пеленой)
      tx.drawImage(ctx.canvas,0,0); tx.setTransform(ctx.getTransform()); composeTree(tx, leaf, opt, L, depth+1); tx.setTransform(1,0,0,1,0,0);
      let k=null; if (gm){ k=mk(cw,ch,!!ctx.canvas._f16); const kx=ctx2(k); kx.fillStyle='#fff'; kx.fillRect(0,0,cw,ch); kx.globalCompositeOperation='destination-in'; (opt.map||mapIdentity)(kx, L.mask.canvas, L);
        tx.save(); tx.globalAlpha=1; tx.globalCompositeOperation='destination-in'; tx.drawImage(k,0,0); tx.restore(); } // №216: leaves of flatten / compositeRegion leave their opacity on tx — it must not weaken the group mask (export and «Слить видимые» lost opacity)
      ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=L.opacity; ctx.globalCompositeOperation='destination-out'; // подложка × (1 − k)
      if (k) ctx.drawImage(k,0,0); else { ctx.fillStyle='#000'; ctx.fillRect(0,0,cw,ch); }
      ctx.globalCompositeOperation='lighter'; ctx.drawImage(t,0,0); ctx.restore(); continue; } // + результат × k
    tx.setTransform(ctx.getTransform());
    composeTree(tx, leaf, opt, L, depth+1);
    if (gm){ tx.save(); tx.setTransform(1,0,0,1,0,0); tx.globalAlpha=1; tx.globalCompositeOperation='destination-in'; (opt.map||mapIdentity)(tx, L.mask.canvas, L); tx.restore(); }
    ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=L.opacity; blendDraw(ctx, L.blend==='pass'?'source-over':L.blend, t,0,0); ctx.restore();
  }
}
function leafFull(x,L){ let src=L.canvas;
  if (L.mask&&L.mask.enabled){ src=mk(doc.w,doc.h); const t=ctx2(src); t.drawImage(L.canvas,0,0); t.globalCompositeOperation='destination-in'; t.drawImage(L.mask.canvas,0,0); }
  x.globalAlpha=L.opacity; blendDraw(x, L.blend, src,0,0); x.globalAlpha=1; x.globalCompositeOperation='source-over'; }
/* structural edits are undone by restoring the whole order + parents (cheap: only references) */
function structSnap(){ return { list:doc.layers.slice(), par:doc.layers.map(x=>x.parent), act:doc.active }; }
function structLoad(st){ doc.layers=st.list.slice(); st.list.forEach((x,i)=>x.parent=st.par[i]); doc.active=st.act; doc.editMask=false; }
function structEdit(fn, msg){ const b=structSnap(); if (fn()===false) return; const a=structSnap(); pushHist({undo(){structLoad(b);}, redo(){structLoad(a);}, ls:[...new Set([...b.list,...a.list])]}); /* ls: №251 — a sleeping tab finds layers kept only by its history */ layersChanged(); requestRender(); markDirty(); if(msg) toast(msg,1600); }
function moveBlock(X, to, P){
  if (P && (P===X || isDesc(P,X))) return false;
  const s=blockStart(X), e=doc.layers.indexOf(X), n=e-s+1;
  if (to>=s && to<=e+1 && X.parent===P) return false;
  if (to>s && to<=e) return false;
  const blk=doc.layers.splice(s,n); if (to>e) to-=n; doc.layers.splice(to,0,...blk); X.parent=P; doc.active=doc.layers.indexOf(X); return true;
}
function memMB(){
  let n = 0; for (const L of doc.layers){ if(isGroup(L)) continue; if (L.kind!=='adj') n++; if (L.mask) n++; }
  if (strokeBuf) n++; if (sel) n++;
  return Math.round(n*doc.w*doc.h*4/1048576 + histBytes/1048576);
}

/* ============ view ============ */
function viewFree(){ // the part of the stage the floating bars leave free
  const st=$('#stage'), sr=st.getBoundingClientRect(), ui=!document.body.classList.contains('hideui');
  const RU = ui && rulersOn ? RULER_W+6 : 0; // the rulers take a strip along the top bar and the tool rail
  const L = ui ? Math.max(0, $('#rail').getBoundingClientRect().right - sr.left) + RU : 0, T = ui ? Math.max(0, $('#top').getBoundingClientRect().bottom - sr.top) + RU : 0;
  const R = ($('#layers').hidden ? 0 : Math.min(316, st.clientWidth*0.5)) + (ui && $('#airail') ? 58 : 0);
  return {L, T, W:st.clientWidth-L-R, H:st.clientHeight-T}; }
function fitView(){
  if (!doc || $('#stage').clientWidth<10 || $('#stage').clientHeight<10) return;
  // the bars float over the canvas: fit the picture into what they leave free
  const {L,T,W,H}=viewFree();
  const s = Math.min(W/doc.w, H/doc.h)*0.92;
  view = { s, r:0, x:L+(W-doc.w*s)/2, y:T+(H-doc.h*s)/2 };
  requestRender();
}
function viewM(){ // doc -> CSS px
  const c=Math.cos(view.r)*view.s, s=Math.sin(view.r)*view.s;
  return [c,s,-s,c,view.x,view.y];
}
function setVT(ctx, extra){ const m=viewM(); ctx.setTransform(m[0]*dpr,m[1]*dpr,m[2]*dpr,m[3]*dpr,m[4]*dpr,m[5]*dpr); if(extra) ctx.transform(...extra); }
function toDoc(px,py){ const dx=px-view.x, dy=py-view.y, c=Math.cos(-view.r), s=Math.sin(-view.r); return [(dx*c-dy*s)/view.s, (dx*s+dy*c)/view.s]; }
function toScr(x,y,extra){ if(extra){ const [a,b,c,d,e,f]=extra; const nx=a*x+c*y+e, ny=b*x+d*y+f; x=nx; y=ny; } const m=viewM(); return [m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]]; }

/* ============ rendering ============ */
let needRender=false;
function requestRender(){ fullPending=true; if(!needRender){ needRender=true; requestAnimationFrame(render); } }
function requestStrokeRender(){ if(!needRender){ needRender=true; requestAnimationFrame(render); } }
/* While one layer is being changed live (brush stroke, liquify, transform, filter / harmonization preview), everything
   under and over it is cached in screen space: a frame draws 3 images instead of every layer, and during strokes only
   the piece under the new dabs is redrawn — the line keeps up with the Pencil even on heavy documents */
let fullPending=true, strokeCache=null, RCLIP=null, scBelow=null, scAbove=null, liveDirty=null, structVer=0;
function strokeCacheDrop(){ strokeCache=null; liveDirty=null; }
function addLiveDirty(x0,y0,x1,y1){ const d=liveDirty; if(!d) liveDirty={x0,y0,x1,y1}; else { d.x0=Math.min(d.x0,x0); d.y0=Math.min(d.y0,y0); d.x1=Math.max(d.x1,x1); d.y1=Math.max(d.y1,y1); } }
function liveLayer(){
  if (!doc) return null;
  if (stroke) return stroke.layer;
  if (liqStroke) return liqStroke.s.layer;
  if (xf) return (xf.parts || (xf.maskParts && [...xf.maskParts.keys()].some(o=>o!==xf.layer))) ? null : xf.layer;
  if (pup && pup.prev && pup.pins.length) return pup.layer;
  if (filt && filt.prev) return filt.layer;
  if (harm && harm.prev) return harm.layer;
  return null;
}
function liveKey(L){ return L.id+'|'+view.x+'|'+view.y+'|'+view.s+'|'+view.r+'|'+comp.width+'|'+comp.height+'|'+contentVer+'|'+structVer; }
function liveCache(L){ const k=liveKey(L); if (strokeCache && strokeCache.k===k) return strokeCache; strokeCache=strokeCacheBuild(L); if (strokeCache) strokeCache.k=k; return strokeCache; }
function strokeCacheBuild(L){
  if (!L || isGroup(L) || L.kind==='adj' || L.clip) return null;
  for (let g=L.parent; g; g=g.parent) if (g.blend!=='pass' || g.opacity<1 || (g.mask&&g.mask.enabled)) return null;
  if (doc.layers.some(X=>X.clip && X.kind!=='adj' && X.visible && clipBase(X)===L)) return null;
  const idx=doc.layers.indexOf(L), anc=new Set(); for (let g=L.parent; g; g=g.parent) anc.add(g);
  for (let i=idx+1;i<doc.layers.length;i++){ const X=doc.layers[i]; if (anc.has(X) || !shown(X)) continue;
    if (X.kind==='adj') return null; if (isGroup(X) ? !['pass','source-over'].includes(X.blend) : X.blend!=='source-over') return null; }
  const W=comp.width, H=comp.height;
  for (const k of ['scBelow','scAbove']){ let c = k==='scBelow' ? scBelow : scAbove; if (!c || c.width!==W || c.height!==H || !!c._f16!==!!comp._f16){ c=mk(W,H,!!comp._f16); c._scr=true; if (k==='scBelow') scBelow=c; else scAbove=c; } }
  const bi=X=>isGroup(X) ? blockStart(X)>idx : doc.layers.indexOf(X)>=idx, ai=X=>isGroup(X) ? doc.layers.indexOf(X)<idx : doc.layers.indexOf(X)<=idx;
  for (const [c,skip] of [[scBelow,bi],[scAbove,ai]]){ const x=ctx2(c); x.setTransform(1,0,0,1,0,0); x.globalAlpha=1; x.globalCompositeOperation='source-over'; x.clearRect(0,0,W,H);
    x.imageSmoothingEnabled=view.s<2.5; x.imageSmoothingQuality=view.s<1?'medium':'low';
    x.save(); setVT(x); x.beginPath(); x.rect(0,0,doc.w,doc.h); x.clip(); composeTree(x, drawLayer, {map:renderGroupMask, skip}); x.restore(); }
  return { layer:L };
}
// all layers into cc (which already has the view transform and the document clip)
function liveCacheFree(){ strokeCache=null; liveDirty=null; for (const c of [scBelow,scAbove]) if (c && c.width>1){ c.width=c.height=1; } }
function composeAll(cc){
  const L=liveLayer(), C = L && liveCache(L);
  if (!L && scBelow && scBelow.width>1) liveCacheFree();   // two screen-sized canvases go back as soon as the live edit ends
  if (!C){ composeTree(cc, drawLayer, {map:renderGroupMask}); return; }
  cc.save(); cc.setTransform(1,0,0,1,0,0); cc.globalAlpha=1; cc.globalCompositeOperation='source-over'; cc.drawImage(scBelow,0,0); cc.restore();
  if (L.visible) drawLayer(cc, L);
  cc.save(); cc.setTransform(1,0,0,1,0,0); cc.globalAlpha=1; cc.globalCompositeOperation='source-over'; cc.drawImage(scAbove,0,0); cc.restore();
}
let checker=null;
function getChecker(){
  if(checker) return checker;
  const c=mk(16,16), x=ctx2(c); x.fillStyle='#d9d9d9'; x.fillRect(0,0,16,16); x.fillStyle='#f2f2f2'; x.fillRect(0,0,8,8); x.fillRect(8,8,8,8);
  checker = vx.createPattern(c,'repeat'); return checker;
}
/* navigation cache: a flattened copy of the document, rebuilt only after edits */
let navigating=false, navT=null, contentVer=1, preview=null, previewVer=0;
function navStart(){ if (!navigating) previewCheck(); navigating=true; clearTimeout(navT); }
let pvT=null;
function bumpContent(){ contentVer++; clearTimeout(pvT); let waits=0; pvT=setTimeout(function pv(){ if(!doc) return; if (navigating || stroke || xf || liqStroke || toolPtr!==null || (hover && waits<5)){ waits++; pvT=setTimeout(pv,700); return; } getPreview(); navDraw(); }, 900); } // №126: a resting mouse delays the thumbnail by ~4 s at most // the navigation copy is rebuilt in a pause, not between strokes
function navEnd(delay=90){ clearTimeout(navT); navT=setTimeout(()=>{ navigating=false; requestRender(); }, delay); }
function flattenInto(c, w, h){ // the whole document, scaled into c (w×h)
  const x=ctx2(c); x.setTransform(1,0,0,1,0,0); x.globalAlpha=1; x.globalCompositeOperation='source-over';
  x.clearRect(0,0,w,h); x.imageSmoothingQuality='medium';
  let tmp=null;
  composeTree(x, (x,L)=>{ let src=L.canvas;
    if (L.mask&&L.mask.enabled){ tmp=tmp||mk(w,h); const t=ctx2(tmp); t.globalCompositeOperation='source-over'; t.clearRect(0,0,w,h); t.drawImage(L.canvas,0,0,w,h); t.globalCompositeOperation='destination-in'; t.drawImage(L.mask.canvas,0,0,w,h); src=tmp; }
    x.globalAlpha=L.opacity; blendDraw(x, L.blend, src,0,0,w,h); }, {map:(c,cv)=>c.drawImage(cv,0,0,w,h)});
  x.globalAlpha=1; x.globalCompositeOperation='source-over'; }
/* №179: the browser may drop a cached canvas from video memory after heavy GPU work (its picture turns empty,
   the layers themselves survive). Then zoom / pan showed an empty canvas and the Navigator stayed empty. */
/* 03.12 журнал сбоев: любой сброс холста / видеочасти — строкой «[сбой] …» (программа для ПК пишет её в свой журнал)
   и мосту на ПК (он добавляет, сколько видеопамяти было занято). Одно и то же — не чаще раза в 30 с. */
const gpuNoteT={};
function gpuNote(what){ try{
  const now=Date.now(); if (now-(gpuNoteT[what]||0)<30000) return; gpuNoteT[what]=now;
  const D=doc, mem=performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576)+' МБ памяти страницы' : '';
  const ctx=[D ? D.w+'×'+D.h+', слоёв '+D.layers.length : 'нет документа', 'вкладок '+(typeof TABS!=='undefined'&&TABS.list?TABS.list.length:'?'), mem, 'версия '+(typeof APP_VERSION!=='undefined'?APP_VERSION.split(' ')[0]:'?')].filter(Boolean).join(', ');
  const line=what+' · '+ctx; console.log('[сбой] '+line);
  const b=typeof sdBase==='function' && sdBase(); if (b) fetch(b+'/proyavka/note', {method:'POST', body:JSON.stringify({what:line}), keepalive:true}).catch(()=>{});
}catch(_){} }
window.addEventListener('error', e=>{ const m=String(e && (e.message || (e.error && e.error.message)) || ''); if (/allocation|out of memory|Invalid array length|ArrayBuffer/i.test(m)) gpuNote('не хватило памяти: '+m.slice(0,160)); });
window.addEventListener('unhandledrejection', e=>{ const m=String(e && e.reason && (e.reason.message||e.reason) || ''); if (/allocation|out of memory|Invalid array length|ArrayBuffer/i.test(m)) gpuNote('не хватило памяти: '+m.slice(0,160)); });
/* №259 журнал подвисаний: страница зависла ≥ 1,5 с или перо/мышь/клавиша ждали ответа ≥ 1 с — строкой «[сбой] …»
   в журнал ПК-программы, с тем, что работало перед этим (автосохранение, сон вкладки, сторож видеопамяти).
   «ждал» большое, а подвисания нет — значит, касание задержали до страницы (драйвер пера, Windows). */
const recentWork=[]; function workMark(w){ recentWork.push([performance.now(), w]); if (recentWork.length>12) recentWork.shift(); }
let slowNoteT=0;
function slowNote(what, t0){ const now=Date.now(); if (now-slowNoteT<8000) return; slowNoteT=now;
  const near=recentWork.filter(([t])=>t>t0-8000).map(([t,w])=>w+' '+((t-t0)/1000).toFixed(1)+' с'); gpuNoteT[what]=0;
  gpuNote(what+(near.length?' · перед этим: '+near.join(', '):'')); }
try{ new PerformanceObserver(l=>{ for (const e of l.getEntries()) if (e.duration>=1500) slowNote('подвисание страницы '+(e.duration/1000).toFixed(1)+' с', e.startTime); }).observe({type:'longtask'}); }catch(_){}
try{ new PerformanceObserver(l=>{ for (const e of l.getEntries()){ if (e.duration<1000 || !/^(pointerdown|pointerup|mousedown|mouseup|click|keydown)$/.test(e.name)) continue; // keyup counts from its keydown (a held key looked «slow»)
    slowNote('медленный отклик: '+e.name+' — ждал '+Math.round(e.processingStart-e.startTime)+' мс, обработка '+Math.round(e.processingEnd-e.processingStart)+' мс', e.startTime); } })
  .observe({type:'event', durationThreshold:1000}); }catch(_){}
/* №270 возврат в окно: что приходит от пера первые 15 с после того, как окно Проявки снова активно (ПК) —
   когда пришло первое движение пера над окном, первое касание, первое ведение, были ли обрывы (pointercancel).
   Касание приходит через секунды — значит, его держали драйвер пера / Windows, до Проявки оно не доходило. */
const FOC={t:0, ev:null};
function focStart(){ if (typeof IS_DESK==='undefined' || !IS_DESK) return; FOC.t=performance.now(); FOC.ev={}; clearTimeout(FOC.T); FOC.T=setTimeout(focReport, 15000); }
function focReport(){ const e=FOC.ev; FOC.ev=null; if (!e || !e.down) return;
  const f=k=>e[k]!=null ? (e[k]/1000).toFixed(1)+' с' : 'нет';
  workMark('возврат в окно'); gpuNoteT['окно']=0;
  gpuNote('возврат в окно (перо): над окном '+f('hover')+', касание '+f('down')+', ведение '+f('drag')+', отпускание '+f('up')+(e.cancel?', обрывов '+e.cancel:'')+(e.mouse?', мышь '+f('mouse'):'')); }
addEventListener('focus', focStart);
for (const [n,k] of [['pointermove',''],['pointerdown','down'],['pointerup','up'],['pointercancel','cancel']]) addEventListener(n, ev=>{ const e=FOC.ev; if (!e) return;
  const dt=Math.round(performance.now()-FOC.t);
  if (ev.pointerType==='mouse'){ if (e.mouse==null) e.mouse=dt; return; } if (ev.pointerType!=='pen') return;
  if (n==='pointercancel'){ e.cancel=(e.cancel||0)+1; return; }
  const key = k || (ev.buttons ? 'drag' : 'hover'); if (e[key]==null) e[key]=dt; }, {capture:true, passive:true});
function canvasLost(c){ try{ const x=c && c.getContext('2d'); return !!(x && x.isContextLost && x.isContextLost()); }catch(_){ return false; } }
function previewDrop(){ preview=null; previewVer=0; navBase=null; navKey=''; try{ if (s2) s2.key=''; }catch(_){} }
function onCacheLost(e){ gpuNote('сброшен холст навигации'+(e&&e.type==='contextrestored'?' (восстановлен)':'')); previewDrop(); setTimeout(()=>{ if (!doc) return; requestRender(); navDraw(); }, 50); }
function watchLost(c){ c.addEventListener('contextlost', onCacheLost); c.addEventListener('contextrestored', onCacheLost); return c; }
const pvProbe={c:null};
function alphaOf(draw){ // tiny 8×8 read-back: is anything visible at all?
  if (!pvProbe.c) pvProbe.c=mk(8,8); const x=ctx2(pvProbe.c,{willReadFrequently:true}); x.setTransform(1,0,0,1,0,0); x.globalAlpha=1; x.globalCompositeOperation='source-over'; x.clearRect(0,0,8,8);
  draw(x); const d=x.getImageData(0,0,8,8).data; let a=0; for (let i=3;i<d.length;i+=4) a+=d[i]; return a; }
let pvChecked=-1;
function previewCheck(){ // once per edit, when navigation starts: an empty copy of a non-empty picture is rebuilt on a fresh canvas
  if (!doc || pvChecked===contentVer) return; pvChecked=contentVer;
  const pv=getPreview(); if (!pv || pv._bad) return;
  try{ if (alphaOf(x=>{ x.imageSmoothingQuality='medium'; x.drawImage(pv,0,0,8,8); })>0) return;
    if (alphaOf(x=>flattenInto(pvProbe.c,8,8))===0) return; // the picture really is empty
    gpuNote('копия для навигации опустела'); previewDrop(); const p2=getPreview();
    if (p2 && alphaOf(x=>{ x.drawImage(p2,0,0,8,8); })===0){ p2._bad=true; gpuNote('копия для навигации не собирается — двигаю полными слоями'); } // still empty: moving draws the full layers instead
  }catch(_){} }
function getPreview(){
  if (preview && canvasLost(preview)){ gpuNote('копия для навигации потеряна'); previewDrop(); }
  if (preview && previewVer===contentVer && preview._doc===doc) return preview; // №126: never another tab's picture
  const k=Math.min(1, 2560/Math.max(doc.w,doc.h)), w=Math.round(doc.w*k), h=Math.round(doc.h*k);
  if (!preview || preview.width!==w || preview.height!==h || !!preview._f16!==doc16()){ preview=watchLost(mk(w,h)); preview._scr=true; }
  preview._bad=false; flattenInto(preview, w, h);
  previewVer=contentVer; preview._doc=doc; return preview;
}
function renderStrokePart(){
  const W=vc.width, H=vc.height, L=liveLayer(); if (!L || comp.width!==W || comp.height!==H) return false;
  if (!strokeCache || strokeCache.k!==liveKey(L)) return false;   // the next full frame builds the cache
  const d=liveDirty; liveDirty=null; if (!d){ renderOverlay(); return true; }
  const m=viewM(), pts=[[d.x0,d.y0],[d.x1,d.y0],[d.x0,d.y1],[d.x1,d.y1]].map(([x,y])=>[(m[0]*x+m[2]*y+m[4])*dpr,(m[1]*x+m[3]*y+m[5])*dpr]);
  const x0=Math.max(0,Math.floor(Math.min(...pts.map(q=>q[0])))-2), y0=Math.max(0,Math.floor(Math.min(...pts.map(q=>q[1])))-2), x1=Math.min(W,Math.ceil(Math.max(...pts.map(q=>q[0])))+2), y1=Math.min(H,Math.ceil(Math.max(...pts.map(q=>q[1])))+2);
  if (x1<=x0||y1<=y0){ renderOverlay(); return true; }
  const R=[x0,y0,x1-x0,y1-y0]; RCLIP=R;
  const cc=ctx2(comp); cc.save(); cc.setTransform(1,0,0,1,0,0); cc.globalAlpha=1; cc.globalCompositeOperation='source-over'; cc.beginPath(); cc.rect(...R); cc.clip(); cc.clearRect(...R);
  const smooth = view.s < 2.5; for (const c of [cc, ctx2(tLayer), ctx2(tMask), ctx2(tStroke)]){ c.imageSmoothingEnabled = smooth; c.imageSmoothingQuality = view.s<1 ? 'medium' : 'low'; }
  cc.drawImage(scBelow,0,0); cc.save(); setVT(cc); cc.beginPath(); cc.rect(0,0,doc.w,doc.h); cc.clip(); if (L.visible) drawLayer(cc, L); cc.restore();
  cc.setTransform(1,0,0,1,0,0); cc.globalAlpha=1; cc.globalCompositeOperation='source-over'; cc.drawImage(scAbove,0,0); cc.restore(); scrDither(cc, R);
  RCLIP=null;
  vx.save(); vx.setTransform(1,0,0,1,0,0); vx.globalAlpha=1; vx.globalCompositeOperation='source-over'; vx.beginPath(); vx.rect(...R); vx.clip();
  vx.fillStyle=BG; vx.fillRect(...R); setVT(vx); const pat=getChecker(); try{ pat.setTransform(new DOMMatrix().scale(1/view.s)); }catch(e){} vx.fillStyle=pat; vx.fillRect(0,0,doc.w,doc.h);
  vx.setTransform(1,0,0,1,0,0); vx.drawImage(comp,0,0); vx.restore();
  renderOverlay(); return true;
}
function render(){
  needRender=false; if(!doc) return; if (!!comp._f16!==doc16()) scrRebit(); if (!$('#selbar').hidden || !$('#genbar').hidden) placeCtxBars();
  if ((stroke||liqStroke) && !fullPending && renderStrokePart()) return;
  fullPending=false;
  const W=vc.width, H=vc.height;
  vx.setTransform(1,0,0,1,0,0); vx.globalAlpha=1; vx.globalCompositeOperation='source-over';
  vx.fillStyle=BG; vx.fillRect(0,0,W,H);
  // document shadow + checker
  setVT(vx);
  const pat=getChecker(); try{ pat.setTransform(new DOMMatrix().scale(1/view.s)); }catch(e){}
  vx.fillStyle=pat; vx.fillRect(0,0,doc.w,doc.h);
  // fast path while zooming / panning: one pre-flattened image instead of every full-size layer
  if (navigating && !stroke && !xf){
    const pc=getPreview();
    if (pc && !pc._bad){ vx.imageSmoothingEnabled = view.s*doc.w/pc.width < 2.5; vx.imageSmoothingQuality='low';
      setVT(vx); vx.drawImage(pc,0,0,doc.w,doc.h); renderOverlay(); updateStatus(); navDraw(); return; }
  }
  // composite
  const cc=ctx2(comp); cc.setTransform(1,0,0,1,0,0); cc.clearRect(0,0,W,H);
  const smooth = view.s < 2.5;
  for (const c of [cc, ctx2(tLayer), ctx2(tMask), ctx2(tStroke)]){ c.imageSmoothingEnabled = smooth; c.imageSmoothingQuality = view.s<1 ? 'medium' : 'low'; }
  cc.save(); setVT(cc); cc.beginPath(); cc.rect(0,0,doc.w,doc.h); cc.clip();
  composeAll(cc);
  cc.restore(); scrDither(cc);
  vx.setTransform(1,0,0,1,0,0); vx.drawImage(comp,0,0);
  if (xf && xf.target!=='mask'){ // part of the piece that hangs outside the canvas: shown faded
    vx.save(); setVT(vx); vx.beginPath(); vx.rect(-1e6,-1e6,2e6,2e6); vx.rect(0,0,doc.w,doc.h); vx.clip('evenodd');
    vx.globalAlpha=0.32; setVT(vx, xfMatrix()); vx.drawImage(xf.float,0,0); vx.restore();
  }
  navDraw(); // №123
  renderOverlay();
  updateStatus();
}
/* linked masks: during a whole-layer transform the mask moves with the pixels */
function maskPatch(owner, r){ const c=mk(r.w,r.h); ctx2(c).drawImage(owner.mask.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h); return c; }
function movedMaskInto(m, owner){ // m already has the doc->target transform; draws owner's mask as it will look after the transform
  const patch=xf.maskParts.get(owner), o=xf.orig;
  m.drawImage(owner.mask.canvas,0,0); maskVacate(m, o, xf.maskDef===false, xf.maskCut);
  m.save(); m.transform(...xfMatrix()); maskPut(m, patch, xf.maskCut); m.restore();
}
/* №262 linked / unlinked masks (Photoshop's chain between the thumbnails): linked — the mask moves with the pixels; unlinked — each on its own */
const maskLinked = L => !!L && !!L.mask && L.mask.linked!==false;
function maskVacate(m, o, black, cut){ // the place the moved piece leaves: the mask's own background (white = shows, black = hides)
  if (cut){ m.save(); m.globalCompositeOperation='destination-out'; m.drawImage(cut,o.x,o.y); if (!black){ m.globalCompositeOperation='source-over'; m.drawImage(cut,o.x,o.y); } m.restore(); return; }
  if (black) m.clearRect(o.x,o.y,o.w,o.h); else { m.fillStyle='#fff'; m.fillRect(o.x,o.y,o.w,o.h); } }
function maskPut(m, patch, cut){ // m has the piece's transform: the moved piece replaces what is under it
  if (cut){ m.save(); m.globalCompositeOperation='destination-out'; m.drawImage(cut,0,0); m.restore(); } else m.clearRect(0,0,patch.width,patch.height);
  m.drawImage(patch,0,0); }
function maskDefault(mc){ // true — the mask's background is white (shows), false — black (hides): read from its edges, like Photoshop's default colour
  const w=mc.width, h=mc.height, x=ctx2(mc,{willReadFrequently:true}); let sum=0, n=0;
  for (const [a,b,c,d] of [[0,0,w,1],[0,h-1,w,1],[0,0,1,h],[w-1,0,1,h]]){ const px=x.getImageData(a,b,c,d).data; for (let i=3;i<px.length;i+=4*Math.max(1,Math.floor(px.length/4/2000))){ sum+=px[i]; n++; } }
  return sum/Math.max(1,n) >= 128; }
function maskBBox(mc, white){ // where the mask differs from its background; null — the mask is all one tone
  const w=mc.width, h=mc.height, d=ctx2(mc,{willReadFrequently:true}).getImageData(0,0,w,h).data, bg=white?255:0;
  let x0=w,y0=h,x1=-1,y1=-1;
  for (let y=0;y<h;y++){ const row=y*w*4; let any=false; for (let x=0;x<w;x++){ if (Math.abs(d[row+x*4+3]-bg)>2){ if(x<x0)x0=x; if(x>x1)x1=x; any=true; } } if (any){ if(y<y0)y0=y; y1=y; } }
  return x1<0 ? null : {x:x0,y:y0,w:x1-x0+1,h:y1-y0+1}; }
const maskMoving = L => !!(xf && xf.maskParts && xf.maskParts.has(L));
function renderGroupMask(c, cv, G){ // view-space group mask, with the live brush stroke when painting on it
  if (stroke && stroke.layer===G && stroke.target==='mask'){
    const m=ctx2(tMask); m.setTransform(1,0,0,1,0,0); m.clearRect(0,0,tMask.width,tMask.height); setVT(m); m.drawImage(cv,0,0); applyStrokePreview(m);
    c.setTransform(1,0,0,1,0,0); c.drawImage(tMask,0,0); return; }
  if (maskMoving(G)){ const m=ctx2(tMask); m.setTransform(1,0,0,1,0,0); m.clearRect(0,0,tMask.width,tMask.height); setVT(m); movedMaskInto(m,G);
    c.setTransform(1,0,0,1,0,0); c.drawImage(tMask,0,0); return; }
  setVT(c); c.drawImage(cv,0,0);
}
function drawLayer(cc, L){
  const isStroke = stroke && stroke.layer===L, isXf = xf && (xf.parts ? xf.parts.has(L) : xf.layer===L), xff = isXf && (xf.parts ? xf.parts.get(L) : xf.float);
  const hasMask = L.mask && L.mask.enabled, hasHarm = !!(harm && harm.layer===L && harm.prev) || !!(filt && filt.layer===L && filt.prev) || !!(pup && pup.layer===L && pup.prev && pup.pins.length);
  if (!isStroke && !isXf && !hasMask && !hasHarm){
    setVT(cc); cc.globalAlpha=L.opacity; blendDraw(cc, L.blend, L.canvas,0,0);
    cc.globalAlpha=1; cc.globalCompositeOperation='source-over'; return;
  }
  const t=ctx2(tLayer); t.setTransform(1,0,0,1,0,0); t.save(); if (RCLIP){ t.beginPath(); t.rect(...RCLIP); t.clip(); } t.clearRect(0,0,tLayer.width,tLayer.height);
  t.imageSmoothingQuality = cc.imageSmoothingQuality;
  setVT(t);
  if (isXf && xf.target==='content'){
    if (xf.fromSel){ t.drawImage(L.canvas,0,0); t.globalCompositeOperation='destination-out'; t.drawImage(xf.selMask,0,0); t.globalCompositeOperation='source-over'; }
    setVT(t, xfMatrix()); t.drawImage(xff,0,0); setVT(t);
  } else t.drawImage(L.canvas,0,0);
  if (hasHarm && pup && pup.layer===L){ const s=pup.tb; if (pup.selMask){ t.globalCompositeOperation='destination-out'; t.drawImage(pup.selMask,0,0); t.globalCompositeOperation='source-over'; } else t.clearRect(s.x,s.y,s.w,s.h); t.drawImage(pup.prev,0,0,doc.w,doc.h); }
  else if (hasHarm){ const h = harm && harm.layer===L && harm.prev ? harm : filt; const b=h.box; t.clearRect(b.x,b.y,b.w,b.h); t.drawImage(h.prev,b.x,b.y,b.w,b.h); }
  if (isStroke && stroke.target==='content') applyStrokePreview(t);
  if (hasMask || (isStroke && stroke.target==='mask')){
    const m=ctx2(tMask); m.setTransform(1,0,0,1,0,0); m.save(); if (RCLIP){ m.beginPath(); m.rect(...RCLIP); m.clip(); } m.clearRect(0,0,tMask.width,tMask.height);
    setVT(m); if (maskMoving(L)) movedMaskInto(m,L); else if (pup && pup.layer===L && pup.prevMask && pup.pins.length) m.drawImage(pup.prevMask,0,0,doc.w,doc.h); else m.drawImage(L.mask.canvas,0,0);
    if (isStroke && stroke.target==='mask') applyStrokePreview(m);
    m.restore();
    t.setTransform(1,0,0,1,0,0); t.globalCompositeOperation='destination-in'; t.drawImage(tMask,0,0); t.globalCompositeOperation='source-over';
  }
  t.restore();
  cc.setTransform(1,0,0,1,0,0); cc.globalAlpha=L.opacity; blendDraw(cc, L.blend, tLayer,0,0);
  cc.globalAlpha=1; cc.globalCompositeOperation='source-over';
}
function applyStrokePreview(t){
  const s=ctx2(tStroke); s.setTransform(1,0,0,1,0,0); s.save(); if (RCLIP){ s.beginPath(); s.rect(...RCLIP); s.clip(); } s.clearRect(0,0,tStroke.width,tStroke.height);
  setVT(s); s.drawImage(strokeBuf,0,0);
  if (stroke.grain){ const pat=s.createPattern(stroke.grain,'repeat'); try{ pat.setTransform(new DOMMatrix().scale(stroke.grainScale)); }catch(e){} s.globalAlpha=1; s.globalCompositeOperation='destination-in'; s.fillStyle=pat; s.fillRect(0,0,doc.w,doc.h); s.globalCompositeOperation='source-over'; }
  if (sel){ s.globalCompositeOperation='destination-in'; s.drawImage(sel.mask,0,0); s.globalCompositeOperation='source-over'; }
  if (stroke.lerp){ t.setTransform(1,0,0,1,0,0); t.globalAlpha=stroke.opacity; t.globalCompositeOperation='destination-out'; t.drawImage(tStroke,0,0); }
  if (stroke.clone){ s.globalCompositeOperation='source-in'; s.drawImage(stroke.clone.src,-stroke.clone.ox,-stroke.clone.oy); s.globalCompositeOperation='source-over'; }
  t.setTransform(1,0,0,1,0,0); t.globalAlpha=stroke.opacity*(stroke.lerpK??1); t.globalCompositeOperation=stroke.lerp?'lighter':stroke.op; t.drawImage(tStroke,0,0);
  t.globalAlpha=1; t.globalCompositeOperation='source-over'; setVT(t); s.restore();
}
let antsPhase=0, ovRaf=0;
function requestOverlay(){ if (!ovRaf) ovRaf=requestAnimationFrame(()=>{ ovRaf=0; renderOverlay(); }); } // pen hover arrives faster than the screen refreshes
function renderOverlay(){ if(!doc) return;
  const W=oc.width,H=oc.height; ox.setTransform(1,0,0,1,0,0); ox.clearRect(0,0,W,H);
  ox.setTransform(dpr,0,0,dpr,0,0); ox.lineWidth=1;
  const polyPath = (pts,extra) => { ox.beginPath(); pts.forEach((p,i)=>{ const [sx,sy]=toScr(p[0],p[1],extra); i?ox.lineTo(sx,sy):ox.moveTo(sx,sy); }); ox.closePath(); };
  const ants = () => { ox.setLineDash([]); ox.strokeStyle='#000'; ox.stroke(); ox.setLineDash([5,5]); ox.lineDashOffset=-antsPhase; ox.strokeStyle='#fff'; ox.stroke(); ox.setLineDash([]); };
  if (histCmp && doc && histCmp.doc===doc){ const m=viewM(); ox.save(); ox.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); ox.imageSmoothingEnabled=true; ox.imageSmoothingQuality='high'; ox.drawImage(histCmp.c,0,0,doc.w,doc.h); ox.restore(); }
  if (depPrev && dep){ const m=viewM(); ox.save(); ox.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); ox.imageSmoothingEnabled=true; ox.imageSmoothingQuality='high'; ox.drawImage(depPrev,0,0,doc.w,doc.h); ox.restore(); ox.setTransform(dpr,0,0,dpr,0,0); }
  if (dep && dep.t.mode==='light') lampMarks(ox);
  if (filt && filt.kind==='soft') veMarks(ox);
  if (edgePrev && edge){ const m=viewM(); ox.save(); ox.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); ox.imageSmoothingEnabled=true; ox.drawImage(edgePrev,0,0,doc.w,doc.h); ox.restore(); ox.setTransform(dpr,0,0,dpr,0,0); }
  else if (sel && !xf && sel.outline){ const m=viewM().slice(); if (sel.mv){ m[4]+=m[0]*sel.mv.dx+m[2]*sel.mv.dy; m[5]+=m[1]*sel.mv.dx+m[3]*sel.mv.dy; } ox.beginPath();
    for (const ln of sel.outline){ ox.moveTo(m[0]*ln[0]+m[2]*ln[1]+m[4], m[1]*ln[0]+m[3]*ln[1]+m[5]); for(let i=2;i<ln.length;i+=2) ox.lineTo(m[0]*ln[i]+m[2]*ln[i+1]+m[4], m[1]*ln[i]+m[3]*ln[i+1]+m[5]); ox.closePath(); }
    ants(); }
  else if (sel && !xf){ const mvM=sel.mv?[1,0,0,1,sel.mv.dx,sel.mv.dy]:undefined; for(const p of sel.polys){ polyPath(p,mvM); ants(); }
    if (sel.segs){ const g=sel.segs, m=viewM().slice(); if (sel.mv){ m[4]+=m[0]*sel.mv.dx+m[2]*sel.mv.dy; m[5]+=m[1]*sel.mv.dx+m[3]*sel.mv.dy; } ox.beginPath();
      for (let i=0;i<g.length;i+=4){ ox.moveTo(m[0]*g[i]+m[2]*g[i+1]+m[4], m[1]*g[i]+m[3]*g[i+1]+m[5]); ox.lineTo(m[0]*g[i+2]+m[2]*g[i+3]+m[4], m[1]*g[i+2]+m[3]*g[i+3]+m[5]); }
      ants(); } }
  if (lassoPts && lassoPts.length>1){ ox.beginPath(); lassoPts.forEach((p,i)=>{const [sx,sy]=toScr(p[0],p[1]); i?ox.lineTo(sx,sy):ox.moveTo(sx,sy);}); ants(); }
  if (rectSel){ const r=normRect(rectSel); polyPath([[r.x,r.y],[r.x+r.w,r.y],[r.x+r.w,r.y+r.h],[r.x,r.y+r.h]]); ants(); }
  if (gradDrag){ const g=gradDrag, [a,b]=toScr(g.x0,g.y0), [c,d]=toScr(g.x1,g.y1); ox.save(); ox.lineCap='round';
    if (S.gradType==='radial'){ ox.beginPath(); ox.arc(a,b,Math.hypot(c-a,d-b),0,Math.PI*2); ox.setLineDash([4,4]); ox.strokeStyle='rgba(0,0,0,.6)'; ox.lineWidth=3; ox.stroke(); ox.strokeStyle='#fff'; ox.lineWidth=1; ox.stroke(); ox.setLineDash([]); }
    ox.beginPath(); ox.moveTo(a,b); ox.lineTo(c,d); ox.strokeStyle='rgba(0,0,0,.6)'; ox.lineWidth=3.5; ox.stroke(); ox.strokeStyle='#fff'; ox.lineWidth=1.5; ox.stroke();
    for (const [x,y,f] of [[a,b,S.gradRev?S.bgColor:S.color],[c,d,S.gradMode==='fgbg'?(S.gradRev?S.color:S.bgColor):null]]){ ox.beginPath(); ox.arc(x,y,5.5,0,Math.PI*2); ox.fillStyle=f||'rgba(255,255,255,.25)'; ox.fill(); ox.lineWidth=1.5; ox.strokeStyle='#fff'; ox.stroke(); ox.beginPath(); ox.arc(x,y,7,0,Math.PI*2); ox.strokeStyle='rgba(0,0,0,.55)'; ox.lineWidth=1; ox.stroke(); }
    ox.restore(); }
  if (typeof notesOverlay!=='undefined' && notesDocRef!==doc){ notesDocRef=doc; notesRender(); } // another document — its own notes
  if (typeof crit!=='undefined' && crit) critOverlay(ox); else if (typeof notesOverlay!=='undefined'){ notesOverlay(ox); notesLayout(); }
  { // canvas frame, always crisp on top
    ox.beginPath(); [[0,0],[doc.w,0],[doc.w,doc.h],[0,doc.h]].forEach((q,i)=>{ const [a,b]=toScr(q[0],q[1]); i?ox.lineTo(a,b):ox.moveTo(a,b); }); ox.closePath();
    // №211: no dashed frame round the canvas during Ctrl+T / placing a layer — it read as a «select all»; like Photoshop, only the layer's own frame
    ox.lineWidth = 1; ox.strokeStyle = 'rgba(0,0,0,.55)'; ox.stroke();
  }
  if (typeof aip!=='undefined' && aip && aip.frame){ const f=aip.frame; // Detail: the frame stays visible while the panel is open
    polyPath([[f.x,f.y],[f.x+f.w,f.y],[f.x+f.w,f.y+f.h],[f.x,f.y+f.h]]); ox.lineWidth=1.5; ox.strokeStyle='rgba(0,0,0,.6)'; ox.stroke(); ox.setLineDash([7,5]); ox.strokeStyle=cssVar('--accent'); ox.stroke(); ox.setLineDash([]); }
  if (bird){ birdOverlay(ox); return; } // №122
  if (pup){ pupOverlay(ox); return; }
  if (crop){ cropOverlay(ox); return; }
  if (xf && !xf.quick){
    const M=xfMatrix(), w=xf.float.width, h=xf.float.height;
    // №165: thin, unobtrusive frame like Photoshop — 1 px line, small square handles, no rotation stalk (rotate by dragging outside the frame)
    polyPath([[0,0],[w,0],[w,h],[0,h]], M); ox.strokeStyle='rgba(0,0,0,.45)'; ox.lineWidth=2; ox.stroke(); ox.strokeStyle='rgba(255,255,255,.9)'; ox.lineWidth=1; ox.stroke();
    const hs=IS_DESK?2.5:3.5; for (const hd of xfHandles()){ ox.fillStyle='#fff'; ox.fillRect(hd.sx-hs,hd.sy-hs,hs*2,hs*2); ox.strokeStyle='rgba(0,0,0,.7)'; ox.lineWidth=1; ox.strokeRect(hd.sx-hs,hd.sy-hs,hs*2,hs*2); }
  }
  if (wandPrev){ const m=viewM(); ox.save(); ox.setTransform(dpr*m[0],dpr*m[1],dpr*m[2],dpr*m[3],dpr*m[4],dpr*m[5]); ox.imageSmoothingEnabled=true; ox.drawImage(wandPrev,0,0,doc.w,doc.h); ox.restore(); ox.setTransform(dpr,0,0,dpr,0,0); }
  if (tapSess && S.tool==='tap'){ for (const [x,y,l] of tapSess.points){ const [a,b]=toScr(x,y); ox.beginPath(); ox.arc(a,b,7,0,7); ox.fillStyle=l?'#3fb950':'#f85149'; ox.fill(); ox.lineWidth=2; ox.strokeStyle='#fff'; ox.stroke(); ox.fillStyle='#fff'; ox.fillRect(a-3.5,b-1,7,2); if(l) ox.fillRect(a-1,b-3.5,2,7); } }
  if (inpaintPend) inpaintPendDraw();
  liqOverlay(ox); // №197
  const cur = stroke ? stroke.cursor : liqStroke ? liqStroke.scr : hover;
  retouchOverlay(cur);
  if (eye){ drawEye(); return; }
  const altSrc = IS_DESK && !stroke && typeof altDown!=='undefined' && altDown && (S.tool==='clone'||S.tool==='heal'); // №111: Alt over the stamp — only the source target, like Photoshop
  if (cur && !altSrc && !softOpen() && !(typeof qmHeld==='function' && qmHeld()) && (S.tool==='liquify'||S.tool==='brush'||S.tool==='eraser'||S.tool==='clone'||S.tool==='heal'||S.tool==='spot'||S.tool==='remove'||FX_TOOLS.includes(S.tool))){
    const r = Math.max(1.5, curSize()/2*view.s);
    ox.beginPath(); ox.arc(cur[0],cur[1],r,0,Math.PI*2); ox.strokeStyle='rgba(0,0,0,.7)'; ox.lineWidth=2.5; ox.stroke(); ox.strokeStyle='rgba(255,255,255,.9)'; ox.lineWidth=1; ox.stroke();
  }  else if (cur && cur===hover && hoverCross && !IS_DESK) hoverCrossDraw(cur); // №110: where the Pencil will land, for any tool
}
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const PASTE_DEF='#141518'; let BG = (()=>{ try{ return localStorage.getItem('proyavka.paste')||PASTE_DEF; }catch(e){ return PASTE_DEF; } })();
setInterval(()=>{ if((sel||lassoPts||rectSel) && !stroke && !liqStroke && !navigating && !document.hidden){ antsPhase=(antsPhase+1)%10; renderOverlay(); } }, 100); // ants rest while painting / navigating
const statusCache={};
function setText(id,t){ if(statusCache[id]!==t){ statusCache[id]=t; $(id).textContent=t; } }
function updateStatus(){
  if (doc){ setText('#docName span', docLabel(doc)); pcMarkSet($('#docPc'), doc.pc); pcStateMark(); }
  setText('#zoomBadge', Math.round(view.s*100)+'%' + (Math.abs(view.r)>0.01 ? ' · '+Math.round(view.r*180/Math.PI)+'°':''));
  if (navigating) return; // the rest cannot change mid-gesture
  setText('#docInfo', doc.w+'×'+doc.h);
  setText('#memInfo', '≈'+memMB()+' МБ');
}

/* ============ history ============ */
let undoStack=[], redoStack=[], histBytes=0;
const HIST_LIMIT = 260*1048576; // Safari on iPad kills the tab well before the device runs out of RAM
function clearHistory(){ undoStack=[]; redoStack=[]; histBytes=0; }
function layersMB(){ if(!doc) return 0; let n=0; for (const L of doc.layers){ if(!isGroup(L) && L.kind!=='adj') n++; if (L.mask) n++; } return n*doc.w*doc.h*4/1048576; }
function histLimit(){ // while the neural compartment is open it holds ~180 MB of its own — undo history gives way
  return Math.min(HIST_LIMIT, Math.max(60, 350-layersMB()-(typeof ML!=='undefined'&&ML.w?180:0))*1048576); }
function trimHistory(maxMB){ while (histBytes>maxMB*1048576 && undoStack.length>1){ const o=undoStack.shift(); histBytes-=o.bytes||0; } }
function pushHist(e){
  e.bytes = e.bytes||0; undoStack.push(e); histBytes+=e.bytes;
  for (const r of redoStack) histBytes-=r.bytes||0; redoStack=[];
  const lim=histLimit(); while (histBytes>lim && undoStack.length>1){ const o=undoStack.shift(); histBytes-=o.bytes||0; if (doc) doc.histFull=false; }
  if (undoStack.length>80){ const o=undoStack.shift(); histBytes-=o.bytes||0; if (doc) doc.histFull=false; }
  if (!e.sel){ markDirty(); pcTouch(); } // selection changes do not touch pixels
}
function pcTouch(){ if (doc){ const u=doc.unsaved===true; doc.unsaved=true; doc.editN=(doc.editN|0)+1; if (!u && !doc.pc && typeof unsavedMark==='function') unsavedMark(); } /* №238: not in any file since this edit */ if (doc && doc.pc){ const was=doc.pcDirty; doc.pcDirty=true; doc.pcEdit=(doc.pcEdit|0)+1; doc.pcEditAt=Date.now(); if (!was && typeof pcStateMark==='function') pcStateMark(); } } // №168: the file in the cloud folder is behind this document
function pxEntry(canvas, x,y,w,h, before){
  // swap-based: undo and redo both exchange stored pixels with the canvas
  let stored = before;
  const swap = () => { const c=ctx2(canvas); const cur=c.getImageData(x,y,w,h,pxf(canvas)); c.putImageData(stored,x,y); stored=cur; };
  return { undo:swap, redo:swap, bytes:w*h*(canvas._f16?8:4), canvas }; // canvas: №109 — the auto-rasterising check finds smart objects by it
}
const compound = (...es) => ({ es, undo(){ for(let i=es.length-1;i>=0;i--) es[i].undo(); }, redo(){ for(const e of es) e.redo(); }, bytes: es.reduce((a,e)=>a+(e.bytes||0),0) });
function undo(){ if (filtBusyNow()) return; if (crop){ toast('Сначала заверши кадрирование: Enter или Esc',1600); return; } if (pup){ toast('В марионетке: убери булавку или нажми «Сбросить»',1600); return; } if(edge){ edgeCancel(); return; } if (mblur){ maskBlurClose(true); toast('Размытие маски отменено',900); return; } if (adjEdit) adjClose(); if(stroke||xf||liqStroke) return; const e=undoStack.pop(); if(!e){ toast('Нечего отменять'); return; } e.undo(); redoStack.push(e); if (!e.sel) pcTouch(); afterHist('Отменено', e.sel); if (e.liq && liq===e.liq) liq.cv=contentVer; }
function redo(){ if (filtBusyNow()) return; if (pup||crop) return; if (adjEdit) adjClose(); if(stroke||xf||liqStroke) return; const e=redoStack.pop(); if(!e){ toast("Нечего возвращать"); return; } e.redo(); undoStack.push(e); if (!e.sel) pcTouch(); afterHist("Возвращено", e.sel); if (e.liq && liq===e.liq) liq.cv=contentVer; }
function afterHist(msg, selOnly){ if(selOnly){ requestRender(); toast(msg,900); return; } doc.active=clamp(doc.active,0,doc.layers.length-1); if(!AL().mask) doc.editMask=false; doc.layers.forEach(L=>L.dirty=true); layersChanged(); requestRender(); markDirty(); toast(msg,900); }
function grab(canvas,r){ return ctx2(canvas).getImageData(r.x,r.y,r.w,r.h); }
function grabH(canvas,r){ return ctx2(canvas).getImageData(r.x,r.y,r.w,r.h,pxf(canvas)); } // «до» для истории: в 16 битах — без округления до 8
function clipRect(x,y,w,h){ const x0=clamp(Math.floor(x),0,doc.w), y0=clamp(Math.floor(y),0,doc.h), x1=clamp(Math.ceil(x+w),0,doc.w), y1=clamp(Math.ceil(y+h),0,doc.h); return {x:x0,y:y0,w:x1-x0,h:y1-y0}; }

