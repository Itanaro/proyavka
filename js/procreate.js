/* Проявка · js/procreate.js — №271 «Экспорт → Procreate»: файл .procreate со слоями (дальше его берёт и Procreate Dreams).
   Файлы грузятся по порядку (index.html), общие переменные и функции — глобальные.
   Формат закрытый; устройство взято из открытого просмотрщика Silicate (MIT, github.com/Avarel/silicate) и сверено с живым
   файлом из её Procreate (30.12.2026: слой, сведение, все поля описания; группы и маски — только по Silicate):
   zip без сжатия → Document.archive (двоичный plist, NSKeyedArchiver) + папка на слой с плитками 256×256
   «колонка~ряд.lz4» (RGBA с умноженной альфой, маска — 1 байт на точку), ряды и строки — СНИЗУ ВВЕРХ.
   Чего в Procreate нет, то вписывается в пиксели (procPlan): корректирующие слои, режимы под коррекцией,
   маски и непрозрачность групп. Обычные слои при этом остаются отдельными. */
const PROC_TILE=256;
const PROC_BLEND={'source-over':0,'dissolve':0,'multiply':1,'screen':2,'lighter':3,'lighten':4,'exclusion':5,'difference':6,'subtract':7,'linear-burn':8,'color-dodge':9,'color-burn':10,'overlay':11,'hard-light':12,'color':13,'luminosity':14,'hue':15,'saturation':16,'soft-light':17,'darken':19,'hard-mix':20,'vivid-light':21,'linear-light':22,'pin-light':23,'lighter-color':24,'darker-color':25,'divide':26};

/* ---- plan: what each document item becomes. Item: {group, name, hidden, collapsed, kids} or
   {src:layer|null, flat:group|null, name, blend, opacity, hidden, clip, masks:[canvas], fx:[effect]}; bottom to top.
   fx — what lies above and cannot live in Procreate as it is: it is drawn into the pixels of every layer it covers. ---- */
function procPlan(){
  const flats=[];                                             // names of groups that had to become one layer
  const on=m=>m && m.enabled ? [m.canvas] : [];
  const plainFx=(P)=>kidsOf(P).every(X=>isAdj(X) || (isGroup(X) && X.blend==='pass' && !X.clip && plainFx(X)));
  const leaves=(list,out=[])=>{ for (const n of list){ if (n.group) leaves(n.kids,out); else out.push(n); } return out; };
  const live=n=>!n.group && !n.gone && n.blend!=='source-over' && n.blend!=='dissolve';
  const nodeOf=(list,L)=>list.find(n=>n.src===L || n.flat===L);
  const sink=list=>{ for (const n of list){ if (n.gone || n.hidden) continue; // draw layers in blending modes into the layers below them
      const b=n.clip ? nodeOf(list,n.of) : null, orphan=!!b && b.gone; if (!live(n) && !orphan) continue;
      const i=list.indexOf(orphan ? b : n), under=list.slice(0,i).filter(k=>!k.gone && !k.hidden && (!b || orphan || k===b || k.of===n.of));
      if (!under.length){ n.blend='source-over'; continue; }                    // nothing under it — the mode has nothing to act on
      for (const k of under) k.fx.push({draw:n}); n.gone=true; } };
  /* scope — every item already placed under the current place that an unclipped correction reaches, bottom to top */
  const build=(P, scope, masks, vis)=>{ const out=[]; let base=null, stack=[];
    for (const L of kidsOf(P)){ const show=vis && L.visible;
      if (isAdj(L)){ const b=L.clip ? clipBase(L) : null; if (!show || (b && !b.visible)) continue;
        let ms=masks.concat(on(L.mask)), to=b ? stack.filter(n=>!n.gone) : scope;
        if (b && stack.some(n=>n.gone || (live(n) && !n.clip))){ to=scope; ms=ms.concat(clipMasks(b).map(x=>x[0])); } // clipped to a layer in a blending mode: it corrects the picture inside that layer's shape
        sink(to); // modes under the correction go first into what they cover, else the correction would tint them twice
        for (const n of to) if (!n.gone) n.fx.push({adj:L, masks:ms, op:L.opacity});
        continue; }
      const b=L.clip ? clipBase(L) : null, hidden=!L.visible || (!!b && !b.visible);
      if (isGroup(L)){ const fxOnly=L.blend==='pass' && plainFx(L), soft=L.opacity<1;
        if (!L.clip && fxOnly){ if (show){ sink(scope); const at=scope.map(n=>n.fx.length); build(L, scope, [], vis); // together: their sum is weighted by the group's mask and opacity
            const gm=masks.concat(on(L.mask)); scope.forEach((n,i)=>{ const sub=n.fx.splice(at[i]); if (sub.length) n.fx.push(...(gm.length || soft ? [{sub, masks:gm, op:L.opacity}] : sub)); }); } base=L; stack=[]; continue; } // a group of corrections: they are all inside the layers now
        const iso=L.blend!=='pass';
        if (L.clip || soft || (iso && L.blend!=='source-over')){ // one layer: Procreate groups have neither modes nor clipping
          if (L.visible) flats.push(L.name);
          const n={flat:L, name:L.name, blend:iso?L.blend:'source-over', opacity:L.opacity, hidden, clip:!!b, of:b, masks:masks.concat(on(L.mask)), fx:[]};
          out.push(n); scope.push(n); if (!b){ base=L; stack=[n]; } else stack.push(n); continue; }
        const inner=iso ? [] : scope, n0=inner.length;
        const kids=build(L, inner, masks.concat(on(L.mask)), vis && L.visible);
        if (iso){ // an isolated group: modes inside must not reach what is under the group
          sink(inner);
          scope.push(...inner); }
        const g={group:true, name:L.name, hidden, collapsed:!!L.collapsed, kids}; out.push(g); base=L; stack=scope.slice(iso ? scope.length-inner.length : n0); continue; }
      const overGroup=b && isGroup(b);                         // Procreate clips only to a layer: over a group the shape is cut into the pixels
      const n={src:L, name:L.name, blend:L.blend==='dissolve'?'source-over':L.blend, opacity:L.opacity, hidden, clip:!!b && !overGroup, of:b, masks:masks.concat(on(L.mask), overGroup?clipMasks(b).map(x=>x[0]):[]), fx:[]};
      out.push(n); scope.push(n); if (!b){ base=L; stack=[n]; } else stack.push(n); }
    return out; };
  const tree=build(null, [], [], true);
  const clean=list=>list.filter(n=>!n.gone && (!n.group || (n.kids=clean(n.kids)).length));
  return {tree:clean(tree), flats}; }

/* ---- pixels of one item: 8-bit document-sized canvas, corrections and modes drawn in; masks stay apart ---- */
function procPixels(n){
  let c;
  if (n.flat){ c=mk(doc.w,doc.h,false); composeTree(ctx2(c), leafFull, {P:n.flat}); } else c=to8(n.src.canvas);
  if (!n.fx.length) return c;
  const w=doc.w, h=doc.h, t=mk(w,h,false), x=ctx2(t,{willReadFrequently:true}); x.drawImage(c,0,0);
  const id=x.getImageData(0,0,w,h), d=id.data; let soft=false;
  for (let i=3;i<d.length;i+=4) if (d[i] && d[i]<255){ d[i]=255; soft=true; }  // half-transparent edges are coloured as if solid, their transparency returns below
  if (soft) x.putImageData(id,0,0);
  procFx(x, n.fx);
  x.globalAlpha=1; x.globalCompositeOperation='destination-in'; x.drawImage(c,0,0); x.globalCompositeOperation='source-over';
  return t; }
function procFx(x, list){ const w=doc.w, h=doc.h; // x — the layer as an opaque picture
  for (const f of list){
    if (f.adj) adjComposite(x, Object.assign({}, f.adj, {clip:false, mask:f.masks.length ? {canvas:procMask(f.masks), enabled:true} : null, opacity:f.op}), {});
    else if (f.sub){ const t=mk(w,h,false), tx=ctx2(t); tx.drawImage(x.canvas,0,0); procFx(tx, f.sub); tx.globalAlpha=1; // a group of corrections with a mask / opacity
      const m=f.masks.length ? procMask(f.masks) : null; if (m){ tx.globalCompositeOperation='destination-in'; tx.drawImage(m,0,0); }
      x.save(); x.globalAlpha=f.op; x.globalCompositeOperation='destination-out'; if (m) x.drawImage(m,0,0); else x.fillRect(0,0,w,h); x.globalCompositeOperation='lighter'; x.drawImage(t,0,0); x.restore(); }
    else { const s=procMasked(f.draw, procPixels(f.draw)), b=f.draw.clip && f.draw.of; // a clipped one keeps to its own base
      if (b){ const sx=ctx2(s); sx.globalCompositeOperation='destination-in'; for (const [cv] of clipMasks(b)) sx.drawImage(cv,0,0); sx.globalCompositeOperation='source-over'; }
      x.save(); x.globalAlpha=f.draw.opacity; blendDraw(x, f.draw.blend, s, 0, 0); x.restore(); } } }
function procMask(list){ const m=mk(doc.w,doc.h,false), x=ctx2(m); list.forEach((k,i)=>{ x.globalCompositeOperation=i?'destination-in':'source-over'; x.drawImage(k,0,0); }); return m; }
function procMasked(n, c){ const t=mk(doc.w,doc.h,false), x=ctx2(t); x.drawImage(c,0,0); x.globalCompositeOperation='destination-in'; for (const m of n.masks) x.drawImage(m,0,0); x.globalCompositeOperation='source-over'; return t; }

/* ---- LZ4 in Apple's frame: «bv41» size, packed size, block … «bv4$». Blocks of 64 KB, each on its own ---- */
const lz4Tab=new Int32Array(1<<14);
function lz4Block(s, a, b, o, p){ // s[a..b) → o from p; returns the new p
  const H=lz4Tab; H.fill(-1); let i=a, an=a; const lim=b-12, end=b-5;
  const put=(lit,ml,off)=>{ let k=p++; o[k]=(lit<15?lit:15)<<4; if (lit>=15){ let r=lit-15; while (r>=255){ o[p++]=255; r-=255; } o[p++]=r; }
    o.set(s.subarray(an,an+lit),p); p+=lit; if (!ml) return;
    o[p++]=off&255; o[p++]=off>>8; let r=ml-4; o[k]|=r<15?r:15; if (r>=15){ r-=15; while (r>=255){ o[p++]=255; r-=255; } o[p++]=r; } };
  while (i<lim){ const v=s[i]|s[i+1]<<8|s[i+2]<<16|s[i+3]<<24, h=Math.imul(v,-1640531535)>>>18, j=H[h]; H[h]=i;
    if (j<0 || i-j>65535 || s[j]!==s[i] || s[j+1]!==s[i+1] || s[j+2]!==s[i+2] || s[j+3]!==s[i+3]){ i+=1+((i-an)>>6); continue; }
    let m=4; while (i+m<end && s[j+m]===s[i+m]) m++;
    put(i-an, m, i-j); i+=m; an=i; }
  put(b-an, 0, 0); return p; }
function lz4Apple(s){ const B=65536, o=new Uint8Array(s.length+Math.ceil(s.length/200)+Math.ceil(s.length/B)*32+16), dv=new DataView(o.buffer); let p=0;
  for (let a=0;a<s.length;a+=B){ const b=Math.min(s.length,a+B), q=lz4Block(s,a,b,o,p+12), n=q-p-12;
    if (n<b-a){ dv.setUint32(p,0x62763431); dv.setUint32(p+4,b-a,true); dv.setUint32(p+8,n,true); p=q; }
    else { dv.setUint32(p,0x6276342D); dv.setUint32(p+4,b-a,true); dv.setUint32(p+8,b-a,true); o.set(s.subarray(a,b),p+12); p+=12+b-a; } } // does not pack — as is
  dv.setUint32(p,0x62763424); return o.slice(0,p+4); }

/* ---- a layer → its tiles ---- */
function procTiles(files, uuid, c, mask){ // mask — one byte per pixel (its alpha); empty tiles of a layer are not written. → [x,y,w,h] of what is drawn, y from the bottom
  const w=doc.w, h=doc.h, T=PROC_TILE, x=ctx2(c); let x0=w, y0=h, x1=0, y1=0;
  for (let r=0;r*T<h;r++) for (let k=0;k*T<w;k++){ const tw=Math.min(T,w-k*T), th=Math.min(T,h-r*T), d=x.getImageData(k*T, h-r*T-th, tw, th).data, n=mask?1:4, o=new Uint8Array(tw*th*n); let full=false;
    for (let y=0;y<th;y++){ let i=(th-1-y)*tw*4, j=y*tw*n, a0=-1, a1=0;
      for (let q=0;q<tw;q++,i+=4){ const a=d[i+3]; if (a){ if (a0<0) a0=q; a1=q+1; } if (mask){ o[j++]=a; continue; }
        if (a===255){ o[j]=d[i]; o[j+1]=d[i+1]; o[j+2]=d[i+2]; } else if (a){ o[j]=(d[i]*a+127)/255; o[j+1]=(d[i+1]*a+127)/255; o[j+2]=(d[i+2]*a+127)/255; } o[j+3]=a; j+=4; }
      if (a0>=0){ full=true; x0=Math.min(x0,k*T+a0); x1=Math.max(x1,k*T+a1); y0=Math.min(y0,r*T+y); y1=Math.max(y1,r*T+y+1); } }
    if (full || mask) files[uuid+'/'+k+'~'+r+'.lz4']=lz4Apple(o); }
  return x1>x0 ? [x0,y0,x1-x0,y1-y0] : [0,0,0,0]; }

/* ---- binary plist + NSKeyedArchiver ---- */
class PUid{ constructor(n){ this.n=n; } } class PReal{ constructor(v){ this.v=v; } }
function bplist(root){
  const objs=[], ids=new Map(), refs=[]; // equal strings are stored once
  const add=v=>{ const k=typeof v==='string' ? 's'+v : typeof v==='number' ? 'n'+v : typeof v==='boolean' ? 'b'+v : null; if (k && ids.has(k)) return ids.get(k);
    const i=objs.length; objs.push(v); refs.push(null); if (k) ids.set(k,i);
    if (Array.isArray(v)) refs[i]=v.map(add); else if (v && typeof v==='object' && Object.getPrototypeOf(v)===Object.prototype){ const K=Object.keys(v); refs[i]=[...K.map(add), ...K.map(q=>add(v[q]))]; }
    return i; };
  add(root); const rs=objs.length<256?1:objs.length<65536?2:4, out=[], offs=[]; let len=0;
  const w=a=>{ out.push(a); len+=a.length; }, be=(v,n)=>{ const a=new Uint8Array(n); for (let i=n-1;i>=0;i--){ a[i]=v%256; v=Math.floor(v/256); } return a; };
  const int=v=>{ const n=v<256?1:v<65536?2:v<4294967296?4:8; return [0x10|Math.log2(n), ...be(v,n)]; }, head=(t,n)=>w(Uint8Array.from(n<15?[t|n]:[t|15,...int(n)]));
  w(new TextEncoder().encode('bplist00'));
  objs.forEach((v,i)=>{ offs.push(len);
    if (v===true||v===false) w(Uint8Array.of(v?9:8));
    else if (v instanceof PUid){ const n=v.n<256?1:v.n<65536?2:4; w(Uint8Array.from([0x80|(n-1),...be(v.n,n)])); }
    else if (v instanceof PReal){ const a=new Uint8Array(9); a[0]=0x23; new DataView(a.buffer).setFloat64(1,v.v); w(a); }
    else if (typeof v==='number') w(Uint8Array.from(int(v)));
    else if (typeof v==='string'){ if (/^[\x00-\x7f]*$/.test(v)){ head(0x50,v.length); w(new TextEncoder().encode(v)); } else { head(0x60,v.length); const a=new Uint8Array(v.length*2); for (let k=0;k<v.length;k++){ a[k*2]=v.charCodeAt(k)>>8; a[k*2+1]=v.charCodeAt(k)&255; } w(a); } }
    else if (v instanceof Uint8Array){ head(0x40,v.length); w(v); }
    else { const n=Array.isArray(v)?v.length:refs[i].length/2; head(Array.isArray(v)?0xA0:0xD0,n); const a=new Uint8Array(refs[i].length*rs); refs[i].forEach((q,k)=>a.set(be(q,rs),k*rs)); w(a); } });
  const at=len, os=len<256?1:len<65536?2:4; for (const o of offs) w(be(o,os));
  w(Uint8Array.from([0,0,0,0,0,0,os,rs,...be(objs.length,8),...be(0,8),...be(at,8)]));
  const r=new Uint8Array(len); let p=0; for (const a of out){ r.set(a,p); p+=a.length; } return r; }
function nsArchive(){ const O=['$null'], cls={}, strs={};
  const A={ nil:new PUid(0), put(v){ O.push(v); return new PUid(O.length-1); }, fill(id,v){ O[id.n]=v; },
    str(s){ return strs[s] || (strs[s]=A.put(s)); },
    cls(name, ...up){ return cls[name] || (cls[name]=A.put({$classname:name, $classes:[name,...up,'NSObject']})); },
    arr(list){ return A.put({'NS.objects':list, $class:A.cls('NSMutableArray','NSArray')}); },
    done(root){ return bplist({$version:100000, $archiver:'NSKeyedArchiver', $top:{root}, $objects:O}); } };
  return A; }
const f64le=a=>new Uint8Array(Float64Array.from(a).buffer), f32le=a=>new Uint8Array(Float32Array.from(a).buffer);
const procUuid=()=>{ const b=crypto.getRandomValues(new Uint8Array(16)); b[6]=b[6]&15|64; b[8]=b[8]&63|128; const h=[...b].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase(); return h.replace(/^(.{8})(.{4})(.{4})(.{4})/,'$1-$2-$3-$4-'); };

async function procreateBlob(progress){ // → {blob, flats, off} — off: the share of pixels that came out noticeably different
  if (!window.fflate) throw new Error('библиотека архива не загрузилась');
  const D=doc, w=doc.w, h=doc.h, plan=procPlan(), files={}, A=nsArchive(), rootId=A.put(null), total=(function n(l){ return l.reduce((a,x)=>a+(x.group?n(x.kids):1),0); })(plan.tree);
  const truth=flatten(1), acc=mk(w,h,false), ax=ctx2(acc); let done=0, base=null, first=null;
  const unit=f64le([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const none=[0,0,0,0], unitId=A.put(unit), time=['flags','value','timescale','epoch'], zero=A.put(0), layerCls=()=>A.cls('SilicaLayer','ValkyrieLayer');
  const layer=(uuid, name, rect, o={})=>{ const b=o.blend||0; return A.put({contentsRectValid:o.type!==1, locked:false, preserve:false, blend:b>17?0:b, textureSet:A.nil, hidden:!!o.hidden, animationHeldLength:0, $class:layerCls(),
      bundledVideoPath:A.nil, private:false, textPDF:A.nil, textPDFTransform:A.str('[1, 0, 0, 1, 0, 0]'), transform:unitId, mask:o.mask||A.nil, version:4, extendedBlend2:b, type:o.type||0, name:name==null?A.nil:A.str(name), clipped:!!o.clip, UUID:A.str(uuid),
      bundledMaskPath:A.nil, contentsRect:A.put(f64le(rect)), videoTime:A.put({'NS.keys':time.map(A.str), 'NS.objects':time.map(()=>zero), $class:A.cls('NSDictionary')}), extendedBlend:b, opacity:new PReal(o.opacity===undefined?1:o.opacity),
      sizeWidth:w, sizeHeight:h, text:A.nil, document:rootId, bundledImagePath:A.nil, perspectiveAssisted:false}); };
  const walk=async (list, vis)=>{ const ids=[];
    for (const n of list){
      if (n.group){ const kids=await walk(n.kids, vis && !n.hidden); base=null;
        ids.push(A.put({children:A.arr(kids), document:rootId, isCollapsed:n.collapsed, isHidden:n.hidden, isLocked:false, name:A.str(n.name), opacity:new PReal(1), $class:A.cls('SilicaGroup')})); continue; }
      if (progress) progress(++done, total); await nextFrame(); if (doc!==D) throw new Error('документ переключили');
      const c=procPixels(n), uuid=procUuid(), rect=procTiles(files, uuid, c); let mask=null, m=null;
      if (n.masks.length){ m=procMask(n.masks); const mu=procUuid(), mr=procTiles(files, mu, m, true); mask=layer(mu, null, mr, {type:3}); }
      ids.push(first=layer(uuid, n.name, rect, {blend:PROC_BLEND[n.blend]||0, clip:n.clip, hidden:n.hidden, opacity:n.opacity, mask}));
      const s=m ? procMasked({masks:[m]}, c) : c; if (!n.clip) base=s;    // what Procreate will show, layer by layer
      if (vis && !n.hidden){ let q=s; if (n.clip && base){ q=mk(w,h,false); const qx=ctx2(q); qx.drawImage(s,0,0); qx.globalCompositeOperation='destination-in'; qx.drawImage(base,0,0); }
        ax.save(); ax.globalAlpha=n.opacity; blendDraw(ax, n.blend, q, 0, 0); ax.restore(); } }
    return ids.reverse(); };                                              // Procreate keeps the top layer first
  const ids=await walk(plan.tree, true);
  let bad=0; { const a=ax.getImageData(0,0,w,h).data, b=ctx2(to8(truth)).getImageData(0,0,w,h).data; for (let i=0;i<a.length;i+=4){ const p=a[i+3]/255, q=b[i+3]/255; if (Math.max(Math.abs(a[i]*p-b[i]*q),Math.abs(a[i+1]*p-b[i+1]*q),Math.abs(a[i+2]*p-b[i+2]*q),Math.abs(a[i+3]-b[i+3]))>8) bad++; } }
  const off=bad/(w*h);
  if (off>0.005){ const u=procUuid(), ur=procTiles(files, u, to8(truth)); ids.unshift(layer(u, 'Как в Проявке (сверка)', ur, {hidden:true})); } // the exact picture, hidden on top
  const cu=procUuid(); procTiles(files, cu, acc); const comp=layer(cu, null, none, {type:1});
  const icc=A.put({$class:A.cls('ValkyrieColorProfile'), SiColorProfileArchiveICCNameKey:A.str('sRGB IEC61966-2.1'), SiColorProfileArchiveICCDataKey:srgbIcc()});
  // the same fields a file from Procreate has; no time-lapse video inside
  const root={videoQualityKey:A.str('pro50.vqGood'), backgroundHidden:true, mask:layer(procUuid(), null, none, {type:2}), isLastItemAnimationBackground:false, SilicaDocumentVideoPurgedKey:false, tileSize:PROC_TILE, layers:A.arr(ids),
    selectedLayer:first||A.nil, drawingguide:A.nil, version:2, SilicaDocumentArchiveDPIKey:new PReal(doc.dpi||300), orientation:1, backgroundColor:A.put(f32le([1,1,1,1])), referenceDocked:false, reference3D:false, videoEnabled:false, faceBackgroundHidden:false,
    unwrappedLayers:A.put({'NS.objects':ids, $class:A.cls('NSArray')}), strokeCount:zero, name:A.str(doc.name||'Проявка'), referenceOrientation:0, $class:A.cls('SilicaDocument','ValkyrieDocument'), flippedHorizontally:false, composite:comp,
    SilicaDocumentTrackedTimeKey:new PReal(0), isFirstItemAnimationForeground:false, referenceCorner:0, videoCodec2020Key:1, authorName:A.nil, colorProfile:icc, size:A.str('{'+w+', '+h+'}'), selectedSamplerLayer:A.nil, SilicaDocumentArchiveUnitKey:3,
    referenceVisibility:false, referenceAnchor:0, animation:A.put({$class:A.cls('ValkyrieDocumentAnimation'), primaryMixed:false, onionSkinCount:12, frameRate:15, playbackMode:1, animationMode:0, playbackDirection:0, onionSkinOpacity:new PReal(0.6)}),
    videoResolutionKey:A.str('pro50.vr1080'), flippedVertically:false, primaryItem:first||A.nil, featureSet:1, videoCodecKey:1, referenceSize:A.str('{0, 0}'), backgroundColorHSBA:A.put(f32le([0,0,1,1])), solo:A.nil, userSavedSelectionMasks:A.arr([])};
  A.fill(rootId, root);
  const k=Math.min(1,1024/Math.max(w,h)), th=mk(w*k,h*k,false), tx=ctx2(th); tx.imageSmoothingQuality='high'; tx.drawImage(acc,0,0,th.width,th.height);
  const png=new Uint8Array(await (await toBlob(th,'image/png')).arrayBuffer());
  const zip=fflate.zipSync({'Document.archive':A.done(rootId), 'QuickLook/Thumbnail.png':png, ...files},{level:0});
  return {blob:new Blob([zip],{type:'application/octet-stream'}), flats:plan.flats, off}; }
async function procreateExport(){
  const r=await procreateBlob((i,n)=>busy(true,'Собираю для Procreate… слой '+i+' из '+n)); busy(false);
  await saveFile(safeName()+'.procreate', r.blob);
  const say=[]; if (r.flats.length) say.push('Одним слоем ушли группы, которых Procreate не умеет: '+r.flats.map(n=>'«'+n+'»').join(', '));
  if (r.off>0.005) say.push('Картинка слегка отличается от Проявки ('+Math.max(1,Math.round(r.off*100))+' % кадра) — точная лежит скрытым верхним слоем «Как в Проявке»');
  if (say.length) setTimeout(()=>toast(say.join('. '),6000),1700); }
