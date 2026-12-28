import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import type { HpContext } from '../lib/hp-account/context.ts';
import { endedMailHtml, type EndedMail } from '../lib/hp-account/company-sites.ts';
import { keepServerOwnedSettings } from '../lib/laru-entitlement.ts';
import { LarubotApiError } from '../lib/laru-auth/hp-server-client.ts';
import { publicLook, settingsLook } from '../lib/public-look.ts';
import { isBookingOnly, takesBookings } from '../lib/scheduling/booking-only.ts';
import { pagePlan, setBookingPage, sweepBookingPages } from '../lib/scheduling/booking-page.ts';
import { bookingSite, onlyBooking } from '../lib/scheduling/booking-site.ts';
import { defaultSchedule } from '../lib/scheduling/config.ts';
import { siteContentVersion } from '../lib/site-version.ts';
import { readSiteCreate } from '../lib/site-write-contract.ts';
import { STORE_CATALOG, productKey } from '../lib/store/catalog.ts';
import { memDb, type MemRow } from './_mem-db.ts';

// ホームページを公開しない会社の、予約のページ（lib/scheduling/booking-page.ts）。2026-12-28

const SITE = '11111111-1111-4111-8111-111111111111';
const larubot = (max: number | null | Error) => ({ meetings: async () => { if (max instanceof Error) throw max; return { items: [], max } as never; } });
const plans = (rows: MemRow[], store: MemRow[] = []) => memDb({ laruhp_company_plans: rows, laruhp_store_subscriptions: store });
const free = { cid: 'cmp_a', plan: 'free', subscription_status: 'active', is_suspended: false, features: {} };

test('印の読み方：true と書いてあるときだけ。公開しているサイトは、印が無くても予約を受ける', () => {
  assert.deepEqual([isBookingOnly({ bookingOnly: true }), isBookingOnly({ bookingOnly: 'true' }), isBookingOnly({}), isBookingOnly(null), isBookingOnly('true')], [true, false, false, false, false]);
  assert.deepEqual([takesBookings({ published: true }), takesBookings({ published: false }), takesBookings({ published: false, only: 'true' }), takesBookings({ published: false, settings_json: { bookingOnly: true } }), takesBookings(null)], [true, false, true, true, false]);
});

test('出してよい契約：LARU HP・アプリで買った LARUbot と LARU CALL・larubot で契約した有料プラン。無料だけの会社は出せない', async () => {
  const hp = plans([{ ...free, plan: 'hp' }]);
  assert.equal(await pagePlan(hp, 'cmp_a', larubot(new Error('呼ばない'))), 'ok');
  assert.equal(await pagePlan(plans([{ ...free, plan: 'hp', subscription_status: 'canceled' }]), 'cmp_a', larubot(1)), 'none');
  assert.equal(await pagePlan(plans([{ ...free, plan: 'hp', subscription_status: 'past_due' }]), 'cmp_a', larubot(1)), 'late', 'お支払いの遅れでは、出ているものを閉じない');
  // 商品の名前は、買ったときに控える形（lib/store/gateway.ts）と同じ作り方で
  const bought = (service: string, state: string) => STORE_CATALOG.filter((x) => x.service === service).map((x) => ({ cid: 'cmp_a', product: x.larubotProduct ?? productKey(x), state }));
  for (const [service, state, want] of [['bot', 'active', 'ok'], ['call', 'grace', 'ok'], ['hp', 'trial', 'ok'], ['call', 'billing_retry', 'late'], ['seo', 'active', 'none'], ['seo', 'billing_retry', 'none'], ['bot', 'expired', 'none']] as const)
    for (const row of bought(service, state)) assert.equal(await pagePlan(plans([free], [row]), 'cmp_a', larubot(1)), want, `${row.product} ${state}`);
  assert.deepEqual([await pagePlan(plans([free]), 'cmp_a', larubot(3)), await pagePlan(plans([free]), 'cmp_a', larubot(1)), await pagePlan(plans([]), 'cmp_a', larubot(5))], ['ok', 'none', 'ok'], '日程調整のリンクは、無料が 1 本・有料はもっと');
});

test('確かめられないときは unknown（閉じない）。larubot に無い会社は none。運営が止めた会社は、ほかの契約があっても none', async () => {
  assert.equal(await pagePlan(plans([free]), 'cmp_a', larubot(new Error('timeout'))), 'unknown');
  assert.equal(await pagePlan(plans([free]), 'cmp_a', larubot(new LarubotApiError('not_found', 404))), 'none');
  assert.equal(await pagePlan(memDb({ laruhp_company_plans: [free] }, { fail: (t) => t === 'laruhp_store_subscriptions' }), 'cmp_a', larubot(1)), 'unknown');
  assert.equal(await pagePlan(plans([{ ...free, is_suspended: true }], [{ cid: 'cmp_a', product: 'bot.starter.monthly', state: 'active' }]), 'cmp_a', larubot(9)), 'none');
});

test('毎晩：契約が無くなった会社の予約のページだけを閉じて、会社の人へ知らせる。公開したサイトは、印だけを外す。確かめられない会社は、そのまま', async () => {
  const site = (id: string, cid: string, published = false): MemRow => ({ id, company_public_id: cid, published, slug: id, custom_domain: null, updated_at: 'v1', settings_json: { bookingOnly: true, businessInfo: { phone: '03' } } });
  const rows = [site('s1', 'cmp_ok'), site('s2', 'cmp_end'), site('s3', 'cmp_ok', true), site('s4', 'cmp_wait'), { ...site('s5', 'cmp_end'), settings_json: {} }];
  // memDb は ->> の値を文字にしないので、印の列で絞る所だけ合わせる
  const db = memDb({ profiles: [{ id: 'u1', email: 'owner@example.com', larubot_company_public_id: 'cmp_end', last_login_at: '2026-12-01' }], sites: rows.map((s) => Object.assign(s, { name: `店 ${String(s.id)}` })), laruhp_company_plans: [{ ...free, cid: 'cmp_ok', plan: 'hp' }, { ...free, cid: 'cmp_end' }, { ...free, cid: 'cmp_wait' }], laruhp_store_subscriptions: [] });
  const from = db.from, only = { ...db, from: (t: string) => { const q = from(t); const eq = q.eq; q.eq = ((k: string, v: unknown) => eq(k, k === 'settings_json->>bookingOnly' ? true : v)) as typeof q.eq; return q; } };
  const mails: EndedMail[] = [];
  const r = await sweepBookingPages(only, { meetings: async (cid: string) => { if (cid === 'cmp_wait') throw new Error('down'); return { items: [], max: 1 } as never; } }, async (m) => { mails.push(m); return true; });
  assert.deepEqual(r, { open: 1, closed: 1, tidied: 1, unknown: 1 });
  assert.deepEqual(rows.map((s) => isBookingOnly(s.settings_json)), [true, false, false, true, false]);
  assert.deepEqual((rows[1].settings_json as MemRow).businessInfo, { phone: '03' }, 'ほかの設定は残す');
  assert.deepEqual(mails.map((m) => [m.to, m.sites.map((s) => s.name), /\/hp\/s2\/reserve$/.test(m.sites[0].url)]), [['owner@example.com', ['店 s2'], true]]);
  const html = endedMailHtml(mails[0].sites, 'https://laruvisona.jp', 'booking'); assert.match(html, /予約のページを閉じました/); assert.match(html, /laruvisona\.jp\/laruHP\/booking\/schedule/); assert.doesNotMatch(html, /サイトを非公開/);
  assert.equal(await sweepBookingPages(memDb({}, { fail: () => true }), null), null);
});

test('印は、サーバーだけが付け外しする：画面からの保存では変わらず、「未公開の変更」にも数えない', async () => {
  assert.deepEqual(keepServerOwnedSettings({}, { bookingOnly: true, accent: 'x' }), { accent: 'x' });
  assert.deepEqual(keepServerOwnedSettings({ bookingOnly: true }, { accent: 'y' }), { bookingOnly: true, accent: 'y' });
  const s = { name: '店', blocks_json: [], seo_json: {}, settings_json: { accent: 'x' } };
  assert.equal(siteContentVersion(s as never), siteContentVersion({ ...s, settings_json: { accent: 'x', bookingOnly: true } } as never));
  const row = { id: SITE, slug: 'a', custom_domain: null, published: false, settings_json: {}, updated_at: 'v1' }, db = memDb({ sites: [{ ...row }] });
  assert.equal(await setBookingPage(db, row, true), true); assert.equal(isBookingOnly(db.tables.sites[0].settings_json), true);
  assert.equal(await setBookingPage(db, row, false), true); assert.deepEqual(db.tables.sites[0].settings_json, {});
});

test('「予約だけ使う」で作るサイト：作成の決まりを通る。空の所は書かない・予約の欄だけを置く', async () => {
  const f = { name: ' 喫茶 余白 ', industry: 'restaurant', phone: '03-0000-0000', address: '' };
  const made = await readSiteCreate(new Request('http://x/api/sites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bookingSite(f)) }));
  assert.deepEqual([made.name, made.industry, made.settings], ['喫茶 余白', 'restaurant', { businessInfo: { phone: '03-0000-0000' } }]);
  assert.deepEqual((made.blocks as Array<{ type: string; data: { mode?: string } }>).map((b) => [b.type, b.data.mode]), [['booking', 'schedule']]);
  assert.ok(!('industry' in bookingSite({ ...f, industry: '' })));
});

test('色：選んでいなければ、いつもの青。選んだ色が明るくても、白い紙の上で読める濃さにする', () => {
  const plain = settingsLook(null), light = settingsLook({ design: { accent: '#ffe08a' } }), bad = settingsLook({ design: { accent: 'red;}' } });
  assert.deepEqual([plain.accent, plain.onAccent, bad.accent], ['#0369a1', '#ffffff', '#0369a1']);
  assert.equal(light.accent, '#ffe08a'); assert.notEqual(light.onAccent, '#ffffff'); assert.notEqual(light.accentPaper, '#ffe08a');
  assert.deepEqual(Object.keys(plain).sort(), Object.keys(publicLook('')).sort());
});

/* ── アプリの画面 ── */
type Call = { method: string; path: string; body?: unknown };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const no = (status: number, data: unknown): ApiResult => ({ status, ok: false, data });
function envOf(o: { perm?: 'admin' | 'member'; site?: MemRow | null; version?: number; ready?: boolean; params?: Record<string, string>; answer?: (c: Call) => ApiResult | undefined }) {
  const calls: Call[] = [], site = o.site === undefined ? { id: SITE, name: '店', slug: 'mise', custom_domain: null, published: false } : o.site;
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body }; calls.push(c);
    const a = o.answer?.(c); if (a) return a;
    if (method === 'GET' && path === '/api/sites') return ok({ sites: site ? [{ ...site, settings_json: site.bookingOnly ? { bookingOnly: true } : {} }] : [] });
    if (method === 'GET' && path.startsWith(`/api/sites/${SITE}/schedule`)) return ok({ site, config: { ...defaultSchedule(), enabled: true }, version: o.version ?? 2, seats: o.ready !== false, appointments: [], blocks: [], events: [], count: 0, migrationRequired: false });
    if (method === 'GET' && path.startsWith(`/api/sites/${SITE}`)) return ok({ site: { ...site, blocks_json: [], settings_json: site?.bookingOnly ? { bookingOnly: true } : {} } });
    return no(404, { error: 'Not found' });
  };
  const db = memDb({}, { fail: () => o.ready === false });
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm: o.perm ?? 'admin' }, db, service: () => db } as unknown as HpContext;
  const env: Env = { api, ctx, params: o.params ?? {}, now: new Date('2026-12-28T03:00:00Z'), ver: 4 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };
const form = (sc: Screen) => sc.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }> | undefined;
const words = (sc: Screen) => JSON.stringify(sc.blocks);

test('アプリ：サイトが 1 つも無い会社は、予約だけ使いはじめられる（管理者だけ。DB の用意ができるまでは、いままでの案内）', async () => {
  const { forgetSeatsReady } = await import('../lib/scheduling/seats-ready.ts');
  forgetSeatsReady();
  const before = await hpRegistry.screen('hp.booking', envOf({ site: null, ready: false }).env);
  assert.equal(form(before), undefined); assert.match(words(before), /まだサイトがありません/);
  const sc = await hpRegistry.screen('hp.booking', envOf({ site: null }).env);
  assert.deepEqual(form(sc)?.fields.map((f) => f.key), ['name', 'industry', 'phone', 'address']);
  const staff = await hpRegistry.screen('hp.booking', envOf({ site: null, perm: 'member' }).env);
  assert.equal(form(staff), undefined); assert.match(words(staff), /会社の管理者の方が、用意できます/);

  const a = envOf({ site: null, answer: (c) => (c.method === 'POST' ? ok({ site: { id: SITE } }) : undefined) });
  const done = await hpRegistry.run('booking.start', 'POST', op(a.env, { name: '喫茶 余白', industry: 'restaurant', phone: '', address: '' }));
  assert.deepEqual([done.open, (a.calls.at(-1)?.body as { name: string; industry: string }).industry], [{ screen: 'hp.booking', params: { site: SITE, tab: 'settings' } }, 'restaurant']);
  assert.ok((await failOf(hpRegistry.run('booking.start', 'POST', op(a.env, { name: ' ' })))).extra.fields?.name);
  forgetSeatsReady();
});

test('アプリ：設置・共有で、予約のページだけを出す・閉じる。断られたら、その理由をそのまま出す', async () => {
  const share = async (site: MemRow, version = 2) => words(await hpRegistry.screen('hp.booking', envOf({ site, version, params: { site: SITE, tab: 'share' } }).env));
  const closed = await share({ id: SITE, name: '店', slug: 'mise', custom_domain: null, published: false });
  assert.match(closed, /予約のページを出す/); assert.doesNotMatch(closed, /予約のページを閉じる/);
  const open = await share({ id: SITE, name: '店', slug: 'mise', custom_domain: null, published: false, bookingOnly: true });
  assert.match(open, /予約のページを閉じる/); assert.match(open, /mise\/reserve/);
  assert.doesNotMatch(await share({ id: SITE, name: '店', slug: 'mise', custom_domain: null, published: true }), /予約のページだけ/);
  assert.doesNotMatch(await share({ id: SITE, name: '店', slug: 'mise', custom_domain: null, published: false }, 0), /"予約のページを出す"/, '受付の設定が先');

  const a = envOf({ params: { site: SITE, open: '1' }, answer: (c) => (c.method === 'POST' ? ok({ open: true }) : undefined) });
  const done = await hpRegistry.run('booking.page', 'POST', op(a.env));
  assert.deepEqual(a.calls.find((c) => c.method === 'POST'), { method: 'POST', path: `/api/sites/${SITE}/schedule/page`, body: { open: true } }); assert.equal(done.screen?.screen, 'hp.booking');
  const b = envOf({ params: { site: SITE, open: '1' }, answer: (c) => (c.method === 'POST' ? no(403, { error: '予約のページは、有料プランで出せます。' }) : undefined) });
  assert.match((await failOf(hpRegistry.run('booking.page', 'POST', op(b.env)))).message, /有料プラン/);
});

test('どちらを先に案内するか：予約のほかに何も作っていないサイトでは予約のページ・ホームページを作りかけの人にはホームページ', async () => {
  const booking = { id: 'b', type: 'booking' }, hero = { id: 'h', type: 'hero' };
  assert.deepEqual([onlyBooking([booking]), onlyBooking([]), onlyBooking(null), onlyBooking({ v: 2, pages: [{ blocks: [booking] }, { blocks: [] }] }), onlyBooking([hero, booking]), onlyBooking({ v: 2, pages: [{ blocks: [booking] }, { blocks: [hero] }] })], [true, false, false, true, false, false]);
  const site = { id: SITE, name: '店', slug: 'mise', custom_domain: null, published: false };
  const order = async (blocks_json: unknown) => {
    const { env } = envOf({ site, params: { site: SITE, tab: 'share' }, answer: (c) => (c.path.startsWith(`/api/sites/${SITE}`) && !c.path.includes('/schedule') ? ok({ site: { ...site, blocks_json, settings_json: {} } }) : undefined) });
    return ((await hpRegistry.screen('hp.booking', env)).blocks.find((b) => b.type === 'steps') as Extract<Block, { type: 'steps' }>).items.slice(2).map((x) => [x.title.slice(0, 12), x.action?.style ?? '']);
  };
  assert.deepEqual(await order([booking]), [['予約のページだけを出す（', 'primary'], ['ホームページも作るとき：', 'primary']]);
  assert.deepEqual(await order([hero]), [['予約の欄を置いて、サイト', 'primary'], ['ホームページより先に、予', '']]);
});

test('アプリ：HP の画面の状態は「予約のページだけ公開中」', async () => {
  const sc = await hpRegistry.screen('hp.home', envOf({ site: { id: SITE, name: '店', slug: 'mise', custom_domain: null, published: false, bookingOnly: true, industry: null, created_at: null, updated_at: null, view_count: 0 }, params: { site: SITE } }).env);
  assert.match(sc.sub ?? '', /予約のページだけ公開中/);
});
