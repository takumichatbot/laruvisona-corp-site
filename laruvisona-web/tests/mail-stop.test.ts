// お知らせのメールを止めた方：LARUbot の名簿と、HP で同じにする（larubot の「Web の返事 22」の 1 章の 4）。2026-12-28
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { LARU_ENV, memDb, withEnv } from './_mem-db';
import { LarubotApiError, createHpServerClient } from '../lib/laru-auth/hp-server-client';
import type { CustomerItem } from '../lib/laru-customers';
import { markStopped, shareMailChoice, stoppedAtLarubot } from '../lib/mail-stop';
import { forgetSeatsReady } from '../lib/scheduling/seats-ready';
import { checkClaims, type Claim } from '../lib/sequences';

const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222';
const larubotMode = async (run: () => Promise<void>): Promise<void> => { forgetSeatsReady(); try { await withEnv({ ...LARU_ENV, LARUHP_CUSTOMERS: undefined }, run); } finally { forgetSeatsReady(); } };
const larubot = (o: { stopped?: string[]; fail?: number } = {}) => {
  const asked: string[][] = [], sent: CustomerItem[] = [];
  return { asked, sent, api: { mailStopped: async (_c: string, emails: string[]) => { asked.push(emails); if (o.fail) throw new LarubotApiError('x', o.fail); return o.stopped ?? []; }, customers: async (_c: string, items: CustomerItem[]) => { if (o.fail) throw new LarubotApiError('x', o.fail); sent.push(...items); return { sent: items.length, refused: [] }; } } };
};

test('送る前に聞く：小文字にそろえて、重なりなしで。聞けないときは null（送らない）。会社がもう無い・名簿を使わない形では、だれも止めていない', async () => {
  await larubotMode(async () => {
    const l = larubot({ stopped: ['a@example.com'] }); assert.deepEqual([...(await stoppedAtLarubot('cmp_a', ['A@example.com ', 'a@example.com', 'b@example.com', ''], { larubot: l.api }))!], ['a@example.com']); assert.deepEqual(l.asked, [['a@example.com', 'b@example.com']]);
    assert.equal(await stoppedAtLarubot('cmp_a', ['a@example.com'], { larubot: larubot({ fail: 503 }).api }), null); assert.equal((await stoppedAtLarubot('cmp_a', ['a@example.com'], { larubot: larubot({ fail: 404 }).api }))!.size, 0);
    const none = larubot(); assert.equal((await stoppedAtLarubot(null, ['a@example.com'], { larubot: none.api }))!.size, 0); assert.equal((await stoppedAtLarubot('cmp_a', [], { larubot: none.api }))!.size, 0); assert.equal(none.asked.length, 0);
  });
  assert.equal((await stoppedAtLarubot('cmp_a', ['a@example.com'], { larubot: larubot({ stopped: ['a@example.com'] }).api }))!.size, 0, '以前の形（Supabase）');
});
test('HP で止めた・もう一度登録した：その方の、いちばん新しい 1 件に mail を付けて送る。問い合わせも予約もない方は、伝える先が無い', async () => {
  await larubotMode(async () => {
    const db = memDb({
      sites: [{ id: S1, company_public_id: 'cmp_a' }], hp_orders: [], hp_members: [],
      contacts: [{ id: 'c1', site_id: S1, type: 'contact_form', name: '花子', email: 'Hana@example.com', phone: null, message: 'x', extra_fields: {}, created_at: '2026-12-01T00:00:00Z' }, { id: 'c2', site_id: S2, email: 'hana@example.com', name: 'よそ', created_at: '2026-12-27T00:00:00Z', extra_fields: {} }],
      hp_appointments: [{ id: 'a1', site_id: S1, service_id: 'cut', service_name: 'カット', staff_name: '', starts_at: '2026-12-20T01:00:00Z', price: 0, name: '花子', email: 'hana@example.com', phone: '', status: 'confirmed', created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z' }],
    });
    const l = larubot(); assert.equal(await shareMailChoice(db, S1, 'hana@example.com', false, { larubot: l.api }), 'sent'); assert.deepEqual(l.sent.map((x) => [x.ref, x.mail]), [['booking:a1', false]]);
    assert.equal(await shareMailChoice(db, S1, 'HANA@example.com', true, { larubot: l.api }), 'sent'); assert.equal(l.sent.at(-1)!.mail, true); assert.equal(await shareMailChoice(db, S1, 'dare@example.com', false, { larubot: l.api }), 'none'); assert.equal(l.sent.length, 2);
    assert.equal(await shareMailChoice(db, S1, 'hana@example.com', false, { larubot: larubot({ fail: 503 }).api }), 'failed');
  });
});
test('自動のメール：LARUbot のほうで止めた方には送らない。確かめられないときは、今回は送らない', async () => {
  const claim = (id: string, email: string): Claim => ({ enrollment_id: id, claim_token: 't', step_index: 0, email, contact_name: '客', site_name: '店', sequence_steps: [] });
  const db = memDb({ hp_sequence_enrollments: [{ id: 'e1', site_id: S1, contact_id: 'x' }, { id: 'e2', site_id: S1, contact_id: 'y' }], sites: [{ id: S1, name: '店', slug: 's', custom_domain: null, settings_json: {}, company_public_id: 'cmp_a' }], newsletter_subscribers: [], hp_appointments: [] });
  await larubotMode(async () => {
    const l = larubot({ stopped: ['a@example.com'] }), r = await checkClaims(db, [claim('e1', 'A@example.com'), claim('e2', 'b@example.com')], { larubot: l.api }); assert.deepEqual([...r!.stop], ['e1']); assert.deepEqual(l.asked, [['a@example.com', 'b@example.com']]);
    assert.equal(await checkClaims(db, [claim('e1', 'a@example.com')], { larubot: larubot({ fail: 503 }).api }), null);
  });
});
test('止めた印：HP の登録者の表にも付ける（前から止めている方の日付は、変えない）', async () => {
  const db = memDb({ newsletter_subscribers: [{ site_id: S1, email: 'a@example.com', unsubscribed_at: null }, { site_id: S1, email: 'b@example.com', unsubscribed_at: '2026-01-01' }, { site_id: S2, email: 'a@example.com', unsubscribed_at: null }] });
  await markStopped(db, S1, ['a@example.com', 'b@example.com']); const t = db.tables.newsletter_subscribers; assert.ok(t[0].unsubscribed_at); assert.equal(t[1].unsubscribed_at, '2026-01-01'); assert.equal(t[2].unsubscribed_at, null);
});
test('larubot の口：止めた方を聞く（1,000 件ずつ）・名簿から消す・名簿での様子を読む。形が違えば、だれも止めていないと読まない', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), seen: Array<[string, unknown]> = []; let answer: unknown = { stopped: ['A@example.com'] };
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => { if (url.endsWith('/oauth/token')) return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); seen.push([`${init.method} ${url.split('/companies/')[1]}`, JSON.parse(String(init.body))]); return Response.json(answer); }) as unknown as typeof fetch });
  assert.deepEqual(await client.mailStopped('c', Array.from({ length: 1001 }, (_x, i) => `${i}@example.com`)), ['a@example.com', 'a@example.com']); assert.deepEqual(seen.map(([p, b]) => [p, (b as { emails: string[] }).emails.length]), [['POST c/mail/stopped', 1000], ['POST c/mail/stopped', 1]]);
  answer = { ok: true }; await assert.rejects(client.mailStopped('c', ['a@example.com']), /invalid_response/);
  seen.length = 0; await client.dropCustomers('c', ['contact:1', 'contact:2']); assert.deepEqual(seen, [['POST c/customers', { items: [{ ref: 'contact:1', deleted: true }, { ref: 'contact:2', deleted: true }] }]]);
  answer = { cid: 'c', items: [{ ref: 'contact:1', customer: 45, stage: '対応中', tags: ['リフォーム'], follow: '2027-01-10', follow_note: '' }, { ref: 'contact:2', customer: null }] };
  const look = await client.lookCustomers('c', ['contact:1', 'contact:2']); assert.deepEqual(look.get('contact:1'), { here: true, stage: '対応中', tags: ['リフォーム'], follow: '2027-01-10', followNote: '' }); assert.equal(look.get('contact:2')!.here, false);
});
test('止める口・登録の口・一斉のメールは、どれも通っている', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('app/api/newsletter/subscribe/route.ts'), /mailChoiceSoon\(service, payload\.siteId, .*false\)/); assert.match(src('app/api/newsletter/subscribe/route.ts'), /if \(was\.data\?\.unsubscribed_at\) await mailChoiceSoon\(service, input\.siteId, input\.email, true\)/);
  assert.match(src('app/api/newsletter/[siteId]/subscribers/route.ts'), /mailChoiceSoon\(ctx\.service\(\), siteId, email\.toLowerCase\(\), false\)/); assert.match(src('lib/sequences.ts'), /mailChoiceSoon\(db, siteId, email, false\)/);
  const send = src('app/api/newsletter/send/route.ts'); assert.ok(send.indexOf('stoppedAtLarubot(') < send.indexOf('.emails.send({\n        from'), '送る前に聞く'); assert.match(send, /if \(!off\) return NextResponse\.json/);
});
