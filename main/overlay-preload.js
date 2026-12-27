// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ov', {
  on: (ch, fn) => ['ov:state', 'ov:mode'].includes(ch) && ipcRenderer.on(ch, (_e, m) => fn(m)),
  cmd: (m) => ipcRenderer.send('ov:cmd', m),
});
