import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ServiceCallError, verifyServiceToken } from '../lib/laru-auth/service-call.ts';
import type { JwtParts } from '../lib/laru-auth/jwt.ts';
import { BookingFail, bookByAi, bookingHome, bookingInfo, changeByAi, clientKeyOf, findBookings, jstIso, openSlots, type BookingHome } from '../lib/scheduling/ai-booking.ts';
import { defaultSchedule, jstDay, monthRange, uuidPattern, viaText } from '../lib/scheduling/config.ts';
import { ownerBookingMail, shopOf } from '../lib/scheduling/mail.ts';

/* AI の電話とチャットからの予約（larubot への文書 034）。DB を通す確かめは tools/isolated/v2/ai-booking-check.mjs。2026-12-28 */
const NOW = Date.parse('2027-01-05T00:00:00Z'), t = NOW / 1000;
const good = { iss: 'https://larubot.tokyo', aud: 'https://laruvisona.jp', scope: 'hp.booking', cid: 'cmp_a', iat: t, exp: t + 300, jti: 'j1' };
const verify = (payload: Record<string, unknown>, o: { typ?: string; keys?: () => Promise<JwtParts>; scope?: string; cid?: string } = {}) => verifyServiceToken('a.b.c', {
  issuer: 'https://larubot.tokyo', audience: 'https://laruvisona.jp', scope: o.scope ?? 'hp.booking', cid: o.cid ?? 'cmp_a', now: NOW, keys: (o.keys ?? (async () => ({ header: { typ: o.typ ?? 'JWT', alg: 'ES256' }, payload }) as unknown as JwtParts)) as never,
});
const why = async (p: Promise<unknown>) => { try { await p; } catch (e) { assert.ok(e instanceof ServiceCallError, String(e)); return [e.status, e.code]; } return 'ok'; };

test('名乗り：larubot の鍵・この口の宛先・この会社・5 分まで。人の札と知らせは通さない', async () => {
  assert.deepEqual(await verify(good), { cid: 'cmp_a', jti: 'j1' }); assert.equal(await why(verify({ ...good, aud: ['x', 'https://laruvisona.jp'], scope: 'other hp.booking' })), 'ok');
  for (const [p, want] of [[{ iss: 'https://evil.example' }, [401, 'invalid_token']], [{ aud: 'laru-hp' }, [401, 'invalid_audience']], [{ exp: t + 3600 }, [401, 'invalid_token']], [{ iat: t - 1000, exp: t - 700 }, [401, 'token_expired']], [{ iat: t + 600, exp: t + 900 }, [401, 'invalid_token']],
    [{ jti: '' }, [401, 'invalid_token']], [{ scope: 'hp.booking.read' }, [403, 'insufficient_scope']], [{ scope: undefined }, [403, 'insufficient_scope']], [{ cid: 'cmp_b' }, [403, 'company_mismatch']], [{ exp: undefined }, [401, 'invalid_token']]] as const) assert.deepEqual(await why(verify({ ...good, ...p })), want, JSON.stringify(p));
  for (const typ of ['at+jwt', 'secevent+jwt', 'application/at+jwt']) assert.deepEqual(await why(verify(good, { typ })), [401, 'invalid_token'], typ);
  assert.deepEqual(await why(verify(good, { keys: async () => { throw new Error('jwks_unavailable'); } })), [503, 'keys_unavailable']); assert.deepEqual(await why(verify(good, { keys: async () => { throw new Error('jwt_signature_invalid'); } })), [401, 'invalid_token']);
});

const SITE = '11111111-1111-4111-8111-111111111111', site = { id: SITE, name: '結い庵', slug: 'yuian', custom_domain: null, published: true };
const home = (o: { open?: boolean; prepay?: boolean } = {}): BookingHome => { const config = { ...defaultSchedule(), enabled: true, ...(o.prepay ? { paymentMode: 'prepay' as const } : {}) }; if (o.prepay) config.services = config.services.map((s) => ({ ...s, price: 5500 })); return { site, config, version: 3, open: o.open ?? true }; };
/** 呼ばれたことを控える DB。rows：表ごとの答え・rpc：関数の答え */
function db(o: { rows?: Record<string, unknown[]>; rpc?: (name: string, a: Record<string, unknown>) => { data?: unknown; error?: { message?: string; code?: string } } } = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const q = (table: string) => { const x: Record<string, unknown> = {}; const end = { data: o.rows?.[table] ?? [], error: null }; for (const k of ['select', 'eq', 'neq', 'in', 'gte', 'lt', 'order', 'limit', 'update', 'delete']) x[k] = () => x; x.maybeSingle = async () => ({ data: (o.rows?.[table] ?? [])[0] ?? null, error: null }); x.then = (f: (v: unknown) => unknown) => Promise.resolve(end).then(f); return x; };
  return { calls, db: { from: q, rpc: async (name: string, a: Record<string, unknown>) => { calls.push([name, a]); return { data: null, error: null, ...(o.rpc?.(name, a) ?? {}) }; } } as unknown as Pick<SupabaseClient, 'from' | 'rpc'> };
}
const failed = async (p: Promise<unknown>) => { try { await p; } catch (e) { assert.ok(e instanceof BookingFail, String(e)); return e; } throw new Error('断られなかった'); };
const ask = { ref: 'call:1', service: 'service-1', start: '2027-01-06T10:00:00+09:00', staff: null, name: '山田 花子', phone: '090-0000-0000', email: null, via: 'call' };

test('受けているか：用意していない・休んでいる・受けている。お店のことは、larubot が読める名前で', async () => {
  assert.deepEqual(bookingInfo(null), { state: 'not_set' }); assert.equal(bookingInfo(home({ open: false })).state, 'off');
  const i = bookingInfo(home()) as { state: string; services: unknown[]; lead_minutes: number; cancel_hours: number; url: string }; assert.equal(i.state, 'ok'); assert.deepEqual(i.services, [{ id: 'service-1', name: '相談・カウンセリング', minutes: 60, price: 0, staff: ['staff-1'] }]); assert.deepEqual([i.lead_minutes, i.cancel_hours], [120, 24]); assert.match(i.url, /yuian/);
  assert.equal(((bookingInfo(home({ prepay: true })) as { services: Array<{ prepay?: boolean }> }).services[0]).prepay, true);
  // サイトが 2 つあるときは、受けているほう
  const two = db({ rows: { sites: [{ ...site, id: '22222222-2222-4222-8222-222222222222', published: false }, site], hp_booking_calendars: [{ site_id: '22222222-2222-4222-8222-222222222222', config: { ...defaultSchedule(), enabled: true }, version: 1 }, { site_id: SITE, config: { ...defaultSchedule(), enabled: true }, version: 2 }] } });
  assert.equal((await bookingHome(two.db, 'cmp_a'))?.site.id, SITE); assert.equal(await bookingHome(db({ rows: { sites: [] } }).db, 'cmp_a'), null); assert.equal((await failed(bookingHome(db().db, 'cmp_a', 'x'))).code, 'invalid');
});
test('入れる：形の確かめは、項目の名前つきで断る。前払い・休み・用意していない', async () => {
  for (const [p, field] of [[{ ref: '' }, 'ref'], [{ ref: 'あ' }, 'ref'], [{ via: 'web' }, 'via'], [{ service: 'nai' }, 'service'], [{ staff: 'nai' }, 'staff'], [{ start: '2027-01-06 10:00' }, 'start'], [{ start: '2027-01-06T10:00:00' }, 'start'], [{ name: ' ' }, 'name'], [{ phone: '110' }, 'phone'], [{ phone: '', email: '' }, 'phone'], [{ email: 'x' }, 'email']] as const) {
    const x = db(), e = await failed(bookByAi(x.db, home(), { ...ask, ...p })); assert.deepEqual([e.status, e.code, e.extra.field], [400, 'invalid', field], JSON.stringify(p)); assert.equal(x.calls.length, 0, '予約の関数を呼ばない');
  }
  assert.equal((await failed(bookByAi(db().db, null, ask))).code, 'not_set'); assert.equal((await failed(bookByAi(db().db, home({ open: false }), ask))).code, 'off');
  const pre = await failed(bookByAi(db().db, home({ prepay: true }), ask)); assert.equal(pre.code, 'prepay'); assert.match(String(pre.extra.url), /^https?:/);
});
test('入れる：お客さまの予約と同じ関数を呼ぶ。埋まっていたら、近い空きを 3 つ', async () => {
  const row = { id: 'a1', status: 'confirmed', revision: 1, service_id: 'service-1', service_name: '相談', staff_id: 'staff-1', staff_name: '担当', starts_at: '2027-01-06T01:00:00Z', ends_at: '2027-01-06T02:00:00Z', price: 0, name: '山田 花子', phone: '090-0000-0000', email: '' };
  const x = db({ rpc: () => ({ data: row }) }), r = await bookByAi(x.db, home(), ask); assert.deepEqual([r.id, r.replayed, r.appointment.start, r.appointment.end, r.appointment.via, r.appointment.email], ['a1', false, '2027-01-06T10:00:00+09:00', '2027-01-06T11:00:00+09:00', 'call', null]);
  const [name, a] = x.calls[0] as [string, { p_input: Record<string, unknown>; p_site: string }]; assert.equal(name, 'hp_schedule_book'); assert.deepEqual([a.p_input.startsAt, a.p_input.staffId, a.p_input.configVersion, a.p_input.email], ['2027-01-06T01:00:00.000Z', '', 3, '']); assert.equal(a.p_input.clientKey, clientKeyOf(SITE, 'call:1'));
  const slot = (h: number) => ({ starts_at: `2027-01-06T0${h}:00:00Z`, ends_at: `2027-01-06T0${h}:30:00Z` });
  const y = db({ rpc: (n) => (n === 'hp_schedule_book' ? { error: { message: 'slot_taken' } } : { data: [slot(0), slot(2), slot(3), slot(6)] }) }), e = await failed(bookByAi(y.db, home(), ask));
  assert.deepEqual([e.status, e.code], [409, 'taken']); assert.deepEqual((e.extra.slots as Array<{ start: string }>).map((s) => s.start.slice(11, 16)), ['09:00', '11:00', '12:00']);
});
test('同じ ref：同じ中身なら同じ予約・違う中身なら断る。番号は、いつも同じ uuid', async () => {
  const key = clientKeyOf(SITE, 'call:1'); assert.match(key, uuidPattern); assert.equal(key, clientKeyOf(SITE, 'call:1')); assert.notEqual(key, clientKeyOf(SITE, 'call:2')); assert.notEqual(key, clientKeyOf('22222222-2222-4222-8222-222222222222', 'call:1'));
  let hash = ''; const first = db({ rpc: (_n, a) => { hash = String(a.p_request_hash); return { data: { id: 'a1', status: 'confirmed', revision: 1, starts_at: '2027-01-06T01:00:00Z', ends_at: '2027-01-06T02:00:00Z' } }; } }); await bookByAi(first.db, home(), ask);
  const had = db({ rows: { hp_appointments: [{ id: 'a1', status: 'confirmed', revision: 1, starts_at: '2027-01-06T01:00:00Z', ends_at: '2027-01-06T02:00:00Z', request_hash: hash }] } });
  const again = await bookByAi(had.db, home(), { ...ask, phone: '09000000000' }); assert.deepEqual([again.id, again.replayed], ['a1', true], '電話番号の書き方だけの違いは、同じ'); assert.equal(had.calls.length, 0); assert.equal((await failed(bookByAi(had.db, home(), { ...ask, name: '別の人' }))).code, 'ref_used');
});
test('変える・取り消す：片方だけ・期限のあとと前払いは、お店の人へ。二度目の取り消しは、そのまま返す', async () => {
  const id = '33333333-3333-4333-8333-333333333333', far = new Date(Date.now() + 5 * 86_400_000).toISOString(), row = (o: object = {}) => ({ id, status: 'confirmed', revision: 2, service_id: 'service-1', service_name: '相談', staff_id: 'staff-1', staff_name: '担当', starts_at: far, ends_at: far, price: 0, name: '山田', phone: '09000000000', email: '', payment_status: 'onsite', ...o });
  const with_ = (o: object = {}, rpc?: Parameters<typeof db>[0] extends infer P ? P extends { rpc?: infer R } ? R : never : never) => db({ rows: { hp_appointments: [row(o)] }, ...(rpc ? { rpc } : {}) });
  assert.equal((await failed(changeByAi(with_().db, home(), 'cmp_a', id, {}))).code, 'invalid'); assert.equal((await failed(changeByAi(with_().db, home(), 'cmp_a', id, { cancel: true, start: far }))).code, 'invalid'); assert.equal((await failed(changeByAi(with_().db, home(), 'cmp_a', 'x', { cancel: true }))).status, 404);
  assert.equal((await failed(changeByAi(with_({ payment_status: 'paid' }).db, home(), 'cmp_a', id, { cancel: true }))).code, 'prepay'); assert.equal((await failed(changeByAi(with_({ starts_at: new Date(Date.now() + 3_600_000).toISOString() }).db, home(), 'cmp_a', id, { cancel: true }))).code, 'closed');
  const gone = with_({ status: 'canceled' }); assert.equal((await changeByAi(gone.db, home(), 'cmp_a', id, { cancel: true })).appointment.status, 'canceled'); assert.equal(gone.calls.length, 0); assert.equal((await failed(changeByAi(gone.db, home(), 'cmp_a', id, { start: far }))).code, 'canceled');
  const move = with_({}, (_n, a) => ({ data: row({ revision: 3, starts_at: a.p_start as string }) })); await changeByAi(move.db, home(), 'cmp_a', id, { start: far }); assert.deepEqual([move.calls[0][1].p_company, move.calls[0][1].p_staff, move.calls[0][1].p_revision, move.calls[0][1].p_action], ['cmp_a', 'staff-1', 2, 'reschedule']);
  await changeByAi(move.db, home(), 'cmp_a', id, { start: far, staff: 'any' }); assert.equal(move.calls[1][1].p_staff, '');
});
test('さがす：電話番号は、書き方が違っても同じ人。期間は 31 日まで。空きは 14 日まで', async () => {
  const rows = ['090-1234-5678', '０９０１２３４５６７８', '+81 90-1234-5678', '080-1234-5678'].map((phone, i) => ({ id: `a${i}`, status: 'confirmed', revision: 1, starts_at: '2027-01-06T01:00:00Z', ends_at: '2027-01-06T02:00:00Z', phone }));
  assert.deepEqual((await findBookings(db({ rows: { hp_appointments: rows } }).db, home(), { phone: '09012345678' })).items.map((x) => x.id), ['a0', 'a1', 'a2']); assert.deepEqual(await findBookings(db().db, null, {}), { items: [] });
  assert.equal((await failed(findBookings(db().db, home(), { from: '2027-01-01', to: '2027-03-01' }))).code, 'invalid'); assert.equal((await failed(findBookings(db().db, home(), { phone: '119' }))).code, 'invalid');
  for (const days of [0, 15, 1.5, 'x']) assert.equal((await failed(openSlots(db().db, home(), { service: 'service-1', days }))).code, 'invalid'); assert.deepEqual(await openSlots(db().db, home({ open: false }), { service: 'service-1' }), { slots: [], next_open_day: null });
});
test('画面とメール：「AI の電話」で受けたと分かる。サイトからの予約には書かない', () => {
  assert.deepEqual(['call', 'chat', 'web', 'shop', undefined].map(viaText), ['AI の電話', 'AI のチャット', '', '', '']); assert.equal(jstIso('2027-01-06T01:00:00Z'), '2027-01-06T10:00:00+09:00');
  const b = { id: 'a1', name: '山田', email: '', phone: '09000000000', service_name: '相談', staff_name: '担当', starts_at: '2027-01-06T01:00:00Z' }, shop = shopOf({ ...site, settings_json: {} } as never);
  const m = ownerBookingMail({ ...b, via: 'call' }, 'created', shop); assert.match(m.text, /AI の電話で、新しい予約が入りました。/); assert.match(m.text, /受けた所/); assert.doesNotMatch(ownerBookingMail(b, 'created', shop).text, /受けた所|AI の/);
});
test('月ごとの予約の数：月の終わりの日まで入る（前の月が短い 12 月・3 月なども）', () => {
  for (let m = 1; m <= 12; m++) { const month = `2027-${String(m).padStart(2, '0')}`, [from, to] = monthRange(month), last = new Date(Date.UTC(2027, m, 0)).toISOString().slice(0, 10); assert.equal(jstDay(from), `${month}-01`); assert.equal(jstDay(new Date(to.getTime() - 1)), last, month); assert.notEqual(jstDay(to).slice(0, 7), month); }
  assert.equal(monthRange('2026-12')[1].toISOString(), '2026-12-31T15:00:00.000Z');
});
