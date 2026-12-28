import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LarubotApiError } from '../lib/laru-auth/hp-server-client';
import { smsNotice, type SmsKind } from '../lib/scheduling/sms';
import { forgetCalendars } from '../lib/scheduling/staff-calendar';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

/* AI の電話が受けた、メールの無いお客さまへのお知らせ（ショートメッセージ。送るのは larubot）。2026-12-28（larubot の「Web の返事 20」） */
type Row = Record<string, unknown>;
const ID = 'aaaaaaaa-1111-4111-8111-111111111111', env = { ...LARU_ENV, NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp', BOOKING_LINK_SECRET: 'k'.repeat(40) };
const who = { id: ID, email: '', phone: '09011112222', service_name: 'カット', staff_name: '佐藤', starts_at: '2027-01-06T05:00:00.000Z' };
const db = (snapshot: Row) => memDb({ sites: [{ id: 's1', company_public_id: 'cmp-1' }], hp_booking_events: [{ site_id: 's1', appointment_id: ID, revision: 1, snapshot }, { site_id: 's1', appointment_id: ID, revision: 2, snapshot: { via: 'web' } }] });
async function go(o: { snapshot?: Row; a?: Row; kind?: SmsKind; answer?: string; fail?: number | 'net' } = {}) {
  const sent: Row[] = [], larubot = { sms: async (cid: string, q: Row) => { sent.push({ cid, ...q }); if (o.fail === 'net') throw new Error('fetch failed'); if (o.fail) throw new LarubotApiError(o.fail === 403 ? 'sms_not_allowed' : 'x', o.fail as number); return { status: o.answer ?? 'sent' }; } };
  const r = await smsNotice(db(o.snapshot ?? { via: 'call', ref: 'call:abc' }) as never, 's1', { ...who, ...o.a } as never, o.kind ?? 'changed', { larubot: larubot as never }); return { r, sent };
}
beforeEach(() => forgetCalendars());

test('電話で受けた、メールの無い方だけ：通話の番号・日時・メニュー・担当・確かめのリンクを渡す', async () => {
  await withEnv(env, async () => {
    const { r, sent } = await go(); assert.equal(r, 'done'); assert.deepEqual({ ...sent[0], url: '' }, { cid: 'cmp-1', ref: 'call:abc', kind: 'changed', when: '2027-01-06T14:00:00+09:00', service: 'カット', staff: '佐藤', url: '' }); assert.match(String(sent[0].url), /^https:\/\/laruvisona\.jp\/y\/[A-Za-z0-9_-]{34}$/);
    for (const [name, o] of [['メールのある方', { a: { email: 'a@example.com' } }], ['電話番号の無い方', { a: { phone: '' } }], ['チャットからの予約', { snapshot: { via: 'chat', ref: 'conv:1' } }], ['お店が入れた予約', { snapshot: {} }], ['通話の番号が無い', { snapshot: { via: 'call' } }]] as Array<[string, Parameters<typeof go>[0]]>) { const x = await go(o); assert.deepEqual([x.r, x.sent.length], ['none', 0], name); }
  });
});
test('送れない決まりの方・送れたか分からないときは、もう頼まない。larubot が止まっているときだけ、あとでもう一度', async () => {
  await withEnv(env, async () => {
    for (const [o, want] of [[{ fail: 403 }, 'done'], [{ fail: 400 }, 'done'], [{ answer: 'unknown' }, 'done'], [{ answer: 'already' }, 'done'], [{ fail: 503 }, 'later'], [{ fail: 429 }, 'later'], [{ fail: 'net' }, 'later']] as Array<[Parameters<typeof go>[0], string]>) assert.equal((await go(o)).r, want, JSON.stringify(o));
  });
});
test('つなぎ込み：日時の変更と取り消しは、お知らせのあとで。前の日の 1 回だけ（2 時間前には送らない）。いまは頼めないときは、済みにしない', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('lib/scheduling/notify.ts'), /else if \(action === "reschedule" \|\| action === "cancel"\) \{[\s\S]{0,200}smsNotice\(db, siteId, a, action === "cancel" \? "cancelled" : "changed"\)\) === "later"\) return false;/);
  assert.match(src('app/api/cron/booking-reminders/route.ts'), /row\.kind==='24h'\?/); assert.match(src('app/api/cron/booking-reminders/route.ts'), /ok=told!=='later'/);
});
