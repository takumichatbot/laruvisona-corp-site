/*
  偽物の larubot：会社の「お客さま」の名簿に入れる口（2026-12-28）。手元の検証専用。形は larubot の「Web の返事 20・21」：
    POST /api/hp/v1/companies/{cid}/customers   1 件か { items: […] }（100 件まで）。同じ ref は 1 つ。いつも 200 で、1 件ごとに ok と、だめな所（fields）
  試験の口（本物には無い）：POST /__test/customers { reset }・{ down }（503）　GET /__test/customers … 入っている物（会社ごと）と、呼ばれた回数
*/
const KINDS = ['inquiry', 'booking', 'order', 'member'];
export function createCustomers({ exists = () => true } = {}) {
  let db = { by: new Map(), calls: 0, down: false };
  const bad = (x) => {
    const out = {};
    if (typeof x?.ref !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(x.ref)) out.ref = '形がちがいます';
    if (!KINDS.includes(x?.kind)) out.kind = '知らない種類';
    if (!Number.isFinite(Date.parse(x?.at ?? ''))) out.at = '時刻の形';
    if (!x?.email && !x?.phone) out.email = 'メールアドレスか電話番号が要ります';
    if (x?.amount !== undefined && !Number.isInteger(x.amount)) out.amount = '数';
    if (x?.url !== undefined && !/^https:\/\/|^http:\/\/127\.0\.0\.1:/.test(x.url)) out.url = 'https の URL';   // 手元は http
    for (const [k, max] of [['name', 100], ['company', 100], ['title', 200]]) if (x?.[k] !== undefined && (typeof x[k] !== 'string' || [...x[k]].length > max)) out[k] = '長すぎます';
    return Object.keys(out).length ? out : null;
  };
  return {
    reset: () => { db = { by: new Map(), calls: 0, down: false }; },
    test: (b) => { if (b.reset) db = { by: new Map(), calls: 0, down: false }; if ('down' in b) db.down = b.down; return { ok: true }; },
    state: () => ({ calls: db.calls, items: [...db.by.entries()].flatMap(([cid, m]) => [...m.values()].map((x) => ({ cid, ...x }))) }),
    server(cid, body) {
      db.calls++;
      if (db.down) return [503, { error: 'temporarily_unavailable', error_description: '偽物の文' }];
      if (!exists(cid)) return [404, { error: 'not_found', error_description: '偽物の文' }];
      const items = Array.isArray(body?.items) ? body.items : [body];
      if (!items.length || items.length > 100) return [400, { error: 'invalid_request', error_description: '1〜100 件' }];
      const mine = db.by.get(cid) ?? new Map(); db.by.set(cid, mine);
      return [200, { items: items.map((x) => { const f = bad(x); if (f) return { ref: x?.ref ?? null, ok: false, fields: f }; const made = !mine.has(x.ref); mine.set(x.ref, x); return { ref: x.ref, ok: true, created: made }; }) }];
    },
  };
}
