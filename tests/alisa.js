// «Как у Алисы»: её обычный рабочий день в Проявке — и проверка, что КАРТИНКА остаётся той же.
// smoke.js проверяет, что функции срабатывают; здесь — что после слияний, отмены и экспорта
// сведённое изображение (то, что уходит в PSD/JPEG) не поменялось там, где не должно.
//
//   python3 tests/run.py --alisa            — только этот набор (все экраны, ~1 мин на экран)
//   python3 tests/run.py --alisa pc1920     — один экран
//   PROYAVKA_FUZZ=200 python3 tests/run.py --alisa pc1920   — больше случайных стопок слоёв
//
// Две части:
// 1. «Сценарий» — по шагам, как она работает: фон, персонаж кистью, чёрная маска и рисование по ней,
//    все шесть коррекций (одна обтравлена), группа, Ctrl+T, выделение, слияния, экспорт JPEG, PSD.
//    После каждого шага запоминается картинка; в конце Ctrl+Z до самого начала и Ctrl+Shift+Z обратно —
//    на каждом шаге картинка должна совпасть пиксель в пиксель.
// 2. «Слияния на случайных стопках» — генератор собирает стопки слоёв (маски, обтравка, режимы наложения,
//    непрозрачность, группы, все виды коррекций) и проверяет каждое слияние, которое по смыслу
//    НЕ должно менять картинку: Ctrl+E, «Объединить выделенные», «Слить видимые», «Слить группу».
//    Упавший случай печатается с номером (seed) и составом стопки — его можно повторить.
const { chromium, PROFILES, STUB, runSteps, report, penDrag, until, check } = require('./lib');

const W = 300, H = 400;                        // маленький документ 3:4 — сотня слияний за секунды
const FUZZ = +process.env.PROYAVKA_FUZZ || 40; // сколько случайных стопок
const TOL = 6;                                 // слияние: допуск на округление, уровней из 255
const TOL_SHARE = 0.002;                       // …и не больше 0,2 % пикселей сверх допуска

// Помощники внутри страницы: снимок сведённой картинки, сравнение, рисование, генератор стопок.
const HELPERS = () => {
  if (window.__A) return;
  let seed = 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const R = (a, b) => a + (b - a) * rnd(), I = (a, b) => Math.floor(R(a, b + 1)), pick = a => a[Math.floor(rnd() * a.length)];
  const col = (a = 1) => `rgba(${I(0, 255)},${I(0, 255)},${I(0, 255)},${a})`;
  const snap = () => ctx2(flatten(1, true), { willReadFrequently: true }).getImageData(0, 0, doc.w, doc.h).data;
  const diff = (a, b, tol = 0) => { let max = 0, bad = 0, at = -1;
    for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (d > max) { max = d; at = i / 4; } if (d > tol) bad++; }
    return { max, bad, share: bad / (a.length / 4), at: at < 0 ? null : [at % doc.w, Math.floor(at / doc.w)] }; };
  // картинки
  const paintBg = L => { const x = L.ctx, w = doc.w, h = doc.h; // цветовой круг по горизонтали, свет по вертикали — все оттенки и тона
    for (let i = 0; i < w; i++) { x.fillStyle = `hsl(${i / w * 360},${I(50, 90)}%,50%)`; x.fillRect(i, 0, 1, h); }
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,.85)'); g.addColorStop(.5, 'rgba(128,128,128,0)'); g.addColorStop(1, 'rgba(0,0,0,.9)');
    x.fillStyle = g; x.fillRect(0, 0, w, h); };
  const paintOpaque = L => { const x = L.ctx, g = x.createLinearGradient(0, 0, doc.w, doc.h); g.addColorStop(0, col()); g.addColorStop(1, col()); x.fillStyle = g; x.fillRect(0, 0, doc.w, doc.h);
    for (let k = 0; k < 4; k++) { x.fillStyle = col(); x.fillRect(I(0, doc.w), I(0, doc.h), I(20, 120), I(20, 160)); } };
  const paintBlobs = L => { const x = L.ctx; for (let k = I(2, 5); k > 0; k--) {
      const cx = I(0, doc.w), cy = I(0, doc.h), r = I(25, 130);
      if (rnd() < .5) { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, col(R(.5, 1))); g.addColorStop(1, col(0)); x.fillStyle = g; }
      else x.fillStyle = col(R(.35, 1));
      x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); } };
  const paintMask = (L, black) => { const m = newMask(L, false, black); L.mask = m; const x = m.ctx;
    for (let k = I(1, 3); k > 0; k--) { const cx = I(0, doc.w), cy = I(0, doc.h), r = I(40, 140), g = x.createRadialGradient(cx, cy, r * .3, cx, cy, r);
      if (black) { g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.globalCompositeOperation = 'source-over'; }
      else { g.addColorStop(0, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.globalCompositeOperation = 'destination-out'; }
      x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); }
    x.globalCompositeOperation = 'source-over'; };
  // коррекции: все шесть видов, параметры — заметные, но не крайние
  const ADJ = {
    curves: a => { a.rgb = [{ input: 0, output: I(0, 30) }, { input: I(90, 160), output: I(70, 190) }, { input: 255, output: I(215, 255) }];
      if (rnd() < .5) a.red = [{ input: 0, output: 0 }, { input: 128, output: I(95, 165) }, { input: 255, output: 255 }]; },
    levels: a => { Object.assign(a.rgb, { shadowInput: I(0, 40), highlightInput: I(205, 255), midtoneInput: +R(.6, 1.8).toFixed(2) });
      if (rnd() < .5) a.blue.midtoneInput = +R(.7, 1.4).toFixed(2); },
    hue: a => { Object.assign(a.master, { hue: I(-60, 60), saturation: I(-60, 60), lightness: I(-25, 25) }); },
    balance: a => { for (const k of ['shadows', 'midtones', 'highlights']) if (rnd() < .7) a[k] = { cyanRed: I(-60, 60), magentaGreen: I(-60, 60), yellowBlue: I(-60, 60) };
      a.preserveLuminosity = rnd() < .7; },
    gmap: a => { a.colorStops = [{ location: 0, midpoint: .5, color: { r: I(0, 90), g: I(0, 90), b: I(0, 90) } }, { location: 1, midpoint: .5, color: { r: I(160, 255), g: I(160, 255), b: I(160, 255) } }]; },
    selc: a => { for (const k of ['reds', 'yellows', 'greens', 'blues', 'neutrals']) if (rnd() < .6) a[k] = { c: I(-60, 60), m: I(-60, 60), y: I(-60, 60), k: I(-30, 30) };
      a.mode = rnd() < .5 ? 'relative' : 'absolute'; },
  };
  const BL = ['multiply', 'screen', 'overlay', 'soft-light', 'color-dodge', 'linear-burn', 'linear-light', 'difference', 'hue', 'color', 'luminosity'];
  const blend = p => rnd() < p ? pick(BL) : 'source-over';
  // одна случайная стопка: фон, затем 3–6 элементов (слой / непрозрачный слой / коррекция / группа)
  function build(s) {
    seed = s * 7919 + 13;
    doc.layers.length = 0; doc.pick = null; doc.editMask = false; sel = null; // тот же документ, новая стопка (без новых вкладок)
    const bg = newLayer('Фон'); paintBg(bg); bg.parent = null; doc.layers.push(bg);
    const out = [];
    const leaf = (P, canClip) => {
      const t = rnd();
      if (t < .4) { const L = newLayer('Слой'); paintBlobs(L); L.opacity = rnd() < .7 ? 1 : +R(.4, .9).toFixed(2); L.blend = blend(.3);
        if (rnd() < .3) paintMask(L, rnd() < .5); if (canClip && rnd() < .25) L.clip = true; return L; }
      if (t < .5 && !P) { const L = newLayer('Непрозрачный'); paintOpaque(L); L.opaque = true; return L; }
      const k = pick(Object.keys(ADJ)), A = newAdj(k); ADJ[k](A.adj); A.opacity = rnd() < .7 ? 1 : +R(.4, .9).toFixed(2); A.blend = blend(.2);
      if (rnd() < .3) paintMask(A, rnd() < .5); if (canClip && rnd() < .25) A.clip = true; return A; };
    const push = (L, P) => { L.parent = P; doc.layers.push(L); out.push(L); };
    for (let n = I(3, 6); n > 0; n--) {
      if (rnd() < .25) { const G = newGroup('Группа'); G.blend = rnd() < .6 ? 'pass' : pick(['source-over', 'multiply', 'screen', 'overlay']);
        G.opacity = rnd() < .6 ? 1 : +R(.5, .9).toFixed(2); if (rnd() < .2) paintMask(G, false);
        for (let m = I(2, 3), first = true; m > 0; m--, first = false) push(leaf(G, !first), G);
        G.parent = null; doc.layers.push(G); out.push(G); }
      else push(leaf(null, true), null);
    }
    for (const L of doc.layers) if (L.clip && !clipBase(L)) L.clip = false;
    doc.active = doc.layers.length - 1; doc.pick = null; clearHistory(); layersChanged();
    return describe();
  }
  const describe = () => doc.layers.map(L => { const d = isGroup(L) ? 'группа' : isAdj(L) ? adjType(L) : (L.opaque ? 'непрозр.' : 'слой');
    return '  '.repeat(depthOf(L)) + d + (L.blend !== 'source-over' && L.blend !== 'pass' ? ' ' + L.blend : '') + (isGroup(L) && L.blend === 'pass' ? ' сквозная' : '')
      + (L.opacity < 1 ? ' ' + Math.round(L.opacity * 100) + '%' : '') + (L.mask ? ' +маска' : '') + (L.clip ? ' ↓обтр.' : ''); }).reverse().join(' | ');
  // слой, полностью закрывающий всё под ним: непрозрачный, обычный, 100 %, без маски, не обтравлен, на верхнем уровне
  const solid = L => !!L && !isGroup(L) && !isAdj(L) && (L.opaque || L.name === 'Фон') && L.blend === 'source-over' && L.opacity === 1 && !L.mask && !L.clip && !L.parent;
  // слияние набора слоёв не должно менять форму обтравки у тех, кто вне набора (их основа — внутри набора)
  const clipSafe = set => { const all = new Set(); for (const X of set) { all.add(X); if (isGroup(X)) for (const y of doc.layers) if (isDesc(y, X)) all.add(y); }
    return !doc.layers.some(y => !all.has(y) && y.clip && all.has(clipBase(y))); };
  // слияния, которые по смыслу не меняют картинку (как в Фотошопе), — для текущей стопки
  function ops() {
    const out = [], Ls = doc.layers;
    out.push({ name: 'Слить видимые', run: () => mergeVisible() });
    // «Объединить выделенные» снизу: фон + следующие элементы верхнего уровня
    const top = Ls.filter(L => !L.parent);
    for (let j = 1; j < top.length; j++) if (clipSafe(top.slice(0, j + 1))) { const set = top.slice(0, j + 1);
      out.push({ name: `Объединить выделенные (снизу ${j + 1})`, run: () => { doc.pick = new Set(set); doc.active = Ls.indexOf(set[set.length - 1]); mergeDown(); } }); break; }
    Ls.forEach((L, i) => { const lo = Ls[i - 1];
      if (!isGroup(L) && !isAdj(L) && L.parent === null && solid(lo) && clipSafe([L, lo]))
        out.push({ name: `Ctrl+E слоя «${L.name}» в непрозрачный`, run: () => { doc.pick = null; doc.active = Ls.indexOf(L); mergeDown(); } });
      if (isAdj(L) && L.parent === null && solid(lo) && clipSafe([L, lo]))
        out.push({ name: `Ctrl+E коррекции «${adjType(L)}» в слой`, run: () => { doc.pick = null; doc.active = Ls.indexOf(L); mergeDown(); } });
      if (isGroup(L) && L.blend !== 'pass' && !L.clip && clipSafe([L]))
        out.push({ name: 'Слить группу', run: () => { doc.pick = null; doc.active = Ls.indexOf(L); mergeDown(); } });
    });
    return out;
  }
  window.__A = { snap, diff, build, ops, describe, paintBg, paintBlobs, setSeed: s => { seed = s; } };
};

const steps = [
  { name: 'Запуск', always: true, run: async page => {
      await page.evaluate(([w, h]) => createDoc(w, h, 'Тест'), [W, H]);
      await page.evaluate(HELPERS);
      check(await page.evaluate(() => !!window.__A && doc.w > 0), 'помощники теста не загрузились');
  }},

  // ———————————————————— 1. Сценарий ————————————————————
  { name: 'Сценарий Алисы: фон → персонаж → чёрная маска → коррекции → группа → Ctrl+T → слияния; история туда и обратно пиксель в пиксель', run: async (page, T) => {
      const desk = T.profile.desk;
      const shots = [];                         // [название шага, снимок] — для проверки истории
      const mark = async name => { await page.evaluate(n => { (window.__shots = window.__shots || []).push([n, __A.snap(), undoStack.length]); }, name); shots.push(name); };
      await page.evaluate(([w, h]) => { createDoc(w, h, 'Сценарий'); window.__shots = []; const bg = doc.layers[0]; __A.paintBg(bg); bg.dirty = true; clearHistory(); layersChanged(); }, [W, H]);
      await mark('начало');

      // персонаж: настоящая кисть пером по своему слою
      await page.evaluate(() => { doc.active = 1; AL().name = 'Персонаж'; setTool('brush'); setColor('#d04030'); S.size = 40; layersChanged(); });
      await penDrag(page, [[80, 120], [220, 160], [150, 300], [90, 330]]);
      check(await page.evaluate(() => AL().ctx.getImageData(150, 300, 1, 1).data[3] > 0), 'мазок кистью не лёг на «Персонаж»');
      await mark('мазок кистью');

      // чёрная маска (Alt+клик по «+ Маска»): персонаж исчез; белой кистью по маске — проявился кусок
      await page.evaluate(() => toggleMask(true));
      const hid = await page.evaluate(() => __A.diff(__A.snap(), window.__shots[0][1]).max);
      check(hid === 0, 'чёрная маска не скрыла слой целиком (отличие от фона: ' + hid + ')');
      await mark('чёрная маска');
      await page.evaluate(() => { setTool('brush'); setColor('#ffffff'); S.size = 60; doc.editMask = true; });
      await penDrag(page, [[100, 130], [200, 165]]);
      const shown = await page.evaluate(() => { const L = AL(); return { m: L.mask.ctx.getImageData(150, 148, 1, 1).data[3], px: L.ctx.getImageData(150, 148, 1, 1).data[3] }; });
      check(shown.m > 0, 'белая кисть по маске не проявила слой (маска ' + shown.m + ')');
      check(await page.evaluate(() => __A.diff(__A.snap(), window.__shots[0][1]).max > 0), 'проявленный кусок не виден на картинке');
      await mark('кисть по маске');

      // шесть коррекций через addAdj (как из меню), с изменёнными настройками; «Кривые» обтравлены по персонажу
      await page.evaluate(() => { doc.editMask = false; });
      const kinds = ['curves', 'levels', 'hue', 'balance', 'gmap', 'selc'];
      for (const k of kinds) {
        await page.evaluate(k => { doc.active = doc.layers.length - 1; addAdj(k); const L = AL(), a = L.adj;
          if (k === 'curves') a.rgb = [{ input: 0, output: 0 }, { input: 120, output: 170 }, { input: 255, output: 255 }];
          if (k === 'levels') a.rgb.midtoneInput = 1.3;
          if (k === 'hue') a.master.saturation = -40;
          if (k === 'balance') a.midtones.cyanRed = 35;
          if (k === 'gmap') { L.opacity = .3; L.blend = 'soft-light'; }
          if (k === 'selc') a.reds.y = -40;
          adjChanged(L); adjClose(); }, k);
        await mark('коррекция ' + k);
      }
      // «Кривые» — обтравить по «Персонажу»: перетащить их прямо над ним
      await page.evaluate(() => { const C = doc.layers.find(L => isAdj(L) && adjType(L) === 'curves'), P = doc.layers.find(L => L.name === 'Персонаж');
        structEdit(() => { doc.layers.splice(doc.layers.indexOf(C), 1); doc.layers.splice(doc.layers.indexOf(P) + 1, 0, C); doc.active = doc.layers.indexOf(C); }); toggleClip(C); });
      check(await page.evaluate(() => { const C = doc.layers.find(L => isAdj(L) && adjType(L) === 'curves'); return C.clip && clipBase(C) && clipBase(C).name === 'Персонаж'; }), '«Кривые» не обтравились по «Персонажу»');
      await mark('обтравка кривых');

      // персонаж + его кривые → в группу, группе 80 %
      await page.evaluate(() => { const P = doc.layers.find(L => L.name === 'Персонаж'), C = doc.layers.find(L => isAdj(L) && adjType(L) === 'curves');
        doc.pick = new Set([P, C]); doc.active = doc.layers.indexOf(C); makeGroup(); const G = doc.layers.find(isGroup);
        const o = G.opacity; G.opacity = .8; pushHist({ undo() { G.opacity = o; }, redo() { G.opacity = .8; } }); layersChanged(); });
      check(await page.evaluate(() => { const G = doc.layers.find(isGroup); return !!G && doc.layers.filter(L => L.parent === G).length === 2; }), 'группа не собралась из двух слоёв');
      await mark('группа 80 %');

      // Ctrl+T персонажа: сдвиг на 15 px вправо и 10 вниз — пиксели переехали
      await page.evaluate(() => { doc.pick = null; doc.active = doc.layers.findIndex(L => L.name === 'Персонаж'); layersChanged(); });
      const before = await page.evaluate(() => [...AL().ctx.getImageData(150, 300, 1, 1).data]);
      if (desk) { await page.keyboard.press('Control+KeyT'); await page.waitForTimeout(100); }
      else await page.evaluate(() => beginTransform());
      check(await page.evaluate(() => !!xf), 'Ctrl+T не начал трансформ');
      await page.evaluate(() => { xf.cx += 15; xf.cy += 10; xfApply(); });
      const moved = await page.evaluate(() => [...AL().ctx.getImageData(165, 310, 1, 1).data]);
      check(!(await page.evaluate(() => !!xf)), 'трансформ не применился');
      check(Math.abs(moved[0] - before[0]) < 8 && Math.abs(moved[3] - before[3]) < 8, 'после Ctrl+T мазок не на новом месте: ' + JSON.stringify([before, moved]));
      await mark('Ctrl+T');

      // выделение: прямоугольник, потом Alt вычитает всё — выделение снимается само; картинка не трогается
      await page.evaluate(() => { setTool('rect'); S.selMode = 'new'; applySelPoly([[20, 20], [120, 20], [120, 120], [20, 120]]); S.selMode = 'sub'; applySelPoly([[0, 0], [200, 0], [200, 200], [0, 200]]); S.selMode = 'new'; });
      check(await page.evaluate(() => !sel), 'пустое выделение не снялось само');
      check(await page.evaluate(() => __A.diff(__A.snap(), window.__shots[window.__shots.length - 1][1]).max === 0), 'выделение изменило картинку');
      await page.evaluate(() => setTool('brush'));

      // слияния. Что по смыслу не меняет картинку — сравнивается со снимком до слияния
      // edges: обтравленная коррекция внутри сквозной группы на полупрозрачном крае мазка после слияния считается
      // по самому слою, а не по тому, что под ним, — так и в Фотошопе; край (альфа слоя 3…252) не сравниваем
      const same = async (what, edges) => { const d = await page.evaluate(([tol, edges]) => { const a = __A.snap(), b = window.__shots[window.__shots.length - 1][1];
          if (edges) { const al = AL().ctx.getImageData(0, 0, doc.w, doc.h).data; for (let i = 3; i < al.length; i += 4) if (al[i] > 2 && al[i] < 253) for (let k = 1; k < 4; k++) a[i - k] = b[i - k]; }
          return __A.diff(a, b, tol); }, [TOL, !!edges]);
        check(d.share <= TOL_SHARE, `${what} изменило картинку: ${Math.round(d.share * 1000) / 10} % пикселей, до ${d.max} уровней (точка ${d.at})`); };
      const ctrlE = async () => { if (desk) { await page.keyboard.press('Control+KeyE'); await page.waitForTimeout(150); } else await page.evaluate(() => mergeDown()); };
      // а) Ctrl+E на группе (сквозная, 80 %, внутри обтравленные кривые) → один слой «Персонаж»
      await page.evaluate(() => { doc.pick = null; doc.active = doc.layers.findIndex(isGroup); layersChanged(); });
      await ctrlE();
      check(await page.evaluate(() => !doc.layers.some(isGroup) && !doc.layers.some(L => isAdj(L) && adjType(L) === 'curves')), 'группа с кривыми не слилась в слой');
      await same('«Слить группу»', true);
      await mark('слить группу');
      // б) Ctrl+E на «Уровнях» — впекаются в персонажа (фон из-под них выходит — так и в Фотошопе, тут без сравнения)
      await page.evaluate(() => { doc.active = doc.layers.findIndex(L => isAdj(L) && adjType(L) === 'levels'); layersChanged(); });
      await ctrlE();
      check(await page.evaluate(() => !doc.layers.some(L => isAdj(L) && adjType(L) === 'levels') && AL().name !== 'Фон' && !isAdj(AL())), 'Ctrl+E не впёк «Уровни» в слой ниже');
      await mark('Ctrl+E уровней');
      // в) Ctrl+клик снизу вверх: фон, персонаж, «Цветовой тон», «Баланс» → Ctrl+E — картинка та же
      await page.evaluate(() => { const set = doc.layers.slice(0, 4); doc.pick = new Set(set); doc.active = 3; layersChanged(); });
      check(await page.evaluate(() => doc.layers.slice(2, 4).every(isAdj)), 'порядок слоёв не тот, что ждёт сценарий');
      await ctrlE();
      check(await page.evaluate(() => doc.layers.length === 3 && !isAdj(doc.layers[0])), '«Объединить выделенные» дало слоёв: ' + await page.evaluate(() => doc.layers.length));
      await same('«Объединить выделенные» (с коррекциями)');
      await mark('объединить выделенные');
      // г) Ctrl+Shift+E — «Слить видимые»: один слой, картинка та же
      if (desk) { await page.keyboard.press('Control+Shift+KeyE'); await page.waitForTimeout(150); } else await page.evaluate(() => mergeVisible());
      check(await page.evaluate(() => doc.layers.length === 1 && !isAdj(doc.layers[0])), '«Слить видимые» оставило слоёв: ' + await page.evaluate(() => doc.layers.length));
      await same('«Слить видимые»');
      await mark('слить видимые');

      // история: Ctrl+Z до самого начала — на каждом шаге та же картинка, что была; и обратно
      const hist = await page.evaluate(() => { const S0 = window.__shots, bad = [];
        for (let k = S0.length - 2; k >= 0; k--) { while (undoStack.length > S0[k][2]) undo(); const d = __A.diff(__A.snap(), S0[k][1]); if (d.max > 0) bad.push('Ctrl+Z до «' + S0[k][0] + '»: отличие до ' + d.max + ' уровней, ' + d.bad + ' пикс.'); }
        for (let k = 1; k < S0.length; k++) { while (undoStack.length < S0[k][2] && redoStack.length) redo(); const d = __A.diff(__A.snap(), S0[k][1]); if (d.max > 0) bad.push('возврат до «' + S0[k][0] + '»: отличие до ' + d.max + ' уровней, ' + d.bad + ' пикс.'); }
        return bad; });
      check(!hist.length, 'история не возвращает картинку: ' + hist.slice(0, 4).join('; '));
  }},

  { name: 'Сценарий Алисы: экспорт JPEG — свой кодировщик 4:4:4, картинка та же', run: async page => {
      const r = await page.evaluate(async () => {
        const c = flatten(1, true), ref = ctx2(c).getImageData(0, 0, c.width, c.height).data;
        const blob = await jpegBlob(c), u8 = new Uint8Array(await blob.arrayBuffer());
        let sof = null; for (let i = 2; i < u8.length - 10; i++) if (u8[i] === 0xFF && (u8[i + 1] === 0xC0 || u8[i + 1] === 0xC2)) { const n = u8[i + 9], f = []; for (let k = 0; k < n; k++) f.push(u8[i + 11 + k * 3]); sof = { n, f }; break; }
        const bm = await createImageBitmap(blob), d = mk(bm.width, bm.height); ctx2(d).drawImage(bm, 0, 0);
        const got = ctx2(d).getImageData(0, 0, bm.width, bm.height).data; let max = 0, sum = 0;
        for (let i = 0; i < ref.length; i += 4) for (let k = 0; k < 3; k++) { const e = Math.abs(ref[i + k] - got[i + k]); sum += e; if (e > max) max = e; }
        return { soi: u8[0] === 0xFF && u8[1] === 0xD8, sof, w: bm.width, h: bm.height, cw: c.width, ch: c.height, mean: sum / (ref.length / 4 * 3), max }; });
      check(r.soi, 'файл — не JPEG');
      check(r.sof && r.sof.n === 3 && r.sof.f.every(v => v === 0x11), 'цвет прорежен (не 4:4:4 — значит, сработал браузерный toBlob): ' + JSON.stringify(r.sof));
      check(r.w === r.cw && r.h === r.ch, `размер JPEG ${r.w}×${r.h} вместо ${r.cw}×${r.ch}`);
      check(r.mean < 1.5 && r.max < 40, `JPEG заметно отличается от картинки: в среднем ${r.mean.toFixed(2)}, до ${r.max} уровней`);
  }},

  // ———————————————————— 2. Случайные стопки ————————————————————
  { name: `Слияния на ${FUZZ} случайных стопках слоёв: картинка та же, Ctrl+Z и возврат — пиксель в пиксель`, run: async page => {
      const res = await page.evaluate(([N, TOL, SHARE]) => { const bad = []; let cases = 0;
        for (let s = 1; s <= N; s++) {
          const desc = __A.build(s), list = __A.ops().map(o => o.name);
          for (let oi = 0; oi < list.length; oi++) {
            __A.build(s); const op = __A.ops().find(o => o.name === list[oi]); if (!op) continue;
            const a = __A.snap(), h0 = undoStack.length; cases++;
            try { op.run(); } catch (e) { bad.push(`№${s} ${op.name}: ошибка ${e.message} · ${desc}`); continue; }
            if (undoStack.length === h0) { bad.push(`№${s} ${op.name}: ничего не сделано · ${desc}`); continue; }
            const b = __A.snap(), d = __A.diff(a, b, TOL);
            if (d.share > SHARE) bad.push(`№${s} ${op.name}: картинка изменилась — ${Math.round(d.share * 1000) / 10} % пикс., до ${d.max} уровней (точка ${d.at}) · ${desc}`);
            undo(); const u = __A.diff(a, __A.snap());
            if (u.max) bad.push(`№${s} ${op.name}: Ctrl+Z вернул не то — до ${u.max} уровней · ${desc}`);
            redo(); const r = __A.diff(b, __A.snap());
            if (r.max) bad.push(`№${s} ${op.name}: возврат дал другое — до ${r.max} уровней · ${desc}`);
          }
        }
        clearHistory(); return { bad, cases }; }, [FUZZ, TOL, TOL_SHARE]);
      console.log(`      (проверено слияний: ${res.cases})`);
      check(res.cases >= FUZZ, 'слишком мало случаев: ' + res.cases);
      check(!res.bad.length, `упало ${res.bad.length} из ${res.cases}: ` + res.bad.slice(0, 8).join(' ‖ '));
  }},

  { name: 'Экспорт в Procreate (№271): файл разбирается, слои на месте, картинка как в Проявке', run: async page => {
      const r = await page.evaluate(async () => { const bad = [];
        __A.build(1); doc.layers.length = 0; doc.active = 0;
        const put = (n, P, f, q = {}) => { const L = Object.assign(newLayer(n), { parent: P }, q); f(L.ctx); doc.layers.push(L); return L; };
        const ell = (c, x, y, a, b) => k => { k.fillStyle = c; k.beginPath(); k.ellipse(x, y, a, b, 0, 0, 7); k.fill(); };
        const bg = newLayer('Фон'); __A.paintBg(bg); doc.layers.push(bg);
        const G = newGroup('Героиня');
        put('Тело', G, ell('#d8a58c', 150, 250, 70, 130));
        put('Тень', G, ell('#7a4a60', 170, 300, 60, 60), { blend: 'multiply', opacity: .6, clip: true });
        const f = put('Лицо', G, ell('#e9bda4', 150, 130, 38, 48)); f.mask = newMask(f); f.mask.ctx.clearRect(0, 0, 300, 100);
        doc.layers.push(G); layersChanged();
        // свой разбор: LZ4 Apple → байты; plist — только наличие заголовка и имён
        const un = b => { const dv = new DataView(b.buffer, b.byteOffset), out = []; let p = 0;
          for (;;) { const m = dv.getUint32(p); if (m === 0x62763424) return out; const c = dv.getUint32(p + 8, true); p += 12;
            if (m === 0x6276342D) { for (let i = 0; i < c; i++) out.push(b[p + i]); p += c; continue; }
            if (m !== 0x62763431) throw new Error('не блок LZ4'); const e = p + c;
            for (;;) { const t = b[p++]; let l = t >> 4; if (l === 15) { let x; do { x = b[p++]; l += x; } while (x === 255); } while (l--) out.push(b[p++]); if (p === e) break;
              const o = b[p] | b[p + 1] << 8; p += 2; let k = t & 15; if (k === 15) { let x; do { x = b[p++]; k += x; } while (x === 255); } k += 4; while (k--) out.push(out[out.length - o]); } } };
        const open = async () => { const R = await procreateBlob(), z = fflate.unzipSync(new Uint8Array(await R.blob.arrayBuffer())); return { R, z, dirs: [...new Set(Object.keys(z).filter(n => /\.lz4$/.test(n)).map(n => n.split('/')[0]))] }; };
        let q = await open(); const a = q.z['Document.archive'];
        if (!a || String.fromCharCode(...a.slice(0, 8)) !== 'bplist00' || !q.z['QuickLook/Thumbnail.png']) bad.push('нет описания или миниатюры');
        if (q.dirs.length !== 6) bad.push('ждали 4 слоя + маску + сведение, папок: ' + q.dirs.length);
        if (q.R.off > 0.002) bad.push('без коррекций картинка другая: ' + q.R.off);
        const u = q.dirs[0], T = PROC_TILE, src = ctx2(bg.canvas).getImageData(0, 0, doc.w, doc.h).data; let max = 0; // первый слой — «Фон», непрозрачный: сверяем каждую точку, ряды снизу вверх
        for (let r = 0; r * T < doc.h; r++) for (let c = 0; c * T < doc.w; c++) { const tw = Math.min(T, doc.w - c * T), th = Math.min(T, doc.h - r * T), d = un(q.z[u + '/' + c + '~' + r + '.lz4']);
          if (d.length !== tw * th * 4) { bad.push('плитка ' + c + '~' + r + ' не того размера'); continue; }
          for (let y = 0; y < th; y++) for (let x = 0; x < tw * 4; x++) max = Math.max(max, Math.abs(d[y * tw * 4 + x] - src[((doc.h - 1 - r * T - y) * doc.w + c * T) * 4 + x])); }
        if (max) bad.push('пиксели слоя не совпали, до ' + max);
        // цвет сверху: слой «Мягкий свет» и группа коррекций с маской вписываются в слои, слои остаются отдельными
        put('Осветление-затемнение', null, k => { k.fillStyle = '#9a9a9a'; k.fillRect(0, 0, doc.w, doc.h); }, { blend: 'soft-light' });
        const C = newGroup('Цвет'), K = newAdj('curves'); K.adj.rgb = [{ input: 0, output: 12 }, { input: 128, output: 150 }, { input: 255, output: 250 }]; K.parent = C; C.opacity = .8; C.mask = newMask(C); C.mask.ctx.clearRect(0, 300, 300, 100); doc.layers.push(K, C); layersChanged();
        const before = __A.snap(); q = await open();
        if (q.R.off > 0.005) bad.push('с коррекцией картинка другая: ' + q.R.off);
        if (q.R.flats.length || q.dirs.length < 5) bad.push('слои склеились: ' + q.dirs.length);
        if (__A.diff(before, __A.snap()).max) bad.push('экспорт изменил сам документ');
        return bad; });
      check(!r.length, r.join(' ‖ '));
  }},

  { name: 'PSD туда и обратно на 8 случайных стопках: после открытия картинка та же', run: async page => {
      const res = await page.evaluate(async ([TOL]) => { const bad = [];
        for (let s = 101; s <= 108; s++) {
          const desc = __A.build(s), a = __A.snap(), buf = psdBuffer();
          await openPsd(new File([buf], 'проверка-' + s + '.psd'));
          document.querySelectorAll('.scrim').forEach(x => x.remove());          // окно профиля, если вдруг спросит
          const d = __A.diff(a, __A.snap(), TOL);
          if (d.share > 0.002) bad.push(`№${s}: после PSD ${Math.round(d.share * 1000) / 10} % пикс. другие, до ${d.max} уровней (точка ${d.at}) · ${desc}`);
          // следующая стопка строится в этом же (открытом из PSD) документе — вкладки маленькие, 300×400
        }
        return bad; }, [TOL]);
      check(!res.length, `упало ${res.length} из 8: ` + res.join(' ‖ '));
  }},
  { name: 'Скрытый базовый слой прячет всю обтравленную стопку (№244): кривые с маской и слой — как в Фотошопе; слияние, «Слить видимые», PSD', run: async page => {
      const res = await page.evaluate(async ([w, h]) => { const bad = [];
        createDoc(w, h, 'Обтравка'); __A.setSeed(243); const bg = doc.layers[0]; __A.paintBg(bg); bg.dirty = true;
        doc.layers.length = 1; doc.active = 0;                                 // только фон, без пустого «Слоя 1»
        const N = newLayer('Небо'); N.ctx.fillStyle = 'rgba(255,220,150,.4)'; N.ctx.fillRect(0, 0, w, h / 2); insertLayer(N, 1);
        const only = __A.snap();                                               // фон + небо, без персонажа
        const P = newLayer('Персонаж'); __A.paintBlobs(P); insertLayer(P, 2);
        const C = newAdj('curves', 'Кривые'); C.adj.rgb = [{ input: 0, output: 0 }, { input: 120, output: 200 }, { input: 255, output: 255 }];
        C.mask = newMask(C, false, false); { const x = C.mask.ctx; x.globalCompositeOperation = 'destination-out'; x.fillRect(0, 0, w / 2, h); x.globalCompositeOperation = 'source-over'; }
        C.clip = true; insertLayer(C, 3);
        const T = newLayer('Тень'); T.ctx.fillStyle = 'rgba(0,0,120,.6)'; T.ctx.fillRect(0, 0, w, h); T.clip = true; T.blend = 'multiply'; insertLayer(T, 4);
        layersChanged();
        if (clipBase(C) !== P || clipBase(T) !== P) bad.push('стопка не обтравилась по «Персонажу»');
        const on = __A.snap(); if (__A.diff(on, only).max === 0) bad.push('стопка ничего не изменила — проверка пустая');
        P.visible = false; adjChanged(C); layersChanged();
        let d = __A.diff(__A.snap(), only); if (d.max > 0) bad.push(`базовый слой скрыт, а стопка видна: до ${d.max} уровней, ${d.bad} пикс.`);
        if (seen(C) || seen(T)) bad.push('seen() считает стопку видимой');
        if (!document.querySelector('#layers .ly.clipped.hid')) bad.push('в панели слоёв обтравленные строки не притушены');
        // «Объединённый» (Ctrl+Alt+Shift+E) — то же, что на экране
        stampVisible(); d = __A.diff(ctx2(AL().canvas).getImageData(0, 0, w, h).data, only); if (d.max > 2) bad.push(`«Объединить видимые на новый слой» взял скрытую стопку: до ${d.max}`); undo();
        P.visible = true; layersChanged(); d = __A.diff(__A.snap(), on); if (d.max > 0) bad.push(`слой включили до PSD — картинка не та: до ${d.max}`); P.visible = false; layersChanged();
        // PSD: и скрытость, и обтравка доезжают
        const buf = psdBuffer(); await openPsd(new File([buf], 'обтравка.psd')); document.querySelectorAll('.scrim').forEach(x => x.remove());
        const C2 = doc.layers.find(x => isAdj(x)), P2 = doc.layers.find(x => x.name === 'Персонаж');
        if (!C2 || !C2.clip || !P2 || P2.visible || clipBase(C2) !== P2) bad.push('после PSD обтравка или скрытость потерялась');
        d = __A.diff(__A.snap(), only, 2); if (d.share > 0.002) bad.push(`после PSD стопка видна: до ${d.max}`);
        // «Слить видимые»: картинка та же, скрытый слой и его стопка не тронуты и стопка не прилипла к слитому
        mergeVisible(); d = __A.diff(__A.snap(), only, 2); if (d.share > 0.002) bad.push(`«Слить видимые» изменило картинку: до ${d.max}`);
        const P3 = doc.layers.find(x => x.name === 'Персонаж'), C3 = doc.layers.find(x => isAdj(x));
        if (!P3 || !C3 || clipBase(C3) !== P3) bad.push('«Слить видимые» оторвало стопку от скрытого слоя');
        if (doc.layers.filter(x => !isGroup(x)).length !== 4) bad.push('«Слить видимые»: ждали 4 слоя (слитый + персонаж + кривые + тень), а их ' + doc.layers.length);
        // включили обратно — всё как было
        P3.visible = true; adjChanged(C3); layersChanged(); d = __A.diff(__A.snap(), on, 2); if (d.share > 0.002) bad.push(`слой включили — картинка не та: до ${d.max}`);
        return bad; }, [W, H]);
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '№247: «Копия» слоя и группы — полная, как в Фотошопе: коррекции с настройками, маски, обтравка, режимы, вложенные группы, смарт; картинка та же, Ctrl+Z убирает', run: async page => {
      const res = await page.evaluate(async ([w, h]) => { const bad = [];
        const px = c => ctx2(c).getImageData(0, 0, c.width, c.height).data, same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
        const sig = L => JSON.stringify({ k: L.kind || 'layer', v: L.visible, o: L.opacity, b: L.blend, c: !!L.clip, a: L.adj || null, m: L.mask ? L.mask.enabled : null, s: !!L.smart });
        const block = X => isGroup(X) ? doc.layers.slice(blockStart(X), doc.layers.indexOf(X) + 1) : [X];
        // её случай: «Кожа VEAS» (сквозная, 21 %, маска) — Кривые ×2 и Цветовой баланс
        createDoc(w, h, 'Копия'); __A.setSeed(247); __A.paintBg(doc.layers[0]); doc.layers.length = 1; doc.active = 0;
        const G = newGroup('Кожа VEAS'); G.opacity = .21; G.mask = newMask(G); G.mask.ctx.clearRect(0, 0, w / 2, h);
        const c1 = newAdj('curves', 'Тон кожи'); c1.adj.rgb = [{ input: 0, output: 0 }, { input: 100, output: 170 }, { input: 255, output: 255 }];
        const c2 = newAdj('curves', 'Тон кожи копия'); c2.adj.red = [{ input: 0, output: 0 }, { input: 128, output: 160 }, { input: 255, output: 255 }];
        const cb = newAdj('balance', 'Подтон кожи'); cb.adj.midtones = { cyanRed: 30, magentaGreen: -10, yellowBlue: -25 };
        for (const L of [c1, c2, cb]) { L.parent = G; doc.layers.push(L); } doc.layers.push(G); doc.active = doc.layers.length - 1; clearHistory(); layersChanged();
        const s0 = __A.snap(), n0 = doc.layers.length; dupLayer(); const G2 = AL();
        if (!isGroup(G2) || G2 === G || G2.name !== 'Кожа VEAS копия') bad.push('копия группы не стала активной группой «… копия»');
        const kids = doc.layers.filter(x => x.parent === G2);
        if (kids.map(x => x.kind + ':' + x.name).join() !== 'adj:Тон кожи,adj:Тон кожи копия,adj:Подтон кожи') bad.push('внутри копии не те слои: ' + kids.map(x => (x.kind || 'слой') + ':' + x.name).join(', '));
        kids.forEach((k, i) => { const o = [c1, c2, cb][i]; if (sig(k) !== sig(o)) bad.push('«' + o.name + '» скопирован не так'); });
        if (!G2.mask || !same(px(G2.mask.canvas), px(G.mask.canvas)) || G2.opacity !== .21 || G2.blend !== 'pass') bad.push('маска / 21 % / «Сквозной» у копии группы потерялись');
        kids[0].adj.rgb[1].output = 30; if (c1.adj.rgb[1].output !== 170) bad.push('кривая копии связана с оригиналом'); kids[0].adj.rgb[1].output = 170;
        G.visible = false; layersChanged(); let d = __A.diff(__A.snap(), s0); if (d.max > 0) bad.push(`оригинал скрыт, а копия рисует не так: до ${d.max}`); G.visible = true; layersChanged();
        undo(); if (doc.layers.length !== n0 || doc.layers.includes(G2)) bad.push('Ctrl+Z не убрал копию группы');
        redo(); if (!doc.layers.includes(G2)) bad.push('Ctrl+Shift+Z не вернул копию группы');
        // смарт-объект: копия остаётся смартом
        { const S = newLayer('Смарт'); const src = mk(60, 40); ctx2(src).fillStyle = '#c3a'; ctx2(src).fillRect(0, 0, 60, 40); S.smart = { src, M: [1, 0, 0, 1, 20, 30] }; smartRender(S); insertLayer(S, doc.layers.length);
          dupLayer(); const S2 = AL(); if (S2 === S || !S2.smart || S2.smart.src !== S.smart.src || !same(px(S2.canvas), px(S.canvas))) bad.push('копия смарт-объекта не смарт или не та'); }
        // случайные стопки: каждый слой и каждая группа — копия того же вида и картинка та же
        let cases = 0;
        for (let k = 1; k <= 14; k++) { const desc = __A.build(800 + k), items = doc.layers.slice(1);
          for (const X of items) { const s1 = __A.snap(), n1 = doc.layers.length, B0 = block(X); doc.pick = null; doc.active = doc.layers.indexOf(X); dupLayer(); cases++;
            const C = AL(), B1 = block(C), tag = `№${800 + k} «${isGroup(X) ? 'группа' : X.kind === 'adj' ? adjType(X) : 'слой'}» [${desc}]`;
            if (B1.length !== B0.length || B0.some((o, i) => sig(o) !== sig(B1[i]) || (!!o.mask && !same(px(o.mask.canvas), px(B1[i].mask.canvas))) || (o.kind !== 'adj' && !isGroup(o) && !same(px(o.canvas), px(B1[i].canvas))))) { bad.push('копия не та: ' + tag); break; }
            X.visible = false; layersChanged(); const dd = __A.diff(__A.snap(), s1, 2); X.visible = true; layersChanged();
            if (dd.share > 0.002) { bad.push(`оригинал скрыт — картинка другая (до ${dd.max}): ${tag}`); break; }
            undo(); if (doc.layers.length !== n1) { bad.push('Ctrl+Z не убрал копию: ' + tag); break; } }
          if (bad.length) break; }
        clearHistory(); return { bad, cases }; }, [W, H]);
      check(!res.bad.length && res.cases > 30, res.bad.join(' ‖ ') || 'мало случаев: ' + res.cases);
  }},
  { name: 'Фильтры на видеокарте (№218): Гаусс, Резкость, Софт-фокус (с выделением и без) и общее размытие — картинка как на процессоре, ±1 уровень', run: async page => {
      const res = await page.evaluate(async () => { const bad = [];
        if (!fglGet()) return ['WebGL2 с float-текстурами недоступна — видеокарта не проверена'];
        __A.build(3); const L = doc.layers.find(x => !isGroup(x) && x.kind !== 'adj' && shown(x)); doc.active = doc.layers.indexOf(L); doc.pick = null; layersChanged();
        const px = () => ctx2(L.canvas, { willReadFrequently: true }).getImageData(0, 0, doc.w, doc.h).data;
        const cases = [['blur', { r: 0.3 }], ['sharp', { amt: 0.9, r: 0.5, thr: 0.1 }], ['soft', { amt: 0.7, r: 0.4, glow: 0.8, temp: 0.75, tint: 0.4, sat: 0.3, vig: 0.6 }]];
        for (const withSel of [false, true]) for (const [kind, t] of cases) {
          if (withSel) { const m = mk(doc.w, doc.h), x = ctx2(m), g = x.createRadialGradient(150, 200, 20, 150, 200, 160); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, doc.w, doc.h); sel = { mask: m, polys: [], inverted: false, box: { x: 0, y: 0, w: doc.w, h: doc.h } }; } else sel = null;
          const got = [];
          for (const mode of [false, 'force']) { FILT_GPU = mode; filtOpen(kind); Object.assign(filt.t, t); await filtApply(); got.push(px()); undo(); }
          FILT_GPU = true; sel = null;
          let max = 0, ch = 0; for (let i = 0; i < got[0].length; i++) { const d = Math.abs(got[0][i] - got[1][i]); if (d > max) max = d; }
          if (!FGL.used) bad.push(kind + ': видеокарта не включилась');
          if (max > 1) bad.push(`${kind}${withSel ? ' в выделении' : ''}: расхождение до ${max} уровней`);
        }
        let seed = 5; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        const f = new Float32Array(700 * 500); for (let i = 0; i < f.length; i++) f[i] = rnd() * 255;
        for (const sg of [2, 30]) { FILT_GPU = false; const a = gauss(Float32Array.from(f), 700, 500, sg); FILT_GPU = 'force'; const g = Float32Array.from(f), u = gaussGL(g, 700, 500, sg); FILT_GPU = true;
          let max = 0; for (let i = 0; i < f.length; i++) max = Math.max(max, Math.abs(a[i] - g[i])); if (!u || max > 0.01) bad.push(`размытие σ${sg}: ${u ? 'расхождение ' + max : 'видеокарта не включилась'}`); }
        return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '№245: Гаусс по очень прозрачному акценту на тёмном ровном фоне — без полос (дизеринг в предумноженном виде), процессор = видеокарта, ровный непрозрачный слой не тронут', run: async page => {
      const res = await page.evaluate(async () => { const bad = [], W = 900, H = 600;
        createDoc(W, H); const bg = doc.layers[0]; bg.ctx.fillStyle = 'rgb(46,45,43)'; bg.ctx.fillRect(0, 0, W, H);
        const L = newLayer('акцент'); doc.layers.push(L); doc.active = doc.layers.length - 1; layersChanged();
        const x = L.ctx; x.globalAlpha = 0.03; x.fillStyle = 'rgb(120,210,140)'; for (let i = 0; i < 4; i++) { x.beginPath(); x.arc(250 + i * 90, 260 + i * 30, 130, 0, 7); x.fill(); } x.globalAlpha = 1;
        const shots = [];
        for (const mode of [false, 'force']) { FILT_GPU = mode; filtOpen('blur'); filt.t.r = 0.8; await filtApply(); FILT_GPU = true;
          shots.push(ctx2(flatten(1), { willReadFrequently: true }).getImageData(0, 0, W, H).data); undo(); }
        let max = 0; for (let i = 0; i < shots[0].length; i++) max = Math.max(max, Math.abs(shots[0][i] - shots[1][i]));
        if (fglGet() && max > 1) bad.push('видеокарта и процессор расходятся до ' + max);
        const d = shots[0], M = []; for (let X = 0; X + 24 <= W; X += 4) { let s = 0; for (let y = 268; y < 292; y++) for (let xx = X; xx < X + 24; xx++) s += d[(y * W + xx) * 4 + 1]; M.push(s / 576); }
        let rough = 0; for (let i = 1; i < M.length - 1; i++) rough = Math.max(rough, Math.abs(M[i - 1] - 2 * M[i] + M[i + 1]));
        if (rough > 0.09) bad.push('полосы остались: ступенька среднего ' + rough.toFixed(2) + ' уровня (без дизеринга ~0,22, №243 ~0,11, должно < 0,09)');
        // ровный непрозрачный слой: Гаусс не должен его зашумить
        doc.active = 0; const b0 = ctx2(bg.canvas, { willReadFrequently: true }).getImageData(0, 0, W, H).data.slice();
        filtOpen('blur'); filt.t.r = 0.8; await filtApply(); const b1 = ctx2(bg.canvas, { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        let ch = 0; for (let i = 0; i < b0.length; i++) if (b0[i] !== b1[i]) ch++; undo();
        if (ch) bad.push('ровный фон после Гаусса изменился в ' + ch + ' байтах');
        return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '№246: прозрачная мягкая кисть (3 %) и градиент «Основной → прозрачный» на 8 % — без колец и полос (дизеринг), отмена возвращает байт в байт', run: async page => {
      const res = await page.evaluate(async () => { const bad = [], W = 1200, H = 900;
        createDoc(W, H); const bg = doc.layers[0]; bg.ctx.fillStyle = 'rgb(46,45,43)'; bg.ctx.fillRect(0, 0, W, H);
        const L = newLayer('акцент'); doc.layers.push(L); doc.active = doc.layers.length - 1; layersChanged(); fitView();
        const keep = { tool: S.tool, color: S.color, opacity: S.opacity, flow: S.flow, hardness: S.hardness, toolSizes: S.toolSizes, pSize: S.pSize, pOpac: S.pOpac, gradMode: S.gradMode, gradType: S.gradType, gradDither: S.gradDither, smooth: S.smooth };
        S.tool = 'brush'; S.color = '#78d28c'; S.opacity = 0.03; S.flow = 1; S.hardness = 0; S.toolSizes = { brush: 700 }; S.pSize = false; S.pOpac = false; S.smooth = 0; spriteKey = '';
        const b0 = ctx2(L.canvas, { willReadFrequently: true }).getImageData(0, 0, W, H).data.slice();
        strokeBegin(toScr(400, 450)); for (let k = 0; k <= 20; k++) strokeMove(...toScr(400 + k * 20, 450), 1, null); strokeEnd(false);
        const L2 = newLayer('град'); doc.layers.push(L2); doc.active = doc.layers.length - 1; S.gradMode = 'fgtr'; S.gradType = 'linear'; S.gradDither = true; S.opacity = 0.08; gradApply({ x0: 0, y0: 800, x1: W, y1: 800 });
        const d = ctx2(flatten(1), { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        const rough = y0 => { const M = []; for (let X = 0; X + 24 <= W; X += 4) { let s = 0; for (let y = y0; y < y0 + 24; y++) for (let xx = X; xx < X + 24; xx++) s += d[(y * W + xx) * 4 + 1]; M.push(s / 576); } let r = 0; for (let i = 1; i < M.length - 1; i++) r = Math.max(r, Math.abs(M[i - 1] - 2 * M[i] + M[i + 1])); return r; };
        const rb = rough(140), rg = rough(840);
        if (rb > 0.09) bad.push('кисть 3 %: кольца, ступенька среднего ' + rb.toFixed(3) + ' (без дизеринга ~0,125)');
        if (rg > 0.09) bad.push('градиент 8 %: полосы, ступенька среднего ' + rg.toFixed(3) + ' (без дизеринга ~0,125)');
        undo(); doc.active = doc.layers.indexOf(L); undo(); const b1 = ctx2(L.canvas, { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        let ch = 0; for (let i = 0; i < b0.length; i++) if (b0[i] !== b1[i]) ch++; if (ch) bad.push('после отмены мазка слой отличается в ' + ch + ' байтах');
        Object.assign(S, keep); spriteKey = '';
        return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '№251 сон фоновых вкладок: слои, маска, выделение и слой из истории уходят из видеокарты и возвращаются бит в бит (и слабые пиксели), отмена после сна работает, сохранение спящей будит её, сторож при тесноте усыпляет и последнюю', desk: true, run: async page => { // только ПК: на айпаде сна нет, там своя парковка
      const res = await page.evaluate(async stub => { const bad = [], keep = [TSLEEP.on, VG.on, genCfg.sdUrl, BR.base, BR.at, BR.pult, PULT.st, PULT.at], D0 = doc;
        // читаем через копию на холст процессора: getImageData с холста видеокарты и с процессорного переводит «слабые» пиксели
        // из предумноженного вида чуть по-разному (127 / 128 при прозрачности 8) — а хранится одно и то же
        const sum = c0 => { const c = mk(c0.width, c0.height), x = c.getContext('2d', { willReadFrequently: true }); x.globalCompositeOperation = 'copy'; x.drawImage(c0, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619); return (h >>> 0) + ':' + c.width + 'x' + c.height; };
        try {
          TSLEEP.on = true; if (D0) D0.pristine = false;
          createDoc(420, 300, 'Сон'); const D = doc, tD = TABS.list.find(t => t.doc === D); D.pristine = false;
          let s = 11; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 24; };
          const im = new ImageData(420, 300); for (let i = 0; i < im.data.length; i++) im.data[i] = rnd(); // все прозрачности 0..255, случайные цвета
          AL().ctx.putImageData(im, 0, 0); AL().dirty = true;
          const L = AL(); L.mask = newMask(L); L.mask.ctx.fillStyle = 'rgba(0,0,0,0.6)'; L.mask.ctx.fillRect(50, 50, 120, 90);
          const gone = newLayer('удалённый'); gone.ctx.fillStyle = 'rgba(30,140,220,0.03)'; gone.ctx.fillRect(0, 0, 420, 300); doc.layers.push(gone); layersChanged();
          structEdit(() => { doc.layers.splice(doc.layers.indexOf(gone), 1); doc.active = 0; });   // слой живёт только в истории
          const m = mk(420, 300), mx = ctx2(m); mx.fillStyle = '#fff'; mx.fillRect(10, 10, 100, 80); sel = { mask: m, polys: [], inverted: false, box: { x: 10, y: 10, w: 100, h: 80 } };
          const cvs = () => [D.layers[0].canvas, L.mask.canvas, gone.canvas, m];
          const before = cvs().map(sum), hist = undoStack.length;
          createDoc(200, 150, 'Сон-текущий'); const Dc = doc, tC = TABS.list.find(t => t.doc === Dc); Dc.pristine = false;
          tD.used = Date.now() - 60000;
          const n = await tabSleep(tD, true);
          if (n < 4) bad.push('уснуло холстов ' + n + ' из 4 (слой, маска, слой из истории, выделение)');
          if (!docAsleep(D)) bad.push('документ не отмечен спящим');
          if (cvs().some(c => c.width > 1)) bad.push('в видеокарте остались холсты: ' + cvs().map(c => c.width).join(','));
          if (doc !== Dc || TABS.cur !== tC) bad.push('сон тронул текущий документ');
          await tabSwitch(tD);
          if (doc !== D) bad.push('не переключилась на проснувшуюся');
          if (docAsleep(D)) bad.push('после щелчка всё ещё спит');
          const after = cvs().map(sum); before.forEach((b, i) => { if (b !== after[i]) bad.push(['слой', 'маска', 'слой из истории', 'выделение'][i] + ' после сна не бит в бит (' + b + ' → ' + after[i] + ')'); });
          if (undoStack.length !== hist) bad.push('история шагов не сохранилась: ' + undoStack.length + ' ≠ ' + hist);
          if (!sel || sel.mask !== m) bad.push('выделение потерялось');
          undo(); if (!doc.layers.includes(gone) || sum(gone.canvas) !== before[2]) bad.push('отмена после сна не вернула удалённый слой как был');
          redo();
          // сохранение спящей вкладки: будит, пишет настоящую картинку
          await tabSwitch(tC); await tabSleep(tD, true); if (!docAsleep(D)) bad.push('второй сон не случился');
          D.layers[0].dirty = true; await tabsSaveBg(D);
          if (docAsleep(D)) bad.push('сохранение спящей не разбудило её'); else if (sum(D.layers[0].canvas) !== before[0]) bad.push('после сохранения спящей картинка другая');
          // последняя покинутая не спит по таймеру; сторож при тесноте усыпляет и её
          await tabSwitch(tD); await tabSwitch(tC); const a0 = TSLEEP.AFTER; TSLEEP.AFTER = 0; await tabsSleepTick(); TSLEEP.AFTER = a0;
          if (docAsleep(D)) bad.push('последняя покинутая уснула по таймеру (туда-обратно должно быть мгновенным)');
          await fetch(stub + '/_pult1', { method: 'POST' }); await fetch(stub + '/_vram?used=23000', { method: 'POST' });
          const B = stub + '/k/test'; genCfg.sdUrl = B; BR.base = B; BR.at = Date.now(); BR.pult = 1; PULT.st = null; PULT.at = 0; VG.on = true;
          await vramGuard(); if (!docAsleep(D)) bad.push('сторож при тесноте не усыпил фоновую'); if (tD.parked || !tD.doc) bad.push('сторож запарковал вместо сна');
          await tabSwitch(tD); if (sum(D.layers[0].canvas) !== before[0]) bad.push('после сна от сторожа картинка другая');
          for (const t of [tC, tD]) await tabClose(t);
        } catch (e) { bad.push('ошибка: ' + e.message); }
        finally { TSLEEP.AFTER = 6000; [TSLEEP.on, VG.on, genCfg.sdUrl, BR.base, BR.at, BR.pult, PULT.st, PULT.at] = keep; await fetch(stub + '/_vram?used=8000', { method: 'POST' }); sel = null;
          const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
        return bad; }, STUB);
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '16 бит/канал: режим документа (холсты float16), градиент 5 % без ступенек, история, хранение (PNG 16), сон вкладки — без потерь; экспорт в 8 с дизерингом; обратно в 8 бит', desk: true, run: async page => {
      const res = await page.evaluate(async () => { const bad = [], D0 = doc, keep = [TSLEEP.on, S.opacity, S.gradDither, S.gradMode, S.gradType, S.color, sel];
        const f16 = c => c.getContext('2d').getImageData(0, 0, c.width, c.height, { pixelFormat: 'rgba-float16' }).data;
        const same = (a, b, tol) => { if (a.length !== b.length) return 'размер'; let m = 0; for (let i = 0; i < a.length; i++){ const d = Math.abs(a[i] - b[i]); if (d > m) m = d; } return m <= tol ? '' : 'разница ' + m.toFixed(6); };
        // предумноженный вид (как холст хранит внутри): у почти прозрачного пикселя цвет без предумножения читается с ошибкой ×1/прозрачность
        const samePM = (a, b, tol) => { if (a.length !== b.length) return 'размер'; let m = 0; for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 4; k++){ const d = Math.abs((k < 3 ? a[i + k] * a[i + 3] : a[i + 3]) - (k < 3 ? b[i + k] * b[i + 3] : b[i + 3])); if (d > m) m = d; } return m <= tol ? '' : 'разница ' + m.toFixed(6); };
        const levels = (c, y) => { const d = f16(c), s = new Set(); for (let x = 0; x < c.width; x++) s.add(d[(y * c.width + x) * 4]); return s.size; };
        try {
          if (!F16_OK) { bad.push('в тестовом браузере нет float16-холста'); return bad; }
          createDoc(600, 400, '16 бит'); const D = doc; D.pristine = false;
          const bg = D.layers[0]; bg.ctx.fillStyle = 'rgb(18,18,28)'; bg.ctx.fillRect(0, 0, 600, 400); D.active = 1; const L = AL(); L.mask = newMask(L);
          const h0 = undoStack.length; docSetBits(16);
          if (D.bits !== 16) bad.push('режим не стал 16');
          if (!bg.canvas._f16 || !L.canvas._f16 || !L.mask.canvas._f16) bad.push('холсты не float16');
          undo(); if (D.bits === 16 || bg.canvas._f16) bad.push('отмена не вернула 8 бит'); redo(); if (D.bits !== 16 || !bg.canvas._f16) bad.push('повтор не вернул 16 бит');
          if (undoStack.length !== h0 + 1) bad.push('перевод режима — не один шаг истории');
          // градиент «Основной → прозрачный» на 5 % по тёмному фону: в 8 битах это ~8 ступенек
          Object.assign(S, { opacity: 0.05, gradDither: true, gradMode: 'fgtr', gradType: 'linear', color: '#ff6030' }); sel = null;
          const g0 = f16(L.canvas); gradApply({ x0: 0, y0: 60, x1: 600, y1: 60 });
          const flat = flatten(1); if (!flat._f16) bad.push('сведение не в 16 битах');
          const lv = levels(flat, 60); if (lv < 100) bad.push('на градиенте 5 % только ' + lv + ' уровней (в 16 битах должно быть сотни)');
          const g1 = f16(L.canvas); undo(); let e = same(f16(L.canvas), g0, 0); if (e) bad.push('отмена градиента не точная: ' + e); redo(); e = same(f16(L.canvas), g1, 0); if (e) bad.push('повтор градиента не точный: ' + e);
          // мазок по маске градиентом — маска тоже в 16 битах
          D.editMask = true; S.opacity = 0.04; gradApply({ x0: 0, y0: 0, x1: 600, y1: 0 }); D.editMask = false;
          { const d = f16(L.mask.canvas), s = new Set(); for (let x = 0; x < 600; x++) s.add(d[(60 * 600 + x) * 4 + 3]); if (s.size < 25) bad.push('маска 4 %: только ' + s.size + ' уровней'); }
          // мягкая кисть 3 % — движок мазка в 16 битах, отмена точная
          { const k = { tool: S.tool, flow: S.flow, hardness: S.hardness, toolSizes: S.toolSizes, pSize: S.pSize, pOpac: S.pOpac, smooth: S.smooth };
            fitView(); S.tool = 'brush'; S.color = '#78d28c'; S.opacity = 0.03; S.flow = 1; S.hardness = 0; S.toolSizes = { brush: 300 }; S.pSize = false; S.pOpac = false; S.smooth = 0; spriteKey = '';
            const b0 = f16(L.canvas); strokeBegin(toScr(150, 200)); for (let q = 0; q <= 15; q++) strokeMove(...toScr(150 + q * 20, 200), 1, null); strokeEnd(false);
            const d = f16(L.canvas), st = new Set(); for (let y = 0; y < 400; y++) st.add(d[(y * 600 + 300) * 4 + 3]);
            if (st.size < 40) bad.push('кисть 3 %: только ' + st.size + ' уровней прозрачности поперёк мазка');
            const b1 = f16(L.canvas); undo(); let r = same(f16(L.canvas), b0, 0); if (r) bad.push('отмена мазка не точная: ' + r); redo(); r = same(f16(L.canvas), b1, 0); if (r) bad.push('повтор мазка не точный: ' + r);
            Object.assign(S, k); spriteKey = ''; }
          // хранение: PNG 16 туда и обратно
          const keepPx = [f16(bg.canvas), f16(L.canvas), f16(L.mask.canvas)];
          await autosave(true); const id = D.id;
          const ok = await restore(id); if (!ok) bad.push('документ не открылся из хранилища');
          else { const R = doc; if (R.bits !== 16) bad.push('после открытия режим не 16');
            const c = [R.layers[0].canvas, R.layers[1].canvas, R.layers[1].mask && R.layers[1].mask.canvas];
            if (c.some(x => !x || !x._f16)) bad.push('после открытия холсты не float16');
            else c.forEach((x, i) => { const r = samePM(f16(x), keepPx[i], 1 / 4096); if (r) bad.push(['фон', 'слой', 'маска'][i] + ' после хранения: ' + r); }); }
          const R = doc;
          // сон вкладки бит в бит
          TSLEEP.on = true; const tR = TABS.list.find(t => t.doc === R), px0 = f16(R.layers[1].canvas);
          createDoc(100, 100, 'другой'); const tC = TABS.cur; tR.used = Date.now() - 60000;
          const n = await tabSleep(tR, true); if (n < 2) bad.push('16-битная вкладка не уснула');
          await tabSwitch(tR); e = same(f16(R.layers[1].canvas), px0, 0); if (e) bad.push('после сна не бит в бит: ' + e);
          await tabClose(tC);
          // экспорт: 8 бит с дизерингом — средняя яркость полосы та же, не ступеньки
          const c8 = to8(flatten(1)); if (c8._f16) bad.push('to8 оставил 16 бит');
          { const d8 = c8.getContext('2d').getImageData(0, 60, 600, 1).data, ff = f16(flatten(1)); let s8 = 0, sf = 0; for (let x = 400; x < 600; x++){ s8 += d8[x * 4]; sf += ff[(60 * 600 + x) * 4] * 255; }
            if (Math.abs(s8 - sf) / 200 > 0.35) bad.push('дизеринг сдвинул яркость: ' + (s8 / 200).toFixed(2) + ' против ' + (sf / 200).toFixed(2)); }
          const jb = await jpegBlob(flatten(1)); if (!jb || jb.size < 100) bad.push('JPEG из 16 бит не собрался');
          // PSD 16 бит: заголовок, туда и обратно — режим, слой, маска, сведение
          { const pb = psdBuffer(), bits = new DataView(pb).getUint16(22); if (bits !== 16) bad.push('PSD записан в ' + bits + ' бит, а не 16');
            const px = [f16(R.layers[1].canvas), f16(R.layers[1].mask.canvas), f16(flatten(1))], tR0 = TABS.cur;
            await openPsd(new File([pb], 'проба16.psd')); const P = doc;
            if (P.bits !== 16) bad.push('PSD 16 открылся не в 16 битах');
            else { const L1 = P.layers.find(x => x.name === R.layers[1].name);
              if (!L1 || !L1.mask) bad.push('после PSD нет слоя с маской'); else {
                let r = samePM(f16(L1.canvas), px[0], 1 / 4096); if (r) bad.push('слой после PSD 16: ' + r);
                r = samePM(f16(L1.mask.canvas), px[1], 1 / 4096); if (r) bad.push('маска после PSD 16: ' + r);
                r = samePM(f16(flatten(1)), px[2], 1 / 2048); if (r) bad.push('картинка после PSD 16: ' + r); } }
            const tP = TABS.list.find(t => t.doc === P); if (tP) await tabClose(tP); if (TABS.cur !== tR0) await tabSwitch(tR0); }
          // обратно в 8
          docSetBits(8); if (R.bits || R.layers[0].canvas._f16) bad.push('перевод в 8 бит не сработал');
          await tabClose(TABS.cur);
        } catch (e) { bad.push('ошибка: ' + e.message + ' ' + (e.stack || '').split('\n')[1]); }
        finally { [TSLEEP.on, S.opacity, S.gradDither, S.gradMode, S.gradType, S.color, sel] = keep; const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
        return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '16 бит: Гаусс, Резкость и Софт-фокус по очень прозрачному акценту — слой остаётся 16-битным, сотни уровней без шума, процессор = видеокарта, отмена точная', desk: true, run: async page => {
      const res = await page.evaluate(async () => { const bad = [], W = 900, H = 600;
        if (!F16_OK) return [];
        createDoc(W, H); docSetBits(16); const bg = doc.layers[0]; bg.ctx.fillStyle = 'rgb(46,45,43)'; bg.ctx.fillRect(0, 0, W, H);
        const L = newLayer('акцент'); doc.layers.push(L); doc.active = doc.layers.length - 1; layersChanged();
        if (!L.canvas._f16) return ['новый слой не 16-битный'];
        const x = L.ctx; x.globalAlpha = 0.03; x.fillStyle = 'rgb(120,210,140)'; for (let i = 0; i < 4; i++) { x.beginPath(); x.arc(250 + i * 90, 260 + i * 30, 130, 0, 7); x.fill(); } x.globalAlpha = 1;
        const px = () => L.ctx.getImageData(0, 0, W, H, { pixelFormat: 'rgba-float16' }).data;
        const b0 = Float32Array.from(px());
        const cases = [['blur', { r: 0.8 }], ['sharp', { amt: 0.9, r: 0.5, thr: 0 }], ['soft', { amt: 0.7, r: 0.4, glow: 0.8, temp: 0.75, tint: 0.4, sat: 0.3, vig: 0.6 }]];
        for (const [kind, t] of cases) {
          const got = [];
          for (const mode of (fglGet() ? [false, 'force'] : [false])) { FILT_GPU = mode; filtOpen(kind); Object.assign(filt.t, t); await filtApply(); FILT_GPU = true;
            if (!L.canvas._f16) bad.push(kind + ': слой стал 8-битным');
            got.push(Float32Array.from(px())); undo();
            const u = px(); let du = 0; for (let i = 0; i < u.length; i++) du = Math.max(du, Math.abs(u[i] - b0[i])); if (du > 0) bad.push(kind + ': отмена не точная (' + du + ')'); }
          if (got.length > 1) { let max = 0; for (let i = 3; i < got[0].length; i += 4) { const a0 = got[0][i], a1 = got[1][i]; max = Math.max(max, Math.abs(a0 - a1));
              for (let c = 1; c < 4; c++) max = Math.max(max, Math.abs(got[0][i - c] * a0 - got[1][i - c] * a1)); }
            if (max > 1.5 / 255) bad.push(kind + ': видеокарта и процессор расходятся до ' + (max * 255).toFixed(2) + ' уровня'); }
          if (kind === 'blur') { const d = got[0], lv = new Set(); let rough = 0, prev = null, prev2 = null;
            for (let X = 0; X < W; X++) { const a = d[(280 * W + X) * 4 + 3]; lv.add(a); if (prev2 !== null) rough = Math.max(rough, Math.abs(prev2 - 2 * prev + a)); prev2 = prev; prev = a; }
            if (lv.size < 150) bad.push('Гаусс: по строке всего ' + lv.size + ' уровней прозрачности (нужно ≥150)');
            if (rough > 0.4 / 255) bad.push('Гаусс: в 16 битах есть шум/ступеньки ' + (rough * 255).toFixed(3) + ' уровня'); }
        }
        docSetBits(8); return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '16 бит: корректирующий слой (Уровни ×6 по тёмному плавному фону) и режим «Линейный свет» на видеокарте — при сведении сотни уровней без ступенек; экран 16-битный с дизерингом; 8 бит — экран 8-битный', desk: true, run: async page => {
      const res = await page.evaluate(async () => { const bad = [], W = 900, H = 1300; // больше одной полосы чтения (1M точек)
        if (!F16_OK) return [];
        createDoc(W, H); docSetBits(16); const bg = doc.layers[0];
        { const g = bg.ctx.createLinearGradient(0, 0, W, 0); g.addColorStop(0, 'rgb(0,0,0)'); g.addColorStop(1, 'rgb(40,40,40)'); bg.ctx.fillStyle = g; bg.ctx.fillRect(0, 0, W, H); } bg.ctx.fillStyle = '#000'; bg.ctx.fillRect(0, 0, W, 50); // метка сверху: строки не должны перевернуться
        const A = newAdj('levels'); A.adj.rgb.highlightInput = 40; doc.layers.push(A); doc.active = doc.layers.length - 1; layersChanged();
        const row = (c, y) => { const d = ctx2(c).getImageData(0, y, W, 1, c._f16 ? { pixelFormat: 'rgba-float16' } : undefined).data, k = c._f16 ? 255 : 1, o = []; for (let x = 0; x < W; x++) o.push(d[x * 4 + 1] * k); return o; };
        const stat = v => { const lv = new Set(v.map(a => Math.round(a * 64))); let jump = 0; for (let i = 1; i < v.length; i++) jump = Math.max(jump, Math.abs(v[i] - v[i - 1])); return { lv: lv.size, jump }; };
        let f = flatten(1); if (!f._f16) bad.push('сведение 16-битного документа не 16-битное');
        if (Math.max(...row(f, 10)) > 0.5 || Math.max(...row(f, H - 10)) < 200) bad.push('сведение перевернуло или сдвинуло строки'); let s = stat(row(f, 1250)); if (s.lv < 600 || s.jump > 1.5) bad.push(`Уровни: ${s.lv} оттенков, скачок ${s.jump.toFixed(2)} уровня (нужно ≥600 и ≤1,5)`);
        if (Math.abs(row(f, 100)[W - 1] - 255) > 4) bad.push('Уровни: правый край не белый (' + row(f, 100)[W - 1].toFixed(1) + ')');
        // «Линейный свет» (считается на видеокарте) очень прозрачным слоем поверх
        A.visible = false; const L = newLayer('свет'); L.blend = 'linear-light'; L.opacity = 0.05; L.ctx.fillStyle = '#fff'; L.ctx.fillRect(0, 0, W, H); doc.layers.push(L); layersChanged();
        f = flatten(1); const v = row(f, 100), ref = row(bg.canvas, 100); let err = 0; for (let x = 0; x < W; x++) err = Math.max(err, Math.abs(v[x] - Math.min(255, ref[x] * 0.95 + 0.05 * Math.min(255, ref[x] + 255))));
        s = stat(v); if (s.lv < 600 || err > 0.6) bad.push(`Линейный свет: ${s.lv} оттенков, ошибка ${err.toFixed(2)} уровня (нужно ≥600 и ≤0,6)`);
        // экран
        A.visible = true; render(); if (!comp._f16) bad.push('экран 16-битного документа не 16-битный');
        const sv = ctx2(vc).getImageData(0, 0, vc.width, vc.height).data; if (!sv.some(x => x > 0)) bad.push('экран пустой');
        docSetBits(8); render(); if (comp._f16) bad.push('после «8 бит» экран остался 16-битным');
        return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: '16 бит: размытие маски — плавный край без шума и ступенек, маска остаётся 16-битной, отмена точная', desk: true, run: async page => {
      const res = await page.evaluate(async () => { const bad = [], W = 1200, H = 300;
        if (!F16_OK) return [];
        createDoc(W, H); docSetBits(16); sel = null; const L = newLayer('слой'); L.ctx.fillStyle = '#c87'; L.ctx.fillRect(0, 0, W, H); doc.layers.push(L); doc.active = doc.layers.length - 1;
        L.mask = newMask(L); const mx = ctx2(L.mask.canvas); mx.clearRect(0, 0, W, H); mx.fillStyle = '#fff'; mx.fillRect(0, 0, W / 2, H); layersChanged();
        if (!L.mask.canvas._f16) return ['маска не 16-битная'];
        const rd = () => mx.getImageData(0, 0, W, H, { pixelFormat: 'rgba-float16' }).data, b0 = Float32Array.from(rd());
        maskBlurOpen(); if (!mblur) return ['окно размытия маски не открылось']; mblur.px = 200; maskBlurApply();
        if (!L.mask.canvas._f16) bad.push('маска стала 8-битной');
        const d = rd(), lv = new Set(); let rough = 0, mono = true, p2 = null, p1 = null;
        for (let x = 0; x < W; x++) { const a = d[(150 * W + x) * 4 + 3]; lv.add(a); if (p1 !== null && a > p1 + 1e-6) mono = false; if (p2 !== null) rough = Math.max(rough, Math.abs(p2 - 2 * p1 + a)); p2 = p1; p1 = a; }
        if (lv.size < 300) bad.push('по строке ' + lv.size + ' уровней маски (нужно ≥300)');
        if (!mono) bad.push('край маски не монотонный — шум');
        if (rough > 0.3 / 255) bad.push('ступеньки/шум ' + (rough * 255).toFixed(3) + ' уровня');
        undo(); const u = rd(); let du = 0; for (let i = 0; i < u.length; i++) du = Math.max(du, Math.abs(u[i] - b0[i])); if (du > 0) bad.push('отмена не точная (' + du + ')');
        docSetBits(8); return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
  { name: 'PSD 16 бит на айпаде: открывается 8-битным документом, картинка та же (±1 уровень)', desk: false, run: async page => {
      const res = await page.evaluate(async () => { const bad = [], D0 = doc;
        try { if (!F16_OK) return bad;
          createDoc(200, 100, '16 на айпаде'); const D = doc; D.bits = 16; D.layers = [newLayer('Фон', true), newLayer('Слой')]; D.active = 1;
          const g = D.layers[1].ctx.createLinearGradient(0, 0, 200, 0); g.addColorStop(0, 'rgba(40,120,250,0)'); g.addColorStop(1, 'rgba(40,120,250,0.8)'); D.layers[1].ctx.fillStyle = g; D.layers[1].ctx.fillRect(0, 0, 200, 100);
          const ref = to8(flatten(1)).getContext('2d').getImageData(0, 0, 200, 100).data, pb = psdBuffer(); D.bits = undefined;
          await openPsd(new File([pb], 'с ПК.psd')); const P = doc;
          if (P.bits) bad.push('на айпаде открылся 16-битным'); if (P.layers.some(L => L.canvas && L.canvas._f16)) bad.push('на айпаде холсты float16');
          const d = flatten(1).getContext('2d').getImageData(0, 0, 200, 100).data; let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i] - ref[i])); if (m > 2) bad.push('картинка другая, разница ' + m);
          for (const t of TABS.list.filter(t => t.doc === P || t.doc === D)) await tabClose(t);
        } catch (e) { bad.push('ошибка: ' + e.message); }
        finally { const t0 = TABS.list.find(t => t.doc === D0); if (t0 && TABS.cur !== t0) await tabSwitch(t0); }
        return bad; });
      check(!res.length, res.join(' ‖ '));
  }},
];

module.exports = steps;

if (require.main === module) (async () => {
  const args = process.argv.slice(2);
  let only = null; const oi = args.indexOf('--only'); if (oi >= 0) { only = (args[oi + 1] || '').toLowerCase(); args.splice(oi, 2); }
  const names = args.length ? args.filter(a => PROFILES[a]) : Object.keys(PROFILES);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const all = [];
  for (const n of names) all.push(await runSteps(browser, n, steps, only));
  await browser.close();
  process.exit(report(all) ? 1 : 0);
})();
