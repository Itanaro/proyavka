# Вкладки, «Начало», автосохранение, хранилище

Файлы: `js/docs.js`, `js/app.js`. Общая карта и сквозные правила — `docs/MAP.md`, общие решения — `docs/DECISIONS.md`.
Старое непроверенное по теме: `grep -n слово docs/CHECK.md`.

## Где в коде

- `several open documents (tabs)` — вкладки (`tabSwitch`, `tabsAdopt`), **`panelBusy` / `aiSettle` /
  `tabBusy`** (что можно делать при открытой панели), размещение окон (`dockPlace`, `aiDockPlace`,
  `airailLayout`, `tabsLayout`).
  №251 сон фоновых вкладок (ПК): `TSLEEP` / `tsleepOn`, `tabSleep` (картинки в ImageData, холсты ужаты до точки), `docWake` (в `tabSwitch` и `autosave`), `tabsSleepTick` (раз в 3 с), `docSleepCanvases` (слои, маски, смарт-оригиналы, выделение, слои из истории — `e.ls` у `structEdit`); сторож `vramGuard` (js/link.js) при тесноте сначала усыпляет.
- `prefs & autosave` + `documents library` — IndexedDB, `d:<id>:…`.
- `№87 accounts` — заготовка входа (выключена), **`autosave` / `restore`** тоже живут здесь.
- `№86 home screen` — «Начало», `closeToHome`; №134 «Недавние» — `recentHide`, `recentClearAsk`, `recentVisible` (скрытые — localStorage `proyavka.recentHide`). №238 «Очистить память» — `cleanAsk`, `cleanPlan`, `cleanRun`, `docNotInFile` (№252: одна кнопка «Очистить всё»); метка «в файле» — `doc.unsaved` (`pcTouch` ставит, `docSavedMark` снимает).
- `storage diagnostics`, `boot`.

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

## Решения

- №134: «Очистить» и «×» в «Недавних» только убирают из списка, документы не удаляются (удалить насовсем — в «Все документы»).
- 28.11: на айпаде полоска вкладок видна и при одном документе — ✕ закрывает в «Начало» (№162).
- 2026-12-13: «Очистить память» (№238, её просьба «кнопочку») — по умолчанию только то, что уже в файлах и не менялось 3 дня; несохранённое — лишь отдельной выключенной галочкой (30+ дней), открытые вкладки никогда
- 16.12.2026 — видеопамять на ПК: фоновые вкладки спят в оперативке (с историей), последняя покинутая не спит; переключение на спящий кадр — доли секунды, это её принятая цена. Слои текущего кадра в оперативку не уносим (каждый мазок и кадр экрана грузил бы их в видеокарту заново — тормоза кисти). Буферы фильтров и так освобождаются после «Применить» (замер 16.12).
- 2026-12-16: «Очистить всё» (№252, её просьба) — одна кнопка без галочек, уходит всё, кроме открытых вкладок; несохранённые не молча: имена в окне, кнопка красная. Заменяет выбор «в файлах + 3 дня» из №238
