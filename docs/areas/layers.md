# Слои, маски, трансформ, смарт-объекты

Файлы: `js/layers.js`, `js/puppet.js`. Общая карта и сквозные правила — `docs/MAP.md`, общие решения — `docs/DECISIONS.md`.
Старое непроверенное по теме: `grep -n слово docs/CHECK.md`.

## Где в коде

- №262 цепочка маски — `maskLinked` (флаг `L.mask.linked`), `maskWrap`/`maskLinkToggle` (панель слоёв), трансформ одной маски `beginMaskTransform` (`xf.target='mask'`, `maskDefault`, `maskBBox`, `maskVacate`, `maskPut`, `xf.maskCut`).
- №151 размытие маски — `maskBlurOpen`, `mblurWrite`, `maskBlurApply` (`mblur`, панель `#mblurbar`); пункты маски в меню слоёв — `maskItems`; Ctrl+X — `selCut` (рядом с `copySel`).
- `transform` — `beginTransform`, `beginGroupTransform`, `xfApply`; смарт-объекты подключаются
  отсюда (`smartTo`).
- `Марионеточная деформация` (+ solver, GPU, pins, panel).
- `Кадрирование (C), Размер холста, Размер изображения` — `canvasReframe` (общий механизм
  обрезки/расширения), рамка кадрирования, `imageResize` (Lanczos на GPU, ИИ-апскейл через мост).
- `№109 Смарт-объекты` — `L.smart = {src, M}`, `smartRender`, `smartBeginTransform`,
  `smartAutoRaster`, PSD (`pngSync`, `smartFromPsd`).
- `layers ops` + `several layers at once` — выделение нескольких слоёв (`doc.pick`, `pickTops`),
  меню слоя `layerMenu`, `toggleClip`, `mergeGroup`, `dupLayer`.
- `layers panel` — список слоёв `showLayers`, `layersChanged`, миниатюры, `adjIcon`.
  Фильтр «Добавить шум» (№177): `nglGet`, `noiseGL`, `noiseFree`, отдельным слоем — `noiseSepOn` / `noiseSepOff` (№178), вид `noise` в `filtOpen` / `filtBuild` / `filtPreview` / `filtApply`.
  Режим наложения (№175): кнопка `#lyBlendBtn`, меню `#blendPop` — `blendPopOpen`, `blendPreview` (без истории), `blendPopClose(apply)`.

## Решения

- 30.11: маски не мешают слоям — «Слить вниз» применяет маски сам, без просьбы «сначала примени» (№166).
- 30.11: при Ctrl+T стрелки двигают слой (1 px, Shift — 10); на айпаде для этого кнопки на панели трансформа (№167).
- 2026-11-30: обтравка (Alt+клик) — по строке верхнего слоя, не по границе между слоями; основа может быть группой; группу тоже можно обтравить (№173).
- 2026-11-30: обтравка Alt+клик — по границе между слоями, как в Фотошопе (№174; решение №173 «по строке» отменено, клик по строке оставлен запасным).
- 2026-12-01: режим наложения — под «Непрозр.» наверху панели слоёв; своё меню с живым предпросмотром (наведение / палец), применяется кликом или когда отпустила палец (№175).
- 2026-12-01: меню режимов наложения — одна колонка с прокруткой, а не две (две — громоздко) (№176).
- 2026-12-21 — маска слоя сцеплена по умолчанию (как в Фотошопе); при сцепленной и выбранной миниатюре маски Ctrl+T двигает слой с маской, одна маска — только расцепленная (№262).
