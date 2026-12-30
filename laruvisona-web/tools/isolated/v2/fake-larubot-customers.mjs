/*
  偽物の larubot：会社の「お客さま」の名簿（2026-12-28）。手元の検証専用。形は larubot の「Web の返事 20・21・22」：
    POST /api/hp/v1/companies/{cid}/customers       1 件か { items: […] }（100 件まで）。同じ ref は 1 つ。いつも 200 で、1 件ごとに ok と、だめな所（fields）
        { ref, deleted: true } で、その 1 件を消す（ほかの記録がある方は残る）・mail（お知らせのメールを送ってよいか）・move（段階・タグ・メモ・連絡する日の引っ越し）
    DELETE …/customers/<ref>・POST …/customers/look { refs } ・POST …/mail/stopped { emails }
  同じ人：メールアドレスか電話番号が同じ。会社の人が名簿で変えた物は、move では変わらない。LARUbot のメールで止めた方は、mail: true でも戻らない
  ニュースレターだけの方（「Web の返事 23」の 3 章）：{ ref: 'subscriber:…', email, mail, again? }。kind・at は要らず、名簿には入れない（customer: null）。again（もう一度登録した時刻）より前に止めたものは、LARUbot のメールで止めた方でも戻る
  試験の口（本物には無い）：POST /__test/customers { reset }・{ down }（503）・{ stop: [cid, email] }（LARUbot のメールで止めた）・{ edit: { cid, ref, stage, tags, memo, follow, follow_note } }（会社の人が名簿で変えた）
      GET /__test/customers … 入っている物（会社ごと）・人・呼ばれた回数・聞かれたメールアドレスの数
*/
const KINDS = ['inquiry', 'booking', 'order', 'member'], text = (v, max) => typeof v === 'string' && [...v].length <= max;
export function createCustomers({ exists = () => true } = {}) {
  const empty = () => ({ by: new Map(), people: new Map(), alone: new Map(), calls: 0, asked: 0, down: false, seq: 40 });
  let db = empty();
  const bad = (x) => {
    const out = {};
    if (typeof x?.ref !== 'string' || !/^[A-Za-z0-9_.:-]{1,64}$/.test(x.ref)) out.ref = '形がちがいます';
    if (x?.deleted === true) return Object.keys(out).length ? out : null;
    if (String(x?.ref).startsWith('subscriber:')) {
      if (!x.email) out.email = 'メールアドレスが要ります';
      if (typeof x.mail !== 'boolean') out.mail = 'true か false';
      if (x.again !== undefined && (x.mail !== true || !Number.isFinite(Date.parse(x.again)))) out.again = '時刻の形';
      return Object.keys(out).length ? out : null;
    }
    if (!KINDS.includes(x?.kind)) out.kind = '知らない種類';
    if (!Number.isFinite(Date.parse(x?.at ?? ''))) out.at = '時刻の形';
    if (!x?.email && !x?.phone) out.email = 'メールアドレスか電話番号が要ります';
    if (x?.amount !== undefined && !Number.isInteger(x.amount)) out.amount = '数';
    if (x?.url !== undefined && !/^https:\/\/|^http:\/\/127\.0\.0\.1:/.test(x.url)) out.url = 'https の URL';   // 手元は http
    for (const [k, max] of [['name', 100], ['company', 100], ['title', 200]]) if (x?.[k] !== undefined && !text(x[k], max)) out[k] = '長すぎます';
    if (x?.mail !== undefined && typeof x.mail !== 'boolean') out.mail = 'true か false';
    const m = x?.move;
    if (m !== undefined && (!m || typeof m !== 'object' || (m.stage !== undefined && !text(m.stage, 20)) || (m.memo !== undefined && !text(m.memo, 2000)) || (m.tags !== undefined && (!Array.isArray(m.tags) || m.tags.some((t) => !text(t, 40)))) || (m.follow !== undefined && !/^\d{4}-\d\d-\d\d$/.test(m.follow)))) out.move = '形がちがいます';
    return Object.keys(out).length ? out : null;
  };
  const peopleOf = (cid) => { const l = db.people.get(cid) ?? []; db.people.set(cid, l); return l; };
  const mailOf = (v) => String(v ?? '').trim().toLowerCase(), telOf = (v) => String(v ?? '').replace(/\D/g, '');
  const personOf = (cid, x) => peopleOf(cid).find((p) => (x.email && p.emails.has(mailOf(x.email))) || (telOf(x.phone) && p.phones.has(telOf(x.phone))));
  const holder = (cid, ref) => peopleOf(cid).find((p) => p.refs.has(ref));
  const drop = (cid, ref) => { db.by.get(cid)?.delete(ref); const p = holder(cid, ref); if (!p) return null; p.refs.delete(ref); if (p.refs.size) return p.id; db.people.set(cid, peopleOf(cid).filter((x) => x !== p)); return null; };
  /** 名簿に入れない方の、止めた・もう一度登録した。同じメールアドレスの方が名簿にいれば、その方にも効く */
  const choice = (cid, x) => {
    const e = mailOf(x.email), p = peopleOf(cid).find((y) => y.emails.has(e)), alone = db.alone.get(cid) ?? new Set(); db.alone.set(cid, alone);
    if (!x.mail) { if (p) p.mail = false; else alone.add(e); } else if (x.again === undefined) { if (p) p.mail = !p.stoppedHere; alone.delete(e); }
    else if (!p || !p.stoppedAt || Date.parse(x.again) >= p.stoppedAt) { if (p) { p.mail = true; p.stoppedHere = false; } alone.delete(e); }
    return { ref: x.ref, ok: true, created: false, customer: null, mail: p ? p.mail : !alone.has(e) };
  };
  const put = (cid, x) => {
    if (String(x.ref).startsWith('subscriber:')) return choice(cid, x);
    const mine = db.by.get(cid) ?? new Map(), made = !mine.has(x.ref); db.by.set(cid, mine); mine.set(x.ref, x);
    let p = holder(cid, x.ref) ?? personOf(cid, x);
    if (!p) { p = { id: ++db.seq, emails: new Set(), phones: new Set(), refs: new Set(), stage: x.kind === 'inquiry' ? '見込み客' : '顧客', tags: [], memo: '', follow: '', follow_note: '', touched: new Set(), mail: true, stoppedHere: false }; peopleOf(cid).push(p); }
    p.refs.add(x.ref); if (x.email) p.emails.add(mailOf(x.email)); if (telOf(x.phone)) p.phones.add(telOf(x.phone));
    if (typeof x.mail === 'boolean') p.mail = x.mail && !p.stoppedHere;
    for (const [k, v] of Object.entries(x.move ?? {})) if (!p.touched.has(k)) p[k] = k === 'tags' ? [...new Set([...p.tags, ...v])] : k === 'memo' && p.memo && !p.memo.includes(v) ? `${p.memo}\n${v}` : v;
    return { ref: x.ref, ok: true, created: made, customer: p.id, mail: p.mail };
  };
  return {
    reset: () => { db = empty(); },
    test: (b) => {
      if (b.reset) db = empty();
      if ('down' in b) db.down = b.down;
      if (b.stop) { const p = peopleOf(b.stop[0]).find((x) => x.emails.has(mailOf(b.stop[1]))); if (p) { p.mail = false; p.stoppedHere = true; p.stoppedAt = Date.now(); } return { ok: !!p }; }
      if (b.edit) { const { cid, ref, ...v } = b.edit, p = holder(cid, ref); if (p) for (const [k, x] of Object.entries(v)) { p[k] = x; p.touched.add(k); } return { ok: !!p }; }
      return { ok: true };
    },
    state: () => ({ calls: db.calls, asked: db.asked, items: [...db.by.entries()].flatMap(([cid, m]) => [...m.values()].map((x) => ({ cid, ...x }))), people: [...db.people.entries()].flatMap(([cid, l]) => l.map((p) => ({ cid, id: p.id, emails: [...p.emails], phones: [...p.phones], refs: [...p.refs], stage: p.stage, tags: p.tags, memo: p.memo, follow: p.follow, mail: p.mail }))), alone: [...db.alone.entries()].flatMap(([cid, s]) => [...s].map((email) => ({ cid, email }))) }),
    /** path：customers・customers/look・customers/<ref>・mail/stopped */
    server(cid, body, path = 'customers', method = 'POST') {
      db.calls++;
      if (db.down) return [503, { error: 'temporarily_unavailable', error_description: '偽物の文' }];
      if (!exists(cid)) return [404, { error: 'not_found', error_description: '偽物の文' }];
      if (path === 'mail/stopped' && method === 'POST') {
        if (!Array.isArray(body?.emails) || !body.emails.length || body.emails.length > 1000) return [400, { error: 'invalid_request', error_description: '1〜1,000 件' }];
        db.asked += body.emails.length; const ask = new Set(body.emails.map(mailOf));
        return [200, { stopped: [...peopleOf(cid).filter((p) => !p.mail).flatMap((p) => [...p.emails]), ...(db.alone.get(cid) ?? [])].filter((e) => ask.has(e)) }];
      }
      if (path === 'customers/look' && method === 'POST') {
        if (!Array.isArray(body?.refs) || !body.refs.length || body.refs.length > 100) return [400, { error: 'invalid_request', error_description: '1〜100 件' }];
        return [200, { cid, items: body.refs.map((ref) => { const p = holder(cid, ref); return p ? { ref, customer: p.id, stage: p.stage, tags: p.tags, follow: p.follow || null, follow_note: p.follow_note } : { ref, customer: null }; }) }];
      }
      if (method === 'DELETE' && path.startsWith('customers/')) { const ref = decodeURIComponent(path.slice(10)); return [200, { ref, ok: true, customer: drop(cid, ref) }]; }
      if (path !== 'customers' || method !== 'POST') return [405, { error: 'method_not_allowed' }];
      const items = Array.isArray(body?.items) ? body.items : [body];
      if (!items.length || items.length > 100) return [400, { error: 'invalid_request', error_description: '1〜100 件' }];
      return [200, { items: items.map((x) => { const f = bad(x); if (f) return { ref: x?.ref ?? null, ok: false, fields: f }; return x.deleted === true ? { ref: x.ref, ok: true, deleted: true, customer: drop(cid, x.ref) } : put(cid, x); }) }];
    },
  };
}
