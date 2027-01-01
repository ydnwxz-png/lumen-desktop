// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Оверлей поверх игры: данные и действия. Само окно — main/overlay.js, страница — renderer/overlay.html.
// Здесь же: сколько покупатель ждёт ответа, кто он, ответ Alt+1…3 из всплывашки и режим «Я в игре».
import { S, bus, persist, meta, saveSettings } from '../core/state.js';
import { fmtNum, plural, parseFpDate } from '../core/util.js';
import { err } from '../ui/kit.js';
import { sendOnce, isSending } from '../core/once.js';
import { CS, pollNow, setOverlayNode, reallyFocused } from './poller.js';
import { dndActive, dndOn, dndOff, dndTick } from './later.js';
import { raiseDue } from './raise.js';
import { accountsList, clientFor } from './accounts.js';
import { loadSales, mergeSales, withTs, mainCur, calc, startOfDay } from '../views/stats.js';

const api = () => window.api?.ov;
const DAY = 86400e3;
const SYS = /^Покупатель|^Продавец|^FunPay|^The buyer|^The seller/i;
const PAID = /оплатил заказ|paid for order/i;
const isMac = /Mac/.test(navigator.platform);
const isSelfText = (t) => String(t || '').replace(/╭─\s*⤸[\s\S]*?╰\s?/, '').trim();

const O = { open: false, live: false, cur: null, page: null, msgs: [], loading: false, error: '', gen: 0, game: false, raise: '', layout: null, last: null, keyOk: true, was: '', accN: 1, hi: true };

// ---------------------------------------------------------------- другие аккаунты: их чаты приносит watch.js
const X = new Map(); // accId → { who, client, me, chats, sales, salesAt }
const NODE = /^acc:([^:]+):(.+)$/;
const many = () => S.settings.overlay.all && X.size > 0;
/** Чат из списка → с каким аккаунтом работать. Свой — просто id, чужой — «acc:аккаунт:id». */
async function at(id) {
  const m = NODE.exec(String(id));
  if (!m || m[1] === (S.accId || 'demo')) return { own: true, be: S.backend, node: m ? m[2] : String(id), my: String(S.me?.userId || '') };
  const x = X.get(m[1]) || (await clientFor(m[1]));
  return { own: false, be: x.client, node: m[2], my: String(x.me?.userId || ''), who: x.who || x.me?.username || '' };
}
function chatOf(id) {
  const m = NODE.exec(String(id));
  return m ? X.get(m[1])?.chats.find((c) => c.id === m[2]) : CS.chats.find((c) => c.id === id);
}

// ---------------------------------------------------------------- кто ждёт ответа и сколько
const W = new Map(); // чат → { since, msg, auto }
const gone = new Map(); // чат → { since, msg } — сняли ожидание: вернём, если окажется, что писал всё-таки покупатель
const seeded = new Set();
// «спасибо», «ок», «всё работает» — человек закончил разговор, отвечать не на что
const BYE = /^[\s.,!)(\p{Extended_Pictographic}\u{FE0F}]*(ок(ей)?|окей|понял[а]?|понятно|ясно|хорошо|ладно|супер|класс|топ|спс|спасибо|благодарю|пасиб[ао]?|всё работает|все работает|работает|подтвердил[а]?|отзыв оставил[а]?|thanks?|thank you|thx|ty|ok(ay)?|good)?([\s.,!)(\p{Extended_Pictographic}\u{FE0F}]+(большое|огромное|вам|тебе|всё|все|работает|бро|брат|друг|спасибо|much|you|very|а|о|за|быстро|помощь|you))*[\s.,!)(\p{Extended_Pictographic}\u{FE0F}]*$/iu;
let Q = {}; // чат → [последнее сообщение, с какого времени ждёт (0 — не ждёт)]: чтобы не спрашивать FunPay заново
const saveQ = () => {
  const k = Object.keys(Q);
  if (k.length > 500) for (const x of k.slice(0, k.length - 400)) delete Q[x];
  persist.set('ovWait', Q);
};

/** По переписке: ждёт ли покупатель ответа и с какого времени. */
export function waitFrom(messages, my, auto = []) {
  let since = 0;
  let last = true;
  for (const m of [...messages].reverse()) {
    const a = String(m.authorId);
    const t = String(m.text || '').trim();
    if (a === my) {
      if (auto.includes(t)) continue; // «сейчас играю, отвечу позже» — ещё не ответ
      break;
    }
    const sys = a === '0';
    if (sys && !PAID.test(t)) {
      if (/подтвердил|вернул|отзыв|confirmed|refund|feedback/i.test(t)) break;
      continue;
    }
    if (last && !sys && t && BYE.test(t)) return 0;
    last = false;
    since = parseFpDate(m.dateRaw)?.getTime() || since || Date.now();
  }
  return since;
}

// Прочитан, но ответа не было: последнего автора в списке не видно, поэтому не спеша смотрим переписку
const todo = [];
let looking = false;
async function look() {
  if (looking) return;
  looking = true;
  while (todo.length) {
    const { id, msg, c } = todo.shift();
    await new Promise((r) => setTimeout(r, S.demo ? 5 : 4000));
    if (!S.me || !S.settings.overlay.wait || W.has(id) || chatOf(id)?.nodeMsg !== msg) continue;
    try {
      const { be, node, my } = await at(id);
      const { messages } = await be.history(node);
      if (chatOf(id)?.nodeMsg !== msg) continue;
      const since = (messages || []).length ? waitFrom(messages, my, [S.settings.overlay.game, S.settings.dnd?.text].map((x) => String(x || '').trim())) : 0;
      Q[id] = [msg, since];
      if (since) W.set(id, { since, msg });
      saveQ();
      if (since) bus.emit('waits'), push();
    } catch (e) {
      if (/429|не спешить|подождать/.test(e.message || '')) await new Promise((r) => setTimeout(r, 60e3));
    }
  }
  looking = false;
}

function seed(list, pref) {
  let n = 0;
  for (const c of list) {
    const id = pref + c.id;
    if (Q[id] && Q[id][0] === c.nodeMsg) {
      if (Q[id][1]) W.set(id, { since: Q[id][1], msg: c.nodeMsg });
      continue;
    }
    if (c.unread) {
      if (!(c.preview && BYE.test(c.preview)) && (!SYS.test(c.preview) || PAID.test(c.preview))) W.set(id, { since: timeOf(c), msg: c.nodeMsg });
    } else if (n < 15 && /^\d{1,2}:\d{2}$|вчера|yesterday/i.test(c.time || '') && !(SYS.test(c.preview) && !PAID.test(c.preview))) {
      n++;
      todo.push({ id, msg: c.nodeMsg, c });
    }
  }
  setTimeout(look, S.demo ? 300 : 12e3);
}

function timeOf(c) {
  const d = /^\d{1,2}:\d{2}$/.test(c.time || '') ? parseFpDate('сегодня, ' + c.time) : null;
  if (!d) return startOfDay(Date.now()) - 1; // вчера и раньше — точного времени FunPay не даёт
  return Math.min(Date.now(), d.getTime() > Date.now() + 60e3 ? d.getTime() - DAY : d.getTime());
}

function onChats(list, pref = '') {
  const before = W.size;
  const key = pref || 'own';
  if (!seeded.has(key) && list.length) {
    seeded.add(key);
    seed(list, pref);
  }
  for (const c of list) {
    const id = pref + c.id;
    const w = W.get(id);
    if (!w || c.nodeMsg <= w.msg) continue;
    if (!c.unread && !w.auto) {
      gone.set(id, { since: w.since, msg: c.nodeMsg });
      W.delete(id);
    } else {
      w.msg = c.nodeMsg;
      if (!c.unread) w.auto = false;
    }
  }
  if (W.size !== before) bus.emit('waits');
  push();
}

function onIncoming(c, pref = '') {
  const id = pref + c.id;
  const t = c.preview || '';
  const sys = SYS.test(t);
  if ((sys && !PAID.test(t)) || (t && BYE.test(t))) W.delete(id);
  else if (!W.has(id)) {
    const g = gone.get(id);
    W.set(id, { since: g && g.msg === c.nodeMsg ? g.since : Date.now(), msg: c.nodeMsg });
  }
  O.last = { id, at: Date.now() };
  if (PAID.test(t) || /подтвердил|вернул деньги/i.test(t)) setTimeout(() => (pref ? otherSales(true) : freshSales()), 4000);
  if (!sys && (!pref || many())) gameReply(id, c.nodeMsg);
  bus.emit('waits');
  push();
}

/** С какого времени покупатель ждёт ответа (0 — не ждёт). */
export function waitSince(id) {
  const m = meta(id);
  return m.muted || m.archived ? 0 : W.get(id)?.since || 0;
}
/** «Не ждёт»: отвечать не на что — убираем время до следующего сообщения. */
export function waitDrop(id) {
  const w = W.get(id);
  if (!w) return;
  Q[id] = [Math.max(w.msg, chatOf(id)?.nodeMsg || 0), 0];
  saveQ();
  W.delete(id);
  bus.emit('waits');
  push();
}
export function waitText(since) {
  if (!since) return '';
  if (since < startOfDay(Date.now()) && Date.now() - since > 12 * 3600e3) return 'ждёт давно';
  const m = Math.floor((Date.now() - since) / 60e3);
  return m < 1 ? '' : `ждёт ${m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч`}`;
}
export const waitHot = (since) => !!since && Date.now() - since > 10 * 60e3;

/** Режим «для стрима» включён и прячет вот это. */
const hid = (k) => !!(S.settings.hide?.on && S.settings.hide[k]);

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
    const raw = await loadSales(startOfDay(Date.now()) - 60 * DAY, { pages: 40 });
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
let freshT = null;
async function freshSales() {
  const acc = S.accId || 'demo';
  if (!SL.items || SL.acc !== acc) return allSales();
  if (S.demo || SL.busy) return;
  // заказы идут один за другим — страницу продаж берём не чаще раза в минуту
  const left = SL.at + 60e3 - Date.now();
  if (left > 0) return void (freshT ||= setTimeout(() => ((freshT = null), freshSales()), left));
  SL.busy = true;
  try {
    const { items } = await S.backend.trades('sales', '', '');
    if ((S.accId || 'demo') !== acc) return;
    const m = new Map(SL.items.map((t) => [t.id, t]));
    for (const t of withTs(items || [])) m.set(t.id, t);
    SL.at = Date.now();
    mergeSales(items);
    setSales([...m.values()]);
  } catch {
  } finally {
    SL.busy = false;
    push();
  }
}

/** Продажи остальных аккаунтов — только свежая страница: для «Сегодня» и «Заказов» её хватает. */
async function otherSales(now) {
  if (!S.settings.overlay.all) return;
  for (const x of [...X.values()]) {
    if (x.busy || Date.now() - (x.salesAt || 0) < (now ? 60e3 : 180e3)) continue;
    x.busy = true;
    try {
      x.sales = withTs((await x.client.trades('sales', '', '')).items || []);
      x.salesAt = Date.now();
    } catch {
    } finally {
      x.busy = false;
    }
    push();
  }
}

/** «новый покупатель» или «покупал 3 раза на 1 240 ₽»; пусто — ещё не знаем. */
export function whoText(name) {
  if (!S.settings.overlay.who) return '';
  if (!SL.items || SL.acc !== (S.accId || 'demo') || !name) return '';
  const b = buyers.get(name);
  return b ? `покупал ${b.n} ${plural(b.n, 'раз', 'раза', 'раз')}${hid('balance') ? '' : ` на ${fmtNum(Math.round(b.sum))} ${b.cur}`}` : 'новый покупатель';
}

// ---------------------------------------------------------------- режим «Я в игре»
const told = new Map(); // чат → когда предупредили
async function gameReply(id) {
  const text = S.settings.overlay.game;
  if (!O.game || !text || Date.now() - (told.get(id) || 0) < 6 * 3600e3) return;
  if (dndActive() && S.settings.dnd.reply) return; // уже отвечает «Не беспокоить»
  const acc = S.accId;
  told.set(id, Date.now());
  // даём время автоматике и самому человеку: если уже ответили — не пишем
  await new Promise((r) => setTimeout(r, 12000));
  const w = W.get(id);
  if (!O.game || acc !== S.accId || !w || meta(id).muted || (O.open && O.cur === id) || reallyFocused()) return void told.delete(id);
  try {
    w.auto = true; // «отвечу позже» — ещё не ответ, покупатель продолжает ждать
    const { be, node } = await at(id);
    await be.send(node, text);
    pollNow();
  } catch {
    w.auto = false;
    told.delete(id);
  }
}

// ---------------------------------------------------------------- отправка
async function send(node, text) {
  const a = await at(node);
  const id = a.own ? a.node : String(node);
  if (!(await sendOnce(id, text, () => a.be.send(a.node, text)))) return;
  W.delete(id);
  const c = chatOf(id);
  if (c?.unread) {
    if (!a.own) c.unread = false;
    a.be.markRead(a.node).catch(() => {}).finally(pollNow);
  } else pollNow();
  bus.emit('waits');
  push();
}

/** Готовые ответы (Alt+1…3): только включённые. Номер клавиши за ответом закреплён — выключил второй, третий остаётся на Alt+3. */
export function quickFor() {
  const o = S.settings.overlay;
  if (!o.on || !o.quickOn || !window.api) return [];
  return [0, 1, 2].map((i) => ({ i, text: String(o.quick?.[i] || '').trim() })).filter((q) => q.text && !o.quickOff?.[q.i]);
}

async function quick({ node, i, id }) {
  const text = quickFor().find((q) => q.i === i)?.text;
  if (!text) return api().done({ id, ok: false, text: 'этот ответ выключен' });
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
  Object.assign(O, { cur: id, page: null, msgs: [], loading: true, error: '', own: !NODE.test(id), acc: '', my: '' });
  push(true);
  try {
    const a = await at(id);
    const p = await a.be.openChat(a.node);
    if (my !== O.gen) return;
    O.my = a.my;
    O.acc = a.who || '';
    O.page = p;
    O.msgs = p.messages || [];
    const c = chatOf(id);
    if (c?.unread) {
      c.unread = false;
      a.be.markRead(a.node).catch(() => {});
      if (a.own) bus.emit('chats', CS.chats);
    }
    if (a.own) pollNow();
    else follow(my, a);
  } catch (e) {
    if (my !== O.gen) return;
    O.error = e.message || 'Чат не открылся';
  }
  O.loading = false;
  push(true);
}

/** Открыт чат другого аккаунта — следим за ним сами: основной опрос знает только про свой. */
async function follow(my, a) {
  while (my === O.gen && O.open) {
    await new Promise((r) => setTimeout(r, 3000));
    if (my !== O.gen || !O.open) return;
    try {
      const r = await a.be.poll(a.node, lastId());
      if (my === O.gen && r.messages?.length) onMessages(O.cur, r.messages);
    } catch {}
  }
}
const lastId = () => O.msgs.reduce((x, m) => (m.pend ? x : Math.max(x, +m.id || 0)), 0);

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
const isMine = (m) => m.pend || String(m.authorId) === String(O.my || S.me?.userId);

async function sendHere(id, text) {
  text = String(text || '').trim();
  if (!text || id !== O.cur || !O.page) return;
  const to = await at(id);
  if (isSending(to.own ? to.node : String(id), text)) return; // нажали дважды
  const p = { id: 'p' + Date.now(), pend: true, text };
  O.msgs = [...O.msgs, p];
  push(true);
  try {
    await send(id, text);
    // своё сообщение придёт с опросом; если нет — через время уберём «отправляется»
    setTimeout(() => {
      if (O.msgs.includes(p)) (p.pend = false), (p.authorId = O.my || S.me?.userId), push();
    }, 15000);
  } catch (e) {
    p.fail = e.message || 'не ушло';
    push(true);
  }
}

// ---------------------------------------------------------------- что показать
function snapshot() {
  const o = S.settings.overlay;
  const cs = getComputedStyle(document.documentElement);
  const v = (k) => cs.getPropertyValue(k).trim();
  const all = many();
  const row = (c, id, acc) => ({ id, name: c.name, prev: isSelfText(c.preview) || 'Изображение', av: c.avatar, un: !!c.unread, since: waitSince(id), acc, n: c.nodeMsg });
  const list = CS.chats.filter((c) => !meta(c.id).archived).map((c) => row(c, c.id, ''));
  if (all) {
    for (const [id, x] of X) for (const c of x.chats) list.push(row(c, `acc:${id}:${c.id}`, x.who));
    list.sort((a, b) => b.n - a.n);
  }
  const waits = list.filter((c) => c.since).sort((a, b) => a.since - b.since);
  // порядок не должен прыгать, пока читаешь: ждущие сверху, дальше — как на FunPay
  const chats = [...waits, ...list.filter((c) => !c.since)].slice(0, 25);
  const c = O.cur && chatOf(O.cur);
  if (c && !chats.some((x) => x.id === O.cur)) chats.push(list.find((x) => x.id === O.cur) || row(c, O.cur, ''));
  const ok = SL.items && SL.acc === (S.accId || 'demo');
  const cur = ok ? mainCur(SL.items) : '₽';
  const sales = !ok ? [] : all ? [...SL.items.map((x) => ({ ...x, acc: '' })), ...[...X.values()].flatMap((x) => (x.sales || []).map((t) => ({ ...t, acc: x.who })))].sort((a, b) => b.ts - a.ts) : SL.items;
  const t = ok ? calc(sales, startOfDay(Date.now()), Date.now() + 1, cur) : null;
  const ST = { paid: 'ждёт подтверждения', closed: 'закрыт', refunded: 'возврат' };
  return {
    on: !!S.me,
    look: { a1: v('--a1'), a2: v('--a2'), rgb: v('--a-rgb'), on: v('--on-accent'), op: S.settings.overlay.op, anim: S.settings.animations !== false },
    key: keyName(S.settings.overlay.key),
    layout: O.layout,
    hi: O.hi,
    accs: Math.max(O.accN, X.size + 1),
    set: { quickOn: o.quickOn, quick: [0, 1, 2].map((i) => o.quick?.[i] || ''), quickOff: [0, 1, 2].map((i) => !!o.quickOff?.[i]), who: o.who, wait: o.wait, all: o.all, quiet: o.quiet, show: o.show, op: o.op, stream: !!S.settings.hide?.on },
    hide: ['balance', 'buyers', 'orders', 'lots'].filter(hid).join(' '),
    chats,
    waitN: waits.length,
    cur: O.cur && {
      id: O.cur,
      name: O.page?.peerName || c?.name || '',
      lot: O.page?.lotName || '',
      who: O.own ? whoText(O.page?.peerName || c?.name) : '',
      acc: all ? O.acc || (O.own ? S.me?.username || '' : '') : '',
      since: waitSince(O.cur),
      loading: O.loading,
      error: O.error,
      msgs: O.msgs.slice(-40).map((m) => ({ id: m.id, me: isMine(m), sys: !m.pend && String(m.authorId) === '0', text: isSelfText(m.text), img: m.thumb || m.image || '', pend: !!m.pend && !m.fail, fail: m.fail || '' })),
    },
    quick: quickFor(),
    today: t && { sum: Math.round(t.revenue), cur, n: t.orders },
    orders: ok ? sales.slice(0, 4).map((x) => ({ id: x.id, acc: x.acc || '', peer: x.peer, av: x.peerAvatar || '', desc: x.desc || '', price: `${fmtNum(x.amount || 0)} ${x.currency || '₽'}`, st: ST[x.state] || '', state: x.state })) : null,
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

/** Кто ждёт дольше всех. */
function firstWait() {
  let best = null;
  for (const id of W.keys()) {
    const s = waitSince(id);
    if (s && chatOf(id) && (many() || !NODE.test(id)) && (!best || s < best.s)) best = { id, s };
  }
  return best?.id || null;
}
async function countAccs() {
  const l = await accountsList();
  const n = l.length || 1;
  // аккаунт удалили из Lumen — его чаты больше не показываем
  if (!S.demo && l.length) for (const id of [...X.keys()]) if (!l.some((a) => a.id === id)) X.delete(id);
  if (n !== O.accN) (O.accN = n), push();
}

const ACT = {
  open() {
    O.open = true;
    const fresh = O.last && Date.now() - O.last.at < 60e3 && chatOf(O.last.id) && (many() || !NODE.test(O.last.id)) ? O.last.id : null;
    const id = fresh || firstWait() || (O.cur && chatOf(O.cur) && (many() || !NODE.test(O.cur)) ? O.cur : null) || CS.chats[0]?.id;
    push(true);
    // чаты в оверлее выключены — ничего не открываем, иначе сообщения стали бы прочитанными
    if (id && S.me && S.settings.overlay.show.chats) select(id);
    freshSales();
    otherSales();
    countAccs();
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
    const own = CS.chats.find((x) => x.name === m.name);
    if (own && !m.acc) return select(own.id);
    for (const [id, x] of X) {
      const c = x.chats.find((y) => y.name === m.name);
      if (c && x.who === m.acc) return select(`acc:${id}:${c.id}`);
    }
  },
  send: (m) => sendHere(m.id, m.text),
  layout: (m) => persist.set('ovLayout', (O.layout = m.layout)),
  /** Настройки прямо из оверлея. */
  set({ k, v }) {
    const o = S.settings.overlay;
    const [a, b] = String(k).split('.');
    if (['quickOn', 'who', 'wait', 'quiet'].includes(a)) o[a] = !!v;
    else if (a === 'all') {
      o.all = !!v;
      if (!v && O.cur && NODE.test(O.cur)) setTimeout(() => CS.chats[0] && select(firstWait() || CS.chats[0].id));
      if (v) otherSales();
    }
    else if (a === 'op') o.op = Math.min(100, Math.max(20, +v || 60));
    else if (a === 'show' && b in o.show) {
      o.show = { ...o.show, [b]: !!v };
      if (b === 'chats' && !v) (O.gen++, Object.assign(O, { cur: null, page: null, msgs: [], loading: false, error: '' }));
      else if (b === 'chats' && O.open && S.me && CS.chats[0]) setTimeout(() => !O.cur && select(firstWait() || CS.chats[0].id));
    } else if (a === 'quick' && +b < 3) o.quick = [0, 1, 2].map((i) => (i === +b ? String(v || '').trim().slice(0, 300) : o.quick[i] || ''));
    else if (a === 'quickOff' && +b < 3) o.quickOff = [0, 1, 2].map((i) => (i === +b ? !!v : !!o.quickOff?.[i]));
    else if (a === 'stream') S.settings.hide = { ...(S.settings.hide || {}), on: !!v };
    else return;
    saveSettings();
    push(true);
  },
  hi() {
    O.hi = false;
    persist.set('ovHi', true);
    push(true);
  },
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
  O.hi = !(await persist.get('ovHi', false));
  Q = (await persist.get('ovWait', null)) || {};
  window.api.app.on('ov:cmd', (m) => ACT[m?.t]?.(m));
  setOverlayNode(() => (O.open && O.page && O.cur && O.own ? { node: O.cur, lastId: lastId() } : null));
  bus.on('chats', (l) => onChats(l));
  bus.on('incoming', (c) => onIncoming(c));
  bus.on('acc-chats', ({ id, who, client, me, chats, news }) => {
    if (id === (S.accId || 'demo')) return;
    X.set(id, { ...(X.get(id) || {}), who, client, me, chats });
    onChats(chats, `acc:${id}:`);
    for (const c of news) onIncoming(c, `acc:${id}:`);
  });
  bus.on('messages', onMessages);
  bus.on('auto-reply', (id) => W.get(id) && (W.get(id).auto = true));
  bus.on('meta', () => push());
  bus.on('dnd', () => push());
  bus.on('settings', () => (syncOverlay(), push()));
  bus.on('account', () => {
    W.clear();
    gone.clear();
    told.clear();
    seeded.clear();
    X.clear();
    todo.length = 0;
    O.gen++;
    Object.assign(O, { cur: null, page: null, msgs: [], loading: false, error: '', last: null });
    SL.items = null;
    buyers = new Map();
    push();
  });
  bus.on('me', () => {
    push();
    countAccs();
    if (S.settings.overlay.on && !SL.items) setTimeout(allSales, S.demo ? 500 : 25e3);
  });
  setInterval(() => push(), 60e3); // после полуночи «Сегодня» начинается заново
  syncOverlay();
}
