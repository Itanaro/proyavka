"use strict";
/* Проявка · js/docs.js — вкладки, окна, файлы и PSD, ПК-тексты, профиль, «Сдать кат», облачная папка, рефы, история, навигатор, островок. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ several open documents (tabs, like Photoshop) ============
   Each open document keeps its layers, selection, undo history and view in memory, so switching is a swap of a few
   references — no loading, no re-encoding. Leaving a document saves it in the background (only changed layers).
   Memory: the PC keeps everything up to a large budget; the iPad keeps the current document + 2 more, older ones are
   «parked» (saved and released — they reopen from storage on click, without their undo history). */
const TABS={ list:[], cur:null, saveQ:Promise.resolve() };
let TABS_SAVED=null; try{ TABS_SAVED=localStorage.getItem('proyavka.tabs'); }catch(_){} // read before the first document claims its tab
const IS_ELECTRON=/Electron\//.test(navigator.userAgent);
function tabState(){ return { sel, undo:undoStack, redo:redoStack, hb:histBytes, view:Object.assign({},view), lastDesel:typeof lastDesel!=='undefined'?lastDesel:null,
  depthMap:typeof depthMap!=='undefined'?depthMap:null, cloneSrc:typeof cloneSrc!=='undefined'?cloneSrc:null, dirty:dirtyDoc }; }
function tabsSaveBg(D){ // queued, so two saves never interleave
  TABS.saveQ=TABS.saveQ.then(async()=>{ try{ if (!D.pristine && (D.layers.some(L=>L.dirty||!L.saved) || D._metaDirty)) await autosave(true, D); }catch(e){ console.warn('tab save', e); } }); return TABS.saveQ; }
function tabsLeave(){ // the current document goes to the background
  const t=TABS.cur; if (!t || !doc || t.doc!==doc || t.stashed) return;
  t.st=tabState(); t.stashed=true; t.used=Date.now(); doc._metaDirty=dirtyDoc; tabsSaveBg(doc);
}
let refDocCur=null;
function tabsAdopt(){ // called from layersChanged: whatever document is current gets its tab
  if (!doc) return; homeHide(); if (refDocCur!==doc){ refDocCur=doc; setTimeout(refDocChanged,0); } if (TABS.cur && TABS.cur.doc===doc){ TABS.cur.stashed=false; return; }
  let t=TABS.list.find(x=>x.doc===doc) || TABS.list.find(x=>x.id===doc.id);
  if (!t){ t={id:doc.id}; const i=TABS.cur ? TABS.list.indexOf(TABS.cur)+1 : TABS.list.length; TABS.list.splice(i,0,t);
    // an untouched empty canvas is replaced by the opened file, like in Photoshop
    const p=TABS.cur; if (p && p.doc && p.doc.pristine && p.doc!==doc && TABS.list.length>1){ TABS.list.splice(TABS.list.indexOf(p),1); p.doc=null; p.st=null; } }
  Object.assign(t, {doc, id:doc.id, name:doc.name, parked:false, stashed:false, used:Date.now()}); TABS.cur=t;
  tabsRender(); tabsPersist(); setTimeout(tabsPark, 0);
}
function panelBusy(why){ // a panel with its own preview is open: it would break if the canvas changed under it
  if (!settle()) return true; // №189
  if (edge||harm||filt||mblur||gen||aip||(lift&&lift.open)||pup||crop||(typeof dep!=='undefined'&&dep)){ toast('Сначала закрой открытую панель'+(why?' — '+why:''),2400); return true; }
  if (typeof adjEdit!=='undefined' && adjEdit) adjClose();
  return false;
}

/* №98: an AI window with ready variants never blocks the work. Switching / closing the document, another panel, another AI tool
   or a layer operation keeps what is there: the variants are already layers («✓ Оставить» happens by itself);
   an empty window just closes. Only a running generation holds (Остановить — in the window). Enter = «Оставить». */
function aiSettle(quiet){
  const a=aip; if (!a) return true;
  if (a.busy){ toast(a.title+': ещё генерирую — подожди или нажми «Остановить»',2400); return false; }
  if (a.variants.length){ const n=a.vl ? [...a.vl.values()].filter(L=>doc && doc.layers.includes(L)).length : 1; aiDone(); if (!quiet) toast(a.title+': '+(n>1?'варианты остались слоями':'вариант остался слоем'),1800); }
  else aiCancel();
  return true; }
/* №189: the next action applies what is open — like Photoshop, no «✓» click first.
   Transform, Puppet, the fill bar with variants, the object move panel, a plain crop and the AI window are applied by
   whatever comes next (another tool, a menu, a layer operation, another AI tool, a document switch, a hotkey). Ctrl+Z undoes
   it like any step. What still holds: a running generation (Остановить) and the dialog-like panels with their own preview
   (filters, mask blur, harmonization, edge, depth) — in Photoshop those are modal windows too. soft: a tool switch —
   only what a tool switch would break (transform, puppet). */
function settle(soft){
  if (stroke || (typeof liqStroke!=='undefined' && liqStroke)) return false;
  if (xf){ xfApply(); if (xf) return false; }
  if (typeof pup!=='undefined' && pup){ pupApply(); if (pup) return false; }
  if (soft) return true;
  if (aip && !aiSettle()) return false;
  if (gen){ if (gen.busy){ toast('Генеративная заливка: ещё генерирую — подожди или нажми «Остановить»',2400); return false; }
    if (gen.variants.length && gen.layer && doc && doc.layers.includes(gen.layer)) genDone(true); else genCancel(); }
  if (typeof lift!=='undefined' && lift && lift.open && !lift.busy) objDone();
  if (typeof crop!=='undefined' && crop && !crop.detail){ const c=crop; if (doc && c.x<=0.5 && c.y<=0.5 && Math.abs(c.w-doc.w)<1 && Math.abs(c.h-doc.h)<1) cropClose(); else cropApply(); }
  return true; }
function tabBusy(){
  if (!settle()) return true; // №189
  if (edge||harm||filt||mblur||gen||aip||(lift&&lift.open)||pup||crop){ toast('Сначала закрой открытую панель — потом переключай документ',2400); return true; }
  return false;
}
async function tabSwitch(t){
  if (!t || t===TABS.cur || tabBusy()) return; pcAutoTick('leave').catch(()=>{}); docLeaveTransient();
  if (t.parked || !t.doc){ // parked: open from storage (restore stashes the current one itself)
    try{ localStorage.setItem('proyavka.booting','1'); }catch(_){}
    const ok=await restore(t.id); try{ localStorage.removeItem('proyavka.booting'); }catch(_){}
    if (!ok){ toast('Документ «'+(t.name||'')+'» не открылся — он удалён?',3000); TABS.list.splice(TABS.list.indexOf(t),1); tabsRender(); tabsPersist(); }
    return; }
  tabsLeave();
  if (dep) depthClose(); if (adjEdit) adjClose(); if (crit){ crit=null; $('#critbar').hidden=true; } if (wed){ wedClose(); wed=null; }
  if (typeof liq!=='undefined' && liq && typeof liqLeave==='function') liqLeave();
  const st=t.st||{}; doc=t.doc; docWake(doc); // №251: a sleeping tab — its pictures back into the video card
  sel=st.sel||null; undoStack=st.undo||[]; redoStack=st.redo||[]; histBytes=st.hb||0; if (st.view) view=Object.assign({},st.view);
  lastDesel=st.lastDesel||null; depthMap=st.depthMap||null; cloneSrc=st.cloneSrc||null; dirtyDoc=!!st.dirty; t.st=null;
  tapSess=null; wandCache=null; wandPrev=null; strokeCacheDrop(); liveCacheFree(); contentVer++; structVer++;
  TABS.cur=t; t.stashed=false; t.used=Date.now(); setCurDoc(doc.id);
  if (!st.view) fitView();
  layersChanged(); updateSelBar(); bumpContent(); requestRender(); renderOverlay(); tabsRender(); tabsPersist();
}
function tabNext(d){ const n=TABS.list.length; if (n<2) return; const i=TABS.list.indexOf(TABS.cur); tabSwitch(TABS.list[(i+d+n)%n]); }
async function tabClose(t){
  t=t||TABS.cur; if (!t) return;
  if (TABS.list.length<2 || !TABS.cur){ if (t===TABS.cur || !TABS.cur) closeToHome(); return; } // №86: the last one closes to the home screen
  if (t===TABS.cur){ if (tabBusy()) return; const i=TABS.list.indexOf(t); await tabSwitch(TABS.list[i+1]||TABS.list[i-1]); if (TABS.cur===t) return; }
  if (t.doc) await tabsSaveBg(t.doc);
  TABS.list.splice(TABS.list.indexOf(t),1); t.doc=null; t.st=null; tabsRender(); tabsPersist();
}
function tabMB(t){ const D=t.doc; if (!D) return 0; let n=0; for (const L of D.layers){ if (!isGroup(L) && L.kind!=='adj') n++; if (L.mask) n++; } return n*D.w*D.h*(D.bits===16?8:4)/1048576; }
async function tabsPark(){
  const live=TABS.list.filter(t=>t.doc && t!==TABS.cur).sort((a,b)=>(a.used||0)-(b.used||0));
  const maxN = IS_DESK ? 40 : 2, maxMB = IS_DESK ? 7000 : 600;
  let total=TABS.list.reduce((a,t)=>a+tabMB(t),0);
  while (live.length && (live.length>maxN || total>maxMB)){ const t=live.shift(); total-=tabMB(t); const D=t.doc;
    await tabsSaveBg(D); if (t.doc!==D || t===TABS.cur) continue; t.doc=null; t.st=null; t.parked=true; }
  tabsRender();
}
/* ============ №251 сон фоновых вкладок (видеопамять) ============
   Холст слоя в браузере живёт в видеокарте. Фоновая вкладка, которую не трогали несколько секунд, «засыпает»: её слои, маски,
   оригиналы смарт-объектов, выделение и слои из истории шагов копируются в оперативку, а холсты в видеокарте
   ужимаются до точки (картинка — ImageData в оперативке). История шагов, выделение и вид остаются — это не «парковка». Щелчок по вкладке будит её: копии ложатся обратно
   (доли секунды на большой кадр). Последняя покинутая вкладка не спит (туда-обратно между двумя кадрами — мгновенно), кроме тесноты
   в видеокарте (сторож №250). Перед сном — фоновое сохранение (оно читает холсты); сохранение спящего документа сначала его будит. */
const TSLEEP={ on:null, AFTER:6000, KEEP:1 }; // on: null — ПК да, айпад нет (там свой счёт памяти и парковка); тест ставит руками
const tsleepOn = () => TSLEEP.on===null ? IS_DESK : !!TSLEEP.on;
function docSleepCanvases(D, st){ const out=new Set(), add=c=>{ if (c && c.width>1 && c.height>1) out.add(c); };
  const lay=L=>{ if (!L) return; add(L.canvas); if (L.mask) add(L.mask.canvas); if (L.smart) add(L.smart.src); };
  for (const L of D.layers) lay(L);
  if (st){ if (st.sel) add(st.sel.mask);
    const walk=e=>{ if (!e) return; if (e.ls) e.ls.forEach(lay); if (e.cv) e.cv.forEach(add); if (e.es) e.es.forEach(walk); };
    (st.undo||[]).forEach(walk); (st.redo||[]).forEach(walk); }
  return [...out]; }
const docAsleep = D => !!(D && D._zz && D._zz.length);
function docWake(D){ const a=D && D._zz; if (!a) return 0; D._zz=null; const t0=performance.now();
  for (const c of a){ const z=c._zz; if (!z) continue; c._zz=null; c.width=z.width; c.height=z.height; ctx2(c).putImageData(z,0,0); }
  return performance.now()-t0; }
async function tabSleep(t, now){
  const D=t && t.doc; if (!tsleepOn() || !D || t===TABS.cur || D._zzBusy) return 0; D._zzBusy=true; let n=0; workMark('сон вкладки');
  try{ await tabsSaveBg(D); // the save reads the canvases — first it, then sleep
    const list=docSleepCanvases(D, t.st);
    for (const c of list){
      if (!now) await new Promise(r=>(window.requestIdleCallback||setTimeout)(r,{timeout:400}));
      if (t.doc!==D || t===TABS.cur || !t.stashed) break; // she came back meanwhile
      if (c._zz || c.width<=1) continue;
      // pixels as ImageData (plain RAM; a «read often» canvas still kept video memory in the test). Premultiplied → straight → premultiplied
      // is exact (tests/alisa.js «№251» checks it bit for bit, faint pixels too)
      c._zz=ctx2(c).getImageData(0,0,c.width,c.height,pxf(c)); c.width=c.height=1; (D._zz||(D._zz=[])).push(c); n++; }
  }catch(e){ console.warn('tab sleep', e); docWake(D); }
  finally{ D._zzBusy=false; }
  return n; }
async function tabsSleepTick(force){
  if (!tsleepOn() || TSLEEP.busy) return; TSLEEP.busy=true;
  try{ const now=Date.now(), bg=TABS.list.filter(t=>t.doc && t!==TABS.cur && t.stashed).sort((a,b)=>(b.used||0)-(a.used||0));
    for (let i=0;i<bg.length;i++){ const t=bg[i]; if (!force && (i<TSLEEP.KEEP || now-(t.used||0)<TSLEEP.AFTER)) continue;
      if (docSleepCanvases(t.doc, t.st).length) await tabSleep(t, force); } }
  finally{ TSLEEP.busy=false; } }
setInterval(()=>{ tabsSleepTick().catch(()=>{}); }, 3000);
function tabsPersist(){ try{ localStorage.setItem('proyavka.tabs', JSON.stringify({list:TABS.list.map(t=>({id:t.id, name:t.name})), cur:TABS.cur&&TABS.cur.id})); }catch(_){} }
async function tabsBoot(){ // documents that were open last time come back as tabs (they load on click)
  let j=null; try{ j=JSON.parse(TABS_SAVED||'null'); }catch(_){} if (!j || !Array.isArray(j.list)) return;
  const lib=libMine(await libGet()), ids=new Set(lib.map(e=>e.id)); // №87: only this account's documents come back as tabs
  for (const e of j.list){ if (!ids.has(e.id) || TABS.list.some(t=>t.id===e.id)) continue; { const le=lib.find(x=>x.id===e.id)||e; TABS.list.push({id:e.id, name:le.name, file:le.file||null, pc:le.pc?{path:le.pc}:null, parked:true}); } }
  const cur=TABS.cur; if (cur){ const order=j.list.map(e=>e.id); TABS.list.sort((a,b)=>{ const ia=order.indexOf(a.id), ib=order.indexOf(b.id); return (ia<0?1e9:ia)-(ib<0?1e9:ib); }); }
  tabsRender(); tabsPersist();
}
function tabsRender(){
  const box=$('#tabs'); if (!box) return; const show = TABS.list.length>0; // №162: on the iPad too — the ✕ closes to «Начало», the badge says where the document lives
  box.hidden=!show; if (!show){ tabsLayout(); return; } box.textContent='';
  for (const t of TABS.list){ const b=document.createElement('div'); b._tab=t; b.className='tab'+(t===TABS.cur?' on':'')+(t.parked||!t.doc?' parked':''); b.title=(t.name||'Без названия')+(t.parked?' · не в памяти, откроется с диска':'');
    const nm=document.createElement('span'); nm.className='tn'; nm.textContent=(t===TABS.cur&&doc?docLabel(doc):(t.file||t.name))||'Без названия';
    const x=document.createElement('button'); x.className='tx'; x.textContent='✕'; x.setAttribute('aria-label','Закрыть'); x.onclick=e=>{ e.stopPropagation(); tabClose(t); };
    const pcm=document.createElement('i'); pcMarkSet(pcm, t===TABS.cur&&doc ? doc.pc : t.doc ? t.doc.pc : t.pc);
    const um=document.createElement('b'); um.className='tm'; um.textContent='*'; um.title='Есть правки, которых нет в файле'; if (docMod(t===TABS.cur?doc:t.doc)) b.classList.add('mod'); saveCls(b, t===TABS.cur?doc:t.doc); // №261, №268
    b.append(pcm,nm,um,x); b.onclick=()=>tabSwitch(t); b.onauxclick=e=>{ if (e.button===1){ e.preventDefault(); tabClose(t); } }; box.append(b); }
  const plus=document.createElement('button'); plus.className='tplus'; plus.textContent='＋'; plus.title='Открыть ещё (можно сразу несколько файлов)'; plus.onclick=()=>openDialog(); box.append(plus);
  tabsLayout(); const on=box.querySelector('.tab.on'); if (on) on.scrollIntoView({block:'nearest', inline:'nearest'});
}
function airailLayout(){ const r=$('#airail'); if (!r) return; const st=$('#stage').getBoundingClientRect(), ly=$('#layers');
  const top = !ly.hidden ? ly.getBoundingClientRect().top-st.top : Math.max(8, $('#top').getBoundingClientRect().bottom-st.top+6);
  const right = !ly.hidden ? st.right-ly.getBoundingClientRect().left+8 : 10; r.style.top=top+'px'; r.style.right=right+'px'; try{ islandPlace(); }catch(_){} }
document.querySelectorAll('#airail [data-ai]').forEach(b=>b.onclick=()=>{ if (b.dataset.ai==='subject'){ $('#bSubject').click(); return; } if (b.dataset.ai==='soft'){ if (typeof filt!=='undefined' && filt && filt.kind==='soft') filtClose(); else filtOpen('soft'); return; } /* №260: «Софт-фокус» in place of «Расширить кадр» (that one stays in the AI menu); the second click closes it */ /* №210: «Выделить объект» instead of «Удалить фон» (that one stays in the AI menu) */ if (b.dataset.ai==='aiedit' && !$('#aiedit').hidden){ aeClose(); return; } /* №151: the second click hides the panel */ const m=$('#aimenu [data-a="'+b.dataset.ai+'"]'); if (m) m.click(); });
/* AI panel (Detail and the others) as a floating window next to the layers, like AI Edit: drag by the title, double click — back to its place */
function dockPlace(b){ if (!b || b.hidden) return; b.classList.add('dock');
  const st=$('#stage').getBoundingClientRect(), ly=$('#layers'), rr=$('#airail'); let w=Math.min(440, st.width-24), p=null; try{ p=JSON.parse(localStorage.getItem('proyavka.aidock')||'null'); }catch(e){}
  let x, y; if (p){ x=p.x; y=p.y; }
  else { const edge=(rr && rr.offsetParent ? rr.getBoundingClientRect().left : (!ly.hidden ? ly.getBoundingClientRect().left : st.right)) - st.left - 10; x=edge-w; y=Math.max(8, $('#status').getBoundingClientRect().bottom-st.top+10); }
  x=Math.max(8, Math.min(st.width-w-8, x)); y=Math.max(8, Math.min(st.height-160, y));
  ({x, y, w}=dockBesideAe(b, x, y, w, st));
  Object.assign(b.style,{left:x+'px', top:y+'px', bottom:'auto', right:'auto', transform:'none', width:w+'px', maxWidth:'none', maxHeight:(st.height-y-10)+'px'}); }
/* №178 the open AI Edit panel and a tool window (filters, corrections, Detail…) never lie on top of each other:
   the window stands next to AI Edit — to its left, or to its right if there is room, or narrower, or below it.
   When AI Edit closes or moves, the windows go back to their own place. */
function dockBesideAe(b, x, y, w, st){
  const ae=$('#aiedit'); if (!ae || ae.hidden || b===ae) return {x, y, w};
  const a=ae.getBoundingClientRect(), ax=a.left-st.left, ay=a.top-st.top, aw=a.width, ah=a.height, H=Math.min(b.scrollHeight||300, st.height-y-10), gap=10;
  if (!(x < ax+aw && x+w > ax && y < ay+ah && y+H > ay)) return {x, y, w};
  if (ax-w-gap >= 8) return {x:ax-w-gap, y, w};
  if (ax+aw+gap+w <= st.width-8) return {x:ax+aw+gap, y, w};
  if (ax-gap-8 >= 300) return {x:8, y, w:ax-gap-8};
  if (st.width-(ax+aw+gap)-8 >= 300) return {x:ax+aw+gap, y, w:st.width-(ax+aw+gap)-8};
  if (ay+ah+gap+200 <= st.height) return {x, y:ay+ah+gap, w};
  return {x, y, w}; }
function redockAll(){ for (const b of document.querySelectorAll('#stage .fbar.dock')) if (!b.hidden) dockPlace(b); }
function aiDockPlace(){ dockPlace($('#aibar')); dockPlace($('#critbar')); dockPlace($('#wedbar')); dockPlace($('#idbar')); if (typeof crop!=='undefined' && crop && crop.detail) dockPlace($('#cropbar')); }
function undock(b){ if (!b) return; b.classList.remove('dock'); for (const k of ['left','top','bottom','right','transform','width','maxWidth','maxHeight']) b.style[k]=''; }
for (const id of ['#aibar','#critbar','#cropbar']) (function(){ const b=$(id); if (!b) return; let d=null;
  b.addEventListener('pointerdown', e=>{ const h=e.target.closest('.eh'); if (!b.classList.contains('dock') || !h || e.target.closest('button,input,select,textarea')) return; const r=b.getBoundingClientRect(), st=$('#stage').getBoundingClientRect();
    d={id:e.pointerId, dx:e.clientX-r.left, dy:e.clientY-r.top, st}; try{ b.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
  b.addEventListener('pointermove', e=>{ if (!d || e.pointerId!==d.id) return; const x=e.clientX-d.st.left-d.dx, y=e.clientY-d.st.top-d.dy;
    if (!b.classList.contains('dock')) return; try{ localStorage.setItem('proyavka.aidock', JSON.stringify({x,y})); }catch(_){} dockPlace(b); });
  const up=e=>{ if (d && e.pointerId===d.id) d=null; }; b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  b.addEventListener('dblclick', e=>{ if (!b.classList.contains('dock') || !e.target.closest('.eh') || e.target.closest('button')) return; try{ localStorage.removeItem('proyavka.aidock'); }catch(_){} dockPlace(b); }); })();
addEventListener('resize', ()=>setTimeout(aiDockPlace,60));
{ const ids=['#adjbar','#harmbar','#filtbar','#genbar','#objbar','#depthbar','#edgebar','#pupbar'], mo=new MutationObserver(ms=>{ for (const m of ms){ const b=m.target; if (!b.hidden) dockPlace(b); } });
  for (const id of ids){ const b=$(id); if (!b) continue; mo.observe(b,{attributes:true, attributeFilter:['hidden']});
    let d=null; b.addEventListener('pointerdown', e=>{ const h=e.target.closest('.eh'); if (!h || e.target.closest('button,input,select,textarea')) return; const r=b.getBoundingClientRect(), st=$('#stage').getBoundingClientRect(); d={id:e.pointerId, dx:e.clientX-r.left, dy:e.clientY-r.top, st}; try{ b.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
    b.addEventListener('pointermove', e=>{ if (!d || e.pointerId!==d.id) return; try{ localStorage.setItem('proyavka.aidock', JSON.stringify({x:e.clientX-d.st.left-d.dx, y:e.clientY-d.st.top-d.dy})); }catch(_){} dockPlace(b); });
    const up=e=>{ if (d && e.pointerId===d.id) d=null; }; b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); } }
function tabsLayout(){ // №97: tabs + counters sit in the second row of the top bar; this only keeps the offsets in sync
  const row=$('#topRow'), box=$('#tabs'), stt=$('#status'); if (!box) return;
  if (row && box.parentNode!==row){ row.append(box, stt); }
  for (const e of [box, stt]) for (const k of ['top','left','right','bottom']) e.style[k]='';
  const app=$('#app').getBoundingClientRect(), tb=$('#top').getBoundingClientRect();
  document.documentElement.style.setProperty('--top-b', Math.round(tb.bottom-app.top)+'px');
  airailLayout(); }
setTimeout(tabsLayout,0);
window.addEventListener('resize', ()=>setTimeout(tabsLayout,50));
// drop several pictures onto the tab strip — each opens as its own document
(function(){ const box=$('#tabs'); if (!box) return;
  box.addEventListener('dragover', e=>{ e.preventDefault(); e.stopPropagation(); box.classList.add('drop'); });
  box.addEventListener('dragleave', ()=>box.classList.remove('drop'));
  box.addEventListener('drop', async e=>{ e.preventDefault(); e.stopPropagation(); box.classList.remove('drop'); const fs=await dropFiles(e); if (fs.length) openFilesAsDocs(fs); });
})();
/* №127: files dropped from Explorer keep their place on disk (like Ctrl+O): Ctrl+S writes back into them,
   «Сохранить как» opens in their folder. The handles must be asked for inside the drop event, before any await. */
async function dropFiles(e){
  const dt=e.dataTransfer; if (!dt) return [];
  const plain=[...(dt.files||[])], items=[...(dt.items||[])].filter(i=>i.kind==='file');
  let hp=[]; try{ if (items.length && items[0].getAsFileSystemHandle) hp=items.map(i=>i.getAsFileSystemHandle()); }catch(_){ hp=[]; }
  if (!hp.length) return plain;
  const out=[]; for (let k=0;k<hp.length;k++){ try{ const h=await hp[k]; if (h && h.kind==='file'){ const f=await h.getFile(); f._h=h; out.push(f); continue; } }catch(_){} if (plain[k]) out.push(plain[k]); }
  return out.length ? out : plain; }
async function openFilesAsDocs(files){
  if (!settle()) return;
  let n=0;
  for (const f of files){
    if (f._h){ const t=await tabWithFile(f._h); if (t){ busy(false); if (t!==TABS.cur) await tabSwitch(t); toast(f.name+' уже открыт — переключила на него',2200); continue; } }
    busy(true,'Открываю '+f.name+(files.length>1?' ('+(n+1)+' из '+files.length+')':'')+'…'); await nextFrame();
    try{
      if (/\.psd$/i.test(f.name)) await openPsd(f);
      else if (/^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|heic)$/i.test(f.name)){ const im=await loadImage(f); createDoc(im.naturalWidth, im.naturalHeight, f.name.replace(/\.[^.]+$/,'')); doc.layers[0].ctx.clearRect(0,0,doc.w,doc.h); doc.layers[0].ctx.drawImage(im,0,0); doc.layers[0].name=f.name;
        doc.layers.length=1; doc.active=0; clearHistory(); } // №127: like Photoshop — an opened picture is one layer, no empty one on top
      else continue;
      if (f._h) docBindFile(doc, f._h);
      if (f._pc){ catsBind(doc, f._pc, f.name); doc.pcDirty=false; } // №132
      layersChanged(); requestRender(); markDirty(); doc.unsaved=!!f._clip; if (!f._clip && (f._h||f._pc) && !doc._iccConv){ doc.fileChN=doc.chN; doc.fileT=f.lastModified; } n++; // №238: opened from a file — nothing to lose until the first edit
    }catch(err){ console.error(err); toast('Не открылся '+f.name+': '+(err.message==='mem'?'не хватает памяти':'формат не прочитался'),4000); }
  }
  busy(false); if (n>1) toast('Открыто документов: '+n+' — они во вкладках сверху',2600); else if (n===1) toast('Открыт '+files[files.length-1].name,1600);
}

/* ============ dialogs ============ */
function dialog(html, buttons, opt={}){
  const s=document.createElement('div'); s.className='scrim'; const d=document.createElement('div'); d.className='dlg'+(opt.list?' narrow':''); d.innerHTML=html;
  const a=document.createElement('div'); a.className='actions'+(opt.list?' list':'');
  for (const [label,fn,pri,desc] of buttons){ const b=document.createElement('button'); b.textContent=label; if(pri) b.className=pri===true?'pri':pri;
    if (desc){ const sm=document.createElement('small'); sm.textContent=desc; b.append(sm); } b.onclick=()=>{ const keep = fn && fn(d)===false; if(!keep) s.remove(); }; a.append(b); }
  d.append(a); s.append(d); s.addEventListener('pointerdown',e=>{ if(e.target===s) s.remove(); }); $('#app').append(s); return d;
}
function showHelpPad(){
  dialog(`<h3>Жесты и клавиши</h3><p>Карандаш рисует, пальцы управляют холстом. Палец по умолчанию не рисует, так что ладонь можно класть на экран.</p>
  <dl class="gest">
   <dt>Карандаш</dt><dd>Рисует с нажимом. Если поднести его к экрану не касаясь, покажется размер кисти.</dd>
   <dt>1 палец, тянуть</dt><dd>Двигать холст.</dd>
   <dt>1 палец, удерживать</dt><dd>Пипетка как в Procreate: кольцо вокруг пальца, верх — новый цвет, низ — текущий. Веди, отпусти — цвет взят.</dd>
   <dt>Карандаш, задержать на месте</dt><dd>В кисти и ластике: подержи карандаш неподвижно ~0.5 с — включится та же пипетка (выключается в меню «Файл»).</dd>
   <dt>2 пальца</dt><dd>Щипок — масштаб, поворот, сдвиг. Поворот прилипает к нулю.</dd>
   <dt>Навигатор</dt><dd>Кнопка «Навигатор» на Островке (на ПК — «Просмотр → Навигатор»): окошко со всей картиной и рамкой. Тяни рамку карандашом — холст едет следом, масштаб не меняется; тапни мимо рамки — переедет туда. Кнопка Островка «Рука» — один раз потянуть холст карандашом, потом инструмент снова твой.</dd>
   <dt>Обзор (по желанию)</dt><dd>Можно поставить на Островок кнопку «Обзор»: удержи кнопку Островка и выбери плитку «Обзор». Нажала — видна вся картина с рамкой; тяни рамку карандашом, отпустишь — масштаб вернётся уже туда. Обычно удобнее Навигатор.</dd>
   <dt>2 пальца, тап</dt><dd>Отменить.</dd>
   <dt>3 пальца, тап</dt><dd>Вернуть то, что отменила двумя пальцами.</dd>
   <dt>4 пальца, тап</dt><dd>Спрятать или вернуть интерфейс.</dd>
   <dt>Инструменты слева</dt><dd>Похожие собраны в группы: рисование, выделение, умное выделение, ретушь, тон, трансформ и деформация (трансформ, марионетка, пластика). Тап по группе берёт последний инструмент из неё, повторный тап или удержание открывает список.</dd>
   <dt>Удаление · нейросеть (Shift+J)</dt><dd>Закрась карандашом лишний объект или мусор и отпусти — нейросеть прямо на iPad дорисует фон. Первый раз скачивается модель ~28 МБ, дальше работает без интернета. Для выделения — кнопка «✦ Убрать» на панели выделения: берёт всё видимое, заплатка ложится слоем «✦ Убрано» на самый верх, исходники целы — можно убирать подряд, ничего не переключая.</dd>
   <dt>Точечная восстанавливающая кисть (J)</dt><dd>Без источника: мажь по пятну, пылинке, прыщику — заполнится текстурой вокруг. Быстро и без нейросети.</dd>
   <dt>Осветление (O), затемнение, губка, размытие, резкость, палец</dt><dd>Группа «Тон и резкость». Работают кистью, мазки накапливаются — прошёл ещё раз, эффект сильнее. Осветление и затемнение: диапазон Тени / Средние / Света, «Экспозиция», «Сохранять цвет» (без пересвета и грязи). «＋ Серый слой» — неразрушающий вариант: слой 50% серого в «Мягком свете»; на нём осветление рисует светлым, затемнение — тёмным, картинка не трогается, а слабить можно прозрачностью слоя. Губка: «Приглушить» / «Насытить» — насыщенность под кистью; «Беречь яркие» не даёт пересытить и так яркие цвета. Палец размазывает, «Сила» — как далеко тянется краска. «Все слои» — берёт видимую картинку со всех слоёв и кладёт результат на текущий слой: удобно на пустом слое сверху.</dd>
   <dt>Глубина</dt><dd>«Фильтр → Глубина…». Нейросеть прямо на iPad строит карту глубины (первый раз скачает модель ~27 МБ). «Выделение» — тап по объекту выделяет всё на его глубине, «Ближе» / «Дальше» расширяют диапазон. «Дымка» — новый слой цвета кисти с маской по глубине: чем дальше, тем гуще. «Размытие» — тап по тому, что должно остаться резким; дальнее и ближнее размоется, результат ложится новым слоем сверху. «Карта» — показать саму карту глубины.</dd>
   <dt>Размытие / резкость слоя</dt><dd>«Фильтр» в верхней панели (справа от «Изображение»; и «⋯» в слоях): пластика (как в Фотошопе, Ctrl+Shift+X), размытие объектива (блики раскрываются в боке, форма диафрагмы — круг или лепестки, зерно, чтобы размытое не выглядело пластиком), размытие по Гауссу или контурная резкость (сила, радиус, порог) на весь активный слой. «Софт-фокус» — мягкое свечение поверх резкой картинки, как диффузионный фильтр на объективе: мягкость, радиус, сияние светлых мест, плюс температура, оттенок, насыщенность и очень мягкая виньетка — затемнение краёв кадра к углам, чтобы увести взгляд в центр (кнопка «Только цвет» оставляет цветокоррекцию и виньетку); настройки запоминаются. «Резкость · экшен» (на ПК — F3) — как экшен «Резкость» в Фотошопе: копия слоя с Цветовым контрастом 1 px в «Перекрытии», в своей группе «Резкость» на 70 % (контраст чуть сильнее экшена; до 100 % — запас); сила — непрозрачностью группы, где не надо — маской. Если есть выделение — только на выделенное, с мягким краем. Пока двигаешь ползунки — видно сразу; «Применить» — одна отмена.</dd>
   <dt>Копирайт</dt><dd>«Фильтр → Копирайт: текст или PNG…» — один раз: подпись буквами (ник в Телеграме, шрифт, цвет) или свой PNG, место в кадре, размер и непрозрачность (по умолчанию 50 %). Дальше «Фильтр → Копирайт на арт» — одним нажатием слой «Копирайт» поверх всего; нажала ещё раз — прежний заменится, не задвоится. Подвинуть — как обычный слой.</dd>
   <dt>Корректирующие слои</dt><dd>Панель слоёв → «+ Корректирующий слой»: кривые, уровни, цветовой тон / насыщенность, цветовой баланс. Меняют всё, что под ними, не трогая пиксели; настройки можно поменять в любой момент — тап по значку слоя. Кисть и ластик на таком слое рисуют его маску. «Только на слой ниже» — эффект только на слой прямо под ним (как обтравочная маска). Внутри группы с обычным наложением действует только на группу. «Слить вниз» впечатывает коррекцию в слой. В PSD уходят настоящими корректирующими слоями. Кривые: тап по линии — новая точка, тянуть — двигать, утащить за край — удалить.</dd>
   <dt>Гармонизация</dt><dd>Панель слоёв → «Гармонизация — цвет под фон». Подгоняет свет и цвет вставленного фрагмента под то, что под ним, как гармонизация в фотошопе. Без выделения берётся весь слой, с выделением — только выделенное (подойдёт и для склеенной картинки). «Ориентир»: «Вокруг» — смотрит на полосу фона вокруг фрагмента, «Весь фон» — на всю картинку под слоем. «Свет» и «Цвет» — что именно подгонять, «Насыщенность» — добавить или убрать сочности после подгонки.</dd>
   <dt>Заплатка (Shift+J)</dt><dd>Обведи дефект (или выдели любым инструментом), потом потяни выделение на чистое место и отпусти — дефект заменится текстурой оттуда, а цвет и свет подстроятся под окружение.</dd>
   <dt>Штамп (S) и восстанавливающая кисть (Shift+J)</dt><dd>Источник — кружок на холсте: перетащи его карандашом на чистое место (рядом появится лупа), потом рисуй. Ещё можно тапнуть пальцем или Alt + клик. Штамп копирует как есть, восстанавливающая кисть ещё и подгоняет цвет и свет под место. «Выровнять» — источник едет вместе с кистью между мазками. На клавиатуре источник — Alt + клик.</dd>
   <dt>Снять выделение</dt><dd>Тап одним пальцем по холсту, тап карандашом мимо картинки (в инструментах выделения), кнопка ✕ рядом со стрелками отмены вверху или ⌘D.</dd>
   <dt>Край выделения</dt><dd>Кнопка «Край…» на панели выделения: сгладить, растушевать, сузить или расширить. Красным подсвечено то, что не попадёт в выделение. Enter — применить, Esc — отмена.</dd>
   <dt>Волшебная палочка (W)</dt><dd>Тап выделяет похожий цвет. Не отпуская, тяни вбок — вправо допуск больше, влево меньше, подсветка показывает результат. «Все слои» берёт цвет со всего коллажа, «Слой» — с выбранного слоя или группы.</dd>
   <dt>Тап по масштабу</dt><dd>Плашка внизу слева: вписать холст и сбросить поворот.</dd>
   <dt>Картинка слоем</dt><dd>Перетащи фото из «Фото» или «Файлов» прямо на холст (Split View или Slide Over), либо вставь из буфера. Ложится смарт-объектом.</dd>
   <dt>Смарт-объекты</dt><dd>Слой помнит оригинал: трансформ (⌘T) всегда считается от него — уменьшай и увеличивай без мыла. «⋯» под слоями → «Преобразовать в смарт-объект» (группа сведётся в один), «Заменить содержимое…» (новая картинка в ту же рамку), «Растрировать». Рисовать по смарт-объекту нельзя — только маску. В миниатюре — значок-файлик. В PSD уходит настоящим смарт-объектом.</dd>
   <dt>Кадрирование, размер</dt><dd>Меню ☰ → «Кадрировать», «Размер изображения», «Размер холста» — как в фотошопе. Кадрирование: тяни углы рамки карандашом, «Кадрировать» — применить. Увеличение с сохранением деталей идёт через ИИ на компьютере, без него — чёткий Lanczos.</dd>
   <dt>✦ SD-ретушь</dt><dd>«ИИ → SD-ретушь»: выделенный участок сразу уходит в Automatic1111 на компьютере — как F2 в Фотошопе, с теми же настройками ретуши кожи и промптом из плагина SD Inpaint. Результат — слоем с маской, пока считается — работай дальше.</dd>
   <dt>Марионеточная деформация (P)</dt><dd>Группа «Трансформ и деформация» слева, Трансформ → «Марионетка» или клавиша P. На слой (или выделенную часть) ложится сетка; тап карандашом ставит булавку, тяни — изображение гнётся вслед, остальное держат другие булавки. «Жёстко / Обычно / Искажение» — насколько части тянутся. «Вперёд / Назад» — что окажется сверху при наложении. Enter / «Применить» — одна отмена.</dd>
   <dt>Маска</dt><dd>Кисть скрывает, ластик возвращает. Выбор между слоем и маской — тап по миниатюре. Кнопка маски внизу панели слоёв (или «⋯»): «Размытие маски…» — растушевать край, радиус в пикселях, видно сразу (с выделением — только в нём); «Применить к слою» — скрытое стирается со слоя, маска исчезает. Цепочка между миниатюрами слоя и маски — как в Фотошопе: сцеплены — двигаются и трансформируются вместе; тап по цепочке расцепляет — тогда выбери миниатюру маски и двигай одну маску (⌘T или ⌘+перетаскивание), слой стоит на месте.</dd>
   <dt>Слои</dt><dd>Двойной тап по имени — переименовать. Слой в другой кадр: удержи слой и тяни на вкладку — ляжет копия, с маской и настройками; задержись на вкладке — она откроется, и можно выбрать место в списке. «⋯» под списком — выше / ниже, слить видимые, размытие, очистить.</dd>
   <dt>Полоса ИИ</dt><dd>Капсула слева от слоёв: Вписать в сцену, Софт-фокус, Доводка, Арт-директор, AI Edit, Выделить объект, Реф с позы («Расширить кадр» и «Удалить фон» — в меню «ИИ»). Окна ИИ тянутся за заголовок, двойной тап — на место, «?» — подсказки.</dd>
   <dt>✦ Правка словами</dt><dd>«ИИ → Правка словами»: пишешь, каким сделать кадр («вечер, тёплый свет из окна»), — сверху появляется группа «✦ …» из обычных слоёв (кривые, баланс, свет и тени с масками, свечение). Всё правится руками; новые слова («теплее») переделывают ту же группу.</dd>
   <dt>Тёмная кожа</dt><dd>«Фильтр → Тёмная кожа»: твой скрипт «Кожа VEAS» из Фотошопа. Выдели кожу героини (без волос и партнёра) — выделение станет маской группы «Тёмная кожа», внутри Кривые и Цветовой баланс. Сила — непрозрачность группы, край — кистью по её маске.</dd>
   <dt>Кожа Шрека</dt><dd>«Фильтр → Кожа Шрека»: твой скрипт «Кожа Фионы» из Фотошопа. Выдели кожу — сверху ляжет слой «Карта градиента» с маской по выделению. Сила — непрозрачность слоя (обычно 70–100 %) или режим «Цветность», край — кистью по маске, цвета — в окне слоя.</dd>
   <dt>✦ Доводка</dt><dd>Рамка родных для модели пропорций → «Дальше» → кусок в полном разрешении модели ложится слоем на место. Промпт, рефы, шаблоны, модель, разрешение; каждый вариант — своим слоем.</dd>
   <dt>✦ Реф с позы</dt><dd>Скетчевые болванки персонажа на белом с той же позой и ракурсом (Banana 2.1, 1K). Масштаб не меняется; с выделением — только выделенное.</dd>
   <dt>Безопасная зона</dt><dd>Кнопка «▯ 900» у счётчиков: слой-разметка 900 из 1500 рабочей ширины ката по центру; тап — спрятать / показать.</dd>
   <dt>Оформление</dt><dd>Меню ☰ → «Оформление»: темы Ночь, Облачко, Луч, Графит и цвет фона вокруг холста.</dd>
   <dt>Закрыть документ</dt><dd>Меню ☰ → «Закрыть документ». Последний закрывается в экран «Начало» с недавними файлами.</dd>
  </dl>
  <p class="kbd">На ПК: колёсико — масштаб, Alt+колёсико — поворот, Shift+колёсико — сдвиг вбок, пробел или средняя кнопка + тянуть — двигать холст, зажатый Alt — пипетка, ⌘/Ctrl+0 — вписать, Ctrl+1 — 100%.</p>
  <p class="kbd">С клавиатурой: B кисть · E ластик · L лассо · M прямоугольник · V трансформ · I пипетка · [ ] размер · ⌘Z / ⇧⌘Z · ⌘C / ⌘V · ⌘D снять выделение · ⇧⌘I инвертировать выделение · ⌘I инвертировать маску · ⌘T трансформ · ⌘R линейки · стрелки — сдвиг выделения · Enter применить · Esc отмена</p>`,
  [['Понятно', ()=>{ try{localStorage.setItem('kadr.help','1');}catch(e){} }, true]]);
}
const HELP_PC_TOOLS=[["Файл и экран «Начало»", "Открытый файл запоминается: Ctrl+S пишет прямо в него, в фоне — можно рисовать дальше: звёздочка у имени мерцает, пока пишется, потом на секунду галочка. PNG или JPG, в котором появились слои, Ctrl+S не сплющивает — предложит сохранить PSD рядом, и дальше рабочим будет PSD. Имя во вкладке и вверху — с расширением. Закрыл последний документ — экран «Начало»: недавние файлы этого компьютера, новый, открыть, все документы."], ["Оформление", "«Файл → Оформление»: темы интерфейса Ночь, Облачко, Луч, Графит (прежняя, нейтральная). Фон вокруг холста от темы не зависит: там же или правым кликом мимо картинки — по умолчанию, чёрный, серые или свой цвет."], ["Безопасная зона и линейки", "Кнопка «▯ 900» у счётчиков вверху слева (и «Просмотр → Безопасная зона»): слой-разметка сверху — 900 px из 1500 рабочей ширины ката по центру (на 3000 px — 1800). Та же кнопка прячет и показывает; удалила слой — нарисует заново. Линейки в px — полосы вдоль верхней и левой панели, Ctrl+R."], ["Меню «Изображение»", "Сверху рядом с «ИИ»: кадрирование, размер изображения и холста, расширение кадра, Доводка, трансформ, марионетка, удаление фона, копия видимого, слить видимые, смарт-объект. Безопасная зона, линейки, Навигатор и второй экран — в меню «Просмотр» справа от «Фильтр». Внизу меню — размер, ppi и размер отпечатка. Клик по размеру в строке состояния (слева сверху) тоже открывает «Размер изображения». Кнопка кадрирования есть и на панели инструментов — под группой трансформа."],["Кадрирование (C)", "Рамка с затемнением снаружи и сеткой третей. Тяни углы и стороны, внутри — двигать, снаружи — новая рамка, Shift держит пропорции. Пропорции: свободно, оригинал, 1:1, 4:5, 3:2, 16:9, 9:16, «Повернуть рамку». Рамка может выйти за картинку — холст вырастет (новое поле прозрачное). Enter — кадрировать, Esc — отмена; одна отмена Ctrl+Z."],["Размер изображения (Ctrl+Alt+I)", "Как в фотошопе: ширина/высота в пикселях или процентах, разрешение ppi и размер отпечатка в см. «Сохранение деталей · ИИ» увеличивает через Real-ESRGAN в Automatic1111 на компьютере — новые детали вместо мыла; без компьютера — Lanczos (резкий, без ступенек). Для уменьшения — «Бикубическая, чётче». Маски и прозрачность масштабируются отдельно и чисто. Без «Менять пиксели» меняется только ppi."],["Размер холста (Ctrl+Alt+C)", "Картинка не масштабируется: холст растёт или обрезается вокруг привязки (сетка 3×3). «Относительно» — сколько добавить. Новое поле — прозрачное или залито цветом на нижнем слое; маски в новом поле открыты."],["Инструменты слева", "Похожие собраны в группы: рисование, выделение, умное выделение и глубина, ретушь, тон, трансформ и деформация (трансформ, марионетка, пластика). Клик по группе берёт последний инструмент из неё, повторный клик или удержание открывает список."], ["Удаление · нейросеть (Shift+J)", "Закрась лишний объект или мусор и отпусти — нейросеть дорисует фон (на ПК — на видеокарте, через мост). Для выделения — «✦ Убрать» на нижней панели: берёт всё видимое (как «Образец со всех слоёв»), заплатка ложится на слой «✦ Убрано» на самом верху, исходники не трогаются, активный слой не меняется — можно убирать подряд, ничего не переключая. Пока считается, выделенное мигает красным, экран не затемняется."], ["Точечная восстанавливающая кисть (J)", "Без источника: мажь по пятну, пылинке, прыщику — заполнится текстурой вокруг. Быстро и без нейросети."], ["Осветление (O), затемнение, губка, размытие, резкость, палец", "Группа «Тон и резкость». Работают кистью, мазки накапливаются — прошёл ещё раз, эффект сильнее. Осветление и затемнение: диапазон Тени / Средние / Света, «Экспозиция», «Сохранять цвет» (без пересвета и грязи). «＋ Серый слой» — неразрушающий вариант: слой 50% серого в «Мягком свете»; на нём осветление рисует светлым, затемнение — тёмным, картинка не трогается, а слабить можно прозрачностью слоя. Губка: «Приглушить» / «Насытить» — насыщенность под кистью; «Беречь яркие» не даёт пересытить и так яркие цвета. Палец размазывает, «Сила» — как далеко тянется краска. «Все слои» — берёт видимую картинку со всех слоёв и кладёт результат на текущий слой: удобно на пустом слое сверху."], ["Глубина", "«Фильтр → Глубина…». Нейросеть на ПК через мост (или в браузере) строит карту глубины (первый раз скачает модель ~27 МБ). «Выделение» — клик по объекту выделяет всё на его глубине, «Ближе» / «Дальше» расширяют диапазон. «Дымка» — новый слой цвета кисти с маской по глубине: чем дальше, тем гуще. «Размытие» — клик по тому, что должно остаться резким; дальнее и ближнее размоется, результат ложится новым слоем сверху. «Карта» — показать саму карту глубины."], ["Размытие / резкость слоя", "«Фильтр» в верхней панели (справа от «Изображение»; и «⋯» в слоях): пластика (как в Фотошопе, Ctrl+Shift+X), размытие объектива (блики раскрываются в боке, форма диафрагмы — круг или лепестки, зерно, чтобы размытое не выглядело пластиком), размытие по Гауссу или контурная резкость (сила, радиус, порог) на весь активный слой. «Софт-фокус» — мягкое свечение поверх резкой картинки, как диффузионный фильтр на объективе: мягкость, радиус, сияние светлых мест, плюс температура, оттенок, насыщенность и очень мягкая виньетка — затемнение краёв кадра к углам, чтобы увести взгляд в центр (кнопка «Только цвет» оставляет цветокоррекцию и виньетку); настройки запоминаются. «Резкость · экшен» (на ПК — F3) — как экшен «Резкость» в Фотошопе: копия слоя с Цветовым контрастом 1 px в «Перекрытии», в своей группе «Резкость» на 70 % (контраст чуть сильнее экшена; до 100 % — запас); сила — непрозрачностью группы, где не надо — маской. Если есть выделение — только на выделенное, с мягким краем. Пока двигаешь ползунки — видно сразу; «Применить» — одна отмена."], ["Копирайт", "«Фильтр → Копирайт: текст или PNG…» — один раз: подпись буквами (ник в Телеграме, шрифт, цвет) или свой PNG, место в кадре, размер и непрозрачность (по умолчанию 50 %). Дальше «Фильтр → Копирайт на арт» — одним кликом слой «Копирайт» поверх всего; ещё раз — прежний заменится, не задвоится. Подвинуть — как обычный слой (V)."], ["Корректирующие слои", "Панель слоёв → «+ Корректирующий слой»: кривые, уровни, цветовой тон / насыщенность, цветовой баланс. Меняют всё, что под ними, не трогая пиксели; настройки можно поменять в любой момент — клик по значку слоя. Кисть и ластик на таком слое рисуют его маску. «Только на слой ниже» — эффект только на слой прямо под ним (как обтравочная маска). Внутри группы с обычным наложением действует только на группу. «Слить вниз» впечатывает коррекцию в слой. В PSD уходят настоящими корректирующими слоями. Кривые: клик по линии — новая точка, тянуть — двигать, утащить за край — удалить."], ["Гармонизация", "Панель слоёв → «Гармонизация — цвет под фон». Подгоняет свет и цвет вставленного фрагмента под то, что под ним, как гармонизация в фотошопе. Без выделения берётся весь слой, с выделением — только выделенное (подойдёт и для склеенной картинки). «Ориентир»: «Вокруг» — смотрит на полосу фона вокруг фрагмента, «Весь фон» — на всю картинку под слоем. «Свет» и «Цвет» — что именно подгонять, «Насыщенность» — добавить или убрать сочности после подгонки."], ["Заплатка (Shift+J)", "Обведи дефект (или выдели любым инструментом), потом потяни выделение на чистое место и отпусти — дефект заменится текстурой оттуда, а цвет и свет подстроятся под окружение."], ["Штамп (S) и восстанавливающая кисть (Shift+J)", "Источник — кружок на холсте: перетащи его на чистое место (рядом появится лупа) или Alt + клик, потом рисуй. Штамп копирует как есть, восстанавливающая кисть ещё и подгоняет цвет и свет под место. «Выровнять» — источник едет вместе с кистью между мазками."], ["Снять выделение", "Ctrl+D, кнопка ✕ вверху или клик мимо картинки в инструментах выделения."], ["Край выделения", "Кнопка «Край…» на панели выделения: сгладить, растушевать, сузить или расширить. Красным подсвечено то, что не попадёт в выделение. Enter — применить, Esc — отмена."], ["Волшебная палочка (W)", "Клик выделяет похожий цвет. Не отпуская, тяни вбок — вправо допуск больше, влево меньше, подсветка показывает результат. «Все слои» берёт цвет со всего коллажа, «Слой» — с выбранного слоя или группы."], ["Картинка слоем", "Перетащи файл в окно или вставь из буфера (Ctrl+V) — ляжет смарт-объектом."], ["Смарт-объекты", "Слой помнит оригинал: Ctrl+T всегда считается от него — уменьшай и увеличивай без мыла. Правый клик по слою (или «⋯», «Изображение»): «Преобразовать в смарт-объект» (несколько слоёв или группа сведутся в один), «Заменить содержимое…» — новая картинка или PSD в ту же рамку, «Растрировать». Рисовать по смарт-объекту нельзя, маска — можно; фильтр или другая правка пикселей растрирует его (Ctrl+Z вернёт). Значок-файлик в миниатюре. В PSD — настоящий смарт-объект; смарт-объекты из Фотошопа со встроенной картинкой открываются смарт-объектами (со смарт-фильтрами, деформацией или перспективой — пикселями)."], ["Марионеточная деформация (P)", "Группа «Трансформ и деформация» слева, Трансформ → «Марионетка» или клавиша P. На слой (или выделенную часть) ложится сетка; клик ставит булавку, тяни — изображение гнётся, остальное держат другие булавки. Alt+клик по булавке или Delete — убрать. «Жёстко / Обычно / Искажение» — насколько части тянутся; «Вперёд / Назад» — что сверху при наложении. Enter — применить, Esc — отмена."], ["Маска", "Кисть скрывает, ластик возвращает. Выбор между слоем и маской — клик по миниатюре. Правый клик по маске (как в Фотошопе): «Размытие маски…» — растушевать край, радиус в пикселях ползунком или числом, видно сразу, с выделением — только в нём, Enter — применить; «Применить к слою» — скрытое стирается со слоя; «Удалить маску». Размытие по Гауссу при выбранной маске размывает маску. Цепочка между миниатюрами слоя и маски — как в Фотошопе: сцеплены — двигаются и трансформируются вместе; щелчок по цепочке расцепляет — тогда выбери миниатюру маски и двигай одну маску (Ctrl+T или Ctrl+перетаскивание), слой стоит на месте."], ["Вырезать (Ctrl+X)", "Как в Фотошопе: выделенное уходит в буфер и стирается со слоя; Ctrl+V — вставить на новый слой на то же место. Ctrl+Shift+J — сразу вырезать на новый слой."], ["✦ Доводка", "«ИИ → Доводка» или кнопка на полосе ИИ. Рамка родных для модели пропорций → Enter → кусок перерисовывается в полном разрешении модели и ложится слоем точно на место. Промпт, рефы @img2… («+ Файл», «+ Слой», Ctrl+V), шаблоны, недавние промпты, модель (Banana / Seedream), разрешение. Каждый вариант — своим слоем."], ["✦ Реф с позы", "«ИИ → Реф с позы» или кнопка с человечком на полосе ИИ. Из кадра (или выделения) — скетчевые болванки на чистом белом, поза и ракурс те же. Nano Banana 2.1, 1K; масштаб не меняется — кадр вписывается белыми полями. «Уточнить» — «только героиня», «стул оставить». Каждый вариант — своим слоем."], ["✦ Правка словами (F4)", "«ИИ → Правка словами» или F4. Пишешь, каким сделать кадр («вечер, тёплый свет из окна слева»), — модель (Flash или Argon, твой ключ OpenRouter) смотрит на кадр и собирает сверху группу «✦ …» из обычных слоёв: кривые, цветовой баланс, цветовой тон, выборочная коррекция, карта градиента, свет и тени заливками с градиентными масками, свечение (размытая копия, как софт-фокус). Картинку модель не рисует — всё правится руками. Поле остаётся открытым: «теплее», «окно правее» переделывают ту же группу с учётом твоих правок (непрозрачность, выключенные слои, значения коррекций). С выделением — группа только в нём. Одна отмена на сборку; «Новая группа» — начать с чистого."], ["✦ Арт-директор и заметки", "Разбор кадра: быстрый (Flash) или глубокий (Argon). «📌 На поля» — карточка с замечаниями рядом с картинкой и номера на кадре. Карточку можно тащить и закрепить (📌), пункты отмечать ✓ и прятать сделанные; «—» сворачивает в кружок."], ["✦ SD-ретушь (F2)", "Как F2 в Фотошопе: выдели участок и нажми F2 — он уйдёт в Automatic1111 на компьютере с настройками ретуши кожи из плагина SD Inpaint (0,05, 60 шагов, CFG 7, Euler a) и с его промптом и негативом — поменяла промпт в плагине, поменялся и здесь. Модель — та, что сейчас стоит в Automatic1111. Результат — слой «SD …» с маской выделения; пока считается, можно работать дальше, внизу плашка с шагами и ✕. Окно с выбором модели и силой — «ИИ → SD Inpaint»."], ["Полоса ИИ", "Капсула слева от панели слоёв: Вписать в сцену, Софт-фокус, Доводка, Арт-директор, AI Edit, Выделить объект, Реф с позы. Почти те же пункты — в меню «ИИ» (там же «Расширить кадр» и «Удалить фон»), Софт-фокус — ещё и в «Фильтре»."]];
/* the PC version: mouse, keyboard and pen tablet; laid out wide for a landscape monitor (the iPad sheet is a tall column) */
function showHelpDesk(){
  const K=k=>k.split('+').map(x=>'<kbd>'+x+'</kbd>').join('<i>+</i>');
  const card=(t,rows)=>'<section><h4>'+t+'</h4>'+rows.map(([k,v])=>'<div class="hk"><span>'+k.split(' / ').map(K).join('<i>/</i>')+'</span><b>'+v+'</b></div>').join('')+'</section>';
  const html=`<h3>Клавиши и мышь</h3><p>Клавиши — как в фотошопе и работают в любой раскладке. Перо планшета рисует с нажимом, мышь — без.</p>
   <div class="hkgrid">`+
   card('Холст',[['Колёсико / Alt+колёсико','масштаб'],['Ctrl+колёсико','масштаб (на тачпаде — щипок)'],['Shift+колёсико','сдвиг вбок'],['Alt+Shift+колёсико','поворот'],['Пробел / средняя кнопка / боковая кнопка пера','держать и тянуть — рука'],['Просмотр → Навигатор','вся картина с рамкой: тянуть рамку — холст едет, масштаб тот же'],['H + клик (при увеличении)','обзор: вся картина с рамкой — отпустишь, и вид переедет туда'],['Ctrl+Пробел / Alt+Пробел','клик — ближе / дальше, тянуть — плавно'],['Z','держать: клик — ближе, Alt — дальше, тянуть — плавно'],['R','держать и тянуть — повернуть вид'],['Esc','вид прямо'],['Ctrl+0','вписать в окно'],['Ctrl+1 / Ctrl+Alt+0','100%'],['Ctrl+= / Ctrl+-','зум по шагам фотошопа (50 · 67 · 100 · 200 %)'],['Ctrl+R','линейки в px вдоль верхней и левой панели'],['Tab / F','спрятать панели'],['Правый клик мимо картинки','фон вокруг холста']])+
   card('Файл и документы',[['Ctrl+N / Ctrl+O','новый / открыть'],['Ctrl+S','сохранить в свой файл; PNG / JPG со слоями — предложит PSD'],['Ctrl+Shift+S','сохранить как: PSD / PNG / JPG — файл становится рабочим'],['Ctrl+Alt+Shift+S','сдать кат: проверка + PSD и PNG 1500×2000'],['Ctrl+W / Ctrl+F4','закрыть документ (в приложении); последний — экран «Начало»'],['Ctrl+Tab / Ctrl+Shift+Tab','следующая / предыдущая вкладка'],['Средняя кнопка по вкладке','закрыть вкладку'],['Файлы на вкладки','открыть каждый своим документом']])+
   card('Правка',[['Ctrl+Z','отменить'],['Ctrl+Shift+Z','вернуть'],['Ctrl+C / Ctrl+Shift+C','копировать выделенное: слой / всё видимое'],['Ctrl+V','вставить новым слоем на то же место; в Доводке — в рефы'],['Ctrl+T','трансформ'],['C','кадрирование (Enter / Esc)'],['Ctrl+Alt+I','размер изображения'],['Ctrl+Alt+C','размер холста'],['Ctrl+Shift+X','пластика'],['Ctrl+M / L / U / B','кривые / уровни / тон / баланс'],['Alt+Backspace','залить основным'],['Ctrl+Backspace','залить фоновым'],['Ctrl+I','негатив (на маске — инверсия маски)'],['D / X','цвета по умолчанию / поменять'],['Enter / Esc','применить / отмена']])+
   card('Выделение',[['Ctrl+A / Ctrl+D','всё / снять'],['Ctrl+Shift+D','вернуть выделение'],['Ctrl+Shift+I','инвертировать выделение'],['Shift / Alt','до начала — добавить / вычесть'],['Shift / Alt (по ходу)','прямоугольник: квадрат / от центра'],['Тянуть внутри выделения','сдвинуть контур (лассо, прямоугольник, палочка)'],['Стрелки / Shift+стрелки','сдвинуть выделение на 1 / 10 px'],['Ctrl+Alt+R / Shift+F6','выделение и маска (край)'],['Delete','стереть выделенное'],['Ctrl+клик миниатюры','выделить по слою'],['Ctrl+J / Ctrl+Shift+J','скопировать / вырезать на слой']])+
   card('Слои',[['Delete (без выделения)','удалить слой'],['Shift+клик / Ctrl+клик по слою','несколько слоёв: Delete, Ctrl+G, Ctrl+E, Ctrl+T, глаз, непрозрачность, режим — для всех'],['Двойной клик по имени','переименовать'],['Правый клик по слою','меню: слить, в группу, переименовать, удалить'],['Ctrl+Shift+N','новый слой'],['Ctrl+G / Ctrl+Shift+G','группа / разгруппировать'],['Ctrl+E','слить вниз'],['Ctrl+Shift+E','слить видимые'],['Ctrl+Alt+Shift+E','видимое — новым слоем'],['Ctrl+[ / Ctrl+]','слой ниже / выше'],['Ctrl+Shift+[ / ]','в самый низ / верх'],['Alt+[ / Alt+]','выбрать слой ниже / выше'],['Alt+клик глаза','только этот слой'],['Alt+клик по слою / Ctrl+Alt+G','обтравочная маска — слой только по форме нижнего'],['Shift+клик маски','выключить маску'],['Shift+＋ / Shift+−','режим наложения']])+
   card('Инструменты',[['V','трансформ'],['M','прямоугольник'],['L','лассо'],['W / Shift+W','палочка ↔ выбор объекта'],['I / держать Alt','пипетка'],['J / Shift+J','точечная ↔ удаление ↔ восст. ↔ заплатка'],['S','штамп (источник — Alt+клик)'],['B / E','кисть / ластик'],['G','градиент (Shift — по 45°)'],['O / Shift+O','осветление ↔ затемнение ↔ губка'],['P','марионетка'],['C','кадрирование'],['[ / ]','размер кисти'],['Shift+[ / ]','жёсткость'],['1…0','непрозрачность (4 5 = 45%)'],['Shift+1…0','поток'],['Caps Lock','точный крестик']])+
   card('ИИ-окна',[['Ctrl+Enter','в поле промпта — запустить'],['Enter','в рамке Доводки — дальше'],['Островок','тяни за точки — переставить; правый клик или удержание кнопки — поменять значок, добавить или убрать кнопку (до 6)'],['Окно рефов','кнопка с картинками вверху; перетащи файлы, Ctrl+V над окном, ⧉ — выделенное'],['Тянуть за заголовок','переставить окно'],['Двойной клик по заголовку','окно — на место'],['?','в заголовке окна — показать подсказки']])+
   `</div><h4 class="hkt">Инструменты подробно</h4><dl class="gest gcols">`+HELP_PC_TOOLS.map(([t,d])=>'<div><dt>'+t+'</dt><dd>'+d+'</dd></div>').join('')+'</dl>';
  const d=dialog(html, [['Понятно', ()=>{ try{localStorage.setItem('kadr.help','1');}catch(e){} }, true]]); d.classList.add('helpw');
}
function showHelp(){ return IS_DESK ? showHelpDesk() : showHelpPad(); }
$('#bHelp').onclick=showHelp;
function newDocDialog(){
  const presets=[['Кат / обложка','1500×2000',1500,2000],['Кат горизонт.','2000×1500',2000,1500],['Крупный 3:4','3000×4000',3000,4000],['Квадрат','2048×2048',2048,2048],['Full HD','1920×1080',1920,1080]];
  const d=dialog(`<h3>Новый документ</h3><p>Белый фон и пустой слой сверху.</p><div class="presets">${presets.map((p,i)=>`<button data-i="${i}" class="${i?'':'on'}"><b>${p[0]}</b><span>${p[1]}</span></button>`).join('')}</div>
    <div class="dims"><input id="nw" inputmode="numeric" value="1500" aria-label="Ширина"> × <input id="nh" inputmode="numeric" value="2000" aria-label="Высота"> px</div>`,
    [['Отмена',null],['Создать',dd=>{ const w=parseInt(dd.querySelector('#nw').value), h=parseInt(dd.querySelector('#nh').value);
       if(!(w>=16&&h>=16&&w<=8192&&h<=8192)){ toast('Размер от 16 до 8192 px'); return false; } (async()=>{ await flushSave(); createDoc(w,h); toast('Новый документ. Прежний — в «Файл → Мои документы»',2600); })(); },true]]);
  d.querySelectorAll('.presets button').forEach(b=>b.onclick=()=>{ d.querySelectorAll('.presets button').forEach(x=>x.classList.remove('on')); b.classList.add('on'); const p=presets[b.dataset.i]; d.querySelector('#nw').value=p[2]; d.querySelector('#nh').value=p[3]; });
}

/* ============ files ============ */
const loadImage = file => new Promise((res,rej)=>{ const u=URL.createObjectURL(file), im=new Image(); im.onload=()=>res(im); im.onerror=()=>rej(new Error('img')); im.src=u; });
$('#fOpen').addEventListener('change', async e=>{ const fs=[...e.target.files]; e.target.value=''; if (fs.length) openFilesAsDocs(fs); });
async function openPsd(f){
  if (!window.agPsd) throw new Error('Библиотека PSD не загрузилась');
  const buf=await f.arrayBuffer();
  const bits=buf.byteLength>26 ? new DataView(buf).getUint16(22) : 8, b16=bits===16 && F16_OK && IS_DESK; // 16-битный PSD: на ПК — 16-битный документ, иначе 8
  const psd=agPsd.readPsd(buf,{skipThumbnail:true,skipCompositeImageData:false,...(bits===16?{useImageData:true}:{})}), prof=iccParse(psd.imageResources&&psd.imageResources.iccProfile); // №116
  if (bits===16) psd16Canvases(psd, b16);
  createDoc(psd.width, psd.height, f.name.replace(/\.psd$/i,'')); if (b16){ doc.bits=16; doc.layers=[newLayer('Фон',true)]; doc.active=0; } { const ri=psd.imageResources&&psd.imageResources.resolutionInfo; if (ri && ri.horizontalResolution) doc.dpi=Math.round(ri.horizontalResolution); }
  const layers=[];
  (function walk(ch, P){ for(const c of ch||[]){
    if(c.children){ const G=newGroup(c.name||'Группа'); G.visible=!c.hidden; G.opacity=c.opacity??1; G.blend=c.blendMode==='pass through'?'pass':psdToBlend(c.blendMode||'normal'); G.clip=!!c.clipping; G.collapsed=!c.opened; G.parent=P;
      if (c.mask && c.mask.canvas) G.mask=psdMask(c.mask, G); walk(c.children, G); layers.push(G); }
    else { c.__parent=P; layers.push(c); } } })(psd.children, null);
  if (!layers.some(x=>!isGroup(x)) && psd.canvas){ doc.layers[0].ctx.clearRect(0,0,doc.w,doc.h); doc.layers[0].ctx.drawImage(psd.canvas,0,0); doc.layers.length=1; doc.active=0; await iccOnOpen(prof); return; }
  doc.layers=[];
  for (const c of layers){
    if (isGroup(c)){ doc.layers.push(c); continue; }
    const aj = c.adjustment && adjNormalize(c.adjustment);
    if (aj){ const A=newAdj(ADJ_FROM_PSD[c.adjustment.type], c.name); A.adj=aj; A.clip=!!c.clipping; A.parent=c.__parent; A.visible=!c.hidden; A.opacity=c.opacity??1; A.blend=psdToBlend(c.blendMode||'normal');
      if (c.mask && c.mask.canvas) A.mask=psdMask(c.mask, A); doc.layers.push(A); continue; }
    const L=newLayer(c.name||'Слой'); L.parent=c.__parent;
    if (c.canvas) L.ctx.drawImage(c.canvas, c.left||0, c.top||0);
    if (c.placedLayer){ try{ const sm=await smartFromPsd(c, psd); if (sm){ L.smart=sm; smartRender(L); } }catch(e){ console.warn('smart from psd', e); } } // №109
    L.visible=!c.hidden; L.opacity=c.opacity??1; L.blend=psdToBlend(c.blendMode||'normal'); L.clip=!!c.clipping;
    if (c.mask && c.mask.canvas) L.mask=psdMask(c.mask, L);
    doc.layers.push(L);
    await nextFrame();
  }
  doc.active=doc.layers.length-1; clearHistory();
  await iccOnOpen(prof);
}
function psdMask(cm, owner){
  const m=newMask(owner), mx=m.ctx, def=(cm.defaultColor??255);
  mx.clearRect(0,0,doc.w,doc.h); if(def>0){ mx.fillStyle=`rgba(255,255,255,${def/255})`; mx.fillRect(0,0,doc.w,doc.h); }
  const mc=cm.canvas; let tmp;
  if (cm._id16 && doc16()){ const s=cm._id16.data, f=new Float16Array(s.length); for (let i=0;i<s.length;i+=4){ f[i]=f[i+1]=f[i+2]=1; f[i+3]=s[i]/65535; } // 16 бит: серое маски — в прозрачность без округления
    tmp=mk(mc.width,mc.height,true); ctx2(tmp).putImageData(new ImageData(f,mc.width,mc.height,{pixelFormat:'rgba-float16'}),0,0); }
  else { const g=ctx2(mc).getImageData(0,0,mc.width,mc.height), d=g.data;
    for(let i=0;i<d.length;i+=4){ const v=d[i]; d[i]=d[i+1]=d[i+2]=255; d[i+3]=v; }
    tmp=mk(mc.width,mc.height); ctx2(tmp).putImageData(g,0,0); }
  mx.clearRect(cm.left||0,cm.top||0,mc.width,mc.height); mx.drawImage(tmp,cm.left||0,cm.top||0);
  m.enabled=!cm.disabled; return m;
}
$('#fPlace').addEventListener('change', e=>{ const fs=[...e.target.files]; e.target.value=''; if(fs.length) placeFiles(fs); });
/* №263 several pictures dropped / picked at once — placed one after another, like Photoshop: each comes with its frame,
   Enter (or a tap / ✓) puts it and brings the next one; Esc skips only that one. Before, only the first file arrived. */
function placeFiles(fs){
  const q=fs.filter(f=>PLACEABLE.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)); if (!q.length) return;
  const n=q.length, D=doc; let i=0;
  const next=()=>{ if (i>=n || !doc || doc!==D) return; const f=q[i++]; // switched to another tab — the rest is not placed there
    if (n>1) toast('Помещаю '+i+' из '+n+': '+f.name+(i<n?' · Enter — дальше следующий':''), 2600);
    placeFile(f, i<n ? next : null); };
  next(); }
async function placeFile(f, then){
  if (!doc) return;
  if (!settle()) return;
  try{
    const im=await loadImage(f); const c=mk(im.naturalWidth,im.naturalHeight); ctx2(c).drawImage(im,0,0);
    const L=newLayer(f.name.replace(/\.[^.]+$/,'')); const idx=doc.active+1, prevA=doc.active; L.parent=AL().parent;
    doc.layers.splice(idx,0,L); doc.active=idx; doc.editMask=false; layersChanged();
    const scale=Math.min(1, doc.w*0.8/c.width, doc.h*0.8/c.height);
    const prev=S.tool==='transform'?'brush':S.tool;
    const cap=smartCap(c); // №109: a placed picture is a smart object (like Photoshop)
    beginTransform({ float:cap.src, x:(doc.w-cap.src.width)/2, y:(doc.h-cap.src.height)/2, scale:scale*cap.k, smart:true, prevTool:prev, then,
      onCancel:()=>{ doc.layers.splice(doc.layers.indexOf(L),1); doc.active=prevA; layersChanged(); } });
    if (xf) xf.placedEntry={ undo(){ doc.layers.splice(doc.layers.indexOf(L),1); doc.active=prevA; }, redo(){ doc.layers.splice(idx,0,L); doc.active=idx; }, bytes:doc.w*doc.h*4 };
  }catch(err){ toast('Картинка не открылась: '+f.name); if (then) setTimeout(then,0); }
}
/* drag & drop (Split View with Photos/Files) and paste */
/* №258 like Photoshop: a picture dropped ON the open picture is placed as a layer; dropped anywhere else (the grey
   around the picture, the panels, the top bar) — or a PSD dropped anywhere — opens as a new document (tab).
   Before, only the home screen and the narrow tab strip opened files; a PSD on the stage just said «only a picture». */
const isOpenable=f=>/\.psd$/i.test(f.name) || /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|heic)$/i.test(f.name);
const PLACEABLE=/^image\/(png|jpeg|webp|gif|bmp|avif|heic|heif)$/i;
const hasFiles=e=>{ const t=e.dataTransfer&&e.dataTransfer.types; return !!t && [...t].includes('Files'); };
function dropOnPicture(e){ // is the pointer over the picture itself (not the grey around it)?
  if (!doc) return false; const [x,y]=toDoc(...stagePos(e));
  return x>=0 && y>=0 && x<=doc.w && y<=doc.h; }
function dropDecide(e){ // 'place' — goes into this picture as a layer; 'open' — new document(s)
  const it=[...(e.dataTransfer&&e.dataTransfer.items||[])].filter(i=>i.kind==='file');
  const psd=it.some(i=>!PLACEABLE.test(i.type)); // a PSD comes with an empty type or image/vnd.adobe.photoshop
  return (!psd && dropOnPicture(e)) ? 'place' : 'open'; }
$('#stage').addEventListener('dragover', e=>{ e.preventDefault(); e.stopPropagation(); if (!hasFiles(e)) return;
  const m=dropDecide(e); e.dataTransfer.dropEffect='copy'; document.body.classList.toggle('dropOpen', m==='open'); document.body.classList.toggle('dropPlace', m==='place'); });
$('#stage').addEventListener('dragleave', e=>{ if (!$('#stage').contains(e.relatedTarget)) document.body.classList.remove('dropOpen','dropPlace'); });
$('#stage').addEventListener('drop', async e=>{ e.preventDefault(); e.stopPropagation(); document.body.classList.remove('dropOpen','dropPlace');
  const m=dropDecide(e); const fs=await dropFiles(e); if (!fs.length) return;
  if (m==='place' && !fs.some(f=>/\.psd$/i.test(f.name))){ if (fs.some(f=>PLACEABLE.test(f.type))){ placeFiles(fs); return; } }
  const ok=fs.filter(isOpenable); if (ok.length) openFilesAsDocs(ok); else toast('Открываются PSD, PNG, JPG и другие картинки'); });
// the rest of the window (panels, top bar, rulers…): files dropped there open as documents; spots with their own drop
// (tab strip, references, home screen) stop the event first. Also keeps Electron from navigating to a dropped file.
document.addEventListener('dragover', e=>{ if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect='copy'; document.body.classList.remove('dropPlace'); if (doc && !homeOn) document.body.classList.add('dropOpen'); });
document.addEventListener('dragleave', e=>{ if (!e.relatedTarget) document.body.classList.remove('dropOpen','dropPlace'); });
document.addEventListener('drop', async e=>{ if (!hasFiles(e)) return; e.preventDefault(); document.body.classList.remove('dropOpen','dropPlace');
  if (homeOn) return; if (typeof acctNeedsLogin==='function' && acctNeedsLogin()) return;
  const fs=(await dropFiles(e)).filter(isOpenable); if (fs.length) openFilesAsDocs(fs); });
document.addEventListener('paste', e=>{
  const items=[...(e.clipboardData?.items||[])], it=items.find(i=>i.type.startsWith('image/')), f=it&&it.getAsFile(), inField=e.target.matches&&e.target.matches('input,textarea');
  const own = clip && !clip.stale && !(inField && items.some(i=>i.type==='text/plain')); // our Ctrl+C is the freshest copy
  if (aip && aip.detail && !aip.busy){ if (own){ e.preventDefault(); detailRefAdd(clipCopy(clip.ref||clip.c)); if (sel) deselect(); toast('Реф @img'+(detailRefs.length+1)+' из скопированного'+(clip.ref&&clip.ref._under?' · фон — слои под ним':''),1600); return; } if (f){ e.preventDefault(); detailRefFile([f]); return; } }
  if (inField) return;
  if (refOver && doc && $('#refwin') && !$('#refwin').hidden && (f || own)){ e.preventDefault(); if (f) refAddFiles([new File([f],'Из буфера.png',{type:f.type})]); else refAdd(clipCopy(clip.ref||clip.c),'Из буфера'); return; } // №104
  if (homeOn){ if (f && !acctNeedsLogin()){ e.preventDefault(); { const cf=new File([f], 'Из буфера.'+((f.type.split('/')[1]||'png').replace('jpeg','jpg')), {type:f.type}); cf._clip=true; openFilesAsDocs([cf]); } } return; } // №86: a picture pasted on the home screen opens as a document
  if (own){ e.preventDefault(); pasteClip(); return; }
  if (f){ e.preventDefault(); placeFile(f); } });
/* ============ 16 бит/канал ============
   Изображение → Режим → 8 / 16 бит/канал (только ПК). В 16 битах холсты слоёв и масок — float16 (mk() смотрит на doc.bits).
   to8 — картинка для файла в 8 бит с дизерингом (как «Использовать дизеринг» в настройках цвета Фотошопа): без него слабые
   градиенты при выводе снова легли бы ступеньками. Перевод режима — один шаг истории (старые холсты живут в шаге). */
function to8(c){ if (!c || !c._f16) return c;
  const w=c.width, h=c.height, s=ctx2(c).getImageData(0,0,w,h,{pixelFormat:'rgba-float16'}).data, o=mk(w,h,false), x=ctx2(o), id=x.createImageData(w,h), d=id.data;
  for (let y=0,j=0;y<h;y++) for (let X=0;X<w;X++,j+=4){ const a=s[j+3]; if (a>0) ditherPut(d,j,s[j]*255,s[j+1]*255,s[j+2]*255,a*255,X,y,11); }
  x.putImageData(id,0,0); return o; }
function canvasRebit(c, b16){ // a copy of c in the other mode: up — exact, down — with dither
  if (!b16) return to8(c); const n=mk(c.width,c.height,true); ctx2(n).drawImage(c,0,0); return n; }
function docSetBits(bits){
  if (!doc || (doc.bits||8)===bits) return;
  if (bits===16 && !F16_OK){ toast('Этот браузер не умеет 16 бит на канал — нужна программа Проявки для ПК',3200); return; }
  if (panelBusy()) return;
  const ob=doc.bits||8, hold=[]; // [owner, old canvas, new canvas]
  busy(true, bits===16 ? 'Перевожу в 16 бит/канал…' : 'Перевожу в 8 бит/канал…');
  try{
    for (const L of doc.layers){ if (!isGroup(L) && L.kind!=='adj' && L.canvas) hold.push([L, L.canvas, canvasRebit(L.canvas, bits===16)]);
      if (L.mask) hold.push([L.mask, L.mask.canvas, canvasRebit(L.mask.canvas, bits===16)]); }
  }catch(e){ busy(false); console.warn('rebit', e); toast('Не хватило памяти на перевод режима',3200); return; }
  const D=doc, use=(k,b)=>{ for (const h of hold){ h[0].canvas=h[k]; h[0].ctx=ctx2(h[k]); } D.bits=b===16?16:undefined;
    strokeBuf=null; strokeCacheDrop(); liveCacheFree(); previewDrop(); for (const L of D.layers){ L.dirty=true; L.saved=false; } D._metaDirty=true; };
  use(2, bits);
  pushHist({undo(){ use(1, ob); }, redo(){ use(2, bits); }, bytes:hold.reduce((a,h)=>a+h[1].width*h[1].height*(h[1]._f16?8:4),0), cv:hold.map(h=>h[1]).concat(hold.map(h=>h[2]))});
  busy(false); layersChanged(); requestRender(); bitsShow(); toast(bits===16 ? '16 бит/канал' : '8 бит/канал (с дизерингом)',1600);
}
function bitsShow(){ const a=$('#imgB8'), b=$('#imgB16'); if (!a||!b) return; const ok=IS_DESK && F16_OK; a.hidden=b.hidden=!ok; const hd=$('#imgBitsH'); if (hd) hd.hidden=!ok;
  const v=doc&&doc.bits===16?16:8; a.classList.toggle('on', v===8); b.classList.toggle('on', v===16); }
function flatten(scale=1, white){
  const w=Math.round(doc.w*scale), h=Math.round(doc.h*scale), c=mk(w,h), x=ctx2(c);
  x.imageSmoothingQuality='high'; if (white){ x.fillStyle='#fff'; x.fillRect(0,0,w,h); }
  composeTree(x, (x,L)=>{ let src=L.canvas;
    if (L.mask&&L.mask.enabled){ src=mk(doc.w,doc.h); const s=ctx2(src); s.drawImage(L.canvas,0,0); s.globalCompositeOperation='destination-in'; s.drawImage(L.mask.canvas,0,0); }
    x.globalAlpha=L.opacity; blendDraw(x, L.blend, src,0,0,w,h); }, {map:(c,cv)=>c.drawImage(cv,0,0,w,h)});
  x.globalAlpha=1; x.globalCompositeOperation='source-over'; return c;
}
const toBlob=(c,type,q)=>new Promise(r=>c.toBlob(r,type,q));
function jpeg444(px, w, h, q){ // №202: own baseline JPEG — 4:4:4 (colour at full resolution, like Photoshop 7–12), optimized Huffman; browsers' toBlob halves the colour (4:2:0)
  const ZZ=[0,1,8,16,9,2,3,10,17,24,32,25,18,11,4,5,12,19,26,33,40,48,41,34,27,20,13,6,7,14,21,28,35,42,49,56,57,50,43,36,29,22,15,23,30,37,44,51,58,59,52,45,38,31,39,46,53,60,61,54,47,55,62,63];
  const QL=[16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
  const QC=[17,18,24,47,99,99,99,99,18,21,26,66,99,99,99,99,24,26,56,99,99,99,99,99,47,66,99,99,99,99,99,99].concat(new Array(32).fill(99));
  q=Math.max(1,Math.min(100,Math.round(q))); const sc=q<50?5000/q:200-2*q;
  const qt=t=>t.map(v=>Math.max(1,Math.min(255,Math.floor((v*sc+50)/100))));
  const QT=[qt(QL),qt(QC)];
  const M=new Float64Array(64); for (let u=0;u<8;u++) for (let x=0;x<8;x++) M[u*8+x]=(u?0.5:0.5*Math.SQRT1_2)*Math.cos((2*x+1)*u*Math.PI/16);
  const blk=new Float64Array(64), tmp=new Float64Array(64), out=new Int32Array(64);
  const bw=Math.ceil(w/8), bh=Math.ceil(h/8);
  function block(bx,by,c,qn){ // level-shifted channel c of block → quantized coefficients in zigzag order
    for (let y=0;y<8;y++){ const yy=Math.min(h-1,by*8+y); for (let x=0;x<8;x++){ const i=(yy*w+Math.min(w-1,bx*8+x))*4, r=px[i], g=px[i+1], b=px[i+2];
      blk[y*8+x]= c===0 ? 0.299*r+0.587*g+0.114*b-128 : c===1 ? -0.168736*r-0.331264*g+0.5*b : 0.5*r-0.418688*g-0.081312*b; } }
    for (let y=0;y<8;y++) for (let u=0;u<8;u++){ let s=0; for (let x=0;x<8;x++) s+=M[u*8+x]*blk[y*8+x]; tmp[y*8+u]=s; }
    const Q=QT[qn]; for (let v=0;v<8;v++) for (let u=0;u<8;u++){ let s=0; for (let y=0;y<8;y++) s+=M[v*8+y]*tmp[y*8+u]; const n=v*8+u; blk[n]=s/Q[n]; }
    for (let k=0;k<64;k++) out[k]=Math.round(blk[ZZ[k]]);
    return out;
  }
  const nbits=v=>{ v=v<0?-v:v; let n=0; while(v){ n++; v>>=1; } return n; };
  function scan(emit){ const pred=[0,0,0];
    for (let by=0;by<bh;by++) for (let bx=0;bx<bw;bx++) for (let c=0;c<3;c++){ const t=c?1:0, z=block(bx,by,c,t);
      const d=z[0]-pred[c]; pred[c]=z[0]; const s=nbits(d); emit(t,0,s,s,d);
      let run=0; for (let k=1;k<64;k++){ const v=z[k]; if (!v){ run++; continue; } while(run>15){ emit(t,1,0xF0,0,0); run-=16; } const s2=nbits(v); emit(t,1,(run<<4)|s2,s2,v); run=0; }
      if (run) emit(t,1,0,0,0); } }
  // pass 1 — symbol statistics; tables: [lumDC, lumAC, chrDC, chrAC]
  const F=[0,1,2,3].map(()=>new Int32Array(257)); scan((t,ac,sym)=>{ F[t*2+ac][sym]++; });
  function build(freq){ // JPEG Annex K.2: code lengths ≤16, canonical codes
    freq=Int32Array.from(freq); freq[256]=1; const cs=new Int32Array(257), oth=new Int32Array(257).fill(-1);
    for(;;){ let v1=-1, v2=-1;
      for (let i=0;i<257;i++) if (freq[i] && (v1<0 || freq[i]<=freq[v1])) v1=i;
      for (let i=0;i<257;i++) if (freq[i] && i!==v1 && (v2<0 || freq[i]<=freq[v2])) v2=i;
      if (v2<0) break; freq[v1]+=freq[v2]; freq[v2]=0;
      cs[v1]++; while(oth[v1]>=0){ v1=oth[v1]; cs[v1]++; } oth[v1]=v2; cs[v2]++; while(oth[v2]>=0){ v2=oth[v2]; cs[v2]++; } }
    const bits=new Int32Array(33); for (let i=0;i<257;i++) if (cs[i]) bits[cs[i]]++;
    for (let i=32;i>16;i--) while(bits[i]>0){ let j=i-2; while(!bits[j]) j--; bits[i]-=2; bits[i-1]++; bits[j+1]+=2; bits[j]--; }
    let i=16; while(!bits[i]) i--; bits[i]--;
    const vals=[]; for (let l=1;l<=32;l++) for (let s=0;s<256;s++) if (cs[s]===l) vals.push(s);
    const code=new Int32Array(256), len=new Int32Array(256); let cd=0, k=0;
    for (let l=1;l<=16;l++){ for (let n=0;n<bits[l];n++){ code[vals[k]]=cd; len[vals[k]]=l; cd++; k++; } cd<<=1; }
    return {bits:Array.from(bits.subarray(1,17)), vals, code, len};
  }
  const H=F.map(build);
  let buf=new Uint8Array(Math.max(1<<16, w*h)), p=0;
  const put=b=>{ if (p>=buf.length){ const nb=new Uint8Array(buf.length*2); nb.set(buf); buf=nb; } buf[p++]=b; };
  const put16=v=>{ put(v>>8); put(v&255); };
  put16(0xFFD8); put16(0xFFE0); put16(16); [74,70,73,70,0,1,1,1].forEach(put); put16(72); put16(72); put(0); put(0);
  put16(0xFFDB); put16(132); for (let t=0;t<2;t++){ put(t); for (let k=0;k<64;k++) put(QT[t][ZZ[k]]); }
  put16(0xFFC0); put16(17); put(8); put16(h); put16(w); put(3); [[1,0],[2,1],[3,1]].forEach(([id,t])=>{ put(id); put(0x11); put(t); });
  H.forEach((T,n)=>{ put16(0xFFC4); put16(2+1+16+T.vals.length); put(((n&1)<<4)|(n>>1)); T.bits.forEach(put); T.vals.forEach(put); });
  put16(0xFFDA); put16(12); put(3); put(1); put(0x00); put(2); put(0x11); put(3); put(0x11); put(0); put(63); put(0);
  let acc=0, nb=0; const wb=(v,n)=>{ for (let i=n-1;i>=0;i--){ acc=(acc<<1)|((v>>i)&1); if (++nb===8){ put(acc); if (acc===0xFF) put(0); acc=0; nb=0; } } };
  scan((t,ac,sym,s,v)=>{ const T=H[t*2+ac]; wb(T.code[sym],T.len[sym]); if (s) wb(v<0?v+(1<<s)-1:v, s); });
  if (nb) wb(0x7F, 8-nb); put16(0xFFD9);
  return buf.slice(0,p);
}
const JPEG_Q=97; // №202: ≈ Photoshop 11–12
async function jpegBlob(c){ // the flat picture as a Photoshop-grade JPEG (4:4:4), in a worker when possible; the browser's own encoder only as a last resort
  c=to8(c); // 16 бит → 8 с дизерингом
  const d=ctx2(c).getImageData(0,0,c.width,c.height).data, w=c.width, h=c.height;
  try{ const u8=await new Promise((res,rej)=>{ const W=new Worker(URL.createObjectURL(new Blob([jpeg444.toString()+';self.onmessage=e=>{try{const o=jpeg444(e.data.d,e.data.w,e.data.h,e.data.q);self.postMessage(o,[o.buffer]);}catch(err){self.postMessage(String(err));}};'],{type:'text/javascript'})));
      const T=setTimeout(()=>{ W.terminate(); rej(new Error('timeout')); },120000);
      W.onmessage=e=>{ clearTimeout(T); W.terminate(); e.data instanceof Uint8Array ? res(e.data) : rej(new Error(e.data)); }; W.onerror=e=>{ clearTimeout(T); W.terminate(); rej(new Error('worker')); };
      W.postMessage({d,w,h,q:JPEG_Q}); });
    return new Blob([u8],{type:'image/jpeg'}); }
  catch(e){ console.warn('jpeg444 worker → main', e); }
  try{ return new Blob([jpeg444(d,w,h,JPEG_Q)],{type:'image/jpeg'}); }catch(e){ console.warn('jpeg444 → toBlob', e); return toBlob(c,'image/jpeg',1); }
}
/* Big layers are encoded to PNG in a background worker (OffscreenCanvas): on iPad toBlob compresses on the main thread,
   and a 12-megapixel layer froze the brush for a noticeable moment every autosave. Falls back to toBlob. */
let encW=null, encSeq=0; const encWait=new Map();
function encWorker(){
  if (encW!==null) return encW;
  try{ if (typeof OffscreenCanvas==='undefined' || !window.createImageBitmap) throw 0;
    const src="self.onmessage=async e=>{const{id,bm,type,q}=e.data;try{const c=new OffscreenCanvas(bm.width,bm.height);const x=c.getContext('2d');x.drawImage(bm,0,0);bm.close();const b=await c.convertToBlob({type,quality:q});self.postMessage({id,b});}catch(err){self.postMessage({id,err:String(err)});}};";
    encW=new Worker(URL.createObjectURL(new Blob([src],{type:'text/javascript'})));
    encW.onmessage=e=>{ const w=encWait.get(e.data.id); if(!w) return; encWait.delete(e.data.id); e.data.b ? w.res(e.data.b) : w.rej(new Error(e.data.err)); };
    encW.onerror=()=>{ for (const w of encWait.values()) w.rej(new Error('worker')); encWait.clear(); encW=false; };
  }catch(e){ encW=false; }
  return encW;
}
async function toBlobBg(c,type,q){
  const W = c.width*c.height>=1e6 && encWorker();
  if (!W) return toBlob(c,type,q);
  try{ const bm=await createImageBitmap(c); const id=++encSeq;
    return await new Promise((res,rej)=>{ encWait.set(id,{res,rej}); W.postMessage({id,bm,type,q},[bm]); setTimeout(()=>{ if(encWait.has(id)){ encWait.delete(id); rej(new Error('timeout')); } },60000); });
  }catch(e){ console.warn('bg encode → main', e); return toBlob(c,type,q); }
}
let dl=null; const dlReady=(async()=>{ try{ dl=await window.claude?.use?.('downloads'); }catch(e){ dl=null; } })();
/* inside the native app: the file goes to the iPad share sheet through the shell, in chunks */
const nativeApp = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.proyavka);
async function nativeSave(name, data){
  const h=window.webkit.messageHandlers.proyavka, blob = data instanceof Blob ? data : new Blob([data]);
  h.postMessage({op:'begin', name});
  const step=3*1024*1024;
  for (let o=0; o<blob.size; o+=step){
    const buf=new Uint8Array(await blob.slice(o, o+step).arrayBuffer()); let bin='';
    for (let i=0;i<buf.length;i+=0x8000) bin+=String.fromCharCode.apply(null, buf.subarray(i,i+0x8000));
    h.postMessage({op:'chunk', b64:btoa(bin)});
  }
  h.postMessage({op:'end'});
}
window.pvShareDone = ok => toast(ok ? 'Готово' : 'Сохранение отменено', 1600);
/* Apple Pencil (in the app): double-tap — eraser and back, like Procreate; squeeze — undo */
let pencilBack=null;
window.pvPencil = kind => { if (!doc) return;
  if (kind==='squeeze'){ undo(); return; }
  if (S.tool==='eraser'){ setTool(pencilBack||'brush'); } else { pencilBack=S.tool; setTool('eraser'); } };
// the PC version: the Electron app always; a browser on a computer otherwise. A Windows PC with a pen tablet or a touch screen
// reports touch points too, so the iPad is recognised by itself (iPadOS Safari calls itself «Macintosh» but has touch)
const IS_IPAD = /iPad|iPhone/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints>1);
const IS_DESK = (typeof IS_ELECTRON!=='undefined' && IS_ELECTRON) || (!IS_IPAD && !!window.showSaveFilePicker);
if (IS_DESK){ const w=document.createElement('div'); w.id='swWrap'; const bg=document.createElement('button'); bg.id='swatchBg'; bg.setAttribute('aria-label','Фоновый цвет');
  bg.title='Фоновый цвет — клик меняет местами (X)'; bg.onclick=e=>{ e.stopPropagation(); const f=S.color, b=S.bgColor||'#ffffff'; S.bgColor=f; setColor(b); };
  const sw=$('#swatch'); sw.title='Основной цвет (X — поменять, D — чёрный/белый)'; w.append(bg, sw); $('#rail').insertBefore(w, $('#bLayers2')); swBgSync(); }
function deskPicker(){ closePops('picker'); const p=$('#picker'); if (!p.hidden){ p.hidden=true; return; } p.hidden=false; hsv=rgbToHsv(...hexToRgb(S.color)); drawPicker();
  const r=$('#swatch').getBoundingClientRect(), a=$('#app').getBoundingClientRect(), ph=p.offsetHeight;
  p.style.right='auto'; p.style.left=(r.right-a.left+22)+'px'; p.style.top=clamp(r.top-a.top+r.height/2-ph/2, 8, a.height-ph-8)+'px'; }
document.body.classList.toggle('desk', IS_DESK);
/* ============ the PC speaks PC: the same interface, but «тап», «карандаш», «пальцы», «iPad» become mouse/pen words ============
   One place for it: every text the page shows on the PC (toasts, panels, hints, menus, dialogs, tooltips) passes through deskText,
   applied live to the DOM. Phrases first (they need different words, not just «тап» → «клик»), then general rules. */
const DESK_PHRASES=[
  [/Коснись и веди по холсту/g,'Нажми и веди по холсту'], [/коснись и веди/g,'нажми и веди'],
  [/тап двумя пальцами/g,'Ctrl+Shift+D'], [/тап четырьмя пальцами вернёт/g,'Tab вернёт'], [/[Пп]альцы двигают холст/g,'Пробел — двигать холст'],
  [/тап пальцем по чистому месту \(на клавиатуре — Alt \+ клик\)/g,'Alt + клик по чистому месту'], [/тапнуть пальцем или Alt \+ клик/g,'Alt + клик'],
  [/[Тт]ап по объекту(?= \(|$|»|['"<])/g, m=>m[0]==='Т'?'Выбор объекта':'выбор объекта'],
  [/модель «тап по объекту»/g,'модель «выбор объекта»'], [/Умное выделение: объект, тап по объекту/g,'Умное выделение: объект, выбор объекта'],
  [/удержи слой и тяни на вкладку/g,'перетащи слой на вкладку'],[/удержи слой и тяни на папку/g,'перетащи слой на папку'], [/тап или удержание/g,'клик или удержание'],
  [/(рисуй|Рисуй) карандашом/g,'$1'], [/[Пп]еретащи карандашом/g, m=>m[0]==='П'?'Перетащи':'перетащи'], [/веди карандашом/g,'веди пером или мышью'],
  [/[Тт]апни карандашом/g, m=>m[0]==='Т'?'Кликни':'кликни'], [/[Тт]ап карандашом/g, m=>m[0]==='Т'?'Клик':'клик'], [/тяни углы рамки карандашом/g,'тяни углы рамки'],
  [/Пипетка карандашом/g,'Пипетка пером'], [/Задержи карандаш на месте/g,'Задержи перо на месте'], [/палец по-прежнему берёт цвет удержанием/g,'Alt по-прежнему берёт цвет'],
  [/прямо на iPad/g,'прямо в Проявке'], [/считаю на iPad/g,'считаю в браузере'], [/ на iPad(?=[»<'")\s.,;:]|$)/g,' в Проявке'], [/памяти iPad/g,'памяти Проявки'],
  [/для iPad(?=[»<'")\s.,;:]|$)/g,''], [/только на этом iPad/g,'только на этом компьютере'],
];
const DESK_WORDS=[ // general: whole words only (Cyrillic has no \b in JS regex)
  [/(^|[^а-яё])тапните/gi, (m,a)=>a+'кликните'], [/(^|[^а-яё])тапни(?![а-яё])/g, (m,a)=>a+'кликни'], [/(^|[^а-яё])Тапни(?![а-яё])/g, (m,a)=>a+'Кликни'],
  [/(^|[^а-яё])тапнуть/g, (m,a)=>a+'кликнуть'], [/(^|[^а-яё])тап(?![а-яё])/g, (m,a)=>a+'клик'], [/(^|[^а-яё])Тап(?![а-яё])/g, (m,a)=>a+'Клик'],
  [/карандашом/g,'пером или мышью'], [/(^|[^а-яё])карандаш(?![а-яё])/g, (m,a)=>a+'перо'], // «Карандаш» with a capital is a brush name — left alone
];
const DESK_TEST=/тап|Тап|карандаш|Карандаш|пальц|iPad/;
function deskText(t){ if (!t || !DESK_TEST.test(t)) return t; for (const [r,v] of DESK_PHRASES) t=t.replace(r,v); for (const [r,v] of DESK_WORDS) t=t.replace(r,v); return t; }
function deskFix(root){ // text nodes + tooltips under root
  if (root.nodeType===3){ if (DESK_TEST.test(root.nodeValue)){ const v=deskText(root.nodeValue); if (v!==root.nodeValue) root.nodeValue=v; } return; }
  if (root.nodeType!==1 || root.closest && root.closest('textarea,input,[contenteditable],#aiedit,script,style')) return;
  for (const a of ['title','aria-label','placeholder']){ const v=root.getAttribute && root.getAttribute(a); if (v && DESK_TEST.test(v)){ const n=deskText(v); if (n!==v) root.setAttribute(a,n); } }
  const w=document.createTreeWalker(root, NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT, { acceptNode:n=> n.nodeType===1 && /^(TEXTAREA|INPUT|SCRIPT|STYLE|IFRAME)$/.test(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  let n; while ((n=w.nextNode())){ if (n.nodeType===3){ if (DESK_TEST.test(n.nodeValue)){ const v=deskText(n.nodeValue); if (v!==n.nodeValue) n.nodeValue=v; } }
    else for (const a of ['title','aria-label','placeholder']){ const v=n.getAttribute(a); if (v && DESK_TEST.test(v)){ const x=deskText(v); if (x!==v) n.setAttribute(a,x); } } } }
if (IS_DESK){ deskFix(document.body);
  new MutationObserver(ms=>{ for (const m of ms){ if (m.type==='characterData') deskFix(m.target); else if (m.type==='attributes') deskFix(m.target); else m.addedNodes.forEach(deskFix); } })
    .observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['title','aria-label','placeholder']}); }

async function saveFileDesk(name, data, again){ // straight into a folder on disk; Ctrl+S then writes the same file again
  const blob = data instanceof Blob ? data : new Blob([data]); const ext=(name.match(/\.[a-z0-9]+$/i)||['.png'])[0].toLowerCase();
  const types={'.psd':{'image/vnd.adobe.photoshop':['.psd']}, '.png':{'image/png':['.png']}, '.jpg':{'image/jpeg':['.jpg','.jpeg']}, '.zip':{'application/zip':['.zip']}, '.procreate':{'application/octet-stream':['.procreate']}};
  let h = saveFile.handle || (again && doc && doc.fileHandle && doc.fileHandle.name.toLowerCase().endsWith(ext) ? doc.fileHandle : null);
  if (!h){ h=await window.showSaveFilePicker({suggestedName:name, id:'proyavka-save', ...startInDoc(), types:[{description:name.split('.').pop().toUpperCase(), accept:types[ext]||{'application/octet-stream':[ext]}}]}); if (doc && ext==='.psd') docBindFile(doc, h); }
  const w=await h.createWritable(); await w.write(blob); await w.close(); toast('Сохранено: '+h.name,1500); return true;
}
/* PC: Ctrl+Shift+S — «Сохранить как»: the system dialog with PSD / PNG / JPEG in its type list; the chosen type decides the format.
   Ctrl+S — writes the same file again in its format (the first time — the same dialog). */
async function saveAsDesk(again){
  if (!doc) return; if (!settle()) return;
  if (again && doc.pc && !doc.fileHandle) return catsSave(); // №132
  const D=doc; let h = again && doc.fileHandle ? doc.fileHandle : null, toPsd=false, asked=false;
  if (h && !D._svP && await fileClean(D, h)){ saveMark(D,'done'); return; } // №268: nothing changed since the file was written — nothing to write
  if (!again && D._svP) await D._svP.catch(()=>{});
  if (doc!==D) return;
  if (h && !/\.(psd|png|jpe?g)$/i.test(h.name)){ h=null; toPsd=true; } // №268: opened from .webp / .tif… — we do not write these, a PSD next to it
  // like Photoshop: Ctrl+S on a PNG / JPEG that now has layers does not flatten it silently — it asks where to save the PSD
  if (h && !/\.psd$/i.test(h.name) && docLayered()){ h=null; toPsd=true; // №127: say what keeps it layered, so it is clear what to merge
    const px=doc.layers.filter(L=>!isGroup(L) && L.kind!=='adj' && !layerBlank(L)), why=[];
    if (px.length>1) why.push(px.length+' '+plurN(px.length,'слой','слоя','слоёв')+(px.some(L=>!L.visible)?' (есть скрытые)':''));
    if (doc.layers.some(L=>L.mask)) why.push('маска'); if (doc.layers.some(L=>L.kind==='adj')) why.push('корр. слой'); if (doc.layers.some(isGroup)) why.push('группа');
    const fn=doc.fileHandle.name; toast('В '+fn+' не влезут слои ('+why.join(', ')+') — сохраню PSD рядом. Слей всё в один — и Ctrl+S запишет прямо в '+fn.split('.').pop().toUpperCase(),4200); }
  if (h && !(await filePerm(h))){ h=null; toast('Windows не дал записать в '+doc.fileHandle.name+' — выбери место, папка та же',2600); } // №127: say why the dialog opened
  if (!h){ asked=true; try{ h=await window.showSaveFilePicker({ suggestedName: safeName()+(doc.fileHandle && !toPsd ? (doc.fileHandle.name.match(/\.[a-z0-9]+$/i)||['.psd'])[0] : '.psd'), excludeAcceptAllOption:true, id:'proyavka-save', ...startInDoc(),
        types:[{description:'Photoshop PSD — со слоями', accept:{'image/vnd.adobe.photoshop':['.psd']}}, {description:'PNG — картинка с прозрачностью', accept:{'image/png':['.png']}}, {description:'JPEG — картинка', accept:{'image/jpeg':['.jpg','.jpeg']}}] }); }
    catch(e){ if (e && e.name==='AbortError') toast('Сохранение отменено'); else { console.warn(e); toast('Не открылось окно сохранения: '+e.message,3000); } return; } }
  const ext=(h.name.match(/\.[a-z0-9]+$/i)||['.psd'])[0].toLowerCase(), kind = ext==='.png' ? 'png' : (ext==='.jpg'||ext==='.jpeg') ? 'jpg' : 'psd';
  if (doc!==D) return;
  if (h!==D.fileHandle) docBindFile(D, h);
  const nm=h.name.replace(/\.[a-z0-9]+$/i,'').trim(); // «Сохранить как…» under a new name: the document takes it (tab, top bar, «Мои документы»)
  if (nm && nm!==doc.name){ doc.name=nm; if (TABS.cur) TABS.cur.name=nm;  tabsRender(); renameDoc(doc.id, nm).catch(()=>{}); markDirty(); }
  const ok=await saveQuiet(D, ()=>fileWrite(D, h)); if (!ok) return;
  if (asked) toast('Сохранено: '+h.name,1500);
  if (doc===D && kind!=='psd' && doc.layers.filter(L=>!isGroup(L)).length>1) setTimeout(()=>toast('Сохранено: '+h.name+' — '+kind.toUpperCase()+' без слоёв (слои — в PSD)',2600),1600);
}
/* №268 её просьба: Ctrl+S — незаметно, как в Фотошопе. Без затемнения и «Собираю файл…»: звёздочка у имени мерцает, пока пишется,
   потом на секунду — галочка. Правок с прошлой записи нет — файл не трогается, только галочка. Говорим словами лишь об ошибке.
   D.chN — счётчик правок (markDirty), D.fileChN — его значение, с которым файл совпадает, D.fileT — время файла на диске,
   D._sv — 'run' / 'done' для значка, D._svP — идущее сохранение. */
const SAVES=new Set();
function saveMark(D, st){ D._sv=st; clearTimeout(D._svT); if (st==='done') D._svT=setTimeout(()=>{ D._sv=''; try{ unsavedMark(); }catch(_){} },1400); try{ unsavedMark(); }catch(_){} }
function saveQuiet(D, run){ // one save at a time per document; pressed again meanwhile — once more afterwards, if something changed
  if (D._svP){ D._svAgain=true; return D._svP; }
  const p=(async()=>{ let ok=false; saveMark(D,'run');
    try{ do{ D._svAgain=false; ok=!!(await run()); } while (ok && D._svAgain && doc===D && D.fileChN!==(D.chN|0)); }
    finally{ D._svP=null; saveMark(D, ok?'done':''); }
    return ok; })();
  D._svP=p; SAVES.add(p); const off=()=>SAVES.delete(p); p.then(off,off); return p; }
async function fileClean(D, h){ // the document is exactly what is in its file, and the file is still there untouched
  if (D.unsaved!==false || D.fileChN===undefined || D.fileChN!==(D.chN|0)) return false;
  try{ if (h._shell) return !!(await window.proyavkaShell.revive(h.path)); return (await h.getFile()).lastModified===D.fileT; }catch(_){ return false; } }
async function fileWrite(D, h){
  await nextFrame(); if (doc!==D) return false; // the star starts blinking before the pixels are taken
  const n0=D.editN|0, c0=D.chN|0, whole=savedKind(h.name); let w=null;
  try{ const blob=await catsBlob(h.name); w=await h.createWritable(); await w.write(blob); await w.close(); w=null;
    if (whole){ D.fileT = h._shell ? 0 : (await h.getFile()).lastModified; D.fileChN=c0; docSavedMark(D, n0); }
    return true; }
  catch(e){ console.warn('save', e); if (w && w.abort) w.abort().catch(()=>{});
    toast('Не сохранилось в «'+h.name+'»: '+(e.message||'ошибка')+'. Правки целы — попробуй ещё раз или Ctrl+Shift+S в другое место',7000); return false; } }
window.addEventListener('beforeunload', e=>{ // closed in the middle of a save: finish writing first (the program), or ask (a browser tab)
  if (!SAVES.size) return; e.preventDefault(); e.returnValue=''; if (!IS_ELECTRON) return;
  busy(true,'Дописываю файл — сейчас закроюсь…'); Promise.race([Promise.allSettled([...SAVES]), new Promise(r=>setTimeout(r,60000))]).then(()=>{ SAVES.clear(); busy(false); window.close(); }); });
const savedKind = name => /\.psd$/i.test(name) || (/\.(png|jpe?g)$/i.test(name) && doc && !docLayered()); // №238
async function saveFile(name, data){
  const D=doc, n0=D?(D.editN|0):0, ok=()=>{ if (D && savedKind(name)) docSavedMark(D, n0); };
  if (IS_DESK && !nativeApp){ try{ if (await saveFileDesk(name, data, saveFile.again)) ok(); return; }catch(e){ if (e && e.name==='AbortError'){ toast('Сохранение отменено'); return; } console.warn('desk save', e); } }
  if (nativeApp){ try{ await nativeSave(name, data); ok(); }catch(e){ console.error(e); toast('Не удалось передать файл'); } return; }
  await dlReady;
  if (!dl){
    const blob = data instanceof Blob ? data : new Blob([data]);
    const file = new File([blob], name, {type: blob.type || 'application/octet-stream'});
    try{ if (navigator.canShare && navigator.canShare({files:[file]})){ await navigator.share({files:[file]}); ok(); toast('Готово: '+name); return; } }
    catch(e){ if (e && e.name==='AbortError'){ toast('Сохранение отменено'); return; } }
    const u=URL.createObjectURL(blob), a=document.createElement('a'); a.href=u; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),60000);
    ok(); toast('Сохранено: '+name); return;
  }
  try{ await dl.save({filename:name, data}); ok(); toast('Сохранено: '+name); }
  catch(e){ if(e&&e.code==='declined') toast('Сохранение отменено'); else toast('Не сохранилось: '+(e&&e.message||'ошибка'),4000); }
}
async function exportImg(kind){
  busy(true,'Собираю файл…'); await nextFrame();
  try{
    if (kind==='procreate'){ await procreateExport(); return; } // №271 js/procreate.js
    if (kind==='psdzip'){ // №130: Telegram (and other messengers) take a shared .psd for a photo — flatten it and shrink it. A .zip is sent as a file.
      const buf=psdBuffer(), zip=fflate.zipSync({[safeName()+'.psd']:new Uint8Array(buf)},{level:0}); busy(false);
      await saveFile(safeName()+'.psd.zip', new Blob([zip],{type:'application/zip'})); return;
    }
    if (kind==='psd' && doc.pc && !saveFile.handle){ busy(false); await catsSave(); return; } // №132: a cut-scene from the PC goes back there
    if (kind==='psd'){
      const buf=psdBuffer();
      busy(false);
      if (!dl || saveFile.handle){ await saveFile(safeName()+'.psd', new Blob([buf],{type:'image/vnd.adobe.photoshop'})); return; }
      const zip=fflate.zipSync({[safeName()+'.psd']:new Uint8Array(buf)},{level:0});
      await saveFile(safeName()+'.psd.zip', new Blob([zip]));
      return;
    }
    const c=flatten(kind==='png50'?0.5:1, kind==='jpg');
    const blob=await blobSrgb(kind==='jpg' ? await jpegBlob(c) : await toBlob(to8(c),'image/png')); // №116: with the sRGB profile; №202: JPEG 4:4:4
    busy(false); await saveFile(safeName()+(kind==='png50'?'_preview':'')+(kind==='jpg'?'.jpg':'.png'), blob);
  }catch(err){ console.error(err); busy(false); toast('Экспорт не удался: '+(err.message||'ошибка'),4000); }
}
/* ============ PSD 16 бит ============
   Запись: каналы слоёв и масок — «ZIP с предсказанием» (как пишет сам Фотошоп в 16 битах: разности соседей по строке,
   16 бит big-endian, zlib), композит — RLE по байтам строки. ag-psd 16 бит не пишет: каналы кодируем здесь и отдаём
   готовыми (options.raw16, правка в vendor/ag-psd.js). Чтение: 16-битный PSD открывается в 16 битах (ПК) или в 8 (айпад). */
const q16 = v => v>0 ? (v<1 ? Math.round(v*65535) : 65535) : 0;
function psd16Chan(f, w, h, ch, buf){ // one channel of float16 RGBA → zip with prediction
  const b=buf||new Uint8Array(w*h*2);
  for (let y=0;y<h;y++){ let prev=0; for (let x=0,i=y*w*4+ch,o=y*w*2;x<w;x++,i+=4,o+=2){ const q=q16(f[i]), d=(q-prev)&0xFFFF; prev=q; b[o]=d>>8; b[o+1]=d&255; } }
  return fflate.zlibSync(b,{level:1}); }
function packBits(a, o){ let i=0, p=0; const n=a.length;
  while (i<n){ let r=1; while (i+r<n && r<128 && a[i+r]===a[i]) r++;
    if (r>=2){ o[p++]=257-r; o[p++]=a[i]; i+=r; continue; }
    const s0=i; i++; while (i<n && i-s0<128 && !(i+1<n && a[i]===a[i+1])) i++;
    o[p++]=i-s0-1; for (let k=s0;k<i;k++) o[p++]=a[k]; }
  return p; }
function psd16Comp(f, w, h){ // the composite: RLE, white matte under transparency (like ag-psd / Photoshop)
  let ga=false; for (let i=3;i<f.length;i+=4) if (f[i]<1){ ga=true; break; }
  const nc=ga?4:3, row=new Uint8Array(w*2), pk=new Uint8Array(w*2+Math.ceil(w*2/128)+8), counts=new Uint16Array(nc*h), parts=[]; let tot=0;
  for (let c=0;c<nc;c++) for (let y=0;y<h;y++){
    for (let x=0,i=y*w*4;x<w;x++,i+=4){ let v=f[i+c]; if (ga && c<3){ const a=f[i+3]; v=v*a+(1-a); } const q=q16(v); row[x*2]=q>>8; row[x*2+1]=q&255; }
    const n=packBits(row,pk); counts[c*h+y]=n; parts.push(pk.slice(0,n)); tot+=n; }
  const out=new Uint8Array(nc*h*2+tot), dv=new DataView(out.buffer); let o=nc*h*2;
  for (let k=0;k<counts.length;k++) dv.setUint16(k*2,counts[k]); for (const pt of parts){ out.set(pt,o); o+=pt.length; }
  return {raw:out, alpha:ga}; }
const psdFake = (w,h) => ({width:w, height:h, data:new Uint8Array(0)}); // sizes for ag-psd; the pixels go pre-encoded
function psd16Layer(o, c){ const w=c.width, h=c.height, f=ctx2(c).getImageData(0,0,w,h,{pixelFormat:'rgba-float16'}).data, b=new Uint8Array(w*h*2);
  delete o.canvas; o.imageData=psdFake(w,h);
  o.imageDataRaw={'-1':psd16Chan(f,w,h,3,b), 0:psd16Chan(f,w,h,0,b), 1:psd16Chan(f,w,h,1,b), 2:psd16Chan(f,w,h,2,b)}; o.imageDataRawCompression={'-1':3,0:3,1:3,2:3}; }
function psd16Mask(o, mc){ const w=mc.width, h=mc.height, f=ctx2(mc).getImageData(0,0,w,h,pxf(mc)).data, K=mc._f16?1:255;
  const g=new Float32Array(w*h*4); for (let i=3;i<f.length;i+=4) g[i-3]=f[i]/K; // the mask lives in the alpha
  o.mask.imageData=psdFake(w,h); delete o.mask.canvas; o.maskDataRaw=psd16Chan(g,w,h,0); o.maskDataRawCompression=3; }
// opening: ag-psd gives Uint16 pixels (useImageData) — into float16 canvases (PC) or 8-bit ones
function u16Canvas(id, f16){ const w=id.width, h=id.height, s=id.data, c=mk(w,h,f16);
  if (f16){ const f=new Float16Array(s.length); for (let i=0;i<s.length;i++) f[i]=s[i]/65535; ctx2(c).putImageData(new ImageData(f,w,h,{pixelFormat:'rgba-float16'}),0,0); }
  else { const d=new Uint8ClampedArray(s.length); for (let i=0;i<s.length;i++) d[i]=(s[i]+128)/257; ctx2(c).putImageData(new ImageData(d,w,h),0,0); }
  return c; }
function psd16Canvases(psd, f16){
  const walk=ch=>{ for (const c of ch||[]){ if (c.imageData && c.imageData.data instanceof Uint16Array){ c.canvas=u16Canvas(c.imageData,f16); c.imageData=undefined; }
      if (c.mask && c.mask.imageData && c.mask.imageData.data instanceof Uint16Array){ c.mask._id16=c.mask.imageData; c.mask.canvas=u16Canvas(c.mask.imageData,false); c.mask.imageData=undefined; }
      walk(c.children); } };
  walk(psd.children); if (psd.imageData && psd.imageData.data instanceof Uint16Array){ psd.canvas=u16Canvas(psd.imageData,f16); psd.imageData=undefined; } }
function psdBuffer(){ const S=psdSpec(false); return agPsd.writePsd(S.psd, S.opts); }
/* №268 Тихое сохранение: PSD собирается в фоновом потоке. Здесь, одним махом, только снимаются пиксели слоёв (правки после этого
   в файл не попадут и звёздочка останется), сжатие и запись PSD — в работнике, рисовать в это время можно. Айпад (память), 16 бит и
   очень большие стопки — прежним путём, на месте. */
async function psdBlobBg(){ const D=doc, blob=b=>new Blob([b],{type:'image/vnd.adobe.photoshop'});
  if (!IS_DESK || D.bits===16 || tabMB({doc:D})>2500 || !window.Worker) return blob(psdBuffer());
  try{ return blob(await psdWorker(psdSpec(true))); }
  catch(e){ console.warn('psd worker → main', e); if (doc!==D) throw new Error('не хватило памяти — вернись в документ и сохрани ещё раз'); return blob(psdBuffer()); } }
function psdWorkerMain(){ self.onmessage=e=>{ try{ const {psd,opts}=e.data, png=[];
    for (const f of psd.linkedFiles||[]) if (f._px){ f.data=pngEnc(f._px,f._w,f._h); delete f._px; png.push(f.data); } else png.push(null);
    const buf=agPsd.writePsd(psd,opts); self.postMessage({buf,png},[buf,...png.filter(Boolean).map(u=>u.buffer)]); }catch(err){ self.postMessage({err:String(err&&err.message||err)}); } }; }
function psdWorker(spec){ return new Promise((res,rej)=>{
  const abs=u=>JSON.stringify(new URL(u,location.href).href), src='importScripts('+abs('vendor/ag-psd.js')+','+abs('vendor/fflate.js')+');let crcT=null;'+crc32.toString()+';'+pngEnc.toString()+';('+psdWorkerMain.toString()+')();';
  const url=URL.createObjectURL(new Blob([src],{type:'text/javascript'})), W=new Worker(url); let T=0; const end=()=>{ clearTimeout(T); W.terminate(); URL.revokeObjectURL(url); };
  T=setTimeout(()=>{ end(); rej(new Error('timeout')); },180000);
  const srcs=(spec.psd.linkedFiles||[]).map(f=>{ const c=f._src; delete f._src; return c; }), tr=new Set();
  const walk=a=>{ for (const o of a||[]){ if (o.imageData) tr.add(o.imageData.data.buffer); if (o.mask && o.mask.imageData) tr.add(o.mask.imageData.data.buffer); walk(o.children); } };
  walk(spec.psd.children); tr.add(spec.psd.imageData.data.buffer); for (const f of spec.psd.linkedFiles||[]) if (f._px) tr.add(f._px.buffer);
  W.onmessage=e=>{ end(); const r=e.data; if (r.err) return rej(new Error(r.err)); r.png.forEach((u,i)=>{ if (u && srcs[i]) smartPng.set(srcs[i],u); }); res(r.buf); };
  W.onerror=e=>{ e.preventDefault&&e.preventDefault(); end(); rej(new Error(e.message||'worker')); };
  try{ W.postMessage(spec,[...tr]); }catch(e){ end(); rej(e); } }); }
function psdSpec(raw){ // raw — pixels instead of canvases (they can go to a worker)
      const pic=c=>raw ? {imageData:(d=>({width:d.width,height:d.height,data:d.data}))(ctx2(c).getImageData(0,0,c.width,c.height))} : {canvas:c};
      if(!window.agPsd||!window.fflate) throw new Error('Библиотеки PSD не загрузились');
      const b16=doc.bits===16, linked=[], bySrc=new Map(); // №109: originals of smart objects, embedded; b16 — PSD 16 бит
      const build=P=>kidsOf(P).map(L=>{
        const o = isGroup(L) ? {name:L.name, opacity:L.opacity, hidden:!L.visible, blendMode:L.blend==='pass'?'pass through':blendToPsd(L.blend), opened:!L.collapsed, clipping:!!L.clip, children:build(L)}
                : L.kind==='adj' ? {name:L.name, opacity:L.opacity, hidden:!L.visible, blendMode:blendToPsd(L.blend), clipping:!!L.clip, adjustment:adjForPsd(L.adj)}
                             : {name:L.name, ...pic(b16?L.canvas:to8(L.canvas)), left:0, top:0, opacity:L.opacity, hidden:!L.visible, blendMode:blendToPsd(L.blend), clipping:!!L.clip};
        if (L.mask){ const m=mk(doc.w,doc.h), mx=ctx2(m); mx.fillStyle='#000'; mx.fillRect(0,0,doc.w,doc.h); mx.drawImage(L.mask.canvas,0,0); o.mask={...pic(to8(m)),left:0,top:0,defaultColor:0,disabled:!L.mask.enabled}; if (b16) psd16Mask(o, L.mask.canvas); }
        if (b16 && o.canvas) psd16Layer(o, o.canvas);
        if (L.smart && !isGroup(L) && L.kind!=='adj') smartPsd(o, L, linked, bySrc, raw);
        return o; });
      const children=build(null);
      let comp16=null; if (b16){ const fl=flatten(1); comp16=psd16Comp(ctx2(fl).getImageData(0,0,doc.w,doc.h,pxf(fl)).data, doc.w, doc.h); }
      return {psd:{width:doc.w,height:doc.h,children,...(b16?{bitsPerChannel:16, imageDataRaw:comp16.raw}:pic(to8(flatten(1)))),...(linked.length?{linkedFiles:linked}:{}),imageResources:{iccProfile:srgbIcc(), resolutionInfo:{horizontalResolution:doc.dpi||72,horizontalResolutionUnit:'PPI',widthUnit:'Inches',verticalResolution:doc.dpi||72,verticalResolutionUnit:'PPI',heightUnit:'Inches'}}}, opts:{generateThumbnail:false, ...(b16?{raw16:true, alpha16:comp16.alpha}:{})}};
}

/* ============ №116 цветовой профиль: Проявка работает в sRGB ============
   Saved PSD / PNG / JPEG carry an embedded "sRGB IEC61966-2.1" profile (Photoshop sees sRGB, not "untagged").
   A PSD with a foreign profile (Adobe RGB, ProPhoto, Display P3 …) asks on open: convert to sRGB (like Photoshop's
   «Преобразовать в профиль», relative colorimetric) or keep the numbers as they are. Matrix/curve RGB profiles only;
   anything else (CMYK, LUT profiles) — a note, the pixels are shown as sRGB. */
const SRGB_ICC_B64='AAAJ3G5vbmUCEAAAbW50clJHQiBYWVogB+oACgAZAAAAAAAAYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1ub25lAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJZGVzYwAAAPAAAABsY3BydAAAAVwAAAAhd3RwdAAAAYAAAAAUclhZWgAAAZQAAAAUZ1hZWgAAAagAAAAUYlhZWgAAAbwAAAAUclRSQwAAAdAAAAgMZ1RSQwAAAdAAAAgMYlRSQwAAAdAAAAgMZGVzYwAAAAAAAAASc1JHQiBJRUM2MTk2Ni0yLjEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAdGV4dAAAAABObyBjb3B5cmlnaHQsIHVzZSBmcmVlbHkAAAAAWFlaIAAAAAAAAPbWAAEAAAAA0y1YWVogAAAAAAAAb6MAADj2AAADkVhZWiAAAAAAAABilAAAt4UAABjcWFlaIAAAAAAAACShAAAPhQAAttRjdXJ2AAAAAAAABAAAAAAFAAoADwAUABkAHgAjACgALQAyADcAOwBAAEUASgBPAFQAWQBeAGMAaABtAHIAdwB8AIEAhgCLAJAAlQCaAJ8ApACpAK4AsgC3ALwAwQDGAMsA0ADVANsA4ADlAOsA8AD2APsBAQEHAQ0BEwEZAR8BJQErATIBOAE+AUUBTAFSAVkBYAFnAW4BdQF8AYMBiwGSAZoBoQGpAbEBuQHBAckB0QHZAeEB6QHyAfoCAwIMAhQCHQImAi8COAJBAksCVAJdAmcCcQJ6AoQCjgKYAqICrAK2AsECywLVAuAC6wL1AwADCwMWAyEDLQM4A0MDTwNaA2YDcgN+A4oDlgOiA64DugPHA9MD4APsA/kEBgQTBCAELQQ7BEgEVQRjBHEEfgSMBJoEqAS2BMQE0wThBPAE/gUNBRwFKwU6BUkFWAVnBXcFhgWWBaYFtQXFBdUF5QX2BgYGFgYnBjcGSAZZBmoGewaMBp0GrwbABtEG4wb1BwcHGQcrBz0HTwdhB3QHhgeZB6wHvwfSB+UH+AgLCB8IMghGCFoIbgiCCJYIqgi+CNII5wj7CRAJJQk6CU8JZAl5CY8JpAm6Cc8J5Qn7ChEKJwo9ClQKagqBCpgKrgrFCtwK8wsLCyILOQtRC2kLgAuYC7ALyAvhC/kMEgwqDEMMXAx1DI4MpwzADNkM8w0NDSYNQA1aDXQNjg2pDcMN3g34DhMOLg5JDmQOfw6bDrYO0g7uDwkPJQ9BD14Peg+WD7MPzw/sEAkQJhBDEGEQfhCbELkQ1xD1ERMRMRFPEW0RjBGqEckR6BIHEiYSRRJkEoQSoxLDEuMTAxMjE0MTYxODE6QTxRPlFAYUJxRJFGoUixStFM4U8BUSFTQVVhV4FZsVvRXgFgMWJhZJFmwWjxayFtYW+hcdF0EXZReJF64X0hf3GBsYQBhlGIoYrxjVGPoZIBlFGWsZkRm3Gd0aBBoqGlEadxqeGsUa7BsUGzsbYxuKG7Ib2hwCHCocUhx7HKMczBz1HR4dRx1wHZkdwx3sHhYeQB5qHpQevh7pHxMfPh9pH5Qfvx/qIBUgQSBsIJggxCDwIRwhSCF1IaEhziH7IiciVSKCIq8i3SMKIzgjZiOUI8Ij8CQfJE0kfCSrJNolCSU4JWgllyXHJfcmJyZXJocmtyboJxgnSSd6J6sn3CgNKD8ocSiiKNQpBik4KWspnSnQKgIqNSpoKpsqzysCKzYraSudK9EsBSw5LG4soizXLQwtQS12Last4S4WLkwugi63Lu4vJC9aL5Evxy/+MDUwbDCkMNsxEjFKMYIxujHyMioyYzKbMtQzDTNGM38zuDPxNCs0ZTSeNNg1EzVNNYc1wjX9Njc2cjauNuk3JDdgN5w31zgUOFA4jDjIOQU5Qjl/Obw5+To2OnQ6sjrvOy07azuqO+g8JzxlPKQ84z0iPWE9oT3gPiA+YD6gPuA/IT9hP6I/4kAjQGRApkDnQSlBakGsQe5CMEJyQrVC90M6Q31DwEQDREdEikTORRJFVUWaRd5GIkZnRqtG8Ec1R3tHwEgFSEtIkUjXSR1JY0mpSfBKN0p9SsRLDEtTS5pL4kwqTHJMuk0CTUpNk03cTiVObk63TwBPSU+TT91QJ1BxULtRBlFQUZtR5lIxUnxSx1MTU19TqlP2VEJUj1TbVShVdVXCVg9WXFapVvdXRFeSV+BYL1h9WMtZGllpWbhaB1pWWqZa9VtFW5Vb5Vw1XIZc1l0nXXhdyV4aXmxevV8PX2Ffs2AFYFdgqmD8YU9homH1YklinGLwY0Njl2PrZEBklGTpZT1lkmXnZj1mkmboZz1nk2fpaD9olmjsaUNpmmnxakhqn2r3a09rp2v/bFdsr20IbWBtuW4SbmtuxG8eb3hv0XArcIZw4HE6cZVx8HJLcqZzAXNdc7h0FHRwdMx1KHWFdeF2Pnabdvh3VnezeBF4bnjMeSp5iXnnekZ6pXsEe2N7wnwhfIF84X1BfaF+AX5ifsJ/I3+Ef+WAR4CogQqBa4HNgjCCkoL0g1eDuoQdhICE44VHhauGDoZyhteHO4efiASIaYjOiTOJmYn+imSKyoswi5aL/IxjjMqNMY2Yjf+OZo7OjzaPnpAGkG6Q1pE/kaiSEZJ6kuOTTZO2lCCUipT0lV+VyZY0lp+XCpd1l+CYTJi4mSSZkJn8mmia1ZtCm6+cHJyJnPedZJ3SnkCerp8dn4uf+qBpoNihR6G2oiailqMGo3aj5qRWpMelOKWpphqmi6b9p26n4KhSqMSpN6mpqhyqj6sCq3Wr6axcrNCtRK24ri2uoa8Wr4uwALB1sOqxYLHWskuywrM4s660JbSctRO1irYBtnm28Ldot+C4WbjRuUq5wro7urW7LrunvCG8m70VvY++Cr6Evv+/er/1wHDA7MFnwePCX8Lbw1jD1MRRxM7FS8XIxkbGw8dBx7/IPci8yTrJuco4yrfLNsu2zDXMtc01zbXONs62zzfPuNA50LrRPNG+0j/SwdNE08bUSdTL1U7V0dZV1tjXXNfg2GTY6Nls2fHadtr724DcBdyK3RDdlt4c3qLfKd+v4DbgveFE4cziU+Lb42Pj6+Rz5PzlhOYN5pbnH+ep6DLovOlG6dDqW+rl63Dr++yG7RHtnO4o7rTvQO/M8Fjw5fFy8f/yjPMZ86f0NPTC9VD13vZt9vv3ivgZ+Kj5OPnH+lf65/t3/Af8mP0p/br+S/7c/23//w==';
let _srgbIcc=null; const srgbIcc=()=>_srgbIcc||(_srgbIcc=Uint8Array.from(atob(SRGB_ICC_B64),c=>c.charCodeAt(0)));
const SRGB_D50=[0.4360747,0.3850649,0.1430804, 0.2225045,0.7168786,0.0606169, 0.0139322,0.0971045,0.7141733];
function m3inv(m){ const [a,b,c,d,e,f,g,h,i]=m, A=e*i-f*h, B=f*g-d*i, C=d*h-e*g, det=a*A+b*B+c*C;
  return [A/det,(c*h-b*i)/det,(b*f-c*e)/det, B/det,(a*i-c*g)/det,(c*d-a*f)/det, C/det,(b*g-a*h)/det,(a*e-b*d)/det]; }
function m3mul(p,q){ const r=new Array(9); for (let y=0;y<3;y++) for (let x=0;x<3;x++) r[y*3+x]=p[y*3]*q[x]+p[y*3+1]*q[3+x]+p[y*3+2]*q[6+x]; return r; }
let SRGB_ENC=null; // linear 0..1 (4096 steps) → sRGB 8-bit
function srgbEnc(){ if (!SRGB_ENC){ SRGB_ENC=new Uint8Array(4096); for (let i=0;i<4096;i++) SRGB_ENC[i]=Math.round(lin2srgb(i/4095)); } return SRGB_ENC; }
function iccParse(u){ try{ return iccParse0(u); }catch(e){ console.warn('ICC profile unreadable', e); return null; } } // №126: a damaged profile must not stop the PSD from opening
function iccParse0(u){
  if (!u || u.length<132) return null;
  const v=new DataView(u.buffer,u.byteOffset,u.byteLength), str=(o,n)=>String.fromCharCode(...u.subarray(o,o+n));
  const P={space:str(16,4), cls:str(12,4), name:'', conv:null, srgb:false}, tags={}, n=v.getUint32(128);
  for (let k=0;k<n && 132+k*12+12<=u.length;k++){ const o=132+k*12; tags[str(o,4)]=[v.getUint32(o+4), v.getUint32(o+8)]; }
  try{ const t=tags.desc; if (t){ const [o]=t, ty=str(o,4);
      if (ty==='desc'){ const len=v.getUint32(o+8); P.name=str(o+12,Math.max(0,len-1)); }
      else if (ty==='mluc'){ const len=v.getUint32(o+20), off=v.getUint32(o+24); let s=''; for (let i=0;i<len;i+=2) s+=String.fromCharCode(v.getUint16(o+off+i)); P.name=s; } } }catch(_){}
  P.name=P.name.replace(/\0+$/,'').trim();
  const trc=tg=>{ const t=tags[tg]; if (!t) return null; const [o]=t, ty=str(o,4), T=new Float32Array(256);
    if (ty==='curv'){ const c=v.getUint32(o+8);
      if (c===0) for (let i=0;i<256;i++) T[i]=i/255;
      else if (c===1){ const g=v.getUint16(o+12)/256; for (let i=0;i<256;i++) T[i]=Math.pow(i/255,g); }
      else for (let i=0;i<256;i++){ const x=i/255*(c-1), a=Math.floor(x), b=Math.min(c-1,a+1), f=x-a; T[i]=(v.getUint16(o+12+a*2)*(1-f)+v.getUint16(o+12+b*2)*f)/65535; }
      return T; }
    if (ty==='para'){ const fn=v.getUint16(o+8), p=[]; for (let k=0;k<7;k++) p.push(o+12+k*4+4<=u.length ? v.getInt32(o+12+k*4)/65536 : 0);
      const [g,a,b,c,d,e,f]=p;
      for (let i=0;i<256;i++){ const X=i/255; let Y;
        if (fn===0) Y=Math.pow(X,g);
        else if (fn===1) Y= X>=-b/a ? Math.pow(a*X+b,g) : 0;
        else if (fn===2) Y= X>=-b/a ? Math.pow(a*X+b,g)+c : c;
        else if (fn===3) Y= X>=d ? Math.pow(a*X+b,g) : c*X;
        else if (fn===4) Y= X>=d ? Math.pow(a*X+b,g)+e : c*X+f;
        else return null;
        T[i]=Math.min(1,Math.max(0,Y||0)); }
      return T; }
    return null; };
  const xyz=tg=>{ const t=tags[tg]; if (!t || str(t[0],4)!=='XYZ ') return null; const o=t[0]; return [v.getInt32(o+8)/65536, v.getInt32(o+12)/65536, v.getInt32(o+16)/65536]; };
  if (P.space==='RGB '){ const r=xyz('rXYZ'), g=xyz('gXYZ'), b=xyz('bXYZ'), T=[trc('rTRC'),trc('gTRC'),trc('bTRC')];
    if (r && g && b && T.every(Boolean)){ const src=[r[0],g[0],b[0], r[1],g[1],b[1], r[2],g[2],b[2]]; P.conv={T, M:m3mul(m3inv(SRGB_D50), src)}; } }
  if (P.conv){ // sRGB under any name ("sRGB built-in", "IEC 61966-2.1 Default RGB…"): converting changes nothing visible
    const enc=srgbEnc(), {T,M}=P.conv; let worst=0;
    for (const [R,G,B] of [[10,20,30],[128,64,200],[250,240,5],[77,180,90],[255,255,255],[255,0,0],[0,255,0],[0,0,255],[200,200,200]]){
      const lr=T[0][R], lg=T[1][G], lb=T[2][B], o=[M[0]*lr+M[1]*lg+M[2]*lb, M[3]*lr+M[4]*lg+M[5]*lb, M[6]*lr+M[7]*lg+M[8]*lb];
      [R,G,B].forEach((x,k)=>{ worst=Math.max(worst, Math.abs(enc[Math.round(Math.min(1,Math.max(0,o[k]))*4095)]-x)); }); }
    P.srgb = worst<=2;
  } else P.srgb = /srgb|61966/i.test(P.name);
  return P;
}
function iccConvertCanvas(c, conv){
  if (!c || !c.width || !c.height) return;
  const x=ctx2(c,{willReadFrequently:true}), im=x.getImageData(0,0,c.width,c.height), d=im.data, enc=srgbEnc(), [T0,T1,T2]=conv.T, M=conv.M;
  for (let i=0;i<d.length;i+=4){ if (!d[i+3]) continue;
    const r=T0[d[i]], g=T1[d[i+1]], b=T2[d[i+2]];
    let o=M[0]*r+M[1]*g+M[2]*b; d[i]  =enc[o<=0?0:o>=1?4095:(o*4095+0.5)|0];
    o=M[3]*r+M[4]*g+M[5]*b;     d[i+1]=enc[o<=0?0:o>=1?4095:(o*4095+0.5)|0];
    o=M[6]*r+M[7]*g+M[8]*b;     d[i+2]=enc[o<=0?0:o>=1?4095:(o*4095+0.5)|0]; }
  x.putImageData(im,0,0);
}
const iccAsk=(name)=>new Promise(res=>{ const nm=escapeHtml(name||'без названия');
  const d=dialog(`<h3>Цветовой профиль файла</h3><p>В файле профиль «${nm}». Проявка работает в sRGB.</p>
    <p>«Преобразовать» — цвета на вид останутся теми же, что в Фотошопе (то же, что «Редактирование → Преобразовать в профиль»). «Оставить» — числа цветов не трогаются, но картинка будет выглядеть иначе, обычно тусклее.</p>`,
    [['Оставить как есть',()=>res(false)], ['Преобразовать в sRGB',()=>res(true),true]]);
  const s=d.closest('.scrim'); if (s) s.addEventListener('pointerdown',e=>{ if(e.target===s) res(false); }); });
async function iccOnOpen(prof){ // after openPsd has built the layers of `doc`
  if (!prof || prof.srgb) return;
  if (!prof.conv){ toast('Профиль файла «'+(prof.name||prof.space.trim())+'» Проявка не переводит — цвета показаны как sRGB',4200); return; }
  const wasBusy=!!document.querySelector('#busy:not([hidden])'); busy(false);
  const go=await iccAsk(prof.name);
  if (!go){ toast('Оставила числа цветов как в файле',1800); if (wasBusy) busy(true,'Открываю…'); return; }
  busy(true,'Перевожу в sRGB…'); await nextFrame();
  const D=doc; D._iccConv=true; // №268: not the same as the file any more — Ctrl+S must write
  for (const L of D.layers){ if (isGroup(L) || L.kind==='adj') continue;
    if (L.smart && L.smart.src){ iccConvertCanvas(L.smart.src, prof.conv); smartRender(L); } else iccConvertCanvas(L.canvas, prof.conv);
    await nextFrame(); }
  toast(prof.name ? 'Переведено из «'+prof.name+'» в sRGB' : 'Переведено в sRGB',2000);
}
/* add the sRGB profile to a finished PNG / JPEG blob (iCCP chunk / APP2 segment); if the file already has one — as is */
async function blobSrgb(blob){
  try{
    const u=new Uint8Array(await blob.arrayBuffer()), icc=srgbIcc();
    if (u[0]===0x89 && u[1]===0x50 && u[2]===0x4E && u[3]===0x47){
      for (let p=8; p+8<=u.length; ){ const len=(u[p]<<24|u[p+1]<<16|u[p+2]<<8|u[p+3])>>>0, ty=String.fromCharCode(u[p+4],u[p+5],u[p+6],u[p+7]);
        if (ty==='iCCP' || ty==='sRGB') return blob; if (ty==='IDAT' || ty==='IEND') break; p+=12+len; }
      const name='sRGB IEC61966-2.1', z=fflate.zlibSync(icc,{level:9}), data=new Uint8Array(name.length+2+z.length);
      for (let i=0;i<name.length;i++) data[i]=name.charCodeAt(i); data.set(z,name.length+2);
      const ch=new Uint8Array(12+data.length), v=new DataView(ch.buffer); v.setUint32(0,data.length); ch.set([0x69,0x43,0x43,0x50],4); ch.set(data,8);
      v.setUint32(8+data.length, ~crc32(ch.subarray(4,8+data.length))>>>0);
      const at=8+25; return new Blob([u.subarray(0,at), ch, u.subarray(at)], {type:blob.type||'image/png'}); }
    if (u[0]===0xFF && u[1]===0xD8){
      for (let p=2; p+4<=u.length && u[p]===0xFF; ){ const m=u[p+1], len=u[p+2]<<8|u[p+3];
        if (m===0xE2 && String.fromCharCode(...u.subarray(p+4,p+15))==='ICC_PROFILE') return blob; if (m===0xDA) break; p+=2+len; }
      const seg=new Uint8Array(4+14+icc.length); seg.set([0xFF,0xE2,(seg.length-2)>>8,(seg.length-2)&255],0);
      for (let i=0;i<11;i++) seg[4+i]='ICC_PROFILE'.charCodeAt(i); seg[15]=0; seg[16]=1; seg[17]=1; seg.set(icc,18);
      let at=2; if (u[2]===0xFF && u[3]===0xE0) at=4+(u[4]<<8|u[5]); // after JFIF
      return new Blob([u.subarray(0,at), seg, u.subarray(at)], {type:blob.type||'image/jpeg'}); }
  }catch(e){ console.warn('srgb tag', e); }
  return blob;
}

/* ============ №107 «Сдать кат»: проверка по стандарту Senses → PSD + PNG 1500×2000 одной кнопкой ============
   PC: both files go into one remembered folder (the first time — choose it). iPad: one share sheet with both files. */
const DELIVER_PNG_W=1500;
const deliverDefaultName=L=>/^(слой|layer|группа|group)\s*\d*$/i.test(L.name.trim()) || /\s(копия|copy)(\s\d+)?$/i.test(L.name);
function layerEmpty(L){ const c=mk(48,64), x=ctx2(c,{willReadFrequently:true}); x.drawImage(L.canvas,0,0,48,64); const d=x.getImageData(0,0,48,64).data; for (let i=3;i<d.length;i+=4) if (d[i]>2) return false; return true; }
function deliverChecks(){
  const out=[], add=(st,t,d,fix)=>out.push({st,t,d,fix}), W=doc.w, H=doc.h, ratio=W*4===H*3;
  const SZ=safeLayer(), LS=doc.layers.filter(L=>L!==SZ), px=LS.filter(L=>!isGroup(L) && L.kind!=='adj'), adj=doc.layers.filter(isAdj);
  // 1. size
  if (ratio && W===DELIVER_PNG_W) add('ok','Размер '+W+'×'+H,''); // №112: the working size is 1500×2000 again
  else if (ratio && W>DELIVER_PNG_W) add('info','Размер '+W+'×'+H,'Больше стандарта: PSD уйдёт как есть, PNG — '+DELIVER_PNG_W+'×'+DELIVER_PNG_W*4/3);
  else add('bad','Размер '+W+'×'+H, ratio ? 'Меньше 1500×2000 — PNG будет растянут' : 'Не 3:4. Кат — 1500×2000. Поправь «Размером холста» или кадрированием',
    {label:'Размер холста…', fn:()=>canvasSizeDialog()});
  // 2. dpi
  if ((doc.dpi||72)===300) add('ok','300 ppi',''); else add('warn',(doc.dpi||72)+' ppi','По стандарту 300 ppi (на пиксели не влияет)', {label:'Поставить 300', fn:()=>{ const o=doc.dpi; doc.dpi=300; pushHist({undo(){ doc.dpi=o; }, redo(){ doc.dpi=300; }}); markDirty(); return true; }});
  // 3. characters / clean background
  const live=px.filter(L=>!layerEmpty(L)), chr=live.find(L=>/перс|героин|герой|char|figure|people/i.test(L.name)), bg=live.find(L=>/фон|bg\b|back|задн|чист/i.test(L.name));
  if (live.length<2) add('bad','Персонажи и фон — одним слоем','По стандарту: персонажи отдельным слоем, зачищенный фон слоем ниже');
  else if (chr && bg) add('ok','Персонажи и фон раздельно','«'+chr.name+'» и «'+bg.name+'»');
  else add('warn','Персонажи / фон не подписаны', 'Не нашла по именам слой персонажей и слой фона. Назови их, например «Персонажи» и «Фон» (двойной клик по слою)');
  // 4. corrections: since 25.10 the leads want no correction folder — it is merged into the background and the characters before delivery
  const adjOn=adj.filter(L=>seen(L)), adjOff=adj.length-adjOn.length; // №126: a layer in a hidden folder is hidden too
  if (adjOn.length) add('warn','Коррекция не впечатана: '+adjOn.length, 'Папку с коррекцией не сдаём — примени её к фону и к персонажам («Слить вниз» на корр. слое). '+adjOn.slice(0,4).map(L=>'«'+L.name+'»').join(', ')+(adjOn.length>4?' и ещё '+(adjOn.length-4):''));
  else if (adjOff) add('warn','Скрытая коррекция уйдёт в PSD: '+adjOff, 'На PNG не влияет, но папку коррекции не сдаём — удали скрытые корр. слои, если они не нужны');
  else add('ok','Коррекция впечатана','');
  // 5. names / empty / hidden
  const dn=LS.filter(deliverDefaultName); if (dn.length) add('warn','Слои не подписаны', dn.slice(0,5).map(L=>'«'+L.name+'»').join(', ')+(dn.length>5?' и ещё '+(dn.length-5):'')); else add('ok','Слои подписаны','');
  const emp=px.filter(L=>!live.includes(L)); if (emp.length) add('warn','Пустые слои', emp.slice(0,5).map(L=>'«'+L.name+'»').join(', '));
  const hid=LS.filter(L=>!L.visible); if (hid.length) add('info','Скрытые слои: '+hid.length,'Уйдут в PSD скрытыми — проверь, что так и задумано');
  // 6. pure black / blown highlights (on a small copy of the picture)
  try{ const k=Math.min(1,600/Math.max(W,H)), c=compositeBelow({x:0,y:0,w:W,h:H},Math.round(W*k),Math.round(H*k),doc.layers.length), d=ctx2(c,{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data;
    let n=0,b=0,w=0; for (let i=0;i<d.length;i+=4){ if (d[i+3]<250) continue; n++; const mx=Math.max(d[i],d[i+1],d[i+2]), mn=Math.min(d[i],d[i+1],d[i+2]); if (mx<=3) b++; else if (mn>=252) w++; }
    const pb=n?b/n*100:0, pw=n?w/n*100:0, f=v=>v<0.1?'<0,1':v.toFixed(1);
    if (pb>0.3) add('warn','Чистый чёрный: '+f(pb)+'% кадра','Стандарт запрещает провалы в чистый чёрный — в тенях нужны рефлексы'); else add('ok','Нет провалов в чистый чёрный','');
    if (pw>1) add('warn','Пересвет: '+f(pw)+'% кадра','Много чисто белого — проверь, не выбиты ли света'); }catch(e){ console.warn(e); }
  // 7. safe zone (a look, not a check)
  add('info','Безопасная зона 900 px','Всё сюжетно важное — в центральных 900 px по ширине. Слой разметки в файлы не попадёт', {label: SZ&&SZ.visible ? 'Скрыть' : 'Показать', fn:()=>{ safeZoneToggle(); return true; }});
  return out; }
async function deliverDir(pick){ // the remembered folder for deliveries (PC)
  let h=null; try{ h=await idbGet('deliverDir'); }catch(_){}
  if (h && !pick){ try{ let p=await h.queryPermission({mode:'readwrite'}); if (p!=='granted') p=await h.requestPermission({mode:'readwrite'}); if (p==='granted') return h; }catch(_){} }
  if (!pick && !h) return null;
  h=await window.showDirectoryPicker({id:'proyavka-deliver', mode:'readwrite'}); try{ await idbPut({deliverDir:h}); }catch(_){} return h; }
const deliverDesk=()=>IS_DESK && !nativeApp && !!window.showDirectoryPicker;
function deliverDialog(){
  if (!doc){ toast('Сначала открой кат'); return; } if (panelBusy && panelBusy()) return;
  const C=deliverChecks(), bad=C.some(c=>c.st==='bad'), ic={ok:'✓',warn:'!',bad:'✕',info:'i'};
  const d=dialog('<h3>Сдать кат</h3><p class="dvp">PSD + PNG '+DELIVER_PNG_W+'×'+DELIVER_PNG_W*4/3+' — одной кнопкой. Сначала проверка по стандарту.</p><label class="dvn">Имя файла<input type="text" spellcheck="false"></label><div class="dvl"></div><div class="dvf"></div>',
    [[bad?'Сдать всё равно':'Сдать', dd=>{ deliverGo(dd.querySelector('.dvn input').value); }, true],
     ...(deliverDesk() ? [] : [['Архивом — для Телеграма', dd=>{ deliverGo(dd.querySelector('.dvn input').value, true); }]]), ['Отмена', null]]); // №131
  d.classList.add('dlgdv');
  const inp=d.querySelector('.dvn input'); inp.value=safeName(); inp.onkeydown=e=>{ e.stopPropagation(); if (e.key==='Enter') d.querySelector('.actions .pri').click(); };
  const l=d.querySelector('.dvl');
  for (const c of C){ const r=document.createElement('div'); r.className='dvr '+c.st; r.innerHTML='<i></i><div><b></b><small></small></div>'; r.querySelector('i').textContent=ic[c.st]; r.querySelector('b').textContent=c.t; r.querySelector('small').textContent=c.d||'';
    if (c.fix){ const b=document.createElement('button'); b.textContent=c.fix.label; b.onclick=()=>{ const again=c.fix.fn(); if (again===true){ d.closest('.scrim').remove(); deliverDialog(); } else d.closest('.scrim').remove(); }; r.append(b); }
    l.append(r); }
  const f=d.querySelector('.dvf');
  if (deliverDesk()){ f.innerHTML='<span>Папка: <b>…</b></span><button>Сменить…</button>'; idbGet('deliverDir').then(h=>{ f.querySelector('b').textContent=h?h.name:'выберу при сдаче'; }).catch(()=>{});
    f.querySelector('button').onclick=async()=>{ try{ const h=await deliverDir(true); f.querySelector('b').textContent=h.name; }catch(e){ if (!(e&&e.name==='AbortError')) toast('Папка не выбралась: '+e.message,3000); } }; }
  else f.innerHTML='<span>Откроется «Поделиться» с двумя файлами — сохрани в «Файлы» или отправь. В Телеграм — кнопкой «Архивом»: иначе он сведёт и сожмёт их в фото.</span>';
  if (IS_DESK) setTimeout(()=>{ try{ inp.focus(); inp.select(); }catch(_){} },50);
}
async function deliverGo(name, zip){ // zip (№131, iPad): both files in one .zip — Telegram turns a shared .psd / .png into a squeezed photo
  name=(name||safeName()).replace(/[\\/:*?"<>|]+/g,'_').trim()||safeName();
  let dir=null; const D=doc, n0=D.editN|0; // №238: delivered — the cut is in a PSD
  if (deliverDesk()){ try{ dir=await deliverDir(false) || await deliverDir(true); }catch(e){ if (e&&e.name==='AbortError') toast('Сдача отменена'); else toast('Папка недоступна: '+e.message,3000); return; } }
  busy(true,'Собираю PSD и PNG…'); await nextFrame();
  let files;
  try{ const SZ=safeLayer(), at=SZ?doc.layers.indexOf(SZ):-1; let buf, flat; // the safe-zone marking stays out of the delivered files
    if (SZ) doc.layers.splice(at,1);
    try{ if (typeof glDelivered==='function') glDelivered(); }catch(_){} // №236 the genfill journal: how each kept fill looks in the delivered frame (no safe-zone marks)
    try{ buf=psdBuffer(); flat=flatten(doc.w*4===doc.h*3 ? DELIVER_PNG_W/doc.w : 0.5); } finally{ if (SZ) doc.layers.splice(at,0,SZ); }
    const psd=new Blob([buf],{type:'image/vnd.adobe.photoshop'}), png=await blobSrgb(await toBlob(to8(flat),'image/png'));
    files=[[name+'.psd',psd],[name+'.png',png]];
    if (zip && !dir){ const z={}; for (const [n,b] of files) z[n]=new Uint8Array(await b.arrayBuffer()); files=[[name+'.zip', new Blob([fflate.zipSync(z,{level:0})],{type:'application/zip'})]]; } }
  catch(e){ busy(false); console.error(e); toast('Не собралось: '+(e.message||'ошибка'),4000); return; }
  busy(false);
  try{
    if (dir){ for (const [n,b] of files){ const fh=await dir.getFileHandle(n,{create:true}), w=await fh.createWritable(); await w.write(b); await w.close(); }
      docSavedMark(D, n0); toast('Сдано в «'+dir.name+'»: '+files.map(f=>f[0]).join(' + '),3200); return; }
    await dlReady;
    if (!nativeApp && !dl){ const F=files.map(([n,b])=>new File([b],n,{type:b.type}));
      if (navigator.canShare && navigator.canShare({files:F})){ try{ await navigator.share({files:F}); docSavedMark(D, n0); toast('Готово: '+files.map(f=>f[0]).join(' + '),2600); return; }catch(e){ if (e&&e.name==='AbortError'){ toast('Сдача отменена'); return; } } } }
    for (const [n,b] of files) await saveFile(n,b);
  }catch(e){ console.error(e); toast('Не записалось: '+(e.message||'ошибка'),4000); }
}
const safeName=()=> (doc.name||'proyavka').replace(/[\\/:*?"<>|]+/g,'_');

/* ============ «Облачная папка» (№132 «Каты на ПК», переименована в №164): the PC's working folder (bridge /files/…) is where the cut-scenes live.
   Open from the iPad, Save goes back to the same file; the bridge keeps versions in _версии (№164: also a copy of every Proyavka save,
   so a later Photoshop save on the PC cannot wipe the iPad's work). The file changed on the PC meanwhile — ask. The PC does not answer —
   the file waits on the iPad (IndexedDB) and is sent by itself when the PC is back (a clash then — saved next to it as a copy).
   №164: status dot (home / Tailscale / off / waiting), «‹ Наверх», thumbnails, versions, «поменяли на ПК» on return. */
const CATS_Q='catsQueue', CATS_DIR='proyavka.cats.dir', CATS_SAVE_DIR='proyavka.cats.savedir';
const CATS_NAME='Облачная папка', CATS_IN='в облачную папку', CATS_IN2='в облачной папке';
const catsSize=n=> n>=1048576 ? (n/1048576).toFixed(n>=104857600?0:1).replace('.',',')+' МБ' : Math.max(1,Math.round(n/1024))+' КБ';
const catsDate=t=>{ const d=new Date(t), hm=d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}); return d.toDateString()===new Date().toDateString() ? 'сегодня '+hm : d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})+' '+hm; };
const catsJoin=(a,b)=> [a,b].filter(Boolean).join('/');
const catsName=p=> String(p).split('/').pop();
const catsEsc=t=> String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;');
const catsLs=(k,v)=>{ try{ if (v===undefined) return localStorage.getItem(k)||''; localStorage.setItem(k,v); }catch(_){ return ''; } };
const CATS_TRY=[]; // №162: what each try to the PC did — said in the window when the folder does not load
const catsVia=b=> b && b===clean(genCfg.sdRemote) && b!==clean(genCfg.sdUrl) ? 'через Tailscale' : b===BR.local && BR.local ? 'этот компьютер' : 'по домашней сети';
/* №164 status: where the folder is reachable from right now — painted on «Начало», in the menu and in the window */
let catsQN=0;
function catsState(){ const b=BR.base;
  if (!BR.at) return {k:'wait', t:'проверяю связь…'};
  if (!b) return {k:'off', t: (clean(genCfg.sdUrl)||clean(genCfg.sdRemote)||BR.local) ? 'компьютер не отвечает' : 'адрес компьютера не задан'};
  const v=catsVia(b), ts=v==='через Tailscale'; return {k: ts ? 'ts' : 'ok', t:'на связи · '+v, s:'на связи · '+(ts?'Tailscale':v==='этот компьютер'?'этот ПК':'дома')}; }
function catsStatusPaint(){ const s=catsState(), q=catsQN ? ' · ждут отправки: '+catsQN : '';
  document.querySelectorAll('.cdot').forEach(el=>{ el.className='cdot '+s.k; el.title=s.t; });
  const m=$('#mCats'); if (m) m.textContent=(s.s||s.t)+q;
  const h=document.querySelector('#home [data-h="cats"] small'); if (h) h.textContent=(s.s||s.t)+q;
  const w=document.querySelector('.dlgcats .cst'); if (w) w.textContent=s.t+q; }
async function catsFetch(path, opt={}, ms=30000){
  let base=sdBase(); if (!base){ if (IS_DESK && typeof pcAutoConnect==='function') try{ await pcAutoConnect(); }catch(_){} base=sdBase()||await bridgePick(true); }
  if (!base){ CATS_TRY.push({via:'', why:(clean(genCfg.sdUrl)||clean(genCfg.sdRemote)) ? 'ни один адрес компьютера не ответил на проверку' : 'адрес компьютера не задан'}); throw new Error('nobridge'); }
  const go=async b=>{ const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(), ms), t0=Date.now();
    try{ const r=await fetch(b+path, Object.assign({cache:'no-store'}, opt, {signal:ctl.signal})); return r; }
    catch(e){ CATS_TRY.push({via:catsVia(b), why: e.name==='AbortError' ? 'не ответил за '+Math.round((Date.now()-t0)/1000)+' с' : 'не пускает — сеть или сертификат ('+(e.message||e.name)+')'}); throw e; }
    finally{ clearTimeout(T); } };
  try{ return await go(base); }
  catch(e){ const nb=await bridgePick(true); if (nb && nb!==base){ try{ return await go(nb); }catch(_){} } throw new Error('offline'); } }
const catsWhy=e=> e.message==='nobridge' ? 'Проявка ещё не знает адрес компьютера: ✦ ИИ → Настройки генерации → Свой ПК' : e.message==='offline' ? 'компьютер не отвечает — включён? мост запущен?' : (e.message||'ошибка');
function catsBind(D, pc, name){ D.pc={path:pc.path, mtime:pc.mtime||0}; D.fileName=name||catsName(pc.path); D.catsWarned=0; D.pcQueued=false; D.fileChN=undefined;
  if (D.fileHandle){ D.fileHandle=null; idbPut({[PFX(D.id)+'fh']:null}).catch(()=>{}); } // №161: like Photoshop «Save As» — from now on Ctrl+S writes to the PC folder
  const t=TABS.list.find(x=>x.id===D.id); if (t){ t.file=D.fileName; t.pc=D.pc; }
  if (D===doc){ try{ setText('#docName span', docLabel(D)); }catch(_){} tabsRender(); markDirty(); } else D._metaDirty=true; }
function catsUnbind(t){ // №200: its file was deleted from the cloud folder — the document stays on this device, not bound to the PC any more
  const D=t.doc; t.pc=null; if (!D) return; D.pc=null; D.pcDirty=false; D.pcQueued=false; D.pcAutoOff=false;
  if (D===doc){ try{ setText('#docName span', docLabel(D)); }catch(_){} tabsRender(); try{ pcStateMark(); }catch(_){} } pcMetaPatch(D); }
const catsThumbOk=()=> (BR.cats|0)>=2 && !!sdBase();
const catsThumbUrl=(rel,mt,w)=> sdBase()+'/files/thumb?p='+encodeURIComponent(rel)+'&w='+(w||112)+'&m='+(mt||0);

async function catsDialog(mode){
  if (mode==='save' && !doc){ toast('Сначала открой кат'); return; } if (!settle()) return;
  let cur=catsLs(CATS_DIR); if (mode==='save') cur = doc.pc ? doc.pc.path.split('/').slice(0,-1).join('/') : catsLs(CATS_SAVE_DIR);
  let items=[];
  const d=dialog('<h3><span class="cdot"></span>'+(mode==='save'?'Сохранить '+CATS_IN:CATS_NAME)+'</h3><p class="cst"></p><div class="ctp"></div><div class="ctl"></div>'+(mode==='save'?'<label class="ctn">Имя файла<input type="text" spellcheck="false" autocomplete="off"></label>':''),
    [...(mode==='save'?[['Сохранить сюда', dd=>{ catsSaveAs(cur, dd.querySelector('.ctn input').value, items); }, true]]:[]),
     ['＋ Папка', ()=>{ catsMkdir(); return false; }], ['Закрыть', null]]);
  d.classList.add('dlgcats'); catsStatusPaint();
  const crumbs=d.querySelector('.ctp'), list=d.querySelector('.ctl'), inp=d.querySelector('.ctn input');
  if (inp){ inp.value=doc.pc ? catsName(doc.pc.path).replace(/\.(png|jpe?g|webp)$/i,'.psd') : safeName()+'.psd'; inp.onkeydown=e=>{ e.stopPropagation(); if (e.key==='Enter') d.querySelector('.actions .pri').click(); }; }
  const msg=t=>{ list.innerHTML=''; const p=document.createElement('p'); p.className='ctm'; p.textContent=t; list.append(p); return p; };
  const upRow=()=>{ const b=document.createElement('button'); b.className='ctr dir up'; b.innerHTML='<i>‹</i><b>Наверх</b><small></small>';
    b.querySelector('small').textContent=cur.includes('/') ? cur.split('/').slice(0,-1).join(' › ') : CATS_NAME; b.onclick=()=>load(cur.split('/').slice(0,-1).join('/')); return b; };
  let gen=0;
  async function load(rel){
    const my=++gen; CATS_TRY.length=0; let j;
    const p0=msg('Связываюсь с компьютером…'), t0=Date.now(), tick=setInterval(()=>{ if (my===gen && p0.isConnected) p0.textContent='Связываюсь с компьютером… '+Math.round((Date.now()-t0)/1000)+' с'; }, 1000);
    try{ const r=await catsFetch('/files/list?p='+encodeURIComponent(rel), {}, 9000); if (my!==gen) return; p0.textContent='Читаю папку…';
      j=await Promise.race([r.json().catch(()=>({})), new Promise((_,no)=>setTimeout(()=>no(new Error('компьютер начал отвечать и замолчал')), 9000))]);
      if (!r.ok) throw new Error(r.status===404 && /list/.test(r.url) && !j.error ? 'мост на компьютере старый — обнови его' : (j.error||'HTTP '+r.status)); }
    catch(e){ clearInterval(tick); if (my!==gen || !d.isConnected) return; if (rel && e.message!=='offline' && e.message!=='nobridge') return load('');
      catsStatusPaint();
      const p=msg('Не открылось: '+catsWhy(e)); // №162: say what was tried, and let her try again without closing the window
      if (CATS_TRY.length){ const u=document.createElement('small'); u.style.cssText='display:block;margin-top:6px;opacity:.8';
        u.textContent=CATS_TRY.map(x=>(x.via?'Компьютер '+x.via+': ':'')+x.why).join(' · '); p.append(u); }
      const b=document.createElement('button'); b.className='ctry'; b.textContent='↻ Повторить';
      b.onclick=()=>{ BR.at=0; load(rel); }; p.append(b); return; }
    clearInterval(tick); if (my!==gen || !d.isConnected) return; catsStatusPaint();
    cur=j.path||''; if (mode==='open') catsLs(CATS_DIR, cur);
    crumbs.innerHTML=''; const parts=cur?cur.split('/'):[];
    [CATS_NAME, ...parts].forEach((n,i)=>{ if (i){ const s=document.createElement('span'); s.textContent='›'; crumbs.append(s); }
      const b=document.createElement('button'); b.textContent=i?n:'☁ '+n; b.onclick=()=>load(parts.slice(0,i).join('/')); crumbs.append(b); });
    items=(j.items||[]).sort((a,b)=> (b.dir-a.dir) || (a.dir ? a.name.localeCompare(b.name,'ru') : b.mtime-a.mtime));
    list.innerHTML=''; if (cur) list.append(upRow());
    if (!items.length){ const p=document.createElement('p'); p.className='ctm';
      p.textContent = cur ? 'В папке «'+catsName(cur)+'» пусто'+(mode==='save'?' — можно сохранить сюда':'. Файлы — выше: «‹ Наверх»')
        : (mode==='save'?'Папка пустая — сохрани сюда первый файл':'Здесь пока пусто. Сохрани кат сюда из Проявки или положи PSD в эту папку на компьютере');
      list.append(p); }
    const thumbs=catsThumbOk();
    for (const it of items){ const rel=catsJoin(cur, it.name), row=document.createElement('div'); row.className='ctw';
      const b=document.createElement('button'); b.className='ctr'+(it.dir?' dir':''); row.append(b);
      b.innerHTML='<i></i><b></b><small></small>'; const ic=b.querySelector('i'); ic.textContent=it.dir?'📁':(it.name.split('.').pop()||'').toUpperCase();
      if (!it.dir && thumbs && !/\.psb$/i.test(it.name)){ const im=new Image(); im.loading='lazy'; im.decoding='async'; im.alt='';
        im.style.cssText='position:absolute;width:1px;height:1px;opacity:0'; im.onload=()=>{ ic.firstChild.nodeType===3 && ic.firstChild.remove(); im.style.cssText=''; ic.classList.add('th'); }; im.onerror=()=>im.remove(); ic.append(im); im.src=catsThumbUrl(rel, it.mtime); }
      b.querySelector('b').textContent=it.name;
      b.querySelector('small').textContent=it.dir?'':catsSize(it.size)+' · '+catsDate(it.mtime);
      b.onclick=()=>{ if (it.dir) return load(rel);
        if (mode==='save'){ if (inp){ inp.value=it.name; list.querySelectorAll('.ctr.on').forEach(x=>x.classList.remove('on')); b.classList.add('on'); } return; }
        d.closest('.scrim').remove(); catsOpenFile(rel, it); };
      if (!it.dir && mode==='open' && (BR.cats|0)>=2){ const v=document.createElement('button'); v.className='ctv'; v.title='Версии файла: прошлые сохранения с айпада, с ПК и из Фотошопа';
        v.innerHTML='<svg viewBox="0 0 24 24"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 4v4h4M12 7.5V12l3 2"/></svg>'; v.onclick=()=>catsVersions(rel, it); row.append(v); }
      if ((BR.cats|0)>=3){ const x=document.createElement('button'); x.className='ctv ctx'; x.title=it.dir?'Удалить папку (в Корзину на компьютере)':'Удалить файл (в Корзину на компьютере)'; // №200
        x.innerHTML='<svg viewBox="0 0 24 24"><path d="M4 7h16M10 7V4.5h4V7M6.5 7l1 12.5h9l1-12.5M10 11v5.5M14 11v5.5"/></svg>'; x.onclick=e=>{ e.stopPropagation(); catsDelete(rel, it); }; row.append(x); }
      list.append(row); } }
  async function catsDelete(rel, it){ // №200: a file or a folder of the cloud folder → the PC's Recycle Bin (can be brought back from there)
    const open=TABS.list.filter(t=>{ const pc=t.doc&&t.doc.pc||t.pc; return pc && pc.path && (pc.path===rel || pc.path.startsWith(rel+'/')); });
    const ok=await new Promise(res=>{ let done=false;
      const dd=dialog('<h3></h3><p>'+(it.dir?'Папка со всем, что в ней, уйдёт':'Файл уйдёт')+' в Корзину на компьютере — оттуда его можно вернуть.'
        +(open.length?' Открытый здесь документ останется на этом устройстве, но больше не будет сохраняться '+CATS_IN+'.':'')+'</p>',
        [['Удалить', ()=>{ done=true; res(true); }, true], ['Отмена', ()=>{ done=true; res(false); }]]);
      dd.querySelector('h3').textContent='Удалить '+(it.dir?'папку ':'')+'«'+it.name+'»?';
      const s=dd.closest('.scrim'); new MutationObserver((_,o)=>{ if (!s.isConnected){ o.disconnect(); if (!done) res(false); } }).observe($('#app'),{childList:true}); });
    if (!ok) return;
    let j; try{ const r=await catsFetch('/files/delete?p='+encodeURIComponent(rel), {method:'POST'}, 30000); j=await r.json().catch(()=>({})); if (!r.ok && r.status!==404) throw new Error(j.error||'HTTP '+r.status); }
    catch(e){ toast('Не удалилось: '+catsWhy(e),4000); return; }
    for (const t of open) catsUnbind(t);
    try{ const q=await catsQueueGet(), gone=q.filter(x=>x.path===rel || x.path.startsWith(rel+'/')); // what waited to go to the PC for it — not needed now
      if (gone.length){ const rest=q.filter(x=>!gone.includes(x)); await idbTx({[CATS_Q]:rest}, gone.map(x=>'catsQ:'+x.id)); catsMark(rest.length); } }catch(_){}
    toast('«'+it.name+'» '+(j && j.where==='folder' ? '— в папке «_удалённые» на компьютере' : '— в Корзине на компьютере')+(open.length?' · документ остался здесь':''),3200);
    load(cur); }
  async function catsVersions(rel, it){ // №164: past states of one file; open one as a separate document (the file itself is not touched)
    const my=++gen; msg('Смотрю версии…'); let j;
    try{ const r=await catsFetch('/files/versions?p='+encodeURIComponent(rel), {}, 9000); j=await r.json().catch(()=>({})); if (!r.ok) throw new Error(j.error||'HTTP '+r.status); }
    catch(e){ if (my===gen) msg('Версии не открылись: '+catsWhy(e)); return; }
    if (my!==gen || !d.isConnected) return;
    crumbs.innerHTML=''; const bk=document.createElement('button'); bk.textContent='‹ '+(cur?catsName(cur):CATS_NAME); bk.onclick=()=>load(cur); crumbs.append(bk);
    const s=document.createElement('span'); s.textContent='› версии «'+it.name+'»'; crumbs.append(s);
    list.innerHTML=''; const vs=(j.items||[]).filter(x=>!x.current);
    const p=document.createElement('p'); p.className='ctm'; p.textContent= vs.length
      ? 'Откроется отдельным документом — сам файл не изменится. Нужна именно эта — сохрани её поверх через «Сохранить '+CATS_IN+'…».'
      : 'Прошлых версий пока нет. Они появляются, когда файл пересохраняют (с айпада, с ПК или в Фотошопе).'; list.append(p);
    for (const v of vs){ const b=document.createElement('button'); b.className='ctr'; b.innerHTML='<i>🕘</i><b></b><small></small>';
      b.querySelector('b').textContent=catsDate(v.mtime)+' · '+(/Проявка/.test(v.who)?v.who:'на компьютере (Фотошоп или Проводник)');
      b.querySelector('small').textContent=catsSize(v.size);
      b.onclick=()=>{ d.closest('.scrim').remove(); catsOpenVersion(rel, v); }; list.append(b); } }
  async function catsMkdir(){ const n=await askText('Новая папка', ''); if (!n) return; const name=n.replace(/[\\/:*?"<>|]+/g,'_').trim(); if (!name) return;
    try{ const r=await catsFetch('/files/mkdir?p='+encodeURIComponent(catsJoin(cur,name)),{method:'POST'}); if (!r.ok) throw new Error((await r.json().catch(()=>({}))).error||'HTTP '+r.status); load(catsJoin(cur,name)); }
    catch(e){ toast('Папка не создалась: '+catsWhy(e),3500); } }
  load(cur);
}
function askText(title, v){ return new Promise(res=>{ let done=false; const d=dialog('<h3></h3><input type="text" class="asktx" spellcheck="false" style="width:100%;height:40px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 12px;font-size:15px">',
    [['Готово', dd=>{ done=true; res(dd.querySelector('input').value.trim()); }, true], ['Отмена', ()=>{ done=true; res(''); }]]);
  d.querySelector('h3').textContent=title; const i=d.querySelector('input'); i.value=v||''; i.onkeydown=e=>{ e.stopPropagation(); if (e.key==='Enter') d.querySelector('.actions .pri').click(); };
  const s=d.closest('.scrim'); new MutationObserver((_,o)=>{ if (!s.isConnected){ o.disconnect(); if (!done) res(''); } }).observe($('#app'),{childList:true}); setTimeout(()=>i.focus(),50); }); }

async function catsOpenFile(rel, it, fresh){
  if (!fresh) for (const t of TABS.list) if (t.doc && t.doc.pc && t.doc.pc.path===rel){ if (t!==TABS.cur) await tabSwitch(t); toast(catsName(rel)+' уже открыт — переключила на него',2200); return; }
  // №168: this file already has a document on this device — open it instead of a new copy each time (there were three of one file)
  let olds=[]; if (!fresh) try{ olds=libMine(await libGet()).filter(e=>e.pc===rel && !TABS.list.some(t=>t.id===e.id && t.doc)).sort((a,b)=>b.t-a.t); }catch(_){}
  if (olds.length){ let fm=it&&it.mtime||0;
    if (!fm) try{ const r=await catsFetch('/files/stat?p='+encodeURIComponent(rel),{},8000); if (r.ok) fm=(await r.json()).mtime||0; }catch(_){}
    const metas=[]; for (const e of olds){ let m=null; try{ m=await idbGet(PFX(e.id)+'meta'); }catch(_){} metas.push([e,m]); }
    const same=metas.find(([e,m])=>m && m.pc && fm && Math.abs((m.pc.mtime||0)-fm)<=2);
    if (same){ try{ localStorage.setItem('proyavka.booting','1'); }catch(_){} const ok=await restore(same[0].id); try{ localStorage.removeItem('proyavka.booting'); }catch(_){}
      if (ok){ toast('Открыла «'+catsName(rel)+'» — '+(same[1].pcDirty?'с твоими правками, которые ещё не ушли на ПК (уйдут автосохранением)':'он такой же, как на ПК'),3200); return; } }
    var oldClean=metas.filter(([e,m])=>m && m.pcDirty===false).map(([e])=>e.id), oldKept=metas.length-oldClean.length; }
  busy(true,'Скачиваю с компьютера'+(it&&it.size?' · '+catsSize(it.size):'')+'…'); await nextFrame();
  let f;
  try{ const r=await catsFetch('/files/get?p='+encodeURIComponent(rel),{},600000); if (!r.ok) throw new Error((await r.json().catch(()=>({}))).error||'HTTP '+r.status);
    const b=await r.blob(); f=new File([b], catsName(rel), {type: /\.ps[db]$/i.test(rel)?'image/vnd.adobe.photoshop':(b.type||'')}); f._pc={path:rel, mtime:+r.headers.get('X-Mtime')||it&&it.mtime||0}; }
  catch(e){ busy(false); toast('Не скачалось: '+catsWhy(e),4000); return; }
  busy(false); await openFilesAsDocs([f]);
  // the file on the PC is newer: older copies with nothing unsent are just older versions of it (they are in _версии too) — they go
  if (typeof oldClean!=='undefined' && doc && doc.pc && doc.pc.path===rel){ for (const id of oldClean) try{ await deleteDoc(id); }catch(_){}
    if (oldKept) toast('На этом устройстве осталась и прежняя копия «'+catsName(rel)+'» с правками — она в «Все документы»',4500); }
}
async function catsOpenVersion(rel, v){ // a past version — its own document, not bound to the file (Save goes to a new place, nothing is overwritten unasked)
  busy(true,'Скачиваю версию · '+catsSize(v.size)+'…'); await nextFrame(); let f;
  try{ const r=await catsFetch('/files/getver?p='+encodeURIComponent(rel)+'&v='+encodeURIComponent(v.v),{},600000); if (!r.ok) throw new Error((await r.json().catch(()=>({}))).error||'HTTP '+r.status);
    const d=new Date(v.mtime), tag=' (версия '+String(d.getDate()).padStart(2,'0')+'.'+String(d.getMonth()+1).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+'-'+String(d.getMinutes()).padStart(2,'0')+')';
    const nm=catsName(rel).replace(/(\.[^.]+)?$/, m=>tag+(m||'')); f=new File([await r.blob()], nm, {type: /\.ps[db]$/i.test(rel)?'image/vnd.adobe.photoshop':''}); }
  catch(e){ busy(false); toast('Версия не скачалась: '+catsWhy(e),4000); return; }
  busy(false); await openFilesAsDocs([f]); toast('Открыла версию отдельным документом — файл '+CATS_IN2+' не тронут',3200);
}
async function catsBlob(path){ // the document as the file at path: PSD, or a flat PNG / JPEG
  if (/\.ps[db]$/i.test(path)) return psdBlobBg();
  const jpg=/\.jpe?g$/i.test(path); const c=flatten(1, jpg); return await blobSrgb(jpg ? await jpegBlob(c) : await toBlob(to8(c),'image/png')); }
async function catsSave(){ // №268: quietly, see saveQuiet
  if (!doc || !doc.pc) return; if (!settle()) return; const D=doc;
  if (!D._svP && !pcAutoBusy && await catsClean(D)){ saveMark(D,'done'); return true; }
  if (doc!==D) return;
  return saveQuiet(D, async()=>{
    if (pcAutoBusy){ for (let i=0; pcAutoBusy && i<600; i++) await new Promise(r=>setTimeout(r,100)); if (doc===D && D.pc && await catsClean(D)) return true; } // the autosave was writing the same file — maybe that is enough
    if (doc!==D || !D.pc) return false;
    let path=D.pc.path, base=D.pc.mtime||0;
    if (!/\.ps[db]$/i.test(path) && docLayered()){ path=path.replace(/\.[^./]+$/,'')+'.psd'; base=-1; } // like Photoshop: layers do not go into a PNG — PSD next to it
    pcAutoBusy=true; try{ return await catsWrite(D, path, base, false, base!==-1); } finally{ pcAutoBusy=false; } }); }
async function catsClean(D){ // nothing changed here since the file was written, and it is the same on the PC
  if (D.pcDirty || D.pcQueued || D.pcAutoOff || !D.pc.mtime || D.fileChN===undefined || D.fileChN!==(D.chN|0)) return false;
  try{ const r=await catsFetch('/files/stat?p='+encodeURIComponent(D.pc.path), {}, 6000); return r.ok && Math.abs((await r.json()).mtime-D.pc.mtime)<=2; }catch(_){ return false; } }
/* №161 «Сохранить в облачную папку» (Ctrl+Alt+S): one press, no window. Already from the folder — the same file.
   Otherwise — №164: into the folder last saved to through the window (not the one last browsed — that confused), by default the top one. */
const PC_ICO='<svg viewBox="0 0 24 24"><path d="M7 18.5h10.2a4.3 4.3 0 0 0 .7-8.55A6.2 6.2 0 0 0 6 9.3a4.6 4.6 0 0 0 1 9.2z"/></svg>';
function pcMarkSet(el, pc){ if (!el) return; const on=!!(pc&&pc.path), key=on?pc.path:'';
  if (el._pc===key && el.innerHTML) return; el._pc=key; el.className='tpc'+(on?' on':''); el.innerHTML=PC_ICO;
  el.title= on ? 'В облачной папке: '+pc.path.replace(/\//g,' › ')+' — открывается и с айпада, и с ПК' : 'Только на этом устройстве. Чтобы открыть с другого — «Файл → Сохранить '+CATS_IN+'» ('+(IS_DESK?'Ctrl+Alt+S':'без окна')+')'; }
async function catsQuick(){
  if (!doc){ toast('Сначала открой кат'); return; } if (!settle()) return;
  if (doc.pc) return catsSave();
  let dir=catsLs(CATS_SAVE_DIR);
  const stem=String(doc.fileName||safeName()).replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|]+/g,'_').trim()||'Без названия';
  let items=[];
  const list=async rel=>{ const r=await catsFetch('/files/list?p='+encodeURIComponent(rel)); const j=await r.json().catch(()=>({})); if (!r.ok) throw new Error(j.error||'HTTP '+r.status); return j; };
  try{ let j; try{ j=await list(dir); }catch(e){ if (!dir || e.message==='offline' || e.message==='nobridge') throw e; j=await list(''); } dir=j.path||''; items=j.items||[]; }
  catch(e){ if (e.message==='offline') return catsWrite(doc, catsJoin(dir, stem+'.psd'), -1); // waits on this device and goes by itself
    toast('Не сохранилось '+CATS_IN+': '+catsWhy(e),4000); return; }
  const has=n=>items.some(x=>!x.dir && x.name.toLowerCase()===n.toLowerCase());
  const name=stem+'.psd', path=catsJoin(dir,name), where=(dir?dir.replace(/\//g,' › ')+' › ':'');
  if (!has(name)) return catsWrite(doc, path, -1);
  let k=2; while (has(stem+' '+k+'.psd')) k++; const alt=stem+' '+k+'.psd', ex=items.find(x=>!x.dir && x.name.toLowerCase()===name.toLowerCase());
  dialog('<h3>В облачной папке уже есть «'+catsEsc(where+name)+'»</h3><p>Это другой файл, не этот документ. Заменишь — прежний останется в версиях (кнопка 🕘 у файла).</p>',
    [['Сохранить рядом: «'+catsEsc(alt)+'»', ()=>{ catsWrite(doc, catsJoin(dir,alt), -1); }, true],
     ['Заменить', ()=>{ catsWrite(doc, path, ex.mtime); }],
     ['Выбрать папку…', ()=>{ setTimeout(()=>catsDialog('save'),0); }], ['Отмена', null]]);
}
function catsSaveAs(dir, name, items){
  name=String(name||'').replace(/[\\/:*?"<>|]+/g,'_').trim(); if (!name){ toast('Нужно имя файла'); return; }
  if (!/\.(psd|psb|png|jpe?g)$/i.test(name)) name+='.psd';
  if (!/\.ps[db]$/i.test(name) && docLayered()) toast('В '+name.split('.').pop().toUpperCase()+' слои сольются — со слоями сохраняет PSD',3000);
  catsLs(CATS_SAVE_DIR, dir||'');
  const ex=(items||[]).find(x=>!x.dir && x.name.toLowerCase()===name.toLowerCase()), path=catsJoin(dir,name);
  if (ex) dialog('<h3>Заменить «'+catsEsc(name)+'»?</h3><p>Такой файл уже есть в этой папке. Прежний останется в версиях (кнопка 🕘 у файла).</p>',
    [['Заменить', ()=>{ catsWrite(doc, path, ex.mtime); }, true], ['Отмена', null]]);
  else catsWrite(doc, path, -1);
}
async function catsWrite(D, path, base, force, quiet){ // quiet — №268, Ctrl+S into the same file; base: mtime the file had when opened; -1 — new file (must not exist), 0 — no check
  if (D!==doc) return;
  if (!quiet) busy(true,'Собираю файл…'); await nextFrame(); if (D!==doc){ if (!quiet) busy(false); return false; } let blob; const n0=D.pcEdit|0, c0=D.chN|0;
  try{ blob=await catsBlob(path); }catch(e){ busy(false); console.error(e); toast('Не собралось: '+(e.message||'ошибка'),4000); return; }
  const r=await catsPut(path, blob, base, force, !quiet);
  if (r.ok){ const same=(D.chN|0)===c0; catsBind(D, {path, mtime:r.mtime}, catsName(path)); if (same) D.fileChN=D.chN|0; D.catsSaved=Date.now(); if ((D.pcEdit|0)===n0) D.pcDirty=false; D.pcAutoOff=false; pcAutoMark(); pcStateMark(); if (!quiet) toast('Сохранено '+CATS_IN+': '+path.replace(/\//g,' › ')+' · '+catsSize(blob.size),2600); return true; }
  if (r.clash){ const nm=catsName(path);
    dialog('<h3>Файл на компьютере изменился</h3><p>«'+catsEsc(nm)+'» поменяли после того, как он был открыт здесь'+(r.mtime?' — '+catsDate(r.mtime):'')+' (в Фотошопе?).</p>',
      [['Сохранить копией', ()=>{ catsWrite(D, catsCopyName(path), -1); }, true], ['Заменить его этим', ()=>{ catsWrite(D, path, 0, true); }], ['Отмена', null]]); return false; }
  if (r.offline){ await catsEnqueue({path, base, name:catsName(path), docId:D.id, t:Date.now(), edit:n0}, blob); if ((D.pcEdit|0)===n0) D.pcDirty=false; D.pcQueued=true; pcStateMark();
    toast('Компьютер не отвечает — «'+catsName(path)+'» ждёт на '+(IS_DESK?'этом компьютере':'айпаде')+' и уйдёт '+CATS_IN+' сам, как только связь появится',4200); catsKeepWarn(); return false; }
  if (r.gone){ const t=TABS.list.find(x=>x.doc===D); if (t) catsUnbind(t); toast('«'+catsName(path)+'» удалили из облачной папки — документ остался на этом устройстве. Нужен там — «Сохранить '+CATS_IN+'…»',5000); return false; }
  toast('Не сохранилось '+CATS_IN+': '+r.error,4500); return false;
}
const catsCopyName=path=>{ const d=new Date(), tag=' ('+(IS_DESK?'Проявка ПК':'айпад')+' '+String(d.getDate()).padStart(2,'0')+'.'+String(d.getMonth()+1).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+'-'+String(d.getMinutes()).padStart(2,'0')+')';
  return path.replace(/(\.[^./]+)?$/, m=>tag+(m||'.psd')); };
async function catsPut(path, blob, base, force, loud, auto){
  if (loud) busy(true,'Отправляю на компьютер · '+catsSize(blob.size)+'…');
  try{ const r=await catsFetch('/files/put?p='+encodeURIComponent(path)+'&base='+(base>0?Math.round(base):0)+(force||base===0?'&force=1':'')+(auto?'&auto=1':''), {method:'POST', body:blob, headers:{'Content-Type':'application/octet-stream'}}, Math.max(120000, blob.size/30)); // ≥30 KB/s
    const j=await r.json().catch(()=>({}));
    if (r.ok) return {ok:true, mtime:j.mtime};
    if (r.status===409) return {clash:true, mtime:j.mtime};
    if (r.status===410) return {gone:true, error:j.error||'файл удалили из облачной папки'}; // №200
    return {error:j.error||('HTTP '+r.status)}; }
  catch(e){ return e.message==='offline'||e.message==='nobridge' ? {offline:true} : {error:catsWhy(e)}; }
  finally{ if (loud) busy(false); } }
// base -1 for a new file means «must not exist»: the bridge checks only when base>0, so a new name that appeared meanwhile is caught here
/* №164: what waits for the PC lives in the browser's storage. Safari may clear the storage of a site opened in a tab (not from the Home Screen)
   after a week without visits — ask the browser to keep it, and say once how to be safe. */
const catsStandalone=()=> !!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)) || (typeof IS_ELECTRON!=='undefined' && IS_ELECTRON);
async function catsPersist(){ try{ if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) return await navigator.storage.persist(); return true; }catch(_){ return false; } }
async function catsKeepWarn(){ const kept=await catsPersist(); if (kept || catsStandalone() || IS_DESK || catsLs('proyavka.cats.keepwarn')) return;
  catsLs('proyavka.cats.keepwarn','1');
  setTimeout(()=>dialog('<h3>Файл пока только на этом айпаде</h3><p>Проявка открыта во вкладке Safari. Такие вкладки Safari может очистить, если неделю не заходить, — тогда неотправленное пропадёт.</p><p>Надёжнее открыть Проявку с иконки на экране «Домой»: «Поделиться» → «На экран „Домой“».</p>', [['Понятно', null, true]]), 4600); }
async function catsQueueGet(){ try{ const q=await idbGet(CATS_Q); return Array.isArray(q)?q:[]; }catch(_){ return []; } }
async function catsEnqueue(item, blob){
  const q=await catsQueueGet(), old=q.filter(x=>x.path===item.path), keep=q.filter(x=>x.path!==item.path);
  item.id=Date.now().toString(36)+Math.random().toString(36).slice(2,6); if (old.length) item.base=old[0].base; // the base of the first unsent save — what the PC file was when opened
  keep.push(item); await idbTx({[CATS_Q]:keep, ['catsQ:'+item.id]:blob}, old.map(x=>'catsQ:'+x.id)); catsMark(keep.length); }
function catsMark(n){ catsQN=n|0; catsStatusPaint(); }
let catsBusy=false;
async function catsFlush(){
  if (catsBusy) return; const q=await catsQueueGet(); catsMark(q.length); if (!q.length) return; catsBusy=true;
  try{ for (const it of q){ const blob=await idbGet('catsQ:'+it.id).catch(()=>null);
      let r = blob ? await catsPut(it.path, blob, it.base, false, false, it.auto) : {ok:true};
      let path=it.path;
      if (r.offline) break;
      if (r.clash){ path=catsCopyName(it.path); r=await catsPut(path, blob, -1, false, false); if (r.ok) toast('«'+it.name+'» на ПК успели поменять — отправила рядом копией: '+catsName(path),5000); }
      if (r.ok || r.error){ const rest=(await catsQueueGet()).filter(x=>x.id!==it.id); await idbTx({[CATS_Q]:rest}, ['catsQ:'+it.id]); catsMark(rest.length);
        const D=TABS.list.map(t=>t.doc).find(x=>x && x.id===it.docId); if (r.ok && D) catsBind(D, {path, mtime:r.mtime}, catsName(path));
        if (r.gone){ const t=TABS.list.find(x=>x.doc && x.doc.id===it.docId); if (t) catsUnbind(t); toast('«'+it.name+'» удалили из облачной папки — не отправляю, документ остался на этом устройстве',5000); continue; }
        if (r.error) toast('Не отправилось на ПК «'+it.name+'»: '+r.error,5000); else if (path===it.path && !it.auto) toast('Отправлено '+CATS_IN+': '+it.name,2200); } } }
  finally{ catsBusy=false; } }
/* №164: the open document's file was saved on the PC (Photoshop) after it was opened here — say so when she comes back, not only at Save */
let catsFreshAt=0;
async function catsFreshCheck(force){
  const D=doc; if (!D || !D.pc || (BR.cats|0)<2 || !sdBase() || catsBusy || pcAutoBusy) return; const m0=D.pc.mtime; if (!force && Date.now()-catsFreshAt<20000) return; catsFreshAt=Date.now();
  try{ const r=await catsFetch('/files/stat?p='+encodeURIComponent(D.pc.path), {}, 6000); if (!r.ok) return; const j=await r.json();
    if (D!==doc || !D.pc || pcAutoBusy || D.pc.mtime!==m0 || !j.mtime || Math.abs(j.mtime-(D.pc.mtime||0))<=2 || D.catsWarned===j.mtime) return; D.catsWarned=j.mtime;
    toastAct('«'+catsName(D.pc.path)+'» поменяли на компьютере ('+catsDate(j.mtime)+'). Здесь — версия до этого.', 'Открыть свежий', ()=>catsOpenFile(D.pc.path, {size:j.size}, true), 9000); }
  catch(_){} }
setTimeout(catsFlush, 4000); setInterval(()=>{ if (document.visibilityState==='visible'){ catsFlush(); catsFreshCheck(); } }, 30000);
document.addEventListener('visibilitychange', ()=>{ if (document.visibilityState==='visible') setTimeout(()=>{ catsFlush(); catsFreshCheck(true); }, 1500); }); window.addEventListener('online', ()=>setTimeout(catsFlush, 2000));
if (!IS_DESK) setTimeout(()=>catsQueueGet().then(q=>{ if (q.length) catsPersist(); }), 5000);
/* №168 Автосохранение в облачную папку: документ, открытый из облачной папки (или сохранённый туда), сам пишется в свой PSD на ПК —
   после правки, когда 20 с ничего не трогала (не чаще раза в 2 мин), при уходе из Проявки, переключении документа и закрытии.
   Тихо: без затемнения и тостов — облачко у имени мерцает; ошибки — тостом. Файл на ПК поменяли (Фотошоп) — не затирает: пауза и вопрос.
   Мост с auto=1 не плодит версии: прежнее откладывает в _версии не чаще раза в 15 мин. PNG/JPG из папки — только руками (слои → новый PSD). */
const PC_AUTO='proyavka.cats.auto'; let pcAutoOn=catsLs(PC_AUTO)!=='0', pcAutoBusy=false, pcInputT=Date.now();
for (const ev of ['pointerdown','keydown','wheel']) document.addEventListener(ev, ()=>{ pcInputT=Date.now(); }, {capture:true, passive:true});
function pcAutoMark(on){ const el=$('#docPc'); if (el) el.classList.toggle('sync', !!on); const m=$('#mCatsAuto'); if (m) m.textContent=pcAutoOn?'вкл':'выкл'; pcStateMark(); }
/* №170: what the cloud by the document name means right now — a dot when something has not reached the PC, a tap says why and offers the fix.
   (30.11: «с айпада работала — на ПК вчерашний файл», а по значку не было видно, ушло ли.) */
function pcState(D){ if (!D || !D.pc) return 'local'; if (!/\.ps[db]$/i.test(D.pc.path)) return 'manual'; if (D.pcAutoOff) return 'paused';
  if (D.pcDirty) return pcAutoOn ? (D.pcFailAt ? 'fail' : 'dirty') : 'offauto'; if (D.pcQueued) return 'queued'; return 'ok'; }
const pcHm=t=>{ const d=new Date(t); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); };
function pcStateText(D){ const st=pcState(D), here=IS_DESK?'этом компьютере':'айпаде', nm=D&&D.pc?'«'+catsName(D.pc.path)+'»':'';
  return st==='local' ? 'Этот документ есть только на '+here+'. В облачной папке его нет — автосохранение его не трогает, на ПК его не видно.'
    : st==='manual' ? nm+' — картинка, а не PSD: автосохранение только для PSD. Сохрани в облачную папку руками.'
    : st==='paused' ? nm+' на компьютере поменяли (Фотошоп?) — автосохранение на паузе, чтобы не затереть. Правки здесь на ПК не ушли.'
    : st==='offauto' ? 'Есть правки, которые не ушли на ПК: автосохранение в облачную папку выключено.'
    : st==='fail' ? 'Есть правки, которые не ушли на ПК: прошлая попытка не прошла'+(D.pcFailWhy?' ('+D.pcFailWhy+')':'')+'. Повторю сама через 2 мин.'
    : st==='dirty' ? 'Есть правки, которые ещё не ушли на ПК — уйдут сами, когда 20 с ничего не трогаешь.'
    : st==='queued' ? 'Компьютер не отвечал — сохранение ждёт на '+here+' и уйдёт само, как только ПК ответит.'
    : 'Всё на ПК: '+nm+' в облачной папке'+(D.catsSaved?' · сохранено в '+pcHm(D.catsSaved):' такой же, как здесь')+'.'; }
/* №261 её просьба: видно, сохранён ли документ в файл — звёздочка после имени на вкладке и в верхней строке, как в Фотошопе.
   Есть правки, которых нет ни в одном файле: облачный кат — файл на ПК отстал (pcDirty), остальные — метка unsaved №238
   (Ctrl+S / «Сохранить как» PSD, «Сдать кат» её снимают). Старые документы без метки — без звёздочки до первой правки. */
const docMod = D => !!D && (D.pc && D.pc.path ? D.pcDirty===true : D.unsaved===true);
function unsavedMark(){ const on=docMod(doc), dn=$('#docName'); if (dn) { dn.classList.toggle('mod', on); saveCls(dn, doc); }
  const box=$('#tabs'); if (!box) return; const els=box.querySelectorAll('.tab');
  TABS.list.forEach((t,i)=>{ const b=els[i]; if (!b) return; const D=t===TABS.cur?doc:t.doc; b.classList.toggle('mod', docMod(D)); saveCls(b, D); }); }
function saveCls(el, D){ const v=D&&D._sv; el.classList.toggle('saving', v==='run'); el.classList.toggle('saved', v==='done' && !docMod(D)); } // №268
function pcStateMark(){ try{ unsavedMark(); }catch(_){} const el=$('#docPc'); if (!el) return; const D=doc, st=pcState(D);
  el.classList.toggle('dirty', ['dirty','fail','offauto','queued','paused'].includes(st)); el.classList.toggle('warn', ['fail','offauto','paused'].includes(st));
  if (D) el.title=pcStateText(D); }
async function pcStateTap(e){ e.stopPropagation(); e.preventDefault(); const D=doc; if (!D) return; const st=pcState(D), msg=pcStateText(D);
  if (st==='local' || st==='manual') toastAct(msg, 'Сохранить в облачную папку', ()=>{ if (doc===D) (st==='local'?catsQuick:catsSave)(); }, 8000);
  else if (st==='paused') toastAct(msg, 'Сохранить…', ()=>{ if (doc===D) catsSave(); }, 9000);
  else if (st==='offauto') toastAct(msg, 'Включить', ()=>pcAutoToggle(), 8000);
  else if (st==='dirty' || st==='fail') toastAct(msg, 'Отправить сейчас', async ()=>{ if (doc!==D) return; D.pcFailAt=0; toast('Отправляю на ПК…',1500);
      const ok=await pcAutoTick('now'); if (doc===D) toast(ok ? (D.pcQueued ? pcStateText(D) : 'Отправлено на ПК: «'+catsName(D.pc.path)+'» · '+pcHm(Date.now())) : pcStateText(D), 3500); }, 8000);
  else if (st==='queued') toastAct(msg, 'Повторить', ()=>catsFlush(), 6000);
  else toast(msg, 3500); }
function pcAutoToggle(){ pcAutoOn=!pcAutoOn; catsLs(PC_AUTO, pcAutoOn?'1':'0'); pcAutoMark(); toast(pcAutoOn?'Автосохранение в облачную папку включено: документ из папки сам пишется в свой файл на ПК':'Автосохранение в облачную папку выключено — сохраняй руками',3000); if (pcAutoOn) setTimeout(()=>pcAutoTick(),500); }
async function pcMetaPatch(D){ try{ const P=PFX(D.id), m=await idbGet(P+'meta'); if (m){ m.pc=D.pc||null; m.pcDirty=!!D.pcDirty; await idbPut({[P+'meta']:m}); } }catch(_){} }
function pcAutoIdle(){ return !stroke && !xf && toolPtr===null && !document.querySelector('.scrim') && !($('#busy') && !$('#busy').hidden)
  && !(typeof edge!=='undefined'&&edge) && !(typeof filt!=='undefined'&&filt) && !(typeof mblur!=='undefined'&&mblur) && !(typeof pup!=='undefined'&&pup) && !(typeof crop!=='undefined'&&crop) && !(typeof liqStroke!=='undefined'&&liqStroke); }
async function pcAutoTick(why){ // why: undefined — by the timer; 'leave' — switching document / closing / app hidden
  const D=doc; if (!pcAutoOn || !D || !D.pc || !D.pcDirty || D.pcAutoOff || pcAutoBusy || catsBusy || homeOn) return false;
  if (!/\.ps[db]$/i.test(D.pc.path)) return false;
  const now=Date.now();
  if (!why && (now-pcInputT<20000 || now-(D.pcEditAt||0)<20000 || now-(D.catsSaved||0)<120000 || now-(D.pcFailAt||0)<120000 || !pcAutoIdle())) return false;
  if (why && (xf || stroke)) return false;
  pcAutoBusy=true; pcAutoMark(true); const n0=D.pcEdit|0, c0=D.chN|0, path=D.pc.path, base=D.pc.mtime||0;
  try{ let blob; try{ if (!why){ await nextFrame(); if (doc!==D) return false; } blob=new Blob([psdBuffer()]); }catch(e){ console.warn('pcAuto', e); return false; }
    const r=await catsPut(path, blob, base, false, false, true);
    if (r.ok){ if (D.pc && D.pc.path===path){ D.pc.mtime=r.mtime; D.fileChN=c0; } D.catsSaved=Date.now(); D.pcFailAt=0; D.pcFailWhy=''; if ((D.pcEdit|0)===n0) D.pcDirty=false; await pcMetaPatch(D); return true; }
    if (r.clash){ D.pcAutoOff=true; toastAct('«'+catsName(path)+'» на компьютере поменяли (Фотошоп?) — автосохранение его не затирает и стоит на паузе.', 'Сохранить…', ()=>{ if (doc===D) catsSave(); }, 10000); return false; }
    if (r.offline){ await catsEnqueue({path, base, name:catsName(path), docId:D.id, t:Date.now(), edit:n0, auto:true}, blob); if ((D.pcEdit|0)===n0) D.pcDirty=false; D.pcQueued=true; await pcMetaPatch(D); return true; } // goes by itself when the PC answers
    if (r.gone){ const t=TABS.list.find(x=>x.doc===D); if (t) catsUnbind(t); toast('«'+catsName(path)+'» удалили из облачной папки — документ остался только на этом устройстве',4500); return false; }
    D.pcFailAt=Date.now(); D.pcFailWhy=r.error; toast('Автосохранение в облачную папку не прошло: '+r.error+' · попробую ещё через 2 мин',4500); return false; }
  finally{ pcAutoBusy=false; pcAutoMark(false); pcStateMark(); } }
setInterval(()=>{ if (document.visibilityState==='visible') pcAutoTick(); }, 5000);
{ const el=$('#docPc'); if (el){ el.addEventListener('pointerdown', e=>e.stopPropagation()); el.addEventListener('click', pcStateTap); } }
document.addEventListener('visibilitychange', ()=>{ if (document.hidden) pcAutoTick('leave'); });
document.querySelectorAll('#menu [data-m]').forEach(b=>b.onclick=()=>{ closePops(); const m=b.dataset.m;
  if (m==='noop') return;
  if (acctNeedsLogin() && !['help','store','penpick','finger','look','hovercross'].includes(m)){ toast('Сначала войди'); return; }
  if (m!=='help' && m!=='store' && m!=='look' && !settle()) return; // №189
  if (m==='close'){ tabClose(); return; }
  if(m==='backup') exportBackup(); else if(m==='restore') $('#fBackup').click(); else if(m==='lib') openLibrary(); else if(m==='new') newDocDialog(); else if(m==='open') openDialog(); else if(m==='place') $('#fPlace').click(); else if(m==='save') saveAsDesk(true); else if(m==='saveas') saveAsDesk(false); else if(m==='crop') cropOpen(); else if(m==='isize') imageSizeDialog(); else if(m==='csize') canvasSizeDialog();
  else if(m==='look') appearanceDialog();
  else if(m==='deliver') deliverDialog();
  else if(m==='cats') catsDialog('open'); else if(m==='catssave') catsDialog('save'); else if(m==='catsquick') catsQuick(); else if(m==='catsauto') pcAutoToggle();
  else if(m==='hovercross') hoverCrossToggle(); else if(m==='help') showHelp(); else if(m==='store') storeReport(); else if(m==='penpick'){ S.penHoldPick=!S.penHoldPick; $('#mPenPick').textContent=S.penHoldPick?'вкл':'выкл'; savePrefs(); toast(S.penHoldPick?'Задержи карандаш на месте ~0.5 с — появится пипетка':'Пипетка карандашом выключена; палец по-прежнему берёт цвет удержанием'); } else if(m==='finger'){ S.fingerDraw=!S.fingerDraw; $('#mFinger').textContent=S.fingerDraw?'вкл':'выкл'; savePrefs(); toast(S.fingerDraw?'Палец рисует. Двигать холст — двумя пальцами':'Палец двигает холст, рисует только карандаш'); }
  else exportImg(m);
});


/* ============ №89 ============ */
/* The document remembers its file on disk, like Photoshop: opened from a file (PC) or saved as one — Ctrl+S writes there.
   The handle lives in IndexedDB next to the document (d:<id>:fh), so it survives a restart; the name shows the extension. */
const docLabel = D => (D && (D.fileName || D.name)) || 'Без названия';
function layerBlank(L){ // №127: a pixel layer with nothing on it (no mask, not smart) — Ctrl+S does not count it as a layer
  if (isGroup(L) || L.kind==='adj' || L.mask || L.smart || !L.canvas) return false;
  try{ const d=new Uint32Array(L.ctx.getImageData(0,0,L.canvas.width,L.canvas.height).data.buffer); for (let i=0;i<d.length;i++) if (d[i]>>>24) return false; return true; }catch(_){ return false; } }
function docLayered(){ const px=doc.layers.filter(L=>!isGroup(L) && !layerBlank(L)); return px.length>1 || doc.layers.some(L=>L.mask || L.kind==='adj' || isGroup(L)); }
async function filePerm(h){ try{ if (!h.queryPermission) return true; const o={mode:'readwrite'}; if ((await h.queryPermission(o))==='granted') return true; return (await h.requestPermission(o))==='granted'; }catch(e){ return false; } }
function docBindFile(D, h){ if (!D || !h) return; D.fileHandle=h; D.fileName=h.name; D.pc=null; D.fileChN=undefined; // №161: saved somewhere else — it is that file now
  idbPut({[PFX(D.id)+'fh']:h._shell ? {shellPath:h.path, name:h.name} : h}).catch(e=>console.warn('handle not stored', e)); // №237: a file from Windows — only its path
  const t=TABS.list.find(x=>x.id===D.id); if (t) t.file=h.name;
  if (D===doc){ try{ setText('#docName span', docLabel(D)); }catch(_){} tabsRender(); markDirty(); } else D._metaDirty=true; }
async function tabWithFile(h){ if (!h || !h.isSameEntry) return null;
  for (const t of TABS.list){ let x=t.doc ? t.doc.fileHandle : null; if (!x && !t.doc) try{ x=await fhRevive(await idbGet(PFX(t.id)+'fh')); }catch(_){}
    try{ if (x && await x.isSameEntry(h)) return t; }catch(_){} } return null; }
/* №237 PC app: files opened from Windows (double click on a .psd, «Открыть с помощью», a file dropped on the shortcut) open as tabs.
   The shell hands over a token per file; this handle reads and writes through it, so Ctrl+S writes back into the same file. */
const startInDoc=()=>doc && doc.fileHandle && !doc.fileHandle._shell ? {startIn:doc.fileHandle} : {};
function shellHandle(t){ return { kind:'file', name:t.name, path:t.path, _shell:t.token,
  async getFile(){ const b=await window.proyavkaShell.read(t.token); return new File([b], t.name, {type:/\.psd$/i.test(t.name)?'image/vnd.adobe.photoshop':/\.png$/i.test(t.name)?'image/png':/\.jpe?g$/i.test(t.name)?'image/jpeg':''}); },
  async createWritable(){ const parts=[]; return { async write(d){ parts.push(d); }, async close(){ await window.proyavkaShell.write(t.token, await new Blob(parts).arrayBuffer()); } }; },
  async queryPermission(){ return 'granted'; }, async requestPermission(){ return 'granted'; },
  async isSameEntry(o){ return !!(o && o._shell && o.path && o.path.toLowerCase()===String(t.path).toLowerCase()); } }; }
async function fhRevive(x){ if (!x || !x.shellPath) return x||null; if (!window.proyavkaShell) return null; try{ const t=await window.proyavkaShell.revive(x.shellPath); return t ? shellHandle(t) : null; }catch(_){ return null; } }
async function shellFilesTake(){ if (!window.proyavkaShell) return;
  if (acctNeedsLogin()){ toast('Войди в Проявку — и открой файл ещё раз',3000); return; }
  let ts=[]; try{ ts=await window.proyavkaShell.take(); }catch(e){ console.warn('shell files', e); return; } if (!ts || !ts.length) return;
  const fs=[]; for (const t of ts){ try{ const h=shellHandle(t), f=await h.getFile(); f._h=h; fs.push(f); }catch(e){ console.warn(e); toast('Не открылся '+t.name+': '+(e.message||'ошибка'),4000); } }
  if (fs.length) await openFilesAsDocs(fs); }
let shellBusy=Promise.resolve();
function shellFilesBoot(){ if (!window.proyavkaShell) return; const go=()=>{ shellBusy=shellBusy.then(shellFilesTake).catch(()=>{}); };
  window.proyavkaShell.onOpen(go); setTimeout(go, 300); }
async function openDialog(){
  if (IS_DESK && window.showOpenFilePicker && !nativeApp){ let hs;
    try{ hs=await window.showOpenFilePicker({multiple:true, id:'proyavka-open', types:[{description:'PSD и картинки', accept:{'image/vnd.adobe.photoshop':['.psd'], 'image/*':['.png','.jpg','.jpeg','.webp','.gif','.bmp','.tif','.tiff','.avif']}}]}); }
    catch(e){ if (e && e.name==='AbortError') return; console.warn(e); $('#fOpen').click(); return; }
    const fs=[]; for (const h of hs){ try{ const f=await h.getFile(); f._h=h; fs.push(f); }catch(e){ console.warn(e); } } if (fs.length) openFilesAsDocs(fs); return; }
  $('#fOpen').click(); }

/* Safe zone: 900 px of the 1500×2000 working cut-scene frame (60 % of the width) down the middle; on a 3000-px document it is 1800 px — a mark-up layer on top of the stack. The chip «▯ 900» and the «Изображение» menu
   create it, then show / hide it; delete the layer and the next click draws it again. It is an ordinary layer (lands in PSD while visible). */
const SAFE_W=900, SAFE_BASE=1500, SAFE_NAME='Безопасная зона 900';
const safeLayer = () => doc && doc.layers.find(L=>!isGroup(L) && L.kind!=='adj' && (L.name||'').startsWith('Безопасная зона'));
function safeChip(){ const c=$('#safeChip'); if (!c) return; const L=safeLayer(); c.classList.toggle('on', !!(L && L.visible)); }
function safeZoneToggle(){ if (!doc || panelBusy()) return;
  let L=safeLayer(); if (L){ L.visible=!L.visible; layersChanged(); markDirty(); requestRender(); toast(L.visible?'Безопасная зона показана':'Безопасная зона спрятана',1200); return; }
  const zw=Math.round(doc.w*SAFE_W/SAFE_BASE);
  L=newLayer(SAFE_NAME); const x0=Math.round((doc.w-zw)/2), x1=x0+zw, c=L.ctx, lw=Math.max(2, Math.round(doc.w/900));
  c.fillStyle='rgba(10,10,14,.38)'; c.fillRect(0,0,x0,doc.h); c.fillRect(x1,0,doc.w-x1,doc.h);
  c.fillStyle='#ff4fa3'; c.fillRect(x0-lw,0,lw,doc.h); c.fillRect(x1,0,lw,doc.h);
  const fs=Math.max(14, Math.round(doc.w/90)); c.font='600 '+fs+'px "IBM Plex Mono", monospace'; c.textAlign='center'; c.textBaseline='top';
  const tag=SAFE_W+' из '+SAFE_BASE+(zw!==SAFE_W?' · '+zw+' px':''), tw=c.measureText(tag).width+fs; c.fillStyle='rgba(10,10,14,.6)'; c.fillRect(doc.w/2-tw/2, fs*0.6, tw, fs*1.6); c.fillStyle='#ff9acb'; c.fillText(tag, doc.w/2, fs*0.9);
  L.dirty=true; insertLayer(L, doc.layers.length, 'Безопасная зона'); L.parent=null; layersChanged(); markDirty(); requestRender(); toast('Безопасная зона '+SAFE_W+' из '+SAFE_BASE+(zw!==SAFE_W?' (здесь '+zw+' px)':'')+' — слоем сверху. Та же кнопка прячет её',2600); }
$('#safeChip').onclick=e=>{ e.stopPropagation(); safeZoneToggle(); };
{ const lc=layersChanged; layersChanged=function(){ const r=lc.apply(this, arguments); safeChip(); return r; }; }

/* Rulers: very faint pixel marks along the top and left edges of the image (Ctrl+R, like Photoshop). They stick to the
   edges; an edge under the bars docks the ruler there on a pasteboard-coloured strip (marks never lie on pixels); off while the view is rotated. Colour follows the pasteboard. */
var rulersOn = (()=>{ try{ return localStorage.getItem('proyavka.rulers')!=='0'; }catch(_){ return true; } })(), RULER_W=18;
function rulersToggle(){ rulersOn=!rulersOn; try{ localStorage.setItem('proyavka.rulers', rulersOn?'1':'0'); }catch(_){} fitView(); renderOverlay(); toast(rulersOn?'Линейки включены':'Линейки выключены',1100); }
function rulersDraw(){ // two fixed strips: under the top bar and to the right of the tool rail; marks in document pixels
  if (!doc || !rulersOn || document.body.classList.contains('hideui') || Math.abs(view.r)>1e-4) return;
  const m=viewM(), s=m[0]; if (!(s>0)) return; const sr=$('#stage').getBoundingClientRect(), W=oc.width/dpr, H=oc.height/dpr;
  const top=$('#top'), rail=$('#rail'); if (!top || !top.offsetParent) return;
  const G=4, RB=RULER_W, yT=top.getBoundingClientRect().bottom-sr.top+G, xL=(rail && rail.offsetParent ? rail.getBoundingClientRect().right-sr.left : 0)+G;
  const ly=$('#layers'), ar=$('#airail'), xR=Math.min(ly && !ly.hidden ? ly.getBoundingClientRect().left-sr.left-G : W, ar && ar.offsetParent ? ar.getBoundingClientRect().left-sr.left-G : W), yB=H-G;
  const x0=m[4], y0=m[5];
  const c=(BG||'#000').replace('#',''), lum=c.length>=6 ? (0.3*parseInt(c.slice(0,2),16)+0.59*parseInt(c.slice(2,4),16)+0.11*parseInt(c.slice(4,6),16)) : 20, ink=lum>140 ? '0,0,0' : '255,255,255';
  const steps=[1,2,5,10,25,50,100,250,500,1000,2500,5000,10000], major=steps.find(v=>v*s>=72)||10000, minor=major/5, drawMinor=minor>=1 && minor*s>=7, st=drawMinor?minor:major;
  ox.save(); ox.lineWidth=1; ox.font='9px "IBM Plex Mono", ui-monospace, monospace'; ox.textBaseline='alphabetic';
  // the strips: pasteboard colour, a hairline towards the canvas
  ox.globalAlpha=.94; ox.fillStyle=BG||'#141518'; ox.beginPath(); ox.roundRect ? ox.roundRect(xL, yT, xR-xL, RB, [6,6,0,0]) : ox.rect(xL, yT, xR-xL, RB); ox.fill();
  ox.beginPath(); ox.roundRect ? ox.roundRect(xL, yT, RB, yB-yT, [6,0,0,6]) : ox.rect(xL, yT, RB, yB-yT); ox.fill(); ox.globalAlpha=1;
  ox.strokeStyle='rgba('+ink+',.10)'; ox.beginPath(); ox.moveTo(xL+RB, yT+RB+.5); ox.lineTo(xR, yT+RB+.5); ox.moveTo(xL+RB+.5, yT+RB); ox.lineTo(xL+RB+.5, yB); ox.stroke();
  // top: marks only over the picture
  const ax=Math.max(0, Math.ceil((xL+RB-x0)/s/st)*st), bx=Math.min(doc.w, (xR-x0)/s), base=yT+RB;
  ox.beginPath(); for (let v=ax; v<=bx+1e-6; v+=st){ const big=Math.abs(v/major-Math.round(v/major))<1e-6, x=Math.round(x0+v*s)+.5; ox.moveTo(x, base-1); ox.lineTo(x, base-(big?7:3)); }
  ox.strokeStyle='rgba('+ink+',.28)'; ox.stroke(); ox.fillStyle='rgba('+ink+',.38)'; ox.textAlign='left';
  for (let v=Math.ceil(ax/major)*major; v<=bx+1e-6; v+=major){ const x=x0+v*s; if (x+26>xR) break; ox.fillText(String(Math.round(v)), x+3, base-8); }
  // left
  const ay=Math.max(0, Math.ceil((yT+RB-y0)/s/st)*st), by=Math.min(doc.h, (yB-y0)/s), bl=xL+RB;
  ox.beginPath(); for (let v=ay; v<=by+1e-6; v+=st){ const big=Math.abs(v/major-Math.round(v/major))<1e-6, y=Math.round(y0+v*s)+.5; ox.moveTo(bl-1, y); ox.lineTo(bl-(big?7:3), y); }
  ox.strokeStyle='rgba('+ink+',.28)'; ox.stroke(); ox.fillStyle='rgba('+ink+',.38)'; ox.textAlign='right';
  for (let v=Math.ceil(ay/major)*major; v<=by+1e-6; v+=major){ const y=y0+v*s; if (y-26<yT+RB) continue; ox.save(); ox.translate(bl-8, y+3); ox.rotate(-Math.PI/2); ox.fillText(String(Math.round(v)), 0, 0); ox.restore(); }
  ox.restore(); }
{ const ro=renderOverlay; renderOverlay=function(){ const r=ro.apply(this, arguments); try{ rulersDraw(); }catch(e){} return r; }; }

/* «Реф с позы»: any picture → a clean pose reference: sketchy mannequin outlines of the character (or the main object)
   on pure white, same camera angle and pose. Nano Banana 2.1, 1K; the source is letterboxed on white to the model's proportions (no stretching), the answer cropped back, onto
   a new layer (each variant its own layer). The drawing style comes from a built-in sample (assets/pose-ref.jpg).
   With a selection — only the selected part; without — the whole visible picture. */
let POSE_REF=null;
async function poseRefSample(){ if (POSE_REF) return POSE_REF; const r=await fetch('assets/pose-ref.jpg'); if (!r.ok) throw new Error('образец стиля не загрузился'); POSE_REF=await loadImage(await r.blob()); return POSE_REF; }
function poseRefOpen(){
  if (!doc) return; const r = sel && !sel.inverted ? selBBox() : {x:0,y:0,w:doc.w,h:doc.h}; if (!r || r.w<16 || r.h<16){ toast('Выделение слишком маленькое'); return; }
  aiOpen({ title:'Реф с позы', perVariant:true, layerName:'Реф с позы', // no dashed frame: it looked like a selection that would not go away
    sub: (sel ? 'выделение ' : 'весь кадр ')+r.w+'×'+r.h+' → Banana 2.1 · 1K',
    askWords:'Уточнить', placeholder:'необязательно: «только героиня», «стул оставить», «без оружия»…',
    hint:'Делает из картинки реф позы: скетчевые болванки персонажа (или главного предмета) на чистом белом фоне — ракурс и поза как в кадре, стиль линий — как у встроенного образца. Масштаб не меняется: кадр вписывается в пропорции модели белыми полями, ответ обрезается обратно и ложится новым слоем; каждый вариант — своим слоем.',
    goLabel:'Сделать реф', doneMsg:'Реф с позы — отдельным слоем',
    run: async words=>{
      const k=Math.min(1, 2048/Math.max(r.w,r.h)), sw=Math.max(16,Math.round(r.w*k)), sh=Math.max(16,Math.round(r.h*k)), part=regionImage(r, sw, sh), ref=await poseRefSample();
      // the model answers only in its own proportions (1:1, 3:4, 2:3…): the picture goes in letterboxed on white at the nearest one,
      // so the answer comes back at the same scale and is cropped back — nothing is stretched
      let best=OR_ASPECTS[0]; for (const a of OR_ASPECTS) if (Math.abs(Math.log(a[0]/a[1]/(sw/sh))) < Math.abs(Math.log(best[0]/best[1]/(sw/sh)))) best=a;
      const ar=best[0]/best[1], pw=Math.max(sw, Math.round(sh*ar)), ph=Math.max(sh, Math.round(sw/ar)), ox0=Math.round((pw-sw)/2), oy0=Math.round((ph-sh)/2);
      const src=mk(pw,ph), sx=ctx2(src); sx.fillStyle='#fff'; sx.fillRect(0,0,pw,ph); sx.drawImage(part, ox0, oy0);
      const ask='Keeping the exact camera angle, framing and poses of the characters in image 1, turn them into sketchy mannequin figures on a clean pure white background, drawn like image 2: '+
        'light grey construction outlines, simple anatomical volumes and contour lines, no clothing detail, no faces detail, no colour, no shading, no background. '+
        'If there are no people, do the same for the main central object. Keep the figures exactly where they are in image 1 — same size, same placement, same proportions; image 2 is only a style sample, not a pose or a layout. '+
        'Сохраняя ракурс и позу персонажей с image 1, сделай из них скетчевые болванки на чистом белом фоне, как на image 2.'+(words ? ' Also: '+words : '');
      const res=await orRequest(src, ask, 1, {res:'1K', model: edProv()==='google' ? '' : NB21, ggModel:GG_NB21, refsKeep:[ref], refBg:'#fff'});
      res.bitmaps=res.bitmaps.map(v=>{ const c=mk(sw,sh), x=ctx2(c); x.drawImage(v, ox0, oy0, sw, sh, 0, 0, sw, sh); return c; }); return res; },
    apply:(ctx,v)=>{ ctx.imageSmoothingQuality='high'; ctx.drawImage(v, r.x, r.y, r.w, r.h); } });
}


/* ============ №104: «Рефы» — a PureRef-like window ============
   Pictures of the brief, character assets, locations — next to the frame, saved with the document (IndexedDB d:<id>:ref…,
   list in meta.refs). Add: «+» (files), drop files on the window, Ctrl+V while the pointer is over it, «⧉» — the selection
   (or the whole visible picture). Tile: click — look closer (wheel / pinch — zoom, drag — move, ← → — next), «→ Доводка» —
   into the Доводка references (@img2…), «Слоем» — as a layer, × — remove. The window: drag by the title, resize by the corner. */
let refUI=(()=>{ try{ return Object.assign({open:false,x:null,y:null,w:340,h:420,t:110}, JSON.parse(localStorage.getItem('proyavka.refwin')||'{}')); }catch(_){ return {open:false,x:null,y:null,w:340,h:420,t:110}; } })();
const refUISave=()=>{ try{ localStorage.setItem('proyavka.refwin', JSON.stringify(refUI)); }catch(_){} };
let refView=null, refOver=false;
function refsOf(D){ D=D||doc; if (!D) return []; if (!D.refs) D.refs=[]; return D.refs; }
async function refLoad(r, D){ if (r.c) return r.c; try{ const b=await idbGet(PFX((D||doc).id)+r.k); if (!b) return null; const bm=await createImageBitmap(b), c=mk(bm.width,bm.height); ctx2(c).drawImage(bm,0,0); bm.close&&bm.close(); r.c=c; return c; }catch(e){ console.warn('ref', e); return null; } }
function refHasAlpha(c){ try{ const k=Math.min(1,256/Math.max(c.width,c.height)), w=Math.max(1,Math.round(c.width*k)), h=Math.max(1,Math.round(c.height*k)), t=mk(w,h), x=ctx2(t,{willReadFrequently:true});
  x.drawImage(c,0,0,w,h); const d=x.getImageData(0,0,w,h).data; for (let i=3;i<d.length;i+=4) if (d[i]<250) return true; }catch(_){} return false; }
async function refAdd(c, name){
  if (!doc || !c) return; const D=doc, k='ref'+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
  const blob=await toBlob(c, refHasAlpha(c)?'image/png':'image/jpeg', 0.92); const r={k, name:name||'Реф', w:c.width, h:c.height, c}; // №119: transparency kept
  refsOf(D).push(r); try{ await idbPut({[PFX(D.id)+k]:blob}); }catch(e){ toast('Реф не сохранился: '+e.message,3000); }
  if (D===doc){ doc.pristine=false; markDirty(); } refRender(); }
async function refAddFiles(files){ let n=0; for (const f of files){ if (!/^image\//.test(f.type) && !/\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(f.name)) continue; try{ const bm=await createImageBitmap(f), c=mk(bm.width,bm.height); ctx2(c).drawImage(bm,0,0); bm.close&&bm.close(); await refAdd(c, f.name.replace(/\.[^.]+$/,'')); n++; }catch(e){ toast('Не открылся файл: '+f.name); } } if (n) toast('Рефов добавлено: '+n,1400); }
function refFromCanvas(){ if (!doc) return; const r = sel && !sel.inverted ? selBBox() : {x:0,y:0,w:doc.w,h:doc.h}; if (!r.w||!r.h) return;
  const c=compositeRegion(r, r.w, r.h); refAdd(c, sel ? 'Кусок кадра' : 'Кадр целиком'); toast(sel?'Выделенное — в рефы':'Кадр целиком — в рефы',1400); }
function refDel(i){ const D=doc, r=refsOf(D)[i]; if (!r) return; refsOf(D).splice(i,1); idbTx({}, [PFX(D.id)+r.k]).catch(()=>{}); D.pristine=false; markDirty(); if (refView && refView.i>=refsOf(D).length) refView=null; refRender(); }
/* №121: the frame of a ref (r.crop, in the ref's pixels, saved with the document) — only it goes to Доводка and as a layer. */
function refCropOf(r, c){ const f=r&&r.crop; if (!f || !c) return null; const x=Math.max(0,Math.round(f.x)), y=Math.max(0,Math.round(f.y)), w=Math.min(c.width-x, Math.round(f.w)), h=Math.min(c.height-y, Math.round(f.h)); return w>=8 && h>=8 ? {x,y,w,h} : null; }
function refCut(c, f){ const cc=mk(f?f.w:c.width, f?f.h:c.height); if (f) ctx2(cc).drawImage(c, f.x,f.y,f.w,f.h, 0,0,f.w,f.h); else ctx2(cc).drawImage(c,0,0); return cc; }
async function refToDetail(i){ const r=refsOf()[i]; const c=await refLoad(r); if (!c) return; const f=refCropOf(r,c), cc=refCut(c,f);
  const n=detailRefs.length; detailRefAdd(cc); if (detailRefs.length>n) toast('Реф @img'+(detailRefs.length+1)+(f?' (рамка)':'')+' — в Доводке'+(aip&&aip.detail?'':' (откроешь Доводку — он там)'),2000); }
async function refToLayer(i){ if (!doc || panelBusy()) return; const r=refsOf()[i]; const c0=await refLoad(r); if (!c0) return; const f=refCropOf(r,c0), c=f?refCut(c0,f):c0;
  const L=newLayer((r.name||'Реф')+(f?' — рамка':'')), k=Math.min(1, doc.w*0.8/c.width, doc.h*0.8/c.height), w=Math.round(c.width*k), h=Math.round(c.height*k);
  const cap=smartCap(c,true); L.smart={src:cap.src, M:[k*cap.k,0,0,k*cap.k,Math.round((doc.w-w)/2),Math.round((doc.h-h)/2)]}; smartRender(L); // №109: placed as a smart object
  insertLayer(L, doc.active+1, 'Реф — смарт-объектом'); requestRender(); markDirty(); }
function refPick(){ const i=document.createElement('input'); i.type='file'; i.accept='image/*'; i.multiple=true; i.onchange=()=>refAddFiles([...i.files]); i.click(); }
function refEl(){ let el=$('#refwin'); if (el) return el;
  el=document.createElement('div'); el.id='refwin'; el.hidden=true; if (!IS_DESK) el.classList.add('touch');
  el.innerHTML='<div class="rh"><b>Рефы</b><span></span><button data-r="add" title="Добавить картинки с диска">＋</button><button data-r="cut" title="Выделенное (или весь кадр) — в рефы">⧉</button><button data-r="size" title="Крупнее / мельче плитки">⊞</button><button data-r="close" title="Закрыть (рефы остаются в документе)">✕</button></div><div class="rb"></div><div class="rz"></div>';
  $('#stage').append(el); refWire(el); return el; }
function refPlace(){ const el=$('#refwin'); if (!el || el.hidden) return; const st=$('#stage').getBoundingClientRect();
  let w=Math.max(220, Math.min(refUI.w, st.width-20)), h=Math.max(180, Math.min(refUI.h, st.height-20)), x=refUI.x, y=refUI.y;
  if (x==null){ const rl=$('#rail'); x=(rl && rl.offsetParent ? rl.getBoundingClientRect().right-st.left : 0)+40; y=$('#top').getBoundingClientRect().bottom-st.top+40; }
  x=Math.max(6, Math.min(st.width-w-6, x)); y=Math.max(6, Math.min(st.height-h-6, y));
  Object.assign(el.style, {left:x+'px', top:y+'px', width:w+'px', height:h+'px'}); }
function refToggle(on){ const el=refEl(); refUI.open = on==null ? el.hidden : !!on; refUISave(); el.hidden=!refUI.open || !doc; const b=$('#bRefs'); if (b) b.classList.toggle('on', refUI.open); if (!el.hidden){ refPlace(); refRender(); } }
async function refRender(){ const el=$('#refwin'); if (!el || el.hidden || !doc) return; const list=refsOf(), body=el.querySelector('.rb');
  el.querySelector('.rh span').textContent=list.length ? list.length+' '+plurN(list.length,'картинка','картинки','картинок') : '';
  body.textContent=''; el.style.setProperty('--rt', (refUI.t||110)+'px');
  if (refView){ return refViewer(body); }
  if (!list.length){ const e=document.createElement('div'); e.className='rempty'; e.title=IS_DESK?'Клик — выбрать картинки на диске':'Тап — выбрать картинки';
    e.innerHTML='<svg viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 10.5v6M9 13.5h6"/></svg>'+
      '<b>'+(IS_DESK?'Кликни, чтобы выбрать картинки':'Нажми, чтобы выбрать картинки')+'</b>'+
      (IS_DESK?'или перетащи их сюда из папки, или наведи на окно и нажми Ctrl+V.':'или перетащи их сюда.')+'<br>«⧉» вверху — выделенное (или весь кадр).<br>Рефы сохраняются вместе с документом.';
    e.onclick=()=>refPick(); body.append(e); return; } // №120: the whole empty area opens the file picker
  const g=document.createElement('div'); g.className='rg'; body.append(g);
  for (let i=0;i<list.length;i++){ const r=list[i], t=document.createElement('div'); t.className='rt'; t.style.setProperty('--ar', (r.w/r.h).toFixed(3)); t.title=r.name||'';
    const cv=mk(1,1); t.append(cv);
    if (r.crop && r.w && r.h){ const o=document.createElement('div'), f=r.crop; o.className='rtc'; t.title=(r.name||'')+' · в Доводку и слоем уйдёт только обведённое';
      Object.assign(o.style,{left:(f.x/r.w*100)+'%', top:(f.y/r.h*100)+'%', width:(f.w/r.w*100)+'%', height:(f.h/r.h*100)+'%'}); t.append(o); } // №121
    const a=document.createElement('div'); a.className='ra';
    a.innerHTML='<button data-a="det" title="В рефы Доводки (@img2…)">→ Доводка</button><button data-a="lay" title="Новым слоем в документ">Слоем</button><button class="x" data-a="del" title="Убрать из рефов">×</button>';
    t.append(a); g.append(t);
    t.onclick=e=>{ const b=e.target.closest('button'); if (b){ e.stopPropagation(); if (b.dataset.a==='det') refToDetail(i); else if (b.dataset.a==='lay') refToLayer(i); else refDel(i); return; } refView={i, s:0, x:0, y:0}; refRender(); };
    refLoad(r).then(c=>{ if (c) refTile(t, cv, c); }); } }
/* №119: a tile is drawn at the size it is shown on screen × the screen's pixel density (it was a 360 px preview stretched
   over a big tile — soft on a large window and on dense screens); redrawn when the window or the tile size grows.
   Big downscales go in halving steps — one jump from a 4000 px picture gives a mushy tile. */
// №126: old tiles are let go; resizing the window redraws once it settles, not on every frame
const refTileQ=new Set(); let refTileT=0;
const refTileRO = typeof ResizeObserver!=='undefined' ? new ResizeObserver(es=>{ for (const e of es) refTileQ.add(e.target);
  clearTimeout(refTileT); refTileT=setTimeout(()=>{ for (const t of refTileQ){ if (!t.isConnected){ refTileRO.unobserve(t); t._ref=null; t._ro=0; continue; } if (t._ref) refTile(t, t._ref[0], t._ref[1]); } refTileQ.clear(); }, 140); }) : null;
function refTile(t, cv, c){
  t._ref=[cv,c]; if (refTileRO && !t._ro){ t._ro=1; refTileRO.observe(t); }
  const dpr=window.devicePixelRatio||1, bw=t.clientWidth||refUI.t||110, bh=t.clientHeight||bw;
  const k=Math.min(1, Math.max(bw*dpr/c.width, bh*dpr/c.height, 0.01)), w=Math.max(1,Math.round(c.width*k)), h=Math.max(1,Math.round(c.height*k));
  if (Math.abs(cv.width-w)<=2 && Math.abs(cv.height-h)<=2) return;
  let src=c, sw=c.width, sh=c.height;
  while (sw/2>=w*1.5 && sh/2>=h*1.5){ const nw=Math.round(sw/2), nh=Math.round(sh/2), st=mk(nw,nh), sx=ctx2(st); sx.imageSmoothingQuality='high'; sx.drawImage(src,0,0,nw,nh); src=st; sw=nw; sh=nh; }
  cv.width=w; cv.height=h; const x=ctx2(cv); x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high'; x.drawImage(src,0,0,w,h); }
/* №121: the viewer keeps its zoom when the window is resized (the middle stays in the middle; not zoomed yet — fits the new
   window). «▭ Рамка» (C on the PC) — draw what goes to Доводка / as a layer: drag — new frame, inside — move, corners — size;
   wheel / two fingers — zoom and move, Space — hand. The frame stays with the ref; «✕» — the whole picture again. */
let refSpace=false;
async function refViewer(body){ const list=refsOf(), r=list[refView.i]; if (!r){ refView=null; return refRender(); }
  const V=refView, v=document.createElement('div'); v.className='rv'; body.append(v); const c=await refLoad(r); if (!c || refView!==V) return;
  const cv=mk(c.width,c.height); ctx2(cv).drawImage(c,0,0); v.append(cv);
  const fr=document.createElement('div'); fr.className='rcrop'; fr.hidden=true; fr.innerHTML='<i class="nw"></i><i class="ne"></i><i class="sw"></i><i class="se"></i>'; v.append(fr);
  let ro=null;
  const fit=()=>{ if (!v.isConnected || refView!==V){ if (ro) ro.disconnect(); return; } const rvb=body.querySelector('.rvb'), w=v.clientWidth, h=v.clientHeight-((rvb&&rvb.offsetHeight)||44); if (w<=0 || h<=0) return; // №126: the bar may wrap to two rows
    if (!V.s || V.fitted){ V.s=Math.min(w/c.width, h/c.height); V.x=(w-c.width*V.s)/2; V.y=(h-c.height*V.s)/2; V.fitted=true; }
    else if (V.vw!=null && (w!==V.vw || h!==V.vh)){ V.x+=(w-V.vw)/2; V.y+=(h-V.vh)/2; }
    V.vw=w; V.vh=h; cv.style.transform='translate('+V.x+'px,'+V.y+'px) scale('+V.s+')';
    const f=refCropOf(r,c); fr.hidden=!f; if (f) Object.assign(fr.style,{left:(V.x+f.x*V.s)+'px', top:(V.y+f.y*V.s)+'px', width:(f.w*V.s)+'px', height:(f.h*V.s)+'px'});
    v.classList.toggle('framing', !!V.fm); v.classList.toggle('space', !!(V.fm && refSpace)); };
  if (typeof ResizeObserver!=='undefined'){ ro=new ResizeObserver(()=>fit()); ro.observe(v); } requestAnimationFrame(fit);
  const zoomAt=(mx,my,k)=>{ V.x=mx-(mx-V.x)*k; V.y=my-(my-V.y)*k; V.s*=k; V.fitted=false; fit(); };
  const bar=document.createElement('div'); bar.className='rvb'; body.append(bar);
  const drawBar=()=>{ const has=!!refCropOf(r,c);
    bar.innerHTML='<button data-v="back">← Все</button>'+(list.length>1?'<button data-v="prev">‹</button><button data-v="next">›</button>':'')+
      '<button data-v="frame"'+(V.fm?' class="on"':'')+' title="Обвести, что уйдёт в Доводку и слоем'+(IS_DESK?' (C)':'')+'">▭ Рамка</button>'+
      (has?'<button data-v="nofr" title="Убрать рамку — пойдёт картинка целиком">✕</button>':'')+
      '<button data-v="det">→ Доводка'+(has?' · рамка':'')+'</button><button data-v="lay">Слоем'+(has?' · рамка':'')+'</button>'; };
  const dirty=()=>{ if (doc){ doc.pristine=false; markDirty(); } };
  V.toggleFrame=on=>{ V.fm = on==null ? !V.fm : !!on; if (V.fm && !refCropOf(r,c)) toast(IS_DESK?'Обведи мышью, что уйдёт в Доводку. Колесо — масштаб, пробел — рука':'Обведи пером, что уйдёт в Доводку. Двумя пальцами — масштаб и сдвиг',2600); drawBar(); fit(); };
  V.redraw=fit; drawBar();
  bar.onclick=e=>{ const b=e.target.closest('button'); if (!b) return; const a=b.dataset.v, n=list.length;
    if (a==='frame') return V.toggleFrame(); if (a==='nofr'){ r.crop=null; dirty(); drawBar(); fit(); return; }
    if (a==='det'){ refToDetail(V.i); return; } if (a==='lay'){ refToLayer(V.i); return; }
    if (a==='back') refView=null; else if (a==='prev') refView={i:(V.i-1+n)%n, s:0, fm:V.fm}; else if (a==='next') refView={i:(V.i+1)%n, s:0, fm:V.fm};
    refRender(); };
  v.addEventListener('wheel', e=>{ e.preventDefault(); e.stopPropagation(); const rr=v.getBoundingClientRect(); zoomAt(e.clientX-rr.left, e.clientY-rr.top, Math.exp(-e.deltaY*0.0015)); }, {passive:false});
  const pts=new Map(); let last=null, lastMid=null, drag=null;
  const imgPt=e=>{ const rr=v.getBoundingClientRect(); return {x:(e.clientX-rr.left-V.x)/V.s, y:(e.clientY-rr.top-V.y)/V.s}; };
  const cl=(a,lo,hi)=>Math.max(lo, Math.min(hi, a));
  const crop0=()=>JSON.stringify(r.crop||null); let cropWas=null;
  const dragEnd=()=>{ if (!drag) return; drag=null; if (!refCropOf(r,c)) r.crop=null; if (crop0()!==cropWas) dirty(); drawBar(); fit(); }; // №126: changed only if the frame really moved
  v.addEventListener('pointerdown', e=>{ e.stopPropagation(); pts.set(e.pointerId,{x:e.clientX,y:e.clientY}); try{ v.setPointerCapture(e.pointerId); }catch(_){} last=null; lastMid=null; dragEnd(); cropWas=crop0();
    if (pts.size!==1 || !V.fm || e.button!==0 || refSpace) return;
    const p=imgPt(e), f=refCropOf(r,c), tol=14/V.s;
    if (f){ const cs={nw:[f.x,f.y], ne:[f.x+f.w,f.y], sw:[f.x,f.y+f.h], se:[f.x+f.w,f.y+f.h]};
      for (const k in cs) if (Math.abs(p.x-cs[k][0])<tol && Math.abs(p.y-cs[k][1])<tol){ drag={m:k, f}; break; }
      if (!drag && p.x>f.x && p.x<f.x+f.w && p.y>f.y && p.y<f.y+f.h) drag={m:'move', p0:p, f}; }
    if (!drag) drag={m:'new', p0:{x:cl(p.x,0,c.width), y:cl(p.y,0,c.height)}}; });
  v.addEventListener('pointermove', e=>{ if (!pts.has(e.pointerId)) return; const p0=pts.get(e.pointerId); pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (pts.size===1 && drag){ const p=imgPt(e), px=cl(p.x,0,c.width), py=cl(p.y,0,c.height), g=drag.f; let x0,y0,x1,y1;
      if (drag.m==='new'){ x0=drag.p0.x; y0=drag.p0.y; x1=px; y1=py; }
      else if (drag.m==='move'){ x0=cl(g.x+p.x-drag.p0.x, 0, c.width-g.w); y0=cl(g.y+p.y-drag.p0.y, 0, c.height-g.h); x1=x0+g.w; y1=y0+g.h; }
      else { x0=g.x; y0=g.y; x1=g.x+g.w; y1=g.y+g.h; if (drag.m[1]==='w') x0=px; else x1=px; if (drag.m[0]==='n') y0=py; else y1=py; }
      r.crop={x:Math.min(x0,x1), y:Math.min(y0,y1), w:Math.abs(x1-x0), h:Math.abs(y1-y0)}; fit(); return; }
    if (pts.size===1){ V.x+=e.clientX-p0.x; V.y+=e.clientY-p0.y; V.fitted=false; fit(); return; }
    const [a,b]=[...pts.values()], d=Math.hypot(a.x-b.x,a.y-b.y), rr=v.getBoundingClientRect(), mx=(a.x+b.x)/2-rr.left, my=(a.y+b.y)/2-rr.top;
    if (last){ if (lastMid){ V.x+=mx-lastMid.x; V.y+=my-lastMid.y; } zoomAt(mx, my, d/last); } last=d; lastMid={x:mx,y:my}; });
  const up=e=>{ pts.delete(e.pointerId); last=null; lastMid=null; dragEnd(); };
  v.addEventListener('pointerup', up); v.addEventListener('pointercancel', up); }
function refWire(el){
  el.addEventListener('pointerenter', ()=>refOver=true); el.addEventListener('pointerleave', ()=>refOver=false);
  el.addEventListener('wheel', e=>e.stopPropagation(), {passive:true});
  el.querySelector('.rh').addEventListener('click', e=>{ const b=e.target.closest('button'); if (!b) return; const a=b.dataset.r;
    if (a==='close') refToggle(false); else if (a==='cut') refFromCanvas(); else if (a==='size'){ refUI.t = refUI.t>=200 ? 80 : refUI.t>=110 ? 200 : 110; refUISave(); refRender(); }
    else if (a==='add') refPick(); });
  let d=null; const h=el.querySelector('.rh'), z=el.querySelector('.rz');
  h.addEventListener('pointerdown', e=>{ if (e.target.closest('button')) return; const r=el.getBoundingClientRect(), st=$('#stage').getBoundingClientRect(); d={m:'move', id:e.pointerId, dx:e.clientX-r.left, dy:e.clientY-r.top, st}; try{ h.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
  z.addEventListener('pointerdown', e=>{ const r=el.getBoundingClientRect(); d={m:'size', id:e.pointerId, x0:e.clientX, y0:e.clientY, w0:r.width, h0:r.height}; try{ z.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); e.stopPropagation(); });
  const mv=e=>{ if (!d || e.pointerId!==d.id) return; if (d.m==='move'){ refUI.x=e.clientX-d.st.left-d.dx; refUI.y=e.clientY-d.st.top-d.dy; } else { refUI.w=Math.max(220, d.w0+e.clientX-d.x0); refUI.h=Math.max(180, d.h0+e.clientY-d.y0); } refPlace(); };
  const up=e=>{ if (!d || e.pointerId!==d.id) return; const m=d.m; d=null; refUISave(); if (m==='size' && !refView) refRender(); }; // №121: the viewer follows the size itself, zoom kept
  for (const x of [h,z]){ x.addEventListener('pointermove', mv); x.addEventListener('pointerup', up); x.addEventListener('pointercancel', up); }
  h.addEventListener('dblclick', e=>{ if (e.target.closest('button')) return; refUI.x=refUI.y=null; refUISave(); refPlace(); });
  el.addEventListener('dragover', e=>{ e.preventDefault(); e.stopPropagation(); el.classList.add('drop'); });
  el.addEventListener('dragleave', ()=>el.classList.remove('drop'));
  el.addEventListener('drop', e=>{ e.preventDefault(); e.stopPropagation(); el.classList.remove('drop'); const fs=[...(e.dataTransfer&&e.dataTransfer.files||[])]; if (fs.length) refAddFiles(fs); }); }

/* ============ №108 История: шаги (клик — вернуться к шагу, как в Фотошопе) и снимки (сравнить удержанием, вернуть слоем) ============
   Step names come from whoever pushed the step (the call stack), so every old undo site gets a name without being touched. */
var histHint=null, histCmp=null;
const HIST_FN={strokeEnd:'@tool', strokeBegin:'@tool', gradApply:'Градиент', fillWith:'Заливка', selFill:'Заливка выделения', invertPixels:'Инверсия', invertMask:'Инверсия маски',
  adjClose:'Коррекция', blendStep:'Режим наложения', clearLayer:'Очистка слоя', filtApply:'Фильтр', harmApply:'Гармонизация', imageResize:'Размер изображения', canvasReframe:'Размер холста',
  cropApply:'Кадрирование', liqReset:'Пластика', liqEnd:'Пластика', liqThawAll:'Пластика: разморозить', liqFreezeBg:'Пластика: заморозить фон', liqSplitPerson:'Отделить человека', patchUp:'Заплатка', pupApply:'Марионетка', removeBackground:'Удаление фона', removeMask:'Маска удалена',
  selDelete:'Удаление выделенного', selCut:'Вырезать', maskBlurApply:'Размытие маски', selToMask:'Маска из выделения', toggleClip:'Обтравочная маска', toggleMask:'Маска вкл/выкл', maskLinkToggle:'Связь слоя и маски', mergeDown:'Слить вниз', objLift:'Объект на слой',
  occlApply:'Перекрытие', aeEndModal:'AI Edit', writeFill:'Нейросеть', xfApply:'Трансформ', deletePicked:'Удаление слоёв', groupPicked:'В группу', mergePicked:'Слить слои',
  layersInsertFrom:'Слой из другого кадра', movePickedTo:'Порядок слоёв', deleteLayer:'Удаление слоя', ldReorder:'Порядок слоёв', attachLayerDrag:'Порядок слоёв', moveLayer:'Порядок слоёв', dupGroup:'Копия группы', makeGroup:'В группу',
  ungroup:'Разгруппировать', mergeGroup:'Слить группу', mergeVisible:'Слить видимые', dupLayer:'Копия слоя', addAdj:'Корректирующий слой', selCopyToLayer:'Слой из выделения',
  selCutToLayer:'Вырезать на слой', aiDone:'ИИ', aiPick:'ИИ', aiGo:'ИИ', refToLayer:'Реф слоем', histToLayer:'Снимок слоем', layerRename:'Переименование', pushSelHist:'Выделение',
  addMask:'Маска', newMaskFor:'Маска', insertLayer:'Новый слой', placeFile:'Картинка слоем', smartConvert:'Смарт-объект', smartReplace:'Заменить содержимое', smartRasterize:'Растрировать', sharpAction:'Резкость · экшен', pasteImage:'Вставка', cpApply:'Копирайт'};
const PROP_NAMES={opacity:'Непрозрачность', blend:'Режим наложения', visible:'Видимость', name:'Переименование', locked:'Закрепление', collapsed:'Папка'};
function histToolName(t){ for (const g of Object.values(TOOL_GROUPS)) for (const it of g.items) if (it[0]===t) return it[1].replace(/ · .*/,'');
  return {transform:'Трансформ', liquify:'Пластика', gradient:'Градиент'}[t] || 'Кисть'; }
function histLabelFor(e){
  if (histHint) return histHint; if (e.sel) return 'Выделение';
  let st=''; const old=Error.stackTraceLimit; try{ Error.stackTraceLimit=30; st=new Error().stack||''; }catch(_){} finally{ try{ Error.stackTraceLimit=old; }catch(_){} }
  let gen=null; // a generic helper (new layer…) names the step only when no caller says more
  for (const ln of st.split('\n')){ const m=ln.match(/at\s+(?:async\s+)?(?:[\w$]+\.)*([\w$]+)\s*[\(\[]/) || ln.match(/^\s*([\w$]+)@/); if (!m) continue; const v=HIST_FN[m[1]]; if (!v) continue;
    if (HIST_GENERIC.has(m[1])){ gen=gen||v; continue; }
    return v==='@tool' ? histToolName(typeof activeTool!=='undefined'&&activeTool ? activeTool : S.tool) : v; }
  return gen||'Действие'; }
const HIST_GENERIC=new Set(['insertLayer','pushSelHist','addMask','newMaskFor']);
{ const p=pushHist; pushHist=function(e){ if (e && !e.label){ try{ e.label=histLabelFor(e); }catch(_){ e.label='Действие'; } e.t=Date.now(); } return p.apply(this, arguments); }; }
for (const fn of ['setProp','setPropMany']){ const f=window[fn]; if (typeof f!=='function') continue;
  window[fn]=function(_,key){ const h=histHint; histHint=PROP_NAMES[key]||h; try{ return f.apply(this, arguments); } finally{ histHint=h; } }; }

const histUI=Object.assign({open:false, x:null, y:null, w:300, h:440}, (()=>{ try{ return JSON.parse(localStorage.getItem('proyavka.histwin')||'{}'); }catch(_){ return {}; } })());
const histUISave=()=>{ try{ localStorage.setItem('proyavka.histwin', JSON.stringify(histUI)); }catch(_){} };
var histSig="", histTimer=0;
function histEl(){ let el=$('#histwin'); if (el) return el;
  el=document.createElement('div'); el.id='histwin'; el.hidden=true; if (!IS_DESK) el.classList.add('touch');
  el.innerHTML='<div class="hh"><b>История</b><span></span><button data-h="snap" title="Снимок — запомнить, как кадр выглядит сейчас"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 8h3l1.6-2.2h6.8L17 8h3v11H4z"/><circle cx="12" cy="13.2" r="3.4"/></svg> Снимок</button><button data-h="close" title="Закрыть">✕</button></div><div class="hsl"></div><div class="hl"></div><div class="hz"></div>';
  $('#stage').append(el); histWire(el); return el; }
function histPlace(){ const el=$('#histwin'); if (!el || el.hidden) return; const st=$('#stage').getBoundingClientRect();
  const w=Math.max(220, Math.min(histUI.w, st.width-20)), h=Math.max(200, Math.min(histUI.h, st.height-20)); let x=histUI.x, y=histUI.y;
  if (x==null){ const ly=$('#layers'), lr=ly && !ly.hidden && ly.offsetParent ? ly.getBoundingClientRect() : null; const ar=$('#airail'), arr=ar && ar.offsetParent ? ar.getBoundingClientRect() : null; x=(arr ? arr.left-st.left : lr ? lr.left-st.left : st.width)-w-16; y=$('#top').getBoundingClientRect().bottom-st.top+60; } // №126: left of the AI column, not over it
  x=Math.max(6, Math.min(st.width-w-6, x)); y=Math.max(6, Math.min(st.height-h-6, y));
  Object.assign(el.style, {left:x+'px', top:y+'px', width:w+'px', height:h+'px'}); }
function histToggle(on){ if (!doc && on!==false){ toast('Сначала открой документ'); return; } const el=histEl(); histUI.open = on==null ? el.hidden : !!on; histUISave();
  el.hidden=!histUI.open || !doc; const b=$('#bHist'); if (b) b.classList.toggle('on', histUI.open);
  clearInterval(histTimer); if (!el.hidden){ histPlace(); histSig=''; histRender(); histTimer=setInterval(histRender, 350); } }
function histGo(k){ // to the state after k steps of the undo list
  if (!doc) return; let guard=200;
  while (undoStack.length>k && guard--){ const n=undoStack.length; undo(); if (undoStack.length===n) break; }
  while (undoStack.length<k && redoStack.length && guard--){ const n=undoStack.length; redo(); if (undoStack.length===n) break; }
  histRender(true); }
const hhmm=t=>{ const d=new Date(t); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); };
function histRender(force){ const el=$('#histwin'); if (!el || el.hidden) return; if (!doc){ el.hidden=true; return; }
  const snaps=doc.snaps||[], top=undoStack[undoStack.length-1], sig=[doc.id, undoStack.length, redoStack.length, top&&top.label, top&&top.t, snaps.length, histCmp&&histCmp.id].join('|');
  if (sig===histSig && force!==true) return; histSig=sig;
  el.querySelector('.hh span').textContent=undoStack.length+(redoStack.length?' · ↷'+redoStack.length:'');
  const hs=el.querySelector('.hsl'); hs.textContent=''; hs.hidden=!snaps.length;
  snaps.forEach((sn,i)=>{ const r=document.createElement('div'); r.className='hsn'+(histCmp===sn?' on':''); r.append(sn.th);
    const t=document.createElement('div'); t.className='hst'; t.innerHTML='<b></b><small></small>'; t.firstChild.textContent=sn.name; t.lastChild.textContent=hhmm(sn.t); r.append(t);
    const cmp=document.createElement('button'); cmp.className='hcmp'; cmp.textContent='Сравнить'; cmp.title='Удерживай — на холсте снимок вместо текущего (на ПК — клик включает/выключает)';
    const on=v=>{ histCmp = v ? sn : null; renderOverlay(); histRender(true); };
    let held=0; cmp.onpointerdown=e=>{ e.preventDefault(); held=Date.now(); on(true); try{ cmp.setPointerCapture(e.pointerId); }catch(_){} };
    cmp.onpointerup=()=>{ if (IS_DESK && Date.now()-held<250){ if (histCmp===sn && sn._stick){ sn._stick=false; on(false); } else { sn._stick=true; } return; } sn._stick=false; on(false); };
    cmp.onpointercancel=()=>{ sn._stick=false; on(false); };
    const lay=document.createElement('button'); lay.textContent='Слоем'; lay.title='Положить снимок новым слоем — так из него можно вернуть что угодно'; lay.onclick=()=>histToLayer(sn);
    const x=document.createElement('button'); x.className='x'; x.textContent='×'; x.title='Удалить снимок'; x.onclick=()=>{ if (histCmp===sn){ histCmp=null; renderOverlay(); } doc.snaps.splice(doc.snaps.indexOf(sn),1); histRender(true); };
    const a=document.createElement('div'); a.className='hsa'; a.append(cmp, lay, x); r.append(a); hs.append(r); });
  const hl=el.querySelector('.hl'); hl.textContent='';
  const row=(k,label,t,cls)=>{ const b=document.createElement('button'); b.className='hr '+cls; b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=label; b.lastChild.textContent=t?hhmm(t):''; b.onclick=()=>histGo(k); hl.append(b); return b; };
  row(0, doc.histFull===false?'Начало истории':'Начало', null, undoStack.length===0?'cur':'');
  undoStack.forEach((e,i)=>row(i+1, e.label||'Действие', e.t, i===undoStack.length-1?'cur':''));
  for (let i=redoStack.length-1, k=undoStack.length+1; i>=0; i--, k++) row(k, redoStack[i].label||'Действие', redoStack[i].t, 'redo');
  const cur=hl.querySelector('.cur'); if (cur) cur.scrollIntoView({block:'nearest'}); }
function histSnap(){ if (!doc) return; const lim=IS_DESK?4:2; doc.snaps=doc.snaps||[];
  if (doc.snaps.length>=lim){ toast('Снимков максимум '+lim+' — удали старый (×)',2400); return; }
  busy(true,'Снимок…'); try{ const c=flatten(1), k=Math.min(1,96/Math.max(c.width,c.height)), th=mk(Math.round(c.width*k),Math.round(c.height*k)); const tx=ctx2(th); tx.imageSmoothingQuality='high'; tx.drawImage(c,0,0,th.width,th.height);
    histN=(histN||0)+1; doc.snaps.push({id:histN, doc, c, th, t:Date.now(), name:'Снимок '+(doc.snaps.length+1)}); }
  finally{ busy(false); } histRender(true); toast('Снимок сделан: «Сравнить» — удерживай, «Слоем» — вернуть',2200); }
var histN=0;
function histToLayer(sn){ if (!doc) return; const L=newLayer(sn.name); L.ctx.drawImage(sn.c,0,0); L.dirty=true; insertLayer(L, doc.active+1); layersChanged(); requestRender(); markDirty(); }
function histWire(el){
  el.addEventListener('wheel', e=>e.stopPropagation(), {passive:true});
  const h=el.querySelector('.hh'), z=el.querySelector('.hz');
  h.addEventListener('click', e=>{ const b=e.target.closest('button'); if (!b) return; if (b.dataset.h==='close') histToggle(false); else if (b.dataset.h==='snap') histSnap(); });
  let d=null;
  h.addEventListener('pointerdown', e=>{ if (e.target.closest('button')) return; const r=el.getBoundingClientRect(), st=$('#stage').getBoundingClientRect(); d={m:'move', id:e.pointerId, dx:e.clientX-r.left, dy:e.clientY-r.top, st}; try{ h.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
  z.addEventListener('pointerdown', e=>{ const r=el.getBoundingClientRect(); d={m:'size', id:e.pointerId, x0:e.clientX, y0:e.clientY, w0:r.width, h0:r.height}; try{ z.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); e.stopPropagation(); });
  const mv=e=>{ if (!d || e.pointerId!==d.id) return; if (d.m==='move'){ histUI.x=e.clientX-d.st.left-d.dx; histUI.y=e.clientY-d.st.top-d.dy; } else { histUI.w=Math.max(220, d.w0+e.clientX-d.x0); histUI.h=Math.max(200, d.h0+e.clientY-d.y0); } histPlace(); };
  const up=e=>{ if (!d || e.pointerId!==d.id) return; d=null; histUISave(); };
  for (const x of [h,z]){ x.addEventListener('pointermove', mv); x.addEventListener('pointerup', up); x.addEventListener('pointercancel', up); }
  h.addEventListener('dblclick', e=>{ if (e.target.closest('button')) return; histUI.x=histUI.y=null; histUISave(); histPlace(); }); }
$('#bHist').onclick=()=>histToggle();
window.addEventListener('resize', ()=>histPlace());
setTimeout(()=>{ if (histUI.open && doc) histToggle(true); }, 1200);
$('#bRefs').onclick=()=>{ if (!doc){ toast('Сначала открой документ'); return; } refToggle(); };
addEventListener('resize', ()=>setTimeout(refPlace,60));
document.addEventListener('keyup', e=>{ if (e.code==='Space' && refSpace){ refSpace=false; if (refView && refView.redraw) refView.redraw(); } }, true);
window.addEventListener('blur', ()=>{ refSpace=false; });
document.addEventListener('keydown', e=>{ if (!refView || !$('#refwin') || $('#refwin').hidden || !refOver) return; if (e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return; /* №126: typing in a field is typing */ const n=refsOf().length;
  if (e.code==='Space'){ e.preventDefault(); e.stopImmediatePropagation(); if (!refSpace){ refSpace=true; if (refView.redraw) refView.redraw(); } return; } // №121: hand inside the viewer
  if (e.code==='KeyC' && !e.ctrlKey && !e.metaKey && !e.altKey){ e.preventDefault(); e.stopImmediatePropagation(); if (refView.toggleFrame) refView.toggleFrame(); return; }
  if (e.key==='Escape' && refView.fm){ e.preventDefault(); e.stopImmediatePropagation(); refView.toggleFrame(false); return; }
  if (e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); refView=null; refRender(); } else if (e.key==='ArrowRight'&&n>1){ e.preventDefault(); e.stopImmediatePropagation(); refView={i:(refView.i+1)%n,s:0,fm:refView.fm}; refRender(); } else if (e.key==='ArrowLeft'&&n>1){ e.preventDefault(); e.stopImmediatePropagation(); refView={i:(refView.i-1+n)%n,s:0,fm:refView.fm}; refRender(); } }, true);
/* a document switch shows its own refs */
function refDocChanged(){ { if ($('#navwin')) navSync(); else if (navUI.open && doc) navToggle(true); } refView=null; const el=$('#refwin'); if (!el) { if (refUI.open && doc) refToggle(true); return; } el.hidden=!refUI.open || !doc; const b=$('#bRefs'); if (b) b.classList.toggle('on', refUI.open); if (!el.hidden){ refPlace(); refRender(); } }
/* ============ №123 Навигатор — как в Фотошопе ============
   The whole picture with a frame of what is on screen (the part between the bars). Drag the frame — the canvas follows,
   the zoom does not change; press outside the frame — it moves there. Wheel over it — zoom around the middle. The window:
   drag by the title, resize by the corner, position and size kept per device. «Просмотр → Навигатор», Островок. */
let navUI=(()=>{ const d={open:false,x:null,y:null,w:230,h:280}; try{ return Object.assign(d, JSON.parse(localStorage.getItem('proyavka.navwin')||'{}')); }catch(_){ return d; } })();
const navUISave=()=>{ try{ localStorage.setItem('proyavka.navwin', JSON.stringify(navUI)); }catch(_){} };
let navDragP=null;
function navEl(){ let el=$('#navwin'); if (el) return el;
  el=document.createElement('div'); el.id='navwin'; el.hidden=true;
  el.innerHTML='<div class="nh"><b>Навигатор</b><span></span><button data-n="fit" title="Вписать в окно (Ctrl+0)">⤢</button><button data-n="close" title="Закрыть">✕</button></div><div class="nb"><canvas></canvas></div><div class="rz"></div>';
  $('#stage').append(el); navWire(el);
  if (typeof MutationObserver!=='undefined') new MutationObserver(()=>navSync()).observe($('#layers'), {attributes:true, attributeFilter:['hidden']});
  return el; }
/* №124: docked at the top of the layers panel (as in Photoshop) while the panel is open; dragged out by the title — a
   floating window, dropped back onto the panel — docked again. The panel closed — it floats. Docked height: the bottom edge. */
function navDocked(){ const ly=$('#layers'); return !navUI.float && ly && !ly.hidden; }
function navSync(){ const el=$('#navwin'); if (!el) return; el.hidden=!navUI.open || !doc; const ly=$('#layers'), dock=navDocked();
  if (dock){ if (el.parentNode!==ly) ly.insertBefore(el, ly.firstChild); el.classList.add('dock'); el.style.left=el.style.top=el.style.width=''; el.style.height=Math.round(Math.max(140, Math.min(navUI.dh||230, (ly.clientHeight||900)*0.6)))+'px'; } // №126: never crushes the layer list on a small screen
  else { if (el.parentNode!==$('#stage')) $('#stage').append(el); el.classList.remove('dock'); navPlace(); }
  if (!el.hidden) requestAnimationFrame(navDraw); }
function navPlace(){ const el=$('#navwin'); if (!el || el.hidden || el.classList.contains('dock')) return; const st=$('#stage').getBoundingClientRect();
  let w=Math.max(160, Math.min(navUI.w, st.width-20)), h=Math.max(140, Math.min(navUI.h, st.height-20)), x=navUI.x, y=navUI.y;
  if (x==null){ const F=viewFree(); x=F.L+F.W-w-16; y=F.T+16; }
  x=Math.max(6, Math.min(st.width-w-6, x)); y=Math.max(6, Math.min(st.height-h-6, y));
  Object.assign(el.style, {left:x+'px', top:y+'px', width:w+'px', height:h+'px'}); }
function navToggle(on){ const el=navEl(); navUI.open = on==null ? el.hidden : !!on; navUISave(); if (typeof islandSync==='function') islandSync(); navSync(); navDraw(); }
function navGeom(){ const el=$('#navwin'), b=el.querySelector('.nb'), W=b.clientWidth, H=b.clientHeight, pad=8, k=Math.min((W-2*pad)/doc.w, (H-2*pad)/doc.h);
  return {W, H, k, ox:(W-doc.w*k)/2, oy:(H-doc.h*k)/2}; }
function navFrame(){ const F=viewFree(), x1=F.L+F.W, y1=F.T+F.H; return [[F.L,F.T],[x1,F.T],[x1,y1],[F.L,y1]].map(q=>toDoc(q[0],q[1])); }
/* №126: the picture part (checker + thumbnail) is kept and rebuilt only when the thumbnail or the window changes;
   each frame only lays it down and draws the view frame — and nothing at all when nothing moved. */
let navBase=null, navKey='', navAcc={v:'', t:0};
function navChecker(){ if (navChecker.p) return navChecker.p; const c=mk(12,12), x=ctx2(c); x.fillStyle='#fff'; x.fillRect(0,0,12,12); x.fillStyle='#cfcfcf'; x.fillRect(0,0,6,6); x.fillRect(6,6,6,6);
  return navChecker.p=ctx2(mk(1,1)).createPattern(c,'repeat'); }
function navDraw(){ const el=$('#navwin'); if (!el || el.hidden || !doc) return; const g=navGeom(); if (g.W<10 || g.H<10) return;
  if (navBase && canvasLost(navBase)){ navBase=null; navKey=''; }
  const pv = (preview && preview._doc===doc && !canvasLost(preview)) ? preview : getPreview(), now=performance.now();
  if (now-navAcc.t>1000){ navAcc={v:cssVar('--accent'), t:now}; }
  const key=[doc.id, previewVer, g.W, g.H, g.ox, g.oy, g.k, view.x, view.y, view.s, view.r, navAcc.v, dpr].join('|'); if (key===navKey) return; navKey=key;
  const cv=el.querySelector('canvas'), w=Math.round(g.W*dpr), h=Math.round(g.H*dpr); if (cv.width!==w || cv.height!==h){ cv.width=w; cv.height=h; }
  const bk=[doc.id, previewVer, w, h, g.ox, g.oy, g.k].join('|');
  if (!navBase || navBase._k!==bk){ navBase=navBase && navBase.width===w && navBase.height===h ? navBase : watchLost(mk(w,h)); navBase._k=bk;
    const b=ctx2(navBase); b.setTransform(1,0,0,1,0,0); b.clearRect(0,0,w,h); b.setTransform(dpr,0,0,dpr,0,0);
    b.fillStyle=navChecker(); b.fillRect(g.ox,g.oy,doc.w*g.k,doc.h*g.k); b.imageSmoothingEnabled=true; b.imageSmoothingQuality='high';
    if (pv && !pv._bad) b.drawImage(pv, g.ox, g.oy, doc.w*g.k, doc.h*g.k);
    else { const t=mk(Math.max(1,Math.round(doc.w*g.k*dpr)), Math.max(1,Math.round(doc.h*g.k*dpr))); flattenInto(t, t.width, t.height); b.drawImage(t, g.ox, g.oy, doc.w*g.k, doc.h*g.k); } }
  const x=ctx2(cv); x.setTransform(1,0,0,1,0,0); x.clearRect(0,0,w,h); x.drawImage(navBase,0,0); x.setTransform(dpr,0,0,dpr,0,0);
  const q=navFrame().map(t=>[g.ox+t[0]*g.k, g.oy+t[1]*g.k]);
  // like Photoshop: the frame is clipped to the picture (the whole picture in view = the frame on its edge)
  const iw=doc.w*g.k, ih=doc.h*g.k; x.save(); x.beginPath(); x.rect(g.ox, g.oy, iw, ih); x.clip();
  x.beginPath(); x.rect(g.ox, g.oy, iw, ih); q.forEach((t,i)=>i?x.lineTo(t[0],t[1]):x.moveTo(t[0],t[1])); x.closePath(); x.fillStyle='rgba(0,0,0,.38)'; x.fill('evenodd');
  x.strokeStyle=navAcc.v;
  if (Math.abs(Math.sin(view.r))<1e-3){ // not rotated: the frame is the visible part of the picture, drawn on its edge when everything is in view
    const xs=q.map(t=>t[0]), ys=q.map(t=>t[1]), L=Math.max(g.ox, Math.min(...xs)), T=Math.max(g.oy, Math.min(...ys)), R=Math.min(g.ox+iw, Math.max(...xs)), B=Math.min(g.oy+ih, Math.max(...ys));
    if (R>L && B>T){ x.lineWidth=2; x.strokeRect(L+1, T+1, R-L-2, B-T-2); } }
  else { x.beginPath(); q.forEach((t,i)=>i?x.lineTo(t[0],t[1]):x.moveTo(t[0],t[1])); x.closePath(); x.lineWidth=4; x.stroke(); }
  x.restore();
  const sp=el.querySelector('.nh span'), z=Math.round(view.s*100)+'%'; if (sp.textContent!==z) sp.textContent=z; }
function navCenterOn(P){ const F=viewFree(), cx=F.L+F.W/2, cy=F.T+F.H/2, c=Math.cos(view.r)*view.s, sn=Math.sin(view.r)*view.s; view.x=cx-(c*P[0]-sn*P[1]); view.y=cy-(sn*P[0]+c*P[1]); requestRender(); }
function navWire(el){
  const b=el.querySelector('.nb');
  el.querySelector('.nh').addEventListener('click', e=>{ const t=e.target.closest('button'); if (!t) return; if (t.dataset.n==='close') navToggle(false); else { fitView(); } });
  const docAt=e=>{ const g=navGeom(), r=b.getBoundingClientRect(); return [(e.clientX-r.left-g.ox)/g.k, (e.clientY-r.top-g.oy)/g.k]; };
  const inside=([x,y])=>{ const q=navFrame(); let o=false; for (let i=0,j=3;i<4;j=i++){ const [xi,yi]=q[i], [xj,yj]=q[j]; if ((yi>y)!==(yj>y) && x<(xj-xi)*(y-yi)/(yj-yi)+xi) o=!o; } return o; };
  b.addEventListener('pointerdown', e=>{ e.stopPropagation(); e.preventDefault(); if (!doc || navDragP) return; const p=docAt(e), F=viewFree(), C=toDoc(F.L+F.W/2, F.T+F.H/2);
    navStart(); if (!inside(p)){ navCenterOn(p); navDragP={id:e.pointerId, off:[0,0]}; } else navDragP={id:e.pointerId, off:[C[0]-p[0], C[1]-p[1]]};
    try{ b.setPointerCapture(e.pointerId); }catch(_){} });
  b.addEventListener('pointermove', e=>{ if (!navDragP || e.pointerId!==navDragP.id) return; const p=docAt(e); navCenterOn([p[0]+navDragP.off[0], p[1]+navDragP.off[1]]); });
  const up=e=>{ if (!navDragP || e.pointerId!==navDragP.id) return; navDragP=null; navEnd(); };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  b.addEventListener('wheel', e=>{ e.preventDefault(); e.stopPropagation(); if (!doc) return; const F=viewFree(); navStart(); navEnd(200); zoomAt(F.L+F.W/2, F.T+F.H/2, Math.exp(-e.deltaY*0.0015)); }, {passive:false});
  let d=null; const h=el.querySelector('.nh'), z=el.querySelector('.rz');
  const overPanel=e=>{ const ly=$('#layers'); if (!ly || ly.hidden) return false; const r=ly.getBoundingClientRect(); return e.clientX>=r.left && e.clientX<=r.right && e.clientY>=r.top && e.clientY<=r.bottom; };
  h.addEventListener('pointerdown', e=>{ if (e.target.closest('button')) return; e.preventDefault(); e.stopPropagation(); const r=el.getBoundingClientRect(), st=$('#stage').getBoundingClientRect();
    d={ m: el.classList.contains('dock') ? 'undock' : 'move', id:e.pointerId, x0:e.clientX, y0:e.clientY, dx:e.clientX-r.left, dy:e.clientY-r.top, st }; });
  z.addEventListener('pointerdown', e=>{ e.preventDefault(); e.stopPropagation(); const r=el.getBoundingClientRect(); d={m: el.classList.contains('dock') ? 'dh' : 'size', id:e.pointerId, x0:e.clientX, y0:e.clientY, w0:r.width, h0:r.height}; });
  window.addEventListener('pointermove', e=>{ if (!d || e.pointerId!==d.id) return;
    if (d.m==='undock'){ if (Math.hypot(e.clientX-d.x0, e.clientY-d.y0)<24) return; // pulled out of the panel → a floating window under the pen
      navUI.float=true; d.dx=Math.min(d.dx, (navUI.w||230)-40); d.dy=14; d.m='move'; navSync(); }
    if (d.m==='move'){ navUI.x=e.clientX-d.st.left-d.dx; navUI.y=e.clientY-d.st.top-d.dy; navPlace(); el.classList.toggle('dropto', overPanel(e)); }
    else if (d.m==='size'){ navUI.w=Math.max(160, d.w0+e.clientX-d.x0); navUI.h=Math.max(140, d.h0+e.clientY-d.y0); navPlace(); navDraw(); }
    else if (d.m==='dh'){ const ly=$('#layers'); navUI.dh=Math.max(140, Math.min(ly.clientHeight*0.6, d.h0+e.clientY-d.y0)); el.style.height=Math.round(navUI.dh)+'px'; navDraw(); } });
  const upw=e=>{ if (!d || e.pointerId!==d.id) return; const m=d.m; d=null; el.classList.remove('dropto');
    if (m==='move' && navUI.float && overPanel(e)){ navUI.float=false; navSync(); } // dropped onto the layers panel — docked again
    navUISave(); };
  window.addEventListener('pointerup', upw); window.addEventListener('pointercancel', upw);
  h.addEventListener('dblclick', e=>{ if (e.target.closest('button')) return; if (navUI.float){ navUI.float=false; navUISave(); navSync(); } });
  el.addEventListener('pointerdown', e=>e.stopPropagation()); el.addEventListener('wheel', e=>e.stopPropagation(), {passive:true}); }
window.addEventListener('resize', ()=>{ navPlace(); navDraw(); });

/* ============ №101: «Островок» ============
   Three quick buttons on a floating pill that lives where the hand is — on a big pen display the tool rail is far away.
   Drag it by the dotted grip (position kept per device), double-click / double-tap the grip — horizontal ↔ vertical.
   Right click or hold a button — choose what that button does. «Файл → Оформление» shows / hides the island. */
const ISLAND_ACTS={
  rect:{t:'Прямоугольное выделение', tool:'rect'}, lasso:{t:'Лассо', tool:'lasso'}, wand:{t:'Волшебная палочка', tool:'wand'},
  subject:{t:'Выделить объект', icon:()=>$('#bSubject').innerHTML, run:()=>$('#bSubject').click()},
  brush:{t:'Кисть', tool:'brush'}, eraser:{t:'Ластик', tool:'eraser'}, gradient:{t:'Градиент', tool:'gradient'}, picker:{t:'Пипетка', tool:'picker'}, transform:{t:'Трансформ', tool:'transform'},
  patch:{t:'Заплатка', tool:'patch'}, remove:{t:'Удаление · нейросеть', tool:'remove'}, clone:{t:'Штамп', tool:'clone'},
  spot:{t:'Точечная восст. кисть', tool:'spot'}, liquify:{t:'Пластика', tool:'liquify'}, dodge:{t:'Осветление', tool:'dodge'}, burn:{t:'Затемнение', tool:'burn'}, // №114
  puppet:{t:'Марионетка', icon:()=>toolIcon('@puppet'), run:()=>pupOpen()},
  crop:{t:'Кадрирование', icon:()=>$('#bCrop').innerHTML, run:()=>{ if (!document.querySelector('.scrim')) cropOpen(); }},
  sdq:{t:IS_DESK ? 'SD-ретушь (F2)' : 'SD-ретушь', svg:'<rect x="2" y="4.5" width="20" height="15" rx="4.5"/><text x="12" y="15.8" text-anchor="middle" font-size="10" font-weight="700" font-family="system-ui,sans-serif" fill="currentColor" stroke="none">SD</text>', run:()=>sdQuick()},
  sdq2:{t:IS_DESK ? 'SD-ретушь 1:1 (Shift+F2) — без увеличения' : 'SD-ретушь 1:1 — без увеличения', svg:'<rect x="2" y="4.5" width="20" height="15" rx="4.5"/><text x="12" y="15.8" text-anchor="middle" font-size="8.5" font-weight="700" font-family="system-ui,sans-serif" fill="currentColor" stroke="none">1:1</text>', run:()=>sdQuick({x1:true})},
  sharp:{t:IS_DESK ? 'Резкость · экшен (F3)' : 'Резкость · экшен', svg:'<rect x="2" y="4.5" width="20" height="15" rx="4.5"/><path d="M12 7.6 16.6 16H7.4z"/><path d="M12 10.6v3" opacity=".6"/>', run:()=>sharpAction()}, // №146
  airm:{t:'Убрать нейросетью (выделение)', svg:'<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M12 8.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor"/>', run:()=>{ if (sel) inpaintFromSel(); else toast('Сначала выдели, что убрать'); }},
  nav:{t:'Навигатор — вся картина, тянуть рамку', svg:'<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="9" y="8.5" width="8" height="6.5" rx="1"/>', run:()=>navToggle()}, // №123
  hand:{t:IS_DESK ? 'Рука — один раз потянуть холст пером или мышью' : 'Рука — один раз потянуть холст карандашом', svg:'<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11V5a1.5 1.5 0 0 1 3 0v6M14 11V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5.5 5.5 0 0 1-4.6-2.5L3.6 14a1.5 1.5 0 0 1 2.5-1.6L8 15"/>', run:()=>{ penHand=!penHand; islandSync(); updateCursor(); if (penHand) toast(IS_DESK ? 'Тяни холст пером или мышью — потом инструмент вернётся' : 'Тяни холст карандашом — потом инструмент вернётся',1600); }},
  obzor:{t:'Обзор — вся картина, рамкой выбрать, куда вернуться', svg:'<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="11" y="10" width="7" height="6" rx="1" fill="currentColor" stroke="none" opacity=".55"/><path d="M6 7h3M6 7v3"/>', run:()=>{ if (bird) birdClose(false); else birdOpen(false); }}, // №122
  hist:{t:'История', svg:'<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3 4v4.5h4.5"/><path d="M12 7.5V12l3 2"/>', run:()=>histToggle()},
  undo:{t:'Отменить', svg:'<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', run:()=>undo()},
  redo:{t:'Вернуть', svg:'<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>', run:()=>redo()},
  deselect:{t:'Снять выделение', svg:'<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>', run:()=>{ if (sel) deselect(); else reselect(); }},
  invert:{t:'Инвертировать выделение', svg:'<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2.5"/><path d="M12 4v16" /><path d="M12 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6z" fill="currentColor" stroke="none" opacity=".55"/>', run:()=>{ if (sel) invertSel(); else toast('Сначала выдели'); }},
};
const ISLAND_DEF={slots:['rect','lasso','sdq'], on:true, v:false, x:null, y:null}; // №114: the 3rd button is SD retouch (undo on the iPad is a two-finger tap)
let island=(()=>{ try{ return Object.assign({}, ISLAND_DEF, JSON.parse(localStorage.getItem('proyavka.island')||'{}')); }catch(_){ return Object.assign({}, ISLAND_DEF); } })();
const islandSave=()=>{ try{ localStorage.setItem('proyavka.island', JSON.stringify(island)); }catch(_){} };
if (!island.m114){ island.m114=1; if (island.slots[2]==='undo') island.slots[2]='sdq'; island.slots=island.slots.filter(k=>ISLAND_ACTS[k]); if (!island.slots.length) island.slots=ISLAND_DEF.slots.slice(); islandSave(); }
const ISLAND_MAX=6;
function islandIcon(k){ const a=ISLAND_ACTS[k]; if (!a) return ''; if (a.svg) return '<svg viewBox="0 0 24 24">'+a.svg+'</svg>'; if (a.icon) return a.icon(); try{ return toolIcon(a.tool); }catch(_){ return ''; } }
function islandRun(k){ const a=ISLAND_ACTS[k]; if (!a || !doc) return; if (a.tool) setTool(a.tool); else a.run(); }
function islandBuild(){
  let el=$('#island'); if (!el){ el=document.createElement('div'); el.id='island'; $('#stage').append(el); islandWire(el); }
  el.hidden=!island.on; el.classList.toggle('v', !!island.v); el.textContent='';
  const g=document.createElement('div'); g.className='grip'; g.title='Тяни — переставить. Двойной клик — повернуть'; el.append(g);
  island.slots.forEach((k,i)=>{ const b=document.createElement('button'); b.className='ib'; b.dataset.i=i; b.dataset.k=k; b.innerHTML=islandIcon(k); b.title=(ISLAND_ACTS[k]||{}).t+' · правый клик или удержание — поменять'; el.append(b); });
  islandSync(); islandPlace(); }
function islandSync(){ const tb=$('#bIsland'); if (tb){ tb.classList.toggle('on', !!island.on); tb.setAttribute('aria-pressed', island.on?'true':'false'); } const el=$('#island'); if (!el) return; el.querySelectorAll('.ib').forEach(b=>{ const a=ISLAND_ACTS[b.dataset.k]; b.classList.toggle('busy', b.dataset.k==='sdq' && !!sdq); b.classList.toggle('on', !!(a && a.tool && a.tool===S.tool) || (b.dataset.k==='obzor' && !!bird) || (b.dataset.k==='nav' && !!navUI.open) || (b.dataset.k==='hand' && penHand)); }); }
function islandPlace(){ const el=$('#island'); if (!el || el.hidden) return; const st=$('#stage').getBoundingClientRect(), w=el.offsetWidth, h=el.offsetHeight;
  let x, y; if (island.x!=null){ x=island.x*st.width; y=island.y*st.height; }
  else { const ly=$('#layers'), right=(ly && !ly.hidden ? ly.getBoundingClientRect().left-st.left : st.width)-24; x=right-w; y=st.height-h-28; } // by default: low on the right, next to the layers
  x=Math.max(6, Math.min(st.width-w-6, x)); y=Math.max(6, Math.min(st.height-h-6, y)); el.style.left=x+'px'; el.style.top=y+'px'; }
function islandMenu(i, cx, cy){ // №114: a grid of tiles with icons; add / remove buttons (1…6)
  i=+i; const m=$('#lyCtx'); m.textContent=''; const head=document.createElement('div'); head.className='aih'; head.textContent='Кнопка '+(i+1)+' островка — что на ней'; m.append(head);
  const grid=document.createElement('div'); grid.className='igrid';
  for (const [k,a] of Object.entries(ISLAND_ACTS)){ const b=document.createElement('button'); b.className='it'+(island.slots[i]===k?' on':''); b.innerHTML=islandIcon(k)+'<span></span>'; b.lastChild.textContent=a.t; b.title=a.t;
    b.onclick=()=>{ m.hidden=true; island.slots[i]=k; islandSave(); islandBuild(); }; grid.append(b); }
  m.append(grid);
  const hr=document.createElement('div'); hr.className='aih'; hr.textContent=' '; m.append(hr);
  const row=(t,fn)=>{ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=t; b.onclick=()=>{ m.hidden=true; fn(); }; m.append(b); };
  if (island.slots.length<ISLAND_MAX) row('＋ Добавить кнопку', ()=>{ island.slots.splice(i+1,0,'undo'); islandSave(); islandBuild(); toast(IS_DESK ? 'Новая кнопка — «Отменить». Правый клик по ней — выбрать другое' : 'Новая кнопка — «Отменить». Удержи её, чтобы выбрать другое',2600); });
  if (island.slots.length>1) row('Убрать эту кнопку', ()=>{ island.slots.splice(i,1); islandSave(); islandBuild(); });
  row(island.v?'Положить горизонтально':'Поставить вертикально', ()=>{ island.v=!island.v; islandSave(); islandBuild(); });
  row('Вернуть на место', ()=>{ island.x=island.y=null; islandSave(); islandPlace(); });
  row('Спрятать островок', ()=>{ island.on=false; islandSave(); islandBuild(); toast('Островок спрятан — вернуть: кнопка с капсулой вверху справа',2600); });
  closePops('lyCtx'); m.hidden=false; const rr=m.getBoundingClientRect(); m.style.left=Math.max(8, Math.min(cx, innerWidth-rr.width-8))+'px'; m.style.top=Math.max(8, Math.min(cy-rr.height/2, innerHeight-rr.height-8))+'px'; }
function islandWire(el){
  let d=null, hold=null, lastTap=0, lastRun=0;
  // №232 a pen tap slips a few pixels (on a Wacom 8 px is under a millimetre): moving only cancels the hold-menu, the button still
  // fires if the pen comes up over it, like a native button. A click without our pointerup (pen driver / Safari lost it) fires too
  const fire=b=>{ lastRun=Date.now(); islandRun(b.dataset.k); };
  el.addEventListener('click', e=>{ const b=e.target.closest('.ib'); if (!b || hold || Date.now()-lastRun<700 || e.button>0) return; fire(b); });
  el.addEventListener('dragstart', e=>e.preventDefault());
  el.addEventListener('contextmenu', e=>{ e.preventDefault(); e.stopPropagation(); if (d) return; const b=e.target.closest('.ib'); if (b) islandMenu(b.dataset.i, e.clientX, e.clientY); });
  el.addEventListener('pointerdown', e=>{ e.stopPropagation(); if (e.button>0) return; const b=e.target.closest('.ib'), g=e.target.closest('.grip');
    if (b){ hold={id:e.pointerId, b, x:e.clientX, y:e.clientY, fired:false, T:setTimeout(()=>{ if (hold){ hold.fired=true; islandMenu(b.dataset.i, hold.x, hold.y); } }, 520)}; return; }
    if (!g) return; const r=el.getBoundingClientRect(), st=$('#stage').getBoundingClientRect();
    d={id:e.pointerId, dx:e.clientX-r.left, dy:e.clientY-r.top, st, moved:false, x0:e.clientX, y0:e.clientY}; try{ el.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
  // №234 dragging by the grip with a PC pen: Windows Ink may cancel the pointer when the pen is held still (its own press-and-hold),
  // and the moves then stop coming to the island. The drag is followed on the window too, and if the pointer is cancelled
  // the island keeps following the pen (hover moves) until the next touch or click puts it down
  const dragTo=e=>{ const x=e.clientX-d.st.left-d.dx, y=e.clientY-d.st.top-d.dy; island.x=x/d.st.width; island.y=y/d.st.height; islandPlace(); };
  const dragEnd=()=>{ const moved=d.moved; d=null; el.classList.remove('drag'); if (moved) islandSave(); return moved; };
  addEventListener('pointermove', e=>{ if (!d || (e.pointerId!==d.id && !d.follow)) return; if (e.pointerType==='touch' && d.follow) return;
    if (!d.moved && Math.hypot(e.clientX-d.x0, e.clientY-d.y0)<3) return; d.moved=true; el.classList.add('drag'); dragTo(e); }, true);
  addEventListener('pointerdown', e=>{ if (d && d.follow){ e.stopPropagation(); e.preventDefault(); dragTo(e); dragEnd(); } }, true);
  addEventListener('pointerup', e=>{ if (d && !d.follow && e.pointerId===d.id && !el.contains(e.target)) up(e); }, true);
  el.addEventListener('pointermove', e=>{
    if (hold && e.pointerId===hold.id && !hold.moved && Math.hypot(e.clientX-hold.x, e.clientY-hold.y)>(e.pointerType==='mouse'?8:16)){ clearTimeout(hold.T); hold.moved=true; }
    });
  const up=e=>{
    if (hold && e.pointerId===hold.id){ clearTimeout(hold.T); const h=hold; hold=null; if (h.fired){ lastRun=Date.now(); return; }
      const over=document.elementFromPoint(e.clientX, e.clientY), ob=over && over.closest && over.closest('.ib');
      if (e.type==='pointerup' && (ob===h.b || !h.moved)) fire(h.b); return; }
    if (!d || e.pointerId!==d.id || d.follow) return;
    if (e.type==='pointercancel' && e.pointerType==='pen'){ d.follow=true; el.classList.add('drag'); return; } // see №234 above
    if (dragEnd()) return; const now=Date.now(); if (now-lastTap<380){ island.v=!island.v; islandSave(); islandBuild(); lastTap=0; } else lastTap=now; };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); }
addEventListener('resize', ()=>setTimeout(islandPlace,60));
$('#bIsland').onclick=()=>{ island.on=!island.on; islandSave(); islandBuild(); islandSync(); toast(island.on?'Островок показан — тяни за точки, правый клик по кнопке — поменять':'Островок спрятан',1800); };
islandBuild();
