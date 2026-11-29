// Автовыдача: если сообщение не ушло — товар не уходит другому покупателю, выдача повторяется тому же.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../engine/engine.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retry-'));
const sent = [];
let fail = 0;
const acc = {
  me: () => ({ userId: '42', username: 'me' }),
  order: async () => { throw new Error('сеть'); },
  orderAmount: () => 1,
  send: async (node, text) => { if (fail > 0) { fail--; throw new Error('timeout'); } sent.push([node, text]); },
  lotSetActive: async () => {},
};
const eng = new Engine({ account: acc, dataDir: dir, pluginsDir: path.join(dir, 'p') });
eng.cfg.delivery.on = true;
const rule = { id: 'r1', name: 'Ключ', text: 'Ключ: $product' };
eng.cfg.delivery.rules.push(rule);
eng.addProducts(rule, ['K1', 'K2']);
eng.running = true;
const ev = [];
for (const e of ['delivered', 'deliveryFailed']) eng.on(e, (d) => ev.push(e));

// 1) первая отправка падает — K1 не возвращается в список, заказ в очереди
fail = 1;
await eng.deliver({ id: 'A1', peer: 'bob', desc: 'Ключ', price: '1', chatNode: 'c1' });
assert.deepStrictEqual(eng.products(rule), ['K2'], 'K1 не должен вернуться в общий список');
assert.strictEqual(eng.state.data.pending.length, 1);

// 2) следующий покупатель получает K2, а не K1
await eng.deliver({ id: 'B2', peer: 'ann', desc: 'Ключ', price: '1', chatNode: 'c2' });
assert.deepStrictEqual(sent.at(-1), ['c2', 'Ключ: K2']);

// 3) повтор: bob получает свой K1
eng.state.data.pending[0].next = 0;
await eng.retryPending();
assert.deepStrictEqual(sent.at(-1), ['c1', 'Ключ: K1']);
assert.strictEqual(eng.state.data.pending.length, 0);
assert.deepStrictEqual(ev, ['delivered', 'delivered']);

// 4) 5 неудачных повторов — товар уходит в не-выдано.txt и приходит уведомление
eng.addProducts(rule, ['K3']);
fail = 100;
await eng.deliver({ id: 'C3', peer: 'max', desc: 'Ключ', price: '1', chatNode: 'c3' });
for (let i = 0; i < 5; i++) { eng.state.data.pending.forEach((p) => (p.next = 0)); await eng.retryPending(); }
assert.strictEqual(eng.state.data.pending.length, 0);
assert.ok(ev.includes('deliveryFailed'));
assert.match(fs.readFileSync(path.join(dir, 'products', 'не-выдано.txt'), 'utf8'), /#C3 max «Ключ»:\nK3/);
assert.deepStrictEqual(eng.products(rule), []);

// 5) битый state.json → берётся копия .bak
eng.state.flush();
eng.state.data.stats.x = 1;
eng.state.flush();                       // теперь .bak = прошлая целая версия
fs.writeFileSync(path.join(dir, 'state.json'), '');   // «выключили свет»
const e2 = new Engine({ account: acc, dataDir: dir, pluginsDir: path.join(dir, 'p') });
assert.ok(e2.state.data.stats.delivered >= 2, 'счётчики поднялись из .bak, а не обнулились');
assert.ok(fs.existsSync(path.join(dir, 'state.json.bak')));
clearTimeout(eng.state.timer); clearTimeout(eng.cfgStore.timer);
console.log('автовыдача с повтором: все проверки прошли');
process.exit(0);
