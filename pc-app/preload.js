// №237: окно Проявки получает файлы, открытые из Windows (двойной клик по .psd, «Открыть с помощью»).
// Страница видит только файлы, которые ей отдала оболочка (по жетону), — не весь диск.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('proyavkaShell', {
  take: () => ipcRenderer.invoke('pv-files-take'),            // [{token, name, path}] — что ждёт открытия
  read: t => ipcRenderer.invoke('pv-file-read', t),           // содержимое файла
  write: (t, buf) => ipcRenderer.invoke('pv-file-write', t, buf), // Ctrl+S — записать в тот же файл
  revive: p => ipcRenderer.invoke('pv-file-revive', p),       // после перезапуска: тот же файл снова (только из открытых раньше)
  onOpen: cb => { ipcRenderer.removeAllListeners('pv-files'); ipcRenderer.on('pv-files', () => cb()); }
});
