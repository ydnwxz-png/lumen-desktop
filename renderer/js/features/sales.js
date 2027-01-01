// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Продажи: один раз загрузили — дальше помним (и после перезапуска) и спрашиваем у FunPay только новое.
// Общий список для Главной, Статистики, оверлея и карточки покупателя.
import { S } from '../core/state.js';
import { parseFpDate } from '../core/util.js';

const FRESH = 5 * 60e3;
const FULL = 24 * 3600e3; // раз в сутки перечитываем целиком: поздние возвраты
const MSK = 3 * 3600e3;
let cache = null; // { acc, at, fullAt, cutoff, items }
const flying = new Map(); // acc → { cutoff, p }

// ── память на диске ──
let dbp = null;
const db = () =>
  (dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open('lumen-sales', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('s');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
async function io(mode, fn) {
  try {
    const d = await db();
    return await new Promise((ok, no) => {
      const r = fn(d.transaction('s', mode).objectStore('s'));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  } catch {
    return null; // нет доступа к диску — просто работаем без памяти
  }
}

const p2 = (n) => String(n).padStart(2, '0');
/** «сегодня, 18:20» → «01.01.2027, 18:20»: завтра «сегодня» будет уже неправдой. Время оставляем как у FunPay. */
function absDate(t) {
  if (/^\d\d\.\d\d\.\d{4}/.test(t.date)) return t;
  const d = parseFpDate(t.date);
  if (!d) return t;
  const m = new Date(d.getTime() + MSK);
  const time = /\d:\d\d/.test(t.date) ? `, ${p2(m.getUTCHours())}:${p2(m.getUTCMinutes())}` : '';
  return { ...t, date: `${p2(m.getUTCDate())}.${p2(m.getUTCMonth() + 1)}.${m.getUTCFullYear()}${time}` };
}
const at = (t) => parseFpDate(t.date)?.getTime() || 0;

function keep(c) {
  cache = c;
  if (!c.items.partial) io('readwrite', (s) => s.put({ ...c, items: [...c.items] }, String(c.acc)));
}

/** Свежие строки поверх тех, что помним. */
function over(old, fresh) {
  const ids = new Set(fresh.map((t) => t.id));
  return [...fresh, ...old.filter((t) => !ids.has(t.id))];
}

/** Кто-то уже загрузил свежую страницу продаж — запомнить, чтобы не спрашивать ещё раз. */
export function mergeSales(items) {
  if (!cache || cache.acc !== S.accId || !items?.length || cache.items.partial) return;
  cache.items = over(cache.items, items.map(absDate));
}

/** Продажи с даты cutoff (0 — все). onOld — сразу отдать то, что помним, пока идёт обновление;
    onPart — первая загрузка долгая, отдаём по мере поступления. */
export async function loadSales(cutoff, { force = false, pages = 60, progress, onOld, onPart } = {}) {
  const be = S.backend;
  const acc = S.accId;
  if (S.demo) return be.salesSince(cutoff, pages, progress);
  if (cache?.acc !== acc) {
    const d = await io('readonly', (s) => s.get(String(acc)));
    if (be !== S.backend) throw new Error('Аккаунт сменился');
    if (cache?.acc !== acc && d?.items) cache = d;
  }
  const c = cache?.acc === acc && cache.cutoff <= cutoff ? cache : null;
  if (!force && c && !c.items.partial && Date.now() - c.at < FRESH) return c.items;
  if (c && onOld) onOld(c.items);
  const f = flying.get(acc);
  if (f && !force && f.cutoff <= cutoff) return f.p;
  const p = (async () => {
    const r = c && !force && !c.items.partial && Date.now() - c.fullAt < FULL ? await update(be, c, pages, progress) : null;
    const items = r || (await be.salesSince(cutoff, pages, (n, list) => (progress?.(n), !c && list && onPart?.(list))));
    const list = r ? items : items.map(absDate);
    if (items.partial) list.partial = true;
    if (be === S.backend) keep({ acc, at: Date.now(), fullAt: r ? c.fullAt : Date.now(), cutoff: r ? c.cutoff : cutoff, items: list });
    return list;
  })();
  flying.set(acc, { cutoff, p });
  p.catch(() => {}).then(() => flying.get(acc)?.p === p && flying.delete(acc));
  return p;
}

/** Только новое: листаем, пока не дойдём до уже известных. null — не дошли, нужна полная загрузка. */
async function update(be, c, pages, progress) {
  const known = new Map(c.items.map((t) => [t.id, t.state]));
  const fresh = [];
  let cont = '';
  let met = false;
  for (let i = 0; i < pages && !met; i++) {
    if (i) await new Promise((r) => setTimeout(r, 700));
    const { items, next } = await be.trades('sales', '', cont);
    fresh.push(...items.map(absDate));
    progress?.(fresh.length);
    met = !next || (items.length > 0 && items.some((t) => known.has(t.id)));
    cont = next;
  }
  if (!met) return null;
  const list = over(c.items, fresh);
  // старые «оплачен» на первых страницах уже не видны: спрашиваем список неподтверждённых — кого там нет, тот закрыт
  const seen = new Set(fresh.map((t) => t.id));
  const wait = list.filter((t) => t.state === 'paid' && !seen.has(t.id));
  if (wait.length) {
    const paid = new Set();
    let full = false;
    cont = '';
    for (let i = 0; i < 4 && !full; i++) {
      if (i) await new Promise((r) => setTimeout(r, 700));
      const { items, next } = await be.trades('sales', 'paid', cont);
      items.forEach((t) => paid.add(t.id));
      full = !next;
      cont = next;
    }
    if (full) for (const t of wait) if (!paid.has(t.id)) Object.assign(t, { state: 'closed', statusText: 'Закрыт' });
  }
  return list.sort((a, b) => at(b) - at(a));
}
