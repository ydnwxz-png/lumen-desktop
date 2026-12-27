// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('toastApi', {
  onToast: (fn) => ipcRenderer.on('toast', (_e, p) => fn(p)),
  mouse: (inside) => ipcRenderer.send('toast:mouse', inside),
  click: (node) => ipcRenderer.send('toast:click', node),
  quick: (q) => ipcRenderer.send('toast:quick', q),
  pick: (p) => ipcRenderer.send('toast:pick', p),
  onKey: (fn) => ipcRenderer.on('toast:key', (_e, i) => fn(i)),
  onDone: (fn) => ipcRenderer.on('toast:done', (_e, r) => fn(r)),
  empty: () => ipcRenderer.send('toast:empty'),
  size: (h) => ipcRenderer.send('toast:size', h),
});
