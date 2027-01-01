// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Связь с FunPay: зависший путь или застрявшая сессия не держат чат, сообщение никогда не уходит дважды.
const http = require('http');
const assert = require('assert');
const { Session } = require('../main/fp');
const { Net, nodeFetch } = require('../main/net');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const body = (id) => `<html><body data-app-data="{&quot;csrf-token&quot;:&quot;c&quot;,&quot;userId&quot;:${id}}"><div class="user-link-name">me</div>`;
let sends = 0, sid = 0, lockOn = true, pollMs = 50, sideUser = 7;
const order = [];
const locks = new Map(); // сервер отвечает одной сессии по очереди
const srv = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', async () => {
    const s = (/PHPSESSID=([^;]+)/.exec(req.headers.cookie || '') || [])[1];
    const my = s || 's' + ++sid;
    const head = s ? {} : { 'set-cookie': ['PHPSESSID=' + my + '; path=/', 'x=1; path=/'] };
    const prev = (lockOn && locks.get(my)) || Promise.resolve();
    let free;
    locks.set(my, new Promise((r) => (free = r)));
    await prev;
    const f = new URLSearchParams(b);
    if (req.url === '/runner/') {
      const send = f.get('request') !== 'false';
      if (send) { sends++; order.push(JSON.parse(f.get('request')).t); }
      await sleep(send ? 60 : pollMs);
    } else await sleep(/SLOW/.test(b) ? 700 : 40);
    free();
    res.writeHead(200, head);
    res.end(req.url === '/runner/' ? JSON.stringify({ objects: [], response: { error: null } }) : body(!s && sid > 1 ? sideUser : 7) + '<a class="tc-item"></a>' + req.url + '</body></html>');
  });
});
const time = async (p) => { const t = Date.now(); const v = await p.then((x) => x, (e) => e); return [Date.now() - t, v]; };
const bm = [{ type: 'chat_bookmarks', id: 7, tag: 'x', data: false }, { type: 'chat_node', id: 'n', tag: 'y', data: { node: 'n' } }];
(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const mk = (net) => new Session({ gk: 'a'.repeat(32) }, { base, gap: 0, hedge: 300, net });

  // 1. опрос застрял на сервере и держит сессию — чат всё равно открывается, следующий уже без ожидания
  let s = mk(new Net({ node: nodeFetch }));
  await s.auth();
  pollMs = 2500;
  s.runner(bm).catch(() => {});
  await sleep(50);
  let [t, r] = await time(s.request({ url: '/chat/?node=1', latest: 'chat' }));
  assert(r.status === 200 && t < 700, 'чат не ждёт застрявший опрос: ' + t);
  [t, r] = await time(s.request({ url: '/chat/?node=2', latest: 'chat' }));
  assert(r.status === 200 && t < 200, 'следующий — сразу: ' + t);
  assert(s.jar.get('PHPSESSID') === 's1', 'основная сессия не подменилась');

  // 2. запасная сессия оказалась чужой или без входа — её страницу не показываем
  s = mk(new Net({ node: nodeFetch }));
  sideUser = 7; await s.auth(); sideUser = 0;
  pollMs = 900;
  s.runner(bm).catch(() => {});
  await sleep(50);
  [t, r] = await time(s.request({ url: '/chat/?node=3', latest: 'chat' }));
  assert(r.status === 200 && /userId&quot;:7/.test(r.text), 'показана страница своего аккаунта');
  sideUser = 7; pollMs = 50; lockOn = false;

  // 3. один путь молчит — выручает второй, дальше ходим им
  const dead = (_u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason)));
  let net = new Net({ chrome: dead, node: nodeFetch });
  s = mk(net);
  [t, r] = await time(s.auth());
  assert(r.userId === '7' && t < 900, 'вход через запасной путь: ' + t);
  assert.equal(net.pick(), 'node');
  [t] = await time(s.request({ url: '/chat/?node=4' }));
  assert(t < 250, 'дальше без ожидания: ' + t);

  // 4. путь отвечает ошибкой или 403 — сразу второй
  net = new Net({ chrome: async () => { throw new Error('ERR_FAILED'); }, node: nodeFetch });
  [t, r] = await time(mk(net).auth());
  assert(r.userId === '7' && t < 250, 'ошибка — сразу другой путь: ' + t);
  net = new Net({ chrome: async () => ({ status: 403, headers: new Headers(), text: async () => 'no' }), node: nodeFetch });
  [t, r] = await time(mk(net).auth());
  assert(r.userId === '7' && t < 250, '403 — другой путь: ' + t);

  // 5. отправка: не повторяется сама, даже если долго нет ответа, и идёт по порядку
  s = mk(new Net({ chrome: async (u, o) => { const x = await nodeFetch(u, o); await sleep(700); return x; }, node: nodeFetch }));
  s.net.good('chrome'); await s.auth(); s.net.cur = 'chrome';
  sends = 0; order.length = 0;
  await Promise.all([1, 2, 3].map((n) => s.runner('[]', JSON.stringify({ t: n }))));
  assert.equal(sends, 3, 'каждое сообщение ушло один раз: ' + sends);
  assert.deepEqual(order, [1, 2, 3]);

  // 6. оба пути молчат — ошибка и новые соединения
  let reset = 0;
  net = new Net({ chrome: dead, node: dead }, { reset: () => reset++ });
  s = new Session({ gk: 'a'.repeat(32) }, { base, gap: 0, hedge: 50, hiWait: 200, net });
  s.app = { csrf: 'c', userId: '7' }; s.authAt = Date.now();
  [t, r] = await time(s.request({ url: '/chat/?node=5' }));
  assert(r instanceof Error && /долго/.test(r.message) && t < 900 && reset === 1, `оба молчат: ${t} ${r.message} ${reset}`);
  // и ушёл в другой чат — старый отменяется сразу
  const p = s.request({ url: '/chat/?node=6', latest: 'chat' }).catch((e) => e);
  await sleep(20);
  s.request({ url: '/chat/?node=7', latest: 'chat' }).catch(() => {});
  assert((await p).skipped);

  // 7. время входа вышло — чат не ждёт новый вход
  s = mk(new Net({ node: nodeFetch }));
  await s.auth();
  s.authAt = Date.now() - 30 * 60e3;
  const auth = s._authNet.bind(s);
  let again = 0;
  s._authNet = async (f) => { again++; await sleep(600); return auth(f); };
  [t, r] = await time(s.request({ url: '/chat/?node=8' }));
  assert(r.status === 200 && t < 300, 'чат не ждёт вход: ' + t);
  await sleep(800);
  assert(again === 1 && Date.now() - s.authAt < 5000, 'вход обновился в фоне');
  // 8. длинная загрузка продаж не держит ни чат, ни отправку
  lockOn = true;
  s = mk(new Net({ node: nodeFetch }));
  await s.auth();
  await s.request({ url: '/orders/trade', slow: true });
  const many = [1, 2, 3, 4].map(() => s.request({ method: 'POST', url: '/orders/trade', form: [['continue', 'SLOW']], xhr: true, safe: true, slow: true }));
  await sleep(100);
  for (let i = 0; i < 3; i++) {
    [t] = await time(s.request({ url: '/chat/?node=' + (20 + i) }));
    assert(t < 250, 'чат во время загрузки продаж: ' + t);
    [t] = await time(s.runner('[]', JSON.stringify({ t: 9 })));
    assert(t < 250, 'отправка во время загрузки продаж: ' + t);
  }
  await Promise.all(many);
  console.log('связь с FunPay: все проверки прошли');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
