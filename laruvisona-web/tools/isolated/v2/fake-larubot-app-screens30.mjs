/*
  偽物の larubot：larubot.tokyo の本物のコードが返した「画面の記述」（30 回目の返事の例。2026-12-18）を出す。手元の検証専用。

  ・/__test/app-screens（POST）に { enabled: true, examples: 'reply30' } を送ると、こちらの例を出す
  ・出すもの：30 回目のメニュー（CRM 11 画面・配信・商品・電話の振り返り）と 18 画面。
    29 回目の案件（bot.crm.deals）は、しぼり込みの決まり（stage が無い＝最初の進行中の段・空＝すべて）だけを、ここで組み立てる
  ・保存：例の答えと同じ形で返す（予定を足す＝back・予定を直す＝届いた項目だけ重ねる・終わりが始まりより前は 400・
    配信は 1 分あける＝429・ほかは「保存しました」と、その画面）
  ・届いた呼び出しは /__test/app-screens30/log（GET）で読める（アプリが送った本文を確かめるため）
*/
import fs from 'node:fs';
import { fixture } from './fixtures-dir.mjs';

const DEFAULT_EXAMPLES = fixture('larubot-screens-examples-reply30-20261218.json');
const STAGES = [['new', '新規案件'], ['contacted', 'ヒアリング'], ['proposal', '提案・見積'], ['negotiation', '商談・調整'], ['won', '成約'], ['lost', '失注']];
const DEALS = [{ id: '1', title: '外壁の塗り替え', sub: '見本 太郎 ・¥850,000 ・次 1/10', stage: 'new' }, { id: '2', title: '屋根の点検', sub: '見本 太郎 ・¥30,000', stage: 'proposal' }];

export function createAppScreens30({ examplesPath = process.env.LARU_SCREENS_EXAMPLES_30 || DEFAULT_EXAMPLES } = {}) {
  let raw = null;
  try { raw = fs.readFileSync(examplesPath, 'utf8'); } catch { raw = null; }
  let state = new Map();
  let log = [];
  let lastPush = 0;
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const stateOf = (cid) => {
    if (!state.has(cid)) state.set(cid, { ex: JSON.parse(raw.replaceAll('{cid}', cid)) });
    return state.get(cid);
  };
  const bad = (text, fields) => [400, { error: 'invalid_request', error_description: text, fields }];
  const gone = (text) => [404, { error: 'not_found', error_description: text }];

  function deals(cid, query) {
    // stage が無い＝初めて開いた（最初の進行中の段）・空＝すべて（29 回目の 1 章）
    const stage = query.has('stage') ? query.get('stage') : 'new';
    const rows = DEALS.filter((d) => !stage || d.stage === stage);
    const counts = { all: DEALS.length };
    for (const [k] of STAGES) counts[k] = DEALS.filter((d) => d.stage === k).length;
    return {
      screen: 'bot.crm.deals', title: '案件', sample: false, sub: '段を選ぶと、その段の案件が新しい順に出ます。', actions: [],
      blocks: [
        { type: 'stats', items: [{ label: '案件', value: String(DEALS.length), hint: '件' }, { label: '成約', value: '0', hint: '件' }] },
        { type: 'list', id: 'deals', items: rows.map((d) => ({ id: d.id, title: d.title, sub: d.sub })), counts,
          filters: [{ key: 'stage', label: '段', value: stage, options: [{ value: '', label: 'すべて' }, ...STAGES.map(([value, label]) => ({ value, label }))] }],
          empty: 'この段の案件はありません。' },
      ],
    };
  }

  function handle(method, cid, rest, query, body) {
    if (!raw) return gone('例のファイルがありません。');
    const st = stateOf(cid);
    const values = body && typeof body.values === 'object' && body.values ? body.values : {};
    if (method !== 'GET') log.push({ method, path: rest, values });
    else log.push({ method, path: rest, query: query.toString() });
    if (log.length > 200) log = log.slice(-200);

    if (method === 'GET' && rest === 'menu') {
      // 41 回目の 3 章：行の words（画面に出さない、さがす言葉）と、メニューに並べていない画面（search。さがしたときだけ出す）
      const m = copy(st.ex.menu);
      for (const s of m.services) for (const g of s.groups) for (const i of g.items) if (i.screen === 'call.settings') i.words = '営業時間 定休日 休み 祝日 挨拶';
      m.search = [{ service: 'bot', screen: 'bot.crm.event.new', title: '予定を足す', sub: '活動・カレンダーの中', words: '新しい 商談 打ち合わせ ical' }];
      return [200, m];
    }
    const sm = rest.match(/^screens\/([A-Za-z0-9_.-]+)$/);
    if (method === 'GET' && sm) {
      const name = sm[1];
      if (name === 'bot.crm.deals') return [200, deals(cid, query)];
      const id = query.get('id');
      const sc = st.ex.screens[id ? `${name}?id=${id}` : name] ?? st.ex.screens[name];
      return sc ? [200, copy(sc)] : gone('その画面はありません。');
    }
    if (method === 'GET') return gone('見つかりません');

    if (rest === 'bot/crm/events' && method === 'POST') {
      if (!String(values.title ?? '').trim()) return bad('題を入れてください。', { title: '題を入れてください。' });
      return [200, { message: '予定を足しました。', back: true }];
    }
    const ev = rest.match(/^bot\/crm\/events\/([^/]+)$/);
    if (ev && method === 'PUT') {
      const sc = st.ex.screens['bot.crm.event?id=1'];
      const form = sc.blocks.find((b) => b.type === 'form');
      const cur = Object.fromEntries(form.fields.map((f) => [f.key, f.value]));
      // 始まりだけ変えたら、長さはそのまま（30 回目の 2 章）
      const next = { ...cur, ...values };
      if ('start' in values && !('end' in values) && cur.start && cur.end) next.end = new Date(Date.parse(values.start) + (Date.parse(cur.end) - Date.parse(cur.start))).toISOString().replace('.000Z', 'Z');
      if (next.end && next.start && Date.parse(next.end) <= Date.parse(next.start)) return bad('終わりは、始まりより後にしてください。', { end: '終わりは、始まりより後にしてください。' });
      for (const f of form.fields) if (f.key in next) f.value = next[f.key];
      return [200, { message: '保存しました。', screen: copy(sc) }];
    }
    if (rest === 'bot/push' && method === 'POST') {
      if (!String(values.message ?? '').trim()) return bad('本文を入れてください。', { message: '本文を入れてください。' });
      if (Date.now() - lastPush < 60_000) return [429, { error: 'too_soon', error_description: '続けて配信するには、1 分あけてください。' }];
      lastPush = Date.now();
      return [200, { message: '配信しました。', screen: copy(st.ex.screens['bot.push']) }];
    }
    return [200, { message: '保存しました。' }];
  }

  return {
    handle,
    ready: () => !!raw,
    log: () => copy(log),
    reset() { state = new Map(); log = []; lastPush = 0; },
  };
}
