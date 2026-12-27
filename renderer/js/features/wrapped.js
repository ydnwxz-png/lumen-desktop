// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// «Итоги года»: окно со слайдами по продажам за год (Сделки FunPay) и тому, что сделала автоматика.
// Последний слайд — картинка, которую можно сохранить или скопировать. Всё считается здесь, на компьютере, никуда не отправляется.
import { esc, initials } from '../core/util.js';
import { S } from '../core/state.js';
import { loadSales, withTs, mainCur, calc, startOfDay } from '../views/stats.js';

const MON = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MOG = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const DAY = 86400e3;
const fmt = (n) => Math.round(n).toLocaleString('ru-RU').replace(/\s/g, '\u00a0');
const pl = (n, a, b, c) => { const x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; };
const sales = (n) => `${fmt(n)}\u00a0${pl(n, 'продажа', 'продажи', 'продаж')}`;

/** Итоги показываем с 15 декабря по 31 января (в январе — за прошлый год). */
export function wrappedYear(now = new Date()) {
  const m = now.getMonth(), d = now.getDate();
  if (m === 11 && d >= 15) return now.getFullYear();
  if (m === 0) return now.getFullYear() - 1;
  return null;
}

/** Название лота для показа: без смайлов, украшений, рекламных слов и хвоста «1 шт.». */
const PROMO = /(^|[^\p{L}\d])(?:авто-?выдача|автоматическая выдача|моментально|мгновенно|моментальная выдача|быстро|дёшево|дешево|топ цена|лучшая цена|скидка|акция|24\s*\/\s*7|24 часа)(?=$|[^\p{L}\d])/giu;
export function cleanTitle(s) {
  const base = String(s || '').normalize('NFKC').replace(/[|•●·⋅]+/g, ', ').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F1E6}-\u{1F1FF}★☆✦✧✪■◆►▶➤【】『』「」~_=*]+/gu, ' ').replace(/[,\s]*1\s*шт\.?\s*$/i, '');
  const tidy = (t) => t.replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/(?:,\s*){2,}/g, ', ').replace(/^[\s,.;:!+\-–—]+|[\s,;:+\-–—]+$/g, '');
  const t = tidy(base.replace(PROMO, '$1'));
  return t.length > 3 ? t : tidy(base) || String(s || '').trim() || 'Без названия';
}
const cutAt = (t, max) => { if (t.length <= max) return t; const w = t.slice(0, max).replace(/\s+\S*$/, ''); return `${(w.length > 5 ? w : t.slice(0, max)).replace(/[\s,;:+\-–—]+$/, '')}…`; };
export const shortTitle = (s, max = 42) => cutAt(cleanTitle(s), max);
/** Крупно пишем только главное: часть до первой запятой или скобки. */
export function headTitle(s, max = 40) {
  const t = cleanTitle(s), p = t.split(/\s*[,;(\\]\s*|\s[-–—/]\s/)[0].trim();
  return cutAt(p.length >= 5 ? p : t, max);
}

/** Всё, что нужно слайдам, из списка продаж. null — продаж за год нет. */
export function summary(items, year, auto = {}, now = Date.now()) {
  const from = new Date(year, 0, 1).getTime(), to = Math.min(new Date(year + 1, 0, 1).getTime(), now + 1);
  const cur = mainCur(items.filter((t) => t.ts >= from && t.ts < to && t.state !== 'refunded'));
  const st = calc(items, from, to, cur);
  const ok = st.list.filter((t) => t.state !== 'refunded');
  if (!ok.length) return null;
  const amt = (t) => ((t.currency || '₽') === cur ? t.amount || 0 : 0), same = ok.filter((t) => (t.currency || '₽') === cur).length;
  const monthN = Array(12).fill(0), monthSum = Array(12).fill(0);
  for (const t of ok) { const m = new Date(t.ts).getMonth(); monthN[m]++; monthSum[m] += amt(t); }
  const firstTs = Math.min(...ok.map((t) => t.ts)), lastM = new Date(to - 1).getMonth();
  // график: по неделям, а если продаёт меньше 6 недель — по дням
  const d0 = startOfDay(firstTs), step = to - d0 > 42 * DAY ? 7 : 1, pts = [];
  for (let a = new Date(d0); a.getTime() < to; ) { const b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + step); pts.push({ a: a.getTime(), b: Math.min(b.getTime(), to), v: 0 }); a = b; }
  for (const t of ok) { const p = pts.find((q) => t.ts >= q.a && t.ts < q.b); if (p) p.v += amt(t); }
  // неделя только началась — на графике она выглядела бы провалом
  if (step === 7 && pts.length > 4 && pts.at(-1).b - pts.at(-1).a < 4 * DAY) pts.pop();
  const [dk, dv] = [...st.byDay].sort((a, b) => b[1].sum - a[1].sum || b[1].n - a[1].n)[0], dd = new Date(dk);
  const list = ok.filter((t) => startOfDay(t.ts) === dk).sort((a, b) => a.ts - b.ts);
  const goods = new Map();
  for (const g of st.goods.values()) { const k = cleanTitle(g.name).toLowerCase(), o = goods.get(k) || { name: shortTitle(g.name, 60), head: headTitle(g.name), n: 0 }; o.n += g.n; goods.set(k, o); }
  const top = [...goods.values()].sort((a, b) => b.n - a.n).slice(0, 3);
  const loyal = [...st.buyers.values()].filter((b) => b.n > 1).sort((a, b) => b.n - a.n || b.sum - a.sum).slice(0, 3);
  const delivered = auto.delivered || 0, replies = auto.commands || 0, mins = delivered * 2 + replies * 0.5;
  return {
    year, cur, orders: ok.length, same, revenue: st.revenue, buyers: st.buyers.size, repeat: st.repeat,
    monthN, monthSum, best: monthSum.indexOf(Math.max(...monthSum)), first: new Date(firstTs).getMonth(), lastM, firstTs, pts, step,
    day: { d: dd.getDate(), m: dd.getMonth(), n: dv.n, sum: dv.sum, list: list.slice(-14).map((t) => ({ n: t.peer || 'Покупатель', t: shortTitle(t.desc || t.game || 'Заказ', 60), s: amt(t) })) },
    top, loyal, delivered, replies, mins, hours: mins >= 60 ? Math.round(mins / 60) : Math.max(1, Math.round(mins)), hoursU: mins >= 60 ? 'ч' : 'мин',
  };
}

async function autoStats() {
  try {
    const s = (await window.api?.auto?.info?.())?.info?.stats || {};
    return { delivered: s.delivered || 0, commands: s.commands || 0 };
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- разметка

const words = (s) => { let k = 0; return String(s).split(' ').map((w) => `<span class="w" style="--k:${Math.min(12, k++)}"><span>${esc(w)}</span></span>`).join(' '); };
const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const av = (n) => `<div class="av" style="--h:${hue(n)}">${esc(initials(n))}</div>`;
const row = (n, d, a, k) => `<div class="tx" style="--k:${k}">${av(n)}<div><div class="nm">${esc(n)}</div>${d ? `<div class="dt">${esc(d)}</div>` : ''}</div><div class="am">${a}</div></div>`;
const big = (t) => (t.length <= 14 ? 40 : t.length <= 28 ? 32 : 25);

function shell() {
  return `<link rel="stylesheet" href="css/wrapped.css"><div class="scrim"></div><div id="stage"><main class="win" id="win" role="dialog" aria-label="Итоги года">
  <button class="x" id="x" aria-label="Закрыть"><svg width="13" height="13" viewBox="0 0 13 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M1.5 1.5l10 10M11.5 1.5l-10 10"/></svg></button>
  <div id="pl"><svg viewBox="0 0 470 470"><g class="rot"><path class="ring" d="M10 235a225 66 0 0 1 450 0"/><circle class="moon" id="mb" r="15"/></g></svg><div class="orb"></div><svg viewBox="0 0 470 470"><g class="rot"><path class="ring" d="M10 235a225 66 0 0 0 450 0"/><circle class="moon" id="mf" r="15"/></g></svg></div>
  <canvas id="fx" width="1916" height="1196"></canvas>
  <div class="track" id="track"><section class="s load on"><div class="wait" id="wait">Собираю продажи за год</div></section></div>
  <div class="nav" id="nav" hidden><div class="pips" id="pips"></div><button class="btn" id="prev">Назад</button><button class="btn pri" id="next">Дальше</button></div>
  <div class="say" id="say" role="status"></div></main></div>`;
}

function slides(D, nick) {
  const rub = (n) => `${fmt(n)}\u00a0${D.cur}`, pct = Math.round((D.top[0]?.n || 0) / D.orders * 100), o = [];
  o.push(['hello', `<div class="hero"><div class="yr" data-r="year"></div><h2>${words('Твой год на FunPay')}<br><span class="d">${words(`${nick}, вот как он прошёл`)}</span></h2></div>`]);
  o.push(['sum', `<div class="lbl soft">Заработано за год</div><div class="money lay"><span data-r="revenue"></span> <small>${esc(D.cur)}</small></div>
    <p class="soft">${sales(D.orders)}, в среднем по ${rub(D.revenue / Math.max(1, D.same))}</p><div class="chart" id="chart"></div>`]);
  if (D.lastM > D.first) o.push(['months', `<h2>${words(`Лучше всего шёл ${MON[D.best].toLowerCase()}`)}</h2><p class="soft" id="monthP"></p><div class="bars" id="bars"></div>`]);
  o.push(['day', `<div class="lay" style="padding-top:112px"><div class="lbl">Рекордный день</div><div class="money" style="font-size:${`${D.day.d} ${MOG[D.day.m]}`.length > 10 ? 48 : 58}px">${D.day.d} ${MOG[D.day.m]}</div><p id="dayP" style="font-size:17px"></p></div>
    <div class="txs" id="day">${D.day.list.map((t, i) => row(t.n, t.t, t.s ? `+${rub(t.s)}` : '', i)).join('')}<div class="rest">и ещё ${sales(Math.max(1, D.day.n - 5))}</div></div>`, 'two']);
  if (D.top.length) o.push(['top', `<div class="lay"><div class="lbl">Чаще всего брали</div><h2 class="${D.top[0].head.length > 28 ? 'long' : ''}" style="margin-top:10px;font-size:${big(D.top[0].head)}px">${words(D.top[0].head)}</h2><p class="soft">${fmt(D.top[0].n)} ${pl(D.top[0].n, 'раз', 'раза', 'раз')} за год. Это ${pct}% всех продаж</p></div>
    <div class="tops" id="tops">${D.top.map((t) => `<div class="tp"><i></i><b>${esc(t.name)}</b><em>${fmt(t.n)}</em></div>`).join('')}</div>`, 'two']);
  if (D.repeat) o.push(['buyers', `<div class="lay"><div class="lbl">У тебя купили</div><div class="money" ${D.buyers > 999 ? 'style="font-size:70px"' : ''} data-r="buyers"></div><p style="font-size:17px">${pl(D.buyers, 'человек', 'человека', 'человек')}</p></div>
    <div class="buy"><div class="donut"><svg viewBox="0 0 220 220"><defs><linearGradient id="dg"><stop offset="0" stop-color="var(--a2)"/><stop offset="1" stop-color="var(--a1)"/></linearGradient></defs><circle cx="110" cy="110" r="98"/><circle class="v" id="dv" cx="110" cy="110" r="98" pathLength="1"/></svg><div><b id="rep"></b><span>${pl(D.repeat, 'вернулся', 'вернулись', 'вернулись')} ещё раз</span></div></div>
    <div><div class="lbl" style="margin-bottom:14px">Самые верные</div><div class="txs" id="loyal">${D.loyal.map((b, i) => row(b.name, '', `${fmt(b.n)} ${pl(b.n, 'покупка', 'покупки', 'покупок')}`, i + 2)).join('')}</div></div></div>`, 'two', 'grid-template-columns:230px minmax(0,1fr);gap:44px']);
  if (D.delivered + D.replies >= 5) o.push(['auto', `<div class="lay" style="padding-top:128px"><div class="lbl">Lumen сэкономил тебе примерно</div><div class="money"><span data-r="hours"></span> <small>${D.hoursU}</small></div>
    <div class="tiles"><div><b data-n="delivered"></b><span>${pl(D.delivered, 'выдача', 'выдачи', 'выдач')}</span></div><div><b data-n="replies"></b><span>${pl(D.replies, 'автоответ', 'автоответа', 'автоответов')}</span></div></div></div>
    <div class="chat"><div class="ch"><div class="av" style="--h:275">П</div><div><b>Покупатель</b><span>Пока ты занят, Lumen отвечает сам</span></div></div><div class="ms" id="ms"><div class="b ty"><i></i><i></i><i></i></div>
    <div class="b">Привет, есть в наличии?</div><div class="b me">Привет! Да, оплачивай, выдам сразу</div><div class="b">Оплатил</div><div class="b me">Готово, товар уже в чате</div><div class="b">Ого, быстро. Спасибо!</div></div></div>`, 'two']);
  o.push(['card', `<div class="end"><h2>${words('Забери свою картинку')}</h2><p>Отправь друзьям или выложи в канал.</p><button class="tg" id="tg" role="switch" aria-checked="true"><span class="sw"></span>Показывать заработок</button>
    <div class="acts"><button class="btn pri" id="save">Сохранить</button><button class="btn" id="copy">Скопировать</button></div></div><canvas id="card" width="1080" height="1350"></canvas><div class="shine" id="shine"></div>`]);
  return o;
}

// ---------------------------------------------------------------- окно

let opened = null;
export async function openWrapped() {
  if (opened) return;
  const year = wrappedYear() || new Date().getFullYear(), nick = S.me?.username || 'Продавец';
  const host = document.createElement('div'), root = host.attachShadow({ mode: 'open' }), html = document.documentElement;
  opened = host;
  root.innerHTML = shell();
  const $ = (i) => root.getElementById(i), calm = html.dataset.anim === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  host.toggleAttribute('data-light', html.dataset.theme === 'light');
  host.toggleAttribute('data-calm', calm);
  host.style.visibility = 'hidden';
  const off = new AbortController(), on = (t, e, f, o) => t.addEventListener(e, f, { signal: off.signal, ...o });
  const close = () => { if (opened !== host) return; opened = null; off.abort(); host.classList.add('out'); setTimeout(() => host.remove(), 220); };
  const css = new Promise((r) => { const l = root.querySelector('link'); l.onload = l.onerror = r; setTimeout(r, 1500); });
  document.body.append(host);
  const fit = () => ($('stage').style.zoom = Math.min(1.35, (innerWidth - 40) / 960, (innerHeight - 40) / 600));
  fit(); on(window, 'resize', fit);
  $('x').onclick = close; root.querySelector('.scrim').onclick = close;
  on(document, 'keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }, { capture: true });
  const say = (s) => { const e = $('say'); e.textContent = s; e.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => e.classList.remove('on'), 2200); };
  await Promise.all([css, ...['300 80px "Inter Wr"', '400 20px Inter', '600 20px Inter', '700 20px Inter'].map((f) => document.fonts.load(f, '26 Год ₽').catch(() => {}))]);
  host.style.visibility = '';

  // планета живёт всё время, пока открыто окно: и пока грузим, и на слайдах
  const cl = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), io = (p) => (p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2), out = (p) => 1 - (1 - p) ** 4;
  let sections = [root.querySelector('.s')], SC = [{ key: 'load', up: (t) => [479, 250 + Math.sin(t * 1.6) * 8, 190] }], cur = 0, last = -1, t0 = performance.now(), evp = 0, pulse = 0, spin = .5, mouse = [0, 0];
  /* конфетти для рекордного дня */
  const fc = $('fx').getContext('2d');
  let conf = [];
  function burst(x, y, n = 90) {
    if (calm) return; const cs = getComputedStyle(host), col = [cs.getPropertyValue('--a1'), cs.getPropertyValue('--a2'), '#ffffff'];
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (Math.random() - .5) * 2.3, v = 5 + Math.random() * 11; conf.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, vr: (Math.random() - .5) * .4, w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, c: col[i % 3], l: 1 }); }
  }
  function confetti(dt) {
    if (!conf.length) return; fc.setTransform(2, 0, 0, 2, 0, 0); fc.clearRect(0, 0, 958, 598);
    conf = conf.filter((p) => (p.l -= .011 * dt) > 0 && p.y < 620);
    for (const p of conf) { p.vy += .3 * dt; p.vx *= .985 ** dt; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt; fc.save(); fc.translate(p.x, p.y); fc.rotate(p.r); fc.scale(1, Math.cos(p.r * 2.3)); fc.globalAlpha = Math.min(1, p.l * 2.5); fc.fillStyle = p.c; fc.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); fc.restore(); }
  }
  const P = { x: 479, y: 700, d: 40 }; let from = { ...P }, lt = 0, ang = 0;
  function frame(now) {
    if (opened !== host) return;
    const dt = Math.min(3, (now - lt) / 16.67 || 1); lt = now;
    const t = calm ? 99 : (now - t0) / 1000, sc = SC[cur], isLast = cur === last, dur = cur === 1 && sections[0].classList.contains('on') ? 1.3 : isLast ? 1.15 : .85;
    while (sc.ev && evp < sc.ev.length && t >= sc.ev[evp][0]) sc.ev[evp++][1]();
    const g = sc.up(t), e = io(cl(t / dur));
    P.x = from.x + (g[0] - from.x) * e; P.y = from.y + (g[1] - from.y) * e - Math.sin(cl(t / dur) * Math.PI) * 46; P.d = from.d + (g[2] - from.d) * e;
    pulse *= .9 ** dt; const k = P.d / 340 * (1 + pulse * .1);
    // кольцо раскручивается во время перелёта, спутник бежит по нему
    spin += ((t < dur ? 2.4 : sc.key === 'auto' || sc.key === 'load' ? 1.6 : .6) - spin) * .06 * dt; ang += spin * .022 * dt;
    const tilt = -15.5 + Math.sin(now / 2600) * 4.5 + Math.sin(cl(t / dur) * Math.PI) * 22, mx = 235 + Math.cos(ang) * 225, my = 235 + Math.sin(ang) * 66, fr = Math.sin(ang) > 0;
    $('pl').style.transform = `translate(${P.x}px,${P.y}px) scale(${k})`; $('pl').style.opacity = isLast && t > 1.25 ? cl(1 - (t - 1.25) / .25) : 1;
    root.querySelectorAll('#pl .rot').forEach((r) => r.setAttribute('transform', `rotate(${tilt} 235 235)`));
    for (const [id, on] of [['mf', fr], ['mb', !fr]]) { $(id).style.display = on ? '' : 'none'; $(id).setAttribute('cx', mx); $(id).setAttribute('cy', my); }
    confetti(dt); requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  let raw;
  try {
    raw = await loadSales(new Date(year, 0, 1).getTime(), { pages: 200, progress: (n) => { $('wait').innerHTML = `Собираю продажи за год: <b>${fmt(n)}</b>`; } });
  } catch (e) {
    $('wait').textContent = `Продажи не загрузились: ${e.message || e}. Закрой окно и попробуй ещё раз`;
    return;
  }
  if (opened !== host) return;
  const D = summary(withTs(raw), year, await autoStats());
  if (!D) {
    $('wait').textContent = `За ${year} год продаж пока нет. Появятся, и здесь будут итоги`;
    return;
  }
  if (opened !== host) return;
  await new Promise((r) => setTimeout(r, Math.max(0, 900 - (performance.now() - t0))));

  const rub = (n) => `${fmt(n)}\u00a0${D.cur}`, best = D.best, track = $('track'), list = slides(D, nick);
  track.insertAdjacentHTML('beforeend', list.map(([k, h, c = '', st = '']) => `<section class="s ${k} ${c}" ${st ? `style="${st}"` : ''}>${h}<div class="shade"></div></section>`).join(''));
  sections[0].insertAdjacentHTML('beforeend', '<div class="shade"></div>');
  const box = (el) => { let x = 0, y = 0, e = el; while (e && !e.classList.contains('s')) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; } return { x, y, w: el.offsetWidth, h: el.offsetHeight }; };

  /** Прокрутка цифр к нужному числу. */
  function roll(el, dur = 1.7) {
    const v = D[el.dataset.r], str = el.dataset.r === 'year' ? String(v) : fmt(v);
    let k = 0;
    el.innerHTML = [...str].map((c) => (/\d/.test(c) ? `<span class="dg"><b>${c}</b><i style="transform:translateY(${-Math.floor(Math.random() * 6)}em)">${[...'01234567890123456789'].map((n) => `<span>${n}</span>`).join('')}</i></span>` : c)).join('');
    el.querySelectorAll('.dg').forEach((d) => { const c = d.lastChild, n = +d.firstChild.textContent, lh = d.offsetHeight / parseFloat(getComputedStyle(d).fontSize); c.style.top = `${(lh - 1) / 2}em`; void c.offsetWidth; if (!calm) c.style.transition = `transform ${dur}s cubic-bezier(.16,1,.3,1) ${.25 + k++ * .09}s`; c.style.transform = `translateY(${-(10 + n)}em)`; });
  }

  // график: наведи — покажет неделю
  const dm = (t) => { const d = new Date(t); return `${d.getDate()} ${MOG[d.getMonth()]}`; };
  let L;
  {
    const W = 862, H = 240, P0 = D.pts.length > 1 ? D.pts : [{ ...D.pts[0], v: 0 }, D.pts[0]], mx = Math.max(1, ...P0.map((p) => p.v)) * 1.16;
    const pts = P0.map((p, i) => ({ ...p, x: i / (P0.length - 1) * W, y: H - p.v / mx * H }));
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], c = (a.x + b.x) / 2; d += ` C${c.toFixed(1)},${a.y.toFixed(1)} ${c.toFixed(1)},${b.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`; }
    // подписи: месяцы по порядку, если места мало — только первая и последняя даты
    let xs = [];
    if (D.step === 7) { let px = -99; for (let m = D.first; m <= D.lastM; m++) { const t = m === D.first ? D.pts[0].a : new Date(D.year, m, 1).getTime(), x = Math.min(W - 60, (t - D.pts[0].a) / Math.max(1, D.pts.at(-1).a - D.pts[0].a) * W); if (x - px >= 66) { xs.push([x, (D.lastM - D.first > 9 ? MON[m].slice(0, 3) : MON[m]).toLowerCase()]); px = x; } } } else xs = [[0, dm(D.pts[0].a)]];
    $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}"><defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--a1)" stop-opacity=".32"/><stop offset="1" stop-color="var(--a1)" stop-opacity=".01"/></linearGradient></defs>${[0, 1, 2, 3].map((i) => `<line class="gl" x1="0" x2="${W}" y1="${H - i * 72}" y2="${H - i * 72}"/>`).join('')}<clipPath id="cp"><rect id="cr" x="0" y="-40" width="0" height="${H + 60}"/></clipPath><path clip-path="url(#cp)" fill="url(#hg)" d="${d} L${W},${H} L0,${H} Z"/><path class="ln" pathLength="1" d="${d}"/></svg><div class="xs">${xs.map(([x, n]) => `<span style="left:${x}px">${n}</span>`).join('')}</div><div class="tip"></div>`;
    const tip = $('chart').querySelector('.tip'), ln = $('chart').querySelector('.ln'), top = pts.reduce((a, b) => (b.v > a.v ? b : a));
    const when = (p) => { const a = new Date(p.a), b = new Date(p.b - 1); return D.step === 1 || startOfDay(p.a) === startOfDay(p.b - 1) ? dm(p.a) : a.getMonth() === b.getMonth() ? `${a.getDate()}–${dm(p.b - 1)}` : `${dm(p.a)} – ${dm(p.b - 1)}`; };
    const at = (p) => { L.p = p; tip.style.top = `${p.y}px`; tip.style.left = `${Math.max(95, Math.min(W - 95, p.x))}px`; tip.innerHTML = `<small>${p === top ? (D.step === 7 ? 'Лучшая неделя, ' : 'Лучший день, ') : ''}${when(p)}</small>${rub(p.v)}`; };
    const len = ln.getTotalLength();
    L = { tip, free: false, p: top, draw(f) { ln.style.strokeDashoffset = 1 - f; const q = ln.getPointAtLength(len * f); $('cr').setAttribute('width', q.x); return q; }, best: () => at(top) };
    $('chart').onpointermove = (e) => { if (!L.free) return; const b = $('chart').getBoundingClientRect(); at(pts[Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - b.left) / b.width * (pts.length - 1))))]); };
    $('chart').onpointerleave = () => { if (L.free) at(top); };
  }

  // столбики: наведи на месяц
  let curM = null, showM = () => {};
  if ($('bars')) {
    const mx = Math.max(1, ...D.monthSum), n = D.lastM - D.first + 1;
    const small = (v) => (n > 8 && v >= 10000 ? `${fmt(v / 1000)} тыс.` : fmt(v));
    $('bars').classList.toggle('many', n > 8);
    $('bars').innerHTML = MON.map((name, m) => (m < D.first || m > D.lastM ? '' : `<div class="bc" data-m="${m}"><span class="bv"></span><div class="bar" style="--h:${Math.max(3, D.monthSum[m] / mx * 72)}%;--k:${m - D.first}"></div><span class="bd">${n <= 8 ? name : name.slice(0, 3)}</span></div>`)).join('');
    showM = (m) => {
      if (m === curM) return;
      curM = m;
      [...$('bars').children].forEach((b) => { const hi = +b.dataset.m === m; b.classList.toggle('hi', hi); b.querySelector('.bv').textContent = hi ? rub(D.monthSum[b.dataset.m]) : small(D.monthSum[b.dataset.m]); });
      const k = m ?? best;
      $('monthP').textContent = k === best ? `${sales(D.monthN[k])} на ${rub(D.monthSum[k])}` : `${MON[k]}: ${sales(D.monthN[k])} на ${rub(D.monthSum[k])}`;
    };
    $('bars').onpointermove = (e) => { const b = e.target.closest('.bc'); if (b && curM != null) showM(+b.dataset.m); };
    $('bars').onpointerleave = () => { if (curM != null) showM(best); };
  }

  let showSum = true, landed = false;
  function drawCard(planet = landed) {
    const q = $('card').getContext('2d'), cs = getComputedStyle(host), v = (n) => cs.getPropertyValue(n).trim(), F = 'Inter, system-ui, sans-serif';
    const a1 = v('--a1'), rgb = v('--a-rgb');
    q.clearRect(0, 0, 1080, 1350); q.save();
    const bg = q.createLinearGradient(0, 0, 500, 1350); bg.addColorStop(0, '#202024'); bg.addColorStop(1, '#0f0f13'); q.fillStyle = bg; q.fillRect(0, 0, 1080, 1350);
    const gl = q.createRadialGradient(0, 0, 0, 0, 0, 1050); gl.addColorStop(0, `rgba(${rgb},.26)`); gl.addColorStop(1, `rgba(${rgb},0)`); q.fillStyle = gl; q.fillRect(0, 0, 1080, 1350);
    // планета
    const X = 850, Y = 1110, R = 330, mix = (c, w, to) => { q.fillStyle = c; const n = parseInt(q.fillStyle.slice(1), 16); return `rgb(${[16, 8, 0].map((s) => Math.round(((n >> s) & 255) * w + to * (1 - w)))})`; };
    const ring = (a, b) => { q.save(); q.translate(X, Y); q.rotate(-.27); q.beginPath(); q.ellipse(0, 0, R * 1.42, R * .42, 0, a, b); q.strokeStyle = 'rgba(255,255,255,.5)'; q.lineWidth = 14; q.stroke(); q.restore(); };
    if (planet) {
    ring(Math.PI, Math.PI * 2);
    let g = q.createRadialGradient(X - R * .16, Y - R * .24, 0, X - R * .16, Y - R * .24, R * 1.25);
    g.addColorStop(0, mix(a1, .7, 255)); g.addColorStop(.38, a1); g.addColorStop(.75, mix(a1, .5, 0)); g.addColorStop(1, '#0b0b0d');
    q.beginPath(); q.arc(X, Y, R, 0, 7); q.fillStyle = g; q.fill();
    g = q.createRadialGradient(X - R * .36, Y - R * .44, 0, X - R * .36, Y - R * .44, R * .5); g.addColorStop(0, 'rgba(255,255,255,.75)'); g.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = g; q.fill();
    ring(0, Math.PI);
    }
    const text = (s, x, y, z, w, c = '#fff', al = 'left', max = 912, ls = -.02) => { do { q.font = `${w} ${z}px ${w === 300 ? '"Inter Wr", ' : ''}${F}`; q.letterSpacing = `${z * ls}px`; } while (q.measureText(s).width > max && (z -= 2) > (w === 300 ? 60 : 34)); while (q.measureText(s).width > max && s.length > 4) s = s.replace(/…$/, '').slice(0, -1).trimEnd() + '…'; q.fillStyle = c; q.textAlign = al; q.fillText(s, x, y); return z; };
    const dim = 'rgba(255,255,255,.62)';
    // знак и ник
    q.lineWidth = 7; const lg = q.createLinearGradient(84, 90, 150, 150); lg.addColorStop(0, a1); lg.addColorStop(1, v('--a2')); q.strokeStyle = lg; q.beginPath(); q.arc(114, 118, 28, 0, 7); q.stroke();
    q.fillStyle = a1; q.fillRect(103, 105, 8, 24); q.fillRect(103, 121, 23, 8);
    text('Lumen', 162, 132, 40, 700); text(nick, 996, 132, 36, 500, dim, 'right', 560);
    text(showSum ? `Заработано за ${D.year}` : `Мой ${D.year} на FunPay`, 84, 300, 38, 400, dim);
    if (showSum) { const z = text(fmt(D.revenue), 74, 468, 178, 300, '#fff', 'left', 740, -.055), w = q.measureText(fmt(D.revenue)).width; text(D.cur, 74 + w + 26, 468, z * .62, 300, dim); }
    else text(sales(D.orders), 78, 460, 150, 300, '#fff', 'left', 912, -.055);
    const st = [showSum ? ['Продажи', fmt(D.orders)] : D.repeat ? ['Вернулись снова', fmt(D.repeat)] : ['Рекордный день', `${D.day.d} ${MOG[D.day.m]}`], ['Покупатели', fmt(D.buyers)], ['Лучший месяц', MON[best]], ['Хит года', D.top[0]?.head || '—']];
    st.forEach(([k, val], i) => { const y = 620 + i * 142, mx = i < 2 ? 500 : i === 2 ? 440 : 410; text(k, 84, y, 32, 400, dim); text(val, 84, y + 58, 54, 600, '#fff', 'left', mx, -.03); });
    text('lumenfp.online', 84, 1276, 32, 500, dim);
    q.restore();
  }

  // чат: сообщения приходят по одному и подталкивают старые вверх
  const ms = $('ms') ? [...$('ms').children] : [], ty = ms.shift();
  let shown = [];
  const chat = () => { let y = 0; for (let i = shown.length - 1; i >= 0; i--) { shown[i].style.transform = `translateY(${-y}px)`; y += shown[i].offsetHeight + 9; } };
  const put = (el) => { shown = shown.filter((e) => e !== ty && e !== el); ty.classList.remove('v'); el.style.transition = 'none'; el.style.transform = 'none'; void el.offsetWidth; el.style.transition = ''; shown.push(el); el.classList.add('v'); chat(); };

  // продажи рекордного дня: новая появляется сверху, старые сдвигаются
  const dr = [...$('day').querySelectorAll('.tx')], drest = $('day').querySelector('.rest');
  function day(n) {
    const end = n === dr.length;
    let sum = 0;
    dr.forEach((r, i) => { const k = n - 1 - i; if (i < n) sum += D.day.list[i].s; r.style.transform = k < 0 ? 'translateY(-46px) scale(.92)' : `translateY(${k * 70}px)`; r.style.opacity = k < 0 || k > 4 ? 0 : 1; });
    $('dayP').innerHTML = n ? `<b>${sales(end ? D.day.n : n)}</b> на <b>${rub(end ? D.day.sum : sum)}</b>` : '&nbsp;';
    drest.classList.toggle('v', end && D.day.n > 5);
  }
  const tp = $('tops') ? [...$('tops').children].map((e, i) => ({ e, i: e.querySelector('i'), n: e.querySelector('em'), v: D.top[i].n, w: D.top[i].n / D.top[0].n })) : [];

  // сценарии: enter — сброс, ev — события по времени, up — каждый кадр, возвращает место планеты [x, y, диаметр]
  const hop = (a, b, p, h) => { const e = io(cl(p)); return [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e - Math.sin(cl(p) * Math.PI) * h, a[2] + (b[2] - a[2]) * e]; };
  let chB, brB, dnB, tpB, ez = [0, 0];
  const ALL = {
    hello: { up: (t) => [700 + mouse[0] * -18, 292 + Math.sin(t * 1.1) * 7 + mouse[1] * -14, 340] },
    sum: { enter: () => { L.free = false; L.tip.classList.remove('v'); L.draw(0); L.best(); chB = box($('chart')); },
      ev: [[3.35, () => { L.tip.classList.add('v'); L.free = true; ez = null; }]],
      up: (t) => {
        const f = io(cl((t - .75) / 1.95)), q = L.draw(f), a = [chB.x + q.x, chB.y + q.y, 34];
        if (t < 2.75) return a;
        if (!L.free) return hop(a, [chB.x + L.p.x, chB.y + L.p.y, 34], (t - 2.75) / .6, 90);
        ez ??= [L.p.x, L.p.y]; ez[0] += (L.p.x - ez[0]) * .22; ez[1] += (L.p.y - ez[1]) * .22; return [chB.x + ez[0], chB.y + ez[1], 34];
      } },
    months: { enter: () => { curM = undefined; showM(null); $('bars').querySelectorAll('.hit').forEach((e) => e.classList.remove('hit')); brB = [...$('bars').children].map((c) => { const b = box(c), h = Math.max(3, D.monthSum[c.dataset.m] / Math.max(1, ...D.monthSum) * 72) / 100 * b.h; return { m: +c.dataset.m, x: b.x + b.w / 2, y: b.y + b.h - h - 64 - 22, el: c }; }); },
      ev: [[1.72, () => { const b = brB.find((q) => q.m === best); showM(best); b.el.classList.add('hit'); ez = [b.x, b.y]; }]],
      up: (t) => {
        const b = brB.find((q) => q.m === (curM ?? best));
        if (t < 1.4) return [b.x, b.y - 84, 44];
        const f = t - 1.4; // падение и отскоки
        if (f < 1.45) { const g = [[0, .32, 84, 1], [.32, .46, 52], [.78, .34, 20], [1.12, .22, 7]].findLast((q) => f >= q[0]), p = cl((f - g[0]) / g[1]); return [b.x, b.y - (g[3] ? g[2] * (1 - p * p) : g[2] * 4 * p * (1 - p)), 44]; }
        const d = b.x - ez[0]; ez[0] += d * .16; ez[1] += (b.y - ez[1]) * .16; return [ez[0], ez[1] - Math.min(46, Math.abs(d) * .4), 44];
      } },
    day: { enter: () => { day(0); }, ev: [...D.day.list.map((_, i) => [.45 + i * .21, () => { day(i + 1); pulse = .6; }]), [.45 + D.day.list.length * .21 + .1, () => { burst(640, 150); pulse = 1.4; }]], up: (t) => [116, 142 + Math.sin(t * 1.3) * 5, 124] },
    top: { enter: () => { tpB = box(tp[0].e); },
      up: (t) => {
        tp.forEach((q, i) => { const p = out(cl((t - .7 - i * .22) / 1.25)); q.i.style.width = `${p * q.w * 100}%`; q.n.textContent = fmt(q.v * p); });
        const p = out(cl((t - .7) / 1.25)), a = [tpB.x + p * tpB.w, tpB.y + tpB.h / 2, 58];
        return t < 1.9 ? a : hop(a, [tpB.x + tpB.w - 10, tpB.y + 2, 58], (t - 1.9) / .55, 40);
      } },
    buyers: { enter: () => { dnB = box(root.querySelector('.donut')); },
      up: (t) => {
        const e = out(cl((t - .7) / 1.6)), p = e * D.repeat / D.buyers, a = p * Math.PI * 2 - Math.PI / 2;
        $('dv').style.strokeDasharray = `${p} 1`; $('dv').style.opacity = p > .001 ? 1 : 0; $('rep').textContent = fmt(D.repeat * e);
        return [dnB.x + 110 + Math.cos(a) * 98, dnB.y + 110 + Math.sin(a) * 98, 46];
      } },
    auto: { enter: () => { shown = []; [...ms, ty].forEach((m) => m.classList.remove('v')); },
      ev: [[.7, () => put(ty)], [1.4, () => put(ms[0])], [1.85, () => { put(ms[1]); pulse = 1.3; }], [2.7, () => put(ty)], [3.3, () => put(ms[2])], [3.75, () => { put(ms[3]); pulse = 1.3; }], [4.6, () => put(ty)], [5.3, () => put(ms[4])]],
      up: (t) => { root.querySelectorAll('.tiles [data-n]').forEach((e) => (e.textContent = fmt(D[e.dataset.n] * out(cl((t - .4) / 2.4))))); return [122, 128 + Math.sin(t * 1.3) * 5, 148]; } },
    card: { enter: () => { landed = false; $('shine').classList.remove('v'); drawCard(); }, ev: [[1.25, () => { landed = true; drawCard(); }], [1.5, () => $('shine').classList.add('v')]], up: () => [779.5, 470.6, 259.6] },
  };
  sections = [...track.children];
  SC = [SC[0], ...list.map(([k]) => ({ key: k, ...ALL[k] }))];
  last = sections.length - 1;
  $('pips').innerHTML = list.map((_, i) => `<button data-i="${i + 1}" aria-label="Слайд ${i + 1}"></button>`).join('');

  /** Перелистывание: новая страница едет поверх старой, назад — наоборот. */
  let turning = [];
  function turn(a, b) {
    turning.forEach((x) => x.cancel()); turning = [];
    const A = sections[a], B = sections[b], fw = b > a;
    sections.forEach((s) => { if (s !== A) s.classList.remove('on'); s.style.zIndex = ''; s.style.boxShadow = ''; });
    B.style.setProperty('--side', fw ? 1 : -1); void B.offsetWidth; B.classList.add('on');
    if (!A || calm) { A?.classList.remove('on'); return; }
    const top = fw ? B : A, low = fw ? A : B, o = { duration: 900, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'both', direction: fw ? 'normal' : 'reverse' };
    if (!fw) o.easing = 'linear'; // при обратном ходе плавность задаём внутри кадров
    const E = fw ? {} : { easing: 'cubic-bezier(.8,0,.5,1)' };
    top.style.zIndex = 3; low.style.zIndex = 2; top.style.boxShadow = '-40px 0 80px rgba(0,0,0,.55), 0 0 0 1px var(--gll)';
    turning = [
      top.animate([{ transform: 'translateX(102%)', ...E }, { transform: 'none' }], o),
      low.animate([{ transform: 'none', ...E }, { transform: 'translateX(-28%) scale(.88)' }], o),
      low.lastElementChild.animate([{ opacity: 0, ...E }, { opacity: .6 }], o),
    ];
    const mine = turning; turning[0].onfinish = () => { if (turning !== mine) return; A.classList.remove('on'); mine.forEach((x) => x.cancel()); top.style.boxShadow = ''; turning = []; };
  }
  function go(i) {
    i = Math.max(1, Math.min(last, i));
    if (i === cur) return;
    const old = cur, op = old === last ? { x: 779.5, y: 470.6, d: 259.6 } : P;
    from = { x: op.x, y: op.y, d: op.d };
    if (old === last) { landed = false; drawCard(); $('shine').classList.remove('v'); }
    cur = i; t0 = performance.now(); evp = 0; pulse = 0;
    conf.forEach((c) => (c.l = Math.min(c.l, .22)));
    turn(old, i);
    SC[i].enter?.();
    sections[i].querySelectorAll('[data-r]').forEach((e) => roll(e, SC[i].key === 'sum' ? 2.1 : 1.6));
    [...$('pips').children].forEach((b, k) => b.classList.toggle('on', k + 1 === i));
    $('nav').hidden = false;
    $('prev').hidden = i === 1; $('next').hidden = i === last; $('next').textContent = i > 1 ? 'Дальше' : 'Смотреть';
    $('nav').style.right = i === last ? '560px' : '';
  }
  $('next').onclick = () => go(cur + 1);
  $('prev').onclick = () => go(cur - 1);
  $('pips').onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) go(+b.dataset.i); };
  on(document, 'keydown', (e) => { if (e.key === 'ArrowRight') go(cur + 1); else if (e.key === 'ArrowLeft') go(cur - 1); else return; e.preventDefault(); e.stopPropagation(); }, { capture: true });
  let wl = 0, sx = null;
  on($('win'), 'wheel', (e) => { const v = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, n = Date.now(); if (Math.abs(v) < 12 || n - wl < 900) return; wl = n; go(cur + (v > 0 ? 1 : -1)); }, { passive: true });
  on($('win'), 'pointerdown', (e) => (sx = e.clientX));
  on(window, 'pointerup', (e) => { if (sx == null) return; const d = e.clientX - sx; sx = null; if (Math.abs(d) > 60) go(cur + (d < 0 ? 1 : -1)); });
  on($('win'), 'pointermove', (e) => { const r = $('win').getBoundingClientRect(); mouse = [(e.clientX - r.left) / r.width - .5, (e.clientY - r.top) / r.height - .5]; });
  $('tg').onclick = () => { showSum = !showSum; $('tg').setAttribute('aria-checked', showSum); drawCard(); };
  const ready = () => { landed = true; drawCard(); return new Promise((r) => $('card').toBlob(r, 'image/png')); };
  $('save').onclick = async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await ready()); a.download = `Lumen-itogi-${D.year}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say('Картинка сохранена'); };
  $('copy').onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await ready() })]); say('Картинка скопирована'); } catch { say('Не вышло скопировать, нажми «Сохранить»'); } };
  drawCard();
  go(1);
  if (raw.partial) setTimeout(() => say('FunPay отдал не все продажи, открой итоги ещё раз чуть позже'), 2500);
}
