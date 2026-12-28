import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchedule, parseSchedule, type ScheduleConfig, type Service } from '../lib/scheduling/config.ts';
import { customerBookingMail, ownerBookingMail, shopOf } from '../lib/scheduling/mail.ts';
import { addResource, applyPreset, bookedPrice, menuPrice, partyOf, partyPrice, presetFor, presetOf, readAnswers, resourceText, switchTake, takeText, unasked, usesSeats } from '../lib/scheduling/seats.ts';
import { forgetSeatsReady, seatsReady } from '../lib/scheduling/seats-ready.ts';

// 予約の人数・席の数・予約のときに聞くこと：設定の形と、料金・答えの読み取り（2026-12-28。空きと重なりは DB の関数で、supabase/newdb/95_checks.sql の P が確かめる）

const base = (): ScheduleConfig => ({ ...defaultSchedule(), enabled: true });
const seats = (o: Partial<Service> = {}): unknown => {
  const c = applyPreset(base(), 'seat', defaultSchedule());
  return { ...c, services: [{ ...c.services[0], ...o }] };
};
const why = (v: unknown): string => { try { parseSchedule(v); } catch (e) { return (e as Error).message; } return ''; };

test('はじめの受け方：業種から選び、保存した形を読み直しても同じ。担当者のいないお店でも受け付けられる', () => {
  assert.deepEqual([presetFor('restaurant'), presetFor('education'), presetFor('fitness'), presetFor('salon'), presetFor(null)], ['seat', 'class', 'class', 'staff', 'staff']);
  for (const kind of ['staff', 'seat', 'class'] as const) {
    const c = applyPreset(base(), kind, defaultSchedule()), read = parseSchedule(JSON.parse(JSON.stringify(c)));
    assert.deepEqual(read, c, kind); assert.equal(presetOf(read), kind); assert.equal(read.enabled, true);
    assert.equal(usesSeats(read), kind !== 'staff', 'いままでの形の設定は、DB の新しい列が無くても保存できる');
  }
  const c = applyPreset(base(), 'seat', defaultSchedule());
  assert.deepEqual([c.staff, c.services[0].staffIds, takeText(c.services[0], c), c.resources.map(resourceText)], [[], [], '席 7', ['2 名まで・4 つ', '4 名まで・3 つ']]);
});

test('いままでの設定：新しい項目を書かなければ、中身は 1 つも変わらない', () => {
  const old = JSON.parse(JSON.stringify(base()));
  assert.deepEqual(parseSchedule(old), old);
  for (const k of ['party', 'per', 'seat', 'ask']) assert.ok(!(k in parseSchedule(old).services[0]), k);
});

test('設定の断り：席に入れない人数・席を選んでいない・定員より多い・受け方の間違い', () => {
  assert.match(why(seats({ party: 6 })), /6 名で入れる席がありません（いちばん大きい席は 4 名まで）/);
  assert.match(why(seats({ resourceIds: [] })), /このメニューで使う席か部屋/);
  assert.match(why(seats({ seat: { by: 'people', max: 2 }, resourceIds: [], party: 3 })), /定員（2 名）まで/);
  assert.match(why(seats({ seat: { by: 'group', max: 0 } as never, resourceIds: [] })), /同じ時間に受ける組の数/);
  assert.match(why(seats({ seat: { by: 'zzz' } as never })), /受け方を選び直して/);
  assert.match(why(seats({ party: 1.5 })), /整数/); assert.match(why(seats({ party: 9999 })), /200 名まで/);
  assert.equal(why(seats({ party: 1 })), ''); assert.ok(!('party' in parseSchedule(seats({ party: 1 })).services[0]), '1 名だけのメニューは、人数を聞かない');
});

test('予約のときに聞くこと：鍵は、書いてあればそのまま・無ければ付ける。同じ鍵は付け直す。5 つまで・答えは 2〜10 個', () => {
  const c = parseSchedule(seats({ ask: [{ key: 'allergy', label: ' アレルギー ', required: true }, { key: 'allergy', label: '席のご希望', options: ['個室', 'カウンター', '個室'] }, { label: 'お祝い' } as never] }));
  assert.deepEqual(c.services[0].ask, [{ key: 'allergy', label: 'アレルギー', required: true }, { key: 'q2', label: '席のご希望', options: ['個室', 'カウンター'] }, { key: 'q3', label: 'お祝い' }]);
  assert.match(why(seats({ ask: Array.from({ length: 6 }, (_, i) => ({ key: `q${i}`, label: `問い ${i}` })) })), /5 つまで/);
  assert.match(why(seats({ ask: [{ key: 'q1', label: '席', options: ['1 つ'] }] })), /2〜10 個/);
  assert.match(why(seats({ ask: [{ key: 'q1', label: ' ' }] })), /60 字まで/);
});

test('人数と料金：1 名あたりのメニューは、人数をかけて、内わけも出す。選べない人数は断る', () => {
  const s = { price: 5500, per: 'person' as const, party: 4 };
  assert.deepEqual([menuPrice(s), partyPrice(s, 1), partyPrice(s, 3), menuPrice({ price: 5500 }), partyPrice({ price: 5500 }, 3), menuPrice({ price: 0, per: 'person' })], ['5,500円（1 名）', '5,500円', '16,500円（5,500円 × 3 名）', '5,500円', '5,500円', '無料']);
  assert.deepEqual([partyOf(s, undefined), partyOf(s, '3'), partyOf({}, 3)], [1, 3, null]);
  for (const v of [0, 5, -1, 1.5, 'x']) assert.throws(() => partyOf(s, v), /人数は、1〜4 名/);
});

test('お代は当日：0 円のメニューに付けたときだけ。「無料」とは出さない（予約のページ・メール・管理画面で同じ文）', () => {
  const c = parseSchedule(seats({ ask: undefined })), s = c.services[0];
  assert.deepEqual([s.later, menuPrice(s), partyPrice(s, 3), bookedPrice({ price: 0, service_id: s.id }, c.services), bookedPrice({ price: 0, service_id: 'gone' }, c.services), bookedPrice({ price: 3300, service_id: s.id }, c.services)], [true, 'お代は当日', 'お代は当日', 'お代は当日', '無料', '3,300円']);
  assert.ok(!('later' in parseSchedule(seats({ price: 3000 })).services[0]), '料金を決めたメニューでは、付けない');
  const shop = shopOf({ id: 's1', name: '喫茶 余白', slug: 'a', custom_domain: null, settings_json: {} } as never, c), b = { id: 'x', name: '山田', email: 'a@example.com', service_id: s.id, service_name: s.name, staff_name: '', starts_at: '2026-12-30T03:00:00Z', price: 0, party: 2 };
  for (const m of [customerBookingMail(b, 'created', shop), ownerBookingMail(b, 'created', shop)]) { assert.match(m.text, /お代は当日/); assert.doesNotMatch(m.text, /無料/); }
  assert.match(customerBookingMail({ ...b, service_id: 'other' }, 'created', shop).text, /無料/);
});

test('答え：予約のページは、必ず聞く問いを断る。AI の電話・チャットは、あとから伺う（まだの問いを返す）', () => {
  const s = { ask: [{ key: 'q1', label: 'アレルギー', required: true as const }, { key: 'q2', label: '席', options: ['個室', 'カウンター'] }] };
  assert.deepEqual(readAnswers(s, { q1: ' えび\nかに ', q2: '個室', other: 'x' }, true), [{ label: 'アレルギー', value: 'えび かに' }, { label: '席', value: '個室' }]);
  assert.throws(() => readAnswers(s, { q2: '個室' }, true), /「アレルギー」に答えて/);
  assert.throws(() => readAnswers(s, { q1: 'なし', q2: 'テラス' }, true), /選び直して/);
  const spoken = readAnswers(s, { 席: 'できればテラス' }, false);
  assert.deepEqual([spoken, unasked(s, spoken)], [[{ label: '席', value: 'できればテラス' }], ['q1']]);
  assert.deepEqual(readAnswers(s, { q1: true, __proto__: { q2: '個室' } }, false), [{ label: 'アレルギー', value: 'はい' }], '持っていない鍵は読まない');
  assert.throws(() => readAnswers(s, { q1: 'あ'.repeat(501) }, true), /500 字まで/);
});

test('受け方を替える：要る値に初めの値が入り、戻せば担当者の形に戻る。保存もできる', () => {
  const c = applyPreset(base(), 'staff', defaultSchedule()), room = { ...c, resources: [{ id: 'r1', name: '個室', seats: 2 }] }, s = c.services[0];
  const seat = switchTake({ ...s, party: 6 }, 'resource', room);
  assert.deepEqual([seat.seat, seat.resourceIds, seat.party], [{ by: 'resource' }, ['r1'], 2], '席の人数を超えない');
  const people = switchTake(seat, 'people', room);
  assert.deepEqual([people.seat, people.resourceIds], [{ by: 'people', max: 8 }, []]);
  assert.deepEqual(switchTake(switchTake(people, 'group', room), 'staff', room).staffIds, s.staffIds);
  for (const by of ['staff', 'resource', 'group', 'people'] as const) parseSchedule({ ...room, services: [switchTake(s, by, room)] });
});

test('席を足す：いまある席を全部使っているメニューでは、足した席も使う。選んで使っているメニューと、席を使わないメニューは、そのまま', () => {
  const c = applyPreset(base(), 'seat', defaultSchedule()), s = c.services[0], some = { ...s, id: 'some', party: 2, resourceIds: ['seat-2'] }, yoga = switchTake({ ...s, id: 'yoga' }, 'people', c);
  const next = addResource({ resources: c.resources, services: [s, some, yoga] }, { id: 'room', name: '個室', seats: 6 });
  assert.deepEqual([next.resources.length, ...next.services.map((x) => x.resourceIds)], [3, ['seat-2', 'seat-4', 'room'], ['seat-2'], []]);
  parseSchedule({ ...c, ...next, services: next.services });
});

test('DB の列ができる前：無いと分かれば 1 分は聞き直さない。読めないだけのときは、控えない。できたら、もう聞かない', async () => {
  let asked = 0, error: { code: string } | null = { code: '42703' };
  const db = { from: () => ({ select: () => ({ limit: async () => { asked++; return { data: error ? null : [], error }; } }) }) } as never;
  forgetSeatsReady();
  assert.deepEqual([await seatsReady(db, 100_000), await seatsReady(db, 130_000), asked], [false, false, 1]);
  error = { code: '57014' }; assert.deepEqual([await seatsReady(db, 200_000), await seatsReady(db, 200_001), asked], [false, false, 3]);
  error = null; assert.deepEqual([await seatsReady(db, 200_002), await seatsReady(db, 900_000), asked], [true, true, 4]);
  forgetSeatsReady();
});
