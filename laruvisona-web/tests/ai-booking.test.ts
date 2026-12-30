import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ServiceCallError, verifyServiceToken } from '../lib/laru-auth/service-call.ts';
import type { JwtParts } from '../lib/laru-auth/jwt.ts';
import { BookingFail, bookByAi, bookingHome, bookingInfo, changeByAi, clientKeyOf, findBookings, isHeldName, jstIso, lateSay, openSlots, type BookingHome } from '../lib/scheduling/ai-booking.ts';
import { whyNone } from '../lib/scheduling/open-day.ts';
import { manageUrl, readShortToken, shortToken } from '../lib/scheduling/short-link.ts';
import { defaultSchedule, jstDay, monthRange, parseSchedule, uuidPattern, viaText } from '../lib/scheduling/config.ts';
import { customerBookingMail, ownerBookingMail, shopOf } from '../lib/scheduling/mail.ts';
import { applyPreset } from '../lib/scheduling/seats.ts';
import { forgetSeatsReady } from '../lib/scheduling/seats-ready.ts';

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
  for (const days of [0, 15, 1.5, 'x']) assert.equal((await failed(openSlots(db().db, home(), { service: 'service-1', days }))).code, 'invalid'); assert.deepEqual(await openSlots(db().db, home({ open: false }), { service: 'service-1' }), { slots: [], days: [], next_open_day: null });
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

/* larubot「Web の返事 20・21」で頼まれた分：読み・理由・決まり・番号でさがす・あとからお名前・短い URL。2026-12-28 */
const KEYED = (f: () => void | Promise<void>) => async () => { const was = process.env.BOOKING_LINK_SECRET; process.env.BOOKING_LINK_SECRET = 'test-only-secret-for-short-links-0123456789'; try { await f(); } finally { if (was === undefined) delete process.env.BOOKING_LINK_SECRET; else process.env.BOOKING_LINK_SECRET = was; } };
/** 書き込みの中身も控える DB。table → 行 */
function store(tables: Record<string, Record<string, unknown>[]>, rpc?: (name: string, a: Record<string, unknown>) => { data?: unknown; error?: { message?: string; code?: string } }) {
  const writes: Array<{ table: string; set: Record<string, unknown>; where: Record<string, unknown> }> = [], calls: Array<[string, Record<string, unknown>]> = [];
  const from = (table: string) => {
    const where: Record<string, unknown> = {}; let set: Record<string, unknown> | null = null; const x: Record<string, unknown> = {};
    const rows = () => (tables[table] ?? []).filter((r) => Object.entries(where).every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v)));
    const run = () => { if (set) { writes.push({ table, set, where: { ...where } }); for (const r of rows()) Object.assign(r, set); } return rows().map((r) => ({ ...r, ...(r.snapshot ? { ref: (r.snapshot as { ref?: string }).ref ?? null, answers: (r.snapshot as { answers?: unknown }).answers ?? null } : {}) })); };
    for (const k of ['select', 'order', 'limit', 'neq', 'gte', 'lt']) x[k] = () => x;
    x.eq = (k: string, v: unknown) => { where[k] = v; return x; }; x.in = (k: string, v: unknown[]) => { if (k !== 'status') where[k] = v; return x; }; x.update = (v: Record<string, unknown>) => { set = v; return x; };
    x.maybeSingle = async () => ({ data: run()[0] ?? null, error: null }); x.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(f); return x;
  };
  return { writes, calls, tables, db: { from, rpc: async (name: string, a: Record<string, unknown>) => { calls.push([name, a]); return { data: null, error: null, ...(rpc?.(name, a) ?? {}) }; } } as unknown as Pick<SupabaseClient, 'from' | 'rpc'> };
}
const ID = '33333333-3333-4333-8333-333333333333';
const booked = (o: object = {}) => ({ id: ID, site_id: SITE, status: 'confirmed', revision: 1, service_id: 'service-1', service_name: '相談', staff_id: 'staff-1', staff_name: '担当', starts_at: new Date(Date.now() + 5 * 86_400_000).toISOString(), ends_at: new Date(Date.now() + 5 * 86_400_000 + 3_600_000).toISOString(), price: 0, name: 'お電話のお客様', phone: '09000000000', email: '', payment_status: 'onsite', via: 'call', ...o });
const event = (o: object = {}) => ({ id: 'e1', site_id: SITE, appointment_id: ID, revision: 1, action: 'created', notified: false, snapshot: { id: ID, name: 'お電話のお客様', email: '', via: 'call', ref: 'call:1' }, ...o });

test('読み：ひらがなとカタカナだけ。larubot に渡し、公開のページには出さない。決めていない設定は、前と同じ中身のまま', () => {
  const c = defaultSchedule(), same = parseSchedule(c); assert.deepEqual(same, c);
  const k = parseSchedule({ ...c, staff: [{ ...c.staff[0], kana: ' ゆい　はなこ ' }], services: [{ ...c.services[0], kana: 'カット・カラー' }], afterCancel: 'fee', cancelNote: '当日は\n全額です。' });
  assert.equal(k.staff[0].kana, 'ゆい はなこ'); assert.equal(k.services[0].kana, 'カット・カラー'); assert.equal(k.cancelNote, '当日は 全額です。');
  for (const kana of ['結い', 'yui', 'ゆい1', 'あ'.repeat(81)]) assert.throws(() => parseSchedule({ ...c, staff: [{ ...c.staff[0], kana }] }), /ひらがなかカタカナ/, kana);
  assert.throws(() => parseSchedule({ ...c, afterCancel: 'x' }), /取り消しの扱い/); assert.throws(() => parseSchedule({ ...c, cancelNote: 'あ'.repeat(201) }), /200文字/);
  assert.equal('kana' in parseSchedule({ ...c, staff: [{ ...c.staff[0], kana: ' ' }] }).staff[0], false);
  const i = bookingInfo({ ...home(), config: k }) as { services: Array<{ kana?: string }>; staff: Array<{ kana?: string }>; after_cancel: string; cancel_note: string | null };
  assert.deepEqual([i.services[0].kana, i.staff[0].kana, i.after_cancel, i.cancel_note], ['カット・カラー', 'ゆい はなこ', 'fee', '当日は 全額です。']);
  const plain = bookingInfo(home()) as Record<string, unknown>; assert.deepEqual([plain.after_cancel, plain.cancel_note], ['call', null]);
});
test('空きの無い日の理由：お休み・締め切り・満席・まだ先', () => {
  // 2027-01-06（水）10:00 日本時間。営業 9:00〜18:00（日曜は休み）・60 分＋片付け 15 分・2 時間前まで・60 日先まで
  const c = defaultSchedule(), now = new Date('2027-01-06T01:00:00Z'), why = (day: string, x = c, at = now) => whyNone(x, 'service-1', '', day, at);
  assert.equal(why('2027-01-10'), 'closed', '日曜'); assert.equal(why('2027-01-07', { ...c, daysOff: ['2027-01-07'] }), 'closed', '日を決めた休み'); assert.equal(why('2027-01-07', { ...c, staff: [{ ...c.staff[0], daysOff: ['2027-01-07'] }] }), 'closed', '担当者が全員休み');
  assert.equal(why('2027-01-06'), 'full', '16:45 まで取れるはずなのに無い'); assert.equal(why('2027-01-06', c, new Date('2027-01-06T05:46:00Z')), 'too_soon', '14:46 には、いちばん遅い 16:45 が 2 時間前を切っている'); assert.equal(why('2027-01-06', c, new Date('2027-01-06T05:44:00Z')), 'full');
  assert.equal(why('2027-03-07'), 'closed', 'ちょうど 60 日先は日曜'); assert.equal(why('2027-03-08'), 'too_far'); assert.equal(why('2027-01-05'), 'too_soon', '過ぎた日');
  assert.equal(why('2027-01-07', { ...c, services: [{ ...c.services[0], duration: 480, buffer: 180 }] }), 'closed', 'メニューの時間が、開いている時間に入らない'); assert.equal(whyNone(c, 'nai', '', '2027-01-07', now), 'closed');
});
test('短い URL：60 字まで・番号に戻せる・1 字でも違えば開かない。鍵が無ければ作らない', KEYED(() => {
  const t = shortToken(ID); assert.equal(t.length, 34); assert.ok(`https://laruvisona.jp/y/${t}`.length <= 60); assert.match(manageUrl(ID), /\/y\/[A-Za-z0-9_-]{34}$/); assert.equal(readShortToken(t), ID);
  for (let i = 0; i < t.length; i++) { const x = t.slice(0, i) + (t[i] === 'A' ? 'B' : 'A') + t.slice(i + 1); if (x !== t) assert.equal(readShortToken(x), null, String(i)); }
  assert.notEqual(shortToken('33333333-3333-4333-8333-333333333334').slice(22), t.slice(22)); for (const x of ['', 'x', `${t}A`, t.slice(1), ID]) assert.equal(readShortToken(x), null); assert.equal(shortToken('x'), '');
}));
test('答えの形：入れる・さがす・変えるの、どれも同じ。番号・変えるページ・お店の人が開く所', KEYED(async () => {
  const x = store({ hp_appointments: [booked({ name: '山田', client_key: clientKeyOf(SITE, 'call:1') })], hp_booking_events: [event()] });
  const byRef = (await findBookings(x.db, home(), { ref: 'call:1' })).items; assert.equal(byRef.length, 1); const a = byRef[0];
  assert.deepEqual([a.id, a.ref, a.status, a.via], [ID, 'call:1', 'booked', 'call']); assert.equal(readShortToken(String(a.manage_url).split('/y/')[1]), ID); assert.match(a.open_url, new RegExp(`/laruHP/booking/schedule\\?siteId=${SITE}&date=\\d{4}-\\d\\d-\\d\\d&id=${ID}$`));
  assert.deepEqual((await findBookings(x.db, home(), { ref: 'call:nai' })).items, []); assert.equal((await failed(findBookings(x.db, home(), { ref: 'だめ' }))).extra.field, 'ref');
  const byPhone = (await findBookings(x.db, home(), { phone: '090-0000-0000' })).items; assert.deepEqual(byPhone, byRef, '電話番号でさがしても、同じ形');
}));
test('仮のお名前で入った予約：お店への知らせは待つ。お名前が入ったら、控えも直す', async () => {
  for (const n of ['お電話のお客様', 'お客様', ' お電話のお客さま ']) assert.equal(isHeldName(n), true, n); for (const n of ['山田', 'お客様相談室', '']) assert.equal(isHeldName(n), false, n);
  const x = store({ hp_booking_events: [event({ snapshot: { id: ID } })] }, () => ({ data: booked() })), r = await bookByAi(x.db, home(), { ...ask, name: 'お電話のお客様' }); assert.equal(r.held, true);
  const w = x.writes.find((v) => v.table === 'hp_booking_events')!; assert.deepEqual([(w.set.snapshot as { ref: string }).ref, (w.set.snapshot as { via: string }).via], ['call:1', 'call']); const wait = (Date.parse(String(w.set.next_notification_at)) - Date.now()) / 60_000; assert.ok(wait > 9 && wait <= 10, String(wait));
  const y = store({ hp_booking_events: [event({ snapshot: { id: ID } })] }, () => ({ data: booked({ name: '山田 花子' }) })), named = await bookByAi(y.db, home(), ask); assert.equal(named.held, false); assert.equal('next_notification_at' in y.writes.find((v) => v.table === 'hp_booking_events')!.set, false, '名前が分かっていれば、待たない');
  const z = store({ hp_appointments: [booked()], hp_booking_events: [event()] }), done = await changeByAi(z.db, home(), 'cmp_a', ID, { name: '山田 花子', answers: { ご用件: '相談', 会社名: '' } });
  assert.deepEqual([done.appointment.name, done.revision, z.calls.length], ['山田 花子', 1, 0], '日時は変えない'); const snap = z.tables.hp_booking_events[0].snapshot as { name: string; answers: unknown; ref: string }; assert.deepEqual([snap.name, snap.answers, snap.ref], ['山田 花子', [{ label: 'ご用件', value: '相談' }], 'call:1']);
});
test('あとからメールを伺ったとき：お客さまへの確認を、出し直せる形にする。お店への知らせは、もう一度出さない', async () => {
  const x = store({ hp_appointments: [booked({ name: '山田' })], hp_booking_events: [event({ notified: true })] }); await changeByAi(x.db, home(), 'cmp_a', ID, { email: 'Hanako@Example.com' });
  const e = x.tables.hp_booking_events[0] as { notified: boolean; customer_notified: boolean; owner_notified?: boolean; snapshot: { email: string } }; assert.deepEqual([e.notified, e.customer_notified, e.owner_notified, e.snapshot.email], [false, false, undefined, 'hanako@example.com']);
  const y = store({ hp_appointments: [booked({ email: 'a@example.com' })], hp_booking_events: [event({ notified: true })] }); await changeByAi(y.db, home(), 'cmp_a', ID, { name: '鈴木' }); assert.equal(y.writes.some((w) => w.table === 'hp_booking_events'), false, 'もう出した知らせは、そのまま');
  for (const [b, field] of [[{ name: ' ' }, 'name'], [{ email: 'x' }, 'email'], [{ phone: '1' }, 'phone'], [{ phone: '', email: '' }, 'phone'], [{ answers: ['x'] }, 'answers'], [{ answers: { a: { b: 1 } } }, 'answers'], [{}, 'start']] as const) assert.equal((await failed(changeByAi(store({ hp_appointments: [booked()], hp_booking_events: [event()] }).db, home(), 'cmp_a', ID, b))).extra.field, field, JSON.stringify(b));
});
test('期限を過ぎた取り消し：お店の決まりを、そのまま読み上げられる文で。料金がかかる店だけ、承知のうえの取り消しを受ける', async () => {
  const c = defaultSchedule(); assert.equal(lateSay(c), '変更と取り消しは、開始の 24 時間前までです。お店の人が対応します。'); assert.equal(lateSay({ ...c, afterCancel: 'no' }), '変更と取り消しは、開始の 24 時間前までです。それより後は、お受けしていません。');
  assert.equal(lateSay({ ...c, afterCancel: 'fee', cancelNote: '当日は全額です。' }), '変更と取り消しは、開始の 24 時間前までです。それより後の取り消しには、料金がかかります。当日は全額です。'); assert.match(lateSay({ ...c, cancelHours: 0 }), /開始の時刻まで/);
  const soon = booked({ name: '山田', starts_at: new Date(Date.now() + 3_600_000).toISOString() }), at = (rule?: 'fee' | 'no') => ({ ...home(), config: { ...c, enabled: true, ...(rule ? { afterCancel: rule } : {}) } }), run = (rule: 'fee' | 'no' | undefined, body: object) => { const x = store({ hp_appointments: [{ ...soon }], hp_booking_events: [event(), event({ id: 'e2', revision: 2, action: 'cancel', snapshot: { id: ID } })] }, () => ({ data: { ...soon, status: 'canceled', revision: 2 } })); return { x, p: changeByAi(x.db, at(rule), 'cmp_a', ID, { cancel: true, ...body }) }; };
  for (const [rule, body] of [[undefined, { late: true }], ['no', { late: true }], ['fee', {}]] as const) { const e = await failed(run(rule, body).p); assert.deepEqual([e.status, e.code, e.extra.after_cancel], [409, 'closed', rule ?? 'call']); }
  const ok = run('fee', { late: true }); assert.equal((await ok.p).appointment.status, 'canceled'); assert.equal((ok.x.tables.hp_booking_events[1].snapshot as { late?: boolean }).late, true);
  assert.equal((await failed(changeByAi(store({ hp_appointments: [{ ...soon }], hp_booking_events: [event()] }).db, at('fee'), 'cmp_a', ID, { start: new Date(Date.now() + 9 * 86_400_000).toISOString(), late: true }))).code, 'closed', '日時の変更は、受けない');
});
test('メール：伺ったこと・期限を過ぎた取り消し・お店の決まり', () => {
  const b = { id: 'a1', name: '山田', email: 'a@example.com', phone: '09000000000', service_name: '相談', staff_name: '担当', starts_at: '2027-01-06T01:00:00Z', via: 'call', answers: [{ label: 'ご用件', value: '初めての\n相談' }, { label: 1, value: 2 }] }, shop = shopOf({ ...site, settings_json: {} } as never, { cancelHours: 24, afterCancel: 'fee', cancelNote: '当日は全額です。' });
  const own = ownerBookingMail(b, 'created', shop).text; assert.match(own, /ご用件/); assert.match(own, /初めての 相談/); assert.match(own, /[?&]id=a1/); assert.match(ownerBookingMail({ ...b, late: true }, 'cancel', shop).text, /期限（開始の 24 時間前）を過ぎてからです。/);
  const cus = customerBookingMail(b, 'created', shop).text; assert.match(cus, /期限を過ぎた取り消しには、料金がかかります。当日は全額です。/); assert.doesNotMatch(cus, /ご用件/); assert.doesNotMatch(customerBookingMail(b, 'created', shopOf({ ...site, settings_json: {} } as never, { cancelHours: 24 })).text, /料金がかかります/);
});

/* ── 人数・席の数・聞くこと（飲食店や教室。2026-12-28。larubot の「Web の返事 20」の party と ask） ── */
const seatHome = (): BookingHome => {
  const h = home(), c = applyPreset(h.config, 'seat', defaultSchedule());
  return { ...h, config: { ...c, services: [{ ...c.services[0], ask: [{ key: 'allergy', label: 'アレルギーはありますか', required: true }, { key: 'q2', label: 'お席のご希望', options: ['テーブル', 'カウンター'] }] }] } };
};
const seatAsk = { ...ask, staff: null, party: 3 };
const seatRow = (o: object = {}) => ({ id: '44444444-4444-4444-8444-444444444444', status: 'confirmed', revision: 1, service_id: 'service-1', service_name: 'お席の予約', staff_id: '', staff_name: '', starts_at: '2027-01-06T01:00:00Z', ends_at: '2027-01-06T03:00:00Z', price: 0, party: 3, name: '山田 花子', phone: '09000000000', email: '', ...o });

test('席のお店：何名までか・聞くこと・お代は当日、が分かる。担当者はいない', () => {
  const i = bookingInfo(seatHome()) as { services: Array<Record<string, unknown>>; staff: unknown[] };
  assert.deepEqual([i.staff, i.services[0].staff, i.services[0].party, i.services[0].price, i.services[0].price_later], [[], [], { max: 4 }, 0, true]);
  assert.deepEqual(i.services[0].ask, [{ key: 'allergy', label: 'アレルギーはありますか', required: true }, { key: 'q2', label: 'お席のご希望', required: false, options: ['テーブル', 'カウンター'] }]);
  const plain = (bookingInfo(home()) as { services: Array<Record<string, unknown>> }).services[0]; for (const k of ['party', 'ask', 'per_person', 'price_later']) assert.ok(!(k in plain), `${k} は、使うメニューだけ`);
});
test('席のお店：人数を伺わないまま入れない。多すぎる人数も断る。どちらも、項目の名前つき', async () => {
  forgetSeatsReady();
  for (const party of [undefined, null, '', 0, 5, 'たくさん', 2.5]) { const x = db(), e = await failed(bookByAi(x.db, seatHome(), { ...seatAsk, party })); assert.deepEqual([e.status, e.extra.field], [400, 'party'], String(party)); assert.equal(x.calls.length, 0); }
  // 人数を聞かないメニューに付いてきた人数は、使わない
  const y = db({ rpc: () => ({ data: seatRow({ party: null }) }) }); await bookByAi(y.db, home(), { ...ask, party: 3 }); assert.ok(!('party' in (y.calls[0][1] as { p_input: object }).p_input));
});
test('席のお店：人数と答えを渡す。まだ伺っていない、必ず聞く問いを返す。満席の文は、人数のせいと分かる', async () => {
  forgetSeatsReady();
  const x = db({ rpc: () => ({ data: seatRow() }) }), r = await bookByAi(x.db, seatHome(), { ...seatAsk, answers: { お席のご希望: 'できれば窓ぎわ' } }), input = (x.calls[0][1] as { p_input: Record<string, unknown> }).p_input;
  assert.deepEqual([input.party, input.staffId, input.answers], [3, '', [{ label: 'お席のご希望', value: 'できれば窓ぎわ' }]]);
  assert.deepEqual([r.appointment.party, r.appointment.missing, r.appointment.price_later], [3, ['allergy'], true]);
  const e = await failed(bookByAi(db({ rpc: (n) => (n === 'hp_schedule_book' ? { error: { message: 'slot_taken' } } : { data: [] }) }).db, seatHome(), seatAsk)); assert.deepEqual([e.status, e.code, e.say], [409, 'taken', 'その時間は、その人数では、もう入れません']);
  const z = db({ rpc: () => ({ data: [] }) }); await openSlots(z.db, seatHome(), { service: 'service-1', from: jstDay(), days: '1', party: '4' }); assert.equal(z.calls[0][1].p_party, 4);
  assert.equal((await failed(openSlots(db().db, seatHome(), { service: 'service-1', from: jstDay(), days: '1', party: '9' }))).extra.field, 'party');
  forgetSeatsReady();
});
test('空き：変える予約（except）の時間は、空いているものとして見る。ほかのお店の予約・形の違う番号は断る', async () => {
  const id = '33333333-3333-4333-8333-333333333333', own = { hp_appointments: [{ id }] }, one = { service: 'service-1', from: jstDay(), days: '1' };
  const x = db({ rows: own, rpc: () => ({ data: [] }) }); await openSlots(x.db, home(), { ...one, except: id }); assert.ok(x.calls.length > 0 && x.calls.every(([n, a]) => n !== 'hp_schedule_slots' || a.p_ignore === id), JSON.stringify(x.calls.slice(0, 2)));
  const y = db({ rpc: () => ({ data: [] }) }); await openSlots(y.db, home(), { ...one, except: '' }); assert.ok(y.calls.every(([, a]) => (a.p_ignore ?? null) === null));
  for (const [rows, except] of [[own, 'a1'], [{}, id], [own, `${id}' or 1`]] as const) { const e = await failed(openSlots(db({ rows }).db, home(), { ...one, except })); assert.deepEqual([e.status, e.code, e.extra.field], [400, 'invalid', 'except']); }
});
test('予約のページだけを出している会社：公開していなくても、受けている', async () => {
  const cal = [{ site_id: SITE, config: { ...defaultSchedule(), enabled: true }, version: 1 }];
  const at = async (o: object) => (await bookingHome(db({ rows: { sites: [{ ...site, published: false, ...o }], hp_booking_calendars: cal } }).db, 'cmp_a'))?.open;
  assert.deepEqual([await at({}), await at({ only: 'true' }), await at({ only: 'false' })], [false, true, false]);
});
