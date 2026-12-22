/*
  偽物の larubot：31〜35 回目の返事の例（larubot.tokyo の本物のコードが返した答え。2026-12-18）を、そのまま返す。手元の検証専用。

  ・/__test/app-screens（POST）に { enabled: true, examples: 'reply32' } を送ると、こちらの例を出す（slow: true で保存を 1.5 秒待たせる）
  ・メニュー：30 回目のメニューに「31〜33 回目の例」のまとまりを足す（例にあって、メニューに無い画面）
  ・画面：例の GET …/app/screens/<名前>?<条件> の答え。条件が合わなければ id だけ・名前だけ・最初の例の順に探す。
    例に無い画面は undefined を返す（呼ぶ側が 30 回目の例に回す）
  ・保存：同じ口（method と path）の例の答え。送った値がいちばん合う例を選ぶ（だめな値の例は 400 のまま返す）。無ければ undefined
  ・https://larubot.tokyo は、この偽物（127.0.0.1:9810）に読み替える（ファイルの URL も。開くのは fake-larubot-auth.mjs の /api/v1/app/files/）
*/
import fs from 'node:fs';
import { FIXTURES } from './fixtures-dir.mjs';

const DIR = `${FIXTURES}/`;
const FILES = ['larubot-screens-examples-reply31-20261218.json', 'larubot-screens-examples-reply32-20261218.json', 'larubot-screens-examples-reply33-20261218.json', 'larubot-screens-examples-reply35-20261219.json'];
const MENU = 'larubot-screens-examples-reply30-20261218.json';

export function createAppScreensReplay({ dir = process.env.LARU_SCREENS_REPLAY_DIR || DIR, origin = 'http://127.0.0.1:9810' } = {}) {
  let texts = null;
  let menuText = null;
  try { texts = FILES.map((f) => fs.readFileSync(dir + f, 'utf8')); menuText = fs.readFileSync(dir + MENU, 'utf8'); } catch { texts = null; }
  let cache = new Map();
  let log = [];
  const copy = (v) => (v === null || v === undefined ? null : JSON.parse(JSON.stringify(v)));

  // 例の中の { request, response } を、深さに関わらず集める
  const pairsOf = (v, out = []) => {
    if (Array.isArray(v)) { for (const x of v) pairsOf(x, out); return out; }
    if (v && typeof v === 'object') {
      if (v.request && v.response && typeof v.request.method === 'string' && typeof v.request.path === 'string') out.push({ req: v.request, res: v.response });
      for (const x of Object.values(v)) pairsOf(x, out);
    }
    return out;
  };

  function build(cid) {
    const fix = (t) => t.replaceAll('{cid}', cid).replaceAll('https://larubot.tokyo', origin);
    const docs = texts.map((t) => JSON.parse(fix(t)));
    const screens = new Map();
    const add = (key, body) => { if (key && body && typeof body === 'object' && Array.isArray(body.blocks) && !screens.has(key)) screens.set(key, body); };
    for (const d of docs) for (const [k, v] of Object.entries(d.screens ?? {})) add(k.replace(/（.*$/, ''), v);
    const prefix = `/api/v1/companies/${cid}/app/`;
    const calls = [];
    for (const p of docs.flatMap((d) => pairsOf(d))) {
      if (!p.req.path.startsWith(prefix)) continue;
      const rest = p.req.path.slice(prefix.length);
      if (p.req.method === 'GET') {
        const m = rest.match(/^screens\/([^?]+)(?:\?(.*))?$/);
        if (m && p.res.status === 200) add(m[2] ? `${m[1]}?${m[2]}` : m[1], p.res.body);
      } else {
        calls.push({ method: p.req.method, rest: rest.split('?')[0], values: p.req.body?.values ?? {}, status: p.res.status, body: p.res.body ?? null });
      }
      // 保存の答えに入った画面も、名前で開けるようにする（例の GET が無い画面）
      const sc = p.res.body?.screen;
      if (sc && typeof sc === 'object' && typeof sc.screen === 'string') add(sc.screen, sc);
    }
    const menu = JSON.parse(fix(menuText)).menu;
    const inMenu = new Set(menu.services.flatMap((s) => s.groups.flatMap((g) => g.items.map((i) => i.screen))));
    const extra = new Map();
    for (const [key, body] of screens) {
      const name = key.split('?')[0];
      if (inMenu.has(name)) continue;
      inMenu.add(name);
      const svc = name.split('.')[0];
      if (!extra.has(svc)) extra.set(svc, []);
      extra.get(svc).push({ screen: name, title: String(body.title ?? name).slice(0, 60), sub: name });
    }
    for (const s of menu.services) {
      const items = extra.get(s.service) ?? [];
      for (let i = 0; i < items.length; i += 30) s.groups.push({ title: `31〜33 回目の例${i ? `（${i / 30 + 1}）` : ''}`, items: items.slice(i, i + 30) });
    }
    return { screens, calls, menu };
  }
  const stateOf = (cid) => { if (!cache.has(cid)) cache.set(cid, build(cid)); return cache.get(cid); };

  function handle(method, cid, rest, query, body, { slow = false } = {}) {
    if (!texts) return undefined;
    const st = stateOf(cid);
    const values = body && typeof body.values === 'object' && body.values ? body.values : {};
    log.push(method === 'GET' ? { method, path: rest, query: query.toString() } : { method, path: rest, values });
    if (log.length > 300) log = log.slice(-300);

    if (method === 'GET' && rest === 'menu') return [200, copy(st.menu)];
    const sm = rest.match(/^screens\/([A-Za-z0-9_.-]+)$/);
    if (method === 'GET' && sm) {
      const name = sm[1];
      const q = query.toString();
      const id = query.get('id');
      for (const k of [q && `${name}?${q}`, id && `${name}?id=${id}`, name]) if (k && st.screens.has(k)) return [200, copy(st.screens.get(k))];
      for (const [k, v] of st.screens) if (k.startsWith(`${name}?`)) return [200, copy(v)];
      return undefined;
    }
    if (method === 'GET') return undefined;
    const path = rest.split('?')[0];
    const cands = st.calls.filter((c) => c.method === method && c.rest === path);
    if (!cands.length) return undefined;
    const score = (c) => {
      let s = c.status < 300 ? 0.5 : 0;
      for (const [k, v] of Object.entries(c.values ?? {})) { if (k in values) s += 1; if (JSON.stringify(values[k]) === JSON.stringify(v)) s += 2; }
      return s;
    };
    const best = cands.reduce((a, b) => (score(b) > score(a) ? b : a));
    const out = [best.status, copy(best.body)];
    return slow ? new Promise((resolve) => setTimeout(() => resolve(out), 1500)) : out;
  }

  return {
    handle,
    ready: () => !!texts,
    log: () => copy(log),
    /** 例にある画面の名前（条件つきも）。見て回る試験の行き先 */
    screens: (cid) => (texts ? [...stateOf(cid).screens.keys()] : []),
    reset() { cache = new Map(); log = []; },
  };
}
