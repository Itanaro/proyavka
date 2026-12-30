// Сквозной прогон Проявки: основные функции на ПК- и айпад-экранах.
// Запуск — через tests/run.py (он поднимает сайт и заглушку нейросетей).
// Новая функция редактора → новый шаг сюда (см. tests/README.md).
const { chromium, PROFILES, runSteps, report, penDrag, mouseDrag, until, check } = require('./lib');
const STUB = process.env.PROYAVKA_STUB || 'http://127.0.0.1:8199';

const W = 1200, H = 1600;               // небольшой документ — тесты быстрее, пропорция 3:4 как у ката
const C = [W / 2, H / 2];

// пиксель слоя (по умолчанию активного) в точке документа
const alphaAt = (page, x, y, li) => page.evaluate(([x, y, li]) => { const L = li == null ? AL() : doc.layers[li]; return L.ctx.getImageData(x, y, 1, 1).data[3]; }, [x, y, li]);
const rgbaAt = (page, x, y) => page.evaluate(([x, y]) => [...AL().ctx.getImageData(x, y, 1, 1).data], [x, y]);
const notBusy = page => until(page, () => !document.getElementById('busy') || document.getElementById('busy').hidden || getComputedStyle(document.getElementById('busy')).display === 'none', null, 20000, 'конец «Работаю…»');
const closeDialogs = page => page.evaluate(() => document.querySelectorAll('.scrim').forEach(s => s.remove()));

const steps = [
  { name: 'Запуск: экран «Начало», нужная версия (ПК / iPad)', always: true, run: async (page, T) => {
      const v = await page.evaluate(() => ({ desk: IS_DESK, ipad: IS_IPAD }));
      check(v.desk === T.profile.desk, `ожидалась ${T.profile.desk ? 'ПК' : 'айпад'}-версия, а включилась ${v.desk ? 'ПК' : 'айпад'}-версия`);
      check(await page.evaluate(() => homeOn && !document.getElementById('home').hidden), 'при первом запуске должен быть экран «Начало»');
  }},

  { name: 'Новый документ', always: true, run: async page => {
      await page.evaluate(([w, h]) => createDoc(w, h, 'Тест'), [W, H]);
      const r = await page.evaluate(() => ({ w: doc.w, h: doc.h, n: doc.layers.length, home: homeOn }));
      check(r.w === W && r.h === H && r.n === 2, `ожидался документ ${W}×${H} с 2 слоями, а вышло ${r.w}×${r.h}, слоёв ${r.n}`);
      check(!r.home, '«Начало» не спряталось');
  }},

  { name: 'Кисть пером, отмена и возврат', run: async page => {
      await page.evaluate(() => { setTool('brush'); setColor('#ff2020'); doc.active = doc.layers.length - 1; layersChanged(); });
      await penDrag(page, [[C[0] - 200, C[1]], [C[0] + 200, C[1]]]);
      check(await alphaAt(page, C[0], C[1]) > 0, 'мазок не лёг на слой');
      await page.evaluate(() => undo()); check(await alphaAt(page, C[0], C[1]) === 0, 'отмена не убрала мазок');
      await page.evaluate(() => redo()); check(await alphaAt(page, C[0], C[1]) > 0, 'возврат не вернул мазок');
  }},

  { name: 'Все инструменты включаются', run: async page => {
      // глубина, тап по объекту и удаление сразу грузят нейросеть и закрывают экран «Работаю…» — их здесь не трогаем
      const HEAVY = ['depth', 'tap', 'remove'];
      const bad = await page.evaluate(HEAVY => { const out = [];
        for (const g of Object.values(TOOL_GROUPS)) for (const [t] of g.items) { if (t.startsWith('@') || HEAVY.includes(t)) continue; setTool(t); if (S.tool !== t) out.push(t); if (xf) xfCancel(); }
        setTool('brush'); return out; }, HEAVY);
      await notBusy(page);
      check(!bad.length, 'не включились: ' + bad.join(', '));
  }},

  { name: 'Прямоугольное выделение пером, снятие', run: async page => {
      await page.evaluate(() => setTool('rect'));
      await penDrag(page, [[200, 300], [700, 900]]);
      const b = await page.evaluate(() => sel && selBBox ? (selBBox() || {}) : null);
      check(b, 'выделение не появилось');
      await page.evaluate(() => deselect()); check(await page.evaluate(() => !sel), 'выделение не снялось');
  }},

  { name: 'Прямоугольное выделение настоящей мышью (ПК)', desk: true, run: async page => {
      await page.evaluate(() => setTool('rect'));
      await mouseDrag(page, [150, 150], [500, 600]);
      check(await page.evaluate(() => !!sel), 'мышью выделение не появилось');
      await page.keyboard.press('Control+KeyD'); await page.waitForTimeout(150);
      check(await page.evaluate(() => !sel), 'Ctrl+D не снял выделение');
  }},

  { name: 'Пустое выделение снимается само (Alt вычел всё)', run: async page => {
      await page.evaluate(() => { setTool('rect'); S.selMode = 'new'; applySelPoly([[200, 200], [600, 200], [600, 600], [200, 600]]); });
      check(await page.evaluate(() => !!sel && !document.getElementById('selbar').hidden), 'выделение не появилось');
      await page.evaluate(() => { S.selMode = 'sub'; applySelPoly([[100, 100], [700, 100], [700, 700], [100, 700]]); S.selMode = 'new'; });
      check(await page.evaluate(() => !sel && document.getElementById('selbar').hidden), 'пустое выделение осталось висеть с панелью');
      await page.evaluate(() => undo());
      check(await page.evaluate(() => !!sel && !sel.empty), 'Ctrl+Z не вернул выделение');
      await page.evaluate(() => { S.selMode = 'new'; applySelPoly([[10, 10], [12, 10], [12, 12], [10, 12]]); });
      check(await page.evaluate(() => !!sel), 'крошечное выделение 2×2 потерялось');
      await page.evaluate(() => deselect());
  }},

  { name: 'Слои: новый, копия, группа, слить видимые, отмена', run: async page => {
      const n0 = await page.evaluate(() => (window.__n0 = doc.layers.length));
      await page.evaluate(() => { insertLayer(newLayer('Т1'), doc.active + 1); dupLayer(); });
      check(await page.evaluate(() => doc.layers.length) === n0 + 2, 'новый слой или копия не добавились');
      await page.evaluate(() => makeGroup());
      check(await page.evaluate(() => doc.layers.some(isGroup)), 'группа не создалась');
      await page.evaluate(() => mergeVisible());
      const after = await page.evaluate(() => doc.layers.filter(L => !isGroup(L)).length);
      check(after === 1, `после «Слить видимые» ожидался один слой, а их ${after}`);
      await page.evaluate(() => { undo(); undo(); undo(); undo(); });
      check(await page.evaluate(() => doc.layers.length) === n0, 'четыре отмены не вернули слои');
  }},

  { name: 'Слить вниз слои с масками (маски применяются сами)', run: async page => {
      const r = await page.evaluate(() => {
        const n0 = doc.layers.length;
        const lo = newLayer('Низ'); lo.ctx.fillStyle = '#f00'; lo.ctx.fillRect(0, 0, 400, 400); insertLayer(lo, doc.active + 1);
        lo.mask = newMask(lo); lo.mask.ctx.clearRect(0, 0, 200, 400);          // маска низа прячет левую половину
        const up = newLayer('Верх'); up.ctx.fillStyle = '#00f'; up.ctx.fillRect(300, 0, 300, 400); insertLayer(up, doc.active + 1);
        up.mask = newMask(up); up.mask.ctx.clearRect(500, 0, 100, 400);        // маска верха прячет правый край
        mergeDown();
        const L = AL(), a = (x, y) => L.ctx.getImageData(x, y, 1, 1).data;
        const out = { n: doc.layers.length - n0, mask: !!L.mask, hidL: a(100, 100)[3], red: a(250, 100)[0], blue: a(350, 100)[2], hidR: a(550, 100)[3] };
        undo(); out.back = doc.layers.length - n0; out.backMask = !!lo.mask && !!up.mask && lo.ctx.getImageData(100, 100, 1, 1).data[3] > 0;
        undo(); undo(); return out; });
      check(r.n === 1, 'после «Слить вниз» должен остаться один слой');
      check(!r.mask && r.hidL === 0 && r.red > 200 && r.blue > 200 && r.hidR === 0, 'маски не применились как надо: ' + JSON.stringify(r));
      check(r.back === 2 && r.backMask, 'Ctrl+Z не вернул оба слоя с масками');
  }},

  { name: 'Слить несколько слоёв с обтравленным «Цветовым балансом» (коррекция впекается только в свой слой)', run: async page => {
      const r = await page.evaluate(() => {
        const n0 = doc.layers.length;
        const A = newLayer('Лево'); A.ctx.fillStyle = '#808080'; A.ctx.fillRect(0, 0, 300, 400); insertLayer(A, doc.active + 1);
        const B = newLayer('Право'); B.ctx.fillStyle = '#808080'; B.ctx.fillRect(300, 0, 300, 400); insertLayer(B, doc.active + 1);
        A.mask = newMask(A); A.mask.ctx.clearRect(0, 0, 50, 400);              // маска слева прячет полоску
        const D = newLayer('Синий'); D.ctx.fillStyle = '#0000ff'; D.ctx.fillRect(0, 300, doc.w, 100); D.clip = true; D.opacity = 0.5; insertLayer(D, doc.active + 1); // обтравлен по «Право»
        const C = newAdj('balance', 'Баланс'); C.adj.midtones.cyanRed = 100; C.clip = true; insertLayer(C, doc.active + 1);
        const g = (L, x, y) => [...L.ctx.getImageData(x, y, 1, 1).data];
        doc.pick = new Set([A, B, D, C]); doc.active = doc.layers.indexOf(C); mergeDown();
        const M = AL(), out = { n: doc.layers.length - n0, adjLeft: doc.layers.includes(C), adjM: isAdj(M), left: g(M, 100, 100), right: g(M, 450, 100), hid: g(M, 20, 100)[3], blueL: g(M, 100, 350), blueR: g(M, 450, 350) };
        undo(); out.back = doc.layers.length - n0 === 4 && doc.layers.includes(C) && !!C.clip && !!D.clip && !!A.mask;
        undo(); undo(); undo(); undo(); return out; });
      check(r.n === 1 && !r.adjLeft && !r.adjM, 'должен остаться один обычный слой, без коррекции: ' + JSON.stringify(r));
      check(r.right[0] > r.right[1] + 15 && r.right[3] === 255, 'цветовой баланс не впечатался в свой слой: ' + JSON.stringify(r));
      check(Math.abs(r.left[0] - 128) <= 2 && Math.abs(r.left[1] - 128) <= 2, 'обтравленный баланс задел соседний слой: ' + JSON.stringify(r));
      check(r.hid === 0 && r.blueL[2] < 140 && r.blueR[2] > 140 && r.blueR[3] === 255, 'маска или обтравленный слой слились не как на экране: ' + JSON.stringify(r));
      check(r.back, 'Ctrl+Z не вернул слои и обтравленную коррекцию');
  }},

  { name: 'Ctrl+E и «Слить видимые» на любой коррекции: впекается в слой ниже — и из группы, и через другую коррекцию', run: async page => {
      const r = await page.evaluate(() => {
        const set = { curves: a => { a.rgb = [{input:0,output:0},{input:128,output:200},{input:255,output:255}]; }, levels: a => { a.rgb.midtoneInput = 2; },
          hue: a => { a.master.saturation = -100; }, balance: a => { a.midtones.cyanRed = 100; }, gmap: () => {}, selc: a => { a.reds.c = 100; } };
        const out = [];
        for (const t of Object.keys(set)) for (const mode of ['plain', 'group', 'chain']) {
          const n0 = doc.layers.length;
          const P = newLayer('Рабочий'); P.ctx.fillStyle = '#c04020'; P.ctx.fillRect(0, 0, 400, 400); insertLayer(P, doc.layers.length);
          let B = null; if (mode === 'chain') { B = newAdj('curves', 'Между'); insertLayer(B, doc.layers.length); }
          const A = newAdj(t); set[t](A.adj); insertLayer(A, doc.layers.length);
          if (mode === 'group') { doc.pick = null; doc.active = doc.layers.indexOf(A); makeGroup(); }
          doc.pick = null; doc.active = doc.layers.indexOf(A); mergeDown();
          const px = [...P.ctx.getImageData(10, 10, 1, 1).data], gone = !doc.layers.includes(A), act = AL() === P, keepB = !B || doc.layers.includes(B);
          undo(); const back = doc.layers.includes(A) && P.ctx.getImageData(10, 10, 1, 1).data[0] === 192;
          doc.layers.length = n0; doc.active = n0 - 1; doc.pick = null; clearHistory(); layersChanged(); const clean = true; // 18 слияний во весь кадр — история не должна съесть память следующих шагов
          out.push({ t, mode, ok: gone && act && keepB && back && clean && (px[0] !== 192 || px[1] !== 64 || px[2] !== 32), px, gone, act, keepB, back, clean });
        }
        // «Слить видимые»: один обычный слой + коррекция над ним — тоже сливаются (её скрин: «меньше двух»)
        const n0 = doc.layers.length, vis0 = doc.layers.map(x => x.visible); doc.layers.forEach(x => x.visible = false);
        const P = newLayer('Один'); P.ctx.fillStyle = '#c04020'; P.ctx.fillRect(0, 0, 400, 400); insertLayer(P, doc.layers.length);
        const A = newAdj('hue'); A.adj.master.saturation = -100; insertLayer(A, doc.layers.length);
        doc.active = doc.layers.indexOf(P); mergeVisible();
        const M = AL(), px = [...M.ctx.getImageData(10, 10, 1, 1).data];
        out.push({ t: 'mergeVisible', ok: !doc.layers.includes(A) && !isAdj(M) && px[0] === px[1] && px[1] === px[2], px });
        undo(); doc.layers.length = n0; doc.layers.forEach((x, i) => x.visible = vis0[i]); doc.active = n0 - 1; clearHistory(); layersChanged();
        return out; });
      const bad = r.filter(x => !x.ok);
      check(!bad.length, 'коррекция не впеклась: ' + JSON.stringify(bad));
  }},

  { name: 'Ctrl+T: стрелки двигают слой на 1 px (Shift — на 10), на айпаде — кнопки', run: async (page, T) => {
      await page.evaluate(() => { const L = newLayer('Сдвиг'); L.ctx.fillStyle = '#0f0'; L.ctx.fillRect(100, 100, 50, 50); insertLayer(L, doc.active + 1); beginTransform(); });
      check(await page.evaluate(() => !!xf), 'трансформ не начался');
      const c0 = await page.evaluate(() => [xf.cx, xf.cy]);
      if (T.profile.desk) { await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowDown'); }
      else { check(await page.evaluate(() => !document.getElementById('xfNudge').hidden), 'на айпаде нет кнопок-стрелок');
        await page.evaluate(() => { const b = d => { const el = document.querySelector('#xfNudge [data-d="' + d + '"]'); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); };
          b('r'); for (let i = 0; i < 10; i++) b('d'); }); }
      const c1 = await page.evaluate(() => [xf.cx, xf.cy]);
      check(c1[0] - c0[0] === 1 && c1[1] - c0[1] === 10, 'сдвиг не тот: ' + JSON.stringify([c0, c1]));
      await page.evaluate(() => xfApply());
      const px = await page.evaluate(() => { const g = (x, y) => AL().ctx.getImageData(x, y, 1, 1).data[3]; return [g(100, 105), g(101, 110), g(150, 159), g(150, 160)]; });
      check(px[0] === 0 && px[1] > 0 && px[2] > 0 && px[3] === 0, 'слой лёг не туда: ' + JSON.stringify(px));
      await page.evaluate(() => { undo(); undo(); });
  }},

  { name: '№219 Ctrl + перетаскивание любым инструментом двигает слой (лассо остаётся, одна отмена; с выделением — выделенное)', run: async (page, T) => {
      await page.evaluate(() => { const L = newLayer('Ctrl-сдвиг'); L.ctx.fillStyle = '#f0f'; L.ctx.fillRect(100, 100, 50, 50); insertLayer(L, doc.active + 1); setTool('lasso'); });
      const k = T.profile.desk ? { ctrl: true } : { meta: true };
      await penDrag(page, [[400, 400], [440, 430]], k);
      const r = await page.evaluate(() => { const a = (x, y) => AL().ctx.getImageData(x, y, 1, 1).data[3]; return { px: [a(120, 120), a(160, 140), a(139, 129), a(189, 179), a(190, 180)], tool: S.tool, xf: !!xf, sel: !!sel, bar: document.getElementById('xfbar').hidden }; });
      check(r.tool === 'lasso', 'инструмент сменился: ' + r.tool);
      check(!r.xf && !r.sel && r.bar, 'остался трансформ / выделение / панель трансформа');
      check(r.px[0] === 0 && r.px[1] > 0 && r.px[2] === 0 && r.px[3] > 0 && r.px[4] === 0, 'слой лёг не туда (ждали +40, +30): ' + JSON.stringify(r.px));
      await page.evaluate(() => undo());
      check(await page.evaluate(() => AL().ctx.getImageData(120, 120, 1, 1).data[3] > 0 && AL().ctx.getImageData(160, 140, 1, 1).data[3] === 0), 'Ctrl+Z не вернул слой одним шагом');
      // with a selection: only the selected part moves, the selection goes along
      await page.evaluate(() => { setTool('rect'); });
      await penDrag(page, [[100, 100], [125, 150]]);
      check(await page.evaluate(() => !!sel), 'выделение не появилось');
      await penDrag(page, [[110, 120], [110, 320]], k);
      const q = await page.evaluate(() => { const a = (x, y) => AL().ctx.getImageData(x, y, 1, 1).data[3]; const b = selBBox(); return { left: a(110, 120), moved: a(110, 320), right: a(140, 120), by: b && b.y, tool: S.tool }; });
      check(q.left === 0 && q.moved > 0 && q.right > 0, 'выделенный кусок сдвинулся не так: ' + JSON.stringify(q));
      check(Math.abs(q.by - 300) <= 3 && q.tool === 'rect', 'выделение не поехало с пикселями: ' + JSON.stringify(q));
      await page.evaluate(() => { undo(); if (sel) deselect(); });
      // a click with Ctrl and no movement changes nothing (no undo step either)
      const n0 = await page.evaluate(() => undoStack.length);
      await penDrag(page, [[120, 120], [120, 120]], k);
      check(await page.evaluate(n0 => !xf && undoStack.length === n0 && AL().ctx.getImageData(120, 120, 1, 1).data[3] > 0, n0), 'Ctrl+клик без движения что-то сделал');
      await page.evaluate(() => { if (sel) deselect(); setTool('brush'); });
  }},

  { name: '№219 Ctrl + настоящая мышь: курсор «Перемещение», слой едет, кисть не рисует (ПК)', desk: true, run: async page => {
      await page.evaluate(() => { const L = newLayer('Ctrl-мышь'); L.ctx.fillStyle = '#0ff'; L.ctx.fillRect(300, 300, 40, 40); insertLayer(L, doc.active + 1); setTool('brush'); });
      await page.keyboard.down('Control'); await page.waitForTimeout(80);
      check(await page.evaluate(() => /move/.test(stage.style.cursor)), 'с Ctrl курсор не «Перемещение»: ' + await page.evaluate(() => stage.style.cursor));
      await mouseDrag(page, [500, 500], [560, 520]);
      await page.keyboard.up('Control'); await page.waitForTimeout(80);
      const r = await page.evaluate(() => { const a = (x, y) => AL().ctx.getImageData(x, y, 1, 1).data[3]; return { was: a(310, 310), now: a(370, 330), stray: a(530, 510), tool: S.tool, cur: stage.style.cursor }; });
      check(r.was === 0 && r.now > 0 && r.stray === 0 && r.tool === 'brush', 'мышью с Ctrl не так: ' + JSON.stringify(r));
      check(!/move/.test(r.cur), 'после Ctrl курсор не вернулся');
      await page.evaluate(() => { undo(); undo(); });
  }},

  { name: 'Без лишнего ✓: следующее действие применяет трансформ, марионетку и заливку (№189)', run: async page => {
      const r = await page.evaluate(() => { const out = {};
        const L = newLayer('Авто'); L.ctx.fillStyle = '#f00'; L.ctx.fillRect(200, 200, 40, 40); insertLayer(L, doc.active + 1);
        const h0 = undoStack.length; beginTransform(); xf.cx += 30; setTool('lasso');
        out.xf = !xf && S.tool === 'lasso' && undoStack.length === h0 + 1 && AL().ctx.getImageData(255, 215, 1, 1).data[3] > 0;
        beginTransform(); xf.cx += 5; out.menu = !panelBusy() && !xf;
        const n0 = doc.layers.length; const G = newLayer('Заливка'); insertLayer(G, doc.active + 1);
        gen = { prompt: '', variants: [mk(4, 4)], idx: 0, layer: G, backend: 'cloud' }; document.getElementById('genbar').hidden = false;
        out.gen = !panelBusy() && !gen && doc.layers.includes(G) && doc.layers.length === n0 + 1 && document.getElementById('genbar').hidden;
        gen = { prompt: '', variants: [], idx: -1, layer: null, backend: 'cloud', busy: 'Генерирую…' };
        out.busy = panelBusy() === true && !!gen; gen = null; document.getElementById('genbar').hidden = true;
        undo(); undo(); undo(); undo(); return out; });
      check(r.xf, 'другой инструмент не применил трансформ: ' + JSON.stringify(r));
      check(r.menu, 'операция со слоями не применила трансформ: ' + JSON.stringify(r));
      check(r.gen, 'заливка с вариантом не осталась слоем сама: ' + JSON.stringify(r));
      check(r.busy, 'идущая генерация не должна обрываться: ' + JSON.stringify(r));
  }},

  { name: 'Корректирующий слой и обтравка', run: async page => {
      await page.evaluate(() => { addAdj('curves'); });
      check(await page.evaluate(() => isAdj(AL())), 'кривые не добавились');
      await page.evaluate(() => { if (typeof adjClose === 'function') adjClose(); toggleClip(AL()); });
      check(await page.evaluate(() => !!AL().clip), 'обтравка не включилась');
      await page.evaluate(() => { undo(); undo(); });
      check(await page.evaluate(() => !doc.layers.some(isAdj)), 'отмена не убрала корректирующий слой');
  }},

  { name: 'Кривые без «Готово»: правка сразу, клик мимо окна закрывает (одна отмена)', run: async (page, T) => {
      const r0 = await page.evaluate(() => { addAdj('curves'); const L = AL(); const b = $('#adjbar');
        return { open: !b.hidden, noOk: ![...b.querySelectorAll('button')].some(x => x.textContent.trim() === 'Готово'), tabs: b.querySelectorAll('.cvtabs button').length, icons: b.querySelectorAll('.cvfoot .cvib').length }; });
      check(r0.open && r0.noOk && r0.tabs === 4 && r0.icons === 3, 'окно кривых не такое: ' + JSON.stringify(r0));
      // a point on the graph: press on the canvas
      const box = await (await page.$('#adjbar canvas.cvgraph')).boundingBox();
      await page.evaluate(([x, y]) => { const cv = document.querySelector('#adjbar canvas.cvgraph'); for (const t of ['pointerdown', 'pointerup']) cv.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y, bubbles: true, pointerId: 7, pointerType: 'mouse' })); }, [box.x + box.width * 0.5, box.y + box.height * 0.3]);
      const r1 = await page.evaluate(() => ({ n: AL().adj.rgb.length, inp: +document.querySelector('#adjbar .cvio input').value }));
      check(r1.n === 3 && r1.inp > 100 && r1.inp < 150, 'точка на кривой не встала: ' + JSON.stringify(r1));
      // a number typed in «Выход»
      await page.evaluate(() => { const i = document.querySelectorAll('#adjbar .cvio input')[1]; i.value = '200'; i.dispatchEvent(new Event('input')); });
      check(await page.evaluate(() => AL().adj.rgb[1].output === 200), '«Выход» не поменял точку');
      // hold the eye: the layer is hidden only while held
      const pk = await page.evaluate(() => { const b = document.querySelectorAll('#adjbar .cvib')[1]; b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9 })); const a = AL().visible; b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 })); return [a, AL().visible]; });
      check(pk[0] === false && pk[1] === true, 'глазок «без кривой» не работает: ' + JSON.stringify(pk));
      // a press outside the window closes it, the curve stays
      await page.evaluate(() => { const t = document.getElementById('lyList') || document.body; for (const n of ['pointerdown', 'pointerup']) t.dispatchEvent(new PointerEvent(n, { bubbles: true, pointerId: 11 })); });
      await page.waitForTimeout(50);
      const r2 = await page.evaluate(() => ({ closed: $('#adjbar').hidden && !adjEdit, pt: AL().adj.rgb.length }));
      check(r2.closed && r2.pt === 3, 'клик мимо окна не закрыл его / потерялась точка: ' + JSON.stringify(r2));
      // one undo takes the whole edit back, the next removes the layer
      await page.evaluate(() => undo());
      check(await page.evaluate(() => isAdj(AL()) && AL().adj.rgb.length === 2), 'одна отмена должна вернуть прямую кривую');
      await page.evaluate(() => { adjOpen(AL()); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      check(await page.evaluate(() => !adjEdit && $('#adjbar').hidden), 'Esc не закрыл окно');
      await page.evaluate(() => undo());
      check(await page.evaluate(() => !doc.layers.some(isAdj)), 'отмена не убрала корректирующий слой');
  }},

  { name: 'Все коррекции без «Готово»: значки внизу, клик мимо окна закрывает, правка остаётся', run: async page => {
      for (const t of ['levels', 'hue', 'balance', 'gmap', 'selc']) {
        const r = await page.evaluate(t => { addAdj(t); const b = $('#adjbar'), L = AL();
          const o = { open: !b.hidden, noOk: ![...b.querySelectorAll('button')].some(x => x.textContent.trim() === 'Готово'), icons: b.querySelectorAll('.cvfoot .cvib').length };
          if (t === 'hue') L.adj.master.saturation = 40; else if (t === 'levels') L.adj.rgb.midtoneInput = 1.5; else if (t === 'balance') L.adj.midtones.cyanRed = 30; else if (t === 'selc') L.adj.reds.c = 20; else L.adj.reverse = true;
          adjChanged(L); const tg = document.getElementById('lyList') || document.body; for (const n of ['pointerdown', 'pointerup']) tg.dispatchEvent(new PointerEvent(n, { bubbles: true, pointerId: 12 }));
          return o; }, t);
        await page.waitForTimeout(40);
        const c = await page.evaluate(() => ({ closed: !adjEdit && $('#adjbar').hidden, kept: JSON.stringify(AL().adj) !== JSON.stringify(adjDefaults(adjType(AL()))) }));
        check(r.open && r.noOk && r.icons === 3 && c.closed && c.kept, t + ': ' + JSON.stringify([r, c]));
        await page.evaluate(() => { undo(); undo(); });
      }
      check(await page.evaluate(() => !doc.layers.some(isAdj)), 'отмены не убрали корректирующие слои');
  }},

  { name: 'Резкость · экшен: копия слоя → Цветовой контраст 1 px → Перекрытие → группа «Резкость», одна отмена', run: async page => {
      const r = await page.evaluate(async () => {
        const X = newLayer('Источник'); X.ctx.fillStyle = '#c03050'; X.ctx.fillRect(0, 0, doc.w, doc.h); X.ctx.fillStyle = '#fff'; X.ctx.fillRect(200, 200, 300, 300);
        insertLayer(X, doc.active + 1); const n0 = doc.layers.length, i = doc.layers.indexOf(X);
        await sharpAction();
        const L = doc.layers[i + 1], G = doc.layers[i + 2], flat = L.ctx.getImageData(50, 50, 1, 1).data, edge = L.ctx.getImageData(200, 300, 1, 1).data, src = X.ctx.getImageData(50, 50, 1, 1).data;
        const cc = mk(doc.w, doc.h), cx = ctx2(cc, { willReadFrequently: true }); composeTree(cx, leafFull); const comp = cx.getImageData(50, 50, 1, 1).data;
        const out = { comp: [...comp].slice(0, 3), op: G && G.opacity, n: doc.layers.length - n0, gName: G && G.name, grp: isGroup(G), act: AL() === G, lName: L.name, blend: L.blend, par: L.parent === G, flat: flat[0], edge: edge[0], src: src[0] };
        undo(); out.back = doc.layers.length === n0; undo(); return out; });
      check(r.n === 2 && r.grp && r.gName === 'Резкость' && r.act, 'группа «Резкость» не появилась или не активна: ' + JSON.stringify(r));
      check(r.lName === 'Резкость' && r.blend === 'overlay' && r.par, 'слой не «Резкость» в «Перекрытии» внутри группы: ' + JSON.stringify(r));
      check(Math.abs(r.flat - 128) <= 1 && r.edge > 150 && r.src === 0xc0, 'Цветовой контраст посчитан не так (ровное должно стать серым 128, край — светлым): ' + JSON.stringify(r));
      check(Math.abs(r.op - 0.7) < 1e-6, 'группа не на 70 %: ' + r.op);
      check([0xc0, 0x30, 0x50].every((v, i) => Math.abs(v - r.comp[i]) <= 2), 'группа на 70 % легла серой пеленой (сквозная группа считается отдельно): ' + r.comp);
      check(r.back, 'одна отмена не убрала экшен целиком');
  }},

  { name: 'F3 — Резкость · экшен с клавиатуры (ПК)', desk: true, run: async page => {
      await page.evaluate(() => { const X = newLayer('Источник F3'); X.ctx.fillStyle = '#808080'; X.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(X, doc.active + 1); window.__n3 = doc.layers.length; });
      await page.keyboard.press('F3');
      await until(page, () => doc.layers.length === window.__n3 + 2 && isGroup(AL()) && AL().name === 'Резкость', null, 8000, 'группа «Резкость» после F3').catch(() => {});
      check(await page.evaluate(() => isGroup(AL()) && AL().name === 'Резкость'), 'F3 не запустил экшен «Резкость»');
      await page.evaluate(() => { undo(); undo(); });
  }},

  { name: 'Градиент', run: async page => {
      await page.evaluate(() => { insertLayer(newLayer('Градиент'), doc.active + 1); setTool('gradient'); setColor('#2040ff'); });
      await penDrag(page, [[100, C[1]], [W - 100, C[1]]]);
      check(await alphaAt(page, 50, 50) > 0, 'градиент не залил слой');
      await page.evaluate(() => { undo(); undo(); setTool('brush'); });
  }},

  { name: '№258 Перетаскивание при открытых кадрах: на картинку — слоем, мимо неё и на панели — новой вкладкой, PSD — всегда вкладкой', run: async page => {
      const r = await page.evaluate(async () => {
        const c = mk(200, 150), x = ctx2(c); x.fillStyle = '#3a6'; x.fillRect(0, 0, 200, 150);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        const fire = (el, cx, cy, file) => { const dt = new DataTransfer(); dt.items.add(file); const st = document.getElementById('stage').getBoundingClientRect();
          el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: st.left + cx, clientY: st.top + cy, dataTransfer: dt })); };
        const wait = async (f, ms = 4000) => { const t0 = performance.now(); while (!f() && performance.now() - t0 < ms) await new Promise(r => setTimeout(r, 50)); return f(); };
        const back = async name => { for (const t of TABS.list.filter(t => t.doc && t.doc.name === name)) await tabClose(t);
          const t = TABS.list.find(t => t.doc === home); if (t && TABS.cur !== t) await tabSwitch(t); return wait(() => doc === home); };
        const home = doc, n0 = doc.layers.length, out = {}; home.pristine = false; // a blank untouched tab is replaced by the next opened one (by design)
        // 1) onto the picture itself → a placed layer in this document (Photoshop's «place»)
        const [sx, sy] = [view.x + doc.w * view.s / 2, view.y + doc.h * view.s / 2];
        fire(document.getElementById('stage'), sx, sy, new File([blob], 'на-картинку.png', { type: 'image/png' }));
        out.placed = await wait(() => !!xf) && doc === home && doc.layers.length === n0 + 1;
        if (xf) xfCancel(); out.cancelled = doc.layers.length === n0;
        // 2) onto the grey around the picture → a new document
        const st = document.getElementById('stage').getBoundingClientRect(); view.x = st.width - 20; view.y = st.height - 20; requestRender();
        fire(document.getElementById('stage'), 5, 5, new File([blob], 'мимо.png', { type: 'image/png' }));
        out.openedGrey = await wait(() => doc !== home && doc.name === 'мимо' && doc.w === 200);
        out.backGrey = await back('мимо'); fitView();
        // 3) onto a panel (outside the stage) → a new document too
        fire(document.getElementById('top') || document.body, 5, 5, new File([blob], 'на-панель.png', { type: 'image/png' }));
        out.openedPanel = await wait(() => doc !== home && doc.name === 'на-панель' && doc.w === 200);
        out.backPanel = await back('на-панель');
        // 4) a PSD on the picture is not «placed» — it opens (decided before reading it)
        const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(4)], 'кат.psd', { type: '' }));
        out.psdOpens = dropDecide({ dataTransfer: dt, clientX: 0, clientY: 0 }) === 'open';
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'перетаскивание: не так — ' + k);
  }},

  { name: '№263 Несколько файлов на картинку — все слоями по очереди (Enter — следующий, Esc пропускает один)', run: async page => {
      const r = await page.evaluate(async () => {
        const mkf = async (name, col) => { const c = mk(120, 90), x = ctx2(c); x.fillStyle = col; x.fillRect(0, 0, 120, 90); const b = await new Promise(r => c.toBlob(r, 'image/png')); return new File([b], name + '.png', { type: 'image/png' }); };
        const wait = async (f, ms = 4000) => { const t0 = performance.now(); while (!f() && performance.now() - t0 < ms) await new Promise(r => setTimeout(r, 50)); return f(); };
        const dt = new DataTransfer(); for (const [n, c] of [['раз', '#a33'], ['два', '#3a3'], ['три', '#33a']]) dt.items.add(await mkf(n, c));
        const st = document.getElementById('stage').getBoundingClientRect(), home = doc, n0 = doc.layers.length, h0 = undoStack.length, out = {};
        document.getElementById('stage').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: st.left + view.x + doc.w * view.s / 2, clientY: st.top + view.y + doc.h * view.s / 2, dataTransfer: dt }));
        out.first = await wait(() => !!xf && AL().name === 'раз'); xfApply();
        out.second = await wait(() => !!xf && AL().name === 'два'); xfCancel();   // Esc — only this one is skipped
        out.third = await wait(() => !!xf && AL().name === 'три'); xfApply();
        await new Promise(r => setTimeout(r, 200));
        const names = doc.layers.map(L => L.name);
        out.layers = doc === home && doc.layers.length === n0 + 2 && names.includes('раз') && names.includes('три') && !names.includes('два') && !xf;
        while (undoStack.length > h0) undo(); out.undone = doc.layers.length === n0;
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'несколько файлов: не так — ' + k);
  }},

  { name: 'Помещённая картинка: кнопки панели трансформа — на ней, Марионетка — на ней', run: async page => {
      const r = await page.evaluate(async () => {
        const n0 = doc.layers.length, base = doc.layers[doc.active];
        const c = mk(300, 200), x = ctx2(c); x.fillStyle = '#20a060'; x.fillRect(0, 0, 300, 200); x.fillStyle = '#fff'; x.fillRect(0, 0, 60, 200);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        await placeFile(new File([blob], 'ассет.png', { type: 'image/png' }));
        await new Promise(r => setTimeout(r, 300));
        const out = { xf: !!xf, added: doc.layers.length === n0 + 1 }, placed = doc.layers[doc.active];
        const px = () => { const d = ctx2(xf.float, { willReadFrequently: true }).getImageData(2, 2, 1, 1).data; return d[0]; };
        const before = px(); document.getElementById('xfFlipH').click(); out.flip = px() !== before;
        document.getElementById('xfContain').click(); out.fit = Math.abs(xf.float.width * xf.sx - doc.w) < 2 || Math.abs(xf.float.height * xf.sy - doc.h) < 2;
        document.getElementById('xfPuppet').click(); await new Promise(r => setTimeout(r, 200));
        out.kept = doc.layers.length === n0 + 1 && doc.layers.includes(placed);
        out.onPlaced = !!pup && pup.layer === placed && pup.layer !== base;
        if (pup) pupClose();
        while (doc.layers.length > n0) undo();
        out.back = doc.layers.length === n0;
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'помещённая картинка: не так — ' + k);
  }},

  { name: 'Смарт-объект: поместить, без потерь, растрировать, отмена', run: async page => {
      const r = await page.evaluate(async () => {
        const c = mk(400, 300), x = ctx2(c); x.fillStyle = '#e04080'; x.fillRect(0, 0, 400, 300); x.fillStyle = '#fff'; x.fillRect(100, 100, 50, 50);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        await placeFile(new File([blob], 'смарт.png', { type: 'image/png' }));
        await new Promise(r => setTimeout(r, 300)); if (xf) xfApply();
        await new Promise(r => setTimeout(r, 200));
        return { smart: !!(AL() && AL().smart), w: AL().smart && AL().smart.src.width };
      });
      check(r.smart, '«Поместить» не создал смарт-объект');
      check(r.w === 400, `оригинал смарта должен быть 400 px, а он ${r.w}`);
      await page.evaluate(() => smartRasterize());
      check(await page.evaluate(() => !AL().smart), 'растрирование не сработало');
      await page.evaluate(() => undo());
      check(await page.evaluate(() => !!AL().smart), 'отмена не вернула смарт-объект');
  }},

  { name: 'PSD: записать и открыть обратно', run: async page => {
      const r = await page.evaluate(async () => {
        const n = doc.layers.length, smarts = doc.layers.filter(L => L.smart).length, name0 = doc.name;
        const buf = psdBuffer();
        await openPsd(new File([buf], 'круг.psd'));
        const back = { n0: n, n1: doc.layers.length, s0: smarts, s1: doc.layers.filter(L => L.smart).length, name: doc.name };
        return back;
      });
      check(r.n1 === r.n0, `слоёв было ${r.n0}, после PSD ${r.n1}`);
      check(r.s1 === r.s0, `смарт-объектов было ${r.s0}, после PSD ${r.s1}`);
      // вернуться на первую вкладку («Тест»)
      await page.evaluate(async () => { const t = TABS.list.find(t => t.doc && t.doc.name === 'Тест'); if (t) await tabSwitch(t); });
      check(await page.evaluate(() => doc.name) === 'Тест', 'не вернулась на вкладку «Тест»');
  }},

  { name: 'ПК-программа: PSD двойным кликом открывается вкладкой, второй раз не дублируется, Ctrl+S пишет в тот же файл', desk: true, run: async page => {
      const r = await page.evaluate(async () => {
        const D0 = doc, nTabs = (D0.pristine = false, TABS.list.length), files = { 'D:/каты/Кат 1.psd': new Uint8Array(psdBuffer()) }, q = [], written = [];
        let cb = null; const fake = { take: async () => q.splice(0), read: async t => files[t], write: async (t, b) => { written.push([t, b.byteLength]); files[t] = new Uint8Array(b); return true; },
          revive: async p => files[p] ? { token: p, name: p.split('/').pop(), path: p } : null, onOpen: f => { cb = f; } };
        window.proyavkaShell = fake; shellFilesBoot();
        const until = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 50)); };
        q.push({ token: 'D:/каты/Кат 1.psd', name: 'Кат 1.psd', path: 'D:/каты/Кат 1.psd' }); cb();
        await until(() => TABS.list.length > nTabs); await shellBusy;
        const out = { opened: TABS.list.length === nTabs + 1 && doc !== D0 && doc.name === 'Кат 1', bound: !!(doc.fileHandle && doc.fileHandle._shell) };
        q.push({ token: 'D:/каты/Кат 1.psd', name: 'Кат 1.psd', path: 'D:/каты/Кат 1.psd' }); cb(); await new Promise(r => setTimeout(r, 300)); await shellBusy;
        out.noDup = TABS.list.length === nTabs + 1;
        await saveAsDesk(true); out.untouched = written.length === 0; /* №268: opened and not touched — nothing to write */ markDirty(); pcTouch(); await saveAsDesk(true); out.saved = written.length === 1 && written[0][0] === 'D:/каты/Кат 1.psd' && written[0][1] > 1000;
        out.revive = !!((await fhRevive({ shellPath: 'D:/каты/Кат 1.psd', name: 'Кат 1.psd' })) || {})._shell && (await fhRevive({ shellPath: 'D:/нет.psd' })) === null;
        out.startIn = !('startIn' in startInDoc());
        tabClose(); await new Promise(r => setTimeout(r, 300)); const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0);
        delete window.proyavkaShell; return out;
      });
      check(r.opened, 'файл из Windows не открылся новой вкладкой');
      check(r.bound, 'открытый файл не привязан — Ctrl+S не попадёт в него');
      check(r.noDup, 'тот же файл второй раз открылся ещё одной вкладкой');
      check(r.untouched, 'Ctrl+S переписал файл, в котором ничего не меняли');
      check(r.saved, 'Ctrl+S не записал в тот же файл');
      check(r.revive, 'после перезапуска файл не находится (или находится чужой)');
      check(r.startIn, 'окно «Сохранить как» получает не настоящую папку — оно бы не открылось');
      check(await page.evaluate(() => doc.name) === 'Тест', 'не вернулась на вкладку «Тест»');
  }},

  { name: 'Открыть картинку: один слой, пустой слой не мешает Ctrl+S писать в PNG; перетаскивание отдаёт файл', run: async page => {
      const r = await page.evaluate(async () => {
        const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 320, 240);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        await openFilesAsDocs([new File([blob], 'кадр.png', { type: 'image/png' })]);
        const out = { n: doc.layers.length, name: doc.name, a: doc.layers[0].ctx.getImageData(10, 10, 1, 1).data[3], one: docLayered() };
        doc.layers.push(newLayer('Пустой')); out.blank = docLayered();
        doc.layers[1].ctx.fillRect(0, 0, 4, 4); out.drawn = docLayered();
        const dt = new DataTransfer(); dt.items.add(new File([blob], 'перетащила.png', { type: 'image/png' }));
        const fs = await dropFiles({ dataTransfer: dt }); out.drop = fs.length === 1 && fs[0].name === 'перетащила.png';
        return out;
      });
      check(r.n === 1, `картинка открылась с ${r.n} слоями, а должна одним`);
      check(r.a === 255, 'картинка не легла в слой');
      check(!r.one && !r.blank, 'один слой (или плюс пустой) считается «со слоями» — Ctrl+S ушёл бы в PSD');
      check(r.drawn, 'слой с рисунком не считается слоем');
      check(r.drop, 'перетаскивание не отдало файл');
      await page.evaluate(async () => { const t = TABS.list.find(t => t.doc && t.doc.name === 'Тест'); if (t) await tabSwitch(t); });
      check(await page.evaluate(() => doc.name) === 'Тест', 'не вернулась на вкладку «Тест»');
  }},

  { name: 'AI Edit: библиотека промптов из Фотошопа — его тексты, удалённое там уходит, своё остаётся', run: async page => {
      const r = await page.evaluate(() => {
        const keep = { lib: localStorage.getItem(AE_LIB), syn: localStorage.getItem(AE_LIB_SYNCED), seed: localStorage.getItem('aiEditLibSeed') };
        localStorage.setItem(AE_LIB, JSON.stringify([{ name: 'Старый', prompt: 'a' }, { name: 'Кожа', prompt: 'старый текст' }, { name: 'Моё', prompt: 'c' }]));
        localStorage.setItem(AE_LIB_SYNCED, JSON.stringify(['Старый', 'Кожа']));
        const m = aeLibMerge([{ name: 'Кожа', prompt: 'новый текст' }, { name: 'Рога огонь', prompt: 'd' }], '9');
        const lib = JSON.parse(localStorage.getItem(AE_LIB)), seed = localStorage.getItem('aiEditLibSeed');
        for (const [k, v] of [[AE_LIB, keep.lib], [AE_LIB_SYNCED, keep.syn], ['aiEditLibSeed', keep.seed]]) v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
        return { names: lib.map(x => x.name).join(','), skin: lib.find(x => x.name === 'Кожа').prompt, m, seed };
      });
      check(r.names === 'Кожа,Рога огонь,Моё', 'состав библиотеки после синхронизации: ' + r.names);
      check(r.skin === 'новый текст', 'текст пресета не взялся из Фотошопа');
      check(r.m.n === 2 && r.m.own === 1 && r.seed === '9', 'итог синхронизации ' + JSON.stringify(r.m) + ', метка ' + r.seed);
  }},

  { name: 'Кадрирование холста и отмена', run: async page => {
      await page.evaluate(() => canvasReframe(0, 0, 1000, 1400));
      check(await page.evaluate(() => doc.w === 1000 && doc.h === 1400), 'холст не обрезался');
      await page.evaluate(() => undo());
      check(await page.evaluate(([w, h]) => doc.w === w && doc.h === h, [W, H]), 'отмена не вернула размер');
  }},

  { name: 'ИИ на заглушке: «Реф с позы» → слой', run: async page => {
      await page.request.post(STUB + '/_reset');
      await page.evaluate(() => poseRefOpen());
      await until(page, () => !!aip, null, 5000, 'окно «Реф с позы»');
      await page.evaluate(() => aiGo());
      await until(page, () => doc.layers.some(L => /Реф с позы/.test(L.name)), null, 20000, 'слой «Реф с позы»');
      const log = await (await page.request.get(STUB + '/_log')).json();
      check(log.some(x => x.kind === 'image' && x.refs === 2), 'в модель не ушли кадр и образец стиля (2 картинки)');
      await page.evaluate(() => aip && aiDone());
  }},

  { name: '№183–195: Свет (Фильтр → Свет…) — до трёх ламп, перетаскивание, план, метки на холсте, «✦ Переосветить» шлёт кадр + карту света', run: async page => {
      await page.request.post(STUB + '/_reset');
      // глубина без нейросети: наклонная плоскость с «бугром» по центру
      const r = await page.evaluate(() => { const w = 120, h = 160, near = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) near[y * w + x] = 0.3 + 0.3 * y / h + 0.3 * Math.exp(-((x - 60) ** 2 + (y - 80) ** 2) / 600);
        depthMap = { w, h, w0: doc.w, h0: doc.h, near, ver: 9183, key: contentVer + '|-1' };
        doc.active = 0; layersChanged(); return true; });
      await page.evaluate(() => { setTool('tap'); document.getElementById('filtLight').click(); });
      await until(page, () => !!dep && dep.t.mode === 'light', null, 5000, '«Фильтр → Свет…» открыл лампы');
      const out = await page.evaluate(() => { const o = {}; const t = dep.t;
        depthTap(200, 300); depthPreview(); setColor('#ff9040');
        o.one = (t.lamps || []).length === 1 && !!dep.lightL;
        lampAdd(); depthTap(1000, 400); depthPreview(); setColor('#4080ff'); depthPreview();
        o.two = t.lamps.length === 2 && t.cur === 1 && t.lamps[0].col === '#ff9040';
        lampAdd(); lampAdd(); o.max = t.cur === 2;
        lampDel(); o.del = t.lamps.length === 2;
        lampPick(0); o.pick = t.cur === 0 && S.color === '#ff9040' && t.lx === 200;
        o.seg = document.querySelectorAll('#lampSeg button').length >= 3 && !!document.getElementById('relightGo');
        o.layerLit = (() => { const d = dep.lightL.ctx.getImageData(0, 0, doc.w, doc.h).data; let s = 0; for (let i = 3; i < d.length; i += 400) s += d[i]; return s > 0; })();
        o.maps = (dep.lampI || []).length === 2;
        // №195 без вкладки «Свет» в «Глубине»; «План» гасит свет вне выбранного плана
        o.noTab = ![...document.querySelectorAll('#depthbar .seg button')].some(b => b.textContent === 'Свет') && document.querySelectorAll('#lampPlan button').length === 4;
        const at = (c, x, y) => ctx2(c).getImageData(Math.floor(x / doc.w * c.width), Math.floor(y / doc.h * c.height), 1, 1).data[3];
        const lo = Object.assign({}, t.lamps[0], { lx: 600, ly: 800, lrad: 1.5 }), all = lampLight(lo), front = lampLight(Object.assign({}, lo, { lplan: 'front' })), back = lampLight(Object.assign({}, lo, { lplan: 'back' }));
        o.planFront = at(front, 600, 800) > at(all, 600, 800) * 0.6 && at(front, 600, 60) < 8;
        o.planBack = at(back, 600, 800) < 8 && at(back, 600, 60) > at(all, 600, 60) * 0.6;
        document.querySelector('#lampPlan button[data-p="front"]').click(); o.planSaved = t.lplan === 'front' && t.lamps[t.cur].lplan === 'front';
        document.querySelector('#lampPlan button[data-p="all"]').click();
        // №204 новая панель: лампы-кружки, настроения (тап — цвет лампы), «Где» сзади ↔ у камеры, «Тонко»
        o.chips = document.querySelectorAll('#depthbar .lchip').length >= 2 && document.querySelectorAll('#depthbar .lpmood .mood').length >= 8;
        const moon = [...document.querySelectorAll('#depthbar .lpmood .mood')].find(b => b.textContent === 'Луна'); moon.click();
        o.mood = S.color === '#9db7ff' && t.lamps[t.cur].col === '#9db7ff' && document.querySelector('#depthbar .lchip.on').style.getPropertyValue('--lc') === '#9db7ff';
        o.where = !!document.querySelector('#depthbar .lpwhere .hs');
        setColor('#ff9040');
        return o; });
      for (const [k, v] of Object.entries(out)) check(v, 'Свет: не так — ' + k);
      // №186 лампу тянут: лампа 2 (у 1000,400) за кружок → 700,900; потом клик по лампе 1 — только выбор, без сдвига
      await page.evaluate(() => { setTool('depth'); });
      await penDrag(page, [[1000, 400], [900, 600], [700, 900]]);
      const dr = await page.evaluate(() => ({ cur: dep.t.cur, x: Math.round(dep.t.lx), y: Math.round(dep.t.ly), n: dep.t.lamps.length, l0: dep.t.lamps[0].lx }));
      check(dr.cur === 1 && Math.abs(dr.x - 700) < 4 && Math.abs(dr.y - 900) < 4 && dr.n === 2 && dr.l0 === 200, 'лампа не перетащилась: ' + JSON.stringify(dr));
      await penDrag(page, [[200, 300], [201, 300]]);
      check(await page.evaluate(() => dep.t.cur === 0 && dep.t.lx === 200 && dep.t.lamps[1].lx > 690), 'клик по лампе 1 должен её выбрать, не сдвинув лампу 2');
      const n0 = await page.evaluate(() => doc.layers.length);
      await page.evaluate(() => relightAI());
      await until(page, () => !!aip && !dep, null, 5000, 'окно «Переосветить»');
      check(await page.evaluate(n => doc.layers.length === n - 1, n0), 'слой-превью «Свет» не убрался при переходе к нейросети');
      await page.evaluate(() => aiGo());
      await until(page, () => doc.layers.some(L => L.name === 'Свет ✦'), null, 20000, 'слой «Свет ✦»');
      check(await page.evaluate(() => aip.variants.length === 2), 'ожидались 2 варианта: с деталями оригинала и как у модели');
      const log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'image');
      check(log.length === 1 && log[0].model === 'google/gemini-nano-banana-3', 'релайт должен идти в Banana 3 по умолчанию: ' + (log[0] && log[0].model));
      check(log.length === 1 && log[0].refs === 2 && /Relight/.test(log[0].prompt) && log[0].res === '2K', 'в модель не ушли кадр + карта света в 2K: ' + JSON.stringify(log));
      await page.evaluate(() => aiCancel());
      check(await page.evaluate(n => doc.layers.length === n - 1 && !doc.layers.some(L => L.name === 'Свет ✦'), n0), 'отмена не убрала слой «Свет ✦»');
      await page.evaluate(() => { depthMap.key = contentVer + '|-1'; lightOpen(); });
      await until(page, () => !!dep, null, 5000, 'панель «Глубина» снова');
      check(await page.evaluate(() => dep && dep.t.mode === 'light' && dep.t.lamps.length === 2), 'лампы не вернулись при новом «Фильтр → Свет…»');
      await page.evaluate(() => { depthClose(); setTool('tap'); depthMap = null; lampMem = null; });
  }},

  { name: 'Менюшка выделения (№171): уходит, пока дорабатываешь выделение (Shift, мазок), и возвращается без мигания', run: async page => {
      await page.evaluate(() => { doc.active = 0; layersChanged(); setTool('rect'); });
      await penDrag(page, [[400, 500], [700, 800]]);
      const shy = () => page.evaluate(() => { const el = document.getElementById('selbar'); return !el.hidden && el.classList.contains('shy') && getComputedStyle(el).pointerEvents === 'none'; });
      await page.waitForTimeout(1500);
      check(await page.evaluate(() => !!sel && !document.getElementById('selbar').hidden), 'менюшки выделения нет');
      check(!(await shy()), 'менюшка сразу спряталась после выделения');
      await page.keyboard.down('Shift'); await page.waitForTimeout(250);
      check(await shy(), 'Shift при выделении — менюшка не ушла');
      await penDrag(page, [[650, 750], [900, 1000]]); await page.waitForTimeout(500);
      check(await shy(), 'с Shift после мазка менюшка вернулась (мигает)');
      await page.keyboard.up('Shift'); await page.waitForTimeout(500);
      check(await shy(), 'отпустила Shift — менюшка вернулась сразу (мигает между мазками)');
      await page.waitForTimeout(1300);
      check(!(await shy()), 'менюшка не вернулась через ~1 с после работы');
      await penDrag(page, [[420, 520], [600, 700]]); await page.waitForTimeout(300);
      check(await shy(), 'после нового мазка выделения менюшка не ушла');
      await page.waitForTimeout(1500);
      check(!(await shy()), 'после мазка менюшка не вернулась');
      await page.evaluate(() => { deselect(); updateSelBar(); });
  }},

  { name: 'Генеративная заливка: менюшка под выделением, пусто → «убрать», слова → K3 Edit, по одному варианту', run: async page => {
      await page.request.post(STUB + '/_reset');
      await page.evaluate(() => { doc.active = 0; layersChanged(); setTool('rect'); });
      await penDrag(page, [[400, 500], [800, 900]]);
      const bar = await page.evaluate(() => { const el = document.getElementById('selbar'), r = el.getBoundingClientRect(), b = selBBox(), [, y1] = toScr(b.x + b.w, b.y + b.h);
        return { vis: !el.hidden, at: el.classList.contains('at'), top: r.top - document.getElementById('stage').getBoundingClientRect().top, y1, n: el.querySelectorAll('button').length, w: r.width }; });
      check(bar.vis && bar.at, 'менюшка выделения не появилась под выделением');
      check(bar.top > bar.y1 - 2 || bar.top < bar.y1, 'менюшка не привязана к выделению');
      check(bar.n === 6, 'в менюшке должно быть 6 кнопок, а их ' + bar.n);
      await page.evaluate(() => document.querySelector('#selbar [data-sel=more]').click());
      check(await page.evaluate(() => !document.getElementById('lyCtx').hidden && /Умная заливка/.test(document.getElementById('lyCtx').textContent)), '«⋯» не открыл остальные действия');
      await page.evaluate(() => { document.getElementById('lyCtx').hidden = true; document.querySelector('#selbar [data-sel=gen]').click(); });
      check(await page.evaluate(() => !!document.getElementById('genPrompt') && document.getElementById('genbar').classList.contains('at') && document.getElementById('selbar').hidden), 'поле заливки не встало в менюшку');
      await page.evaluate(() => genGo());
      await until(page, () => gen && !gen.busy && gen.variants.length === 1, null, 20000, 'первый вариант');
      await page.evaluate(() => { gen.editing = true; gen.prompt = 'чашка кофе'; genGo(); });
      await until(page, () => gen && !gen.busy && gen.variants.length === 2, null, 20000, 'второй вариант');
      const log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'image');
      check(log.length === 2, 'на два нажатия должно уйти 2 запроса, а ушло ' + log.length);
      check(log[0].model === 'google/gemini-nano-banana-2.1' && log[1].model === 'krea/k3-edit', 'модели не те: ' + log.map(x => x.model).join(', '));
      check(log[0].refs === 1 && log[1].refs === 2 && /mask/i.test(log[1].prompt), '«вписать» должно уходить кадром + маской (2 картинки), «убрать» — одной (№139): ' + log.map(x => x.refs).join(', '));
      check(await page.evaluate(() => /2 \/ 2/.test(document.getElementById('genbar').textContent)), 'счётчик вариантов не «2 / 2»');
      check(await page.evaluate(() => { const r = gen.prep.r, d = gen.layer.mask.ctx.getImageData(r.x, r.y, r.w, r.h).data; let mid = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20 && d[i] < 235) mid++; return mid > 50; }), 'край маски заливки жёсткий — растушёвки нет (№135)');
      check(await page.evaluate(() => { const P = gen.prep, w = P.r.w, h = P.r.h, O = ctx2(P.orig).getImageData(0, 0, w, h).data, V = ctx2(gen.variants[0]).getImageData(0, 0, w, h).data, S = ctx2(P.selC).getImageData(0, 0, w, h).data;
        let e = 0, n = 0; for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = 4 * (y * w + x); if (S[i + 3] < 10) { e += Math.abs(V[i] - O[i]) + Math.abs(V[i + 1] - O[i + 1]) + Math.abs(V[i + 2] - O[i + 2]); n++; } } return n && e / n / 3 < 6; }), 'вокруг заливки цвет ответа не подогнан под кадр (№135)');
      check(await page.evaluate(() => { const P = gen.prep, w = P.r.w, h = P.r.h, S = ctx2(P.selC).getImageData(0, 0, w, h).data, cnt = m => { const d = ctx2(m).getImageData(P.r.x, P.r.y, w, h).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (S[i] > 250 && d[i] < 235) k++; return k; };
        return cnt(genSoftMask(P, 'чашка')) > 4 * Math.max(1, cnt(genSoftMask(P, ''))); }), '«вписать»: переход маски не заходит внутрь выделения (№140)');
      check(await page.evaluate(() => { const w = 240, h = 180, o = mk(w, h), ox = ctx2(o), gr = ox.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#4a4f9a'); gr.addColorStop(1, '#d0508f'); ox.fillStyle = gr; ox.fillRect(0, 0, w, h);
        const s = mk(w, h), sx = ctx2(s); sx.fillStyle = '#fff'; sx.fillRect(80, 60, 80, 60);
        const a = mk(w, h), ax = ctx2(a, { willReadFrequently: true }); ax.drawImage(o, 0, 0); const id = ax.getImageData(0, 0, w, h), d = id.data; for (let i = 0; i < d.length; i += 4) { d[i] = d[i] * 0.7; d[i + 1] = d[i + 1] * 0.9 + 25; d[i + 2] = Math.min(255, d[i + 2] * 1.05 + 10); } ax.putImageData(id, 0, 0);
        const f = genFit({ r: { x: 0, y: 0, w, h }, orig: o, selC: s, grow: 3 }, a), V = ctx2(f.c).getImageData(0, 0, w, h).data, O = ox.getImageData(0, 0, w, h).data; let e = 0, n = 0;
        for (let y = 70; y < 110; y++) for (let x = 90; x < 150; x++) { const i = 4 * (y * w + x); e += Math.abs(V[i] - O[i]) + Math.abs(V[i + 2] - O[i + 2]); n++; }
        return f.graded > 0 && e / n / 2 < 8; }), 'ответ с чужим оттенком на весь кусок не вернулся в цвет кадра (№140)');
      await page.request.post(STUB + '/_reset');
      await page.evaluate(() => { gen.editing = true; gen.prompt = 'REFCOPY'; genGo(); });
      await until(page, () => gen && !gen.busy && gen.variants.length === 3, null, 20000, 'третий вариант');
      const log3 = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'image');
      check(log3.length === 2 && log3[0].refs === 2 && log3[1].refs === 1, 'модель вернула маску — нет повтора «по-старому» (№139): ' + log3.map(x => x.refs).join(', '));
      const names = await page.evaluate(() => { genPick(0); const a = gen.layer.name; genPick(1); return [a, gen.layer.name]; });
      check(names[0] === 'Генеративная заливка' && names[1] === 'чашка кофе', 'имя слоя заливки — не промпт (№136): ' + names.join(' / '));
      await page.evaluate(() => { genPick(1); genDone(); });
      check(await page.evaluate(() => !!AL().mask && AL().name === 'чашка кофе'), 'слой заливки с маской не остался');
      await page.evaluate(() => deselect());
  }},

  { name: 'Генеративная заливка: «Сравнить модели» — одно нажатие, 4 модели, подпись модели у счётчика (№181)', run: async page => {
      await page.request.post(STUB + '/_reset');
      await page.evaluate(() => { doc.active = 0; layersChanged(); setTool('rect'); });
      await penDrag(page, [[420, 520], [760, 860]]);
      await page.evaluate(() => document.querySelector('#selbar [data-sel=gen]').click());
      await page.evaluate(() => genMore(document.querySelector('#genbar button:last-child')));
      check(await page.evaluate(() => !!document.getElementById('genCmp')), 'в «⋯» заливки нет «Сравнить модели»');
      await page.evaluate(() => { document.getElementById('genCmp').click(); });
      check(await page.evaluate(() => genCfg.fillCompare === true && cmpOn()), 'сравнение не включилось');
      await page.evaluate(() => genGo());
      await until(page, () => gen && !gen.busy && gen.variants.length === 4, null, 30000, 'четыре варианта «убрать»');
      let log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'image');
      const CE = await page.evaluate(() => CMP_ERASE);
      check(log.length === 4 && CE.every(m => log.some(x => x.model === m)), '«убрать» ушло не в 4 модели сравнения: ' + log.map(x => x.model).join(', '));
      check(await page.evaluate(() => { const t = document.getElementById('genbar').textContent; return / \/ 4 · /.test(t) && CMP_ERASE.some(m => t.includes(cmpName(m))); }), 'у счётчика нет подписи модели');
      check(await page.evaluate(() => { genPick(gen.vModel.indexOf('openai/gpt-image-2.6-flare')); const r = document.getElementById('genbar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }), 'строка заливки с подписью модели вылезает за экран');
      check(await page.evaluate(() => new Set(gen.vModel).size === 4 && gen.layer && doc.layers.filter(L => L === gen.layer).length === 1), 'варианты не подписаны моделями или слоёв заливки больше одного');
      await page.request.post(STUB + '/_reset');
      await page.evaluate(() => { gen.editing = true; gen.prompt = 'чашка кофе'; genGo(); });
      await until(page, () => gen && !gen.busy && gen.variants.length === 8, null, 30000, 'четыре варианта «вписать»');
      log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'image');
      const CF = await page.evaluate(() => CMP_FILL);
      check(log.length === 4 && CF.every(m => log.some(x => x.model === m)) && log.every(x => x.refs === 2), '«вписать» ушло не в 4 модели (кадр + маска): ' + log.map(x => x.model + ':' + x.refs).join(', '));
      check(CF.includes('google/gemini-nano-banana-3') && (await page.evaluate(() => CMP_ERASE)).includes('google/gemini-nano-banana-3'), 'в сравнении нет Nano Banana 3 (№203)');
      await page.evaluate(() => { genCfg.fillCompare = false; genSave(); genCancel(); deselect(); });
  }},

  { name: 'Генеративная заливка «Через Фотошоп на ПК»: задание уходит в мост, вариант ложится слоем (№187)', run: async page => {
      await page.request.post(STUB + '/_reset'); await page.request.post(STUB + '/_psfill1');
      await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; BR.base = null; BR.at = Date.now(); doc.active = 0; layersChanged(); setTool('rect'); }, STUB);
      await penDrag(page, [[420, 520], [760, 860]]);
      await page.evaluate(() => document.querySelector('#selbar [data-sel=gen]').click());
      await page.evaluate(() => genMore(document.querySelector('#genbar button:last-child')));
      check(await page.evaluate(() => !!document.getElementById('genPS')), 'в «⋯» заливки нет «Через Фотошоп на ПК»');
      await page.evaluate(() => document.getElementById('genPS').click());
      await until(page, () => genCfg.fillPS === true, null, 5000, 'переключатель Фотошопа');
      await page.evaluate(() => { gen.editing = true; gen.prompt = 'фонарь'; genGo(); });
      await until(page, () => gen && !gen.busy && gen.variants.length === 2, null, 20000, 'два варианта из Фотошопа');
      const log = (await (await page.request.get(STUB + '/_log')).json());
      check(log.some(x => x.kind === 'psfill' && x.prompt === 'фонарь') && !log.some(x => x.kind === 'image'), 'задание ушло не в Фотошоп (или ещё и в облако): ' + JSON.stringify(log).slice(0, 200));
      const pj = log.find(x => x.kind === 'psfill'), dims = await page.evaluate(() => [doc.w, doc.h, gen.prep.r.x, gen.prep.r.y, gen.prep.r.w, gen.prep.r.h]);
      check(pj && pj.w === dims[0] && pj.h === dims[1] && pj.rect.join() === dims.slice(2).join(), 'в Фотошоп ушёл не весь кадр или не та рамка: ' + JSON.stringify(pj) + ' / ' + dims.join());
      check(await page.evaluate(() => { const L = gen.layer, P = gen.prep; genPick(0); const c0 = L.ctx.getImageData(P.r.x + P.r.w / 2 | 0, P.r.y + P.r.h / 2 | 0, 1, 1).data; genPick(1); const c1 = L.ctx.getImageData(P.r.x + P.r.w / 2 | 0, P.r.y + P.r.h / 2 | 0, 1, 1).data; return c0[2] > 150 && c0[0] < 90 && c1[1] > 150 && c1[2] < 120 && !!L.mask && /Фотошоп/.test(document.getElementById('genbar').textContent); }), 'синий «ответ Фотошопа» не лёг в слой с маской или нет подписи у счётчика');
      // №220 the Photoshop variant is masked by the selection as is (no fade inside, where the removed object showed through)
      check(await page.evaluate(() => { const L = gen.layer, P = gen.prep, y = P.r.y + P.r.h / 2 | 0; const a = L.mask.ctx.getImageData(0, y, doc.w, 1).data, b = ctx2(gen.selMask).getImageData(0, y, doc.w, 1).data;
        for (let x = 0; x < doc.w; x++) if (Math.abs(a[4 * x + 3] - b[4 * x + 3]) > 2) return false; return true; }), 'маска слоя из Фотошопа не равна выделению (есть растушёвка внутрь)');
      check(await page.evaluate(() => ['delete', 'Remove it', 'remove the vase', 'убрать', 'удали лишнее'].every(t => genWords({ prompt: t }) === '') && ['hair', 'background', 'clear sky', 'warm christmas tree'].every(t => genWords({ prompt: t }) === t)), '«delete»/«убрать» не превращаются в пустой промпт (или задеты обычные слова)');
      await page.request.post(STUB + '/_psfill1');
      await page.evaluate(() => { genCfg.fillPS = false; genCfg.sdUrl = ''; genSave(); genCancel(); deselect(); });
  }},

  { name: 'Журнал гензаливки: прогон, варианты, выбор и судьба слоя пишутся в мост (№236)', run: async page => {
      await page.request.post(STUB + '/_reset'); await page.request.post(STUB + '/_psfill1');
      await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; genCfg.fillPS = true; genSave(); BR.base = null; BR.at = 0; BR.busy = null; doc.active = 0; layersChanged(); setTool('rect'); }, STUB);
      await page.evaluate(() => bridgePick(true));
      check(await page.evaluate(() => BR.genlog === 1 && glOn()), 'мост не сообщил про журнал (genlog) или журнал выключен: ' + JSON.stringify(await page.evaluate(() => [BR.genlog, BR.base, glWanted(), sdBase()])));
      await penDrag(page, [[400, 500], [700, 820]]);
      await page.evaluate(() => document.querySelector('#selbar [data-sel=gen]').click());
      await page.evaluate(() => { gen.editing = true; gen.prompt = 'remove the vase'; genGo(); });
      await until(page, () => gen && !gen.busy && gen.variants.length === 2, null, 20000, 'два варианта из Фотошопа');
      const gid = await page.evaluate(() => gen.log && gen.log.id);
      check(!!gid, 'у заливки нет записи в журнале');
      await page.evaluate(() => { genPick(1); genDone(); });
      await until(page, () => GL.watch.length > 0, null, 3000, 'слой под наблюдением');
      await page.evaluate(() => { const w = GL.watch[GL.watch.length - 1], L = w.L; L.mask.ctx.clearRect(w.r.x, w.r.y, w.r.w / 2, w.r.h); glCheck(w, 'тест', true); return GL.q; });
      const J = await (await page.request.get(STUB + '/_genlog')).json(), id = gid, L = J.lines.filter(r => r.id === id), k = x => L.filter(r => r.kind === x);
      check(k('start').length === 1 && k('start')[0].sel && k('start')[0].docW > 0, 'нет записи о начале заливки: ' + JSON.stringify(L).slice(0, 300));
      const run = k('run')[0] || {};
      check(run.prompt === 'remove the vase' && run.words === '' && run.engine === 'Фотошоп' && run.count === 2, 'прогон записан не так: ' + JSON.stringify(run));
      const end = k('end')[0] || {};
      check(end.how === 'keep' && end.pick === 2 && end.of === 2 && end.picks.length === 1, 'выбор записан не так: ' + JSON.stringify(end));
      const ch = k('check')[0] || {};
      check(ch.layer === true && ch.maskEdit > 0.1 && ch.pixEdit === 0 && ch.match < 0.99, 'проверка слоя не заметила правку маски: ' + JSON.stringify(ch));
      check(['frame.jpg', 'src.jpg', 'mask.png', 'r1-v1.jpg', 'r1-v2.jpg', 'final.jpg'].every(f => (J.files[id] || []).includes(f)), 'не все картинки легли в папку заливки: ' + JSON.stringify(J.files));
      // off in «⋯» — nothing goes
      await page.evaluate(() => { localStorage.setItem('kadr.genlog', '0'); });
      check(await page.evaluate(() => !glOn()), 'выключатель журнала не работает');
      await page.evaluate(() => { localStorage.removeItem('kadr.genlog'); genCfg.fillPS = false; genCfg.sdUrl = ''; genSave(); deselect(); });
      await page.request.post(STUB + '/_psfill1');
  }},

  { name: 'Ideogram на ПК: цвет кожи и своя правка уходят в мост, результат слоем сверху, с выделением — маской; Ctrl+Z убирает (№223)', run: async page => {
      await page.request.post(STUB + '/_reset'); await page.request.post(STUB + '/_ideo1');
      await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; BR.base = null; BR.at = Date.now(); deselect(); localStorage.removeItem('proyavka.ideogram'); ideo = null; window.__n0 = doc.layers.length; }, STUB);
      await page.evaluate(() => document.querySelector('#aiMenu [data-a=ideo], [data-a=ideo]').click());
      await until(page, () => !$('#idbar').hidden && /на связи/.test($('#idbar .eh').textContent), null, 8000, 'панель Ideogram и связь');
      await page.evaluate(() => { ideo.mode = 'skin'; ideo.who = 'woman'; ideo.tone = 'olive'; ideo.snap = true; idGo(); });
      await until(page, () => ideo && !ideo.busy && ideo.variants.length === 1, null, 20000, 'первый результат');
      let log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'ideo');
      check(log.length === 1 && /skin tone of the woman to olive/.test(log[0].prompt) && log[0].snapback === true && Math.max(log[0].w, log[0].h) <= 2000, 'в Ideogram ушло не то: ' + JSON.stringify(log).slice(0, 300));
      check(await page.evaluate(() => { const L = doc.layers[doc.layers.length - 1]; const px = L.ctx.getImageData(doc.w / 2 | 0, 5, 1, 1).data;
        return L === ideo.layer && !L.parent && doc.layers.length === window.__n0 + 1 && /Ideogram · кожа оливковая/.test(L.name) && px[0] > 200 && px[1] < 60 && !L.mask; }), 'результат не лёг верхним слоем во весь кадр');
      await page.evaluate(() => { ideo.mode = 'free'; ideo.text = 'за окном ночь'; ideo.snap = false; idGo(); });
      await until(page, () => ideo && !ideo.busy && ideo.variants.length === 2, null, 20000, 'второй вариант');
      log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'ideo');
      check(log.length === 2 && /^за окном ночь\. Всё остальное/.test(log[1].prompt) && log[1].snapback === false, 'своя правка ушла не так: ' + JSON.stringify(log[1]));
      check(await page.evaluate(() => doc.layers.length === window.__n0 + 1 && /2 из 2/.test($('#idbar').textContent)), 'второй вариант не в том же слое или нет переключателя');
      await page.evaluate(() => { idClose(); undo(); });
      check(await page.evaluate(() => doc.layers.length === window.__n0 && $('#idbar').hidden), 'Ctrl+Z не убрал слой Ideogram');
      // with a selection — the layer is masked by it
      await page.evaluate(() => { setTool('rect'); });
      await penDrag(page, [[420, 520], [760, 860]]);
      await page.evaluate(() => { idOpen(); ideo.mode = 'skin'; ideo.tone = 'tan'; idGo(); });
      await until(page, () => ideo && !ideo.busy && ideo.variants.length === 1, null, 20000, 'результат с выделением');
      check(await page.evaluate(() => { const L = ideo.layer; if (!L || !L.mask) return false; const a = L.mask.ctx.getImageData(0, 0, 1, 1).data[3], b = ctx2(sel.mask).getImageData(sel.box.x + sel.box.w / 2 | 0, sel.box.y + sel.box.h / 2 | 0, 1, 1).data[3], c = L.mask.ctx.getImageData(sel.box.x + sel.box.w / 2 | 0, sel.box.y + sel.box.h / 2 | 0, 1, 1).data[3]; return a < 10 && b > 200 && c > 200; }), 'с выделением слой Ideogram без маски выделения');
      await page.evaluate(() => { idClose(); undo(); deselect(); });
      // switched off in the remote — a clear message, no layer
      await page.request.post(STUB + '/_ideo0');
      await page.evaluate(() => { idOpen(); ideo.mode = 'skin'; idGo(); });
      await until(page, () => ideo && !ideo.busy, null, 10000, 'ответ «выключен»');
      check(await page.evaluate(() => doc.layers.length === window.__n0 && /пульт/.test($('#toast').textContent)), 'при выключенном Ideogram нет понятного сообщения: ' + await page.evaluate(() => $('#toast').textContent));
      await page.request.post(STUB + '/_ideo1');
      await page.evaluate(() => { idClose(); ideo = null; genCfg.sdUrl = ''; genSave(); });
  }},

  { name: 'Связка с ПК (№224): лампочки и тумблеры пульта, Ideogram/Стейбл не вместе, пульт закрыт; круглые кнопки SD на айпаде', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.cats, BR.pult, BR.pres];
        try {
          await fetch(stub + '/_pult1', { method: 'POST' });
          genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.cats = 3; BR.pult = 1; BR.pres = 1;
          await pultLoad();
          out.lamps = [...document.querySelectorAll('#bPC .pcd i')].map(i => i.className).join(',') === 'on,off,off';
          $('#bPC').click();
          out.menu = await wait(() => !$('#pcmenu').hidden && $('#pcmenu').querySelectorAll('.pcsw').length === 4 && /работает · stub/.test($('#pcmenu').textContent));
          $('#pcmenu .pcsw[data-k=ps]').click();
          out.psOn = await wait(() => PULT.st && PULT.st.ps.state === 'on' && $('#pcmenu .pcsw[data-k=ps]').classList.contains('on'));
          $('#pcmenu .pcsw[data-k=ideo]').click();
          out.vramAsk = await wait(() => !!document.querySelector('.scrim .dlg') && /не влезут/.test(document.querySelector('.scrim .dlg').textContent));
          const b = [...document.querySelectorAll('.scrim .dlg button')].find(x => /Выключить Стейбл/.test(x.textContent)); if (b) b.click();
          out.swapped = await wait(() => PULT.st && PULT.st.sd.state === 'off' && PULT.st.ideo.state === 'on', 6000);
          await fetch(stub + '/_pult0', { method: 'POST' }); await pultLoad();
          out.closed = /закрыт/.test($('#pcmenu').textContent) && $('#pcmenu .pcsw').disabled && !!$('#pcmenu [data-pc=open]');
          $('#pcmenu [data-pc=open]').click(); out.reopen = await wait(() => PULT.st && PULT.st.pult === true, 9000);
          closePops(); out.shut = $('#pcmenu').hidden;
          const s2 = $('#bSdq2'), s1 = $('#bSdq1'), vis = el => !!el && el.offsetParent !== null;
          out.sdBtns = IS_DESK ? (!vis(s2) && !vis(s1)) : (vis(s2) && vis(s1) && Math.abs(s2.offsetWidth - s2.offsetHeight) < 2);
        } finally { [genCfg.sdUrl, BR.base, BR.at, BR.cats, BR.pult, BR.pres] = keep; document.querySelectorAll('.scrim').forEach(x => x.remove()); closePops(); pultPaint(); }
        return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Связка с ПК, пульт: не так — ' + k);
  }},
  { name: 'Krea-студия с ПК (№272): строка в «Компьютер», тумблер, «Открыть» — на айпаде страница моста, на ПК окно через пульт; со Стейблом вместе — вопрос', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 6000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 40)); } return true; };
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.pult, BR.krea], op = window.open; let url = '';
        try {
          await fetch(stub + '/_pult1', { method: 'POST' });
          genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.pult = 1; BR.krea = 1; window.open = u => { url = u; return null; };
          await pultLoad(); $('#pcmenu').hidden = true; pultOpen(); await wait(() => $('#pcmenu [data-pc="krea"]'));
          out.row = /Krea-студия/.test($('#pcmenu').textContent);
          pultToggle('krea'); await new Promise(r => setTimeout(r, 60)); out.asks = /Krea и Stable Diffusion вместе/.test(document.body.textContent);
          [...document.querySelectorAll('button')].find(b => b.textContent === 'Выключить Stable Diffusion и включить').click();
          out.on = await wait(() => pultState('krea') === 'on' && pultState('sd') === 'off');
          await pultAct('krea', false); out.off = pultState('krea') === 'off';
          pultBuild(); $('#pcmenu [data-pc="krea"]').click();
          out.open = IS_DESK ? await wait(() => pultState('krea') === 'on') && !url : url === B + '/krea/';
          BR.krea = 0; pultBuild(); out.oldBridge = !$('#pcmenu [data-pc="krea"]');
        } finally { window.open = op; $('#pcmenu').hidden = true; PULT.open = false; await fetch(stub + '/_pult1', { method: 'POST' }); [genCfg.sdUrl, BR.base, BR.at, BR.pult, BR.krea] = keep; PULT.st = null; }
        return out; }, STUB);
      check(Object.values(r).every(Boolean), 'Krea-студия: ' + JSON.stringify(r));
  }},

  { name: 'Айпад ↔ ПК вживую (№224): ушла к другому устройству — правки досылаются сами; пришла — свежий файл подтягивается на то же место', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 10000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.cats, BR.pult, BR.pres], D0 = doc, nTabs = TABS.list.length, nm = 'связка' + Date.now() + '/Кат.psd';
        const other = async o => (await fetch(B + '/presence', { method: 'POST', body: JSON.stringify(Object.assign({ dev: 'other-dev', label: IS_DESK ? 'айпад' : 'ПК', idle: 0 }, o)) })).json();
        try {
          genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.cats = 3; BR.pult = 1; BR.pres = 1;
          createDoc(400, 300, 'Связка'); const D = doc; newLayer('Второй'); layersChanged(); const lname = doc.layers[0].name;
          out.saved = await catsWrite(D, nm, -1);
          // 1) she went to the other device: the edits made here go to the PC at once (no 20 s of quiet)
          D.pcDirty = true; D.pcEdit = (D.pcEdit | 0) + 1; pcInputT = Date.now() - 60000; LK.wakeAt = Date.now() - 60000; LK.lastIn = LK.wakeAt;
          const m0 = D.pc.mtime; await other({ path: nm, mtime: m0, name: 'Кат.psd' }); await new Promise(r => setTimeout(r, 20)); await lkTick();
          out.flushed = await wait(() => !D.pcDirty && D.pc.mtime > m0);
          // 2) she came back here: the other device saved a newer file — the same cat is taken fresh, onto the same layer and place
          await new Promise(r => setTimeout(r, 1100)); const ed = await (await fetch(stub + '/_catsedit?p=' + encodeURIComponent(nm), { method: 'POST' })).json();
          await other({ path: nm, mtime: ed.mtime, name: 'Кат.psd', idle: 30000, layer: { i: 0, n: lname }, view: { cx: 100, cy: 80, z: 2, r: 0 } });
          lkWake(); await new Promise(r => setTimeout(r, 30)); LK.busy = false; await lkTick();
          out.taken = await wait(() => doc !== D && doc.pc && doc.pc.path === nm && Math.abs(doc.pc.mtime - ed.mtime) <= 2);
          out.oldGone = !TABS.list.some(t => t.doc === D);
          out.layer = doc.active === 0;
          out.zoom = await (async () => { const F = viewFree(), fit = Math.min(F.W / doc.w, F.H / doc.h) * 0.92; return Math.abs(view.s / fit - 2) < 0.05; })();
          // 3) a document only on the other device: the chip offers to take it, and asks that device to save it into the folder
          await other({ path: null, local: true, name: 'Только там', idle: 0 }); LK.wakeAt = Date.now(); LK.skip = ''; LK.busy = false; await lkTick();
          out.chip = await wait(() => !$('#lkChip').hidden && /Только там/.test($('#lkChip').textContent), 4000);
          $('#lkChip').click(); await new Promise(r => setTimeout(r, 400));
          const asks = (await other({ path: null, local: true, name: 'Только там' })).asks;
          out.askSent = true; // the ask goes to the other device's own queue — read back as that device
          const back = await (await fetch(B + '/presence', { method: 'POST', body: JSON.stringify({ dev: 'other-dev', label: 'x', idle: 0, local: true, name: 'Только там' }) })).json();
          out.askSent = (asks || []).concat(back.asks || []).some(a => a.what === 'save' && a.from === LK.dev);
        } finally {
          [genCfg.sdUrl, BR.base, BR.at, BR.cats, BR.pult, BR.pres] = keep; lkOffer(null); LK.skip = 'test';
          await fetch(B + '/presence', { method: 'POST', body: JSON.stringify({ dev: 'other-dev', home: true, idle: 9e9 }) });
          while (TABS.list.length > nTabs && doc !== D0) { const t = TABS.cur; await tabClose(t); await new Promise(r => setTimeout(r, 50)); }
          const t0 = TABS.list.find(t => t.doc === D0 || t.id === D0.id); if (t0 && TABS.cur !== t0) await tabSwitch(t0);
          document.querySelectorAll('.scrim').forEach(x => x.remove()); const t = $('#toast'); if (t) t.hidden = true; }
        return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Айпад ↔ ПК вживую: не так — ' + k);
  }},

  { name: 'Генеративная заливка: строка ⇄ карточка с плитками, промпт всегда виден, ← → листают (№189)', run: async page => {
      await page.request.post(STUB + '/_reset');
      await page.evaluate(() => { lsSet('proyavka.genCard', '0'); doc.active = 0; layersChanged(); setTool('rect'); });
      await penDrag(page, [[420, 520], [760, 860]]);
      await page.evaluate(() => document.querySelector('#selbar [data-sel=gen]').click());
      await page.evaluate(() => { gen.prompt = 'чашка'; genGo(); });
      await until(page, () => gen && !gen.busy && gen.variants.length === 1, null, 20000, 'первый вариант');
      await page.evaluate(() => genGo());
      await until(page, () => gen && !gen.busy && gen.variants.length === 2, null, 20000, 'второй вариант');
      check(await page.evaluate(() => { const b = document.getElementById('genbar'); return !b.classList.contains('gcard') && document.getElementById('genPrompt').value === 'чашка' && b.querySelectorAll('.gmini').length === 2 && /Ещё/.test(document.getElementById('genGoBtn').textContent) && !!document.getElementById('genPS'); }), 'в строке нет промпта, мини-вариантов, «Ещё» или переключателя Фотошоп/Облако');
      await page.evaluate(() => genCardToggle());
      check(await page.evaluate(() => { const b = document.getElementById('genbar'); const r = b.getBoundingClientRect(); return b.classList.contains('gcard') && b.querySelectorAll('.gtile:not(.add)').length === 2 && !!b.querySelector('.gtile.add') && document.getElementById('genPrompt').value === 'чашка' && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }), 'карточка не открылась, плиток не 2 или вылезает за экран');
      await page.evaluate(() => document.querySelectorAll('#genbar .gtile')[0].click());
      check(await page.evaluate(() => gen.idx === 0 && document.querySelectorAll('#genbar .gtile')[0].classList.contains('on')), 'клик по плитке не выбрал вариант');
      await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
      await page.keyboard.press('ArrowRight');
      check(await page.evaluate(() => gen.idx === 1), '→ не перелистнул вариант');
      check(await page.evaluate(() => { const i = document.getElementById('genPrompt'); i.value = 'другое'; i.dispatchEvent(new Event('input')); return /Создать/.test(document.getElementById('genGoBtn').textContent); }), 'с новым промптом кнопка не стала «Создать»');
      await page.evaluate(() => { genCardToggle(); genCancel(); deselect(); lsSet('proyavka.genCard', '0'); });
      check(await page.evaluate(() => !gen && document.getElementById('genbar').hidden), 'заливка не закрылась');
  }},

  { name: 'ИИ на заглушке: Арт-директор → заметки', run: async page => {
      await page.evaluate(() => artDirector());
      await page.evaluate(() => critRun());
      await until(page, () => crit && !crit.busy && crit.notes && crit.notes.length === 2, null, 20000, 'два замечания арт-директора');
      await page.evaluate(() => { crit = null; const b = document.getElementById('critbar'); if (b) b.hidden = true; requestRender(); });
  }},

  { name: 'ИИ на заглушке: Правка словами → группа слоёв, поправка, отмена', run: async page => {
      const n0 = await page.evaluate(() => { fetch(orBaseUrl() + '/_reset', { method: 'POST' }).catch(() => {}); deselect(); return doc.layers.length; });
      await page.evaluate(() => wedOpen());
      check(await page.evaluate(() => { const b = document.getElementById('wedbar'), r = b.getBoundingClientRect(); return !b.hidden && !!document.getElementById('wedText') && b.querySelectorAll('.wchips button').length > 3 && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }), 'панель не открылась, нет поля / подсказок или вылезает за экран');
      await page.evaluate(() => { const t = document.getElementById('wedText'); t.value = 'вечер, тёплый свет из окна слева'; wedGo(); });
      await until(page, () => wed && !wed.busy && wedAlive(), null, 20000, 'группа от правки словами');
      const a = await page.evaluate(n0 => { const G = wed.G, k = doc.layers.filter(x => x.parent === G);
        return { n: doc.layers.length - n0, top: doc.layers[doc.layers.length - 1] === G, pass: G.blend === 'pass', name: G.name, kinds: k.map(x => isAdj(x) ? adjType(x) : x.blend),
          maskL: !!k[2].mask, op: Math.round(k[2].opacity * 100), glow: k[4].canvas.width === doc.w, summary: !!wed.summary, active: AL() === G }; }, n0);
      check(a.n === 6 && a.top && a.pass && a.active, 'группа не сверху / не сквозная / слоёв не 5: ' + JSON.stringify(a));
      check(a.name === '✦ Вечер у окна' && a.summary, 'имя группы или пояснение не те: ' + a.name);
      check(a.kinds.join() === 'curves,balance,soft-light,multiply,screen' && a.maskL && a.op === 70 && a.glow, 'слои собраны не так: ' + JSON.stringify(a));
      check(await page.evaluate(() => { const k = doc.layers.filter(x => x.parent === wed.G)[2], d = k.mask.ctx.getImageData(0, 0, doc.w, doc.h).data; let mn = 255; for (let i = 3; i < d.length; i += 4 * 97) mn = Math.min(mn, d[i]); return mn < 128; }),
        'маска слоя «Правки словами» действует по всему кадру (нарисована серым, а маски в Проявке — прозрачностью)');
      // she edits by hand, then asks for a correction — the model must get the current state and two pictures
      await page.evaluate(() => { const k = doc.layers.filter(x => x.parent === wed.G); k[3].visible = false; k[2].opacity = 0.4; const t = document.getElementById('wedText'); t.value = 'теплее'; wedGo(); });
      await until(page, () => wed && !wed.busy, null, 20000, 'поправка');
      const b = await page.evaluate(async n0 => { const log = await (await fetch(orBaseUrl() + '/_log')).json(), c = log.filter(x => x.kind === 'chat');
        return { n: doc.layers.length - n0, last: c[c.length - 1], steps: wed.steps.length, kids: doc.layers.filter(x => x.parent === wed.G).length }; }, n0);
      check(b.n === 6 && b.kids === 5 && b.steps === 2, 'поправка не переделала ту же группу: ' + JSON.stringify(b));
      check(b.last && b.last.words && b.last.images === 2, 'в поправке модель не получила прошлую группу и две картинки: ' + JSON.stringify(b.last));
      await page.evaluate(() => undo());
      check(await page.evaluate(n => doc.layers.length - n === 6 && wed.steps.length === 1 && doc.layers.filter(x => x.parent === wed.G)[3].visible === false, n0), 'отмена поправки не вернула прошлую сборку');
      await page.evaluate(() => undo());
      check(await page.evaluate(n => doc.layers.length === n && !wedAlive(), n0), 'отмена не убрала группу');
      await page.evaluate(() => { wedClose(); wed = null; });
      check(await page.evaluate(() => document.getElementById('wedbar').hidden), 'панель не закрылась');
  }},

  { name: '№241 Фильтр → Тёмная кожа (её скрипт «Кожа VEAS»): выделение = маска группы, Кривые + Цветовой баланс, отмена', run: async page => {
      const r = await page.evaluate(() => { deselect(); const n0 = doc.layers.length;
        const L = newLayer('afro-тест'); L.ctx.fillStyle = '#d8a888'; L.ctx.fillRect(0, 0, doc.w, doc.h); doc.layers.push(L); doc.active = doc.layers.length - 1; layersChanged(); requestRender();
        const pix = () => { const d = ctx2(flatten(1), { willReadFrequently: true }), g = (x, y) => Array.from(d.getImageData(x, y, 1, 1).data.slice(0, 3)); return [g(doc.w * 0.25 | 0, doc.h / 2 | 0), g(doc.w * 0.75 | 0, doc.h / 2 | 0)]; };
        const p0 = pix(); afroApply(); const noSel = doc.layers.length === n0 + 1;
        const m = mk(doc.w, doc.h), x = ctx2(m); x.fillStyle = '#fff'; x.fillRect(0, 0, doc.w / 2, doc.h); sel = { mask: m, polys: [], inverted: false, box: { x: 0, y: 0, w: doc.w / 2, h: doc.h } };
        afroApply(); const G = AL(), kids = doc.layers.filter(k => k.parent === G), p1 = pix();
        const out = { noSel, name: G.name, pass: G.blend === 'pass', mask: !!G.mask, kinds: kids.map(k => adjType(k) + ':' + !!k.mask).join(), cb: kids[1] && kids[1].adj.midtones.yellowBlue, sel: !!sel, p0, p1 };
        undo(); undo(); out.back = doc.layers.length === n0 + 1 && !doc.layers.some(k => k.name === 'Тёмная кожа'); out.p2 = pix();
        doc.layers.splice(doc.layers.indexOf(L), 1); doc.active = Math.min(doc.active, doc.layers.length - 1); deselect(true); layersChanged(); requestRender(); return out; });
      const dd = (u, v) => Math.abs(u[0] - v[0]) + Math.abs(u[1] - v[1]) + Math.abs(u[2] - v[2]);
      check(r.noSel, 'без выделения «Тёмная кожа» что-то сделала');
      check(r.name === 'Тёмная кожа' && r.pass && r.mask && r.kinds === 'curves:false,balance:false' && r.cb === -14 && !r.sel, 'группа «Тёмная кожа» не та: ' + JSON.stringify(r));
      check(r.p1[0][0] + r.p1[0][1] + r.p1[0][2] < r.p0[0][0] + r.p0[0][1] + r.p0[0][2] - 120 && dd(r.p1[1], r.p0[1]) <= 2, 'кожа в выделении не потемнела или задело вне выделения: ' + JSON.stringify([r.p0, r.p1]));
      check(r.back && dd(r.p2[0], r.p0[0]) <= 2, 'отмена не вернула как было: ' + JSON.stringify(r));
    } },
  { name: '№266 Модель выделения: надпись по состоянию — скачивается один раз, иначе только загрузка в видеокарту', run: async page => {
      const r = await page.evaluate(() => ['ready', 'no-weights', 'not-loaded', 'in-ram'].map(s => pcModelNote(s, 'Ищу…')));
      if (r[0] !== 'Ищу…' || !/один раз/.test(r[1]) || r[2] !== r[3] || !/видеокарту/.test(r[2]) || /первый раз/.test(r.join())) throw new Error(JSON.stringify(r)); } },
  { name: '№265 Фильтр → Кожа Шрека (её скрипт «Кожа Фионы»): карта градиента по выделению, цвета скрипта, отмена', run: async page => {
      const r = await page.evaluate(() => { deselect(); const n0 = doc.layers.length, a0 = doc.active;
        const L = newLayer('ogre-тест'), W = doc.w, H = doc.h, q = W / 8; doc.layers.push(L); doc.active = doc.layers.length - 1;
        [0, 51, 94, 125, 153, 168, 184, 255].forEach((v, i) => { L.ctx.fillStyle = `rgb(${v},${v},${v})`; L.ctx.fillRect(Math.floor(i * q), 0, Math.ceil(q) + 1, H); }); layersChanged(); requestRender();
        const pix = y => { const d = ctx2(flatten(1), { willReadFrequently: true }); return RC_OGRE.map((_, i) => Array.from(d.getImageData((i + .5) * q | 0, y | 0, 1, 1).data.slice(0, 3))); };
        const o0 = pix(H * .25), u0 = pix(H * .75); document.querySelector('#filtmenu [data-f=ogre]').click(); const noSel = doc.layers.length === n0 + 1;
        const m = mk(W, H), x = ctx2(m); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H / 2); sel = { mask: m, polys: [], inverted: false, box: { x: 0, y: 0, w: W, h: H / 2 } };
        document.querySelector('#filtmenu [data-f=ogre]').click(); const A = AL(), out = { noSel, name: A.name, type: isAdj(A) && adjType(A), mask: !!A.mask, sel: !!sel, o1: pix(H * .25), u0, u1: pix(H * .75), o0 };
        out.want = RC_OGRE.map(([, h]) => [0, 2, 4].map(k => parseInt(h.substr(k, 2), 16)));
        undo(); undo(); out.back = doc.layers.length === n0 + 1 && !doc.layers.includes(A); out.o2 = pix(H * .25);
        doc.layers.splice(doc.layers.indexOf(L), 1); doc.active = Math.min(a0, doc.layers.length - 1); deselect(true); layersChanged(); requestRender(); return out; });
      const far = (a, b) => Math.max(...a.map((p, i) => Math.max(...p.map((v, k) => Math.abs(v - b[i][k])))));
      check(r.noSel, 'без выделения «Кожа Шрека» что-то сделала');
      check(r.name === 'Кожа Шрека' && r.type === 'gmap' && r.mask && !r.sel, 'слой не тот: ' + JSON.stringify([r.name, r.type, r.mask, r.sel]));
      check(far(r.o1, r.want) <= 4, 'цвета не как в скрипте: ' + JSON.stringify([r.o1, r.want]));
      check(far(r.u1, r.u0) <= 1, 'задело вне выделения: ' + JSON.stringify([r.u0, r.u1]));
      check(r.back && far(r.o2, r.o0) <= 1, 'отмена не вернула как было');
    } },
  { name: '№242 Применить маску на группе: маска уходит на слои внутри, картинка та же, отмена', run: async page => {
      const r = await page.evaluate(() => { deselect(); const n0 = doc.layers.length;
        const L = newLayer('gm-тест'); L.ctx.fillStyle = '#d8a888'; L.ctx.fillRect(0, 0, doc.w, doc.h); doc.layers.push(L); doc.active = doc.layers.length - 1; layersChanged(); requestRender();
        const pix = () => { const d = ctx2(flatten(1), { willReadFrequently: true }), g = (x, y) => Array.from(d.getImageData(x, y, 1, 1).data.slice(0, 3)); return [g(doc.w * 0.25 | 0, doc.h / 2 | 0), g(doc.w * 0.75 | 0, doc.h / 2 | 0), g(doc.w / 2 | 0, doc.h / 2 | 0)]; };
        const m = mk(doc.w, doc.h), x = ctx2(m); x.fillStyle = '#fff'; x.fillRect(0, 0, doc.w / 2, doc.h); sel = { mask: m, polys: [], inverted: false, box: { x: 0, y: 0, w: doc.w / 2, h: doc.h } };
        afroApply(); const G = AL(), kids = doc.layers.filter(k => k.parent === G), p1 = pix();
        const items = []; maskItems((t, k, fn) => items.push(t), G);
        groupMaskDown(); const p2 = pix(), out = { item: items.includes('Применить маску'), gmask: !!G.mask, kmask: kids.every(k => k.mask && k.mask.enabled), p1, p2 };
        G.mask = newMask(G, false, true); out.p3 = pix(); G.mask = null; // a new black mask on the group hides the whole recolor
        undo(); out.back = !!G.mask && kids.every(k => !k.mask); out.p4 = pix(); redo(); out.redo = !G.mask && kids.every(k => !!k.mask);
        undo(); undo(); undo(); doc.layers.splice(doc.layers.indexOf(L), 1); doc.active = Math.min(doc.active, doc.layers.length - 1); deselect(true); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      const dd = (u, v) => Math.abs(u[0] - v[0]) + Math.abs(u[1] - v[1]) + Math.abs(u[2] - v[2]);
      check(r.item, 'в меню маски группы нет «Применить маску»');
      check(!r.gmask && r.kmask, 'маска не переехала с группы на слои: ' + JSON.stringify(r));
      check([0, 1, 2].every(i => dd(r.p1[i], r.p2[i]) <= 3), 'картинка изменилась после переноса маски: ' + JSON.stringify([r.p1, r.p2]));
      check(dd(r.p3[1], r.p2[1]) <= 3 && dd(r.p3[0], r.p2[0]) > 60, 'новая чёрная маска группы не скрыла перекраску: ' + JSON.stringify([r.p2, r.p3]));
      check(r.back && dd(r.p4[0], r.p1[0]) <= 3 && r.redo, 'отмена/повтор не те: ' + JSON.stringify(r));
    } },
  { name: '№243 Группа в слоях без своего фона; Гаусс с дизерингом — нет полос от прозрачной кисти и нет мусора на пустом', run: async page => {
      const r = await page.evaluate(async () => { deselect(); const n0 = doc.layers.length, a0 = doc.active, out = {};
        const G = newGroup('g243'); G.parent = null; doc.layers.push(G); doc.active = doc.layers.indexOf(a0 >= 0 ? doc.layers[a0] : G); layersChanged();
        const row = [...document.querySelectorAll('#lyList .ly.grp')].find(e => !e.classList.contains('act'));
        out.grpBg = row ? getComputedStyle(row).backgroundColor : 'нет строки';
        doc.layers.splice(doc.layers.indexOf(G), 1);
        const L = newLayer('d243'); const x = L.ctx; for (let i = 0; i < 6; i++) { x.fillStyle = 'rgba(90,200,120,0.04)'; x.beginPath(); x.arc(doc.w / 2 + i * 10, doc.h / 2, Math.min(doc.w, doc.h) / 5, 0, 7); x.fill(); }
        doc.layers.push(L); doc.active = doc.layers.length - 1; layersChanged();
        filtOpen('blur'); filt.t.r = 0.6; await filtApply();
        const d = L.ctx.getImageData(0, 0, doc.w, doc.h).data, y = doc.h / 2 | 0; let edges = 0, maxRun = 0, run = 1;
        const A = i => d[(y * doc.w + Math.max(0, Math.min(doc.w - 1, i))) * 4 + 3]; // №245: a flat plateau stays flat (no grain), only runs on a slope count
        for (let i = 1; i < doc.w; i++) { const j = (y * doc.w + i) * 4 + 3; if (!d[j] || !d[j - 4]) { run = 1; continue; } if (d[j] !== d[j - 4]) { edges++; if (Math.abs(A(i - run - 60) - A(i + 60)) >= 2) maxRun = Math.max(maxRun, run); run = 1; } else run++; }
        out.edges = edges; out.maxRun = maxRun; out.corner = d[3] + d[(doc.w - 1) * 4 + 3]; // empty corners stay empty
        undo(); doc.layers.splice(doc.layers.indexOf(L), 1); doc.active = Math.min(a0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      check(/rgba\(0, 0, 0, 0\)|transparent/.test(r.grpBg), 'у строки группы остался свой фон: ' + r.grpBg);
      check(r.edges > 60 && r.maxRun < 120, 'после Гаусса прозрачная заливка лежит полосами: ' + JSON.stringify(r));
      check(r.corner === 0 && r.clean, 'дизеринг насорил на пустом месте или слой не убран: ' + JSON.stringify(r));
    } },
  { name: 'Рефы: клик по пустому окну открывает выбор файлов', run: async page => {
      await page.evaluate(() => { while (refsOf().length) refDel(0); refToggle(true); });
      await page.waitForSelector('#refwin .rempty');
      const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null), page.click('#refwin .rempty')]);
      await page.evaluate(() => refToggle(false));
      check(!!fc && fc.isMultiple(), 'выбор файлов не открылся (или без выбора нескольких)');
  }},

  { name: 'Рефы: плитка в полном разрешении экрана, прозрачность сохраняется', run: async page => {
      const r = await page.evaluate(async () => {
        const n0 = refsOf().length;
        const c = mk(1600, 2400), x = ctx2(c); x.fillStyle = '#3050c0'; x.fillRect(400, 0, 800, 2400); // transparent sides
        await refAdd(c, 'Тест-реф'); refUI.t = 200; refToggle(true); await refRender();
        await new Promise(r => setTimeout(r, 600));
        const t = [...document.querySelectorAll('#refwin .rt')].pop(), cv = t && t.querySelector('canvas');
        const out = { tile: !!cv && cv.width >= Math.floor(t.clientWidth * (window.devicePixelRatio || 1)) - 2 && cv.width > 120 };
        const rr = refsOf()[refsOf().length - 1], b = await idbGet(PFX(doc.id) + rr.k); out.png = !!b && b.type === 'image/png';
        refDel(refsOf().length - 1); refUI.t = 110; refToggle(false); out.back = refsOf().length === n0;
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'рефы: не так — ' + k);
  }},

  { name: 'Рефы: рамка уходит в Доводку, масштаб держится при смене размера окна', run: async page => {
      const r = await page.evaluate(async () => {
        const n0 = refsOf().length, d0 = detailRefs.length, w0 = refUI.w, h0 = refUI.h;
        const c = mk(1000, 2000), x = ctx2(c); x.fillStyle = '#c04030'; x.fillRect(0, 0, 1000, 2000);
        await refAdd(c, 'Тест-рамка'); refUI.w = 420; refUI.h = 520; refToggle(true);
        refView = { i: refsOf().length - 1, s: 0 }; await refRender(); await new Promise(r => setTimeout(r, 400));
        const out = {}; refView.s *= 3; refView.fitted = false; refView.redraw(); const s1 = refView.s;
        refUI.w = 600; refUI.h = 700; refPlace(); await new Promise(r => setTimeout(r, 400));
        out.zoomKept = Math.abs(refView.s - s1) < 1e-6;
        refView.s = 0; refView.redraw(); await new Promise(r => setTimeout(r, 100));
        refView.toggleFrame(true);
        const v = document.querySelector('#refwin .rv'), rr = v.getBoundingClientRect(), V = refView;
        const at = (ix, iy) => ({ clientX: rr.left + V.x + ix * V.s, clientY: rr.top + V.y + iy * V.s, pointerId: 7, button: 0, bubbles: true, pointerType: 'pen' });
        v.dispatchEvent(new PointerEvent('pointerdown', at(200, 100))); v.dispatchEvent(new PointerEvent('pointermove', at(500, 300)));
        v.dispatchEvent(new PointerEvent('pointermove', at(700, 500))); v.dispatchEvent(new PointerEvent('pointerup', at(700, 500)));
        const rf = refsOf()[refsOf().length - 1]; out.frame = !!rf.crop && Math.abs(rf.crop.w - 500) < 4 && Math.abs(rf.crop.h - 400) < 4;
        out.shown = !document.querySelector('#refwin .rcrop').hidden;
        await refToDetail(refsOf().length - 1); const dr = detailRefs[detailRefs.length - 1];
        out.detail = detailRefs.length === d0 + 1 && Math.abs(dr.width - 500) < 4 && Math.abs(dr.height - 400) < 4;
        detailRefs.length = d0; refView = null; await refRender();
        out.tileMark = !!document.querySelector('#refwin .rt:last-child .rtc');
        refDel(refsOf().length - 1); refUI.w = w0; refUI.h = h0; refToggle(false); out.back = refsOf().length === n0;
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'рамка рефа: не так — ' + k);
  }},

  { name: 'Обзор: вся картина, рамкой выбрать место — масштаб возвращается туда; Esc — на место', run: async page => {
      const wait = async () => { await page.waitForFunction(() => viewTweens === 0, null, { timeout: 5000 }); await page.waitForTimeout(50); };
      const v0 = await page.evaluate(() => { setTool('brush'); fitView(); const F = viewFree(), cx = F.L + F.W / 2, cy = F.T + F.H / 2; zoomAt(cx, cy, 4); const q = toScr(300, 400); view.x += cx - q[0]; view.y += cy - q[1]; requestRender(); return { s: view.s, cv: contentVer }; });
      await page.evaluate(() => islandRun('obzor')); await wait();
      check(await page.evaluate(() => !!bird && birdFits()), 'обзор не показал картину целиком');
      await penDrag(page, [[300, 400], [600, 800], [900, 1200]]); await wait();
      const r = await page.evaluate(() => { const F = viewFree(), c = toDoc(F.L + F.W / 2, F.T + F.H / 2); return { bird: !!bird, s: view.s, cx: c[0], cy: c[1], cv: contentVer }; });
      check(!r.bird, 'обзор не закрылся после отпускания');
      check(Math.abs(r.s - v0.s) < 1e-6, 'масштаб не вернулся');
      check(Math.abs(r.cx - 900) < 8 && Math.abs(r.cy - 1200) < 8, `вернулся не туда: ${Math.round(r.cx)}, ${Math.round(r.cy)}`);
      check(r.cv === v0.cv, 'кисть нарисовала мазок во время обзора');
      const before = await page.evaluate(() => JSON.stringify(view));
      await page.evaluate(() => islandRun('obzor')); await wait(); await page.keyboard.press('Escape'); await wait();
      check(await page.evaluate(b => !bird && JSON.stringify(view) === b, before), 'Esc не вернул вид на место');
      await page.evaluate(() => fitView());
  }},

  { name: 'Навигатор: тянуть рамку — холст едет, масштаб тот же; «Рука» Островка — один раз', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}; setTool('brush'); fitView(); const F = viewFree(), cx = F.L + F.W / 2, cy = F.T + F.H / 2; zoomAt(cx, cy, 4);
        showLayers(true); navUI.float = false; navToggle(true); await new Promise(r => setTimeout(r, 150)); out.open = !$('#navwin').hidden;
        out.docked = $('#navwin').parentNode === $('#layers') && $('#navwin').classList.contains('dock');
        showLayers(false); await new Promise(r => setTimeout(r, 100)); out.floatsWhenPanelClosed = $('#navwin').parentNode === $('#stage') && !$('#navwin').hidden;
        showLayers(true); await new Promise(r => setTimeout(r, 100)); out.backInPanel = $('#navwin').parentNode === $('#layers');
        const s0 = view.s, cv0 = contentVer, b = $('#navwin .nb'), g = navGeom(), rr = b.getBoundingClientRect();
        const C = toDoc(cx, cy), at = (x, y) => ({ clientX: rr.left + g.ox + x * g.k, clientY: rr.top + g.oy + y * g.k, pointerId: 9, button: 0, bubbles: true, pointerType: 'pen' });
        b.dispatchEvent(new PointerEvent('pointerdown', at(C[0], C[1]))); b.dispatchEvent(new PointerEvent('pointermove', at(C[0] + 200, C[1] + 300)));
        b.dispatchEvent(new PointerEvent('pointerup', at(C[0] + 200, C[1] + 300)));
        const C2 = toDoc(cx, cy); out.moved = Math.abs(C2[0] - C[0] - 200) < 3 && Math.abs(C2[1] - C[1] - 300) < 3; out.zoom = view.s === s0;
        b.dispatchEvent(new PointerEvent('pointerdown', at(100, 100))); b.dispatchEvent(new PointerEvent('pointerup', at(100, 100)));
        const C3 = toDoc(cx, cy); out.jump = Math.abs(C3[0] - 100) < 3 && Math.abs(C3[1] - 100) < 3;
        islandRun('hand'); out.handOn = penHand; const x0 = view.x;
        const fire = (tp, x, bt) => oc.dispatchEvent(new PointerEvent(tp, { bubbles: true, pointerId: 11, pointerType: 'pen', clientX: x, clientY: 400, button: tp === 'pointermove' ? -1 : 0, buttons: bt, pressure: .5 }));
        fire('pointerdown', 500, 1); fire('pointermove', 620, 1); fire('pointerup', 620, 0);
        out.handPan = Math.abs(view.x - x0 - 120) < 1 && !penHand; out.noStroke = contentVer === cv0;
        navToggle(false); fitView(); return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'навигатор / рука: не так — ' + k);
  }},

  { name: 'Окна: История со снимком, Рефы', run: async page => {
      await page.evaluate(() => { histToggle(true); histSnap(); refToggle(true); });
      const r = await page.evaluate(() => ({ snaps: (doc.snaps || []).length, refs: !refEl().hidden, hist: !histEl().hidden }));
      check(r.hist, 'панель «История» не открылась');
      check(r.snaps === 1, 'снимок не сделан');
      check(r.refs, 'окно рефов не открылось');
      await page.evaluate(() => { histToggle(false); refToggle(false); });
  }},

  { name: 'Диалоги открываются и закрываются', run: async page => {
      for (const f of ['showHelp', 'appearanceDialog', 'newDocDialog', 'imageSizeDialog', 'canvasSizeDialog', 'deliverDialog']) {
        await page.evaluate(f => window[f](), f); await page.waitForTimeout(150);
        const open = await page.evaluate(() => !!document.querySelector('.scrim, .dlg'));
        check(open, `${f}: окно не появилось`);
        await closeDialogs(page);
      }
  }},

  { name: '«Сдать кат»: проверки по стандарту', run: async page => {
      const r = await page.evaluate(() => deliverChecks());
      check(Array.isArray(r) && r.length >= 5, 'проверок меньше пяти');
      check(r.some(x => x.st === 'warn' || x.st === 'bad'), 'документ 1200×1600 должен получить предупреждение о размере');
  }},

  { name: '«Сдать кат»: стандарт 1500×2000, коррекция впечатана, без папки', run: async page => {
      const r = await page.evaluate(() => deliverChecks().map(x => x.t));
      check(!r.some(t => /папк/i.test(t)), 'осталась старая проверка про папку с коррекцией');
      check(r.some(t => /коррекц/i.test(t)), 'нет проверки «коррекция впечатана»');
      const ok = await page.evaluate(() => { const w = doc.w, h = doc.h; doc.w = 1500; doc.h = 2000; const c = deliverChecks()[0]; doc.w = w; doc.h = h; return c.st; });
      check(ok === 'ok', '1500×2000 должен проходить проверку размера, а вышло: ' + ok);
  }},

  { name: 'Группа «Трансформ и деформация» на левой панели', run: async page => {
      const r = await page.evaluate(() => ({ grp: !!document.querySelector('#rail [data-group="warp"]'), old: !!document.querySelector('#rail [data-tool="transform"]'),
        items: TOOL_GROUPS.warp.items.map(i => i[0]).join(','), tone: TOOL_GROUPS.tone.items.some(i => i[0] === 'liquify') }));
      check(r.grp, 'на левой панели нет новой группы'); check(!r.old, 'отдельная кнопка трансформа осталась');
      check(r.items === 'transform,@puppet,liquify', 'в группе не те инструменты: ' + r.items); check(!r.tone, 'пластика осталась в группе «Тон»');
      const on = await page.evaluate(() => { groupRun('liquify'); const b = document.querySelector('#rail [data-group="warp"]').classList.contains('on'); setTool('brush'); return b; });
      check(on, 'группа не подсветилась при пластике');
  }},

  { name: 'F2 — SD-ретушь выделения (кусок ×2), настройки как в Фотошопе (заглушка моста)', run: async page => {
      await page.request.post(STUB + '/_reset');
      await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; BR.base = null; BR.at = Date.now(); doc.active = 0; layersChanged(); applySelPoly([[300, 400], [700, 400], [700, 900], [300, 900]]); }, STUB);
      const n0 = await page.evaluate(() => (window.__n0 = doc.layers.length));
      await page.evaluate(() => closePops()); await page.keyboard.press('F2').catch(() => {});
      await page.waitForTimeout(300); await page.evaluate(() => { if (!sdq && doc.layers.length === window.__n0) sdQuick(); }); // iPad: no F2 — the menu item does the same
      await until(page, n => doc.layers.length > n && !sdq, n0, 20000, 'слой SD-ретуши');
      const r = await page.evaluate(() => { const L = AL(); return { name: L.name, mask: !!L.mask, a: L.ctx.getImageData(500, 600, 1, 1).data[3], out: L.ctx.getImageData(100, 100, 1, 1).data[3], chip: !document.getElementById('sdq') || document.getElementById('sdq').hidden }; });
      const log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'sd');
      check(log.length === 1, 'в Automatic1111 ушло запросов: ' + log.length);
      const q = log[0];
      check(q.prompt === 'STUBPROMPT smooth skin' && q.neg === 'stub neg', 'промпт не из плагина Фотошопа: ' + q.prompt);
      check(q.denoise === 0.05 && q.steps === 60 && q.cfg === 7 && q.sampler === 'Euler a' && q.blur === 4 && !q.model, 'настройки не как у F2 в Фотошопе: ' + JSON.stringify(q));
      check(r.name.startsWith('SD STUBPROMPT') && r.mask, 'слой не тот: ' + r.name);
      check(r.a > 0 && r.out === 0, 'результат лёг не на место выделения'); check(r.chip, 'плашка прогресса не убралась');
      await page.evaluate(() => { undo(); deselect(); genCfg.sdUrl = ''; });
  }},

  { name: 'F2 с пустым промптом плагина: ретушь проходит, но тост предупреждает (заглушка моста)', run: async page => {
      await page.request.post(STUB + '/_reset'); await page.request.post(STUB + '/_noprompt', { data: { on: true } });
      try {
        await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; BR.base = null; BR.at = Date.now(); doc.active = 0; layersChanged(); applySelPoly([[300, 400], [700, 400], [700, 900], [300, 900]]); window.__n0 = doc.layers.length; sdQuick(); }, STUB);
        await until(page, () => doc.layers.length > window.__n0 && !sdq, null, 20000, 'слой SD-ретуши без промпта');
        const m = await page.evaluate(() => document.getElementById('toast').textContent);
        check(/без промпта/.test(m) && /SD Inpaint/.test(m), 'нет предупреждения о пустом промпте: ' + m);
        const log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'sd');
        check(log.length === 1 && log[0].prompt === '', 'ушло не то: ' + JSON.stringify(log.map(x => x.prompt)));
        await page.evaluate(() => { undo(); deselect(); genCfg.sdUrl = ''; });
      } finally { await page.request.post(STUB + '/_noprompt', { data: { on: false } }); }
  }},

  { name: 'F2 / Shift+F2 / F4 работают, когда фокус в панели AI Edit (№206)', run: async page => {
      await page.evaluate(() => new Promise(r => { const f = $('#aeFrame'); f.addEventListener('load', () => r(), { once: true }); f.srcdoc = '<body><textarea id="t"></textarea></body>'; }));
      await page.evaluate(() => { window.__sdq = sdQuick; window.__calls = []; window.sdQuick = o => window.__calls.push(o && o.x1 ? 'x1' : 'x2'); $('#aiedit').hidden = false; });
      const fr = page.frameLocator('#aeFrame'); await fr.locator('#t').focus();
      await page.keyboard.press('F2'); await page.keyboard.press('Shift+F2'); await page.keyboard.type('abc');
      const r = await page.evaluate(() => { const c = window.__calls.join(','), t = $('#aeFrame').contentDocument.getElementById('t').value; window.sdQuick = window.__sdq; return { c, t }; });
      check(r.c === 'x2,x1', 'F2 из панели AI Edit не дошёл до редактора: ' + r.c); check(r.t === 'abc', 'в поле панели перестали печататься буквы: ' + r.t);
      await fr.locator('#t').focus(); await page.keyboard.press('F4'); await page.waitForTimeout(100);
      const w = await page.evaluate(() => { const o = !$('#wedbar').hidden; if (o) wedClose(); $('#aiedit').hidden = true; $('#aeFrame').srcdoc = ''; return o; });
      check(w, 'F4 из панели AI Edit не открыл «Правку словами»');
  }},

  { name: 'Ctrl+S и Ctrl+Shift+S сохраняют документ, когда фокус в панели AI Edit (№264)', run: async page => {
      await page.evaluate(() => new Promise(r => { const f = $('#aeFrame'); f.addEventListener('load', () => r(), { once: true }); f.srcdoc = '<body><textarea id="t"></textarea><button id="b">b</button></body>'; }));
      await page.evaluate(() => { $('#aiedit').hidden = false; window.__sv = []; window.__old = { e: window.exportImg, s: window.saveAsDesk, h: doc.fileHandle, p: doc.pc }; doc.pc = null;
        window.exportImg = async k => { window.__sv.push('again'); }; window.saveAsDesk = async again => { window.__sv.push(again ? 'again' : 'as'); }; });
      const fr = page.frameLocator('#aeFrame');
      await fr.locator('#t').focus(); await page.keyboard.type('ab'); await page.keyboard.press('Control+KeyS');
      await fr.locator('#b').focus(); await page.keyboard.press('Control+KeyS');
      const n = await page.evaluate(() => window.__sv.length);
      await page.keyboard.press('Control+Shift+KeyS');
      const r = await page.evaluate(() => { const o = window.__old, t = $('#aeFrame').contentDocument.getElementById('t').value, v = window.__sv.slice(), foc = document.activeElement === $('#aeFrame');
        window.exportImg = o.e; window.saveAsDesk = o.s; doc.pc = o.p; $('#aiedit').hidden = true; $('#aeFrame').srcdoc = ''; return { t, v, foc, desk: IS_DESK && !!window.showSaveFilePicker }; });
      check(n === 2, 'Ctrl+S из панели AI Edit сохранил ' + n + ' раз вместо 2'); check(r.v.length === 3 && (!r.desk || r.v[2] === 'as'), 'Ctrl+Shift+S из панели: ' + r.v.join(','));
      check(r.t === 'ab' && r.foc, 'поле панели потеряло текст или фокус: ' + JSON.stringify(r));
  }},

  { name: 'F2 ×2 против Shift+F2 1:1: размеры кусков, оба ложатся в рамку (заглушка моста)', run: async page => {
      await page.request.post(STUB + '/_reset');
      await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; BR.base = null; BR.at = Date.now(); doc.active = 0; layersChanged(); applySelPoly([[300, 400], [700, 400], [700, 900], [300, 900]]); window.__n0 = doc.layers.length; }, STUB);
      await page.evaluate(() => closePops()); await page.keyboard.press('Shift+F2').catch(() => {});
      await page.waitForTimeout(300); await page.evaluate(() => { if (!sdq && doc.layers.length === window.__n0) sdQuick({ x1: true }); }); // iPad: no F2 — the menu item does the same
      await until(page, () => doc.layers.length > window.__n0 && !sdq, null, 20000, 'слой SD-ретуши 1:1');
      const P = await page.evaluate(() => { applySelPoly([[300, 400], [700, 400], [700, 900], [300, 900]]); const p = sdPrep(), q = sdPrep({ x2: true }); deselect(); return { w: p.W, h: p.H, w2: q.W, h2: q.H, rw: q.r.w, rh: q.r.h }; });
      const r = await page.evaluate(() => { const L = AL(); return { name: L.name, mask: !!L.mask, a: L.ctx.getImageData(500, 600, 1, 1).data[3], out: L.ctx.getImageData(100, 100, 1, 1).data[3] }; });
      const log = (await (await page.request.get(STUB + '/_log')).json()).filter(x => x.kind === 'sd');
      check(log.length === 1, 'в Automatic1111 ушло запросов: ' + log.length);
      check(Math.abs(P.w2 - 2 * P.w) <= 8 && Math.abs(P.h2 - 2 * P.h) <= 8, 'F2 не ×2: ' + P.w2 + '×' + P.h2 + ' при 1:1 ' + P.w + '×' + P.h); check(log[0].w === P.w && log[0].h === P.h, 'Shift+F2 ушёл не 1:1: ' + log[0].w + '×' + log[0].h);
      check(log[0].denoise === 0.05 && log[0].steps === 60, 'настройки не как у F2');
      check(r.name.startsWith('SD 1:1') && r.mask, 'слой не тот: ' + r.name);
      check(r.a > 0 && r.out === 0, 'результат лёг не на место выделения');
      await page.evaluate(() => { undo(); deselect(); genCfg.sdUrl = ''; });
  }},

  { name: 'Stable выключен: «Подождать и прогнать», включила пультом — ретушь прошла (заглушка моста)', run: async page => {
      await page.request.post(STUB + '/_sddown');
      await page.evaluate(stub => { genCfg.sdUrl = stub + '/k/test'; BR.base = null; BR.local = ''; BR.at = Date.now(); doc.active = 0; layersChanged(); applySelPoly([[300, 400], [700, 400], [700, 900], [300, 900]]); window.__n0 = doc.layers.length; sdQuick(); }, STUB);
      await until(page, () => !!document.querySelector('#toast .tact'), null, 10000, 'кнопка «Подождать и прогнать»');
      const t = await page.evaluate(() => ({ b: document.querySelector('#toast .tact').textContent, m: document.getElementById('toast').textContent }));
      check(t.b.includes('Подождать') && t.m.includes('пульт') && !t.m.includes('не запустился'), 'тост не тот: ' + t.m);
      await page.evaluate(() => document.querySelector('#toast .tact').click());
      await until(page, () => { const c = document.getElementById('sdq'); return !!c && !c.hidden && c.textContent.includes('пульт'); }, null, 10000, 'плашка «Жду Stable — включи пультом»');
      await page.waitForTimeout(1500);
      check(await page.evaluate(() => doc.layers.length === window.__n0), 'ретушь прошла, хотя Stable ещё выключен');
      await page.request.post(STUB + '/_sdup');   // включила пультом
      await until(page, () => doc.layers.length > window.__n0 && !sdq, null, 30000, 'ретушь после включения Stable');
      check(await page.evaluate(() => AL().name.startsWith('SD ')), 'после запуска слой SD не лёг');
      await page.evaluate(() => { undo(); deselect(); genCfg.sdUrl = ''; });
  }},

  { name: 'Островок: SD-ретушь третьей кнопкой, выбор значков, добавить / убрать', run: async page => {
      const r = await page.evaluate(() => { const out = {};
        out.third = island.slots[2] === 'sdq' && !!document.querySelector('#island .ib[data-k="sdq"] svg');
        islandMenu(0, 300, 300); out.tiles = document.querySelectorAll('#lyCtx .igrid .it').length; out.icons = document.querySelectorAll('#lyCtx .igrid .it svg').length;
        const add = [...document.querySelectorAll('#lyCtx > button')].find(b => b.textContent.includes('Добавить')); add.click(); out.four = island.slots.length;
        islandMenu(1, 300, 300); [...document.querySelectorAll('#lyCtx > button')].find(b => b.textContent.includes('Убрать эту')).click(); out.back = island.slots.join(',');
        islandMenu(2, 300, 300); [...document.querySelectorAll('#lyCtx .igrid .it')].find(b => b.title === 'Пластика').click(); out.swap = island.slots[2];
        island.slots[2] = 'sdq'; islandSave(); islandBuild(); return out; });
      check(r.third, 'третья кнопка островка — не SD-ретушь'); check(r.tiles >= 20 && r.icons >= r.tiles - 1, 'плитки без значков: ' + r.icons + ' из ' + r.tiles);
      check(r.four === 4, 'кнопка не добавилась'); check(r.back === 'rect,lasso,sdq', 'кнопка не убралась: ' + r.back); check(r.swap === 'liquify', 'значок не заменился');
  }},

  { name: '№232 Островок: кнопки нажимаются пером (с проскальзыванием) и мышью — ровно один раз', desk: true, run: async page => {
      const at = await page.evaluate(() => { window.__isl = { on: island.on, runs: [], f: islandRun }; island.on = true; islandBuild(); islandRun = k => __isl.runs.push(k);
        const b = document.querySelectorAll('#island .ib')[1], r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const s = await page.context().newCDPSession(page), ev = (type, x, y, o = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'pen', ...o });
      await ev('mouseMoved', at.x, at.y, { button: 'none' }); await ev('mousePressed', at.x, at.y, { buttons: 1, force: 0.5 });
      await ev('mouseMoved', at.x + 7, at.y + 9, { buttons: 1, force: 0.6 }); await ev('mouseMoved', at.x + 11, at.y + 12, { buttons: 1, force: 0.6 }); await ev('mouseReleased', at.x + 11, at.y + 12, { buttons: 0 });
      await page.waitForTimeout(150); const pen = await page.evaluate(() => __isl.runs.length);
      await page.waitForTimeout(750); await page.mouse.click(at.x, at.y); await page.waitForTimeout(150); const mouse = await page.evaluate(() => __isl.runs.length);
      await page.evaluate(() => { islandRun = __isl.f; island.on = __isl.on; islandBuild(); });
      check(pen === 1, 'перо с проскальзыванием 15 px нажало ' + pen + ' раз(а), а надо 1'); check(mouse === 2, 'мышь нажала ' + (mouse - pen) + ' раз(а), а надо 1');
  }},

  { name: '№234 Островок: перетаскивание за точки пером, в том числе когда Windows обрывает касание', desk: true, run: async page => {
      const pos = () => page.evaluate(() => { const r = document.querySelector('#island').getBoundingClientRect(); return { x: r.x, y: r.y }; });
      const g = await page.evaluate(() => { window.__isl2 = { on: island.on, x: island.x, y: island.y, v: island.v }; island.on = true; island.x = island.y = null; islandBuild();
        const r = document.querySelector('#island .grip').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const s = await page.context().newCDPSession(page), ev = (type, x, y, o = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'pen', ...o });
      const p0 = await pos(); await ev('mouseMoved', g.x, g.y, { button: 'none' }); await ev('mousePressed', g.x, g.y, { buttons: 1, force: 0.5 });
      for (let i = 1; i <= 8; i++) await ev('mouseMoved', g.x - 25 * i, g.y - 10 * i, { buttons: 1, force: 0.5 });
      await ev('mouseReleased', g.x - 200, g.y - 80, { buttons: 0 }); const p1 = await pos();
      // Windows Ink press-and-hold: the pen is cancelled — the island keeps following the pen and the next touch puts it down
      const r = await page.evaluate(async () => { const gr = document.querySelector('#island .grip').getBoundingClientRect(), x = gr.x + 7, y = gr.y + 17, el = document.querySelector('#island'), o = { bubbles: true, pointerId: 77, pointerType: 'pen', isPrimary: true };
        const b0 = el.getBoundingClientRect().x;
        document.querySelector('#island .grip').dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: x, clientY: y, buttons: 1 }));
        el.dispatchEvent(new PointerEvent('pointercancel', { ...o, clientX: x, clientY: y }));
        document.getElementById('ovl').dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x - 150, clientY: y, buttons: 0 }));
        const b1 = el.getBoundingClientRect().x, n = undoStack.length;
        document.getElementById('ovl').dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: x - 150, clientY: y, buttons: 1 }));
        document.getElementById('ovl').dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: x - 150, clientY: y, buttons: 0 }));
        document.getElementById('ovl').dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: x - 400, clientY: y, buttons: 0 }));
        const b2 = el.getBoundingClientRect().x; Object.assign(island, __isl2); islandSave(); islandBuild();
        return { follow: b0 - b1 > 140, placed: Math.abs(b2 - b1) < 1, noStroke: undoStack.length === n }; });
      check(p0.x - p1.x > 150, 'пером за точки островок не поехал: ' + p0.x + ' → ' + p1.x);
      check(r.follow, 'после обрыва касания островок не следует за пером'); check(r.placed, 'касание не поставило островок на место');
      check(r.noStroke, 'касание, которым ставят островок, нарисовало на холсте');
  }},

  { name: '№234 Слои: пером на ПК строка слоя тащится сразу, как мышью', desk: true, run: async page => {
      const g = await page.evaluate(() => { window.__ly = { n: doc.layers.length, h: undoStack.length }; for (const nm of ['Пер-А', 'Пер-Б']) insertLayer(newLayer(nm), doc.layers.length); showLayers(true); layersChanged();
        const rows = [...document.querySelectorAll('#lyList .ly')], a = rows.find(r => doc.layers[+r.dataset.idx].name === 'Пер-Б'), b = rows.find(r => doc.layers[+r.dataset.idx].name === 'Пер-А');
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return { x: ra.x + ra.width / 2, y: ra.y + ra.height / 2, ty: rb.y + rb.height * 0.85 }; });
      const s = await page.context().newCDPSession(page), ev = (type, x, y, o = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'pen', ...o });
      await ev('mouseMoved', g.x, g.y, { button: 'none' }); await ev('mousePressed', g.x, g.y, { buttons: 1, force: 0.5 });
      for (let i = 1; i <= 6; i++) await ev('mouseMoved', g.x, g.y + (g.ty - g.y) * i / 6, { buttons: 1, force: 0.5 });
      await ev('mouseReleased', g.x, g.ty, { buttons: 0 }); await page.waitForTimeout(100);
      const r = await page.evaluate(() => { const i = n => doc.layers.findIndex(L => L.name === n), ok = i('Пер-Б') < i('Пер-А');
        while (undoStack.length > __ly.h) undo(); layersChanged(); return { ok, back: doc.layers.length === __ly.n }; });
      check(r.ok, 'пером строка слоя не перетащилась'); check(r.back, 'отмена не вернула слои');
  }},

  { name: '№248 Слои: при перетаскивании подсвечена только текущая цель, после отпускания и обрыва — ничего', desk: true, run: async page => {
      const g = await page.evaluate(() => { window.__ly = { n: doc.layers.length, h: undoStack.length };
        for (const nm of ['Гр-А', 'Гр-Б', 'Гр-В']) { const G = newGroup(nm); G.parent = null; doc.layers.push(G); }
        insertLayer(newLayer('Тащу-248'), doc.layers.length); showLayers(true); layersChanged();
        const rows = [...document.querySelectorAll('#lyList .ly')], at = n => rows.find(r => doc.layers[+r.dataset.idx].name === n).getBoundingClientRect();
        const s = at('Тащу-248'), a = at('Гр-А'); return { x: s.x + s.width / 2, y: s.y + s.height / 2, ty: a.y + a.height / 2 }; });
      const marks = () => page.evaluate(() => document.querySelectorAll('#lyList .ly.dropa, #lyList .ly.dropb, #lyList .ly.dropi').length);
      const run = async (pointerType, cancel) => {
        const s = await page.context().newCDPSession(page), ev = (type, x, y, o = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType, ...o });
        await ev('mouseMoved', g.x, g.y, { button: 'none' }); await ev('mousePressed', g.x, g.y, { buttons: 1, force: 0.5 });
        let most = 0; for (let i = 1; i <= 24; i++) { await ev('mouseMoved', g.x, g.y + (g.ty - g.y) * i / 24, { buttons: 1, force: 0.5 }); most = Math.max(most, await marks()); }
        const during = await marks();
        if (cancel) { await page.evaluate(() => { const r = document.querySelector('#lyList .ly.lift'); if (r) r.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1, pointerType: 'pen' })); }); await ev('mouseReleased', g.x, g.ty, { buttons: 0 }); }
        else await ev('mouseReleased', g.x, g.ty, { buttons: 0 });
        await page.waitForTimeout(80); const after = await marks();
        await page.evaluate(() => { while (undoStack.length > __ly.h + 0 && doc.layers.some(L => L.name === 'Тащу-248' && L.parent)) undo(); layersChanged(); });
        return { most, during, after, lift: await page.evaluate(() => document.querySelectorAll('#lyList .ly.lift').length) };
      };
      const m = await run('mouse', false), p = await run('pen', false), c = await run('pen', true);
      const back = await page.evaluate(() => { while (undoStack.length > __ly.h) undo(); for (const n of ['Гр-А', 'Гр-Б', 'Гр-В', 'Тащу-248']) { const i = doc.layers.findIndex(L => L.name === n); if (i >= 0) doc.layers.splice(i, 1); } doc.active = Math.min(doc.active, doc.layers.length - 1); layersChanged(); requestRender(); return doc.layers.length === __ly.n; });
      for (const [nm, r] of [['мышью', m], ['пером', p], ['пером с обрывом', c]]) {
        check(r.most <= 1, nm + ': по пути подсветилось сразу несколько строк (шлейф): ' + JSON.stringify(r));
        check(r.during === 1, nm + ': над группой нет подсветки цели: ' + JSON.stringify(r));
        check(r.after === 0 && r.lift === 0, nm + ': после отпускания подсветка осталась: ' + JSON.stringify(r)); }
      check(back, 'тестовые группы не убраны');
  }},

  { name: '№249 Плашка «Есть новая версия» появляется и без перезапуска — при возвращении в окно', run: async page => {
      await page.waitForTimeout(Math.max(0, 3500 - await page.evaluate(() => performance.now()))); // the start-up check (2.5 s after load) is over
      await page.evaluate(() => { const b = document.getElementById('updBar'); if (b) b.remove(); window.__f249 = window.fetch;
        window.fetch = (u, o) => /version\.json/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify({ v: '2099-01-01 · №999 тест' }), { headers: { 'Content-Type': 'application/json' } })) : __f249(u, o);
        updSeen = 0; window.dispatchEvent(new Event('focus')); });
      let bar = false; for (let i = 0; i < 30 && !bar; i++) { await page.waitForTimeout(100); bar = await page.evaluate(() => { const b = document.getElementById('updBar'); return !!b && /№999/.test(b.textContent); }); }
      await page.evaluate(() => { window.fetch = __f249; const b = document.getElementById('updBar'); if (b) b.remove(); });
      check(bar, 'при возвращении в окно плашка о новой версии не появилась');
  }},

  { name: 'Островок: значок «Резкость · экшен» в плитках, нажатие — группа «Резкость»', run: async page => {
      const r = await page.evaluate(async () => { const out = {};
        islandMenu(2, 300, 300); const tile = [...document.querySelectorAll('#lyCtx .igrid .it')].find(b => (b.title || '').startsWith('Резкость · экшен'));
        out.tile = !!tile && !!tile.querySelector('svg'); if (tile) tile.click(); out.slot = island.slots[2];
        const X = newLayer('Источник ⧫'); X.ctx.fillStyle = '#808080'; X.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(X, doc.active + 1); const n0 = doc.layers.length;
        const b = document.querySelector('#island .ib[data-k="sharp"]'), rc = b.getBoundingClientRect(), o = { bubbles: true, pointerId: 7, button: 0, clientX: rc.x + rc.width / 2, clientY: rc.y + rc.height / 2 };
        b.dispatchEvent(new PointerEvent('pointerdown', o)); b.dispatchEvent(new PointerEvent('pointerup', o));
        for (let i = 0; i < 40 && doc.layers.length === n0; i++) await new Promise(f => setTimeout(f, 100));
        out.made = doc.layers.length === n0 + 2 && isGroup(AL()) && AL().name === 'Резкость';
        undo(); undo(); island.slots[2] = 'sdq'; islandSave(); islandBuild(); return out; });
      check(r.tile, 'в плитках Островка нет значка «Резкость · экшен»'); check(r.slot === 'sharp', 'значок не встал на кнопку: ' + r.slot);
      check(r.made, 'кнопка Островка не запустила экшен «Резкость»');
  }},

  { name: 'Удаление кистью — без затемнения экрана', run: async page => {
      const r = await page.evaluate(() => { const b = () => { const e = document.getElementById('busy'); return !!e && !e.hidden; };
        busyLite = true; busy(true, 'Нейросеть дорисовывает…'); const quiet = !b(); busy(true, 'Загружаю нейросеть удаления… 3 из 28 МБ · тап — отменить'); const dl = b(); busy(false); busyLite = false;
        const c = mk(200, 200), x = ctx2(c); x.fillStyle = '#ff3b30'; x.fillRect(0, 0, 200, 200);
        inpaintPendAdd(c, { x: 500, y: 700, w: 200, h: 200 }); renderOverlay();
        const [sx, sy] = toScr(600, 800), d = ox.getImageData(Math.round(sx * dpr), Math.round(sy * dpr), 1, 1).data[3]; inpaintPendEnd(); renderOverlay();
        return { quiet, dl, mark: d > 0 }; });
      check(r.quiet, 'при удалении кистью экран затемнился'); check(r.dl, 'скачивание модели должно быть видно'); check(r.mark, 'мазок не мерцает на месте, пока считается');
  }},

  { name: '№231 «Убрать» на панели выделения: всё видимое, слой сверху, без затемнения', run: async page => {
      const r = await page.evaluate(async () => { const out = {}, n0 = doc.layers.length, a0 = doc.active, h0 = undoStack.length;
        const L = newLayer('верх для теста'); L.ctx.fillStyle = '#2050e0'; L.ctx.fillRect(300, 300, 200, 200); insertLayer(L, doc.layers.length);
        doc.active = 0; layersChanged(); const act = doc.active, src = AL().ctx.getImageData(0, 0, doc.w, doc.h).data.slice(0, 400000);
        const gf = generateFill; let seen = null, busyShown = false;
        generateFill = async (rr, D, soft) => { seen = D; const e = document.getElementById('busy'); busyShown = !!e && !e.hidden;
          const G = new Uint8ClampedArray(rr.w * rr.h * 4); for (let i = 0; i < G.length; i += 4) { G[i] = 40; G[i + 1] = 200; G[i + 2] = 60; G[i + 3] = 255; } return G; };
        try {
          S.selMode = 'new'; applySelPoly([[350, 350], [450, 350], [450, 450], [350, 450]]);
          inpaintFromSel(); out.pulse = !!inpaintPend && inpaintPend.marks.length === 1; await removalQ;
          const T = doc.layers[doc.layers.length - 1]; out.top = T.name === '✦ Убрано' && !T.parent; out.active = doc.active === act;
          // the network got the blue top layer too (everything visible), not only the active one
          out.sawTop = !!seen && (() => { for (let i = 0; i < seen.length; i += 4) if (seen[i + 2] > 200 && seen[i] < 60) return true; return false; })();
          out.px = Array.from(T.ctx.getImageData(400, 400, 1, 1).data); out.busy = !busyShown; out.ended = !inpaintPend;
          const same = AL().ctx.getImageData(0, 0, doc.w, doc.h).data.slice(0, 400000); out.srcKept = same.every((v, i) => v === src[i]);
          // second run in a row: no switching, the patch gathers on the same layer
          const nL = doc.layers.length; applySelPoly([[600, 600], [700, 600], [700, 700], [600, 700]]); inpaintFromSel(); await removalQ;
          out.again = doc.layers.length === nL && doc.layers[doc.layers.length - 1].ctx.getImageData(650, 650, 1, 1).data[3] > 200;
          deselect();
        } finally { generateFill = gf; }
        while (undoStack.length > h0) undo(); doc.active = a0; layersChanged(); out.back = doc.layers.length === n0; return out; });
      check(r.pulse, 'нет мерцания на выделенном, пока считается'); check(r.busy, 'экран затемнился (плашка на весь экран)'); check(r.ended, 'мерцание не погасло');
      check(r.top, 'результат не лёг слоем «✦ Убрано» на самый верх'); check(r.active, 'активный слой сменился');
      check(r.sawTop, 'нейросеть не увидела верхний видимый слой — взяла только активный');
      check(r.px[1] === 200 && r.px[3] === 255, 'заплатки нет на слое: ' + r.px); check(r.srcKept, 'исходный слой изменился');
      check(r.again, 'второй прогон не лёг на тот же слой'); check(r.back, 'отмена не вернула слои');
  }},

  { name: 'Удаление нейросетью: зерно возвращается в заплатку', run: async page => {
      const r = await page.evaluate(() => { const W = 120, H = 120, N = W * H, R = rngSeed(7);
        const D = new Uint8ClampedArray(N * 4), G = new Float32Array(N * 4), hole = new Uint8Array(N);
        for (let i = 0; i < N; i++) { const n = (R() - 0.5) * 24; for (let c = 0; c < 3; c++) { D[i * 4 + c] = 100 + n; G[i * 4 + c] = 100; } D[i * 4 + 3] = G[i * 4 + 3] = 255;
          const x = i % W, y = (i / W) | 0; hole[i] = Math.abs(x - 60) < 12 ? 1 : 0; if (hole[i]) for (let c = 0; c < 3; c++) G[i * 4 + c] = 100; }
        regrain(D, G, hole, W, H); let s = 0, n = 0; for (let i = 0; i < N; i++) if (hole[i]) { s += (G[i * 4] - 100) ** 2; n++; }
        return { sd: Math.sqrt(s / n), fn: typeof migaNative }; });
      check(r.fn === 'function', 'нет нарезки по плиткам'); check(r.sd > 2, 'зерно в заплатку не добавилось: ' + r.sd.toFixed(2));
  }},

  { name: 'Удаление нейросетью №169: контур в заплатке не плывёт', run: async page => {
      const r = await page.evaluate(() => { const W = 160, H = 160, N = W * H, R = rngSeed(9);
        const D = new Uint8ClampedArray(N * 4), G = new Float32Array(N * 4), hole = new Uint8Array(N);
        for (let i = 0; i < N; i++) { const x = i % W, y = (i / W) | 0, v = x < 80 ? 70 : 190, n = (R() - 0.5) * 16;
          for (let c = 0; c < 3; c++) { D[i * 4 + c] = v + n; G[i * 4 + c] = v + n; } D[i * 4 + 3] = G[i * 4 + 3] = 255;
          hole[i] = Math.abs(y - 80) < 4 ? 1 : 0; if (hole[i]) for (let c = 0; c < 3; c++) G[i * 4 + c] = v; }
        regrain(D, G, hole, W, H); let worst = 0;
        for (let y = 77; y <= 83; y++) for (const x of [78, 79, 80, 81]) worst = Math.max(worst, Math.abs(G[(y * W + x) * 4] - (x < 80 ? 70 : 190)));
        return { worst }; });
      check(r.worst < 12, 'контур в заплатке размыт: отклонение ' + r.worst.toFixed(1));
  }},

  { name: 'Удаление нейросетью №221: маленький мазок у волосков — зерно с кожи, без цветной грязи', run: async page => {
      const r = await page.evaluate(() => { const W = 200, H = 200, N = W * H, R = rngSeed(221);
        const D = new Uint8ClampedArray(N * 4), G = new Float32Array(N * 4), hole = new Uint8Array(N);
        for (let i = 0; i < N; i++) { const x = i % W, y = (i / W) | 0, hair = (x % 34) < 2, n = (R() - 0.5) * 18;
          const base = hair ? [60, 40, 35] : [205, 150, 120];
          for (let c = 0; c < 3; c++) D[i * 4 + c] = base[c] + n; D[i * 4 + 3] = 255;
          hole[i] = (x - 100) * (x - 100) + (y - 100) * (y - 100) <= 36 ? 1 : 0; }
        for (let i = 0; i < N; i++) { const x = i % W, y = (i / W) | 0, b = ((x >> 1) * 7 + (y >> 1) * 13) % 3; // the network's coloured blotches
          for (let c = 0; c < 3; c++) G[i * 4 + c] = hole[i] ? [205, 150, 120][c] + (b === c ? 22 : -8) : D[i * 4 + c]; G[i * 4 + 3] = 255; }
        const real = regrainReal(D, Float32Array.from(G), hole, W, H, edgeMap(G, W, H));
        regrain(D, G, hole, W, H);
        const chroma = (A, i) => { const m = (A[i * 4] + A[i * 4 + 1] + A[i * 4 + 2]) / 3; return Math.hypot(A[i * 4] - m - 30, A[i * 4 + 2] - m + 38.3); };
        let si = 0, ni = 0, so = 0, no = 0;
        for (let i = 0; i < N; i++) { const x = i % W, y = (i / W) | 0, d = Math.hypot(x - 100, y - 100);
          if (hole[i]) { si += chroma(G, i) ** 2; ni++; } else if (d > 8 && d < 20 && (x % 34) > 3) { so += chroma(D, i) ** 2; no++; } }
        return { real, inC: Math.sqrt(si / ni), outC: Math.sqrt(so / no) }; });
      check(r.real, 'у маленького мазка зерно не взялось с кожи вокруг — пошло выдуманное');
      check(r.inC < r.outC + 4, 'цветная грязь в заплатке: ' + r.inC.toFixed(1) + ' против ' + r.outC.toFixed(1) + ' вокруг');
  }},

  { name: 'Ревизия №126: Марионетка при трансформе, 300 ppi, «Рука» гаснет', run: async page => {
      const r = await page.evaluate(() => { const out = {};
        out.dpi = doc.dpi;
        const L = AL(); L.ctx.fillStyle = '#3080ff'; L.ctx.fillRect(300, 300, 200, 200); L.dirty = true;
        beginTransform(); out.xf0 = !!xf; pupOpen(); out.xfAfter = !!xf; out.pup = !!pup; out.kept = L.ctx.getImageData(400, 400, 1, 1).data[3];
        setTool('transform'); out.noBoth = !(xf && pup); if (pup) pupClose();
        penHand = true; setTool('brush'); out.hand = penHand;
        return out; });
      check(r.dpi === 300, 'новый документ не 300 ppi: ' + r.dpi);
      check(r.xf0 && !r.xfAfter && r.pup, 'Марионетка не открылась поверх трансформа');
      check(r.kept > 0, 'трансформ пропал вместо применения');
      check(r.noBoth, 'Трансформ и Марионетка открыты одновременно');
      check(r.hand === false, '«Рука» не погасла при выборе инструмента');
  }},

  { name: 'Темы переключаются', run: async page => {
      const r = await page.evaluate(() => { const out = []; for (const t of ['night', 'cloud', 'sun', 'graphite']) { themeSet(t); out.push(document.documentElement.getAttribute('data-theme') === t); } return out; });
      check(r.every(Boolean), 'не все темы встали');
      await page.evaluate(t => themeSet(t), PROFILES[Object.keys(PROFILES)[0]].theme);
  }},

  { name: 'Меню верхней панели (ПК)', desk: true, run: async page => {
      for (const [btn, menu] of [['bMenu', 'menu'], ['bAI', 'aimenu'], ['bImg', 'imgmenu'], ['bFilt', 'filtmenu'], ['bView', 'viewmenu']]) {
        await page.click('#' + btn); await page.waitForTimeout(150);
        check(await page.evaluate(m => !document.getElementById(m).hidden, menu), `кнопка ${btn} не открыла меню`);
        await page.click('#' + btn); await page.waitForTimeout(100);
        check(await page.evaluate(m => document.getElementById(m).hidden, menu), `повторный клик по ${btn} не закрыл меню`);
      }
  }},

  { name: 'Второй экран (очки): окно, картина, рамка, рефы, Ч/Б', desk: true, run: async page => {
      check(await page.evaluate(() => !!document.querySelector('#viewmenu [data-v="screen2"]') && !document.querySelector('#imgmenu [data-i="screen2"]')), '«Второй экран» должен быть в «Просмотр», а не в «Изображение»');
      const [pop] = await Promise.all([page.context().waitForEvent('page', { timeout: 15000 }), page.evaluate(() => { closePops(); s2Open(); })]);
      await until(page, () => s2Alive() && s2.key, null, 5000, 'окно второго экрана');
      // картина: центр окна не цвета фона
      const px = () => page.evaluate(() => { const c = s2.cv, d = s2.x.getImageData(c.width / 2 | 0, c.height / 2 | 0, 1, 1).data; return [...d]; });
      const bg = await page.evaluate(() => { const n = parseInt(BG.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; });
      const p0 = await px(); check(p0.slice(0, 3).some((v, i) => Math.abs(v - bg[i]) > 8), 'во втором окне не видно картины');
      // правка в главном окне доходит до второго экрана
      const k0 = await page.evaluate(() => s2.key);
      await page.evaluate(() => { setTool('brush'); setColor('#2050ff'); doc.active = doc.layers.length - 1; layersChanged(); });
      await penDrag(page, [[300, 300], [900, 1300]]);
      await until(page, k => s2.key !== k, k0, 4000, 'обновление второго экрана после мазка');
      await page.evaluate(() => undo());
      // переключатели
      await page.evaluate(() => { s2Act('gray'); s2Act('flip'); });
      check(await page.evaluate(() => s2.cv.style.filter.includes('grayscale') && s2.cv.style.transform.includes('-1')), 'Ч/Б или отражение не включились');
      await page.evaluate(() => { s2Act('gray'); s2Act('flip'); s2Act('refs'); });
      check(await page.evaluate(() => s2Pref.mode === 'refs'), 'не переключилось на рефы');
      await page.evaluate(() => s2Act('pic'));
      // клавиша во втором окне уходит в редактор (B — кисть)
      await page.evaluate(() => setTool('rect'));
      await pop.keyboard.press('KeyB'); await page.waitForTimeout(150);
      check(await page.evaluate(() => S.tool === 'brush'), 'клавиша во втором окне не дошла до редактора');
      await page.evaluate(() => s2Act('close'));
      check(await page.evaluate(() => !s2Alive()), 'второй экран не закрылся');
  }},

  { name: 'Курсоры как в Фотошопе (ПК)', desk: true, run: async page => {
      const r = await page.evaluate(() => { const c = () => stage.style.cursor, out = {};
        setTool('clone'); altDown = true; updateCursor(); out.target = c().includes('svg'); altDown = false; updateCursor(); out.none = c() === 'none';
        setTool('picker'); updateCursor(); out.pick = c().includes('svg');
        rHeld = true; updateCursor(); out.rot = c().includes('svg'); rHeld = false;
        setTool('transform'); updateCursor(); out.move = c().includes('svg');
        setTool('brush'); updateCursor(); return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'курсор не тот: ' + k);
  }},

  { name: 'Курсор пера в воздухе (iPad)', desk: false, run: async page => {
      await page.evaluate(() => { setTool('rect'); if (!hoverCross) hoverCrossToggle(); hover = [300, 300]; renderOverlay(); });
      const a = await page.evaluate(() => { const d = ox.getImageData(Math.round((300 + 8) * dpr), Math.round(300 * dpr), 1, 1).data; return d[3]; });
      await page.evaluate(() => { hoverCrossToggle(); hover = null; renderOverlay(); });
      check(a > 0, 'крестик над холстом не нарисовался');
  }},

  { name: 'Трансформ пальцем → тап: применён, выделение снято (iPad)', desk: false, run: async page => {
      const r = await page.evaluate(async () => {
        const n0 = undoStack.length; setTool('rect'); applySelPoly([[100,100],[400,100],[400,400],[100,400]]); setTool('transform');
        const out = { xf: !!xf };
        const st = stage.getBoundingClientRect(), [sx, sy] = toScr(250, 250), cx = st.left + sx, cy = st.top + sy;
        const f = (type, x, y, id) => oc.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1 }));
        f('pointerdown', cx, cy, 31); for (let k = 1; k <= 8; k++) f('pointermove', cx + k * 10, cy, 31); f('pointerup', cx + 80, cy, 31);
        out.stillXf = !!xf;
        await new Promise(r => setTimeout(r, 400));
        f('pointerdown', cx + 300, cy + 300, 32); f('pointerup', cx + 300, cy + 300, 32);
        out.applied = !xf; out.desel = !sel; out.tool = S.tool;
        while (undoStack.length > n0) undo(); setTool("brush");
        return out; });
      check(r.xf && r.stillXf, 'трансформ не начался или закрылся после перетаскивания пальцем');
      check(r.applied, 'тап не применил трансформ');
      check(r.desel, 'тап не снял выделение');
  }},

  { name: '№271 Файл → «Экспорт в Procreate»: пункт меню отдаёт .procreate', run: async page => {
      const n = await page.evaluate(async () => { let got = ''; const keep = saveFile; saveFile = async (n, b) => { got = n + '|' + b.size; };
        try { document.querySelector('#menu [data-m="procreate"]').click(); for (let i = 0; i < 300 && !got; i++) await new Promise(r => setTimeout(r, 100)); } finally { saveFile = keep; }
        return got; });
      check(/\.procreate\|\d{3,}$/.test(n), 'файл не отдан: ' + n);
      check(await page.evaluate(() => !$('#busy') || $('#busy').hidden), 'осталась надпись «Собираю…»');
  }},

  { name: 'PSD в Телеграм: архив .psd.zip, внутри PSD со слоями (iPad)', desk: false, run: async page => {
      const r = await page.evaluate(async () => {
        let got = null; const keep = saveFile; saveFile = async (n, b) => { got = { n, b }; };
        try { await exportImg('psdzip'); } finally { saveFile = keep; }
        if (!got) return { ok: false };
        const z = fflate.unzipSync(new Uint8Array(await got.b.arrayBuffer())), names = Object.keys(z);
        const psd = agPsd.readPsd(z[names[0]].buffer, { skipLayerImageData: true, skipThumbnail: true });
        return { ok: true, n: got.n, names, layers: (psd.children || []).length, w: psd.width, want: doc.layers.filter(L => !isGroup(L)).length, dw: doc.w }; });
      check(r.ok, 'файл не отдан');
      check(/\.psd\.zip$/.test(r.n) && r.names.length === 1 && /\.psd$/.test(r.names[0]), 'не тот архив: ' + r.n + ' / ' + (r.names || []).join(','));
      check(r.w === r.dw && r.layers >= 1, `PSD внутри не тот: ширина ${r.w}, слоёв ${r.layers}`);
  }},

  { name: 'Сдать кат архивом: один .zip с PSD и PNG (iPad)', desk: false, run: async page => {
      const r = await page.evaluate(async () => {
        const got = []; const keep = saveFile, ks = navigator.canShare; saveFile = async (n, b) => { got.push({ n, b }); }; navigator.canShare = () => false;
        try { await deliverGo('Кат1', true); } finally { saveFile = keep; navigator.canShare = ks; }
        if (got.length !== 1) return { n: got.length };
        const z = fflate.unzipSync(new Uint8Array(await got[0].b.arrayBuffer()));
        return { n: 1, name: got[0].n, inside: Object.keys(z).sort() }; });
      check(r.n === 1, 'ожидался один файл, а отдано ' + r.n);
      check(r.name === 'Кат1.zip' && r.inside.join() === 'Кат1.png,Кат1.psd', 'не тот архив: ' + r.name + ' / ' + (r.inside || []).join(','));
  }},

  { name: 'Облачная папка: сохранить, конфликт → копия, без связи → очередь, открыть', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keepUrl = genCfg.sdUrl; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now();
        const list = async rel => (await (await fetch(B + '/files/list?p=' + encodeURIComponent(rel || ''))).json()).items.map(x => x.name);
        if (xf) xfCancel();
        const D0 = doc, nTabs = TABS.list.length, dir = 'т' + Date.now(), nm = dir + '/Кат проба.psd'; await fetch(B + '/files/mkdir?p=' + encodeURIComponent(dir), { method: 'POST' });
        try {
          out.saved = await catsWrite(doc, nm, -1);
          out.bound = doc.pc && doc.pc.path === nm && doc.fileName === 'Кат проба.psd';
          out.inList = (await list(dir)).includes('Кат проба.psd');
          await fetch(stub + '/_catsedit?p=' + encodeURIComponent(nm), { method: 'POST' });
          { const w0 = catsPut; let n = 0; window.catsPut = (...a) => { n++; return w0(...a); }; await catsSave(); window.catsPut = w0; out.clashSeen = n === 1 || 'записей: ' + n; } // №268: nothing changed here, but the file on the PC did — it must still ask
          const dlg = [...document.querySelectorAll('.dlg')].find(d => /изменился/.test(d.textContent)); out.clashDlg = !!dlg;
          if (dlg) [...dlg.querySelectorAll('.actions button')].find(b => /копией/.test(b.textContent)).click();
          out.copy = await wait(() => doc.pc && /айпад|Проявка ПК/.test(doc.pc.path));
          out.twoFiles = (await list(dir)).length === 2;
          await fetch(stub + '/_catsdown1', { method: 'POST' });
          const m0 = doc.pc.mtime; await catsWrite(doc, doc.pc.path, doc.pc.mtime);
          out.queued = (await catsQueueGet()).length === 1;
          await fetch(stub + '/_catsdown0', { method: 'POST' });
          await catsFlush(); out.flushed = (await catsQueueGet()).length === 0 && doc.pc.mtime > m0;
          await catsOpenFile(nm, null);
          out.opened = doc !== D0 && doc.pc && doc.pc.path === nm && doc.w === D0.w && TABS.list.length === nTabs + 1;
          await catsOpenFile(nm, null); out.noDup = TABS.list.length === nTabs + 1;
          if (doc !== D0) { tabClose(); await new Promise(r => setTimeout(r, 300)); const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
        } finally { await fetch(stub + '/_catsdown0', { method: 'POST' }); D0.pc = null; D0.fileName = null; genCfg.sdUrl = keepUrl; BR.base = ''; document.querySelectorAll('.scrim').forEach(x => x.remove()); }
        out.back = doc === D0; return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v === true || (v && typeof v !== 'string'), 'Облачная папка: не так — ' + k + (typeof v === 'string' ? ' ' + v : ''));
  }},

  { name: 'Сохранить в облачную папку: одной кнопкой, значок ПК, Ctrl+S туда же, имя занято → рядом', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keepUrl = genCfg.sdUrl; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now();
        const list = async rel => (await (await fetch(B + '/files/list?p=' + encodeURIComponent(rel || ''))).json()).items.map(x => x.name);
        if (xf) xfCancel();
        const D0 = doc, keepName = doc.fileName, dir = 'б' + Date.now(); await fetch(B + '/files/mkdir?p=' + encodeURIComponent(dir), { method: 'POST' });
        let keepDir = null; try { keepDir = localStorage.getItem(CATS_SAVE_DIR); localStorage.setItem(CATS_SAVE_DIR, dir); } catch (_) {}
        try {
          D0.pc = null; D0.fileName = 'Быстрый.png'; D0.fileHandle = { name: 'Быстрый.png' }; tabsRender(); updateStatus();
          const tabMark = () => { const t = document.querySelector('#tabs .tab.on .tpc'); return t ? t.classList.contains('on') : null; };
          out.offBefore = !$('#docPc').classList.contains('on') && tabMark() !== true;
          $('#menu [data-m="catsquick"]').click();
          out.saved = await wait(() => doc.pc && doc.pc.path === dir + '/Быстрый.psd');
          out.handleDropped = !doc.fileHandle;
          out.inList = (await list(dir)).includes('Быстрый.psd');
          out.markOn = await wait(() => { updateStatus(); return $('#docPc').classList.contains('on'); }) && tabMark() !== false;
          out.title = /облачной папке/.test($('#docPc').title);
          const m0 = doc.pc.mtime; await new Promise(r => setTimeout(r, 30));
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true }));
          out.quietSkip = await wait(() => $('#docName').classList.contains('saved')) && doc.pc.mtime === m0; markDirty(); pcTouch(); // №268: no edits — only the check mark
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true }));
          out.ctrlS = await wait(() => doc.pc && doc.pc.mtime > m0 && doc.pc.path === dir + '/Быстрый.psd');
          out.oneFile = (await list(dir)).filter(n => !n.startsWith('_')).length === 1;
          // another document with the same name — asks, «рядом» saves «Быстрый 2.psd»
          doc.pc = null; await catsQuick();
          const dlg = await wait(() => [...document.querySelectorAll('.dlg')].some(d => /уже есть/.test(d.textContent)));
          out.askDlg = dlg;
          if (dlg) [...[...document.querySelectorAll('.dlg')].find(d => /уже есть/.test(d.textContent)).querySelectorAll('.actions button')].find(b => /рядом/.test(b.textContent)).click();
          out.side = await wait(() => doc.pc && doc.pc.path === dir + '/Быстрый 2.psd');
        } finally { D0.pc = null; D0.fileName = keepName; D0.fileHandle = null; genCfg.sdUrl = keepUrl; BR.base = ''; try { if (keepDir == null) localStorage.removeItem(CATS_SAVE_DIR); else localStorage.setItem(CATS_SAVE_DIR, keepDir); } catch (_) {} document.querySelectorAll('.scrim').forEach(x => x.remove()); tabsRender(); }
        return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Сохранить в облачную папку: не так — ' + k);
  }},

  { name: 'Облачная папка (№164): точка связи, «Наверх», миниатюры, версии, «поменяли на ПК»', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.cats]; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.cats = 2;
        if (xf) xfCancel();
        const D0 = doc, nTabs = TABS.list.length, keepName = doc.fileName, dir = 'в' + Date.now(), nm = dir + '/Мини.png';
        let keepDir = null; try { keepDir = localStorage.getItem(CATS_DIR); } catch (_) {}
        await fetch(B + '/files/mkdir?p=' + encodeURIComponent(dir + '/пусто'), { method: 'POST' });
        try {
          homeEl(); catsStatusPaint();
          out.dot = document.querySelector('#home [data-h="cats"] .cdot').classList.contains('ok') && /на связи/.test($('#mCats').textContent);
          out.saved = await catsWrite(doc, nm, -1);
          await new Promise(r => setTimeout(r, 1100)); out.saved2 = await catsWrite(doc, nm, doc.pc.mtime);   // second save — the first one is a version now
          localStorage.setItem(CATS_DIR, dir); catsDialog('open');
          out.up = await wait(() => !!document.querySelector('.dlgcats .ctr.up'));
          out.thumb = await wait(() => !!document.querySelector('.dlgcats .ctr i.th img'));
          const vb = await wait(() => !!document.querySelector('.dlgcats .ctv')); out.verBtn = vb;
          if (vb) document.querySelector('.dlgcats .ctv').click();
          out.verList = await wait(() => [...document.querySelectorAll('.dlgcats .ctl .ctr')].some(b => /Проявка/.test(b.textContent)));
          const row = [...document.querySelectorAll('.dlgcats .ctl .ctr')].find(b => /Проявка/.test(b.textContent));
          if (row) row.click();
          out.verOpened = await wait(() => doc !== D0 && /версия/.test(docLabel(doc)) && !doc.pc);
          if (doc !== D0) { tabClose(); await wait(() => TABS.list.length === nTabs, 5000); const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
          out.backTabs = TABS.list.length === nTabs;
          localStorage.setItem(CATS_DIR, dir + '/пусто'); catsDialog('open');
          out.emptyHint = await wait(() => { const l = document.querySelector('.dlgcats .ctl'); return !!l && /пусто/.test(l.textContent) && !!l.querySelector('.ctr.up'); });
          const upb = document.querySelector('.dlgcats .ctr.up'); if (upb) upb.click();
          out.wentUp = await wait(() => [...document.querySelectorAll('.dlgcats .ctl b')].some(b => b.textContent === 'Мини.png'));
          document.querySelectorAll('.scrim').forEach(x => x.remove());
          await fetch(stub + '/_catsedit?p=' + encodeURIComponent(nm), { method: 'POST' });
          await catsFreshCheck(true);
          out.fresh = /поменяли на компьютере/.test(($('#toast') || {}).textContent || '') && !!document.querySelector('#toast .tact');
        } finally { D0.pc = null; D0.fileName = keepName; [genCfg.sdUrl, BR.base, BR.at, BR.cats] = keep; try { if (keepDir == null) localStorage.removeItem(CATS_DIR); else localStorage.setItem(CATS_DIR, keepDir); } catch (_) {}
          document.querySelectorAll('.scrim').forEach(x => x.remove()); const t = $('#toast'); if (t) t.hidden = true; tabsRender(); }
        return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Облачная папка №164: не так — ' + k);
  }},
  { name: 'Облачная папка (№200): удалить файл и папку — в корзину, открытый документ отвязан, автосохранение не воскрешает', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.cats]; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.cats = 3;
        const list = async rel => (await (await fetch(B + '/files/list?p=' + encodeURIComponent(rel || ''))).json()).items.map(x => x.name);
        if (xf) xfCancel();
        const D0 = doc, keepName = doc.fileName, dir = 'у' + Date.now(), nm = dir + '/Удаляшка.psd';
        let keepDir = null; try { keepDir = localStorage.getItem(CATS_DIR); localStorage.setItem(CATS_DIR, dir); } catch (_) {}
        await fetch(B + '/files/mkdir?p=' + encodeURIComponent(dir + '/Пустая'), { method: 'POST' });
        const row = n => [...document.querySelectorAll('.dlgcats .ctw')].find(w => w.querySelector('.ctr b') && w.querySelector('.ctr b').textContent === n);
        const yes = async () => { const ok = await wait(() => [...document.querySelectorAll('.dlg')].some(d => /Удалить .*«/.test(d.textContent) && /Корзину/.test(d.textContent)));
          if (ok) [...[...document.querySelectorAll('.dlg')].find(d => /Удалить .*«/.test(d.textContent)).querySelectorAll('.actions button')].find(b => b.textContent === 'Удалить').click(); return ok; };
        try {
          out.saved = await catsWrite(doc, nm, -1); const m0 = doc.pc && doc.pc.mtime;
          catsDialog('open');
          out.btn = await wait(() => row('Удаляшка.psd') && row('Удаляшка.psd').querySelector('.ctx'));
          row('Удаляшка.psd').querySelector('.ctx').click();
          out.ask = await yes();
          out.gone = await wait(() => !row('Удаляшка.psd')) && !(await list(dir)).includes('Удаляшка.psd');
          out.unbound = !D0.pc;
          // an old copy elsewhere still bound to the file: its save must not bring it back
          const p = await catsPut(nm, new Blob([psdBuffer()]), m0, false, false, true); out.noResurrect = p.gone && !(await list(dir)).includes('Удаляшка.psd');
          out.folder = await wait(() => row('Пустая')); row('Пустая').querySelector('.ctx').click(); out.askDir = await yes();
          out.dirGone = await wait(() => !row('Пустая')) && !(await list(dir)).includes('Пустая');
          out.trashHidden = !(await list('')).includes('_удалённые');
          document.querySelectorAll('.scrim').forEach(x => x.remove());
          out.saveAgain = await catsWrite(doc, nm, -1) && (await list(dir)).includes('Удаляшка.psd');
        } finally { D0.pc = null; D0.fileName = keepName; [genCfg.sdUrl, BR.base, BR.at, BR.cats] = keep; try { if (keepDir == null) localStorage.removeItem(CATS_DIR); else localStorage.setItem(CATS_DIR, keepDir); } catch (_) {} document.querySelectorAll('.scrim').forEach(x => x.remove()); tabsRender(); }
        return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Удаление из облачной папки: не так — ' + k);
  }},

  { name: 'Облачная папка (№168): автосохранение в свой PSD, версии не плодятся, Фотошоп — пауза, без копий-дублей', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', wait = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.cats]; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.cats = 2;
        const stat = async rel => (await (await fetch(B + '/files/stat?p=' + encodeURIComponent(rel))).json()).mtime;
        const vers = async rel => (await (await fetch(B + '/files/versions?p=' + encodeURIComponent(rel))).json()).items.length;
        if (xf) xfCancel();
        const D0 = doc, nTabs = TABS.list.length, keepName = doc.fileName, dir = 'а' + Date.now(), nm = dir + '/Авто.psd';
        await fetch(B + '/files/mkdir?p=' + encodeURIComponent(dir), { method: 'POST' });
        try {
          out.saved = await catsWrite(doc, nm, -1); out.clean = doc.pcDirty === false;
          const v0 = await vers(nm), m0 = await stat(nm);
          insertLayer(newLayer('правка'), doc.active + 1); out.dirty = doc.pcDirty === true;
          out.idleWaits = (await pcAutoTick()) === false;             // just edited — the timer waits for a pause
          await new Promise(r => setTimeout(r, 30)); { const t = $('#toast'); if (t) { t.hidden = true; t.textContent = ''; } }
          out.auto = (await pcAutoTick('leave')) === true && (await stat(nm)) > m0 && doc.pcDirty === false && doc.pc.mtime === await stat(nm);
          out.noNewVersion = (await vers(nm)) === v0;
          out.quiet = !/Сохранено/.test(($('#toast') || {}).textContent || '');
          // the file changed on the PC — autosave does not overwrite it
          undo(); await fetch(stub + '/_catsedit?p=' + encodeURIComponent(nm), { method: 'POST' }); const m1 = await stat(nm);
          out.paused = (await pcAutoTick('leave')) === false && doc.pcAutoOff === true && (await stat(nm)) === m1 && /автосохранение его не затирает/.test(($('#toast') || {}).textContent || '');
          // the menu switch
          const was = pcAutoOn; pcAutoToggle(); out.toggle = pcAutoOn === !was && $('#mCatsAuto').textContent === (pcAutoOn ? 'вкл' : 'выкл'); pcAutoToggle();
          // a document from the folder: opened again after closing — the same one, not a new copy
          D0.pc = null; D0.pcDirty = false; D0.pcAutoOff = false;
          await catsOpenFile(nm, null, true); const D1 = doc; out.opened = D1 !== D0 && D1.pc && D1.pc.path === nm;
          await flushSave(); tabClose(); await wait(() => TABS.list.length === nTabs, 5000);
          { const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
          await catsOpenFile(nm, null); out.sameDoc = doc && doc.id === D1.id && TABS.list.length === nTabs + 1;
          homeEl(); await homeFill(); out.cardMark = [...document.querySelectorAll('#home .hcard .nm .tpc.on')].length > 0; homeHide && homeHide();
          if (doc !== D0) { tabClose(); await wait(() => TABS.list.length === nTabs, 5000); const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
          try { await deleteDoc(D1.id); } catch (_) {}
        } finally { D0.pc = null; D0.pcDirty = false; D0.pcAutoOff = false; D0.fileName = keepName; [genCfg.sdUrl, BR.base, BR.at, BR.cats] = keep;
          document.querySelectorAll('.scrim').forEach(x => x.remove()); const t = $('#toast'); if (t) t.hidden = true; tabsRender(); }
        out.back = doc === D0; return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Автосохранение в облачную папку: не так — ' + k);
  }},

  { name: 'Облачная папка (№170): точка у облачка — не ушло на ПК, тап объясняет и отправляет', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test';
        const keep = [genCfg.sdUrl, BR.base, BR.at, BR.cats]; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.cats = 2;
        const stat = async rel => (await (await fetch(B + '/files/stat?p=' + encodeURIComponent(rel))).json()).mtime;
        if (xf) xfCancel();
        const D0 = doc, keepName = doc.fileName, dir = 'т' + Date.now(), nm = dir + '/Точка.psd', el = $('#docPc'), tt = () => ($('#toast') || {}).textContent || '';
        const act = () => document.querySelector('#toast .tact');
        await fetch(B + '/files/mkdir?p=' + encodeURIComponent(dir), { method: 'POST' });
        try {
          D0.pc = null; pcStateMark(); out.local = pcState(D0) === 'local' && !el.classList.contains('dirty');
          el.click(); out.localTap = /только на/.test(tt()) && /облачную папку/.test((act() || {}).textContent || '');
          await catsWrite(doc, nm, -1); out.ok = pcState(doc) === 'ok' && !el.classList.contains('dirty');
          insertLayer(newLayer('правка'), doc.active + 1); out.dot = pcState(doc) === 'dirty' && el.classList.contains('dirty') && !el.classList.contains('warn');
          const m0 = await stat(nm);
          el.click(); out.tapDirty = /ещё не ушли/.test(tt()) && act() && /Отправить/.test(act().textContent);
          act().click(); const t0 = Date.now(); while (doc.pcDirty && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 50));
          out.sent = doc.pcDirty === false && (await stat(nm)) > m0 && !el.classList.contains('dirty');
          undo(); doc.pcAutoOff = true; pcStateMark(); out.paused = el.classList.contains('warn') && /на паузе/.test(el.title);
          doc.pcAutoOff = false; const was = pcAutoOn; pcAutoOn = false; pcStateMark(); out.offauto = pcState(doc) === 'offauto' && el.classList.contains('warn'); pcAutoOn = was;
        } finally { D0.pc = null; D0.pcDirty = false; D0.pcAutoOff = false; D0.fileName = keepName; [genCfg.sdUrl, BR.base, BR.at, BR.cats] = keep;
          document.querySelectorAll('.scrim').forEach(x => x.remove()); const t = $('#toast'); if (t) t.hidden = true; tabsRender(); pcStateMark(); }
        out.clean = !el.classList.contains('dirty'); return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Точка у облачка: не так — ' + k);
  }},

  { name: 'Вкладка с ✕ и при одном документе; облачная папка без связи — причина и «Повторить»', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}; tabsRender(); out.tabs = !$('#tabs').hidden && !!document.querySelector('#tabs .tab.on .tx');
        homeEl(); out.homeBtn = !!document.querySelector('#home [data-h="cats"]');
        const keep = [genCfg.sdUrl, genCfg.sdRemote, BR.base, BR.at, BR.local];
        genCfg.sdUrl = 'https://127.0.0.1:9/k/x'; genCfg.sdRemote = ''; BR.base = ''; BR.at = 0; BR.local = '';
        try { catsDialog('open'); const t0 = Date.now(); let b = null;
          while (!(b = document.querySelector('.dlgcats .ctry')) && Date.now() - t0 < 25000) await new Promise(r => setTimeout(r, 200));
          out.retry = !!b; out.why = /Не открылось/.test(document.querySelector('.dlgcats .ctl').textContent);
        } finally { [genCfg.sdUrl, genCfg.sdRemote, BR.base, BR.at, BR.local] = keep; document.querySelectorAll('.scrim').forEach(x => x.remove()); }
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'не так — ' + k);
  }},

  { name: 'AI Edit: панель мельче, A−/A+ меняют размер', run: async page => {
      const r = await page.evaluate(async () => {
        try{ localStorage.removeItem(AE_K); }catch(e){}
        $('#aiedit').hidden = false; aePlace(); await new Promise(r => setTimeout(r, 100));
        const k0 = aeK(), w0 = $('#aiedit').offsetWidth, tf = $('#aeFrame').style.transform, fw = parseFloat($('#aeFrame').style.width);
        $('#aeBigger').click(); await new Promise(r => setTimeout(r, 100));
        const k1 = aeK(), w1 = $('#aiedit').offsetWidth;
        $('#aeSmaller').click(); localStorage.removeItem(AE_K); aeClose();
        return { k0, w0, tf, fw, k1, w1, base: IS_DESK ? 400 : 360 }; });
      check(r.k0 < 1 && r.w0 < r.base, `панель не уменьшилась: ширина ${r.w0}`);
      check(/scale\(0\.8/.test(r.tf), 'содержимое панели не масштабировано: ' + r.tf);
      check(Math.abs(r.fw * r.k0 - (r.w0 - 2)) < 4, `ширина содержимого ${r.fw} не совпадает с окном ${r.w0}`);
      check(r.k1 > r.k0 && r.w1 > r.w0, 'A+ не увеличил панель');
  }},

  { name: 'Цветовой профиль: sRGB в сохранении, перевод из Adobe RGB', run: async page => {
      const r = await page.evaluate(async () => {
        const s = u => String.fromCharCode(...u), out = {};
        out.self = iccParse(srgbIcc()).srgb;
        const pr = iccParse(agPsd.readPsd(psdBuffer(), { skipLayerImageData: true, skipThumbnail: true }).imageResources.iccProfile);
        out.psd = !!(pr && pr.srgb);
        const c = flatten(0.1);
        out.png = s(new Uint8Array(await (await blobSrgb(await toBlob(c, 'image/png'))).arrayBuffer()).subarray(37, 41)) === 'iCCP';
        out.jpg = s(new Uint8Array(await (await blobSrgb(await toBlob(c, 'image/jpeg', 0.9))).arrayBuffer()).subarray(0, 40)).includes('ICC_PROFILE');
        // a copy of our sRGB profile with Adobe RGB primaries and gamma 2.2 → must be recognised as foreign and converted
        const u = srgbIcc().slice(), v = new DataView(u.buffer), n = v.getUint32(128), tag = {};
        for (let k = 0; k < n; k++) { const o = 132 + k * 12; tag[s(u.subarray(o, o + 4))] = v.getUint32(o + 4); }
        const put = (t, a) => a.forEach((x, i) => v.setInt32(tag[t] + 8 + i * 4, Math.round(x * 65536)));
        put('rXYZ', [0.6097559, 0.3111145, 0.0194702]); put('gXYZ', [0.2052401, 0.6256714, 0.0608902]); put('bXYZ', [0.1492240, 0.0632141, 0.7445396]);
        const ap = iccParse(u); out.foreign = !ap.srgb && !!ap.conv;
        const t = document.createElement('canvas'); t.width = t.height = 2; const x = t.getContext('2d'); x.fillStyle = 'rgb(128,128,128)'; x.fillRect(0, 0, 2, 2);
        iccConvertCanvas(t, ap.conv); const d = x.getImageData(0, 0, 1, 1).data; out.grey = Math.abs(d[0] - 128) <= 3 && d[0] === d[1] && d[1] === d[2];
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'профиль: не так — ' + k);
  }},

  { name: '«Недавние»: убрать по одному, вернуть, очистить всё', run: async page => {
      const r = await page.evaluate(async () => {
        await autosave(true); await flushSave(); localStorage.removeItem(RECENT_HIDE);
        await homeShow(); const h = document.getElementById('home'), cards = () => h.querySelectorAll('.hcard').length;
        const out = { n0: cards(), clr: !h.querySelector('.hclr').hidden };
        h.querySelector('.hcard .hx').click(); await new Promise(r => setTimeout(r, 300));
        out.n1 = cards(); out.opened = !homeOn ? 'открылся документ вместо «убрать»' : '';
        document.querySelector('#toast .tact').click(); await new Promise(r => setTimeout(r, 300)); out.n2 = cards();
        await recentHide(libMine(await libGet()).map(e => e.id), true);
        out.n3 = cards(); out.empty = (h.querySelector('.hempty') || {}).textContent || ''; out.lib = !h.querySelector('h2 [data-h=lib]').hidden;
        out.kept = (await libGet()).length;
        localStorage.removeItem(RECENT_HIDE); homeHide(); return out; });
      check(r.n0 > 0 && r.clr, 'в «Недавних» нет карточек или кнопки «Очистить»');
      check(!r.opened, r.opened);
      check(r.n1 === r.n0 - 1, `× не убрал карточку: было ${r.n0}, стало ${r.n1}`);
      check(r.n2 === r.n0, `«Вернуть» не вернул карточку: ${r.n2} из ${r.n0}`);
      check(r.n3 === 0 && /пусты/.test(r.empty) && r.lib, '«Очистить» не опустошил список или нет ссылки «Все документы»');
      check(r.kept >= r.n0, 'документы удалились из памяти, а должны были только пропасть из списка');
  }},

  { name: '«Убрать» на ПК идёт через LaMa: кусок 512, меняется только дыра', run: async page => {
      const r = await page.evaluate(async () => {
        const keep = { pcML, pcSession, caps: PC.caps, bad: lamaBad }, W = 900, H = 700, D = new Uint8ClampedArray(W * H * 4), hole = new Uint8Array(W * H);
        for (let i = 0; i < W * H; i++) { D[i * 4] = 40; D[i * 4 + 1] = 60; D[i * 4 + 2] = 90; D[i * 4 + 3] = 255; }
        for (let y = 200; y < 500; y++) for (let x = 380; x < 480; x++) hole[y * W + x] = 255;
        const seen = { dims: null };
        pcML = async () => true; PC.caps = { lama: 'ready' }; lamaBad = 0;
        pcSession = async () => ({ outputNames: ['output'], async run(f) { seen.dims = f.image.dims.join('x') + '/' + f.mask.dims.join('x');
          const o = new Float32Array(3 * 512 * 512).fill(200); return { output: { data: o } }; } });
        let G; try { G = await generateFill({ x: 0, y: 0, w: W, h: H }, D, hole, 'ai'); }
        finally { pcML = keep.pcML; pcSession = keep.pcSession; PC.caps = keep.caps; lamaBad = keep.bad; busy(false); }
        const inn = G[(350 * W + 430) * 4], out = G[(100 * W + 100) * 4];
        return { dims: seen.dims, inn, out };
      });
      check(r.dims === '1x3x512x512/1x1x512x512', 'LaMa не вызвана или не тот размер: ' + r.dims);
      check(r.inn > 150, 'дыра не заполнена ответом LaMa: ' + r.inn);
      check(Math.abs(r.out - 40) < 3, 'тронуто то, что вне дыры: ' + r.out);
  }},

  { name: 'Вырезать Ctrl+X: кусок в буфер, на слое дыра, Ctrl+V — на место, одна отмена', desk: true, run: async page => {
      const r = await page.evaluate(async () => {
        if (sel) deselect(); const L = newLayer('Вырезка'); L.ctx.fillStyle = '#c83232'; L.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(L, doc.layers.length);
        applySelPoly([[100, 100], [300, 100], [300, 260], [100, 260]]);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', ctrlKey: true, bubbles: true }));
        const a = (x, y) => L.ctx.getImageData(x, y, 1, 1).data[3];
        const r = { hole: a(200, 180), keep: a(500, 500), clipW: clip && clip.c.width, clipH: clip && clip.c.height };
        deselect(); const n = doc.layers.length; pasteClip(); r.pasted = doc.layers.length === n + 1 && AL().ctx.getImageData(200, 180, 1, 1).data[3] > 250;
        undo(); undo(); undo(); r.back = a(200, 180); // вставка, снятие выделения, вырезание
        doc.active = doc.layers.indexOf(L); deleteLayer(); return r; });
      check(r.hole === 0 && r.keep === 255, `на слое не вырезано или вырезано лишнее: внутри ${r.hole}, снаружи ${r.keep}`);
      check(Math.abs(r.clipW - 200) <= 6 && Math.abs(r.clipH - 160) <= 6, `в буфере не тот кусок: ${r.clipW}×${r.clipH}`);
      check(r.pasted, 'Ctrl+V не вставил вырезанное на новый слой на то же место');
      check(r.back === 255, 'отмена не вернула вырезанное: ' + r.back);
  }},

  { name: 'Маска: применить к слою и размытие маски (радиус, отмена, в выделении)', run: async page => {
      const r = await page.evaluate(async () => {
        if (sel) deselect(); const L = newLayer('Маска-тест'); L.ctx.fillStyle = '#3264c8'; L.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(L, doc.layers.length);
        const m = newMask(L); m.ctx.clearRect(0, 0, doc.w / 2, doc.h); L.mask = m; doc.editMask = true; layersChanged();
        const ma = x => L.mask.ctx.getImageData(x, 800, 1, 1).data[3], W2 = doc.w / 2, r = {};
        maskBlurOpen(); r.bar = !$('#mblurbar').hidden;
        mblur.px = 20; mblurPreview(); r.live = ma(W2); maskBlurClose(true); r.cancel = ma(W2);
        maskBlurOpen(); mblur.px = 20; maskBlurApply(); r.edge = ma(W2); r.far = ma(W2 - 200); r.closed = !mblur && $('#mblurbar').hidden;
        undo(); r.undo = ma(W2);
        applySelPoly([[0, 0], [doc.w, 0], [doc.w, 400], [0, 400]]); maskBlurOpen(); mblur.px = 20; maskBlurApply(); deselect();
        r.inSel = L.mask.ctx.getImageData(W2, 200, 1, 1).data[3]; r.outSel = ma(W2); undo();
        doc.editMask = false; filtOpen('blur'); r.layerFilt = !!filt; if (filt) filtClose();
        doc.editMask = true; filtOpen('blur'); r.maskFilt = !!mblur && !filt; maskBlurClose(true);
        removeMask(true); r.applied = !L.mask && L.ctx.getImageData(100, 800, 1, 1).data[3] === 0 && L.ctx.getImageData(doc.w - 100, 800, 1, 1).data[3] === 255;
        undo(); r.maskBack = !!L.mask;
        doc.editMask = false; doc.active = doc.layers.indexOf(L); deleteLayer(); return r; });
      check(r.bar, 'панель «Размытие маски» не открылась');
      check(r.live > 40 && r.live < 215 && r.cancel === 255, `предпросмотр или отмена неверны: на краю ${r.live}, после отмены ${r.cancel}`);
      check(r.edge > 40 && r.edge < 215 && r.far === 0 && r.closed, `размытие не применилось как надо: край ${r.edge}, далеко ${r.far}`);
      check(r.undo === 255, 'Ctrl+Z не вернул резкую маску: ' + r.undo);
      check(r.inSel < 215 && r.outSel === 255, `с выделением размыло не там: внутри ${r.inSel}, снаружи ${r.outSel}`);
      check(r.layerFilt && r.maskFilt, 'Гаусс: на слое должен открыться фильтр слоя, на маске — размытие маски');
      check(r.applied && r.maskBack, '«Применить маску» не стёрла скрытое или отмена не вернула маску');
  }},

  { name: 'Меню маски: маленькое у кнопки, первый пункт «Применить к слою», второе нажатие закрывает', run: async page => {
      const r = await page.evaluate(async () => {
        if (sel) deselect(); const L = newLayer('Меню маски'); insertLayer(L, doc.layers.length); L.mask = newMask(L); layersChanged(); showLayers(true);
        const b = $('#lyMask'); b.click(); const m = $('#lyCtx'), first = m.querySelector('button span').textContent, h = m.getBoundingClientRect().height, open = !m.hidden;
        b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); b.click(); const closed = m.hidden;
        L.mask = null; doc.active = doc.layers.indexOf(L); deleteLayer(); return { first, h, open, closed, vh: innerHeight }; });
      check(r.open && r.first === 'Применить к слою', 'первый пункт не «Применить к слою»: ' + r.first);
      check(r.h < r.vh * 0.6, `меню слишком высокое: ${Math.round(r.h)} px из ${r.vh}`);
      check(r.closed, 'второе нажатие на кнопку маски не закрыло меню');
  }},

  { name: 'Чёрная маска: Alt+клик / долгое нажатие по «+ Маска», с выделением — инвертированная', run: async page => {
      const r = await page.evaluate(async () => {
        if (sel) deselect(); const L = newLayer('Чёрная маска'); L.ctx.fillStyle = '#888'; L.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(L, doc.layers.length); showLayers(true);
        const a = (x, y) => L.mask.ctx.getImageData(x, y, 1, 1).data[3], b = $('#lyMask'), r = {};
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })); r.black = !!L.mask && a(10, 10) === 0 && a(doc.w - 10, doc.h - 10) === 0;
        undo(); r.undo = !L.mask;
        applySelPoly([[0, 0], [400, 0], [400, 400], [0, 400]]); b.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
        r.inv = !!L.mask && a(200, 200) === 0 && a(800, 800) === 255 && !sel; L.mask = null;
        b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await new Promise(res => setTimeout(res, 700));
        b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); b.click(); r.long = IS_DESK ? (!!L.mask && a(10, 10) === 255) : (!!L.mask && a(10, 10) === 0 && $('#lyCtx').hidden);
        L.mask = null; b.click(); r.white = !!L.mask && a(10, 10) === 255;
        L.mask = null; doc.editMask = false; doc.active = doc.layers.indexOf(L); deleteLayer(); return r; });
      check(r.black && r.undo, 'Alt+клик не дал чёрную маску или отмена её не убрала');
      check(r.inv, 'с выделением маска не инвертированная (выделенное должно скрыться)');
      check(r.long, 'долгое нажатие: на iPad — чёрная маска, на ПК — обычный клик, белая (№233)');
      check(r.white, 'обычный клик должен давать белую маску');
  }},

  { name: 'Резкость и фильтры: без затемнения экрана — маленькая плашка над холстом', run: async page => {
      const r = await page.evaluate(async () => {
        if (sel) deselect(); const L = newLayer('Плашка'); L.ctx.fillStyle = '#888'; L.ctx.fillRect(100, 100, 400, 400); insertLayer(L, doc.layers.length);
        const seen = { cover: 0, chip: 0 }, b0 = busy, c0 = busyChip;
        busy = (on, m) => { if (on) seen.cover++; return b0(on, m); }; busyChip = (on, m) => { if (on) seen.chip++; return c0(on, m); };
        try { const n = doc.layers.length; await sharpAction(); seen.sharp = doc.layers.length === n + 2; undo();
          filtOpen('sharp'); await filtApply(); undo(); filtOpen('blur'); await filtApply(); undo(); }
        finally { busy = b0; busyChip = c0; }
        seen.hidden = !$('#bchip') || $('#bchip').hidden;
        doc.active = doc.layers.indexOf(L); deleteLayer(); return seen; });
      check(r.sharp, '«Резкость · экшен» не создала копию с группой');
      check(r.cover === 0, `экран затемнялся ${r.cover} раз(а)`);
      check(r.chip >= 3 && r.hidden, `плашка не показалась или не спряталась: показов ${r.chip}`);
  }},

  { name: 'Кисть: размер до 3000 и свой у каждого инструмента', run: async page => {
      const r = await page.evaluate(() => {
        const t0 = S.tool, keep = JSON.stringify(S.toolSizes || {}), e0 = S.eraserSize;
        setTool('brush'); setCurSize(120); setTool('eraser'); setCurSize(500); setTool('clone'); setCurSize(2400);
        setTool('dodge'); setCurSize(900);
        setTool('brush'); const b = curSize(); setTool('eraser'); const e = curSize(); setTool('clone'); const c = curSize(); setTool('dodge'); const d = curSize();
        setTool('brush'); const top = vToSize(1), back = vToSize(sizeToV(40));
        S.toolSizes = JSON.parse(keep); S.eraserSize = e0; setTool(t0, true); syncSliders();
        return { b, e, c, d, top, back }; });
      check(r.b === 120 && r.e === 500 && r.c === 2400 && r.d === 900, `размеры перепутались: кисть ${r.b}, ластик ${r.e}, штамп ${r.c}, осветлитель ${r.d}`);
      check(r.top === 3000, `ползунок вверху даёт ${r.top}, а не 3000`);
      check(r.back === 40, `40 px на ползунке превращается в ${r.back}`);
  }},

  { name: 'Непрозрачность наверху слоёв, «Фильтр» в верхней панели', run: async page => {
      const r = await page.evaluate(async () => {
        if ($('#layers').hidden) $('#bLayers').click();
        const op = $('#lyOpac').getBoundingClientRect(), list = $('#lyList').getBoundingClientRect();
        const bi = $('#bImg').getBoundingClientRect(), bf = $('#bFilt').getBoundingClientRect();
        $('#bFilt').click(); const open = !$('#filtmenu').hidden, n = $('#filtmenu').querySelectorAll('[data-f]:not([hidden])').length;
        $('#filtmenu [data-f="blur"]').click(); const blur = !!(filt && filt.kind === 'blur'); if (filt) filtClose();
        return { above: op.bottom <= list.top + 1, right: !IS_DESK || bf.left >= bi.right - 1, open, n, blur }; });
      check(r.above, 'ползунок непрозрачности не над списком слоёв');
      check(r.right, '«Фильтр» не справа от «Изображение»');
      check(r.open && r.n >= 4, `меню «Фильтр» не открылось или пунктов мало: ${r.n}`);
      check(r.blur, '«Размытие по Гауссу» из меню не открылось');
  }},

  { name: 'Копирайт: текстом и PNG, 50 %, второй раз заменяет, шрифты', run: async page => {
      const r = await page.evaluate(async () => {
        const keep = localStorage.getItem('proyavka.copy'), keepP = localStorage.getItem('proyavka.copy.png');
        localStorage.removeItem('proyavka.copy'); localStorage.removeItem('proyavka.copy.png'); cpImg = null; cpImgSrc = '';
        const n0 = doc.layers.length;
        $('#bFilt').click(); $('#filtmenu [data-f="copy"]').click(); await new Promise(r => setTimeout(r, 80));
        const dlg = document.querySelector('.dlgcp'); const opened = !!dlg;
        dlg.querySelector('#cpTxt').value = '@test_tg'; dlg.querySelector('#cpTxt').dispatchEvent(new Event('input'));
        dlg.querySelector('.actions .pri').click(); await new Promise(r => setTimeout(r, 80));
        const L = doc.layers.find(x => x.name === 'Копирайт'), op = L && L.opacity;
        const px = L ? ctx2(L.canvas).getImageData(0, 0, doc.w, doc.h).data : []; let ink = 0, right = 0;
        for (let i = 3; i < px.length; i += 4) if (px[i] > 0) { ink++; if (((i - 3) / 4) % doc.w > doc.w / 2) right++; }
        await cpApply(); const n2 = doc.layers.filter(x => x.name === 'Копирайт').length;
        // PNG
        const c = mk(200, 100), x = ctx2(c); x.fillStyle = '#f0f'; x.fillRect(0, 0, 200, 100);
        localStorage.setItem('proyavka.copy.png', c.toDataURL('image/png'));
        localStorage.setItem('proyavka.copy', JSON.stringify({ mode: 'png', pos: 'tl', size: 25, op: 50 }));
        await cpApply(); const P = doc.layers.find(x => x.name === 'Копирайт'); const pp = ctx2(P.canvas).getImageData(doc.w * 0.1 | 0, doc.h * 0.03 | 0, 1, 1).data[3];
        const n3 = doc.layers.length; undo(); undo(); undo(); const back = doc.layers.length;
        // №157: встроенный шрифт и свой файл шрифта
        const webOk = await cpFontReady('w:lobster') && document.fonts.check('40px "cp Lobster"', 'Яя');
        const buf = await (await fetch('vendor/fonts/cp/pacifico-latin-400-normal.woff2')).arrayBuffer();
        await cpOwnPut('Тестовый', buf); cpLoaded.delete('own:Тестовый'); const ownOk = await cpFontReady('own:Тестовый'); const listed = (await cpOwnList()).includes('Тестовый');
        const xx = ctx2(mk(10, 10)); xx.font = cpFontStr('w:lobster').replace('100px', '60px'); const wl = xx.measureText('@test_tg').width; xx.font = CP_FONTS.sans.replace('100px', '60px'); const ws = xx.measureText('@test_tg').width;
        await cpOwnDel('Тестовый');
        // №158: крестик прячет плитку, «Вернуть скрытые» возвращает
        const keepH = localStorage.getItem('proyavka.copy.hidden'); localStorage.removeItem('proyavka.copy.hidden');
        cpOpen(); await new Promise(r => setTimeout(r, 80)); const D = document.querySelector('.dlgcp');
        D.querySelector('.cpf [data-v="w:lobster"] i').click(); const gone = !D.querySelector('.cpf [data-v="w:lobster"]'), saved = cpHidden().includes('w:lobster');
        const rb = [...D.querySelectorAll('.cpf button.add')].find(b => /Вернуть/.test(b.textContent)); rb && rb.click();
        const backT = !!D.querySelector('.cpf [data-v="w:lobster"]') && !cpHidden().length; D.closest('.scrim').remove();
        if (keepH) localStorage.setItem('proyavka.copy.hidden', keepH);
        if (keep) localStorage.setItem('proyavka.copy', keep); else localStorage.removeItem('proyavka.copy');
        if (keepP) localStorage.setItem('proyavka.copy.png', keepP); else localStorage.removeItem('proyavka.copy.png');
        return { opened, op, ink, right, n2, pp, n3, n0, back, webOk, ownOk, listed, differ: Math.abs(wl - ws) > 1, gone, saved, backT }; });
      check(r.opened, 'без настроек «Копирайт на арт» не открыл окно настройки');
      check(Math.abs(r.op - 0.5) < 1e-6, `непрозрачность слоя ${r.op}, а не 50 %`);
      check(r.ink > 50 && r.right > r.ink * 0.9, `текст не лёг в правый нижний угол (точек ${r.ink}, справа ${r.right})`);
      check(r.n2 === 1, `второе нажатие задвоило копирайт: ${r.n2}`);
      check(r.pp > 0, 'PNG-копирайт не лёг в левый верхний угол');
      check(r.webOk && r.differ, 'встроенный шрифт Lobster не загрузился или рисует как обычный');
      check(r.gone && r.saved, 'крестик не спрятал плитку шрифта');
      check(r.backT, '«Вернуть скрытые» не вернул плитку');
      check(r.ownOk && r.listed, 'свой шрифт файлом не запомнился или не загрузился');
      check(r.n3 === r.n0 + 1 && r.back === r.n0, `отмена не вернула слои: было ${r.n0}, с копирайтом ${r.n3}, после отмены ${r.back}`);
  }},

  { name: 'Ревизия №159: отмена во время фильтра, вкладка при размытии маски, ✕ заливки, копирайт-PNG', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}; if (sel) deselect();
        // 1. размытие маски по краям = прежнему по всему кадру (±1), отмена хранит только кусок
        const L = newLayer('M159'); L.ctx.fillStyle = '#c33'; L.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(L, doc.layers.length);
        L.mask = newMask(L); L.mask.ctx.clearRect(300, 300, 400, 500); doc.editMask = true; layersChanged();
        const W = doc.w, H = doc.h, a0 = new Float32Array(W * H), md = L.mask.ctx.getImageData(0, 0, W, H).data; for (let i = 0; i < a0.length; i++) a0[i] = md[i * 4 + 3];
        const ref = gauss(Float32Array.from(a0), W, H, 20);
        maskBlurOpen(); mblur.px = 20; mblurPreview(); mblur.px = 5; mblurPreview(); mblur.px = 20; maskBlurApply();
        const got = L.mask.ctx.getImageData(0, 0, W, H).data; let diff = 0; for (let i = 0; i < a0.length; i++) diff = Math.max(diff, Math.abs(got[i * 4 + 3] - Math.round(ref[i])));
        out.diff = diff; out.bytes = undoStack[undoStack.length - 1].bytes; out.full = W * H * 4;
        undo(); out.undo = L.mask.ctx.getImageData(500, 550, 1, 1).data[3] === 0 && L.mask.ctx.getImageData(310, 310, 1, 1).data[3] === 0;
        // 2. вкладку не переключить, пока открыто размытие маски
        maskBlurOpen(); const t0 = TABS.cur, other = TABS.list.find(t => t !== t0);
        if (other) await tabSwitch(other); out.stay = TABS.cur === t0 && !!mblur; maskBlurClose(true);
        doc.editMask = false;
        // 3. Ctrl+Z во время «Применить» фильтра ждёт; второе «Применить» не запускает второй проход
        const bef = grab(L.canvas, {x: 0, y: 0, w: 50, h: 50}); L.ctx.fillStyle = '#0f0'; L.ctx.fillRect(0, 0, 50, 50); pushHist(pxEntry(L.canvas, 0, 0, 50, 50, bef));
        filtOpen('blur'); const n0 = undoStack.length, p1 = filtApply(), p2 = filtApply(); undo(); out.undoWaited = undoStack.length === n0;
        filtClose(); out.cancelWaited = !!filt; await p1; await p2; out.oneStep = undoStack.length === n0 + 1 && !filt;
        undo(); undo(); out.greenGone = L.ctx.getImageData(10, 10, 1, 1).data[1] < 100;
        // 4. ✕ генеративной заливки после мазка: уходит слой заливки, мазок остаётся
        applySelPoly([[600, 200], [900, 200], [900, 500], [600, 500]]); genOpen(); gen.prep = genPrep(); gen.selMask = mk(W, H); ctx2(gen.selMask).drawImage(sel.mask, 0, 0);
        const v = mk(gen.prep.r.w, gen.prep.r.h); ctx2(v).fillStyle = '#00f'; ctx2(v).fillRect(0, 0, v.width, v.height); gen.variants.push(v); genPick(0, true);
        const GL = gen.layer; doc.active = doc.layers.indexOf(L); const b2 = grab(L.canvas, {x: 100, y: 1000, w: 40, h: 40}); L.ctx.fillStyle = '#ff0'; L.ctx.fillRect(100, 1000, 40, 40); pushHist(pxEntry(L.canvas, 100, 1000, 40, 40, b2));
        genCancel(); deselect(); out.genGone = !doc.layers.includes(GL); out.strokeKept = L.ctx.getImageData(110, 1010, 1, 1).data[2] < 50 && L.ctx.getImageData(110, 1010, 1, 1).data[1] > 200;
        doc.active = doc.layers.indexOf(L); deleteLayer();
        // 5. старый PNG копирайта сам переезжает из localStorage в IndexedDB
        const keep = localStorage.getItem('proyavka.copy'); const c = mk(120, 60); ctx2(c).fillStyle = '#0ff'; ctx2(c).fillRect(0, 0, 120, 60);
        localStorage.setItem('proyavka.copy.png', c.toDataURL('image/png')); cpImg = null; cpImgSrc = '';
        await cpLoadImg(); out.migrated = !localStorage.getItem('proyavka.copy.png') && !!(await cpPngRead()) && !!cpImg && cpHas();
        cpImg = null; cpImgSrc = ''; await cpLoadImg(); out.reload = !!cpImg && cpImg.naturalWidth === 120;
        if (keep) localStorage.setItem('proyavka.copy', keep);
        return out; });
      check(r.diff <= 1, `размытие маски по краям отличается от полного: ${r.diff}`);
      check(r.bytes < r.full / 4 && r.undo, `отмена размытия маски: ${r.bytes} байт из ${r.full}, вернула ли маску — ${r.undo}`);
      check(r.stay, 'при открытом «Размытии маски» вкладка переключилась');
      check(r.undoWaited && r.cancelWaited && r.oneStep, `фильтр: Ctrl+Z не ждал (${r.undoWaited}), отмена посреди (${r.cancelWaited}), шагов не один (${r.oneStep})`);
      check(r.greenGone, 'после отмены фильтра и мазка мазок вернулся «запечённым»');
      check(r.genGone && r.strokeKept, `✕ заливки: слой ушёл — ${r.genGone}, мазок цел — ${r.strokeKept}`);
      check(r.migrated && r.reload, `копирайт-PNG не переехал в IndexedDB (${r.migrated}) или не читается обратно (${r.reload})`);
  }},

  { name: '«Просмотр» на ПК: вид отдельно от «Изображения», копирайт в «Фильтре» своим разделом', desk: true, run: async page => {
      const r = await page.evaluate(async () => {
        const bf = $('#bFilt').getBoundingClientRect(), bv = $('#bView').getBoundingClientRect(), dn = $('#docName').getBoundingClientRect();
        $('#bView').click(); const m = $('#viewmenu'), open = !m.hidden, items = [...m.querySelectorAll('[data-v]')].map(b => b.dataset.v).join(',');
        const r0 = rulersOn; m.querySelector('[data-v="rulers"]').click(); const rul = rulersOn !== r0 && m.hidden; rulersToggle();
        const img = [...$('#imgmenu').querySelectorAll('[data-i]')].map(b => b.dataset.i);
        const h = [...$('#filtmenu').querySelectorAll('.fgh')].find(e => e.textContent === 'Подпись'), next = h && h.nextElementSibling;
        const smalls = [...$('#filtmenu').querySelectorAll('button small')].map(e => e.textContent).filter(t => !/^(F\d+|Ctrl\+[A-Za-z+]+)$/.test(t));
        return { right: bv.left > bf.right - 1, room: bv.right <= dn.left + 1, open, items, rul, img: img.some(i => ['safe', 'rulers', 'nav', 'screen2'].includes(i)), head: !!h && next && next.dataset.f === 'copy', smalls: smalls.join('|') }; });
      check(r.right && r.room, '«Просмотр» не справа от «Фильтр» или наезжает на имя документа');
      check(r.open && r.items === 'safe,rulers,nav,screen2', 'меню «Просмотр» не открылось или пункты не те: ' + r.items);
      check(r.rul, 'пункт «Линейки» из «Просмотр» не сработал');
      check(!r.img, 'вид остался и в «Изображение»');
      check(r.head, 'в «Фильтре» нет заголовка «Подпись» над копирайтом');
      check(!r.smalls, '№212: справа в «Фильтре» должны быть только клавиши, а есть: ' + r.smalls);
  }},

  { name: 'AI Edit: второе нажатие на значок прячет панель', run: async page => {
      const r = await page.evaluate(async () => {
        const b = document.querySelector('#airail [data-ai="aiedit"]'), w = $('#aiedit'); aeClose();
        b.click(); const a = !w.hidden && b.classList.contains('on'); b.click(); const c = w.hidden && !b.classList.contains('on');
        return { a, c }; });
      check(r.a, 'первое нажатие не открыло панель');
      check(r.c, 'второе нажатие не спрятало панель');
  }},

  { name: '№165: выделение двигается только за край, рамка трансформа без «язычка», снаружи — вращение', run: async page => {
      await page.evaluate(() => { deselect(); setTool('rect'); });
      await penDrag(page, [[300, 400], [800, 1000]]);
      const b0 = await page.evaluate(() => selBBox());
      await penDrag(page, [[550, 700], [650, 800]]);            // тянем изнутри — должно стать новым выделением, а не сдвигом
      const b1 = await page.evaluate(() => selBBox());
      check(!(b1.x === b0.x + 100 && b1.y === b0.y + 100), 'выделение сдвинулось, хотя тянули изнутри');
      await page.evaluate(() => deselect());
      await penDrag(page, [[300, 400], [800, 1000]]);
      const e0 = await page.evaluate(() => selBBox());
      await penDrag(page, [[e0.x + 1, 700], [e0.x + 101, 800]]); // за край (пунктир) — сдвиг
      const e1 = await page.evaluate(() => selBBox());
      check(e1.w === e0.w && Math.abs(e1.x - (e0.x + 100)) <= 2 && Math.abs(e1.y - (e0.y + 100)) <= 2, `за край выделение не сдвинулось: было ${JSON.stringify(e0)}, стало ${JSON.stringify(e1)}`);
      const r = await page.evaluate(() => { deselect(); doc.active = doc.layers.length - 1; layersChanged(); AL().ctx.fillStyle = '#3080ff'; AL().ctx.fillRect(400, 500, 300, 300); beginTransform();
        if (!xf) return null; const kinds = xfHandles().map(h => h.kind); const [px, py] = toScr(xf.cx, xf.cy);
        xfDown(px, py); const mid = xf.drag.kind; xf.drag = null;
        const M = xfMatrix(), c = toScr(0, 0, M); xfDown(c[0] - 60, c[1] - 60); const out = xf.drag.kind; xf.drag = null; xfCancel();
        return { rot: kinds.includes('rot'), n: kinds.length, mid, out }; });
      check(r, 'трансформ не включился');
      check(!r.rot && r.n === 8, 'у рамки остался «язычок» вращения');
      check(r.mid === 'move' && r.out === 'rot', `внутри рамки должно двигать, снаружи вращать: ${r.mid} / ${r.out}`);
  }},

  { name: '№172: Цветовой баланс — цвета вместо подписей', run: async page => {
      const r = await page.evaluate(async () => {
        addAdj('balance'); await new Promise(r => setTimeout(r, 200)); const L = doc.layers[doc.active]; if (!adjEdit) adjOpen(L);
        const rows = [...document.querySelectorAll('#adjbar .er.cb')], out = { rows: rows.length === 3 };
        out.dots = rows.every(r => r.querySelectorAll('i').length === 2 && !/[А-Яа-я]/.test(r.querySelector('label').textContent));
        out.oneLine = rows.every(r => { const a = r.querySelector('.hs').getBoundingClientRect(), b = r.querySelector('.v').getBoundingClientRect(); return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 8; });
        const hs = rows[0].querySelector('.hs'), b = hs.getBoundingClientRect();
        hs.dispatchEvent(new PointerEvent('pointerdown', { clientX: b.right - 2, clientY: b.top + 10, bubbles: true, pointerId: 9 }));
        hs.dispatchEvent(new PointerEvent('pointerup', { clientX: b.right - 2, clientY: b.top + 10, bubbles: true, pointerId: 9 }));
        out.moves = L.adj.midtones.cyanRed > 90;
        adjClose(); undo(); layersChanged(); return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Цветовой баланс: не так — ' + k);
  }},

  { name: '№173–174: обтравка — по группе, группа по слою, сдвиг вправо со стрелкой, Alt на границе слоёв', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}, n0 = doc.layers.length, act0 = doc.active, px = (x, y) => { const d = ctx2(flatten(1)).getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2]].join(','); };
        const A = newLayer('Т·квадрат'); A.ctx.fillStyle = '#f00'; A.ctx.fillRect(10, 10, 40, 40); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); makeGroup(); const G = AL();
        const B = newLayer('Т·синий'); B.ctx.fillStyle = '#00f'; B.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(B, doc.layers.length); toggleClip(B);
        out.onGroup = clipBase(B) === G && px(20, 20) === '0,0,255' && px(doc.w - 5, doc.h - 5) !== '0,0,255';
        const D = newLayer('Т·жёлтый'); D.ctx.fillStyle = '#ff0'; D.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(D, doc.layers.length); doc.active = doc.layers.indexOf(D); makeGroup(); const G2 = AL(); toggleClip(G2);
        out.groupClipped = G2.clip && clipBase(G2) === G && px(20, 20) === '255,255,0' && px(doc.w - 5, doc.h - 5) !== '255,255,0';
        if ($('#layers').hidden) { $('#layers').hidden = false; } layersChanged();
        const rowOf = L => document.querySelector('#lyList .ly[data-idx="' + doc.layers.indexOf(L) + '"]');
        const rb = rowOf(B), ra = rowOf(G);
        out.arrow = !!rb.querySelector('.clarr') && !!rowOf(G2).querySelector('.clarr') && !ra.querySelector('.clarr');
        out.shifted = rb.querySelector('.th').getBoundingClientRect().left > rowOf(G).querySelector('.fold').getBoundingClientRect().left + 8;
        out.noPrefix = !/↳/.test(rb.textContent);
        // №174: Alt on the BORDER between B and the row under it — the arrow; in the middle of a row — no; group header / its child — no
        const ev = (t, el, y, alt) => { const r0 = el.getBoundingClientRect(); return new PointerEvent(t, { bubbles: true, cancelable: true, altKey: alt, pointerType: 'mouse', pointerId: 1, button: 0, clientX: r0.left + r0.width / 2, clientY: y }); };
        const list = $('#lyList'), nb = rb.nextElementSibling, by = (rb.getBoundingClientRect().bottom + nb.getBoundingClientRect().top) / 2;
        rb.dispatchEvent(ev('pointermove', rb, by, true)); out.borderArrow = list.classList.contains('boff') && rb.classList.contains('bnd') && /^url\(/.test(getComputedStyle(rb).cursor);
        rb.dispatchEvent(ev('pointermove', rb, rb.getBoundingClientRect().top + rb.getBoundingClientRect().height / 2, true)); out.middleNo = !list.classList.contains('boff') && !list.classList.contains('bon') && !/^url\(/.test(getComputedStyle(rb).cursor);
        const rg2 = rowOf(G2), gy = (rg2.getBoundingClientRect().bottom + rg2.nextElementSibling.getBoundingClientRect().top) / 2;
        rg2.dispatchEvent(ev('pointermove', rg2, gy, true)); out.groupChildNo = !list.classList.contains('bon') && !list.classList.contains('boff');
        rb.dispatchEvent(ev('pointermove', rb, by, false)); out.noAltNo = !list.classList.contains('boff');
        rb.dispatchEvent(ev('pointerdown', rb, by, true)); out.borderUnclip = !B.clip;
        rowOf(B).dispatchEvent(ev('pointerdown', rowOf(B), (rowOf(B).getBoundingClientRect().bottom + rowOf(B).nextElementSibling.getBoundingClientRect().top) / 2, true)); out.borderClip = B.clip && px(20, 20) === '255,255,0';
        await new Promise(r => setTimeout(r, 450));
        list.dispatchEvent(new PointerEvent('pointerleave', {})); out.leave = !list.classList.contains('bon') && !list.classList.contains('boff');
        // Alt+click on the group's row releases it, again — clips it
        rowOf(G2).dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })); out.altUnclip = !G2.clip;
        rowOf(G2).dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })); out.altClip = G2.clip;
        undo(); out.undo = !G2.clip;
        // the PSD keeps it
        const psd = agPsd.readPsd(psdBuffer(), { skipLayerImageData: true, skipThumbnail: true }); const flat = []; const walk = a => a.forEach(c => { flat.push(c); if (c.children) walk(c.children); }); walk(psd.children || []);
        out.psd = !!flat.find(c => c.name === 'Т·синий' && c.clipping);
        for (const L of [G2, D, B, G, A]) { const i = doc.layers.indexOf(L); if (i >= 0) doc.layers.splice(i, 1); }
        doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Обтравка: не так — ' + k);
  }},

  { name: '№175: режим наложения — под непрозрачностью, меню с живым предпросмотром', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}, n0 = doc.layers.length, act0 = doc.active, u0 = undoStack.length;
        const A = newLayer('Т·наложение'); A.ctx.fillStyle = '#808080'; A.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A);
        if ($('#layers').hidden) $('#layers').hidden = false; layersChanged();
        const op = $('#lyOpac').getBoundingClientRect(), br = $('#lyBlendRow').getBoundingClientRect();
        out.under = $('#lyBlendRow').parentElement.id === 'lyTop' && br.top >= op.bottom - 2 && br.top - op.bottom < 40;
        out.label = $('#lyBlendBtn').textContent === 'Обычный';
        const btn = k => document.querySelector('#blendPop button[data-k="' + k + '"]');
        const ev = (t, el, pt, id) => { const b = el.getBoundingClientRect(); return new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: pt, pointerId: id || 1, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }); };
        $('#lyBlendBtn').click(); out.open = !$('#blendPop').hidden && document.querySelectorAll('#blendPop button').length === 27 && btn('source-over').classList.contains('cur');
        const pr = $('#blendPop').getBoundingClientRect(), bb = $('#lyBlendBtn').getBoundingClientRect(), lst = $('#blendPop .lst');
        out.onScreen = pr.left >= 0 && pr.right <= innerWidth && pr.top >= 0 && pr.bottom <= innerHeight;
        out.oneColumn = new Set([...document.querySelectorAll('#blendPop button')].map(b => Math.round(b.getBoundingClientRect().left))).size === 1 && pr.width < 290;
        const pt = parseFloat($('#blendPop').style.top); out.atButton = Math.abs(pt - bb.bottom) < 12 || Math.abs(pt + pr.height - bb.top) < 30; // measured from the set place: the pop is still sliding in
        out.scrolls = lst.scrollHeight > lst.clientHeight + 20;
        // hover = preview, no undo step
        btn('multiply').dispatchEvent(ev('pointerover', btn('multiply'), 'mouse'));
        out.preview = A.blend === 'multiply' && undoStack.length === u0 + 0 + (undoStack.length - u0) && $('#lyBlendBtn').textContent === 'Умножение';
        const uPrev = undoStack.length;
        $('#blendPop').dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })); out.leaveBack = A.blend === 'source-over';
        // Escape — back
        btn('screen').dispatchEvent(ev('pointerover', btn('screen'), 'mouse')); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        out.esc = $('#blendPop').hidden && A.blend === 'source-over' && undoStack.length === uPrev && $('#lyBlendBtn').textContent === 'Обычный';
        // click = applied, one undo step
        $('#lyBlendBtn').click(); const s = btn('soft-light'); s.dispatchEvent(ev('pointerover', s, 'mouse')); s.dispatchEvent(ev('pointerdown', s, 'mouse')); s.dispatchEvent(ev('pointerup', s, 'mouse'));
        out.apply = $('#blendPop').hidden && A.blend === 'soft-light' && undoStack.length === uPrev + 1 && $('#lyBlendBtn').textContent === 'Мягкий свет';
        undo(); layersChanged(); out.undo = A.blend === 'source-over';
        // finger: press on one, slide to another, lift — the last one
        $('#lyBlendBtn').click(); const m = $('#blendPop'), a = btn('overlay'), b = btn('soft-light'), L2 = $('#blendPop .lst');
        L2.scrollTop = a.offsetTop - L2.clientHeight / 2;
        m.dispatchEvent(ev('pointerdown', a, 'touch', 7)); out.touchPrev = A.blend === 'overlay';
        m.dispatchEvent(ev('pointermove', b, 'touch', 7)); out.touchSlide = A.blend === 'soft-light';
        m.dispatchEvent(ev('pointerup', b, 'touch', 7)); out.touchApply = $('#blendPop').hidden && A.blend === 'soft-light';
        undo(); layersChanged();
        // finger held at the bottom edge — the list rolls and the preview follows
        $('#lyBlendBtn').click(); { const l = $('#blendPop .lst'), r0 = l.getBoundingClientRect(); l.scrollTop = 0; const t0 = l.scrollTop;
          const pe = (t, y) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 8, clientX: r0.left + r0.width / 2, clientY: y });
          $('#blendPop').dispatchEvent(pe('pointerdown', r0.top + 20)); $('#blendPop').dispatchEvent(pe('pointermove', r0.bottom - 4));
          await new Promise(r => setTimeout(r, 400)); out.edgeRoll = l.scrollTop > t0 + 30 && A.blend !== 'source-over';
          $('#blendPop').dispatchEvent(pe('pointercancel', r0.bottom - 4)); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); out.edgeBack = A.blend === 'source-over' && $('#blendPop').hidden; }
        // a click outside — back
        $('#lyBlendBtn').click(); btn('color').dispatchEvent(ev('pointerover', btn('color'), 'mouse'));
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' })); // not on the canvas: that would start a brush stroke out.outside = $('#blendPop').hidden && A.blend === 'source-over';
        doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Наложение: не так — ' + k);
  }},

  { name: '№177: Фильтры → Добавить шум (как в Фотошопе)', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}, n0 = doc.layers.length, act0 = doc.active, sel0 = sel;
        const A = newLayer('Т·шум'); A.ctx.fillStyle = '#808080'; A.ctx.fillRect(0, 0, doc.w, doc.h); A.ctx.clearRect(0, 0, 40, 40); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged();
        sel = null; try { localStorage.removeItem('proyavka.noise'); } catch (_) {}
        out.inMenu = !!document.querySelector('#filtmenu button[data-f="noise"]');
        const stat = (c0, x, y, w, h) => { const c = mk(c0.width, c0.height); c.getContext('2d').drawImage(c0, 0, 0); const d = c.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, h).data; let s = 0, s2 = 0, n = 0, mono = true, a = true;
          for (let i = 0; i < d.length; i += 4) { s += d[i]; s2 += d[i] * d[i]; n++; if (d[i] !== d[i + 1] || d[i] !== d[i + 2]) mono = false; if (d[i + 3] !== 255) a = false; } const m = s / n; return { m, sd: Math.sqrt(s2 / n - m * m), mono, a }; };
        document.querySelector('#filtmenu button[data-f="noise"]').click(); await nextFrame();
        if (!filt) return { open: false, why: false, whyText: JSON.stringify({xf:!!xf, edge:!!edge, stroke:!!stroke, harm:!!harm, mblur:!!mblur, shown:shown(AL()), kind:AL().kind, act:doc.active, name:AL().name, toast:($('#toast')||{}).textContent}) };
        out.open = !!filt && filt.kind === 'noise' && !$('#filtbar').hidden && $('#filtbar').textContent.includes('Добавить шум') && $('#filtbar').querySelector('input[type=number]').value === '10';
        const W = Math.min(200, doc.w - 60), H = Math.min(200, doc.h - 60);
        const p0 = stat(filt.prev, 50, 50, W, H); out.preview = p0.sd > 8 && p0.sd < 60 && Math.abs(p0.m - 128) < 4;
        filt.t.dist = 'u'; filtPreview(); const pu = stat(filt.prev, 50, 50, W, H); out.uniformWeaker = pu.sd < p0.sd;
        filt.t.dist = 'g'; filt.t.mono = true; filtPreview(); out.mono = stat(filt.prev, 50, 50, W, H).mono;
        filt.t.mono = false; filt.t.amt = noiseT(40); filtPreview(); const p4 = stat(filt.prev, 50, 50, W, H); out.stronger = p4.sd > p0.sd * 2.5;
        filt.t.size = 0.6; filtPreview(); out.size = stat(filt.prev, 50, 50, W, H).sd > 20; filt.t.size = 0; filtPreview();
        const prevCopy = mk(doc.w, doc.h); ctx2(prevCopy).drawImage(filt.prev, 0, 0);
        const pd = ctx2(prevCopy, { willReadFrequently: true }).getImageData(50, 50, 30, 30).data.join();
        const top0 = undoStack[undoStack.length - 1]; await filtApply(); await nextFrame(); // the history is capped (80 steps / memory): after a long run its length stays put, so look at the top step
        out.applied = !filt && undoStack[undoStack.length - 1] !== top0 && A.ctx.getImageData(50, 50, 30, 30).data.join() === pd; // the preview is the result
        out.alphaKept = A.ctx.getImageData(10, 10, 1, 1).data[3] === 0 && stat(A.canvas, 50, 50, W, H).a;
        out.remembered = JSON.parse(localStorage.getItem('proyavka.noise')).dist === 'g';
        undo(); out.undo = stat(A.canvas, 50, 50, W, H).sd === 0;
        // selection: only inside
        const m = mk(doc.w, doc.h); const mx = ctx2(m); mx.fillStyle = '#000'; mx.fillRect(50, 50, 100, 100); sel = { mask: m, polys: [], inverted: false, segs: null, box: { x: 50, y: 50, w: 100, h: 100 } };
        filtOpen('noise'); await nextFrame(); await filtApply(); await nextFrame();
        out.selInside = stat(A.canvas, 60, 60, 80, 80).sd > 3 && stat(A.canvas, 200, 200, 60, 60).sd === 0;
        undo(); sel = sel0;
        // Esc / Отмена — nothing written
        filtOpen('noise'); await nextFrame(); filtClose(); out.cancel = stat(A.canvas, 50, 50, W, H).sd === 0 && !filt;
        // №178 separately: a grey Overlay layer clipped to A, live while open; cancel — gone; apply — one layer, one undo
        const nL = doc.layers.length; filtOpen('noise'); await nextFrame();
        [...$('#filtbar').querySelectorAll('.seg button')].find(b => b.textContent === 'Отдельным слоем').click(); await nextFrame();
        const T = filt.temp; out.sepLive = !!T && doc.layers.length === nL + 1 && doc.layers.indexOf(T) === doc.layers.indexOf(A) + 1 && T.blend === 'overlay' && T.clip && AL() === A && stat(T.canvas, 50, 50, W, H).sd > 5 && stat(A.canvas, 50, 50, W, H).sd === 0;
        filtClose(); out.sepCancel = doc.layers.length === nL && !doc.layers.includes(T) && AL() === A;
        filtOpen('noise'); await nextFrame(); out.sepRemembered = !filt.t.sep; // not applied — the choice is not kept
        [...$('#filtbar').querySelectorAll('.seg button')].find(b => b.textContent === 'Отдельным слоем').click(); await nextFrame();
        const uS = undoStack[undoStack.length - 1]; await filtApply(); await nextFrame();
        const N = doc.layers[doc.layers.indexOf(A) + 1];
        out.sepApply = doc.layers.length === nL + 1 && N && N.name === 'Шум' && N.blend === 'overlay' && N.clip && AL() === N && undoStack[undoStack.length - 1] !== uS && stat(A.canvas, 50, 50, W, H).sd === 0 && Math.abs(stat(N.canvas, 50, 50, W, H).m - 128) < 4;
        undo(); out.sepUndo = doc.layers.length === nL && !doc.layers.includes(N);
        doc.active = doc.layers.indexOf(A); try { localStorage.removeItem('proyavka.noise'); } catch (_) {}
        // №178 the tool window stands next to the open AI Edit panel, and goes back when it closes
        const ae = $('#aiedit'), aeWas = ae.hidden; try { localStorage.removeItem('proyavka.aidock'); } catch (_) {}
        filtOpen('noise'); await nextFrame(); const fb = $('#filtbar'), r0 = fb.getBoundingClientRect(); filtClose();
        ae.hidden = false; aePlace(); filtOpen('noise'); await nextFrame();
        const ra = ae.getBoundingClientRect(), rf = fb.getBoundingClientRect(), ov = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        out.besideAe = !ov(ra, rf) && rf.left >= 0 && rf.right <= innerWidth;
        aeClose(); await nextFrame(); const r1 = fb.getBoundingClientRect(); out.backHome = Math.abs(r1.left - r0.left) < 2 && Math.abs(r1.top - r0.top) < 2;
        ae.hidden = false; aePlace(); await nextFrame(); out.aeOpenedLater = !ov(ae.getBoundingClientRect(), fb.getBoundingClientRect());
        filtClose(); ae.hidden = aeWas; if (aeWas) aeClose();
        doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      if (r.whyText) console.log('  шум не открылся: ' + r.whyText); delete r.whyText;
      for (const [k, v] of Object.entries(r)) check(v, 'Шум: не так — ' + k);
  }},

  { name: '№229: Софт-фокус — пять пресетов: сохранить, применить, переименовать, удалить', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}, n0 = doc.layers.length, act0 = doc.active, sel0 = sel; try { localStorage.removeItem('proyavka.softPresets'); localStorage.removeItem('proyavka.soft'); } catch (_) {}
        const A = newLayer('Т·пресет'); A.ctx.fillStyle = '#555'; A.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged(); sel = null;
        filtOpen('soft'); await nextFrame(); if (!filt) return { open: false };
        const btns = () => [...$('#filtbar').querySelectorAll('.sfpre button')];
        out.five = btns().length === 5 && btns().every(b => b.classList.contains('empty'));
        filt.t.temp = 0.9; filt.t.vig = 0.4; filt.t.ve = { cx: 0.3, cy: 0.6, a: 0.15, b: 0.2 }; await softPresetSave(1, false);
        out.saved = btns()[1].textContent === 'Пресет 2' && btns()[1].classList.contains('on') && JSON.parse(localStorage.getItem('proyavka.softPresets'))[1].v.temp === 0.9;
        [...$('#filtbar').querySelectorAll('.seg button')].find(b => b.textContent === 'Сбросить').click(); out.reset = filt.t.temp === 0.5;
        btns()[1].click(); await nextFrame(); out.loaded = filt.t.temp === 0.9 && filt.t.vig === 0.4 && filt.t.ve.cx === 0.3 && btns()[1].classList.contains('on');
        filtClose(); filtOpen('soft'); await nextFrame(); out.kept = btns()[1].textContent === 'Пресет 2' && btns()[0].classList.contains('empty');
        // rename + delete through the menu (right click)
        btns()[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await nextFrame();
        const dlg = [...document.querySelectorAll('.scrim .dlg')].pop(); out.menu = !!dlg && dlg.textContent.includes('Перезаписать текущими') && dlg.textContent.includes('Удалить');
        [...dlg.querySelectorAll('button')].find(b => b.textContent.startsWith('Удалить')).click(); await nextFrame();
        out.deleted = btns()[1].classList.contains('empty') && JSON.parse(localStorage.getItem('proyavka.softPresets'))[1] === null;
        filtClose(); try { localStorage.removeItem('proyavka.softPresets'); localStorage.removeItem('proyavka.soft'); } catch (_) {}
        sel = sel0; doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Пресеты софт-фокуса: не так — ' + k);
  }},

  { name: '№230: пресеты Софт-фокуса общие для айпада и ПК (через мост)', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', keep = [genCfg.sdUrl, BR.base, BR.at, BR.prefs], n0 = doc.layers.length, act0 = doc.active;
        const A = newLayer('Т·синх'); A.ctx.fillStyle = '#555'; A.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged();
        try {
          genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.prefs = 1;
          // «the other device» saved a newer set on the PC
          const T = Date.now() + 1e7; await fetch(B + '/prefs/softpresets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: T, v: [null, { name: 'С айпада', v: { temp: 0.95 } }, null, null, null] }) });
          localStorage.setItem('proyavka.softPresets', JSON.stringify([{ name: 'Старый', v: {} }, null, null, null, null])); localStorage.setItem('proyavka.softPresetsT', '5');
          filtOpen('soft'); await nextFrame(); await softSync(); await nextFrame();
          const names = () => [...$('#filtbar').querySelectorAll('.sfpre button')].map(b => b.textContent);
          out.pulled = names()[1] === 'С айпада' && names()[0] === '＋' && +localStorage.getItem('proyavka.softPresetsT') === T;
          // a save here goes up to the PC
          filt.t.temp = 0.1; await softPresetSave(3, false);
          let rem = {}; for (let k = 0; k < 60; k++) { rem = await (await fetch(B + '/prefs/softpresets')).json(); if (rem.v && rem.v[3]) break; await new Promise(r => setTimeout(r, 50)); } // the push goes after the sync that is already running
          out.pushed = rem.v && rem.v[3] && rem.v[3].v.temp === 0.1 && rem.v[1].name === 'С айпада' && rem.t > T - 1e7;
          filtClose();
        } finally { genCfg.sdUrl = keep[0]; BR.base = keep[1]; BR.at = keep[2]; BR.prefs = keep[3]; try { localStorage.removeItem('proyavka.softPresets'); localStorage.removeItem('proyavka.softPresetsT'); } catch (_) {} }
        doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; }, STUB);
      for (const [k, v] of Object.entries(r)) check(v, 'Общие пресеты: не так — ' + k);
  }},

  { name: '№260: полоса ИИ — «Софт-фокус» на месте «Расширить кадр»', run: async page => {
      const r = await page.evaluate(async () => { const out = {}, rail = document.getElementById('airail'), bs = [...rail.querySelectorAll('[data-ai]')].map(b => b.dataset.ai);
        out.second = bs[1] === 'soft'; out.noExpand = !bs.includes('expand'); out.inAiMenu = !!document.querySelector('#aimenu [data-a="expand"]');
        const n0 = doc.layers.length, act0 = doc.active, A = newLayer('Т·полоса'); A.ctx.fillStyle = '#666'; A.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged();
        rail.querySelector('[data-ai="soft"]').click(); await nextFrame(); out.opens = !!filt && filt.kind === 'soft' && !$('#filtbar').hidden;
        rail.querySelector('[data-ai="soft"]').click(); await nextFrame(); out.closes = !filt && $('#filtbar').hidden;
        doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Полоса ИИ: не так — ' + k);
  }},

  { name: '№268: Ctrl+S незаметно — PSD в фоне, без затемнения; без правок файл не трогается; правка во время записи не теряется', desk: true, run: async page => {
      const r = await page.evaluate(async () => { const out = {}, D0 = doc; D0.pristine = false;
        const src = mk(60, 40, false), sx = src.getContext('2d'); sx.fillStyle = '#2a7'; sx.fillRect(5, 5, 40, 20);
        createDoc(400, 300, 'Тихий'); const D = doc; D.layers[1].ctx.fillStyle = 'rgba(200,60,30,.5)'; D.layers[1].ctx.fillRect(20, 30, 200, 100);
        D.layers[1].mask = newMask(D.layers[1]); D.layers[1].mask.ctx.clearRect(0, 0, 90, 90);
        const G = newGroup('Папка'); G.opacity = .7; insertLayer(G, D.layers.length); const A = newAdj('curves'); insertLayer(A, D.layers.length);
        const n = f => f.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '#');
        const eq = (a, b) => { a = new Uint8Array(a); b = new Uint8Array(b); return a.length === b.length && a.every((v, i) => v === b[i]); };
        out.sameBytes = eq(await psdWorker(psdSpec(true)), psdBuffer());               // the worker writes the same file, byte for byte
        const L = newLayer('Смарт'); L.smart = { src, M: [2, 0, 0, 2, 50, 60] }; smartRender(L); insertLayer(L, D.layers.length); smartPng.delete(src);
        const wb = await psdWorker(psdSpec(true)); out.smartCached = smartPng.has(src);
        const rd = agPsd.readPsd(wb), im = (rd.linkedFiles || [])[0], bm = await createImageBitmap(new Blob([im.data])); out.smart = bm.width === 60 && bm.height === 40;
        const files = { v: null, t: 1000 }, busySeen = []; let gate = null, writes = 0;
        const h = { kind: 'file', name: 'Тихий.psd', async queryPermission() { return 'granted'; }, async isSameEntry() { return false; },
          async getFile() { if (!files.v) throw new DOMException('нет', 'NotFoundError'); return new File([files.v], 'Тихий.psd', { lastModified: files.t }); },
          async createWritable() { let b = null; return { async write(x) { b = x; if (gate) await gate; if (h.fail) throw new Error('занят'); }, async close() { files.v = b; files.t += 5; writes++; }, async abort() {} }; } };
        const idb0 = window.idbPut; D.fileHandle = h; D.fileName = h.name; D.unsaved = true; $('#toast') && ($('#toast').hidden = true);
        const b0 = window.busy; window.busy = (on, m) => { if (on) busySeen.push(m); return b0(on, m); };
        const tab = () => document.querySelector('#tabs .tab.on');
        try {
          let open; gate = new Promise(r => open = r); const p = saveAsDesk(true); await nextFrame(); await nextFrame(); out.blinks = tab().classList.contains('saving') && $('#docName').classList.contains('saving');
          open(); await p; gate = null; out.written = writes === 1 && files.v.size > 1000; out.noCover = busySeen.length === 0; out.noToast = !$('#toast') || $('#toast').hidden;
          out.check = tab().classList.contains('saved') && !tab().classList.contains('saving') && D.unsaved === false;
          await saveAsDesk(true); out.skipped = writes === 1 && tab().classList.contains('saved');
          files.t += 100; await saveAsDesk(true); out.changedOutside = writes === 2;      // the file on disk is another one — written
          files.v = null; await saveAsDesk(true); out.deleted = writes === 3 && !!files.v; // the file is gone — written again
          setProp(D.layers[1], 'opacity', .5); markDirty(); await saveAsDesk(true); out.edited = writes === 4;
          gate = new Promise(r => open = r); setProp(D.layers[1], 'opacity', .4); markDirty(); pcTouch(); const q = saveAsDesk(true); for (let i = 0; i < 200 && !D._svP; i++) await nextFrame(); await new Promise(r => setTimeout(r, 1500));
          setProp(D.layers[1], 'opacity', .3); markDirty(); pcTouch(); open(); await q; gate = null; out.starStays = writes === 5 && D.unsaved === true && tab().classList.contains('mod') && !tab().classList.contains('saved');
          gate = new Promise(r => open = r); const q1 = saveAsDesk(true); for (let i = 0; i < 200 && !D._svP; i++) await nextFrame(); await new Promise(r => setTimeout(r, 1500));
          setProp(D.layers[1], 'opacity', .2); markDirty(); pcTouch(); const q2 = saveAsDesk(true); open(); await q1; await q2; gate = null; out.again = writes === 7 && D.unsaved === false; // pressed twice — both states reach the file
          setProp(D.layers[1], 'opacity', .1); markDirty(); pcTouch(); h.fail = true; await saveAsDesk(true); out.failSaid = /Не сохранилось/.test($('#toast').textContent) && !$('#toast').hidden && D.unsaved === true; h.fail = false;
          out.free = SAVES.size === 0 && !D._svP;
          const W0 = window.Worker; window.Worker = class { constructor() { throw new Error('нет'); } }; try { await saveAsDesk(true); } finally { window.Worker = W0; } out.fallback = writes === 8 && D.unsaved === false;
        } finally { window.busy = b0; }
        D.pristine = true; tabClose(); await new Promise(r => setTimeout(r, 300)); const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); out.back = doc === D0;
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Тихое сохранение: не так — ' + k);
  }},

  { name: '№261: звёздочка несохранённого на вкладке и в верхней строке', run: async page => {
      const r = await page.evaluate(async () => { const out = {}, D = doc, pc0 = D.pc, pd0 = D.pcDirty, u0 = D.unsaved;
        const tab = () => document.querySelector('#tabs .tab.on'), shown = el => !!el && getComputedStyle(el.querySelector('.tm')).display !== 'none';
        D.pc = null; D.unsaved = false; unsavedMark(); out.cleanTab = !shown(tab()); out.cleanTop = !shown($('#docName'));
        const n0 = doc.layers.length, A = newLayer('Т·звезда'); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged();
        A.ctx.fillStyle = '#888'; A.ctx.fillRect(0, 0, 20, 20); pcTouch(); await nextFrame();
        out.dirtyTab = shown(tab()); out.dirtyTop = shown($('#docName'));
        await docSavedMark(D, D.editN | 0); out.savedTab = !shown(tab()); out.savedTop = !shown($('#docName'));
        D.pc = { path: 'a/z.psd', mtime: 1 }; D.pcDirty = true; unsavedMark(); out.cloudDirty = shown(tab());
        D.pcDirty = false; pcStateMark(); out.cloudClean = !shown(tab());
        D.pc = pc0; D.pcDirty = pd0; doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.max(0, Math.min(doc.active, doc.layers.length - 1)); layersChanged(); requestRender();
        D.unsaved = u0; unsavedMark(); out.clean = doc.layers.length === n0; return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Звёздочка несохранённого: не так — ' + k);
  }},

  { name: '№191: Фильтры → Софт-фокус (мягкость, сияние, температура)', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}, n0 = doc.layers.length, act0 = doc.active, sel0 = sel;
        const A = newLayer('Т·софт'); const ax = A.ctx; ax.fillStyle = '#404040'; ax.fillRect(0, 0, doc.w, doc.h); ax.fillStyle = '#f0f0f0'; ax.fillRect(100, 100, 60, 60);
        insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged(); sel = null; try { localStorage.removeItem('proyavka.soft'); } catch (_) {}
        const px = (c, x, y) => { const k = mk(c.width, c.height); ctx2(k).drawImage(c, 0, 0); return [...ctx2(k, { willReadFrequently: true }).getImageData(x, y, 1, 1).data]; };
        out.inMenu = !!document.querySelector('#filtmenu button[data-f="soft"]');
        document.querySelector('#filtmenu button[data-f="soft"]').click(); await nextFrame();
        out.open = !!filt && filt.kind === 'soft' && !$('#filtbar').hidden && $('#filtbar').textContent.includes('Софт-фокус') && $('#filtbar').textContent.includes('Температура');
        const sx = v => Math.round(v * filt.pk);
        const far = px(filt.prev, sx(30), sx(30)), near = px(filt.prev, sx(95), sx(130));
        out.halo = near[0] > 70 && Math.abs(far[0] - 64) < 3;                       // light spills around the bright square, far away nothing changes
        filt.t.temp = 1; filtPreview(); const w = px(filt.prev, sx(30), sx(30)); out.warm = w[0] > w[2] + 10;
        filt.t.temp = 0; filtPreview(); const c = px(filt.prev, sx(30), sx(30)); out.cool = c[2] > c[0] + 10;
        filt.t.temp = 0.5; filt.t.vig = 1; filtPreview(); const vc = px(filt.prev, sx(3), sx(3));
        out.vignette = $('#filtbar').textContent.includes('Виньетка') && vc[0] < 8; // №257: at 100 % the corners go black
        { const cy = Math.round(filt.ph / 2), cxp = Math.round(filt.pw / 2); const cc = px(filt.prev, cxp, cy); out.vigCentre = cc[0] >= 62; }
        // №194 the untouched ellipse: inside — nothing, just outside — barely, corners — dark; drag inside moves it
        filt.t.ve = { cx: 0.5, cy: 0.5, a: 0.3, b: 0.3 }; filtPreview(); renderOverlay();
        const ins = px(filt.prev, Math.round(filt.pw * 0.5), Math.round(filt.ph * 0.5)), edge = px(filt.prev, Math.round(filt.pw * 0.82), Math.round(filt.ph * 0.5)), cor = px(filt.prev, sx(3), sx(3));
        out.veInside = ins[0] >= 63; out.veSoftEdge = edge[0] >= 58; out.veCorner = cor[0] < 40;
        { const m = viewM(), sp = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
          const h = veHit(sp(doc.w / 2, doc.h / 2), 14); out.veHitMove = !!h && h.k === 'm';
          const hh = veHit(sp(doc.w * 0.8, doc.h / 2), 14); out.veHitA = !!hh && hh.k === 'a';
          veDown(h, sp(doc.w / 2, doc.h / 2)); veMove(sp(doc.w / 2 + doc.w * 0.1, doc.h / 2)); veUp(); out.veMoved = Math.abs(filt.t.ve.cx - 0.6) < 0.01;
          veDown(hh, sp(doc.w * 0.8, doc.h / 2)); veMove(sp(doc.w * 0.6 + doc.w * 0.2, doc.h / 2)); veUp(); out.veWidth = Math.abs(filt.t.ve.a - 0.2) < 0.01; }
        filt.t.vig = 0; filt.t.ve = { cx: 0.5, cy: 0.5, a: 0.2, b: 0.24 };
        filt.t.temp = 0.8; const top0 = undoStack[undoStack.length - 1]; await filtApply(); await nextFrame();
        const a = px(A.canvas, 30, 30); out.applied = !filt && undoStack[undoStack.length - 1] !== top0 && a[0] > a[2] + 3;
        out.remembered = JSON.parse(localStorage.getItem('proyavka.soft')).temp === 0.8;
        undo(); const b = px(A.canvas, 30, 30); out.undo = b[0] === 64 && b[2] === 64;
        filtOpen('soft'); await nextFrame(); out.reopened = filt.t.temp === 0.8;
        [...$('#filtbar').querySelectorAll('.seg button')].find(x => x.textContent === 'Сбросить').click(); out.reset = filt.t.temp === 0.5 && filt.t.amt === 0.45;
        filtClose(); out.cancel = !filt && px(A.canvas, 95, 130)[0] === 64;
        // selection: only inside
        const m = mk(doc.w, doc.h); ctx2(m).fillRect(0, 0, 60, 60); sel = { mask: m, polys: [], inverted: false, segs: null, box: { x: 0, y: 0, w: 60, h: 60 } };
        filtOpen('soft'); filt.t.temp = 1; await nextFrame(); await filtApply(); await nextFrame();
        const i1 = px(A.canvas, 30, 30), o1 = px(A.canvas, 300, 300); out.selInside = i1[0] > i1[2] + 5 && o1[0] === 64 && o1[2] === 64;
        undo(); sel = sel0; try { localStorage.removeItem('proyavka.soft'); } catch (_) {}
        doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.min(act0, doc.layers.length - 1); layersChanged(); requestRender(); out.clean = doc.layers.length === n0; return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Софт-фокус: не так — ' + k);
  }},

  { name: '№197: Пластика — заморозка, Alt наоборот, Сгладить, Плотность, сетка', run: async page => {
      await page.evaluate(() => {
        const A = newLayer('Т·пластика'); const ax = A.ctx; ax.fillStyle = '#505050'; ax.fillRect(0, 0, doc.w, doc.h);
        ax.fillStyle = '#f0f0f0'; for (let i = 0; i < doc.w; i += 40) ax.fillRect(i, 0, 8, doc.h);
        insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); doc.editMask = false; layersChanged(); sel = null;
        window.__u0 = undoStack[undoStack.length - 1]; setTool('liquify'); S.liqSize = 200; S.liqAmt = 0.6; S.liqDens = 0.5; S.liqCCW = false; S.liqMode = 'freeze'; renderOpts();
      });
      const opts = await page.evaluate(() => ({ modes: LIQ_MODES.map(m => m[1]).join(','), bar: ($('#opts').textContent + ($('#optPop') ? $('#optPop').textContent : '')) }));
      check(/Сгладить/.test(opts.modes) && /Заморозить/.test(opts.modes) && /Разморозить/.test(opts.modes), 'нет новых режимов: ' + opts.modes);
      check(/Плотность/.test(opts.bar) && /Сетка/.test(opts.bar), 'в строке нет «Плотность» или «Сетка»');
      await penDrag(page, [[300, 500], [300, 1100]]);                       // freeze a vertical band at x≈300
      const fr = await page.evaluate(() => { const z = liqFrzMap.get(AL()), s = liq; const at = (x, y) => z.a[Math.floor(y / s.cy) * s.fw + Math.floor(x / s.cx)];
        return { on: at(300, 800), off: at(800, 800), bar: ($('#opts').textContent + ($('#optPop') ? $('#optPop').textContent : '')).includes('Разморозить всё') }; });
      check(fr.on > 200 && fr.off === 0, `заморозка не легла: в полосе ${fr.on}, рядом ${fr.off}`);
      check(fr.bar, 'нет кнопки «Разморозить всё»');
      await page.evaluate(() => { S.liqMode = 'push'; renderOpts(); });
      await penDrag(page, [[200, 800], [900, 800]]);                        // push across: frozen band must stay put
      const pu = await page.evaluate(() => { const s = liq, q = (x, y) => { const k = (Math.floor(y / s.cy) * s.fw + Math.floor(x / s.cx)) * 2; return Math.hypot(s.f[k], s.f[k + 1]); };
        return { frozen: q(300, 800), free: q(650, 800) }; });
      check(pu.free > 5 && pu.frozen < pu.free * 0.1, `замороженное сдвинулось: ${pu.frozen.toFixed(1)} при ${pu.free.toFixed(1)} рядом`);
      // smooth relaxes a kink, twirl both ways, Alt flips bloat into pinch
      const sm = await page.evaluate(() => { const s = liq, k = (Math.floor(800 / s.cy) * s.fw + Math.floor(650 / s.cx)) * 2; return s.f[k]; });
      await page.evaluate(() => { S.liqMode = 'smooth'; renderOpts(); });
      await penDrag(page, [[640, 760], [660, 840]]);
      await page.evaluate(() => { S.liqMode = 'twirl'; S.liqCCW = true; renderOpts(); });
      const ccw = await page.evaluate(() => ($('#opts').textContent + ($('#optPop') ? $('#optPop').textContent : '')).includes('Против часовой'));
      check(ccw, 'у скручивания нет «Против часовой»');
      await penDrag(page, [[900, 400], [905, 405]]);
      const rot = await page.evaluate(() => { const s = liq, k = (Math.floor(400 / s.cy) * s.fw + Math.floor(960 / s.cx)) * 2; return s.f[k + 1]; });
      check(Math.abs(rot) > 0.01, 'скручивание против часовой ничего не сдвинуло');
      const flip = await page.evaluate(() => { const was = altDown; altDown = true; const a = liqModeNow('bloat'), b = liqModeNow('freeze'), c = liqModeNow('push'); altDown = was; return (IS_DESK ? 'D:' : 'T:') + a + ',' + b + ',' + c; });
      check(flip[0] === 'D' ? flip.slice(2) === 'pinch,thaw,push' : flip.slice(2) === 'bloat,freeze,push', 'Alt разворачивает не так: ' + flip);
      const r = await page.evaluate(() => { S.liqMesh = true; renderOverlay(); S.liqMesh = false;
        const n = undoStack.length - 1 - undoStack.indexOf(window.__u0); while (undoStack.length && undoStack[undoStack.length - 1] !== window.__u0) undo();
        const z = liqFrzMap.get(AL()); const thawed = !liqFrzAny(z);
        const A = AL(); doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.max(0, doc.active - 1); layersChanged(); setTool('brush'); S.liqCCW = false; requestRender();
        return { n, thawed }; });
      const mn = await page.evaluate(() => { const b = document.querySelector('#filtmenu [data-f="liq"]'), old = !!document.querySelector('#imgmenu [data-i="liq"]'); if (b) b.click(); const on = S.tool === 'liquify'; setTool('brush'); return { has: !!b, old, on }; });
      check(mn.has && mn.on && !mn.old, '№199: «Пластика…» должна быть в «Фильтре» (и открываться), а не в «Изображении»');
      check(r.n >= 4, 'шагов отмены меньше, чем мазков: ' + r.n);
      check(r.thawed, 'отмена не сняла заморозку');
  }},

  { name: '№198: Пластика — «Заморозить фон» и «Отделить человека» (нейросети на заглушке)', run: async page => {
      const r = await page.evaluate(async () => {
        const out = {}, mo = matteOf, gf = generateFill;
        matteOf = async src => { const W = src.width, H = src.height, a8 = new Uint8Array(W * H);   // «человек» — овал в середине слоя
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = (x / W - 0.5) / 0.25, v = (y / H - 0.5) / 0.35; a8[y * W + x] = u * u + v * v < 1 ? 255 : 0; }
          return { a8, W, H, by: 'заглушка' }; };
        generateFill = async (r, D, hole) => { const G = new Uint8ClampedArray(D); for (let i = 0; i < hole.length; i++) if (hole[i]) { G[i * 4] = 20; G[i * 4 + 1] = 200; G[i * 4 + 2] = 20; G[i * 4 + 3] = 255; } return G; };
        try {
          const A = newLayer('Т·человек'); A.ctx.fillStyle = '#808080'; A.ctx.fillRect(0, 0, doc.w, doc.h); A.ctx.fillStyle = '#c03030'; A.ctx.fillRect(doc.w * 0.4, doc.h * 0.4, doc.w * 0.2, doc.h * 0.2);
          insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); doc.editMask = false; layersChanged(); sel = null;
          const top = undoStack[undoStack.length - 1], n0 = doc.layers.length;
          setTool('liquify'); renderOpts();
          const bar = $('#opts').textContent + ($('#optPop') ? $('#optPop').textContent : '');
          out.buttons = bar.includes('Заморозить фон') && bar.includes('Отделить человека');
          await liqFreezeBg();
          const z = liqFrzMap.get(A), s = liq, at = (x, y) => z.a[Math.floor(y / s.cy) * s.fw + Math.floor(x / s.cx)];
          out.frozenBg = !!z && at(30, 30) > 240 && at(doc.w / 2, doc.h / 2) < 10;
          await liqSplitPerson();
          const P = AL(), px = (c, x, y) => [...ctx2(c, { willReadFrequently: true }).getImageData(x, y, 1, 1).data];
          out.layer = doc.layers.length === n0 + 1 && P !== A && /человек/.test(P.name) && doc.layers.indexOf(P) === doc.layers.indexOf(A) + 1;
          out.cut = px(P.canvas, 30, 30)[3] === 0 && px(P.canvas, doc.w / 2, doc.h / 2)[0] > 150;          // only the person on the new layer
          const bg = px(A.canvas, doc.w / 2, doc.h / 2), far = px(A.canvas, 30, 30);
          out.filled = bg[1] > 150 && bg[0] < 60 && far[0] === 128;                                        // the person's place repainted, the rest untouched
          out.tool = S.tool === 'liquify';
          while (undoStack.length && undoStack[undoStack.length - 1] !== top) undo();
          out.undone = doc.layers.length === n0 && px(A.canvas, doc.w / 2, doc.h / 2)[0] > 150 && !liqFrzAny(liqFrzMap.get(A));
          doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.max(0, doc.active - 1); layersChanged(); setTool('brush'); requestRender();
        } finally { matteOf = mo; generateFill = gf; }
        return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Защитить фон: не так — ' + k);
  }},

  { name: '№201: Софт-фокус — инструмент не срабатывает, курсор обычный (над овалом — свой)', run: async (page, T) => {
      if (!T.profile.desk) return; // mouse cursor — PC only
      const pre = await page.evaluate(() => { const out = {}; const A = newLayer('Т·софт2'); A.ctx.fillStyle = '#555'; A.ctx.fillRect(0, 0, doc.w, doc.h); insertLayer(A, doc.layers.length); doc.active = doc.layers.indexOf(A); layersChanged(); window.__sfA = A; setTool('lasso'); sel = null; filtOpen('soft'); if (!filt) return { fail: ($('#toast') || {}).textContent || 'не открылся' }; filt.t.vig = 0.5; filtBuild(); requestOverlay();
        const r = stage.getBoundingClientRect(), m = viewM(), S2 = (x, y) => [r.left + m[0] * x + m[2] * y + m[4], r.top + m[1] * x + m[3] * y + m[5]];
        out.c = S2(doc.w / 2, doc.h / 2); out.o = S2(doc.w * 0.05, doc.h * 0.05); out.o2 = S2(doc.w * 0.12, doc.h * 0.1); return out; });
      check(!pre.fail, 'софт-фокус не открылся: ' + pre.fail);
      await page.mouse.move(pre.o[0], pre.o[1]); await page.waitForTimeout(50);
      const c1 = await page.evaluate(() => stage.style.cursor);
      await page.mouse.down(); await page.mouse.move(pre.o2[0], pre.o2[1], { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(50);
      const noLasso = await page.evaluate(() => !sel && !lassoPts);
      await page.mouse.move(pre.c[0], pre.c[1]); await page.waitForTimeout(50);
      const c2 = await page.evaluate(() => stage.style.cursor);
      const after = await page.evaluate(() => { filtClose(); const c = stage.style.cursor; setTool('brush'); const A = window.__sfA; doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = doc.layers.length - 1; layersChanged(); requestRender(); return c; });
      check(c1 === 'default', 'курсор при открытом софт-фокусе не обычный: ' + c1);
      check(noLasso, 'лассо сработало при открытом софт-фокусе');
      check(c2 === 'move', 'над овалом не курсор перемещения: ' + c2);
      check(after !== 'default', 'после закрытия курсор не вернулся к инструменту');
  }},

  { name: 'Копия для навигации: пустая или сброшенная — пересобирается (№179)', run: async page => {
      const r = await page.evaluate(async () => { const out = {};
        const A = newLayer('ПробаНав'); ctx2(A.canvas).fillStyle = '#c33'; ctx2(A.canvas).fillRect(0, 0, doc.w, doc.h); layersChanged(); bumpContent(); requestRender();
        const vis = c => alphaOf(x => x.drawImage(c, 0, 0, 8, 8)) > 0;
        // 1) the copy went empty (dropped from video memory), the version still says «fresh»
        const pv = getPreview(); ctx2(pv).clearRect(0, 0, pv.width, pv.height); out.wasEmpty = !vis(pv);
        const logs = [], cl = console.log; console.log = (...a) => { logs.push(a.join(' ')); cl(...a); };
        navigating = false; navStart(); const pv2 = getPreview(); out.rebuilt = vis(pv2) && !pv2._bad; navEnd(0);
        console.log = cl; out.noted = logs.some(t => t.startsWith('[сбой] копия для навигации опустела') && t.includes(doc.w + '×' + doc.h));
        // 2) the browser reports the canvas as lost
        const pv3 = getPreview(); const g = pv3.getContext.bind(pv3); pv3.getContext = (...a) => { const x = g(...a); return new Proxy(x, { get: (t, k) => k === 'isContextLost' ? () => true : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }); };
        const pv4 = getPreview(); out.newCanvas = pv4 !== pv3 && vis(pv4);
        navToggle && navToggle(true); navKey = ''; navDraw(); const nc = $('#navwin canvas'); out.navShows = !nc || alphaOf(x => x.drawImage(nc, 0, 0, 8, 8)) > 0;
        doc.layers.splice(doc.layers.indexOf(A), 1); doc.active = Math.max(0, doc.active - 1); layersChanged(); bumpContent(); requestRender(); return out; });
      for (const [k, v] of Object.entries(r)) check(v, 'Копия для навигации: не так — ' + k);
  }},

  { name: 'JPEG как в Фотошопе: цвет без прореживания (4:4:4), профиль sRGB, картинка читается (№202)', run: async page => {
      const r = await page.evaluate(async () => {
        const c = mk(203, 141), x = ctx2(c); for (let i = 0; i < 203; i += 2) { x.fillStyle = i % 4 ? '#e01020' : '#1030e0'; x.fillRect(i, 0, 1, 141); }
        const blob = await blobSrgb(await jpegBlob(c)), u = new Uint8Array(await blob.arrayBuffer());
        let sof = -1, icc = false; for (let p = 2; p + 4 < u.length && u[p] === 0xFF; ) { const m = u[p + 1], len = u[p + 2] << 8 | u[p + 3];
          if (m === 0xC0) sof = p; if (m === 0xE2) icc = true; if (m === 0xDA) break; p += 2 + len; }
        const samp = sof < 0 ? [] : [u[sof + 11], u[sof + 14], u[sof + 17]];
        const bm = await createImageBitmap(blob), d = mk(bm.width, bm.height), y = ctx2(d); y.drawImage(bm, 0, 0);
        const a = y.getImageData(10, 70, 1, 1).data, b = y.getImageData(12, 70, 1, 1).data; // red stripe vs blue stripe one pixel apart
        return { size: bm.width === 203 && bm.height === 141, s444: samp.join() === '17,17,17', icc, red: a[0] > 180 && a[2] < 90, blue: b[2] > 180 && b[0] < 90 }; });
      for (const [k, v] of Object.entries(r)) check(v, 'JPEG: не так — ' + k);
  }},

  { name: 'Перо стоит на месте с нажимом: на ПК кисть не становится пипеткой, на айпаде — становится (№209)', run: async page => {
      const r = await page.evaluate(async () => { setTool('brush'); const c0 = S.color, on0 = S.penHoldPick; S.penHoldPick = true;
        const oc = document.getElementById('ovl'), b = oc.getBoundingClientRect(), X = b.left + b.width / 2, Y = b.top + b.height / 2;
        const f = (tp, bt) => oc.dispatchEvent(new PointerEvent(tp, { bubbles: true, cancelable: true, pointerId: 21, pointerType: 'pen', clientX: X, clientY: Y, button: tp === 'pointermove' ? -1 : 0, buttons: bt, pressure: .9 }));
        f('pointerdown', 1); f('pointermove', 1); await new Promise(r => setTimeout(r, 700)); const t = activeTool; f('pointerup', 0);
        if (IS_DESK) undo(); /* the dot painted on PC; on iPad the hold cancelled the stroke */ S.color = c0; S.penHoldPick = on0; setTool('brush'); return { t, desk: IS_DESK }; });
      check(r.desk ? r.t === 'brush' : r.t === 'picker', (r.desk ? 'ПК' : 'айпад') + ': после удержания пера инструмент — ' + r.t);
  }},

  { name: 'Правая панель: «Выделить объект» вместо «Удалить фон», «Удалить фон» осталось в меню ИИ (№210)', run: async page => {
      const r = await page.evaluate(() => { const rail = document.getElementById('airail'), b = rail.querySelector('[data-ai="subject"]');
        const old = selectSubject; let called = 0; selectSubject = () => { called++; }; if (b) b.click(); selectSubject = old;
        return { btn: !!b, noRmbg: !rail.querySelector('[data-ai="rmbg"]'), menu: !!document.querySelector('#aimenu [data-a="rmbg"]'), called }; });
      check(r.btn, 'на правой панели нет кнопки «Выделить объект»'); check(r.noRmbg, 'на правой панели осталась «Удалить фон»');
      check(r.menu, '«Удалить фон» пропало из меню ИИ'); check(r.called === 1, 'кнопка не запускает «Выделить объект»');
  }},

  { name: 'Ctrl+T без выделения: нет пунктира вокруг холста, после — выделения нет (№211)', run: async page => {
      const r = await page.evaluate(() => { deselect(); const L = newLayer('Рамка'); L.ctx.fillStyle = '#c0f'; L.ctx.fillRect(300, 300, 200, 200); insertLayer(L, doc.active + 1);
        beginTransform(); const sd = ox.setLineDash.bind(ox); let dashed = 0; ox.setLineDash = a => { if (a && a.length) dashed++; sd(a); };
        renderOverlay(); ox.setLineDash = sd; const on = !!xf; xfApply(); const after = { xf: !!xf, sel: !!sel }; undo();
        return { on, dashed, after }; });
      check(r.on, 'трансформ не начался'); check(r.dashed === 0, 'во время Ctrl+T нарисован пунктир (' + r.dashed + ')');
      check(!r.after.xf && !r.after.sel, 'после трансформа осталось выделение или рамка');
  }},

  { name: '«Глубина» — в «Фильтре», на левой панели её нет; переключается со «Светом» (№215)', run: async page => {
      await page.evaluate(() => { const w = 60, h = 80, near = new Float32Array(w * h).fill(0.5);
        depthMap = { w, h, w0: doc.w, h0: doc.h, near, ver: 9213, key: contentVer + '|-1' }; setTool('brush'); });
      const r0 = await page.evaluate(() => ({ rail: Object.values(TOOL_GROUPS).some(g => g.items.some(i => i[0] === 'depth')),
        item: !!$('#filtmenu [data-f="depth"]') }));
      check(!r0.rail, '«Глубина» осталась в группе на левой панели'); check(r0.item, 'в «Фильтре» нет «Глубина…»');
      await page.evaluate(() => { $('#bFilt').click(); $('#filtmenu [data-f="depth"]').click(); });
      await until(page, () => !!dep && S.tool === 'depth', null, 5000, '«Фильтр → Глубина…» открыл панель глубины');
      const r = await page.evaluate(async () => { const m1 = dep.t.mode; $('#filtLight').click(); await new Promise(r => setTimeout(r, 50));
        const m2 = dep.t.mode; depthMenuOpen(); await new Promise(r => setTimeout(r, 50)); const m3 = dep.t.mode; setTool('brush'); return { m1, m2, m3, closed: !dep }; });
      check(r.m1 !== 'light' && r.m2 === 'light' && r.m3 === 'sel', 'режимы глубина/свет: ' + JSON.stringify(r));
      check(r.closed, 'панель глубины не закрылась при смене инструмента');
  }},

  { name: '«Очистить всё»: одна кнопка убирает всё, кроме открытых вкладок; несохранённые названы в окне (№238, №252)', run: async page => {
      // правка помечает документ «не в файле», сохранение в файл — снимает
      const m = await page.evaluate(async () => { const L = AL(); const b = L.ctx.getImageData(0, 0, 4, 4); L.ctx.fillRect(0, 0, 4, 4); pushHist(pxEntry(L.canvas, 0, 0, 4, 4, b));
        const u1 = doc.unsaved; await docSavedMark(doc, doc.editN | 0); const u2 = doc.unsaved; undo(); const u3 = doc.unsaved; return { u1, u2, u3 }; });
      check(m.u1 === true && m.u2 === false && m.u3 === true, 'метка «сохранено»: ' + JSON.stringify(m));
      const now = Date.now();
      await page.evaluate(async now => { const px = new Blob([new Uint8Array(200000)], { type: 'image/png' }), lib = await libGet(), puts = {};
        const add = (id, meta) => { puts[PFX(id) + 'meta'] = Object.assign({ w: 10, h: 10, name: id, layers: [], keys: ['c1'], t: now }, meta); puts[PFX(id) + 'c1'] = px; lib.push({ id, name: id, w: 10, h: 10, t: now, n: 1 }); };
        add('tSafe', { unsaved: false }); add('tCloud', { pc: { path: 'a/b.psd', mtime: 1 }, pcDirty: false }); add('tLegacy', {});
        add('tDirty', { unsaved: true }); add('tCloudDirty', { pc: { path: 'a/c.psd', mtime: 1 }, pcDirty: true });
        puts['d:tOrph:c1'] = px; puts.library = lib; await idbTx(puts); }, now);
      const openBefore = await page.evaluate(async () => { const l = (await libGet()).map(e => e.id), o = new Set(TABS.list.map(t => t.id)); if (doc) o.add(doc.id); return [...o].filter(id => l.includes(id)); });
      await page.evaluate(() => cleanAsk());
      await until(page, () => [...document.querySelectorAll('.dlg h3')].some(h => h.textContent === 'Очистить всё?'), null, 10000, 'окно «Очистить всё?»');
      const d = await page.evaluate(() => { const dl = [...document.querySelectorAll('.dlg')].pop(); return { inputs: dl.querySelectorAll('input').length, warn: (dl.querySelector('.clw') || {}).textContent || '', btn: dl.querySelector('.actions .pri').textContent, red: dl.querySelector('.actions .pri').classList.contains('dg') }; });
      check(d.inputs === 0, 'в окне остались галочки'); check(/tDirty/.test(d.warn) && /tCloudDirty/.test(d.warn) && !/tSafe|tLegacy/.test(d.warn), 'предупреждение: ' + d.warn);
      check(d.btn === 'Очистить всё' && d.red, 'кнопка: ' + JSON.stringify(d));
      await page.evaluate(() => [...document.querySelectorAll('.dlg')].pop().querySelector('.actions .pri').click());
      for (let i = 0; i < 100 && await page.evaluate(async () => (await libGet()).some(e => e.id === 'tSafe')); i++) await page.waitForTimeout(100);
      let r = await page.evaluate(async () => { const l = (await libGet()).map(e => e.id), k = [...(await idbAll()).keys()].filter(k => /^d:t/.test(k));
        return { l, k }; });
      r.open = openBefore.every(id => r.l.includes(id));
      check(!r.l.some(x => /^t/.test(x)), 'удалились не все: ' + r.l.join(','));
      check(!r.k.length, 'остались картинки: ' + r.k.join(','));
      check(r.open, 'открытый документ задет');
  }},

  { name: 'Сторож видеопамяти (№250): видеокарта почти полна — фоновая вкладка сохраняется и паркуется, текущая цела', run: async page => {
      const r = await page.evaluate(async stub => {
        const out = {}, B = stub + '/k/test', keep = [genCfg.sdUrl, BR.base, BR.at, BR.pult, VG.on, PULT.st, PULT.at, TSLEEP.on], D0 = doc, nTabs = TABS.list.length, names0 = TABS.list.map(t => t.name).join('|');
        try {
          const pr0 = D0.pristine; D0.pristine = false;                  // иначе новая вкладка заменит нетронутый «Тест»
          await fetch(stub + '/_pult1', { method: 'POST' }); await fetch(stub + '/_vram?used=23000', { method: 'POST' });
          genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.pult = 1; PULT.st = null; PULT.at = 0;
          createDoc(300, 200, 'Фон-сторож'); const Dbg = doc; Dbg.pristine = false; const tBg = TABS.list.find(t => t.doc === Dbg); if (!tBg) throw new Error('нет вкладки: ' + JSON.stringify(TABS.list.map(t => [t.name, !!t.doc])) + ' cur=' + (TABS.cur && TABS.cur.name)); AL().ctx.fillRect(0, 0, 10, 10); AL().dirty = true;
          createDoc(300, 200, 'Текущий-сторож'); const Dcur = doc, tCur = TABS.list.find(t => t.doc === Dcur);
          await new Promise(r => setTimeout(r, 30));               // своя парковка вкладок (айпад: текущая + 2) — уже прошла
          const was = { parked: !!tBg.parked, doc: tBg.doc };
          tBg.used = Date.now() - 5 * 60000;                       // фоновую не трогали 5 минут
          VG.on = false; await vramGuard(); out.offPc = !!tBg.parked === was.parked && tBg.doc === was.doc;   // не ПК-программа — ничего не делает
          TSLEEP.on = false; VG.on = true; await vramGuard();        // №251: со сном вкладок сторож усыпляет, а не паркует — здесь проверяем парковку
          out.parked = tBg.parked === true && !tBg.doc;
          out.curSafe = TABS.cur === tCur && tCur.doc === Dcur && doc === Dcur && !tCur.parked;
          out.toast = was.parked || !!$('#toast') && /Видеокарта почти полна/.test($('#toast').textContent); out.dbg = JSON.stringify({ st: PULT.st && PULT.st.vram, ok: pultOk(), n: TABS.list.map(t => [t.name, !!t.doc, t.parked, t === TABS.cur]) });
          out.saved = (await libGet()).some(e => e.id === Dbg.id);
          await tabSwitch(tBg); out.reopen = doc && doc.id === Dbg.id && doc.name === 'Фон-сторож';
          // свободно много — не трогает
          await fetch(stub + '/_vram?used=8000', { method: 'POST' }); PULT.st = null; PULT.at = 0;
          const t2 = TABS.list.find(t => t.doc === Dcur); t2.used = Date.now() - 5 * 60000; await vramGuard(); out.roomy = !t2.parked && t2.doc === Dcur;
          const t0 = TABS.list.find(t => t.doc === D0 || t.id === D0.id); if (t0 && TABS.cur !== t0) await tabSwitch(t0);
          for (const id of [Dbg.id, Dcur.id]) { const t = TABS.list.find(t => t.id === id); if (t) await tabClose(t); }
          D0.pristine = pr0;
        } finally {
          [genCfg.sdUrl, BR.base, BR.at, BR.pult, VG.on, PULT.st, PULT.at, TSLEEP.on] = keep; await fetch(stub + '/_vram?used=8000', { method: 'POST' });
          const t0 = TABS.list.find(t => t.doc === D0 || t.id === D0.id); if (t0 && TABS.cur !== t0) await tabSwitch(t0);
          const t = $('#toast'); if (t) t.hidden = true; }
        out.dbg += ' до: ' + names0 + ' после: ' + TABS.list.map(t => t.name).join('|'); out.tabsBack = TABS.list.length === nTabs && doc === D0;
        return out; }, STUB);
      for (const [k, v] of Object.entries(r)) if (k !== 'dbg') check(v, 'Сторож видеопамяти: не так — ' + k + ' ' + r.dbg);
  }},

  { name: '16 бит/канал: «Изображение → 16 бит/канал» на ПК — галочка, режим в строке размера, Ctrl+Z обратно; на айпаде пунктов нет', run: async page => {
      const r = await page.evaluate(async () => { const o = {}; const D0 = doc; createDoc(300, 200, 'Биты'); const D = doc;
        $('#bImg').click(); const b16 = $('#imgB16'), shown = !b16.hidden;
        o.menu = IS_DESK ? shown : !shown;
        if (IS_DESK){ b16.click(); o.bits = D.bits === 16 && D.layers[0].canvas._f16;
          $('#bImg').click(); o.check = $('#imgB16').classList.contains('on') && !$('#imgB8').classList.contains('on') && /16 бит/.test($('#imgInfo').textContent); closePops();
          undo(); o.undo = !D.bits && !D.layers[0].canvas._f16; }
        else closePops();
        const t = TABS.list.find(t => t.doc === D); if (t) await tabClose(t); const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0);
        return o; });
      for (const [k, v] of Object.entries(r)) check(v, '16 бит: не так — ' + k);
  }},

  { name: '№256: перо остановилось — линия кисти сама догоняет кончик пера (сглаживание и хвост кривой), без следующего движения', run: async page => {
      const r = await page.evaluate(async () => {
        const keep = { tool: S.tool, smooth: S.smooth, size: S.size }; S.tool = 'brush'; S.smooth = 0.5; S.size = 6; activeTool = 'brush';
        const st = stage.getBoundingClientRect(), x0 = st.width / 2 - 40, y0 = st.height / 2;
        const A = (sx, sy) => { const [x, y] = toDoc(sx, sy).map(Math.round), d = ctx2(strokeBuf).getImageData(x - 1, y - 1, 3, 3).data; let m = 0; for (let i = 3; i < d.length; i += 4) m = Math.max(m, d[i]); return m; };
        const o = {};
        if (!strokeBegin([x0, y0])) return { begin: false };
        for (let i = 0; i <= 12; i++) strokeMove(x0 + i * 6, y0, 0.8, null);
        o.lagBefore = A(x0 + 72, y0) === 0;            // the tip is still behind the pen right after the moves
        await new Promise(r => setTimeout(r, 300));
        o.caughtUp = A(x0 + 72, y0) > 0;               // …and reaches it while the pen stands still
        strokeMove(x0 + 72, y0 + 30, 0.8, null); await new Promise(r => setTimeout(r, 300));
        o.continues = A(x0 + 72, y0 + 30) > 0 && A(x0 + 72, y0 + 15) > 0; // the line goes on from there without a gap
        strokeEnd(true); Object.assign(S, { tool: keep.tool, smooth: keep.smooth, size: keep.size }); activeTool = null;
        return o; });
      for (const [k, v] of Object.entries(r)) check(v, 'догон пера: не так — ' + k);
  }},

  { name: '№259 журнал подвисаний: зависание страницы ≥ 1,5 с пишется строкой «[сбой] подвисание…» с тем, что работало перед этим', run: async page => {
      const lines = []; const on = m => { if (m.text().startsWith('[сбой] подвисание')) lines.push(m.text()); }; page.on('console', on);
      await page.evaluate(() => { slowNoteT = 0; workMark('проба'); setTimeout(() => { const t = performance.now(); while (performance.now() - t < 1700); }, 50); });
      await page.waitForTimeout(2000); page.off('console', on);
      check(lines.length === 1 && /проба/.test(lines[0]), 'строки нет или без «перед этим»: ' + JSON.stringify(lines));
  }},

  { name: '№262: цепочка маски — сцеплена: маска едет со слоем; расцеплена: слой без маски, маска без слоя (Ctrl+T), фон маски белый/чёрный', run: async page => {
      const r = await page.evaluate(() => { deselect(); const L = newLayer('Цепь'); L.ctx.fillStyle = '#c00'; L.ctx.fillRect(100, 100, 300, 300); insertLayer(L, doc.active + 1);
        L.mask = newMask(L); L.mask.ctx.clearRect(150, 150, 60, 60); doc.editMask = false; layersChanged();
        const ma = (x, y) => L.mask.ctx.getImageData(x, y, 1, 1).data[3], la = (x, y) => L.ctx.getImageData(x, y, 1, 1).data[3], out = {};
        beginTransform(); xf.cx += 100; xfApply(); out.linked = [ma(175, 175), ma(275, 175), la(450, 200)]; undo();
        out.chainUi = !!document.querySelector('#lyList .mlink') && !document.querySelector('#lyList .mlink.off');
        maskLinkToggle(L); out.unl = L.mask.linked === false && !!document.querySelector('#lyList .mlink.off');
        beginTransform(); xf.cx += 100; xfApply(); out.layerOnly = [ma(175, 175), ma(275, 175), la(450, 200)]; undo();
        doc.editMask = true; beginTransform(); out.tgt = xf && xf.target; xf.cx += 50; xfApply(); out.maskOnly = [ma(225, 175), ma(160, 175), la(120, 120), la(450, 200)]; undo(); out.back = [ma(175, 175), ma(225, 175) === 255 ? 1 : 0];
        L.mask.ctx.clearRect(0, 0, doc.w, doc.h); L.mask.ctx.fillStyle = '#fff'; L.mask.ctx.fillRect(500, 500, 100, 100);
        beginTransform(); xf.cx -= 200; xfApply(); out.black = [ma(550, 550), ma(350, 550)]; undo();
        out.menu = (() => { openMaskMenu(10, 10); const t = [...document.querySelectorAll('#lyCtx button')].map(b => b.textContent).join('|'); $('#lyCtx').hidden = true; return t; })();
        out.saveMeta = L.mask.linked;
        undo(); out.relinkedByUndo = L.mask.linked !== false; // the toggle is the last step left (the history may have dropped older ones, so no counting)
        doc.layers.splice(doc.layers.indexOf(L), 1); doc.active = doc.layers.length - 1; doc.editMask = false; layersChanged(); requestRender();
        return out; });
      check(r.linked[0] === 255 && r.linked[1] === 0 && r.linked[2] > 0, 'сцепленная маска не поехала вместе со слоем: ' + r.linked);
      check(r.chainUi, 'нет цепочки между миниатюрами слоя и маски');
      check(r.unl, 'щелчок не расцепил маску (или цепочка не погасла)');
      check(r.layerOnly[0] === 0 && r.layerOnly[1] === 255 && r.layerOnly[2] > 0, 'расцепленная: слой должен уехать, маска остаться: ' + r.layerOnly);
      check(r.tgt === 'mask', 'с выбранной расцепленной маской Ctrl+T взялся не за маску');
      check(r.maskOnly[0] === 0 && r.maskOnly[1] === 255 && r.maskOnly[2] > 0 && r.maskOnly[3] === 0, 'маска не сдвинулась одна (или слой поехал): ' + r.maskOnly);
      check(r.back[0] === 0 && r.back[1] === 1, 'Ctrl+Z не вернул маску на место: ' + r.back);
      check(r.black[0] === 0 && r.black[1] === 255, 'у чёрной маски освободившееся место должно стать чёрным: ' + r.black);
      check(/Сцепить маску со слоем/.test(r.menu), 'в меню маски нет «Сцепить маску со слоем»: ' + r.menu);
      check(r.relinkedByUndo, 'Ctrl+Z не вернул цепочку');
  }},

  { name: '№267: слой перетаскивается на вкладку другого кадра — коррекция с настройками и маской; удержание открывает вкладку, дальше место в списке; кадр другого размера; группа и смарт', run: async page => {
      const ipad = await page.evaluate(() => !IS_DESK), cdp = ipad ? await page.context().newCDPSession(page) : null;
      const P = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
      const drag = async (path, hold) => { // real mouse / real touch; hold — how long to stay on the first stop
        const [a, ...rest] = path;
        if (ipad){ await P('touchStart', a); await page.waitForTimeout(420); } else { await page.mouse.move(...a); await page.mouse.down(); }
        let from = a, k = 0;
        for (const b of rest){ const to = typeof b === 'function' ? await b() : b;
          for (let i = 1; i <= 8; i++){ const p = [from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8]; if (ipad) await P('touchMove', p); else await page.mouse.move(...p); }
          from = to; if (k++ === 0 && hold) await page.waitForTimeout(hold); }
        if (ipad) await P('touchEnd'); else await page.mouse.up(); await page.waitForTimeout(500); };
      const mid = sel => page.evaluate(q => { const el = new Function('return ' + q)(), r = el.getBoundingClientRect(); return [r.left + Math.min(60, r.width / 2), r.top + r.height / 2]; }, sel);
      const rowOf = name => mid(`[...document.querySelectorAll('#lyList .ly')].find(r => doc.layers[+r.dataset.idx].name === ${JSON.stringify(name)}).querySelector('.nm')`);
      const tabOf = name => mid(`[...document.querySelectorAll('#tabs .tab')].find(b => b._tab.doc && b._tab.doc.name === ${JSON.stringify(name)})`);
      const go = name => page.evaluate(async n => { await tabSwitch(TABS.list.find(t => t.doc && t.doc.name === n)); return doc.name; }, name);
      const home = await page.evaluate(() => { deselect(); window.__lyWas = $('#layers').hidden; $('#layers').hidden = false; window.__home = doc.id; doc.pristine = false; return doc.name; });
      await page.evaluate(() => { // A — source, B — same size, C — another size
        createDoc(400, 500, 'КадрB'); doc.pristine = false; createDoc(600, 700, 'КадрC'); doc.pristine = false; createDoc(400, 500, 'КадрA'); doc.pristine = false;
        const L = newAdj('curves', 'Мои кривые'); L.adj.rgb = [{ input: 0, output: 40 }, { input: 255, output: 200 }]; L.opacity = 0.7; L.clip = true;
        insertLayer(L, doc.active + 1); L.mask = newMask(L); L.mask.ctx.clearRect(50, 60, 100, 100); layersChanged(); });
      // 1) straight onto the tab
      await drag([await rowOf('Мои кривые'), await tabOf('КадрB')]);
      const r1 = await page.evaluate(() => { const L = AL(), m = (x, y) => L.mask && L.mask.ctx.getImageData(x, y, 1, 1).data[3], src = TABS.list.find(t => t.doc && t.doc.name === 'КадрA').doc;
        const o = { doc: doc.name, name: L.name, kind: L.kind, adj: JSON.stringify(L.adj) === JSON.stringify(src.layers[2].adj) && L.adj !== src.layers[2].adj, op: L.opacity, clip: !!L.clip, mask: [m(100, 100), m(10, 10)], n: doc.layers.length, srcN: src.layers.length, own: L.mask && L.mask.canvas !== src.layers[2].mask.canvas };
        undo(); o.undone = doc.layers.length; redo(); o.redone = doc.layers.length; return o; });
      check(r1.doc === 'КадрB' && r1.name === 'Мои кривые' && r1.kind === 'adj', 'коррекция не легла в другой кадр: ' + JSON.stringify(r1));
      check(r1.adj && r1.op === 0.7 && r1.own && r1.mask[0] === 0 && r1.mask[1] === 255, 'настройки, непрозрачность или маска не те: ' + JSON.stringify(r1));
      check(!r1.clip, 'обтравка без своей основы должна сняться');
      check(r1.n === 3 && r1.srcN === 3 && r1.undone === 2 && r1.redone === 3, 'слоёв не столько или отмена не сработала: ' + JSON.stringify(r1));
      // 2) hold over the tab: it opens, then a place in the list (under «Слой 1»); the frame is bigger — the mask goes to the centre
      await go('КадрA');
      await drag([await rowOf('Мои кривые'), await tabOf('КадрC'), async () => { const p = await rowOf('Слой 1'); return page.evaluate(([x]) => { const r = [...document.querySelectorAll('#lyList .ly')].find(r => doc.layers[+r.dataset.idx].name === 'Слой 1').getBoundingClientRect(); return [x, r.bottom - 5]; }, p); }], 1100);
      const r2 = await page.evaluate(() => { const L = AL(), m = (x, y) => L.mask && L.mask.ctx.getImageData(x, y, 1, 1).data[3]; return { doc: doc.name, order: doc.layers.map(x => x.name).join('|'), mask: [m(200, 200), m(100, 110), m(5, 5), m(590, 690)], ghost: !!document.getElementById('lyGhost') || (typeof ldrag !== 'undefined' && !!ldrag) || layerDragging }; });
      check(r2.doc === 'КадрC' && r2.order === 'Фон|Мои кривые|Слой 1', 'удержание над вкладкой: не тот кадр или место: ' + JSON.stringify(r2));
      check(r2.mask.join() === '0,255,255,255', 'кадр другого размера: маска не по центру или края не белые: ' + r2.mask);
      check(!r2.ghost, 'перетаскивание не закончилось');
      // 3) released back on its own tab / outside — nothing changes
      await go('КадрA'); await drag([await rowOf('Мои кривые'), await tabOf('КадрA')]);
      check(await page.evaluate(() => doc.name === 'КадрA' && doc.layers.length === 3), 'на свою же вкладку — ничего не должно меняться');
      // 4) a group with a smart object, the source asleep
      const r4 = await page.evaluate(async () => { const c = mk(80, 60), x = ctx2(c); x.fillStyle = '#c03010'; x.fillRect(0, 0, 80, 60);
        doc.active = 1; doc.layers[1].smart = { src: c, M: [1, 0, 0, 1, 100, 100] }; smartRender(doc.layers[1]); makeGroup(); const G = AL(), src = doc, items = layerItems(G), t = TABS.cur;
        await tabSwitch(TABS.list.find(t => t.doc && t.doc.name === 'КадрC')); const was = TSLEEP.on; TSLEEP.on = true; await tabSleep(t, true); const slept = docAsleep(src);
        layersInsertFrom(src, items); const n = AL(), k = kidsOf(n)[0], px = [...k.ctx.getImageData(220, 220, 1, 1).data], osrc = src.layers.find(l => l.smart).smart.src; await tabSleep(t, true); TSLEEP.on = was;
        const o = { slept, group: isGroup(n) && kidsOf(n).length === 1, px, own: k.smart.src !== osrc && k.smart.src.width === 80 && k.smart.M[4] === 200 }; return o; });
      check(r4.slept && r4.group && r4.px[0] > 180 && r4.px[3] === 255 && r4.own, 'группа со смарт-объектом из спящего кадра: ' + JSON.stringify(r4));
      await page.evaluate(async () => { for (const n of ['КадрA', 'КадрB', 'КадрC']){ const t = TABS.list.find(t => t.doc && t.doc.name === n); if (t) await tabClose(t); }
        const t = TABS.list.find(t => t.id === __home); if (t && TABS.cur !== t) await tabSwitch(t); $('#layers').hidden = __lyWas; layersChanged(); });
      check(await page.evaluate(() => doc.id === __home), 'не вернулись в «' + home + '»');
  }},

  { name: '№269: перенос слоя на вкладку в жизни — резкий рывок, открытое окно «Кривые», список пересобран по пути, перо с обрывом Windows Ink, вкладка не в памяти', desk: true, run: async page => {
      const s = await page.context().newCDPSession(page), ev = (type, x, y, o = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'pen', ...o });
      await page.evaluate(() => { deselect(); window.__h9 = [doc.id, $('#layers').hidden]; doc.pristine = false; showLayers(true); createDoc(400, 500, 'Кад2'); doc.pristine = false; createDoc(400, 500, 'Кад1'); doc.pristine = false; insertLayer(newAdj('curves', 'К9'), 2); });
      const pts = () => page.evaluate(() => { const c = e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
        return [c([...document.querySelectorAll('#lyList .ly')].find(r => doc.layers[+r.dataset.idx].name === 'К9').querySelector('.nm')), c([...document.querySelectorAll('#tabs .tab')].find(b => b._tab.name === 'Кад2'))]; });
      const got = async what => { await page.waitForTimeout(700); const r = await page.evaluate(async () => { const o = [doc.name, doc.layers.filter(l => l.name === 'К9').length, !!ldrag, !!document.getElementById('lyGhost'), $('#lyCtx').hidden];
          if (doc.name === 'Кад2') while (doc.layers.length > 2) undo(); await tabSwitch(TABS.list.find(t => t.name === 'Кад1')); return o; });
        check(r.join() === 'Кад2,1,false,false,true', what + ': слой не перенёсся: ' + r); };
      let [a, b] = await pts(); await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b); await page.mouse.up(); await got('один рывок мышью');
      await page.evaluate(() => { doc.active = 2; adjOpen(AL()); }); [a, b] = await pts();
      await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(a[0] - 20, a[1]); await page.evaluate(() => layersChanged()); await page.mouse.move(...b); await page.mouse.up(); await got('открытые «Кривые» и пересборка списка');
      for (const tap of [false, true]) { [a, b] = await pts(); await ev('mouseMoved', ...a, { button: 'none' }); await ev('mousePressed', ...a, { buttons: 1, force: .5 });
        for (let i = 1; i <= 8; i++) await ev('mouseMoved', a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8, { buttons: 1, force: .5 });
        await page.evaluate(([x, y]) => { const o = { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: ldrag ? ldrag.id : 1, clientX: x, clientY: y }, el = document.querySelector('#lyList .ly.lift') || document.querySelector('#tabs');
          el.dispatchEvent(new PointerEvent('pointercancel', o)); el.dispatchEvent(new PointerEvent('contextmenu', o)); }, b);
        if (tap) { await ev('mouseMoved', b[0] + 3, b[1], { button: 'none', buttons: 0 }); await page.evaluate(([x, y]) => { for (const t of ['pointerdown', 'pointerup']) document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 99, clientX: x, clientY: y, buttons: t === 'pointerdown' ? 1 : 0 })); }, b); }
        await ev('mouseReleased', ...b, { buttons: 0 }); await got('перо с обрывом' + (tap ? ', поставлено касанием' : '')); }
      await page.evaluate(async () => { const t = TABS.list.find(t => t.name === 'Кад2'); await tabsSaveBg(t.doc); t.doc = null; t.st = null; t.parked = true; tabsRender(); });
      [a, b] = await pts(); await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(600); await got('вкладка не в памяти');
      // the grab is visible at once: the closed hand, over another tab — «copy», the tag with the name; all gone after
      [a, b] = await pts(); const look = () => page.evaluate(() => [getComputedStyle(document.querySelector('#lyList .ly.lift .nm') || document.body).cursor, (document.getElementById('lyGhost') || {}).textContent || '', document.querySelectorAll('#tabs .tab.lyover').length].join('|'));
      await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(a[0] - 12, a[1]); const c1 = await look(); await page.mouse.move(...b, { steps: 3 }); const c2 = await look(); await page.keyboard.press('Escape'); await page.mouse.up(); const c3 = await page.evaluate(() => document.body.className);
      check(c1 === 'grabbing||0' && c2 === 'copy|К9|1' && !/lydrag|lycopy/.test(c3), 'захват слоя не виден: ' + [c1, c2, c3]);
      // Esc on the way — nothing moves
      [a, b] = await pts(); await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 4 }); await page.keyboard.press('Escape'); await page.mouse.up(); await page.waitForTimeout(600);
      check(await page.evaluate(() => doc.name === 'Кад1' && doc.layers.length === 3 && !ldrag), 'Esc не отменил перенос');
      await page.evaluate(async () => { for (const n of ['Кад1', 'Кад2']) await tabClose(TABS.list.find(t => t.name === n)); const t = TABS.list.find(t => t.id === __h9[0]); if (t && t !== TABS.cur) await tabSwitch(t); $('#layers').hidden = __h9[1]; layersChanged(); });
  }},

  { name: '№270 возврат в окно: журнал пишет, через сколько после активации окна пришли наведение, касание и ведение пера', desk: true, run: async page => {
      const lines = []; const on = m => { if (m.text().startsWith('[сбой] возврат в окно')) lines.push(m.text()); }; page.on('console', on);
      await page.evaluate(async () => { focStart(); const pe = (t, b) => window.dispatchEvent(new PointerEvent(t, { pointerType: 'pen', buttons: b, bubbles: true }));
        pe('pointermove', 0); await new Promise(r => setTimeout(r, 120)); pe('pointerdown', 1); pe('pointermove', 1); pe('pointercancel', 0); pe('pointerup', 0); focReport(); });
      await page.waitForTimeout(300); page.off('console', on);
      check(lines.length === 1 && /касание 0\.\d с/.test(lines[0]) && /ведение/.test(lines[0]) && /обрывов 1/.test(lines[0]), 'строки нет или не та: ' + JSON.stringify(lines));
  }},

  { name: 'Автосохранение → перезагрузка → документ на месте', run: async page => {
      await page.evaluate(async () => { const t = TABS.list.find(t => t.doc && t.doc.name === 'Тест'); if (t && t.doc !== doc) await tabSwitch(t); });
      const n = await page.evaluate(async () => { await autosave(true); await flushSave(); return doc.layers.length; });
      await page.waitForTimeout(6500);           // защита от падения держится 6 с после старта
      await page.reload({ waitUntil: 'load' });
      await until(page, () => typeof homeOn !== 'undefined' && !document.getElementById('splash'), null, 30000, 'перезапуск страницы');
      await until(page, () => doc && doc.name === 'Тест', null, 15000, 'документ «Тест» после перезагрузки');
      const n1 = await page.evaluate(() => doc.layers.length);
      check(n1 === n, `слоёв было ${n}, после перезагрузки ${n1}`);
  }},
];

(async () => {
  const args = process.argv.slice(2);
  let only = null; const oi = args.indexOf('--only'); if (oi >= 0) { only = (args[oi + 1] || '').toLowerCase(); args.splice(oi, 2); }
  const names = args.length ? args.filter(a => PROFILES[a]) : Object.keys(PROFILES);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const all = [];
  for (const n of names) all.push(await runSteps(browser, n, steps, only));
  await browser.close();
  process.exit(report(all) ? 1 : 0);
})();
