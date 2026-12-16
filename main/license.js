// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Ключи платных плагинов (LMN-XXXX-XXXX-XXXX). Купить — в Telegram-боте Lumen («🧩 Плагины»).
// 1 ключ = 1 компьютер и до 3 аккаунтов FunPay на нём (MAX_FP). На сервере ключ привязан к первому аккаунту
// и этому ПК — серверу всегда шлём именно его, а остальные аккаунты (до MAX_FP) разрешаем здесь. Сервер: /api/license/activate, /api/license/check, /api/plugin/latest, /api/plugin/paid.
// Без интернета плагин работает ещё GRACE часов после последней удачной проверки.
const crypto = require('crypto');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { app } = require('electron');
const store = require('./store');

const API = process.env.LUMEN_API || 'https://lumenfp.online';
const GRACE = 72 * 3600e3;          // сколько работает без связи с сервером
const RECHECK = 6 * 3600e3;         // как часто перепроверять ключи
const PAID_TTL = 6 * 3600e3;        // как часто обновлять список платных плагинов
const KEY_RE = /^LMN-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const MAX_FP = 3;                   // на скольких аккаунтах FunPay одного ПК работает один ключ
// платные плагины, если сервер ещё ни разу не ответил (первый запуск без интернета)
const PAID_DEFAULT = ['eneba-tracker'];

const MSG = {
  not_found: 'Ключ не найден. Проверь, что ввёл его без ошибок.',
  banned: 'Ключ заблокирован. Напиши в поддержку Lumen.',
  bound_other: 'Ключ привязан к другому аккаунту FunPay или компьютеру. Отвяжи его в боте: «🧩 Плагины» → «Мои плагины» → «Отвязать».',
  not_activated: 'Введи ключ, чтобы включить плагин.',
  wrong_plugin: 'Этот ключ от другого плагина.',
  bad: 'Сначала войди в аккаунт FunPay.',
  offline: 'Нет связи с сервером Lumen — проверь интернет.',
};

const normKey = (k) => {
  const s = String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length === 15 && s.startsWith('LMN') ? `LMN-${s.slice(3, 7)}-${s.slice(7, 11)}-${s.slice(11)}` : String(k || '').trim().toUpperCase();
};

// ── ID компьютера: из системы (не меняется при переустановке Lumen), иначе — случайный, сохранённый ──
let devCache = '';
function systemId() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      return (/MachineGuid\s+REG_\w+\s+([\w-]+)/i.exec(out) || [])[1] || '';
    }
    if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 });
      return (/"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out) || [])[1] || '';
    }
    for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  } catch {}
  return '';
}
function deviceId() {
  if (devCache) return devCache;
  let raw = systemId();
  if (!raw) {
    raw = store.get('licDevRand', '');
    if (!raw) store.set('licDevRand', (raw = crypto.randomBytes(16).toString('hex')));
  }
  // в сервер уходит только хэш — сам ID системы не передаётся
  devCache = 'pc-' + crypto.createHash('sha256').update('lumen-plugins|' + raw).digest('hex').slice(0, 32);
  return devCache;
}

// ── запросы к серверу Lumen ──
async function req(path, body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(API + path, {
      method: body ? 'POST' : 'GET', signal: ctl.signal,
      headers: Object.assign({ 'User-Agent': 'Lumen-Desktop/' + app.getVersion() }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => null);
    if (!j) throw new Error('HTTP ' + r.status);
    return j;
  } finally {
    clearTimeout(t);
  }
}

// ── хранилище: { [id плагина]: { key, fp, ok, at, code, msg, latest } } ──
const all = () => store.get('pluginLic', {}) || {};
const saveAll = (v) => store.set('pluginLic', v);
const get = (id) => all()[id] || null;
function put(id, patch) {
  const a = all();
  a[id] = Object.assign({}, a[id] || {}, patch);
  saveAll(a);
  return a[id];
}

// ── список платных плагинов ──
let paidSet = new Set(store.get('pluginPaid', PAID_DEFAULT));
async function refreshPaid(force) {
  if (!force && Date.now() - (store.get('pluginPaidAt', 0) || 0) < PAID_TTL) return paidSet;
  try {
    const j = await req('/api/plugin/paid');
    if (j.ok && Array.isArray(j.items)) {
      const ids = j.items.map((x) => String(x.id || '')).filter(Boolean);
      // список с сервера только пополняет известные — пропавший из ответа плагин не становится бесплатным
      paidSet = new Set([...PAID_DEFAULT, ...store.get('pluginPaid', []), ...ids]);
      store.set('pluginPaid', [...paidSet]);
      store.set('pluginPaidAt', Date.now());
    }
  } catch {}
  return paidSet;
}
const isPaid = (id) => paidSet.has(String(id || ''));

// аккаунты FunPay, на которых работает ключ: первый (к нему привязан ключ на сервере) + добавленные здесь
const fpsOf = (l) => [...new Set([l?.fp, ...((l && l.fps) || [])].filter(Boolean).map(String))];
/** Добавить аккаунт к ключу, если есть место. → true, если аккаунт теперь в списке */
function addFp(id, fp) {
  const l = get(id);
  if (!l?.key || !l.ok || !fp) return false;
  const list = fpsOf(l);
  if (list.includes(String(fp))) return true;
  if (list.length >= MAX_FP) return false;
  put(id, { fps: [...list.slice(1), String(fp)] });
  return true;
}

/** Можно ли сейчас запускать плагин на этом аккаунте FunPay. Синхронно — из сохранённой проверки. */
function allowed(id, fp) {
  if (!isPaid(id)) return true;
  const l = get(id);
  return !!(l && l.ok && l.key && fpsOf(l).includes(String(fp || '')) && Date.now() - (l.at || 0) < GRACE);
}

/** Для окна: состояние ключа плагина. */
function state(id, fp) {
  if (!isPaid(id)) return null;
  const l = get(id) || {};
  const ok = allowed(id, fp);
  let msg = '';
  if (!l.key) msg = MSG.not_activated;
  else if (!ok && l.ok && !fpsOf(l).includes(String(fp || ''))) msg = `Ключ уже работает на ${MAX_FP} аккаунтах FunPay (ID ${fpsOf(l).join(', ')}). Переключись на один из них или отвяжи ключ в боте и введи заново.`;
  else if (!ok && l.ok) msg = MSG.offline;
  else if (!ok) msg = l.msg || MSG[l.code] || '';
  return { paid: true, key: l.key || '', ok, msg, latest: l.latest || '', fp: l.fp || null, fps: fpsOf(l), maxFp: MAX_FP };
}

/** Ввести ключ: привязать к аккаунту FunPay fp и этому ПК. id = null — плагин узнаём по ключу. → state + id */
async function activate(id, key, fp) {
  key = normKey(key);
  if (!KEY_RE.test(key)) throw new Error('Ключ выглядит так: LMN-XXXX-XXXX-XXXX');
  if (!fp) throw new Error(MSG.bad);
  // этот ключ уже работает на этом ПК (на другом аккаунте) — просто добавляем аккаунт, сервер не трогаем
  const same = Object.entries(all()).find(([pid, l]) => l.key === key && l.ok && (!id || pid === id));
  if (same) {
    const [pid] = same;
    await check(pid, fp);
    if (!get(pid)?.ok) throw new Error(get(pid)?.msg || MSG[get(pid)?.code] || 'Ключ не подошёл');
    if (!addFp(pid, fp)) throw new Error(`Ключ уже работает на ${MAX_FP} аккаунтах FunPay (ID ${fpsOf(get(pid)).join(', ')}). Больше нельзя — отвяжи ключ в боте и введи заново.`);
    return Object.assign(state(pid, fp), { id: pid, name: pid });
  }
  let j;
  try {
    j = await req('/api/license/activate', { key, fp: String(fp), device: deviceId() });
  } catch {
    throw new Error(MSG.offline);
  }
  if (!j.ok) {
    if (!id) throw new Error(j.msg || MSG[j.code] || 'Ключ не подошёл');
    put(id, { key, ok: false, code: j.code, msg: j.msg || MSG[j.code] || 'Ключ не подошёл', at: 0 });
    throw new Error(j.msg || MSG[j.code] || 'Ключ не подошёл');
  }
  if (!id) {
    id = String(j.plugin || '');
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) throw new Error('Сервер не сказал, от какого плагина ключ');
    paidSet.add(id);
    store.set('pluginPaid', [...paidSet]);
  } else if (j.plugin && j.plugin !== id) {
    throw new Error(`Это ключ от плагина «${j.name || j.plugin}», а не от этого.`);
  }
  put(id, { key, fp: String(fp), fps: [], ok: true, at: Date.now(), code: '', msg: '', latest: j.latest || '' });
  return Object.assign(state(id, fp), { id, name: j.name || id });
}

/** Перепроверить ключ на сервере. Нет связи — оставляем как было (работает ещё GRACE часов). */
async function check(id, fp) {
  const l = get(id);
  if (!l?.key || !fp) return state(id, fp);
  const bound = String(l.fp || fp);   // серверу — аккаунт, к которому ключ привязан там
  let j;
  try {
    j = await req('/api/license/check', { key: l.key, fp: bound, device: deviceId() });
  } catch {
    return state(id, fp);
  }
  if (j.ok && j.valid && (!j.plugin || j.plugin === id)) put(id, { fp: bound, ok: true, at: Date.now(), code: '', msg: '', latest: j.latest || '' });
  // ключ отвязали (сам в боте или админ) — сами не привязываем, иначе старый ПК заберёт ключ у нового. Пусть введут заново
  else if (j.ok && j.code === 'not_activated') put(id, { ok: false, at: 0, code: 'not_activated', msg: 'Ключ отвязан от этого ПК. Введи его снова, чтобы привязать сюда.' });
  else if (j.ok && j.code === 'bound_other' && String(l.fp) !== bound) return state(id, fp);            // старая запись без привязки — ключ не трогаем
  else if (j.ok || j.code) put(id, { ok: false, at: 0, code: j.code || 'bad', msg: j.msg || '' });
  return state(id, fp);
}

/** Перепроверить все ключи (при запуске, смене аккаунта и раз в 6 ч). → true, если что-то поменялось */
async function checkAll(fp, force) {
  await refreshPaid(force);
  let changed = false;
  for (const [id, l] of Object.entries(all())) {
    if (!l.key || !isPaid(id)) continue;
    // новый аккаунт в Lumen — ключ сам начинает работать и на нём, пока не занято MAX_FP мест
    if (fp && l.ok && !fpsOf(l).includes(String(fp)) && addFp(id, fp)) changed = true;
    if (!force && l.ok && fpsOf(l).includes(String(fp)) && Date.now() - (l.at || 0) < RECHECK) continue;
    const before = allowed(id, fp);
    await check(id, fp);
    if (allowed(id, fp) !== before) changed = true;
  }
  return changed;
}

/** Убрать ключ с этого компьютера (на сервере привязка остаётся — отвязать можно в боте). */
function forget(id) {
  const a = all();
  delete a[id];
  saveAll(a);
}

/** Скачать последнюю версию плагина (персональный файл). → { version, filename, code } */
async function download(id, fp) {
  const l = get(id);
  if (!l?.key) throw new Error(MSG.not_activated);
  const q = `?id=${encodeURIComponent(id)}&key=${encodeURIComponent(l.key)}&fp=${encodeURIComponent(l.fp || fp || '')}&device=${encodeURIComponent(deviceId())}&dl=1`;
  let j;
  try {
    j = await req('/api/plugin/latest' + q);
  } catch {
    throw new Error(MSG.offline);
  }
  if (!j.ok || typeof j.file !== 'string') throw new Error(j.msg || MSG[j.code] || 'Не получилось скачать');
  if (j.sha256 && crypto.createHash('sha256').update(j.file).digest('hex') !== j.sha256) throw new Error('Файл пришёл битым — попробуй ещё раз');
  put(id, { latest: j.version });
  return { version: j.version, filename: j.filename || id + '.js', code: j.file };
}

module.exports = { deviceId, isPaid, allowed, state, activate, check, checkAll, forget, download, refreshPaid, normKey };
