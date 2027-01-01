// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE). Частично основано на стороннем коде под лицензией MIT — см. NOTICE.txt.
// Аккаунт FunPay: все действия и разбор страниц. Один и тот же код работает
// в окне приложения и в движке автоматики (главный процесс, транспорт — main/fp.js).
//
// transport = { auth(force), req({method,url,form,xhr,csrf}), runner(objectsJson, requestJson), upload(url, file), openBrowser?(url) }
import * as P from './parse.js';
import { parseFpDate } from '../core/util.js';

export function createAccount(transport, { accId = '' } = {}) {
  const api = { fp: { auth: (_, f) => transport.auth(f), req: (_, o) => transport.req(o), runner: (_, o, r) => transport.runner(o, r), upload: (_, u, f) => transport.upload(u, f) }, app: { browser: (_, u) => (transport.openBrowser ? transport.openBrowser(u) : null) } };
  const ctxs = new Map();
  const ctx = (node) => {
    if (!ctxs.has(node)) ctxs.set(node, P.newCtx());
    return ctxs.get(node);
  };
  let me = null;
  const goodForm = new Map(); // раздел → какой способ отправки формы лота там сработал
  let lastBm = null; // { tag, list } — последний разобранный список чатов окна

  const get = (url, xhr = false) => api.fp.req(accId, { url, xhr });
  const post = (url, form, csrf = true) => api.fp.req(accId, { method: 'POST', url, form, xhr: true, csrf });
  async function postJson(url, form) {
    const r = await post(url, form);
    if (r.status >= 400) throw new Error(`FunPay ответил ошибкой (HTTP ${r.status})`);
    let v = {};
    try {
      v = JSON.parse(r.text);
    } catch {}
    const err = v.error === true || (typeof v.error === 'number' && v.error !== 0) || (typeof v.error === 'string' && v.error && v.error !== '0');
    if (err) {
      const e = new Error(v.msg || (typeof v.error === 'string' ? v.error : 'FunPay не выполнил действие'));
      e.fields = P.offerErrors(v); // какие поля формы FunPay назвал неверными
      throw e;
    }
    return v;
  }
  const runner = (objects, request = false) => api.fp.runner(accId, JSON.stringify(objects), request === false ? 'false' : JSON.stringify(request));
  const bookmarksObj = () => ({ type: 'chat_bookmarks', id: me.userId, tag: '00000000', data: false });
  const nodeObj = (node, last) => ({ type: 'chat_node', id: node, tag: '00000000', data: { node, last_message: last || -1, content: '' } });

  function sendError(v) {
    const r = v?.response;
    if (r && typeof r === 'object') {
      const e = r.error;
      if (e && e !== '0' && e !== 'false' && e !== 0) return typeof e === 'string' && e.length > 1 ? e : 'FunPay не принял сообщение';
      return null;
    }
    if (v?.error) return v.msg || 'FunPay не принял сообщение';
    if (r === null || r === false) return 'FunPay не принял сообщение';
    return null;
  }

  async function sendRaw(node, data) {
    const v = await runner([], { action: 'chat_message', data: { node, last_message: -1, ...data } });
    const e = sendError(v);
    if (e) throw new Error(e);
  }

  return {
    demo: false,
    accId,
    url: (p) => (p.startsWith('http') ? p : 'https://funpay.com' + p),
    async auth(force) {
      me = await api.fp.auth(accId, force);
      return me;
    },
    async chats() {
      const v = await runner([bookmarksObj()]);
      const o = (v.objects || []).find((x) => x.type === 'chat_bookmarks');
      return o?.data?.html != null ? P.parseBookmarks(o.data.html) : [];
    },
    async poll(openNode, lastId) {
      const objs = [bookmarksObj()];
      if (openNode) objs.push(nodeObj(openNode, lastId));
      const v = await runner(objs);
      let chats = null,
        messages = null;
      let same = false;
      for (const o of v.objects || []) {
        if (o.type === 'chat_bookmarks' && o.data?.html != null) {
          // список не менялся (тот же тег) — не разбираем страницу заново и не перерисовываем
          if (lastBm && o.tag && o.tag !== '00000000' && o.tag === lastBm.tag) {
            chats = lastBm.list;
            same = true;
          } else {
            chats = P.parseBookmarks(o.data.html);
            lastBm = { tag: o.tag, list: chats };
          }
        }
        if (o.type === 'chat_node' && o.data?.messages) messages = P.parseMessagesJson(o.data.messages, ctx(openNode)).filter((m) => m.id > (lastId || 0));
      }
      return { chats, messages, same };
    },
    /** latest: 'метка' — если открыли уже другой чат, этот запрос отменяется */
    async openChat(node, latest) {
      const r = await api.fp.req(accId, { url: `/chat/?node=${encodeURIComponent(node)}`, xhr: false, latest });
      if (r.status >= 400) throw new Error(`Чат не открылся (HTTP ${r.status})`);
      const c = P.newCtx();
      const page = P.parseChatPage(r.text, c);
      ctxs.set(page.nodeId || node, c);
      return page;
    },
    /** Только шапка чата: онлайн собеседника и лот, который он смотрит. Ленту сообщений не трогает. */
    async peerInfo(node) {
      const r = await get(`/chat/?node=${encodeURIComponent(node)}`);
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      const p = P.parseChatPage(r.text, P.newCtx());
      return { peerStatus: p.peerStatus, lotName: p.lotName, lotUrl: p.lotUrl };
    },
    async history(node, before) {
      const r = await get(`/chat/history?node=${encodeURIComponent(node)}&last_message=${before || '99999999999999'}`, true);
      let v;
      try {
        v = JSON.parse(r.text);
      } catch {
        throw new Error(`История не загрузилась (HTTP ${r.status})`);
      }
      const c = P.newCtx();
      c.names = new Map(ctx(node).names);
      return { messages: P.parseMessagesJson(v.chat?.messages, c), more: !!v.chat?.hasHistory, nodeName: String(v.chat?.node?.name || v.chat?.name || '') };
    },
    send: (node, text) => sendRaw(node, { content: text }),
    async sendImage(node, file) {
      const data = new Uint8Array(await file.arrayBuffer());
      const r = await api.fp.upload(accId, '/file/addChatImage', { field: 'file', name: file.name || 'image.png', mime: file.type || 'image/png', data, extra: [['file_id', '0']] });
      let v = {};
      try {
        v = JSON.parse(r.text);
      } catch {
        throw new Error(`Картинка не загрузилась (HTTP ${r.status})`);
      }
      const id = v.fileId ?? v.url;
      if (id == null || id === '') throw new Error(v.msg || 'FunPay не принял картинку');
      await sendRaw(node, { image_id: String(id), content: '' });
    },
    markRead: (node) => runner([nodeObj(node, -1)]).then(() => true),

    async order(id) {
      const r = await get(`/orders/${id}/`);
      if (r.status >= 400) throw new Error(`Заказ не открылся (HTTP ${r.status})`);
      const o = P.parseOrder(r.text);
      o.id ||= id;
      return o;
    },
    refund: (id) => postJson('/orders/refund', [['id', id]]),
    confirm: (id) => postJson('/orders/complete', [['id', id]]),
    review: (id, text, rating = 5) => postJson('/orders/review', [['orderId', id], ['text', text], ['rating', rating], ['authorId', me.userId]]),
    reviewDelete: (id) => postJson('/orders/reviewDelete', [['orderId', id], ['authorId', me.userId]]),

    async trades(kind, state, cont, slow) {
      const base = kind === 'sales' ? '/orders/trade' : '/orders/';
      const url = state ? `${base}?state=${state}` : base;
      // 429 — FunPay просит не спешить: ждём и пробуем ещё (2, 5, 10 секунд)
      for (let i = 0; ; i++) {
        // safe: это только чтение, повторить можно
        const r = cont ? await api.fp.req(accId, { method: 'POST', url, form: [['continue', cont]], xhr: true, safe: true, slow }) : await api.fp.req(accId, { url, slow });
        if (r.status === 429 && i < 3) {
          await new Promise((res) => setTimeout(res, [2000, 5000, 10000][i]));
          continue;
        }
        if (r.status === 429) throw Object.assign(new Error('FunPay просит подождать — слишком много запросов. Попробуй через минуту'), { code: 429 });
        if (r.status >= 400) throw new Error(`Список заказов не открылся (HTTP ${r.status})`);
        return P.parseTrade(r.text);
      }
    },
    async transactions(cont) {
      const r = await post('/users/transactions', [['user_id', me.userId], ['filter', ''], ['continue', cont || '']], false);
      if (r.status >= 400) throw new Error(`Финансы не открылись (HTTP ${r.status})`);
      return P.parseTransactions(r.text);
    },
    async profile(id) {
      const r = await get(`/users/${id}/`);
      if (r.status >= 400) throw new Error(`Профиль не открылся (HTTP ${r.status})`);
      return P.parseProfile(r.text, id);
    },
    async moreReviews(id, cont) {
      const r = await post('/users/reviews', [['user_id', id], ['continue', cont], ['filter', '']], false);
      const d = P.doc(r.text);
      return { reviews: P.parseReviews(d), next: P.parseContinue(d) };
    },

    async allGames() {
      const r = await get('/');
      if (r.status >= 400) throw new Error(`FunPay не открылся (HTTP ${r.status})`);
      return P.parseAllGames(r.text);
    },
    async myLots() {
      const r = await get(`/users/${me.userId}/`);
      if (r.status >= 400) throw new Error(`Профиль не открылся (HTTP ${r.status})`);
      return P.parseMyLots(r.text);
    },
    /** Разделы с лотами, сгруппированные по игре: [{game, title, nodes:[]}] */
    async raiseGames() {
      const r = await get(`/users/${me.userId}/`);
      if (r.status >= 400) throw new Error(`Профиль не открылся (HTTP ${r.status})`);
      const groups = P.parseRaiseGroups(r.text);
      if (groups.some((g) => !g.game)) {
        const m = await get('/');
        const map = P.parseNodeGames(m.text);
        for (const g of groups) g.game ||= map[g.node] || '';
      }
      const games = [];
      for (const g of groups) {
        if (!g.game) continue;
        let x = games.find((y) => y.game === g.game);
        if (!x) games.push((x = { game: g.game, title: g.title, nodes: [] }));
        if (!x.nodes.includes(g.node)) x.nodes.push(g.node);
      }
      return games;
    },
    /** Поднять все разделы одной игры: {ok, wait(мс), msg} */
    async raiseGame(game, nodes) {
      const call = async (form) => {
        const r = await post('/lots/raise', form, false);
        let v = {};
        try {
          v = JSON.parse(r.text);
        } catch {}
        return [r, v];
      };
      const full = (ids) => [['game_id', game], ['node_id', ids[0]], ...ids.map((n) => ['node_ids[]', n])];
      let [r, v] = await call(full(nodes));
      if (v.modal || (v.url && !v.error)) {
        // FunPay просит выбрать разделы — берём их из окна и повторяем
        const [, iv] = await call([['game_id', game], ['node_id', nodes[0]]]);
        const ids = [...String(iv.modal || '').matchAll(/value="(\d+)"/g)].map((m) => m[1]);
        if (ids.length) {
          await new Promise((res) => setTimeout(res, 800));
          [r, v] = await call(full(ids));
        } else v = iv;
      }
      const msg = v.msg || '';
      const wait = +v.wait > 0 ? +v.wait * 1000 : 0;
      if (P.isWaitMsg(msg)) return { ok: false, wait: wait || P.waitMs(msg), msg };
      const err = v.error === true || (typeof v.error === 'number' && v.error !== 0);
      if (!err && r.status < 400) return { ok: true, wait: wait || 3600e3, msg: msg || 'Предложения подняты' };
      return { ok: false, wait: 0, msg: msg || `FunPay ответил ошибкой (HTTP ${r.status})`, error: true };
    },
    async txnInfo(id) {
      const r = await get(`/users/transaction?id=${encodeURIComponent(id)}`, true);
      if (r.status >= 400) throw new Error(`FunPay не открыл операцию (HTTP ${r.status})`);
      let v;
      try {
        v = JSON.parse(r.text);
      } catch {
        throw new Error('FunPay ответил не так, как ждали');
      }
      if (!v.html) throw new Error('В ответе нет данных об операции');
      return P.parseTxnInfo(v.html);
    },
    /** Продажи новее cutoff (мс), страница за страницей. */
    async salesSince(cutoff, maxPages = 40, progress) {
      const all = [];
      let cont = '';
      for (let i = 0; i < maxPages; i++) {
        if (i) await new Promise((res) => setTimeout(res, 700)); // не долбим FunPay — иначе 429
        let page;
        try {
          page = await this.trades('sales', '', cont, true);
        } catch (e) {
          // часть уже загрузили — отдаём, что есть, с пометкой
          if (all.length) {
            all.partial = true;
            break;
          }
          throw e;
        }
        const { items, next } = page;
        all.push(...items);
        progress?.(all.length, all);
        const older = cutoff && items.some((t) => (parseFpDate(t.date)?.getTime() || Infinity) < cutoff);
        if (older || !next) break;
        cont = next;
      }
      return all;
    },
    async lotDelete(lot) {
      return postJson('/lots/offerSave', [['offer_id', lot.id], ['deleted', '1']]);
    },
    async lotForm(lot) {
      const r = await get(`/lots/offerEdit?offer=${lot.id}`);
      const f = P.parseOfferForm(r.text);
      if (!f) throw new Error('Форма лота не открылась');
      if (!f.some(([k]) => k === 'node_id')) f.push(['node_id', lot.node]);
      return f;
    },
    async lotSave(form) {
      const v = await postJson('/lots/offerSave', form.filter(([k]) => k !== 'csrf_token'));
      const bad = P.offerErrors(v);
      if (bad.length) throw Object.assign(new Error([...new Set(bad.map(([k, t]) => t || k))].join('; ')), { fields: bad });
      return v;
    },
    /** Пустая форма нового лота в разделе node: { form: [[k,v]], selects: [...] } */
    async lotNewForm(node) {
      const r = await get(`/lots/offerEdit?node=${encodeURIComponent(node)}`);
      if (r.status >= 400) throw new Error(`Форма лота не открылась (HTTP ${r.status})`);
      const form = P.parseOfferForm(r.text);
      if (!form) throw new Error('Форма лота не открылась — проверь, что вход в FunPay выполнен');
      if (!form.some(([k]) => k === 'node_id')) form.push(['node_id', String(node)]);
      return { form, selects: P.parseOfferSelects(r.text) };
    },
    /** Создать лот. f: {node, title:{ru,en}, desc:{ru,en}, price, amount, selects:{name:value}} → {id, url} */
    async lotCreate(f) {
      const { form } = await this.lotNewForm(f.node);
      const idsBefore = new Set(((await this.myLots()).find((g) => g.node === String(f.node))?.lots || []).map((l) => l.id));
      const set = (re, v, required) => {
        const row = form.find(([k]) => re.test(k));
        if (row) row[1] = String(v);
        else if (required) throw new Error(`В форме FunPay нет поля «${required}» — похоже, FunPay поменял форму лота`);
      };
      set(/^offer_id$/, '0');
      set(/summary\]\[ru\]$/, f.title.ru, 'название');
      set(/summary\]\[en\]$/, f.title.en);
      set(/desc\]\[ru\]$/, f.desc.ru);
      set(/desc\]\[en\]$/, f.desc.en);
      set(/^price$/, f.price, 'цена');
      set(/^amount$/, f.amount);
      for (const [k, v] of Object.entries(f.selects || {})) set(new RegExp('^' + k.replace(/[[\]]/g, '\\$&') + '$'), v);
      const out = form.filter(([k]) => !(k === 'active' || k === 'deleted'));
      out.push(['active', 'on']);
      const v = await this.lotSave(out);
      // ссылку на новый лот берём из списка своих лотов в этом разделе
      for (let i = 0; i < 3; i++) {
        const g = (await this.myLots()).find((x) => x.node === String(f.node));
        const lot = g?.lots.find((l) => !idsBefore.has(l.id));
        if (lot) return { id: lot.id, url: lot.url };
        await new Promise((res) => setTimeout(res, 1200));
      }
      return { id: '', url: v.url ? this.url(v.url) : `https://funpay.com/lots/${f.node}/trade` };
    },
    /** Свежий баланс из шапки FunPay (без перезахода) */
    async balance() {
      const r = await get('/account/balance');
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      const m = /class="[^"]*\bbadge-balance\b[^"]*"[^>]*>([^<]*)</.exec(r.text);
      if (!m) return null;
      return m[1].replace(/&nbsp;|&#160;/g, ' ').replace(/&#8381;/g, '₽').replace(/\s+/g, ' ').trim();
    },
    async withdrawRate() {
      const r = await get('/account/balance');
      if (r.status >= 400) throw new Error(`Страница баланса не открылась (HTTP ${r.status})`);
      const x = P.parseWithdrawRate(r.text);
      if (!x) throw new Error('Не нашёл курс вывода в USDT TRC20 на странице баланса');
      return x;
    },
    /** Форма лота несколькими способами — если FunPay ответит «Заполните все поля», пробуем следующий:
        base — из двух одинаковых полей видимое; lean — без полей из скрытых блоков (невыбранные варианты лота);
        raw — ровно как браузер, все поля по порядку. Неудачное сохранение лот не меняет. */
    async lotFormVariants(lot) {
      const r = await get(`/lots/offerEdit?offer=${lot.id}`);
      if (r.status >= 400) throw Object.assign(new Error(`Форма лота не открылась (HTTP ${r.status})`), { code: r.status });
      const html = r.text;
      const base = P.parseOfferForm(html);
      if (!base) throw new Error('Форма лота не открылась');
      const ed = P.parseOfferEditor(html);
      return { html, list: [['base', base], ['lean', P.parseOfferForm(html, { skipHidden: true })], ['raw', ed && P.offerEditorPairs(ed.ctrls)]].filter(([, f]) => f) };
    },
    /** Сохранить лот, поменяв в форме что нужно (change(f) правит пары на месте).
        «Заполните все поля» при заполненном лоте: пробуем все способы, потом дополняем форму тем, что у лота уже выбрано,
        потом открываем форму заново и повторяем. Не вышло — говорим, какое поле назвал FunPay. */
    async lotSaveVariants(lot, change) {
      const node = String(lot.node || '');
      let err;
      let html = '';
      const named = new Map();
      const tried = new Set();
      const send = async (kind, f) => {
        if (!f.some(([k]) => k === 'node_id')) f.push(['node_id', node]);
        const key = JSON.stringify(f);
        if (tried.has(key)) return null;
        tried.add(key);
        change(f);
        try {
          const v = await this.lotSave(f);
          if (node) goodForm.set(node, kind); // в этом разделе сработало так — в следующий раз начнём с этого
          return { v };
        } catch (e) {
          if (!/заполните/i.test(e.message)) throw e;
          err = e;
          for (const [k, t] of e.fields || []) if (k) named.set(k, t);
          return null;
        }
      };
      let own = null;
      for (let round = 0; round < 2; round++) {
        if (round) {
          await new Promise((r) => setTimeout(r, 2500));
          tried.clear();
        }
        const fv = await this.lotFormVariants(lot);
        html = fv.html;
        const first = goodForm.get(node);
        const list = [...fv.list].sort((x, y) => (y[0] === first) - (x[0] === first));
        for (const [kind, f] of round ? list.slice(0, 1) : list) {
          const r = await send(kind, f);
          if (r) return r.v;
        }
        if (!own) {
          own = {};
          try {
            if (node) own = (await this.catOffers(node, false)).rows.find((x) => String(x.id) === String(lot.id))?.f || {};
          } catch {}
        }
        const fix = P.repairOfferForm(html, { names: [...named.keys()], own });
        const r = fix && (await send('fix', fix.pairs));
        if (r) return r.v;
      }
      const state = P.repairOfferForm(html, { names: [...named.keys()], own })?.state || [];
      const label = (n) => state.find((x) => x.name === n || x.name.startsWith(n + '['))?.label || n;
      const list = named.size ? [...named.keys()].map(label) : state.filter((x) => x.empty && !x.hidden && !/^fields\[payment_msg\]/.test(x.name)).map((x) => x.label);
      // поле заполнено, но FunPay его не принял — так и пишем, вместе с тем, что ответил FunPay
      const refused = [...named].map(([k, t]) => ({ k, t, s: state.find((x) => x.name === k) })).filter((x) => x.s && !x.s.empty);
      const e = new Error(
        refused.length
          ? `FunPay не принял поле ${refused.map((x) => `«${x.s.label}»${x.t && !/^заполните/i.test(x.t) ? ` (${x.t})` : ''}`).join(', ')}, хотя оно заполнено. Открой лот на FunPay, поправь это поле и сохрани.`
          : list.length
          ? `FunPay просит заполнить: ${[...new Set(list)].map((x) => `«${x}»`).join(', ')}. Открой лот на FunPay, заполни и сохрани один раз.`
          : 'FunPay не принял лот и не сказал, какое поле не так. Открой лот на FunPay и нажми «Сохранить» — увидишь, на что он ругается.',
      );
      e.fill = true;
      e.fields = err?.fields || [];
      // для журнала: только названия полей, без значений
      e.diag = `FunPay: ${err?.message || ''} [${[...named.keys()].join(', ') || 'поле не названо'}]; форма: ${state.map((x) => x.name + (x.empty ? '=пусто' : '=ок') + (x.hidden ? ',скрыто' : '') + (x.off ? ',выкл' : '')).join(' ')}`;
      throw e;
    },
    async lotSetActive(lot, on) {
      return this.lotSaveVariants(lot, (f) => {
        for (let i = f.length - 1; i >= 0; i--) if (f[i][0] === 'active') f.splice(i, 1);
        f.push(['active', '']);
        if (on) {
          f.push(['active', 'on']);
          const am = f.find(([k]) => k === 'amount');
          if (am && (!am[1] || am[1] === '0')) am[1] = '1';
        }
      });
    },
    /** Полная форма лота для редактора: { ctrls, node, offerId, unit } */
    async lotEditor(lot) {
      const r = await get(`/lots/offerEdit?offer=${encodeURIComponent(lot.id)}`);
      if (r.status >= 400) throw new Error(`Форма лота не открылась (HTTP ${r.status})`);
      const f = P.parseOfferEditor(r.text);
      if (!f || !f.ctrls.length) throw new Error('Форма лота не открылась — проверь, что вход в FunPay выполнен');
      if (!f.ctrls.some((c) => c.name === 'node_id')) f.ctrls.push({ name: 'node_id', base: 'node_id', kind: 'hidden', value: String(lot.node || ''), sys: true, hidden: true });
      f.node ||= String(lot.node || '');
      return f;
    },
    /** Сохранить все поля из редактора. */
    async lotSaveEditor(ctrls) {
      const act = ctrls.find((c) => c.name === 'active' && c.kind === 'checkbox');
      const am = ctrls.find((c) => c.name === 'amount');
      if (act?.checked && am && (!am.value || am.value === '0')) am.value = '1';
      try {
        return await this.lotSave(P.offerEditorPairs(ctrls));
      } catch (e) {
        // FunPay назвал поля — показываем их так, как они подписаны в редакторе
        const names = [...new Set((e.fields || []).map(([k]) => ctrls.find((c) => c.name === k || c.base === k)).filter(Boolean).map((c) => `«${c.label}»${c.lang === 'en' ? ' (на английском)' : ''}`))];
        if (names.length) e.message += ` Проверь: ${names.join(', ')}`;
        throw e;
      }
    },
    /** Калькулятор FunPay: сколько заплатит покупатель при каждом способе оплаты.
        → [{ name, unit, k }] — k = цена покупателя / твоя цена */
    async lotCalc(node) {
      const TEST = 100000;
      const r = await post('/lots/calc', [['nodeId', String(node)], ['price', String(TEST)]], false);
      let j = {};
      try {
        j = JSON.parse(r.text);
      } catch {}
      return (j.methods || [])
        .map((m, i) => ({ name: m.name || m.title || 'Способ ' + (i + 1), unit: String(m.unit || '').trim(), k: parseFloat(String(m.price).replace(/\s/g, '').replace(',', '.')) / TEST }))
        .filter((m) => m.k > 0);
    },
    /** Кто продаёт в категории и кто в закрепе — публичная страница категории. */
    async catOffers(node, chips) {
      const r = await get(`/${chips ? 'chips' : 'lots'}/${encodeURIComponent(node)}/`);
      if (r.status >= 400) throw new Error(`Категория не открылась (HTTP ${r.status})`);
      return P.parseCatOffers(r.text);
    },
    async lotSetPrice(lot, price) {
      return this.lotSaveVariants(lot, (f) => {
        const p = f.find(([k]) => k === 'price');
        if (!p) throw new Error('У лота нет поля цены');
        p[1] = String(price);
      });
    },
    openBrowser: (url) => api.app.browser(accId, url),
    me: () => me,

    // ------------------------------------------------ для движка автоматики
    /** Лёгкий опрос с тегами: FunPay присылает объект, только если он изменился. */
    async pollTags(tags) {
      const objs = [
        { type: 'chat_bookmarks', id: me.userId, tag: tags.bm || '00000000', data: false },
        { type: 'orders_counters', id: me.userId, tag: tags.oc || '00000000', data: false },
      ];
      const v = await runner(objs);
      const out = { chats: null, counters: null };
      for (const o of v.objects || []) {
        if (o.type === 'chat_bookmarks' && o.tag !== tags.bm) {
          tags.bm = o.tag;
          if (o.data?.html != null) out.chats = P.parseBookmarks(o.data.html);
        }
        if (o.type === 'orders_counters' && o.tag !== tags.oc) {
          tags.oc = o.tag;
          out.counters = o.data || {};
        }
      }
      return out;
    },
    /** Последние сообщения чата без отметки «прочитано». */
    async lastMessages(node) {
      return (await this.history(node, 0)).messages;
    },
    /** Количество товара в заказе (поле «Количество» на странице заказа), по умолчанию 1. */
    orderAmount(o) {
      const p = (o.params || []).find(([k]) => /количество|amount|quantity/i.test(k));
      const n = p ? parseInt(String(p[1]).replace(/\s/g, ''), 10) : 1;
      return n > 0 && n < 10000 ? n : 1;
    },
    /** Имя личного чата с пользователем: users-<меньший id>-<больший id>. */
    chatWith(userId) {
      const [a, b] = [+me.userId, +userId].sort((x, y) => x - y);
      return `users-${a}-${b}`;
    },
  };
}
