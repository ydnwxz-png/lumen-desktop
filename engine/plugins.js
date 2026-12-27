// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Плагины Lumen: обычные JS-файлы в папке plugins.
// Формат и API описаны в docs/PLUGINS.md.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fill } from './fill.js';
import { Store } from './store.js';

const HOOKS = ['onStart', 'onStop', 'onMessage', 'onOrder', 'onOrderStatus', 'onReview', 'onDelivery', 'onTick'];
const TIMEOUT = 30000;

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`не ответил за ${ms / 1000} с`)), ms))]);
const safeId = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'plugin';

export class Plugins {
  constructor(engine, dir) {
    this.e = engine;
    this.dir = dir;
    this.list = new Map(); // id -> { id, file, plugin, meta, error, store }
    // Вкл/выкл, настройки и данные плагинов — общие для всех аккаунтов (раньше были у каждого аккаунта свои,
    // и при смене аккаунта плагин «выключался»). Переносим старые настройки текущего аккаунта один раз.
    this.shared = new Store(path.join(dir, '.lumen', 'plugins.json'), { plugins: {} });
    // ключи платных плагинов: main/license.js подставляет { isPaid, allowed, state }. Нет — все плагины бесплатные (тесты, движок без окна)
    this.license = null;
    this.live = new Set();   // у кого уже вызван onStart и ещё не вызван onStop
    this.licFp = null;   // ID аккаунта FunPay, к которому привязываются ключи (тот, под которым работает автоматика)
  }

  fp() {
    return String(this.e.me?.userId ?? this.licFp ?? '');
  }

  /** Платный плагин работает только с действующим ключом на этом аккаунте FunPay и ПК. */
  licensed(id) {
    return !this.license || this.license.allowed(id, this.fp());
  }

  /** Что сейчас можно запускать: { id: true/false } — до и после проверки ключей, чтобы вызвать onStart / onStop. */
  licSnapshot() {
    const out = {};
    for (const p of this.list.values()) out[p.id] = this.enabled(p.id);
    return out;
  }

  async licSync(before) {
    for (const p of this.list.values()) {
      const was = !!before[p.id], now = this.enabled(p.id);
      if (was === now) continue;
      const hook = now ? 'onStart' : 'onStop';
      if (typeof p.plugin[hook] !== 'function') continue;
      now ? this.live.add(p.id) : this.live.delete(p.id);
      try {
        await withTimeout(Promise.resolve(p.plugin[hook].call(p.plugin, {}, this.api(p.id))), TIMEOUT);
      } catch (err) {
        this.e.log('error', `Плагин «${p.meta.name}»: ${err.message || err}`);
      }
    }
  }

  /** Остановить всё, что запущено: перед перезагрузкой плагинов, сменой аккаунта и выходом.
   *  Иначе таймеры плагина продолжали работать на старом аккаунте или запускались по второму разу. */
  async stopLive() {
    for (const id of [...this.live]) {
      this.live.delete(id);
      const p = this.list.get(id);
      if (typeof p?.plugin.onStop !== 'function') continue;
      try {
        await withTimeout(Promise.resolve(p.plugin.onStop.call(p.plugin, {}, this.api(id))), TIMEOUT);
      } catch (err) {
        this.e.log('error', `Плагин «${p.meta.name}»: ${err.message || err}`);
      }
    }
  }

  // старые настройки плагинов из настроек аккаунта → в общие (только то, чего там ещё нет)
  migrate() {
    const old = this.e.cfg?.plugins || {};
    let moved = false;
    for (const [id, c] of Object.entries(old)) {
      if (!this.shared.data.plugins[id]) {
        this.shared.data.plugins[id] = c;
        moved = true;
      }
    }
    if (moved) this.shared.flush();
  }

  get conf() {
    return this.shared.data.plugins;
  }

  saveConf() {
    this.shared.save();
  }

  flush() {
    this.shared.flush();
    for (const p of this.list.values()) if (p.store?.timer) p.store.flush();
  }

  cfg(id) {
    const c = this.conf;
    c[id] ||= { on: false, settings: {} };
    c[id].settings ||= {};
    return c[id];
  }

  enabled(id) {
    return !!this.conf[id]?.on && !this.list.get(id)?.error && this.licensed(id);
  }

  settings(id) {
    const p = this.list.get(id);
    const out = {};
    for (const s of p?.meta.settings || []) out[s.key] = s.default ?? (s.type === 'bool' ? false : '');
    return { ...out, ...this.cfg(id).settings };
  }

  async loadAll() {
    fs.mkdirSync(this.dir, { recursive: true });
    this.migrate();
    // плагины пишутся как ES-модули (export default); .cjs — для CommonJS
    const pj = path.join(this.dir, 'package.json');
    if (!fs.existsSync(pj)) fs.writeFileSync(pj, '{ "type": "module" }\n');
    const files = fs.readdirSync(this.dir).filter((f) => /\.(m?js|cjs)$/.test(f));
    await this.stopLive();
    for (const p of this.list.values()) if (p.store?.timer) p.store.flush();   // несохранённые данные — на диск, до перезагрузки
    this.list.clear();
    for (const f of files) await this.load(f);
    return this.all();
  }

  async load(file) {
    const full = path.join(this.dir, file);
    const fallbackId = safeId(file.replace(/\.(m?js|cjs)$/, ''));
    try {
      const mod = await import(pathToFileURL(full).href + '?v=' + fs.statSync(full).mtimeMs);
      let p = mod.default ?? mod;
      if (typeof p === 'function') p = await p();
      if (!p || typeof p !== 'object') throw new Error('файл ничего не экспортирует');
      const id = safeId(p.id || fallbackId);
      const meta = {
        name: String(p.name || id),
        version: String(p.version || '1.0'),
        author: String(p.author || ''),
        description: String(p.description || ''),
        settings: Array.isArray(p.settings) ? p.settings.filter((s) => s && s.key) : [],
        commands: Object.keys(p.commands || {}),
        hooks: HOOKS.filter((h) => typeof p[h] === 'function'),
        // своя страница в меню слева: page: { title, icon, html }
        page: p.page && typeof p.page.html === 'string' ? { title: String(p.page.title || p.name || id), icon: String(p.page.icon || 'layers') } : null,
      };
      const dataFile = path.join(this.dir, '.lumen', 'data', id + '.json');
      const oldFile = path.join(this.e.dir, 'plugins-data', id + '.json');
      if (!fs.existsSync(dataFile) && fs.existsSync(oldFile)) {
        try {
          fs.mkdirSync(path.dirname(dataFile), { recursive: true });
          fs.copyFileSync(oldFile, dataFile);
        } catch {}
      }
      const entry = { id, file, plugin: p, meta, error: null, store: new Store(dataFile, {}) };
      this.list.set(id, entry);
      return entry;
    } catch (err) {
      const entry = { id: fallbackId, file, plugin: {}, meta: { name: file, version: '', author: '', description: '', settings: [], commands: [], hooks: [], page: null }, error: err.message || String(err) };
      this.list.set(fallbackId, entry);
      this.e.log('error', `Плагин ${file} не загрузился: ${entry.error}`);
      return entry;
    }
  }

  all() {
    return [...this.list.values()].map((p) => ({ id: p.id, file: p.file, ...p.meta, on: this.enabled(p.id), want: !!this.conf[p.id]?.on, error: p.error, values: this.settings(p.id),
      lic: this.license ? this.license.state(p.id, this.fp()) : null }));
  }

  api(id) {
    const e = this.e;
    const entry = this.list.get(id);
    const name = entry?.meta.name || id;
    return {
      id,
      name,
      get me() {
        return e.me;
      },
      account: e.acc,
      engine: e,
      settings: this.settings(id),
      log: (t) => e.log('info', `[${name}] ${t}`),
      warn: (t) => e.log('warn', `[${name}] ${t}`),
      notify: (text, opts = {}) => e.emit('notify', { text: String(text), from: name, ...opts }),
      send: (chat, text) => e.send(chat, text, `плагин ${name}`),
      sendImage: (chat, data, fileName = 'image.png', mime = 'image/png') => e.sendImage(chat, data, fileName, mime),
      fill: (text, ctx) => fill(text, { myName: e.me?.username, ...ctx }),
      chatWith: (userId) => e.acc.chatWith(userId),
      // все аккаунты, добавленные в Lumen: [{ id, userId, username, active, account }]
      accounts: async () => {
        const list = e.accountsFn ? await e.accountsFn() : [{ id: '', userId: e.me?.userId, username: e.me?.username, active: true, account: e.acc }];
        // платный плагин видит только те аккаунты FunPay, на которых работает его ключ (до 3)
        if (this.license?.isPaid(id)) return list.filter((a) => this.license.allowed(id, a.userId));
        return list;
      },
      storage: {
        get: (k, d) => (entry.store.data[k] === undefined ? d : entry.store.data[k]),
        set: (k, v) => {
          entry.store.data[k] = v;
          entry.store.save();
        },
        remove: (k) => {
          delete entry.store.data[k];
          entry.store.save();
        },
      },
    };
  }

  /** HTML страницы плагина (только у включённого). */
  pageHtml(id) {
    const p = this.list.get(id);
    if (!p || !this.enabled(id) || typeof p.plugin.page?.html !== 'string') return null;
    return p.plugin.page.html;
  }

  /** Страница плагина вызывает его функцию: page.api[name](...args, api) */
  async pageCall(id, name, args) {
    const p = this.list.get(id);
    if (!p || !this.enabled(id)) throw new Error('Плагин выключен');
    const fn = p.plugin.page?.api?.[name];
    if (typeof fn !== 'function') throw new Error('В плагине нет функции ' + name);
    return withTimeout(Promise.resolve(fn.call(p.plugin, ...(Array.isArray(args) ? args : []), this.api(id))), 120000);
  }

  /** Вызвать обработчик у всех включённых плагинов. Ошибка одного не мешает остальным. */
  async call(hook, ev) {
    if (hook === 'onTick') return this.tick(ev);
    for (const p of this.list.values()) {
      if (hook === 'onStop' ? !this.live.has(p.id) : !this.enabled(p.id)) continue;
      if (hook === 'onStart') this.live.add(p.id);
      if (hook === 'onStop') this.live.delete(p.id);
      if (typeof p.plugin[hook] !== 'function') continue;
      try {
        await withTimeout(Promise.resolve(p.plugin[hook].call(p.plugin, ev, this.api(p.id))), TIMEOUT);
      } catch (err) {
        this.e.log('error', `Плагин «${p.meta.name}» (${hook}): ${err.message || err}`);
      }
    }
  }

  /** onTick — раз в минуту. Каждый плагин сам по себе: медленный не тормозит остальных и поднятие лотов,
   *  и не запускается заново, пока не закончил прошлый раз. Долго думать ему можно (сеть, сайты) — это не ошибка.
   *  Ошибки сразу после пробуждения компьютера (сети ещё нет) — тихо в журнал, без уведомления. */
  tick(ev) {
    for (const p of this.list.values()) {
      if (!this.enabled(p.id) || typeof p.plugin.onTick !== 'function') continue;
      const now = Date.now();
      if (p.tickAt) {
        if (now - p.tickAt > 5 * 60e3 && !p.tickWarned) {
          p.tickWarned = true;
          this.e.log('warn', `Плагин «${p.meta.name}»: onTick выполняется дольше 5 минут`);
        }
        continue;
      }
      p.tickAt = now;
      p.tickWarned = false;
      Promise.resolve()
        .then(() => p.plugin.onTick.call(p.plugin, ev, this.api(p.id)))
        .catch((err) => {
          const msg = `Плагин «${p.meta.name}» (onTick): ${err.message || err}`;
          const quiet = this.e.waking?.() || (p.tickErrAt && Date.now() - p.tickErrAt < 60 * 60e3 && p.tickErrMsg === msg);
          if (!quiet) {
            p.tickErrAt = Date.now();
            p.tickErrMsg = msg;
          }
          this.e.log(quiet ? 'warn' : 'error', msg);          // одна и та же ошибка — уведомление не чаще раза в час
        })
        .finally(() => {
          p.tickAt = 0;
        });
    }
  }

  async setEnabled(id, on) {
    const p = this.list.get(id);
    if (!p) throw new Error('Плагин не найден');
    if (on && p.error) throw new Error('Плагин с ошибкой: ' + p.error);
    if (on && !this.licensed(id)) throw new Error('Это платный плагин — сначала введи ключ');
    const was = this.enabled(id);
    this.cfg(id).on = !!on;
    this.saveConf();
    if (on && !was) this.live.add(id);
    if (!on) this.live.delete(id);
    try {
      if (on && !was && p.plugin.onStart) await withTimeout(Promise.resolve(p.plugin.onStart({}, this.api(id))), TIMEOUT);
      if (!on && was && p.plugin.onStop) await withTimeout(Promise.resolve(p.plugin.onStop({}, this.api(id))), TIMEOUT);
    } catch (err) {
      this.e.log('error', `Плагин «${p.meta.name}»: ${err.message || err}`);
    }
  }

  setSetting(id, key, value) {
    this.cfg(id).settings[key] = value;
    this.saveConf();
  }

  /** Установить плагин из кода. Новый плагин выключен, пока его не включат.
   *  Обновление уже включённого плагина (тот же файл или тот же id) — остаётся включённым. */
  async install(fileName, code) {
    if (!/\.(m?js|cjs)$/.test(fileName)) throw new Error('Нужен файл .js');
    if (Buffer.byteLength(code) > 2 * 1024 * 1024) throw new Error('Файл больше 2 МБ');
    fs.mkdirSync(this.dir, { recursive: true });
    const name = path.basename(fileName).replace(/[^\w.\-]+/g, '_');
    // тот же файл — или тот же плагин в файле с другим именем (из бота приходит eneba-tracker-1.8.0.js вместо …-1.7.0.js)
    const peek = (/^\s{0,4}id\s*:\s*['"]([\w-]{1,40})['"]/m.exec(code) || [])[1];
    const old = [...this.list.values()].find((p) => p.file === name) || (peek ? this.list.get(safeId(peek)) : null);
    const wasOn = !!(old && this.enabled(old.id));
    if (wasOn) await this.setEnabled(old.id, false);
    if (old?.store?.timer) old.store.flush();   // данные старой версии — на диск, чтобы новая их увидела
    fs.writeFileSync(path.join(this.dir, name), code);
    const entry = await this.load(name);
    if (old && old.id !== entry.id) this.list.delete(old.id);
    if (old && old.file !== name && old.id === entry.id) {   // старый файл этого плагина больше не нужен — иначе после перезапуска загрузятся оба
      try {
        fs.unlinkSync(path.join(this.dir, old.file));
      } catch {}
    }
    if (!entry.error && wasOn) await this.setEnabled(entry.id, true);
    return entry;
  }

  async remove(id) {
    const p = this.list.get(id);
    if (!p) return;
    if (this.enabled(id)) await this.setEnabled(id, false);
    try {
      fs.unlinkSync(path.join(this.dir, p.file));
    } catch {}
    this.list.delete(id);
    delete this.conf[id];
    this.saveConf();
  }

  /** Команды для Telegram от включённых плагинов: { '/cmd': {id, fn} } */
  commands() {
    const out = {};
    for (const p of this.list.values()) {
      if (!this.enabled(p.id)) continue;
      for (const [cmd, fn] of Object.entries(p.plugin.commands || {})) if (typeof fn === 'function') out[cmd.startsWith('/') ? cmd : '/' + cmd] = { id: p.id, fn };
    }
    return out;
  }
}
