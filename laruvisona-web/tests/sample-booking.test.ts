import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answerSampleBooking, type SampleAppointment, type SampleBooking, type Shelf } from '../lib/samples/booking.ts';
import { SAMPLES, samplePost, sampleView } from '../lib/samples/index.ts';
import { SAMPLE_RESERVE, samplePathInside, samplePathPublic } from '../lib/samples/paths.ts';
import { SAMPLE_API_HOOK, SAMPLE_STUB_JS } from '../lib/samples/stub.ts';
import { parseSchedule } from '../lib/scheduling/config.ts';

/* 見本のお店の予約（laruhp.com/demo/yuian/reserve。lib/samples/booking.ts）。2026-12-28 */
const salon = SAMPLES.find((s) => s.slug === 'yuian')!.booking as SampleBooking;
const NOW = Date.parse('2027-01-13T09:00:00+09:00');   // 水曜の朝
const TOKEN = 'a'.repeat(64);
function shop(now = NOW) {
  let kept: ReturnType<Shelf['read']> = [];
  const shelf: Shelf = { read: () => structuredClone(kept), write: (list) => { kept = structuredClone(list); } };
  const get = (q: Record<string, string>) => answerSampleBooking(salon, shelf, new URL(`https://x/api/hp/scheduling?${new URLSearchParams(q)}`), {}, now);
  const post = (body: object, token?: string) => answerSampleBooking(salon, shelf, new URL('https://x/api/hp/scheduling'), { method: 'POST', body, token }, now);
  return { get, post, days: (q: Record<string, string>) => get(q).body.days as Array<{ day: string; state: string; slots: Array<{ startsAt: string; endsAt: string }> }>, count: () => kept.length };
}
const me = { name: '山田 花子', email: 'hanako@example.com', phone: '' };

test('予約のページがある見本と、中身がそろっている。住所も通る。見本の「空き時間を見て予約する」は、見本の予約のページへ', () => {
  assert.deepEqual(SAMPLES.filter((s) => s.booking).map((s) => s.slug), [...SAMPLE_RESERVE]);
  assert.equal(samplePathInside('/demo/yuian/reserve'), '/hp-sample/yuian/reserve'); assert.equal(samplePathPublic('/hp-sample/yuian/reserve'), '/demo/yuian/reserve'); assert.equal(samplePathInside('/demo/ryokan/reserve'), null);
  for (const s of SAMPLES.filter((x) => x.booking)) {
    const html = sampleView(s, { page: 'yoyaku', base: '/demo/yuian' })!.html;
    assert.match(html, /href="\/demo\/yuian\/reserve"[^>]*>[^<]*空き時間を見て予約する/); assert.doesNotMatch(html, /href="#booking" class="lhp-sticky-cta-btn"/);
    // スマホの下の「予約する」も、どのページ・記事からでも、見本の予約のページへ
    for (const x of [html, sampleView(s, { page: 'menu', base: '/demo/yuian' })!.html, samplePost(s, { id: 'ame', base: '/demo/yuian' })!.bar!]) assert.match(x, /data-bar="booking" href="\/demo\/yuian\/reserve"/);
    assert.match(samplePost(s, { id: 'ame', base: '/demo/yuian' })!.bar!, /data-bar="contact" href="\/demo\/yuian\/yoyaku#contact"/);
  }
});
test('見本の予約の中身は、お店の予約の設定としても正しい（本物の決まりに通る）。担当の人・お休み・料金は、サイトの文とそろっている', () => {
  const people = salon.staff.map((p) => ({ id: p.id, name: p.name, daysOff: [], weekly: salon.weekly.map((o, d) => (!o || p.off.includes(d) ? [] : [{ start: o[0], end: o[1] }])) }));
  assert.doesNotThrow(() => parseSchedule({ enabled: true, paymentMode: 'onsite', weekly: salon.weekly.map((o) => (o ? [{ start: o[0], end: o[1] }] : [])), daysOff: [], step: salon.step, leadMinutes: salon.leadMinutes, advanceDays: salon.advanceDays, cancelHours: salon.cancelHours, resources: [], staff: people, services: salon.services }));
  const site = JSON.stringify(SAMPLES.find((s) => s.slug === 'yuian')!.pages);
  for (const p of salon.staff) assert.ok(site.includes(p.name), p.name);
  for (const s of salon.services) assert.ok(site.includes(s.price.toLocaleString('ja-JP')), `${s.name} ${s.price}`);
  assert.equal(salon.weekly[2], null, '火曜はお休み');
});
test('空き：同じ日・同じ人なら、いつも同じ。お休み・過ぎた日・期間の外が分かる。どの週にも、空いている日がある', () => {
  const x = shop(), cut = salon.services[0].id, week = (from: string) => x.days({ from, days: '7', serviceId: cut, staffId: '' });
  assert.deepEqual(week('2027-01-13'), week('2027-01-13')); assert.equal(week('2027-01-13').find((d) => d.day === '2027-01-19')!.state, 'closed', '火曜');
  assert.deepEqual(week('2027-01-11').slice(0, 2).map((d) => d.state), ['out', 'out'], '過ぎた日');
  for (let n = 0; n < 6; n++) { const from = new Date(Date.parse('2027-01-13T00:00:00Z') + n * 7 * 86_400_000).toISOString().slice(0, 10); assert.ok(week(from).filter((d) => d.slots.length).length >= 4, `${from} の週に、空いている日が少ない`); }
  const today = week('2027-01-13')[0].slots; assert.ok(today.every((s) => Date.parse(s.startsAt) >= NOW + salon.leadMinutes * 60_000), '直前の時間は、受けない');
  const far = x.get({ from: '2027-12-01', days: '7', serviceId: cut, staffId: '' }).body; assert.ok((far.days as Array<{ state: string }>).every((d) => d.state === 'out')); assert.equal(far.nextDay, null);
});
test('予約 → 同じ時間は埋まる → 時間を変える → 取り消す → また空く。ほかの人の札では、見られない', () => {
  const x = shop(), service = salon.services[0], staffId = salon.staff[0].id, ask = { from: '2027-01-14', days: '7', serviceId: service.id, staffId };
  const day = x.days(ask).find((d) => d.slots.length >= 2)!, [first] = day.slots, last = day.slots[day.slots.length - 1], has = (at: string) => x.days(ask).some((d) => d.slots.some((s) => s.startsAt === at));
  assert.equal(x.post({ action: 'reserve', ...me, email: 'ちがう', serviceId: service.id, staffId, startsAt: first.startsAt }).status, 400);
  const made = x.post({ action: 'reserve', ...me, serviceId: service.id, staffId, startsAt: first.startsAt, clientKey: 'k', token: TOKEN }), a = made.body.appointment as SampleAppointment;
  assert.equal(made.status, 200); assert.deepEqual([a.status, a.service_name, a.price, a.starts_at, a.ends_at, a.name, a.payment_status], ['confirmed', service.name, service.price, first.startsAt, first.endsAt, me.name, 'onsite']); assert.equal(has(first.startsAt), false, '埋まっていない');
  assert.equal(x.post({ action: 'reserve', ...me, serviceId: service.id, staffId, startsAt: first.startsAt, clientKey: 'k2', token: 'b'.repeat(64) }).status, 409); assert.equal(x.count(), 1);
  assert.equal(x.post({ action: 'lookup', id: a.id }, 'b'.repeat(64)).status, 404); assert.equal((x.post({ action: 'lookup', id: a.id }, TOKEN).body.appointment as SampleAppointment).id, a.id);
  assert.equal((x.post({ action: 'recover', clientKey: 'k', token: TOKEN }).body.appointment as SampleAppointment).id, a.id); assert.deepEqual(x.post({ action: 'recover', clientKey: 'k', token: 'c' }).body, {});
  const moved = x.post({ action: 'reschedule', id: a.id, startsAt: last.startsAt, staffId, revision: 1 }, TOKEN).body.appointment as SampleAppointment;
  assert.deepEqual([moved.starts_at, moved.revision, moved.status], [last.startsAt, 2, 'confirmed']);
  const off = x.post({ action: 'cancel', id: a.id, revision: 2 }, TOKEN).body.appointment as SampleAppointment; assert.equal(off.status, 'canceled'); assert.ok(has(first.startsAt) && has(last.startsAt), '取り消したあとは、また空く');
});
test('見本では、予約の問い合わせはサーバーへ行かない（その画面の中で答える）。画面は、お客さまのサイトの予約のページと同じ部品', async () => {
  const calls: string[] = [], asked: string[] = [];
  const win: Record<string, unknown> = { fetch: (u: string) => { calls.push(u); return Promise.resolve('real'); }, dispatchEvent: () => true, [SAMPLE_API_HOOK]: (to: URL) => { asked.push(to.pathname); return to.pathname === '/api/hp/scheduling' ? Promise.resolve('見本') : null; } };
  new Function('window', 'location', 'setTimeout', 'document', SAMPLE_STUB_JS)(win, new URL('https://laruhp.com/demo/yuian/reserve'), (f: () => void) => f(), { addEventListener: () => {} });
  const f = win.fetch as (u: string, o?: object) => Promise<unknown>;
  assert.equal(await f('/api/hp/scheduling?siteId=x'), '見本'); assert.equal(await f('/api/hp/scheduling', { method: 'POST', body: '{}' }), '見本'); assert.deepEqual(calls, []); assert.ok(asked.length >= 2);
  const page = fs.readFileSync(new URL('../components/laruhp/SampleReserve.tsx', import.meta.url), 'utf8'); assert.match(page, /from '@\/components\/scheduling\/PublicBooking'/); assert.match(page, /sessionStorage/); assert.doesNotMatch(page, /localStorage/);
});
