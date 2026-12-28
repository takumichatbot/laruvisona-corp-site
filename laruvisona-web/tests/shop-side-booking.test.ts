// お店の人が入れる予約・受け付けない時間・メールの鍵・次に空いている日（2026-12-27）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BLOCK, blockRows, createBlock, createShopBooking, removeBlock } from '../lib/scheduling/shop-booking.ts';
import { candidateDays } from '../lib/scheduling/open-day.ts';
import { nextOpenDay } from '../lib/scheduling/open-days.ts';
import { priceText, defaultSchedule, defaultWeekly, type ScheduleConfig } from '../lib/scheduling/config.ts';
import { bookingMailKey, isBookingMailKey } from '../lib/scheduling/mail-key.ts';
import { customerBookingMail, ownerBookingMail, shopOf } from '../lib/scheduling/mail.ts';
import { mailFrom } from '../lib/mail-from.ts';

const SITE = '11111111-1111-4111-8111-aaaaaaaaaaaa';
const config = (): ScheduleConfig => ({
  ...defaultSchedule(), enabled: true,
  staff: [{ id: 'a', name: '青木', weekly: defaultWeekly(), daysOff: [] }, { id: 'b', name: '馬場', weekly: defaultWeekly(), daysOff: ['2026-12-28'] }],
  resources: [{ id: 'r1', name: 'ベッド 1' }],
  services: [{ id: 's', name: 'カット', duration: 60, buffer: 15, price: 6600, staffIds: ['b', 'a'], resourceIds: ['r1'] }],
});
const NOW = new Date('2026-12-27T01:00:00Z');   // 日本の 10:00
type Row = Record<string, unknown>;
/** 予約と、押さえた時間の表。重なりは、本物と同じく 23P01 で断る */
function store(allocations: Row[] = [], o: { race?: boolean } = {}) {
  const t: Record<string, Row[]> = { hp_appointments: [], hp_booking_allocations: allocations, hp_booking_events: [] };
  const range = (s: string) => s.slice(1, -1).split(',').map((x) => Date.parse(x));
  const hits = (span: string, r: Row) => { const [a, b] = range(span), [c, d] = range(String(r.span)); return a < d && c < b; };
  const from = (table: string) => {
    const w: Array<(r: Row) => boolean> = []; let mode = 'select', added: Row[] = [], error: { code: string } | null = null;
    const run = () => {
      if (error) return { data: null, error };
      if (mode === 'insert') return { data: added, error: null };
      const hit = t[table].filter((r) => w.every((f) => f(r)));
      if (mode === 'delete') { t[table] = t[table].filter((r) => !hit.includes(r)); if (table === 'hp_appointments') t.hp_booking_allocations = t.hp_booking_allocations.filter((r) => !hit.some((h) => h.id === r.appointment_id)); }
      return { data: hit, error: null };
    };
    const q = {
      select: () => q, eq: (k: string, v: unknown) => { w.push((r) => r[k] === v); return q; }, in: (k: string, v: unknown[]) => { w.push((r) => v.includes(r[k])); return q; },
      overlaps: (_: string, span: string) => { if (!o.race) w.push((r) => hits(span, r)); else w.push(() => false); return q; },
      insert: (v: Row | Row[]) => {
        mode = 'insert'; added = (Array.isArray(v) ? v : [v]).map((r) => ({ revision: 1, ...r }));
        if (table === 'hp_booking_allocations' && added.some((n) => t[table].some((r) => r.kind === n.kind && r.unit_id === n.unit_id && hits(String(n.span), r)))) error = { code: '23P01' };
        // 本物の表の主キー（appointment_id, kind）：1 件の予約が押さえられる担当者は 1 人
        else if (table === 'hp_booking_allocations' && new Set(added.map((n) => `${n.appointment_id}:${n.kind}`)).size !== added.length) error = { code: '23505' };
        else t[table].push(...added);
        return q;
      },
      delete: () => { mode = 'delete'; return q; },
      single: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return q;
  };
  return { t, db: { from } as unknown as Parameters<typeof createShopBooking>[0] };
}
const jst = (day: string, time: string) => new Date(`${day}T${time}:00+09:00`).toISOString();
const input = (o: Partial<Parameters<typeof createShopBooking>[3]> = {}) => ({ serviceId: 's', staffId: '', startsAt: jst('2026-12-28', '10:00'), name: '電話の人', phone: '090-0000-0000', email: '', ...o });

test('電話で受けた予約：担当者と設備の時間を押さえる。「おまかせ」は、その日に勤務している人を先に', async () => {
  const s = store();
  const r = await createShopBooking(s.db, SITE, config(), input(), NOW);
  assert.ok(!('error' in r), JSON.stringify(r));
  assert.deepEqual([r.appointment.staff_id, r.outside], ['a', false], 'b は、その日がお休み');
  assert.deepEqual(s.t.hp_booking_allocations.map((x) => [x.kind, x.unit_id, x.span]), [
    ['staff', 'a', '[2026-12-28T01:00:00.000Z,2026-12-28T02:15:00.000Z)'], ['resource', 'r1', '[2026-12-28T01:00:00.000Z,2026-12-28T02:15:00.000Z)']], '片付けの 15 分も押さえる');
  const event = s.t.hp_booking_events[0];
  assert.deepEqual([event.action, event.revision], ['entered', 1]);
  for (const secret of ['token_hash', 'request_hash', 'client_key']) { assert.ok(!(secret in (event.snapshot as Row)), secret); assert.ok(!(secret in r.appointment), secret); }
  assert.match(String(s.t.hp_appointments[0].token_hash), /^[a-f0-9]{64}$/);
});

test('ほかの予約と重なる時間には入れない。同時に入ったときは、入れた予約を消して断る。営業時間の外には入れられて、そう知らせる', async () => {
  const taken = [{ site_id: SITE, appointment_id: 'x', kind: 'resource', unit_id: 'r1', span: `[${jst('2026-12-28', '11:00')},${jst('2026-12-28', '12:00')})` }];
  const a = await createShopBooking(store([...taken]).db, SITE, config(), input(), NOW);
  assert.ok('error' in a && a.status === 409 && a.field === 'time', '10:00〜11:15 は、設備の 11:00〜と重なる');
  const race = store([...taken], { race: true });
  const b = await createShopBooking(race.db, SITE, config(), input(), NOW);
  assert.ok('error' in b && b.status === 409);
  assert.deepEqual([race.t.hp_appointments.length, race.t.hp_booking_allocations.length, race.t.hp_booking_events.length], [0, 1, 0], '何も残さない');
  const late = await createShopBooking(store().db, SITE, config(), input({ startsAt: jst('2026-12-28', '20:00'), staffId: 'a' }), NOW);
  assert.ok(!('error' in late) && late.outside);
});

test('入力の断り：項目ごとに。過ぎた日・知らないメニュー・対応していない担当者・形の違うメール', async () => {
  const field = async (o: Parameters<typeof input>[0]) => { const r = await createShopBooking(store().db, SITE, config(), input(o), NOW); return 'error' in r ? r.field : null; };
  assert.deepEqual(await Promise.all([field({ name: ' ' }), field({ serviceId: 'x' }), field({ staffId: 'z' }), field({ email: 'a@b' }), field({ startsAt: '' }), field({ startsAt: jst('2026-12-26', '10:00') }), field({ duration: 3 })]),
    ['name', 'serviceId', 'staffId', 'email', 'time', 'date', 'duration']);
  assert.equal(await field({ startsAt: jst('2026-12-27', '09:00') }), null, '今日の、もう過ぎた時刻は入れられる（あとから書き留める）');
});

test('受け付けない時間：全員か 1 人の時間を押さえる。予約の入っている時間には入らない。消すと、また空く', async () => {
  const s = store();
  const r = await createBlock(s.db, SITE, config(), { staffId: '', startsAt: jst('2026-12-28', '12:00'), endsAt: jst('2026-12-28', '13:00'), note: ' 昼休み ' }, NOW);
  assert.ok('block' in r);
  assert.deepEqual([r.block.staff_name, r.block.note, s.t.hp_booking_allocations.map((x) => x.unit_id)], ['全員', '昼休み', ['a', 'b']]);
  const row = s.t.hp_appointments[0];
  assert.deepEqual(s.t.hp_appointments.map((x) => [x.service_id, x.status, x.email, x.staff_id]), [[BLOCK, 'expired', '', 'a'], [BLOCK, 'expired', '', 'b']], '予約の数・前日のお知らせに入らない形で、担当者の数だけ');
  assert.deepEqual(blockRows(s.t.hp_appointments).map((x) => [x.staff_name, x.note]), [['全員', '昼休み']], '画面では 1 行');
  const booking = await createShopBooking(s.db, SITE, config(), input({ startsAt: jst('2026-12-28', '12:30') }), NOW);
  assert.ok('error' in booking && booking.status === 409);
  const over = await createBlock(store([{ site_id: SITE, kind: 'staff', unit_id: 'a', span: `[${jst('2026-12-28', '10:00')},${jst('2026-12-28', '11:00')})` }]).db, SITE, config(), { staffId: 'a', startsAt: jst('2026-12-28', '10:30'), endsAt: jst('2026-12-28', '12:00'), note: '' }, NOW);
  assert.ok('error' in over && /もう予約が入っています/.test(over.error));
  assert.equal(await removeBlock(s.db, SITE, String(row.id)), true);
  assert.deepEqual([s.t.hp_appointments.length, s.t.hp_booking_allocations.length], [0, 0]);
  assert.ok(typeof await removeBlock(s.db, SITE, String(row.id)) === 'object', '2 回目は、もう無い');
  const bad = await createBlock(store().db, SITE, config(), { staffId: '', startsAt: jst('2026-12-28', '13:00'), endsAt: jst('2026-12-28', '12:00'), note: '' }, NOW);
  assert.ok('error' in bad && bad.field === 'end');
});

test('予約を消すときは、「受け付けない時間」だけ（お客さまの予約の番号を渡されても消さない）', async () => {
  const s = store(); await createShopBooking(s.db, SITE, config(), input(), NOW);
  const r = await removeBlock(s.db, SITE, String(s.t.hp_appointments[0].id));
  assert.ok(typeof r === 'object' && r.status === 404); assert.equal(s.t.hp_appointments.length, 1);
});

test('次に空いている日：お休みの日は聞かずに飛ばす。受け付ける先の日までで、無ければ null', async () => {
  const c = config();   // 日曜は休み。2026-12-27 は日曜
  assert.deepEqual(candidateDays(c, 's', '', '2026-12-27', '2026-12-27', 3), ['2026-12-28', '2026-12-29', '2026-12-30']);
  assert.deepEqual(candidateDays(c, 's', 'b', '2026-12-27', '2026-12-27', 2), ['2026-12-29', '2026-12-30'], 'その担当者のお休み');
  assert.deepEqual(candidateDays({ ...c, advanceDays: 1 }, 's', '', '2026-12-29', '2026-12-27'), []);
  const asked: string[] = [];
  const db = { rpc: async (_: string, a: Record<string, unknown>) => { asked.push(String(a.p_day)); return { data: a.p_day === '2027-01-04' ? [{ starts_at: 'x' }] : [], error: null }; } } as unknown as Parameters<typeof nextOpenDay>[0];
  const day = await nextOpenDay(db, SITE, { ...c, advanceDays: 60 }, { serviceId: 's', from: '2026-12-31' });
  // 候補は本当の今日からの日数で決まるので、ここでは「聞いた日が日曜でない」ことだけを確かめる
  assert.ok(asked.every((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)); assert.ok(day === null || day === '2027-01-04');
});

test('メールの鍵：予約ごとに違い、その予約だけに合う。サーバーの鍵が無いときは作らない（リンクも入れない）', () => {
  const old = { own: process.env.BOOKING_LINK_SECRET, base: process.env.LARUHP_PGRST_JWT_SECRET };
  const A = 'a1a1a1a1-1111-4111-8111-111111111111', B = 'b1b1b1b1-1111-4111-8111-111111111111';
  const site = { id: SITE, name: '美容室 A, B', slug: 'a', custom_domain: 'salon.example', settings_json: { businessInfo: { phone: '03-1234-5678' } } };
  const b = { id: A, name: '山田', email: 'y@example.com', phone: '090-1111-2222', service_name: 'カット', staff_name: '青木', starts_at: '2026-12-28T01:00:00Z', ends_at: '2026-12-28T02:00:00Z', price: 6600, payment_status: 'onsite' };
  try {
    delete process.env.BOOKING_LINK_SECRET; delete process.env.LARUHP_PGRST_JWT_SECRET;
    assert.equal(bookingMailKey(A), ''); assert.equal(isBookingMailKey(A, ''), false);
    assert.doesNotMatch(customerBookingMail(b, 'created', shopOf(site)).text, /#booking=/);
    process.env.LARUHP_PGRST_JWT_SECRET = 'k'.repeat(40);
    const key = bookingMailKey(A);
    assert.match(key, /^[a-f0-9]{64}$/); assert.ok(isBookingMailKey(A, key)); assert.ok(!isBookingMailKey(B, key)); assert.ok(!isBookingMailKey(A, 'x'.repeat(64)));
    const mail = customerBookingMail(b, 'created', shopOf(site, { cancelHours: 12 }));
    assert.ok(mail.text.includes(`https://salon.example/reserve#booking=${A}&key=${key}`)); assert.match(mail.text, /開始の12時間前まで/); assert.match(mail.text, /03-1234-5678/); assert.match(mail.text, /10:00〜11:00/);
    assert.ok(mail.html.includes(`#booking=${A}&amp;key=${key}`));
    assert.doesNotMatch(customerBookingMail(b, 'cancel', shopOf(site)).text, /#booking=/, 'キャンセルのメールに、変えるためのリンクは要らない');
    const shop = ownerBookingMail(b, 'created', shopOf(site));
    assert.match(shop.subject, /^【新しい予約】12月28日.*山田 様/); for (const re of [/090-1111-2222/, /y@example\.com/, /booking\/schedule\?siteId=.*date=2026-12-28/]) assert.match(shop.text, re);
    assert.ok(!shop.text.includes(key), 'お店のメールに、お客さまの鍵は書かない');
    assert.ok(!customerBookingMail({ ...b, name: '<b>x</b>' }, 'created', shopOf(site)).html.includes('<b>x'), '名前の HTML は効かない');
  } finally { for (const [k, v] of [['BOOKING_LINK_SECRET', old.own], ['LARUHP_PGRST_JWT_SECRET', old.base]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test('差出人：お店の名前で。記号・改行が入っていても、宛先や別の行を足せない', () => {
  assert.equal(mailFrom('さくら, 美容室'), '"さくら, 美容室" <noreply@laruvisona.jp>');
  assert.equal(mailFrom('A" <evil@example.com>\r\nBcc: x'), '"A evil@example.com Bcc: x" <noreply@laruvisona.jp>');
  assert.equal(mailFrom(''), '"LARU HP" <noreply@laruvisona.jp>');
});

test('お店が入れた予約は、お店に知らせない・メールアドレスの無いお客さまには送らずに済ませる。鍵は 2 種類とも受ける', () => {
  const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const notify = read('lib/scheduling/notify.ts');
  assert.match(notify, /const byShop = event\.action === "entered"/); assert.match(notify, /if \(completed && !byShop\)/); assert.match(notify, /from: mailFrom\(site\.name\)/);
  assert.match(read('lib/scheduling/server.ts'), /if \(!isBookingMailKey\(id, token\)\) return hash\(token\);/);
  const page = read('components/scheduling/PublicBooking.tsx');
  assert.match(page, /!open\.length && d\.nextDay && auto\.current && !picked\.current/, '自分で日付を選ぶ・週を動かす前だけ、空いている週へ進む');
  // 開いたままのページで、メールのリンクを開いたときも読み直す。取り消しの確かめは、ページの中で聞く（アプリの中のブラウザでは、小窓が出ないことがある）
  assert.match(page, /addEventListener\("hashchange", again\)/); assert.doesNotMatch(page, /[^.\w]confirm\(/);
  assert.equal(priceText(0), '無料'); assert.equal(priceText(6600), '6,600円');
});
