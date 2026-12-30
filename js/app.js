"use strict";
/* Проявка · js/app.js — темы, второй экран, смарт-объекты, ввод (мышь/перо/клавиши), кадрирование и размеры, клавиши Фотошопа, хранение, «Начало», запуск. Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ №88: interface themes and the pasteboard colour ============
   Theme = the series palettes (claude/signature-palettes.md) + the old graphite look. It changes only the interface.
   The pasteboard around the image is its own setting, like Photoshop's (right click outside the image on the PC). */
const THEMES=[
  {id:'night',   name:'Ночь',    note:'тёмная',               bg:'#121014', g:'linear-gradient(135deg,#ffa3cf,#ff6ab0 55%,#e86fd0)', aura:'radial-gradient(70% 60% at 90% 0%,rgba(255,106,176,.35),transparent 70%),radial-gradient(60% 50% at 0% 100%,rgba(112,170,255,.22),transparent 70%)'},
  {id:'cloud',   name:'Облачко', note:'светлая',              bg:'#ebe9f1', g:'linear-gradient(135deg,#ffb287,#ff86bf 50%,#8fdde6)', aura:'radial-gradient(70% 60% at 0% 0%,rgba(255,168,112,.6),transparent 70%),radial-gradient(70% 60% at 100% 100%,rgba(136,228,236,.55),transparent 70%)'},
  {id:'sun',     name:'Луч',     note:'светлая, тёплая',      bg:'#f6eee6', g:'linear-gradient(135deg,#ffd27a,#ff9a8c 50%,#e58bd0)', aura:'radial-gradient(80% 70% at 0% 0%,rgba(255,214,128,.75),transparent 70%),radial-gradient(60% 50% at 100% 100%,rgba(190,160,255,.4),transparent 70%)'},
  {id:'graphite',name:'Графит',  note:'прежняя, нейтральная', bg:'#16171b', g:'linear-gradient(180deg,#f6cd8d,#eab066 48%,#d48c3e)', aura:'none'}];
const PASTES=[['','По умолчанию',PASTE_DEF],['#000000','Чёрный'],['#282828','Тёмно-серый'],['#535353','Серый'],['#b8b8b8','Светло-серый']];
const lsGet=k=>{ try{ return localStorage.getItem(k); }catch(e){ return null; } }, lsSet=(k,v)=>{ try{ v ? localStorage.setItem(k,v) : localStorage.removeItem(k); }catch(e){} };
function themeNow(){ const t=document.documentElement.getAttribute('data-theme'); return THEMES.some(x=>x.id===t) ? t : 'night'; }
function themeApply(){
  const t=themeNow(), m=document.querySelector('meta[name=theme-color]'); if (m) m.content=THEMES.find(x=>x.id===t).bg;
  const l=$('#mLook'); if (l) l.textContent=THEMES.find(x=>x.id===t).name; aeTheme();
  if (doc) try{ renderOpts(); }catch(e){}
}
function themeSet(t){ document.documentElement.setAttribute('data-theme', t); lsSet('proyavka.theme', t); themeApply(); }
function pasteSet(c){ c=c||''; lsSet('proyavka.paste', c); BG=c||PASTE_DEF; const r=document.documentElement.style; if (c) r.setProperty('--paste', c); else r.removeProperty('--paste'); requestRender(); }
/* AI Edit lives in its own frame: hand it the theme colours (the frame's style is ours, the plugin is untouched) */
function aeTheme(){ try{
  const f=$('#aeFrame'), d=f && f.contentDocument; if (!d || !d.documentElement) return; const r=d.documentElement.style, v=n=>cssVar(n);
  const light=themeNow()==='cloud'||themeNow()==='sun';
  r.setProperty('--ae-fg', v('--fg')); r.setProperty('--ae-bg', v('--panel')); r.setProperty('--ae-acc', v('--accent')); r.setProperty('--ae-acc2', 'color-mix(in srgb,'+v('--accent')+' 85%,#fff)');
  r.setProperty('--ae-ink', light ? '#ffffff' : v('--accent-ink')); r.setProperty('--ae-field', v('--field')); r.setProperty('--ae-opt', v('--panel-2')); r.colorScheme = light ? 'light' : 'dark';
}catch(e){} }
$('#aeFrame') && $('#aeFrame').addEventListener('load', aeTheme);
/* №206: the panel is a frame — while it has the focus (a click in it, its prompt field), keys go to the frame, not to the editor,
   so F2 / Shift+F2 (SD-ретушь), F3 (резкость) and F4 (правка словами) did nothing. They are handed to the editor as they are.
   №264: the same for saving — Ctrl+S / Ctrl+Shift+S / Ctrl+Alt+S / Ctrl+Alt+Shift+S, also from the prompt field. */
function aeKeys(){ let d=null; try{ d=$('#aeFrame').contentDocument; }catch(e){} if (!d) return;
  d.addEventListener('keydown', e=>{ const C=e.code||'', mod=e.ctrlKey||e.metaKey, save=mod && C==='KeyS';
    if (!save && (!/^F[234]$/.test(C) || mod || e.altKey)) return;
    e.preventDefault(); e.stopPropagation(); if (save && e.repeat) return;
    document.dispatchEvent(new KeyboardEvent('keydown',{key:e.key, code:C, ctrlKey:e.ctrlKey, metaKey:e.metaKey, altKey:e.altKey, shiftKey:e.shiftKey, repeat:e.repeat, bubbles:true, cancelable:true})); }, true); }
$('#aeFrame') && $('#aeFrame').addEventListener('load', aeKeys);
function appearanceDialog(){
  const cur=themeNow(), pc=(lsGet('proyavka.paste')||'').toLowerCase(), isPreset=PASTES.some(p=>p[0]===pc);
  const d=dialog(`<h3>Оформление</h3>
    <div class="thg">${THEMES.map(t=>`<button class="thc${t.id===cur?' on':''}" data-t="${t.id}"><i style="background:${t.aura!=='none'?t.aura+',':''}${t.bg};--g:${t.g}"></i><b>${t.name}</b><small>${t.note}</small></button>`).join('')}</div>
    <h3 style="font-size:14px;margin:0 0 2px">Фон вокруг холста</h3>
    <p class="apn">Не зависит от темы — для оценки цвета. На ПК его меняет и правый клик мимо картинки, как в Фотошопе.</p>
    <div class="pbg">${PASTES.map(p=>`<button data-p="${p[0]}" class="${p[0]===pc?'on':''}"><i style="background:${p[2]||p[0]}"></i>${p[1]}</button>`).join('')}
      <label><button data-p="*" class="${!isPreset?'on':''}"><i style="background:${!isPreset?pc:'conic-gradient(#f66,#fd6,#6f9,#6cf,#c6f,#f66)'}"></i>Свой цвет…</button><input type="color" value="${!isPreset?pc:'#3a3a3a'}"></label></div>`,
    [['Готово',null,true]]);
  d.querySelectorAll('.thc').forEach(b=>b.onclick=()=>{ themeSet(b.dataset.t); d.querySelectorAll('.thc').forEach(x=>x.classList.toggle('on', x===b)); });
  const mark=v=>d.querySelectorAll('.pbg button').forEach(x=>x.classList.toggle('on', x.dataset.p===v));
  d.querySelectorAll('.pbg button[data-p]').forEach(b=>{ if (b.dataset.p!=='*') b.onclick=()=>{ pasteSet(b.dataset.p); mark(b.dataset.p); }; });
  { const p=document.createElement('div'); p.className='pbg'; p.style.marginTop='14px'; const b=document.createElement('button'); const upd=()=>{ b.innerHTML='<i style="background:'+(island.on?'var(--accent-grad)':'transparent')+'"></i>Островок быстрых кнопок: '+(island.on?'показан':'спрятан'); b.classList.toggle('on', island.on); };
    b.onclick=()=>{ island.on=!island.on; islandSave(); islandBuild(); upd(); }; upd(); p.append(b); const n=document.createElement('p'); n.className='apn'; n.textContent=IS_DESK ? 'Плавающие кнопки (от одной до шести) — переставь куда удобно. Правый клик по кнопке — выбрать, что она делает.' : 'Плавающие кнопки (от одной до шести) — переставь куда удобно. Удержание на кнопке — выбрать, что она делает.'; d.querySelector('.pbg').after(p, n); }
  const ci=d.querySelector('input[type=color]'), own=d.querySelector('button[data-p="*"] i');
  ci.oninput=()=>{ pasteSet(ci.value); own.style.background=ci.value; mark('*'); };
}
/* PC: right click on the pasteboard → the same choices, like Photoshop */
function pasteMenu(x, y){
  const m=$('#lyCtx'), pc=(lsGet('proyavka.paste')||'').toLowerCase(); m.textContent='';
  const head=document.createElement('div'); head.className='aih'; head.textContent='Фон вокруг холста'; m.append(head);
  for (const [v,name] of PASTES){ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=name; b.lastChild.textContent= v===pc ? '✓' : '';
    b.onclick=()=>{ m.hidden=true; pasteSet(v); }; m.append(b); }
  const isPreset=PASTES.some(p=>p[0]===pc), own=document.createElement('button'); own.innerHTML='<span>Свой цвет…</span><small></small>'; own.lastChild.textContent= isPreset ? '' : '✓';
  own.onclick=()=>{ m.hidden=true; const i=document.createElement('input'); i.type='color'; i.value= isPreset ? '#3a3a3a' : pc; i.style.cssText='position:fixed;left:'+x+'px;top:'+y+'px;width:1px;height:1px;opacity:0';
    document.body.append(i); i.oninput=()=>pasteSet(i.value); i.onchange=()=>{ pasteSet(i.value); i.remove(); }; i.onblur=()=>setTimeout(()=>i.remove(),300); i.click(); };
  m.append(own);
  const b=document.createElement('button'); b.innerHTML='<span>Оформление…</span><small></small>'; b.onclick=()=>{ m.hidden=true; appearanceDialog(); }; m.append(b);
  closePops('lyCtx'); m.hidden=false; const r=m.getBoundingClientRect(); m.style.left=Math.min(x, innerWidth-r.width-8)+'px'; m.style.top=Math.min(y, innerHeight-r.height-8)+'px';
}
$('#stage').addEventListener('pointerdown', e=>{
  if (!IS_DESK || e.pointerType!=='mouse' || e.button!==2 || !doc || (e.target!==oc && e.target!==vc)) return;
  const [x,y]=toDoc(...stagePos(e)); if (x>=0 && y>=0 && x<=doc.w && y<=doc.h) return;
  e.preventDefault(); e.stopImmediatePropagation(); pasteMenu(e.clientX, e.clientY);
}, true);
themeApply();

/* ============ №110 Второй экран: очки XREAL или любой второй монитор ============
   ПК: «Просмотр → Второй экран» открывает отдельное окно — в приложении для ПК оно само встаёт на другой
   монитор (очки) во весь экран. Там вся картина целиком (как «Новое окно» в Фотошопе) с рамкой того, что
   сейчас видно на экраннике, или рефы документа. Проверки свежим глазом: Ч/Б (тон) и отражение по горизонтали.
   Окно ничего не правит и ничего не хранит: картинку в него рисует главное окно (s2Tick), обновление — в паузах
   между мазками (та же сведённая копия, что у навигации, getPreview). Без второго монитора окно просто
   открывается рядом. iPad: окна на внешнем экране Safari не даёт — там зеркалирование и «Курсор пера в воздухе». */
const S2NAME='proyavka-screen2', S2KEY='proyavka.screen2';
let s2=null; // {w, cv, x, hud, msg, z, px, py, key, vk, rk, refSel, hideT}
let s2Pref=(()=>{ const d={mode:'pic',gray:false,flip:false,frame:true}; try{ return Object.assign(d, JSON.parse(localStorage.getItem(S2KEY)||'{}')); }catch(_){ return d; } })();
const s2Save=()=>{ try{ localStorage.setItem(S2KEY, JSON.stringify(s2Pref)); }catch(_){} };
const s2Alive=()=>!!(s2 && s2.w && !s2.w.closed);
const S2_SHELL = !IS_ELECTRON || /ProyavkaShell\/\d/.test(navigator.userAgent); // the old PC app sends any new window to the browser
async function s2Open(){
  if (s2Alive()){ s2.w.focus(); s2Draw(); toast('Второй экран уже открыт'); return; }
  if (!S2_SHELL){ dialog('<h3>Нужно обновить приложение для ПК</h3><p>Второй экран работает в новой версии оболочки «Проявки». Попроси Claude обновить приложение на ПК — это одна команда, документы не пострадают.</p>', [['Понятно',null,true]]); return; }
  let feat='popup=yes,width=1280,height=760';
  try{ if (!IS_ELECTRON && window.getScreenDetails){ const d=await window.getScreenDetails(), o=d.screens.find(x=>x!==d.currentScreen);
    if (o) feat='popup=yes,left='+o.availLeft+',top='+o.availTop+',width='+o.availWidth+',height='+o.availHeight; } }catch(_){}
  let w=null; try{ w=window.open('', S2NAME, feat); }catch(_){}
  if (!w){ toast('Окно не открылось — разреши всплывающие окна для Проявки', 2600); return; }
  s2Build(w);
  toast(IS_ELECTRON ? 'Второй экран открыт — на очках или на втором мониторе' : 'Второй экран открыт — перетащи окно на нужный монитор, F11 — во весь экран', 2200);
}
function s2Build(w){
  const v=n=>cssVar(n)||'', d=w.document;
  d.open(); d.write('<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Проявка — второй экран</title><style>'+
    ':root{--accent:'+v('--accent')+';--accent-ink:'+(v('--accent-ink')||'#1b1206')+';--fg:#eceef3;--muted:#a3a7b3}'+
    'html,body{margin:0;height:100%;overflow:hidden;background:'+BG+';font:14px system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);user-select:none}'+
    'canvas{position:fixed;inset:0;width:100%;height:100%;display:block;cursor:grab} canvas.drag{cursor:grabbing}'+
    '#hud{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:flex;gap:4px;align-items:center;padding:6px;border-radius:18px;background:rgba(22,23,28,.78);backdrop-filter:blur(14px);box-shadow:0 0 0 1px rgba(255,255,255,.08),0 10px 30px rgba(0,0,0,.4);transition:opacity .35s}'+
    '#hud.off{opacity:0;pointer-events:none} #hud i{width:1px;height:22px;background:rgba(255,255,255,.12);margin:0 4px}'+
    '#hud button{font:inherit;font-size:14px;color:var(--muted);background:none;border:0;height:38px;padding:0 13px;border-radius:12px;cursor:pointer}'+
    '#hud button:hover{color:var(--fg);background:rgba(255,255,255,.07)} #hud button.on{color:var(--accent-ink);background:var(--accent)}'+
    '#msg{position:fixed;inset:0;display:grid;place-items:center;color:var(--muted);font-size:17px;pointer-events:none;text-align:center;line-height:1.5}'+'#msg .card{pointer-events:auto;max-width:460px;padding:28px 32px;border-radius:22px;background:rgba(22,23,28,.72);box-shadow:0 0 0 1px rgba(255,255,255,.08),0 18px 40px rgba(0,0,0,.35)}'+'#msg .card b{display:block;color:var(--fg);font-size:19px;font-weight:600;margin-bottom:10px} #msg .card p{margin:8px 0}'+'#msg .ico{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:10px;background:rgba(255,255,255,.09);vertical-align:middle;margin:0 4px}'+'#msg .ico svg{width:20px;height:20px;fill:none;stroke:var(--fg);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}'+'#msg .go{margin-top:14px;font:inherit;font-size:15px;font-weight:600;height:42px;padding:0 20px;border:0;border-radius:13px;cursor:pointer;color:var(--accent-ink);background:var(--accent)}'+'body.drop #msg .card{box-shadow:0 0 0 2px var(--accent),0 18px 40px rgba(0,0,0,.35)}'+
    '</style></head><body><canvas id="c"></canvas><div id="msg"></div><div id="hud">'+
    '<button data-k="pic" title="Вся картина (1)">Картина</button><button data-k="refs" title="Рефы документа (2)">Рефы</button><i></i>'+
    '<button data-k="gray" title="Ч/Б — проверка тона (G)">Ч/Б</button><button data-k="flip" title="Отразить по горизонтали — свежий глаз (F)">⇋ Отразить</button>'+
    '<button data-k="frame" title="Рамка того, что видно в главном окне (V)">▢ Рамка</button><i></i>'+
    '<button data-k="fit" title="Вписать (0, двойной клик)">Вписать</button><button data-k="close" title="Закрыть второй экран">✕</button></div></body></html>');
  d.close();
  s2={w, cv:d.getElementById('c'), hud:d.getElementById('hud'), msg:d.getElementById('msg'), z:1, px:0, py:0, key:'', vk:'', rk:'', refSel:-1, hideT:0};
  s2.x=s2.cv.getContext('2d');
  { const b=d.body; // №118: pictures dropped on the second screen go to the document's refs
    d.addEventListener('dragover', e=>{ e.preventDefault(); b.classList.add('drop'); });
    d.addEventListener('dragleave', e=>{ if (!e.relatedTarget) b.classList.remove('drop'); });
    d.addEventListener('drop', async e=>{ e.preventDefault(); b.classList.remove('drop'); const fs=[...(e.dataTransfer&&e.dataTransfer.files||[])];
      if (!doc){ toast('Сначала открой документ'); return; } if (!fs.length) return;
      await refAddFiles(fs); if (s2Pref.mode!=='refs') s2Act('refs'); else { s2.rk=''; s2DrawRefs(); } }); }
  s2.hud.querySelectorAll('button').forEach(b=>b.onclick=()=>s2Act(b.dataset.k));
  const wake=()=>{ s2.hud.classList.remove('off'); clearTimeout(s2.hideT); s2.hideT=setTimeout(()=>{ if (s2Alive()) s2.hud.classList.add('off'); }, 2600); };
  let drag=null;
  s2.cv.addEventListener('pointerdown', e=>{ wake(); drag={x:e.clientX, y:e.clientY, px:s2.px, py:s2.py, moved:false}; s2.cv.setPointerCapture(e.pointerId); s2.cv.classList.add('drag'); });
  s2.cv.addEventListener('pointermove', e=>{ wake(); if (!drag) return; const fx=s2Pref.flip?-1:1, dx=e.clientX-drag.x, dy=e.clientY-drag.y; if (Math.abs(dx)+Math.abs(dy)>4) drag.moved=true;
    if (s2Pref.mode==='pic'){ s2.px=drag.px+dx*fx; s2.py=drag.py+dy; s2Draw(); } });
  s2.cv.addEventListener('pointerup', e=>{ s2.cv.classList.remove('drag'); const d0=drag; drag=null; if (d0 && !d0.moved && s2Pref.mode==='refs') s2RefClick(e); });
  s2.cv.addEventListener('dblclick', ()=>s2Act('fit'));
  s2.cv.addEventListener('wheel', e=>{ e.preventDefault(); if (s2Pref.mode!=='pic') return; const r=w.innerWidth/2, q=w.innerHeight/2, fx=s2Pref.flip?-1:1;
    const mx=(e.clientX-r)*fx, my=e.clientY-q, k=Math.exp(-e.deltaY*0.0015), z=clamp(s2.z*k,0.5,12), f=z/s2.z;
    s2.px=mx-(mx-s2.px)*f; s2.py=my-(my-s2.py)*f; s2.z=z; s2Draw(); }, {passive:false});
  w.addEventListener('mousemove', wake);
  w.addEventListener('resize', ()=>s2Draw());
  w.addEventListener('keydown', e=>{ const c=e.code, mod=e.ctrlKey||e.metaKey||e.altKey;
    if (!mod && ({Digit1:'pic',Digit2:'refs',KeyG:'gray',KeyF:'flip',KeyV:'frame',Digit0:'fit'})[c]){ e.preventDefault(); s2Act(({Digit1:'pic',Digit2:'refs',KeyG:'gray',KeyF:'flip',KeyV:'frame',Digit0:'fit'})[c]); return; }
    if (s2Pref.mode==='refs' && (c==='ArrowLeft'||c==='ArrowRight'||c==='Escape')){ e.preventDefault(); s2RefKey(c); return; }
    if (c==='F11'){ e.preventDefault(); try{ if (d.fullscreenElement) d.exitFullscreen(); else d.documentElement.requestFullscreen(); }catch(_){} return; }
    // everything else belongs to the editor: pass the key on, as if it was pressed in the main window
    try{ window.focus(); document.dispatchEvent(new KeyboardEvent('keydown', {key:e.key, code:e.code, ctrlKey:e.ctrlKey, shiftKey:e.shiftKey, altKey:e.altKey, metaKey:e.metaKey, bubbles:true, cancelable:true})); e.preventDefault(); }catch(_){}
  });
  // №126: the release too — otherwise Alt / Space / Shift held over the second screen stay «pressed» in the editor
  w.addEventListener('keyup', e=>{ try{ document.dispatchEvent(new KeyboardEvent('keyup', {key:e.key, code:e.code, ctrlKey:e.ctrlKey, shiftKey:e.shiftKey, altKey:e.altKey, metaKey:e.metaKey, bubbles:true, cancelable:true})); }catch(_){} });
  w.addEventListener('pagehide', ()=>{ if (s2 && s2.w===w) setTimeout(()=>{ if (s2 && s2.w===w && w.closed) s2Closed(); }, 0); });
  s2Hud(); wake(); s2Draw();
  if (!s2Tick.t) s2Tick.t=setInterval(s2Tick, 300);
}
function s2Closed(){ s2=null; if (s2Tick.t){ clearInterval(s2Tick.t); s2Tick.t=0; } }
function s2Act(k){ if (!s2Alive()) return;
  if (k==='pic'||k==='refs'){ s2Pref.mode=k; s2.refSel=-1; s2.key=''; s2.rk=''; }
  else if (k==='gray'||k==='flip'||k==='frame') s2Pref[k]=!s2Pref[k];
  else if (k==='fit'){ s2.z=1; s2.px=0; s2.py=0; }
  else if (k==='close'){ s2.w.close(); s2Closed(); return; }
  s2Save(); s2Hud(); s2Draw(); s2Tick(); }
function s2Hud(){ if (!s2Alive()) return; s2.hud.querySelectorAll('button').forEach(b=>{ const k=b.dataset.k; b.classList.toggle('on', k===s2Pref.mode || (['gray','flip','frame'].includes(k) && !!s2Pref[k])); });
  s2.cv.style.filter = s2Pref.gray ? 'grayscale(1)' : ''; s2.cv.style.transform = s2Pref.flip ? 'scaleX(-1)' : ''; }
// called often: redraws only when the picture, the main view or the refs changed, and never in the middle of a stroke
function s2Tick(){
  if (!s2Alive()){ if (s2) s2Closed(); return; }
  if (s2Pref.mode==='refs'){ const L=doc?refsOf():[], rk=(doc?doc.id:'')+'|'+L.map(r=>r.k).join(','); if (rk!==s2.rk){ s2.rk=rk; s2DrawRefs(); } return; }
  const key = doc ? doc.id+'|'+contentVer+'|'+doc.w+'x'+doc.h : '-';
  if (key!==s2.key){ if (doc && (navigating || stroke || xf || liqStroke || toolPtr!==null)) return; s2.key=key; s2.pic = doc ? getPreview() : null; s2Draw(); return; }
  if (s2Pref.frame && doc){ const vk=view.x+'|'+view.y+'|'+view.s+'|'+view.r+'|'+vc.width+'|'+vc.height; if (vk!==s2.vk){ s2.vk=vk; s2Draw(); } }
}
function s2Size(){ const w=s2.w, d=w.devicePixelRatio||1, W=Math.max(1,Math.round(w.innerWidth*d)), H=Math.max(1,Math.round(w.innerHeight*d));
  if (s2.cv.width!==W || s2.cv.height!==H){ s2.cv.width=W; s2.cv.height=H; } return [W,H,d]; }
function s2Draw(){
  if (!s2Alive()) return; if (s2Pref.mode==='refs'){ s2DrawRefs(); return; }
  const [W,H,d]=s2Size(), x=s2.x; x.setTransform(1,0,0,1,0,0); x.fillStyle=BG; x.fillRect(0,0,W,H);
  s2.msg.textContent = doc ? '' : 'Нет открытого документа';
  const pc = doc && (s2.pic || getPreview()); if (!pc) return;
  const pad=28*d, k=Math.min((W-2*pad)/doc.w, (H-2*pad)/doc.h)*s2.z, dw=doc.w*k, dh=doc.h*k, ox=(W-dw)/2+s2.px*d, oy=(H-dh)/2+s2.py*d;
  x.fillStyle='#d9d9d9'; x.fillRect(ox,oy,dw,dh); // under transparent pixels — plain light grey, enough for a look
  x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high'; x.drawImage(pc, ox, oy, dw, dh);
  if (!s2Pref.frame) return;
  const sw=vc.width/dpr, sh=vc.height/dpr, q=[[0,0],[sw,0],[sw,sh],[0,sh]].map(([a,b])=>toDoc(a,b));
  const xs=q.map(p=>p[0]), ys=q.map(p=>p[1]); if (Math.min(...xs)<=0 && Math.min(...ys)<=0 && Math.max(...xs)>=doc.w && Math.max(...ys)>=doc.h) return; // the whole picture is in view
  x.save(); x.beginPath(); x.rect(ox,oy,dw,dh); x.clip(); x.beginPath(); q.forEach(([a,b],i)=>{ const X=ox+a*k, Y=oy+b*k; i?x.lineTo(X,Y):x.moveTo(X,Y); }); x.closePath();
  x.lineWidth=4*d; x.strokeStyle='rgba(0,0,0,.55)'; x.stroke(); x.lineWidth=2*d; x.strokeStyle=cssVar('--accent')||'#f0b46a'; x.stroke(); x.restore();
}
function s2RefsEmpty(){ // №118: what to press and where, with the same icon as the button in the main window
  const ico=($('#bRefs svg')||{}).outerHTML||'';
  s2.msg.innerHTML='<div class="card"><b>Рефов у этого документа пока нет</b>'+
    '<p>Перетащи картинки прямо сюда — из папки или из браузера.</p>'+
    '<p>Или в главном окне: верхняя панель справа, кнопка <span class="ico">'+ico+'</span> «Окно рефов» → «＋».</p>'+
    '<button class="go">Открыть окно рефов в главном окне</button></div>';
  s2.msg.querySelector('.go').onclick=()=>{ refToggle(true); try{ window.focus(); }catch(_){} toast('Окно рефов открыто: «＋» — добавить файлы, или перетащи картинки в него',2600); }; }
async function s2DrawRefs(){
  if (!s2Alive()) return; const [W,H,d]=s2Size(), x=s2.x, list=doc?refsOf():[], D=doc;
  x.setTransform(1,0,0,1,0,0); x.fillStyle=BG; x.fillRect(0,0,W,H);
  if (!doc){ s2.msg.textContent='Нет открытого документа'; return; }
  if (!list.length){ s2RefsEmpty(); return; }
  s2.msg.textContent='';
  const cs=await Promise.all(list.map(r=>refLoad(r, D))); if (!s2Alive() || doc!==D || s2Pref.mode!=='refs') return;
  const [W2,H2]=s2Size(); x.setTransform(1,0,0,1,0,0); x.fillStyle=BG; x.fillRect(0,0,W2,H2);
  const one=s2.refSel>=0 && s2.refSel<list.length, idx=one?[s2.refSel]:list.map((_,i)=>i), n=idx.length, gap=14*d, pad=28*d;
  const cols = one ? 1 : Math.max(1, Math.round(Math.sqrt(n*(W2/H2)))), rows=Math.ceil(n/cols), cw=(W2-2*pad-gap*(cols-1))/cols, ch=(H2-2*pad-gap*(rows-1))/rows;
  s2.cells=[]; x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high';
  idx.forEach((i,j)=>{ const c=cs[i]; const cx=pad+(j%cols)*(cw+gap), cy=pad+Math.floor(j/cols)*(ch+gap); s2.cells.push({i, x:cx/d, y:cy/d, w:cw/d, h:ch/d}); if (!c) return;
    const k=Math.min(cw/c.width, ch/c.height), dw=c.width*k, dh=c.height*k; x.drawImage(c, cx+(cw-dw)/2, cy+(ch-dh)/2, dw, dh); });
}
function s2RefClick(e){ const n=refsOf().length; if (!n) return; if (s2.refSel>=0){ s2.refSel=-1; s2DrawRefs(); return; }
  const fx = s2Pref.flip ? s2.w.innerWidth-e.clientX : e.clientX, c=(s2.cells||[]).find(c=>fx>=c.x && fx<=c.x+c.w && e.clientY>=c.y && e.clientY<=c.y+c.h);
  if (c){ s2.refSel=c.i; s2DrawRefs(); } }
function s2RefKey(c){ const n=refsOf().length; if (!n) return; if (c==='Escape'){ s2.refSel=-1; }
  else { const st=c==='ArrowRight'?1:-1; s2.refSel = s2.refSel<0 ? (st>0?0:n-1) : (s2.refSel+st+n)%n; } s2DrawRefs(); }
window.addEventListener('pagehide', ()=>{ try{ if (s2Alive()) s2.w.close(); }catch(_){} }); // reload / new version: the window does not hang on its own

/* «Курсор пера в воздухе» (iPad): к очкам айпад подключается зеркалом, взгляд — в очках, а не на кончике пера.
   Пока карандаш над экраном (M2 и новее), у любого инструмента виден крестик там, где он коснётся. У кистей и так есть круг. */
var hoverCross=(()=>{ try{ return localStorage.getItem('proyavka.hoverCross')==='1'; }catch(_){ return false; } })();
function hoverCrossToggle(){ hoverCross=!hoverCross; try{ localStorage.setItem('proyavka.hoverCross', hoverCross?'1':'0'); }catch(_){}
  const m=$('#mHoverX'); if (m) m.textContent=hoverCross?'вкл':'выкл'; renderOverlay();
  toast(hoverCross ? 'Над экраном карандаш показывает крестик — удобно, когда смотришь в очки' : 'Крестик над экраном выключен', 2000); }
function hoverCrossDraw(cur){ const [a,b]=cur; ox.save(); ox.lineCap='round';
  for (const [w,c] of [[3.5,'rgba(0,0,0,.6)'],[1.5,'rgba(255,255,255,.95)']]){ ox.lineWidth=w; ox.strokeStyle=c; ox.beginPath();
    ox.moveTo(a-11,b); ox.lineTo(a-4,b); ox.moveTo(a+4,b); ox.lineTo(a+11,b); ox.moveTo(a,b-11); ox.lineTo(a,b-4); ox.moveTo(a,b+4); ox.lineTo(a,b+11); ox.stroke(); }
  ox.restore(); }

/* ============ selection bar & transform bar ============ */
document.querySelectorAll('#selbar [data-sel]').forEach(b=>b.onclick=()=>{ const a=b.dataset.sel;
  if (a==='more'){ const r=b.getBoundingClientRect(); if (!$('#lyCtx').hidden){ $('#lyCtx').hidden=true; return; } selMore(r.left+r.width/2, r.bottom+6); return; }
  ({ai:()=>inpaintFromSel(), edge:edgeOpen, deselect:()=>deselect(), invert:invertSel, fill:selFill, delete:selDelete, copy:selCopyToLayer, mask:selToMask, transform:()=>setTool('transform'), fill2:contentAwareFill, gen:()=>genOpen(), lift:objLift, sketch:sketchRender, sd:()=>genOpen('sd')})[a](); });
$('#bDesel').onclick=()=>quickDeselect();
$('#docName').onclick=()=>openLibrary();
$('#xfApply').onclick=xfApply; $('#xfCancel').onclick=xfCancel;
$('#xfFlipH').onclick=()=>{ if(xf){ xf.sx*=-1; flipFix(); } }; $('#xfFlipV').onclick=()=>{ if(xf){ xf.sy*=-1; flipFix(); } };
function flipFix(){ // keep scales positive by flipping pixels instead
  const f=xf.float, c=mk(f.width,f.height), x=ctx2(c);
  if (xf.sx<0){ x.translate(f.width,0); x.scale(-1,1); xf.sx*=-1; if (xf.flipAcc) xf.flipAcc=smartMat([-1,0,0,1,f.width,0], xf.flipAcc); } else { x.translate(0,f.height); x.scale(1,-1); xf.sy*=-1; if (xf.flipAcc) xf.flipAcc=smartMat([1,0,0,-1,0,f.height], xf.flipAcc); }
  x.drawImage(f,0,0);
  if (xf.maskCut){ const c3=mk(xf.maskCut.width,xf.maskCut.height), x3=ctx2(c3); x3.setTransform(x.getTransform()); x3.drawImage(xf.maskCut,0,0); xf.maskCut=c3; } // №262
  for (const mp of [xf.parts, xf.maskParts]) if (mp) for (const [PL,pf] of mp){ const c2=mk(pf.width,pf.height), x2=ctx2(c2); x2.setTransform(x.getTransform()); x2.drawImage(pf,0,0); mp.set(PL,c2); }
  xf.float=c; requestRender();
}
$('#xfCover').onclick=()=>xfFit(true); $('#xfContain').onclick=()=>xfFit(false);
$('#xfFree').onclick=()=>{ S.xfFree=!S.xfFree; $('#xfFree').classList.toggle('pri',S.xfFree); };
/* №167: nudge the transform by 1 document px (Shift — 10), like the arrows with Ctrl+T in Photoshop; on the iPad — buttons on the bar, hold to repeat */
function xfNudge(dx,dy){ if (!xf || xf.drag) return; xf.cx+=dx; xf.cy+=dy; requestRender(); }
if (IS_IPAD){ const nb=$('#xfNudge'); nb.hidden=false; let t1=0, t2=0;
  const stop=()=>{ clearTimeout(t1); clearInterval(t2); };
  nb.querySelectorAll('button').forEach(b=>{ const v={l:[-1,0],r:[1,0],u:[0,-1],d:[0,1]}[b.dataset.d];
    b.addEventListener('pointerdown',e=>{ e.preventDefault(); stop(); xfNudge(v[0],v[1]); t1=setTimeout(()=>{ t2=setInterval(()=>xfNudge(v[0],v[1]),45); },380); });
    for (const ev of ['pointerup','pointercancel','pointerleave']) b.addEventListener(ev,stop); }); }
$('#xfReset').onclick=()=>{ if(!xf) return; xf.sx=xf.sy=1; xf.rot=0; xf.cx=xf.orig.x+xf.orig.w/2; xf.cy=xf.orig.y+xf.orig.h/2; requestRender(); };

/* №145 «Резкость» из экшенов Макушина (Макушин_actions.atn), шаг в шаг как в Фотошопе: копия активного слоя «Резкость» →
   Цветовой контраст (High Pass) 1 px → режим «Перекрытие» → в группу «Резкость» над исходным слоем. Одна отмена.
   В Фотошопе копия ещё и смарт-объект (радиус можно поменять потом) — смарт-фильтров у нас нет (DECISIONS), слой обычный. */
const SHARP_ACT_R=1; // px, как в экшене
const SHARP_ACT_GAIN=1.8, SHARP_ACT_OP=0.7; // №147: контраст ×1.8 и группа на 70 % — чуть сильнее экшена (≈×1.26), до 100 % — запас
function highPassInto(dst, src, sigma, gain=1){ // dst := 128 + (src − Гаусс(src)) по RGB, альфа как у src; полосами, чтобы не съесть память айпада
  const W=doc.w, H=doc.h, mg=Math.ceil(sigma*3)+2, BAND=256, sx=ctx2(src,{willReadFrequently:true}), dx=ctx2(dst);
  for (let y0=0; y0<H; y0+=BAND){ const y1=Math.min(H,y0+BAND), a=Math.max(0,y0-mg), b=Math.min(H,y1+mg), h=b-a, N=W*h;
    const id=sx.getImageData(0,a,W,h), d=id.data, ch=[0,1,2,3].map(()=>new Float32Array(N));
    for (let i=0;i<N;i++){ const al=d[i*4+3]/255; ch[0][i]=d[i*4]*al; ch[1][i]=d[i*4+1]*al; ch[2][i]=d[i*4+2]*al; ch[3][i]=al; }
    const bl=ch.map(f=>gauss(f,W,h,sigma)); // премультиплицированно: прозрачное не тянет в чёрное по краю
    for (let i=0;i<N;i++){ const j=i*4; if (!d[j+3]) continue; const ba=bl[3][i]>1e-4?1/bl[3][i]:0;
      for (let c=0;c<3;c++) d[j+c]=clamp(Math.round(128+gain*(d[j+c]-bl[c][i]*ba)),0,255); }
    dx.putImageData(id, 0, a, 0, y0-a, W, y1-y0); }
}
async function sharpAction(){
  if (!doc || panelBusy()) return; const X=AL();
  if (!X || isGroup(X) || X.kind==='adj'){ toast('Выбери обычный слой — экшен копирует его'); return; }
  busyChip(true,'Резкость · Цветовой контраст '+SHARP_ACT_R+' px…'); await nextFrame();
  try{
    const L=newLayer('Резкость'); highPassInto(L.canvas, X.canvas, SHARP_ACT_R, SHARP_ACT_GAIN);
    L.opacity=X.opacity; L.visible=X.visible; L.blend='overlay'; L.clip=false;
    if (X.mask){ L.mask=newMask(L); L.mask.ctx.clearRect(0,0,doc.w,doc.h); L.mask.ctx.drawImage(X.mask.canvas,0,0); L.mask.enabled=X.mask.enabled; }
    const G=newGroup('Резкость'), e=doc.layers.indexOf(X); G.opacity=SHARP_ACT_OP;
    structEdit(()=>{ G.parent=X.parent; L.parent=G; doc.layers.splice(e+1,0,L,G); doc.active=e+2; doc.editMask=false; },
      'Резкость: копия → Цветовой контраст '+SHARP_ACT_R+' px → Перекрытие, группа на '+Math.round(SHARP_ACT_OP*100)+' %. Сила — непрозрачностью группы');
  }catch(err){ console.error(err); toast('Не хватило памяти на копию слоя'); }
  busyChip(false);
}
/* ============ №109 Смарт-объекты (урезанные). Слой помнит оригинал L.smart.src (в родном размере, никогда не меняется на месте)
   и матрицу L.smart.M (оригинал → документ, [a,b,c,d,e,f] как у canvas). L.canvas — всегда отрисовка оригинала по матрице,
   поэтому сведение, маски, обтравка, режимы, миниатюры, PSD-растр работают как с обычным слоем. Ctrl+T строит рамку на оригинале —
   сколько ни масштабируй, качество не падает. Рисовать по смарт-объекту нельзя (тост с «Растрировать»); любая другая правка
   пикселей слоя растрирует его сама (smartAutoRaster). Внутрь слоями не зайти — «Открыть содержимое» отложено. ============ */
const SMART_MAX_PAD=4096; // iPad: a longer original is shrunk (memory)
const smartMat=(a,b)=>[a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
function smartInv(m){ const d=m[0]*m[3]-m[1]*m[2]||1e-9; return [m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d]; }
function rectUnion(a,b){ const x=Math.min(a.x,b.x), y=Math.min(a.y,b.y); return {x, y, w:Math.max(a.x+a.w,b.x+b.w)-x, h:Math.max(a.y+a.h,b.y+b.h)-y}; }
function smartCorners(S){ const M=S.M, w=S.src.width, h=S.src.height; return [[0,0],[w,0],[w,h],[0,h]].map(([x,y])=>[M[0]*x+M[2]*y+M[4], M[1]*x+M[3]*y+M[5]]); }
function smartBox(S){ const p=smartCorners(S); let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity; for (const [x,y] of p){ x0=Math.min(x0,x); y0=Math.min(y0,y); x1=Math.max(x1,x); y1=Math.max(y1,y); } return clipRect(x0-1,y0-1,x1-x0+2,y1-y0+2); }
function smartDecomp(M){ const sx=Math.hypot(M[0],M[1])||1e-9; return {sx, sy:(M[0]*M[3]-M[1]*M[2])/sx, rot:Math.atan2(M[1],M[0])}; }
function smartLevel(S){ // strong downscaling: a halved copy of the original (cached on it), so the edge does not shimmer
  const M=S.M, k=Math.sqrt(Math.abs(M[0]*M[3]-M[1]*M[2])); let c=S.src;
  if (k<0.5){ const mips=c._mips||(c._mips=[]); let i=0, f=1;
    while (k/f<0.5 && c.width>16 && c.height>16){ let n=mips[i]; if (!n){ n=mk(Math.max(1,Math.round(c.width/2)),Math.max(1,Math.round(c.height/2))); const x=ctx2(n); x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high'; x.drawImage(c,0,0,n.width,n.height); mips[i]=n; } c=n; f/=2; i++; } }
  return {c, fx:c.width/S.src.width, fy:c.height/S.src.height};
}
function smartRender(L){ const S=L.smart; if (!S) return; const x=L.ctx, lv=smartLevel(S), M=S.M;
  x.save(); x.setTransform(1,0,0,1,0,0); x.globalAlpha=1; x.globalCompositeOperation='source-over'; x.clearRect(0,0,L.canvas.width,L.canvas.height);
  x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high'; x.setTransform(M[0]/lv.fx, M[1]/lv.fx, M[2]/lv.fy, M[3]/lv.fy, M[4], M[5]); x.drawImage(lv.c,0,0); x.restore();
  L.dirty=true; L.saved=false; }
function smartCap(c, quiet){ const m=Math.max(c.width,c.height); if (IS_DESK || m<=SMART_MAX_PAD) return {src:c, k:1};
  const n=mk(Math.max(1,Math.round(c.width*SMART_MAX_PAD/m)),Math.max(1,Math.round(c.height*SMART_MAX_PAD/m))), x=ctx2(n); x.imageSmoothingQuality='high'; x.drawImage(c,0,0,n.width,n.height);
  if (!quiet) toast('На iPad оригинал смарт-объекта ужат до '+SMART_MAX_PAD+' px (память)',2200); return {src:n, k:c.width/n.width}; }
function smartBadge(x,w,h){ // the little "file" corner on the thumbnail, like Photoshop
  const s=Math.round(Math.min(w,h)*0.42), X=w-s-2, Y=h-s-2; x.save(); x.setTransform(1,0,0,1,0,0);
  x.fillStyle='rgba(18,18,22,.82)'; x.beginPath(); if (x.roundRect) x.roundRect(X,Y,s,s,s*0.22); else x.rect(X,Y,s,s); x.fill();
  x.strokeStyle='#fff'; x.lineWidth=Math.max(1.5,s*0.08); x.lineJoin='round'; x.beginPath();
  x.moveTo(X+s*.3,Y+s*.2); x.lineTo(X+s*.56,Y+s*.2); x.lineTo(X+s*.72,Y+s*.36); x.lineTo(X+s*.72,Y+s*.8); x.lineTo(X+s*.3,Y+s*.8); x.closePath(); x.stroke();
  x.beginPath(); x.moveTo(X+s*.56,Y+s*.2); x.lineTo(X+s*.56,Y+s*.36); x.lineTo(X+s*.72,Y+s*.36); x.stroke(); x.restore(); }
function smartMaskPatch(L, M, w, h){ // the layer mask as it lies over the original (outside the canvas — shown)
  const c=mk(w,h), x=ctx2(c); x.fillStyle='#fff'; x.fillRect(0,0,w,h);
  x.save(); x.setTransform(...smartInv(M)); x.beginPath(); x.rect(0,0,doc.w,doc.h); x.clip(); x.clearRect(0,0,doc.w,doc.h); x.drawImage(L.mask.canvas,0,0); x.restore(); return c; }
function smartBeginTransform(L, target, opts){
  let src=L.smart.src, M=L.smart.M.slice(); const w=src.width, h=src.height; let {sx,sy,rot}=smartDecomp(M);
  if (sy<0){ const f=mk(w,h), fx=ctx2(f); fx.translate(0,h); fx.scale(1,-1); fx.drawImage(src,0,0); src=f; M=smartMat(M,[1,0,0,-1,0,h]); sy=-sy; } // a mirrored original: keep the frame's scales positive
  let r=smartBox({src,M}); if (!r.w || !r.h) r={x:clamp(Math.round(M[4]),0,doc.w-1), y:clamp(Math.round(M[5]),0,doc.h-1), w:1, h:1};
  const maskParts = maskLinked(L) ? new Map([[L, smartMaskPatch(L,M,w,h)]]) : null;
  xf = { layer:L, target, float:src, fromSel:false, selMask:null, orig:r, placed:false, smart:true, maskParts,
         cx:M[0]*w/2+M[2]*h/2+M[4], cy:M[1]*w/2+M[3]*h/2+M[5], sx, sy, rot, drag:null, prevTool:opts.prevTool };
  if (sel) toast('Смарт-объект трансформируется целиком',1400);
  xfShow(opts); requestRender();
}
function smartChange(L, nw){ // new state + redraw; one undo entry the auto-rasteriser leaves alone
  const old=L.smart, ob=old?smartBox(old):null, nb=nw?smartBox(nw):null;
  let R = ob && ob.w && ob.h ? (nb && nb.w && nb.h ? rectUnion(ob,nb) : ob) : (nb||{x:0,y:0,w:0,h:0}); if (!R.w || !R.h) R={x:0,y:0,w:1,h:1};
  const before=grabH(L.canvas,R); L.smart=nw; if (nw) smartRender(L); thumbSoon(L);
  const e=compound(pxEntry(L.canvas,R.x,R.y,R.w,R.h,before), {undo(){ L.smart=old; L.dirty=true; L.saved=false; }, redo(){ L.smart=nw; L.dirty=true; L.saved=false; }}); e.smartOk=true; return e; }
function smartFlag(L, nw){ // only the flag changes (the pixels stay): convert / rasterise
  const old=L.smart; L.smart=nw; L.dirty=true; L.saved=false; thumbSoon(L);
  return {undo(){ L.smart=old; L.dirty=true; L.saved=false; }, redo(){ L.smart=nw; L.dirty=true; L.saved=false; }, smartOk:true}; }
function toastAct(msg, label, fn, ms=5200){ toast(msg, ms); const t=$('#toast'); const b=document.createElement('button'); b.className='tact'; b.textContent=label;
  b.onclick=e=>{ e.stopPropagation(); t.hidden=true; fn(); }; t.append(b); }
function smartBlocked(L){ toastAct('«'+L.name+'» — смарт-объект: по нему не рисуют. Можно маску, Ctrl+T и «Заменить содержимое»', 'Растрировать', ()=>smartRasterize(L)); }
function smartConvert(){
  if (!doc || panelBusy()) return; const L0=AL(), many=pickedMany();
  if (!many && L0.smart){ toast('Это уже смарт-объект'); return; }
  if (!many && L0.kind==='adj'){ toast('Корректирующий слой в смарт-объект не превращается'); return; }
  const n=undoStack.length; if (many) mergePicked(); else if (isGroup(L0)) mergeGroup();
  const merged=undoStack.length>n; if (many && !merged) return;
  const L=AL(); if (isGroup(L) || L.kind==='adj' || L.smart) return;
  const b=contentBBox(L.canvas); if (!b){ toast('На слое пусто — нечего превращать'); return; }
  const src=mk(b.w,b.h); ctx2(src).drawImage(L.canvas,b.x,b.y,b.w,b.h,0,0,b.w,b.h);
  const cap=smartCap(src); let e=smartFlag(L, {src:cap.src, M:[cap.k,0,0,cap.k,b.x,b.y]}); if (cap.k!==1) smartRender(L);
  if (merged){ const a=undoStack.pop(); histBytes-=a.bytes||0; e=compound(a,e); e.smartOk=true; }
  e.label='Смарт-объект'; pushHist(e); layersChanged(); requestRender(); markDirty();
  toast('«'+L.name+'» — смарт-объект: Ctrl+T теперь без потери качества'+(merged?' (слои сведены в один)':''),2400);
}
function smartRasterize(L){ L=L||AL(); if (!doc || !L || !L.smart) return; const e=smartFlag(L,null); e.label='Растрировать'; pushHist(e); layersChanged(); markDirty(); toast('«'+L.name+'» растрирован — теперь обычный слой',1600); }
async function smartPicture(f){ // a file → canvas (PSD — its composite)
  if (/\.ps[db]$/i.test(f.name)){ if (!window.agPsd) throw new Error('psd'); const p=agPsd.readPsd(await f.arrayBuffer(),{skipLayerImageData:true,skipThumbnail:true}); if (!p.canvas) throw new Error('psd'); return p.canvas; }
  const im=await loadImage(f), c=mk(im.naturalWidth,im.naturalHeight); ctx2(c).drawImage(im,0,0); return c; }
function smartReplace(){
  const L=AL(); if (!doc || !L || !L.smart){ toast('Выбери смарт-объект'); return; } if (panelBusy()) return;
  let inp=$('#fSmartRep'); if (!inp){ inp=document.createElement('input'); inp.type='file'; inp.id='fSmartRep'; inp.accept='image/*,.psd,.psb'; inp.hidden=true; document.body.append(inp); }
  inp.onchange=async()=>{ const f=inp.files[0]; inp.value=''; if (!f) return; const T=AL(); if (!T || !T.smart) return;
    let c; try{ busy(true,'Открываю «'+f.name+'»…'); c=await smartPicture(f); }catch(e){ busy(false); toast('Картинка не открылась'); return; } busy(false);
    smartReplaceWith(T, c, f.name.replace(/\.[^.]+$/,'')); };
  inp.click();
}
function smartReplaceWith(L, c, name){ // the new picture takes the old frame: same centre, angle; scaled to fit the old box
  const S=L.smart, w=S.src.width, h=S.src.height, M=S.M, {sx,sy,rot}=smartDecomp(M), cap=smartCap(c), src=cap.src, nw=src.width*cap.k, nh=src.height*cap.k;
  const cx=M[0]*w/2+M[2]*h/2+M[4], cy=M[1]*w/2+M[3]*h/2+M[5], k=Math.min(Math.abs(sx)*w/nw, Math.abs(sy)*h/nh), sg=sy<0?-1:1, co=Math.cos(rot), si=Math.sin(rot);
  const a=co*k*cap.k, b=si*k*cap.k, cc=-si*k*cap.k*sg, d=co*k*cap.k*sg, W=src.width, H=src.height;
  const e=smartChange(L, {src, M:[a,b,cc,d, cx-(a*W/2+cc*H/2), cy-(b*W/2+d*H/2)]}); e.label='Заменить содержимое'; pushHist(e);
  layersChanged(); requestRender(); markDirty(); toast('Содержимое заменено'+(name?': «'+name+'»':'')+' — рамка та же',1800);
}
/* any other edit of a smart object's pixels (filter, AI in place, Delete, merge into it…) turns it into an ordinary layer — undo brings it back */
function smartAutoRaster(e){
  if (!doc || !e || e.smartOk) return; const cs=new Set(); (function walk(x){ if (!x || x.smartOk) return; if (x.canvas) cs.add(x.canvas); if (x.es) x.es.forEach(walk); })(e);
  if (!cs.size) return; const hit=doc.layers.filter(L=>L.smart && cs.has(L.canvas)); if (!hit.length) return;
  const olds=hit.map(L=>[L,L.smart]); for (const L of hit){ L.smart=null; L.dirty=true; L.saved=false; thumbSoon(L); }
  const u=e.undo, r=e.redo; e.undo=function(){ u.apply(this,arguments); for (const [L,s] of olds){ L.smart=s; L.dirty=true; L.saved=false; } }; e.redo=function(){ r.apply(this,arguments); for (const [L] of olds){ L.smart=null; L.dirty=true; L.saved=false; } };
  setTimeout(()=>{ layersChanged(); toast(hit.length>1 ? 'Смарт-объекты растрированы — правка пикселей' : '«'+hit[0].name+'» растрирован — правка пикселей (Ctrl+Z вернёт смарт-объект)',2200); },0);
}
{ const p=pushHist; pushHist=function(e){ try{ smartAutoRaster(e); }catch(err){ console.warn('smart', err); } return p.apply(this, arguments); }; }
/* PSD: a smart object is written as a real one — the original embedded as PNG (linked file) + the frame's four corners */
let crcT=null;
function crc32(u, c=~0){ if (!crcT){ crcT=new Int32Array(256); for (let n=0;n<256;n++){ let k=n; for (let j=0;j<8;j++) k = k&1 ? 0xEDB88320^(k>>>1) : k>>>1; crcT[n]=k; } } for (let i=0;i<u.length;i++) c=crcT[(c^u[i])&255]^(c>>>8); return c; }
const pngSync=cv=>pngEnc(ctx2(cv,{willReadFrequently:true}).getImageData(0,0,cv.width,cv.height).data, cv.width, cv.height);
function pngEnc(d, w, h){ // synchronous PNG (psdBuffer is synchronous; №268 — also inside the save worker): RGBA, "Sub" filter, zlib from fflate
  const st=w*4, raw=new Uint8Array((st+1)*h);
  for (let y=0;y<h;y++){ const o=y*(st+1), r=y*st; raw[o]=1; for (let i=0;i<4;i++) raw[o+1+i]=d[r+i]; for (let i=4;i<st;i++) raw[o+1+i]=(d[r+i]-d[r+i-4])&255; }
  const z=fflate.zlibSync(raw,{level:6}), parts=[new Uint8Array([137,80,78,71,13,10,26,10])];
  const chunk=(type,data)=>{ const b=new Uint8Array(12+data.length), v=new DataView(b.buffer); v.setUint32(0,data.length); for (let i=0;i<4;i++) b[4+i]=type.charCodeAt(i); b.set(data,8); v.setUint32(8+data.length, ~crc32(b.subarray(4,8+data.length))>>>0); parts.push(b); };
  const hd=new Uint8Array(13), hv=new DataView(hd.buffer); hv.setUint32(0,w); hv.setUint32(4,h); hd[8]=8; hd[9]=6; chunk('IHDR',hd); chunk('IDAT',z); chunk('IEND',new Uint8Array(0));
  const out=new Uint8Array(parts.reduce((a,p)=>a+p.length,0)); let o=0; for (const p of parts){ out.set(p,o); o+=p.length; } return out;
}
/* 16 бит/канал: слой в хранилище — PNG 16 бит (RGBA, без предумножения, фильтр Sub), кодируется и читается в фоновом потоке */
function png16Enc(f, w, h){ const st=w*8, raw=new Uint8Array((st+1)*h);
  for (let y=0;y<h;y++){ const o=y*(st+1), row=raw.subarray(o+1,o+1+st), b=y*w*4; raw[o]=1;
    for (let i=0;i<w*4;i++){ const v=f[b+i], q=v>0 ? (v<1 ? Math.round(v*65535) : 65535) : 0; row[i*2]=q>>8; row[i*2+1]=q&255; }
    for (let k=st-1;k>=8;k--) row[k]=(row[k]-row[k-8])&255; }
  const z=fflate.zlibSync(raw,{level:3}), parts=[new Uint8Array([137,80,78,71,13,10,26,10])];
  const chunk=(type,data)=>{ const b=new Uint8Array(12+data.length), v=new DataView(b.buffer); v.setUint32(0,data.length); for (let i=0;i<4;i++) b[4+i]=type.charCodeAt(i); b.set(data,8); v.setUint32(8+data.length, ~crc32(b.subarray(4,8+data.length))>>>0); parts.push(b); };
  const hd=new Uint8Array(13), hv=new DataView(hd.buffer); hv.setUint32(0,w); hv.setUint32(4,h); hd[8]=16; hd[9]=6; chunk('IHDR',hd); chunk('IDAT',z); chunk('IEND',new Uint8Array(0));
  const out=new Uint8Array(parts.reduce((a,p)=>a+p.length,0)); let o=0; for (const p of parts){ out.set(p,o); o+=p.length; } return out; }
function png16Dec(u){ const v=new DataView(u.buffer,u.byteOffset,u.byteLength); let p=8, w=0, h=0; const idat=[];
  while (p+8<=u.length){ const n=v.getUint32(p), t=String.fromCharCode(u[p+4],u[p+5],u[p+6],u[p+7]);
    if (t==='IHDR'){ w=v.getUint32(p+8); h=v.getUint32(p+12); if (u[p+16]!==16 || u[p+17]!==6) throw new Error('not RGBA16'); }
    else if (t==='IDAT') idat.push(u.subarray(p+8,p+8+n)); else if (t==='IEND') break; p+=12+n; }
  const zl=new Uint8Array(idat.reduce((a,x)=>a+x.length,0)); let o=0; for (const x of idat){ zl.set(x,o); o+=x.length; }
  const raw=fflate.unzlibSync(zl), st=w*8, f=new Float16Array(w*h*4); let prev=new Uint8Array(st), cur;
  for (let y=0;y<h;y++){ const ft=raw[y*(st+1)]; cur=raw.subarray(y*(st+1)+1, (y+1)*(st+1));
    for (let k=0;k<st;k++){ const a=k>=8?cur[k-8]:0, b=prev[k], c=k>=8?prev[k-8]:0; let x=cur[k];
      if (ft===1) x+=a; else if (ft===2) x+=b; else if (ft===3) x+=(a+b)>>1; else if (ft===4){ const pp=a+b-c, pa=Math.abs(pp-a), pb=Math.abs(pp-b), pc=Math.abs(pp-c); x+= pa<=pb&&pa<=pc ? a : pb<=pc ? b : c; }
      cur[k]=x&255; }
    const b=y*w*4; for (let i=0;i<w*4;i++) f[b+i]=((cur[i*2]<<8)|cur[i*2+1])/65535; prev=cur; }
  return {f, w, h}; }
let p16W=null, p16Seq=0; const p16Wait=new Map();
function p16Worker(){ if (p16W!==null) return p16W;
  try{ const src='importScripts('+JSON.stringify(new URL('vendor/fflate.js', location.href).href)+');let crcT=null;'+crc32.toString()+png16Enc.toString()+png16Dec.toString()+
      'self.onmessage=e=>{const m=e.data;try{if(m.op==="enc"){const u=png16Enc(m.f,m.w,m.h);self.postMessage({id:m.id,u},[u.buffer]);}else{const r=png16Dec(new Uint8Array(m.buf));self.postMessage({id:m.id,f:r.f,w:r.w,h:r.h},[r.f.buffer]);}}catch(err){self.postMessage({id:m.id,err:String(err)});}};';
    p16W=new Worker(URL.createObjectURL(new Blob([src],{type:'text/javascript'})));
    p16W.onmessage=e=>{ const w=p16Wait.get(e.data.id); if (!w) return; p16Wait.delete(e.data.id); e.data.err ? w.rej(new Error(e.data.err)) : w.res(e.data); };
    p16W.onerror=()=>{ for (const w of p16Wait.values()) w.rej(new Error('worker')); p16Wait.clear(); p16W=false; };
  }catch(e){ p16W=false; }
  return p16W; }
async function p16Call(m, tr){ const W=p16Worker();
  if (W) try{ return await new Promise((res,rej)=>{ const id=++p16Seq; m.id=id; p16Wait.set(id,{res,rej}); W.postMessage(m,tr||[]); }); }catch(e){ console.warn('png16 worker → main', e); if (m.op==='enc' && m.f.buffer.byteLength===0) throw e; }
  if (m.op==='enc') return {u:png16Enc(m.f,m.w,m.h)}; return png16Dec(new Uint8Array(m.buf)); }
async function layerBlob(c){ // a layer / mask picture for storage: PNG 16 for a 16-bit canvas, a plain PNG otherwise
  if (!c._f16) return toBlobBg(c,'image/png');
  const f=ctx2(c).getImageData(0,0,c.width,c.height,{pixelFormat:'rgba-float16'}).data, r=await p16Call({op:'enc', f, w:c.width, h:c.height}, [f.buffer]);
  return new Blob([r.u],{type:'image/png'}); }
async function layerFill(x, blob, w, h, clear){ // a stored picture back into a layer / mask context
  if (x.canvas._f16){ const hd=new Uint8Array(await blob.slice(0,26).arrayBuffer());
    if (hd[24]===16 && hd[25]===6){ const r=await p16Call({op:'dec', buf:await blob.arrayBuffer()}); x.putImageData(new ImageData(r.f, r.w, r.h, {pixelFormat:'rgba-float16'}),0,0); return; } }
  const im=await createImageBitmap(blob); if (clear) x.clearRect(0,0,w,h); x.drawImage(im,0,0); im.close&&im.close(); }
function uuid4(){ if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); const b=crypto.getRandomValues(new Uint8Array(16)); b[6]=(b[6]&15)|64; b[8]=(b[8]&63)|128; const x=[...b].map(v=>v.toString(16).padStart(2,'0')).join(''); return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20); }
const smartPng=new WeakMap(); // №268: the original never changes — its PNG is encoded once per session
function smartPsd(o, L, linked, bySrc, raw){ const S=L.smart; let id=bySrc.get(S.src);
  if (!id){ id=uuid4(); bySrc.set(S.src,id); linked.push({id, name:(String(L.name||'Смарт-объект').replace(/[\\/:*?"<>|]+/g,' ').trim()||'Смарт-объект')+'.png', type:'png ', creator:'8BIM', ...smartData(S.src, raw)}); }
  o.placedLayer={id, placed:uuid4(), type:'raster', transform:smartCorners(S).flat(), width:S.src.width, height:S.src.height}; }
function smartData(src, raw){ let u=smartPng.get(src); if (u) return {data:u};
  if (raw) return {_px:ctx2(src).getImageData(0,0,src.width,src.height).data, _w:src.width, _h:src.height, _src:src}; // encoded in the worker
  u=pngSync(src); if (IS_DESK) smartPng.set(src,u); return {data:u}; }
function smartWarpFlat(wp){ if (!wp || !wp.style || wp.style==='none') return true; if (wp.style!=='custom' || !wp.customEnvelopeWarp || !wp.bounds) return false;
  const p=wp.customEnvelopeWarp.meshPoints||[], n=v=>v&&typeof v==='object'?+v.value:+v, b={left:n(wp.bounds.left),top:n(wp.bounds.top),right:n(wp.bounds.right),bottom:n(wp.bounds.bottom)}, W=b.right-b.left, H=b.bottom-b.top; if (p.length!==16) return false;
  return p.every((q,i)=>Math.abs(q.x-(b.left+W*(i%4)/3))<1 && Math.abs(q.y-(b.top+H*Math.floor(i/4)/3))<1); }
async function smartFromPsd(c, psd){ // Photoshop's smart object with an embedded picture → ours; anything fancier stays pixels
  const pl=c.placedLayer; if (!pl || !psd.linkedFiles) return null;
  if (pl.filter || pl.nonAffineTransform || !smartWarpFlat(pl.warp)) return null; // smart filters, perspective, warp — keep as rendered
  const f=psd.linkedFiles.find(x=>x.id===pl.id) || psd.linkedFiles.find(x=>x.id===pl.placed); if (!f || !f.data) return null;
  const u=f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data); let src=null;
  if ((u[0]===0x89 && u[1]===0x50) || (u[0]===0xFF && u[1]===0xD8)){ const bm=await createImageBitmap(new Blob([u])); src=mk(bm.width,bm.height); ctx2(src).drawImage(bm,0,0); bm.close&&bm.close(); }
  else if (u[0]===0x38 && u[1]===0x42 && u[2]===0x50 && u[3]===0x53){ const inner=agPsd.readPsd(u.buffer.slice(u.byteOffset,u.byteOffset+u.byteLength),{skipLayerImageData:true,skipThumbnail:true}); if (inner.canvas) src=inner.canvas; }
  const T=pl.transform; if (!src || !T || T.length<8) return null;
  const w=src.width, h=src.height; let M=[(T[2]-T[0])/w,(T[3]-T[1])/w,(T[6]-T[0])/h,(T[7]-T[1])/h,T[0],T[1]];
  if (Math.hypot(M[0]*w+M[2]*h+M[4]-T[4], M[1]*w+M[3]*h+M[5]-T[5])>2) return null; // not a parallelogram — perspective
  const cap=smartCap(src,true); if (cap.k!==1) M=smartMat(M,[cap.k,0,0,cap.k,0,0]); return {src:cap.src, M};
}

/* ============ input ============ */
const stage=$('#stage');
const touches=new Map(); let gesture=null, onePan=null, holdT=null, toolPtr=null, lastPenT=0, fingerTool=false;
function capture(e){ try{ stage.setPointerCapture(e.pointerId); }catch(_){} }
function stagePos(e){ const r=stageRect||(stageRect=stage.getBoundingClientRect()); return [e.clientX-r.left, e.clientY-r.top]; }
window.addEventListener('scroll', ()=>{ stageRect=null; }, true);
function penPressure(e){ if(e.pointerType==='mouse') return e.buttons?1:0; return e.pressure||0.5; }

// several picked layers: a plain click on the picture or on an empty part of the layer list drops back to one (the active) layer
function pickDropOn(e){ if (!doc || !doc.pick || doc.pick.size<2 || e.shiftKey || e.ctrlKey || e.metaKey || xf || S.tool==='transform') return; doc.pick=null; layersChanged(); }
stage.addEventListener('pointerdown', e=>{ if (e.target===stage || (e.target.tagName==='CANVAS' && !e.target.closest('#navwin'))) pickDropOn(e); }, true);
$('#lyList').addEventListener('pointerdown', e=>{ if (!e.target.closest('.ly')) pickDropOn(e); });
stage.addEventListener('pointerdown', e=>{
  if (e.target!==oc && e.target!==vc) return;
  e.preventDefault();
  closePops();
  if (bird){ if (!bird.drag && !(e.pointerType==='touch' && (IS_IPAD || touches.size))) birdDown(e, true); return; } // №126: on the iPad only the pencil steers it — a resting palm doesn't // №122 «Обзор»: the frame follows the pen / finger
  if (e.pointerType==='touch'){
    if (toolPtr!==null && !fingerTool) return; // palm while the pen works
    const p=stagePos(e); touches.set(e.pointerId,{x:p[0],y:p[1],x0:p[0],y0:p[1]}); capture(e);
    clearTimeout(holdT);
    if (touches.size===1){
      if (S.fingerDraw || (S.tool==='transform' && xf) || S.tool==='tap' || S.tool==='depth' || S.tool==='wand' || veHit(p,30)){ fingerTool=true; toolDown(e,p); }
      else { onePan={x:p[0],y:p[1],vx:view.x,vy:view.y,moved:false};
        holdT=setTimeout(()=>{ if(onePan&&!onePan.moved&&touches.size===1){ onePan.pick=true; eyeStart(p,true); } },320); }
      gesture={t0:Date.now(), max:1, moved:false, start:null};
    } else {
      if (fingerTool){ toolCancel(); fingerTool=false; }
      onePan=null; if(!gesture) gesture={t0:Date.now(),max:touches.size,moved:false,start:null}; startPinch();
      gesture.max=Math.max(gesture.max,touches.size);
    }
    return;
  }
  // pen / mouse
  if ((zHeld || spaceZoom()) && toolPtr===null){ zoomDrag={id:e.pointerId, x:e.clientX, p:stagePos(e), out:altDown||e.altKey, moved:false}; capture(e); return; }
  if (rHeld && toolPtr===null){ const st=stage.getBoundingClientRect(), p=stagePos(e); rotDrag={id:e.pointerId, cx:st.width/2, cy:st.height/2, a:Math.atan2(p[1]-st.height/2, p[0]-st.width/2)}; capture(e); updateCursor(); return; }
  if (hHeld && !spaceDown && toolPtr===null && !birdFits()){ birdOpen(true); birdDown(e, false); return; } // №122: H + press — bird's-eye, as in Photoshop
  if (penHand && toolPtr===null && e.button===0){ penHand=false; islandSync(); panDrag={id:e.pointerId,x:e.clientX,y:e.clientY,vx:view.x,vy:view.y}; capture(e); updateCursor(); return; } // №123
  if ((spaceDown || hHeld || e.button===1 || (e.pointerType==='pen' && e.button===2)) && toolPtr===null){ panDrag={id:e.pointerId,x:e.clientX,y:e.clientY,vx:view.x,vy:view.y}; capture(e); updateCursor(); return; }
  if (toolPtr===null && qmWant(e) && qmDown(e)) return; // №219: Ctrl + drag — move the layer with any tool
  lastPenT=Date.now();
  if (toolPtr!==null){ if (fingerTool) return; toolUp(e); } // there is only one pen: an old stroke still open means Safari lost its pointerup — finish it, then start the new one
  capture(e);
  toolDown(e, stagePos(e));
});
stage.addEventListener('pointermove', e=>{
  if (bird){ if (bird.drag && e.pointerId===bird.drag.id) birdMove(e); return; }
  if (e.pointerType==='touch'){
    const t=touches.get(e.pointerId); if(!t) return;
    const p=stagePos(e); t.x=p[0]; t.y=p[1];
    if (Math.hypot(t.x-t.x0,t.y-t.y0)>10 && gesture) gesture.moved=true;
    if (fingerTool && e.pointerId===toolPtr){ toolMove(e); return; }
    if (touches.size>=2 && gesture && gesture.start) doPinch();
    else if (onePan){
      if (onePan.pick){ eyeMove(p); return; }
      const dx=p[0]-onePan.x, dy=p[1]-onePan.y;
      if (Math.hypot(dx,dy)>6){ onePan.moved=true; clearTimeout(holdT); }
      if (onePan.moved){ navStart(); view.x=onePan.vx+dx; view.y=onePan.vy+dy; requestRender(); }
    }
    return;
  }
  if (zoomDrag && e.pointerId===zoomDrag.id){ const dx=e.clientX-zoomDrag.x; if (Math.abs(dx)>2){ zoomDrag.moved=true; navStart(); zoomAt(zoomDrag.p[0], zoomDrag.p[1], Math.exp(dx*0.01)); zoomDrag.x=e.clientX; } return; }
  if (rotDrag && e.pointerId===rotDrag.id){ const p=stagePos(e), a=Math.atan2(p[1]-rotDrag.cy, p[0]-rotDrag.cx); navStart(); rotateAt(rotDrag.cx, rotDrag.cy, a-rotDrag.a); rotDrag.a=a; return; }
  if (panDrag && e.pointerId===panDrag.id){ navStart(); view.x=panDrag.vx+e.clientX-panDrag.x; view.y=panDrag.vy+e.clientY-panDrag.y; requestRender(); return; }
  if (e.pointerId===toolPtr){ if (e.buttons===0 && e.pointerType!=='touch'){ toolUp(e); hover=stagePos(e); renderOverlay(); return; } lastPenT=Date.now(); toolMove(e); return; } // pen already lifted (lost pointerup, Pencil hover)
  if (e.pointerType==='pen' || e.pointerType==='mouse'){ hover = (e.buttons===0) ? stagePos(e) : null; requestOverlay();
    if (hover && (S.tool==='lasso'||S.tool==='rect'||S.tool==='wand')){ const [x,y]=toDoc(...hover), inn=!!sel && !xf && selEdgeHitFast(x,y); if (inn!==selHoverIn){ selHoverIn=inn; updateCursor(); } }
    else if (selHoverIn){ selHoverIn=false; updateCursor(); }
    if (softOpen()) updateCursor(); }
});
function endTouch(e){
  if (!touches.has(e.pointerId)) return;
  touches.delete(e.pointerId); clearTimeout(holdT);
  const xfTap = fingerTool && e.pointerId===toolPtr && !!xf && S.tool==='transform'; // №129: a finger on the transform frame
  if (fingerTool && e.pointerId===toolPtr){ toolUp(e); fingerTool=false; }
  if (onePan && onePan.pick){ eyeEnd(touches.size>0); }
  if (touches.size===0){
    if (gesture && !gesture.moved && Date.now()-gesture.t0<350){
      if (gesture.max===2) undo(); else if (gesture.max===3) redo(); else if (gesture.max>=4) toggleUI();
      else if (gesture.max===1 && xfTap && xf && !S.fingerDraw) xfTapDone(); // №129: moved the layer — a tap applies it and drops the selection
      else if (gesture.max===1 && !S.fingerDraw && onePan && !onePan.pick && (S.tool==='clone'||S.tool==='heal')){ const [x,y]=toDoc(onePan.x,onePan.y); setCloneSrc(x,y); }
      else if (gesture.max===1 && !S.fingerDraw && !xf && !edge && !pup && !crop && !onePan?.pick && S.tool!=='wand' && S.tool!=='tap' && sel) quickDeselect();
    }
    gesture=null; onePan=null; if (navigating) navEnd();
  } else if (touches.size>=2 && gesture) startPinch();
  else if (touches.size===1){ gesture && (gesture.start=null); const [t]=touches.values(); onePan={x:t.x,y:t.y,vx:view.x,vy:view.y,moved:true}; }
}
stage.addEventListener('pointerup', e=>{ if (bird && bird.drag && e.pointerId===bird.drag.id){ birdClose(true); return; }
  if(e.pointerType==='touch'){ endTouch(e); return; } if(panDrag && e.pointerId===panDrag.id){ panDrag=null; navEnd(); updateCursor(); return; }
  if (zoomDrag && e.pointerId===zoomDrag.id){ const z=zoomDrag; zoomDrag=null; if (!z.moved) zoomAt(z.p[0], z.p[1], z.out||e.altKey ? 1/1.6 : 1.6); navEnd(); return; }
  if (rotDrag && e.pointerId===rotDrag.id){ rotDrag=null; navEnd(); updateCursor(); return; }
  if(e.pointerId===toolPtr) toolUp(e); });
stage.addEventListener('lostpointercapture', e=>{ if (e.pointerType!=='touch' && e.pointerId===toolPtr && !fingerTool) toolUp(e); });
stage.addEventListener('auxclick', e=>e.preventDefault());
stage.addEventListener('pointercancel', e=>{ if (bird && bird.drag && e.pointerId===bird.drag.id){ birdClose(false); return; } if(e.pointerType==='touch'){ endTouch(e); return; } if(e.pointerId===toolPtr) toolCancel(); });
stage.addEventListener('pointerleave', e=>{ if(e.pointerType!=='touch' && toolPtr===null){ hover=null; renderOverlay(); } });

function startPinch(){
  const [a,b]=[...touches.values()];
  gesture.start={ c:[(a.x+b.x)/2,(a.y+b.y)/2], d:Math.hypot(b.x-a.x,b.y-a.y)||1, ang:Math.atan2(b.y-a.y,b.x-a.x), v:{...view} };
  gesture.start.doc = (()=>{ const sv=view; return toDoc(...gesture.start.c); })();
}
function doPinch(){ navStart();
  const [a,b]=[...touches.values()], g=gesture.start;
  const c=[(a.x+b.x)/2,(a.y+b.y)/2], d=Math.hypot(b.x-a.x,b.y-a.y)||1, ang=Math.atan2(b.y-a.y,b.x-a.x);
  if (Math.hypot(c[0]-g.c[0],c[1]-g.c[1])>8 || Math.abs(d-g.d)>8) gesture.moved=true;
  let s=clamp(g.v.s*d/g.d, 0.02, 32), r=g.v.r+(ang-g.ang);
  const snap=Math.round(r/(Math.PI/2))*(Math.PI/2); if(Math.abs(r-snap)<0.06) r=snap;
  if (Math.abs(r - g.v.r) > 0.02) gesture.moved=true;
  const cs=Math.cos(r)*s, sn=Math.sin(r)*s, [dx,dy]=g.doc;
  view={ s, r, x:c[0]-(cs*dx-sn*dy), y:c[1]-(sn*dx+cs*dy) };
  requestRender();
}
function toggleUI(){ const r0=stage.getBoundingClientRect(); document.body.classList.toggle('hideui'); setTimeout(()=>{ sizeStage(); const r1=stage.getBoundingClientRect(); view.x+=r0.left-r1.left; view.y+=r0.top-r1.top; requestRender(); },30); toast(document.body.classList.contains('hideui')?'Интерфейс скрыт — тап четырьмя пальцами вернёт':'Интерфейс на месте',1500); }
$('#zoomBadge').onclick=()=>fitView();

/* tool dispatch (pen, mouse, or finger when finger drawing is on) */
let activeTool='brush', tmpMode=null;
function toolDown(e,p){
  if (pup){ if (e.button===2) return; toolPtr=e.pointerId; activeTool='pup'; pupDown(e,p); return; }
  if (crop){ if (e.button===2) return; toolPtr=e.pointerId; activeTool='crop'; cropDown(p); return; }
  if (softOpen()){ if (veOn() && e.button!==2){ const h=veHit(p, e.pointerType==='touch'?30:14); if (h){ toolPtr=e.pointerId; activeTool='vig'; veDown(h,p); updateCursor(); return; } } toolPtr=null; return; } // №194 oval; №201 the tool itself never fires under «Софт-фокус»
  if (sel && !xf && !edge && ['lasso','rect','wand','tap','patch'].includes(S.tool) && !altDown){ const [dx,dy]=toDoc(...p); if (dx<0||dy<0||dx>=doc.w||dy>=doc.h){ toolPtr=null; quickDeselect(); return; } }
  if (edge){ toast('Сначала примени или отмени край выделения'); toolPtr=null; return; }
  toolPtr=e.pointerId; hover=null; document.body.classList.add('tooling'); if (sel) selShy(true);
  const isSelT=['lasso','rect','wand','tap'].includes(S.tool);
  const t = activeTool = (altDown && !isSelT && !['transform','clone','heal','liquify'].includes(S.tool)) ? 'picker' : S.tool; // №197: Alt in liquify flips the mode
  if ((t==='clone'||t==='heal') && (altDown || clonePick)){ const [x,y]=toDoc(...p); setCloneSrc(x,y); toolPtr=null; return; }
  if ((t==='clone'||t==='heal') && cloneSrc && srcHit(p)){ const [x,y]=toDoc(...p); try{ retouchSource(); }catch(_){} srcDrag={gx:cloneSrc.x-x, gy:cloneSrc.y-y, p}; renderOverlay(); return; }
  if ((t==='lasso'||t==='rect'||t==='wand') && !selMv.skip && sel && !e.shiftKey && !altDown && !(e.ctrlKey||e.metaKey) && e.button!==2){ const [x,y]=toDoc(...p); if (selEdgeHit(x,y)){ selMv={x0:x, y0:y, p, ev:e, on:false, dx:0, dy:0}; return; } }
  if (t==='patch'){ patchDown(p); return; }
  if (t==='liquify'){ if(!liqBegin(p,penPressure(e))) toolPtr=null; return; }
  if (t==='brush'||t==='eraser'||t==='clone'||t==='heal'||t==='spot'||t==='remove'||FX_TOOLS.includes(t)){ if(!strokeBegin(p)){ toolPtr=null; return; } strokeMove(p[0],p[1],penPressure(e),e); }
  else if (t==='lasso'){ lassoPts=[docClamp(toDoc(...p))]; }
  else if (t==='gradient'){ if (!pixelOnly(true)){ toolPtr=null; return; } const [x,y]=toDoc(...p); gradDrag={x0:x,y0:y,x1:x,y1:y}; }
  else if (t==='rect'){ const [x,y]=toDoc(...p); rectSel={x0:x,y0:y,x1:x,y1:y, sq:false, ctr:false, shiftLock:e.shiftKey&&!!sel, altLock:altDown&&!!sel}; }
  if ((t==='lasso'||t==='rect'||t==='wand'||t==='tap') && (e.shiftKey||altDown) && sel){ tmpMode=S.selMode; S.selMode= altDown ? 'sub' : 'add'; }
  if (t==='wand'){ wandDown(p); return; }
  else if (t==='transform'){ if(xf) xfDown(p[0],p[1]); }
  else if (t==='picker'){ eyeStart(p,false); }
  else if (t==='depth' && (lampDrag=lampHit(p, e.pointerType==='touch'?34:22))){ lampDrag.p=p; }
  else if (t==='tap' || t==='depth'){ tapDown=p; }
  if ((t==='brush'||t==='eraser') && S.penHoldPick && !IS_DESK && e.pointerType==='pen' && stroke){ /* №209: iPad only — on PC a Wacom pen pressed hard moves slowly and the hold turned the brush into the eyedropper (Photoshop has Alt for that) */ penHold={p0:p, T:setTimeout(()=>{ if(!penHold||!stroke) return; strokeEnd(true); activeTool='picker'; penHold.picking=true; eyeStart(penHold.p0,false); }, 450)}; }
}
let tapDown=null, penHold=null;
function rectMods(sh){ const r=rectSel; if (!r || r.mx==null) return; if (sh==null) sh=shiftDown;
  if (!sh) r.shiftLock=false; if (!altDown) r.altLock=false; r.sq=sh && !r.shiftLock; r.ctr=altDown && !r.altLock; rectFix(r); requestOverlay(); }
function rectFix(r){ // Shift — square, Alt — drawn from the centre
  let dx=r.mx-r.x0, dy=r.my-r.y0; if (r.sq){ const m=Math.max(Math.abs(dx),Math.abs(dy)); dx=Math.sign(dx||1)*m; dy=Math.sign(dy||1)*m; }
  if (r.ctr){ r.rx0=r.x0-dx; r.ry0=r.y0-dy; } else { r.rx0=r.x0; r.ry0=r.y0; } r.x1=r.x0+dx; r.y1=r.y0+dy; }
function toolMove(e){
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  const list = evs.length ? evs : [e];
  const t=activeTool;
  if (t==='pup'){ if (pup) pupMove(stagePos(e)); return; }
  if (t==='crop'){ if (crop) cropMove(stagePos(e), e.shiftKey); return; }
  if (t==='vig'){ veMove(stagePos(e)); return; }
  if (t==='qmove'){ qmMove(e); return; }
  if (lampDrag){ lampDragMove(stagePos(e)); return; }
  if (selMv.p){ const q=stagePos(e), [x,y]=toDoc(...q); if (!selMv.on && Math.hypot(q[0]-selMv.p[0],q[1]-selMv.p[1])>4) selMv.on=true;
    if (selMv.on && sel){ if (!selMv.cur){ selMv.cur=true; updateCursor(); } let dx=Math.round(x-selMv.x0), dy=Math.round(y-selMv.y0); if (e.shiftKey){ if (Math.abs(dx)>Math.abs(dy)) dy=0; else dx=0; } sel.mv={dx,dy}; requestOverlay(); } return; }
  for (const ev of list){
    const p=stagePos(ev);
    if (srcDrag){ const [x,y]=toDoc(...p); cloneSrc={x:clamp(x+srcDrag.gx,0,doc.w-1), y:clamp(y+srcDrag.gy,0,doc.h-1)}; srcDrag.p=p; }
    else if (t==='brush'||t==='eraser'||t==='clone'||t==='heal'||t==='spot'||t==='remove'||FX_TOOLS.includes(t)) strokeMove(p[0],p[1],penPressure(ev),ev);
    else if (t==='patch') patchMove(p);
    else if (t==='liquify') liqMove(p,penPressure(ev));
    else if (t==='lasso' && lassoPts){ const q=docClamp(toDoc(...p)), l=lassoPts[lassoPts.length-1]; if(Math.hypot(q[0]-l[0],q[1]-l[1])*view.s>2) lassoPts.push(q); }
    else if (t==='rect' && rectSel){ const [x,y]=toDoc(...p); rectSel.mx=x; rectSel.my=y;
      rectMods(ev.shiftKey); }
    else if (t==='transform' && xf) xfMove(p[0],p[1]);
    else if (t==='gradient' && gradDrag) gradMove(p, ev.shiftKey);
    else if (t==='picker') eyeMove(p);
  }
  if (penHold && !penHold.picking){ const q=stagePos(e); if (Math.hypot(q[0]-penHold.p0[0],q[1]-penHold.p0[1])>5){ clearTimeout(penHold.T); penHold=null; } }
  if (t==='wand' && wandDrag) wandMove(stagePos(e));
  if (t!=='brush'&&t!=='eraser') requestOverlay();
}
/* desktop: wheel zoom / rotate, space or middle-button pan, Alt eyedropper */
let spaceDown=false, altDown=false, panDrag=null; // (shiftDown, hHeld, zHeld, rHeld: see updateCursor)
const PS_ZOOMS=[.01,.015,.02,.03,.04,.05,.0625,.0833,.125,.1667,.25,.3333,.5,.6667,1,2,3,4,5,6,7,8,12,16,32];
function psZoomStep(d){ // Ctrl+= / Ctrl+-: the next of Photoshop's zoom levels (… 33, 50, 67, 100, 200, 300 % …)
  const s=view.s; if (d>0){ for (const z of PS_ZOOMS) if (z>s*1.001) return z; return 32; } for (let i=PS_ZOOMS.length-1;i>=0;i--) if (PS_ZOOMS[i]<s*0.999) return PS_ZOOMS[i]; return .01; }
function zoomAt(px,py,k){
  const [dx,dy]=toDoc(px,py); view.s=clamp(view.s*k,0.02,32);
  const c=Math.cos(view.r)*view.s, sn=Math.sin(view.r)*view.s;
  view.x=px-(c*dx-sn*dy); view.y=py-(sn*dx+c*dy); requestRender();
}
function rotateAt(px,py,a){
  const [dx,dy]=toDoc(px,py); let r=view.r+a; const snap=Math.round(r/(Math.PI/2))*(Math.PI/2); if(Math.abs(r-snap)<0.02) r=snap; view.r=r;
  const c=Math.cos(view.r)*view.s, sn=Math.sin(view.r)*view.s;
  view.x=px-(c*dx-sn*dy); view.y=py-(sn*dx+c*dy); requestRender();
}
/* №122 «Обзор» — bird's-eye like Photoshop's (H + press): the picture zooms out to the whole frame, a frame shows what was
   on screen; drag it (or tap where to go) — on release the zoom comes back there. For the pen with no free hand:
   Островок button «Обзор» → press and drag on the picture → release. PC: hold H and press (zoomed in; when the whole picture
   fits, H + drag pans as before). Esc / the button again — back where it was. Works with any tool and over transforms. */
function stageWH(){ const st=$('#stage'); return [st.clientWidth, st.clientHeight]; }
function birdFits(){ if (!doc) return true; const [W,H]=stageWH(); for (const [x,y] of [[0,0],[doc.w,0],[0,doc.h],[doc.w,doc.h]]){ const [a,b]=toScr(x,y); if (a<-2||b<-2||a>W+2||b>H+2) return false; } return true; }
let viewTweens=0, vtTok=0; // views flying right now (the tests wait for 0); a new flight stops the old one
function viewTween(to, ms, done){ const from=Object.assign({}, view), t0=performance.now(), tok=++vtTok; navStart(); viewTweens++;
  const step=now=>{ if (tok!==vtTok){ viewTweens--; navEnd(); return; } const t=Math.min(1,(now-t0)/ms), k=t<.5 ? 2*t*t : 1-Math.pow(-2*t+2,2)/2;
    view={ s:Math.exp(Math.log(from.s)+(Math.log(to.s)-Math.log(from.s))*k), r:from.r+(to.r-from.r)*k, x:from.x+(to.x-from.x)*k, y:from.y+(to.y-from.y)*k };
    requestRender(); if (t<1) requestAnimationFrame(step); else { view=Object.assign({}, to); viewTweens--; requestRender(); navEnd(); done&&done(); } };
  requestAnimationFrame(step); }
function birdOpen(viaKey){ if (!doc || bird) return; const v0=Object.assign({}, view), F=viewFree(), x1=F.L+F.W, y1=F.T+F.H; // the frame = what is visible between the bars
  bird={ v0, F, c0:toDoc(F.L+F.W/2, F.T+F.H/2), d:[0,0], quad:[[F.L,F.T],[x1,F.T],[x1,y1],[F.L,y1]].map(q=>toDoc(q[0],q[1])), drag:null, viaKey:!!viaKey };
  fitView(); const to=Object.assign({}, view); view=v0; viewTween(to, 170); updateCursor(); requestOverlay();
  islandSync(); }
function birdClose(go){ if (!bird) return; const b=bird; bird=null; const v=b.v0, cx=b.F.L+b.F.W/2, cy=b.F.T+b.F.H/2;
  let to=v; if (go){ const P=[b.c0[0]+b.d[0], b.c0[1]+b.d[1]], c=Math.cos(v.r)*v.s, sn=Math.sin(v.r)*v.s; to={s:v.s, r:v.r, x:cx-(c*P[0]-sn*P[1]), y:cy-(sn*P[0]+c*P[1])}; }
  viewTween(to, 170); updateCursor(); requestOverlay();
  islandSync(); }
function birdQuad(){ const b=bird; return b.quad.map(q=>[q[0]+b.d[0], q[1]+b.d[1]]); }
function birdInside(x,y){ const q=birdQuad(); let o=false; for (let i=0,j=3;i<4;j=i++){ const [xi,yi]=q[i], [xj,yj]=q[j]; if ((yi>y)!==(yj>y) && x<(xj-xi)*(y-yi)/(yj-yi)+xi) o=!o; } return o; }
function birdDown(e, jump){ if (!bird || bird.drag) return; capture(e); const p=stagePos(e);
  if (jump){ const [x,y]=toDoc(p[0],p[1]); if (!birdInside(x,y)){ bird.d=[x-bird.c0[0], y-bird.c0[1]]; } }
  bird.drag={id:e.pointerId, x:p[0], y:p[1]}; requestOverlay(); }
function birdMove(e){ const g=bird.drag, p=stagePos(e), c=Math.cos(-view.r)/view.s, sn=Math.sin(-view.r)/view.s, dx=p[0]-g.x, dy=p[1]-g.y;
  bird.d[0]+=dx*c-dy*sn; bird.d[1]+=dx*sn+dy*c; g.x=p[0]; g.y=p[1]; requestOverlay(); }
function birdOverlay(ox){ const q=birdQuad().map(t=>toScr(t[0],t[1])), W=oc.width/dpr, H=oc.height/dpr;
  ox.save(); ox.beginPath(); ox.rect(0,0,W,H); q.forEach((t,i)=>i?ox.lineTo(t[0],t[1]):ox.moveTo(t[0],t[1])); ox.closePath();
  ox.fillStyle='rgba(0,0,0,.32)'; ox.fill('evenodd');
  ox.beginPath(); q.forEach((t,i)=>i?ox.lineTo(t[0],t[1]):ox.moveTo(t[0],t[1])); ox.closePath(); ox.lineWidth=3.5; ox.strokeStyle='rgba(0,0,0,.45)'; ox.stroke(); ox.lineWidth=2; ox.strokeStyle=cssVar('--accent'); ox.stroke(); ox.restore(); }
document.addEventListener('keydown', e=>{ if (bird && e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); birdClose(false); } }, true);
stage.addEventListener('wheel', e=>{
  if (!e.target.closest('#stage > canvas')) return;
  e.preventDefault();
  navStart(); navEnd(200);
  const [px,py]=stagePos(e), k=e.deltaMode===1?16:(e.deltaMode===2?400:1);
  const dy=e.deltaY*k, dx=e.deltaX*k;
  const notch = e.deltaMode===1 || (e.deltaMode===0 && Math.abs(e.deltaY)>=50 && Number.isInteger(e.deltaY)); // a mouse wheel click, not a trackpad pinch
  if (e.altKey && e.shiftKey) rotateAt(px,py,(dy||dx)*0.004);
  else if (e.altKey) zoomAt(px,py,Math.exp(-(dy||dx)*0.0018)); // Photoshop: Alt + wheel = zoom
  else if (e.shiftKey){ view.x-=dy||dx; requestRender(); }
  else if (e.ctrlKey||e.metaKey) zoomAt(px,py,Math.exp(-dy*(notch?0.0018:0.01))); // a wheel click with Ctrl — the same small step as without it; pinch stays quick
  else if (Math.abs(dx)>0 && Math.abs(dy)<40 && e.deltaMode===0 && Math.abs(dx)>=Math.abs(dy)*0.5){ view.x-=dx; view.y-=dy; requestRender(); }
  else zoomAt(px,py,Math.exp(-dy*0.0018));
},{passive:false});
/* Photoshop-like cursors on the PC: lasso (draws from the end of its rope), marquee cross, magic wand (the star tip),
   object selection, eyedropper (the tip). «+» / «−» for add / subtract (also while Shift / Alt is held), Caps Lock → precise cross.
   Held keys: Space / H — hand, Z — zoom, R — rotate view. */
let ctrlDown=false; const spaceZoom=()=>spaceDown && (ctrlDown||altDown); // Photoshop: Ctrl+Space — zoom in, Alt+Space — zoom out
let capsOn=false, shiftDown=false, hHeld=false, zHeld=false, rHeld=false, zoomDrag=null, rotDrag=null, lastDesel=null;
const CUR_MARK={add:"M23 22h7M26.5 18.5v7", sub:"M23 22h7"};
function svgCursor(paths, hx, hy, mode, extra, k){ // k: the paths are drawn on a 24 grid and scaled (k=1.25 → 30 px)
  const mark=CUR_MARK[mode]||'', tf=k?" transform='scale("+k+")'":"", wk=k?1/k:1;
  const g=(w,c)=>"<g fill='none' stroke='"+c+"' stroke-width='"+w+"' stroke-linecap='round' stroke-linejoin='round'>"+"<g"+tf+" stroke-width='"+(w*wk)+"'>"+paths.map(d=>"<path d='"+d+"'/>").join('')+"</g>"+(mark?"<path d='"+mark+"'/>":"")+"</g>";
  const svg="<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>"+g(3.6,'#fff')+g(1.5,'#111')+(extra||'')+"</svg>";
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'") '+hx+' '+hy+', crosshair';
}
const CUR_SELMOVE=(()=>{ const ar="M5 3v17l4.5-4.2 3 6.6 2.8-1.2-3-6.4H18z", bx="M19 20h9v8h-9z";
  const svg="<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'><path d='"+ar+"' fill='#111' stroke='#fff' stroke-width='1.4' stroke-linejoin='round'/><path d='"+bx+"' fill='none' stroke='#fff' stroke-width='3'/><path d='"+bx+"' fill='none' stroke='#111' stroke-width='1.4' stroke-dasharray='2 2'/></svg>";
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'") 5 3, move'; })();
let selHoverIn=false;
function selHitFast(x,y){ // hover test on a small copy of the selection mask (no GPU read per mouse move)
  if (!sel || sel.inverted) return false; let h=sel._hit;
  if (!h){ const k=Math.min(1, 1024/Math.max(doc.w,doc.h)), w=Math.max(1,Math.round(doc.w*k)), hh=Math.max(1,Math.round(doc.h*k)), c=mk(w,hh), cx=ctx2(c,{willReadFrequently:true}); cx.drawImage(sel.mask,0,0,w,hh); h=sel._hit={k,w,h:hh,d:cx.getImageData(0,0,w,hh).data}; }
  const X=Math.floor(x*h.k), Y=Math.floor(y*h.k); if (X<0||Y<0||X>=h.w||Y>=h.h) return false; return h.d[(Y*h.w+X)*4+3]>127; }
const CUR={
  lasso:m=>svgCursor(["M29.6 7.4c0 3-5.2 5.6-11.6 5.6S6.4 10.4 6.4 7.4 11.6 1.8 18 1.8s11.6 2.6 11.6 5.6z","M9 11.4c-2.2 1.2-2.1 3.2-.4 4.3 1.8 1.2 1.6 3.3-.3 4.8L3.2 27.8"],3,28,m,"<circle cx='3' cy='28' r='1.1' fill='#111'/>"),
  rect:m=>svgCursor(["M12 2v8M12 14v8M2 12h8M14 12h8"],12,12,m),
  wand:m=>svgCursor(["M10 10l10 10","M6 1v9M1.5 5.5h9M3 2.5l6 6M9 2.5l-6 6"],6,5.5,m),
  tap:m=>svgCursor(["M12 2v8M12 14v8M2 12h8M14 12h8","M15 15h5v4h-5z"],12,12,m),
  picker:()=>svgCursor(["m2.5 21.5 1-1h2.8l8.6-8.6","M3.5 20.5v-2.8l8.6-8.6","m14.8 6.2 3.3-3.3a2 2 0 0 1 2.9 2.9l-3.3 3.3.4.4a2 2 0 0 1-2.9 2.9l-3.6-3.6a2 2 0 0 1 2.9-2.9z"],3,27,'','',1.25)
};
/* №111: the rest of the Photoshop cursors — Move (arrow with the cross of arrows), Crop, Rotate View, the clone source target */
const CUR_MOVE=(()=>{ const ar="M4 2.5v17l4.4-4.1 2.9 6.4 2.7-1.2-2.9-6.2H17z", x="M24 16.5v11M18.5 22h11M24 16.5l-1.8 1.8M24 16.5l1.8 1.8M24 27.5l-1.8-1.8M24 27.5l1.8-1.8M18.5 22l1.8-1.8M18.5 22l1.8 1.8M29.5 22l-1.8-1.8M29.5 22l-1.8 1.8";
  const svg="<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'><path d='"+ar+"' fill='#111' stroke='#fff' stroke-width='1.4' stroke-linejoin='round'/><g fill='none' stroke-linecap='round' stroke-linejoin='round'><path d='"+x+"' stroke='#fff' stroke-width='3.4'/><path d='"+x+"' stroke='#111' stroke-width='1.4'/></g></svg>";
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'") 4 2, move'; })();
const CUR_CROP=svgCursor(["M8 2v20h20","M2 8h20v20"],8,8,'');
const CUR_ROTATE=svgCursor(["M25 12a10 10 0 1 0 1.2 7","M26 5v7h-7","M16 13v6M13 16h6"],16,16,'');
const CUR_TARGET=svgCursor(["M16 6a10 10 0 1 1 0 20 10 10 0 0 1 0-20z","M16 2v8M16 22v8M2 16h8M22 16h8"],16,16,'');
function selModeNow(){ return altDown ? 'sub' : shiftDown ? 'add' : S.selMode; }
function updateCursor(){
  const st=stage.style, t=S.tool, busyMode=xf || (typeof pup!=='undefined' && pup);
  if (typeof crop!=='undefined' && crop){ st.cursor=CUR_CROP; return; }
  if (softOpen() && !spaceDown && !hHeld && !zHeld && !rHeld && !panDrag && !rotDrag && !spaceZoom()){ st.cursor=veCursor(); return; } // №201
  if (rotDrag) { st.cursor=CUR_ROTATE; return; }
  if (xf && xf.quick) { st.cursor=CUR_MOVE; return; } // №219
  if (panDrag) { st.cursor='grabbing'; return; }
  if (spaceZoom()) { st.cursor = altDown ? 'zoom-out' : 'zoom-in'; return; }
  if (bird){ st.cursor = bird.drag ? 'grabbing' : 'move'; return; } // №122
  if (spaceDown || hHeld || penHand) { st.cursor = panDrag ? 'grabbing' : 'grab'; return; }
  if (zHeld) { st.cursor = altDown ? 'zoom-out' : 'zoom-in'; return; }
  if (rHeld) { st.cursor=CUR_ROTATE; return; }
  if (!spaceDown && qmHeld()) { st.cursor=CUR_MOVE; return; } // №219: Ctrl — Move, like Photoshop
  const selT=['lasso','rect','wand','tap'].includes(t);
  if (!busyMode && capsOn && (selT || t==='picker')) { st.cursor='crosshair'; return; }
  if (!busyMode && (t==='lasso'||t==='rect'||t==='wand') && ((selMv.p && selMv.on) || (selHoverIn && !shiftDown && !altDown && !ctrlDown))) { st.cursor=CUR_SELMOVE; return; }
  if (!busyMode && selT) { st.cursor=CUR[t](selModeNow()); return; }
  if (!busyMode && (t==='picker' || (altDown && !['transform','clone','heal','liquify'].includes(t)))) { st.cursor=CUR.picker(); return; }
  if (!busyMode && altDown && (t==='clone'||t==='heal')) { st.cursor=CUR_TARGET; return; } // Photoshop: Alt+click sets the source
  st.cursor = (t==='liquify'||t==='brush'||t==='eraser'||t==='clone'||t==='heal'||t==='spot'||t==='remove'||FX_TOOLS.includes(t)) ? 'none' : (t==='transform' ? CUR_MOVE : 'crosshair');
}
document.addEventListener('keyup', e=>{
  if (e.key==='Shift'){ shiftDown=false; updateCursor(); rectMods(false); selShy(false); }
  if (e.code==='KeyH' && hHeld){ hHeld=false; updateCursor(); } if (e.code==='KeyZ' && zHeld){ zHeld=false; zoomDrag=null; updateCursor(); } if (e.code==='KeyR' && rHeld){ rHeld=false; rotDrag=null; updateCursor(); }
  if (e.getModifierState && capsOn!==e.getModifierState('CapsLock')){ capsOn=e.getModifierState('CapsLock'); updateCursor(); }
  if (e.key===' '){ spaceDown=false; updateCursor(); }
  if (e.key==='Alt'){ altDown=false; updateCursor(); rectMods(); renderOverlay(); selShy(false); lyAlt(false); }
  if (e.key==='Control' || (!IS_DESK && e.key==='Meta')){ ctrlDown=false; updateCursor(); requestOverlay(); }
});
window.addEventListener('blur', ()=>{ spaceDown=altDown=shiftDown=ctrlDown=hHeld=zHeld=rHeld=false; selShy(false); lyAlt(false); panDrag=zoomDrag=rotDrag=null; updateCursor(); });
function toolUp(e){
  document.body.classList.remove('tooling'); selShy(false);
  if (selMv.p){ const m=selMv; selMv={skip:false}; toolPtr=null;
    if (m.on && sel && sel.mv){ selShift(sel.mv.dx, sel.mv.dy); updateCursor(); return; }
    if (sel) delete sel.mv; selMv.skip=true; try{ toolDown(m.ev, m.p); }finally{ selMv.skip=false; } } // just a click inside: what the tool does on a click
  const t=activeTool; toolPtr=null; if (t==='pup'){ activeTool=null; if (pup) pupUp(); return; } if (t==='crop'){ activeTool=null; cropUp(); return; } if (t==='vig'){ activeTool=null; veUp(); return; } if (t==='qmove'){ activeTool=null; qmUp(e); return; } if (penHold){ clearTimeout(penHold.T); penHold=null; }
  if (srcDrag){ srcDrag=null; cloneOff=null; renderOverlay(); toast('Источник на месте. Рисуй карандашом',1300); }
  else if (t==='brush'||t==='eraser'||t==='clone'||t==='heal'||t==='spot'||t==='remove'||FX_TOOLS.includes(t)) strokeEnd(false);
  else if (t==='patch') patchUp();
  else if (t==='liquify') liqEnd(false);
  else if (t==='lasso' && lassoPts){ const pts=lassoPts; lassoPts=null; if(pts.length<3){ if(S.selMode==='new') deselect(); } else applySelPoly(pts); }
  else if (t==='rect' && rectSel){ const sq=rectSel.sq, r=normRect(rectSel); rectSel=null; r.x=Math.round(r.x); r.y=Math.round(r.y); r.w=Math.round(r.w); r.h=Math.round(r.h); if (sq){ const q=Math.max(r.w,r.h); r.w=Math.min(q, doc.w-r.x); r.h=Math.min(q, doc.h-r.y); } /* whole pixels; a Shift square stays square (inside the canvas) */ if(r.w*view.s<4||r.h*view.s<4){ if(S.selMode==='new') deselect(); } else applySelPoly([[r.x,r.y],[r.x+r.w,r.y],[r.x+r.w,r.y+r.h],[r.x,r.y+r.h]]); }
  else if (t==='transform' && xf) xf.drag=null;
  else if (t==='gradient' && gradDrag){ const g=gradDrag; gradDrag=null; if (Math.hypot(g.x1-g.x0,g.y1-g.y0)*view.s<4) toast('Градиент: потяни линию — от основного цвета к фоновому. Shift — ровно по 45°',2600); else gradApply(g); }
  else if (t==='picker'){ eyeEnd(false); if (penHold && penHold.picking){ /* back to the brush */ } else if (S.tool==='picker' && pickerBack){ setTool(pickerBack); } }
  else if (t==='wand' && wandDrag) wandUp();
  else if (lampDrag){ lampDragEnd(); }
  else if (t==='depth' && tapDown){ const q=stagePos(e); if (Math.hypot(q[0]-tapDown[0],q[1]-tapDown[1])<12){ const [dx,dy]=toDoc(...tapDown); depthTap(dx,dy); } tapDown=null; }
  else if (t==='tap' && tapDown){ const q=stagePos(e); if (Math.hypot(q[0]-tapDown[0],q[1]-tapDown[1])<12){ const [dx,dy]=toDoc(...tapDown); tapSelect(dx,dy); } tapDown=null; }
  if (tmpMode){ S.selMode=tmpMode; tmpMode=null; }
  if (e.pointerType!=='touch') hover=stagePos(e);
  renderOverlay();
}
/* №219 quick move: hold Ctrl (iPad keyboard: Ctrl or ⌘) and drag with any tool — the active layer (or the selected pixels,
   or the picked layers / group) moves like with Photoshop's Move tool; release — one undo step, the tool stays the same.
   Whole pixels only (no resampling), Shift — straight along one axis, snaps to the canvas edges. Not in Liquify / Depth. */
function qmKey(e){ return !!(e.ctrlKey || (!IS_DESK && e.metaKey)); }
function qmToolOk(){ return !!doc && !xf && !pup && !crop && !bird && !edge && !softOpen() && S.tool!=='liquify' && S.tool!=='depth' && S.tool!=='transform'; }
function qmWant(e){ return qmKey(e) && !e.altKey && !altDown && e.button===0 && qmToolOk(); }
function qmDown(e){ const p=stagePos(e); beginTransform({prevTool:S.tool, quick:true}); if (!xf) return true; // the toast says why (hidden, empty, adjustment layer)
  if (!xf.quick){ xfCancel(); return true; }
  toolPtr=e.pointerId; capture(e); activeTool='qmove'; hover=null; document.body.classList.add('tooling'); if (sel) selShy(true);
  const [x,y]=toDoc(...p); xf.drag={kind:'move', x0:x, y0:y, p0:p, moved:false, st:{cx:xf.cx, cy:xf.cy, sx:xf.sx, sy:xf.sy, rot:xf.rot}};
  updateCursor(); requestRender(); return true; }
function qmMove(e){ const d=xf && xf.quick && xf.drag; if (!d) return; const p=stagePos(e);
  if (!d.moved && Math.hypot(p[0]-d.p0[0], p[1]-d.p0[1])<3) return; d.moved=true;
  const [x,y]=toDoc(...p); let dx=Math.round(x-d.x0), dy=Math.round(y-d.y0); if (e.shiftKey){ if (Math.abs(dx)>=Math.abs(dy)) dy=0; else dx=0; }
  xf.cx=d.st.cx+dx; xf.cy=d.st.cy+dy; xfSnap('move'); requestRender(); }
function qmUp(e){ if (!xf || !xf.quick) return; const moved=xf.drag && xf.drag.moved; xf.drag=null;
  if (moved) xfApply(); else xfCancel(); if (e && e.pointerType!=='touch') hover=stagePos(e); updateCursor(); renderOverlay(); }
function qmHeld(){ return (ctrlDown && !altDown && qmToolOk()) || !!(xf && xf.quick); }
function toolCancel(){ if (activeTool==='qmove' && xf && xf.quick){ activeTool=null; xfCancel(); } document.body.classList.remove('tooling'); selShy(false); toolPtr=null; veDrag=null; if (pup) pup.drag=null; if(liqStroke) liqEnd(true); if(penHold){ clearTimeout(penHold.T); penHold=null; } if(eye) eyeEnd(true); srcDrag=null; gradDrag=null; if(patchDrag){ patchDrag=null; patchPrev=null; } if(t_patchLasso()) lassoPts=null; wandDrag=null; wandPrev=null; if(stroke) strokeEnd(true); lassoPts=null; rectSel=null; if(xf) xf.drag=null; requestRender(); }

/* ============ Кадрирование (C), Размер холста (Ctrl+Alt+C), Размер изображения (Ctrl+Alt+I) — like Photoshop ============ */
/* new canvas rw×rh whose top-left is (rx,ry) of the old one: crop, extend or both; one undo step */
function canvasReframe(rx, ry, rw, rh, fill){
  rx=Math.round(rx); ry=Math.round(ry); rw=Math.max(1,Math.round(rw)); rh=Math.max(1,Math.round(rh));
  const W0=doc.w, H0=doc.h; if (rx===0 && ry===0 && rw===W0 && rh===H0) return false;
  if (rw*rh>(IS_DESK?160e6:48e6)){ toast('Слишком большой холст'+(IS_DESK?'':' для iPad')); return false; }
  if (lift) objDone(true);
  const items=[]; for (const L of doc.layers){ if (L.canvas && !isGroup(L) && L.kind!=='adj') items.push([L,'c']); if (L.mask && L.mask.canvas) items.push([L,'m']); }
  const keep=items.map(([L,k])=>{ const c=k==='c'?L.canvas:L.mask.canvas, q=mk(c.width,c.height); ctx2(q).drawImage(c,0,0); return q; });
  const bottom=doc.layers.find(L=>!isGroup(L) && L.kind!=='adj');
  const smarts=doc.layers.filter(L=>L.smart).map(L=>[L, L.smart, {src:L.smart.src, M:smartMat([1,0,0,1,-rx,-ry], L.smart.M)}]); // №109: drawn again — what hung outside comes back
  const apply=()=>{ items.forEach(([L,k],i)=>{ const c=k==='c'?L.canvas:L.mask.canvas; c.width=rw; c.height=rh; const x=ctx2(c);
      if (k==='m'){ x.fillStyle='#fff'; x.fillRect(0,0,rw,rh); x.clearRect(-rx,-ry,W0,H0); } // new mask area: shown
      else if (L===bottom && fill){ x.fillStyle=fill; x.fillRect(0,0,rw,rh); x.clearRect(-rx,-ry,W0,H0); }
      x.drawImage(keep[i],-rx,-ry); }); for (const [L,,n] of smarts){ L.smart=n; smartRender(L); } reframeFix(rw,rh); };
  const back=()=>{ items.forEach(([L,k],i)=>{ const c=k==='c'?L.canvas:L.mask.canvas; c.width=W0; c.height=H0; ctx2(c).drawImage(keep[i],0,0); }); for (const [L,o] of smarts) L.smart=o; reframeFix(W0,H0); };
  apply(); pushHist({undo:back, redo:apply, bytes:(W0*H0+rw*rh)*4*items.length/2});
  return true;
}
function reframeFix(w,h){ doc.w=w; doc.h=h; sel=null; if (typeof depthMap!=='undefined') depthMap=null; retouchCache=null; wandCache=null; liveCacheFree();
  for (const L of doc.layers){ L.dirty=true; L.saved=false; if (L.ctx) L.ctx=ctx2(L.canvas); if (L.mask) L.mask.ctx=ctx2(L.mask.canvas); }
  if (typeof thumbs!=='undefined') thumbs.clear(); structVer++; contentVer++; fitView(); layersChanged(); updateSelBar(); markDirty(); requestRender(); }

/* ---- Crop tool ---- */
let crop=null;
const CROP_RATIOS=[['free','Свободно'],['orig','Оригинал'],['1:1','1:1'],['4:5','4:5'],['3:2','3:2'],['16:9','16:9'],['9:16','9:16']];
function cropRatio(){ const r=crop.ratio; if (r==='free') return 0; if (r==='orig') return crop.flip ? doc.h/doc.w : doc.w/doc.h; const [a,b]=r.split(':').map(Number); return crop.flip ? b/a : a/b; }
function cropOpen(o={}){
  if (!doc) return; if (crop){ cropClose(); return; } if (panelBusy()) return;
  if (o.detail){ crop=detailFrame(); updateCursor(); updateSelBar(); $('#cropbar').hidden=false; cropBuild(); dockPlace($('#cropbar')); renderOverlay(); return; }
  undock($('#cropbar'));
  const b = sel ? selBBox() : {x:0,y:0,w:doc.w,h:doc.h};
  crop={x:b.x, y:b.y, w:b.w||doc.w, h:b.h||doc.h, ratio:'free', flip:false, drag:null};
  $('#cropbar').hidden=false; $('#bCrop')&&$('#bCrop').classList.add('on'); updateCursor(); updateSelBar(); cropBuild(); renderOverlay();
}
function cropClose(){ crop=null; $('#cropbar').hidden=true; $('#bCrop')&&$('#bCrop').classList.remove('on'); updateCursor(); updateSelBar(); renderOverlay(); }
function cropApply(){ if (!crop) return; const c=crop; cropClose(); if (c.detail){ detailRun(c); return; } if (canvasReframe(c.x,c.y,c.w,c.h, null)) toast('Кадрировано: '+Math.round(c.w)+'×'+Math.round(c.h),1500); }
function cropFit(){ const k=cropRatio(); if (!k) return; const cx=crop.x+crop.w/2, cy=crop.y+crop.h/2; let w=crop.w, h=w/k; if (h>crop.h){ h=crop.h; w=h*k; }
  // the largest box of this ratio inside the picture, if the old one was the whole picture
  if (Math.abs(crop.w-doc.w)<2 && Math.abs(crop.h-doc.h)<2){ w=doc.w; h=w/k; if (h>doc.h){ h=doc.h; w=h*k; } }
  crop.x=cx-w/2; crop.y=cy-h/2; crop.w=w; crop.h=h; if (crop.detail) detailClamp(crop); }
function cropBuild(){ const c=crop, box=$('#cropbar'); if (!c) return; box.textContent=''; if (c.detail) return detailBuild(c, box);
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='Кадрирование <span></span>'; head.lastChild.textContent=Math.round(c.w)+'×'+Math.round(c.h)+' px'; box.append(head);
  const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Пропорции</label><div class="seg" style="flex-wrap:wrap"></div>';
  for (const [k,t] of CROP_RATIOS){ const b=document.createElement('button'); b.textContent=t; b.classList.toggle('on',k===c.ratio); b.onclick=()=>{ c.ratio=k; cropFit(); cropBuild(); renderOverlay(); }; r.children[1].append(b); }
  box.append(r);
  const foot=document.createElement('div'); foot.className='eb'; const B=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; return b; };
  const sp=document.createElement('span'); sp.style.flex='1';
  foot.append(B('↻ Повернуть рамку',()=>{ c.flip=!c.flip; const cx=c.x+c.w/2, cy=c.y+c.h/2, w=c.h, h=c.w; c.x=cx-w/2; c.y=cy-h/2; c.w=w; c.h=h; cropBuild(); renderOverlay(); }),
    B('Весь кадр',()=>{ c.x=0; c.y=0; c.w=doc.w; c.h=doc.h; cropFit(); cropBuild(); renderOverlay(); }), sp, B('Отмена',()=>{ cropClose(); }), B('Кадрировать',cropApply,'pri'));
  const hint=document.createElement('div'); hint.className='gh'; hint.textContent='Тяни углы и стороны, внутри — двигать рамку, снаружи — нарисовать новую. Рамка может выйти за картинку — холст станет больше. Enter — применить, Esc — отмена.';
  box.append(hint, foot); }
function cropHandles(){ const c=crop, pts=[[0,0],[.5,0],[1,0],[1,.5],[1,1],[.5,1],[0,1],[0,.5]]; return pts.map(([u,v])=>({u,v, s:toScr(c.x+u*c.w, c.y+v*c.h)})); }
function cropDown(p){ const c=crop, [dx,dy]=toDoc(...p), R=IS_DESK?10:18;
  const h=cropHandles().find(h=>Math.hypot(h.s[0]-p[0],h.s[1]-p[1])<R);
  if (h){ c.drag={mode:'h', u:h.u, v:h.v, b:{x:c.x,y:c.y,w:c.w,h:c.h}}; return; }
  if (dx>=c.x && dx<=c.x+c.w && dy>=c.y && dy<=c.y+c.h){ c.drag={mode:'move', ox:dx-c.x, oy:dy-c.y}; return; }
  c.drag={mode:'new', x0:dx, y0:dy}; }
function cropMove(p, shift){ const c=crop, d=c.drag; if (!d) return; const [x,y]=toDoc(...p); let k=cropRatio(); if (!k && shift) k = d.b ? d.b.w/d.b.h : 1;
  if (d.mode==='move'){ c.x=x-d.ox; c.y=y-d.oy; }
  else if (d.mode==='new'){ let w=x-d.x0, h=y-d.y0; if (k){ const s=Math.max(Math.abs(w),Math.abs(h)*k); w=Math.sign(w||1)*s; h=Math.sign(h||1)*s/k; } c.x=Math.min(d.x0,d.x0+w); c.y=Math.min(d.y0,d.y0+h); c.w=Math.max(4,Math.abs(w)); c.h=Math.max(4,Math.abs(h)); }
  else { const b=d.b; let x0=b.x, y0=b.y, x1=b.x+b.w, y1=b.y+b.h;
    if (d.u===0) x0=Math.min(x,x1-4); if (d.u===1) x1=Math.max(x,x0+4); if (d.v===0) y0=Math.min(y,y1-4); if (d.v===1) y1=Math.max(y,y0+4);
    if (k){ let w=x1-x0, h=y1-y0; if (d.u===.5){ w=h*k; x0=b.x+b.w/2-w/2; x1=x0+w; } else if (d.v===.5){ h=w/k; y0=b.y+b.h/2-h/2; y1=y0+h; } else { if (w/h>k) w=h*k; else h=w/k; if (d.u===0) x0=x1-w; else x1=x0+w; if (d.v===0) y0=y1-h; else y1=y0+h; } }
    c.x=x0; c.y=y0; c.w=x1-x0; c.h=y1-y0; }
  if (c.detail) detailClamp(c);
  const s=$('#cropbar .eh span'); if (s) s.textContent=Math.round(c.w)+'×'+Math.round(c.h)+' px'; requestOverlay(); }
function cropUp(){ if (crop) crop.drag=null; renderOverlay(); }
// cursor over the crop frame, like Photoshop: arrows on the handles, move inside, crosshair outside
stage.addEventListener('pointermove', e=>{ if (!crop || crop.drag || spaceDown || altDown) return; const r=stage.getBoundingClientRect(), p=[e.clientX-r.left, e.clientY-r.top], c=crop;
  const h=cropHandles().find(h=>Math.hypot(h.s[0]-p[0],h.s[1]-p[1])<(IS_DESK?10:18)); let cur='crosshair';
  if (h){ const a=(Math.atan2((h.v-.5),(h.u-.5))+view.r)*180/Math.PI, k=((Math.round(a/45)%4)+4)%4; cur=['ew-resize','nwse-resize','ns-resize','nesw-resize'][k]; }
  else { const [x,y]=toDoc(...p); if (x>=c.x && x<=c.x+c.w && y>=c.y && y<=c.y+c.h) cur='move'; }
  if (stage.style.cursor!==cur) stage.style.cursor=cur; });
/* ---- Доводка: a frame of a model-native shape → the model redraws it at full resolution → back in place, masked to what changed ---- */
const DETAIL_RATIOS=['1:1','3:4','4:3','2:3','3:2','9:16','16:9'];
let detailLast=null;
function detailClamp(c){ const k=c.w/c.h; if (c.w>doc.w){ c.w=doc.w; c.h=c.w/k; } if (c.h>doc.h){ c.h=doc.h; c.w=c.h*k; }
  c.w=Math.max(32,c.w); c.h=Math.max(32,c.h); c.x=Math.max(0,Math.min(doc.w-c.w,c.x)); c.y=Math.max(0,Math.min(doc.h-c.h,c.y)); }
function detailFrame(){ // last frame if the picture is the same size, else around the selection, else a third of the picture in the middle
  if (detailLast && detailLast.dw===doc.w && detailLast.dh===doc.h) return Object.assign({drag:null, detail:true}, detailLast);
  let b = sel ? selBBox() : null; if (b && b.w>4 && b.h>4){ const p=Math.max(b.w,b.h)*0.15; b={x:b.x-p, y:b.y-p, w:b.w+2*p, h:b.h+2*p}; }
  else { const s=Math.min(doc.w,doc.h)/2.2; b={x:doc.w/2-s/2, y:doc.h/2-s/2, w:s, h:s}; }
  const ar=b.w/b.h; let best='1:1'; for (const r of DETAIL_RATIOS){ const [u,v]=r.split(':').map(Number), [p,q]=best.split(':').map(Number); if (Math.abs(Math.log(u/v/ar)) < Math.abs(Math.log(p/q/ar))) best=r; }
  const c={x:b.x, y:b.y, w:b.w, h:b.h, ratio:best, flip:false, drag:null, detail:true};
  const [u,v]=best.split(':').map(Number), A=b.w*b.h, w=Math.sqrt(A*u/v), h=w*v/u, cx=b.x+b.w/2, cy=b.y+b.h/2; Object.assign(c,{x:cx-w/2, y:cy-h/2, w, h}); detailClamp(c); return c; }
// answer resolution: «Авто» — one step above the frame, so the answer is bigger than the piece and comes back downscaled (more real detail per pixel)
const DETAIL_RES=[['','Авто'],['1K','1K'],['2K','2K'],['4K','4K']];
const detailModelNow=()=> edProv()==='google' ? '' : (genCfg.detailModel||genCfg.orModel||'');
function detailRes(c){ const p=genCfg.detailRes||'', L=Math.max(c.w,c.h); let r = p || (L<=1200 ? '2K' : '4K'); if (r==='4K' && /seedream/i.test(detailModelNow())) r='2K'; return r; } // Seedream 5 Pro: only 1K / 2K
const detailSub=r=>{ const res=detailRes(r), L=Math.max(r.w,r.h), M={'1K':1024,'2K':2048,'4K':4096}[res]; return r.w+'×'+r.h+' → модель '+res+(M>L*1.15 ? ' · запас ×'+(M/L).toFixed(1) : ''); };
const detailHint=r=>'Кусок уходит в нейросеть в разрешении '+detailRes(r)+' и возвращается слоем точно в рамку'+(({'1K':1024,'2K':2048,'4K':4096}[detailRes(r)]>Math.max(r.w,r.h)*1.15)?' — ответ крупнее рамки и ужимается в неё, поэтому деталей больше':'')+'. Маска слоя — «Вся рамка» с мягкими краями или «Авто-маска» только по изменённому, переключается кнопкой.';
function detailBuild(c, box){
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Доводка <span></span>'; head.lastChild.textContent=Math.round(c.w)+'×'+Math.round(c.h)+' px'; box.append(head);
  const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Форма рамки</label><div class="seg" style="flex-wrap:wrap"></div>';
  for (const k of DETAIL_RATIOS){ const b=document.createElement('button'); b.textContent=k; b.classList.toggle('on',k===c.ratio); b.onclick=()=>{ const cx=c.x+c.w/2, cy=c.y+c.h/2, A=c.w*c.h, [u,v]=k.split(':').map(Number); c.ratio=k; c.flip=false; c.w=Math.sqrt(A*u/v); c.h=c.w*v/u; c.x=cx-c.w/2; c.y=cy-c.h/2; detailClamp(c); cropBuild(); renderOverlay(); }; r.children[1].append(b); }
  box.append(r);
  const hint=document.createElement('div'); hint.className='gh'; hint.textContent='Поставь рамку на место, которое надо доработать: углы — размер, внутри — двигать. Форма рамки — родная для нейросети, поэтому кусок уйдёт в модель без обрезки и вернётся точно на место. Чем меньше рамка — тем больше деталей. Enter — дальше, Esc — отмена.';
  const foot=document.createElement('div'); foot.className='eb'; const B=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; return b; };
  const sp=document.createElement('span'); sp.style.flex='1'; foot.append(sp, B('Отмена',()=>cropClose()), B('Дальше →',cropApply,'pri')); box.append(hint, foot); }
function detailSame(a, b){ // how much the answer still is the same picture: correlation of small grey copies (1 — same layout)
  const n=48, g=c=>{ const t=mk(n,n), x=ctx2(t,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(c,0,0,n,n); const d=x.getImageData(0,0,n,n).data, o=new Float32Array(n*n); for (let i=0;i<n*n;i++) o[i]=d[4*i]*.3+d[4*i+1]*.59+d[4*i+2]*.11; return o; };
  const A=g(a), B=g(b); let ma=0, mb=0; for (let i=0;i<A.length;i++){ ma+=A[i]; mb+=B[i]; } ma/=A.length; mb/=B.length;
  let sab=0, saa=0, sbb=0; for (let i=0;i<A.length;i++){ const p=A[i]-ma, q=B[i]-mb; sab+=p*q; saa+=p*p; sbb+=q*q; } return sab/Math.sqrt(saa*sbb+1e-9); }
function detailMask(orig, res, box, whole){ // soft mask (alpha) of where the model really changed something, faded at the frame borders
  const W=orig.width, H=orig.height, S=Math.min(1, 900/Math.max(W,H)), w=Math.max(8,Math.round(W*S)), h=Math.max(8,Math.round(H*S)), n=w*h;
  const px=c=>{ const t=mk(w,h), x=ctx2(t,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(c,0,0,w,h); return x.getImageData(0,0,w,h).data; };
  const blur=(a,r)=>{ if (r<1) return a; const t=new Float32Array(n), o=new Float32Array(n);
    for (let y=0;y<h;y++){ let s=0; const row=y*w; for (let x=-r;x<=r;x++) s+=a[row+Math.min(w-1,Math.max(0,x))]; for (let x=0;x<w;x++){ t[row+x]=s/(2*r+1); s+=a[row+Math.min(w-1,x+r+1)]-a[row+Math.max(0,x-r)]; } }
    for (let x=0;x<w;x++){ let s=0; for (let y=-r;y<=r;y++) s+=t[Math.min(h-1,Math.max(0,y))*w+x]; for (let y=0;y<h;y++){ o[y*w+x]=s/(2*r+1); s+=t[Math.min(h-1,y+r+1)*w+x]-t[Math.max(0,y-r)*w+x]; } } return o; };
  let m=new Float32Array(n); const A=px(orig), B=px(res); let md=0; for (let i=0;i<n*4;i+=4) md+=Math.abs(A[i]-B[i])+Math.abs(A[i+1]-B[i+1])+Math.abs(A[i+2]-B[i+2]); md/=3*n;
  if (whole) m.fill(1);
  else { let d=new Float32Array(n); for (let i=0;i<n;i++){ const j=4*i; d[i]=Math.max(Math.abs(A[j]-B[j]),Math.abs(A[j+1]-B[j+1]),Math.abs(A[j+2]-B[j+2])); }
    d=blur(d,1); for (let i=0;i<n;i++){ const t=Math.min(1,Math.max(0,(d[i]-6)/16)); m[i]=t*t*(3-2*t); }
    const g=Math.max(2,Math.round(Math.max(w,h)*0.012)); m=blur(m,g); for (let i=0;i<n;i++) m[i]=Math.min(1,m[i]*3); m=blur(m,g); }
  // fade at the frame sides that are inside the picture (a side on the canvas edge needs no fade)
  const e=Math.max(3,Math.round(Math.max(w,h)*0.05)), L=box.x>0.5, T=box.y>0.5, R=box.x+box.w<doc.w-0.5, Bo=box.y+box.h<doc.h-0.5; let cov=0;
  for (let y=0;y<h;y++) for (let x=0;x<w;x++){ let k=1; if (L) k=Math.min(k,x/e); if (R) k=Math.min(k,(w-1-x)/e); if (T) k=Math.min(k,y/e); if (Bo) k=Math.min(k,(h-1-y)/e); k=Math.max(0,Math.min(1,k)); const i=y*w+x; m[i]*=k*k*(3-2*k); cov+=m[i]; }
  const c=mk(w,h), x=ctx2(c), id=x.createImageData(w,h); for (let i=0;i<n;i++){ id.data[4*i]=id.data[4*i+1]=id.data[4*i+2]=255; id.data[4*i+3]=Math.round(m[i]*255); } x.putImageData(id,0,0);
  return {c, cov:cov/n, md}; }
const DETAIL_TPL_DEF=[
  {name:'Сходство лица и причёски с рефа', text:'Увеличь сходство женщины и её причёски на @img1 с @img2.\nРакурс, поза, цвет и освещение должны сохраняться как на @img1, но черты лица и причёска — с @img2.\nВыражение лица как на @img1.\nВолосы красиво лежат, не меняя контура.\nРендер реалистичный, высокое качество текстур кожи и волос.'},
  {name:'Украшения / аксессуар с рефа', text:'Перенеси украшения и аксессуары с @img2 на @img1: форма, материал, количество и детали — как на @img2.\nПоложение, ракурс, свет и цвет сцены — как на @img1. Руки и всё остальное не меняй.\nРендер реалистичный, чёткий металл и камни.'},
  {name:'Руки: анатомия и детали', text:'Исправь анатомию рук на @img1: правильное число пальцев, естественные суставы и ногти. Поза рук, ракурс, свет и цвет — как на @img1.\nРендер реалистичный, высокое качество текстуры кожи.'}];
const detailRecent={ get(){ try{ const v=JSON.parse(localStorage.getItem('proyavka.detail.recent')); if (Array.isArray(v)) return v; }catch(e){} return []; }, set(v){ try{ localStorage.setItem('proyavka.detail.recent', JSON.stringify(v.slice(0,15))); }catch(e){} },
  add(t){ t=String(t||'').trim(); if (!t) return; const l=this.get().filter(x=>x!==t); l.unshift(t); this.set(l); } }; // the last prompts actually run, like AI Edit
const detailTpl={ get(){ try{ const v=JSON.parse(localStorage.getItem('proyavka.detail.tpl')); if (Array.isArray(v)) return v; }catch(e){} return DETAIL_TPL_DEF.slice(); }, set(v){ try{ localStorage.setItem('proyavka.detail.tpl', JSON.stringify(v)); }catch(e){} } };
const DETAIL_MODELS=[['','как в ⚙'],[NB3,'Banana 3'],[NB21,'Banana 2.1'],['bytedance-seed/seedream-5-0-pro','Seedream 5 Pro']];
let detailRefs=[]; // reference pictures (canvases), kept between runs: @img2, @img3…
function refTrim(c){ // a reference without empty transparent margins: the model should not copy a blank background
  const b=contentBBox(c); if (!b || (b.w>=c.width-2 && b.h>=c.height-2)) return c; const q=mk(b.w,b.h); ctx2(q).drawImage(c,b.x,b.y,b.w,b.h,0,0,b.w,b.h); return q; }
function refUnder(c, L, rx, ry){ // a cut-out reference gets what lies under it in the picture (layers below L), instead of an empty background
  const b=contentBBox(c); if (!b) return c; let t=c;
  if (b.w<c.width || b.h<c.height){ t=mk(b.w,b.h); ctx2(t).drawImage(c,b.x,b.y,b.w,b.h,0,0,b.w,b.h); }
  const d=ctx2(t,{willReadFrequently:true}).getImageData(0,0,t.width,t.height).data; let holes=0; for (let i=3;i<d.length;i+=4*7) if (d[i]<250) holes++;
  const i=doc.layers.indexOf(L); if (!holes || i<1) return t;
  const r={x:rx+b.x, y:ry+b.y, w:t.width, h:t.height}, bg=compositeBelow(r, r.w, r.h, i);
  const bd=ctx2(bg,{willReadFrequently:true}).getImageData(0,0,r.w,r.h).data; let filled=0; for (let k=3;k<bd.length;k+=4*7) if (bd[k]>200) filled++;
  if (filled < holes*0.5) return t; // nothing much below — keep the cut-out, the neutral fill does the rest
  const o=mk(r.w,r.h), x=ctx2(o); x.drawImage(bg,0,0); x.drawImage(t,0,0); o._under=true; return o; }
function detailRefAdd(c){ if (!c) return; c=refTrim(c); if (detailRefs.length>=4){ toast('Хватит четырёх рефов — убери лишний ×'); return; } detailRefs.push(c); if (aip && aip.detail) aiBuild(); }
async function detailRefFile(files){ for (const f of files){ try{ const bm=await createImageBitmap(f), c=mk(bm.width,bm.height); ctx2(c).drawImage(bm,0,0); bm.close&&bm.close(); detailRefAdd(c); }catch(e){ toast('Не открылся файл: '+f.name); } } }
function detailRefLayer(){ const L=AL(); if (!L || !L.canvas){ toast('Выбери слой с картинкой'); return; }
  const r = sel ? selBBox() : contentBBox(L.canvas); if (!r || r.w<4 || r.h<4){ toast('Слой пустой'); return; }
  const c=mk(Math.round(r.w),Math.round(r.h)), x=ctx2(c); x.drawImage(L.canvas, Math.round(r.x),Math.round(r.y),c.width,c.height, 0,0,c.width,c.height);
  if (sel){ x.globalCompositeOperation='destination-in'; x.drawImage(sel.mask, Math.round(r.x),Math.round(r.y),c.width,c.height, 0,0,c.width,c.height); }
  const u=refUnder(c, L, Math.round(r.x), Math.round(r.y)); detailRefAdd(u); if (sel) deselect(); toast('Реф @img'+(detailRefs.length+1)+': «'+L.name+'»'+(sel?' (выделенное)':'')+(u._under?' · фон — слои под ним':''),1800); }
function detailReframe(){ const a=aip; if (!a || !a.detail || a.busy) return; if (detailLast) detailLast.words=a.words||'';
  if (a.variants.length && a.layer){ const n=a.vl?a.vl.size:1; aiDone(); toast((n>1?'Варианты остались слоями ('+n+')':'Готовый вариант остался слоем «'+a.layer.name+'»')+' — двигай рамку дальше',2200); } else aiCancel();
  cropOpen({detail:true}); }
function detailRows(box){ const a=aip;
  const row=(label,el)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>'+label+'</label>'; el.style.gridColumn='2 / span 2'; r.append(el); box.append(r); return r; };
  // frame
  if (a.frame){ const fr=document.createElement('div'); fr.className='seg'; const t=document.createElement('span'); t.style.cssText='align-self:center;padding:0 8px;color:var(--muted);font-size:12.5px'; t.textContent=a.frame.w+'×'+a.frame.h+' · '+(detailLast&&detailLast.ratio||'');
    const bt=document.createElement('button'); bt.textContent='▢ Изменить рамку'; bt.title='Вернуться к рамке: сдвинуть, поменять размер или форму. Промпт и рефы сохранятся'; bt.disabled=!!a.busy; bt.onclick=detailReframe; fr.append(t,bt); row('Рамка',fr); }
  // model
  const seg=document.createElement('div'); seg.className='seg'; seg.style.flexWrap='wrap'; const g=edProv()==='google';
  for (const [id,t] of DETAIL_MODELS){ const b=document.createElement('button'); b.textContent=t; const cur=genCfg.detailModel||''; b.classList.toggle('on', id===cur);
    if (g && id){ b.disabled=true; b.title='С ключом Google работает только Nano Banana — выбери OpenRouter в ⚙'; }
    b.onclick=()=>{ genCfg.detailModel=id; genSave(); if (a.frame){ a.sub=detailSub(a.frame); a.hint=detailHint(a.frame); } aiBuild(); }; seg.append(b); }
  row('Модель',seg);
  // answer resolution
  const rs=document.createElement('div'); rs.className='seg';
  for (const [id,t] of DETAIL_RES){ const b=document.createElement('button'); b.textContent=t; b.classList.toggle('on', id===(genCfg.detailRes||''));
    b.title = id ? 'Ответ модели '+id+' по длинной стороне' : 'На ступень крупнее рамки: до 1200 px — 2K, больше — 4K';
    b.onclick=()=>{ genCfg.detailRes=id; genSave(); if (a.frame){ a.sub=detailSub(a.frame); a.hint=detailHint(a.frame); } aiBuild(); }; rs.append(b); }
  row('Разрешение',rs);
  // references
  const rf=document.createElement('div'); rf.className='drefs';
  detailRefs.forEach((c,i)=>{ const d=document.createElement('div'); d.className='dref'; const t=mk(52,52), k=Math.min(52/c.width,52/c.height); t.width=Math.max(1,Math.round(c.width*k)); t.height=Math.max(1,Math.round(c.height*k)); ctx2(t).drawImage(c,0,0,t.width,t.height);
    const lb=document.createElement('b'); lb.textContent='@img'+(i+2); const x=document.createElement('button'); x.textContent='×'; x.title='Убрать реф'; x.onclick=()=>{ detailRefs.splice(i,1); aiBuild(); }; d.append(t,lb,x); rf.append(d); });
  const bf=document.createElement('button'); bf.textContent='+ Файл'; bf.onclick=()=>{ const i=document.createElement('input'); i.type='file'; i.accept='image/*'; i.multiple=true; i.onchange=()=>detailRefFile([...i.files]); i.click(); };
  const bl=document.createElement('button'); bl.textContent='+ Слой'; bl.title='Активный слой (или выделенное на нём) — например, ассет героини, положенный скрытым слоем'; bl.onclick=detailRefLayer;
  const br=document.createElement('button'); br.textContent='+ Из рефов'; br.className='fromrefs'; br.title='Из окна рефов документа';
  br.onclick=e=>{ const list=refsOf(); if (!list.length){ toast('В окне рефов пусто — кнопка с картинками вверху справа'); refToggle(true); return; }
    const m=$('#lyCtx'); m.textContent=''; const hd=document.createElement('div'); hd.className='aih'; hd.textContent='Рефы документа'; m.append(hd);
    list.forEach((r,i)=>{ const b=document.createElement('button'); b.innerHTML='<span></span><small></small>'; b.firstChild.textContent=r.name||('Реф '+(i+1)); b.lastChild.textContent=r.w+'×'+r.h; b.onclick=()=>{ m.hidden=true; refToDetail(i); }; m.append(b); });
    closePops('lyCtx'); m.hidden=false; const rr=m.getBoundingClientRect(); m.style.left=Math.min(e.clientX, innerWidth-rr.width-8)+'px'; m.style.top=Math.min(e.clientY, innerHeight-rr.height-8)+'px'; };
  rf.append(bf,bl,br); row('Рефы',rf);
  // templates
  const tp=document.createElement('div'); tp.className='dtpl'; const list=detailTpl.get(), selT=document.createElement('select');
  selT.innerHTML='<option value="">Шаблон промпта…</option>'+list.map((t,i)=>'<option value="'+i+'"></option>').join(''); list.forEach((t,i)=>{ selT.options[i+1].textContent=t.name; });
  const i0=list.findIndex(t=>t.text===a.words); if (i0>=0) selT.value=String(i0);
  selT.onchange=()=>{ const t=list[+selT.value]; if (t){ a.words=t.text; aiBuild(); } };
  const sv=document.createElement('button'); sv.textContent='Сохранить'; sv.title='Сохранить текст как шаблон';
  sv.onclick=()=>{ if (!a.words.trim()){ toast('Сначала напиши промпт'); return; } const cur=list[+selT.value];
    const d=dialog('<h3>Сохранить шаблон</h3><p>То же название — шаблон перезапишется.</p><input id="dtN" type="text" style="width:100%;height:40px;box-sizing:border-box">', [['Отмена',null],['Сохранить', dd=>{ const n=dd.querySelector('#dtN').value.trim(); if (!n) return false;
      const j=list.findIndex(t=>t.name===n); if (j>=0) list[j].text=a.words; else list.push({name:n, text:a.words}); detailTpl.set(list); toast('Шаблон «'+n+'» сохранён',1500); aiBuild(); }, true]]);
    const inp=d.querySelector('#dtN'); inp.value=cur ? cur.name : a.words.trim().split('\n')[0].slice(0,40); setTimeout(()=>{ inp.focus(); inp.select(); },50); };
  const dl=document.createElement('button'); dl.textContent='×'; dl.title='Удалить выбранный шаблон'; dl.onclick=()=>{ const j=+selT.value; if (!selT.value || !list[j]) return; const n=list[j].name; list.splice(j,1); detailTpl.set(list); toast('Шаблон «'+n+'» удалён',1500); aiBuild(); };
  tp.append(selT,sv,dl); row('Шаблоны',tp);
  const rec=detailRecent.get(); if (rec.length){ const rc=document.createElement('div'); rc.className='dtpl'; const sr=document.createElement('select');
    sr.innerHTML='<option value="">Недавние промпты ('+rec.length+')…</option>'; rec.forEach((t,i)=>{ const o=document.createElement('option'); o.value=i; o.textContent=t.replace(/\s+/g,' ').slice(0,90)+(t.length>90?'…':''); o.title=t; sr.append(o); });
    sr.onchange=()=>{ const t=rec[+sr.value]; if (sr.value==='' || t==null) return; a.words=t; if (detailLast) detailLast.words=t; aiBuild(); };
    const cl=document.createElement('button'); cl.textContent='×'; cl.title='Очистить список недавних'; cl.onclick=()=>{ detailRecent.set([]); aiBuild(); };
    rc.append(sr,cl); row('Недавние',rc); }
  const h=document.createElement('div'); h.className='gh'; h.textContent='В тексте: @img1 — кусок в рамке, @img2… — рефы по порядку. Реф можно вставить из буфера (Ctrl+V). Ctrl+Enter — запустить.'; box.append(h); }
function detailRun(c){
  const r={x:Math.round(c.x), y:Math.round(c.y), w:Math.round(c.w), h:Math.round(c.h)}; detailClamp(r); r.x=Math.round(r.x); r.y=Math.round(r.y); r.w=Math.round(r.w); r.h=Math.round(r.h);
  detailLast={x:r.x, y:r.y, w:r.w, h:r.h, ratio:c.ratio, flip:c.flip, dw:doc.w, dh:doc.h, words:(detailLast&&detailLast.words)||''};
  const orig=regionImage(r, r.w, r.h), whole={on: genCfg.detailMaskMode!=='auto', auto:false}, masks=new Map();
  aiOpen({ title:'Доводка', detail:true, perVariant:true, frame:r, multiline:true, words:(detailLast.words||''), sub:detailSub(r), askWords:'Что сделать в рамке', placeholder:'пусто — просто прорисовать детальнее. Можно по-русски, с @img1 / @img2', layerName:'Доводка',
    hint:detailHint(r),
    rows:detailRows, insertAt:()=>doc.layers.length, doneMsg:'Доводка — отдельный слой с маской: маску можно докрасить кистью',
    run: async words=>{ const a0=aip; detailLast.words=words; detailRecent.add(words); if (whole.auto) whole.on = !words && !detailRefs.length; const refs=detailRefs.slice(), model=edProv()==='google' ? '' : (genCfg.detailModel||'');
      const keep='Keep exactly the same framing, composition, position and scale as @img1; do not zoom, crop, shift, rotate or reframe. The output is the edited @img1 at the same framing.';
      let ask;
      if (refs.length){ // short and direct, like a Magnific template: the user's words carry the edit; we only say which picture is which
        const legend='Image 1 (@img1) is the picture to edit. '+refs.map((_,i)=>'Image '+(i+2)+' (@img'+(i+2)+')').join(', ')+(refs.length>1?' are references':' is a reference')+' for appearance only — take faces, hair, jewellery and details from '+(refs.length>1?'them':'it')+', never '+(refs.length>1?'their':'its')+' framing, pose, crop or background.';
        const t=words || (detailTpl.get().find(x=>/Сходство лица/.test(x.name))||DETAIL_TPL_DEF[0]).text; ask=legend+'\n\n'+t+'\n\nOutput: @img1 with these changes, same framing and size.'; }
      else ask='This image (@img1) is a crop from a larger illustration. '+(words ? 'Edit it:\n'+words+'\n' : 'Enhance it into a sharper, more detailed, higher-quality version: redraw every surface with fine detail — crisp facial features, eyes and lashes, skin texture, individual hair strands, fabric weave and folds, material and metal detail; remove blur, mush and AI artefacts; clean edges. Same content, as a finished high-end render. ')+keep+' Keep the same lighting, colour palette and art style. Change only what is asked; everything else stays as it is.';
      const bg=(()=>{ const t=mk(1,1), x=ctx2(t,{willReadFrequently:true}); x.drawImage(orig,0,0,1,1); const d=x.getImageData(0,0,1,1).data; return 'rgb('+d[0]+','+d[1]+','+d[2]+')'; })(); // transparent parts of a reference: the crop's own average colour, not a white studio backdrop the model would copy
      let out=await orRequest(orig, ask, 1, {res:detailRes(r), refsKeep:refs, model, refBg:bg}), cost=out.cost||0;
      let bms=out.bitmaps.map(b=>expandAlign(orig, b, {x:0,y:0,w:r.w,h:r.h}).c), warn='';
      if (refs.length && bms.length && detailSame(orig, bms[0])<0.45 && !a0.cancelled){ // the model redrew the reference instead of editing the crop: one more try, the crop goes last and is named so
        a0.busy='модель взяла кадр рефа — пробую ещё раз…'; aiBuild();
        const ask2='The LAST attached image is the picture to edit — a crop from a larger illustration; keep its framing, pose, size and background exactly. '+(refs.length>1?'The other images are references':'The first image is a reference')+' for appearance only (face, hair, jewellery, details): never copy '+(refs.length>1?'their':'its')+' framing, crop or background.\n\n'+(words||'Make the person and details match the reference.').replace(/@img1/g,'the last image').replace(/@img(\d)/g,(m,n)=>'reference '+(n-1))+'\n\nOutput: the last image with these changes, same framing and size.';
        const o2=await orRequest(orig, ask2, 1, {res:detailRes(r), refsKeep:refs, model, refBg:bg, targetLast:true}); cost+=o2.cost||0;
        const b2=o2.bitmaps.map(b=>expandAlign(orig, b, {x:0,y:0,w:r.w,h:r.h}).c);
        if (b2.length && detailSame(orig,b2[0])>=0.45){ bms=b2; warn='Первый ответ был кадром рефа — оставила второй, исправленный'; } else { bms=b2.length?b2:bms; warn='Модель дважды нарисовала кадр рефа вместо правки — попробуй другую модель или обрежь реф до нужного (лицо / украшение)'; } }
      return {bitmaps: bms, cost, warn}; },
    apply:(ctx,v)=>{ ctx.drawImage(v, r.x, r.y, r.w, r.h); const a=aip, L=a&&a.layer; if (!L) return;
      let mm=masks.get(v); if (!mm){ mm={}; masks.set(v,mm); } if (!mm[whole.on]) mm[whole.on]=detailMask(orig, v, r, whole.on);
      const m=mm[whole.on]; if (!L.mask) L.mask=newMask(L); const mx=L.mask.ctx; mx.clearRect(0,0,doc.w,doc.h); mx.imageSmoothingQuality='high'; mx.drawImage(m.c, r.x, r.y, r.w, r.h); L.mask.enabled=true;
      if (m.md<1.5) toast('Модель вернула почти копию куска (разница '+m.md.toFixed(1)+' из 255) — попробуй другую модель или добавь слова, что улучшить',3600); else if (!whole.on && m.cov<0.004) toast('Модель почти ничего не поменяла — попробуй слова поконкретнее или «Вся рамка»',3000); },
    extra:()=>[whole.on ? '◐ Авто-маска' : '▢ Вся рамка', ()=>{ whole.on=!whole.on; genCfg.detailMaskMode=whole.on?'whole':'auto'; genSave(); aiPick(aip.idx); }, whole.on ? 'Маска только там, где модель что-то поменяла' : 'Показать весь перерисованный кусок (мягкие края)'] });
}
function cropOverlay(ox){ const c=crop, m=viewM(), T=(x,y)=>[m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];
  const q=[T(c.x,c.y),T(c.x+c.w,c.y),T(c.x+c.w,c.y+c.h),T(c.x,c.y+c.h)];
  ox.save(); ox.beginPath(); ox.rect(0,0,oc.width,oc.height); ox.moveTo(...q[0]); ox.lineTo(...q[3]); ox.lineTo(...q[2]); ox.lineTo(...q[1]); ox.closePath(); ox.fillStyle='rgba(10,11,13,.55)'; ox.fill('evenodd'); ox.restore();
  ox.beginPath(); q.forEach((p,i)=>i?ox.lineTo(...p):ox.moveTo(...p)); ox.closePath(); ox.lineWidth=1.5; ox.strokeStyle='#fff'; ox.stroke();
  ox.beginPath(); for (const t of [1/3,2/3]){ ox.moveTo(...T(c.x+c.w*t,c.y)); ox.lineTo(...T(c.x+c.w*t,c.y+c.h)); ox.moveTo(...T(c.x,c.y+c.h*t)); ox.lineTo(...T(c.x+c.w,c.y+c.h*t)); } ox.lineWidth=0.8; ox.strokeStyle='rgba(255,255,255,.45)'; ox.stroke();
  for (const h of cropHandles()){ ox.beginPath(); ox.rect(h.s[0]-4,h.s[1]-4,8,8); ox.fillStyle='#fff'; ox.fill(); ox.lineWidth=1; ox.strokeStyle='#111'; ox.stroke(); } }

/* ---- Canvas size ---- */
function canvasSizeDialog(){
  if (!doc || panelBusy('потом меняй размер холста')) return;
  const d=dialog(`<h3>Размер холста</h3><p>Сейчас ${doc.w}×${doc.h} px. Картинка не масштабируется — холст обрезается или растёт вокруг неё.</p>
    <div class="dims"><label>Ширина <input id="csW" type="number" min="1" value="${doc.w}"></label><label>Высота <input id="csH" type="number" min="1" value="${doc.h}"></label>
    </div><label class="chk" style="display:flex;gap:8px;align-items:center;margin:8px 0 4px"><input id="csRel" type="checkbox"> Относительно — сколько добавить (минус — срезать)</label>
    <div style="display:flex;gap:16px;align-items:center;margin:10px 0"><div><div style="font-size:12.5px;color:var(--muted);margin:0 0 6px">Привязка</div><div id="csAnc" class="anc"></div></div>
    <div class="row" style="flex:1;flex-direction:column;align-items:stretch;gap:6px"><label style="width:auto">Цвет нового поля (нижний слой)</label><select id="csFill" style="height:38px;min-height:38px"><option value="">прозрачный</option><option value="#ffffff">белый</option><option value="#000000">чёрный</option><option value="fg">основной цвет</option><option value="bg">фоновый цвет</option></select></div></div>`,
    [['Отмена',null],['OK', dd=>{ const rel=dd.querySelector('#csRel').checked; let w=+dd.querySelector('#csW').value||0, h=+dd.querySelector('#csH').value||0; if (rel){ w+=doc.w; h+=doc.h; }
      if (w<1||h<1){ toast('Размер должен быть больше нуля'); return false; } const [ax,ay]=anc; const rx=Math.round((doc.w-w)*ax/2), ry=Math.round((doc.h-h)*ay/2);
      const f=dd.querySelector('#csFill').value, fill = f==='fg' ? S.color : f==='bg' ? (S.bgColor||'#fff') : (f||null);
      if (canvasReframe(rx,ry,w,h,fill)) toast('Холст '+w+'×'+h,1400); }, true]]);
  let anc=[1,1]; const g=d.querySelector('#csAnc');
  for (let j=0;j<3;j++) for (let i=0;i<3;i++){ const b=document.createElement('button'); b.dataset.i=i; b.dataset.j=j; b.onclick=()=>{ anc=[i,j]; g.querySelectorAll('button').forEach(x=>x.classList.toggle('on', +x.dataset.i===i && +x.dataset.j===j)); }; b.classList.toggle('on', i===1&&j===1); g.append(b); }
  d.querySelector('#csRel').onchange=e=>{ const on=e.target.checked; d.querySelector('#csW').value=on?0:doc.w; d.querySelector('#csH').value=on?0:doc.h; };
}

/* ---- Image size: resampling with detail preservation ---- */
const RSGL={};
function rsGL(){ // separable Lanczos-3 on the GPU (premultiplied alpha), any scale; float intermediate where available
  if (RSGL.gl && !RSGL.gl.isContextLost()) return RSGL;
  const c=document.createElement('canvas'); c.width=c.height=1; const gl=c.getContext('webgl2',{premultipliedAlpha:true, preserveDrawingBuffer:true, antialias:false, alpha:true, depth:false, stencil:false});
  if (!gl) return null; const fl=!!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
  const sh=(t,s)=>{ const o=gl.createShader(t); gl.shaderSource(o,s); gl.compileShader(o); if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const pr=gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.0,1.0); }`));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D src; uniform int dir; uniform float scale; uniform ivec2 srcSize; uniform int flip; uniform float outH; out vec4 o;
float lz(float x){ x=abs(x); if (x<1e-5) return 1.0; if (x>=3.0) return 0.0; float a=3.14159265*x; return 3.0*sin(a)*sin(a/3.0)/(a*a); }
void main(){ vec2 f=gl_FragCoord.xy; if (flip==1) f.y=outH-f.y;
  float pos = dir==0 ? f.x : f.y; float s=(pos)/scale-0.5; float k=min(1.0,scale), sup=3.0/k;
  int i0=int(floor(s-sup))+1, i1=int(floor(s+sup)); vec4 acc=vec4(0.0); float ws=0.0; int n = dir==0 ? srcSize.x : srcSize.y; int other = dir==0 ? int(f.y) : int(f.x);
  for (int i=i0;i<=i1;i++){ if (i-i0>96) break; float w=lz((float(i)-s)*k); int ii=clamp(i,0,n-1); vec4 t = dir==0 ? texelFetch(src, ivec2(ii,other), 0) : texelFetch(src, ivec2(other,ii), 0); acc+=w*t; ws+=w; }
  o=clamp(acc/ws, 0.0, 1.0); o.rgb=min(o.rgb, vec3(o.a)); }`));
  gl.linkProgram(pr); if (!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  const vb=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,vb); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  Object.assign(RSGL,{gl,c,pr,fl,vb,max:gl.getParameter(gl.MAX_TEXTURE_SIZE)}); return RSGL;
}
function lanczosResize(src, W, H){ // canvas → new canvas W×H
  const G=rsGL(); if (!G || Math.max(W,H,src.width,src.height)>G.max){ const c=mk(W,H), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(src,0,0,W,H); return c; }
  const gl=G.gl; gl.useProgram(G.pr); const lp=gl.getAttribLocation(G.pr,'p'); gl.bindBuffer(gl.ARRAY_BUFFER,G.vb); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp,2,gl.FLOAT,false,0,0);
  const t0=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t0); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
  for (const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);
  // pass 1: horizontal into a texture W×H0
  const t1=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t1); if (G.fl) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,W,src.height,0,gl.RGBA,gl.HALF_FLOAT,null); else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,W,src.height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  for (const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);
  const fb=gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER,fb); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t1,0);
  gl.viewport(0,0,W,src.height); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,t0);
  const U=n=>gl.getUniformLocation(G.pr,n); gl.uniform1i(U('src'),0); gl.uniform1i(U('dir'),0); gl.uniform1f(U('scale'),W/src.width); gl.uniform2i(U('srcSize'),src.width,src.height); gl.uniform1i(U('flip'),0); gl.uniform1f(U('outH'),src.height);
  gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  // pass 2: vertical onto the canvas (flipped: the canvas' first row is at the bottom)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null); G.c.width=W; G.c.height=H; gl.viewport(0,0,W,H); gl.bindTexture(gl.TEXTURE_2D,t1);
  gl.uniform1i(U('dir'),1); gl.uniform1f(U('scale'),H/src.height); gl.uniform2i(U('srcSize'),W,src.height); gl.uniform1i(U('flip'),1); gl.uniform1f(U('outH'),H);
  gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  const out=mk(W,H); ctx2(out).drawImage(G.c,0,0); gl.deleteTexture(t0); gl.deleteTexture(t1); gl.deleteFramebuffer(fb); G.c.width=G.c.height=1; return out;
}
async function aiUpscale(src, W, H, onStep){ // RGB through Real-ESRGAN on the PC (Automatic1111), alpha by Lanczos
  const f=W/src.width, rgb=mk(src.width,src.height), x=ctx2(rgb); x.fillStyle='#808080'; x.fillRect(0,0,rgb.width,rgb.height); x.drawImage(src,0,0);
  let ups=[]; try{ ups=(await (await sdFetch('/sdapi/v1/upscalers',{},15000)).json()).map(u=>u.name); }catch(e){}
  const name=['R-ESRGAN 4x+','4x-UltraSharp','ESRGAN_4x','R-ESRGAN General 4xV3'].find(n=>ups.includes(n)) || ups.find(n=>/ESRGAN|SwinIR|DAT/i.test(n)); if (!name) throw new Error('в Automatic1111 нет ИИ-апскейлера');
  if (onStep) onStep('ИИ-увеличение на компьютере ('+name+')…');
  const b64=rgb.toDataURL('image/png').split(',')[1];
  const r=await (await sdFetch('/sdapi/v1/extra-single-image',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({image:b64, resize_mode:0, upscaling_resize:Math.min(8,f*1.0001), upscaler_1:name, show_extras_results:true})}, 900000)).json();
  if (!r.image) throw new Error(r.detail||r.error||'апскейлер не вернул картинку');
  const im=await createImageBitmap(await (await fetch('data:image/png;base64,'+r.image)).blob());
  const out=mk(W,H), ox=ctx2(out); ox.imageSmoothingQuality='high'; ox.drawImage(im,0,0,W,H); im.close&&im.close();
  // alpha: Lanczos of the original alpha
  const a=lanczosResize(src,W,H); ox.globalCompositeOperation='destination-in'; ox.drawImage(a,0,0); ox.globalCompositeOperation='source-over';
  return out;
}
function resampleCanvas(src, W, H, method){
  if (method==='nearest'){ const c=mk(W,H), x=ctx2(c); x.imageSmoothingEnabled=false; x.drawImage(src,0,0,W,H); return c; }
  if (method==='bicubic'){ const c=mk(W,H), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(src,0,0,W,H); return c; }
  return lanczosResize(src,W,H); // 'detail' and 'sharper'
}
async function imageResize(W, H, dpi, method){
  W=Math.max(1,Math.round(W)); H=Math.max(1,Math.round(H)); const W0=doc.w, H0=doc.h;
  if (W===W0 && H===H0){ if (dpi && dpi!==doc.dpi){ const o=doc.dpi; doc.dpi=dpi; pushHist({undo(){ doc.dpi=o; }, redo(){ doc.dpi=dpi; }}); markDirty(); toast('Разрешение '+dpi+' ppi',1200); } return; }
  if (W*H>(IS_DESK?160e6:48e6)){ toast('Слишком большой размер'+(IS_DESK?'':' для iPad')); return; }
  if (lift) objDone(true);
  const up=W*H>W0*H0, m = method==='auto' ? (up ? (genCfg.sdUrl && await pcML() ? 'ai' : 'detail') : 'sharper') : method;
  const items=[]; for (const L of doc.layers){ if (L.canvas && !isGroup(L) && L.kind!=='adj') items.push([L,'c']); if (L.mask && L.mask.canvas) items.push([L,'m']); }
  const keep=items.map(([L,k])=>{ const c=k==='c'?L.canvas:L.mask.canvas, q=mk(c.width,c.height); ctx2(q).drawImage(c,0,0); return q; });
  const made=[]; let aiFail=null;
  try{
    for (let i=0;i<items.length;i++){ const [L,k]=items[i], src=keep[i];
      if (L.smart && k==='c'){ made.push(null); continue; } // №109: a smart object is drawn again from its original at the new size
      busy(true,'Меняю размер: '+L.name+(k==='m'?' (маска)':'')+' · '+(i+1)+' из '+items.length+'…'); await nextFrame();
      let out=null;
      if (m==='ai' && k==='c' && !aiFail){ const b=aeMaskBounds(aeM(src,{x:0,y:0,w:W0,h:H0}));
        if (b){ try{ const kx=W/W0, ky=H/H0, piece=mk(b.w,b.h); ctx2(piece).drawImage(src,b.x,b.y,b.w,b.h,0,0,b.w,b.h);
            const big=await aiUpscale(piece, Math.round(b.w*kx), Math.round(b.h*ky), t=>busy(true,t+' · '+L.name)); out=mk(W,H); ctx2(out).drawImage(big, Math.round(b.x*kx), Math.round(b.y*ky)); }
          catch(e){ aiFail=e; console.warn('ai upscale', e); } }
        else out=mk(W,H); }
      made.push(out || resampleCanvas(src, W, H, m==='ai' ? 'detail' : m));
    }
  }catch(e){ busy(false); toast('Размер не изменился: '+e.message,4000); return; }
  busy(false);
  const o={dpi:doc.dpi||72}, dpi1=dpi||doc.dpi||72;
  const apply=list=>{ items.forEach(([L,k],i)=>{ const c=k==='c'?L.canvas:L.mask.canvas, s=list[i]; if (!s){ c.width=W; c.height=H; return; } c.width=s.width; c.height=s.height; ctx2(c).drawImage(s,0,0); }); };
  const smarts=doc.layers.filter(L=>L.smart).map(L=>[L, L.smart, {src:L.smart.src, M:smartMat([W/W0,0,0,H/H0,0,0], L.smart.M)}]);
  const red=()=>{ apply(made); for (const [L,,n] of smarts){ L.smart=n; smartRender(L); } doc.dpi=dpi1; reframeFix(W,H); }, und=()=>{ apply(keep); for (const [L,o] of smarts) L.smart=o; doc.dpi=o.dpi; reframeFix(W0,H0); };
  red(); pushHist({undo:und, redo:red, bytes:(W0*H0+W*H)*4*items.length/2});
  toast('Размер '+W+'×'+H+(aiFail?' · ИИ не сработал ('+aiFail.message+'), увеличено Lanczos':m==='ai'?' · ИИ-увеличение':''),aiFail?5000:1800);
}
function imageSizeDialog(){
  if (!doc || panelBusy('потом меняй размер')) return;
  const dpi0=doc.dpi||72, pc=!!genCfg.sdUrl;
  const d=dialog(`<h3>Размер изображения</h3><p>Сейчас ${doc.w}×${doc.h} px · ${dpi0} ppi.</p>
    <div class="dims"><label>Ширина, px <input id="isW" type="number" min="1" value="${doc.w}"></label><label>Высота, px <input id="isH" type="number" min="1" value="${doc.h}"></label><label>Разрешение, ppi <input id="isD" type="number" min="1" value="${dpi0}"></label></div>
    <div class="seg" id="isPct" style="margin:8px 0;flex-wrap:wrap"><button data-k="0.5">50%</button><button data-k="1">100%</button><button data-k="1.5">150%</button><button data-k="2">200%</button><button data-k="3">300%</button><button data-k="4">400%</button></div>
    <label class="chk" style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" id="isLink" checked> Сохранять пропорции</label>
    <label class="chk" style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" id="isRes" checked> Менять пиксели (иначе меняется только разрешение для печати)</label>
    <div class="row" style="margin:8px 0"><label>Метод</label><select id="isM" style="flex:1;min-width:0">
      <option value="auto">Автоматически</option>
      <option value="ai" ${pc?'':'disabled'}>Сохранение деталей · ИИ на компьютере (увеличение)</option>
      <option value="detail">Сохранение деталей · Lanczos</option>
      <option value="bicubic">Бикубическая (плавные градиенты)</option>
      <option value="sharper">Бикубическая, чётче (уменьшение)</option>
      <option value="nearest">По соседним пикселям (чёткие края)</option></select></div>
    <p class="gh" id="isInfo" style="margin:6px 0 0"></p>`,
    [['Отмена',null],['OK', dd=>{ const W=+dd.querySelector('#isW').value, H=+dd.querySelector('#isH').value, D=+dd.querySelector('#isD').value||dpi0;
      if (!dd.querySelector('#isRes').checked){ imageResize(doc.w, doc.h, D, 'auto'); return; } setTimeout(()=>imageResize(W,H,D,dd.querySelector('#isM').value),30); }, true]]);
  const w=d.querySelector('#isW'), h=d.querySelector('#isH'), D=d.querySelector('#isD'), link=d.querySelector('#isLink'), res=d.querySelector('#isRes'), info=d.querySelector('#isInfo'), M=d.querySelector('#isM');
  const upd=()=>{ const cm=v=>(v/(+D.value||dpi0)*2.54).toFixed(1); info.textContent='Отпечаток: '+cm(+w.value)+' × '+cm(+h.value)+' см · '+(((+w.value)*(+h.value)*4)/1048576).toFixed(0)+' МБ на слой'+((+w.value)>doc.w && M.value==='auto' ? (pc?' · увеличение пойдёт через ИИ на компьютере':' · увеличение — Lanczos (ИИ — когда подключён компьютер)') : ''); };
  w.oninput=()=>{ if (link.checked) h.value=Math.max(1,Math.round(+w.value*doc.h/doc.w)); upd(); };
  h.oninput=()=>{ if (link.checked) w.value=Math.max(1,Math.round(+h.value*doc.w/doc.h)); upd(); };
  D.oninput=()=>{ if (!res.checked) upd(); else upd(); }; M.onchange=upd;
  res.onchange=()=>{ w.disabled=h.disabled=!res.checked; if (!res.checked){ w.value=doc.w; h.value=doc.h; } upd(); };
  d.querySelectorAll('#isPct button').forEach(b=>b.onclick=()=>{ const k=+b.dataset.k; w.value=Math.round(doc.w*k); h.value=Math.round(doc.h*k); upd(); });
  upd();
}

/* keyboard */
/* Keys follow Photoshop (Windows; ⌘ works for Ctrl on a Mac keyboard). Letters are read from the physical key (e.code),
   so they work in the Russian layout too, like in Photoshop. */
const PS_GROUPS={ w:['wand','tap'], j:['spot','remove','heal','patch'], o:['dodge','burn','sponge'] };
let psLast={w:'wand', j:'spot', o:'dodge'}; try{ Object.assign(psLast, JSON.parse(localStorage.getItem('proyavka.psLast')||'{}')); }catch(e){}
let digitT=0, digitV='';
document.addEventListener('keydown', e=>{
  if (e.target.matches && e.target.matches('input,select,textarea')) return;
  if (homeOn){ const C=e.code||''; if ((e.metaKey||e.ctrlKey) && !acctNeedsLogin() && !document.querySelector('.scrim') && (C==='KeyN'||C==='KeyO')){ e.preventDefault(); if (C==='KeyN') newDocDialog(); else openDialog(); } return; }
  if (e.getModifierState){ const c=e.getModifierState('CapsLock'); if (c!==capsOn){ capsOn=c; updateCursor(); } }
  if (e.key===' '){ e.preventDefault(); if(!spaceDown){ spaceDown=true; updateCursor(); } return; }
  if (e.key==='Alt'){ e.preventDefault(); altDown=true; updateCursor(); rectMods(); renderOverlay(); if (sel) selShy(true); lyAlt(true); return; }
  if (e.key==='Control' || (!IS_DESK && e.key==='Meta')){ if (!ctrlDown){ ctrlDown=true; updateCursor(); requestOverlay(); } return; }
  if (e.key==='Shift'){ if (!shiftDown){ shiftDown=true; updateCursor(); rectMods(true); if (sel) selShy(true); } return; }
  const k=e.key.toLowerCase(), mod=e.metaKey||e.ctrlKey, C=e.code||'';
  const L = C.startsWith('Key') ? C.slice(3).toLowerCase() : C.startsWith('Digit') ? C.slice(5) : C.startsWith('Numpad') && /\d$/.test(C) ? C.slice(-1) : k;
  if (crop){ if (k==='enter'){ e.preventDefault(); cropApply(); return; } if (k==='escape'){ e.preventDefault(); cropClose(); return; } if (!mod && L!=='h' && L!=='z' && L!=='r') return; }
  if (pup && !mod && /^[a-oq-z]$/.test(L) && L!=='h' && !e.repeat){ pupApply(); } // №189: a tool key applies the puppet and takes the tool
  if (pup){ e.preventDefault(); if (k==='enter') pupApply(); else if (k==='escape') pupClose(); else if ((k==='delete'||k==='backspace') && pup.selPin>=0) pupDelPin(pup.selPin); else if (mod && L==='z') toast('В марионетке: убери булавку или нажми «Сбросить»',1600); return; }
  const st=()=>stage.getBoundingClientRect(), need=()=>{ if (!doc) return false; return settle(); };
  if (mod){
    const go=f=>{ e.preventDefault(); f(); };
    if (L==='0') return go(()=>{ if (e.altKey){ const r=st(); zoomAt(r.width/2,r.height/2,1/view.s); } else fitView(); });
    if (L==='1') return go(()=>{ const r=st(); zoomAt(r.width/2,r.height/2,1/view.s); });
    if (C==='Equal'||C==='NumpadAdd'||k==='='||k==='+') return go(()=>{ const r=st(); zoomAt(r.width/2,r.height/2,psZoomStep(1)/view.s); });
    if (C==='Minus'||C==='NumpadSubtract'||k==='-') return go(()=>{ const r=st(); zoomAt(r.width/2,r.height/2,psZoomStep(-1)/view.s); });
    if (L==='z') return go(()=> e.shiftKey ? redo() : undo());
    if (k==='tab') return go(()=>tabNext(e.shiftKey?-1:1));
    if ((L==='w' && IS_ELECTRON) || C==='F4') return go(()=>tabClose());
    if (L==='o') return go(()=>openDialog());
    if (L==='n' && !e.shiftKey) return go(()=>newDocDialog());
    if (!doc) return;
    if (L==='d') return go(()=> e.shiftKey ? reselect() : deselect());
    if (L==='a') return go(()=>{ if (need()) applySelPoly([[0,0],[doc.w,0],[doc.w,doc.h],[0,doc.h]]); });
    if (L==='i' && e.altKey) return go(()=>imageSizeDialog());
    if (L==='i') return go(()=>{ if (!need()) return; if (e.shiftKey){ if (sel) invertSel(); } else if (AL().mask && doc.editMask) invertMask(); else invertPixels(); });
    if (L==='g') return go(()=>{ if (!need()) return; if (e.altKey) toggleClip(); else if (e.shiftKey) ungroup(); else makeGroup(); });
    if (L==='j') return go(()=>{ if (!need()) return; if (e.shiftKey){ if (sel) selCutToLayer(); else toast('Сначала выдели, что вырезать'); } else sel ? selCopyToLayer() : dupLayer(); });
    if (L==='s' && e.altKey && e.shiftKey) return go(()=>deliverDialog());
    if (L==='s' && e.altKey) return go(()=>catsQuick()); // №161
    if (L==='s') return go(()=>{ if (doc && doc.pc && !e.shiftKey && !doc.fileHandle) return catsSave(); if (IS_DESK && window.showSaveFilePicker && !nativeApp) return saveAsDesk(!e.shiftKey); saveFile.again=!e.shiftKey; exportImg('psd').finally(()=>{ saveFile.again=false; }); });
    if (L==='t') return go(()=>setTool('transform'));
    if (L==='c' && e.altKey) return go(()=>canvasSizeDialog());
    if (L==='c') return go(()=>copySel(e.shiftKey));
    if (L==='e') return go(()=>{ if (!need()) return; if (e.shiftKey && e.altKey) stampVisible(); else if (e.shiftKey) mergeVisible(); else mergeDown(); });
    if (L==='n' && e.shiftKey) return go(()=>{ if (need()) $('#lyAdd').click(); });
    if (L==='m' || L==='l' || L==='u' || L==='b') return go(()=>{ if (need()) addAdj({m:'curves', l:'levels', u:'hue', b:'balance'}[L]); });
    if (L==='r' && e.altKey) return go(()=>{ if (sel) edgeOpen(); else toast('Сначала выдели — «Выделение и маска» уточняет край выделения'); });
    if (L==='r') return go(()=>rulersToggle());
    if (L==='x' && e.shiftKey) return go(()=>{ if (need()) setTool('liquify'); });
    if (L==='x' && !e.altKey) return go(()=>{ if (need()) selCut(); }); // №151
    if (C==='BracketRight'||C==='BracketLeft') return go(()=>{ if (!need()) return; const d=C==='BracketRight'?1:-1; if (e.shiftKey){ for (let i=0;i<doc.layers.length;i++){ const a=doc.active; moveLayer(d); if (doc.active===a) break; } } else moveLayer(d); });
    if (k==='backspace'||k==='delete') return go(()=>{ if (need()) fillWith(S.bgColor||'#ffffff'); });
    return;
  }
  if (!doc) return;
  if (e.altKey && (C==='BracketRight'||C==='BracketLeft')){ e.preventDefault(); doc.active=clamp(doc.active+(C==='BracketRight'?1:-1),0,doc.layers.length-1); doc.editMask=false; layersChanged(); toast(AL().name,900); return; }
  if (e.altKey && (k==='backspace'||k==='delete')){ e.preventDefault(); if (need()) fillWith(S.color); return; }
  if (e.shiftKey && C==='F6'){ e.preventDefault(); if (sel) edgeOpen(); return; }
  if (k==='tab' || (L==='f' && !e.shiftKey)){ e.preventDefault(); toggleUI(); return; }
  if (L==='p'){ pupOpen(); return; }
  if (C==='F2' && e.shiftKey){ e.preventDefault(); sdQuick({x1:true}); return; } // №144: the old 1:1 crop (F2 is ×2 now)
  if (C==='F2' && !e.shiftKey){ e.preventDefault(); sdQuick(); return; } // №112: like F2 → SD Inpaint in Photoshop
  if (C==='F3' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey){ e.preventDefault(); sharpAction(); return; }
  if (C==='F4' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey){ e.preventDefault(); if ($('#wedbar').hidden) wedOpen(); else wedClose(); return; } // №196: «Правка словами» // №145: экшен «Резкость» на F3 (как назначенная клавиша экшена в Фотошопе)
  if (L==='c' && !e.shiftKey){ if (!document.querySelector('.scrim')) cropOpen(); return; }
  if (/^arrow/.test(k) && xf){ e.preventDefault(); const d=e.shiftKey?10:1; // №167: Ctrl+T — arrows move the layer by 1 px (Shift — 10)
    xfNudge(k==='arrowleft'?-d:k==='arrowright'?d:0, k==='arrowup'?-d:k==='arrowdown'?d:0); return; }
  if (/^arrow/.test(k) && sel && !sel.inverted && !xf && !edge && ['lasso','rect','wand','tap'].includes(S.tool)){ e.preventDefault(); const d=e.shiftKey?10:1;
    selShift(k==='arrowleft'?-d:k==='arrowright'?d:0, k==='arrowup'?-d:k==='arrowdown'?d:0); return; }
  if (L==='d'){ S.bgColor='#ffffff'; setColor('#000000'); toast('Цвета по умолчанию: чёрный / белый',1000); return; }
  if (L==='x'){ const f=S.color, b=S.bgColor||'#ffffff'; S.bgColor=f; setColor(b); toast('Цвета поменялись местами · основной '+b,1100); return; }
  if (L==='h'){ if (!e.repeat){ hHeld=true; updateCursor(); } return; }
  if (L==='z'){ if (!e.repeat){ zHeld=true; updateCursor(); } return; }
  if (L==='r'){ if (!e.repeat){ rHeld=true; updateCursor(); } return; }
  if (k==='escape' && Math.abs(view.r)>1e-6 && !xf && !edge){ const r=st(); rotateAt(r.width/2, r.height/2, -view.r); }
  if (PS_GROUPS[L]){ const g=PS_GROUPS[L]; let t=psLast[L]; if (e.shiftKey){ const i=g.indexOf(S.tool); t=g[(i<0?g.indexOf(t):i+1)%g.length]; }
    psLast[L]=t; try{ localStorage.setItem('proyavka.psLast', JSON.stringify(psLast)); }catch(_){} setTool(t); return; }
  const single={v:'transform', m:'rect', l:'lasso', i:'picker', s:'clone', b:'brush', e:'eraser', g:'gradient'};
  if (single[L] && !e.shiftKey){ setTool(single[L]); return; }
  if (/^\d$/.test(L)){ // opacity like Photoshop: 5 → 50 %, 4 5 quickly → 45 %, 0 → 100 %; Shift — flow
    const now=Date.now(); digitV = now-digitT<400 && digitV.length===1 ? digitV+L : L; digitT=now;
    const v = digitV.length===2 ? Math.max(1, +digitV)/100 : (L==='0' ? 1 : +L/10); setStrength(v, e.shiftKey); return; }
  if (e.shiftKey && (C==='Equal'||C==='Minus'||k==='+'||k==='_')){ e.preventDefault(); blendStep(C==='Minus'||k==='_'?-1:1); return; }
  if (C==='BracketLeft'||C==='BracketRight'){ const up=C==='BracketRight';
    if (e.shiftKey){ S.hardness=clamp(Math.round((S.hardness+(up?0.25:-0.25))*4)/4,0,1); spriteKey=''; syncSliders(); renderOpts(); savePrefs(); toast('Жёсткость '+Math.round(S.hardness*100)+'%',900); return; }
    const f=up?1.15:1/1.15; setCurSize(clamp(Math.round(curSize()*f+(up?1:-1)),1,SIZE_MAX)); syncSliders(); savePrefs(); return; }
  if (mblur && k==='enter'){ e.preventDefault(); maskBlurApply(); return; }
  if (mblur && k==='escape'){ e.preventDefault(); maskBlurClose(true); return; }
  if (edge && k==='enter'){ edgeApply(); return; }
  if (edge && k==='escape'){ edgeCancel(); return; }
  if (k==='enter' && xf){ xfApply(); return; }
  if (k==='enter' && aip && !aip.busy && aip.variants.length){ e.preventDefault(); aiDone(); return; }
  if (k==='escape'){ if(xf) xfCancel(); else closePops(); return; }
  if ((k==='delete'||k==='backspace') && sel){ selDelete(); return; }
  // Photoshop: no selection — Delete removes the active layer (one undo step)
  if ((k==='delete'||k==='backspace') && !sel && doc && !e.repeat){ e.preventDefault(); if (panelBusy()) return; if (pickedMany()){ deleteLayer(); return; } const nm=AL()&&AL().name, n=doc.layers.length; deleteLayer(); if (doc.layers.length<n) toast('Слой «'+(nm||'')+'» удалён · Ctrl+Z вернёт',1600); }
});
/* ---- helpers for the Photoshop keys ---- */
function setStrength(v, flow){ const t=S.tool; let what;
  if (['dodge','burn'].includes(t)){ S.dbExp=v; what='Экспозиция'; }
  else if (t==='sponge'){ S.spAmt=v; what='Сила'; } else if (t==='blur'){ S.blurAmt=v; what='Сила'; } else if (t==='sharpen'){ S.sharpAmt=v; what='Сила'; } else if (t==='smudge'){ S.smudge=v; what='Сила'; }
  else if (flow){ S.flow=v; what='Поток'; } else { S.opacity=v; what='Непрозрачность'; }
  spriteKey=''; syncSliders(); renderOpts(); savePrefs(); toast(what+' '+Math.round(v*100)+'%',900); }
function reselect(){ if (!lastDesel || !doc || lastDesel.w!==doc.w || lastDesel.h!==doc.h){ toast('Нечего вернуть'); return; } const before=snapshotSel(); sel=selFrom(lastDesel); pushSelHist(before); updateSelBar(); requestRender(); }

/* №105: Градиент (G) — like Photoshop: drag a line; linear or radial; main → background colour or main → transparent;
   respects the selection, the opacity slider and the layer mask (on a mask it paints grey = how much is shown) */
let gradDrag=null;
function gradMove(p, sh){ const g=gradDrag; let [x,y]=toDoc(...p);
  if (sh){ const dx=x-g.x0, dy=y-g.y0, a=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*(Math.PI/4), l=Math.hypot(dx,dy); x=g.x0+Math.cos(a)*l; y=g.y0+Math.sin(a)*l; }
  g.x1=x; g.y1=y; }
function gradStops(onMask){ // two colours as [r,g,b,a]
  const toG=c=>{ const v=Math.round(0.299*c[0]+0.587*c[1]+0.114*c[2]); return [v,v,v]; };
  let a=hexToRgb(S.color), b=S.gradMode==='fgbg' ? hexToRgb(S.bgColor) : a.slice();
  if (onMask){ a=toG(a); b=toG(b); }
  let A=[...a,1], B=[...b, S.gradMode==='fgbg'?1:0]; if (S.gradRev) [A,B]=[B,A]; return [A,B]; }
function gradRender(g, r, onMask){ // the gradient over the rect r of the document, cut by the selection
  const c=mk(r.w,r.h), cx=ctx2(c,{willReadFrequently:true}), [A,B]=gradStops(onMask), css=q=>'rgba('+q[0]+','+q[1]+','+q[2]+','+q[3]+')';
  const x0=g.x0-r.x, y0=g.y0-r.y, x1=g.x1-r.x, y1=g.y1-r.y;
  if (S.gradDither && !c._f16){ // Photoshop's «Дизеринг» (в 16 битах не нужен: градиент холста и так плавный): no stripes on smooth skies and skin. №246: computed in float and dithered here,
    // the opacity too («Основной → прозрачный» had only a few levels of it); before, noise of ±0.5 was rounded back away
    const id=cx.createImageData(r.w,r.h), d=id.data, salt=ditherSalt(), dx=x1-x0, dy=y1-y0, L2=Math.max(1e-6,dx*dx+dy*dy), R=Math.max(1,Math.hypot(dx,dy)), rad=S.gradType==='radial';
    for (let y=0,j=0;y<r.h;y++) for (let x=0;x<r.w;x++,j+=4){ const px=x+0.5-x0, py=y+0.5-y0, t=Math.min(1,Math.max(0, rad ? Math.hypot(px,py)/R : (px*dx+py*dy)/L2)), u=1-t;
      ditherPut(d,j, A[0]*u+B[0]*t, A[1]*u+B[1]*t, A[2]*u+B[2]*t, (A[3]*u+B[3]*t)*255, x+r.x, y+r.y, salt); }
    cx.putImageData(id,0,0); }
  else { const gr = S.gradType==='radial' ? cx.createRadialGradient(x0,y0,0,x0,y0,Math.max(1,Math.hypot(x1-x0,y1-y0))) : cx.createLinearGradient(x0,y0,x1,y1);
    gr.addColorStop(0,css(A)); gr.addColorStop(1,css(B)); cx.fillStyle=gr; cx.fillRect(0,0,r.w,r.h); }
  if (sel){ cx.globalCompositeOperation='destination-in'; cx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h); cx.globalCompositeOperation='source-over'; }
  return c; }
function gradApply(g){
  if (!doc || !pixelOnly(true)) return; const r=sel ? selBBox() : {x:0,y:0,w:doc.w,h:doc.h}; if (!r.w||!r.h) return;
  const L=AL(), onMask=!!(doc.editMask && L.mask), tgt=selTarget(), before=grabH(tgt,r), op=S.opacity;
  const G=gradRender(g, r, onMask), t=ctx2(tgt);
  if (onMask){ // a mask keeps its value in the alpha: blend the grey of the gradient into it, as much as the gradient covers
    const K=tgt._f16?1:255, KG=G._f16?1:255, gd=ctx2(G,{willReadFrequently:true}).getImageData(0,0,r.w,r.h,pxf(G)).data, id=ctx2(tgt,{willReadFrequently:true}).getImageData(r.x,r.y,r.w,r.h,pxf(tgt)), m=id.data;
    for (let i=0;i<m.length;i+=4){ const a=gd[i+3]/KG*op; if (!a) continue; m[i]=m[i+1]=m[i+2]=K; const v=m[i+3]*(1-a)+gd[i]/KG*K*a; m[i+3]=K===1?v:Math.round(v); }
    t.putImageData(id,r.x,r.y); }
  else if (S.gradDither && op<1 && !tgt._f16) ditherOver(tgt, G, r, op, false, ditherSalt()); // №246 «Непрозрачность» below 100 % keeps the dither
  else { t.save(); t.globalAlpha=op; t.globalCompositeOperation='source-over'; t.drawImage(G,r.x,r.y); t.restore(); }
  pushHist(pxEntry(tgt,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); requestRender(); }
function fillWith(hex){ // Alt+Backspace — main colour, Ctrl+Backspace — background colour; selection or the whole layer
  if (!pixelOnly(true)) return; const r=sel ? selBBox() : {x:0,y:0,w:doc.w,h:doc.h}; if (!r.w||!r.h) return;
  const tgt=selTarget(), before=grabH(tgt,r), onMask=doc.editMask && AL().mask;
  let col=hex; if (onMask){ const [R,G,B]=hexToRgb(hex), g=Math.round(0.299*R+0.587*G+0.114*B); col='rgb('+g+','+g+','+g+')'; }
  const reg=mk(r.w,r.h), rx=ctx2(reg); rx.fillStyle=col; rx.fillRect(0,0,r.w,r.h);
  if (sel){ rx.globalCompositeOperation='destination-in'; rx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h); }
  const t=ctx2(tgt);
  if (onMask){ // a mask is white = shown: fill writes its grey into the alpha
    const g=+col.match(/\d+/)[0]/255, m=mk(r.w,r.h), mx=ctx2(m); mx.fillStyle='#fff'; mx.fillRect(0,0,r.w,r.h); if (sel){ mx.globalCompositeOperation='destination-in'; mx.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h); }
    t.globalCompositeOperation='destination-out'; t.drawImage(m,r.x,r.y); t.globalCompositeOperation='source-over'; t.globalAlpha=g; t.drawImage(m,r.x,r.y); t.globalAlpha=1; }
  else t.drawImage(reg,r.x,r.y);
  pushHist(pxEntry(tgt,r.x,r.y,r.w,r.h,before)); AL().dirty=true; thumbSoon(AL()); requestRender(); }
function invertPixels(){ // Ctrl+I on pixels: negative of the layer (inside the selection, if any)
  if (!pixelOnly()) return; const L=AL(), r=sel ? selBBox() : {x:0,y:0,w:doc.w,h:doc.h}; if (!r.w||!r.h) return;
  const before=grabH(L.canvas,r), id=ctx2(L.canvas,{willReadFrequently:true}).getImageData(r.x,r.y,r.w,r.h), d=id.data;
  for (let i=0;i<d.length;i+=4){ d[i]=255-d[i]; d[i+1]=255-d[i+1]; d[i+2]=255-d[i+2]; }
  const inv=mk(r.w,r.h); ctx2(inv).putImageData(id,0,0);
  const x=L.ctx; if (sel){ const m=ctx2(inv); m.globalCompositeOperation='destination-in'; m.drawImage(sel.mask,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
    x.globalCompositeOperation='destination-out'; x.drawImage(sel.mask,r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h); x.globalCompositeOperation='source-over'; x.drawImage(inv,r.x,r.y); }
  else { x.clearRect(r.x,r.y,r.w,r.h); x.drawImage(inv,r.x,r.y); }
  pushHist(pxEntry(L.canvas,r.x,r.y,r.w,r.h,before)); L.dirty=true; thumbSoon(L); requestRender(); }
function selCutToLayer(){ // Ctrl+Shift+J: the selected part moves to a new layer — one undo
  if (!sel || !pixelOnly()) return; const src=AL(), r=selBBox(); if (!r.w||!r.h) return;
  const L=newLayer(src.name+' · вырезано'); L.ctx.drawImage(src.canvas,0,0); L.ctx.globalCompositeOperation='destination-in'; L.ctx.drawImage(sel.mask,0,0); L.ctx.globalCompositeOperation='source-over';
  const before=grabH(src.canvas,r), x=src.ctx; x.globalCompositeOperation='destination-out'; x.drawImage(sel.mask,r.x,r.y,r.w,r.h,r.x,r.y,r.w,r.h); x.globalCompositeOperation='source-over';
  const e1=pxEntry(src.canvas,r.x,r.y,r.w,r.h,before), prevActive=doc.active, idx=doc.active+1; L.parent=src.parent;
  const ins=()=>{ doc.layers.splice(idx,0,L); doc.active=idx; doc.editMask=false; }, rem=()=>{ doc.layers.splice(doc.layers.indexOf(L),1); doc.active=prevActive; };
  ins(); pushHist(compound(e1,{undo:rem, redo:ins, bytes:doc.w*doc.h*4})); src.dirty=true; thumbSoon(src); layersChanged(); requestRender(); toast('Вырезано на новый слой',1200); }
function mergeVisible(){ // Ctrl+Shift+E (Photoshop «Merge Visible»): every visible layer becomes one; hidden layers stay as they were
  const vis=doc.layers.filter(x=>!isGroup(x) && seen(x)), px=vis.filter(x=>x.kind!=='adj');
  if (vis.length<2 || !px.length){ toast(px.length ? 'Видимых слоёв меньше двух — сливать нечего' : 'Среди видимых нет обычного слоя — коррекцию некуда впечатать',2200); return; } // №207: one picture + its correction is enough
  const a=AL(), nameL = !isGroup(a) && a.kind!=='adj' && seen(a) ? a : px[px.length-1], topIdx=doc.layers.indexOf(vis[vis.length-1]);
  const M=newLayer(nameL.name); M.ctx.drawImage(compositeRegion({x:0,y:0,w:doc.w,h:doc.h}, doc.w, doc.h),0,0);
  const n=vis.length, kept=doc.layers.filter(x=>!isGroup(x) && !seen(x)).length;
  structEdit(()=>{ const gone=new Set(vis);
    // a group goes when nothing of it is left
    for (const g of doc.layers.filter(isGroup).reverse()) if (shown(g) && !doc.layers.some(x=>x!==g && !gone.has(x) && isDesc(x,g))) gone.add(g);
    const rest=[]; let at=0; doc.layers.forEach((x,i)=>{ if (gone.has(x)) return; rest.push(x); if (i<topIdx) at=rest.length; });
    while (at>0 && at<rest.length && rest[at-1].parent) at++; // the merged layer sits at the top level: step past an unfinished group block
    while (at<rest.length && rest[at].clip && !rest[at].parent) at++; // №244: a layer left clipped to a hidden base must keep that base, not get the merged one
    M.parent=null; rest.splice(at,0,M); doc.layers=rest; doc.active=doc.layers.indexOf(M); doc.pick=null; doc._solo=null; },
    'Слито видимых: '+n+' '+plurN(n,'слой','слоя','слоёв')+(kept>0?' · скрытые не тронуты':''));
}
function stampVisible(){ // Ctrl+Alt+Shift+E: everything visible, merged into a new layer on top of the active one
  const L=newLayer('Слой (объединённый)'); L.ctx.drawImage(compositeRegion({x:0,y:0,w:doc.w,h:doc.h}, doc.w, doc.h),0,0); insertLayer(L, doc.active+1, 'Видимое собрано на новый слой'); }
function selFromLayer(L, useMask, mode){ // Ctrl+click on a layer thumbnail (Shift — add, Alt — subtract)
  const src = useMask ? L.mask && L.mask.canvas : L.canvas; if (!src || isGroup(L)) return;
  const m=mk(doc.w,doc.h), x=ctx2(m); x.drawImage(src,0,0); x.globalCompositeOperation='source-in'; x.fillStyle='#fff'; x.fillRect(0,0,doc.w,doc.h);
  const before=snapshotSel();
  if (mode==='new' || !sel){ if (mode==='sub') return; sel={mask:m, polys:[], inverted:false}; }
  else { const t=ctx2(sel.mask); t.globalCompositeOperation = mode==='sub' ? 'destination-out' : 'source-over'; t.drawImage(m,0,0); t.globalCompositeOperation='source-over'; sel.polys=[]; sel.segs=null; }
  pushSelHist(before); updateSelBar(); requestRender(); toast(mode==='add'?'Добавлено к выделению':mode==='sub'?'Вычтено из выделения':'Выделено по слою',1000); }
function soloLayer(L){ // Alt+click on the eye: only this layer visible, again — everything back
  const keep=new Set([L]); for (let p=L.parent;p;p=p.parent) keep.add(p); for (const x of doc.layers) if (isDesc(x,L)) keep.add(x);
  if (doc._solo && doc._solo.L===L){ for (const [x,v] of doc._solo.vis) x.visible=v; doc._solo=null; }
  else { doc._solo={L, vis:new Map(doc.layers.map(x=>[x,x.visible]))}; for (const x of doc.layers) x.visible=keep.has(x); }
  markDirty(); layersChanged(); requestRender(); }

document.addEventListener('gesturestart', e=>e.preventDefault());
document.addEventListener('contextmenu', e=>e.preventDefault());

/* ============ prefs & autosave ============ */
function savePrefs(){ try{ localStorage.setItem('kadr.prefs', JSON.stringify({color:S.color,bgColor:S.bgColor,size:S.size,eraserSize:S.eraserSize,opacity:S.opacity,hardness:S.hardness,flow:S.flow,smooth:S.smooth,pSize:S.pSize,pOpac:S.pOpac,fingerDraw:S.fingerDraw,wandTol:S.wandTol,wandContig:S.wandContig,wandSoft:S.wandSoft,wandAll:S.wandAll,retouchAll:S.retouchAll,cloneAligned:S.cloneAligned,cloneFlow:S.cloneFlow,penHoldPick:S.penHoldPick,dbRange:S.dbRange,dbExp:S.dbExp,dbProtect:S.dbProtect,blurAmt:S.blurAmt,sharpAmt:S.sharpAmt,fxFlow:S.fxFlow,spMode:S.spMode,spAmt:S.spAmt,spVib:S.spVib,smudge:S.smudge,fxAll:S.fxAll,liqMode:S.liqMode,liqSize:S.liqSize,liqDens:S.liqDens,liqCCW:S.liqCCW,liqMesh:S.liqMesh,toolSizes:S.toolSizes,liqAmt:S.liqAmt,brushId:S.brushId,eraserBrush:S.eraserBrush,gradType:S.gradType,gradMode:S.gradMode,gradRev:S.gradRev,gradDither:S.gradDither,recent})); }catch(e){} }
function loadPrefs(){ try{ const p=JSON.parse(localStorage.getItem('kadr.prefs')||'null'); if(p){ const {recent:r,...rest}=p; Object.assign(S,rest); if(r) recent.push(...r); } }catch(e){} }
const DB='kadr', STORE='doc';
function idb(){ return new Promise((res,rej)=>{ const r=indexedDB.open(DB,1); r.onupgradeneeded=()=>r.result.createObjectStore(STORE); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
async function idbPut(map){ const d=await idb(); return new Promise((res,rej)=>{ const tx=d.transaction(STORE,'readwrite'), s=tx.objectStore(STORE); for(const [k,v] of Object.entries(map)) s.put(v,k); tx.oncomplete=res; tx.onerror=()=>rej(tx.error); }); }
async function idbGet(k){ const d=await idb(); return new Promise((res,rej)=>{ const r=d.transaction(STORE).objectStore(STORE).get(k); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
async function idbTx(puts, dels){ const d=await idb(); return new Promise((res,rej)=>{ const tx=d.transaction(STORE,'readwrite'), st=tx.objectStore(STORE); for(const [k,v] of Object.entries(puts||{})) st.put(v,k); for(const k of dels||[]) st.delete(k); tx.oncomplete=res; tx.onerror=()=>rej(tx.error); }); }
async function idbAll(){ const d=await idb(); return new Promise((res,rej)=>{ const out=new Map(), r=d.transaction(STORE).objectStore(STORE).openCursor(); r.onsuccess=()=>{ const c=r.result; if(c){ out.set(c.key,c.value); c.continue(); } else res(out); }; r.onerror=()=>rej(r.error); }); }
async function idbKeys(prefix){ const d=await idb(); return new Promise((res,rej)=>{ const r=d.transaction(STORE).objectStore(STORE).getAllKeys(IDBKeyRange.bound(prefix, prefix+'￿')); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
/* ---- documents library: every document lives under its own prefix d:<id>:, list of documents in 'library' ---- */
const newDocId = () => Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const PFX = id => 'd:'+id+':';
function setCurDoc(id){ try{ localStorage.setItem('proyavka.cur', id); }catch(_){} }
function getCurDoc(){ try{ return localStorage.getItem('proyavka.cur'); }catch(_){ return null; } }
async function libGet(){ return (await idbGet('library')) || []; }
/* ============ №87 accounts — groundwork, switched OFF ============
   Today Proyavka has no accounts: the code is on GitHub, documents live in this device's browser storage only.
   Prepared for later (one person = one ecosystem on PC / Mac / iPad): a device id, the owner of every document
   (library entry + meta), lists that show only the signed-in person's documents, and a sign-in card (e-mail + key)
   on the home screen. Off, everything behaves as before: one local owner, every document visible.
   ACCT.on — the master switch (code), localStorage proyavka.auth='1' — switch it on on one device for a test.
   acctVerify — the only place that will talk to the account server once it is chosen; until then it refuses. */
const ACCT={ on:false, server:'' };
try{ if (localStorage.getItem('proyavka.auth')==='1') ACCT.on=true; }catch(_){}
const DEVICE_ID=(()=>{ try{ let d=localStorage.getItem('proyavka.device'); if (!d){ d='dev-'+Date.now().toString(36)+Math.random().toString(36).slice(2,8); localStorage.setItem('proyavka.device', d); } return d; }catch(_){ return 'dev-?'; } })();
function acctSession(){ if (!ACCT.on) return null; try{ return JSON.parse(localStorage.getItem('proyavka.session')||'null'); }catch(_){ return null; } }
function acctId(){ const s=acctSession(); return s && s.id ? s.id : 'local'; }
function acctNeedsLogin(){ return ACCT.on && !acctSession(); }
function libMine(lib){ if (!ACCT.on) return lib.slice(); if (!acctSession()) return []; const me=acctId(); return lib.filter(e=>(e.owner||'local')===me); }
async function acctVerify(email, key){ // → {id, email, name} or throws; the server is not chosen yet
  if (!ACCT.server) throw new Error('Сервер входа ещё не подключён');
  const r=await fetch(ACCT.server.replace(/\/$/,'')+'/login', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email, key, device:DEVICE_ID})});
  const j=await r.json().catch(()=>({})); if (!r.ok || !j.id) throw new Error(j.error||('вход не прошёл ('+r.status+')'));
  return {id:String(j.id), email:j.email||email, name:j.name||''}; }
async function acctLogin(email, key){ const u=await acctVerify(email.trim(), key.trim());
  try{ localStorage.setItem('proyavka.session', JSON.stringify(Object.assign(u,{t:Date.now(), device:DEVICE_ID}))); localStorage.removeItem('proyavka.cur'); }catch(_){}
  if (!doc){ for (const t of TABS.list){ t.doc=null; t.st=null; } TABS.list=[]; TABS.cur=null; tabsRender(); tabsPersist(); } // no leftovers of the previous person
  return u; }
async function acctLogout(){ if (doc) await closeToHome(); try{ localStorage.removeItem('proyavka.session'); localStorage.removeItem('proyavka.cur'); }catch(_){} if (homeOn) homeFill(); else homeShow(); }
// №126: per-document passing modes go away with the document (Обзор, a view flight, «Рука», the cached thumbnail)
function docLeaveTransient(){ try{ bird=null; vtTok++; if (penHand){ penHand=false; islandSync(); } preview=null; navKey=''; }catch(_){} }
function resetDocState(){
  docLeaveTransient(); tabsLeave();
  clearHistory(); sel=null; xf=null; stroke=null; strokeBuf=null;
  if (typeof tapSess!=='undefined') tapSess=null; if (typeof wandCache!=='undefined'){ wandCache=null; wandPrev=null; }
  if (typeof edge!=='undefined' && edge) edgeClose();
  if (typeof harm!=='undefined' && harm) harmClose();
  if (typeof adjEdit!=='undefined' && adjEdit){ adjEdit=null; $('#adjbar').hidden=true; }
  if (typeof dep!=='undefined'){ if (dep) depthClose(); depthMap=null; }
  if (typeof filt!=='undefined' && filt) filtClose(true);
  if (typeof mblur!=='undefined' && mblur) maskBlurClose(true);
  if (typeof gen!=='undefined' && gen){ gen.cancelled=true; try{ gen.abort&&gen.abort.abort(); }catch(e){} gen=null; $('#genbar').hidden=true; }
  if (typeof lift!=='undefined' && lift) objDone(true);
  if (typeof aip!=='undefined' && aip){ aiKeepWords(aip); aip.cancelled=true; aip=null; $('#aibar').hidden=true; }
  if (typeof crit!=='undefined' && crit){ crit=null; $('#critbar').hidden=true; }
  if (typeof pup!=='undefined' && pup){ pup=null; $('#pupbar').hidden=true; }
  if (typeof thumbs!=='undefined') thumbs.clear();
  $('#xfbar').hidden=true; contentVer++;
}
let saveT=null, saving=false, dirtyDoc=false;
function markDirty(){ bumpContent(); if(doc){ doc.pristine=false; doc.chN=(doc.chN|0)+1; } /* №268: chN — «is the file still the same as the document» */ dirtyDoc=true; clearTimeout(saveT); saveT=setTimeout(autosave, 6000); }
async function autosave(force, D0){
  const D=D0||doc; if (!D || D.pristine) return; workMark('автосохранение');
  if (D===doc && (saving || (!force && (stroke || xf || toolPtr!==null || (filt && filt.temp))))){ if (!D0){ saveT=setTimeout(autosave,3000); return; } } // №178 the grain layer being tried is not saved
  for (let i=0; saving && i<600; i++) await new Promise(r=>setTimeout(r,50)); // a background document waits for the running save
  if (typeof docWake==='function' && D._zz) docWake(D); // №251: a sleeping background tab is saved from its real pictures
  saving=true; if (D===doc) dirtyDoc=false; D._metaDirty=false; const P=PFX(D.id); let cleared=[]; const srcDone=[];
  try{
    const put={}, keys=[];
    for (const L of D.layers){
      const need = L.dirty || !L.saved;
      L.dirty=false; L.saved=true; if (need) cleared.push(L); // cleared before encoding: an edit made meanwhile marks it dirty again
      try{
        if (!isGroup(L) && L.kind!=='adj'){ if (L.smart){ keys.push('s'+L.id); if (L._srcSaved!==L.smart.src || !(D.keys||[]).includes('s'+L.id)){ put[P+'s'+L.id]=await toBlobBg(L.smart.src,'image/png'); srcDone.push([L,L.smart.src]); } } // №109: the original only, the picture is drawn from it
          else { keys.push('c'+L.id); if (need) put[P+'c'+L.id]=await layerBlob(L.canvas); } }
        if (L.mask){ keys.push('m'+L.id); if (need) put[P+'m'+L.id]=await layerBlob(L.mask.canvas); }
      }catch(e){ throw e; }
    }
    put[P+'meta']={ refs:(D.refs||[]).map(r=>({k:r.k, name:r.name, w:r.w, h:r.h, crop:r.crop||undefined})), file:D.fileName||null, pc:D.pc||null, pcDirty:!!D.pcDirty, owner:D.owner||acctId(), w:D.w, h:D.h, bits:D.bits===16?16:undefined, dpi:D.dpi||72, notes:D.notes||null, notesHide:!!D.notesHide, unsaved:D.unsaved, savedAt:D.savedAt||undefined, name:D.name, active:D.active, uid, keys, layers:D.layers.map(L=>({id:L.id,kind:L.kind||'layer',name:L.name,visible:L.visible,opacity:L.opacity,blend:L.blend,collapsed:!!L.collapsed,parent:L.parent?L.parent.id:null,adj:L.adj||undefined,clip:L.clip||undefined,smart:L.smart?{M:L.smart.M.slice(),w:L.smart.src.width,h:L.smart.src.height}:undefined,mask:L.mask?{enabled:L.mask.enabled, linked:L.mask.linked===false?false:undefined}:null})), t:Date.now() };
    try{ const k=Math.min(1,360/Math.max(D.w,D.h)), cur=doc; let th; doc=D; try{ th=flatten(k,true); } finally{ doc=cur; } put[P+'thumb']=await toBlob(th,'image/jpeg',0.8); }catch(_){}
    const lib=await libGet(), e={id:D.id, name:D.name, file:D.fileName||null, pc:D.pc?D.pc.path:null, w:D.w, h:D.h, t:Date.now(), n:D.layers.filter(x=>!isGroup(x)).length, owner:D.owner||acctId(), dev:DEVICE_ID}, i=lib.findIndex(x=>x.id===D.id);
    if (i>=0) lib[i]=e; else lib.unshift(e);
    put.library=lib;
    const dels=(D.keys||[]).filter(k=>!keys.includes(k)).map(k=>P+k);
    await idbTx(put, dels); D.keys=keys; for (const [L,s] of srcDone) L._srcSaved=s; if (D===doc) setCurDoc(D.id);
  }catch(e){ console.warn('autosave', e); if (D===doc) dirtyDoc=true; else D._metaDirty=true; for (const X of cleared) X.dirty=true; }
  saving=false; if (dirtyDoc && doc===D) markDirty();
}
/* №238: the document is in a file now (Ctrl+S / «Сохранить как» PSD, «Сдать кат», облачная папка) — «Очистить память» may remove its working copy */
async function docSavedMark(D, n0){ if (!D || (D.editN|0)!==n0) return; D.unsaved=false; D.savedAt=Date.now(); try{ unsavedMark(); }catch(_){} // №261
  for (let i=0; saving && i<600; i++) await new Promise(r=>setTimeout(r,50));
  try{ const P=PFX(D.id), m=await idbGet(P+'meta'); if (m && (D.editN|0)===n0){ m.unsaved=false; m.savedAt=D.savedAt; await idbPut({[P+'meta']:m}); } }catch(_){} }
async function flushSave(){
  clearTimeout(saveT);
  for (let i=0; saving && i<200; i++) await new Promise(r=>setTimeout(r,50));
  if (doc && !doc.pristine && (dirtyDoc || doc.layers.some(L=>L.dirty||!L.saved))) await autosave(true);
}
async function restore(id){
  try{
    id = id || getCurDoc(); if (!id){ const lib=libMine(await libGet()); if(!lib.length) return false; id=lib[0].id; }
    const P=PFX(id), m=await idbGet(P+'meta'); if(!m||!m.layers||!m.layers.length) return false;
    busy(true,'Открываю «'+(m.name||'документ')+'»…'); await nextFrame(); recentUnhide(id);
    resetDocState(); doc=null;
    const D={id, bits:(m.bits===16 && F16_OK)?16:undefined, refs:(m.refs||[]).map(r=>Object.assign({}, r, {c:null})), fileName:m.file||null, pc:m.pc||null, pcDirty: m.pcDirty===undefined ? !!(m.pc && m.pc.mtime && m.t && m.t>m.pc.mtime+60000) : !!m.pcDirty, owner:m.owner||'local', keys:m.keys||[], w:m.w,h:m.h,dpi:m.dpi||72,notes:m.notes||null,notesHide:!!m.notesHide,unsaved:m.unsaved,savedAt:m.savedAt||0,name:m.name,layers:[],active:0,editMask:false}; doc=D; // №170: saved before №168 (no pcDirty) and changed here after the file was opened — those edits never reached the PC
    const byId=new Map();
    for (const l of m.layers){
      if (l.kind==='group'){ const G=newGroup(l.name); G.id=l.id; Object.assign(G,{visible:l.visible,opacity:l.opacity,blend:l.blend,collapsed:l.collapsed}); G.__p=l.parent; byId.set(G.id,G);
        if (l.mask){ G.mask=newMask(G); G.mask.enabled=l.mask.enabled; if (l.mask.linked===false) G.mask.linked=false; const mb=await idbGet(P+'m'+l.id); if(mb) await layerFill(G.mask.ctx, mb, D.w, D.h, true); }
        G.dirty=false; G.saved=true; D.layers.push(G); continue; }
      const isA = l.kind==='adj' && l.adj && adjNormalize(l.adj);
      const L = isA ? newAdj(ADJ_FROM_PSD[l.adj.type], l.name) : newLayer(l.name); L.__p=l.parent; byId.set(l.id,L); L.id=l.id; Object.assign(L,{visible:l.visible,opacity:l.opacity,blend:l.blend});
      if (isA){ L.adj=adjNormalize(l.adj); L.clip=!!l.clip; }
      else { L.clip=!!l.clip; const sb=l.smart && await idbGet(P+'s'+l.id);
        if (sb){ const im=await createImageBitmap(sb), src=mk(im.width,im.height); ctx2(src).drawImage(im,0,0); im.close&&im.close(); L.smart={src, M:l.smart.M}; L._srcSaved=src; smartRender(L); } // №109
        else { const cb=await idbGet(P+'c'+l.id); if(cb) await layerFill(L.ctx, cb, D.w, D.h); } }
      await nextFrame();
      if (l.mask){ L.mask=newMask(L); L.mask.enabled=l.mask.enabled; if (l.mask.linked===false) L.mask.linked=false; const mb=await idbGet(P+'m'+l.id); if(mb) await layerFill(L.mask.ctx, mb, D.w, D.h, true); }
      L.dirty=false; L.saved=true; D.layers.push(L);
    }
    for (const L of D.layers){ L.parent = L.__p!=null ? (byId.get(L.__p)||null) : null; delete L.__p; }
    if (!m.keys) D.keys=D.layers.flatMap(L=>[...(isGroup(L)||L.kind==='adj'?[]:['c'+L.id]), ...(L.mask?['m'+L.id]:[])]);
    uid=Math.max(uid, (m.uid||0)+1, ...D.layers.map(L=>L.id+1));
    D.active=clamp(m.active||0,0,D.layers.length-1);
    setCurDoc(id); dirtyDoc=false;
    if (D.fileName) try{ D.fileHandle=await fhRevive(await idbGet(P+'fh')); }catch(_){}
    busy(false); fitView(); layersChanged(); updateSelBar(); requestRender(); toast('Открыт «'+D.name+'»');
    return true;
  }catch(e){ console.warn('restore',e); busy(false); doc=null; return false; }
}
/* one-time move from the old single slot (meta, c<id>, m<id>) into the library; leftover layers of earlier documents are rescued as "Найдено" documents */
async function migrateStorage(){
  if (await idbGet('library')) return;
  const all=await idbAll(), lib=[], puts={}, dels=[];
  const meta=all.get('meta'), used=new Set();
  if (meta && meta.layers && meta.layers.length){
    const id=newDocId(), P=PFX(id), keys=[];
    for (const l of meta.layers){ for (const k of ['c'+l.id,'m'+l.id]) if (all.has(k)){ puts[P+k]=all.get(k); keys.push(k); used.add(k); } }
    puts[P+'meta']=Object.assign({}, meta, {keys});
    lib.push({id, name:meta.name||'Без названия', w:meta.w, h:meta.h, t:meta.t||Date.now(), n:meta.layers.filter(l=>l.kind!=='group').length});
    setCurDoc(id); dels.push('meta');
  }
  // orphans: layer pictures no document points to any more
  const orphans=[...all.keys()].filter(k=>typeof k==='string' && /^c\d+$/.test(k) && !used.has(k)).map(k=>+k.slice(1)).sort((a,b)=>a-b);
  const groups=[];
  for (const n of orphans){
    let w=0,h=0; try{ const im=await createImageBitmap(all.get('c'+n)); w=im.width; h=im.height; im.close&&im.close(); }catch(_){ continue; }
    const g=groups[groups.length-1]; if (g && g.w===w && g.h===h) g.ids.push(n); else groups.push({w,h,ids:[n]});
  }
  let num=0;
  for (const g of groups){
    const id=newDocId()+(num++), P=PFX(id), keys=[], layers=[];
    for (const n of g.ids){ puts[P+'c'+n]=all.get('c'+n); keys.push('c'+n);
      const hasM=all.has('m'+n); if (hasM){ puts[P+'m'+n]=all.get('m'+n); keys.push('m'+n); }
      layers.push({id:n, kind:'layer', name:'Слой '+(layers.length+1), visible:true, opacity:1, blend:'source-over', parent:null, mask:hasM?{enabled:true}:null}); }
    const name='Найдено '+num+' · '+g.w+'×'+g.h;
    puts[P+'meta']={w:g.w,h:g.h,name,active:layers.length-1,uid:Math.max(...g.ids)+1,keys,layers,t:Date.now()-num};
    lib.push({id,name,w:g.w,h:g.h,t:Date.now()-1000*num,n:layers.length});
  }
  for (const k of all.keys()) if (typeof k==='string' && /^[cm]\d+$/.test(k)) dels.push(k);
  puts.library=lib;
  await idbTx(puts, dels);
  return groups.length;
}
async function deleteDoc(id){
  const keys=await idbKeys(PFX(id)), lib=(await libGet()).filter(x=>x.id!==id);
  await idbTx({library:lib}, keys);
  const t=TABS.list.find(x=>x.id===id);
  if (doc && doc.id===id){ const o=TABS.list.find(x=>x!==t); if (o){ await tabSwitch(o); } else if (!(lib.length && await restore(lib[0].id))){ resetDocState(); doc=null; homeShow(); } }
  if (t && TABS.cur!==t){ TABS.list.splice(TABS.list.indexOf(t),1); t.doc=null; t.st=null; tabsRender(); tabsPersist(); }
  if (homeOn) homeFill();
}
async function renameDoc(id, name){
  const lib=await libGet(), e=lib.find(x=>x.id===id); if(e) e.name=name;
  const P=PFX(id), m=await idbGet(P+'meta'); const puts={library:lib}; if (m){ m.name=name; puts[P+'meta']=m; }
  await idbTx(puts); if (doc && doc.id===id) doc.name=name; if (homeOn) homeFill();
}
const fmtWhen = t => { const d=new Date(t), n=new Date(), hm=d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  if (d.toDateString()===n.toDateString()) return 'сегодня '+hm; const y=new Date(n); y.setDate(n.getDate()-1); if (d.toDateString()===y.toDateString()) return 'вчера '+hm;
  return d.toLocaleDateString('ru-RU',{day:'numeric',month:'short'})+' '+hm; };
/* backup: every document (layers, masks, previews) in one zip; restore merges it back */
async function exportBackup(){
  if (!window.fflate){ toast('Архиватор не загрузился'); return; }
  busy(true,'Собираю резервную копию…'); await flushSave();
  try{
    const all=await idbAll(), files={}; let n=0;
    for (const [k,v] of all){ if (typeof k!=='string' || !(k==='library' || k.startsWith('d:'))) continue;
      const name=encodeURIComponent(k);
      if (v instanceof Blob){ files['b/'+name]=new Uint8Array(await v.arrayBuffer()); }
      else files['j/'+name]=fflate.strToU8(JSON.stringify(v));
      if (k.endsWith(':meta')) n++; }
    files['proyavka.json']=fflate.strToU8(JSON.stringify({v:1, t:Date.now(), docs:n}));
    const zip=fflate.zipSync(files,{level:0}); busy(false);
    const d=new Date(), stamp=d.toISOString().slice(0,10);
    await saveFile(`proyavka-${stamp}.zip`, new Blob([zip],{type:'application/zip'}));
    toast(`В копии ${n} док. Сохрани её в «Файлы» или облако`,4000);
  }catch(err){ console.error(err); busy(false); toast('Копия не собралась: '+(err.message||'ошибка'),4000); }
}
$('#fBackup').addEventListener('change', async e=>{ const f=e.target.files[0]; e.target.value=''; if(!f) return;
  busy(true,'Восстанавливаю из копии…');
  try{
    const un=fflate.unzipSync(new Uint8Array(await f.arrayBuffer()));
    if (!un['proyavka.json']) throw new Error('это не копия Проявки');
    const puts={}; let lib=null;
    for (const [name,u8] of Object.entries(un)){
      if (name.startsWith('b/')){ const k=decodeURIComponent(name.slice(2)); puts[k]=new Blob([u8],{type: k.endsWith(':thumb')?'image/jpeg':'image/png'}); }
      else if (name.startsWith('j/')){ const k=decodeURIComponent(name.slice(2)), v=JSON.parse(fflate.strFromU8(u8)); if (k==='library') lib=v; else puts[k]=v; }
    }
    const cur=await libGet(), merged=[...(lib||[])]; for (const e of cur) if (!merged.some(x=>x.id===e.id)) merged.push(e);
    puts.library=merged.sort((a,b)=>b.t-a.t);
    await idbTx(puts); busy(false); toast(`Восстановлено документов: ${(lib||[]).length}`,3000); if (homeOn) homeFill(); openLibrary();
  }catch(err){ console.error(err); busy(false); toast('Не получилось: '+(err.message||'ошибка'),4000); }
});
async function openLibrary(){
  if (!settle()) return;
  busy(true,'Сохраняю…'); await flushSave(); busy(false);
  const lib=libMine(await libGet()).sort((a,b)=>b.t-a.t), urls=[];
  let usage=''; try{ const e=await navigator.storage.estimate(); usage=' · занято '+Math.round(e.usage/1048576)+' МБ'; }catch(_){}
  const d=dialog(`<h3>Мои документы</h3><p>${lib.length} шт.${usage}. Всё сохраняется само; тап по карточке — открыть.</p><div class="lib"></div>`, [['Новый документ', ()=>{ setTimeout(newDocDialog,0); }], ['Очистить всё…', ()=>{ setTimeout(cleanAsk,0); }], ['Закрыть', null, true]]);
  d.classList.add('wide');
  const box=d.querySelector('.lib');
  if (!lib.length) box.innerHTML='<p style="grid-column:1/-1">Пока пусто. Документ появится здесь после первой правки.</p>';
  for (const e of lib){
    const c=document.createElement('div'); c.className='card'+(doc&&doc.id===e.id?' cur':'');
    c.innerHTML=`<div class="lth"></div><div class="nm"></div><div class="mt"></div><div class="ac"><button data-a="ren" aria-label="Переименовать">✎</button><button data-a="del" aria-label="Удалить" class="dg">✕</button></div>`;
    c.querySelector('.nm').textContent=e.name; c.querySelector('.mt').textContent=`${e.w}×${e.h} · ${e.n||'?'} сл. · ${fmtWhen(e.t)}${doc&&doc.id===e.id?' · открыт':''}`;
    (async()=>{ let b=await idbGet(PFX(e.id)+'thumb');
      if (!b){ const m=await idbGet(PFX(e.id)+'meta'); const k=m&&(m.keys||[]).filter(k=>k[0]==='c').pop(); if(k) b=await idbGet(PFX(e.id)+k); }
      if(!b) return; const u=URL.createObjectURL(b); urls.push(u); const im=new Image(); im.src=u; c.querySelector('.lth').append(im); })();
    c.onclick=async ev=>{ const a=ev.target.closest('[data-a]')?.dataset.a;
      if (a==='del'){ ev.stopPropagation();
        dialog(`<h3>Удалить «${escapeHtml(e.name)}»?</h3><p>Документ пропадёт из памяти iPad насовсем. Это не отменить.</p>`, [['Отмена',null],['Удалить', ()=>{ (async()=>{ await deleteDoc(e.id); c.remove(); toast('Удалено'); })(); }, 'pri']]); return; }
      if (a==='ren'){ ev.stopPropagation();
        const dd=dialog(`<h3>Название</h3><div class="dims"><input id="rn" value="${escapeHtml(e.name)}" style="width:100%"></div>`, [['Отмена',null],['Сохранить', x=>{ const v=x.querySelector('#rn').value.trim()||e.name; (async()=>{ await renameDoc(e.id,v); e.name=v; c.querySelector('.nm').textContent=v; })(); }, true]]);
        setTimeout(()=>dd.querySelector('#rn').focus(),50); return; }
      if (doc && doc.id===e.id){ d.closest('.scrim').remove(); return; }
      { const t=TABS.list.find(x=>x.id===e.id && x.doc); if (t){ d.closest('.scrim').remove(); urls.forEach(URL.revokeObjectURL); tabSwitch(t); return; } }
      d.closest('.scrim').remove(); urls.forEach(URL.revokeObjectURL);
      try{ localStorage.setItem('proyavka.booting','1'); }catch(_){}
      const ok=await restore(e.id);
      try{ localStorage.removeItem('proyavka.booting'); }catch(_){}
      if (!ok){ toast('Документ не открылся',3000); if(!doc) homeShow(); }
    };
    box.append(c);
  }
}
document.addEventListener('visibilitychange',()=>{ if(document.hidden && dirtyDoc){ clearTimeout(saveT); autosave(true); } });

/* №83: long hints in the work panels hide under «?» in the panel head (one switch for all panels, remembered) */
(function(){ const B=document.body; let on=false; try{ on=localStorage.getItem('proyavka.hints')==='1'; }catch(e){} B.classList.toggle('showhints',on);
  const sync=()=>{ document.querySelectorAll('#stage .fbar').forEach(b=>{ if (b.hidden) return; const h=b.querySelector('.eh'); if (!h) return;
    const has=!!b.querySelector('.gh:not(.keep)'); let q=h.querySelector('.qh'); if (!has){ if (q) q.remove(); return; }
    if (!q){ q=document.createElement('button'); q.className='qh'; q.textContent='?'; q.title='Показать / спрятать подсказки'; q.setAttribute('aria-label',q.title);
      q.onclick=()=>{ const v=!B.classList.contains('showhints'); B.classList.toggle('showhints',v); try{ localStorage.setItem('proyavka.hints',v?'1':'0'); }catch(e){} sync(); }; h.append(q); }
    q.classList.toggle('on', B.classList.contains('showhints')); }); };
  let qd=0; new MutationObserver(()=>{ if (qd) return; qd=1; requestAnimationFrame(()=>{ qd=0; sync(); }); }).observe($('#stage'),{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
})();
$('#appVer').textContent=APP_VERSION;
/* ============ №86 home screen ============
   Closing the last document leaves no document open (like Photoshop's Home): the recent documents of this device
   (the library in this device's storage), New / Open / All documents, drop or paste a picture to open it.
   The state survives a restart (localStorage proyavka.home). */
let homeOn=false, homeUrls=[];
const HOME_ICONS={ cloud:'<path d="M7 18.5h10.2a4.3 4.3 0 0 0 .7-8.55A6.2 6.2 0 0 0 6 9.3a4.6 4.6 0 0 0 1 9.2z"/>', pc:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>', help:'<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2-2.4 3.6"/><path d="M12 17h.01"/>', look:'<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none"/>', new:'<path d="M12 5v14M5 12h14"/>', open:'<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5 12 11l2.5 2.5"/>', lib:'<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>' };
function homeEl(){ const h=$('#home'); if (h.dataset.ready) return h; h.dataset.ready='1';
  const ic=k=>'<svg viewBox="0 0 24 24">'+HOME_ICONS[k]+'</svg>';
  h.innerHTML='<div class="hw"><aside class="hside"><h1><img class="hlogo" src="icons/icon-192.png?v=3" alt="" draggable="false">Проявка</h1><p class="hdev"><span></span><button class="hclean" data-h="clean" hidden title="Удалить из памяти Проявки все рабочие копии, кроме открытых вкладок. Файлы на диске и в облачной папке не трогаются">Очистить…</button></p>'
    +'<form class="hlogin" hidden onsubmit="return false"><p>Войди, чтобы открыть свои документы на этом устройстве.</p><input type="email" id="hEmail" placeholder="Почта" autocomplete="username" spellcheck="false"><input type="password" id="hKey" placeholder="Ключ доступа" autocomplete="current-password"><button class="hbtn pri" data-h="login">Войти</button><small class="herr"></small></form>'
    +'<button class="hbtn pri" data-h="open">'+ic('open')+'Открыть файл…<small class="deskonly">Ctrl+O</small></button>'
    +'<button class="hbtn" data-h="new">'+ic('new')+'Новый документ<small class="deskonly">Ctrl+N</small></button>'
    +'<button class="hbtn" data-h="lib">'+ic('lib')+'Все документы</button>'
    +'<button class="hbtn" data-h="cats">'+ic('cloud')+'<span class="hcl">Облачная папка<small>проверяю связь…</small></span><span class="cdot"></span></button>' // №163, №164
    +'<div class="hacct" hidden><span></span><button data-h="logout">Выйти</button></div>'
    +'<div class="hdrop">'+(IS_DESK?'Перетащи сюда PSD или картинки — каждая откроется своим документом. Ctrl+V — картинка из буфера.':'Открывает PSD, PNG и JPG. Картинка, вставленная из буфера, тоже откроется документом.')+'</div>'
    +'<div class="hfoot"><button class="hmini" data-h="help" title="'+(IS_DESK?'Клавиши, мышь и инструменты':'Жесты, клавиши и инструменты')+'">'+ic('help')+'<span>'+'Справка'+'</span></button><button class="hmini" data-h="look" title="Оформление">'+ic('look')+'<span>Оформление</span></button></div>'+'</aside>'
    +'<section class="hmain"><h2>Недавние <span></span><button class="hclr" data-h="clear" hidden title="Убрать всё из «Недавних» — документы останутся в «Все документы»">Очистить</button><button data-h="lib" hidden>Все документы →</button></h2><div class="hgrid"></div></section></div>';
  h.addEventListener('click', e=>{ const b=e.target.closest('[data-h]'); if (!b) return; const a=b.dataset.h;
    if (acctNeedsLogin() && a!=='login') return;
    if (a==='help') showHelp(); else if (a==='look') appearanceDialog(); else if (a==='new') newDocDialog(); else if (a==='open') openDialog(); else if (a==='lib') openLibrary(); else if (a==='cats') catsDialog('open'); else if (a==='clear') recentClearAsk(); else if (a==='clean') cleanAsk(); else if (a==='logout') acctLogout(); else if (a==='login') homeLogin(); });
  h.addEventListener('dragover', e=>{ e.preventDefault(); h.classList.add('drop'); });
  h.addEventListener('dragleave', e=>{ if (!h.contains(e.relatedTarget)) h.classList.remove('drop'); });
  h.addEventListener('drop', async e=>{ e.preventDefault(); h.classList.remove('drop'); if (acctNeedsLogin()) return; const fs=await dropFiles(e); if (fs.length) openFilesAsDocs(fs); });
  return h; }
async function homeShow(){ homeOn=true; document.body.classList.add('home'); closePops(); const h=homeEl(); h.hidden=false;
  try{ localStorage.setItem('proyavka.home','1'); }catch(_){} await homeFill(); }
function homeHide(){ if (!homeOn) return; homeOn=false; document.body.classList.remove('home'); $('#home').hidden=true;
  homeUrls.forEach(u=>URL.revokeObjectURL(u)); homeUrls=[]; try{ localStorage.removeItem('proyavka.home'); }catch(_){} }
const homeDocs = n => n+' '+(n%10===1&&n%100!==11?'документ':(n%10>=2&&n%10<=4&&(n%100<10||n%100>=20))?'документа':'документов');
async function homeFill(){ const h=homeEl(), g=h.querySelector('.hgrid'); homeUrls.forEach(u=>URL.revokeObjectURL(u)); homeUrls=[];
  let lib=[]; try{ lib=libMine(await libGet()).sort((a,b)=>b.t-a.t); }catch(_){}
  let usage=''; try{ const e=await navigator.storage.estimate(); const mb=e.usage/1048576; usage=' · '+(mb>=1024?(mb/1024).toFixed(1).replace('.',',')+' ГБ':Math.round(mb)+' МБ'); }catch(_){}
  h.querySelector('.hdev span').textContent=(IS_DESK?'На этом компьютере':IS_IPAD?'На этом iPad':'На этом устройстве')+' · '+homeDocs(lib.length)+(lib.length?usage:''); h.querySelector('.hclean').hidden=!lib.length;
  // №87: accounts (off by default) — no session: only the sign-in card
  const lock=acctNeedsLogin(), ses=acctSession(); h.classList.toggle('locked', lock);
  h.querySelector('.hlogin').hidden=!lock; h.querySelectorAll('.hside > .hbtn, .hdrop').forEach(x=>x.hidden=lock);
  const ac=h.querySelector('.hacct'); ac.hidden=!ses; if (ses) ac.querySelector('span').textContent=ses.name||ses.email;
  if (lock){ h.querySelector('.hdev span').textContent=IS_DESK?'Этот компьютер':IS_IPAD?'Этот iPad':'Это устройство'; h.querySelector('.hclean').hidden=true; h.querySelector('.hmain h2 span').textContent=''; h.querySelectorAll('.hmain h2 button').forEach(b=>b.hidden=true);
    g.innerHTML='<div class="hempty">Документы появятся после входа.</div>'; return; }
  const all=lib.length; lib=recentVisible(lib); // №134: «Недавние» can be cleared / trimmed — documents stay in «Все документы»
  const N=IS_DESK?17:11, shown=lib.slice(0,N);
  h.querySelector('.hmain h2 span').textContent= lib.length>N ? N+' из '+lib.length : (lib.length?String(lib.length):'');
  h.querySelector('.hmain h2 button[data-h=lib]').hidden= lib.length<=N && lib.length===all;
  h.querySelector('.hmain h2 .hclr').hidden= !lib.length;
  g.textContent='';
  if (!lib.length && all){ g.innerHTML='<div class="hempty">«Недавние» пусты. Документы никуда не делись — они в «Все документы».<br>Открой любой — и он снова появится здесь.</div>'; return; }
  if (!lib.length){ g.innerHTML='<div class="hempty">Здесь появятся документы, с которыми ты работаешь на этом устройстве.<br>Открой файл — PSD, PNG, JPG или перетащи его сюда. Пустой холст — «Файл → Новый документ».</div>'; return; }
  shown.forEach((e,i)=>{ const c=document.createElement('button'); c.className='hcard'+(i===0?' last':''); c.title=e.name;
    c.innerHTML='<div class="hth"></div><div class="nm"></div><div class="mt"></div><span class="hx" role="button" tabindex="0" title="Убрать из «Недавних» (документ останется в «Все документы»)" aria-label="Убрать из недавних">×</span>';
    c.querySelector('.nm').textContent=e.file||e.name||'Без названия';
    if (e.pc){ const pm=document.createElement('i'); pcMarkSet(pm, {path:e.pc}); c.querySelector('.nm').prepend(pm); } // №168: from the cloud folder
    c.querySelector('.mt').innerHTML=(i===0?'<b>продолжить</b> · ':'')+escapeHtml(fmtWhen(e.t)+' · '+e.w+'×'+e.h+' · '+(e.n||'?')+' сл.');
    c.onclick=ev=>{ if (ev.target.closest('.hx')){ ev.stopPropagation(); recentHide([e.id]); return; } homeOpen(e.id); }; g.append(c); homeThumb(e.id, c.querySelector('.hth')); }); }
async function homeThumb(id, box){ try{ let b=await idbGet(PFX(id)+'thumb');
    if (!b){ const m=await idbGet(PFX(id)+'meta'); const k=m&&(m.keys||[]).filter(k=>k[0]==='c').pop(); if (k) b=await idbGet(PFX(id)+k); }
    if (!b || !homeOn || !box.isConnected) return; const u=URL.createObjectURL(b); homeUrls.push(u);
    const im=new Image(); im.alt=''; im.onload=()=>im.classList.add('ld'); im.src=u; box.append(im); }catch(_){} }
/* №134: «Недавние» — убрать по одному (× на карточке) или «Очистить» всё. Документы не удаляются: id → время, когда убрали;
   документ возвращается в «Недавние», как только его откроют или он сохранится позже этого времени. */
const RECENT_HIDE='proyavka.recentHide';
function recentHideGet(){ try{ return JSON.parse(localStorage.getItem(RECENT_HIDE)||'{}')||{}; }catch(_){ return {}; } }
function recentHideSet(m){ try{ localStorage.setItem(RECENT_HIDE, JSON.stringify(m)); }catch(_){} }
function recentVisible(lib){ const m=recentHideGet(); return lib.filter(e=>!(m[e.id] && m[e.id]>=(e.t||0))); }
function recentUnhide(id){ const m=recentHideGet(); if (m[id]){ delete m[id]; recentHideSet(m); } }
async function recentHide(ids, quiet){ const m=recentHideGet(), prev={}; let lib=[]; try{ lib=await libGet(); }catch(_){}
  for (const id of ids){ prev[id]=m[id]; const e=lib.find(x=>x.id===id); m[id]=Math.max(Date.now(), (e&&e.t)||0); }
  recentHideSet(m); await homeFill();
  if (!quiet) toastAct(ids.length>1?'«Недавние» очищены · документы — в «Все документы»':'Убрано из «Недавних»', 'Вернуть', async()=>{ const n=recentHideGet(); for (const id of ids){ if (prev[id]) n[id]=prev[id]; else delete n[id]; } recentHideSet(n); if (homeOn) await homeFill(); }); }
async function recentClearAsk(){ let lib=[]; try{ lib=recentVisible(libMine(await libGet())); }catch(_){} if (!lib.length) return;
  dialog('<h3>Очистить «Недавние»?</h3><p>Список станет пустым. Сами документы не удаляются — они останутся в «Все документы», и любой открытый снова вернётся сюда.</p>',
    [['Отмена',null],['Очистить', ()=>{ recentHide(lib.map(e=>e.id)); }, 'pri']]); }
/* ============ №238 «Очистить память», №252 — одной кнопкой ============
   Документы живут рабочими копиями в памяти Проявки (IndexedDB): слои, маски, превью. Удаление копии не трогает файлы на диске,
   в облачной папке и сданное. №252 (её просьба: «кнопкой одной всё очищалось»): одно окно — одна кнопка «Очистить всё»,
   уходит всё, кроме открытых вкладок, плюс обрывки (картинки документов, которых нет в списке). Не молча: если у кого-то
   точно есть правки не в файле (метка unsaved №238 или облачный кат, отставший файл на ПК), их имена — в том же окне, кнопка красная. */
const cleanSize = b => { const mb=b/1048576; return mb>=1024 ? (mb/1024).toFixed(1).replace('.',',')+' ГБ' : mb>=10 ? Math.round(mb)+' МБ' : mb>=0.1 ? mb.toFixed(1).replace('.',',')+' МБ' : Math.max(1,Math.round(b/1024))+' КБ'; };
async function idbDocSizes(){ const d=await idb(); return new Promise((res,rej)=>{ const out=new Map(), r=d.transaction(STORE).objectStore(STORE).openCursor(IDBKeyRange.bound('d:','d:\uffff'));
  r.onsuccess=()=>{ const c=r.result; if (!c){ res(out); return; } const k=String(c.key), j=k.indexOf(':',2), id=j>2?k.slice(2,j):k.slice(2), v=c.value; let n=0;
    if (v instanceof Blob) n=v.size; else if (v && typeof v==='object' && !(typeof FileSystemHandle!=='undefined' && v instanceof FileSystemHandle)) try{ n=JSON.stringify(v).length; }catch(_){}
    const o=out.get(id)||{bytes:0,keys:[]}; o.bytes+=n; o.keys.push(k); out.set(id,o); c.continue(); };
  r.onerror=()=>rej(r.error); }); }
function cleanOpenIds(){ const s=new Set(TABS.list.map(t=>t.id)); if (doc) s.add(doc.id); return s; }
const docNotInFile = m => !!m && (m.unsaved===true || !!(m.pc && m.pc.path && m.pcDirty===true)); // known edits that no file has
async function cleanPlan(){
  const all=await libGet(), mine=libMine(all), open=cleanOpenIds(), sizes=await idbDocSizes();
  const P={ids:[], n:0, bytes:0, unsaved:[], open:0};
  for (const e of mine){ if (open.has(e.id)){ P.open++; continue; }
    let m=null; try{ m=await idbGet(PFX(e.id)+'meta'); }catch(_){}
    P.ids.push(e.id); P.n++; P.bytes+=(sizes.get(e.id)||{bytes:0}).bytes; if (docNotInFile(m)) P.unsaved.push(e.file||e.name||'Без названия'); }
  const known=new Set(all.map(e=>e.id)); for (const [id,o] of sizes) if (!known.has(id) && !open.has(id)){ P.ids.push(id); P.bytes+=o.bytes; }
  return P; }
async function cleanRun(ids){ // one transaction: the list and every key of those documents
  const open=cleanOpenIds(), set=new Set(ids.filter(id=>!open.has(id))); if (!set.size) return 0;
  const sizes=await idbDocSizes(), dels=[]; let bytes=0; for (const id of set){ const o=sizes.get(id); if (o){ dels.push(...o.keys); bytes+=o.bytes; } }
  const lib=(await libGet()).filter(e=>!set.has(e.id)); await idbTx({library:lib}, dels);
  const m=recentHideGet(); let ch=false; for (const id of set) if (m[id]){ delete m[id]; ch=true; } if (ch) recentHideSet(m);
  return bytes; }
async function cleanAsk(){
  if (typeof settle==='function' && !settle()) return;
  busy(true,'Смотрю, что можно убрать…'); let P;
  try{ await flushSave(); P=await cleanPlan(); }catch(e){ busy(false); console.warn('clean', e); toast('Не получилось посмотреть память: '+(e.message||'ошибка'),3500); return; }
  busy(false);
  const nd=n=>homeDocs(n), U=P.unsaved.length;
  if (!P.ids.length){ dialog('<h3>Чистить нечего</h3><p>'+(P.open?'Остались только открытые вкладки — их не трогаю. Закрой — и можно чистить.':'В памяти Проявки пусто.')+'</p>', [['Понятно',null,true]]); return; }
  const html='<h3>Очистить всё?</h3><p>Из памяти Проявки уйдут '+(P.n?nd(P.n)+' · ':'')+cleanSize(P.bytes)+'. Сами файлы на диске, в облачной папке и сданные каты останутся — нужен кадр снова, открой файл.</p>'
    + (P.open?'<p class="clk">Открытые вкладки ('+P.open+') не трогаю.</p>':'')
    + (U?'<p class="clw">⚠ В '+(U===1?'одном':U)+' '+(U===1?'документе':'из них')+' есть правки, которых нет ни в одном файле — они пропадут: <b>'+P.unsaved.slice(0,5).map(escapeHtml).join(', ')+(U>5?' и ещё '+(U-5):'')+'</b>.</p>':'');
  dialog(html, [['Отмена',null],['Очистить всё', ()=>{ go(); }, U?'pri dg':'pri']]);
  async function go(){
    busy(true,'Чищу память…'); let b=0; try{ b=await cleanRun(P.ids); }catch(e){ busy(false); console.warn('clean', e); toast('Очистка не прошла: '+(e.message||'ошибка'),4000); return; }
    busy(false); if (homeOn) await homeFill();
    toast('Очищено'+(P.n?': '+nd(P.n):'')+' · освободилось ≈'+cleanSize(b)+(IS_DESK?'':'. Цифра «занято» может догонять минуту'),4200); }
}
async function homeLogin(){ const h=$('#home'), em=h.querySelector('#hEmail'), k=h.querySelector('#hKey'), err=h.querySelector('.herr'), b=h.querySelector('[data-h=login]');
  if (!em.value.trim() || !k.value.trim()){ err.textContent='Нужны почта и ключ'; return; }
  b.disabled=true; err.textContent='Проверяю…';
  try{ const u=await acctLogin(em.value, k.value); k.value=''; err.textContent=''; toast('Вход: '+(u.name||u.email)); await homeFill(); }
  catch(e){ err.textContent=e.message||'Вход не прошёл'; } b.disabled=false; }
async function homeOpen(id){ try{ localStorage.setItem('proyavka.booting','1'); }catch(_){}
  const ok=await restore(id); try{ localStorage.removeItem('proyavka.booting'); }catch(_){}
  if (!ok){ toast('Документ не открылся',3000); homeFill(); } }
async function closeToHome(){ // the last document: save it, release it, show the home screen
  if (tabBusy()) return; closePops(); if ($('#refwin')) $('#refwin').hidden=true; refDocCur=null;
  if (typeof AE!=='undefined' && !$('#aiedit').hidden) aeClose();
  busy(true,'Сохраняю…'); pcAutoTick('leave').catch(()=>{}); try{ await flushSave(); }catch(_){}
  resetDocState(); try{ await TABS.saveQ; }catch(_){} busy(false);
  for (const t of TABS.list){ t.doc=null; t.st=null; } TABS.list=[]; TABS.cur=null;
  doc=null; sel=null; dirtyDoc=false; try{ localStorage.removeItem('proyavka.cur'); }catch(_){}
  tabsRender(); tabsPersist(); try{ notesRender(); }catch(_){} try{ updateSelBar(); }catch(_){} renderOverlay();
  await homeShow(); }

/* ============ storage diagnostics ============ */
let visit={ls:'—', idb:'—'};
(async()=>{
  try{ const n=(+localStorage.getItem('proyavka.visits')||0)+1; localStorage.setItem('proyavka.visits',n); visit.ls=n; }catch(e){ visit.ls='нет доступа'; }
  try{ const d=await mdb(); const cur=await new Promise(r=>{ const q=d.transaction('m').objectStore('m').get('__visits'); q.onsuccess=()=>r(q.result||0); q.onerror=()=>r(0); });
       await mdbPut('__visits', cur+1); visit.idb=cur+1; }catch(e){ visit.idb='нет доступа'; }
})();
async function storeReport(){
  const rows=[];
  rows.push(['Адрес страницы', location.origin]);
  rows.push(['Открытий (localStorage)', String(visit.ls)]);
  rows.push(['Открытий (IndexedDB)', String(visit.idb)]);
  try{ const e=await navigator.storage.estimate(); rows.push(['Место', `${Math.round(e.usage/1048576)} МБ занято из ${Math.round(e.quota/1048576)} МБ`]); }catch(_){ rows.push(['Место','не сообщается']); }
  try{ rows.push(['Постоянное хранение', (navigator.storage&&navigator.storage.persisted) ? ((await navigator.storage.persisted())?'да':'нет') : 'не поддерживается']); }catch(_){ }
  const all=[...MODELS.runtime,...MODELS.isnet,...MODELS.sam_enc,...MODELS.sam_dec]; let have=0;
  for (const f of all){ if (await mdbGet(f[0])) have++; }
  rows.push(['Частей моделей сохранено', `${have} из ${all.length}`]);
  try{ rows.push(['Документов в памяти', String((await libGet()).length)]); }catch(_){ rows.push(['Документов в памяти','нет доступа']); }
  try{ const tr=JSON.parse(localStorage.getItem('proyavka.trail')||'[]'); if(tr.length) rows.push(['Последние перезапуски', tr.slice(-5).join('\n')]); }catch(_){}
  for (const [k,t] of [['proyavka.errors','Последние ошибки'],['proyavka.boot','Этапы запуска']]){ try{ const a=JSON.parse(localStorage.getItem(k)||'[]'); if(a.length) rows.push([t, a.slice(-6).join('\n')]); }catch(_){} }
  try{ const G=fglGet(); rows.push(['Фильтры на видеокарте', G ? (G.soft?'нет — видеокарта программная, считает процессор':'да')+(G.ren?' · '+G.ren:'') : 'нет — считает процессор']);
       const a=JSON.parse(localStorage.getItem('proyavka.fspeed')||'[]'); if (a.length) rows.push(['Последние фильтры', a.join('\n')]); }catch(_){}
  rows.push(['Сейчас в памяти документа', '≈'+(doc?memMB():0)+' МБ']);
  dialog(`<h3>Проверка памяти</h3><p>Открой это окно, закрой Проявку, открой снова и загляни сюда ещё раз. Если счётчик открытий опять 1 — Safari стирает память этой страницы при закрытии.</p>
    <dl class="gest">${rows.map(r=>`<dt>${escapeHtml(r[0])}</dt><dd>${escapeHtml(r[1])}</dd>`).join('')}</dl>`, [['Закрыть',null,true]]);
}

/* ============ boot ============ */
/* restart detector: if the page comes back while the previous run never said goodbye, Safari closed it (almost always memory) */
function memNote(s){ try{ const a=JSON.parse(localStorage.getItem('proyavka.trail')||'[]'); a.push(new Date().toLocaleTimeString('ru-RU')+' '+s); while(a.length>25) a.shift(); localStorage.setItem('proyavka.trail', JSON.stringify(a)); }catch(_){} }
function crumb(){ try{ sessionStorage.setItem('proyavka.alive', JSON.stringify({t:Date.now(), tool:S.tool, mem:doc?memMB():0, size:doc?doc.w+'×'+doc.h:'', layers:doc?doc.layers.length:0, ai:!!ML.w, sam:!!samEnc})); }catch(_){} }
setInterval(crumb, 2000);
window.addEventListener('pagehide', ()=>{ try{ sessionStorage.removeItem('proyavka.alive'); }catch(_){} });
let crashedBefore=null; try{ crashedBefore=JSON.parse(sessionStorage.getItem('proyavka.alive')||'null'); }catch(_){}
if (crashedBefore){ const c=crashedBefore; memNote(`перезапуск · инструмент ${c.tool} · документ ≈${c.mem} МБ · ${c.size} · слоёв ${c.layers}${c.ai?' · нейросети были открыты':''}`); }
(async function boot(){
  pvLog('скрипт загружен');
  loadPrefs(); $('#mFinger').textContent=S.fingerDraw?'вкл':'выкл'; $('#mPenPick').textContent=S.penHoldPick?'вкл':'выкл'; $('#mHoverX').textContent=hoverCross?'вкл':'выкл';
  setColor(S.color); sizeStage();
  // crash guard: if the previous start died while restoring, start clean and offer the document instead of crashing again
  let crashed=false; try{ crashed=!!localStorage.getItem('proyavka.booting'); localStorage.setItem('proyavka.booting','1'); }catch(_){}
  let ok=false, found=0;
  try{ found = await migrateStorage() || 0; }catch(e){ console.warn('migrate', e); }
  let homeBoot=false; try{ homeBoot=localStorage.getItem('proyavka.home')==='1'; }catch(_){} if (acctNeedsLogin()) homeBoot=true;
  pvLog(crashed?'безопасный запуск':homeBoot?'начальный экран':'открываю документ'); if (!crashed && !homeBoot) ok = await restore(); pvLog(ok?'документ открыт':homeBoot?'без документа':'новый холст');
  if (found) setTimeout(()=>toast('В памяти нашлись прежние картинки: «Файл → Мои документы», карточки «Найдено»',6000), 1500);
  if (!ok) homeShow(); // №98: no automatic empty canvas — the home screen (open a file / recent); a new one is «Файл → Новый» (Ctrl+N)
  tabsBoot();
  shellFilesBoot(); // №237: PSD, открытые двойным кликом в Windows
  // the guard stays on until the restored document has been drawn and lived a few seconds: a crash on the first frames also counts
  setTimeout(()=>{ try{ localStorage.removeItem('proyavka.booting'); }catch(_){} pvLog('запуск прошёл'); }, 6000);
  if (crashed) setTimeout(()=>dialog('<h3>Прошлый запуск не удался</h3><p>Похоже, Проявка закрылась, пока восстанавливала документ. Я открыла чистый холст, а сохранённый документ не тронут.</p>',
    [['Не восстанавливать', null], ['Восстановить документ', ()=>{ (async()=>{ try{ localStorage.setItem('proyavka.booting','1'); }catch(_){} const r=await restore(getCurDoc()); try{ localStorage.removeItem('proyavka.booting'); }catch(_){} if(!r) toast('Сохранённого документа нет'); })(); }, true]]), 600);
  setTool('brush'); syncSliders();
  if (crashedBefore) setTimeout(()=>toast('Safari перезапустил Проявку (похоже, не хватило памяти). Документ восстановлен с последнего автосохранения',6000), 900);
  if (stage.clientWidth >= 900){ showLayers(true); fitView(); }
  window.addEventListener('resize', ()=>{ sizeStage(); fitOpts(); });
  let seen=false; try{ seen=localStorage.getItem('kadr.help')==='1'; }catch(e){}
  const sp=$('#splash'); setTimeout(()=>{ sp.classList.add('out'); setTimeout(()=>sp.remove(),400); }, 450);
  if (!seen) showHelp();
})();
