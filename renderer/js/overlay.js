// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Страница оверлея: рисует то, что прислало главное окно, и отправляет обратно нажатия.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n) => Number(n || 0).toLocaleString('ru-RU');
const scr = $('scr');
const cmd = (t, m = {}) => window.ov.cmd({ t, ...m });
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c);
let st = null;
let open = false;
let drafts = {};
let shown = null; // какой чат сейчас в поле ввода

const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const ini = (n) => (String(n || '?').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 2) || '?').toUpperCase();
const av = (n, url) => `<div class="av" style="--h:${hue(n)}">${esc(ini(n))}${url && !url.includes('/img/layout/avatar') ? `<img src="${esc(url)}">` : ''}</div>`;
document.addEventListener('error', (e) => e.target.tagName === 'IMG' && e.target.remove(), true);

// ---- время ожидания
const day0 = () => new Date().setHours(0, 0, 0, 0);
function wait(since) {
  if (!since || !st.set.wait) return '';
  const m = Math.floor((Date.now() - since) / 60e3);
  const t = since < day0() && m > 720 ? 'ждёт давно' : m < 1 ? 'только что' : `ждёт ${m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч`}`;
  return `<em class="wt ${m >= 10 ? 'hot' : ''}">${t}</em>`;
}

// ---- отрисовка: каждая часть обновляется, только если изменилась
const sigs = {};
function put(id, html) {
  if (sigs[id] === html) return false;
  sigs[id] = html;
  $(id).innerHTML = html;
  return true;
}

function draw() {
  if (!st) return;
  const r = document.documentElement.style;
  const L = st.look;
  for (const [k, v] of [['--a1', L.a1], ['--a2', L.a2], ['--a-rgb', L.rgb], ['--on', L.on], ['--wop', (Math.min(100, Math.max(15, L.op || 60)) / 100).toFixed(2)]]) if (v) r.setProperty(k, v);
  document.body.classList.toggle('noanim', !L.anim);
  $('wn').textContent = st.waitN ? `ждут ответа: ${st.waitN}` : '';
  put('cl', st.chats.map((c) => `<button data-id="${esc(c.id)}" class="${st.cur?.id === c.id ? 'on' : ''} ${c.un ? 'un' : ''} ${c.since ? 'w' : ''}">${av(c.name, c.av)}<span><b><u>${esc(c.name)}</u>${wait(c.since)}</b><small>${c.acc ? `<i class="ac">${esc(c.acc)}</i> ` : ''}${esc(c.prev)}</small></span></button>`).join('') || `<p class="nil">${st.on ? 'Чатов пока нет' : 'Сначала войди в аккаунт в Lumen'}</p>`);
  scr.classList.toggle('nowait', !st.waitN);
  document.documentElement.dataset.hide = st.hide;
  sets();
  chat();
  const t = st.today;
  const old = sigs.sum;
  if (put('sum', t ? `${fmt(t.sum)} <small>${esc(t.cur)}</small>` : '<small>…</small>') && old && t && !old.includes('…')) {
    $('sum').classList.remove('up');
    void $('sum').offsetWidth;
    $('sum').classList.add('up');
  }
  put('cnt', t ? `${t.n} ${plural(t.n, 'продажа', 'продажи', 'продаж')}${st.waitN ? `, ждут ответа: ${st.waitN}` : ''}` : 'Считаю продажи');
  put('ol', st.orders ? st.orders.map((o) => `<button data-peer="${esc(o.peer)}" data-acc="${esc(o.acc)}">${av(o.peer, o.av)}<span><b>${esc(o.peer)}</b><small>${o.acc ? `<i class="ac">${esc(o.acc)}</i> ` : ''}${esc(o.st)}${o.desc ? ', ' + esc(o.desc) : ''}</small></span><em class="${o.state === 'refunded' ? 'bad' : ''}">${esc(o.price)}</em></button>`).join('') || '<p class="nil">Продаж пока не было</p>' : '<p class="nil">Загружаю</p>');
  const c = st.ctl;
  for (const k of ['game', 'dnd', 'auto']) $('s-' + k).classList.toggle('on', !!c[k]);
  $('s-auto').hidden = c.demo;
  $('raise').textContent = c.raise === 'run' ? 'Поднимаю…' : c.raise || 'Поднять лоты';
  $('raise').disabled = c.raise === 'run';
}

// ---- настройки
const SHOW = { pC: 'chats', pT: 'today', pO: 'orders', pU: 'ctl' };
const isOn = (k) => {
  const [a, b] = k.split('.');
  return a === 'quickOff' ? !st.set.quickOff[b] : b ? st.set[a][b] : st.set[a];
};
function sets() {
  let moved = false;
  for (const id of PN) {
    const h = !st.set.show[SHOW[id]];
    if ($(id).hidden !== h) ($(id).hidden = h), (moved = true);
  }
  if (moved && size.w) open ? place() : box();
  $('pS').querySelectorAll('[data-t]').forEach((b) => {
    b.classList.toggle('on', !!isOn(b.dataset.t));
    b.setAttribute('aria-pressed', !!isOn(b.dataset.t));
  });
  $('qs').hidden = !st.set.quickOn;
  $('t-all').hidden = st.accs < 2;
  $('hi').hidden = !st.hi;
  scr.classList.toggle('hello', !!st.hi);
  $('pS').querySelectorAll('[data-qt]').forEach((i) => {
    if (document.activeElement !== i) i.value = st.set.quick[i.dataset.qt];
    i.parentElement.classList.toggle('off', st.set.quickOff[i.dataset.qt]);
  });
  if (document.activeElement !== $('op')) $('op').value = st.set.op;
}
const flush = () => document.activeElement?.dataset?.qt && document.activeElement.blur();
$('pS').onclick = (e) => {
  const k = e.target.closest('[data-t]')?.dataset.t;
  if (k) cmd('set', { k, v: k.startsWith('quickOff') ? isOn(k) : !isOn(k) });
};
$('pS').querySelectorAll('[data-qt]').forEach((i) => {
  i.previousElementSibling.textContent = (/Mac/.test(navigator.platform) ? '⌥' : 'Alt ') + (+i.dataset.qt + 1);
  i.onchange = () => cmd('set', { k: 'quick.' + i.dataset.qt, v: i.value });
  i.onkeydown = (e) => e.key === 'Enter' && i.blur();
});
$('op').onchange = () => cmd('set', { k: 'op', v: $('op').value });
$('gear').onclick = () => {
  flush();
  $('pS').hidden = !$('pS').hidden;
  $('gear').classList.toggle('on', !$('pS').hidden);
};
$('more').onclick = () => {
  $('mr').hidden = !$('mr').hidden;
  $('more').classList.toggle('on', !$('mr').hidden);
};
$('hiok').onclick = () => (cmd('hi'), $('i').focus());
$('rst').onclick = () => {
  lay = null;
  if (st) st.layout = null;
  cmd('layout', { layout: null });
  place();
};

let stick = true; // внизу переписки: картинка догрузилась — остаёмся внизу
$('ms').addEventListener('load', () => stick && ($('ms').scrollTop = $('ms').scrollHeight), true);
function chat() {
  const c = st.cur;
  $('f').hidden = $('qk').hidden = !c || !!c.error;
  if (!c) return put('ms', '<p class="nil">Выбери чат слева</p>'), put('lot', '');
  if (shown !== c.id) {
    if (shown) drafts[shown] = $('i').value;
    shown = c.id;
    $('i').value = drafts[c.id] || '';
    if (open) $('i').focus();
  }
  $('i').placeholder = st.hide.includes('buyers') ? 'Ответить' : `Ответить ${c.name}`;
  put('lot', [c.acc && `<i class="ac">${esc(c.acc)}</i>`, c.lot && `<span>${esc(c.lot)}</span>`, c.who && `<b class="${/^нов/.test(c.who) ? 'new' : ''}">${esc(c.who)}</b>`].filter(Boolean).join(''));
  const box = $('ms');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const had = new Set([...box.querySelectorAll('[data-m]')].map((e) => e.dataset.m));
  const html = c.error
    ? `<p class="nil">Чат не открылся: ${esc(c.error)}<button class="lnk" data-id="${esc(c.id)}">Ещё раз</button></p>`
    : c.loading ? '<p class="nil">Открываю чат</p>'
    : c.msgs.map((m) => `<div class="m ${m.sys ? 'sys' : m.me ? 'me' : ''} ${m.pend ? 'pend' : ''} ${m.fail ? 'fail' : ''}" data-m="${esc(m.id)}">${m.img ? `<img class="pic" src="${esc(m.img)}">` : ''}${esc(m.text || (m.img ? '' : 'Изображение'))}${m.fail ? `<small>Не отправилось: ${esc(m.fail)}</small>` : ''}</div>`).join('');
  if (put('ms', html)) {
    if (had.size) box.querySelectorAll('[data-m]').forEach((e) => had.has(e.dataset.m) || e.classList.add('nw'));
    stick = near || !had.size || c.msgs.at(-1)?.me;
    if (stick) box.scrollTop = box.scrollHeight;
  }
  put('qk', st.quick.map((q) => `<button type="button" data-q="${q.i}">${esc(q.text)}</button>`).join(''));
  if (!st.quick.length) $('qk').hidden = true;
}

// ---- панели: место в долях экрана, чтобы не уезжали при смене разрешения
const PN = ['pC', 'pT', 'pO', 'pU'];
let lay = null;
const NOM = { pC: [600, 500], pT: [290, 126], pO: [290, 264], pU: [290, 236] }; // размеры выключенных панелей: место за ними остаётся
const wh = (id) => ($(id).offsetWidth ? [$(id).offsetWidth, $(id).offsetHeight] : NOM[id]);
const def = () => {
  const o = {};
  const W = innerWidth;
  const H = innerHeight;
  let y = 84;
  o.pC = { x: 24, y: 84, pin: false };
  for (const id of ['pT', 'pO', 'pU']) {
    o[id] = { x: W - 24 - wh(id)[0], y, pin: id === 'pT' };
    y += wh(id)[1] + 12;
  }
  for (const id of PN) o[id] = { fx: o[id].x / Math.max(1, W - wh(id)[0]), fy: Math.min(1, o[id].y / Math.max(1, H - wh(id)[1])), pin: o[id].pin };
  return o;
};
let z = 1;
let size = { w: 0, h: 0 };
function place() {
  if (open) size = { w: innerWidth, h: innerHeight };
  scr.style.width = size.w + 'px';
  scr.style.height = size.h + 'px';
  if (!lay) lay = st?.layout && PN.every((id) => st.layout[id]) ? structuredClone(st.layout) : null;
  const L = lay || def();
  for (const id of PN) {
    const e = $(id);
    e.classList.toggle('pin', !!L[id].pin);
    e.style.left = Math.round(Math.max(0, Math.min(1, L[id].fx)) * Math.max(0, size.w - e.offsetWidth)) + 'px';
    e.style.top = Math.round(Math.max(0, Math.min(1, L[id].fy)) * Math.max(0, size.h - e.offsetHeight)) + 'px';
  }
}
function save() {
  const L = {};
  const was = lay || def();
  for (const id of PN) {
    const e = $(id);
    if (e.hidden) {
      L[id] = was[id];
      continue;
    }
    L[id] = { fx: e.offsetLeft / Math.max(1, size.w - e.offsetWidth), fy: e.offsetTop / Math.max(1, size.h - e.offsetHeight), pin: e.classList.contains('pin') };
  }
  lay = L;
  cmd('layout', { layout: L });
}

/** В игре окно сжимается ровно до закреплённых панелей. */
function box() {
  if (open) return;
  const list = PN.map($).filter((e) => e.classList.contains('pin') && e.offsetWidth);
  if (!list.length || !size.w) return cmd('box', { box: null });
  const x = Math.min(...list.map((e) => e.offsetLeft));
  const y = Math.min(...list.map((e) => e.offsetTop));
  const w = Math.max(...list.map((e) => e.offsetLeft + e.offsetWidth)) - x;
  const h = Math.max(...list.map((e) => e.offsetTop + e.offsetHeight)) - y;
  scr.style.transform = `translate(${-x}px, ${-y}px)`;
  cmd('box', { box: { x: x / size.w, y: y / size.h, w: w / size.w, h: h / size.h } });
}
const ro = new ResizeObserver(() => !open && box());
PN.forEach((id) => ro.observe($(id)));

window.ov.on('ov:state', (s) => {
  const first = !st;
  st = s;
  draw();
  if (first && open) place();
});
window.ov.on('ov:mode', (m) => {
  if (m.open) {
    open = true;
    scr.style.transform = '';
    draw();
    scr.classList.remove('open');
    void scr.offsetWidth;
    scr.classList.add('open');
    place();
    $('i').focus();
    return cmd('painted');
  }
  // запоминаем места до того, как панели сожмутся до вида «в игре»
  if (!lay && size.w) save();
  flush();
  $('pS').hidden = true;
  $('gear').classList.remove('on');
  open = false;
  scr.classList.remove('open');
  $('i').blur();
  // «Чаты» в игре уже и ниже — левый верхний угол остаётся на месте
  box();
});
addEventListener('resize', () => open && place());
setInterval(() => {
  $('clk').textContent = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (st) draw();
}, 5000);
$('clk').textContent = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

// ---- мышь
document.querySelectorAll('.ph').forEach((h) => {
  const p = h.parentElement;
  let s = null;
  h.onpointerdown = (e) => {
    if (e.target.closest('button') || !open) return;
    h.setPointerCapture(e.pointerId);
    s = { x: e.clientX - p.offsetLeft, y: e.clientY - p.offsetTop };
    p.classList.add('drag');
    p.style.zIndex = ++z;
  };
  h.onpointermove = (e) => {
    if (!s) return;
    p.style.left = Math.max(0, Math.min(size.w - p.offsetWidth, e.clientX - s.x)) + 'px';
    p.style.top = Math.max(0, Math.min(size.h - p.offsetHeight, e.clientY - s.y)) + 'px';
  };
  h.onpointerup = h.onpointercancel = () => {
    if (!s) return;
    s = null;
    p.classList.remove('drag');
    save();
  };
  h.querySelector('[data-pin]').onclick = () => (p.classList.toggle('pin'), save());
});
document.onclick = (e) => {
  const b = e.target.closest('[data-id],[data-peer],[data-q],[data-c]');
  if (!b) return;
  if (b.dataset.id) cmd('sel', { id: b.dataset.id });
  else if (b.dataset.peer) cmd('peer', { name: b.dataset.peer, acc: b.dataset.acc });
  else if (b.dataset.q) send(st.quick.find((q) => q.i === +b.dataset.q)?.text);
  else cmd(b.dataset.c);
};
$('shade').onclick = () => cmd('hide');
$('cls').onclick = () => cmd('hide');

// ---- клавиши
function send(text) {
  if (!text?.trim() || !st?.cur || st.cur.loading) return false;
  cmd('send', { id: st.cur.id, text });
  return true;
}
$('f').onsubmit = (e) => {
  e.preventDefault();
  if (send($('i').value)) ($('i').value = ''), (drafts[shown] = '');
};
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return flush(), cmd('hide');
  if (st?.hi) return e.key === 'Enter' && (e.preventDefault(), cmd('hi'));
  if (e.target.closest?.('#pS')) return;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !$('i').value && st?.chats.length) {
    e.preventDefault();
    const k = st.chats.findIndex((c) => c.id === st.cur?.id) + (e.key === 'ArrowDown' ? 1 : -1);
    const c = st.chats[Math.max(0, Math.min(st.chats.length - 1, k))];
    if (c && c.id !== st.cur?.id) cmd('sel', { id: c.id });
  }
});
