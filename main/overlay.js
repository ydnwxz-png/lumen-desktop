// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Оверлей поверх игры: прозрачное окно на весь экран по клавише, а в игре — только закреплённые панели.
// Здесь только окно и клавиши. Данные и действия — в главном окне (renderer/js/features/overlay.js).
const { BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

module.exports = function overlay({ root, handle, main }) {
  let win = null;
  let loaded = null;
  let cfg = { on: false, key: '' };
  let keyOk = true;
  let open = false;
  let openedAt = 0;
  let area = null; // экран, на котором открывали (пиксели окна)
  let box = null; // где закреплённые панели (доли экрана), null — ничего не закреплено
  let state = null; // последнее состояние от главного окна — для только что созданного окна
  let kill = null;
  let painted = null;

  const alive = () => win && !win.isDestroyed();
  const tell = (m) => {
    const w = main();
    if (w && !w.isDestroyed()) w.webContents.send('ov:cmd', m);
  };
  const post = (ch, m) => alive() && win.webContents.send(ch, m);

  function create() {
    if (alive()) return loaded;
    win = new BrowserWindow({
      width: 800,
      height: 500,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      thickFrame: false,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      title: 'Lumen — оверлей',
      ...(isMac ? { type: 'panel' } : {}),
      webPreferences: { preload: path.join(root, 'main', 'overlay-preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    const w = win;
    w.setAlwaysOnTop(true, 'screen-saver');
    if (isMac) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.on('close', () => (open = false));
    w.on('closed', () => {
      if (win === w) win = null;
    });
    // переключился на другую программу — оверлей не должен остаться висеть поверх неё
    w.on('blur', () => {
      if (open && Date.now() - openedAt > 700) hide(true);
    });
    loaded = new Promise((r) => w.webContents.once('did-finish-load', r)).then(() => state && post('ov:state', state));
    w.loadFile(path.join(root, 'renderer', 'overlay.html'));
    return loaded;
  }

  async function show() {
    if (open || !cfg.on) return;
    open = true;
    openedAt = Date.now();
    clearTimeout(kill);
    tell({ t: 'open' });
    await create();
    if (!alive() || !open) return;
    area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
    win.hide();
    win.setIgnoreMouseEvents(false);
    win.setFocusable(true);
    if (isWin) win.setSkipTaskbar(true);
    win.setBounds(area);
    const ready = new Promise((r) => ((painted = r), setTimeout(r, 160)));
    post('ov:mode', { open: true, w: area.width, h: area.height });
    await ready;
    if (!alive() || !open) return;
    openedAt = Date.now();
    win.setAlwaysOnTop(true, 'screen-saver');
    win.show();
    win.moveTop();
    win.focus();
    win.webContents.focus();
  }

  /** Закрыть: фокус возвращается игре, закреплённые панели остаются маленьким окном, сквозь которое проходят клики. */
  function hide(lost = false) {
    if (!open) return;
    open = false;
    tell({ t: 'close' });
    if (!alive()) return;
    if (!lost && isWin) win.blur();
    win.hide();
    win.setFocusable(false);
    win.setIgnoreMouseEvents(true);
    box = null;
    post('ov:mode', { open: false, w: area.width, h: area.height });
    clearTimeout(kill);
    kill = setTimeout(() => !open && !box && alive() && win.destroy(), 5 * 60e3);
  }

  function pins() {
    if (open || !alive()) return;
    const w = main();
    const own = w && !w.isDestroyed() && w.isVisible() && w.isFocused();
    if (!box || !cfg.on || own) return void (win.isVisible() && win.hide());
    win.setBounds({ x: Math.round(area.x + box.x * area.width), y: Math.round(area.y + box.y * area.height), width: Math.ceil(box.w * area.width) + 1, height: Math.ceil(box.h * area.height) + 1 });
    if (!win.isVisible()) win.showInactive();
    win.setAlwaysOnTop(true, 'screen-saver');
  }

  function bind() {
    globalShortcut.unregisterAll();
    keyOk = true;
    if (cfg.on && cfg.key) {
      try {
        keyOk = globalShortcut.register(cfg.key, () => (open ? hide() : show()));
      } catch {
        keyOk = false;
      }
    }
    return keyOk;
  }

  // ---- быстрые ответы: Alt+1…3 работают, только пока на экране всплыло сообщение
  let quick = null;
  function setQuick(q) {
    if (quick) for (const k of quick.keys) globalShortcut.unregister(k);
    quick = null;
    if (!q || !cfg.on) return;
    const keys = [];
    for (let i = 0; i < Math.min(3, q.n); i++) {
      const k = `Alt+${i + 1}`;
      try {
        if (globalShortcut.register(k, () => q.pick(i))) keys.push(k);
      } catch {}
    }
    quick = { keys };
  }

  const mine = (e) => alive() && e.sender === win.webContents;
  ipcMain.on('ov:cmd', (e, m) => {
    if (!mine(e) || !m) return;
    if (m.t === 'hide') return hide();
    if (m.t === 'painted') return painted && painted();
    if (m.t === 'box') {
      box = m.box && m.box.w > 0 && m.box.h > 0 ? m.box : null;
      return pins();
    }
    tell(m);
  });
  handle('ov:cfg', (c) => {
    cfg = { on: !!c.on, key: String(c.key || '') };
    const ok = bind();
    if (!cfg.on) {
      if (open) hide();
      if (alive()) win.destroy();
    }
    return ok;
  });
  handle('ov:push', (s) => {
    state = s;
    post('ov:state', s);
    return alive();
  });
  handle('ov:toggle', () => (open ? hide() : show()));

  return { pins, setQuick, tell, isOpen: () => open, stop: () => globalShortcut.unregisterAll() };
};
