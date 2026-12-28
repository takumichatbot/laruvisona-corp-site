// 打ち合わせ（LARUbot の「日程調整」）を、HP の予約のカレンダーにも出す（larubot の「Web の返事 22」の 8 章）。2026-12-28
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hpRegistry } from '../lib/app-screens/hp/index';
import type { Env } from '../lib/app-screens/registry';
import { defaultSchedule } from '../lib/scheduling/config';
import { forgetMeetings, meetingDays, meetingsOfMonth, meetingsOn, readMeetings } from '../lib/scheduling/day-meetings';

const ITEM = { id: 'mt_1', title: '30 分の打ち合わせ', start: '2027-01-06T05:00:00Z', end: '2027-01-06T05:30:00Z', over: false, guest: '山田 花子', member: { id: 2, name: '齋藤' }, where: 'Google Meet', url: 'https://meet.example/abc', by_ai: false, open: { screen: 'bot.meeting', params: { id: 'mt_1' } } };
const ctx = (o: { cid?: string; user?: string; token?: boolean } = {}) => ({ scope: { mode: 'larubot', cid: o.cid ?? 'cmp 1', perm: 'admin', userId: 'u' }, user: { id: o.user ?? 'u1' }, ...(o.token === false ? {} : { larubotToken: { value: 'tok', via: 'app' as const } }) }) as unknown as Parameters<typeof meetingsOfMonth>[0];
const server = (answer: () => Response | Promise<Response>) => { const asked: Array<{ url: string; auth: string | null }> = []; return { asked, fetchImpl: (async (url: string, init: RequestInit) => { asked.push({ url, auth: new Headers(init.headers).get('authorization') }); return answer(); }) as unknown as typeof fetch, issuer: 'https://larubot.tokyo' }; };
beforeEach(() => forgetMeetings());

test('答えの形：時刻の読めないもの・番号の無いものは出さない。https でない URL は付けない。時刻の順にならべる', () => {
  assert.deepEqual(readMeetings({ items: [{ ...ITEM, id: 'mt_2', start: '2027-01-07T01:00:00Z', url: 'javascript:alert(1)', by_ai: true, guest: '' }, ITEM, { ...ITEM, start: 'x' }, { ...ITEM, id: '../x' }, null] }), [
    { id: 'mt_1', title: '30 分の打ち合わせ', starts_at: '2027-01-06T05:00:00.000Z', ends_at: '2027-01-06T05:30:00.000Z', guest: '山田 花子', member: '齋藤', where: 'Google Meet', url: 'https://meet.example/abc', ai: false },
    { id: 'mt_2', title: '30 分の打ち合わせ', starts_at: '2027-01-07T01:00:00.000Z', ends_at: '2027-01-06T05:30:00.000Z', guest: '', member: '齋藤', where: 'Google Meet', url: '', ai: true },
  ]);
  assert.equal(readMeetings({ ok: true }), null); assert.equal(readMeetings(null), null);
});
test('月ごとに、開いている人の札で読む。1 分おぼえる（日を替えても、また聞かない）。人・会社・月ごとに分ける', async () => {
  const s = server(() => Response.json({ items: [ITEM] })), t = 1_000_000, get = (c: ReturnType<typeof ctx>, m = '2027-02', now = t) => meetingsOfMonth(c, m, { ...s, now: () => now });
  assert.equal((await get(ctx())).length, 1); assert.deepEqual(s.asked, [{ url: 'https://larubot.tokyo/api/v1/companies/cmp%201/meetings?from=2027-02-01&to=2027-02-28', auth: 'Bearer tok' }]); await get(ctx(), '2027-02', t + 50_000); assert.equal(s.asked.length, 1);
  await get(ctx(), '2027-02', t + 61_000); assert.equal(s.asked.length, 2); await get(ctx({ user: 'u2' })); await get(ctx({ cid: 'cmp 2' })); await get(ctx(), '2028-02'); assert.equal(s.asked.length, 5); assert.match(s.asked[4].url, /to=2028-02-29$/);
});
test('使っていない・読めない・答えないときは空（予約の画面は止めない）。札が無い・以前の形では、聞かない', async () => {
  for (const status of [404, 403, 500]) { forgetMeetings(); assert.deepEqual(await meetingsOfMonth(ctx(), '2027-01', server(() => Response.json({ error: 'x' }, { status }))), []); }
  forgetMeetings(); assert.deepEqual(await meetingsOfMonth(ctx(), '2027-01', server(() => { throw new Error('down'); })), []);
  forgetMeetings(); const s = server(() => Response.json({ items: [ITEM] })); assert.deepEqual(await meetingsOfMonth(ctx({ token: false }), '2027-01', s), []); assert.deepEqual(await meetingsOfMonth({ ...ctx(), scope: { mode: 'supabase', userId: 'u' } } as never, '2027-01', s), []); assert.deepEqual(await meetingsOfMonth(ctx(), 'いつか', s), []); assert.equal(s.asked.length, 0);
});
test('日ごとに分ける：日本の日付で', () => {
  const list = readMeetings({ items: [ITEM, { ...ITEM, id: 'b', start: '2027-01-06T15:30:00Z' }] })!; assert.deepEqual(meetingDays(list), { '2027-01-06': 1, '2027-01-07': 1 }); assert.deepEqual(meetingsOn(list, '2027-01-07').map((x) => x.id), ['b']);
});
test('アプリの予約管理：その日の打ち合わせを、予約の下に出す。押すと、日程調整のその 1 件。無い日は、欄ごと出さない', async () => {
  const SITE = '11111111-1111-4111-8111-111111111111', screen = async (meetings: unknown, ver = 7) => {
    const e = { api: async () => ({ status: 200, ok: true, data: { site: { id: SITE, name: '店', slug: 's', custom_domain: null, published: true }, config: { ...defaultSchedule(), enabled: true }, version: 1, day: '2027-01-06', appointments: [], blocks: [], events: [], month: { month: '2027-01', days: { '2027-01-06': 1 } }, ...(meetings ? { meetings } : {}) } }), ctx: { mode: 'larubot', user: { id: 'u' }, scope: { mode: 'larubot', userId: 'u', cid: 'c', perm: 'admin' } }, params: { site: SITE, date: '2027-01-06' }, now: new Date('2027-01-04T00:00:00Z'), ver } as unknown as Env;
    return (await hpRegistry.screen('hp.booking', e)).blocks.find((b) => b.type === 'list' && b.id === 'meetings') as { title?: string; items: Array<Record<string, unknown>> } | undefined;
  };
  const got = await screen(readMeetings({ items: [ITEM] })); assert.equal(got?.title, '1月6日（水）の打ち合わせ'); assert.deepEqual(got?.items, [{ id: 'mt_1', title: '山田 花子 様', sub: '14:00〜14:30・30 分の打ち合わせ・Google Meet', meta: '齋藤', badge: { text: '打ち合わせ', tone: 'line' }, open: { laru: { service: 'chat', screen: 'bot.meeting', params: { id: 'mt_1' } } } }]);
  assert.equal((await screen(readMeetings({ items: [ITEM] }), 3))?.items[0].open, undefined, '前の版のアプリ'); assert.equal(await screen(null), undefined);
});
test('つなぎ込み：予約の口が、その日の分と、月の数に足して返す。画面は、変える・消すボタンを出さない', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'), r = src('app/api/sites/[id]/schedule/route.ts');
  assert.match(r, /const meetings = meetingsOfMonth\(auth\.ctx, day\.slice\(0, 7\)\);/); assert.match(r, /days\[d\] = \(days\[d\] \|\| 0\) \+ n;/); assert.match(r, /met\.length \? \{ meetings: met \} : \{\}/);
  const web = src('components/scheduling/ScheduleManager.tsx'), part = web.slice(web.indexOf('data-meetings'), web.indexOf('<ShopEntry')); assert.ok(part.length > 100 && !/<button/.test(part));
});
