// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Окно своих уведомлений поверх всего экрана.
const stack = document.getElementById('stack');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ini = (n) => (String(n || '?').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 2) || '?').toUpperCase();

function close(t) {
  if (t.dataset.closing) return;
  t.dataset.closing = 1;
  t.classList.add('out');
  keys();
  setTimeout(() => {
    t.remove();
    if (!stack.children.length) window.toastApi.empty();
  }, 330);
}

// ---- быстрые ответы: клавиши Alt+1…3 относятся к самому свежему сообщению на экране
const isMac = /Mac/.test(navigator.platform);
let hot = null;
function keys() {
  const t = [...stack.children].filter((c) => c.quick && !c.dataset.closing && !c.dataset.sent).pop() || null;
  if (t === hot) return;
  hot?.classList.remove('hot');
  hot = t;
  hot?.classList.add('hot');
  window.toastApi.quick(t ? { keys: t.quick } : null);
}
let seq = 0;
function pick(t, i) {
  if (!t || t.dataset.sent || t.dataset.closing || !t.quick?.includes(i)) return;
  t.dataset.sent = 1;
  t.dataset.id = ++seq;
  t.hold();
  t.querySelector('.qk').innerHTML = '<span class="st">Отправляю…</span>';
  keys();
  window.toastApi.pick({ node: t.node, i, id: seq });
  t.wait = setTimeout(() => done({ id: seq, ok: false, text: 'FunPay долго не отвечает — проверь чат' }), 25000);
}
function done(r) {
  const t = stack.querySelector(`[data-id="${+r.id}"]`);
  if (!t || t.dataset.closing) return;
  clearTimeout(t.wait);
  t.querySelector('.qk').innerHTML = `<span class="st ${r.ok ? 'ok' : 'bad'}">${r.ok ? 'Отправлено: ' : 'Не отправилось: '}${esc(r.text)}</span>`;
  setTimeout(() => close(t), r.ok ? 1800 : 6000);
}
window.toastApi.onKey((i) => pick(hot, i));
window.toastApi.onDone(done);

window.toastApi.onToast((p) => {
  document.body.className = (p.corner || 'br').includes('t') ? 'pos-top' : 'pos-bottom';
  const t = document.createElement('div');
  t.className = 't' + (p.theme && !p.theme.dark ? ' light' : '') + (p.kind === 'order' ? ' order' : '');
  if (p.theme) {
    t.style.setProperty('--a1', p.theme.a1);
    t.style.setProperty('--a2', p.theme.a2);
  }
  const img = p.avatar && !p.avatar.includes('/img/layout/avatar') ? `<img src="${esc(p.avatar)}">` : '';
  const qk = (p.quick || []).slice(0, 3);
  t.innerHTML = `<div class="av">${p.kind === 'order' ? '₽' : esc(ini(p.name)) + img}</div><div class="tx"><div class="ti"><b>${esc(p.title)}</b>${p.who ? `<i class="${/^нов/.test(p.who) ? 'new' : ''}">${esc(p.who)}</i>` : ''}</div><div class="bd">${esc(p.body)}</div>${qk.length ? `<div class="qk">${qk.map((q) => `<button data-q="${q.i}"><kbd>${isMac ? '⌥' : 'Alt '}${q.i + 1}</kbd><span>${esc(q.text)}</span></button>`).join('')}</div>` : ''}</div><span class="bar"></span>`;
  t.node = p.node;
  t.quick = qk.length ? qk.map((q) => q.i) : null;
  t.querySelector('img')?.addEventListener('error', (e) => e.target.remove());
  t.onclick = (e) => {
    const q = e.target.closest('[data-q]');
    if (q) return pick(t, +q.dataset.q);
    if (t.dataset.sent) return;
    window.toastApi.click(p.node);
    close(t);
  };
  t.onmouseenter = () => window.toastApi.mouse(true);
  t.onmouseleave = () => window.toastApi.mouse(false);
  let left = qk.length ? 9000 : 7000; // есть что нажать — даём чуть больше времени
  t.style.setProperty('--t', left + 'ms');
  let since = Date.now();
  let timer = setTimeout(() => close(t), left);
  t.hold = () => {
    clearTimeout(timer);
    t.querySelector('.bar').remove();
  };
  t.addEventListener('mouseenter', () => {
    clearTimeout(timer);
    left -= Date.now() - since;
  });
  t.addEventListener('mouseleave', () => {
    if (t.dataset.sent) return;
    since = Date.now();
    timer = setTimeout(() => close(t), Math.max(1500, left));
  });
  stack.append(t);
  const alive = [...stack.children].filter((c) => !c.dataset.closing);
  for (const c of alive.slice(0, Math.max(0, alive.length - 4))) close(c);
  keys();
});

// окно всегда ровно по размеру карточек — никакого пустого прямоугольника
new ResizeObserver(() => {
  const h = stack.children.length ? Math.ceil(stack.getBoundingClientRect().height) : 0;
  window.toastApi.size(h);
}).observe(stack);
