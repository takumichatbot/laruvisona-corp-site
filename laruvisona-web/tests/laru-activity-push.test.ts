import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createLarubotKeys, larubotSub, LARUBOT_ISSUER, HP_AUDIENCE } from '../lib/laru-auth/larubot-token.ts';
import { createSecurityEventVerifier, securityEventRpcArgs, LARU_EVENT } from '../lib/laru-auth/security-event.ts';
import { activityPayload, activityTargets, forgetPushCompany, notifyActivity, ACTIVITY_MAX_AGE_MS, type ActivityEvent } from '../lib/laru-auth/activity-push.ts';

// larubot の知らせ（会社で起きたこと・events/activity）。larubot.tokyo 側の 28 回目の 4 章（2026-12-18）と、その例（JSON の activity）
const b64u = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function setup() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'ES256' };
  const fetchImpl = (async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as typeof fetch;
  const keys = createLarubotKeys({ jwksUrl: `${LARUBOT_ISSUER}/.well-known/jwks.json`, fetchImpl });
  const verify = createSecurityEventVerifier({ issuer: LARUBOT_ISSUER, audience: HP_AUDIENCE, keys });
  const now = Math.floor(Date.now() / 1000);
  const set = (body: Record<string, unknown>) => {
    const input = `${b64u({ alg: 'ES256', kid: 'k1', typ: 'secevent+jwt' })}.${b64u({ iss: LARUBOT_ISSUER, aud: HP_AUDIENCE, iat: now, jti: crypto.randomUUID(), toe: now - 5, events: { [LARU_EVENT.activity]: body } })}`;
    return `${input}.${crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  };
  return { verify, set };
}

// 28 回目の例（activity）の 5 つ
const EXAMPLES = [
  { cid: 'cmp_a', service: 'call', type: 'reception', id: '101', audience: 'all' },
  { cid: 'cmp_a', service: 'chat', type: 'needs_human', id: 'c_d2ViLXNhbXBsZQ', audience: 'all' },
  { cid: 'cmp_a', service: 'call', type: 'booking', id: '55', audience: 'all' },
  { cid: 'cmp_a', service: 'chat', type: 'form', id: 'R7Q2K', audience: 'all' },
  { cid: 'cmp_a', service: 'seo', type: 'article_ready', id: '1', audience: 'all' },
];

test('知らせ（会社で起きたこと）：28 回目の例の 5 つを読む。同じ知らせを 2 回出さないための控えは、種類だけ', async () => {
  const { verify, set } = setup();
  for (const ex of EXAMPLES) {
    const e = await verify(set(ex));
    assert.equal(e.kind, 'activity', ex.type);
    if (e.kind !== 'activity') continue;
    assert.deepEqual([e.cid, e.service, e.type, e.id, e.audience], [ex.cid, ex.service, ex.type, ex.id, 'all']);
    const args = securityEventRpcArgs(e);
    assert.deepEqual([args.p_kind, args.p_cid, args.p_sub], ['unknown', null, null], 'SQL には会社・人を残さない');
    assert.deepEqual(args.p_payload, { type: `${LARU_EVENT.activity}#${ex.type}` });
  }
});

test('知らせ（会社で起きたこと）：audience は人の並び（小文字・重なりを除く）か all だけ。種類とサービスの組み合わせも見る', async () => {
  const { verify, set } = setup();
  const a = larubotSub(1), b = larubotSub(2);
  const e = await verify(set({ cid: 'cmp_a', service: 'call', type: 'reception', id: 7, audience: [a.toUpperCase(), a, b] }));
  assert.ok(e.kind === 'activity');
  assert.deepEqual(e.kind === 'activity' && [e.id, e.audience], ['7', [a, b]]);
  // 知らない種類・サービスの食い違い：受け取って控えるだけ（通知は出さない・送り直しも求めない）
  for (const body of [{ cid: 'cmp_a', service: 'call', type: 'voicemail', id: '1', audience: 'all' }, { cid: 'cmp_a', service: 'seo', type: 'reception', id: '1', audience: 'all' }]) {
    assert.equal((await verify(set(body))).kind, 'unknown', JSON.stringify(body));
  }
  // 形の違うもの：止める（400）
  const bad: Array<[Record<string, unknown>, string]> = [
    [{ cid: 'cmp_a', service: 'call', type: 'reception', id: '../x', audience: 'all' }, 'set_activity_id_invalid'],
    [{ cid: 'cmp_a', service: 'call', type: 'reception', audience: 'all' }, 'set_activity_id_invalid'],
    [{ cid: 'cmp_a', service: 'call', type: 'reception', id: '1', audience: ['not-a-sub'] }, 'set_audience_list_invalid'],
    [{ cid: 'cmp_a', service: 'call', type: 'reception', id: '1' }, 'set_audience_list_invalid'],
    [{ cid: 'bad cid', service: 'call', type: 'reception', id: '1', audience: 'all' }, 'set_cid_invalid'],
  ];
  for (const [body, code] of bad) await assert.rejects(verify(set(body)), (err: Error) => err.message === code, JSON.stringify(body));
});

test('通知の文と開く先：名前・番号・用件は入れない。開く先はアプリの routes.ts が受け付ける形（知らせの会社つき）', () => {
  // アプリ（dev/laru-app の mobile/src/routes.ts）の試験と同じ URL
  const want: Record<string, string> = {
    reception: '/laru/call/receptions/101?cid=cmp_a',
    needs_human: '/laru/chat/conversations/c_d2ViLXNhbXBsZQ?cid=cmp_a',
    booking: '/laru/call/bookings/55?cid=cmp_a',
    form: '/laru/chat/forms/R7Q2K?cid=cmp_a',
    article_ready: '/laru/seo/articles/1?cid=cmp_a',
  };
  for (const ex of EXAMPLES) {
    const p = activityPayload(ex as unknown as ActivityEvent);
    assert.equal(p.url, want[ex.type], ex.type);
    assert.ok(p.title && p.body && !/様|さん|\d{3}-/.test(p.body), p.body);
  }
  assert.equal(activityPayload({ type: 'reception', id: '1', cid: 'cmp:a.b' }).url, '/laru/call/receptions/1?cid=cmp%3Aa.b', '会社の ID は URL の形にする');
  // 予約・フォームの受付は 1 件を開く（larubot の 31 回目の 1-3）。id が無ければ、予約表・チャットのタブ
  assert.equal(activityPayload({ type: 'booking', id: '', cid: 'cmp_a' }).url, '/laru/call/bookings?cid=cmp_a');
  assert.equal(activityPayload({ type: 'form', id: '', cid: 'cmp_a' }).url, '/laru/chat?cid=cmp_a');
  assert.equal(activityPayload({ type: 'form', id: 'a/b', cid: 'cmp_a' }).url, '/laru/chat/forms/a%2Fb?cid=cmp_a', 'id は URL の形にする（アプリは形の違う id を開かない）');
});

// 偽物の DB：laruhp_push_companies と hp_app_push_tokens（クライアントの会社の印は、どの会社にも無い。印のある会社は tests/client-companies.test.ts）
function fakeDb(o: { companies: Array<{ token_id: string; user_id: string; cid: string }>; tokens: Array<{ id: string; token: string; platform: string; disabled_at?: string | null; user_id: string }>; prefs?: Array<{ user_id: string; muted: string[] }> }) {
  const deleted: Array<Record<string, string>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const from = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    let op: 'select' | 'delete' | 'update' = 'select';
    let patch: Record<string, unknown> = {};
    const eqs: Record<string, string> = {};
    const q = {
      select() { return q; },
      delete() { op = 'delete'; return q; },
      update(v: Record<string, unknown>) { op = 'update'; patch = v; return q; },
      eq(k: string, v: string) { eqs[k] = v; filters.push((r) => r[k] === v); return q; },
      in(k: string, vs: string[]) { filters.push((r) => vs.includes(r[k] as string)); return q; },
      is(k: string, v: null) { filters.push((r) => (r[k] ?? null) === v); return q; },
      contains(k: string, vs: string[]) { filters.push((r) => vs.every((v) => (r[k] as string[]).includes(v))); return q; },
      limit() { return q; },
      maybeSingle: async () => ({ data: null, error: null }),
      then(res: (v: unknown) => unknown) {
        const rows = (table === 'laruhp_push_companies' ? o.companies : table === 'laruhp_push_prefs' ? (o.prefs ?? []) : o.tokens) as Array<Record<string, unknown>>;
        if (op === 'delete') { deleted.push({ table, ...eqs }); return Promise.resolve({ error: null }).then(res); }
        if (op === 'update') { updates.push({ table, ...eqs, ...patch }); return Promise.resolve({ error: null }).then(res); }
        return Promise.resolve({ data: rows.filter((r) => filters.every((f) => f(r))), error: null }).then(res);
      },
    };
    return q;
  };
  return { db: { from } as never, deleted, updates };
}

const A = larubotSub(1), B = larubotSub(2), C = larubotSub(3);
const world = (prefs: Array<{ user_id: string; muted: string[] }> = []) => fakeDb({
  prefs,
  companies: [
    { token_id: 't1', user_id: A, cid: 'cmp_a' }, { token_id: 't2', user_id: B, cid: 'cmp_a' }, { token_id: 't3', user_id: C, cid: 'cmp_b' },
    { token_id: 't4', user_id: B, cid: 'cmp_a' },
  ],
  tokens: [
    { id: 't1', token: 'tok-aaaaaaaaaaaaaaaa', platform: 'ios', user_id: A }, { id: 't2', token: 'tok-bbbbbbbbbbbbbbbb', platform: 'ios', user_id: B },
    { id: 't3', token: 'tok-cccccccccccccccc', platform: 'ios', user_id: C }, { id: 't4', token: 'tok-dddddddddddddddd', platform: 'android', user_id: B, disabled_at: '2026-12-01T00:00:00Z' },
  ],
});

test('送り先：その会社をアプリで使った人の端末だけ（止めた端末・ほかの会社は除く）。人の並びなら、その人だけ', async () => {
  const { db } = world();
  const all = await activityTargets(db, { cid: 'cmp_a', audience: 'all' });
  assert.deepEqual(Array.isArray(all) && all.map((r) => r.id).sort(), ['t1', 't2']);
  const onlyB = await activityTargets(db, { cid: 'cmp_a', audience: [B] });
  assert.deepEqual(Array.isArray(onlyB) && onlyB.map((r) => r.id), ['t2']);
  assert.deepEqual(await activityTargets(db, { cid: 'cmp_a', audience: [] }), []);
  assert.deepEqual(await activityTargets(db, { cid: 'cmp_a', audience: [C] }), [], 'ほかの会社の人');
});

test('通知を出す：送り手に渡すのは会社の端末だけ。30 分より古い知らせは出さない。もう使えない端末は止める', async () => {
  const { db, updates } = world();
  const sentTo: string[] = [];
  const sender = async (t: { token: string }) => { sentTo.push(t.token); return t.token === 'tok-bbbbbbbbbbbbbbbb' ? 'unregistered' as const : 'sent' as const; };
  const now = Date.now();
  const e: ActivityEvent = { kind: 'activity', jti: 'j1', iat: Math.floor(now / 1000), toe: Math.floor(now / 1000) - 60, cid: 'cmp_a', service: 'call', type: 'reception', id: '101', audience: 'all' };
  const r = await notifyActivity(db, e, { now, sender });
  assert.deepEqual(r, { sent: 1, failed: 1, skipped: 0 });
  assert.deepEqual(sentTo.sort(), ['tok-aaaaaaaaaaaaaaaa', 'tok-bbbbbbbbbbbbbbbb']);
  assert.equal(updates.length, 1, 'もう使えない端末を止めた');
  const stale = await notifyActivity(db, { ...e, toe: Math.floor((now - ACTIVITY_MAX_AGE_MS - 1000) / 1000) }, { now, sender });
  assert.deepEqual(stale, { stale: true });
  assert.equal(sentTo.length, 2, '古い知らせは送り手を呼ばない');
});

test('会社から外れた・会社が消えた：その会社の端末の控えを外す', async () => {
  const { db, deleted } = world();
  assert.deepEqual(await forgetPushCompany(db, { cid: 'cmp_a', sub: A }), { ok: true });
  assert.deepEqual(await forgetPushCompany(db, { cid: 'cmp_b' }), { ok: true });
  assert.deepEqual(deleted, [{ table: 'laruhp_push_companies', cid: 'cmp_a', user_id: A }, { table: 'laruhp_push_companies', cid: 'cmp_b' }]);
});

test('種類ごとの受け取り：その種類を止めている人の端末へは出さない（ほかの種類は出す）', async () => {
  const { db } = world([{ user_id: A, muted: ['reception', 'hp_order'] }]);
  const rec = await activityTargets(db, { cid: 'cmp_a', audience: 'all', type: 'reception' });
  assert.deepEqual(Array.isArray(rec) && rec.map((r) => r.id), ['t2'], 'A さんは電話の受付を止めている');
  const art = await activityTargets(db, { cid: 'cmp_a', audience: 'all', type: 'article_ready' });
  assert.deepEqual(Array.isArray(art) && art.map((r) => r.id).sort(), ['t1', 't2'], '記事ができたは止めていない');
});

test('会社から外れた知らせ：表がまだ無い DB（90 の 18 の前）では、済んだ扱い（受け取りを 503 で止めない）', async () => {
  const missing = { from: () => { const q = { delete() { return q; }, eq() { return q; }, then(res: (v: unknown) => unknown) { return Promise.resolve({ error: { code: 'PGRST205', message: 'Could not find the table' } }).then(res); } }; return q; } } as never;
  assert.deepEqual(await forgetPushCompany(missing, { cid: 'cmp_a', sub: A }), { ok: true });
  const broken = { from: () => { const q = { delete() { return q; }, eq() { return q; }, then(res: (v: unknown) => unknown) { return Promise.resolve({ error: { code: '08006', message: 'connection failure' } }).then(res); } }; return q; } } as never;
  assert.deepEqual(await forgetPushCompany(broken, { cid: 'cmp_a' }), { error: 'connection failure' });
});

test('あなた宛てのメールが見られた（mail_viewed・service account。larubot の 35 回目の 6 章）：本人だけへ。文に名前・理由・件名は入れない。設定では止められない', async () => {
  const { verify, set } = setup();
  const e = await verify(set({ cid: 'cmp_a', service: 'account', type: 'mail_viewed', id: '42', audience: [A] }));
  assert.equal(e.kind, 'activity');
  if (e.kind !== 'activity') return;
  assert.deepEqual([e.service, e.type, e.audience], ['account', 'mail_viewed', [A]]);
  const p = activityPayload(e);
  assert.deepEqual(p, { title: 'あなた宛てのメールが閲覧されました', body: '管理者が監査モードで、あなた宛てのメールを開きました。', url: '/laru/account/mail-access?cid=cmp_a' });
  // 違うサービスの組み合わせは、知らない知らせ（控えるだけ）
  const odd = await verify(set({ cid: 'cmp_a', service: 'chat', type: 'mail_viewed', id: '42', audience: [A] }));
  assert.equal(odd.kind, 'unknown');
  // 種類の設定で何を止めていても、本人の端末へ出す
  const { db } = world([{ user_id: A, muted: ['reception', 'booking', 'needs_human', 'form', 'article_ready'] }]);
  const to = await activityTargets(db, { cid: 'cmp_a', audience: [A], type: 'mail_viewed' });
  assert.deepEqual(Array.isArray(to) && to.map((r) => r.id), ['t1']);
});

test('月の上限の知らせ（ai_limit・call_limit。「Web の返事 07」の 1 章）：8 割と達したときの文・プランの画面へ。決めた id（80・100）だけ。設定では止められない', async () => {
  const { verify, set } = setup();
  const cases: Array<[Record<string, unknown>, string, string, string]> = [
    [{ service: 'chat', type: 'ai_limit', id: '80' }, 'LARUbot', '今月の AI の返事が、上限の 8 割に達しました。', '/laru/chat?cid=cmp_a&open=plans'],
    [{ service: 'chat', type: 'ai_limit', id: 100 }, 'LARUbot', '今月の AI の返事が、上限に達しました。来月 1 日まで、チャットは担当者の対応待ちに入ります。', '/laru/chat?cid=cmp_a&open=plans'],
    [{ service: 'call', type: 'call_limit', id: '80' }, 'LARU CALL', '電話の受付が、含む件数の 8 割に達しました。', '/laru/call?cid=cmp_a&open=plans'],
    [{ service: 'call', type: 'call_limit', id: '100' }, 'LARU CALL', '電話の受付が、含む件数に達しました。次のお電話から、留守番電話でお受けします。', '/laru/call?cid=cmp_a&open=plans'],
  ];
  for (const [body, title, text, url] of cases) {
    const e = await verify(set({ cid: 'cmp_a', audience: [A], ...body }));
    assert.equal(e.kind, 'activity', JSON.stringify(body));
    if (e.kind !== 'activity') continue;
    assert.deepEqual(activityPayload(e), { title, body: text, url });
    assert.deepEqual(securityEventRpcArgs(e).p_payload, { type: `${LARU_EVENT.activity}#${String(body.type)}` }, '控えは種類だけ（会社・人・割合は残さない）');
  }
  // 文を決められない id・違うサービスは、知らない知らせ（控えるだけ。端末に出さない・送り直しも求めない）
  for (const body of [{ service: 'chat', type: 'ai_limit', id: '90' }, { service: 'chat', type: 'ai_limit', id: 'reached' }, { service: 'call', type: 'ai_limit', id: '80' }, { service: 'chat', type: 'call_limit', id: '100' }]) {
    assert.equal((await verify(set({ cid: 'cmp_a', audience: [A], ...body }))).kind, 'unknown', JSON.stringify(body));
  }
  // 種類の設定で何を止めていても、知らせる人の端末へ出す
  const { db } = world([{ user_id: A, muted: ['reception', 'booking', 'needs_human', 'form', 'article_ready'] }]);
  const to = await activityTargets(db, { cid: 'cmp_a', audience: [A], type: 'ai_limit' });
  assert.deepEqual(Array.isArray(to) && to.map((r) => r.id), ['t1']);
});

test('チャットの知らせ 3 つ（chat_message・visit_request・booking_change。「Web の返事 08」の 4 章）：文に名前・中身は入れない。来店のご希望は、古い版のアプリではチャットのタブが開く', async () => {
  const { verify, set } = setup();
  const cases: Array<[Record<string, unknown>, string, string]> = [
    [{ type: 'chat_message', id: 'c_d2ViLXNhbXBsZQ' }, '担当中のチャットに、お客さまから新しいメッセージがあります。', '/laru/chat/conversations/c_d2ViLXNhbXBsZQ?cid=cmp_a'],
    [{ type: 'visit_request', id: '41' }, 'チャットで、来店のご希望が入りました。', '/laru/chat?cid=cmp_a&open=visit&id=41'],
    [{ type: 'booking_change', id: 42 }, 'チャットで、予約の変更・取り消しのご希望がありました。', '/laru/chat?cid=cmp_a&open=visit&id=42'],
  ];
  for (const [body, text, url] of cases) {
    const e = await verify(set({ cid: 'cmp_a', service: 'chat', audience: [A], ...body }));
    assert.equal(e.kind, 'activity', JSON.stringify(body));
    if (e.kind !== 'activity') continue;
    assert.deepEqual(activityPayload(e), { title: 'LARUbot', body: text, url });
    assert.deepEqual(securityEventRpcArgs(e).p_payload, { type: `${LARU_EVENT.activity}#${String(body.type)}` });
    assert.equal((await verify(set({ cid: 'cmp_a', service: 'call', audience: [A], ...body }))).kind, 'unknown', 'サービスの組み合わせが違うものは、控えるだけ');
  }
  // 設定の種類は増やさない：会話は「担当者の呼び出し」、来店のご希望・予約の変更は「予約」と一緒に止まる
  const ids = async (muted: string[], type: ActivityEvent['type']) => {
    const to = await activityTargets(world([{ user_id: A, muted }]).db, { cid: 'cmp_a', audience: [A], type });
    return Array.isArray(to) && to.map((r) => r.id);
  };
  assert.deepEqual(await ids(['needs_human'], 'chat_message'), []); assert.deepEqual(await ids(['booking'], 'chat_message'), ['t1']);
  for (const type of ['visit_request', 'booking_change'] as const) { assert.deepEqual(await ids(['booking'], type), []); assert.deepEqual(await ids(['needs_human'], type), ['t1']); }
});

test('予約の知らせ：電話・チャット・ホームページのどれで入っても同じ形なので、題に電話のサービス名を出さない', () => {
  assert.deepEqual(activityPayload({ type: 'booking', id: '55', cid: 'cmp_a' }), { title: '予約', body: '新しい予約が入りました。', url: '/laru/call/bookings/55?cid=cmp_a' });
});

test('連絡する日の朝の知らせ（follow_day。「Web の返事 22」の 1 章の 5）：その方だけに。名前は入れない。名簿の「連絡する日が来ている方」へ（この印を知らない版のアプリでは、チャットのタブが開く）', async () => {
  const { verify, set } = setup(), e = await verify(set({ cid: 'cmp_a', service: 'chat', type: 'follow_day', id: '2027-01-10', audience: [A] }));
  assert.equal(e.kind, 'activity'); if (e.kind !== 'activity') return;
  assert.deepEqual(activityPayload(e), { title: 'お客さま', body: 'きょう連絡すると決めたお客さまがいます。名簿で確かめられます。', url: '/laru/chat?cid=cmp_a&open=follow' });
  assert.equal((await verify(set({ cid: 'cmp_a', service: 'call', type: 'follow_day', id: '2027-01-10', audience: [A] }))).kind, 'unknown');
});

test('LARU CALL の番号の用意の知らせ（number_fee_due・number_ready。larubot へのお願い 028 の 1 章）：まだのときはプランの画面・できたら電話のタブ。設定では止まらない', async () => {
  const { verify, set } = setup();
  const cases = [
    ['number_fee_due', '受付の番号の用意が、まだ始まっていません。番号の用意代のお支払いをお願いします。', '/laru/call?cid=cmp_a&open=plans'],
    ['number_ready', '受付の番号の用意ができました。受付をはじめる準備を、アプリで進められます。', '/laru/call?cid=cmp_a'],
  ] as const;
  for (const [type, body, url] of cases) {
    const e = await verify(set({ cid: 'cmp_a', service: 'call', type, id: '1', audience: [A] }));
    assert.equal(e.kind, 'activity', type);
    if (e.kind !== 'activity') continue;
    assert.deepEqual(activityPayload(e), { title: 'LARU CALL', body, url });
    const to = await activityTargets(world([{ user_id: A, muted: ['reception', 'booking', 'needs_human', 'form', 'article_ready'] }]).db, { cid: 'cmp_a', audience: [A], type });
    assert.deepEqual(Array.isArray(to) && to.map((r) => r.id), ['t1'], type);
  }
});
