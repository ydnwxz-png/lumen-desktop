/* © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора. */
/* Праздничное оформление для программы и расширения Lumen (тот же сезон, что на сайте: /api/season).
   winter / newyear — снег (у newyear ещё шапка на логотипе), birthday — конфетти при открытии,
   halloween — изредка пролетает летучая мышь. Основной дизайн не меняется.

   Чтобы почти не нагружать компьютер:
   — весь снег рисуется на ОДНОМ холсте, картинки снежинок готовятся один раз;
   — 30 кадров в секунду (окно не в фокусе — 10), окно свёрнуто / вкладка скрыта — не рисуем вообще;
   — снежинок немного (зависит от размера окна, максимум opts.max);
   — «уменьшить движение» в системе — меньше и медленнее.
   LumenSeasonFX.start(season, { logo, z, max }) / LumenSeasonFX.stop() */
(function (g) {
  'use strict';
  var reduce = g.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cv = null, ctx = null, parts = [], raf = 0, tmr = 0, mode = '', dpr = 1, W = 0, H = 0, last = 0, lastDraw = 0;
  var opts = {}, season = '', batT = 0, styleEl = null, confLeft = 0;
  var CONF = ['#c6f432', '#5ef0c8', '#ff5fa2', '#7b5cff', '#ffd166', '#ffffff'];
  var SPR = {};

  var HAT = '<svg viewBox="0 0 64 56"><path d="M8 44C10 26 20 8 40 6c8-1 14 4 15 12l-5 4c-2-5-6-7-10-6-9 3-12 16-12 28z" fill="#e5383b"/>' +
    '<path d="M46 20c3 0 5 2 5 2" stroke="#b81f26" stroke-width="2" fill="none"/>' +
    '<rect x="2" y="40" width="40" height="12" rx="6" fill="#f4f4f0"/><circle cx="54" cy="22" r="7" fill="#f4f4f0"/></svg>';
  var BAT = '<svg viewBox="0 0 64 30"><path fill="currentColor" d="M32 10c-2-4-1-7 0-9 1 2 2 5 0 9 3 0 4 1 5 3 6-6 15-9 27-8-6 3-8 8-8 14-4-3-9-3-13 1-2-3-5-4-8-3 0 5-1 8-3 11-2-3-3-6-3-11-3-1-6 0-8 3-4-4-9-4-13-1 0-6-2-11-8-14 12-1 21 2 27 8 1-2 2-3 5-3z"/></svg>';

  function css() {
    if (styleEl) return;
    styleEl = document.createElement('style');
    styleEl.textContent = [
      '.lmss-fx{position:fixed;inset:0;pointer-events:none}',
      '.lmss-mk{position:relative;display:inline-block;line-height:0}',
      '.lmss-hat{position:absolute;pointer-events:none;width:64%;left:-16%;top:-40%;transform:rotate(-20deg);transform-origin:50% 100%}',
      '.lmss-hat svg{display:block;width:100%;height:auto}',
      '.lmss-bat{position:fixed;left:0;top:0;width:34px;pointer-events:none;color:#120d18;filter:drop-shadow(0 0 6px rgba(255,138,31,.55))}',
      '.lmss-bat svg{display:block;width:100%;animation:lmssFlap .22s ease-in-out infinite alternate;transform-origin:50% 40%}',
      '@keyframes lmssFlap{from{transform:scaleY(1)}to{transform:scaleY(.45)}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(styleEl);
  }

  function sprite(kind, color) {           // картинки снежинок рисуем один раз и потом только масштабируем
    var key = kind + color;
    if (SPR[key]) return SPR[key];
    var c = document.createElement('canvas'), n = 48, x = c.getContext('2d');
    c.width = c.height = n;
    if (kind === 'dot') {                  // мягкая снежинка: плотный центр, размытый край
      var gr = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      gr.addColorStop(0, color); gr.addColorStop(0.35, color);
      gr.addColorStop(0.62, rgba(color, 0.45)); gr.addColorStop(1, rgba(color, 0));
      x.fillStyle = gr; x.fillRect(0, 0, n, n);
    } else {                               // шестиконечная снежинка с веточками
      x.translate(n / 2, n / 2);
      x.strokeStyle = color; x.lineCap = 'round'; x.lineWidth = 2;
      for (var i = 0; i < 6; i++) {
        x.save(); x.rotate(i * Math.PI / 3);
        x.beginPath();
        x.moveTo(0, 0); x.lineTo(0, -20);
        x.moveTo(0, -8); x.lineTo(-5, -13); x.moveTo(0, -8); x.lineTo(5, -13);
        x.moveTo(0, -14); x.lineTo(-3.5, -18); x.moveTo(0, -14); x.lineTo(3.5, -18);
        x.stroke(); x.restore();
      }
      x.beginPath(); x.arc(0, 0, 2.4, 0, 6.283); x.fillStyle = color; x.fill();
    }
    return (SPR[key] = c);
  }
  function rgba(h, a) {
    var v = parseInt(h.slice(1), 16);
    return 'rgba(' + (v >> 16) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
  }
  function size() {
    dpr = Math.min(2, g.devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function want() {
    if (mode === 'confetti') return confLeft > 0 ? 60 : 0;
    var n = (W * H) / 16000;
    if (reduce) n *= 0.4;
    return Math.max(10, Math.min(opts.max || 80, Math.round(n)));
  }
  function make(top) {
    if (mode === 'snow') {
      var z = Math.pow(Math.random(), 1.7);        // 0 — далеко (мелкая, бледная, медленная), 1 — близко
      return {
        x: Math.random() * W, y: top ? -10 - Math.random() * 30 : Math.random() * H, z: z, r: 0.7 + z * 2.6,
        vy: (0.28 + z * 1.05) * (0.85 + Math.random() * 0.3), amp: 0.25 + z * 0.7,
        fr: 0.0006 + Math.random() * 0.0009, ph: Math.random() * 6.28, a: 0.28 + z * 0.55,
        star: z > 0.6 && Math.random() < 0.3, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.02
      };
    }
    return { x: Math.random() * W, y: top ? -12 - Math.random() * H * 0.6 : Math.random() * H * 0.3, w: 4 + Math.random() * 4, h: 7 + Math.random() * 5,
      vy: 1 + Math.random() * 1.4, ph: Math.random() * 6.28, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.14, c: CONF[(Math.random() * CONF.length) | 0] };
  }
  function wind(t) { return Math.sin(t / 9000) * 0.3 + Math.sin(t / 3300 + 1.3) * 0.13; }   // ветер с порывами
  function light() {
    var r = document.documentElement;
    return r.dataset.theme === 'light' || r.classList.contains('light') || document.body && document.body.classList.contains('light');
  }

  function frame(t) {
    raf = 0;
    if (!cv) return;
    var fps = document.hasFocus() ? 30 : 10, gap = 1000 / fps;
    if (t - lastDraw < gap - 2) return schedule();
    var dt = last ? Math.min(100, t - last) : gap;
    last = t; lastDraw = t;
    var k = (reduce ? 0.5 : 1) * dt / 16.7, col = light() ? '#8494ad' : '#ffffff';
    ctx.clearRect(0, 0, W, H);
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      if (mode === 'snow') {
        p.y += p.vy * k;
        p.x += (Math.sin(t * p.fr + p.ph) * p.amp + wind(t) * (0.3 + p.z)) * k;
        ctx.globalAlpha = p.a;
        if (p.star) {
          p.rot += p.vr * k;
          var s2 = p.r * 5;
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.drawImage(sprite('star', col), -s2 / 2, -s2 / 2, s2, s2); ctx.restore();
        } else {
          var s1 = p.r * 2.8;
          ctx.drawImage(sprite('dot', col), p.x - s1 / 2, p.y - s1 / 2, s1, s1);
        }
        if (p.y > H + 12 || p.x < -30 || p.x > W + 30) parts[i] = make(true);
      } else {
        p.y += p.vy * k; p.x += Math.sin(t / 700 + p.ph) * 0.6 * k; p.rot += p.vr * k;
        ctx.globalAlpha = 0.9;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 1.7))); ctx.restore();
        if (p.y > H + 14) parts.splice(i, 1);
      }
    }
    ctx.globalAlpha = 1;
    if (mode === 'snow') {
      var w = want();
      while (parts.length < w) parts.push(make(true));
      if (parts.length > w) parts.length = w;
    } else if (!parts.length) {                     // конфетти отлетело — холст убираем, больше ничего не рисуем
      confLeft = 0; killCanvas(); return;
    }
    schedule();
  }
  function schedule() {
    if (raf || tmr || !cv) return;
    if (document.hidden) return;                    // свёрнуто / другая вкладка — стоим
    if (document.hasFocus()) raf = requestAnimationFrame(frame);
    else tmr = setTimeout(function () { tmr = 0; raf = requestAnimationFrame(frame); }, 90);   // не в фокусе — реже
  }
  function wake() { last = 0; schedule(); }
  function canvas(m) {
    mode = m;
    css();
    if (!cv) {
      cv = document.createElement('canvas');
      cv.className = 'lmss-fx';
      cv.style.zIndex = String(opts.z || 30);
      cv.setAttribute('aria-hidden', 'true');
      ctx = cv.getContext('2d');
    }
    (document.body || document.documentElement).appendChild(cv);
    size();
    parts = [];
    var n = m === 'confetti' ? 90 : want();
    for (var i = 0; i < n; i++) parts.push(make(m === 'confetti'));
    last = 0; lastDraw = 0;
    schedule();
  }
  function killCanvas() {
    cancelAnimationFrame(raf); clearTimeout(tmr); raf = 0; tmr = 0;
    if (cv) cv.remove();
    cv = null; ctx = null; parts = [];
  }

  function hat() {
    if (!opts.logo) return;
    document.querySelectorAll(opts.logo).forEach(function (m) {
      if (m.querySelector('.lmss-hat')) return;
      if (getComputedStyle(m).position === 'static') { m.style.position = 'relative'; m.dataset.lmssPos = '1'; }
      var d = document.createElement('span');
      d.className = 'lmss-hat';
      d.innerHTML = HAT;
      m.appendChild(d);
    });
  }

  function bats() {
    if (reduce) return;
    css();
    function fly() {
      if (document.hidden) { batT = setTimeout(fly, 15000); return; }
      var b = document.createElement('div');
      b.className = 'lmss-bat';
      b.style.zIndex = String(opts.z || 30);
      b.innerHTML = BAT;
      b.style.width = (26 + Math.random() * 16).toFixed(0) + 'px';
      document.body.appendChild(b);
      var ltr = Math.random() < 0.5, y0 = innerHeight * (0.1 + Math.random() * 0.45), amp = 25 + Math.random() * 40, kf = [];
      for (var i = 0; i <= 8; i++) {
        var f = i / 8, x = ltr ? -60 + (innerWidth + 120) * f : innerWidth + 60 - (innerWidth + 120) * f;
        kf.push({ transform: 'translate(' + x.toFixed(0) + 'px,' + (y0 + Math.sin(f * 9.4) * amp - f * 60).toFixed(0) + 'px)' + (ltr ? '' : ' scaleX(-1)') });
      }
      var a = b.animate(kf, { duration: 6000 + Math.random() * 3000, easing: 'linear' });
      a.onfinish = function () { b.remove(); };
      batT = setTimeout(fly, 20000 + Math.random() * 25000);    // изредка, а не стаей
    }
    batT = setTimeout(fly, 3000);
  }

  function stop() {
    season = '';
    killCanvas();
    clearTimeout(batT); batT = 0;
    document.querySelectorAll('.lmss-hat, .lmss-bat').forEach(function (x) { x.remove(); });
    document.querySelectorAll('[data-lmss-pos]').forEach(function (x) { x.style.position = ''; delete x.dataset.lmssPos; });
  }
  function start(s, o) {
    s = String(s || '');
    opts = o || {};
    if (s === season) { if (s === 'newyear') hat(); return; }
    stop();
    season = s;
    if (s === 'winter' || s === 'newyear') canvas('snow');
    if (s === 'newyear') hat();
    if (s === 'birthday' && !reduce) { confLeft = 1; canvas('confetti'); }
    if (s === 'halloween') bats();
  }

  addEventListener('resize', function () { if (cv) size(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wake(); });
  addEventListener('focus', wake);
  addEventListener('blur', wake);

  g.LumenSeasonFX = { start: start, stop: stop, get season() { return season; } };
})(typeof window !== 'undefined' ? window : this);
