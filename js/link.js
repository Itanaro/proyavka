/* №224 Связка с ПК (11.12.2026).
   1) Кнопка «ПК» в верхней панели: три лампочки (Стейбл, Фотошоп для заливки, Ideogram) и окно с тумблерами пульта Стейбла.
      Тумблер в Проявке = её рука на тумблере пульта: мост только передаёт нажатие, сам ничего не включает (правило 27.11 и 07.12).
   2) Айпад ↔ ПК вживую: каждая Проявка раз в 5 с говорит мосту, что у неё открыто и давно ли её трогали.
      Перешла к другому устройству — прежнее тут же досылает правки в облачную папку, а это подтягивает свежий файл
      и встаёт на то же место (слой, масштаб, куда смотрела). Документ только на одном устройстве — его можно «забрать». */

/* ---------- лампочки и тумблеры пульта ---------- */
const PULT={st:null, at:0, busy:'', open:false, t:0};
const PULT_ROWS=[['sd','Stable Diffusion','SD-ретушь, SD Inpaint'],['ps','Фотошоп для заливки','«Через Фотошоп» в генерации'],['ideo','Ideogram','✦ Ideogram на ПК'],['krea','Krea-студия','черновики по описанию']];
const pultOk=()=> !!sdBase() && (BR.pult|0)>=1;
function pultState(k){ const s=PULT.st, o=s && s[k]; return o && o.state || 'off'; }
function pultLamp(st){ return st==='on' ? 'on' : (st==='starting'||st==='stopping') ? 'wait' : st==='error' ? 'err' : st==='nopanel' ? 'warn' : 'off'; }
function pultWord(k, o){ const st=o && o.state || 'off';
  if (st==='on') return k==='sd' ? 'работает'+(o.model?' · '+String(o.model).replace(/\.(safetensors|ckpt)$/i,'').replace(/\s*\[[0-9a-f]+\]$/i,''):'') : (o.busy ? 'работает · занят' : 'работает');
  return {starting:'включается…', stopping:'выключается…', nopanel:'Фотошоп открыт, плагин молчит', error:'ошибка'+(o.error?': '+o.error:'')}[st] || 'выключен'; }
async function pultLoad(){
  if (!pultOk()){ PULT.st=null; pultPaint(); return null; }
  try{ const r=await sdFetch('/pult/state',{},6000); PULT.st=await r.json(); PULT.at=Date.now(); }
  catch(e){ PULT.st=null; }
  pultPaint(); return PULT.st; }
function pultPaint(){
  const b=$('#bPC'); if (b){ const ok=pultOk() && PULT.st;
    b.classList.toggle('off', !sdBase());
    b.querySelectorAll('i[data-k]').forEach(i=>{ i.className=ok ? pultLamp(pultState(i.dataset.k)) : 'off'; });
    b.title = !sdBase() ? 'Компьютер не на связи' : !ok ? 'Компьютер на связи' : 'Компьютер: '+PULT_ROWS.filter(([k])=>k!=='krea'||PULT.st.krea).map(([k,n])=>n+' — '+pultWord(k, PULT.st[k])).join(' · '); }
  if (PULT.open) pultBuild(); }
function pultBuild(){
  const m=$('#pcmenu'); if (!m) return; const s=PULT.st, via=sdBase() ? (BR.base && BR.base===clean(genCfg.sdRemote) && BR.base!==clean(genCfg.sdUrl) ? 'через Tailscale' : (IS_DESK && BR.local && BR.base===BR.local ? 'этот компьютер' : 'домашняя сеть')) : '';
  let h='<div class="pch"><b>Компьютер</b><span class="pcl '+(sdBase()?'on':'off')+'"><i></i>'+(sdBase()?'мост на связи · '+via:'мост не отвечает')+'</span></div>';
  if (!sdBase()) h+='<p class="pcn">Проявка не достаёт до ПК. Он включён? Мост поднимается сам вместе с Windows.</p>';
  else if (!(BR.pult|0)) h+='<p class="pcn">Мост на ПК старый — лампочки появятся, когда он обновится (сам, за минуту).</p>';
  else if (!s) h+='<p class="pcn">Спрашиваю у ПК…</p>';
  else {
    for (const [k,n,d] of PULT_ROWS){ const o=s[k]||{}, st=o.state||'off', on=st==='on'||st==='starting'||st==='nopanel', wait=st==='starting'||st==='stopping'||PULT.busy===k;
      if (k!=='sd' && s[k]==null && (s.pult || k==='krea')) continue; // этого тумблера нет в пульте (сборка коллег)
      h+='<div class="pcr"><i class="'+pultLamp(st)+'"></i><div class="pct"><b>'+n+'</b><small>'+catsEsc(pultWord(k,o))+(st==='off'?' · '+d:'')+'</small></div>'
        +(k==='krea' && (BR.krea|0) && (s.pult || !IS_DESK) ? '<button class="pcgo" data-pc="krea">Открыть</button>' : '')
        +'<button class="pcsw'+(on?' on':'')+(wait?' wait':'')+'" data-k="'+k+'" aria-label="'+n+'"'+(s.pult?'':' disabled')+'><i></i></button></div>'; }
    const v=s.vram||{}; if (v.total){ const p=Math.max(0,Math.min(1,v.used/v.total)); h+='<div class="pcv"><span>Видеопамять</span><div><i style="width:'+Math.round(p*100)+'%" class="'+(p>0.9?'hot':'')+'"></i></div><small>'+(v.used/1024).toFixed(1)+' из '+(v.total/1024).toFixed(0)+' ГБ</small></div>'; }
    if (!s.pult) h+='<p class="pcn">Пульт Стейбла на ПК закрыт — лампочки горят по факту, а тумблеры не работают.</p><div class="pcb"><button data-pc="open">Открыть пульт на ПК</button></div>';
    else h+='<p class="pcn">Включается только по твоему тумблеру — как в пульте на ПК.</p>'; }
  m.innerHTML=h;
  m.querySelectorAll('.pcsw').forEach(b=>b.onclick=e=>{ e.stopPropagation(); pultToggle(b.dataset.k); });
  const g=m.querySelector('[data-pc="krea"]'); if (g) g.onclick=e=>{ e.stopPropagation(); kreaOpen(); };
  const o=m.querySelector('[data-pc="open"]'); if (o) o.onclick=async e=>{ e.stopPropagation(); o.disabled=true; o.textContent='Открываю…';
    try{ const r=await sdFetch('/pult/open',{method:'POST'},10000); const j=await r.json(); if (!r.ok) throw new Error(j.error||r.status); toast('Пульт открывается на ПК — секунд 5',2200); setTimeout(pultLoad,4000); setTimeout(pultLoad,8000); }
    catch(err){ toast('Не открылся: '+(err.message||err),3500); o.disabled=false; o.textContent='Открыть пульт на ПК'; } }; }
// №272 Krea-студия: на ПК — своё окно (через пульт), на айпаде — страница с моста; рисует в обоих случаях видеокарта ПК.
// Krea выключена — на айпаде откроется страница с кнопкой «Включить Krea»: сама по себе она не включается
function kreaOpen(){
  if (!IS_DESK){ $('#pcmenu').hidden=true; PULT.open=false; window.open(sdBase()+'/krea/','_blank'); return; }
  sdFetch('/pult/act?what=krea&on=win',{method:'POST'},12000).then(async r=>{ const j=await r.json(); if (!r.ok) throw new Error(j.error||r.status); PULT.st=j; pultPaint(); toast('Открываю Krea-студию',2000); }).catch(e=>toast('Не открылась: '+(e.message||e),4000)); }
async function pultAct(k, on){
  PULT.busy=k; pultBuild();
  try{ const r=await sdFetch('/pult/act?what='+k+'&on='+(on?1:0),{method:'POST'},12000); const j=await r.json(); if (!r.ok) throw new Error(j.error||('мост ответил '+r.status)); PULT.st=j; }
  catch(e){ toast('Пульт: '+(e.message||e),4000); }
  PULT.busy=''; pultPaint();
  const n=PULT_ROWS.find(x=>x[0]===k)[1]; toast(n+(on?' включается — '+(k==='ideo'?'около 2 минут':k==='ps'?'около минуты':'около минуты'):' выключается'),2200); }
function pultToggle(k){
  const s=PULT.st; if (!s || !s.pult || PULT.busy) return; const st=pultState(k), on=!(st==='on'||st==='starting'||st==='nopanel');
  if (!on && (st==='stopping')) return;
  const big=x=>pultState(x)==='on'||pultState(x)==='starting';
  if (on && k==='ideo' && big('sd')) return dialog('<h3>Ideogram и Стейбл вместе не влезут в видеокарту</h3><p>Ideogram держит 17–23 ГБ. Выключить Стейбл и включить Ideogram?</p>',
    [['Выключить Стейбл и включить', async ()=>{ await pultAct('sd',false); setTimeout(()=>pultAct('ideo',true),1500); }, true], ['Включить оба', ()=>pultAct('ideo',true)], ['Отмена', null]]);
  if (on && k==='sd' && big('ideo')) return dialog('<h3>Стейбл и Ideogram вместе не влезут в видеокарту</h3><p>Выключить Ideogram и включить Стейбл?</p>',
    [['Выключить Ideogram и включить', async ()=>{ await pultAct('ideo',false); setTimeout(()=>pultAct('sd',true),1500); }, true], ['Включить оба', ()=>pultAct('sd',true)], ['Отмена', null]]);
  const foe=['ideo','sd'].find(big);
  if (on && k==='krea' && foe){ const n=PULT_ROWS.find(x=>x[0]===foe)[1];
    return dialog('<h3>Krea и '+n+' вместе не влезут в видеокарту</h3><p>Выключить '+n+' и включить Krea?</p>',
      [['Выключить '+n+' и включить', async ()=>{ await pultAct(foe,false); setTimeout(()=>pultAct('krea',true),1500); }, true], ['Включить оба', ()=>pultAct('krea',true)], ['Отмена', null]]); }
  pultAct(k, on); }
function pultOpen(e){ if (e) e.stopPropagation(); closePops('pcmenu'); const m=$('#pcmenu'); if (!m.hidden){ m.hidden=true; PULT.open=false; return; }
  PULT.open=true; pultBuild(); const r=$('#bPC').getBoundingClientRect(); m.style.left=Math.max(8, Math.min(innerWidth-m.offsetWidth-8, Math.round(r.left)))+'px'; m.hidden=false;
  m.style.left=Math.max(8, Math.min(innerWidth-m.offsetWidth-8, Math.round(r.left)))+'px';
  if (!sdBase()) bridgePick(true).then(()=>pultLoad()); else pultLoad(); }
{ const b=$('#bPC'); if (b) b.onclick=pultOpen; const m=$('#pcmenu'); if (m) m.addEventListener('pointerdown', e=>e.stopPropagation()); }
// лампочки: раз в 30 с; окно открыто — раз в 2 с (видно, как «включается…» становится «работает»)
setInterval(()=>{ const m=$('#pcmenu'); PULT.open=!!(m && !m.hidden); if (document.visibilityState!=='visible') return;
  if (PULT.open ? Date.now()-PULT.at>1800 : Date.now()-PULT.at>30000) pultLoad(); }, 1000);
setTimeout(pultLoad, 2500); document.addEventListener('visibilitychange', ()=>{ if (document.visibilityState==='visible') setTimeout(pultLoad, 1800); });

/* ---------- айпад ↔ ПК вживую ---------- */
const LK={dev:'', others:[], wakeAt:Date.now(), lastIn:Date.now(), flushedFor:0, offer:null, taking:false, asked:0, waitSince:0, skip:'', busy:false, nextAt:0};
try{ LK.dev=localStorage.getItem('proyavka.dev')||''; if (!LK.dev){ LK.dev=(IS_DESK?'pc-':'pad-')+Math.random().toString(36).slice(2,10); localStorage.setItem('proyavka.dev', LK.dev); } }catch(_){ LK.dev=(IS_DESK?'pc-':'pad-')+Math.random().toString(36).slice(2,10); }
const LK_LABEL=IS_DESK?'ПК':'айпад';
const lkOk=()=> !!sdBase() && (BR.pres|0)>=1 && (BR.cats|0)>=3;
const lkIdle=()=> Date.now()-Math.max(pcInputT, LK.wakeAt);
function lkWake(){ LK.wakeAt=Date.now(); LK.skip=''; LK.nextAt=0; setTimeout(lkTick, 300); }
document.addEventListener('visibilitychange', ()=>{ if (document.visibilityState==='visible') lkWake(); });
window.addEventListener('focus', ()=>{ if (Date.now()-Math.max(pcInputT, LK.wakeAt)>60000) lkWake(); });
for (const ev of ['pointerdown','keydown']) document.addEventListener(ev, ()=>{ const was=Math.max(LK.lastIn, LK.wakeAt); LK.lastIn=Date.now(); if (Date.now()-was>90000) lkWake(); }, {capture:true, passive:true});
function lkMine(){ const D=doc, o={dev:LK.dev, label:LK_LABEL, idle:Math.round(lkIdle()), home:!!homeOn};
  if (D && !homeOn){ o.name=docLabel(D);
    if (D.pc){ o.path=D.pc.path; o.mtime=D.pc.mtime||0; o.dirty=!!(D.pcDirty || D.pcQueued || pcAutoBusy); }
    else o.local=true;
    const L=AL&&AL(); if (L) o.layer={i:doc.layers.indexOf(L), n:L.name};
    try{ const F=viewFree(), c=Math.cos(view.r)*view.s, sn=Math.sin(view.r)*view.s, px=F.L+F.W/2-view.x, py=F.T+F.H/2-view.y, det=c*c+sn*sn;
      const fit=Math.min(F.W/doc.w, F.H/doc.h)*0.92; o.view={cx:Math.round((c*px+sn*py)/det), cy:Math.round((-sn*px+c*py)/det), z:+(view.s/fit).toFixed(3), r:+view.r.toFixed(4)}; }catch(_){} }
  return o; }
async function lkTick(){
  if (LK.busy || !lkOk() || document.visibilityState!=='visible') return; LK.busy=true;
  try{ const body=lkMine(); if (LK.ask){ Object.assign(body, LK.ask); LK.ask=null; }
    const r=await sdFetch('/presence',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)},8000); if (!r.ok) return;
    const j=await r.json(); LK.others=(j.others||[]).filter(o=>o.seen_ago<30000);
    for (const a of j.asks||[]) await lkAnswer(a);
    await lkThink(); }
  catch(_){} finally{ LK.busy=false; } }
async function lkAnswer(a){ // другое устройство просит: «сохрани в облачную папку» (документ только здесь) или «дошли правки»
  const D=doc; if (!D || homeOn) return;
  if (a.what==='save' && !D.pc){ if (!settle()) return; toast('Айпад забирает «'+docLabel(D)+'» — сохраняю его в облачную папку',2600); await lkSaveSilent(D); return; }
  if (D.pc && (D.pcDirty || D.pcQueued)) await pcAutoTick('leave'); }
async function lkSaveSilent(D){ // как «Сохранить в облачную папку», только без вопросов: имя занято — рядом, «имя 2.psd»
  let dir=catsLs(CATS_SAVE_DIR)||''; const stem=String(D.fileName||safeName()).replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|]+/g,'_').trim()||'Без названия';
  let items=[]; try{ const r=await catsFetch('/files/list?p='+encodeURIComponent(dir)); const j=await r.json(); if (!r.ok) throw 0; items=j.items||[]; dir=j.path||dir; }
  catch(_){ dir=''; try{ const r=await catsFetch('/files/list?p='); items=(await r.json()).items||[]; }catch(__){ return false; } }
  const has=n=>items.some(x=>!x.dir && x.name.toLowerCase()===n.toLowerCase()); let name=stem+'.psd', k=2; while (has(name)) name=stem+' '+(k++)+'.psd';
  return catsWrite(D, catsJoin(dir,name), -1); }
function lkBest(){ return LK.others.filter(o=>!o.home && (o.path || o.local)).sort((a,b)=>a.input_ago-b.input_ago)[0] || null; }
async function lkThink(){
  const o=lkBest(), D=doc, myIdle=lkIdle();
  if (!o){ lkOffer(null); return; }
  const theyNewer = o.input_ago+3000 < myIdle; // хозяйка сейчас там, а не здесь
  // 1) она ушла к другому устройству — дослать свои правки сразу, не ждать 20 с тишины
  if (theyNewer && D && D.pc && (D.pcDirty || D.pcQueued) && LK.flushedFor!==Math.round((Date.now()-o.input_ago)/5000)){
    LK.flushedFor=Math.round((Date.now()-o.input_ago)/5000); if (D.pcQueued) catsFlush(); else pcAutoTick('leave'); }
  // 2) она пришла сюда (или здесь давно не трогали, а там свежее) — предложить / подтянуть
  const here = D && D.pc && o.path && D.pc.path===o.path, newer = o.path && (!here || (o.mtime||0) > (D.pc.mtime||0)+2);
  // она там, а здесь тот же кат, тут давно не трогали и нечего досылать — тихо подтянуть заранее: вернётся — уже свежее
  if (theyNewer && here && newer && !o.dirty && myIdle>60000 && !(D.pcDirty||D.pcQueued)) return lkTake(o, true);
  const want = Date.now()-LK.wakeAt<90000; // только что взяла это устройство — предложить (потом не мозолить глаза)
  if (!want || (here && !newer && !o.dirty)){ lkOffer(null); return; }
  const key=(o.path||'local:'+o.name)+'@'+(o.mtime||0); if (LK.skip===key){ lkOffer(null); return; }
  if (o.dirty){ if (!LK.waitSince) LK.waitSince=Date.now(); lkOffer(o, Date.now()-LK.waitSince<40000 ? 'wait' : 'stuck'); LK.nextAt=Date.now()+2000; return; }
  LK.waitSince=0;
  if (o.local){ lkOffer(o, LK.asked && Date.now()-LK.asked<30000 ? 'saving' : 'local'); if (LK.asked) LK.nextAt=Date.now()+2000; return; }
  if (LK.asked && Date.now()-LK.asked<60000 && o.path){ LK.asked=0; return lkTake(o); } // забирали — оно легло в папку, открываем
  // тот же кат открыт здесь, здесь нечего досылать, и она только что взяла это устройство — подтянуть самой, без вопросов
  if (here && newer && !(D.pcDirty||D.pcQueued)) return lkTake(o, true);
  lkOffer(o, 'ready'); }
function lkOffer(o, mode){ const c=$('#lkChip'); if (!c) return; LK.offer=o?{o,mode}:null;
  if (!o){ c.hidden=true; return; }
  const from=o.label==='ПК'?'с ПК':o.label==='айпад'?'с айпада':'с '+o.label, nm='«'+String(o.name||catsName(o.path||'')).replace(/\.ps[db]$/i,'')+'»';
  c.querySelector('span').textContent = mode==='wait' ? catsCap(o.label)+' досылает '+nm+'…' : mode==='saving' ? catsCap(o.label)+' сохраняет '+nm+'…' : mode==='stuck' ? nm+' '+from+' — там не всё ушло' : 'Продолжить '+nm+' '+from;
  c.classList.toggle('wait', mode==='wait'||mode==='saving'); c.hidden=false; c.title = mode==='local' ? nm+' есть только на '+(o.label==='ПК'?'ПК':'айпаде')+' — нажми, и оно само сохранится в облачную папку и откроется здесь' : mode==='stuck' ? 'Там есть правки, которые не ушли в облачную папку. Нажми — открою то, что уже лежит на ПК' : 'Открыть здесь с того же места: слой, масштаб, куда смотрела'; }
const catsCap=t=>{ t=String(t||''); return t==='ПК'?'ПК':t.charAt(0).toUpperCase()+t.slice(1); };
async function lkChipTap(e){ e.stopPropagation(); const f=LK.offer; if (!f) return; const {o,mode}=f;
  if (mode==='wait'||mode==='saving') return;
  if (mode==='local'){ LK.asked=Date.now(); LK.ask={ask:'save', to:o.dev}; lkOffer(o,'saving'); setTimeout(lkTick,200); return; }
  lkTake(o); }
async function lkTake(o, quiet){
  if (LK.taking) return; LK.taking=true; lkOffer(null); LK.skip=(o.path)+'@'+(o.mtime||0);
  try{ if (!settle()) return;
    const tabs=TABS.list.filter(t=>(t.doc&&t.doc.pc&&t.doc.pc.path===o.path) || (!t.doc&&t.pc&&t.pc.path===o.path)), olds=[];
    for (const t of tabs){ let dirty=false; if (t.doc) dirty=!!(t.doc.pcDirty||t.doc.pcQueued); else try{ const m=await idbGet(PFX(t.id)+'meta'); dirty=!!(m&&m.pcDirty); }catch(_){}
      if (dirty){ toastAct('Здесь у «'+catsName(o.path)+'» есть свои правки, которые не ушли на ПК — не затираю.', 'Открыть свежий рядом', ()=>lkOpen(o, [], false), 9000); return; }
      olds.push(t.id); }
    await lkOpen(o, olds, quiet); }
  finally{ LK.taking=false; } }
async function lkOpen(o, olds, quiet){
  await catsOpenFile(o.path, {size:o.size, mtime:o.mtime}, true);
  const D=doc; if (!D || !D.pc || D.pc.path!==o.path) return;
  for (const id of olds) if (id!==D.id) try{ await deleteDoc(id); }catch(_){}
  lkPlace(o); LK.skip=o.path+'@'+(D.pc.mtime||o.mtime||0);
  toast((quiet?'Подтянула свежий':'Открыла')+' «'+catsName(o.path)+'» '+(o.label==='ПК'?'с ПК':'с айпада')+' — с того же места',2600); }
function lkPlace(o){ // тот же слой и тот же вид: масштаб относительно «по размеру экрана», центр там, куда смотрела
  if (!doc) return;
  if (o.layer){ let i=o.layer.i; if (!(doc.layers[i] && doc.layers[i].name===o.layer.n)) i=doc.layers.findIndex(L=>L.name===o.layer.n);
    if (i>=0){ doc.active=i; doc.editMask=false; layersChanged(); } }
  const v=o.view; if (v && v.z>0 && isFinite(v.cx)){ try{ const F=viewFree(), fit=Math.min(F.W/doc.w, F.H/doc.h)*0.92; view.s=clamp(fit*v.z,0.02,32); view.r=v.r||0; navCenterOn([v.cx, v.cy]); }catch(_){} } }
{ const c=$('#lkChip'); if (c){ c.addEventListener('pointerdown', e=>e.stopPropagation()); c.onclick=lkChipTap;
    const x=c.querySelector('b'); if (x) x.onclick=e=>{ e.stopPropagation(); const f=LK.offer; if (f) LK.skip=(f.o.path||'local:'+f.o.name)+'@'+(f.o.mtime||0); lkOffer(null); }; } }
setInterval(()=>{ if (document.visibilityState!=='visible') return; if (Date.now()>=LK.nextAt){ LK.nextAt=Date.now()+5000; lkTick(); } }, 1000);

/* ---------- №250 сторож видеопамяти (14.12.2026, ПК-программа) ----------
   Холсты открытых вкладок лежат в видеокарте. Когда она почти полна (Стейбл + Фотошоп для заливки + мост), фоновые вкладки,
   которые не трогали минуту, сохраняются и отпускают видеопамять — как «припаркованные» на айпаде: вкладка остаётся на месте,
   по щелчку открывается из сохранённого (без истории шагов). Текущий документ не трогаем. Работает и когда окно Проявки свёрнуто. */
const VG={on:IS_ELECTRON, busy:false, FREE_MB:4096, IDLE:60000}; // on — только ПК-программа (тест включает руками)
async function vramGuard(){
  if (!VG.on || VG.busy || !pultOk() || !TABS.list.some(t=>t.doc && t!==TABS.cur)) return; VG.busy=true; workMark('сторож видеопамяти');
  try{ const s=(PULT.st && Date.now()-PULT.at<15000) ? PULT.st : await pultLoad(); const v=s && s.vram;
    if (!v || !v.total || v.total-v.used>=VG.FREE_MB) return;
    // №251: сначала усыпить фоновые вкладки (в оперативку, с историей) — и последнюю покинутую тоже. Видеопамять так уже свободна.
    if (tsleepOn()){ let n=0; for (const t of TABS.list.filter(t=>t.doc && t!==TABS.cur && t.stashed && !docAsleep(t.doc))) n+=await tabSleep(t, true) ? 1 : 0;
      if (n) try{ fetch(sdBase()+'/proyavka/note',{method:'POST', body:JSON.stringify({what:'видеокарта почти полна (свободно '+((v.total-v.used)/1024).toFixed(1)+' ГБ) — усыпила фоновые вкладки: '+n}), keepalive:true}).catch(()=>{}); }catch(_){}
      return; }
    const now=Date.now(), bg=TABS.list.filter(t=>t.doc && t!==TABS.cur && now-(t.used||0)>VG.IDLE).sort((a,b)=>(a.used||0)-(b.used||0));
    let n=0, mb=0;
    for (const t of bg){ const D=t.doc, m=tabMB(t); await tabsSaveBg(D); if (t.doc!==D || t===TABS.cur) continue; t.doc=null; t.st=null; t.parked=true; n++; mb+=m; }
    if (!n) return; tabsRender();
    const what=n===1?'фоновую вкладку':n<5?n+' фоновые вкладки':n+' фоновых вкладок';
    try{ fetch(sdBase()+'/proyavka/note',{method:'POST', body:JSON.stringify({what:'видеокарта почти полна (свободно '+((v.total-v.used)/1024).toFixed(1)+' ГБ) — отпустила '+what+', ≈'+(mb/1024).toFixed(1)+' ГБ'}), keepalive:true}).catch(()=>{}); }catch(_){}
    toast('Видеокарта почти полна — убрала из неё '+what+'. Всё сохранено: щёлкни вкладку — откроется (без истории шагов)',5000); }
  catch(_){} finally{ VG.busy=false; } }
setInterval(vramGuard, 20000);

/* ---------- айпад: две круглые кнопки SD-ретуши внизу левой панели (11.12, её просьба) ---------- */
{ const go=x1=>e=>{ e.stopPropagation(); if (!doc){ toast('Сначала открой кат'); return; } if (!settle()) return; if (!sel){ toast('Сначала выдели, что прогнать через Стейбл',2200); return; } sdQuick(x1?{x1:true}:undefined); };
  const a=$('#bSdq2'), b=$('#bSdq1'); if (a) a.onclick=go(false); if (b) b.onclick=go(true); }
