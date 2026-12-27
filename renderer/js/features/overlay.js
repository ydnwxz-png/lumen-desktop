// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Оверлей поверх игры: данные и действия. Само окно — main/overlay.js, страница — renderer/overlay.html.
// Здесь же: сколько покупатель ждёт ответа, кто он, ответ Alt+1…3 из всплывашки и режим «Я в игре».
import { S, bus, persist, meta, saveSettings } from '../core/state.js';
import { fmtNum, plural, parseFpDate } from '../core/util.js';
import { err } from '../ui/kit.js';
import { CS, pollNow, setOverlayNode, reallyFocused } from './poller.js';
import { dndActive, dndOn, dndOff, dndTick } from './later.js';
import { raiseDue } from './raise.js';
import { clientFor } from './accounts.js';
import { loadSales, withTs, mainCur, calc, startOfDay } from '../views/stats.js';

const api = () => window.api?.ov;
const DAY = 86400e3;
const SYS = /^Покупатель|^Продавец|^FunPay|^The buyer|^The seller/i;
const PAID = /оплатил заказ|paid for order/i;
const isMac = /Mac/.test(navigator.platform);
const isSelfText = (t) => String(t || '').replace(/╭─\s*⤸[\s\S]*?╰\s?/, '').trim();

const O = { open: false, live: false, cur: null, page: null, msgs: [], loading: false, error: '', gen: 0, game: false, raise: '', layout: null, last: null, keyOk: true, was: '' };

// ---------------------------------------------------------------- кто ждёт ответа и сколько
const W = new Map(); // чат → { since, msg, auto }
const gone = new Map(); // чат → { since, msg } — сняли ожидание: вернём, если окажется, что писал всё-таки покупатель
let seeded = '';

function timeOf(c) {
  const d = /^\d{1,2}:\d{2}$/.test(c.time || '') ? parseFpDate('сегодня, ' + c.time) : null;
  if (!d) return startOfDay(Date.now()) - 1; // вчера и раньше — точного времени FunPay не даёт
  return Math.min(Date.now(), d.getTime() > Date.now() + 60e3 ? d.getTime() - DAY : d.getTime());
}

function onChats(list) {
  const acc = S.accId || 'demo';
  const before = W.size;
  if (seeded !== acc) {
    seeded = acc;
    for (const c of list) if (c.unread && (!SYS.test(c.preview) || PAID.test(c.preview))) W.set(c.id, { since: timeOf(c), msg: c.nodeMsg });
  }
  for (const c of list) {
    const w = W.get(c.id);
    if (!w || c.nodeMsg <= w.msg) continue;
    if (!c.unread && !w.auto) {
      gone.set(c.id, { since: w.since, msg: c.nodeMsg });
      W.delete(c.id);
    } else {
      w.msg = c.nodeMsg;
      if (!c.unread) w.auto = false;
    }
  }
  if (W.size !== before) bus.emit('waits');
  push();
}

function onIncoming(c) {
  const sys = SYS.test(c.preview || '');
  if (sys && !PAID.test(c.preview)) W.delete(c.id);
  else if (!W.has(c.id)) {
    const g = gone.get(c.id);
    W.set(c.id, { since: g && g.msg === c.nodeMsg ? g.since : Date.now(), msg: c.nodeMsg });
  }
  O.last = { id: c.id, at: Date.now() };
  if (PAID.test(c.preview || '') || /подтвердил|вернул деньги/i.test(c.preview || '')) setTimeout(freshSales, 4000);
  if (!sys) gameReply(c);
  bus.emit('waits');
  push();
}

/** С какого времени покупатель ждёт ответа (0 — не ждёт). */
export function waitSince(id) {
  const m = meta(id);
  return m.muted || m.archived ? 0 : W.get(id)?.since || 0;
}
export function waitText(since) {
  if (!since) return '';
  if (since < startOfDay(Date.now())) return 'давно';
  const m = Math.floor((Date.now() - since) / 60e3);
  return m < 1 ? '' : m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч`;
}
export const waitHot = (since) => !!since && Date.now() - since > 10 * 60e3;

// ---------------------------------------------------------------- продажи: «Сегодня», «Заказы», «Кто пишет»
const SL = { acc: '', items: null, at: 0, busy: false };
let buyers = new Map();

function setSales(items) {
  SL.items = items.sort((a, b) => b.ts - a.ts);
  buyers = new Map();
  for (const t of SL.items) {
    if (t.state === 'refunded' || !t.peer) continue;
    const b = buyers.get(t.peer) || { n: 0, sum: 0, cur: t.currency || '₽' };
    b.n++;
    if ((t.currency || '₽') === b.cur) b.sum += t.amount || 0;
    buyers.set(t.peer, b);
  }
}

async function allSales() {
  const acc = S.accId || 'demo';
  if (SL.busy || !S.me || (SL.acc === acc && SL.items)) return;
  SL.busy = true;
  try {
    const raw = await loadSales(startOfDay(Date.now()) - 120 * DAY, { pages: 40 });
    if ((S.accId || 'demo') !== acc) return;
    SL.acc = acc;
    SL.at = Date.now();
    setSales(withTs(raw));
  } catch {
  } finally {
    SL.busy = false;
    push();
  }
}

/** Свежая первая страница продаж — поверх того, что уже знаем. */
async function freshSales() {
  const acc = S.accId || 'demo';
  if (!SL.items || SL.acc !== acc) return allSales();
  if (S.demo || SL.busy || Date.now() - SL.at < 10e3) return;
  SL.busy = true;
  try {
    const { items } = await S.backend.trades('sales', '', '');
    if ((S.accId || 'demo') !== acc) return;
    const m = new Map(SL.items.map((t) => [t.id, t]));
    for (const t of withTs(items || [])) m.set(t.id, t);
    SL.at = Date.now();
    setSales([...m.values()]);
  } catch {
  } finally {
    SL.busy = false;
    push();
  }
}

/** «новый покупатель» или «покупал 3 раза на 1 240 ₽»; пусто — ещё не знаем. */
export function whoText(name) {
  if (!SL.items || SL.acc !== (S.accId || 'demo') || !name) return '';
  const b = buyers.get(name);
  return b ? `покупал ${b.n} ${plural(b.n, 'раз', 'раза', 'раз')} на ${fmtNum(Math.round(b.sum))} ${b.cur}` : 'новый покупатель';
}

// ---------------------------------------------------------------- режим «Я в игре»
const told = new Map(); // чат → когда предупредили
async function gameReply(c) {
  const text = S.settings.overlay.game;
  if (!O.game || !text || Date.now() - (told.get(c.id) || 0) < 6 * 3600e3) return;
  if (dndActive() && S.settings.dnd.reply) return; // уже отвечает «Не беспокоить»
  const be = S.backend;
  told.set(c.id, Date.now());
  // даём время автоматике и самому человеку: если уже ответили — не пишем
  await new Promise((r) => setTimeout(r, 12000));
  const w = W.get(c.id);
  if (!O.game || be !== S.backend || !w || meta(c.id).muted || (O.open && O.cur === c.id) || reallyFocused()) return void told.delete(c.id);
  try {
    w.auto = true; // «отвечу позже» — ещё не ответ, покупатель продолжает ждать
    await be.send(c.id, text);
    pollNow();
  } catch {
    w.auto = false;
    told.delete(c.id);
  }
}

// ---------------------------------------------------------------- отправка
async function send(node, text) {
  const m = /^acc:([^:]+):(.+)$/.exec(String(node));
  if (m && m[1] !== S.accId) {
    const { client } = await clientFor(m[1]);
    return client.send(m[2], text);
  }
  const id = m ? m[2] : String(node);
  await S.backend.send(id, text);
  W.delete(id);
  const c = CS.chats.find((x) => x.id === id);
  if (c?.unread) S.backend.markRead(id).catch(() => {}).finally(pollNow);
  else pollNow();
  push();
}

/** Готовые ответы для всплывашки (Alt+1…3). */
export const quickFor = () => (S.settings.overlay.on && window.api ? (S.settings.overlay.quick || []).filter((t) => t && t.trim()).slice(0, 3) : []);

async function quick({ node, i, id }) {
  const text = quickFor()[i];
  if (!text) return;
  if (!node) return api().done({ id, ok: true, text: `Это проверка. Покупателю ушло бы: ${text}` });
  try {
    await send(node, text);
    api().done({ id, ok: true, text });
  } catch (e) {
    api().done({ id, ok: false, text: e.message || 'нет связи' });
  }
}

// ---------------------------------------------------------------- чат в оверлее
async function select(id) {
  const my = ++O.gen;
  Object.assign(O, { cur: id, page: null, msgs: [], loading: true, error: '' });
  push(true);
  try {
    const p = await S.backend.openChat(id);
    if (my !== O.gen) return;
    O.page = p;
    O.msgs = p.messages || [];
    const c = CS.chats.find((x) => x.id === id);
    if (c?.unread) {
      c.unread = false;
      S.backend.markRead(id).catch(() => {});
      bus.emit('chats', CS.chats);
    }
    pollNow();
  } catch (e) {
    if (my !== O.gen) return;
    O.error = e.message || 'Чат не открылся';
  }
  O.loading = false;
  push(true);
}

function onMessages(node, list) {
  if (node !== O.cur || !O.page) return;
  const have = new Set(O.msgs.map((m) => m.id));
  const add = list.filter((m) => !have.has(m.id));
  if (!add.length) return;
  for (const m of add) {
    const i = O.msgs.findIndex((x) => x.pend && isMine(m) && x.text === m.text);
    if (i >= 0) O.msgs.splice(i, 1);
  }
  O.msgs = [...O.msgs.filter((m) => !m.pend), ...add, ...O.msgs.filter((m) => m.pend)].slice(-80);
  push(true);
}
const isMine = (m) => m.pend || String(m.authorId) === String(S.me?.userId);

async function sendHere(id, text) {
  text = String(text || '').trim();
  if (!text || id !== O.cur || !O.page) return;
  const p = { id: 'p' + Date.now(), pend: true, text };
  O.msgs = [...O.msgs, p];
  push(true);
  try {
    await send(id, text);
    // своё сообщение придёт с опросом; если нет — через время уберём «отправляется»
    setTimeout(() => {
      if (O.msgs.includes(p)) (p.pend = false), (p.authorId = S.me?.userId), push();
    }, 15000);
  } catch (e) {
    p.fail = e.message || 'не ушло';
    push(true);
  }
}

// ---------------------------------------------------------------- что показать
function snapshot() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k) => cs.getPropertyValue(k).trim();
  const list = CS.chats.filter((c) => !meta(c.id).archived);
  const waits = list.filter((c) => waitSince(c.id));
  const top = [...waits.sort((a, b) => waitSince(a.id) - waitSince(b.id)), ...list.filter((c) => !waitSince(c.id))];
  // порядок не должен прыгать, пока читаешь: ждущие сверху, дальше — как на FunPay
  const chats = top.slice(0, 25).map((c) => ({ id: c.id, name: c.name, prev: isSelfText(c.preview) || 'Изображение', av: c.avatar, un: !!c.unread, since: waitSince(c.id) }));
  if (O.cur && !chats.some((c) => c.id === O.cur)) {
    const c = CS.chats.find((x) => x.id === O.cur);
    if (c) chats.push({ id: c.id, name: c.name, prev: isSelfText(c.preview), av: c.avatar, un: false, since: 0 });
  }
  const c = CS.chats.find((x) => x.id === O.cur);
  const ok = SL.items && SL.acc === (S.accId || 'demo');
  const cur = ok ? mainCur(SL.items) : '₽';
  const t = ok ? calc(SL.items, startOfDay(Date.now()), Date.now() + 1, cur) : null;
  const ST = { paid: 'ждёт подтверждения', closed: 'закрыт', refunded: 'возврат' };
  return {
    on: !!S.me,
    look: { a1: v('--a1'), a2: v('--a2'), rgb: v('--a-rgb'), on: v('--on-accent'), op: S.settings.overlay.op, anim: S.settings.animations !== false },
    key: keyName(S.settings.overlay.key),
    layout: O.layout,
    chats,
    waitN: waits.length,
    cur: O.cur && {
      id: O.cur,
      name: O.page?.peerName || c?.name || '',
      lot: O.page?.lotName || '',
      who: whoText(O.page?.peerName || c?.name),
      since: waitSince(O.cur),
      loading: O.loading,
      error: O.error,
      msgs: O.msgs.slice(-40).map((m) => ({ id: m.id, me: isMine(m), sys: !m.pend && String(m.authorId) === '0', text: isSelfText(m.text), img: m.thumb || m.image || '', pend: !!m.pend && !m.fail, fail: m.fail || '' })),
    },
    quick: quickFor(),
    today: t && { sum: Math.round(t.revenue), cur, n: t.orders },
    orders: ok ? SL.items.slice(0, 4).map((x) => ({ id: x.id, peer: x.peer, av: x.peerAvatar || '', desc: x.desc || '', price: `${fmtNum(x.amount || 0)} ${x.currency || '₽'}`, st: ST[x.state] || '', state: x.state })) : null,
    ctl: { auto: S.settings.automation?.mode === 'pc', demo: !!S.demo, dnd: dndActive(), game: O.game, raise: O.raise },
  };
}

let timer = null;
function push(now) {
  if (!api() || !(O.open || O.live)) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      O.live = await api().push(snapshot());
    } catch {}
  }, now === true ? 0 : 90);
}

export const keyName = (k) => String(k || '').split('+').map((x) => (isMac ? { Alt: '⌥', Control: '⌃', Command: '⌘', Shift: '⇧' }[x] || x : { Control: 'Ctrl' }[x] || x)).join(isMac ? ' ' : ' + ');
export const overlayOpen = () => O.open;
export const toggleOverlay = () => api()?.toggle();

/** Включить/выключить и поменять клавишу. false — клавиша занята другой программой. */
export async function syncOverlay() {
  if (!api()) return true;
  const { on, key } = S.settings.overlay;
  const sig = `${on}|${key}`;
  if (sig === O.was) return O.keyOk;
  O.was = sig;
  if (!on) O.game = false;
  try {
    O.keyOk = await api().cfg({ on, key });
  } catch {
    O.keyOk = false;
  }
  return O.keyOk;
}

const ACT = {
  open() {
    O.open = true;
    const fresh = O.last && Date.now() - O.last.at < 60e3 && CS.chats.some((c) => c.id === O.last.id) ? O.last.id : null;
    const waits = CS.chats.filter((c) => waitSince(c.id)).sort((a, b) => waitSince(a.id) - waitSince(b.id));
    const id = fresh || waits[0]?.id || O.cur || CS.chats[0]?.id;
    push(true);
    if (id && S.me) select(id);
    freshSales();
  },
  close() {
    O.open = false;
    O.gen++;
    O.page = null; // дальше чат опрашивает основное окно; при открытии загрузим заново
    O.live = true;
    push(true);
  },
  sel: (m) => m.id !== O.cur || O.error ? select(m.id) : null,
  peer(m) {
    const c = CS.chats.find((x) => x.name === m.name);
    if (c) select(c.id);
  },
  send: (m) => sendHere(m.id, m.text),
  layout: (m) => persist.set('ovLayout', (O.layout = m.layout)),
  dnd() {
    dndActive() ? dndOff() : dndOn();
    saveSettings();
    dndTick();
    push(true);
  },
  game() {
    O.game = !O.game;
    if (O.game) told.clear();
    push(true);
  },
  async auto() {
    if (S.demo) return;
    const v = S.settings.automation?.mode === 'pc' ? 'off' : 'pc';
    S.settings.automation = { ...(S.settings.automation || {}), mode: v };
    saveSettings();
    push(true);
    try {
      await window.api.auto.mode(v);
    } catch (e) {
      err('Автоматика', e);
    }
  },
  async raise() {
    if (O.raise === 'run') return;
    O.raise = 'run';
    push(true);
    try {
      const r = await raiseDue(true);
      const n = r.filter((x) => x.ok).length;
      O.raise = n ? `Подняты: ${n}` : r[0]?.msg || 'Поднимать нечего';
    } catch (e) {
      O.raise = e.message || 'Не вышло';
    }
    push(true);
    setTimeout(() => ((O.raise = ''), push()), 6000);
  },
  quick,
};

export async function initOverlay() {
  if (!api()) return;
  O.layout = await persist.get('ovLayout', null);
  window.api.app.on('ov:cmd', (m) => ACT[m?.t]?.(m));
  setOverlayNode(() => (O.open && O.page && O.cur ? { node: O.cur, lastId: O.msgs.reduce((a, m) => (m.pend ? a : Math.max(a, +m.id || 0)), 0) } : null));
  bus.on('chats', onChats);
  bus.on('incoming', onIncoming);
  bus.on('messages', onMessages);
  bus.on('auto-reply', (id) => W.get(id) && (W.get(id).auto = true));
  bus.on('meta', () => push());
  bus.on('dnd', () => push());
  bus.on('settings', () => (syncOverlay(), push()));
  bus.on('account', () => {
    W.clear();
    gone.clear();
    told.clear();
    seeded = '';
    O.gen++;
    Object.assign(O, { cur: null, page: null, msgs: [], loading: false, error: '', last: null });
    SL.items = null;
    buyers = new Map();
    push();
  });
  bus.on('me', () => {
    push();
    if (S.settings.overlay.on && !SL.items) setTimeout(allSales, S.demo ? 500 : 25e3);
  });
  setInterval(() => push(), 60e3); // после полуночи «Сегодня» начинается заново
  syncOverlay();
}
