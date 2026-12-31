// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Действия с аккаунтом FunPay в Node через linkedom (как в движке автоматики).
import { ensureDOM } from '../engine/node.js';
await ensureDOM();
const calls = [];
let raiseN = 0;
let flaky = 0;
const BM = '<a class="contact-item unread" data-id="9" data-node-msg="20" data-user-msg="10"><div class="media-user-name">bob</div><div class="contact-item-message">hi</div></a>';
const MSG = (id) => ({ id, author: 5, html: `<div class="chat-msg-item chat-msg-with-head" id="message-${id}"><div class="media-user-name"><a class="chat-msg-author-link" href="/users/5/">bob</a><div class="chat-msg-date" title="16:00:00"></div></div><div class="chat-msg-text">m${id}</div></div>` });
globalThis.window = {}; window.api = { fp: {
  auth: async () => ({ userId: '42', username: 'me', balance: '10 ₽' }),
  runner: async (id, objects, request) => {
    calls.push(['runner', JSON.parse(objects), request === 'false' ? false : JSON.parse(request)]);
    const objs = JSON.parse(objects).map((o) => o.type === 'chat_bookmarks' ? { type: o.type, data: { html: BM } } : { type: 'chat_node', data: { messages: [MSG(19), MSG(20)] } });
    return { objects: objs, response: request === 'false' ? false : { error: null } };
  },
  req: async (id, o) => {
    calls.push(['req', o]);
    if (o.url === '/users/42/') return { status: 200, text: '<div class="offer-list-title-container" data-game-id="41"><h3><a href="https://funpay.com/lots/1004/">TG</a></h3></div><div class="offer-list-title-container"><h3><a href="https://funpay.com/lots/1005/">TG2</a></h3></div><div class="offer-list-title-container" data-game-id="9"><h3><a href="https://funpay.com/chips/77/">Gold</a></h3></div>' };
    if (o.url === '/') return { status: 200, text: '<div class="promo-game-item"><div class="game-title" data-id="41"></div><ul class="list-inline"><li><a href="https://funpay.com/lots/1005/">x</a></li></ul></div>' };
    if (o.url.startsWith('/users/transaction?id=')) return { status: 200, text: JSON.stringify({ html: '<table><tr><th>Описание</th><td>Вывод денег #1</td></tr><tr><th>Внешняя транзакция</th><td>ab <a href="https://tronscan.org/x">i</a></td></tr></table>' }) };
    if (o.url === '/lots/raise') {
      const f = o.form;
      if (o.csrf) return { status: 200, text: JSON.stringify({ error: 1, msg: 'csrf не нужен' }) };
      if (raiseN++ === 0) return { status: 200, text: JSON.stringify({ modal: 'x' }) };
      if (!f.some(([k]) => k === 'node_ids[]')) return { status: 200, text: JSON.stringify({ modal: '<input type="checkbox" value="1004" checked><input type="checkbox" value="1006" checked>' }) };
      return { status: 200, text: JSON.stringify({ error: 1, msg: 'Подождите 2 часа.' }) };
    }
    // вариант «С заходом / Без захода» — кнопками, само поле скрытое и пришло пустым; на странице раздела видно, что выбрано
    if (/offer=(881|882|883)$/.test(o.url)) return { status: 200, text: `<form class="form-offer-editor"><input type="hidden" name="offer_id" value="${o.url.slice(-3)}"><div class="form-group lot-field"><label class="control-label">Способ</label><div class="lot-field-radio-box"><button type="button" class="btn" value="С заходом">С заходом</button><button type="button" class="btn${o.url.endsWith('881') ? ' active' : ''}" value="Без захода">Без захода</button></div><input type="hidden" name="fields[method]" value=""></div><input name="price" value="10"></form>` };
    if (o.url === '/lots/3100/') return { status: 200, text: '<a class="tc-item" href="https://funpay.com/lots/offer?id=882" data-f-method="с заходом"><div class="tc-price" data-s="5">5</div></a>' };
    if (o.url === '/lots/offerSave' && o.form.some(([k, v]) => k === 'fields[method]' && !v)) return { status: 200, text: JSON.stringify({ error: 'Заполните все поля', errors: [['fields[method]', 'Заполните поле']] }) };
    if (/offer=885$/.test(o.url)) return { status: 200, text: '<form class="form-offer-editor"><input type="hidden" name="offer_id" value="885"><div class="form-group"><label class="control-label">Описание</label><textarea name="fields[desc][en]">Hi</textarea></div><input name="price" value="10"></form>' };
    if (o.url === '/lots/offerSave' && o.form.some(([k, v]) => k === 'offer_id' && v === '885')) return { status: 200, text: JSON.stringify({ error: 'Заполните все поля', errors: [['fields[desc][en]', 'Слишком длинный текст']] }) };
    // разовый сбой: первые ответы «Заполните», после повторного открытия формы всё проходит
    if (/offer=884$/.test(o.url)) { flaky++; return { status: 200, text: '<form class="form-offer-editor"><input type="hidden" name="offer_id" value="884"><input name="price" value="10"></form>' }; }
    if (o.url === '/lots/offerSave' && flaky === 1 && o.form.some(([k, v]) => k === 'offer_id' && v === '884')) return { status: 200, text: JSON.stringify({ error: 1, msg: 'Заполните все поля' }) };
    // лот с вариантами: FunPay не принимает форму, где прислано поле невыбранного варианта
    if (o.url === '/lots/offerEdit?offer=777') return { status: 200, text: '<form class="form-offer-editor"><input type="hidden" name="offer_id" value="777"><div class="form-group"><select name="fields[type]"><option value="">-</option><option value="go" selected>GO</option></select></div><div class="form-group hidden"><select name="fields[region]"><option value="">-</option><option value="eu">EU</option></select></div><input name="price" value="10"><input type="hidden" name="active" value=""><input type="checkbox" name="active" checked></form>' };
    if (o.url === '/lots/offerSave' && o.form.some(([k]) => k === 'fields[region]')) return { status: 200, text: JSON.stringify({ error: 1, msg: 'Заполните все поля' }) };
    if (o.url.startsWith('/lots/offerEdit')) return { status: 200, text: '<form class="form-offer-editor"><input type="hidden" name="csrf_token" value="x"><input type="hidden" name="offer_id" value="555"><input name="price" value="10"><input name="amount" value="0"><input type="hidden" name="active" value=""><input type="checkbox" name="active" checked></form>' };
    if (o.url === '/lots/offerSave') return { status: 200, text: JSON.stringify({ done: true }) };
    if (o.url === '/orders/refund') return { status: 200, text: JSON.stringify({ error: 1, msg: 'Нельзя' }) };
    if (o.url.startsWith('/orders/trade')) return { status: 200, text: '<input name="continue" value="c2">' };
    return { status: 404, text: '' };
  },
} };
const { createClient } = await import('../renderer/js/fp/client.js');
const out = [];
const eq = (a, b, m) => { const ok = JSON.stringify(a) === JSON.stringify(b); out.push((ok ? 'ok   ' : 'FAIL ') + m + (ok ? '' : `  got ${JSON.stringify(a)} want ${JSON.stringify(b)}`)); };
const c = createClient('a1');
await c.auth();
const p = await c.poll('9', 19);
eq([p.chats.length, p.chats[0].id, p.messages.map((m) => m.id)], [1, '9', [20]], 'poll filters > lastId');
eq(calls[0][1][1], { type: 'chat_node', id: '9', tag: '00000000', data: { node: '9', last_message: 19, content: '' } }, 'poll chat_node object');
await c.send('9', 'привет');
eq(calls[calls.length - 1][2], { action: 'chat_message', data: { node: '9', last_message: -1, content: 'привет' } }, 'send request');
const games = await c.raiseGames();
eq(games, [{ game: '41', title: 'TG', nodes: ['1004', '1005'] }], 'raise games grouped + map from main page, chips skipped');
const r = await c.raiseGame('41', ['1004', '1005']);
const raiseCalls = calls.filter((x) => x[1]?.url === '/lots/raise');
eq([r.ok, Math.round(r.wait / 60e3), raiseCalls.length, raiseCalls[2][1].form.filter(([k]) => k === 'node_ids[]').map((x) => x[1])], [false, 90, 3, ['1004', '1006']], 'raise: modal → ids → wait');
const ti = await c.txnInfo('5');
eq([ti.title, ti.link, ti.rows[1][1]], ['Вывод денег #1', 'https://tronscan.org/x', 'ab i'], 'txn info');
await c.lotSetActive({ id: '555', node: '1004' }, false);
let save = calls.filter((x) => x[1]?.url === '/lots/offerSave').pop()[1].form;
eq(save.filter(([k]) => k === 'active').map((x) => x[1]), [''], 'lot off');
eq(save.some(([k]) => k === 'csrf_token'), false, 'stale csrf dropped (main adds fresh)');
await c.lotSetActive({ id: '555', node: '1004' }, true);
save = calls.filter((x) => x[1]?.url === '/lots/offerSave').pop()[1].form;
eq([save.filter(([k]) => k === 'active').map((x) => x[1]), save.find(([k]) => k === 'amount')[1], save.find(([k]) => k === 'node_id')[1]], [['', 'on'], '1', '1004'], 'lot on');
await c.lotSetPrice({ id: '555', node: '1004' }, 99);
save = calls.filter((x) => x[1]?.url === '/lots/offerSave').pop()[1].form;
eq(save.find(([k]) => k === 'price')[1], '99', 'lot price');
{
  const n0 = calls.filter((x) => x[1]?.url === '/lots/offerSave').length;
  await c.lotSetPrice({ id: '777', node: '3000' }, 55);
  const tries = calls.filter((x) => x[1]?.url === '/lots/offerSave').slice(n0);
  const ok = tries[tries.length - 1][1].form;
  eq([tries.length, ok.some(([k]) => k === 'fields[region]'), ok.find(([k]) => k === 'price')[1], ok.find(([k]) => k === 'fields[type]')[1]], [2, false, '55', 'go'],
    'price: «Заполните все поля» → вторая попытка без скрытых полей варианта');
}
{
  const last = () => calls.filter((x) => x[1]?.url === '/lots/offerSave').pop()[1].form;
  const val = (k) => last().find((x) => x[0] === k)?.[1];
  await c.lotSetPrice({ id: '881', node: '3100' }, 70);
  eq([val('fields[method]'), val('price')], ['Без захода', '70'], 'цена: пустое скрытое поле берём с нажатой кнопки варианта');
  await c.lotSetPrice({ id: '882', node: '3100' }, 71);
  eq([val('fields[method]'), val('price')], ['С заходом', '71'], 'цена: вариант узнали по этому же лоту на странице раздела');
  let x = null; try { await c.lotSetPrice({ id: '883', node: '3100' }, 72); } catch (z) { x = z; }
  eq([x?.fill, x?.message, /fields\[method\]=пусто/.test(x?.diag)], [true, 'FunPay просит заполнить: «Способ». Открой лот на FunPay, заполни и сохрани один раз.', true], 'цена: вариант неизвестен — не выдумываем, называем поле');
  x = null; try { await c.lotSetPrice({ id: '885', node: '3300' }, 72); } catch (z) { x = z; }
  eq(x?.message, 'FunPay не принял поле «Описание (на английском)» (Слишком длинный текст), хотя оно заполнено. Открой лот на FunPay, поправь это поле и сохрани.', 'цена: поле заполнено, но не принято — говорим причину');
  const n0 = calls.filter((z) => z[1]?.url === '/lots/offerSave').length;
  await c.lotSetPrice({ id: '884', node: '3200' }, 73);
  eq([val('price'), calls.filter((z) => z[1]?.url === '/lots/offerSave').length - n0], ['73', 2], 'цена: разовый сбой — открыли форму заново и сохранили');
}
let e = null; try { await c.refund('X'); } catch (x) { e = x.message; }
eq(e, 'Нельзя', 'refund error surfaces');
const t = await c.trades('sales', 'paid', '');
eq([calls[calls.length - 1][1].url, t.next], ['/orders/trade?state=paid', 'c2'], 'trades url');

const bad = out.filter((x) => x.startsWith('FAIL'));
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log('account (linkedom): все проверки прошли — ' + out.length);
