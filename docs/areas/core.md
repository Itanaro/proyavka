# Основа: документ, сведение слоёв, отрисовка, история

Файлы: `js/core.js`. Общая карта и сквозные правила — `docs/MAP.md`, общие решения — `docs/DECISIONS.md`.
Старое непроверенное по теме: `grep -n слово docs/CHECK.md`.

## Где в коде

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

## Решения

- Пока нет.
