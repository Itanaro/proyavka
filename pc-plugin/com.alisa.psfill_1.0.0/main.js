// «Заливка для Проявки» — родная генеративная заливка Фотошопа по заданию из Проявки.
// Проявка → мост на этом ПК (bridge.py) → эта панель забирает задание по http://127.0.0.1:7862 →
// новый документ: кусок кадра + выделение → Generative Fill (batchPlay syntheticFill) → картинка обратно в мост.
// Модель и настройки заливки панель берёт из последней ручной заливки в Фотошопе (если «Запоминать» включено),
// иначе — набор по умолчанию.
const { app, core, action, imaging } = require("photoshop");
const { batchPlay } = action;
const VER = "1.2.4";
const BASE = "http://127.0.0.1:7862/psfill";
const SRGB = "sRGB IEC61966-2.1";

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let busy = false, ours = false, spyUntil = 0;

function status(t, st) { $("status").textContent = t; $("dot").className = "dot " + (st || ""); }
function log(t) {
  const d = document.createElement("div"), L = $("log");
  d.textContent = new Date().toTimeString().slice(0, 5) + "  " + t;
  L.insertBefore(d, L.firstChild);
  while (L.children.length > 40) L.removeChild(L.lastChild);
}
function post(path, obj) {
  return fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj || {}) });
}
function short(o, n) { try { const s = JSON.stringify(o); return s.length > n ? s.slice(0, n) + "…" : s; } catch (e) { return String(o); } }

// ---------- настройки панели ----------
const LS = { tpl: "psfill.tpl", keep: "psfill.keep", spy: "psfill.spy" };
let tpl = null;
try { tpl = JSON.parse(localStorage.getItem(LS.tpl) || "null"); } catch (e) { tpl = null; }
function showTpl() {
  const s = tpl && (tpl.serviceVersion || (tpl.serviceID ? tpl.serviceID : "")) || "";
  $("tpl").textContent = tpl ? "как в ручной заливке" + (s ? " (" + s + ")" : "") : "по умолчанию (Firefly)";
}
$("keep").checked = localStorage.getItem(LS.keep) === "1";
$("spy").checked = localStorage.getItem(LS.spy) !== "0";
$("keep").addEventListener("change", () => localStorage.setItem(LS.keep, $("keep").checked ? "1" : "0"));
$("spy").addEventListener("change", () => localStorage.setItem(LS.spy, $("spy").checked ? "1" : "0"));
showTpl();

// ---------- запись событий: какую заливку Фотошоп делает руками, как переключаются варианты ----------
function onEvent(name, desc) {
  try {
    const gen = /synth|generat|fill|variation|firefly|clio/i.test(name + " " + short(desc, 4000));
    if (!$("spy").checked) return;
    if (name === "syntheticFill" && !ours) {
      tpl = JSON.parse(JSON.stringify(desc)); delete tpl._isCommand;
      localStorage.setItem(LS.tpl, JSON.stringify(tpl)); showTpl();
      log("запомнила ручную заливку: " + (tpl.serviceVersion || tpl.serviceID || "модель Фотошопа"));
      spyUntil = Date.now() + 120000; // следующие 2 минуты пишем всё — поймать переключение вариантов
    }
    if (gen || Date.now() < spyUntil || ours)
      post("/spy/x", { t: new Date().toISOString(), name, ours, desc }).catch(() => {});
  } catch (e) { /* молча */ }
}
(async () => {
  try { await action.addNotificationListener(["all"], onEvent); }
  catch (e) {
    try { await action.addNotificationListener(["syntheticFill", "set", "select", "make", "delete", "show", "hide"], onEvent); } catch (e2) { log("не слышу события Фотошопа: " + e2.message); }
  }
})();

// ---------- запрос заливки ----------
const DEFAULT_FILL = {
  _obj: "syntheticFill",
  _target: [{ _ref: "document", _enum: "ordinal", _value: "targetEnum" }],
  serviceID: "clio",
  workflowType: { _enum: "genWorkflow", _value: "in_painting" },
  serviceOptionsList: {
    clio: {
      _obj: "clio", gi_PROMPT: "", gi_MODE: "tinp", gi_SEED: -1, gi_NUM_STEPS: -1, gi_GUIDANCE: 6, gi_SIMILARITY: 0,
      gi_CROP: false, gi_DILATE: false, gi_CONTENT_PRESERVE: 0, gi_ENABLE_PROMPT_FILTER: true, dualCrop: true
    }
  }
};
function fillDesc(base, prompt, docID, layerID) {
  const d = JSON.parse(JSON.stringify(base));
  const walk = o => {
    if (!o || typeof o !== "object") return;
    for (const k of Object.keys(o)) {
      if ((k === "prompt" || k === "gi_PROMPT") && typeof o[k] === "string") o[k] = prompt;
      else if (k === "gi_SEED") o[k] = -1;
      else walk(o[k]);
    }
  };
  walk(d);
  d.prompt = prompt; d.documentID = docID; d.layerID = layerID;
  d._target = [{ _ref: "document", _enum: "ordinal", _value: "targetEnum" }];
  delete d._isCommand;
  d._options = { dialogOptions: "silent" };
  return d;
}
const errOf = r => (r && r[0] && r[0]._obj === "error") ? (r[0].message || ("код " + r[0].result)) : "";

async function putRGB(docID, layerID, buf, W, H) {
  const id = await imaging.createImageDataFromBuffer(buf, { width: W, height: H, components: 3, chunky: true, colorSpace: "RGB", colorProfile: SRGB });
  try { await imaging.putPixels({ documentID: docID, layerID, imageData: id, replace: true }); }
  finally { try { id.dispose(); } catch (e) { /* ignore */ } }
}
// новый обычный слой; id и тип — у самого Фотошопа (не из DOM-кэша)
async function newPixelLayer(name) {
  await batchPlay([{ _obj: "make", _target: [{ _ref: "layer" }], using: { _obj: "layer", name } }], {});
  const g = await batchPlay([{ _obj: "get", _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }], _options: { dialogOptions: "silent" } }], {});
  const d = g && g[0] || {};
  if (d.layerKind !== undefined && d.layerKind !== 1) {
    post("/spy/x", { t: new Date().toISOString(), name: "_badLayer", desc: { layerKind: d.layerKind, name: d.name, layerID: d.layerID, artboardEnabled: d.artboardEnabled } }).catch(() => {});
    throw new Error("слой «" + name + "» вышел не обычным (тип " + d.layerKind + ")");
  }
  return d.layerID;
}
async function jobState(job, msg) {
  try { const r = await post("/state/" + job.id, { msg }); const j = await r.json(); return j.state; } catch (e) { return "work"; }
}

// 1.2.4 (10.12): Фотошоп иногда молча не пускает плагин работать (висит невидимое окно) — задание висело без конца,
// а пульт не мог закрыть Фотошоп. Теперь каждый шаг ждём не дольше срока: не уложился — ошибка уходит в Проявку, плагин свободен.
const HANG = "Фотошоп не отвечает — похоже, в нём открыто окно. Нажми в пульте «показать» и посмотри (или выключи и включи Фотошоп тумблером)";
function within(p, ms, what) {
  let t; const to = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(what + ": " + HANG)), ms); });
  return Promise.race([p, to]).finally(() => clearTimeout(t));
}
const crumb = (job, what) => post("/spy/" + job.id, { t: new Date().toISOString(), name: "_step", desc: what }).catch(() => {});
async function runJob(job) {
  busy = true; const t0 = Date.now();
  status("заливаю: " + (job.prompt ? "«" + job.prompt.slice(0, 30) + "»" : "без слов"), "work");
  log("задание " + job.w + "×" + job.h + (job.prompt ? " «" + job.prompt.slice(0, 40) + "»" : " (без слов)"));
  const W = job.w, H = job.h; crumb(job, "взяла задание (плагин " + VER + ")");
  let doc = null, prevID = null, layerCount = 0, picID = 0;
  try {
    const rgb = new Uint8Array(await (await fetch(BASE + "/img/" + job.id)).arrayBuffer());
    const mask = new Uint8Array(await (await fetch(BASE + "/mask/" + job.id)).arrayBuffer());
    if (rgb.length !== W * H * 3 || mask.length !== W * H) throw new Error("картинка пришла не целиком");
    const m3 = new Uint8Array(W * H * 3);
    for (let i = 0, j = 0; i < mask.length; i++, j += 3) m3[j] = m3[j + 1] = m3[j + 2] = mask[i];
    try { prevID = app.activeDocument ? app.activeDocument.id : null; } catch (e) { prevID = null; }

    crumb(job, "картинка и маска получены");
    // 1) документ с куском кадра и выделением (1.0.1: без монтажных областей, id слоя — из самого Фотошопа)
    let step = "";
    await within(core.executeAsModal(async () => {
      try {
        step = "новый документ";
        let r = await batchPlay([{ _obj: "make", new: { _obj: "document", name: "Проявка — заливка", artboard: false, autoPromoteBackgroundLayer: false,
          mode: { _class: "RGBColorMode" }, width: { _unit: "distanceUnit", _value: W }, height: { _unit: "distanceUnit", _value: H },
          resolution: { _unit: "densityUnit", _value: 72 }, pixelScaleFactor: 1, fill: { _enum: "fill", _value: "white" }, depth: 8, profile: SRGB },
          _options: { dialogOptions: "dontDisplay" } }], {});
        if (errOf(r)) {
          log("документ batchPlay: " + errOf(r) + " — пробую по-другому");
          await app.documents.add({ width: W, height: H, resolution: 72, mode: "RGBColorMode", fill: "white", name: "Проявка — заливка" });
        }
        doc = app.activeDocument;
        if (doc.width !== W || doc.height !== H) log("размер документа " + doc.width + "×" + doc.height + " вместо " + W + "×" + H);
        picID = await newPixelLayer("кадр");
        step = "картинка в слой";
        await putRGB(doc.id, picID, rgb, W, H);
        // выделение = яркость маски: временный слой с маской сверху, Ctrl+клик по RGB, слой удаляем
        step = "слой маски";
        const mID = await newPixelLayer("маска");
        await putRGB(doc.id, mID, m3, W, H);
        step = "выделение";
        await batchPlay([{ _obj: "set", _target: [{ _ref: "channel", _property: "selection" }], to: { _ref: "channel", _enum: "channel", _value: "RGB" } }], {});
        await batchPlay([{ _obj: "delete", _target: [{ _ref: "layer", _id: mID }] }], {});
        await batchPlay([{ _obj: "select", _target: [{ _ref: "layer", _id: picID }], makeVisible: false }], {});
        layerCount = doc.layers.length;
      } catch (e) { throw new Error(step + ": " + (e && e.message || e)); }
    }, { commandName: "Заливка для Проявки: кадр" }), 90000, "кадр не лёг за 90 с");
    crumb(job, "кадр и выделение готовы, запускаю заливку");

    if (await jobState(job, "Фотошоп: генеративная заливка…") === "cancel") throw new Error("cancel");

    // 2) сама заливка (модель — как в последней ручной, иначе по умолчанию)
    let used = tpl ? "ручная" : "по умолчанию", err = "";
    await within(core.executeAsModal(async () => {
      ours = true;
      try {
        let r = await batchPlay([fillDesc(tpl || DEFAULT_FILL, job.prompt, doc.id, picID)], {});
        err = errOf(r);
        if (err && tpl) { // запомненная не прошла — пробуем по умолчанию
          log("запомненная заливка не прошла (" + err + "), пробую по умолчанию");
          r = await batchPlay([fillDesc(DEFAULT_FILL, job.prompt, doc.id, picID)], {}); err = errOf(r); used = "по умолчанию";
        }
        post("/spy/" + job.id, { t: new Date().toISOString(), name: "_ourFillResult", used, result: r }).catch(() => {});
      } finally { ours = false; }
    }, { commandName: "Заливка для Проявки: генерация" }), 240000, "заливка не ответила за 4 минуты");
    if (err) throw new Error("Фотошоп: " + err);
    crumb(job, "заливка ответила, жду слой; слоёв " + doc.layers.length + " (было " + layerCount + ")");

    // 3) ждём, пока появится слой с заливкой (Фотошоп может досчитывать уже после ответа)
    // обычно слой уже есть, когда заливка ответила. Нет — значит, Фотошоп молча отказал (так бывает, когда он хочет показать
    // своё окно: вход в Adobe, условия, кредиты — а мы просим без окон). Долго не ждём.
    const silentNo = doc.layers.length <= layerCount;
    const tEnd = Date.now() + (silentNo ? 12000 : 180000); let tAsk = Date.now();
    while (doc.layers.length <= layerCount && Date.now() < tEnd) {
      await sleep(500);
      if (Date.now() - tAsk > 4000) {
        tAsk = Date.now();
        if (await jobState(job, "Фотошоп: генеративная заливка… " + Math.round((Date.now() - t0) / 1000) + " с") === "cancel") throw new Error("cancel");
      }
    }
    if (doc.layers.length <= layerCount) throw new Error(silentNo
      ? "Фотошоп ничего не сгенерировал — наверное, ждёт ответа в своём окне (вход в Adobe, условия, кредиты). Нажми в пульте «показать» и посмотри"
      : "заливка не появилась за 3 минуты");
    crumb(job, "слой появился через " + Math.round((Date.now() - t0) / 1000) + " с");

    // 4) варианты: Фотошоп держит их внутри слоя генерации (смарт-объект generative.psb). Открываем его содержимое
    //    и забираем каждый слой-вариант со своим местом в кадре; не вышло — сведённая картинка (тот вариант, что виден).
    const outs = []; const R = job.rect || [0, 0, W, H];
    const grab = async (docID, layerID) => {
      const o = { documentID: docID, componentSize: 8, colorSpace: "RGB", colorProfile: SRGB };
      if (layerID) o.layerID = layerID; else { o.applyAlpha = true; o.sourceBounds = { left: R[0], top: R[1], right: R[0] + R[2], bottom: R[1] + R[3] }; }
      const px = await imaging.getPixels(o), id = px.imageData, sb = px.sourceBounds || { left: 0, top: 0 };
      const data = await id.getData({ chunky: true }); const res = { data, w: id.width, h: id.height, c: id.components, x: sb.left || 0, y: sb.top || 0 };
      try { id.dispose(); } catch (e) { /* ignore */ }
      return res;
    };
    await within(core.executeAsModal(async () => {
      let d = null;
      try {
        const g = await batchPlay([{ _obj: "get", _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }], _options: { dialogOptions: "silent" } }], {});
        d = g && g[0];
      } catch (e) { d = null; }
      post("/spy/" + job.id, { t: new Date().toISOString(), name: "_genLayer", desc: d }).catch(() => {}); // ищем, где Фотошоп держит варианты
      const tf = d && d.smartObjectMore && d.smartObjectMore.transform;
      if (d && d.smartObject && tf && tf.length === 8) {
        const xs = [tf[0], tf[2], tf[4], tf[6]], ys = [tf[1], tf[3], tf[5], tf[7]];
        const fx = Math.round(Math.min(...xs)), fy = Math.round(Math.min(...ys)), fw = Math.round(Math.max(...xs)) - fx, fh = Math.round(Math.max(...ys)) - fy;
        let sd = null;
        try {
          // а) что внутри слоя генерации — по JSON документа (способ с форума разработчиков Adobe, авг. 2025)
          try {
            const jr = await batchPlay([{ _obj: "get", _target: [{ _property: "json" }, { _ref: "document", _id: doc.id }], layerID: d.layerID,
              expandSmartObjects: true, layerInfo: true, _options: { dialogOptions: "silent" } }], {});
            const js = jr && jr[0] && jr[0].json ? JSON.parse(jr[0].json) : null;
            const L = js && js.layers && js.layers.find(l => l.id === d.layerID) || (js && js.layers && js.layers[0]);
            post("/spy/" + job.id, { t: new Date().toISOString(), name: "_genJson", desc: L || { raw: short(jr, 3000) } }).catch(() => {});
          } catch (e) { post("/spy/" + job.id, { t: new Date().toISOString(), name: "_genJson", desc: { error: String(e && e.message || e) } }).catch(() => {}); }
          // б) открыть содержимое; ФШ 2027 на слое генерации это не даёт — тогда «Экспортировать содержимое» во временный файл и открыть его
          crumb(job, "открываю содержимое слоя");
          // silent: при отказе Фотошоп не показывает окно ошибки (оно вытаскивало его вперёд и стопорило задание)
          let er = errOf(await batchPlay([{ _obj: "placedLayerEditContents", _options: { dialogOptions: "silent" } }], {}));
          if (er) {
            crumb(job, "редактировать нельзя (" + er + "), экспортирую содержимое");
            const lfs = require("uxp").storage.localFileSystem;
            const tmp = await lfs.getTemporaryFolder(); const f = await tmp.createFile("psfill-generative.psb", { overwrite: true });
            er = errOf(await batchPlay([{ _obj: "placedLayerExportContents", null: { _path: lfs.createSessionToken(f), _kind: "local" }, _options: { dialogOptions: "silent" } }], {}));
            if (er) {
              // в) «Смарт-объекты → Преобразовать в слои»: содержимое ложится группой прямо в наш временный документ
              crumb(job, "экспорт нельзя (" + er + "), преобразую в слои");
              const before = new Set(); const all = ls => { for (const l of ls) { before.add(l.id); if (l.layers) all(l.layers); } }; all(doc.layers);
              const er2 = errOf(await batchPlay([{ _obj: "placedLayerConvertToLayers", _options: { dialogOptions: "silent" } }], {}));
              if (er2) throw new Error("и в слои не преобразовался: " + er2);
              const fresh = []; const walk2 = ls => { for (const l of ls) { if (l.layers && l.layers.length) walk2(l.layers); else if (!before.has(l.id)) fresh.push(l); } }; walk2(doc.layers);
              post("/spy/" + job.id, { t: new Date().toISOString(), name: "_convLayers", desc: fresh.map(l => ({ id: l.id, name: l.name, kind: l.kind, visible: l.visible, b: l.bounds && [l.bounds.left, l.bounds.top, l.bounds.right, l.bounds.bottom] })) }).catch(() => {});
              crumb(job, "преобразован, слоёв " + fresh.length);
              for (const l of fresh) {
                if (outs.length >= 4) break;
                try { const v = await grab(doc.id, l.id); if (v.w && v.h) outs.push(Object.assign(v, { name: l.name })); }
                catch (e) { log("вариант «" + l.name + "» не взяла: " + e.message); }
              }
              throw "converted"; // варианты уже в doc-координатах; дальше — общий хвост (меньше двух — сведённое)
            }
            crumb(job, "экспорт готов, открываю");
            await app.open(f);
          }
          crumb(job, "содержимое открыто");
          sd = app.activeDocument;
          if (!sd || sd.id === doc.id) throw new Error("содержимое не открылось");
          const flat = [], walk = ls => { for (const l of ls) { if (l.layers && l.layers.length) walk(l.layers); else flat.push(l); } };
          walk(sd.layers);
          post("/spy/" + job.id, { t: new Date().toISOString(), name: "_psbLayers", desc: { w: sd.width, h: sd.height, frame: [fx, fy, fw, fh], layers: flat.map(l => ({ id: l.id, name: l.name, kind: l.kind, visible: l.visible, b: l.bounds && [l.bounds.left, l.bounds.top, l.bounds.right, l.bounds.bottom] })) } }).catch(() => {});
          const kx = fw / sd.width, ky = fh / sd.height;
          for (const l of flat) {
            if (outs.length >= 4) break;
            try {
              const v = await grab(sd.id, l.id);
              if (!v.w || !v.h) continue;
              outs.push(Object.assign(v, { x: Math.round(fx + v.x * kx), y: Math.round(fy + v.y * ky), tw: Math.round(v.w * kx), th: Math.round(v.h * ky), name: l.name }));
            } catch (e) { log("вариант «" + l.name + "» не взяла: " + e.message); }
          }
        } catch (e) { if (e !== "converted") { log("варианты внутри слоя: " + (e && e.message || e)); crumb(job, "варианты не достались: " + (e && e.message || e)); } }
        finally { if (sd && sd.id !== doc.id) { try { await sd.closeWithoutSaving(); } catch (e) { /* ignore */ } } }
      } else post("/spy/" + job.id, { t: new Date().toISOString(), name: "_ourLayer", desc: d }).catch(() => {});
      if (outs.length < 2) { outs.length = 0; outs.push(await grab(doc.id, 0)); } // один слой внутри — значит, вариант один: берём, как видно
    }, { commandName: "Заливка для Проявки: результат" }), 120000, "варианты не забрала за 2 минуты");

    for (const o of outs) {
      const body = o.data.buffer.slice(o.data.byteOffset, o.data.byteOffset + o.data.byteLength);
      const q = "?w=" + o.w + "&h=" + o.h + "&c=" + o.c + "&x=" + o.x + "&y=" + o.y + (o.tw ? "&tw=" + o.tw + "&th=" + o.th : "");
      const r = await fetch(BASE + "/put/" + job.id + q, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
      if (!r.ok) throw new Error("мост не принял картинку: " + r.status + " " + (await r.text()).slice(0, 120));
    }
    used += ", вариантов " + outs.length;
    await post("/done/" + job.id, {});
    log("готово за " + Math.round((Date.now() - t0) / 1000) + " с (" + used + ")");
  } catch (e) {
    const msg = e && e.message === "cancel" ? "остановлено в Проявке" : (e && e.message || String(e));
    log("не вышло: " + msg); crumb(job, "ошибка: " + msg);
    await post("/fail/" + job.id, { error: msg }).catch(() => {});
  } finally {
    if (doc && !$("keep").checked) {
      try {
        await within(core.executeAsModal(async () => {
          await doc.closeWithoutSaving();
          if (prevID) { const pd = app.documents.find(d => d.id === prevID); if (pd) app.activeDocument = pd; }
        }, { commandName: "Заливка для Проявки: закрыть" }), 30000, "документ не закрылся за 30 с");
      } catch (e) { log("не закрыла документ: " + e.message); }
    }
    busy = false;
  }
}

// ---------- связь с мостом: долгий опрос ----------
// перед выключением Фотошопа (пульт): закрыть все документы без сохранения — иначе Фотошоп спросит
// «Сохранить?», пульт закроет его силой, а при следующем запуске всплывёт «восстановленный» документ с окнами
async function closeAll() {
  try {
    await within(core.executeAsModal(async () => {
      for (const d of [...app.documents]) { try { await d.closeWithoutSaving(); } catch (e) { /* ignore */ } }
    }, { commandName: "Заливка для Проявки: закрыть документы" }), 30000, "документы не закрылись за 30 с");
    log("закрыла документы перед выключением");
  } catch (e) { log("не закрыла документы: " + e.message); }
}
async function loop() {
  let fails = 0;
  for (;;) {
    try {
      if (fails) { const h = await fetch(BASE + "/hello?v=" + VER); if (!h.ok) throw new Error("HTTP " + h.status); }
      status("на связи — жду задание из Проявки", "on");
      const r = await fetch(BASE + "/next?wait=20");
      if (fails) { log("мост на связи"); fails = 0; }
      if (r.status === 200) {
        const job = await r.json();
        if (job.closeAll) await closeAll(); else await runJob(job);
      }
      else if (r.status !== 204) await sleep(2000);
    } catch (e) {
      if (!fails) log("нет связи с мостом Проявки: " + e.message);
      fails++;
      status("нет связи с мостом Проявки — он запущен?", "off");
      await sleep(Math.min(15000, 2000 * fails));
    }
  }
}
// 1.2.4: плагин загружается раньше, чем Фотошоп до конца запустился; задание, взятое в эти секунды, зависало.
// Первые 15 с мосту не отвечаем — Проявка в это время честно скажет «Фотошоп не на связи».
// 1.2.4: окно «Несоответствие внедрённого профиля» (документ sRGB, рабочее пространство Adobe RGB) молча вешало плагин.
// Отключаем этот вопрос в «Настройках цвета» Фотошопа-движка: документы просто открываются со своим профилем (это и был ответ по умолчанию).
async function quietColor() {
  try {
    await within(core.executeAsModal(async () => {
      await batchPlay([{ _obj: "set", _target: [{ _ref: "property", _property: "colorSettings" }, { _ref: "application", _enum: "ordinal", _value: "targetEnum" }],
        to: { _obj: "colorSettings", askMismatchOpening: false, askMismatchPasting: false, askMissing: false }, _options: { dialogOptions: "silent" } }], {});
      // восстановленные после принудительного закрытия временные документы заливки — закрыть без сохранения
      for (const d of [...app.documents]) { if (/Проявка — заливка/.test(d.title || d.name || "")) { try { await d.closeWithoutSaving(); log("закрыла восстановленный «" + (d.title || d.name) + "»"); } catch (e) { /* ignore */ } } }
    }, { commandName: "Заливка для Проявки: без вопросов о профиле" }), 20000, "настройки цвета");
    log("вопросы о несовпадении профиля выключены");
  } catch (e) { log("настройки цвета не поменяла: " + (e && e.message || e)); }
}
setTimeout(async () => { await quietColor(); fetch(BASE + "/hello?v=" + VER).catch(() => {}); loop(); }, 15000);
status("Фотошоп запускается — через 15 с беру задания", "work");
