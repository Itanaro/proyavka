/* Проявка · js/ideogram.js — №223 «✦ Ideogram на ПК»: правка кадра словами локальной моделью Ideogram 4.6 на видеокарте компьютера.
   Файлы грузятся по порядку (index.html), общие переменные и функции — глобальные. */

/* ============ №223 Ideogram 4.6 (open weights) runs on her 4090 as a small server, switched on by a toggle in her Stable
   Diffusion remote («пульт»). The frame (everything visible, ≤2000 px) goes to the bridge, the bridge hands it to the
   server, ~1 min later the whole edited frame comes back. It lands on TOP of the stack as a layer «✦ Ideogram · …»;
   with a selection — masked by it (the model has no mask of its own, the selection is ours). «Snapback» (on by default)
   returns every pixel the edit did not touch from the original; for big changes it leaves ghosts — then switch it off.
   First preset: skin colour (who + tone), the rest — any words. Variants of one press stay in the same layer, ‹ › flips them. ============ */
let ideo=null; // {mode, who, tone, custom, text, snap, busy, st, variants:[{c,words,sec}], idx, layer, mask, entry, job, cancelled}
const ID_KEY='proyavka.ideogram';
const ID_WHO=[['woman','Девушка','the woman'],['man','Мужчина','the man'],['all','Все','every person in the image']];
const ID_TONES=[['porcelain','Фарфоровая','very pale porcelain'],['fair','Светлая','fair light'],['peach','Персиковая','warm peachy'],['olive','Оливковая','olive'],
  ['tan','Загар','sun-kissed golden tanned'],['swarthy','Смуглая','deep tan, swarthy'],['dark','Тёмная','dark brown'],['own','Свой','']];
function idLoad(){ let s={}; try{ s=JSON.parse(localStorage.getItem(ID_KEY)||'{}')||{}; }catch(_){ } return s; }
function idSave(){ const I=ideo; if (!I) return; try{ localStorage.setItem(ID_KEY, JSON.stringify({mode:I.mode, who:I.who, tone:I.tone, custom:I.custom, text:I.text, snap:I.snap})); }catch(_){ } }
const idAlive=()=> !!(ideo && ideo.layer && doc && doc.layers.includes(ideo.layer));

function idOpen(){
  if (!doc) return;
  if (!ideo){ const s=idLoad(); ideo={mode:s.mode||'skin', who:s.who||'woman', tone:s.tone||'tan', custom:s.custom||'', text:s.text||'', snap:s.snap!==false, busy:null, st:'', variants:[], idx:-1, layer:null}; }
  $('#idbar').hidden=false; idBuild(); dockPlace($('#idbar')); idPing();
}
function idClose(){ const I=ideo; if (!I) return; if (I.busy) idStop(); $('#idbar').hidden=true;
  if (idAlive()) toast('Ideogram лёг слоем «'+I.layer.name+'»'+(I.layer.mask?' с маской выделения':'')+' — можно править маску кистью',2400);
  I.layer=null; I.variants=[]; I.idx=-1; }
async function idPing(){ const I=ideo; if (!I) return;
  try{ const s=await (await sdFetch('/ideo/ping',{},9000)).json();
    I.st = !s.up ? 'выключен — включи тумблером в пульте' : s.state==='loading' ? 'загружается (~2 мин после включения)…' : s.state==='busy' ? 'занят другой правкой' : s.state==='error' ? 'ошибка: '+(s.error||'') : 'на связи';
    I.up = !!s.up && s.state!=='error'; }
  catch(e){ I.st='мост на ПК не отвечает'; I.up=false; }
  if (!$('#idbar').hidden && !I.busy) idBuild();
  if (I.up===true && /загружается/.test(I.st) && !$('#idbar').hidden) setTimeout(idPing, 8000); }

function idPrompt(){ const I=ideo;
  if (I.mode==='skin'){ const who=(ID_WHO.find(w=>w[0]===I.who)||ID_WHO[0])[2], t=ID_TONES.find(x=>x[0]===I.tone)||ID_TONES[4];
    const tone = t[0]==='own' ? String(I.custom||'').trim() : t[2]; if (!tone) return '';
    return 'Change the skin tone of '+who+' to '+tone+' skin. Apply it evenly to the face, neck, body, arms and legs, natural and realistic, '+
      'keeping the same skin texture, shading, highlights and lighting. The face must stay identical: same facial features, shape, eyes, nose, lips and expression — only the skin colour changes. '+
      'Keep everything else exactly the same: hair, pose, clothing, background, colours and composition.'; }
  const t=String(I.text||'').trim(); if (!t) return '';
  if (/keep everything|остальное (оставь|не трогай)|всё остальное/i.test(t)) return t;
  return /[а-яё]/i.test(t) ? t.replace(/[.\s]*$/,'')+'. Всё остальное оставь точно таким же.' : t.replace(/[.\s]*$/,'')+'. Keep everything else exactly the same.'; }
function idLabel(){ const I=ideo;
  if (I.mode==='skin'){ const t=ID_TONES.find(x=>x[0]===I.tone)||ID_TONES[4], w=ID_WHO.find(x=>x[0]===I.who)||ID_WHO[0];
    return 'кожа '+(t[0]==='own' ? String(I.custom||'').trim() : t[1].toLowerCase())+(w[0]==='all'?'':' · '+w[1].toLowerCase()); }
  return String(I.text||'').trim().slice(0,40); }

function idBuild(){
  const I=ideo, box=$('#idbar'); if (!I) return; box.textContent='';
  const btn=(t,fn,cls,dis)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if (cls) b.className=cls; b.disabled=!!dis; return b; };
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Ideogram на ПК <span></span>';
  head.lastChild.textContent = I.busy || I.st || 'проверяю связь…'; box.append(head);
  { const r=document.createElement('div'); r.className='seg idmode';
    for (const [m,t] of [['skin','Цвет кожи'],['free','Своя правка']]){ const b=btn(t,()=>{ I.mode=m; idSave(); idBuild(); }, I.mode===m?'on':'', I.busy); r.append(b); }
    box.append(r); }
  if (I.mode==='skin'){
    const row=(label, list, key)=>{ const r=document.createElement('div'); r.className='idrow'; const lb=document.createElement('label'); lb.textContent=label; r.append(lb);
      const w=document.createElement('div'); w.className='wchips'; for (const it of list){ const b=btn(it[1],()=>{ I[key]=it[0]; idSave(); idBuild(); if (key==='tone' && it[0]==='own') setTimeout(()=>{ const f=$('#idOwn'); if (f) f.focus(); },0); }, 'chk'+(I[key]===it[0]?' on':''), I.busy); w.append(b); }
      r.append(w); box.append(r); };
    row('Кому', ID_WHO, 'who'); row('Тон', ID_TONES, 'tone');
    if (I.tone==='own'){ const f=document.createElement('input'); f.id='idOwn'; f.className='idfield'; f.placeholder='например: honey-beige, cool ivory, warm caramel'; f.value=I.custom; f.disabled=!!I.busy; f.spellcheck=false;
      f.oninput=()=>{ I.custom=f.value; idSave(); }; f.addEventListener('keydown',e=>{ e.stopPropagation(); if (e.key==='Enter'){ e.preventDefault(); idGo(); } }); box.append(f); }
  } else {
    const ta=document.createElement('textarea'); ta.id='idText'; ta.rows=2; ta.spellcheck=false; ta.value=I.text; ta.disabled=!!I.busy;
    ta.placeholder='что поменять: «за окном глубокая ночь», «make her hair longer and wavy»…';
    ta.oninput=()=>{ I.text=ta.value; idSave(); };
    ta.addEventListener('keydown',e=>{ e.stopPropagation(); if (e.key==='Enter' && !e.shiftKey){ e.preventDefault(); idGo(); } else if (e.key==='Escape'){ e.preventDefault(); ta.blur(); idClose(); } });
    box.append(ta); }
  { const r=document.createElement('div'); r.className='idrow'; const lb=document.createElement('label'); lb.textContent='Беречь нетронутое'; r.append(lb);
    const b=btn(I.snap?'вкл':'выкл',()=>{ I.snap=!I.snap; idSave(); idBuild(); }, 'chk'+(I.snap?' on':''), I.busy);
    b.title='Snapback: всё, что модель не меняла, возвращается пиксель в пиксель из оригинала. Для крупных правок (раздеть, сменить позу) выключай — иначе остаются полупрозрачные «призраки».';
    r.append(b); box.append(r); }
  if (I.variants.length>1){ const r=document.createElement('div'); r.className='idrow'; const lb=document.createElement('label'); lb.textContent='Вариант'; r.append(lb);
    const w=document.createElement('div'); w.className='wchips';
    w.append(btn('‹',()=>idPick(I.idx-1),'chk',I.busy||I.idx<=0)); const n=document.createElement('span'); n.className='idn'; n.textContent=(I.idx+1)+' из '+I.variants.length; w.append(n); w.append(btn('›',()=>idPick(I.idx+1),'chk',I.busy||I.idx>=I.variants.length-1));
    r.append(w); box.append(r); }
  if (!I.busy){ const g=document.createElement('div'); g.className='gh';
    g.textContent = (sel ? 'Есть выделение — результат ляжет только в нём (маской). ' : 'Модель меняет весь кадр по словам; ограничить — выдели область. ')+
      'Около минуты. Включается тумблером «Ideogram» в пульте Stable Diffusion; Forge и Стейбл при этом лучше выключить — вместе не влезут в видеокарту.';
    box.append(g); }
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  if (I.busy) foot.append(sp, btn('Стоп', idStop));
  else { foot.append(btn('Связь', ()=>{ I.st='проверяю связь…'; idBuild(); idPing(); }), sp, btn('Закрыть', idClose));
    foot.append(btn(idAlive() ? '✦ Ещё вариант' : '✦ Сделать', idGo, 'pri')); }
  box.append(foot);
}

function idFrame(){ // everything visible, ≤2000 px on the long side (the server's ceiling on a 24 GB card)
  const k=Math.min(1, 2000/Math.max(doc.w,doc.h)), w=Math.max(16,Math.round(doc.w*k)), h=Math.max(16,Math.round(doc.h*k));
  const c=mk(w,h), x=ctx2(c); x.fillStyle='#fff'; x.fillRect(0,0,w,h); x.imageSmoothingQuality='high';
  const was=idAlive() ? ideo.layer.visible : null; if (was!=null) ideo.layer.visible=false; // a new variant is made from the frame without the previous one
  try{ x.drawImage(compositeRegion({x:0,y:0,w:doc.w,h:doc.h},w,h),0,0); } finally { if (was!=null) ideo.layer.visible=was; }
  return c; }
async function idGo(){
  const I=ideo; if (!I || I.busy || !doc) return;
  const prompt=idPrompt(); if (!prompt){ toast(I.mode==='skin' ? 'Впиши свой тон кожи' : 'Напиши, что поменять', 2200); return; }
  if (!idAlive()){ I.variants=[]; I.idx=-1; I.mask=null; if (sel){ const m=mk(doc.w,doc.h); ctx2(m).drawImage(sel.mask,0,0); I.mask=m; } }
  I.cancelled=false; I.job=null; I.busy='отправляю кадр на компьютер…'; idBuild();
  const t0=Date.now(), label=idLabel();
  try{
    const img=idFrame();
    const r=await sdFetch('/ideo/job',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({img:dataURL(img,'image/jpeg',0.95), prompt, snapback:I.snap, seed:Math.floor(Math.random()*2147483647)})},120000);
    const j=await r.json(); if (!r.ok || !j.id) throw new Error(j.error||('мост ответил '+r.status));
    I.job=j.id; let res=null;
    for (;;){
      if (I.cancelled) throw new Error('cancel');
      await new Promise(f=>setTimeout(f,2000));
      const s=await (await sdFetch('/ideo/job/'+I.job,{},30000)).json();
      if (s.state==='done'){ res=s; break; }
      if (s.state==='error') throw new Error(s.msg||'ошибка Ideogram');
      if (s.state==='cancel') throw new Error('cancel');
      if (s.error) throw new Error(s.error);
      if (Date.now()-t0>600000) throw new Error('Ideogram не ответил за 10 минут');
      const b='Ideogram рисует… '+Math.round((Date.now()-t0)/1000)+' с'; if (I.busy!==b){ I.busy=b; head(); } }
    const bm=await createImageBitmap(await (await fetch(res.img)).blob()), c=mk(doc.w,doc.h), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(bm,0,0,doc.w,doc.h); bm.close&&bm.close();
    I.variants.push({c, words:label, sec:res.seconds}); I.busy=null; idPick(I.variants.length-1);
    toast('Готово · '+Math.round((Date.now()-t0)/1000)+' с'+(I.variants.length>1?' · вариантов: '+I.variants.length:''),1800);
  }catch(e){ I.busy=null; I.job=null; idBuild();
    if (e.message==='cancel') toast('Остановлено',1200); else { console.warn('Ideogram:', e.message); toast('Ideogram: '+psErr(e),6000); idPing(); } }
  function head(){ const s=$('#idbar .eh span'); if (s) s.textContent=I.busy; }
}
function idStop(){ const I=ideo; if (!I || !I.busy) return; I.cancelled=true; if (I.job){ try{ sdFetch('/ideo/cancel/'+I.job,{method:'POST'},8000).catch(()=>{}); }catch(_){ } } }
function idPick(i){ const I=ideo; if (!I || !I.variants[i]) return; I.idx=i; const v=I.variants[i], name='✦ Ideogram · '+v.words;
  if (!idAlive()){ const L=newLayer(name);
    if (I.mask){ const m=newMask(L); m.ctx.clearRect(0,0,doc.w,doc.h); m.ctx.drawImage(I.mask,0,0); L.mask=m; }
    // a picture of the whole frame — on top of everything, outside groups (like a stamp, Ctrl+Alt+Shift+E)
    const prev=doc.active, ins=()=>{ L.parent=null; doc.layers.push(L); doc.active=doc.layers.length-1; doc.editMask=false; },
      rem=()=>{ const k=doc.layers.indexOf(L); if (k>=0) doc.layers.splice(k,1); doc.active=clamp(prev,0,doc.layers.length-1); if (ideo && ideo.layer===L){ ideo.layer=null; ideo.variants=[]; ideo.idx=-1; if (!$('#idbar').hidden) idBuild(); } };
    ins(); pushHist({undo:rem, redo:ins, bytes:doc.w*doc.h*4}); I.layer=L; }
  const L=I.layer; if (L.name!==name){ L.name=name; }
  L.ctx.clearRect(0,0,doc.w,doc.h); L.ctx.drawImage(v.c,0,0); L.dirty=true; thumbSoon(L); layersChanged(); markDirty(); requestRender(); idBuild(); }
