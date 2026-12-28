/*
  偽物の larubot：会社の人の予定表（Google・Outlook）を、予約とつなぐ口（2026-12-28）。手元の検証専用。形は larubot の「Web の返事 20」：
    GET /api/hp/v1/companies/{cid}/calendar/members                          会社の人と、つないでいるか（state：ok・not_connected・reconnect・unreadable）
    GET …/calendar/busy?member=&from=&to=[&except=]                          予定が入っている時間（62 日まで。題や相手は返さない）
    POST …/calendar/events・PUT・DELETE …/calendar/events/{ref}               予定表に入れる・直す・消す（中身はいつも全部。state が ok の人だけ、本当に入る）
  入れた予定も、その人の「予定が入っている時間」に数える（except で、その 1 件を除ける）
  試験の口（本物には無い）：POST /__test/calendar { reset }・{ down }（503）・{ cid, members }・{ cid, member, plans: [[始まり, 終わり]] }　GET /__test/calendar … 入っている予定と、呼ばれた口
*/
const REF = /^[A-Za-z0-9_.:-]{1,64}$/, ISO = /T.*(?:Z|[+-]\d{2}:\d{2})$/;
export function createCalendars({ exists = () => true } = {}) {
  const seed = () => ({ members: new Map(), plans: new Map(), events: new Map(), calls: [], down: false });
  let db = seed();
  const people = (cid) => db.members.get(cid) ?? [], bad = (fields) => [400, { error: 'invalid_request', error_description: '偽物の文', fields }];
  const stateOf = (cid, member) => people(cid).find((m) => m.id === member)?.state ?? null;
  return {
    reset: () => { db = seed(); },
    test(b) {
      if (b.reset) db = seed();
      if ('down' in b) db.down = b.down;
      if (b.members) db.members.set(b.cid, b.members);
      if (b.plans) db.plans.set(`${b.cid}|${b.member}`, b.plans);
      return { ok: true };
    },
    state: () => ({ events: [...db.events.values()], calls: db.calls }),
    server(method, cid, rest, query, body) {
      db.calls.push(`${method} ${rest.replace(/^events\/.+/, 'events/{ref}')}`);
      if (db.down) return [503, { error: 'temporarily_unavailable', error_description: '偽物の文' }];
      if (!exists(cid)) return [404, { error: 'not_found', error_description: '偽物の文' }];
      if (method === 'GET' && rest === 'members') return [200, { items: people(cid) }];
      if (method === 'GET' && rest === 'busy') {
        const day = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(query.get(k) ?? '') ? Date.parse(`${query.get(k)}T00:00:00+09:00`) : NaN), member = Number(query.get('member')), from = day('from'), to = day('to'), except = query.get('except'); // 本物は、時刻つきの形を断る
        if (!stateOf(cid, member)) return bad({ member: '会社の人ではありません' });
        if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 62 * 86_400_000) return bad({ from: '期間' });
        const state = stateOf(cid, member); if (state !== 'ok') return [200, { state, busy: [] }];
        const own = [...db.events.values()].filter((e) => e.cid === cid && e.member === member && e.ref !== except).map((e) => [e.start, e.end]);
        return [200, { state, busy: [...(db.plans.get(`${cid}|${member}`) ?? []), ...own].filter(([s, e]) => Date.parse(s) < to && Date.parse(e) > from).map(([start, end]) => ({ start, end })) }];
      }
      const m = /^events(?:\/([^/]+))?$/.exec(rest), ref = m?.[1] ? decodeURIComponent(m[1]) : body?.ref;
      if (!m) return [404, { error: 'not_found', error_description: '偽物の文' }];
      if (typeof ref !== 'string' || !REF.test(ref)) return bad({ ref: '形' });
      const key = `${cid}|${ref}`;
      if (method === 'DELETE') { if (!db.events.has(key)) return [404, { error: 'not_found', error_description: '偽物の文' }]; db.events.delete(key); return [200, { deleted: true }]; }
      if (method === 'PUT' && !db.events.has(key)) return [404, { error: 'not_found', error_description: '偽物の文' }];
      if (method !== 'PUT' && method !== 'POST') return [405, { error: 'method_not_allowed', error_description: '偽物の文' }];
      const wrong = {}; for (const k of ['title', 'description', 'location']) if (typeof body?.[k] !== 'string') wrong[k] = '文字'; for (const k of ['start', 'end']) if (!ISO.test(body?.[k] ?? '')) wrong[k] = '時差つきの時刻';
      if (!stateOf(cid, body?.member)) wrong.member = '会社の人ではありません'; if (Object.keys(wrong).length) return bad(wrong);
      const state = stateOf(cid, body.member); if (state === 'ok') db.events.set(key, { cid, ...body, ref });
      return [method === 'POST' ? 201 : 200, { ref, state }];
    },
  };
}
