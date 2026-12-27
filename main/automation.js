// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Автоматика и плагины в приложении: движок работает в главном процессе.
// Режимы: 'pc' — включена, 'off' — выключена.
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { app, shell } = require('electron');
const license = require('./license');

const ROOT = path.join(__dirname, '..');
const mod = (p) => import(pathToFileURL(path.join(ROOT, p)).href);

let cur = null; // { accId, engine }
let emit = () => {};
let accountsList = () => []; // [{ id, userId, username, session }] — из main.js
const accCache = new Map(); // id → account
let gen = 0;
let licTimer = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// перепроверить ключи платных плагинов; поменялось — включить/выключить плагины и обновить окно
async function licTick(force) {
  if (!cur) return;
  const e = cur.engine;
  const before = e.plugins.licSnapshot();
  const changed = await license.checkAll(e.plugins.fp(), force).catch(() => false);
  if (!cur || cur.engine !== e) return;
  await e.plugins.licSync(before);
  if (changed || force) emit({ type: 'plugins' });
}

const pluginsDir = () => path.join(app.getPath('userData'), 'plugins');

// Раньше сюда копировались примеры плагинов. Их больше нет — убираем старые копии (только наши, нетронутые).
const OLD_EXAMPLES = ['hello', 'keyword-alert', 'daily-report', 'bonus-after-delivery'];
function preparePlugins() {
  const dir = pluginsDir();
  fs.mkdirSync(dir, { recursive: true });
  const mark = path.join(dir, '.examples-removed');
  if (fs.existsSync(mark)) return;
  for (const id of OLD_EXAMPLES) {
    const f = path.join(dir, id + '.js');
    try {
      const src = fs.readFileSync(f, 'utf8');
      if (src.includes(`id: '${id}'`) && src.includes("author: 'Lumen'")) fs.unlinkSync(f);
    } catch {}
  }
  try {
    fs.writeFileSync(mark, '');
  } catch {}
}

async function attach(accId, session, mode) {
  const my = ++gen;
  if (cur && cur.accId === accId) return syncMode(mode);
  await detach();
  if (!accId || !session) return null;
  preparePlugins();
  const [{ Engine }, { accountFromSession }] = await Promise.all([mod('engine/engine.js'), mod('engine/node.js')]);
  const account = await accountFromSession(session);
  const me = await session.auth(false);
  if (my !== gen) return null;
  const accounts = async () => {
    const out = [];
    for (const a of accountsList()) {
      if (a.id === accId) {
        out.push({ id: a.id, userId: a.userId, username: a.username, active: true, account });
        continue;
      }
      if (!accCache.has(a.id)) accCache.set(a.id, await accountFromSession(a.session));
      const other = accCache.get(a.id);
      // без входа у аккаунта нет «я» (userId), и chats()/send() падали — плагины не видели
      // сообщения других аккаунтов, пока какой-нибудь другой плагин не вызовет auth сам.
      // Сессия общая с окном: обычно вход уже есть и запроса не будет.
      if (!other.me()) await other.auth(false).catch(() => {});
      out.push({ id: a.id, userId: a.userId, username: a.username, active: false, account: other });
    }
    return out;
  };
  const engine = new Engine({ account, dataDir: path.join(app.getPath('userData'), 'automation', String(me.userId)), pluginsDir: pluginsDir(), off: ['raise'], accounts });
  for (const ev of ['message', 'order', 'orderStatus', 'review', 'delivered', 'deliveryEmpty', 'deliveryFailed', 'command', 'notify', 'status', 'log']) {
    engine.on(ev, (data) => emit({ type: ev, data: slim(ev, data) }));
  }
  cur = { accId, engine };
  // платные плагины работают только с ключом. Свойство нельзя перезаписать из другого плагина
  Object.defineProperty(engine.plugins, 'license', { value: license, writable: false, configurable: false, enumerable: true });
  engine.plugins.licFp = String(me.userId);
  await engine.plugins.loadAll();
  // ключи проверяем до запуска (но не дольше 8 с — без интернета работает сохранённая проверка)
  const lic = license.checkAll(me.userId).catch(() => false);
  await Promise.race([lic, sleep(8000)]);
  await syncMode(mode);
  const snap = engine.plugins.licSnapshot();
  lic.then(async () => {
    if (cur?.engine !== engine) return;
    await engine.plugins.licSync(snap);
    emit({ type: 'plugins' });
  });
  clearInterval(licTimer);
  licTimer = setInterval(() => licTick(false), 30 * 60e3);
  return info();
}

// в окно отправляем только то, что нужно для уведомлений (без больших объектов)
function slim(ev, d) {
  if (!d) return d;
  if (ev === 'delivered' || ev === 'deliveryEmpty') return { order: d.order, rule: { id: d.rule.id, name: d.rule.name }, left: d.left === Infinity ? null : d.left, need: d.need };
  if (ev === 'deliveryFailed') return { order: d.order, rule: { id: d.rule.id, name: d.rule.name }, file: !!d.file };
  if (ev === 'review') return { orderId: d.orderId, rating: d.rating, text: d.text, buyer: d.buyer };
  if (ev === 'command') return { chat: d.chat, text: d.text, rule: { triggers: d.rule.triggers } };
  if (ev === 'message') return { chat: d.chat, text: d.text, author: d.author };
  return d;
}

async function syncMode(mode) {
  if (!cur) return null;
  const e = cur.engine;
  if (mode === 'pc' && !e.running) await e.start().catch((err) => e.log('error', 'Автоматика не запустилась: ' + err.message));
  if (mode !== 'pc' && e.running) await e.stop();
  return info();
}

async function detach() {
  clearInterval(licTimer);
  licTimer = null;
  if (cur?.engine.running) await cur.engine.stop().catch(() => {});
  else await cur?.engine.plugins.stopLive().catch(() => {});
  try {
    cur?.engine.plugins.flush();
  } catch {}
  cur = null;
}

function need() {
  if (!cur) throw new Error('Войди в аккаунт FunPay, чтобы настроить автоматику');
  return cur.engine;
}

function info() {
  if (!cur) return null;
  const e = cur.engine;
  return { cfg: e.cfg, info: e.info(), plugins: e.plugins.all(), events: e.events.slice(-60), rules: e.cfg.delivery.rules.map((r) => ({ id: r.id, count: e.infinite(r) ? null : e.products(r).length })) };
}

module.exports = {
  init(onEvent, opts = {}) {
    emit = onEvent;
    if (opts.accounts) accountsList = opts.accounts;
  },
  forgetAccount: (id) => accCache.delete(id),
  current: () => cur?.accId || null,
  // компьютер проснулся — движок минуту ждёт сеть, плагины не спамят ошибками
  wake: () => {
    if (cur && cur.engine && cur.engine.wake) cur.engine.wake();
  },
  attach,
  detach,
  syncMode,
  info,
  async setCfg(cfg) {
    const e = need();
    const { DEFAULTS } = await mod('engine/defaults.js');
    const { merge } = await mod('engine/store.js');
    e.cfgStore.data = merge(structuredClone(DEFAULTS), { ...cfg, plugins: e.cfg.plugins });
    e.saveCfg();
    return info();
  },
  products: (id) => need().products({ id }),
  setProducts(id, lines) {
    need().setProducts({ id }, lines);
    return info();
  },
  async plugin(action, id, a, b) {
    const e = need();
    if (action === 'toggle') await e.plugins.setEnabled(id, a);
    if (action === 'setting') e.plugins.setSetting(id, a, b);
    if (action === 'remove') await e.plugins.remove(id);
    if (action === 'reload') {
      await e.plugins.loadAll();
      if (e.running) await e.plugins.call('onStart', {});
    }
    if (action === 'call') return e.plugins.pageCall(id, a, b);
    if (action === 'install') {
      const p = await e.plugins.install(id, a);
      if (p.error) {
        await e.plugins.remove(p.id);
        throw new Error('Плагин не загрузился: ' + p.error);
      }
    }
    // ── ключи платных плагинов ──
    if (action === 'key' || action === 'bykey') {
      const fp = e.plugins.fp();
      if (!fp) throw new Error('Сначала войди в аккаунт FunPay');
      const before = e.plugins.licSnapshot();
      const r = await license.activate(action === 'key' ? id : null, action === 'key' ? a : id, fp);
      if (!e.plugins.list.has(r.id) || action === 'bykey') {   // плагина ещё нет или «по ключу» — скачиваем последнюю версию
        const f = await license.download(r.id, fp);
        const old = e.plugins.list.get(r.id);
        const p = await e.plugins.install(old?.file || f.filename, f.code);
        if (p.error) throw new Error('Плагин не загрузился: ' + p.error);
      }
      e.plugins.cfg(r.id).on = true;
      e.plugins.saveConf();
      await e.plugins.licSync(before);
      return Object.assign(info(), { added: r.id, name: r.name });
    }
    if (action === 'unkey') {
      const before = e.plugins.licSnapshot();
      license.forget(id);
      await e.plugins.licSync(before);
    }
    if (action === 'update') {
      const f = await license.download(id, e.plugins.fp());
      const old = e.plugins.list.get(id);
      const p = await e.plugins.install(old?.file || f.filename, f.code);
      if (p.error) throw new Error('Новая версия не загрузилась: ' + p.error);
    }
    if (action === 'liccheck') await licTick(true);
    if (action === 'folder') {
      preparePlugins();
      shell.openPath(pluginsDir());
    }
    return info();
  },
  pageHtml: (id) => (cur ? cur.engine.plugins.pageHtml(id) : null),
  async raiseNow() {
    return need().raiseDue(true);
  },
};
