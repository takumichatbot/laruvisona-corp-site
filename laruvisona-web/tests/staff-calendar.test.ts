import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LarubotApiError, createHpServerClient, type CalendarEvent } from '../lib/laru-auth/hp-server-client';
import { larubotLinkState } from '../lib/larubot-link-watch';
import { memberChoices, memberNote, memberValue, type CalendarMembers } from '../lib/scheduling/calendar-choice';
import { defaultSchedule, defaultWeekly, parseSchedule, type ScheduleConfig } from '../lib/scheduling/config';
import { nextOpenDay, openDays } from '../lib/scheduling/open-days';
import { busyStaff, calendarSoon, calendarsChanged, eventOf, forgetCalendars, freeSlots, staffFor, type CalendarDeps } from '../lib/scheduling/staff-calendar';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

/*
  担当者の予定表（Google・Outlook）を、予約とつなぐ（2026-12-28。larubot の「Web の返事 20」）
  大事なこと：つないでいないお店では何も変わらない・予定のある時間には予約を入れない・larubot が止まっても予約は受ける・予定の中身は読まない
*/
type Row = Record<string, unknown>;
const env = { ...LARU_ENV, NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp' }, SITE = '11111111-1111-4111-8111-111111111111', DAY = '2027-01-06', NOW = Date.parse('2027-01-04T03:00:00Z');
const config = (o: { a?: number; b?: number } = {}): ScheduleConfig => ({ ...defaultSchedule(), enabled: true, weekly: defaultWeekly(),
  staff: [{ id: 'a', name: '佐藤', weekly: defaultWeekly(), daysOff: [], ...(o.a ? { member: o.a } : {}) }, { id: 'b', name: '鈴木', weekly: defaultWeekly(), daysOff: [], ...(o.b ? { member: o.b } : {}) }],
  services: [{ id: 'cut', name: 'カット', duration: 60, buffer: 15, price: 5500, staffIds: ['a', 'b'], resourceIds: [] }] });
const at = (hm: string, day = DAY) => new Date(`${day}T${hm}:00+09:00`).toISOString();
/** 偽物の DB：担当者を決めなければ、1 つの始まりに 1 行（本物の関数と同じ） */
function db(o: { free?: Record<string, string[]>; rows?: Row[]; staff?: ScheduleConfig } = {}) {
  const free = o.free ?? { a: ['10:00', '11:00', '12:00'], b: ['11:00', '12:00'] }, asked: Array<Record<string, unknown>> = [];
  const mem = memDb({ sites: [{ id: SITE, name: '結い庵', company_public_id: 'cmp-1' }], hp_booking_calendars: [{ site_id: SITE, config: o.staff ?? config({ a: 12 }) }], hp_appointments: o.rows ?? [] });
  const row = (id: string, hm: string, day: string) => ({ starts_at: at(hm, day), ends_at: new Date(Date.parse(at(hm, day)) + 3_600_000).toISOString(), staff_id: id });
  return { ...mem, asked, rpc: (async (fn: string, x: { p_day: string; p_staff: string | null }) => { asked.push({ fn, ...x }); if (x.p_staff) return { data: (free[x.p_staff] ?? []).map((t) => row(x.p_staff!, t, x.p_day)), error: null };
    const seen = new Map<string, Row>(); for (const id of ['a', 'b']) for (const t of free[id] ?? []) if (!seen.has(t)) seen.set(t, row(id, t, x.p_day)); return { data: [...seen.keys()].sort().map((t) => seen.get(t)), error: null }; }) as never };
}
/** 偽物の larubot：人ごとの予定 */
function cal(plans: Record<number, Array<[string, string]>>, o: { fail?: boolean } = {}) {
  const calls: Row[] = [];
  return { calls, o, deps: { now: () => NOW, larubot: { calendarBusy: async (cid: string, q: { member: number; from: string; to: string; except?: string }) => { calls.push({ cid, ...q }); if (o.fail) throw new LarubotApiError('temporarily_unavailable', 503); return (plans[q.member] ?? []).map(([s, e]) => ({ start: Date.parse(at(s)), end: Date.parse(at(e)) })); } } } as CalendarDeps };
}
const times = (l: Array<{ starts_at: string; staff_id: string }>) => l.map((x) => `${new Date(Date.parse(x.starts_at) + 9 * 3_600_000).toISOString().slice(11, 16)}${x.staff_id}`);
beforeEach(() => forgetCalendars());

test('つないでいないお店：いままでどおり、DB の関数に 1 回だけ聞く。larubot は呼ばない', async () => {
  await withEnv(env, async () => {
    const d = db(), c = cal({}); assert.deepEqual(times(await freeSlots(d as never, SITE, config(), { serviceId: 'cut', day: DAY }, c.deps)), ['10:00a', '11:00a', '12:00a']);
    assert.deepEqual(d.asked.map((x) => x.p_staff), [null]); assert.equal(c.calls.length, 0); assert.equal(await staffFor(d as never, SITE, config(), { serviceId: 'cut', startsAt: at('11:00') }, c.deps), '', 'おまかせは、おまかせのまま'); assert.equal(await staffFor(d as never, SITE, config({ b: 13 }), { serviceId: 'cut', staffId: 'a', startsAt: at('11:00') }, c.deps), 'a');
  });
  await withEnv({ ...env, LARUHP_ACCOUNTS: undefined }, async () => { const d = db(), c = cal({ 12: [['09:00', '18:00']] }); assert.equal((await freeSlots(d as never, SITE, config({ a: 12 }), { serviceId: 'cut', day: DAY }, c.deps)).length, 3); assert.equal(c.calls.length, 0, 'LARU アカウントの形だけ'); });
});
test('予定のある時間は出さない。ほかの担当者が空いていれば、その人で出す。片付けの時間が重なるだけなら、出す', async () => {
  await withEnv(env, async () => {
    const d = db(), c = cal({ 12: [['10:30', '11:30'], ['13:05', '14:00']] }), cfg = config({ a: 12 });
    assert.deepEqual(times(await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', day: DAY }, c.deps)), ['11:00b', '12:00a'], '10 時は佐藤だけなので消える。11 時は鈴木'); assert.deepEqual(d.asked.map((x) => x.p_staff), [null, 'b'], '予定の入っている時刻だけ、ほかの人にも聞く');
    assert.deepEqual(times(await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', staffId: 'a', day: DAY }, c.deps)), ['12:00a']); assert.equal(c.calls.length, 1, '控えを使う'); assert.deepEqual([c.calls[0].member, c.calls[0].from, c.calls[0].to], [12, '2027-01-04', '2027-01-25'], '3 週間ぶんを、まとめて');
    const week = await openDays(d as never, SITE, { ...cfg, daysOff: [] }, { serviceId: 'cut', from: DAY, days: 1 }, '2027-01-04'); assert.equal(week[0].slots.length >= 2, true);
  });
});
test('larubot が答えない：予約は止めない（HP の予約表だけで決める）。少し前の控えがあれば、それを使う', async () => {
  await withEnv(env, async () => {
    const d = db(), down = cal({}, { fail: true }), cfg = config({ a: 12 }); assert.equal((await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', day: DAY }, down.deps)).length, 3); await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', day: DAY }, down.deps); assert.equal(down.calls.length, 1, '落ちているあいだ、1 回ごとに待たせない');
    forgetCalendars(); const c = cal({ 12: [['10:00', '11:00']] }); let now = NOW; const deps = { ...c.deps, now: () => now }; assert.deepEqual(times(await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', day: DAY }, deps)), ['11:00a', '12:00a']);
    c.o.fail = true; now += 5 * 60_000; assert.deepEqual(times(await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', day: DAY }, deps)), ['11:00a', '12:00a'], '5 分前の控え'); now += 30 * 60_000; assert.equal((await freeSlots(d as never, SITE, cfg, { serviceId: 'cut', day: DAY }, deps)).length, 3);
  });
});
test('決める直前：その日の予定を、もう一度読む。おまかせなら空いている人・埋まっていれば null・日時を変えるときは、その予約の分を数えない', async () => {
  await withEnv(env, async () => {
    const d = db(), c = cal({ 12: [['11:00', '12:00']] }), cfg = config({ a: 12 });
    assert.equal(await staffFor(d as never, SITE, cfg, { serviceId: 'cut', startsAt: at('11:00') }, c.deps), 'b'); assert.equal(await staffFor(d as never, SITE, cfg, { serviceId: 'cut', staffId: 'a', startsAt: at('11:00') }, c.deps), null); assert.equal(await staffFor(d as never, SITE, cfg, { serviceId: 'cut', staffId: 'a', startsAt: at('10:00') }, c.deps), 'a');
    assert.ok(c.calls.every((x) => x.from === DAY && x.to === '2027-01-07'), '控えは使わない'); await staffFor(d as never, SITE, cfg, { serviceId: 'cut', staffId: 'a', startsAt: at('10:00'), ignore: 'ap-1' }, c.deps); assert.equal(c.calls.at(-1)!.except, 'booking-ap-1');
    assert.deepEqual([...await busyStaff(d as never, SITE, cfg, { startsAt: at('11:30'), minutes: 60, staffIds: ['a', 'b'] }, c.deps)], ['a'], 'お店の人が入れるとき'); assert.equal((await busyStaff(d as never, SITE, cfg, { startsAt: at('12:00'), minutes: 60, staffIds: ['a'] }, c.deps)).size, 0);
  });
});
test('予定表に入れる：お名前とメニュー・連絡先・管理画面のその 1 件。取り消したら消す。支払い待ちは、まだ。担当者がつないでいなければ消す', async () => {
  const a = { id: 'ap-1', site_id: SITE, service_id: 'cut', service_name: 'カット', staff_id: 'a', starts_at: at('10:00'), ends_at: at('11:00'), name: '山田 花子', email: '', phone: '090-1111-2222', status: 'confirmed' };
  const ev = eventOf(a, 12, { name: '結い庵' }, 'https://laruvisona.jp'); assert.deepEqual({ ...ev, description: '' }, { ref: 'booking-ap-1', member: 12, start: '2027-01-06T10:00:00+09:00', end: '2027-01-06T11:00:00+09:00', title: '山田 花子 様（カット）', location: '結い庵', description: '' });
  assert.equal(ev.description, `メニュー：カット\n電話：090-1111-2222\n\n日時の変更と取り消しは、LARU HP の予約管理で：\nhttps://laruvisona.jp/laruHP/booking/schedule?siteId=${SITE}&date=2027-01-06&id=ap-1`);
  await withEnv(env, async () => {
    const run = async (o: Row, staff = config({ a: 12 }), fail: number[] = []) => { const did: string[] = [], waits: number[] = []; const hit = (what: string) => { did.push(what); const s = fail.shift(); if (s) throw new LarubotApiError('x', s); };
      await calendarSoon(db({ rows: [{ ...a, ...o }], staff }) as never, SITE, 'ap-1', { wait: async (ms) => { waits.push(ms); }, larubot: { putCalendarEvent: async (_c: string, e: CalendarEvent) => { hit(`put ${e.member}`); return { state: 'ok' }; }, deleteCalendarEvent: async (_c: string, r: string) => hit(`del ${r}`) } }); return [did.join(), waits.join()]; };
    assert.deepEqual(await run({}), ['put 12', '']); assert.deepEqual(await run({ status: 'canceled' }), ['del booking-ap-1', '']); assert.deepEqual(await run({ status: 'pending_payment' }), ['', '']); assert.deepEqual(await run({ staff_id: 'b' }), ['del booking-ap-1', ''], '別の人に替わった'); assert.deepEqual(await run({}, config()), ['', ''], 'つないでいないお店');
    assert.deepEqual(await run({}, undefined, [503, 429]), ['put 12,put 12,put 12', '2000,10000'], '止まっていたら、少し待って'); assert.deepEqual(await run({}, undefined, [400]), ['put 12', ''], '断られたら、くり返さない'); assert.deepEqual(await run({ service_id: 'laru-block' }), ['', ''], '受け付けない時間は入れない');
  });
});
test('つないだ・替えた・外した：これからの予約を、その人の予定表に合わせる', async () => {
  await withEnv(env, async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString(), rows = [{ id: 'x1', staff_id: 'a' }, { id: 'x2', staff_id: 'b' }, { id: 'x3', staff_id: 'a', status: 'canceled' }, { id: 'x4', staff_id: 'a', starts_at: '2020-01-01T00:00:00.000Z' }].map((r) => ({ site_id: SITE, service_id: 'cut', service_name: 'カット', starts_at: soon, ends_at: soon, name: 'x', email: '', phone: '', status: 'confirmed', ...r }));
    const go = async (before: ScheduleConfig | null, next: ScheduleConfig) => { const did: string[] = []; await calendarsChanged(db({ rows }) as never, SITE, before, next, { larubot: { putCalendarEvent: async (_c: string, e: CalendarEvent) => { did.push(`put ${e.ref} ${e.member}`); return { state: 'ok' }; }, deleteCalendarEvent: async (_c: string, r: string) => { did.push(`del ${r}`); } } }); return did; };
    assert.deepEqual(await go(config(), config({ a: 12 })), ['put booking-x1 12']); assert.deepEqual(await go(config({ a: 12 }), config({ a: 12 })), []); assert.deepEqual(await go(config({ a: 12 }), config()), ['del booking-x1']); assert.deepEqual(await go(null, config({ b: 13 })), ['put booking-x2 13']);
  });
});
test('設定：番号だけを受ける。同じ人の予定表を、2 人につなげない。お客さまの画面には出さない', () => {
  const ok = parseSchedule({ ...config({ a: 12 }), staff: config({ a: 12 }).staff.map((p) => ({ ...p, memberName: ' 佐藤  太郎 ' })) }); assert.deepEqual([ok.staff[0].member, ok.staff[0].memberName, 'member' in ok.staff[1]], [12, '佐藤 太郎', false]);
  assert.throws(() => parseSchedule(config({ a: 12, b: 12 })), /同じ人の予定表/); assert.throws(() => parseSchedule({ ...config(), staff: [{ ...config().staff[0], member: 'x' }, config().staff[1]] }), /選び直して/);
  assert.match(readFileSync(new URL('../app/api/hp/scheduling/route.ts', import.meta.url), 'utf8'), /staff: config\.staff\.map\(\(\{ id, name \}\) => \(\{ id, name \}\)\)/);
});
test('選ぶとき：つないでいない人も、そうと分かるように並べる。一覧を読めなくても、選んである人は残る。知らない番号は受けない', () => {
  const m: CalendarMembers = { state: 'ok', items: [{ id: 12, name: '佐藤 太郎', state: 'ok' }, { id: 13, name: '鈴木 花子', state: 'not_connected' }, { id: 14, name: '早坂', state: 'reconnect' }] };
  assert.deepEqual(memberChoices(m, null).map((x) => x.label), ['つながない', '佐藤 太郎', '鈴木 花子（予定表を、まだつないでいません）', '早坂（つなぎ直しが要ります）']); assert.equal(memberChoices({ state: 'down', items: [] }, { member: 12, memberName: '佐藤 太郎' }).at(-1)!.label, '佐藤 太郎（いま選んでいます）'); assert.equal(memberChoices({ state: 'ok', items: [] }, null).length, 1);
  assert.equal(memberNote(m, { member: 12 }), null); assert.match(memberNote(m, { member: 13 })!.text, /まだ予定表をつないでいません/); assert.match(memberNote(m, { member: 99, memberName: '辞めた人' })!.text, /辞めた人さんが、会社の人の中に見つかりません/); assert.equal(memberNote(m, {}), null); assert.equal(memberNote({ state: 'down', items: [] }, { member: 12 })!.tone, 'info');
  assert.deepEqual(memberValue(m, null, '12'), { member: 12, memberName: '佐藤 太郎' }); assert.deepEqual(memberValue(m, null, ''), {}); assert.equal(memberValue(m, null, '99'), null); assert.deepEqual(memberValue(null, { member: 12, memberName: 'x' }, '12'), { member: 12, memberName: 'x' });
});
test('larubot の口：道と渡す物。無い予定は、直す口が作る（入れる口へ回さない）。書けたかは state で分かる。その人がいなければ断られる。消えている予定を消すのは、済んだ扱い', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), seen: string[] = []; let gone = false;
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => {
    if (url.endsWith('/oauth/token')) return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); seen.push(`${init.method} ${decodeURIComponent(url.split('/companies/')[1])}`);
    if (url.includes('/busy')) return Response.json({ state: 'ok', busy: [{ start: '2027-01-06T10:00:00+09:00', end: '2027-01-06T11:00:00+09:00' }] }); if (url.includes('/members')) return Response.json({ items: [{ id: 12, name: '佐藤', state: 'ok' }, { id: 'x' }] });
    return gone ? Response.json({ error: 'not_found' }, { status: 404 }) : Response.json({ event: { ref: 'booking-1', state: 'reconnect' } });
  }) as unknown as typeof fetch });
  assert.deepEqual(await client.calendarMembers('c'), [{ id: 12, name: '佐藤', state: 'ok' }]); assert.deepEqual(await client.calendarBusy('c', { member: 12, from: '2027-01-06', to: '2027-01-07', except: 'booking-1' }), [{ start: Date.parse('2027-01-06T01:00:00Z'), end: Date.parse('2027-01-06T02:00:00Z') }]);
  const ev = { ref: 'booking-1', member: 12, start: 's', end: 'e', title: 't', description: '', location: '' }; assert.deepEqual(await client.putCalendarEvent('c', ev), { state: 'reconnect' }); gone = true; await assert.rejects(client.putCalendarEvent('c', ev), (e: LarubotApiError) => e.status === 404); await client.deleteCalendarEvent('c', 'booking-1');
  // 形が違うときに「予定なし」と読まない（予定のある時間に、予約が入ってしまう）
  const odd = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string) => Response.json(url.endsWith('/oauth/token') ? { access_token: 't', token_type: 'Bearer', expires_in: 300 } : { state: 'ok', slots: [] })) as unknown as typeof fetch }); await assert.rejects(odd.calendarBusy('c', { member: 12, from: '2027-01-06', to: '2027-01-07' }), /invalid_response/);
  assert.deepEqual(seen, ['GET c/calendar/members', 'GET c/calendar/busy?member=12&from=2027-01-06&to=2027-01-07&except=booking-1', 'PUT c/calendar/events/booking-1', 'PUT c/calendar/events/booking-1', 'DELETE c/calendar/events/booking-1']);
});
test('予定が入っている時間：state が ok のときだけ信じる（ほかは「空いている」ではなく「分からない」）。時刻の名前は from・to でも読む。1 件でも読めなければ「予定なし」にしない', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); let body: unknown = {};
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string) => Response.json(url.endsWith('/oauth/token') ? { access_token: 't', token_type: 'Bearer', expires_in: 300 } : body)) as unknown as typeof fetch });
  const q = { member: 12, from: '2027-01-06', to: '2027-01-07' }, one = { start: Date.parse('2027-01-06T01:00:00Z'), end: Date.parse('2027-01-06T02:00:00Z') };
  body = { state: 'ok', busy: [{ from: '2027-01-06T01:00:00Z', to: '2027-01-06T02:00:00Z' }] }; assert.deepEqual(await client.calendarBusy('c', q), [one]);
  body = { state: 'ok', busy: [{ from: 'a', to: 'b', start: '2027-01-06T01:00:00Z', end: '2027-01-06T02:00:00Z' }] }; assert.deepEqual(await client.calendarBusy('c', q), [one]);
  body = { state: 'ok', busy: [{ start: '2027-01-06T01:00:00Z', end: '2027-01-06T02:00:00Z' }, { begins: 'x' }] }; await assert.rejects(client.calendarBusy('c', q), /invalid_response/);
  body = { state: 'not_connected', busy: [] }; assert.deepEqual(await client.calendarBusy('c', q), []);
  for (const state of ['reconnect', 'unreadable']) { body = { state, busy: [] }; await assert.rejects(client.calendarBusy('c', q), new RegExp(`calendar_${state}`)); }
});
test('日付の書き方を断られたら、ほかの書き方で聞き直す。受け取られた書き方を覚える。ほかの理由の断りは、そのまま', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), asked: string[] = []; let answer = (from: string): Response => (/T.*\+09:00$/.test(from) ? Response.json({ state: 'ok', busy: [] }) : Response.json({ error: 'invalid_request', error_description: '形', fields: { from: '時刻も付けてください' } }, { status: 400 }));
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string) => {
    if (url.endsWith('/oauth/token')) return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); const from = new URL(url).searchParams.get('from')!; asked.push(from); return answer(from); }) as unknown as typeof fetch });
  const q = { member: 12, from: '2027-01-06', to: '2027-01-07' };
  assert.deepEqual(await client.calendarBusy('c', q), []); assert.deepEqual(await client.calendarBusy('c', q), []); assert.deepEqual(asked, ['2027-01-06', '2027-01-06T00:00:00+09:00', '2027-01-06T00:00:00+09:00']);
  asked.length = 0; answer = () => Response.json({ error: 'invalid_request', fields: { member: '会社の人ではありません' } }, { status: 400 });
  await assert.rejects(client.calendarBusy('c', q), (e: LarubotApiError) => e.status === 400 && e.fields === '{"member":"会社の人ではありません"}'); assert.equal(asked.length, 1);
  asked.length = 0; answer = () => Response.json({ error: 'invalid_request' }, { status: 400 }); await assert.rejects(client.calendarBusy('c', q), (e: LarubotApiError) => e.status === 400); assert.deepEqual(asked, ['2027-01-06T00:00:00+09:00', '2027-01-05T15:00:00Z', '2027-01-06']);
  asked.length = 0; answer = () => Response.json({ error: 'temporarily_unavailable' }, { status: 503 }); await assert.rejects(client.calendarBusy('c', q), (e: LarubotApiError) => e.status === 503); assert.equal(asked.length, 1);
});
test('次に空いている日も、予定表の分を引いてから', async () => {
  await withEnv(env, async () => { const d = db({ free: { a: ['10:00'], b: [] } }); assert.equal(await nextOpenDay(d as never, SITE, config(), { serviceId: 'cut', from: DAY }), DAY); });
});
test('本番の見張り：数と、だめな理由の名前だけ。名前も予定も出さない。審査用の会社は見ない', async () => {
  await withEnv({ ...env, LARUHP_STORE_SANDBOX_CIDS: 'cmp-shinsa' }, async () => {
    const d = memDb({ sites: ['cmp-1', 'cmp-1', 'cmp-2', 'cmp-shinsa'].map((company_public_id, i) => ({ id: String(i), company_public_id })) }), seen: string[] = [];
    const larubot = { meetings: async (c: string) => { seen.push(c); return { items: [], max: 1, canAdd: true }; }, calendarMembers: async (c: string) => { if (c === 'cmp-2') throw new LarubotApiError('not_found', 404); return [{ id: 12, name: '佐藤 太郎', state: 'ok' }, { id: 13, name: '鈴木', state: 'not_connected' }]; }, calendarBusy: async () => [{ start: 1, end: 2 }], mailStopped: async () => [], charges: async () => ({ items: [], odd: 0 }) };
    assert.deepEqual(await larubotLinkState(d, larubot), { companies: 2, meetings: 'ok', calendars: 'ok（2 人・つないでいる 1 人）', busy: 'ok', stopped: 'ok', charges: 'ok' }); assert.deepEqual(seen, ['cmp-1', 'cmp-2']);
    assert.equal((await larubotLinkState(d, { ...larubot, charges: async () => ({ items: [], odd: 2 }) }) as { charges: string }).charges, 'odd');
    const bad = await larubotLinkState(d, { ...larubot, meetings: async () => { throw new LarubotApiError('insufficient_scope', 403); }, calendarBusy: async () => { throw new LarubotApiError('invalid_request', 400, '日付の形', null, '{"from":"x"}'); }, mailStopped: async () => { throw new LarubotApiError('insufficient_scope', 403); } }) as { meetings: string; busy: string; stopped: string }; assert.deepEqual([bad.meetings, bad.busy, bad.stopped], ['403 insufficient_scope', '400 invalid_request 日付の形 {"from":"x"}', '403 insufficient_scope']); assert.equal(await larubotLinkState(d, null), 'not_used');
  });
});
