/* Проявка · js/recolor.js — «Фильтр → Тёмная кожа» (№241–242): её фотошопный скрипт «Кожа VEAS» (Кожа_афро.jsx) по выделению; ниже — «Кожа Шрека» (№265).
   Файлы грузятся по порядку (index.html), общие переменные и функции — глобальные.
   №222–240 здесь было окно «Перекрасить героиню» (нейросеть разметки, типы 1…4) — 13.12 по её слову убрано: на её кадрах
   автомаска и типы работали плохо, рабочий путь — скрипт по её выделению. */

// the script's recipe: Curves RGB + Color Balance with Preserve Luminosity
const RC_AFRO={name:'Тёмная кожа', curve:[[0,0],[60,20],[128,60],[200,140],[255,232]], cb:{shadows:[12,0,-8], midtones:[16,-2,-14], highlights:[4,0,-4]}};
/* №241 her decision: the script itself, straight from «Фильтр» — the selection becomes the group's one mask, inside Curves + Color Balance of the script; no window, no types, no automatic skin search */
function afroApply(){
  if (!doc) return; if (!sel){ toast('Сначала выдели кожу героини (без волос и партнёра) — как для скрипта в Фотошопе',4000); return; }
  if (typeof settle==='function' && !settle()) return;
  const b=structSnap(), A=AL(), par=A ? (isGroup(A) && !A.collapsed ? A : A.parent) : null, idx = A ? (isGroup(A) && !A.collapsed ? doc.layers.indexOf(A) : doc.active+1) : doc.layers.length;
  const G=newGroup('Тёмная кожа'); G.blend='pass'; G.parent=par; G.mask=newMask(G,true); G.collapsed=false;
  const c=newAdj('curves','Тон кожи'); c.adj.rgb=RC_AFRO.curve.map(([i,o])=>({input:i, output:o})); c.parent=G; adjChanged(c);
  const t=v=>({cyanRed:v[0], magentaGreen:v[1], yellowBlue:v[2]}), cb=newAdj('balance','Подтон кожи');
  Object.assign(cb.adj, {shadows:t(RC_AFRO.cb.shadows), midtones:t(RC_AFRO.cb.midtones), highlights:t(RC_AFRO.cb.highlights), preserveLuminosity:true}); cb.parent=G; adjChanged(cb);
  doc.layers.splice(idx,0,c,cb,G); doc.active=doc.layers.indexOf(G); doc.editMask=false;
  const a=structSnap();
  pushHist({undo(){ structLoad(b); layersChanged(); requestRender(); }, redo(){ structLoad(a); layersChanged(); requestRender(); }, bytes: doc.w*doc.h*4});
  deselect(); thumbSoon(G); layersChanged(); requestRender(); markDirty();
  toast('Готово: группа «Тёмная кожа». Силу — непрозрачностью группы, край — кистью по её маске',3600); }

/* №265 «Кожа Шрека»: her Photoshop script (Кожа_Фионы) — one Gradient Map layer, the selection is its mask; colours and places are the script's own, don't change without her */
const RC_OGRE=[[0,'17120a'],[20,'3c3320'],[37,'745e34'],[49,'987a3f'],[60,'b99851'],[66,'c7a75e'],[72,'d3b66c'],[100,'fff3d2']];
function ogreApply(){
  if (!doc) return; if (!sel){ toast('Сначала выдели кожу (или Ctrl+клик по её маске) — как для скрипта в Фотошопе',4000); return; }
  if (typeof settle==='function' && !settle()) return;
  const L=newAdj('gmap','Кожа Шрека'); L.adj.name='Кожа Шрека';
  L.adj.colorStops=RC_OGRE.map(([pos,h])=>({location:pos/100, midpoint:0.5, color:hexCol('#'+h)}));
  L.mask=newMask(L,true); insertLayer(L, doc.active+1); deselect(); thumbSoon(L); markDirty();
  toast('Готово: слой «Кожа Шрека». Силу — непрозрачностью слоя (обычно 70–100 %) или режимом «Цветность»',3800); }

/* a grey mask (white = shown) → Проявка's mask (white × alpha); used by «Правка словами» (js/ai.js) */
function maskGrayToAlpha(m){ const c=m.canvas, W=c.width, H=c.height, x=m.ctx, d=x.getImageData(0,0,W,H), p=d.data;
  for (let i=0;i<p.length;i+=4){ const v=Math.round((p[i]+p[i+1]+p[i+2])/3*p[i+3]/255); p[i]=p[i+1]=p[i+2]=255; p[i+3]=v; } x.putImageData(d,0,0); return m; }
