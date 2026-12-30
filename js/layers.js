"use strict";
/* Проявка · js/layers.js — трансформ, операции со слоями, панель слоёв, инструменты и верхняя строка, палитра. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ transform ============ */
function contentBBox(c){
  const d=ctx2(c,{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data, w=c.width, h=c.height;
  let x0=w,y0=h,x1=-1,y1=-1;
  for (let y=0;y<h;y++){ const row=y*w*4; for (let x=0;x<w;x++){ if(d[row+x*4+3]){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; y1=y; } } }
  return x1<0 ? null : {x:x0,y:y0,w:x1-x0+1,h:y1-y0+1};
}
function beginTransform(opts={}){
  if (xf) return; if (typeof pup!=='undefined' && pup){ pupApply(); if (pup) return; } // №126: not both at once; №189: Ctrl+T applies the puppet
  { const L0=AL(); if (!opts.float && doc.editMask && L0 && L0.mask && !pickedMany() && (!maskLinked(L0) || L0.kind==='adj')){ beginMaskTransform(L0, opts); return; } } // №262: an unlinked mask moves on its own
  if (!opts.float && pickedMany()){ beginGroupTransform(opts, pickTops()); return; } // several picked layers / groups — one frame for all of them
  if (!opts.float && isGroup(AL())){ beginGroupTransform(opts); return; }
  const L=AL(); if(!shown(L)){ toast('Слой скрыт'); return; }
  if (L.kind==='adj'){ toast('Корректирующий слой не двигается — у него нет пикселей'); return; }
  const target = 'content'; // №262: with the mask thumbnail picked and the chain on, the layer and its mask move together (Photoshop)
  if (L.smart && !opts.float){ smartBeginTransform(L, target, opts); return; } // №109: the frame is put on the original — no loss however often it is scaled
  let r, float, fromSel=false, selMask=null;
  if (opts.float){ float=opts.float; r={x:opts.x,y:opts.y,w:float.width,h:float.height}; }
  else if (sel){
    r=selBBox(); if(!r.w||!r.h){ toast('Пустое выделение'); return; }
    float=mk(r.w,r.h); const fx=ctx2(float); fx.drawImage(L.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
    fx.globalCompositeOperation='destination-in'; fx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
    fromSel=true; selMask=sel.mask;
  } else {
    r=contentBBox(L.canvas); if(!r){ toast('На слое пусто'); return; }
    float=mk(r.w,r.h); ctx2(float).drawImage(L.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
  }
  const maskParts = (!opts.float && !fromSel && maskLinked(L)) ? new Map([[L, maskPatch(L,r)]]) : null;
  xf = { layer:L, target, float, fromSel, selMask, orig:r, placed:!!opts.float, smart:!!opts.smart, onCancel:opts.onCancel, maskParts,
         cx:r.x+r.w/2, cy:r.y+r.h/2, sx:opts.scale||1, sy:opts.scale||1, rot:0, drag:null, prevTool:opts.prevTool, then:opts.then };
  xfShow(opts); requestRender();
}
/* №262 the mask alone (unlinked, or an adjustment layer's): the frame goes round what is painted on the mask (or the selection);
   the place it leaves gets the mask's background — white or black, read from its edges */
function beginMaskTransform(L, opts){
  if (!shown(L)){ toast(isGroup(L)?'Группа скрыта':'Слой скрыт'); return; }
  const mc=L.mask.canvas, def=maskDefault(mc); let r, fromSel=false, selMask=null, cut=null;
  if (sel){ r=selBBox(); if(!r.w||!r.h){ toast('Пустое выделение'); return; } fromSel=true; selMask=sel.mask;
    cut=mk(r.w,r.h); const cx=ctx2(cut); cx.fillStyle='#fff'; cx.fillRect(0,0,r.w,r.h); cx.globalCompositeOperation='destination-in'; cx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h); }
  else { r=maskBBox(mc, def); if (!r){ toast('Маска однотонная — двигать нечего'); return; } }
  const patch=maskPatch(L,r); if (cut){ const px=ctx2(patch); px.globalCompositeOperation='destination-in'; px.drawImage(cut,0,0); }
  xf = { layer:L, target:'mask', parts:new Map(), maskParts:new Map([[L,patch]]), maskDef:def, maskCut:cut, float:patch, fromSel, selMask, orig:r, placed:false,
         cx:r.x+r.w/2, cy:r.y+r.h/2, sx:1, sy:1, rot:0, drag:null, prevTool:opts.prevTool };
  if (!opts.quick) toast(L.kind==='adj' ? 'Двигается маска корректирующего слоя' : 'Маска отцеплена — двигается без слоя', 1600);
  xfShow(opts); requestRender();
}
// №219: Ctrl + drag with any tool — a quick move, like Photoshop's Move under Ctrl: no frame, no bar, the tool stays
function xfShow(opts){ if (opts && opts.quick){ xf.quick=true; return; } $('#xfbar').hidden=false; updateSelBar(); setTool('transform', true); }
function beginGroupTransform(opts, tops){ // a group, or several picked layers / groups (tops) — their layers move together
  const G=AL(), many=!!tops; if(!many && !shown(G)){ toast('Группа скрыта'); return; }
  tops = tops || [G];
  const mem=doc.layers.filter(x=>!isGroup(x) && tops.some(T=>x===T || isDesc(x,T))); if(!mem.length){ toast(many?'В выбранных слоях пусто':'В группе нет слоёв'); return; }
  let r, fromSel=false, selMask=null;
  if (sel){ r=selBBox(); if(!r.w||!r.h){ toast('Пустое выделение'); return; } fromSel=true; selMask=sel.mask; }
  else { let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for (const L of mem){ const b=contentBBox(L.canvas); if(!b) continue; x0=Math.min(x0,b.x); y0=Math.min(y0,b.y); x1=Math.max(x1,b.x+b.w); y1=Math.max(y1,b.y+b.h); }
    if (x1<0 || x0===Infinity){ toast(many?'В выбранных слоях пусто':'В группе пусто'); return; } r={x:x0,y:y0,w:x1-x0,h:y1-y0}; }
  const parts=new Map(), float=mk(r.w,r.h), fx=ctx2(float);
  for (const L of mem){ const f=mk(r.w,r.h), x=ctx2(f); x.drawImage(L.canvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
    if (fromSel){ x.globalCompositeOperation='destination-in'; x.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h); }
    parts.set(L,f); if (shown(L)) fx.drawImage(f,0,0); }
  let maskParts=null;
  if (!fromSel){ maskParts=new Map(); for (const x of [...mem, ...doc.layers.filter(g=>isGroup(g)&&tops.some(T=>g===T||isDesc(g,T)))]) if (maskLinked(x)) maskParts.set(x, maskPatch(x,r)); }
  xf = { layer:G, parts, maskParts, target:'content', float, fromSel, selMask, orig:r, placed:false, flipAcc:[1,0,0,1,0,0],
         cx:r.x+r.w/2, cy:r.y+r.h/2, sx:1, sy:1, rot:0, drag:null, prevTool:opts.prevTool };
  xfShow(opts); requestRender();
}
function xfMatrix(){
  const c=Math.cos(xf.rot), s=Math.sin(xf.rot), w=xf.float.width, h=xf.float.height;
  // T(c) R S T(-w/2,-h/2)
  const a=c*xf.sx, b=s*xf.sx, cc=-s*xf.sy, d=c*xf.sy;
  return [a,b,cc,d, xf.cx - (a*w/2 + cc*h/2), xf.cy - (b*w/2 + d*h/2)];
}
function xfHandles(){
  const M=xfMatrix(), w=xf.float.width, h=xf.float.height, out=[];
  for (const [hx,hy] of [[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]]){
    const [sx,sy]=toScr((hx+1)/2*w,(hy+1)/2*h,M); out.push({kind:hx&&hy?'corner':'side',hx,hy,sx,sy});
  }
  return out;
}
function xfInside(x,y){ // is the doc point inside the transformed frame? outside it — the drag rotates, like Photoshop
  const c=Math.cos(-xf.rot), s=Math.sin(-xf.rot), vx=x-xf.cx, vy=y-xf.cy, lx=vx*c-vy*s, ly=vx*s+vy*c;
  const m=(IS_DESK?0:18)/Math.max(view.s,1e-3); // iPad: a finger-wide margin still moves, so a small object is easy to drag
  return Math.abs(lx)<=Math.abs(xf.float.width*xf.sx)/2+m && Math.abs(ly)<=Math.abs(xf.float.height*xf.sy)/2+m; }
function xfDown(px,py){
  const hit = xfHandles().find(h=>Math.hypot(h.sx-px,h.sy-py)<(IS_DESK?12:24));
  const [x,y]=toDoc(px,py);
  xf.drag = { kind: hit?hit.kind:(xfInside(x,y)?'move':'rot'), h:hit, x0:x, y0:y, st:{cx:xf.cx,cy:xf.cy,sx:xf.sx,sy:xf.sy,rot:xf.rot} };
}
function xfMove(px,py){
  const d=xf.drag; if(!d) return; const [x,y]=toDoc(px,py), st=d.st;
  if (d.kind==='move'){ xf.cx=st.cx+(x-d.x0); xf.cy=st.cy+(y-d.y0); xfSnap('move'); }
  else if (d.kind==='rot'){
    const a0=Math.atan2(d.y0-st.cy,d.x0-st.cx), a1=Math.atan2(y-st.cy,x-st.cx);
    let r=st.rot+(a1-a0); const snap=Math.round(r/(Math.PI/2))*(Math.PI/2); if(Math.abs(r-snap)<0.035) r=snap; xf.rot=r;
  } else {
    const c=Math.cos(-st.rot), s=Math.sin(-st.rot), vx=x-st.cx, vy=y-st.cy;
    const px_=vx*c-vy*s, py_=vx*s+vy*c; // pointer in local (rotated) frame
    const hw=xf.float.width*st.sx/2, hh=xf.float.height*st.sy/2;
    const hx=d.h.hx, hy=d.h.hy, Ax=-hx*hw, Ay=-hy*hh; // anchor = opposite edge
    let fx=1, fy=1;
    if (hx) fx = (px_-Ax)/(hx*2*hw||1e-6);
    if (hy) fy = (py_-Ay)/(hy*2*hh||1e-6);
    if (d.kind==='corner' && !S.xfFree){ const k=Math.max(Math.min(fx,fy), Math.min(Math.max(fx,fy), (fx+fy)/2)); fx=fy=k; }
    fx=Math.max(0.01,fx); fy=Math.max(0.01,fy);
    xf.sx=st.sx*fx; xf.sy=st.sy*fy;
    const lx=hx?Ax*(1-fx):0, ly=hy?Ay*(1-fy):0, cr=Math.cos(st.rot), sr=Math.sin(st.rot);
    xf.cx=st.cx+lx*cr-ly*sr; xf.cy=st.cy+lx*sr+ly*cr;
    xfSnap(d.kind, hx, hy);
  }
  requestRender();
}
function xfSnap(kind, hx, hy){
  const q=Math.abs(xf.rot % (Math.PI/2)); if (q>0.001 && Math.abs(q-Math.PI/2)>0.001) return; // only when square to the canvas
  const turned = Math.abs(Math.sin(xf.rot))>0.5;
  const W=(turned?xf.float.height:xf.float.width)*Math.abs(turned?xf.sy:xf.sx), H=(turned?xf.float.width:xf.float.height)*Math.abs(turned?xf.sx:xf.sy);
  const L=xf.cx-W/2, R=xf.cx+W/2, T=xf.cy-H/2, B=xf.cy+H/2, tol=12/view.s;
  if (kind==='move'){
    const sx=[[-L,Math.abs(L)],[doc.w-R,Math.abs(R-doc.w)]].filter(v=>v[1]<tol).sort((a,b)=>a[1]-b[1])[0];
    const sy=[[-T,Math.abs(T)],[doc.h-B,Math.abs(B-doc.h)]].filter(v=>v[1]<tol).sort((a,b)=>a[1]-b[1])[0];
    if (sx) xf.cx+=sx[0]; if (sy) xf.cy+=sy[0]; return;
  }
  if (turned) return; // scaling snap only for upright pieces
  let nW=null, nH=null;
  if (hx===1 && Math.abs(R-doc.w)<tol) nW=doc.w-L; if (hx===-1 && Math.abs(L)<tol) nW=R;
  if (hy===1 && Math.abs(B-doc.h)<tol) nH=doc.h-T; if (hy===-1 && Math.abs(T)<tol) nH=B;
  if (kind==='corner' && !S.xfFree){ // keep proportions: snap by the closer edge
    let k=null; if (nW!=null) k=nW/W; if (nH!=null && (k==null || Math.abs(nH/H-1)<Math.abs(k-1))) k=nH/H;
    if (k==null) return; nW=W*k; nH=H*k;
  }
  if (nW!=null && hx){ const ax=hx===1?L:R; xf.sx*=nW/W; xf.cx=ax+hx*nW/2; }
  if (nH!=null && hy){ const ay=hy===1?T:B; xf.sy*=nH/H; xf.cy=ay+hy*nH/2; }
}
function xfFit(cover){
  if(!xf) return; const w=xf.float.width, h=xf.float.height;
  const k = cover ? Math.max(doc.w/w, doc.h/h) : Math.min(doc.w/w, doc.h/h);
  xf.sx=xf.sy=k; xf.rot=0; xf.cx=doc.w/2; xf.cy=doc.h/2; requestRender();
}
function xfApply(){
  if(!xf) return; const t=xf, L=t.layer, M=xfMatrix(), w=t.float.width, h=t.float.height;
  const pts=[[0,0],[w,0],[w,h],[0,h]].map(([x,y])=>[M[0]*x+M[2]*y+M[4], M[1]*x+M[3]*y+M[5]]);
  let x0=t.orig.x, y0=t.orig.y, x1=t.orig.x+t.orig.w, y1=t.orig.y+t.orig.h;
  if (t.placed){ x0=Infinity;y0=Infinity;x1=-Infinity;y1=-Infinity; }
  for (const [x,y] of pts){ x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y); }
  const U=clipRect(x0-2,y0-2,x1-x0+4,y1-y0+4);
  let entry=null;
  const smartTo=(PL, src, Mn)=>{ // №109: a smart object gets a new matrix and is drawn again from its original
    const old=PL.smart, nw={src, M:Mn}, ob=old?smartBox(old):null, nb=smartBox(nw);
    let R = ob && ob.w && ob.h ? (nb.w && nb.h ? rectUnion(ob,nb) : ob) : nb; if (!R.w || !R.h) R={x:0,y:0,w:1,h:1};
    const before=grabH(PL.canvas,R); PL.smart=nw; smartRender(PL); thumbSoon(PL);
    const e=compound(pxEntry(PL.canvas,R.x,R.y,R.w,R.h,before), {undo(){ PL.smart=old; PL.dirty=true; PL.saved=false; }, redo(){ PL.smart=nw; PL.dirty=true; PL.saved=false; }}); e.smartOk=true; return e; };
  const applyTo=(L, fl)=>{
    const lx=L.ctx, before=grabH(L.canvas,U);
    if (!t.placed){
      if (t.fromSel){ lx.globalCompositeOperation='destination-out'; lx.drawImage(t.selMask,0,0); lx.globalCompositeOperation='source-over'; }
      else lx.clearRect(t.orig.x,t.orig.y,t.orig.w,t.orig.h);
    }
    lx.save(); lx.imageSmoothingEnabled=true; lx.imageSmoothingQuality='high'; lx.setTransform(...M); lx.drawImage(fl,0,0); lx.restore();
    L.dirty=true; thumbSoon(L); return pxEntry(L.canvas,U.x,U.y,U.w,U.h,before);
  };
  if (U.w>0&&U.h>0){
    const es=[];
    if (t.parts){ for (const [PL,fl] of t.parts) es.push(PL.smart && !t.fromSel ? smartTo(PL, PL.smart.src, smartMat(smartMat(M, t.flipAcc||[1,0,0,1,0,0]), smartMat([1,0,0,1,-t.orig.x,-t.orig.y], PL.smart.M))) : applyTo(PL,fl)); }
    else if (t.smart) es.push(smartTo(L, t.float, M));
    else es.push(applyTo(L, t.float));
    if (t.maskParts) for (const [ML,patch] of t.maskParts){ const mc=ML.mask.canvas, mx=ML.mask.ctx, before=grabH(mc,U);
      maskVacate(mx, t.orig, t.maskDef===false, t.maskCut);
      mx.save(); mx.imageSmoothingEnabled=true; mx.imageSmoothingQuality='high'; mx.setTransform(...M); maskPut(mx, patch, t.maskCut); mx.restore();
      ML.dirty=true; thumbSoon(ML); es.push(pxEntry(mc,U.x,U.y,U.w,U.h,before)); }
    entry = es.length===1 ? es[0] : compound(...es);
  }
  const extra = t.placedEntry;
  xf=null; $('#xfbar').hidden=true;
  if (entry) pushHist(extra?compound(extra,entry):entry); else if(extra) pushHist(extra);
  if (t.fromSel){ // move selection along with pixels
    const nm=mk(doc.w,doc.h), nx=ctx2(nm); nx.setTransform(...M); nx.drawImage(t.selMask, t.orig.x,t.orig.y,t.orig.w,t.orig.h,0,0,w,h);
    const mp=(x,y)=>{const lx_=x-t.orig.x, ly_=y-t.orig.y; return [M[0]*lx_+M[2]*ly_+M[4], M[1]*lx_+M[3]*ly_+M[5]];};
    let segs=null; if (sel&&sel.segs){ segs=new Float32Array(sel.segs.length); for(let i=0;i<segs.length;i+=2){ const q=mp(sel.segs[i],sel.segs[i+1]); segs[i]=q[0]; segs[i+1]=q[1]; } }
    const bx=pts.reduce((a,[x,y])=>({x0:Math.min(a.x0,x),y0:Math.min(a.y0,y),x1:Math.max(a.x1,x),y1:Math.max(a.y1,y)}),{x0:1e9,y0:1e9,x1:-1e9,y1:-1e9});
    sel={mask:nm, polys:sel?sel.polys.map(p=>p.map(([x,y])=>mp(x,y))):[], inverted:false, segs, box:clipRect(bx.x0,bx.y0,bx.x1-bx.x0,bx.y1-bx.y0)};
    refreshSelOutline(); dropEmptySel();
  }
  updateSelBar(); if (t.quick) updateCursor(); else setTool(t.prevTool||'brush'); markDirty(); requestRender();
  if (typeof lift!=='undefined' && lift && t.layer===lift.OL) objOpen();
  if (t.then) setTimeout(t.then,0); // №263: the next of several placed pictures
}
// №129 iPad: after moving a layer with a finger, a quick tap on the picture = Enter + ⌘D (apply, then drop the selection)
function xfTapDone(){ if (!xf) return; xfApply(); if (xf) return;
  if (sel){ deselect(); toast('Трансформ применён · выделение снято · вернуть выделение — тап двумя пальцами',2200); }
  else toast('Трансформ применён',1200); }
function xfCancel(){
  if(!xf) return; const t=xf; xf=null; $('#xfbar').hidden=true;
  if (t.onCancel) t.onCancel();
  updateSelBar(); if (t.quick) updateCursor(); else setTool(t.prevTool||'brush'); requestRender();
  if (typeof lift!=='undefined' && lift && t.layer===lift.OL) objOpen();
  if (t.then) setTimeout(t.then,0); // №263: Esc skips one picture, the rest still come
}

/* ============ layers ops ============ */
function addDBLayer(){ if(!doc) return;
  let L; try{ L=newLayer('Осветление/затемнение'); }catch(e){ toast('Не хватает памяти'); return; }
  L.ctx.fillStyle='#808080'; L.ctx.fillRect(0,0,doc.w,doc.h); L.blend='soft-light';
  insertLayer(L, doc.active+1, 'Серый слой «Мягкий свет»: осветление рисует светлым, затемнение — тёмным');
  markDirty(); renderOpts(); }
function insertLayer(L, idx, msg){
  const prevActive=doc.active; if (doc.layers[doc.active]) L.parent=doc.layers[doc.active].parent;
  const ins=()=>{ doc.layers.splice(idx,0,L); doc.active=idx; doc.editMask=false; };
  const rem=()=>{ doc.layers.splice(doc.layers.indexOf(L),1); doc.active=prevActive; };
  ins(); pushHist({undo:rem, redo:ins, bytes:doc.w*doc.h*4});
  layersChanged(); requestRender(); if(msg) toast(msg,1200);
  return L;
}

/* ---- several layers at once (Photoshop): Shift+click — a range, Ctrl+click on the name — add / remove one.
   Delete, Ctrl+G (into a group) and Ctrl+E (merge) then work on all of them; everything else works on the active layer. ---- */
function picked(){ if (!doc || !doc.pick || doc.pick.size<2) return [AL()]; const a=doc.layers.filter(x=>doc.pick.has(x)); if (!a.includes(AL())) a.push(AL()); return a.length>1 ? a : [AL()]; }
const pickedMany=()=>picked().length>1;
function pickClear(){ if (doc && doc.pick){ doc.pick=null; } }
function pickClick(L, e){ // true — the click was a multi-select one
  if (!doc) return false; const i=doc.layers.indexOf(L);
  if (e.altKey && !e.shiftKey && !(e.ctrlKey||e.metaKey) && !(e.target && e.target.closest && e.target.closest('.eye,.th'))){ toggleClip(L); return true; } // №103: Alt+click — clip to the layer below
  if (e.shiftKey && !(e.ctrlKey||e.metaKey||e.altKey)){
    const a=doc.pickAnchor!=null && doc.layers.includes(doc.pickAnchor) ? doc.layers.indexOf(doc.pickAnchor) : doc.active;
    const lo=Math.min(a,i), hi=Math.max(a,i); doc.pick=new Set(); for (let k=lo;k<=hi;k++){ const x=doc.layers[k]; let hid=false; for (let q=x.parent;q;q=q.parent) if (q.collapsed) hid=true; if (!hid) doc.pick.add(x); }
    doc.pickAnchor=doc.layers[a]; doc.active=i; doc.editMask=false; layersChanged(); return true; }
  if ((e.ctrlKey||e.metaKey) && !e.shiftKey){
    if (!doc.pick) doc.pick=new Set([AL()]);
    if (doc.pick.has(L) && doc.pick.size>1){ doc.pick.delete(L); if (AL()===L){ const rest=doc.layers.filter(x=>doc.pick.has(x)); doc.active=doc.layers.indexOf(rest[rest.length-1]); } }
    else { doc.pick.add(L); doc.active=i; }
    doc.pickAnchor=L; doc.editMask=false; layersChanged(); return true; }
  doc.pick=null; doc.pickAnchor=L; return false;
}
const pickTops=()=>{ const a=picked(); return a.filter(x=>!a.some(y=>y!==x && isDesc(x,y))); }; // without layers already inside a picked group
function deletePicked(){
  const tops=pickTops(), gone=new Set(); for (const X of tops){ const s=blockStart(X), e=doc.layers.indexOf(X); for (let k=s;k<=e;k++) gone.add(doc.layers[k]); }
  if (!doc.layers.some(x=>!gone.has(x) && !isGroup(x))){ toast('Все слои удалить нельзя — хоть один должен остаться'); return; }
  const n=tops.length; structEdit(()=>{ const lo=Math.min(...[...gone].map(x=>doc.layers.indexOf(x))); doc.layers=doc.layers.filter(x=>!gone.has(x)); doc.active=clamp(lo-1,0,doc.layers.length-1); doc.pick=null; },
    plurN(n,'Удалён','Удалено','Удалено')+' '+n+' '+plurN(n,'слой','слоя','слоёв')+' · Ctrl+Z вернёт');
}
function groupPicked(){
  const tops=pickTops().sort((a,b)=>doc.layers.indexOf(a)-doc.layers.indexOf(b)), top=tops[tops.length-1], G=newGroup();
  structEdit(()=>{ const blocks=tops.map(X=>doc.layers.slice(blockStart(X), doc.layers.indexOf(X)+1)), moved=new Set(blocks.flat());
    const topEnd=doc.layers.indexOf(top), before=doc.layers.slice(0,topEnd+1).filter(x=>moved.has(x)).length, at=topEnd+1-before;
    const rest=doc.layers.filter(x=>!moved.has(x)); G.parent=top.parent; for (const X of tops) X.parent=G;
    rest.splice(at,0,...blocks.flat(),G); doc.layers=rest; doc.active=doc.layers.indexOf(G); doc.pick=null; }, 'Слои собраны в группу');
}
function mergePicked(){ // №185: like Photoshop's Merge Layers — corrections among the picked layers (clipped ones too) are baked in, clipped layers stay inside their base
  const tops=pickTops().sort((a,b)=>doc.layers.indexOf(a)-doc.layers.indexOf(b));
  const leaves=[]; for (const X of tops){ if (isGroup(X)){ for (const y of doc.layers) if (isDesc(y,X) && !isGroup(y)) leaves.push(y); } else leaves.push(X); }
  const px=leaves.filter(x=>x.kind!=='adj').sort((a,b)=>doc.layers.indexOf(a)-doc.layers.indexOf(b));
  if (!px.length || tops.length<2){ toast('Для слияния нужно хотя бы два слоя, и хотя бы один из них — обычный'); return; }
  const top=px[px.length-1], hi=tops[tops.length-1], M=newLayer(top.name);
  // bottom → top, each picked block exactly as it is drawn on screen: masks, opacity, blend, clipping, groups — and corrections applied to what is merged under them
  for (const X of tops){ const P=X.parent; composeTree(M.ctx, leafFull, {skip:y=>y.parent===P && y!==X}, P); }
  const all=new Set(); for (const X of tops){ const s=blockStart(X), e=doc.layers.indexOf(X); for (let k=s;k<=e;k++) all.add(doc.layers[k]); }
  const nAdj=leaves.length-px.length;
  structEdit(()=>{ const ti=doc.layers.indexOf(hi); M.parent=hi.parent; doc.layers.splice(ti+1,0,M); doc.layers=doc.layers.filter(x=>!all.has(x) || x===M); doc.active=doc.layers.indexOf(M); doc.pick=null; },
    'Слито '+leaves.length+' '+plurN(leaves.length,'слой','слоя','слоёв')+' в один'+(nAdj?' · коррекции впечатаны':''));
}
function movePickedTo(T, zone, L){ // drag of several picked layers: their blocks keep their order and land together
  const tops=pickTops().sort((a,b)=>doc.layers.indexOf(a)-doc.layers.indexOf(b));
  if (tops.some(X=>X===T || isDesc(T,X))){ toast('Нельзя положить слои внутрь самих себя',1600); return; }
  structEdit(()=>{ const blocks=tops.map(X=>doc.layers.slice(blockStart(X), doc.layers.indexOf(X)+1)), moved=new Set(blocks.flat()), rest=doc.layers.filter(x=>!moved.has(x));
    let at, P;
    if (zone==='end'){ at=0; P=null; }
    else if (zone==='above'){ at=rest.indexOf(T)+1; P=T.parent; }
    else if (zone==='into' || (zone==='below' && isGroup(T) && !T.collapsed)){ at=rest.indexOf(T); P=T; if (T.collapsed) T.collapsed=false; }
    else { let k=rest.indexOf(T); while (k>0 && isDesc(rest[k-1],T)) k--; at=k; P=T.parent; }
    for (const X of tops) X.parent=P; rest.splice(at,0,...blocks.flat()); doc.layers=rest; doc.active=doc.layers.indexOf(L); },
    'Перемещено '+tops.length+' '+plurN(tops.length,'слой','слоя','слоёв'));
}
/* right click on a layer (PC): a small menu — merge, group, delete; for several picked layers the actions take all of them */
function layerMenu(L, x, y){
  if (!doc) return; if (!(doc.pick && doc.pick.size>1 && doc.pick.has(L))){ doc.pick=null; doc.active=doc.layers.indexOf(L); doc.editMask=false; layersChanged(); }
  const m=$('#lyCtx'), n=picked().length, many=n>1; m.textContent='';
  const head=document.createElement('div'); head.className='aih'; head.textContent= many ? 'Выделено слоёв: '+n : (AL().name||'Слой'); m.append(head);
  const B=(t,k,fn,cls)=>{ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=t; b.lastChild.textContent=k; if (cls) b.className=cls;
    b.onclick=()=>{ m.hidden=true; if (!panelBusy()) fn(); }; m.append(b); };
  if (many) B('Объединить в один слой','Ctrl+E',mergeDown); else if (isGroup(AL())) B('Слить группу в слой','Ctrl+E',mergeDown); else B('Слить с нижним','Ctrl+E',mergeDown);
  B('Слить видимые','Ctrl+Shift+E',mergeVisible);
  B(many ? 'В группу' : (isGroup(AL()) ? 'Новая группа вокруг' : 'В группу'),'Ctrl+G',makeGroup);
  if (!many) B(AL().clip ? 'Снять обтравочную маску' : 'Обтравочная маска','Ctrl+Alt+G',()=>toggleClip(AL()));
  if (!many && AL().smart){ B('Заменить содержимое…','',smartReplace); B('Растрировать','',()=>smartRasterize()); }
  else if (many || AL().kind!=='adj') B('Преобразовать в смарт-объект','',smartConvert);
  if (!many && AL().mask) maskItems(B, AL()); // №151
  if (!many) B('Переименовать','двойной клик',()=>layerRename(AL()));
  B(many ? 'Удалить слои' : 'Удалить','Delete',deleteLayer,'dg');
  closePops('lyCtx'); m.hidden=false; const r=m.getBoundingClientRect(); m.style.left=Math.min(x, innerWidth-r.width-8)+'px'; m.style.top=Math.min(y, innerHeight-r.height-8)+'px';
}
/* №262 the chain between the layer and its mask thumbnails (Photoshop): click — unlink / link again */
const CHAIN='<svg viewBox="0 0 12 24"><rect x="2.5" y="3" width="7" height="8.5" rx="3.5"/><rect x="2.5" y="12.5" width="7" height="8.5" rx="3.5"/><path d="M6 8.5v7"/></svg>';
function maskWrap(L, th){ const w=document.createElement('span'); w.className='mw';
  const b=document.createElement('button'); b.className='mlink'+(maskLinked(L)?'':' off'); b.innerHTML=CHAIN; b.setAttribute('aria-label','Связь слоя и маски');
  b.title = maskLinked(L) ? 'Маска сцеплена со слоем — двигаются вместе. Щелчок — расцепить' : 'Маска расцеплена — слой и маска двигаются по отдельности. Щелчок — сцепить';
  b.onclick=e=>{ e.stopPropagation(); if (panelBusy()) return; maskLinkToggle(L); };
  w.append(th, b); return w; }
function maskLinkToggle(L){ L=L||AL(); if (!L || !L.mask) return; if (xf) xfApply();
  const on=!maskLinked(L); setProp(L.mask,'linked', on?undefined:false); markDirty(); layersChanged();
  toast(on ? 'Маска сцеплена со слоем — двигаются вместе' : 'Маска расцеплена: выбери миниатюру маски и двигай её (Ctrl+T или Ctrl+перетаскивание) — слой останется на месте', on?1400:3200); }
/* №151 mask actions in the layer menus, like Photoshop's right click on a mask: apply, blur, delete */
function maskItems(B, L){ const px=!isGroup(L) && L.kind!=='adj';
  if (px) B('Применить маску','',()=>removeMask(true));
  else if (isGroup(L)) B('Применить маску','на слои внутри',groupMaskDown); // №242
  B('Размытие маски…','',maskBlurOpen);
  B(maskLinked(L)?'Расцепить маску и слой':'Сцепить маску со слоем','',()=>maskLinkToggle(L)); // №262
  B('Удалить маску','',()=>removeMask(false),'dg'); }
/* «⋯» under the layer list (№83): the rarely used layer actions, so the list itself gets more height */
function layerMore(x, y){
  if (!doc) return; const m=$('#lyCtx'), L=AL(), g=isGroup(L); m.textContent='';
  const head=document.createElement('div'); head.className='aih'; head.textContent=L.name||'Слой'; m.append(head);
  const B=(t,k,fn,cls)=>{ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=t; b.lastChild.textContent=k; if (cls) b.className=cls;
    b.onclick=()=>{ m.hidden=true; $('#lyMore').blur(); if (!panelBusy()) fn(); }; m.append(b); };
  B('Выше','Ctrl+]',()=>moveLayer(1)); B('Ниже','Ctrl+[',()=>moveLayer(-1));
  B('Слить видимые','Ctrl+Shift+E',mergeVisible);
  B(L.clip ? 'Снять обтравочную маску' : 'Обтравочная маска', 'Ctrl+Alt+G', ()=>toggleClip(L));
  if (L.smart){ B('Заменить содержимое…','',smartReplace); B('Растрировать','',()=>smartRasterize()); }
  else if (L.kind!=='adj') B('Преобразовать в смарт-объект','',smartConvert);
  if (L.mask){ B('Инвертировать маску','',invertMask); maskItems(B, L); } // №151
  if (!g) B('Размытие / резкость…','',filtMenu);
  B(g ? 'Расформировать группу' : 'Очистить слой','',clearLayer, g?'':'dg');
  closePops('lyCtx'); m.hidden=false; const r=m.getBoundingClientRect(); m.style.left=Math.max(8,Math.min(x, innerWidth-r.width-8))+'px'; m.style.top=(y+r.height>innerHeight-8 ? Math.max(8,y-r.height-44) : y)+'px';
}

function toggleClip(L){ // №103: clipping mask for pixel and adjustment layers
  L=L||AL(); if (!doc || !L) return; // №173: groups too — a group clipped to a layer, a layer clipped to a group
  const v=!L.clip; if (v && !clipBase(L)){ toast('Ниже в этой группе нет слоя или группы, к которым можно обтравить',2400); return; }
  L.clip=v; pushHist({undo(){ L.clip=!v; if (L.kind==='adj') adjChanged(L); }, redo(){ L.clip=v; if (L.kind==='adj') adjChanged(L); }});
  if (L.kind==='adj') adjChanged(L); L._metaDirty=true; layersChanged(); requestRender(); markDirty();
  const b=clipBase(L); toast(v ? 'Обтравочная маска: «'+L.name+'» — только по «'+(b?b.name:'слою ниже')+'»' : 'Обтравочная маска снята', 1800); }
function plurN(n,a,b,c){ const m10=n%10, m100=n%100; return m10===1&&m100!==11 ? a : m10>=2&&m10<=4&&(m100<10||m100>=20) ? b : c; }
function deleteLayer(){
  if (pickedMany()) return deletePicked();
  const X=AL(), s=blockStart(X), e=doc.layers.indexOf(X);
  if (!doc.layers.some((x,i)=>!isGroup(x) && (i<s||i>e))){ toast('Последний слой удалить нельзя'); return; }
  if (isGroup(X)){ structEdit(()=>{ doc.layers.splice(s,e-s+1); doc.active=clamp(s-1,0,doc.layers.length-1); }, 'Группа удалена (можно отменить)'); return; }
  const idx=doc.active, L=doc.layers[idx];
  const rem=()=>{ doc.layers.splice(idx,1); doc.active=Math.max(0,idx-1); doc.editMask=false; };
  const ins=()=>{ doc.layers.splice(idx,0,L); doc.active=idx; };
  rem(); pushHist({undo:ins,redo:rem}); layersChanged(); requestRender();
}
function moveLayerTo(from, to){
  if (from===to || to<0 || to>=doc.layers.length) return;
  const mv=(a,b)=>{ const [L]=doc.layers.splice(a,1); doc.layers.splice(b,0,L); doc.active=b; };
  mv(from,to); pushHist({undo(){ mv(to,from); }, redo(){ mv(from,to); }}); layersChanged(); requestRender();
}
/* rename right in the list: double click (double tap) on the name, like Photoshop */
let lyNameTap=null;
$('#lyList').addEventListener('click', e=>{ const nm=e.target.closest('.nm'), row=e.target.closest('.ly'); if (!nm || !row || e.target.closest('input')) { lyNameTap=null; return; }
  const idx=+row.dataset.idx, now=performance.now();
  if (lyNameTap && lyNameTap.idx===idx && now-lyNameTap.t<450 && !(e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)){ lyNameTap=null; e.stopPropagation(); layerRename(doc.layers[idx]); return; }
  lyNameTap={idx, t:now}; }, true);
function layerRename(L){ if (!doc || !L) return; const i=doc.layers.indexOf(L); if (i<0) return;
  if ($('#layers').hidden) return; const row=$('#lyList').querySelector('.ly[data-idx="'+i+'"]'), nm=row&&row.querySelector('.nm'); if (!nm) return;
  const inp=document.createElement('input'); inp.type='text'; inp.className='lyRen'; inp.value=L.name; inp.autocomplete='off'; inp.spellcheck=false; nm.textContent=''; nm.append(inp);
  let done=false; const fin=ok=>{ if (done) return; done=true; const v=inp.value.trim(); if (ok && v && v!==L.name){ setProp(L,'name',v); } layersChanged(); };
  inp.onkeydown=e=>{ e.stopPropagation(); if (e.key==='Enter'){ e.preventDefault(); fin(true); } else if (e.key==='Escape'){ e.preventDefault(); fin(false); } };
  inp.onblur=()=>fin(true); for (const ev of ['pointerdown','click','dblclick','contextmenu']) inp.addEventListener(ev, e=>e.stopPropagation());
  inp.focus(); inp.select(); }
/* press and hold a layer (Pencil or finger), then drag it up or down the list */
let dragJustEnded=false, layerDragging=false;
// №248 every drop mark at once (above / into a group / below) — before, «into» (dropi) was never cleared and left a trail of lit rows
function clearLayerDropMarks(){ document.querySelectorAll('#lyList .ly.dropa, #lyList .ly.dropb, #lyList .ly.dropi, #lyList .ly.lift').forEach(r=>r.classList.remove('dropa','dropb','dropi','lift')); }
// while a layer is being dragged, stop the list from scrolling under the Pencil or finger
$('#lyList').addEventListener('touchmove', e=>{ if (layerDragging) e.preventDefault(); }, {passive:false});
function layerDropZone(y, row){ // the row under the pointer and where a drop there lands: above / into / below / end
  const rows=[...document.querySelectorAll('#lyList .ly')]; rows.forEach(r=>{ if (r!==row) r.classList.remove('dropa','dropb','dropi'); });
  let target=null, zone='above';
  for (const r of rows){ if (r===row) continue; const b=r.getBoundingClientRect(); if (y>=b.top && y<=b.bottom){ target=r; const f=(y-b.top)/b.height;
      zone = r.classList.contains('grp') ? (f<.3?'above':f>.7&&r.dataset.col==='1'?'below':'into') : (f<.5?'above':'below'); break; } }
  if (!target && rows.length){ const last=rows[rows.length-1]; if (last!==row && y>last.getBoundingClientRect().bottom){ target=last; zone='end'; } }
  return {target, zone}; }
const layerDropMark=(r,zone)=>r.classList.add(zone==='above'?'dropa':zone==='into'?'dropi':'dropb');
/* ============ №267 слой → другой кадр (вкладка) ============
   Drag layer rows onto the tab of another open document, like Photoshop. Released on the tab — the copy lands there above the active layer.
   Held over the tab ~0.5 s — the tab opens under the pointer and the drag goes on: release on the picture or at a place in the layer list.
   Any kind of layer goes: corrections with their settings and mask, groups with their contents, smart objects, several picked layers.
   The original stays where it was.
   №269: one drag (ldrag) for the list and for the tabs, followed on the WINDOW, not on the row: a fast flick leaves the row before its first
   move event, a rebuilt list (tab switch, autosave, thumbnails) removes the row, and Windows Ink cancels a pen held still over a tab.
   After such a cancel the layer keeps following the pen (as the Island does, №234) and the next lift or tap puts it down. Esc — cancel. */
let ldrag=null; // {row, L, src, id, mouse, pen, x0, y0, pt, on, items, tab, over, moved, sw, follow}
const LYX_HOVER=450;
function tabAt(x,y){ const el=document.elementFromPoint(x,y), b=el&&el.closest&&el.closest('#tabs .tab'); return b&&b._tab||null; }
function tabDropMark(t){ document.querySelectorAll('#tabs .tab').forEach(b=>b.classList.toggle('lyover', !!t && b._tab===t)); }
function layerItems(L){ // what this drag takes, bottom → top; asked while the source document is current
  const tops=(pickedMany() && picked().includes(L) ? pickTops() : [L]).slice().sort((a,b)=>doc.layers.indexOf(a)-doc.layers.indexOf(b));
  return tops.map(X=>({X, clip:!!X.clip && tops.includes(clipBase(X))})); } // clipped without its base — comes unclipped, else it would stick to a stranger
function layersInsertFrom(src, items, T, zone){ // copies of src's layers into the current document; T — a row's layer, none — above the active one
  docWake(src); // №251: a background document may be asleep
  const dx=Math.round((doc.w-src.w)/2), dy=Math.round((doc.h-src.h)/2), blk=[], tops=[], srcs=new Map();
  try{ for (const {X,clip} of items){ const map=new Map();
    for (const o of src.layers){ if (o!==X && !isDesc(o,X)) continue;
      const c=cloneItem(o, o.name, {dx, dy, srcs}); if (o===X){ c.clip=clip; tops.push(c); } map.set(o,c); blk.push(c); }
    for (const [o,c] of map) c.parent = o===X ? null : map.get(o.parent); }
  }catch(e){ console.warn('layer to tab', e); toast('Не хватило памяти, чтобы перенести слой',3000); return false; }
  structEdit(()=>{ let at, P;
    if (!T){ const A=AL(); P=A.parent; at=doc.active+1; while (at<doc.layers.length && doc.layers[at].clip && doc.layers[at].parent===P) at++; } // not between a base and what is clipped to it
    else if (zone==='end'){ at=0; P=null; }
    else if (zone==='above'){ at=doc.layers.indexOf(T)+1; P=T.parent; }
    else if (zone==='into' || (isGroup(T) && !T.collapsed)){ at=doc.layers.indexOf(T); P=T; T.collapsed=false; }
    else { at=blockStart(T); P=T.parent; }
    for (const c of tops) c.parent=P; doc.layers.splice(at,0,...blk); doc.active=at+blk.length-1; doc.editMask=false; doc.pick=null; });
  const n=items.length; toast((n>1 ? n+' '+plurN(n,'слой','слоя','слоёв') : '«'+items[0].X.name+'»')+' → «'+(doc.name||'Без названия')+'»'+(dx||dy ? ' · кадры разного размера — по центру' : ''),2200);
  return true; }
async function layersToTab(src, items, t){ // dropped right on a tab: open it and put the layers there
  if (t.id===src.id) return false;
  if (TABS.cur!==t) await tabSwitch(t);
  if (TABS.cur!==t || !doc || t.doc!==doc || doc===src) return false; // a panel held the switch (its own toast says so)
  return layersInsertFrom(src, items); }
function ldGhost(){ const d=ldrag, el=d && document.elementFromPoint(...d.pt), show=!!d && d.on && !(el && el.closest('#layers')); let g=$('#lyGhost'); // the layer under the pointer once it has left the panel
  if (!show){ if (g) g.remove(); return; }
  if (!g){ g=document.createElement('div'); g.id='lyGhost'; g.textContent=d.items.length>1 ? 'Слоёв: '+d.items.length : d.items[0].X.name; document.body.append(g); }
  g.style.transform='translate('+(d.pt[0]+14)+'px,'+(d.pt[1]+12)+'px)'; }
function ldBegin(){ const d=ldrag; d.on=true; d.items=layerItems(d.L); layerDragging=true; document.body.classList.add('lydrag'); d.row.classList.add('lift'); try{ d.row.setPointerCapture(d.id); }catch(_){} }
function ldHover(){ const d=ldrag, t=d.tab; if (!t || t===TABS.cur) return; try{ $('#tabs').setPointerCapture(d.id); }catch(_){} // the row is about to go
  d.moved=true; d.sw=(d.sw||Promise.resolve()).then(()=>tabSwitch(t)).catch(e=>console.warn('tab', e)); }
function ldMove(x, y){ const d=ldrag; d.pt=[x,y]; ldGhost();
  const t=tabAt(x,y); if (t!==d.tab){ d.tab=t; clearTimeout(d.timer); if (t && t!==TABS.cur) d.timer=setTimeout(()=>{ if (ldrag===d && d.tab===t) ldHover(); }, LYX_HOVER); }
  const far=t && t.id!==d.src.id; tabDropMark(far ? t : null); document.body.classList.toggle('lycopy', !!far); clearLayerDropMarks(); if (d.row.isConnected) d.row.classList.add('lift'); d.over=null; if (t) return;
  if (doc!==d.src || d.moved){ const el=document.elementFromPoint(x,y); if (!el || !el.closest('#lyList')) return; }
  const {target, zone}=layerDropZone(y, d.row);
  if (target){ const T=doc.layers[+target.dataset.idx]; if (T && T!==d.L && !isDesc(T,d.L)){ layerDropMark(target, zone); d.over={T, zone}; } }
  const list=$('#lyList'), lb=list.getBoundingClientRect(); if (y<lb.top+30) list.scrollTop-=12; else if (y>lb.bottom-30) list.scrollTop+=12; }
function ldStop(){ const d=ldrag; if (!d) return null; clearTimeout(d.hold); clearTimeout(d.timer); ldrag=null; layerDragging=false; document.body.classList.remove('lydrag','lycopy'); ldGhost(); clearLayerDropMarks(); tabDropMark(null);
  if (d.on){ dragJustEnded=true; setTimeout(()=>dragJustEnded=false, d.follow?300:50); try{ $('#tabs').releasePointerCapture(d.id); }catch(_){} } return d; }
async function ldEnd(ok){ const at=ldrag && ldrag.pt, d=ldStop(); if (!d || !d.on || !ok) return;
  const t=d.tab, el=document.elementFromPoint(...at), stage=!!(el && el.closest('#stage,#layers'));
  if (!t && !d.moved && doc===d.src) return void ldReorder(d);
  await d.sw; // the tab may still be opening (a parked one is read from the disk)
  let r=true; if (t) r = t.id===d.src.id || await layersToTab(d.src, d.items, t);
  else if (stage && doc && doc.id!==d.src.id){ const v=d.over && doc.layers.includes(d.over.T) ? d.over : {}; r=layersInsertFrom(d.src, d.items, v.T, v.zone); }
  if (!r) gpuNote('слой не перенёсся на другой кадр: вкладка «'+(t&&t.name||'')+'» не открылась'); }
function ldReorder(d){ const L=d.L; if (!d.over || !doc.layers.includes(L)) return; // the list shows the top layer first, so "below a row" means a lower index in doc.layers
  const {T, zone}=d.over, ti=doc.layers.indexOf(T); if (ti<0) return;
  if (pickedMany() && picked().includes(L)) return movePickedTo(T, zone, L);
  structEdit(()=>{
    if (zone==='end') return moveBlock(L, 0, null);
    if (zone==='above') return moveBlock(L, ti+1, T.parent);
    if (zone==='into' || (zone==='below' && isGroup(T) && !T.collapsed)){ const ok=moveBlock(L, ti, T); if(ok && T.collapsed){ T.collapsed=false; } return ok; }
    return moveBlock(L, isGroup(T) ? blockStart(T) : ti, T.parent);
  }); }
{ const mine=e=>ldrag && (e.pointerId===ldrag.id || (ldrag.follow && e.pointerType!=='touch'));
  addEventListener('pointermove', e=>{ if (!mine(e)) return; const d=ldrag;
    if (!d.on){ const far=Math.hypot(e.clientX-d.x0, e.clientY-d.y0);
      if (!d.mouse){ if (far>8) ldStop(); return; } // a finger that moves before the hold scrolls the list
      if (!(e.buttons&1)){ ldStop(); return; } if (far<=(d.pen?10:5)) return; ldBegin(); } // mouse: press and pull, like Photoshop
    else if (d.mouse && !d.follow && e.buttons===0){ ldEnd(false); return; } // the release was lost somewhere outside
    e.preventDefault(); ldMove(e.clientX, e.clientY); }, true);
  addEventListener('pointerup', e=>{ if (!mine(e)) return; if (ldrag.on) ldMove(e.clientX, e.clientY); ldEnd(true); }, true);
  addEventListener('pointercancel', e=>{ if (!mine(e)) return; const d=ldrag; if (d.on && d.pen && d.mouse){ d.follow=true; return; } ldEnd(false); }, true);
  addEventListener('pointerdown', e=>{ if (!ldrag) return; if (!ldrag.follow){ if (ldrag.mouse) ldStop(); return; } e.preventDefault(); e.stopPropagation(); ldMove(e.clientX, e.clientY); ldEnd(true); }, true);
  addEventListener('contextmenu', e=>{ if (ldrag && ldrag.on){ e.preventDefault(); e.stopPropagation(); } }, true); // a pen held still is a «right click» in Windows
  addEventListener('keydown', e=>{ if (ldrag && ldrag.on && e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); ldEnd(false); } }, true); }
function attachLayerDrag(row, L){
  // an iPad keeps sending the touch to the row it began on, even after the list was rebuilt
  row.addEventListener('touchmove', e=>{ if (!ldrag || !ldrag.on || row.isConnected) return; if (e.cancelable) e.preventDefault(); const p=e.touches[0]; if (p) ldMove(p.clientX,p.clientY); }, {passive:false});
  row.addEventListener('touchend', e=>{ if (!ldrag || !ldrag.on || row.isConnected) return; const p=e.changedTouches[0]; if (p) ldMove(p.clientX,p.clientY); ldEnd(true); });
  row.addEventListener('pointerdown', e=>{
    if (e.target.closest('.eye') || (e.pointerType==='mouse' && e.button!==0)) return; ldStop();
    const mouse=(e.pointerType==='mouse' || (IS_DESK && e.pointerType==='pen')) && e.button===0; // №234 a PC pen drags like the mouse
    const d=ldrag={row, L, src:doc, id:e.pointerId, mouse, pen:e.pointerType==='pen', x0:e.clientX, y0:e.clientY, pt:[e.clientX,e.clientY], on:false, items:null, tab:null, over:null, moved:false, sw:null, follow:false};
    if (!mouse) d.hold=setTimeout(()=>{ if (ldrag===d) ldBegin(); }, 320); }); // the mouse drags right away, a finger after a hold
  row.addEventListener('contextmenu', e=>{ e.preventDefault(); if (e.pointerType==='touch') return; layerMenu(L, e.clientX, e.clientY); });
}
function moveLayer(dir){
  const X=AL(), s=blockStart(X), e=doc.layers.indexOf(X), A=doc.layers;
  structEdit(()=>{
    if (dir>0){
      if (e+1>=A.length) return false;
      const N=A[e+1];
      if (N===X.parent) return moveBlock(X, e+2, N.parent);            // top of its group: step out above the group
      let S=N; while (S.parent!==X.parent) S=S.parent;                 // sibling (or sibling group) right above
      return moveBlock(X, A.indexOf(S)+1, X.parent);
    } else {
      if (s===0) return false;
      const N=A[s-1];
      if (N.parent!==X.parent) return X.parent ? moveBlock(X, blockStart(X.parent), X.parent.parent) : false; // bottom of its group: step out below it
      return moveBlock(X, isGroup(N) ? blockStart(N) : s-1, X.parent);
    }
  });
}
/* №247: one copy for every kind of layer — a group header, an adjustment layer (with its settings), a pixel or smart layer;
   mask, clipping, blend, opacity, visibility come along. Before, a group's adjustment layers came out as empty pixel layers */
function cloneItem(s, name, from){ // from — №267 the layer comes from another document: {dx,dy} — its place here, srcs — own copies of smart originals
  const nm = name ?? (s.name+' копия'), dx=from?from.dx:0, dy=from?from.dy:0; let L;
  if (isGroup(s)){ L=newGroup(nm); L.collapsed=s.collapsed; L.dirty=true; L.saved=false; }
  else if (s.kind==='adj'){ L=newAdj(adjType(s), nm); L.adj=JSON.parse(JSON.stringify(s.adj)); }
  else { L=newLayer(nm); L.ctx.drawImage(s.canvas,dx,dy); if (s.smart) L.smart=s.smart; } // a smart source is never changed in place, so copies share it
  Object.assign(L, {visible:s.visible, opacity:s.opacity, blend:s.blend}); if (!isGroup(s)) L.clip=!!s.clip;
  if (from && s.smart){ let c=from.srcs.get(s.smart.src); // not shared between documents: a sleeping tab shrinks its canvases (№251)
    if (!c){ const o=s.smart.src; c=mk(o.width,o.height,!!o._f16); ctx2(c).drawImage(o,0,0); from.srcs.set(o,c); }
    L.smart={src:c, M:smartMat([1,0,0,1,dx,dy], s.smart.M)}; if (dx||dy) smartRender(L); }
  if (s.mask){ L.mask=newMask(L); const mc=s.mask.canvas; // newMask is white; a mask from a bigger or smaller frame keeps its own background around
    if ((dx||dy) && maskDefault(mc)) L.mask.ctx.clearRect(dx,dy,mc.width,mc.height); else L.mask.ctx.clearRect(0,0,doc.w,doc.h);
    L.mask.ctx.drawImage(mc,dx,dy); L.mask.enabled=s.mask.enabled; if (s.mask.linked===false) L.mask.linked=false; }
  return L;
}
function dupGroup(){
  const X=AL(), s=blockStart(X), e=doc.layers.indexOf(X), map=new Map(), blk=[];
  for (let i=s;i<=e;i++){ const o=doc.layers[i], c=cloneItem(o, i<e ? o.name : undefined); map.set(o,c); blk.push(c); }
  blk.forEach((c,k)=>{ const o=doc.layers[s+k]; c.parent = o===X ? X.parent : map.get(o.parent); });
  structEdit(()=>{ doc.layers.splice(e+1,0,...blk); doc.active=e+1+blk.length-1; }, 'Группа скопирована');
}
function makeGroup(){
  if (pickedMany()) return groupPicked();
  const X=AL(), e=doc.layers.indexOf(X), G=newGroup();
  structEdit(()=>{ G.parent=X.parent; doc.layers.splice(e+1,0,G); X.parent=G; doc.active=e+1; }, 'Новая группа. Перетаскивай в неё слои — удержи слой и тяни на папку');
}
function ungroup(){
  const G=AL(); if(!isGroup(G)) return;
  structEdit(()=>{ for (const x of doc.layers) if (x.parent===G) x.parent=G.parent; const i=doc.layers.indexOf(G); doc.layers.splice(i,1); doc.active=clamp(i-1,0,doc.layers.length-1); }, 'Группа расформирована');
}
function mergeGroup(){
  const G=AL(), s=blockStart(G), e=doc.layers.indexOf(G), L=newLayer(G.name);
  composeTree(L.ctx, leafFull, {P:G});
  L.opacity=G.opacity; L.blend=G.blend==='pass'?'source-over':G.blend; L.visible=G.visible;
  if (G.mask){ L.mask=newMask(L); L.mask.ctx.clearRect(0,0,doc.w,doc.h); L.mask.ctx.drawImage(G.mask.canvas,0,0); L.mask.enabled=G.mask.enabled; if (G.mask.linked===false) L.mask.linked=false; }
  structEdit(()=>{ L.parent=G.parent; doc.layers.splice(s,e-s+1,L); doc.active=s; }, 'Группа слита в один слой');
}
function dupLayer(){
  if (isGroup(AL())){ dupGroup(); return; }
  insertLayer(cloneItem(AL()), doc.active+1, 'Слой скопирован');
}
function toggleMask(hide){
  const L=AL();
  if (!L.mask){ const had=!!sel, m=newMask(L, had, !!hide); L.mask=m; doc.editMask=true; pushHist({undo(){L.mask=null;doc.editMask=false;},redo(){L.mask=m;}}); if(sel) deselect();
    toast(hide ? (had ? 'Чёрная маска: выделенное скрыто, остальное видно' : 'Чёрная маска: слой скрыт, белая кисть проявляет') : 'Маска добавлена: чёрный скрывает, белый и ластик возвращают',3200); }
  layersChanged(); requestRender();
}
function invertMask(){
  const L=AL(); if(!L.mask){ toast('У слоя нет маски'); return; }
  const before=grabH(L.mask.canvas,{x:0,y:0,w:doc.w,h:doc.h}), m=L.mask.ctx;
  m.globalCompositeOperation='xor'; m.fillStyle='#fff'; m.fillRect(0,0,doc.w,doc.h); m.globalCompositeOperation='source-over'; // alpha a -> 1-a
  pushHist(pxEntry(L.mask.canvas,0,0,doc.w,doc.h,before)); L.dirty=true; thumbSoon(L); layersChanged(); requestRender(); toast('Маска инвертирована',1000);
}
/* №242 «Применить маску» on a group without baking: the group's mask moves onto every layer directly inside it (multiplied with
   their own masks), the group is left without a mask — the picture stays, a new (e.g. black, Alt+«+ Маска») mask can be painted on top */
function groupMaskDown(){
  const G=AL(); if (!G || !isGroup(G) || !G.mask) return; const gm=G.mask, kids=doc.layers.filter(x=>x.parent===G);
  if (!kids.length){ toast('В группе нет слоёв'); return; }
  const off=gm.enabled===false, was=kids.map(L=>L.mask), now=kids.map(L=>{ if (off) return L.mask; const c=mk(doc.w,doc.h), x=ctx2(c); // a switched-off group mask hides nothing — then just free the slot
    if (L.mask && L.mask.enabled!==false){ x.drawImage(L.mask.canvas,0,0); x.globalCompositeOperation='destination-in'; x.drawImage(gm.canvas,0,0); x.globalCompositeOperation='source-over'; }
    else x.drawImage(gm.canvas,0,0);
    return {canvas:c, ctx:x, enabled:true}; });
  const set=(ms,g)=>{ kids.forEach((L,i)=>{ L.mask=ms[i]; L.dirty=true; thumbSoon(L); }); G.mask=g; G.dirty=true; doc.editMask=false; thumbSoon(G); layersChanged(); requestRender(); };
  set(now,null); pushHist({undo(){ set(was,gm); }, redo(){ set(now,null); }, bytes: kids.length*doc.w*doc.h*4});
  markDirty(); toast('Маска группы перенесена на слои внутри · у группы можно сделать новую (Alt+«+ Маска» — чёрная)',3200); }
function removeMask(apply){
  const L=AL(); if(!L.mask) return; const m=L.mask; if (isGroup(L)) apply=false;
  if (apply){ const before=grabH(L.canvas,{x:0,y:0,w:doc.w,h:doc.h}); L.ctx.globalCompositeOperation='destination-in'; L.ctx.drawImage(m.canvas,0,0); L.ctx.globalCompositeOperation='source-over';
    const px=pxEntry(L.canvas,0,0,doc.w,doc.h,before); L.mask=null; doc.editMask=false;
    pushHist(compound(px,{undo(){L.mask=m;},redo(){L.mask=null;doc.editMask=false;}})); }
  else { L.mask=null; doc.editMask=false; pushHist({undo(){L.mask=m;},redo(){L.mask=null;doc.editMask=false;}}); }
  L.dirty=true; thumbSoon(L); layersChanged(); requestRender(); toast(apply ? 'Маска применена: скрытое стёрто со слоя · Ctrl+Z вернёт' : 'Маска удалена',1500);
}
function mergeDown(){
  if (pickedMany()) return mergePicked();
  if (isGroup(AL())){ mergeGroup(); return; }
  const i=doc.active; if(i<1){ toast('Ниже нет слоя'); return; }
  const up=doc.layers[i], lo=doc.layers[i-1];
  if (up.kind==='adj') return adjMergeDown(i);
  if (isGroup(lo)){ toast('Ниже группа — слить с ней нельзя'); return; }
  if (lo.kind==='adj'){ toast('Ниже корректирующий слой — слить с ним нельзя'); return; }
  if (lo.parent!==up.parent){ toast('Это нижний слой в группе — ниже слить не с чем'); return; }
  const before=grabH(lo.canvas,{x:0,y:0,w:doc.w,h:doc.h});
  const lm=lo.mask; // №166: the lower layer's mask is applied on the way (as Photoshop does) — no «apply it first»; a switched-off mask just goes
  if (lm){ if (lm.enabled){ lo.ctx.save(); lo.ctx.globalCompositeOperation='destination-in'; lo.ctx.drawImage(lm.canvas,0,0); lo.ctx.restore(); } lo.mask=null; }
  let src=up.canvas;
  if (up.mask&&up.mask.enabled){ src=mk(doc.w,doc.h); const s=ctx2(src); s.drawImage(up.canvas,0,0); s.globalCompositeOperation='destination-in'; s.drawImage(up.mask.canvas,0,0); }
  if (up.clip){ const b=clipBase(up); if (b){ const c=mk(doc.w,doc.h), cx=ctx2(c); cx.drawImage(src,0,0); cx.globalCompositeOperation='destination-in'; for (const [cv] of clipMasks(b)) cx.drawImage(cv,0,0); src=c; } }
  if (up.visible){ lo.ctx.save(); lo.ctx.globalAlpha=up.opacity; blendDraw(lo.ctx, up.blend, src,0,0); lo.ctx.restore(); }
  const px=pxEntry(lo.canvas,0,0,doc.w,doc.h,before);
  doc.layers.splice(i,1); doc.active=i-1; doc.editMask=false;
  pushHist(compound(px,{undo(){doc.layers.splice(i,0,up);doc.active=i;if(lm)lo.mask=lm;},redo(){doc.layers.splice(i,1);doc.active=i-1;if(lm)lo.mask=null;}}));
  lo.dirty=true; thumbSoon(lo); layersChanged(); requestRender();
}
/* №207: Ctrl+E on an adjustment layer — the correction is baked into the nearest ordinary layer under it,
   even when it is the bottom layer of a group (e.g. «✦ …» of «Правка словами») or other corrections lie between */
function adjMergeDown(i){
  const up=doc.layers[i]; let k=i-1, skipped=0;
  for (; k>=0; k--){ const y=doc.layers[k];
    if (isAdj(y)){ skipped++; continue; }
    if (isGroup(y)){ toast('Ниже коррекции — группа «'+y.name+'»: выдели слой, в который слить, Ctrl+клик, и Ctrl+E',3200); return; }
    break; }
  if (k<0){ toast('Ниже нет обычного слоя — коррекцию некуда впечатать',2400); return; }
  const lo=doc.layers[k], before=grabH(lo.canvas,{x:0,y:0,w:doc.w,h:doc.h});
  if (up.visible) adjComposite(lo.ctx, up, {}); // the correction is baked into that layer
  const px=pxEntry(lo.canvas,0,0,doc.w,doc.h,before);
  doc.layers.splice(i,1); doc.active=doc.layers.indexOf(lo); doc.editMask=false; doc.pick=null;
  pushHist(compound(px,{undo(){doc.layers.splice(i,0,up);doc.active=i;},redo(){doc.layers.splice(i,1);doc.active=doc.layers.indexOf(lo);}}));
  lo.dirty=true; thumbSoon(lo); layersChanged(); requestRender();
  toast('«'+up.name+'» впечатана в «'+lo.name+'»'+(skipped?' · коррекции между ними остались как были':''),skipped?2600:1600);
}
function clearLayer(){
  if (isGroup(AL()) && !(doc.editMask && AL().mask)){ ungroup(); return; }
  const L=AL(), tgt=doc.editMask&&L.mask?L.mask.canvas:L.canvas, before=grabH(tgt,{x:0,y:0,w:doc.w,h:doc.h});
  const x=ctx2(tgt); if(tgt!==L.canvas){ x.fillStyle='#fff'; x.fillRect(0,0,doc.w,doc.h); } else x.clearRect(0,0,doc.w,doc.h);
  pushHist(pxEntry(tgt,0,0,doc.w,doc.h,before)); L.dirty=true; thumbSoon(L); requestRender();
}
function setPropMany(list,key,val){ // one undo step for several layers
  const ch=list.filter(L=>L[key]!==val).map(L=>[L,L[key]]); if (!ch.length) return; if (ch.length===1){ setProp(ch[0][0],key,val); return; }
  for (const [L] of ch){ L[key]=val; L.dirty=true; } pushHist({undo(){ for (const [L,o] of ch){ L[key]=o; L.dirty=true; } }, redo(){ for (const [L] of ch){ L[key]=val; L.dirty=true; } }}); requestRender(); }
function setProp(L,key,val){
  const old=L[key]; if(old===val) return; L[key]=val;
  pushHist({undo(){L[key]=old;},redo(){L[key]=val;}}); L.dirty=true; requestRender();
}

/* ============ layers panel ============ */
const thumbs=new Map();
/* layer-list icon of an adjustment layer: a small picture of its own settings */
function adjIcon(x,w,h,L){
  x.fillStyle='#24262b'; x.fillRect(0,0,w,h);
  const S=Math.min(w,h)*0.9, ox=(w-S)/2, oy=(h-S)/2, t=adjType(L), lw=Math.max(1.5,S/26);
  x.save(); x.translate(ox,oy); x.lineCap='round'; x.lineJoin='round';
  if (t==='curves'){
    x.strokeStyle='rgba(255,255,255,.14)'; x.lineWidth=1; x.strokeRect(0.5,0.5,S-1,S-1);
    x.beginPath(); x.moveTo(0,S); x.lineTo(S,0); x.setLineDash([2,3]); x.stroke(); x.setLineDash([]);
    const dflt=a=>a.length===2&&a[0].input===0&&a[0].output===0&&a[1].input===255&&a[1].output===255;
    for (const [k,col] of [['red','#ff6b6b'],['green','#5fd38a'],['blue','#5aa2ff'],['rgb','#e9a54b']]){
      let P=L.adj[k]; if (k==='rgb' && dflt(P) && ['red','green','blue'].every(c=>dflt(L.adj[c]))) P=[{input:0,output:0},{input:70,output:45},{input:185,output:215},{input:255,output:255}];
      else if (k!=='rgb' && dflt(P)) continue;
      const T=curveTable(P); x.strokeStyle=col; x.lineWidth=k==='rgb'?lw*1.2:lw*0.8; x.beginPath();
      for (let i=0;i<256;i+=3){ const px=i/255*S, py=S-T[i]*S; i?x.lineTo(px,py):x.moveTo(px,py); } x.stroke(); }
  } else if (t==='levels'){
    const lv=L.adj.rgb, base=S*0.66;
    x.fillStyle='rgba(230,231,234,.55)'; const n=11; for (let i=0;i<n;i++){ const hh=base*(0.25+0.75*Math.abs(Math.sin(i*1.7+1))*Math.exp(-Math.pow((i-5)/4,2))); x.fillRect(i*S/n+1, base-hh, S/n-2, hh); }
    const tri=(v,col)=>{ const px=v/255*S; x.beginPath(); x.moveTo(px,base+S*0.06); x.lineTo(px-S*0.11,base+S*0.3); x.lineTo(px+S*0.11,base+S*0.3); x.closePath(); x.fillStyle=col; x.fill(); x.strokeStyle='#8a8d94'; x.lineWidth=1; x.stroke(); };
    const mid=lv.shadowInput+(lv.highlightInput-lv.shadowInput)*Math.pow(0.5,lv.midtoneInput);
    tri(Math.max(lv.shadowInput,22),'#111'); tri(mid,'#8a8d94'); tri(Math.min(lv.highlightInput,233),'#f2f2f2');
  } else if (t==='hue'){
    const c=S/2, R=S*0.46, r=S*0.26, hue=(L.adj.master.hue||0)*Math.PI/180;
    for (let a=0;a<360;a+=6){ const a0=a*Math.PI/180-Math.PI/2+hue, a1=(a+7)*Math.PI/180-Math.PI/2+hue; x.beginPath(); x.arc(c,c,R,a0,a1); x.arc(c,c,r,a1,a0,true); x.closePath(); x.fillStyle=`hsl(${a},85%,58%)`; x.fill(); }
    const sat=(L.adj.master.saturation||0)/100, li=(L.adj.master.lightness||0)/100;
    x.beginPath(); x.arc(c,c,r-1.5,0,7); x.fillStyle=`hsl(0,0%,${Math.round(50+li*40)}%)`; x.fill();
    x.fillStyle = sat>=0 ? '#e9a54b' : '#8a8d94'; x.beginPath(); x.arc(c,c,r*0.45,0,7); x.fill();
  } else if (t==='gmap'){
    const T=gmapTable(L.adj); for (let i=0;i<S;i++){ const k=Math.round(i/Math.max(1,S-1)*255)*3; x.fillStyle='rgb('+(T[k]*255|0)+','+(T[k+1]*255|0)+','+(T[k+2]*255|0)+')'; x.fillRect(i,S*0.18,1.2,S*0.64); }
    x.strokeStyle='rgba(255,255,255,.25)'; x.lineWidth=1; x.strokeRect(0.5,S*0.18+0.5,S-1,S*0.64-1);
  } else if (t==='selc'){
    const used=SELC_FAM.filter(([k])=>{ const v=L.adj[k]; return v&&(v.c||v.m||v.y||v.k); }), R=S*0.13;
    SELC_FAM.forEach(([k,,c],i)=>{ const a=i/9*Math.PI*2-Math.PI/2, on=!used.length||used.some(u=>u[0]===k); x.globalAlpha=on?1:0.28; x.beginPath(); x.arc(S/2+Math.cos(a)*S*0.33, S/2+Math.sin(a)*S*0.33, R, 0, 7); x.fillStyle=c; x.fill(); }); x.globalAlpha=1;
  } else {
    const M=L.adj.midtones, rows=[['#3fd0d6','#ff5a5a',M.cyanRed],['#e05ad6','#5fd38a',M.magentaGreen],['#f0d040','#4a7dff',M.yellowBlue]];
    rows.forEach(([a,b,v],i)=>{ const y=S*(0.2+i*0.3), g=x.createLinearGradient(0,0,S,0); g.addColorStop(0,a); g.addColorStop(1,b);
      x.strokeStyle=g; x.lineWidth=S*0.12; x.beginPath(); x.moveTo(S*0.08,y); x.lineTo(S*0.92,y); x.stroke();
      const kx=S*(0.5+0.42*clamp((v||0)/100,-1,1)); x.beginPath(); x.arc(kx,y,S*0.085,0,7); x.fillStyle='#e6e7ea'; x.fill(); x.strokeStyle='#17181b'; x.lineWidth=1.5; x.stroke(); });
  }
  x.restore();
}
function thumbFor(L, mask){
  const key=L.id+(mask?'m':'c'); let c=thumbs.get(key);
  const k=46/Math.max(doc.w,doc.h), w=Math.max(1,Math.round(doc.w*k*2)), h=Math.max(1,Math.round(doc.h*k*2));
  if(!c||c.width!==w||c.height!==h){ c=mk(w,h); c.className='th'; thumbs.set(key,c); }
  const x=ctx2(c); x.clearRect(0,0,w,h); x.imageSmoothingQuality='high';
  if (mask){ x.fillStyle='#000'; x.fillRect(0,0,w,h); x.drawImage(L.mask.canvas,0,0,w,h); }
  else if (L.kind==='adj') adjIcon(x,w,h,L);
  else { x.drawImage(L.canvas,0,0,w,h); if (L.smart) smartBadge(x,w,h); }
  return c;
}
const thumbQ=new Set(); let thumbT;
function thumbSoon(L){ thumbQ.add(L); clearTimeout(thumbT); thumbT=setTimeout(()=>{ if($('#layers').hidden){ return; } for(const l of thumbQ){ if(!isGroup(l)) thumbFor(l,false); if(l.mask) thumbFor(l,true);} thumbQ.clear(); },350); markDirty(); }
const FOLDER='<svg viewBox="0 0 24 24"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>';
const CHEV='<svg class="chev" viewBox="0 0 12 12"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
const CLIP_ARR='<svg viewBox="0 0 16 16"><path d="M13 3H8.5A2.5 2.5 0 0 0 6 5.5V13"/><path d="M3 10l3 3 3-3"/></svg>'; // №173
const EYE='<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
function layersChanged(){ structVer++; try{ maskColorSync(); }catch(e){} try{ if (AE.loaded) aeRefresh(); }catch(e){}
  if (!doc) return;
  try{ if (!TABS.cur || TABS.cur.doc!==doc) tabsAdopt(); else if (TABS.cur.name!==doc.name){ TABS.cur.name=doc.name; tabsRender(); tabsPersist(); } }catch(_){}
  if (!$('#layers').hidden){
    const list=$('#lyList'); list.textContent='';
    for (let i=doc.layers.length-1;i>=0;i--){
      const L=doc.layers[i]; let hidden=false; for(let p=L.parent;p;p=p.parent) if(p.collapsed) hidden=true; if (hidden) continue;
      const row=document.createElement('div'); row.className='ly'+(i===doc.active?' act':'')+(i!==doc.active && doc.pick && doc.pick.size>1 && doc.pick.has(L)?' pick':'')+((L.parent&&!shown(L.parent)) || (L.visible && L.clip && !seen(L))?' hid':'')+(L.clip?' clipped':'');
      row.style.marginLeft=(depthOf(L)*16)+'px';
      row.dataset.clip = L.clip ? 'off' : clipBase(L) ? 'on' : ''; // №173: what Alt+click does here (cursor)
      const clArr = L.clip ? (()=>{ const a=document.createElement('i'); a.className='clarr'; a.innerHTML=CLIP_ARR; a.title='Обтравлен по слою ниже — Alt+клик снимает'; return a; })() : null;
      const eye=document.createElement('button'); eye.className='eye'+(L.visible?'':' off'); eye.innerHTML=EYE; eye.setAttribute('aria-label','Видимость');
      eye.onclick=e=>{ e.stopPropagation(); if (e.altKey){ soloLayer(L); return; }
        if (doc.pick && doc.pick.size>1 && doc.pick.has(L)) setPropMany(picked(),'visible',!L.visible); else setProp(L,'visible',!L.visible); layersChanged(); }; // an eye of a picked layer — all picked ones
      if (isGroup(L)){
        row.classList.add('grp'); if (L.collapsed) row.classList.add('col'); row.dataset.col=L.collapsed?'1':'0';
        const fold=document.createElement('button'); fold.className='fold'; fold.setAttribute('aria-label','Свернуть или развернуть группу'); fold.innerHTML=CHEV+FOLDER;
        fold.onclick=e=>{ e.stopPropagation(); L.collapsed=!L.collapsed; markDirty(); layersChanged(); };
        const n=doc.layers.filter(x=>isDesc(x,L)&&!isGroup(x)).length;
        const nm=document.createElement('div'); nm.style.minWidth='0'; let mcg=null;
        if (L.mask){ mcg=thumbFor(L,true); mcg.classList.toggle('sel', i===doc.active && doc.editMask); mcg.style.opacity=L.mask.enabled?1:.4;
          mcg.onclick=e=>{ e.stopPropagation(); doc.active=doc.layers.indexOf(L); doc.editMask=true; layersChanged(); toast('Рисуешь по маске группы: чёрный скрывает, белый и ластик возвращают',2600); };
          mcg.addEventListener('contextmenu', e=>{ e.preventDefault(); e.stopPropagation(); if (e.pointerType==='touch' || panelBusy()) return; pickClear(); doc.active=doc.layers.indexOf(L); doc.editMask=true; layersChanged(); openMaskMenu(e.clientX, e.clientY); });
          mcg=maskWrap(L, mcg); }
        else nm.style.gridColumn='span 2';
        nm.innerHTML='<div class="nm"></div><div class="meta"></div>';
        nm.firstChild.textContent=L.name; nm.lastChild.textContent=n+' сл. · '+Math.round(L.opacity*100)+'% · '+(L.blend==='pass'?'Сквозной':(BLENDS.find(b=>b[0]===L.blend)||BLENDS[0])[1]);
        row.append(eye); if (clArr) row.append(clArr); row.append(fold); if (mcg) row.append(mcg); row.append(nm);
        row.onclick=e=>{ if (dragJustEnded) return; if (pickClick(L,e)) return; doc.active=doc.layers.indexOf(L); doc.editMask=false; layersChanged(); };
        row.dataset.idx=i; attachLayerDrag(row, L); list.append(row); continue;
      }
      const tc=thumbFor(L,false); tc.classList.toggle('sel', i===doc.active && !doc.editMask && !!L.mask);
      tc.onclick=e=>{ e.stopPropagation(); if (e.shiftKey && !(e.ctrlKey||e.metaKey||e.altKey)){ pickClick(L,e); return; } if (!(e.ctrlKey||e.metaKey)) pickClear(); if ((e.ctrlKey||e.metaKey) && L.kind!=='adj'){ selFromLayer(L,false, e.shiftKey?'add':e.altKey?'sub':'new'); return; } doc.active=doc.layers.indexOf(L); doc.editMask=false; layersChanged(); if (L.kind==='adj') adjOpen(L); };
      row.append(eye); if (clArr) row.append(clArr); row.append(tc);
      if (L.mask){ const mc=thumbFor(L,true); mc.classList.toggle('sel', i===doc.active && doc.editMask); mc.style.opacity=L.mask.enabled?1:.4;
        mc.onclick=e=>{ e.stopPropagation(); if (e.ctrlKey||e.metaKey){ selFromLayer(L,true, e.shiftKey?'add':e.altKey?'sub':'new'); return; } if (e.shiftKey){ setProp(L.mask,'enabled',!L.mask.enabled); layersChanged(); requestRender(); return; } doc.active=doc.layers.indexOf(L); doc.editMask=true; layersChanged(); toast('Рисуешь по маске: чёрный скрывает, белый и ластик возвращают',2600); };
        mc.addEventListener('contextmenu', e=>{ e.preventDefault(); e.stopPropagation(); if (e.pointerType==='touch' || panelBusy()) return; pickClear(); doc.active=doc.layers.indexOf(L); doc.editMask=true; layersChanged(); openMaskMenu(e.clientX, e.clientY); }); // №151 like Photoshop: right click on the mask
        row.append(maskWrap(L, mc)); }
      const nm=document.createElement('div'); nm.style.minWidth='0'; if (!L.mask) nm.style.gridColumn='span 2';
      nm.innerHTML='<div class="nm"></div><div class="meta"></div>';
      nm.firstChild.textContent=L.name; nm.lastChild.textContent= L.kind==='adj' ? ADJ_NAMES[adjType(L)]+' · '+Math.round(L.opacity*100)+'%'+(L.clip?' · на слой ниже':'') : (L.smart?'Смарт · ':'')+Math.round(L.opacity*100)+'% · '+(BLENDS.find(b=>b[0]===L.blend)||BLENDS[0])[1];
      row.append(nm); row.onclick=e=>{ if (dragJustEnded) return; if (pickClick(L,e)) return; const same=doc.active===doc.layers.indexOf(L); doc.active=doc.layers.indexOf(L); doc.editMask=false; layersChanged();
        if (L.kind==='adj' && (same || adjEdit)) adjOpen(L); else if (adjEdit && adjEdit.L!==L) adjClose(); };
      row.dataset.idx=i; attachLayerDrag(row, L);
      list.append(row);
    }
    const L=AL(), g=isGroup(L); $('#lyName').value=L.name;  drawLyOpac(); $('#lyOpacV').textContent=Math.round(L.opacity*100);
    if ($('#lyBlend').dataset.g!==String(g)){ $('#lyBlend').dataset.g=String(g); $('#lyBlend').innerHTML=blendOptions(g); }
    $('#lyBlend').value=L.blend; blendBtnSync();
    $('#lyMask').textContent = L.mask ? 'Маска…' : (g ? '+ Маска группы' : '+ Маска');
    $('#lyMerge').textContent = g ? 'Слить' : 'Слить вниз';
    $('#lyCount').textContent = doc.layers.filter(x=>!isGroup(x)).length;
    $('#lyGroup').textContent = g ? '+ Группа' : 'В группу';
  }
  if (S.tool==='liquify'||S.tool==='brush'||S.tool==='eraser'||S.tool==='clone'||S.tool==='heal'||S.tool==='spot'||S.tool==='remove'||FX_TOOLS.includes(S.tool)) renderOpts();
  updateStatus();
}
$('#lyBlend').innerHTML = blendOptions(false);
// №173: Alt over the layer list — the cursor turns into the clipping arrow (and the line under the layer it would clip to), as in Photoshop
/* №174: as in Photoshop — Alt over the BORDER between two layers: the cursor becomes the clipping arrow and a line marks the border;
   a click there clips the upper layer to the lower one (or releases it). Elsewhere on the rows — the usual cursor. */
let lyAltOn=false, lyBnd=null, lyLastPt=null;
function lyBorderAt(x, y){ const l=$('#lyList'); if (!l || !doc) return null; const rows=[...l.querySelectorAll('.ly')], lr=l.getBoundingClientRect();
  if (x<lr.left || x>lr.right) return null;
  for (let k=0;k<rows.length-1;k++){ const a=rows[k].getBoundingClientRect(), b=rows[k+1].getBoundingClientRect(), mid=(a.bottom+b.top)/2;
    if (Math.abs(y-mid) > Math.max(7, (b.top-a.bottom)/2+4)) continue;
    const U=doc.layers[+rows[k].dataset.idx], D=doc.layers[+rows[k+1].dataset.idx]; if (!U || !D) return null;
    const base=clipBase(U); if (!base) return null;
    const stack = D===base || (D.clip && clipBase(D)===base); if (!stack) return null; // the row below is not what it would stick to (a group's first child, etc.)
    return {row:rows[k], L:U, off:!!U.clip}; }
  return null; }
function lyBndPaint(){ const l=$('#lyList'); if (!l) return; const b = lyAltOn && lyLastPt ? lyBorderAt(lyLastPt[0], lyLastPt[1]) : null;
  if (lyBnd && lyBnd.row!==(b&&b.row)) lyBnd.row.classList.remove('bnd'); lyBnd=b;
  if (b) b.row.classList.add('bnd'); l.classList.toggle('bon', !!b && !b.off); l.classList.toggle('boff', !!b && b.off); }
function lyAlt(on){ lyAltOn=!!on; lyBndPaint(); }
{ const l=$('#lyList');
  l.addEventListener('pointermove', e=>{ if (e.pointerType==='touch') return; lyLastPt=[e.clientX, e.clientY]; lyAltOn=e.altKey; lyBndPaint(); }, {passive:true});
  l.addEventListener('pointerleave', ()=>{ lyLastPt=null; lyBndPaint(); });
  let swallow=false;
  l.addEventListener('pointerdown', e=>{ if (!e.altKey || e.button!==0) return; const b=lyBorderAt(e.clientX, e.clientY); if (!b) return;
    e.preventDefault(); e.stopPropagation(); swallow=true; setTimeout(()=>swallow=false, 400); if (panelBusy()) return; // the row is rebuilt — its click may never come
    toggleClip(b.L); lyLastPt=[e.clientX, e.clientY]; requestAnimationFrame(lyBndPaint); }, true);
  l.addEventListener('click', e=>{ if (swallow){ swallow=false; e.preventDefault(); e.stopPropagation(); } }, true); }
// the name field stays read-only until tapped, so Pencil strokes on nearby controls never turn into handwriting
$('#lyName').addEventListener('click',e=>{ const i=e.target; if(i.readOnly){ i.readOnly=false; i.focus(); i.select(); } });
$('#lyName').addEventListener('blur',e=>{ e.target.readOnly=true; });
// Scribble: when the Pencil hovers over (or touches) the name field it unlocks, so handwriting and strike-through work right on it
{ const unlock=e=>{ const i=$('#lyName'); if (e.pointerType==='pen' && i.readOnly){ i.readOnly=false; } };
  for (const ev of ['pointerover','pointermove','pointerdown']) $('#lyName').addEventListener(ev, unlock, {passive:true});
  $('#lyName').addEventListener('pointerleave', e=>{ const i=e.target; if (e.pointerType==='pen' && document.activeElement!==i) i.readOnly=true; }); }
$('#lyName').addEventListener('keydown',e=>{ if(e.key==='Enter') e.target.blur(); });
$('#lyName').addEventListener('change',e=>{ setProp(AL(),'name',e.target.value||'Слой'); layersChanged(); });
let opacStart=null;
const drawLyOpac = hslider($('#lyOpac'), {min:0, max:1, get:()=>doc?AL().opacity:1,
  start:()=>{ opacStart=new Map(picked().map(L=>[L,L.opacity])); }, // several picked layers — all get the same opacity, like Photoshop
  set:x=>{ const v=Math.round(x*100)/100; for (const L of (opacStart?[...opacStart.keys()]:picked())){ L.opacity=v; L.dirty=true; } $('#lyOpacV').textContent=Math.round(x*100); bumpContent(); requestRender(); },
  end:()=>{ const old=opacStart||new Map(), v=AL().opacity; opacStart=null; const ch=[...old].filter(([L,o])=>o!==L.opacity);
    if (ch.length) pushHist({undo(){ for (const [L,o] of ch){ L.opacity=o; L.dirty=true; } }, redo(){ for (const [L] of ch){ L.opacity=v; L.dirty=true; } }}); layersChanged(); }});
$('#lyBlend').addEventListener('change',e=>{ const v=e.target.value, ls=picked().filter(L=>v!=='pass' || isGroup(L)); setPropMany(ls.length?ls:[AL()],'blend',v); layersChanged(); });
// step through the blend modes like Shift+/Shift− in Photoshop — watch the picture while tapping
let blendStepH=null;
function blendStep(d){ const L=AL(); if(!L) return; const keys=(isGroup(L)?['pass']:[]).concat(BLENDS.map(b=>b[0]));
  const i=keys.indexOf(L.blend), k=keys[(i+d+keys.length)%keys.length];
  const h=blendStepH; if (h && h.L===L && undoStack[undoStack.length-1]===h.e){ L.blend=k; h.val=k; L.dirty=true; markDirty(); requestRender(); } // a run of taps is one undo step
  else { const old=L.blend, e={undo(){ L.blend=old; }, redo(){ L.blend=blendStepH&&blendStepH.e===e?blendStepH.val:k; }}; L.blend=k; pushHist(e); L.dirty=true; requestRender(); blendStepH={L,e,val:k}; }
  layersChanged();
  toast(k==='pass'?'Сквозной':(BLENDS.find(b=>b[0]===k)||BLENDS[0])[1], 900); }
$('#lyBlendPrev').onclick=()=>blendStep(-1); $('#lyBlendNext').onclick=()=>blendStep(1);
/* №175: blend modes in their own menu under the opacity — like Photoshop: hovering (mouse, Pencil) or sliding a finger over a mode
   shows it on the picture at once; click / lift the finger — applied (one undo step); Esc, a click outside or leaving the list — back as it was. */
const blendName = k => k==='pass' ? 'Сквозной' : (BLENDS.find(b=>b[0]===k)||BLENDS[0])[1];
function blendBtnSync(){ const b=$('#lyBlendBtn'); if (!b || !doc || !AL()) return; if (bp) return; b.firstChild.textContent=blendName(AL().blend); }
let bp=null; // open menu: {ls: layers, orig: Map(layer→blend), cur: previewed key}
function blendTargets(k){ return bp.ls.filter(L=>k!=='pass' || isGroup(L)); }
function blendPreview(k){ if (!bp || bp.cur===k) return; bp.cur=k;
  for (const [L,o] of bp.orig){ const v = (k==null || (k==='pass' && !isGroup(L))) ? o : k; if (L.blend!==v){ L.blend=v; L.dirty=true; } }
  $('#blendPop').querySelectorAll('button').forEach(b=>b.classList.toggle('hov', b.dataset.k===k));
  $('#lyBlendBtn').firstChild.textContent=blendName(k==null ? AL().blend : k); requestRender(); }
function blendPopClose(apply){ if (!bp) return; const k=bp.cur, st=bp; blendPreview(null); bp=null;
  $('#blendPop').hidden=true; $('#lyBlendBtn').classList.remove('open');
  if (apply && k!=null && !panelBusy()){ const ls=[...st.orig.keys()].filter(L=>k!=='pass' || isGroup(L)); setPropMany(ls.length?ls:[AL()],'blend',k); layersChanged(); }
  else { requestRender(); blendBtnSync(); } }
function blendPopOpen(){ if (!doc || !AL()) return; if (bp){ blendPopClose(); return; } if (panelBusy()) return;
  closePops('blendPop'); const ls=picked(), L=AL(), g=ls.some(isGroup), m=$('#blendPop'); m.textContent='';
  bp={ls, orig:new Map(ls.map(x=>[x,x.blend])), cur:undefined};
  const lst=document.createElement('div'); lst.className='lst'; m.append(lst);
  const B=k=>{ const b=document.createElement('button'); b.dataset.k=k; b.setAttribute('role','option'); b.textContent=blendName(k); b.title=blendName(k); if (k===L.blend) b.classList.add('cur'); lst.append(b); };
  BLEND_GROUPS.forEach((name,i)=>{ const h=document.createElement('div'); h.className='aih'; h.textContent=name; lst.append(h);
    if (i===0 && g) B('pass'); BLENDS.filter(b=>b[3]===i).forEach(b=>B(b[0])); });
  const f=document.createElement('div'); f.className='foot'; f.textContent = (IS_DESK?'Наведи — видно сразу, клик — применить':'Веди пальцем — видно сразу, отпусти — применить. У края список едет')+(ls.length>1?' · слоёв: '+ls.length:''); m.append(f);
  m.hidden=false; $('#lyBlendBtn').classList.add('open'); bp.cur=null;
  const a=$('#lyBlendBtn').getBoundingClientRect(), nx=$('#lyBlendNext').getBoundingClientRect(), W=m.getBoundingClientRect().width;
  const below=innerHeight-a.bottom-14, above=a.top-14, down=below>=260 || below>=above;
  lst.style.maxHeight=Math.max(150, Math.min(420, (down?below:above)-f.getBoundingClientRect().height-12))+'px'; // about 12 modes, the rest scrolls
  const r=m.getBoundingClientRect(); let x=Math.min(nx.right, innerWidth-8)-W; if (x<8) x=8;
  m.style.left=x+'px'; m.style.top=(down ? a.bottom+6 : Math.max(8, a.top-r.height-6))+'px';
  const cur=m.querySelector('button.cur'); if (cur) lst.scrollTop=Math.max(0, cur.offsetTop-lst.clientHeight/2+cur.offsetHeight/2); }
$('#lyBlendBtn').onclick=e=>{ e.stopPropagation(); blendPopOpen(); };
{ const m=$('#blendPop'); let touchId=null, tp=null, edgeRaf=0, mp=null;
  const at=(x,y)=>{ const el=document.elementFromPoint(x,y); return el && el.closest && el.closest('#blendPop button'); };
  const edgeRun=()=>{ edgeRaf=0; if (!bp || touchId===null || !tp) return; const l=m.querySelector('.lst'); if (!l) return; const r=l.getBoundingClientRect(), z=34;
    const d = tp[1]<r.top+z ? -(r.top+z-tp[1]) : tp[1]>r.bottom-z ? tp[1]-(r.bottom-z) : 0; // a finger near the edge — the list rolls, faster the closer
    if (d){ const t0=l.scrollTop; l.scrollTop+=Math.sign(d)*Math.min(14, 2+Math.abs(d)*.35); if (l.scrollTop!==t0){ const b=at(tp[0], Math.min(r.bottom-2, Math.max(r.top+2, tp[1]))); if (b) blendPreview(b.dataset.k); } }
    edgeRaf=requestAnimationFrame(edgeRun); };
  m.addEventListener('scroll', ()=>{ if (bp && mp){ const b=at(mp[0],mp[1]); if (b) blendPreview(b.dataset.k); } }, {capture:true, passive:true}); // the wheel rolled a new mode under the mouse
  m.addEventListener('pointermove', e=>{ if (!bp) return; if (e.pointerType==='touch'){ if (touchId!==e.pointerId) return; tp=[e.clientX,e.clientY]; } else mp=[e.clientX,e.clientY]; const b=at(e.clientX,e.clientY); if (b) blendPreview(b.dataset.k); }, {passive:true});
  m.addEventListener('pointerover', e=>{ if (!bp || e.pointerType==='touch') return; const b=e.target.closest('button'); if (b) blendPreview(b.dataset.k); });
  m.addEventListener('pointerleave', e=>{ if (bp && e.pointerType!=='touch'){ mp=null; blendPreview(null); } }); // left the list with the mouse — the picture goes back
  m.addEventListener('pointerdown', e=>{ if (!bp) return; e.preventDefault(); if (e.pointerType==='touch'){ touchId=e.pointerId; tp=[e.clientX,e.clientY]; try{ m.setPointerCapture(e.pointerId); }catch(_){} if (!edgeRaf) edgeRaf=requestAnimationFrame(edgeRun); }
    const b=at(e.clientX,e.clientY); if (b) blendPreview(b.dataset.k); });
  m.addEventListener('pointerup', e=>{ if (!bp) return; const b = e.pointerType==='touch' ? at(e.clientX,e.clientY) : e.target.closest && e.target.closest('#blendPop button'); touchId=null; tp=null;
    if (b){ blendPreview(b.dataset.k); blendPopClose(true); } else if (e.pointerType==='touch') blendPreview(null); });
  m.addEventListener('pointercancel', ()=>{ touchId=null; tp=null; if (bp) blendPreview(null); });
  m.addEventListener('click', e=>e.stopPropagation());
  document.addEventListener('keydown', e=>{ if (!bp) return;
    if (e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); blendPopClose(); return; }
    if (e.key==='ArrowDown' || e.key==='ArrowUp'){ e.preventDefault(); e.stopPropagation(); const ks=[...m.querySelectorAll('button')].map(b=>b.dataset.k); // the columns read top to bottom, left to right
      let i=ks.indexOf(bp.cur!=null?bp.cur:AL().blend); i=(i+(e.key==='ArrowDown'?1:-1)+ks.length)%ks.length; blendPreview(ks[i]); m.querySelector('button.hov')?.scrollIntoView({block:'nearest'}); return; }
    if (e.key==='Enter'){ e.preventDefault(); e.stopPropagation(); blendPopClose(bp.cur!=null); } }, true); }
$('#lyAdd').onclick=()=>insertLayer(newLayer('Слой '+(doc.layers.filter(x=>!isGroup(x)).length)), doc.active+1);
$('#lyGroup').onclick=makeGroup;
$('#lyDup').onclick=dupLayer; $('#lyDel').onclick=deleteLayer; $('#lyMore').onclick=e=>{ if (!$('#lyCtx').hidden){ $('#lyCtx').hidden=true; return; } const r=e.currentTarget.getBoundingClientRect(); layerMore(r.left, r.bottom+4); };
$('#lyMerge').onclick=mergeDown; 
/* №192 Alt+click (PC) or a long press (iPad) on «+ Маска» — the mask comes black, like Photoshop */
{ const b=$('#lyMask'); let t=0, fired=false; const stop=()=>{ clearTimeout(t); t=0; };
  b.addEventListener('pointerdown',()=>{ fired=false; stop(); if (!doc || AL().mask || IS_DESK) return; /* №233 PC: Alt+click; a slow pen tap must not make a black mask */ t=setTimeout(()=>{ t=0; if (!AL().mask){ fired=true; toggleMask(true); try{navigator.vibrate&&navigator.vibrate(15);}catch(e){} } },550); });
  for (const ev of ['pointerup','pointerleave','pointercancel']) b.addEventListener(ev,stop);
  b.addEventListener('contextmenu',e=>{ if (fired||t) e.preventDefault(); });
  b._lpFired=()=>{ const f=fired; fired=false; return f; };
  setTimeout(function tt(){ if (typeof IS_DESK==='undefined') return void setTimeout(tt,50); b.title = IS_DESK ? 'Alt+клик — чёрная маска (скрыть всё / скрыть выделенное)' : 'Долгое нажатие — чёрная маска'; },0); }
$('#lyMask').onclick=e=>{ if ($('#lyMask')._lpFired()) return; if(!AL().mask){ toggleMask(e.altKey); return; } if (!$('#lyCtx').hidden && $('#lyCtx .aih[data-mm]')){ $('#lyCtx').hidden=true; return; } openMaskMenu(0,0,e.currentTarget); };
function openMaskMenu(x, y, anchor){ // №152: a compact menu at the mask (was a full-screen window); «Применить к слою» first
  const L=AL(); if (!L || !L.mask) return; const g=isGroup(L), m=$('#lyCtx'); m.textContent='';
  const head=document.createElement('div'); head.className='aih'; head.dataset.mm='1'; head.textContent=(g?'Маска группы':'Маска')+' «'+L.name+'»'+(L.mask.enabled?'':' · выключена'); m.append(head);
  const B=(t,k,fn,cls)=>{ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=t; b.lastChild.textContent=k||''; if (cls) b.className=cls;
    b.onclick=()=>{ m.hidden=true; if (!panelBusy()) fn(); }; m.append(b); };
  if (!g && L.kind!=='adj') B('Применить к слою','',()=>removeMask(true));
  B('Размытие маски…','',maskBlurOpen);
  B('Инвертировать', IS_DESK?'Ctrl+I':'', ()=>invertMask());
  B(L.mask.enabled?'Выключить маску':'Включить маску', IS_DESK?'Shift+клик':'', ()=>{ setProp(L.mask,'enabled',!L.mask.enabled); layersChanged(); requestRender(); });
  B(maskLinked(L)?'Расцепить маску и слой':'Сцепить маску со слоем', 'цепочка', ()=>maskLinkToggle(L)); // №262
  B('Удалить маску','',()=>removeMask(false),'dg');
  closePops('lyCtx'); m.hidden=false; const r=m.getBoundingClientRect();
  if (anchor){ const a=anchor.getBoundingClientRect(); x=a.left+a.width/2-r.width/2; y=a.top-r.height-6; if (y<8) y=a.bottom+6; }
  m.style.left=Math.max(8,Math.min(x, innerWidth-r.width-8))+'px'; m.style.top=Math.max(8,Math.min(y, innerHeight-r.height-8))+'px';
}
const escapeHtml = s => s.replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function showLayers(on){ const p=$('#layers'); p.hidden=!on; setTimeout(()=>{ try{ tabsLayout(); }catch(_){} },30); stage.classList.toggle('lyopen', on); for(const b of ['#bLayers','#bLayers2']) $(b).classList.toggle('on',on); if(on&&doc){ doc.layers.forEach(L=>{ if(!isGroup(L)) thumbFor(L,false); if(L.mask)thumbFor(L,true);}); layersChanged(); } }
$('#bLayers').onclick=()=>showLayers($('#layers').hidden);
$('#bLayers2').onclick=()=>showLayers($('#layers').hidden);
$('#lyClose').onclick=()=>showLayers(false);

/* ============ tools & options UI ============ */
const tipOnce = k => { try{ if (localStorage.getItem('proyavka.tip.'+k)) return true; localStorage.setItem('proyavka.tip.'+k,'1'); }catch(e){} return false; }; // №112 a tool hint is shown once, not on every switch
function setTool(t, internal){
  if (penHand && !internal){ penHand=false; try{ islandSync(); }catch(_){} } // №126: picking a tool cancels the one-time «Рука»
  if (xf && t!=='transform' && !internal){ if (!settle(true)) return; } // №189: another tool applies the transform / puppet
  else if (pup && !internal){ if (!settle(true)) return; }
  const prev=S.tool; if (prev==='depth' && t!=='depth' && dep) depthClose(); if (prev==='liquify' && t!=='liquify') liqLeave(); S.tool=t; if (t==='depth' && !dep) setTimeout(depthOpen,0); if (t!=='tap') tapSess=null; if (t==='picker' && prev!=='picker' && !internal) pickerBack=(prev==='brush'||prev==='eraser'||prev==='clone'||prev==='heal')?prev:'brush'; retouchCache=null; if (t!=='wand'){ wandCache=null; wandPrev=null; } else if (prev!=='wand' && !internal) toast('Тап — выделить по цвету. Тап и тянуть вбок — допуск на лету',3200);
  if (t!==prev && !internal){ if (t==='remove'){ if (!tipOnce('remove')) toast('Закрась то, что убрать, и отпусти — нейросеть дорисует фон. Пока считает, мазок слегка мерцает. Первый раз скачает модель ~28 МБ',4200); }
    else if (t==='liquify'){ if (!tipOnce('liquify')) toast('Пластика: веди карандашом — картинка тянется за ним. Режимы сверху, размер и сила — слева',3600); }
    else if (t==='spot'){ if (!tipOnce('spot')) toast('Мажь по пятнышку, пылинке, прыщику — заполнится текстурой вокруг',3200); }
    else if (t==='patch'){ if (!tipOnce('patch')) toast('Обведи дефект (или выдели чем угодно), потом потяни выделение на чистое место',3600); }
    else if ((t==='clone'||t==='heal') && !cloneSrc && doc){ const st=$('#stage').getBoundingClientRect(), [x,y]=toDoc(st.width*0.35, st.height*0.45);
      cloneSrc={x:clamp(x,0,doc.w-1), y:clamp(y,0,doc.h-1)}; cloneOff=null; requestRender();
      toast('Перетащи карандашом кружок-источник на чистое место, потом рисуй',3600); } }
  document.querySelectorAll('#rail [data-tool]').forEach(b=>b.classList.toggle('on', b.dataset.tool===t));
  syncGroups(); if (typeof islandSync==='function') islandSync();
  if (t==='transform' && !xf && !internal){ beginTransform({prevTool: prev==='transform'?'brush':prev}); if(!xf){ S.tool=prev; setTool(prev,true); return; } }
  renderOpts(); syncSliders(); requestRender(); if (typeof updateCursor==='function') updateCursor();
}
document.querySelectorAll('#rail [data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
/* grouped tools: tap a group to take its last tool, tap it again (or hold) to open the list */
const TOOL_GROUPS = {
  paint:{ title:'Рисование', items:[['brush','Кисть','B'],['eraser','Ластик','E'],['gradient','Градиент','G'],['picker','Пипетка','I']] },
  sel:  { title:'Выделение', items:[['lasso','Лассо','L'],['rect','Прямоугольник','M'],['wand','Волшебная палочка','W']] },
  ai:   { title:'Умное выделение', items:[['@subject','Выделить объект',''],['tap','Тап по объекту','⇧W']] }, // №215: «Глубина» moved to «Фильтр»
  tone: { title:'Тон и резкость', items:[['dodge','Осветление','O'],['burn','Затемнение','⇧O'],['sponge','Губка','⇧O'],['blur','Размытие',''],['sharpen','Резкость',''],['smudge','Палец','']] },
  fix:  { title:'Ретушь', items:[['remove','Удаление · нейросеть','⇧J'],['spot','Точечная восст. кисть','J'],['patch','Заплатка','⇧J'],['heal','Восстанавливающая кисть','⇧J'],['clone','Штамп','S']] },
  warp: { title:'Трансформ и деформация', items:[['transform','Трансформ','V'],['@puppet','Марионетка','P'],['liquify','Пластика','⇧Ctrl X']] }, // №112
};
const toolIcon = t => (t==='@subject' ? $('#bSubject') : $(`#toolSrc [data-tool="${t}"]`)).innerHTML;
let groupCur = { paint:'brush', sel:'lasso', ai:'tap', fix:'patch', tone:'dodge', warp:'transform' };
try{ Object.assign(groupCur, JSON.parse(localStorage.getItem('proyavka.groups')||'{}')); }catch(e){}
if (groupCur.tone==='liquify') groupCur.tone='dodge'; if (groupCur.ai==='depth') groupCur.ai='tap'; // №112: liquify moved to its own group
const groupRun = t => { if (t==='@subject') $('#bSubject').click(); else if (t==='@puppet') pupOpen(); else setTool(t); };
const groupHas = (g, def) => def.items.some(i=>i[0]===S.tool) || (g==='warp' && pupOn());
function pupOn(){ try{ return !!pup; }catch(e){ return false; } } // pup is declared further down the script
function syncGroups(){
  for (const [g,def] of Object.entries(TOOL_GROUPS)){
    const has=groupHas(g,def); if (def.items.some(i=>i[0]===S.tool) && groupCur[g]!==S.tool){ groupCur[g]=S.tool; try{ localStorage.setItem('proyavka.groups', JSON.stringify(groupCur)); }catch(e){} }
    const b=document.querySelector(`#rail [data-group="${g}"]`); if(!b) continue;
    if (b.dataset.icon!==groupCur[g]){ b.innerHTML=toolIcon(groupCur[g]); b.dataset.icon=groupCur[g]; }
    b.classList.toggle('on', has);
    const lbl=def.items.find(i=>i[0]===groupCur[g]); b.title=lbl?lbl[1]:'';
  }
}
function openFlyout(btn, g){
  const f=$('#flyout'), def=TOOL_GROUPS[g];
  if (!f.hidden && f.dataset.g===g){ f.hidden=true; return; }
  closePops('flyout'); f.textContent=''; f.dataset.g=g;
  const h=document.createElement('div'); h.className='fh'; h.textContent=def.title; f.append(h);
  for (const [t,label,key] of def.items){
    const b=document.createElement('button'); b.innerHTML=toolIcon(t)+`<span></span><span class="k">${key}</span>`; b.children[1].textContent=label;
    if (t===S.tool || (t==='@puppet' && pupOn())) b.classList.add('on');
    b.onclick=()=>{ f.hidden=true;
      if (t==='@subject'){ $('#bSubject').click(); return; }
      if (t==='@puppet'){ groupCur[g]=t; try{ localStorage.setItem('proyavka.groups', JSON.stringify(groupCur)); }catch(e){} syncGroups(); pupOpen(); return; }
      groupCur[g]=t; setTool(t); };
    f.append(b);
  }
  const ar=$('#app').getBoundingClientRect(), br=btn.getBoundingClientRect(), rr=$('#rail').getBoundingClientRect();
  f.style.left=(rr.right-ar.left+6)+'px'; f.hidden=false;
  f.style.top=Math.max(8, Math.min(br.top-ar.top-6, ar.height-f.offsetHeight-8))+'px';
}
document.querySelectorAll('#rail .tgm').forEach(b=>{
  const g=b.dataset.group; let t=null, longed=false;
  b.addEventListener('pointerdown', e=>{ longed=false; clearTimeout(t); t=setTimeout(()=>{ longed=true; openFlyout(b,g); }, 380); });
  const cancel=()=>clearTimeout(t);
  b.addEventListener('pointerleave', cancel); b.addEventListener('pointercancel', cancel);
  b.addEventListener('pointerup', ()=>{ clearTimeout(t); if (longed) return;
    const active=groupHas(g, TOOL_GROUPS[g]);
    if (active) openFlyout(b,g); else { $('#flyout').hidden=true; groupRun(groupCur[g]); } });
  b.addEventListener('contextmenu', e=>e.preventDefault());
});
syncGroups();
function rng(label, key, min, max, fmt){
  const w=document.createElement('div'); w.className='opt';
  w.innerHTML=`<span>${label}</span><div aria-label="${label}"></div><span class="v"></span>`;
  const v=w.querySelector('.v'); v.textContent=fmt(S[key]);
  hslider(w.children[1], {min:min/100, max:max/100, get:()=>S[key], set:x=>{ S[key]=x; v.textContent=fmt(x); spriteKey=''; }, end:savePrefs});
  return w;
}
function chk(label,key){ const b=document.createElement('button'); b.className='chk'+(S[key]?' on':''); b.textContent=label; b.onclick=()=>{ S[key]=!S[key]; b.classList.toggle('on',S[key]); savePrefs(); }; return b; }
/* options bar: when it does not fit, sliders get narrower; what still does not fit goes under the «⋯» button */
let optMoved=[];
function closeOptPop(){ const p=$('#optPop'); if(p) p.hidden=true; const b=$('#optMore'); if(b) b.classList.remove('on'); }
function fitOpts(){ const o=$('#opts'); if(!o) return;
  const old=$('#optMore'); if (old) old.remove();
  for (const el of optMoved) o.append(el); optMoved=[]; closeOptPop();
  o.classList.remove('tight'); if (o.scrollWidth<=o.clientWidth+1) return;
  o.classList.add('tight'); if (o.scrollWidth<=o.clientWidth+1) return;
  const more=document.createElement('button'); more.id='optMore'; more.className='chk'; more.textContent='⋯'; more.setAttribute('aria-label','Ещё настройки'); o.append(more);
  while (o.scrollWidth>o.clientWidth+1 && o.children.length>2){ const el=more.previousElementSibling; optMoved.unshift(el); el.remove(); }
  let pop=$('#optPop'); if(!pop){ pop=document.createElement('div'); pop.id='optPop'; pop.hidden=true; $('#app').appendChild(pop);
    document.addEventListener('pointerdown', e=>{ const p=$('#optPop'); if(p && !p.hidden && !p.contains(e.target) && e.target.id!=='optMore') closeOptPop(); }, true); }
  pop.textContent=''; for (const el of optMoved) pop.append(el);
  more.onclick=()=>{ if(!pop.hidden){ closeOptPop(); return; } pop.hidden=false; more.classList.add('on');
    const r=more.getBoundingClientRect(), a=$('#app').getBoundingClientRect(), w=pop.offsetWidth;
    pop.style.top=(r.bottom-a.top+8)+'px'; pop.style.left=Math.max(8, Math.min(a.width-w-8, r.right-a.left-w))+'px'; };
}
function renderOpts(){ optMoved=[]; const p=$('#optPop'); if(p){ p.textContent=''; p.hidden=true; } renderOpts0(); requestAnimationFrame(fitOpts); }
function renderOpts0(){
  const o=$('#opts'); o.textContent='';
  const pct=v=>Math.round(v*100)+'%';
  if (S.tool==='brush'||S.tool==='eraser'){
    const B=curBrush(); o.append(brushButton());
    if (!B.tip && B.p.hardness==null) o.append(rng('Жёсткость','hardness',0,100,pct));
    o.append(rng('Поток','flow',2,100,pct), rng('Сглаж.','smooth',0,100,pct), chk('Нажим → размер','pSize'), chk('Нажим → поток','pOpac'));
    if (doc&&doc.editMask) { const seg=document.createElement('div'); seg.className='seg'; seg.title='Маска: чёрный скрывает, белый показывает, серый — частично';
      const lum=(()=>{ const c=hexRGB(S.color); return (0.299*c[0]+0.587*c[1]+0.114*c[2])/255; })();
      for (const [col,l] of [['#000000','■ Скрыть'],['#ffffff','□ Показать']]){ const b=document.createElement('button'); b.textContent=l; b.className=(col==='#000000'?lum<0.02:lum>0.98)&&S.tool==='brush'?'on':''; b.onclick=()=>{ setColor(col,false); if(S.tool!=='brush') setTool('brush'); renderOpts(); }; seg.append(b); }
      o.prepend(seg); }
  } else if (S.tool==='lasso'||S.tool==='rect'){
    const seg=document.createElement('div'); seg.className='seg';
    for (const [k,l] of [['new','Новое'],['add','＋ Добавить'],['sub','− Вычесть']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.selMode===k?'on':''; b.onclick=()=>setSelMode(k); seg.append(b); }
    o.append(seg);
  } else if (S.tool==='depth' && (RELIGHT.open || (dep && dep.t.mode==='light'))){
    const h=document.createElement('span'); h.className='opt'; h.textContent='Свет: до трёх ламп — ставь кликом по кадру, тяни за кружок; «✦ Переосветить» — нейросеть перерисует свет'; o.append(h);
  } else if (S.tool==='depth'){
    const h=document.createElement('span'); h.className='opt'; h.textContent='Глубина: выделение, дымка и размытие — в панели снизу. Тап по картинке задаёт глубину, в «Дымке» — берёт цвет'; o.append(h);
  } else if (S.tool==='tap'){
    const seg=document.createElement('div'); seg.className='seg';
    for (const [k,l] of [['new','Новое'],['add','＋ Добавить'],['sub','− Вычесть']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.selMode===k?'on':''; b.onclick=()=>{ S.selMode=k; renderOpts(); syncSelModes(); }; seg.append(b); }
    const rs=document.createElement('button'); rs.className='chk'; rs.textContent='Новый объект'; rs.onclick=()=>{ tapSess=null; S.selMode='new'; renderOpts(); syncSelModes(); toast('Следующий тап начнёт новый объект',1400); };
    const h=document.createElement('span'); h.className='opt'; h.textContent='Тап по объекту выделяет его. «Добавить» — ещё точка на объекте, «Вычесть» — точка на лишнем';
    o.append(seg, rs, h);
  } else if (S.tool==='clone'||S.tool==='heal'){
    const src=document.createElement('div'); src.className='seg';
    for (const [k,l] of [[false,'Слой'],[true,'Все слои']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.retouchAll===k?'on':''; b.onclick=()=>{ S.retouchAll=k; retouchCache=null; savePrefs(); renderOpts(); }; src.append(b); }
    const pick=document.createElement('button'); pick.className='chk'+(clonePick?' on':''); pick.textContent='⊕ Источник'; pick.onclick=()=>{ clonePick=!clonePick; renderOpts(); if(clonePick) toast('Тапни карандашом по месту-источнику',2000); };
    o.append(pick, src, rng('Жёсткость','hardness',0,100,pct), rng('Поток','cloneFlow',2,100,pct), chk('Выровнять','cloneAligned'), chk('Нажим → размер','pSize'));
  } else if (FX_TOOLS.includes(S.tool)){
    const segOf=(key,opts)=>{ const seg=document.createElement('div'); seg.className='seg';
      for (const [k,l] of opts){ const b=document.createElement('button'); b.textContent=l; b.className=S[key]===k?'on':''; b.onclick=()=>{ S[key]=k; savePrefs(); renderOpts(); }; seg.append(b); } return seg; };
    const onDB = (S.tool==='dodge'||S.tool==='burn') && isDB(AL());
    if (S.tool==='dodge'||S.tool==='burn'){
      if (onDB){ const h=document.createElement('span'); h.className='opt'; h.textContent='Серый слой'; h.title='Рисую '+(S.tool==='dodge'?'светлым':'тёмным')+' по серому слою';
        o.append(h, rng('Экспозиция','dbExp',2,100,pct)); }
      else { const nl=document.createElement('button'); nl.className='chk'; nl.textContent='＋ Серый слой'; nl.title='Неразрушающее осветление/затемнение: слой 50% серого в режиме «Мягкий свет»'; nl.onclick=addDBLayer;
        o.append(segOf('dbRange',[['shadow','Тени'],['mid','Средние'],['high','Света']]), rng('Экспозиция','dbExp',2,100,pct), nl, chk('Сохранять цвет','dbProtect')); }
    } else if (S.tool==='sponge') o.append(segOf('spMode',[['desat','Приглушить'],['sat','Насытить']]), rng('Сила','spAmt',2,100,pct), chk('Беречь яркие','spVib'));
    else if (S.tool==='blur') o.append(rng('Сила','blurAmt',2,100,pct));
    else if (S.tool==='sharpen') o.append(rng('Сила','sharpAmt',2,100,pct));
    else o.append(rng('Сила','smudge',2,100,pct));
    o.append(rng('Жёсткость','hardness',0,100,pct));
    if (!onDB) o.append(segOf('fxAll',[[false,'Слой'],[true,'Все слои']]));
    o.append(chk('Нажим → размер','pSize'));
  } else if (S.tool==='liquify'){
    const seg=document.createElement('div'); seg.className='seg';
    for (const [k,l] of LIQ_MODES){ const b=document.createElement('button'); b.textContent=l; b.className=S.liqMode===k?'on':''; b.onclick=()=>{ S.liqMode=k; savePrefs(); renderOpts(); }; seg.append(b); }
    const rs=document.createElement('button'); rs.className='chk'; rs.textContent='↺ Сбросить всё'; rs.title='Вернуть слой к виду до пластики (одним шагом отмены)'; rs.onclick=liqReset;
    const h=document.createElement('span'); h.className='opt'; h.textContent=sel?'Двигается только выделенное':IS_DESK?'Alt — наоборот (скручивание, вздутие ↔ сжатие, заморозка)':'Нажим — сила, слева — размер и сила';
    o.append(seg);
    if (S.liqMode==='twirl') o.append(chk('Против часовой','liqCCW'));
    o.append(rng('Плотность','liqDens',0,100,pct));
    const mesh=chk('Сетка','liqMesh'); const mo=mesh.onclick; mesh.onclick=()=>{ mo(); renderOverlay(); }; o.append(mesh);
    { const fb=document.createElement('button'); fb.className='chk'; fb.textContent='❄ Заморозить фон'; fb.title='Найти человека и заморозить всё вокруг — фон не поплывёт (подправить кистью «Заморозить» / «Разморозить»)'; fb.onclick=liqFreezeBg;
      const sp=document.createElement('button'); sp.className='chk'; sp.textContent='✂ Отделить человека'; sp.title='Человек — отдельным слоем, фон под ним дорисует нейросеть: при сужении открывается чистый фон, а не растянутые пиксели'; sp.onclick=liqSplitPerson;
      o.append(fb, sp); }
    o.append(rs);
    { const z=doc&&AL()?liqFrzMap.get(AL()):null; if (liqFrzAny(z)){ const th=document.createElement('button'); th.className='chk'; th.textContent='Разморозить всё'; th.onclick=liqThawAll; o.append(th); } }
    o.append(h);
  } else if (S.tool==='spot'||S.tool==='remove'){
    const src=document.createElement('div'); src.className='seg';
    for (const [k,l] of [[false,'Слой'],[true,'Все слои → новый слой']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.retouchAll===k?'on':''; b.onclick=()=>{ S.retouchAll=k; retouchCache=null; savePrefs(); renderOpts(); }; src.append(b); }
    o.append(src);
  } else if (S.tool==='patch'){
    const src=document.createElement('div'); src.className='seg';
    for (const [k,l] of [[false,'Слой'],[true,'Все слои → новый слой']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.retouchAll===k?'on':''; b.onclick=()=>{ S.retouchAll=k; retouchCache=null; savePrefs(); renderOpts(); }; src.append(b); }
    o.append(src);
  } else if (S.tool==='wand'){
    const seg=document.createElement('div'); seg.className='seg';
    for (const [k,l] of [['new','Новое'],['add','＋ Добавить'],['sub','− Вычесть']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.selMode===k?'on':''; b.onclick=()=>{ S.selMode=k; renderOpts(); syncSelModes(); }; seg.append(b); }
    const src=document.createElement('div'); src.className='seg';
    for (const [k,l] of [[false,'Слой'],[true,'Все слои']]){ const b=document.createElement('button'); b.textContent=l; b.className=S.wandAll===k?'on':''; b.onclick=()=>{ S.wandAll=k; wandCache=null; savePrefs(); renderOpts(); }; src.append(b); }
    o.append(seg, src, rng('Допуск','wandTol',0,100,v=>String(Math.round(v*255))), chk('Смежные','wandContig'), chk('Мягкий край','wandSoft'));
  } else if (S.tool==='transform'){
    const h=document.createElement('span'); h.className='opt'; h.textContent='Тяни внутри — сдвиг, углы — масштаб, кружок сверху — поворот'; o.append(h);
  } else if (S.tool==='gradient'){
    const seg=(items,key)=>{ const d=document.createElement('div'); d.className='seg'; for (const [k,l,tt] of items){ const b=document.createElement('button'); b.textContent=l; if (tt) b.title=tt; b.className=S[key]===k?'on':''; b.onclick=()=>{ S[key]=k; savePrefs(); renderOpts(); }; d.append(b); } return d; };
    const sw=document.createElement('span'); sw.className='opt gradsw'; sw.title='Каким будет градиент. Цвета — основной и фоновый (X — поменять)';
    { const [A,B]=gradStops(doc&&doc.editMask&&AL()&&AL().mask), css=q=>'rgba('+q[0]+','+q[1]+','+q[2]+','+q[3]+')'; sw.style.background='linear-gradient(90deg,'+css(A)+','+css(B)+'), repeating-conic-gradient(#bbb 0 25%,#fff 0 50%) 0 0/10px 10px'; }
    o.append(sw, seg([['linear','Линейный'],['radial','Радиальный']],'gradType'), seg([['fgbg','Основной → фоновый'],['fgtr','Основной → прозрачный','На маске: от серого основного цвета к «не трогать»']],'gradMode'), (()=>{ const b=chk('Наоборот','gradRev'), f=b.onclick; b.onclick=()=>{ f(); renderOpts(); }; return b; })(), chk('Дизеринг','gradDither'));
    const h=document.createElement('span'); h.className='opt'; h.textContent=doc&&doc.editMask ? 'На маске: чёрный скрывает, белый показывает' : 'Тяни линию по холсту · Shift — по 45°'; o.append(h);
  } else if (S.tool==='picker'){
    const h=document.createElement('span'); h.className='opt'; h.textContent='Коснись и веди по холсту: верх кольца — новый цвет, низ — текущий. Отпусти — цвет взят, вернёшься к кисти'; o.append(h);
  }
}
/* vertical sliders */
function vslider(el, get, set, label){
  const fill=el.querySelector('.fill'), knob=el.querySelector('.knob');
  const draw=()=>{ const v=get(); fill.style.height=(v*100)+'%'; knob.style.bottom=(v*100)+'%'; label(); };
  let active=false;
  const at=e=>{ const r=el.getBoundingClientRect(); set(clamp(1-(e.clientY-r.top)/r.height,0,1)); draw(); };
  el.addEventListener('pointerdown',e=>{ e.preventDefault(); active=true; try{el.setPointerCapture(e.pointerId);}catch(_){} at(e); });
  el.addEventListener('pointermove',e=>{ if(active) at(e); });
  el.addEventListener('pointerup',()=>{ active=false; savePrefs(); });
  el.addEventListener('pointercancel',()=>{ active=false; });
  return draw;
}
const SIZE_MAX=3000, SIZE_G=2.8; // №154: до 3000 px; кривая круче — мелкие размеры на ползунке там же, где были
const sizeToV = s => Math.pow(clamp((s-1)/(SIZE_MAX-1),0,1),1/SIZE_G), vToSize = v => Math.max(1,Math.round(1+(SIZE_MAX-1)*Math.pow(v,SIZE_G)));
const drawSize = vslider($('#vsSize'), ()=>sizeToV(curSize()), v=>{ setCurSize(vToSize(v)); },
  ()=>{ $('#lSize').textContent=curSize(); hover=hover||null; renderOverlay(); });
const drawOpac = vslider($('#vsOpac'), ()=>S.tool==='liquify'?S.liqAmt:S.opacity, v=>{ if(S.tool==='liquify') S.liqAmt=Math.max(0.02,v); else S.opacity=Math.max(0.01,v); }, ()=>{ $('#lOpac').textContent=Math.round((S.tool==='liquify'?S.liqAmt:S.opacity)*100)+'%'; });
function syncSliders(){ drawSize(); drawOpac(); }

/* ============ colour picker ============ */
let hsv=[0,0,0.2]; const recent=[];
function hexToRgb(h){ const n=parseInt(h.slice(1),16); return [n>>16&255,n>>8&255,n&255]; }
function rgbToHsv(r,g,b){ r/=255;g/=255;b/=255; const mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn; let h=0; if(d){ if(mx===r)h=((g-b)/d)%6; else if(mx===g)h=(b-r)/d+2; else h=(r-g)/d+4; h*=60; if(h<0)h+=360; } return [h, mx?d/mx:0, mx]; }
function hsvToHex(h,s,v){ const f=n=>{ const k=(n+h/60)%6; return v-v*s*Math.max(0,Math.min(k,4-k,1)); }; return '#'+[f(5),f(3),f(1)].map(x=>Math.round(x*255).toString(16).padStart(2,'0')).join(''); }
const bwOf=hex=>{ const [r,g,b]=hexToRgb(hex); return (r*.3+g*.59+b*.11)>=128 ? '#ffffff' : '#000000'; };
function maskMode(){ return !!(doc && doc.editMask && AL() && AL().mask); }
function setColor(hex, fromPicker){
  if (maskMode()){ hex=bwOf(hex); S.bgColor = hex==='#ffffff' ? '#000000' : '#ffffff'; }
  S.color=hex.toLowerCase(); swBgSync(); $('#swatch').style.background=S.color; spriteKey='';
  if (typeof dep!=='undefined' && dep && (dep.t.mode==='haze'||dep.t.mode==='light')){ const d=$('#dpSwatch'); if (dep.t.mode==='light') lightColSync(); else if(d) d.style.background=S.color; if(!depRaf) depRaf=requestAnimationFrame(depthPreview); }
  if(!fromPicker){ hsv=rgbToHsv(...hexToRgb(S.color)); }
  if(!$('#picker').hidden) drawPicker();
  savePrefs();
}
function swBgSync(){ const b=$('#swatchBg'); if (b) b.style.background=S.bgColor||'#ffffff'; }
// on a mask only black and white make sense: the colours lock to them and come back when you leave the mask (like Photoshop)
let maskColSave=null;
function maskColorSync(){ const on=maskMode();
  if (on && !maskColSave){ maskColSave={fg:S.color, bg:S.bgColor||'#ffffff'}; const f=bwOf(S.color); S.bgColor = f==='#ffffff' ? '#000000' : '#ffffff'; setColor(f); $('#picker').hidden=true; }
  else if (!on && maskColSave){ const m=maskColSave; maskColSave=null; S.bgColor=m.bg; setColor(m.fg); }
  document.body.classList.toggle('maskcol', on); }
function pushRecent(c){ const i=recent.indexOf(c); if(i>=0) recent.splice(i,1); recent.unshift(c); recent.length=Math.min(recent.length,16); }
function drawPicker(){
  const sv=$('#sv'), x=ctx2(sv), W=sv.width, H=sv.height;
  x.fillStyle=hsvToHex(hsv[0],1,1); x.fillRect(0,0,W,H);
  let g=x.createLinearGradient(0,0,W,0); g.addColorStop(0,'#fff'); g.addColorStop(1,'rgba(255,255,255,0)'); x.fillStyle=g; x.fillRect(0,0,W,H);
  g=x.createLinearGradient(0,0,0,H); g.addColorStop(0,'rgba(0,0,0,0)'); g.addColorStop(1,'#000'); x.fillStyle=g; x.fillRect(0,0,W,H);
  x.beginPath(); x.arc(hsv[1]*W,(1-hsv[2])*H,8,0,7); x.strokeStyle='#fff'; x.lineWidth=2.5; x.stroke(); x.strokeStyle='#000'; x.lineWidth=1; x.stroke();
  const hc=$('#hue'), hx=ctx2(hc); const hg=hx.createLinearGradient(0,0,hc.width,0);
  for(let i=0;i<=6;i++) hg.addColorStop(i/6, hsvToHex(i*60,1,1)); hx.fillStyle=hg; hx.fillRect(0,0,hc.width,hc.height);
  const hp=hsv[0]/360*hc.width; hx.fillStyle='#fff'; hx.fillRect(hp-2,0,4,hc.height); hx.strokeStyle='#000'; hx.strokeRect(hp-2.5,0.5,5,hc.height-1);
  $('#hex').value=S.color;
  const r=$('#recent'); r.textContent=''; for(const c of recent){ const b=document.createElement('button'); b.style.background=c; b.setAttribute('aria-label',c); b.onclick=()=>setColor(c); r.append(b); }
}
function dragOn(el, fn){ let on=false; el.addEventListener('pointerdown',e=>{on=true; el.setPointerCapture(e.pointerId); fn(e);}); el.addEventListener('pointermove',e=>{ if(on) fn(e); }); el.addEventListener('pointerup',()=>{on=false; pushRecent(S.color);}); }
dragOn($('#sv'), e=>{ const r=$('#sv').getBoundingClientRect(); hsv[1]=clamp((e.clientX-r.left)/r.width,0,1); hsv[2]=clamp(1-(e.clientY-r.top)/r.height,0,1); setColor(hsvToHex(...hsv),true); });
dragOn($('#hue'), e=>{ const r=$('#hue').getBoundingClientRect(); hsv[0]=clamp((e.clientX-r.left)/r.width,0,0.9999)*360; setColor(hsvToHex(...hsv),true); });
/* Scribble (iPad handwriting) wakes up near editable text fields: the HEX field stays read-only until it is tapped */
$('#hex').addEventListener('click',e=>{ const i=e.target; if(i.readOnly){ i.readOnly=false; i.focus(); i.select(); } });
$('#hex').addEventListener('blur',e=>{ e.target.readOnly=true; });
$('#hex').addEventListener('keydown',e=>{ if(e.key==='Enter') e.target.blur(); });
$('#hex').addEventListener('change',e=>{ let v=e.target.value.trim(); if(!v.startsWith('#')) v='#'+v; if(/^#[0-9a-f]{6}$/i.test(v)){ setColor(v); pushRecent(S.color); drawPicker(); } else toast('Нужен формат #RRGGBB'); });
$('#swatch').onclick=e=>{ e.stopPropagation(); if (maskMode()){ const f=S.color, b=S.bgColor||'#ffffff'; S.bgColor=f; setColor(b); toast('Маска: '+(S.color==='#ffffff'?'белый — показывает':'чёрный — скрывает'),900); return; } if (IS_DESK){ deskPicker(); return; } closePops('picker'); const p=$('#picker'); p.style.top=p.style.left=p.style.right=''; p.hidden=!p.hidden; if(!p.hidden){ hsv=rgbToHsv(...hexToRgb(S.color)); drawPicker(); } };
function openPickerAt(el){ // the same colour picker, opened next to the control that asked for it
  closePops('picker'); const p=$('#picker'); if (!p.hidden){ p.hidden=true; return; }
  p.hidden=false; hsv=rgbToHsv(...hexToRgb(S.color)); drawPicker();
  const r=el.getBoundingClientRect(), a=$('#app').getBoundingClientRect(), pw=p.offsetWidth, ph=p.offsetHeight;
  let top=r.top-a.top-ph-8; if (top<8) top=Math.min(a.height-ph-8, r.bottom-a.top+8);
  p.style.right='auto'; p.style.left=clamp(r.left-a.left+r.width/2-pw/2, 8, a.width-pw-8)+'px'; p.style.top=top+'px'; }
function closePops(except){ for(const id of ['menu','aimenu','imgmenu','filtmenu','viewmenu','lyCtx','picker','flyout','pcmenu']) if(id!==except) $('#'+id).hidden=true; if (except!=='blendPop' && typeof blendPopClose==='function') blendPopClose(); }
$('#bMenu').onclick=e=>{ e.stopPropagation(); closePops('menu'); $('#menu').hidden=!$('#menu').hidden; };
$('#bAI').onclick=e=>{ e.stopPropagation(); closePops('aimenu'); const m=$('#aimenu'); if (!m.hidden){ m.hidden=true; return; }
  m.querySelectorAll('[data-sel]').forEach(b=>{ b.disabled=!sel; });
  m.querySelector('#aiFitL').textContent = doc && AL() ? AL().name : 'активный слой'; m.querySelector('#aiProv').textContent=PROV_NAME[genCfg.provider]||'';
  m.querySelector('.aih').textContent = sel ? 'С выделением' : 'С выделением — сначала выдели';
  const r=$('#bAI').getBoundingClientRect(); m.style.left=Math.round(r.left)+'px'; m.hidden=false; };
document.querySelectorAll('#aimenu [data-a]').forEach(b=>b.onclick=()=>{ closePops(); const a=b.dataset.a; if (!doc) return; if (a!=='set' && !settle()) return; // №189: whatever is open is applied
  ({gen:()=>genOpen(), sd:()=>genOpen('sd'), sdq:()=>sdQuick(), sdq2:()=>sdQuick({x1:true}), sketch:sketchRender, lift:objLift, ai:()=>inpaintFromSel(), fit:fitIntoScene, expand:expandDialog, detail:()=>cropOpen({detail:true}), critic:artDirector, words:wedOpen, ideo:idOpen, aiedit:()=>{ if ($('#aiedit').hidden) aeOpen(); else aeClose(); }, rmbg:rmbgOpen, pose:poseRefOpen, set:genSettings})[a](); });
document.addEventListener('pointerdown',e=>{ if(!e.target.closest('.pop,#swatch,#bMenu,#bAI,#bPC,#lkChip,#bImg,#bFilt,#bView,.tgm,.pickHere,#lyMore,#lyMask,#lyBlendBtn')) closePops(); },true);
document.addEventListener('pointerdown',e=>{ const a=document.activeElement; if (a && a.matches && a.matches('input,textarea') && !e.target.closest('input,textarea,select,label,.dlg') && (e.target.closest('#stage canvas,.ly,#layers') || e.target.tagName==='CANVAS')) a.blur(); },true);
document.addEventListener('keydown',e=>{ if (e.key==='Escape' && !$('#lyCtx').hidden) $('#lyCtx').hidden=true; });
$('#bImg').onclick=e=>{ e.stopPropagation(); closePops('imgmenu'); const m=$('#imgmenu'); if (!m.hidden){ m.hidden=true; return; }
  { const L=doc&&AL(), s=!!(L&&L.smart); $('#imgSmart').textContent = s ? 'Растрировать смарт-объект' : 'В смарт-объект'; $('#imgSmartRep').hidden=!s; }
  bitsShow(); m.querySelector('#imgInfo').textContent = doc ? doc.w+'×'+doc.h+' px · '+(doc.bits===16?'16 бит · ':'')+(doc.dpi||72)+' ppi · '+((doc.w/(doc.dpi||72))*2.54).toFixed(1)+'×'+((doc.h/(doc.dpi||72))*2.54).toFixed(1)+' см' : '';
  const r=$('#bImg').getBoundingClientRect(); m.style.left=Math.round(r.left)+'px'; m.hidden=false; };
document.querySelectorAll('#imgmenu [data-i]').forEach(b=>b.onclick=()=>{ closePops(); if (!doc) return; const i=b.dataset.i; if (aip && !aiSettle()) return;
  ({crop:cropOpen, isize:imageSizeDialog, csize:canvasSizeDialog, expand:expandDialog, detail:()=>cropOpen({detail:true}), xf:()=>setTool('transform'), pup:pupOpen, rmbg:()=>rmbgOpen(), stamp:()=>{ if (!panelBusy()) stampVisible(); }, mergevis:()=>{ if (!panelBusy()) mergeVisible(); }, smart:()=>{ if (AL().smart) smartRasterize(); else smartConvert(); }, smartrep:smartReplace, b8:()=>docSetBits(8), b16:()=>docSetBits(16)})[i](); });
/* №160: «Просмотр» (ПК), как в Фотошопе — то, что меняет вид, а не картинку; было в конце «Изображения» */
$('#bView').onclick=e=>{ e.stopPropagation(); closePops('viewmenu'); const m=$('#viewmenu'); if (!m.hidden){ m.hidden=true; return; }
  const r=$('#bView').getBoundingClientRect(); m.style.left=Math.round(r.left)+'px'; m.hidden=false;
  const w=m.offsetWidth; if (r.left+w>innerWidth-8) m.style.left=Math.max(8,innerWidth-w-8)+'px'; };
document.querySelectorAll('#viewmenu [data-v]').forEach(b=>b.onclick=()=>{ closePops(); if (!doc) return;
  ({safe:safeZoneToggle, rulers:rulersToggle, screen2:s2Open, nav:()=>navToggle()})[b.dataset.v](); });
/* №155: «Фильтр» в верхней панели — размытия и резкость, раньше были только в «⋯» слоёв */
$('#bFilt').onclick=e=>{ e.stopPropagation(); closePops('filtmenu'); const m=$('#filtmenu'); if (!m.hidden){ m.hidden=true; return; }
  $('#filtMblur').hidden=!(doc && AL() && AL().mask); $('#filtCp').title='Сейчас: '+cpLabel()+'. Фильтры действуют на активный слой; с выделением — только на выделенное';
  const r=$('#bFilt').getBoundingClientRect(); m.style.left=Math.round(r.left)+'px'; m.hidden=false;
  const w=m.offsetWidth; if (r.left+w>innerWidth-8) m.style.left=Math.max(8,innerWidth-w-8)+'px'; };
document.querySelectorAll('#filtmenu [data-f]').forEach(b=>b.onclick=()=>{ closePops(); if (!doc) return; const f=b.dataset.f;
  ({mblur:()=>maskBlurOpen(), lens:()=>filtOpen('lens'), blur:()=>filtOpen('blur'), sharp:()=>filtOpen('sharp'), noise:()=>filtOpen('noise'), soft:()=>filtOpen('soft'), light:()=>lightOpen(), afro:()=>afroApply(), ogre:()=>ogreApply(), liq:()=>{ if (!panelBusy()) setTool('liquify'); }, act:()=>sharpAction(), depth:depthMenuOpen, copy:()=>cpApply(), copyset:()=>cpOpen()})[f](); });
/* №156: копирайт на арт — подпись текстом (ник в Телеграме) или своим PNG, слоем «Копирайт» поверх всего, по умолчанию 50 %.
   Настраивается один раз («Фильтр → Копирайт: текст или PNG…»), дальше «Фильтр → Копирайт на арт» в одно нажатие.
   Повторное нажатие заменяет прежний слой «Копирайт» (не плодит копии); одна отмена. PNG хранится в этом браузере.
   №157: шрифты — встроенный набор (vendor/fonts/cp, латиница + кириллица), свои файлы .ttf/.otf/.woff (IndexedDB этого браузера)
   и на ПК — шрифты, установленные в системе, по названию. id шрифта: sans|mono|serif (прежние), w:ключ, own:имя, sys:семейство. */
const CP_KEY='proyavka.copy', CP_PNG='proyavka.copy.png', CP_NAME='Копирайт';
let cpImg=null, cpImgSrc='';
function cpCfg(){ let c=null; try{ c=JSON.parse(localStorage.getItem(CP_KEY)||'null'); }catch(_){} return Object.assign({mode:'text', text:'', pos:'br', size:20, op:50, color:'#ffffff', font:'sans'}, c||{}); }
function cpSave(c){ try{ localStorage.setItem(CP_KEY, JSON.stringify(c)); }catch(_){} }
// №159: the PNG lives in IndexedDB (localStorage is ~5 МБ for everything — a heavy logo crowded out the settings); old one moves over by itself
let cpPngDbP=null;
function cpPngDb(){ return cpPngDbP || (cpPngDbP=new Promise((res,rej)=>{ const r=indexedDB.open('proyavka-cppng',1); r.onupgradeneeded=()=>r.result.createObjectStore('p'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); })); }
async function cpPngRead(){ try{ const d=await cpPngDb(); return await new Promise((res,rej)=>{ const q=d.transaction('p').objectStore('p').get('png'); q.onsuccess=()=>res(q.result||''); q.onerror=()=>rej(q.error); }); }catch(_){ return ''; } }
async function cpPngWrite(url){ const d=await cpPngDb(); await new Promise((res,rej)=>{ const t=d.transaction('p','readwrite'); t.objectStore('p').put(url,'png'); t.oncomplete=res; t.onerror=()=>rej(t.error); }); cpHas(true); }
function cpHas(v){ const K='proyavka.copy.png.has'; if (v!=null){ try{ localStorage.setItem(K, v?'1':''); }catch(_){} return v; }
  try{ return !!localStorage.getItem(K) || !!localStorage.getItem(CP_PNG); }catch(_){ return false; } }
async function cpLoadImg(){ let src=''; try{ src=localStorage.getItem(CP_PNG)||''; }catch(_){}
  if (src){ try{ await cpPngWrite(src); localStorage.removeItem(CP_PNG); }catch(_){} } else src=await cpPngRead();
  if (!src){ if (!cpImgSrc.startsWith('mem:')){ cpImg=null; cpImgSrc=''; } return cpImg; }
  if (cpImg && cpImgSrc===src) return cpImg;
  return new Promise(res=>{ const im=new Image(); im.onload=()=>{ cpImg=im; cpImgSrc=src; res(im); }; im.onerror=()=>res(null); im.src=src; }); }
const CP_FONTS={sans:'600 100px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', mono:'600 100px "IBM Plex Mono", ui-monospace, monospace', serif:'italic 500 100px Georgia, "Times New Roman", serif'};
const CP_BASE=[['sans','Обычный'],['mono','Моно'],['serif','Курсив']];
const CP_WEB=[ // [key, name, file, weight, style]
  ['montserrat','Montserrat','montserrat',800,'normal'], ['unbounded','Unbounded','unbounded',600,'normal'], ['oswald','Oswald','oswald',600,'normal'],
  ['russo','Russo One','russo-one',400,'normal'], ['comfortaa','Comfortaa','comfortaa',700,'normal'], ['playfair','Playfair','playfair-display',700,'italic'],
  ['caveat','Caveat','caveat',600,'normal'], ['lobster','Lobster','lobster',400,'normal'], ['pacifico','Pacifico','pacifico',400,'normal'],
  ['marck','Marck Script','marck-script',400,'normal'], ['pixel','Press Start','press-start-2p',400,'normal'], ['rubikmono','Rubik Mono','rubik-mono-one',400,'normal']];
const CP_UR={latin:'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', cyrillic:'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'};
const cpWeb = k => CP_WEB.find(w=>w[0]===k);
const cpFam = n => String(n).replace(/["\\]/g,'');
function cpFontStr(id){ id=id||'sans'; if (CP_FONTS[id]) return CP_FONTS[id];
  if (id.startsWith('w:')){ const w=cpWeb(id.slice(2)); if (w) return w[4]+' '+w[3]+' 100px "cp '+w[1]+'", sans-serif'; }
  if (id.startsWith('own:')) return '400 100px "cpu '+cpFam(id.slice(4))+'", sans-serif';
  if (id.startsWith('sys:')) return '400 100px "'+cpFam(id.slice(4))+'", sans-serif';
  return CP_FONTS.sans; }
function cpFontName(id){ id=id||'sans'; const b=CP_BASE.find(x=>x[0]===id); if (b) return b[1]; if (id.startsWith('w:')){ const w=cpWeb(id.slice(2)); if (w) return w[1]; } return id.replace(/^(own|sys):/,''); }
const cpLoaded=new Map();
function cpHidden(v){ if (v){ try{ localStorage.setItem('proyavka.copy.hidden', JSON.stringify(v)); }catch(_){} return v; } // №158: tiles hidden from the font list
  try{ const a=JSON.parse(localStorage.getItem('proyavka.copy.hidden')||'[]'); return Array.isArray(a)?a:[]; }catch(_){ return []; } }
let cpDbP=null;
function cpDb(){ return cpDbP || (cpDbP=new Promise((res,rej)=>{ const r=indexedDB.open('proyavka-cpfonts',1); r.onupgradeneeded=()=>r.result.createObjectStore('f'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); })); }
async function cpOwnList(){ try{ const d=await cpDb(); return await new Promise((res,rej)=>{ const out=[], q=d.transaction('f').objectStore('f').openCursor();
  q.onsuccess=()=>{ const cu=q.result; if (cu){ out.push(String(cu.key)); cu.continue(); } else res(out.sort((a,b)=>a.localeCompare(b))); }; q.onerror=()=>rej(q.error); }); }catch(e){ return []; } }
async function cpOwnGet(n){ const d=await cpDb(); return new Promise((res,rej)=>{ const q=d.transaction('f').objectStore('f').get(n); q.onsuccess=()=>res(q.result||null); q.onerror=()=>rej(q.error); }); }
async function cpOwnPut(n,buf){ const d=await cpDb(); return new Promise((res,rej)=>{ const t=d.transaction('f','readwrite'); t.objectStore('f').put(buf,n); t.oncomplete=res; t.onerror=()=>rej(t.error); }); }
async function cpOwnDel(n){ const d=await cpDb(); return new Promise((res,rej)=>{ const t=d.transaction('f','readwrite'); t.objectStore('f').delete(n); t.oncomplete=res; t.onerror=()=>rej(t.error); }); }
function cpFontReady(id){ // true — the font can be drawn; false — not in this browser (the default one is used then)
  id=id||'sans'; if (CP_FONTS[id] || id.startsWith('sys:')) return Promise.resolve(true);
  if (cpLoaded.has(id)) return cpLoaded.get(id);
  const p=(async()=>{ try{
    if (id.startsWith('w:')){ const w=cpWeb(id.slice(2)); if (!w) return false;
      const fs=['latin','cyrillic'].map(sub=>new FontFace('cp '+w[1], 'url(vendor/fonts/cp/'+w[2]+'-'+sub+'-'+w[3]+'-'+w[4]+'.woff2) format("woff2")', {weight:String(w[3]), style:w[4], unicodeRange:CP_UR[sub]}));
      await Promise.all(fs.map(f=>f.load())); fs.forEach(f=>document.fonts.add(f)); return true; }
    if (id.startsWith('own:')){ const n=id.slice(4), buf=await cpOwnGet(n); if (!buf) return false;
      const f=new FontFace('cpu '+cpFam(n), buf); await f.load(); document.fonts.add(f); return true; }
  }catch(e){ console.warn('копирайт: шрифт', id, e); } return false; })();
  p.then(ok=>{ if (!ok) cpLoaded.delete(id); }); cpLoaded.set(id,p); return p; }
function cpSysHas(fam){ // is a font with this name installed? (wider/narrower than both fallbacks — yes)
  const x=ctx2(mk(8,8)), t='mmmWWiilQ@_Яя'; return ['monospace','serif'].some(fb=>{ x.font='72px '+fb; const a=x.measureText(t).width; x.font='72px "'+cpFam(fam)+'", '+fb; return Math.abs(x.measureText(t).width-a)>0.5; }); }
function cpReady(c){ return c.mode==='png' ? !!cpImg : !!String(c.text||'').trim(); }
function cpLabel(){ const c=cpCfg(); if (c.mode==='png') return cpHas()||cpImg ? 'PNG · '+c.op+' %' : 'настроить';
  const t=String(c.text||'').trim(); return t ? (t.length>16 ? t.slice(0,15)+'…' : t)+' · '+c.op+' %' : 'настроить'; }
function cpDraw(x, W, H, c, img){ // the mark at full strength; the layer's opacity does the rest
  const m=Math.round(Math.min(W,H)*0.03), tw=Math.max(4, W*c.size/100); let w, h, put;
  if (c.mode==='png'){ if (!img) return; const iw=img.naturalWidth||img.width, ih=img.naturalHeight||img.height; w=tw; h=tw*ih/iw; if (h>H*0.5){ h=H*0.5; w=h*iw/ih; }
    put=(X,Y)=>{ x.imageSmoothingQuality='high'; x.drawImage(img,X,Y,w,h); }; }
  else { const t=String(c.text||'').trim(); if (!t) return; const F=cpFontStr(c.font); x.font=F; let fs=100*tw/Math.max(1,x.measureText(t).width); fs=Math.min(fs, H*0.2);
    x.font=F.replace('100px', fs.toFixed(1)+'px'); const mt=x.measureText(t), asc=mt.actualBoundingBoxAscent||fs*0.75, dsc=mt.actualBoundingBoxDescent||fs*0.2, lft=mt.actualBoundingBoxLeft||0;
    w=(mt.actualBoundingBoxRight!=null ? mt.actualBoundingBoxRight+lft : mt.width); h=asc+dsc; put=(X,Y)=>{ x.fillStyle=c.color||'#fff'; x.textAlign='left'; x.textBaseline='alphabetic'; x.fillText(t, X+lft, Y+asc); }; }
  const p=c.pos||'br', X = p[1]==='l' ? m : p[1]==='r' ? W-m-w : (W-w)/2, Y = p[0]==='t' ? m : p[0]==='b' ? H-m-h : (H-h)/2;
  put(Math.round(X), Math.round(Y)); }
const cpOld = () => doc && doc.layers.find(x=>!isGroup(x) && x.kind!=='adj' && (x.copyright || (x.name===CP_NAME && !x.parent)));
async function cpApply(c){ if (!doc || panelBusy()) return; c=c||cpCfg(); if (c.mode==='png') await cpLoadImg();
  if (!cpReady(c)){ cpOpen(); return; }
  if (c.mode==='text' && !(await cpFontReady(c.font))){ toast('Шрифт «'+cpFontName(c.font)+'» не найден в этом браузере — взят обычный. Загрузи его здесь ещё раз',3200); c=Object.assign({},c,{font:'sans'}); }
  const L=newLayer(CP_NAME); cpDraw(L.ctx, doc.w, doc.h, c, cpImg); L.opacity=clamp(+c.op||50,1,100)/100; L.copyright=true; L.dirty=true;
  const old=cpOld(), oldIdx=old?doc.layers.indexOf(old):-1, prev=doc.active;
  const top=()=>{ const z=safeLayer(); return z ? doc.layers.indexOf(z) : doc.layers.length; }; // under the safe-zone marking, above everything else
  const redo=()=>{ if (old) doc.layers.splice(doc.layers.indexOf(old),1); L.parent=null; const i=top(); doc.layers.splice(i,0,L); doc.active=i; doc.editMask=false; };
  const undo=()=>{ doc.layers.splice(doc.layers.indexOf(L),1); if (old) doc.layers.splice(oldIdx,0,old); doc.active=clamp(prev,0,doc.layers.length-1); };
  redo(); pushHist({undo, redo, bytes:doc.w*doc.h*4}); layersChanged(); requestRender();
  toast((old?'Копирайт обновлён':'Копирайт на арте')+' — слой «'+CP_NAME+'», '+Math.round(L.opacity*100)+' %. Подвинуть — как обычный слой',2000); }
function cpOpen(){ if (!doc || panelBusy()) return; const c=cpCfg();
  const POS=['tl','tc','tr','ml','mc','mr','bl','bc','br'], PN={tl:'вверху слева',tc:'вверху по центру',tr:'вверху справа',ml:'слева',mc:'по центру',mr:'справа',bl:'внизу слева',bc:'внизу по центру',br:'внизу справа'};
  const two=innerWidth>=700;
  const d=dialog(`<h3>Копирайт</h3><p>Подпись ложится на арт отдельным слоем «Копирайт» поверх всего. Настройки запоминаются — дальше «Фильтр → Копирайт на арт» в одно нажатие.</p>
   <div class="cpwrap"><div class="cpl">
    <div class="seg" id="cpMode"><button data-v="text">Текстом</button><button data-v="png">Своим PNG</button></div>
    <div id="cpTextBox"><input type="text" id="cpTxt" placeholder="Например, @ник в Телеграме" maxlength="80" autocomplete="off" spellcheck="false">
      <div class="cpf" id="cpFonts"></div>
      <div class="cpsys deskonly" id="cpSysRow"><input type="text" id="cpSys" list="cpSysList" placeholder="Шрифт с компьютера — название" autocomplete="off" spellcheck="false"><datalist id="cpSysList"></datalist><button class="cpb" id="cpSysAll" title="Показать список шрифтов этого компьютера">Список</button></div>
      <div class="cpr"><label>Цвет</label><div class="seg" id="cpCol"><button data-v="#ffffff">Белый</button><button data-v="#000000">Чёрный</button></div><input type="color" id="cpColor" title="Свой цвет"></div></div>
    <div id="cpPngBox"><button class="cpb" id="cpLoad">Загрузить PNG…</button><span class="cpi" id="cpPngInfo"></span></div>
    <div class="cpr"><label>Место</label><div class="cpg" id="cpPos">${POS.map(p=>'<button data-v="'+p+'" title="'+PN[p]+'"></button>').join('')}</div><span></span></div>
    <div class="cpr"><label>Размер</label><div id="cpSize"></div><span class="v" id="cpSizeV"></span></div>
    <div class="cpr"><label>Непрозр.</label><div id="cpOp"></div><span class="v" id="cpOpV"></span></div>
   </div><div class="cpp"><canvas id="cpPrev"></canvas></div></div>`,
    [['Отмена'], ['Добавить на арт', ()=>{ if (!cpReady(c)){ toast(c.mode==='png'?'Загрузи PNG':'Напиши подпись'); return false; } cpSave(c); cpApply(c); }, true]]);
  d.classList.add('dlgcp'); if (two) d.classList.add('wide','two'); const q=s=>d.querySelector(s);
  const on=(id,v)=>d.querySelectorAll('#'+id+' button').forEach(b=>b.classList.toggle('on', b.dataset.v===v));
  // the picture under the mark: everything visible except the old copyright, once
  const old=cpOld(), ov=old&&old.visible; if (old) old.visible=false;
  const PMAXW= two ? 300 : 440, PMAXH= two ? clamp(innerHeight-250,160,440) : clamp(innerHeight-690,110,260);
  let PW=PMAXW, PH=Math.round(PW*doc.h/doc.w); if (PH>PMAXH){ PH=PMAXH; PW=Math.round(PH*doc.w/doc.h); }
  const k=2, base=compositeRegion({x:0,y:0,w:doc.w,h:doc.h}, PW*k, PH*k); if (old) old.visible=ov;
  const cv=q('#cpPrev'); cv.width=PW*k; cv.height=PH*k; cv.style.width=PW+'px'; cv.style.aspectRatio=PW+' / '+PH;
  let seq=0;
  const prev=async()=>{ const my=++seq; if (c.mode==='text') await cpFontReady(c.font); if (my!==seq || !cv.isConnected) return;
    const x=ctx2(cv); x.clearRect(0,0,cv.width,cv.height); x.drawImage(base,0,0); const t=mk(cv.width,cv.height); cpDraw(ctx2(t), cv.width, cv.height, c, cpImg); x.globalAlpha=clamp(c.op,1,100)/100; x.drawImage(t,0,0); x.globalAlpha=1; };
  const sample=()=>{ const t=String(c.text||'').trim(); return t ? (t.length>14 ? t.slice(0,13)+'…' : t) : 'Аа Bb @'; };
  let own=[];
  const fonts=()=>{ const box=q('#cpFonts'); box.textContent=''; const smp=sample();
    const hid=cpHidden();
    const tile=(id,name,del)=>{ if (!del && hid.includes(id) && c.font!==id) return; const b=document.createElement('button'); b.dataset.v=id; b.title=name; const sp=document.createElement('span'); sp.textContent=smp;
      sp.style.font=cpFontStr(id).replace('100px','17px'); const sm=document.createElement('small'); sm.textContent=name; b.append(sp,sm);
      b.classList.toggle('on', c.font===id); b.onclick=()=>{ c.font=id; ch(); fonts(); };
      { const x=document.createElement('i'); x.textContent='×'; x.title=del?'Удалить свой шрифт из Проявки':'Спрятать из списка (вернуть — плитка «Вернуть скрытые»)';
        x.onclick=async e=>{ e.stopPropagation();
          if (del){ await cpOwnDel(del); own=own.filter(n=>n!==del); toast('Шрифт «'+del+'» удалён',1400); }
          else if (id.startsWith('sys:')){ sys.value=''; }
          else { cpHidden([...hid.filter(v=>v!==id), id]); }
          if (c.font===id){ const vis=[...CP_BASE.map(b=>b[0]), ...CP_WEB.map(w=>'w:'+w[0]), ...own.map(n=>'own:'+n)].filter(v=>v!==id && !cpHidden().includes(v)); c.font=vis[0]||'sans'; ch(); }
          fonts(); }; b.append(x); }
      box.append(b); if (!CP_FONTS[id] && !id.startsWith('sys:')) cpFontReady(id).then(()=>{ sp.style.font=cpFontStr(id).replace('100px','17px'); }); };
    for (const [id,n] of CP_BASE) tile(id,n);
    for (const w of CP_WEB) tile('w:'+w[0], w[1]);
    for (const n of own) tile('own:'+n, n, n);
    if (c.font.startsWith('sys:')) tile(c.font, c.font.slice(4));
    const add=document.createElement('button'); add.className='add'; add.innerHTML='<span>＋ Свой шрифт</span><small>.ttf .otf .woff</small>'; add.onclick=()=>q('#cpOwnFile').click(); box.append(add);
    const nh=hid.filter(v=>v!==c.font).length; if (nh){ const r=document.createElement('button'); r.className='add'; r.innerHTML='<span>Вернуть скрытые</span><small></small>'; r.lastChild.textContent='спрятано: '+nh;
      r.onclick=()=>{ cpHidden([]); fonts(); toast('Все шрифты снова в списке',1400); }; box.append(r); } };
  const ff=document.createElement('input'); ff.type='file'; ff.id='cpOwnFile'; ff.hidden=true; ff.accept='.ttf,.otf,.woff,.woff2,font/*'; ff.multiple=true; d.append(ff);
  ff.onchange=async()=>{ let last=null;
    for (const f of [...ff.files]){ const n=f.name.replace(/\.(ttf|otf|woff2?)$/i,'').trim().slice(0,60)||'Мой шрифт';
      try{ const buf=await f.arrayBuffer(); const t=new FontFace('cpu '+cpFam(n), buf); await t.load(); document.fonts.add(t); await cpOwnPut(n, buf);
        cpLoaded.set('own:'+n, Promise.resolve(true)); if (!own.includes(n)) own.push(n); last=n; }
      catch(e){ toast('«'+f.name+'» не читается как шрифт — нужен .ttf, .otf или .woff',3000); } }
    ff.value=''; if (last){ c.font='own:'+last; ch(); fonts(); toast('Шрифт «'+last+'» добавлен — запомнится в этом браузере',2200); } };
  const info=()=>{ const png=c.mode==='png'; q('#cpTextBox').hidden=png; q('#cpPngBox').hidden=!png; on('cpMode',c.mode); on('cpCol',c.color); on('cpPos',c.pos); q('#cpColor').value=c.color;
    q('#cpPngInfo').textContent = cpImg ? (cpImg.naturalWidth||cpImg.width)+'×'+(cpImg.naturalHeight||cpImg.height)+' px — другой: загрузить ещё раз' : 'Лучше PNG с прозрачным фоном';
    q('#cpSizeV').textContent=Math.round(c.size)+' %'; q('#cpOpV').textContent=Math.round(c.op)+' %'; };
  const ch=()=>{ cpSave(c); info(); prev(); };
  const txt=q('#cpTxt'); txt.value=c.text; let ft=0; txt.oninput=()=>{ c.text=txt.value; ch(); clearTimeout(ft); ft=setTimeout(fonts,250); };
  txt.addEventListener('keydown',e=>{ e.stopPropagation(); if (e.key==='Enter'){ e.preventDefault(); d.querySelector('.actions .pri').click(); } });
  // a font installed on this computer, by name (the list itself — only where the browser lets us read it)
  const sys=q('#cpSys'); sys.value=c.font.startsWith('sys:')?c.font.slice(4):''; sys.addEventListener('keydown',e=>{ e.stopPropagation(); if (e.key==='Enter'){ e.preventDefault(); sys.blur(); } });
  sys.onchange=()=>{ const n=sys.value.trim(); if (!n) return; if (!cpSysHas(n)){ toast('Шрифта «'+n+'» на этом компьютере нет — проверь название (как в Фотошопе в списке шрифтов)',3200); return; } c.font='sys:'+n; ch(); fonts(); };
  q('#cpSysAll').onclick=async()=>{ if (!window.queryLocalFonts){ toast('Список здесь недоступен — напиши название шрифта, как в Фотошопе',3000); sys.focus(); return; }
    try{ const L=await window.queryLocalFonts(), fams=[...new Set(L.map(f=>f.family))].sort((a,b)=>a.localeCompare(b));
      q('#cpSysList').innerHTML=fams.map(f=>'<option value="'+f.replace(/[&"<]/g,'')+'">').join(''); sys.focus(); toast('Шрифтов на компьютере: '+fams.length+' — начни печатать название',2200); }
    catch(e){ toast('Компьютер не дал список — напиши название шрифта вручную',3000); sys.focus(); } };
  d.querySelectorAll('#cpMode button').forEach(b=>b.onclick=()=>{ c.mode=b.dataset.v; ch(); if (c.mode==='png' && !cpImg) q('#cpLoad').click(); });
  d.querySelectorAll('#cpCol button').forEach(b=>b.onclick=()=>{ c.color=b.dataset.v; ch(); });
  q('#cpColor').oninput=e=>{ c.color=e.target.value; ch(); };
  d.querySelectorAll('#cpPos button').forEach(b=>b.onclick=()=>{ c.pos=b.dataset.v; ch(); });
  const dS=hslider(q('#cpSize'),{min:3,max:60,get:()=>c.size,set:v=>{ c.size=Math.round(v); ch(); }});
  const dO=hslider(q('#cpOp'),{min:5,max:100,get:()=>c.op,set:v=>{ c.op=Math.round(v); ch(); }});
  q('#cpLoad').onclick=()=>{ const i=document.createElement('input'); i.type='file'; i.accept='image/png,image/*'; i.onchange=()=>{ const f=i.files&&i.files[0]; if (!f) return;
    const u=URL.createObjectURL(f), im=new Image(); im.onload=()=>{ URL.revokeObjectURL(u); const iw=im.naturalWidth, ih=im.naturalHeight, s=Math.min(1, 2000/Math.max(iw,ih));
      const cc=mk(Math.max(1,Math.round(iw*s)), Math.max(1,Math.round(ih*s))); const cx=ctx2(cc); cx.imageSmoothingQuality='high'; cx.drawImage(im,0,0,cc.width,cc.height);
      const url=cc.toDataURL('image/png');
      const n=new Image(); n.onload=async()=>{ let kept=true; try{ await cpPngWrite(url); }catch(_){ kept=false; }
        cpImg=n; cpImgSrc=kept?url:'mem:'+Date.now(); c.mode='png'; ch(); if (!kept) toast('PNG не запомнился в этом браузере — до перезапуска. Попробуй поменьше',3000); }; n.src=url; };
    im.onerror=()=>{ URL.revokeObjectURL(u); toast('Не открылась картинка — нужен PNG или JPG'); }; im.src=u; }; i.click(); };
  info(); fonts(); prev(); dS(); dO();
  cpLoadImg().then(()=>{ info(); prev(); }); cpOwnList().then(l=>{ own=l; fonts(); });
  if (c.mode==='text' && IS_DESK) setTimeout(()=>txt.focus(),30);
}
$('#bCrop').onclick=()=>cropOpen();
$('#docInfo').title='Размер изображения (Ctrl+Alt+I)'; $('#docInfo').onclick=()=>imageSizeDialog();

