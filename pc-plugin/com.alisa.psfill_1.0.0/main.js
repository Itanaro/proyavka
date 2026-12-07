// «Заливка для Проявки» — родная генеративная заливка Фотошопа по заданию из Проявки.
// Проявка → мост на этом ПК (bridge.py) → эта панель забирает задание по http://127.0.0.1:7862 →
// новый документ: кусок кадра + выделение → Generative Fill (batchPlay syntheticFill) → картинка обратно в мост.
// Модель и настройки заливки панель берёт из последней ручной заливки в Фотошопе (если «Запоминать» включено),
// иначе — набор по умолчанию.
const { app, core, action, imaging } = require("photoshop");
const { batchPlay } = action;
const VER = "1.0.1";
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
  d._options = { dialogOptions: "dontDisplay" };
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
  const g = await batchPlay([{ _obj: "get", _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }], _options: { dialogOptions: "dontDisplay" } }], {});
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

async function runJob(job) {
  busy = true; const t0 = Date.now();
  status("заливаю: " + (job.prompt ? "«" + job.prompt.slice(0, 30) + "»" : "без слов"), "work");
  log("задание " + job.w + "×" + job.h + (job.prompt ? " «" + job.prompt.slice(0, 40) + "»" : " (без слов)"));
  const W = job.w, H = job.h;
  let doc = null, prevID = null, layerCount = 0, picID = 0;
  try {
    const rgb = new Uint8Array(await (await fetch(BASE + "/img/" + job.id)).arrayBuffer());
    const mask = new Uint8Array(await (await fetch(BASE + "/mask/" + job.id)).arrayBuffer());
    if (rgb.length !== W * H * 3 || mask.length !== W * H) throw new Error("картинка пришла не целиком");
    const m3 = new Uint8Array(W * H * 3);
    for (let i = 0, j = 0; i < mask.length; i++, j += 3) m3[j] = m3[j + 1] = m3[j + 2] = mask[i];
    try { prevID = app.activeDocument ? app.activeDocument.id : null; } catch (e) { prevID = null; }

    // 1) документ с куском кадра и выделением (1.0.1: без монтажных областей, id слоя — из самого Фотошопа)
    let step = "";
    await core.executeAsModal(async () => {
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
    }, { commandName: "Заливка для Проявки: кадр" });

    if (await jobState(job, "Фотошоп: генеративная заливка…") === "cancel") throw new Error("cancel");

    // 2) сама заливка (модель — как в последней ручной, иначе по умолчанию)
    let used = tpl ? "ручная" : "по умолчанию", err = "";
    await core.executeAsModal(async () => {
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
    }, { commandName: "Заливка для Проявки: генерация" });
    if (err) throw new Error("Фотошоп: " + err);

    // 3) ждём, пока появится слой с заливкой (Фотошоп может досчитывать уже после ответа)
    const tEnd = Date.now() + 180000; let tAsk = Date.now();
    while (doc.layers.length <= layerCount && Date.now() < tEnd) {
      await sleep(500);
      if (Date.now() - tAsk > 4000) {
        tAsk = Date.now();
        if (await jobState(job, "Фотошоп: генеративная заливка… " + Math.round((Date.now() - t0) / 1000) + " с") === "cancel") throw new Error("cancel");
      }
    }
    if (doc.layers.length <= layerCount) throw new Error("заливка не появилась за 3 минуты");

    // 4) забираем картинку (сведённую, в sRGB) и описание слоя — для настройки вариантов
    let out = null;
    await core.executeAsModal(async () => {
      try {
        const gl = doc.activeLayers[0];
        const d = await batchPlay([{ _obj: "get", _target: [{ _ref: "layer", _id: gl.id }], _options: { dialogOptions: "dontDisplay" } }], {});
        post("/spy/" + job.id, { t: new Date().toISOString(), name: "_ourLayer", layerName: gl.name, desc: d && d[0] }).catch(() => {});
      } catch (e) { /* только для настройки */ }
      const px = await imaging.getPixels({ documentID: doc.id, componentSize: 8, colorSpace: "RGB", colorProfile: SRGB, applyAlpha: true });
      const id = px.imageData;
      out = { data: await id.getData({ chunky: true }), w: id.width, h: id.height, c: id.components };
      try { id.dispose(); } catch (e) { /* ignore */ }
    }, { commandName: "Заливка для Проявки: результат" });

    const body = out.data.buffer.slice(out.data.byteOffset, out.data.byteOffset + out.data.byteLength);
    const r = await fetch(BASE + "/put/" + job.id + "?w=" + out.w + "&h=" + out.h + "&c=" + out.c, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
    if (!r.ok) throw new Error("мост не принял картинку: " + r.status);
    await post("/done/" + job.id, {});
    log("готово за " + Math.round((Date.now() - t0) / 1000) + " с (" + used + ")");
  } catch (e) {
    const msg = e && e.message === "cancel" ? "остановлено в Проявке" : (e && e.message || String(e));
    log("не вышло: " + msg);
    await post("/fail/" + job.id, { error: msg }).catch(() => {});
  } finally {
    if (doc && !$("keep").checked) {
      try {
        await core.executeAsModal(async () => {
          await doc.closeWithoutSaving();
          if (prevID) { const pd = app.documents.find(d => d.id === prevID); if (pd) app.activeDocument = pd; }
        }, { commandName: "Заливка для Проявки: закрыть" });
      } catch (e) { log("не закрыла документ: " + e.message); }
    }
    busy = false;
  }
}

// ---------- связь с мостом: долгий опрос ----------
async function loop() {
  let fails = 0;
  for (;;) {
    try {
      if (fails) { const h = await fetch(BASE + "/hello?v=" + VER); if (!h.ok) throw new Error("HTTP " + h.status); }
      status("на связи — жду задание из Проявки", "on");
      const r = await fetch(BASE + "/next?wait=20");
      if (fails) { log("мост на связи"); fails = 0; }
      if (r.status === 200) await runJob(await r.json());
      else if (r.status !== 204) await sleep(2000);
    } catch (e) {
      if (!fails) log("нет связи с мостом Проявки: " + e.message);
      fails++;
      status("нет связи с мостом Проявки — он запущен?", "off");
      await sleep(Math.min(15000, 2000 * fails));
    }
  }
}
fetch(BASE + "/hello?v=" + VER).catch(() => {});
loop();
