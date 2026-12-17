/*
  偽物の larubot：larubot.tokyo の本物のコードが返した「画面の記述」（23 回目の返事の例。2026-12-17）を、そのまま出す。手元の検証専用。

  ・/__test/app-screens（POST）に { enabled: true, examples: 'reply23' } を送ると、こちらの例を出す（既定は HP 側が作った例）
  ・出すもの：メニュー・受付設定（call.settings）・Q&A（call.qa／call.qa.item／call.qa.new）・人につなぐ（call.routing）
  ・保存：届いた値を、その画面の項目に重ねて覚える（送られなかった項目は変えない。larubot の 2-2 と同じ）。
    確かめは、larubot の例の断り方と同じもの（挨拶の長さ・質問が空・ルールの行き先が無い）
  ・くり返しの行の id：担当者の行に id が無いと断る（アプリが id を変えずに送り返すことを確かめるため。23 回目の 2-3 の 1）
  ・nested: true：くり返しの中の誤りを、行と項目まで指す形（"rules.0.to"。番号は 0 から）で返す。false は、くり返しそのものの key（"rules"）
*/
import fs from 'node:fs';

const DEFAULT_EXAMPLES = '/home/claude/w/laru-app/laruvisona-web/tests/fixtures/larubot-screens-examples-reply23-20261217.json';
// 24 回目の例（12/18 の本番の形）：Q&A の一覧・人につなぐ を、こちらで置き換える（短い札・今の値・部署の sortable: false）
const DEFAULT_EXAMPLES_24 = '/home/claude/w/laru-app/laruvisona-web/tests/fixtures/larubot-screens-examples-reply24-20261217.json';
const CHANNEL = { both: 'チャットと電話', phone: '電話だけ', chat: 'チャットだけ' };

export function createAppScreens23({ examplesPath = process.env.LARU_SCREENS_EXAMPLES_23 || DEFAULT_EXAMPLES, examples24Path = process.env.LARU_SCREENS_EXAMPLES_24 || DEFAULT_EXAMPLES_24 } = {}) {
  let raw = null;
  try { raw = fs.readFileSync(examplesPath, 'utf8'); } catch { raw = null; }
  let raw24 = null;
  try { raw24 = fs.readFileSync(examples24Path, 'utf8'); } catch { raw24 = null; }
  let v24 = false;          // 24 回目の形で出す（setFlags の examples: 'reply24'）
  let state = new Map();          // cid → { screens, qa, seq }
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const stateOf = (cid) => {
    if (!state.has(cid)) {
      const ex = JSON.parse(raw.replaceAll('{cid}', cid));
      if (v24 && raw24) { const e24 = JSON.parse(raw24.replaceAll('{cid}', cid)); ex.screens['call.qa'] = e24.screens['call.qa']; ex.screens['call.routing'] = e24.screens['call.routing']; }
      const qa = ex.screens['call.qa'].blocks[1].items.map((r) => ({ id: r.id, question: r.title, answer: r.sub ?? '', channel: 'both' }));
      state.set(cid, { ex, screens: { 'call.settings': copy(ex.screens['call.settings']), 'call.routing': copy(ex.screens['call.routing']) }, qa, seq: 3 });
    }
    return state.get(cid);
  };
  const bad = (text, fields) => [400, { error: 'invalid_request', error_description: text, fields }];
  const gone = (text) => [404, { error: 'not_found', error_description: text }];

  function qaList(st, q) {
    const sc = copy(st.ex.screens['call.qa']);
    const list = sc.blocks[1];
    const show = q.get('show') || '';
    const word = (q.get('q') || '').trim();
    const rows = st.qa.filter((x) => (!show || x.channel === show) && (!word || `${x.question} ${x.answer}`.includes(word)));
    const BADGE = v24 ? { both: '両方', phone: '電話', chat: 'チャット' } : CHANNEL;
    list.items = rows.map((x) => ({ id: x.id, title: x.question, sub: x.answer, badge: { text: BADGE[x.channel], tone: 'soft' }, open: { screen: 'call.qa.item', params: { id: x.id } } }));
    list.counts = { all: st.qa.length, both: st.qa.filter((x) => x.channel === 'both').length, phone: st.qa.filter((x) => x.channel === 'phone').length, chat: st.qa.filter((x) => x.channel === 'chat').length };
    list.filters[0].value = show;
    if (word || v24) list.search.value = word;
    if (show || word) list.empty = '当てはまる Q&A はありません。';
    return sc;
  }
  function qaItem(st, cid, id) {
    const item = st.qa.find((x) => x.id === id);
    if (!item) return null;
    const sc = copy(st.ex.screens['call.qa.item?id=3']);
    const form = sc.blocks[0];
    for (const f of form.fields) f.value = item[f.key];
    const path = `/api/v1/companies/${cid}/app/call/qa/${id}`;
    form.submit.path = path;
    sc.actions[0].path = path;
    return sc;
  }
  /** 届いた値を、項目に重ねる。担当者（staff）は、行の id で突き合わせて、読むだけの項目（名前）を残す */
  function apply(fields, values) {
    for (const f of fields) {
      if (!(f.key in values)) continue;
      const v = values[f.key];
      if (f.type === 'repeat' && Array.isArray(f.value) && f.value.some((r) => r && r.id !== undefined)) {
        f.value = (Array.isArray(v) ? v : []).map((row) => ({ ...(f.value.find((old) => String(old.id) === String(row.id)) ?? {}), ...row }));
        continue;
      }
      f.value = v;
    }
  }

  function handle(method, cid, rest, query, body, flags) {
    if (!raw) return gone('例のファイルがありません。');
    const st = stateOf(cid);
    const values = body && typeof body.values === 'object' && body.values ? body.values : {};

    if (method === 'GET' && rest === 'menu') return [200, copy(st.ex.menu)];
    const sm = rest.match(/^screens\/([A-Za-z0-9_.-]+)$/);
    if (method === 'GET' && sm) {
      const name = sm[1];
      if (name === 'call.qa') return [200, qaList(st, query)];
      if (name === 'call.qa.new') return [200, copy(st.ex.screens['call.qa.new'])];
      if (name === 'call.qa.item') { const sc = qaItem(st, cid, query.get('id') || ''); return sc ? [200, sc] : gone('その Q&A は見つかりませんでした（消された可能性があります）。'); }
      return st.screens[name] ? [200, copy(st.screens[name])] : gone('その画面はありません。');
    }
    if (method === 'GET') return gone('見つかりません');

    // 受付設定：まとまりごとに保存
    const fm = rest.match(/^call\/settings\/([a-z_]+)$/);
    if (fm && method === 'PUT') {
      const sc = st.screens['call.settings'];
      const form = sc.blocks.find((b) => b.type === 'form' && b.id === fm[1]);
      if (!form) return gone('見つかりません');
      if (typeof values.greeting === 'string' && Array.from(values.greeting).length > 120) {
        const text = `挨拶は 120 字までです（いま ${Array.from(values.greeting).length} 字）`;
        return bad(text, { greeting: text });
      }
      if ('company_name' in values && !String(values.company_name).trim()) return bad('会社名を入れてください。', { company_name: '会社名を入れてください。' });
      apply(form.fields, values);
      const on = sc.blocks[1].fields.find((f) => f.key === 'on').value;
      const hours = sc.blocks[1].fields.find((f) => f.key === 'hours');
      sc.blocks[0].rows[0].value = on ? 'オン' : 'オフ';
      sc.blocks[0].rows[1].value = hours.options.find((o) => o.value === hours.value)?.label ?? '';
      return [200, { message: fm[1] === 'days' ? 'お休みの日を保存しました。次のお電話から使います。' : '受付設定を保存しました。次のお電話から使います。', screen: copy(sc) }];
    }
    if (rest === 'call/routing' && method === 'PUT') {
      const sc = st.screens['call.routing'];
      const form = sc.blocks.find((b) => b.type === 'form');
      if (Array.isArray(values.staff) && values.staff.some((r) => !r || r.id === undefined || r.id === null || r.id === '')) return bad('どの担当者の行か、分かりません（行の id がありません）。', { staff: 'どの担当者の行か、分かりません。' });
      if (Array.isArray(values.rules)) {
        if (values.rules.length > 20) return bad('ルールは 20 件までです。', { rules: 'ルールは 20 件までです。' });
        // 誤りは、何か所もあれば全部を一緒に返す（24 回目の 1 章。error_description は、そのうちの 1 つ）
        const fields = {};
        values.rules.forEach((r, i) => {
          if (!r || !r.kind) fields[`rules.${i}.kind`] = 'ルールの「もし」を選んでください。';
          else if ((r.kind === 'keyword' || r.kind === 'escalation') && !r.to) fields[`rules.${i}.to`] = 'ルールの「なら」（つなぐ相手）を選んでください。';
        });
        const keys = Object.keys(fields);
        if (keys.length) return bad(fields[keys[0]], flags.nested || v24 ? fields : { rules: fields[keys[0]] });
      }
      if (Array.isArray(values.departments)) {
        const fields = {};
        const seen = new Set();
        values.departments.forEach((d, i) => {
          const name = String(d?.name ?? '').trim();
          if (!name) fields[`departments.${i}.name`] = '部署の名前を入れてください。';
          else if (seen.has(name)) fields[`departments.${i}.name`] = '同じ名前の部署があります。';
          seen.add(name);
        });
        const keys = Object.keys(fields);
        if (keys.length) return bad(fields[keys[0]], fields);
      }
      apply(form.fields, values);
      return [200, { message: '保存しました。次のお電話から使います。', screen: copy(sc) }];
    }
    if (rest === 'call/qa' && method === 'POST') {
      if (!String(values.question || '').trim()) return bad('質問を入れてください。', { question: '質問を入れてください。' });
      if (!String(values.answer || '').trim()) return bad('答えを入れてください。', { answer: '答えを入れてください。' });
      st.qa.unshift({ id: String(++st.seq), question: String(values.question), answer: String(values.answer), channel: CHANNEL[values.channel] ? values.channel : 'both' });
      // 24 回目から：back のときは screen を付けない
      return [200, v24 ? { message: 'Q&A を足しました。', back: true } : { message: 'Q&A を足しました。', screen: qaList(st, new URLSearchParams()), back: true }];
    }
    const qm = rest.match(/^call\/qa\/([A-Za-z0-9_-]+)$/);
    if (qm) {
      const item = st.qa.find((x) => x.id === qm[1]);
      if (!item) return gone('その Q&A は見つかりませんでした（消された可能性があります）。');
      if (method === 'DELETE') { st.qa = st.qa.filter((x) => x !== item); return [200, { message: 'Q&A を消しました。', back: true }]; }
      if (method === 'PUT') {
        if ('question' in values && !String(values.question).trim()) return bad('質問を入れてください。', { question: '質問を入れてください。' });
        for (const k of ['question', 'answer']) if (typeof values[k] === 'string') item[k] = values[k];
        if (CHANNEL[values.channel]) item.channel = values.channel;
        return [200, { message: 'Q&A を直しました。', screen: qaItem(st, cid, item.id) }];
      }
    }
    return gone('見つかりません');
  }

  return {
    handle, ready: () => !!raw,
    /** reply24：24 回目の形で出す（会社ごとの中身は作り直す） */
    use24(on) { if (v24 !== (on && !!raw24)) state = new Map(); v24 = on && !!raw24; },
    reset() { state = new Map(); v24 = false; },
  };
}
