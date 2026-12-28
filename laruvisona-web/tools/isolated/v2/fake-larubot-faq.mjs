/*
  偽物の larubot：サイトに出す Q&A（2026-12-28）。手元の検証専用。形は larubot の「Web の返事 22」の 6 章：
    GET /embed/faq/{cid}.json（名乗らない） → 200 { title, items: [{ q, a }] }／出すものが無い 404 { code: "off" }
  試験の口（本物には無い）：POST /__test/faq { reset }・{ cid, items }（items が null なら off）・{ down }（503）　GET /__test/faq … 呼ばれた回数
*/
export function createFaq() {
  let db = { by: new Map(), calls: 0, down: false };
  return {
    reset: () => { db = { by: new Map(), calls: 0, down: false }; },
    state: () => ({ calls: db.calls }),
    test: (b) => { if (b.reset) db = { by: new Map(), calls: 0, down: false }; if ('down' in b) db.down = b.down; if (b.cid) db.by.set(b.cid, b.items ?? null); return { ok: true }; },
    public(pathname) {
      const m = /^\/embed\/faq\/([^/]+)\.json$/.exec(pathname); if (!m) return null;
      db.calls++; const items = db.by.get(decodeURIComponent(m[1]));
      return db.down ? [503, { error: 'temporarily_unavailable' }] : items?.length ? [200, { title: 'よくある質問', items }] : [404, { code: 'off' }];
    },
  };
}
