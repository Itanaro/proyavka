# Карта кода Проявки

С №217 редактор разложен по файлам (раньше всё было в одном `index.html`). Сборки нет: это обычные
файлы, браузер грузит их по порядку, общие переменные и функции — глобальные, как и раньше.
Номеров строк здесь нет, они плывут с каждой правкой. Вместо них — **заголовки разделов**: в коде они
стоят как `/* ============ заголовок ============ */`. Точное место (файл и строку) даёт скрипт:

```
python3 tools/map.py              # все разделы всех файлов с номерами строк
python3 tools/map.py -f           # плюс функции каждого раздела
python3 tools/map.py smart        # только то, где встречается «smart»
python3 tools/map.py градиент     # русское название само переводится в имя из кода (grad)
```

Имена функций в коде английские. Частые соответствия: Градиент — `grad*`, Доводка — `detail*`,
Рефы — `ref*`, История — `hist*`, Островок — `island*`, Смарт-объекты — `smart*`, Марионетка —
`pup*`, Пластика — `liq*`, Кадрирование — `crop*`, Арт-директор — `crit*` / `notes*`, «Сдать кат» —
`deliver*`, «Реф с позы» — `poseRef*`, AI Edit — `ae*`, корректирующие слои — `adj*`
(карта градиента — `gmap*`, выборочная — `selc*`). Полный список — `ALIASES` в `tools/map.py`.

Новый крупный раздел — заводить своим заголовком `/* ============ №NN Название ============ */`,
тогда он сам появится в `tools/map.py`. Сюда — одна строка в нужную группу.

## Файлы

| Файл | Что там |
|---|---|
| `index.html` | разметка; в `<head>` — бортовой журнал ошибок, тема до первой отрисовки, маленький ранний стиль; внизу — `APP_VERSION`, код воркера PatchMatch (`pmSrc`), подключение `js/*.js` по порядку, service worker и проверка новой версии |
| `css/base.css`, `css/polish.css`, `css/themes.css` | вёрстка; стекло и ритм (№33); 4 темы: Ночь / Облачко / Луч / Графит. **Новые элементы красить только переменными** |
| `js/core.js` | основа: `$`, `toast`, `hslider`, состояние `S`, документ и слои, группы, режимы наложения, `composeTree`, вид, отрисовка, история |
| `js/paint.js` | кисть и библиотека кистей, пипетка, выделение, «Выделить объект», тап, волшебная палочка, край выделения |
| `js/filters.js` | **фильтры**: глубина / дымка / «Свет», размытие объектива, шум, Гаусс и резкость, софт-фокус, размытие маски, пластика |
| `js/ai.js` | генеративная заливка, Google AI Studio, OpenRouter (вписать, отрисовать, расширить, арт-директор), SD Inpaint, «Правка словами» |
| `js/adjust.js` | **корректирующие слои** (функции цвета, LUT, WebGL2, окна) и гармонизация |
| `js/retouch.js` | заплатка, штамп, удаление нейросетью, «Сдвинуть объект», осветлитель/затемнитель, заливка с учётом содержимого |
| `js/layers.js` | трансформ, операции со слоями (слияния), панель слоёв, инструменты и верхняя строка, палитра |
| `js/aiedit.js` | AI Edit: подмена API Фотошопа для плагина |
| `js/puppet.js` | марионеточная деформация |
| `js/recolor.js` | №222 «Перекрасить героиню»: разметка зон, кривые по образцу |
| `js/ideogram.js` | №223 «Ideogram на ПК»: панель, задание в мост, слой результата |
| `js/link.js` | №224 «Связка с ПК»: кнопка «ПК» (лампочки, тумблеры пульта), айпад ↔ ПК вживую, круглые кнопки SD на айпаде |
| `js/docs.js` | вкладки, окна, файлы и PSD, ПК-тексты, профиль, «Сдать кат», облачная папка, №89, рефы, история, навигатор, островок |
| `js/app.js` | темы, второй экран, смарт-объекты, ввод (мышь/перо/клавиши), кадрирование и размеры, клавиши Фотошопа, хранение, «Начало», запуск (`boot`) |

**Порядок файлов важен** (как раньше — порядок разделов в одном скрипте). Функцию, которую вызывают
прямо при загрузке (не из обработчика), объявлять в том же или более раннем файле — иначе
«is not defined» на старте. Тест это ловит (ошибка страницы на первом же шаге).

**Метки `?v=…`.** В `index.html` у каждого файла кода — отпечаток содержимого (`js/core.js?v=cc96931c`).
Офлайн-кэш (`sw.js`) хранит файл под адресом с меткой: файл поменялся — метка новая — айпад берёт
новый. Метки ставит `tools/release.py` (или `python3 tools/assets.py`), `tools/check.py` их сверяет.
Новый файл кода — тегом с `?v=0` в `index.html`, дальше метку поставит скрипт; в `sw.js` ничего
добавлять не нужно (код из `index.html` кэшируется сам).

Вокруг: `sw.js` (кэш `proyavka-shell-vNN` — поднимать номер, когда добавляется файл не из `js/`/`css/`, который
нужен офлайн), `version.json`, `vendor/` (ag-psd, fflate, onnxruntime-web, шрифты), `models/`
(по частям ≤12 МБ), `assets/`, `icons/`, `pc-app/` (Electron-оболочка ПК), `pc-plugin/` (плагин Фотошопа «Заливка для Проявки», №187), `pc-bridge/` (мост
на Python: SD/A1111, нейросети ПК, прокси облака), `ios/` (оболочка для айпада, выпуск отложен).

## Разделы кода (по группам; файл — в таблице выше)

**Основа**
- `basics` — `$`, `toast`, `busy` (затемнение экрана), `busyChip` (маленькая плашка над холстом, №153), `clamp`, имена режимов наложения ↔ PSD.
- `state` — глобальное состояние `S` (инструмент, цвета, размеры), `doc`.
- `document & layers` + `groups` — `newLayer`, `newMask`, `createDoc`; слои — плоский список снизу
  вверх, у группы заголовок над участниками (`kidsOf`, `depthOf`, `pixelOnly`).
- `Photoshop blend modes the canvas does not have` — 27 режимов, `blendDraw` (GPU для того, чего
  нет в canvas), **`composeTree`** (сведение дерева слоёв; сквозная группа на < 100 % / с маской — по подложке, №148), `clipComposite` (обтравка), `structEdit`
  (структурная правка одной отменой).
- `view` — `fitView`, `toDoc`/`toScr` (экран ↔ документ).
- `rendering` — `render`, `composeAll`, кэш «живого слоя» (`liveLayer`, `strokeCacheBuild`,
  `renderStrokePart`), миниатюра-навигатор, `drawLayer`.
- `history` — **`pushHist`** (все шаги отмены идут через него), `pxEntry`, `compound`, `undo/redo`,
  бюджет памяти истории.

**Рисование и выделение**
- `brush`, `brush library` (+ `import`, `library popover`) — кисти, импорт .abr / .brush / .brushset,
  движок мазка `strokeBegin/Move/Feed/Finish`, `dab`.
- `eyedropper`; `selection` — `normRect`, `snapshotSel` (маска в истории сжата fflate), `copySel` /
  `pasteClip` (свой буфер `clip`), `selShift` (сдвиг контура).
- `select subject (ISNet)`, `tap to select object (MobileSAM)`, `magic wand`, `selection edge`.
- `dodge / burn / blur / sharpen` — тон кистью плитками; там же `selectSubject` / `pcSubject` /
  `removeBackground` (BiRefNet на ПК).
- `retouch` — заплатка, восстанавливающая кисть, штамп (`seamless` = Пуассон).
- `removal` — отсек нейросетей (`mlWorker`, `mlSession`), те же сети на ПК (`pcML`), MI-GAN; удаление мазком считается тихо (`busyLite`, мерцающий след `inpaintPend`); тонкие мазки — плитками в родном масштабе `migaNative`, зерно — `regrain` (№125; с №149 настоящее, кусочками с кожи вокруг — `regrainReal`); удаления идут очередью `removalQ` и пишут в свой слой (№126).
- `content-aware fill` — PatchMatch в воркере, **`compositeRegion`** (видимое сведение куска).

**Фильтры, тон, коррекции**
- `depth map` (+ «За объект», «Коррекция», «Свет») — Depth Anything V2, дымка, свет по глубине.
  №183 «Свет» — до 3 ламп: `t.lamps`, `lampSave/lampPick/lampAdd/lampDel/lampRestore` (`lampMem` — лампы документа), метки `lampMarks` (в `renderOverlay`), `lightUpdate` складывает лампы (`lampLight` × `lampTint`). «✦ Переосветить» — `relightAI` (раздел ИИ рядом с `fitIntoScene`): `relightMap` (карта света), `relightLampText`, `relightKeepDetail` (свет модели × детали оригинала), `RELIGHT.orig` — «Родной свет». №184 вход из «Фильтра» — `lightOpen` (`#filtLight`, `RELIGHT.open`). №204 панель — `lightBuild` / `lightFoot` / `lightColSync` (класс `#depthbar.lp`, `LIGHT_MOODS`, `lpPref.fine`), модель релайта — `RELIGHT.model`, `RELIGHT_MODELS`. №195 план лампы — `lplan`, `planCuts`/`planW`/`planMask` (№205: узкий шов + направляемый фильтр по яркости кадра; `planBand` — полоса силуэта, там свет без рельефа) (маска в `lampLight`), кнопки `#lampPlan`; режим «Свет» больше не вкладка «Глубины». №186 перетаскивание — `lampDrag`, `lampHit`, `lampDragMove`, `lampDragEnd` (в `toolDown`/`toolMove`/`toolUp`).
- `lens blur` (GPU) и `layer filters` (Гаусс, резкость; `blendByMask`); №145 экшен «Резкость» — `sharpAction`, `highPassInto` (Цветовой контраст). №191 «Софт-фокус» — `softProcess` (через `filtProcess`, вид `soft`, настройки `proyavka.soft`); №194 овал виньетки — `veMarks` / `veHit` / `veDown` / `veMove` / `veUp`, инструмент `activeTool='vig'` в `toolDown`.
- №218 фильтры на видеокарте — `fglGet` (float WebGL2, `FGL.soft` — программная видеокарта), `fglBlur` (три прохода коробкой как `gauss`), `filtGL` (первой строкой `filtProcess`: Гаусс / Резкость / Софт-фокус, параметры софт-фокуса — `softParams`), `gaussGL` (зовёт `gauss()` в `js/paint.js` от 250 тыс. точек), полосы «Применить» — `filtBand`, время — `filtSpeedNote`. `FILT_GPU=false` — всё на процессоре, `'force'` — видеокарта и на программной (тесты). Правишь формулу фильтра — правь в обоих местах (`fin` в `fglGet` и `filtProcess`/`softProcess`), шаг «Фильтры на видеокарте» в `tests/alisa.js` сверит.
- №262 цепочка маски — `maskLinked` (флаг `L.mask.linked`), `maskWrap`/`maskLinkToggle` (панель слоёв), трансформ одной маски `beginMaskTransform` (`xf.target='mask'`, `maskDefault`, `maskBBox`, `maskVacate`, `maskPut`, `xf.maskCut`).
- №151 размытие маски — `maskBlurOpen`, `mblurWrite`, `maskBlurApply` (`mblur`, панель `#mblurbar`); пункты маски в меню слоёв — `maskItems`; Ctrl+X — `selCut` (рядом с `copySel`).
- `liquify` — пластика на поле смещений (`liqDab`, `lqRender`). №197: заморозка `liqFrzMap` / `liqFrz` / `liqThawAll` (маска у слоя, в разрешении поля), Alt — `liqModeNow`, режим `smooth`, плотность `S.liqDens`, сетка и красная маска — `liqOverlay` (в `renderOverlay`). №198 «Защитить фон»: `liqPersonAlpha` (через `matteOf`), `liqFreezeBg`, `liqSplitPerson` (+ `dilate01`, `generateFill`, `writeFill`).
- `adjustment layers` (+ `the colour function of each kind`, `WebGL2`, `creating and editing`) —
  кривые, уровни, цветовой тон, баланс, **карта градиента**, **выборочная коррекция**; LUT 64³,
  `adjComposite`, `clipBase`, `adjForPsd`. №213 окно кривых — `curvesBuild`, `curveEditor`, `curvesKey`, закрытие кликом мимо — сразу под ними. №214 общий низ окон коррекций — `adjFoot`, вкладки — `adjTabs`.
- `harmonization` — Oklab-статистики, `compositeBelow`.

**ИИ и облако**
- `generative fill` + `Google AI Studio` — провайдеры (`edProv`), `ggImage`, `ggVision`,
  **`cloudFetch`** (облако через мост ПК), fal.ai.
  Заливка в менюшке под выделением (№133): `genBuildCtx`, `genMore`; модели `orFillModel` / `orEraseModel` в `orFill`.
  Сравнение моделей (№181): `CMP_FILL` / `CMP_ERASE`, `cmpOn`, в `genGo` — `runOne` / `addRes`, подписи `gen.vModel` / `vCost`; «Остановить» — `genAbort` (все запросы из `gen.aborts`, их собирает `netFetch`).
  Вклейка ответа (№135): `genPrep` (хранит `orig`, `selC`, `grow`) → `genFit` (выравнивание + перенос света/цвета через шов) → маска `genSoftMask`. №140: в `genFit` шаг 1b — цветовой перевод всего ответа (`genSolve4`), маска — по расстоянию от края.
- `selection` — сдвиг выделения только за край: `selEdgeHit` / `selEdgeHitFast`, ширина `selEdgeR` (№165).
- `selection` — менюшка выделения под выделением (№133): `placeCtxBars` / `placeCtx`, «⋯» — `selMore`, закрепить внизу — `proyavka.ctxPin`.
- `OpenRouter: shared request + four tools` — **`orRequest`** (общий запрос на картинку), общее
  ИИ-окно `aiOpen/aiGo/aiPick/aiDone/aiCancel`; 1 Вписать в сцену, 2 Отрисовать, 3 Расширить кадр
  (`canvasExpand`, `expandAlign`), 4 Арт-директор (`critRun`) и заметки на полях (`notes*`).
- №196 «Правка словами» (`wed*`, перед корректирующими слоями): панель `#wedbar` (`wedOpen/wedBuild/wedClose`), запрос `wedGo` + `wedPrompt`, рецепт → слои `wedApply` / `wedLayer` / `wedAdj` / `wedMask` / `wedGlow`, группа как есть → рецепт `wedRead`; группа помечена `G._wedG`, просьбы — `G._wedSteps`.
- №222→№242 `js/recolor.js` — «Фильтр → Тёмная кожа» (`afroApply`, рецепт её ФШ-скрипта `RC_AFRO`: группа по выделению, Кривые + Цветовой баланс); `maskGrayToAlpha` — серая маска → прозрачность (для «Правки словами»). Окно «Перекрасить героиню» (№222–241) убрано.
- №223 «Ideogram на ПК» — `js/ideogram.js`: панель `#idbar` (`idOpen/idBuild/idClose`, состояние `ideo`, настройки в localStorage `proyavka.ideogram`), промпт `idPrompt` (пресет кожи `ID_WHO`/`ID_TONES` или свои слова), кадр `idFrame` (≤ 2000 px), задание `idGo` → мост `/ideo/job` + опрос, слой `idPick` (верхний, вне групп, маска выделения `ideo.mask`). Мост: `IDEO`, `ideo_ping/ideo_new/ideo_status`, сервер Ideogram — 127.0.0.1:7870.
- №224 «Связка с ПК» — `js/link.js`: пульт `PULT`, `pultLoad/pultPaint/pultBuild/pultToggle/pultAct` (мост `/pult/state|act|open` → пульт Стейбла 127.0.0.1:7867 с ключом `sd-pult/pult.token`); вживую `LK`, `lkTick` (раз в 5 с, `/presence`), `lkMine` (что открыто, слой, вид), `lkThink` (досылка / подтянуть / плашка), `lkTake/lkOpen/lkPlace`, `lkSaveSilent`, плашка `#lkChip`, устройство — localStorage `proyavka.dev`. Мост: `pult_call/pult_state/pult_act/pult_open`, `PRES`, `presence`.
- `SD Inpaint` — Automatic1111 через мост (`sdBase`, `bridgePick` — дом / Tailscale), ⚙ генерации
  (`genSettings`). №187 генеративная заливка через Фотошоп на ПК — `psFill` / `psFillToggle` (`genCfg.fillPS`), мост `/psfill/…` (блок `PSF`, плагину — http 127.0.0.1:7862), плагин — `pc-plugin/com.alisa.psfill_1.0.0`. №236 журнал гензаливки — `gl*` (`glStart` / `glRun` / `glEnd` / `glCheck`, раздел «№236 Журнал гензаливки» в `js/ai.js`), мост `/genlog/…` (`genlog_api`, папка `genlog/`), сводка — `pc-bridge/genlog_report.py`.
  F2 «SD-ретушь» без панели — `sdQuick` (по умолчанию ×2 — `sdPrep({x2})`, кусок вдвое крупнее; Shift+F2 1:1 — `sdQuick({x1})`), промпт из плагина ФШ — `sdPreset` (мост `/proyavka/sdpreset`).
- `object move` — «Сдвинуть объект» (Stardust), тень, перерисовать фон.
- `AI Edit: the Photoshop plugin itself` (+ masks, image data, layers, executeAsModal, imaging,
  batchPlay, files) — **подмена API Фотошопа** для плагина. Код самого плагина не здесь и не наш.
- Доводка — подраздел `Доводка: a frame of a model-native shape…` внутри «Кадрирования»:
  `detailRun`, `detailMask`, `refUnder`, шаблоны и недавние промпты. В коде и ключах — `detail*`.
- «Реф с позы» — `poseRefOpen` в разделе `№89`.

**Трансформ и геометрия**
- `transform` — `beginTransform`, `beginGroupTransform`, `xfApply`; смарт-объекты подключаются
  отсюда (`smartTo`).
- `Марионеточная деформация` (+ solver, GPU, pins, panel).
- `Кадрирование (C), Размер холста, Размер изображения` — `canvasReframe` (общий механизм
  обрезки/расширения), рамка кадрирования, `imageResize` (Lanczos на GPU, ИИ-апскейл через мост).
- `№109 Смарт-объекты` — `L.smart = {src, M}`, `smartRender`, `smartBeginTransform`,
  `smartAutoRaster`, PSD (`pngSync`, `smartFromPsd`).

**Слои и интерфейс**
- `layers ops` + `several layers at once` — выделение нескольких слоёв (`doc.pick`, `pickTops`),
  меню слоя `layerMenu`, `toggleClip`, `mergeGroup`, `dupLayer`.
- `layers panel` — список слоёв `showLayers`, `layersChanged`, миниатюры, `adjIcon`.
  Фильтр «Добавить шум» (№177): `nglGet`, `noiseGL`, `noiseFree`, отдельным слоем — `noiseSepOn` / `noiseSepOff` (№178), вид `noise` в `filtOpen` / `filtBuild` / `filtPreview` / `filtApply`.
  Режим наложения (№175): кнопка `#lyBlendBtn`, меню `#blendPop` — `blendPopOpen`, `blendPreview` (без истории), `blendPopClose(apply)`.
- `tools & options UI` — группы левой панели `TOOL_GROUPS` (псевдо-пункты `@subject`, `@puppet` → `groupRun`), `setTool`, верхняя строка настроек `renderOpts`, свои ползунки `hslider`.
- `colour picker` — палитра, `maskColorSync` (на маске только ч/б).
- `several open documents (tabs)` — вкладки (`tabSwitch`, `tabsAdopt`), **`panelBusy` / `aiSettle` /
  `tabBusy`** (что можно делать при открытой панели), размещение окон (`dockPlace`, `aiDockPlace`,
  `airailLayout`, `tabsLayout`).
  №251 сон фоновых вкладок (ПК): `TSLEEP` / `tsleepOn`, `tabSleep` (картинки в ImageData, холсты ужаты до точки), `docWake` (в `tabSwitch` и `autosave`), `tabsSleepTick` (раз в 3 с), `docSleepCanvases` (слои, маски, смарт-оригиналы, выделение, слои из истории — `e.ls` у `structEdit`); сторож `vramGuard` (js/link.js) при тесноте сначала усыпляет.
- `dialogs` — `dialog()`, справка `showHelpDesk` (ПК) / `showHelpPad` (iPad), новый документ.
- `files` — `openPsd`, `placeFile`, `flatten`, фоновое кодирование PNG.
- №253 «16 бит/канал» (js/docs.js, раздел «16 бит/канал», перед `flatten`): `docSetBits` (перевод режима одним шагом), `to8` (8 бит с дизерингом для файлов), `bitsShow` (пункты в «Изображении»). Основа — js/core.js: `F16_OK`, `doc16()`, `mk(w,h,b16)` (float16-холст, метка `c._f16`), `pxf(c)`, `grabH` (история). Хранение — js/app.js: `png16Enc` / `png16Dec`, `p16Worker`, `layerBlob` / `layerFill`, `meta.bits`. №254 PSD 16 — раздел «PSD 16 бит» перед `psdBuffer`: `psd16Chan`, `psd16Comp`, `packBits`, `psd16Layer`, `psd16Mask`, открытие — `psd16Canvases`, `u16Canvas`; в vendor/ag-psd.js опции `raw16` / `alpha16` и RLE 16 при чтении (помечено «Проявка»). **Сквозное правило:** новый код, который хранит пиксели для отмены или хранения, читает их `getImageData(…, pxf(c))` / `grabH`; код, который считает в байтах 0…255, читает как раньше (в 16-битном документе это 8 бит внутри его куска). №255: проходы на видеокарте — `glUp` (half-float из float16-холста), `glHQ` / `glHQRead` (RGBA16F и чтение полосами в холст документа), экран — `scrMake` / `scrRebit` / `scrDither`, метка экранных буферов `_scr` (на них проходы быстрые, 8 бит с дизерингом в шейдере). **Правило:** новый промежуточный холст для `composeTree` / `blendDraw` / `adjComposite` создавать `mk(w,h,!!ctx.canvas._f16)` и переносить `_scr` с целевого.
- `the PC speaks PC` — `deskText` + `DESK_PHRASES` / `DESK_WORDS` (тексты ПК-версии);
  `saveAsDesk`, `exportImg`, **`psdBuffer`** (вся запись PSD).
- №132 «Каты на ПК» → №164 «Облачная папка» (после `deliverGo`) — рабочая папка компьютера через мост `/files/list|get|put|mkdir`:
  `catsDialog` (открыть / сохранить), `catsOpenFile`, `catsSave` / `catsWrite` / `catsPut`, у документа `doc.pc = {path, mtime}`
  (хранится в автосохранении). Нет связи — очередь `catsQueue` в IndexedDB, `catsFlush` раз в 30 с. Мост: `cats_root` / `cats_put`
  (прежняя версия — в `_версии`, 5 штук; путь только внутри папки). Тест-заглушка гоняет настоящий код моста.
  №161: `catsQuick` («Сохранить в Каты», Ctrl+Alt+S), значок `pcMarkSet` (вкладки, `#docPc`); `catsBind` снимает `fileHandle`, `docBindFile` — `doc.pc`.
  №164 «Облачная папка»: `CATS_NAME`, точка `catsState` / `catsStatusPaint`, версии `catsVersions` / `catsOpenVersion`, миниатюры `catsThumbUrl`,
  `catsFreshCheck` (`/files/stat`), `CATS_SAVE_DIR` для быстрого сохранения, `catsKeepWarn`. Мост: всё через `cats_api` (и в `tests/stub.py`), `_verkeep`, `cats_thumb`.
  №200 удаление: кнопка `.ctx` в `catsDialog` → `catsDelete` → мост `/files/delete` (`cats_delete`: Корзина Windows, иначе `_удалённые`); `.deleted.json` + ответ 410 `gone` — старые копии не воскрешают файл; `catsUnbind` отвязывает документы.
- `№116 цветовой профиль` — `SRGB_ICC_B64` / `srgbIcc`, `iccParse`, `iccConvertCanvas`, `iccOnOpen` (окно при открытии PSD), `blobSrgb` (профиль в PNG/JPEG). В `vendor/ag-psd.js` своя правка: ресурс 1039 → `iccProfile`.
- `№107 «Сдать кат»` — `deliverChecks`, `deliverGo`.
- `№89` — файл документа (`docBindFile`, `fileHandle`, с №127 `layerBlank` / `docLayered`), безопасная зона, линейки, «Реф с позы».
- `the panel` (AI Edit) — с №128 `aeLibSync` / `aeLibMerge`: библиотека промптов из Фотошопа через мост (`/plugin/<id>/storage/<ключ>`, `uxp_storage` в мосту).
- `files` — с №127 `dropFiles` (перетаскивание отдаёт файл вместе с местом на диске) перед `openFilesAsDocs`.
- `№104 «Рефы»`, `№108 История`, `№101 «Островок»`, `№88 interface themes`.
- `№110 Второй экран` — окно для очков / второго монитора (`s2Open`, `s2Tick`, `s2Draw`, `s2DrawRefs`), оболочка ставит его на другой монитор (`placeScreen2` в `pc-app/main.js`); «Курсор пера в воздухе» (`hoverCross`). Пустые рефы — `s2RefsEmpty`, файлы, брошенные на второй экран, — в рефы (`s2Open`).
- `№237 Файлы из Windows` — PSD двойным кликом / «Открыть с помощью» (`shellFilesBoot`, `shellFilesTake`, `shellHandle`, `fhRevive`, `startInDoc` в `js/docs.js`); оболочка — `queueFiles`, `pv-file-*` в `pc-app/main.js`, `pc-app/preload.js`; привязка — `pc-app/associate.ps1`.
- `selection bar & transform bar`, `input` (все мышь/перо/клавиши: `toolDown/Move/Up`, курсоры,
  зум; №219 Ctrl + перетаскивание = временное «Перемещение» — `qmWant`/`qmDown`/`qmMove`/`qmUp`, `xf.quick`, `xfShow`), `helpers for the Photoshop keys` (+ №105 Градиент, `mergeVisible`, `selFromLayer`).

**Хранение и запуск**
- `prefs & autosave` + `documents library` — IndexedDB, `d:<id>:…`.
- `№87 accounts` — заготовка входа (выключена), **`autosave` / `restore`** тоже живут здесь.
- `№86 home screen` — «Начало», `closeToHome`; №134 «Недавние» — `recentHide`, `recentClearAsk`, `recentVisible` (скрытые — localStorage `proyavka.recentHide`). №238 «Очистить память» — `cleanAsk`, `cleanPlan`, `cleanRun`, `docNotInFile` (№252: одна кнопка «Очистить всё»); метка «в файле» — `doc.unsaved` (`pcTouch` ставит, `docSavedMark` снимает).
- `storage diagnostics`, `boot`.

## Сквозные правила кода (на них уже обжигались)

- **Новый тип слоя** (как корректирующий, смарт) — перехватить в `composeTree` и пройти все места,
  где перебираются слои: `memMB`/`layersMB`, `autosave`/`restore`, слить вниз/видимые, копия,
  трансформ, PSD (запись `psdBuffer` и чтение `openPsd`), `pixelOnly`. Сохраняемые слои создавать
  с `dirty:true, saved:false`.
- **Отмена.** Каждый шаг — через `pushHist`; структурные правки — `structEdit`; несколько действий
  одной отменой — `compound`. Название шага для панели «История» берётся само по имени функции
  (`HIST_FN`), новую функцию-действие стоит туда добавить.
- **Смарт-объекты.** Правка пикселей смарт-слоя без `smartOk` сама растрирует его (`smartAutoRaster`
  в обёртке `pushHist`). Новый инструмент рисования — проверить, что по смарту он блокируется
  (`pixelOnly`) или растрирует с тостом.
- **Открытое применяется следующим действием (№189).** Новая панель с «✓», которая мешает другим действиям, — добавить её в `settle()`, а не писать «Сначала примени…».
- **Панели и окна.** Новое окно — через `dockPlace` (тянется за заголовок, место помнит; на панель AI Edit не ложится — `dockBesideAe`, `redockAll`).
  Новая операция не должна запускаться поверх открытой панели — проверка `panelBusy()`;
  ИИ-окно с готовым вариантом закрывается само через `aiSettle()`.
- **Цвета** — только переменные темы (`--accent`, `--fg`, `--muted`, `--soft*`, `--line*`,
  `--field`, `--ai`, `--glass-*`). Фон вокруг холста (`BG`) от темы не зависит.
- **ПК-тексты.** Тексты пишутся как обычно («тап»), ПК переводит сам; кривая фраза — в
  `DESK_PHRASES`. Новые клавиши — как в Фотошопе, по физической клавише (`e.code`).
- **Айпад.** `ctx.filter` в Safari не гарантирован — фильтры в JS или WebGL2. Нативные
  `<input type=range>` ловят Pencil — только свои `hslider`. Текстовые поля — только чтение до
  тапа (Scribble). Бюджет документа ≈350 МБ; большие буферы отпускать сразу. Safari теряет
  `pointerup` пера — мазок закрывается по новому касанию.
- **Многократный canvas-композитинг мягких отпечатков темнит** — считать во float.
- **Деформации** — только через поле смещений от оригинала (пластика, марионетка).
- **Кнопки в разметке** — проверять, что обработчик подключён.
- **Класс `.hs`** занят слайдером.

## Ключи хранилища

localStorage (`proyavka.*`): `gen` (все настройки генерации и ключи — **не печатать**), `theme`,
`paste` (фон вокруг холста), `cur` (текущий документ), `tabs`, `home`, `booting` (защита от
падения), `trail` (бортовой журнал), `aidock`, `refwin`, `histwin`, `island`, `notesPos`,
`hints`, `aiedit.hints`, `rulers`, `detail.tpl`, `detail.recent`, `brushOver`, `groups`,
`psLast`, `device`, `session`, `auth`, `visits`; ещё `kadr.prefs`, `kadr.help`.

IndexedDB `kadr`, хранилище `doc`: `library` (список документов), `d:<id>:meta`, `d:<id>:c<слой>`
(пиксели), `d:<id>:m<слой>` (маска), `d:<id>:s<слой>` (оригинал смарт-объекта), `d:<id>:thumb`,
`d:<id>:fh` (файл на диске), `d:<id>:ref…` (рефы), `deliverDir`, `brushlib` (импортированные кисти).
Модели нейросетей — отдельная база `proyavka-models`, частями.
Копирайт (№156–159): настройки — localStorage `copy`, `copy.hidden`, `copy.png.has`, `mblur`; PNG — база `proyavka-cppng`
(не localStorage: тяжёлый PNG вытеснял настройки), свои шрифты — база `proyavka-cpfonts`.

## Тесты

`python3 tests/run.py` — подробно в `tests/README.md`. Шаги в `tests/smoke.js` вызывают функции
Проявки напрямую (`createDoc`, `placeFile`, `psdBuffer`, `openPsd`, `poseRefOpen`, `aiGo`, `critRun`…) —
при переименовании таких функций поправить и тест.
- Меню «Фильтр» в верхней панели — `#bFilt`, `#filtmenu` (рядом с обработчиком `#bImg`) (№155).
- Копирайт на арт — `cpCfg` / `cpDraw` / `cpApply` / `cpOpen` сразу после обработчиков `#filtmenu`; настройки `proyavka.copy`, PNG `proyavka.copy.png`, слой помечен `L.copyright` (№156). Шрифты — `CP_WEB` (файлы `vendor/fonts/cp/`), `cpFontStr` / `cpFontReady`, свои — IndexedDB `proyavka-cpfonts` (`cpOwn*`) (№157).
