// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Связь с FunPay двумя путями: «chrome» — сеть Chromium (та же, что у обычного браузера: системный прокси и VPN,
// HTTP/2, сама переживает смену сети) и «node» — fetch из Node. Какой путь отвечает, тем и ходим.
// Ответ читается целиком здесь же: зависнуть может не только начало ответа, но и середина.

const HOLD = 10 * 60e3; // сколько держимся пути, который выручил
const names = ['chrome', 'node'];

/** Сеть Chromium. net, session — из electron. */
function chromeFetch(net, getSession) {
  return async (url, { method = 'GET', headers = {}, body, signal } = {}) => {
    let buf = null;
    const h = { ...headers };
    if (body !== undefined && body !== null) {
      const r = new Response(body); // сам соберёт форму и файлы и скажет тип
      if (!h['Content-Type'] && r.headers.get('content-type')) h['Content-Type'] = r.headers.get('content-type');
      buf = Buffer.from(await r.arrayBuffer());
    }
    if (signal?.aborted) throw signal.reason;
    return new Promise((resolve, reject) => {
      const req = net.request({ method, url, session: getSession(), redirect: 'manual', credentials: 'omit', cache: 'no-store', referrerPolicy: 'unsafe-url' });
      let done = false;
      const stop = () => signal?.removeEventListener('abort', onAbort);
      const end = (fn, v) => {
        if (done) return;
        done = true;
        stop();
        fn(v);
      };
      const onAbort = () => {
        end(reject, signal.reason);
        try {
          req.abort();
        } catch {}
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      for (const [k, v] of Object.entries(h)) req.setHeader(k, v);
      // переходы делает сам fp.js: он проверяет, что куки не уйдут на чужой сайт
      req.on('redirect', (status, _m, to, raw) => {
        const hd = toHeaders(raw);
        if (!hd.get('location')) hd.set('location', to);
        end(resolve, answer(status, hd, Buffer.alloc(0)));
        try {
          req.abort();
        } catch {}
      });
      req.on('response', (res) => {
        const parts = [];
        res.on('data', (c) => parts.push(c));
        res.on('end', () => end(resolve, answer(res.statusCode, toHeaders(res.headers), Buffer.concat(parts))));
        res.on('aborted', () => end(reject, Object.assign(new Error('соединение оборвалось'), { code: 'ECONNRESET' })));
        res.on('error', (e) => end(reject, chromeErr(e)));
      });
      req.on('error', (e) => end(reject, chromeErr(e)));
      req.on('abort', () => end(reject, Object.assign(new Error('соединение оборвалось'), { code: 'ECONNRESET' })));
      if (buf && buf.length) req.write(buf);
      req.end();
    });
  };
}

function chromeErr(e) {
  const m = String((e && e.message) || e);
  const code = /TIMED_OUT/.test(m) ? 'UND_ERR_CONNECT_TIMEOUT' : /NAME_NOT_RESOLVED|INTERNET_DISCONNECTED/.test(m) ? 'ENOTFOUND' : /CONNECTION|NETWORK_CHANGED|EMPTY_RESPONSE|HTTP2/.test(m) ? 'ECONNRESET' : '';
  return Object.assign(new Error(m), { code });
}

function toHeaders(raw) {
  const h = new Headers();
  for (const [k, v] of Object.entries(raw || {})) for (const x of [].concat(v)) try { h.append(k, x); } catch {}
  return h;
}

const answer = (status, headers, buf) => ({ status, headers, text: async () => buf.toString('utf8') });

/** Node fetch, тело читаем сразу. */
const nodeFetch = async (url, o = {}) => {
  const r = await globalThis.fetch(url, { ...o, redirect: 'manual' });
  return answer(r.status, r.headers, Buffer.from(await r.arrayBuffer()));
};

/** Выбор пути. paths: { chrome?, node }. */
class Net {
  constructor(paths, { first = 'chrome', reset } = {}) {
    this.paths = paths;
    this.first = paths[first] ? first : 'node';
    this.cur = this.first;
    this.curAt = 0;
    this.reset = reset || (() => {});
    this.fails = 0;
  }
  other(n) {
    return names.find((x) => x !== n && this.paths[x]) || n;
  }
  pick() {
    if (this.cur !== this.first && Date.now() - this.curAt > HOLD) this.cur = this.first;
    return this.cur;
  }
  go(name, url, o) {
    return this.paths[name](url, o);
  }
  /** Путь ответил. rescue — выручил, когда другой молчал: дальше ходим им. */
  good(name, rescue) {
    this.fails = 0;
    if (rescue && name !== this.cur) {
      this.cur = name;
      this.curAt = Date.now();
    }
  }
  /** Не ответил: пробуем другой путь. Молчат оба — соединения мёртвые, берём новые. */
  bad(name) {
    if (name === this.cur) {
      this.cur = this.other(name);
      this.curAt = Date.now();
    }
    if (++this.fails >= 2) {
      this.fails = 0;
      this.reset();
    }
  }
}

// ── журнал связи: сколько ждали очередь и FunPay. Без ключей, текста и имён ──
const LOG = [];
const kind = (method, url) => {
  const p = String(url).replace(/^https?:\/\/[^/]+/, '');
  if (/^\/runner/.test(p)) return 'опрос/отправка';
  if (/^\/chat\/history/.test(p)) return 'история';
  if (/^\/chat\/\?node/.test(p)) return 'чат';
  return method + ' ' + p.replace(/\?.*/, '').replace(/\/orders\/[A-Z0-9]+/, '/orders/…').replace(/\/users\/\d+/, '/users/…').slice(0, 40);
};
function note(x) {
  LOG.push({ at: Date.now(), ...x });
  if (LOG.length > 400) LOG.splice(0, LOG.length - 400);
}

module.exports = { Net, chromeFetch, nodeFetch, kind, note, LOG };
