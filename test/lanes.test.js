// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Очередь запросов: действие человека не ждёт фоновых, быстрые переключения чатов не копятся, зависшая страница открывается со второго раза.
const http = require('http');
const assert = require('assert');
const { Session } = require('../main/fp');
const GK = 'a'.repeat(32);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
let active = 0;
let most = 0;
let hang = 0;
const srv = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', async () => {
    log.push(req.url);
    if (req.url === '/') return res.end(`<html><body data-app-data="{&quot;csrf-token&quot;:&quot;c&quot;,&quot;userId&quot;:7}"><div class="user-link-name">me</div></body></html>`);
    if (/node=hang/.test(req.url) && hang-- > 0) return; // не отвечаем
    most = Math.max(most, ++active);
    await sleep(/orders/.test(req.url) ? 900 : 120);
    active--;
    res.end(req.url === '/runner/' ? JSON.stringify({ objects: [], response: { error: null } }) : 'page ' + req.url);
  });
});
(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const s = new Session({ gk: GK }, { base: `http://127.0.0.1:${srv.address().port}`, gap: 0, hiWait: 400 });
  await s.auth();
  const time = async (p) => { const t = Date.now(); const v = await p; return [Date.now() - t, v]; };

  // фон грузит тяжёлые страницы одну за другой — чат и отправка идут рядом, а не в хвосте
  const bg = Promise.all([1, 2, 3].map((i) => s.request({ url: '/orders/trade?p=' + i })));
  await sleep(50);
  const [t1, r1] = await time(s.request({ url: '/chat/?node=5', latest: 'chat' }));
  assert(t1 < 500, 'чат открылся, не дожидаясь фона: ' + t1);
  assert.equal(r1.status, 200);
  const [t2] = await time(s.runner('[]', JSON.stringify({ action: 'chat_message' })));
  assert(t2 < 500, 'сообщение ушло, не дожидаясь фона: ' + t2);
  await bg;
  assert(most <= 2, 'не больше двух запросов сразу: ' + most);

  // быстро щёлкаем по чатам — открывается последний, старые отменяются
  log.length = 0;
  const many = [1, 2, 3, 4, 5].map((i) => s.request({ url: '/chat/?node=c' + i, latest: 'chat' }).then((r) => r.text, (e) => (e.skipped ? 'skip' : 'ERR ' + e.message)));
  const [t3, res] = await time(Promise.all(many));
  assert.deepEqual(res, ['skip', 'skip', 'skip', 'skip', 'page /chat/?node=c5']);
  assert(t3 < 400, 'последний чат сразу: ' + t3);
  assert(log.length <= 2, 'лишних запросов нет: ' + log.length);

  // чат без метки (автоматика, оверлей) не отменяется
  const both = await Promise.all([s.request({ url: '/chat/?node=x1' }), s.request({ url: '/chat/?node=x2', latest: 'chat' })]);
  assert.deepEqual(both.map((x) => x.status), [200, 200]);

  // страница зависла — вторая попытка, а не полминуты ожидания
  hang = 1;
  const [t4, r4] = await time(s.request({ url: '/chat/?node=hang' }));
  assert(r4.status === 200 && t4 < 1500, 'зависший чат открылся со второго раза: ' + t4);

  // запросы плагинов: после действий человека, но раньше остального фона
  log.length = 0;
  await Promise.all([s.request({ url: '/orders/trade?p=9', slow: true }), s.request({ url: '/orders/trade?p=10', slow: true }), s.request({ url: '/chat/?node=plug', bg: true }), s.request({ url: '/chat/?node=me' })]);
  assert(log.indexOf('/chat/?node=me') < log.indexOf('/chat/?node=plug') && log.indexOf('/chat/?node=plug') < log.indexOf('/orders/trade?p=10'), log.join(' '));

  srv.closeAllConnections?.();
  srv.close();
  console.log('очередь запросов: все проверки прошли');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
