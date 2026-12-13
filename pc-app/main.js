// «Проявка» для ПК: своё окно, свой мост к Automatic1111 и нейросетям, сохранение файлов прямо на диск
const { app, BrowserWindow, nativeTheme, shell, session, dialog, Menu, screen, ipcMain } = require('electron');
const path = require('path'), fs = require('fs'), net = require('net'), https = require('https'), { spawn, execFile } = require('child_process');

const URL_APP = process.env.PROYAVKA_URL || 'https://itanaro.github.io/proyavka/?pc=1';
const BRIDGE_PORT = 7861;
const exeDir = path.dirname(app.getPath('exe'));
// the app lives next to the bridge: D:\stable-diffusion-portable-main\proyavka-app  ↔  ...\proyavka-bridge
const BRIDGE_DIR = [path.join(exeDir, '..', 'proyavka-bridge'), 'D:\\stable-diffusion-portable-main\\proyavka-bridge'].find(d => fs.existsSync(path.join(d, 'bridge.py')));

// a small log next to the program: what happened at start (to find out why a window did not appear)
const LOG = path.join(exeDir, 'proyavka.log');
function log(...a) { try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch (e) {} }
process.on('uncaughtException', e => log('ошибка:', e && e.stack || e));
log('старт', app.getVersion(), process.versions.electron);
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=8192'); // big documents: far above Safari's ceiling
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization');
// 03.12 журнал аварий: сбой видеочасти, падение страницы, что сообщила сама Проявка, и последние замеры памяти перед сбоем
const MEM = []; // последние 20 замеров (раз в минуту)
function memSample() {
  try {
    const m = app.getAppMetrics(), mb = k => Math.round(k / 1024), by = t => m.filter(x => x.type === t).reduce((a, x) => a + (x.memory.privateBytes || x.memory.workingSetSize || 0), 0);
    const s = `видеочасть ${mb(by('GPU'))} МБ · страница ${mb(by('Tab'))} МБ · всего ${mb(m.reduce((a, x) => a + (x.memory.privateBytes || x.memory.workingSetSize || 0), 0))} МБ`;
    MEM.push(new Date().toISOString().slice(11, 19) + ' ' + s); if (MEM.length > 20) MEM.shift(); return s;
  } catch (e) { return 'замер: ' + e.message; }
}
function crashLog(what) { log('⚠ ' + what); log('   память сейчас: ' + memSample()); log('   замеры до сбоя: ' + MEM.slice(-6, -1).join(' | ')); }
app.on('child-process-gone', (e, d) => crashLog(`упал процесс «${d.type === 'GPU' ? 'видеочасть' : d.type}»${d.name ? ' (' + d.name + ')' : ''}: ${d.reason}, код ${d.exitCode}`));
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { log('уже запущена — передаю ей файлы и выхожу'); app.quit(); }

// №237: файлы из Windows — двойной клик по .psd / «Открыть с помощью» / перетаскивание на ярлык.
// Путь приходит в командной строке; если Проявка уже открыта — Windows запускает вторую, та отдаёт путь первой и выходит.
const OPEN_EXT = /\.(psd|png|jpe?g|webp|gif|bmp|tiff?|avif)$/i;
const filesFromArgv = argv => (argv || []).slice(1).filter(a => a && !a.startsWith('-') && OPEN_EXT.test(a) && (() => { try { return fs.statSync(a).isFile(); } catch (e) { return false; } })()).map(a => path.resolve(a));
const pending = [], tokens = new Map(); let tokenN = 0, pageReady = false;
// открытые так файлы помним (только пути), чтобы после перезапуска Ctrl+S писал в тот же файл; чужие пути страница не получит
const KNOWN = path.join(exeDir, 'opened-files.json');
let known = []; try { known = JSON.parse(fs.readFileSync(KNOWN, 'utf8')); if (!Array.isArray(known)) known = []; } catch (e) {}
function remember(p) { const k = p.toLowerCase(); known = [p, ...known.filter(x => x.toLowerCase() !== k)].slice(0, 300); try { fs.writeFileSync(KNOWN, JSON.stringify(known)); } catch (e) {} }
function grant(p) { for (const [t, q] of tokens) if (q.toLowerCase() === p.toLowerCase()) return t; const t = 'f' + (++tokenN) + '-' + Date.now().toString(36); tokens.set(t, p); return t; }
function queueFiles(list) {
  if (!list.length) return;
  for (const p of list) { pending.push(p); remember(p); log('открыть файл:', path.basename(p)); }
  if (win && !win.isDestroyed() && pageReady) win.webContents.send('pv-files');
}
const fromPage = e => win && !win.isDestroyed() && e.sender === win.webContents && /^https:\/\/itanaro\.github\.io\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(e.senderFrame ? e.senderFrame.url : e.sender.getURL());
ipcMain.handle('pv-files-take', e => { if (!fromPage(e)) return []; pageReady = true; return pending.splice(0).map(p => ({ token: grant(p), name: path.basename(p), path: p })); });
ipcMain.handle('pv-file-read', async (e, t) => { const p = fromPage(e) && tokens.get(t); if (!p) throw new Error('нет доступа к файлу'); return fs.promises.readFile(p); });
ipcMain.handle('pv-file-write', async (e, t, buf) => {
  const p = fromPage(e) && tokens.get(t); if (!p) throw new Error('нет доступа к файлу');
  const tmp = p + '.proyavka-tmp'; // сначала рядом, потом подменой: оборвётся запись — старый файл цел
  await fs.promises.writeFile(tmp, Buffer.from(buf)); await fs.promises.rename(tmp, p); log('сохранено в файл:', path.basename(p)); return true;
});
ipcMain.handle('pv-file-revive', (e, p) => { if (!fromPage(e) || typeof p !== 'string' || !known.some(x => x.toLowerCase() === p.toLowerCase()) || !fs.existsSync(p)) return null; return { token: grant(p), name: path.basename(p), path: p }; });


function portOpen(port) {
  return new Promise(res => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); setTimeout(() => { s.destroy(); res(false); }, 800); });
}
// the same local tunnel lines as the bridge's .bat files (see autostart.bat): cloud requests go out through it
const BRIDGE_NET = { HTTPS_PROXY: 'http://127.0.0.1:10877', HTTP_PROXY: 'http://127.0.0.1:10877', NO_PROXY: 'localhost,127.0.0.1,::1' };
async function ensureBridge() {
  if (!BRIDGE_DIR || await portOpen(BRIDGE_PORT)) return;
  const sd = path.join(BRIDGE_DIR, '..', 'stable-diffusion-portable-main');
  // 27.11: pythonw — мост без чёрного окна. 03.12: комментарий раньше стоял посреди строки и съедал .find — сторож не мог поднять мост
  const py = [path.join(sd, 'venv', 'Scripts', 'pythonw.exe'), path.join(sd, 'venv', 'Scripts', 'python.exe'), path.join(sd, 'python', 'python.exe')].find(p => fs.existsSync(p));
  if (!py) return;
  const log = fs.openSync(path.join(BRIDGE_DIR, 'bridge.log'), 'a');
  const child = spawn(py, [path.join(BRIDGE_DIR, 'bridge.py')], { cwd: BRIDGE_DIR, windowsHide: true, detached: true, stdio: ['ignore', log, log], env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8' }, BRIDGE_NET) });
  child.unref(); // the bridge keeps serving the iPad after this window is closed
  try { fs.closeSync(log); } catch (e) {} // 11.12: у моста своя копия — нашу закрываем, не копим открытые файлы
  for (let i = 0; i < 40 && !(await portOpen(BRIDGE_PORT)); i++) await new Promise(r => setTimeout(r, 250));
}

// 11.12: мост «живой, но молчит» — порт открыт, а на вопрос не отвечает (завис). Спрашиваем его адрес /local/config:
// он отвечает сразу, без Stable и нейросетей. Ответ — любой HTTP-код; молчание 20 с — нет ответа.
function bridgeAnswers() {
  return new Promise(res => {
    const rq = https.get({ host: '127.0.0.1', port: BRIDGE_PORT, path: '/local/config', rejectUnauthorized: false, agent: false }, r => { clearTimeout(tm); r.resume(); res(true); });
    const tm = setTimeout(() => { rq.destroy(); res(false); }, 20000); rq.on('error', () => { clearTimeout(tm); res(false); });
  });
}
// закрыть зависший мост: только процесс, который держит порт 7861 И в чьей командной строке bridge.py (чужие программы не трогаем)
function killHungBridge() {
  const ps = `$c = Get-NetTCPConnection -LocalPort ${BRIDGE_PORT} -State Listen -ErrorAction SilentlyContinue; foreach ($x in $c) { $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $x.OwningProcess); if ($p -and $p.CommandLine -like '*bridge.py*') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; 'closed pid ' + $p.ProcessId } }`;
  return new Promise(res => execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 30000 }, (e, out) => res(e ? 'ошибка: ' + e.message : (String(out).trim() || 'не нашла процесс моста'))));
}
function bridgeLog(line) { try { if (BRIDGE_DIR) fs.appendFileSync(path.join(BRIDGE_DIR, 'bridge.log'), new Date().toLocaleTimeString('ru-RU') + ' ' + line + '\n'); } catch (e) {} }

// the bridge uses its own home certificate: trust it only for this one local address
app.on('certificate-error', (event, wc, url, error, cert, cb) => {
  if (url.startsWith('https://127.0.0.1:' + BRIDGE_PORT + '/') && /Proyavka Home CA/.test(cert.issuerName || '')) { event.preventDefault(); cb(true); }
  else cb(false);
});

let win = null, screen2 = null;
// №110 «Второй экран»: окно с картиной встаёт на другой монитор (очки XREAL — экран 1920×1080) во весь экран;
// второго монитора нет — обычное окно рядом. Подключили или сняли очки при открытом окне — переезжает само.
function otherDisplay() {
  if (!win || win.isDestroyed()) return null;
  const main = screen.getDisplayMatching(win.getBounds()), others = screen.getAllDisplays().filter(d => d.id !== main.id);
  return others.find(d => d.size.width === 1920 && d.size.height === 1080) || others[0] || null;
}
function placeScreen2(w) {
  if (!w || w.isDestroyed()) return;
  const d = otherDisplay();
  if (d) { if (w.isFullScreen()) w.setFullScreen(false); w.setBounds(d.bounds); w.setFullScreen(true); log('второй экран: монитор', d.size.width + 'x' + d.size.height); return; }
  if (w.isFullScreen()) w.setFullScreen(false);
  const a = screen.getDisplayMatching(win.getBounds()).workArea;
  w.setBounds({ x: a.x + 80, y: a.y + 80, width: Math.min(1280, a.width - 160), height: Math.min(760, a.height - 160) });
  log('второй экран: второго монитора нет — окно рядом');
}
function createWindow() {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1600, height: 1000, show: true, backgroundColor: '#121317', title: 'Проявка',
    icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { spellcheck: false, backgroundThrottling: false, preload: path.join(__dirname, 'preload.js') }
  });
  win.maximize();
  win.webContents.on('did-start-navigation', (e, url, inPlace, isMain) => { const main = isMain === undefined ? e && e.isMainFrame : isMain, same = e && e.isSameDocument !== undefined ? e.isSameDocument : inPlace; if (main && !same) pageReady = false; }); // перезагрузка — страница заберёт файлы заново
  // the page tells by this mark that the shell can place the second screen
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' ProyavkaShell/2');
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (frameName === 'proyavka-screen2' && (!url || url === 'about:blank'))
      return { action: 'allow', overrideBrowserWindowOptions: { backgroundColor: '#121317', title: 'Проявка — второй экран', icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true, webPreferences: { spellcheck: false, backgroundThrottling: false } } };
    shell.openExternal(url); return { action: 'deny' };
  });
  win.webContents.on('did-create-window', (w, { frameName }) => {
    if (frameName !== 'proyavka-screen2') return;
    screen2 = w; w.setMenu(null); w.on('page-title-updated', e => e.preventDefault()); w.on('closed', () => { if (screen2 === w) screen2 = null; });
    w.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F11') { w.setFullScreen(!w.isFullScreen()); e.preventDefault(); } });
    placeScreen2(w);
  });
  win.on('closed', () => { if (screen2 && !screen2.isDestroyed()) screen2.close(); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F5') { win.webContents.reloadIgnoringCache(); e.preventDefault(); }
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  win.on('page-title-updated', e => e.preventDefault());
  // the window shows at once with a «loading» note, then the app replaces it
  const splash = '<body style="background:#121317;color:#cfcfd6;font:15px system-ui;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:22px;margin-bottom:10px;color:#f0b46a">Проявка</div><div id=t>загружаю…</div></div><script>setTimeout(()=>{document.getElementById("t").textContent="загружаю… медленный интернет или VPN — подожди ещё немного"},8000)</script></body>';
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(splash)).then(() => { log('окно показано, гружу', URL_APP); win.loadURL(URL_APP); });
  win.webContents.on('did-finish-load', () => log('загружено:', win.webContents.getURL().slice(0, 60)));
  // 03.12: страница упала — запись и перезагрузка (документы Проявка хранит сама, защита от падения откроет «Начало»)
  win.webContents.on('render-process-gone', (e, d) => { crashLog(`страница Проявки упала: ${d.reason}, код ${d.exitCode}`); if (d.reason !== 'clean-exit') setTimeout(() => { try { win.webContents.reload(); } catch (_) {} }, 1500); });
  win.webContents.on('unresponsive', () => crashLog('страница Проявки не отвечает'));
  win.webContents.on('responsive', () => log('страница Проявки снова отвечает'));
  // строки, которые Проявка сама пишет с меткой [сбой] (потеря холста, видеочасти и т.п.) — в этот же журнал
  win.webContents.on('console-message', (ev, lvl, msg) => { const m = typeof ev === 'object' && ev && typeof ev.message === 'string' ? ev.message : msg; if (typeof m === 'string' && m.startsWith('[сбой]')) log(m.slice(0, 800)); });
  if (process.env.PROYAVKA_SELFTEST) win.webContents.once('did-finish-load', () => setTimeout(async () => {
    const r = await win.webContents.executeJavaScript('({v:typeof APP_VERSION!=="undefined"&&APP_VERSION, desk:typeof IS_DESK!=="undefined"&&IS_DESK, sd:typeof genCfg!=="undefined"&&genCfg.sdUrl, mem:performance.memory&&performance.memory.jsHeapSizeLimit})');
    console.log('SELFTEST', JSON.stringify(r)); app.quit(); }, 5000));
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; log('не загрузилось:', code, desc, url);
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="background:#121317;color:#ddd;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center">Нет связи с сайтом «Проявки» и нет сохранённой копии.<br><br><button onclick="location.href=\'' + URL_APP + '\'" style="font:inherit;padding:8px 18px;border-radius:10px">Попробовать ещё</button></div></body>'));
  });
}

app.on('second-instance', (e, argv) => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } queueFiles(filesFromArgv(argv)); });
app.whenReady().then(async () => {
  if (!gotLock) return;
  log('готово к работе');
  queueFiles(filesFromArgv(process.argv));
  // a proper Windows shortcut on the desktop (made by Windows itself), and one taskbar identity for pinning
  if (process.platform === 'win32') {
    app.setAppUserModelId('Proyavka.App');
    try {
      const lnk = path.join(app.getPath('desktop'), 'Проявка.lnk'), ico = path.join(exeDir, 'icon.ico');
      const ok = shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', { target: app.getPath('exe'), cwd: exeDir, icon: fs.existsSync(ico) ? ico : app.getPath('exe'), iconIndex: 0, description: 'Проявка', appUserModelId: 'Proyavka.App' });
      log('ярлык на рабочем столе:', ok ? 'обновлён' : 'не получилось');
    } catch (e) { log('ярлык:', e.message); }
  }
  // downloads that are not saved through the save dialog of the page: ask where, like any program
  session.defaultSession.on('will-download', (e, item) => {
    const p = dialog.showSaveDialogSync(win, { defaultPath: path.join(app.getPath('documents'), item.getFilename()) });
    if (p) item.setSavePath(p); else item.cancel();
  });
  // №117 watchdog: while the window is open, the bridge on this PC stays up. It once died silently after a self-restart,
  // and F2 said «компьютер не отвечает». Port closed on two checks in a row (a self-restart takes a few seconds) → start it.
  // 11.12: и зависший мост — порт открыт, но три проверки подряд (около минуты) молчит → закрыть его и поднять заново.
  let missed = 0, silent = 0, starting = true;
  ensureBridge().catch(() => {}).finally(() => { starting = false; });
  setInterval(async () => {
    if (starting) return;
    starting = true;
    try {
      if (await portOpen(BRIDGE_PORT)) {
        missed = 0;
        if (await bridgeAnswers()) { silent = 0; return; }
        if (++silent < 3) { log('мост молчит (' + silent + ')'); return; }
        log('мост завис — закрываю и запускаю заново'); bridgeLog('сторож Проявки: мост не отвечал около минуты — перезапускаю');
        log('   ' + await killHungBridge()); silent = 0;
        for (let i = 0; i < 20 && await portOpen(BRIDGE_PORT); i++) await new Promise(r => setTimeout(r, 250));
      } else {
        if (++missed < 2) return;
        // порт «закрыт», но его может держать совсем глухой мост (очередь соединений забита) — его тоже закрыть, иначе новый не займёт порт
        silent = 0; const k = await killHungBridge(); if (/closed/.test(k)) { log('   глухой мост: ' + k); bridgeLog('сторож Проявки: мост не принимал соединения — перезапускаю'); await new Promise(r => setTimeout(r, 1500)); }
      }
      log('мост не отвечает — запускаю заново');
      await ensureBridge(); log(await portOpen(BRIDGE_PORT) ? 'мост поднят' : 'мост не поднялся'); missed = 0;
    } catch (e) { log('мост:', e.message); }
    finally { starting = false; }
  }, 15000);
  createWindow();
  // 11.12: сразу после старта Electron ещё не знает про видеокарту и пишет «disabled» — настоящее состояние пишем через 20 с
  const gpuLine = tag => { try { const g = app.getGPUFeatureStatus(); log('видеочасть' + tag + ':', Object.entries(g).filter(([k, v]) => /canvas|webgl|gpu_compositing|rasterization/.test(k)).map(([k, v]) => k + '=' + v).join(' ')); } catch (e) {} };
  gpuLine(''); setTimeout(() => gpuLine(' через 20 с'), 20000);
  memSample(); setInterval(memSample, 60000);
  const replace2 = () => { if (screen2 && !screen2.isDestroyed()) setTimeout(() => placeScreen2(screen2), 900); };
  screen.on('display-added', replace2); screen.on('display-removed', replace2);
});
app.on('window-all-closed', () => app.quit());
