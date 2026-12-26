/*
  偽物の larubot：アプリが読む「画面の記述」（設定・一覧・道具の画面の中身）。2026-12-17。手元の検証専用。

  ・形は、LARU HP 側から larubot 側へ出した 003 の 3 章：
      GET  /api/v1/companies/{cid}/app/menu
      GET  /api/v1/companies/{cid}/app/screens/{screen}[?id&q&before&list&month&date&…]
      PUT｜POST｜PATCH｜DELETE  /api/v1/companies/{cid}/app/…（記述に書いた口。保存・実行）
      POST /api/v1/companies/{cid}/app/uploads（本文 {"file": {"name", "type", "data"}}。答え {"file_id", "url"}）
  ・中身は、アプリの試験と同じ例のファイルを読む（LARU_SCREENS_EXAMPLES。既定はアプリの作業場所の tests/fixtures）。
    保存した値・足した行・消した行は、この中だけで覚える（/__test/reset・/__test/app-screens で戻る）
  ・/__test/app-screens（POST）：{ enabled, failSave: 'invalid'|'forbidden'|null, reset, examples, nested } で、出し方を切り替える。
    enabled の既定は false（口が無い＝404。いまの本番と同じ）
    examples: 'reply23' にすると、larubot の本物の答えの例（23 回目の返事）を出す（fake-larubot-app-screens23.mjs）
*/
import fs from 'node:fs';
import { fixture } from './fixtures-dir.mjs';
import { createAppScreens23 } from './fake-larubot-app-screens23.mjs';
import { createAppScreens30 } from './fake-larubot-app-screens30.mjs';
import { createAppScreensReplay } from './fake-larubot-app-screens-replay.mjs';

const DEFAULT_EXAMPLES = fixture('laru-screens-examples-hp-20261217.json');

export function createAppScreens({ examplesPath = process.env.LARU_SCREENS_EXAMPLES || DEFAULT_EXAMPLES, number = () => null, chooseNumber = () => {} } = {}) {
  let raw = null;
  try { raw = fs.readFileSync(examplesPath, 'utf8'); } catch { raw = null; }
  let flags = { enabled: false, failSave: null, examples: 'hp', nested: false, slow: false };
  const real = createAppScreens23();
  const r30 = createAppScreens30();   // 30 回目の例（CRM・配信・電話の振り返り）。examples: 'reply30'
  const rp = createAppScreensReplay(); // 31・32 回目の例（例の答えをそのまま返す。無い画面は 30 回目の例）。examples: 'reply32'
  let state = new Map();          // cid → { forms, qa, members, enabled, bookings, uploads }
  let seq = 200;

  const examples = (cid) => (raw ? JSON.parse(raw.replaceAll('{cid}', cid)) : null);
  const stateOf = (cid) => {
    if (!state.has(cid)) {
      const ex = examples(cid);
      const qa = ex.screens['call.qa'].blocks[0].items.map((r) => ({ id: r.id, question: r.title, answer: r.sub ?? '', channel: r.badge?.text === '電話' ? 'call' : 'both' }));
      // 続きを確かめるための 2 ページめ
      for (const [id, q, a] of [['104', '駐車場はありますか', 'はい。建物の前に 2 台分あります。'], ['105', '支払い方法を教えてください', '現金・振込・カードが使えます。'], ['106', '保証はありますか', '工事の内容に応じて、1〜10 年の保証が付きます。']]) qa.push({ id, question: q, answer: a, channel: 'both' });
      state.set(cid, { forms: {}, qa, members: null, enabled: false, bookings: [], uploads: 0 });
    }
    return state.get(cid);
  };

  /** 保存した値を、項目に当てはめる（group は中へ。repeat は並びごと。secret は「設定済み」にする。image は預けた印） */
  function apply(fields, values) {
    for (const f of fields) {
      if (!(f.key in values)) continue;
      const v = values[f.key];
      if (f.type === 'group') { apply(f.fields, v && typeof v === 'object' ? v : {}); continue; }
      if (f.type === 'secret') { if (v) f.set = true; continue; }
      if (f.type === 'image' || f.type === 'file') { f.file_id = v; f.url = v ? 'https://larubot.tokyo/static/preview/uploaded.png' : null; continue; }
      f.value = v;
    }
  }
  const CHANNEL = { both: ['電話とチャット', 'soft'], call: ['電話', 'line'], chat: ['チャット', 'line'] };

  function screenFor(cid, name, q) {
    const ex = examples(cid);
    const st = stateOf(cid);
    let sc = ex.screens[name];
    if (!sc) return null;
    sc = JSON.parse(JSON.stringify(sc));
    for (const b of sc.blocks) if (b.type === 'form' && st.forms[name]?.[b.id]) apply(b.fields, st.forms[name][b.id]);

    if (name === 'call.qa') {
      const list = sc.blocks[0];
      const word = (q.get('q') || '').trim();
      const channel = q.get('channel') || 'all';
      let rows = st.qa.filter((x) => (!word || x.question.includes(word) || x.answer.includes(word)) && (channel === 'all' || x.channel === channel || x.channel === 'both'));
      list.counts = { all: rows.length };
      list.search.value = word;
      list.filters[0].value = channel;
      const before = q.get('before');
      const page = before ? rows.slice(3) : rows.slice(0, 3);
      list.next = !before && rows.length > 3 ? 'cursor-2' : null;
      list.items = page.map((x) => ({ id: x.id, title: x.question, sub: x.answer, badge: { text: CHANNEL[x.channel][0], tone: CHANNEL[x.channel][1] },
        open: { screen: 'call.qa.item', params: { id: x.id } },
        actions: [{ label: '消す', style: 'danger', confirm: { text: 'この Q&A を消します。元に戻せません。' }, method: 'DELETE', path: `/api/v1/companies/${cid}/app/qa/${x.id}` }] }));
    }
    if (name === 'call.qa.item') {
      const id = q.get('id') || 'new';
      const item = st.qa.find((x) => x.id === id);
      if (id !== 'new' && !item) return 'gone';
      const form = sc.blocks[0];
      sc.title = id === 'new' ? 'Q&A を足す' : 'Q&A を直す';
      form.submit = id === 'new'
        ? { label: '足す', method: 'POST', path: `/api/v1/companies/${cid}/app/qa` }
        : { label: '保存する', method: 'PUT', path: `/api/v1/companies/${cid}/app/qa/${id}` };
      apply(form.fields, item ? { question: item.question, answer: item.answer, channel: item.channel } : { question: '', answer: '', channel: 'both' });
      sc.actions = id === 'new' ? [] : sc.actions.map((a) => ({ ...a, path: `/api/v1/companies/${cid}/app/qa/${id}` }));
    }
    if (name === 'call.onboarding') {
      const steps = sc.blocks.find((b) => b.type === 'steps');
      if (st.enabled) { steps.items[3].done = true; delete steps.items[3].action; sc.blocks[0].items[0].value = '3 / 4'; }
    }
    if (name === 'call.bookings') {
      const cal = sc.blocks[0];
      const month = /^\d{4}-\d{2}$/.test(q.get('month') || '') ? q.get('month') : cal.month;
      if (month !== cal.month) { cal.month = month; cal.days = [{ date: `${month}-05`, state: 'open', count: 1 }, { date: `${month}-20`, state: 'closed', label: '休' }]; }
      const date = q.get('date');
      const day = sc.blocks[1];
      const mine = st.bookings.filter((x) => !date || x.date === date);
      if (date) { day.title = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} の予約`; if (date !== '2026-12-17') day.items = []; }
      day.items.push(...mine.map((x) => ({ id: x.id, title: `${x.time}　${x.name} 様`, sub: 'アプリから入れた予約', badge: { text: '確定', tone: 'line' } })));
      for (const x of st.bookings) { const d = cal.days.find((y) => y.date === x.date); if (d) d.count = (d.count || 0) + 1; else if (x.date.startsWith(cal.month)) cal.days.push({ date: x.date, state: 'open', count: 1 }); }
    }
    if (name === 'account.team' && st.members) {
      const list = sc.blocks[0];
      const proto = list.items[1];
      list.items = st.members.map((m) => (m.id === 'u1' ? list.items[0] : { ...JSON.parse(JSON.stringify(proto)), id: m.id, title: m.name, sub: m.role,
        actions: proto.actions.map((a) => ({ ...a, path: a.path.replace('/u2', `/${m.id}`), ...(a.confirm ? { confirm: { text: `${m.name} さんを、チームから外します。` } } : {}) })) }));
    }
    return sc;
  }
  function numberScreen(cid, q) {
    const digits = (q.get('digits') || '').trim();
    const mine = number(cid);
    const list = digits ? [`050-1${digits.padStart(3, '7').slice(0, 3)}-${digits.padEnd(4, '0')}`, `050-3${digits.padStart(3, '2').slice(0, 3)}-1${digits.padEnd(3, '5').slice(0, 3)}`] : ['050-1708-2233', '050-1808-5566', '050-3708-7788'];
    return { screen: 'call.number', title: '受付の電話番号', sample: false, sub: '好きな数字で、番号を探して選べます。選ばなければ、こちらで選びます。', actions: [], blocks: [
      ...(mine ? [{ type: 'note', tone: 'info', text: `いまの控え：${mine}（番号の用意代のお支払いのあとに、この番号で用意します）` }] : []),
      { type: 'form', id: 'find', title: '数字で探す', fields: [{ key: 'digits', label: '入れたい数字（2〜4 けた）', type: 'text', input: 'tel', value: digits, max: 4 }],
        submit: { label: '探す', method: 'POST', path: `/api/v1/companies/${cid}/app/call/number/find` } },
      { type: 'list', id: 'numbers', title: '選べる番号', counts: { all: list.length }, items: list.map((x, i) => ({ id: `n${i + 1}`, title: x,
        actions: [{ label: 'この番号にする', style: 'secondary', method: 'POST', path: `/api/v1/companies/${cid}/app/call/number/choose?number=${x}` }] })) },
    ] };
  }
  const ROLE = { admin: '管理者', member: 'メンバー', readonly: '閲覧のみ' };
  const membersOf = (cid) => { const st = stateOf(cid); if (!st.members) st.members = [{ id: 'u1', name: '見本 太郎', role: '管理者' }, { id: 'u2', name: '見本 花子', role: 'メンバー' }]; return st.members; };

  function handle(method, pathname, query, body, ctx) {
    const m = pathname.match(/^\/api\/v1\/companies\/([^/]+)\/app\/(.+)$/);
    if (!m) return undefined;
    if (!flags.enabled || !raw) return [404, { error: 'not_found', error_description: '見つかりません' }];
    const cid = decodeURIComponent(m[1]);
    const rest = m[2];
    if (!ctx.permOf(cid)) return [403, { error: 'forbidden', error_description: 'この会社のメンバーではありません。' }];
    // 預ける口（uploads）は、どの例の出し方でも同じ（チャットの返信の画像・入力の項目の画像とファイル）
    if (rest === 'uploads' && method === 'POST') {
      if (ctx.permOf(cid) === 'readonly') return [403, { error: 'forbidden', error_description: '閲覧のみの方は、変更できません。' }];
      const f = body?.file;
      if (!f || typeof f.data !== 'string' || !f.data) return [400, { error: 'invalid_request', error_description: 'ファイルがありません。' }];
      stateOf(cid).uploads += 1;
      return [201, { file_id: `file_${++seq}`, url: 'https://larubot.tokyo/static/preview/uploaded.png' }];
    }
    // 受付の番号を選ぶ画面（larubot の「Web の返事 09」の 1 章。本物の記述はもらっていないので、今までの部品で組んだ見本）
    if (rest === 'screens/call.number' && method === 'GET') return [200, numberScreen(cid, query)];
    if (rest === 'call/number/find' && method === 'POST') {
      const digits = String(body?.values?.digits ?? '').trim();
      if (!/^\d{2,4}$/.test(digits)) return [400, { error: 'invalid_request', error_description: '入力を確かめてください。', fields: { digits: '数字を 2〜4 けたで入れてください。' } }];
      return [200, { message: null, screen: numberScreen(cid, new URLSearchParams({ digits })) }];
    }
    if (rest === 'call/number/choose' && method === 'POST') {
      if (ctx.permOf(cid) !== 'admin') return [403, { error: 'forbidden', error_description: '番号を選べるのは、会社の管理者だけです。' }];
      chooseNumber(cid, String(query.get('number') ?? ''));
      return [200, { message: 'この番号を控えました', back: true }];
    }
    if (flags.examples === 'reply23' || flags.examples === 'reply24') {
      if (method !== 'GET' && ctx.permOf(cid) === 'readonly') return [403, { error: 'forbidden', error_description: '閲覧のみの方は、変更できません。' }];
      return real.handle(method, cid, rest, query, body, flags);
    }
    if (flags.examples === 'reply32') {
      if (method !== 'GET' && ctx.permOf(cid) === 'readonly') return [403, { error: 'forbidden', error_description: '閲覧のみの方は、変更できません。' }];
      return rp.handle(method, cid, rest, query, body, { slow: flags.slow }) ?? r30.handle(method, cid, rest, query, body);
    }
    if (flags.examples === 'reply30') {
      if (method !== 'GET' && ctx.permOf(cid) === 'readonly') return [403, { error: 'forbidden', error_description: '閲覧のみの方は、変更できません。' }];
      return r30.handle(method, cid, rest, query, body);
    }
    const ex = examples(cid);
    const st = stateOf(cid);
    const values = body && typeof body.values === 'object' && body.values ? body.values : {};
    const saved = (screen, message, extra = {}) => [200, { message, screen: screenFor(cid, screen, new URLSearchParams()), ...extra }];

    if (method === 'GET' && rest === 'menu') {
      const menu = ex.menu;
      menu.services[0].groups[1].items[2].badge = st.qa.length;
      return [200, menu];
    }
    const sm = rest.match(/^screens\/([A-Za-z0-9_.-]+)$/);
    if (method === 'GET' && sm) {
      const sc = screenFor(cid, sm[1], query);
      if (sc === 'gone' || !sc) return [404, { error: 'not_found', error_description: '見つかりません' }];
      return [200, sc];
    }
    if (method === 'GET') return [404, { error: 'not_found', error_description: '見つかりません' }];

    // ここから下は、保存・実行
    if (ctx.permOf(cid) === 'readonly') return [403, { error: 'forbidden', error_description: '閲覧のみの方は、変更できません。' }];
    if (flags.failSave === 'forbidden') return [ex.errors.forbidden.status, ex.errors.forbidden.body];
    if (flags.failSave === 'invalid') return [ex.errors.invalid.status, ex.errors.invalid.body];

    const fm = rest.match(/^screens\/([A-Za-z0-9_.-]+)\/forms\/([A-Za-z0-9_.-]+)$/);
    if (fm && (method === 'PUT' || method === 'POST')) {
      const [, screen, form] = fm;
      // larubot の側の確かめの見本：挨拶に「NG」が入っていたら断る
      if (typeof values.greeting === 'string' && values.greeting.includes('NG')) return [400, { error: 'invalid_request', error_description: '入力を確かめてください。', fields: { greeting: '使えない言葉が入っています。' } }];
      st.forms[screen] = st.forms[screen] || {};
      st.forms[screen][form] = { ...(st.forms[screen][form] || {}), ...values };
      return saved(screen, '保存しました');
    }
    if (rest === 'qa' && method === 'POST') {
      if (!String(values.question || '').trim()) return [400, { error: 'invalid_request', error_description: '入力を確かめてください。', fields: { question: '質問を入れてください。' } }];
      st.qa.unshift({ id: String(++seq), question: String(values.question), answer: String(values.answer || ''), channel: values.channel || 'both' });
      return [200, { message: '足しました', open: { screen: 'call.qa' } }];
    }
    if (rest === 'qa/bulk-delete' && method === 'POST') {
      const ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
      st.qa = st.qa.filter((x) => !ids.includes(x.id));
      return saved('call.qa', `${ids.length} 件を消しました`);
    }
    const qm = rest.match(/^qa\/([A-Za-z0-9_-]+)$/);
    if (qm) {
      const item = st.qa.find((x) => x.id === qm[1]);
      if (!item) return [404, { error: 'not_found', error_description: '見つかりません' }];
      if (method === 'DELETE') { st.qa = st.qa.filter((x) => x !== item); return [200, { message: '消しました' }]; }
      if (method === 'PUT') { Object.assign(item, { question: String(values.question ?? item.question), answer: String(values.answer ?? item.answer), channel: values.channel || item.channel }); return [200, { message: '保存しました' }]; }
    }
    if (rest === 'call/enable' && method === 'POST') { st.enabled = true; return saved('call.onboarding', '受付をオンにしました'); }
    if (rest === 'bookings' && method === 'POST') {
      if (!String(values.name || '').trim()) return [400, { error: 'invalid_request', error_description: '入力を確かめてください。', fields: { name: 'お名前を入れてください。' } }];
      st.bookings.push({ id: `b${++seq}`, date: String(values.date), time: String(values.time), name: String(values.name) });
      return [200, { message: '予約を入れました' }];
    }
    if (rest === 'team/invitations' && method === 'POST') {
      if (!/@/.test(String(values.email || ''))) return [400, { error: 'invalid_request', error_description: '入力を確かめてください。', fields: { email: 'メールアドレスを確かめてください。' } }];
      membersOf(cid).push({ id: `u${++seq}`, name: String(values.email).split('@')[0], role: `${ROLE[values.role] ?? 'メンバー'}（招待中）` });
      return saved('account.team', '招待を送りました');
    }
    const tm = rest.match(/^team\/members\/([A-Za-z0-9_-]+)$/);
    if (tm) {
      const list = membersOf(cid);
      const who = list.find((x) => x.id === tm[1]);
      if (!who) return [404, { error: 'not_found', error_description: '見つかりません' }];
      if (method === 'DELETE') { st.members = list.filter((x) => x !== who); return saved('account.team', 'チームから外しました'); }
      if (method === 'PATCH') { who.role = ROLE[values.role] ?? who.role; return saved('account.team', '役割を変えました'); }
    }
    return [404, { error: 'not_found', error_description: '見つかりません' }];
  }

  return {
    handle,
    getFlags: () => ({ ...flags }),
    setFlags(next) {
      flags = { enabled: next.enabled === true, failSave: ['invalid', 'forbidden'].includes(next.failSave) ? next.failSave : null,
        examples: (['reply23', 'reply24'].includes(next.examples) && real.ready()) || (next.examples === 'reply30' && r30.ready()) || (next.examples === 'reply32' && rp.ready() && r30.ready()) ? next.examples : 'hp', nested: next.nested === true, slow: next.slow === true };
      if (next.reset === true) { state = new Map(); real.reset(); r30.reset(); rp.reset(); }
      real.use24(flags.examples === 'reply24');   // 作り直したあとに切り替える（reset は 23 回目の形に戻すため）
      return { ...flags, loaded: !!raw };
    },
    reset() { flags = { enabled: false, failSave: null, examples: 'hp', nested: false, slow: false }; state = new Map(); real.reset(); r30.reset(); rp.reset(); seq = 200; },
    /** 30 回目の例で届いた呼び出し（アプリが送った本文の確かめ用） */
    log30: () => r30.log(),
    /** 31・32 回目の例で届いた呼び出しと、例にある画面の名前 */
    logReplay: () => rp.log(),
    replayScreens: (cid) => rp.screens(cid),
  };
}
