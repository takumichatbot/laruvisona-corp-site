// サイトの数字：公開ページのスクリプト（訪問・押された数）・数え方（日本の日付・前の期間・AI とお店の予約を混ぜない）・ページの名前。2026-12-28
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { memDb } from './_mem-db.ts';
import { addUp, changeOf, dayStart, lastDays, LINK_ACTS, loadMany, loadNumbers, pageTitle, rateOf, readAct, type Tap } from '../lib/site-numbers.ts';
import { weeklyReport } from '../lib/weekly-report.ts';
import { articlePageHtml, listPageHtml } from '../lib/hp-article-html.ts';
import { analyticsTrackingScript, parseHeatmapEvents, parsePageview, signAnalyticsSite } from '../lib/analytics-contract.ts';

process.env.ANALYTICS_SIGNING_SECRET = 'a'.repeat(64);
const SITE = '11111111-1111-4111-8111-111111111111';
const kind = (href: string) => (Object.keys(LINK_ACTS) as Tap[]).find((k) => LINK_ACTS[k].test(href)) ?? null;

test('押されたリンクの見分け：電話・LINE・地図。LINE で送る・シェア・ふつうのリンクは数えない', () => {
  assert.equal(kind('tel:03-1234-5678'), 'tel');
  for (const u of ['https://lin.ee/abc', 'https://line.me/R/ti/p/%40yuian', 'https://page.line.me/yuian', 'https://liff.line.me/123-abc']) assert.equal(kind(u), 'line', u);
  for (const u of ['https://www.google.com/maps/search/?api=1&query=x', 'https://www.google.co.jp/maps/place/x', 'https://maps.google.com/?q=x', 'https://maps.app.goo.gl/x', 'https://goo.gl/maps/x', 'https://maps.apple.com/?q=x', 'geo:35,139']) assert.equal(kind(u), 'map', u);
  for (const u of ['https://line.me/R/msg/text/?x', 'https://line.me/R/share?text=x', 'https://social-plugins.line.me/lineit/share?url=x', 'https://online.me/x', 'https://www.google.com/search?q=maps', 'https://evil.example/google.com/maps', 'mailto:a@example.com', '#contact']) assert.equal(kind(u), null, u);
});

/** 公開ページの代わり：送られたものを、受け口と同じ読み方で読む */
function open(o: { url: string; referrer?: string; path?: string }) {
  const u = new URL(o.url), on: Record<string, Array<(e: unknown) => void>> = {}, sent: Array<{ url: string; body: unknown }> = [];
  const listen = (k: string, f: (e: unknown) => void) => { (on[k] ??= []).push(f); };
  const w: Record<string, unknown> = {
    location: { origin: u.origin, pathname: u.pathname }, crypto: globalThis.crypto, innerWidth: 390, innerHeight: 800, scrollY: 0, setInterval: () => 0, encodeURIComponent, Uint8Array,
    document: { referrer: o.referrer ?? '', documentElement: { scrollHeight: 2400 }, body: { scrollHeight: 2400 }, addEventListener: listen }, addEventListener: listen,
    fetch: (url: string, init: { body: string }) => { sent.push({ url, body: JSON.parse(init.body) }); return Promise.resolve(); },
  };
  w.window = w;
  const box = vm.createContext(w);
  vm.runInContext(analyticsTrackingScript('yuian', signAnalyticsSite('yuian'), o.path ?? '/'), box);
  const fire = (k: string, e: unknown = {}) => (on[k] ?? []).forEach((f) => f(e));
  const press = (href: string, type = 'click', button = 0) => { const a = { href, closest: () => a }; fire(type, { type, button, target: a, clientX: 10, clientY: 20 }); };
  const events = () => sent.filter((s) => s.url.startsWith('/api/heatmap')).flatMap((s) => parseHeatmapEvents(s.body));
  return { w, press, fire, sent, events, view: () => parsePageview(sent[0].body), acts: () => events().flatMap((e) => readAct(e.path) ?? []) };
}

test('訪問は、サイトの外から来たときだけ。サイトの中で移っただけのときは、開かれたページの数だけに入る', () => {
  const first = (url: string, referrer?: string) => open({ url, referrer }).view().first;
  assert.equal(first('https://yuian.example/'), true);
  assert.equal(first('https://yuian.example/menu', 'https://www.google.com/'), true);
  assert.equal(first('https://yuian.example/menu', 'https://yuian.example/'), false);
  assert.equal(first('https://yuian.example/menu', 'https://yuian.example.evil.test/'), true, '似た名前の別のサイト');
  // 同じドメインに並ぶ、よそのお店のサイト（/hp/<slug>）から来た人は、訪問
  assert.equal(first('https://laruhp.com/hp/yuian/menu', 'https://laruhp.com/hp/yuian'), false);
  assert.equal(first('https://laruhp.com/hp/yuian/menu', 'https://laruhp.com/hp/yuian?lang=en'), false);
  assert.equal(first('https://laruhp.com/hp/yuian', 'https://laruhp.com/hp/yuian-2'), true);
  assert.equal(first('https://laruhp.com/hp/yuian', 'https://laruhp.com/demo'), true);
  const v = open({ url: 'https://yuian.example/menu', path: '/menu' }).view();
  assert.deepEqual([v.seen?.path, v.seen?.viewport_w, v.seen?.viewport_h], ['/menu', 390, 2400]);
});

test('電話・LINE・地図は、押したらすぐ送る。1 回開いたあいだに、同じ物は 1 回だけ', () => {
  const p = open({ url: 'https://yuian.example/menu', path: '/menu' });
  p.press('tel:0312345678'); p.press('tel:0312345678'); p.press('https://lin.ee/x'); p.press('https://maps.app.goo.gl/x', 'auxclick', 1); p.press('https://maps.app.goo.gl/x', 'auxclick', 2);
  p.press('https://yuian.example/style');
  assert.deepEqual(p.acts(), ['tel', 'line', 'map'], '離れるのを待たない');
  assert.equal(p.events().find((e) => readAct(e.path) === 'tel')!.path, 'act:tel:/menu');
  // つないだフォームが受け付けられたときに、部品の側から呼ぶ
  (p.w.lhpAct as (k: string) => void)('form');
  assert.deepEqual(p.acts(), ['tel', 'line', 'map', 'form']);
  // 押された所（ヒートマップ）には、今までどおり全部入る
  p.fire('pagehide');
  assert.equal(p.events().filter((e) => e.event_type === 'click' && e.path === '/menu' && e.x === 10 && e.y === 20).length, 4);
  assert.throws(() => parseHeatmapEvents([{ type: 'act', act: 'mail', path: '/', viewport: { w: 390, h: 800 }, sessionId: SITE }]), /invalid_event/);
});

test('どこまで読まれたかは、画面に出す 25% ごとに 1 回だけ送る', () => {
  const p = open({ url: 'https://yuian.example/' });
  for (const y of [10, 200, 390, 410, 500, 420, 1200, 1600]) { p.w.scrollY = y; p.fire('scroll'); }
  p.fire('pagehide');
  assert.deepEqual(p.events().map((e) => e.scroll_depth), [25, 75, 100]);
});

const NOW = new Date('2026-12-28T01:00:00Z');   // 日本では 12/28 10:00
const at = (jst: string) => new Date(`${jst}+09:00`).toISOString();
const row = (o: Record<string, unknown>) => ({ site_id: SITE, ...o });
const act = (path: string, created_at: string) => row({ event_type: 'click', path, created_at, x: null, y: null });
const seen = (path: string, created_at: string) => row({ event_type: 'scroll', scroll_depth: 0, path, created_at });

test('数え方：日本の日付・前の期間・予約はサイトから入った分だけ・つないだフォームも問い合わせに', async () => {
  assert.deepEqual(lastDays(NOW, 3), ['2026-12-26', '2026-12-27', '2026-12-28']); assert.equal(dayStart('2026-12-28'), '2026-12-27T15:00:00.000Z');
  const db = memDb({
    daily_views: [row({ date: '2026-12-28', views: 30 }), row({ date: '2026-12-22', views: 10 }), row({ date: '2026-12-21', views: 20 }), row({ date: '2026-12-14', views: 99 }), { site_id: 'x', date: '2026-12-28', views: 500 }],
    contacts: [
      row({ type: 'contact', created_at: at('2026-12-28T00:10:00') }), row({ type: 'contact', created_at: at('2026-12-22T00:00:00') }), row({ type: 'booking', created_at: at('2026-12-27T12:00:00') }),
      row({ type: 'contact', created_at: at('2026-12-21T23:59:00') }), row({ type: 'contact', created_at: at('2026-12-14T12:00:00') }), { site_id: 'x', type: 'contact', created_at: at('2026-12-28T00:10:00') },
      row({ type: 'booking', created_at: at('2026-12-28T09:00:00'), extra_fields: { appointment_id: 'a1' } }),
    ],
    hp_booking_events: [
      row({ action: 'created', via: null, created_at: at('2026-12-28T09:00:00') }), row({ action: 'created', via: 'web', created_at: at('2026-12-27T09:00:00') }),
      row({ action: 'created', via: 'call', created_at: at('2026-12-27T09:00:00') }), row({ action: 'created', via: 'chat', created_at: at('2026-12-27T09:00:00') }),
      row({ action: 'entered', via: null, created_at: at('2026-12-27T09:00:00') }), row({ action: 'cancel', via: null, created_at: at('2026-12-27T10:00:00') }), row({ action: 'created', via: null, created_at: at('2026-12-20T09:00:00') }),
    ],
    hp_orders: [row({ created_at: at('2026-12-25T09:00:00') })],
    heatmap_events: [
      act('act:tel:/', at('2026-12-28T08:00:00')), act('act:tel:/menu', at('2026-12-23T08:00:00')), act('act:line:/', at('2026-12-28T08:00:00')), act('act:map:/', at('2026-12-20T08:00:00')), act('act:form:/contact', at('2026-12-26T08:00:00')),
      act('act:meet:/', at('2026-12-26T09:00:00')), act('aff:abc123.0:/', at('2026-12-28T08:00:00')), act('/', at('2026-12-28T08:00:00')),
      seen('/', at('2026-12-28T08:00:00')), seen('/', at('2026-12-27T08:00:00')), seen('/menu', at('2026-12-27T08:01:00')), seen('/menu', at('2026-12-20T08:01:00')),
    ],
  });
  const n = (await loadNumbers(db, SITE, { days: 7, now: NOW, pages: true }))!;
  assert.deepEqual(n.now, { views: 40, contacts: 3, bookings: 4, orders: 1, tel: 2, line: 1, map: 0 });
  assert.deepEqual(n.before, { views: 20, contacts: 1, bookings: 1, orders: 0, tel: 0, line: 0, map: 1 });
  assert.equal(n.rate, 20); assert.equal(n.days.length, 7); assert.equal(n.tapsPartial, true);
  assert.deepEqual(n.days.at(-1), { date: '2026-12-28', views: 30, contacts: 1, bookings: 1, orders: 0 }); assert.deepEqual(n.days[0], { date: '2026-12-22', views: 10, contacts: 1, bookings: 0, orders: 0 });
  assert.deepEqual(n.pages, [{ path: '/', views: 2 }, { path: '/menu', views: 1 }]);
  assert.equal((await loadNumbers(db, SITE, { days: 7, now: new Date('2027-01-20T01:00:00Z') }))!.tapsPartial, false);
  assert.deepEqual((await loadNumbers(db, SITE, { days: 7, now: NOW }))!.pages, [], 'ページの数は、頼まれたときだけ読む');
  for (const table of ['daily_views', 'contacts', 'hp_booking_events', 'hp_orders', 'heatmap_events']) assert.equal(await loadNumbers(memDb(db.tables, { fail: (t) => t === table }), SITE, { days: 7, now: NOW }), null, `${table} が読めないときは、0 と書かない`);
});

test('割合：訪問が無いときは出さない・前の期間が少ないときは比べない', () => {
  assert.equal(rateOf({ views: 0, contacts: 2, bookings: 0, orders: 0 }), null); assert.equal(rateOf({ views: 3, contacts: 5, bookings: 0, orders: 0 }), 100); assert.equal(rateOf({ views: 300, contacts: 4, bookings: 3, orders: 0 }), 2.3);
  assert.equal(changeOf(8, 4), null); assert.equal(changeOf(6, 5), 20); assert.equal(changeOf(0, 10), -100);
});

test('ページの名前：お店が付けた名前・決まったページ・記事の題', () => {
  const pages = [{ name: 'ホーム', path: '/' }, { name: 'メニュー', path: '/menu' }, { name: ' ', path: '/x' }], id = '22222222-2222-4222-8222-222222222222';
  assert.deepEqual(['/', '/menu', '/x', '/reserve', '/shop', '/articles', `/post/${id}`, '/articles/%E8%A8%98', '/toString'].map((p) => pageTitle(p, pages, { [id]: '冬の営業' })),
    ['トップ', 'メニュー', '/x', '予約のページ', 'ショップ', 'コラムの一覧', '記事「冬の営業」', 'コラム 記', '/toString']);
  assert.equal(pageTitle(`/post/${id}`, pages), '消した記事');
});

test('毎週のメール：きのうまでの 7 日。今日の途中の数は入れない・サイトが 2 つ以上のときは、サイトごとの数も', async () => {
  const S2 = '33333333-3333-4333-8333-333333333333';
  const db = memDb({
    daily_views: [row({ date: '2026-12-28', views: 900 }), row({ date: '2026-12-27', views: 42 }), row({ date: '2026-12-21', views: 8 }), row({ date: '2026-12-20', views: 25 }), { site_id: S2, date: '2026-12-25', views: 60 }],
    contacts: [row({ type: 'contact', created_at: at('2026-12-27T23:59:00') }), row({ type: 'contact', created_at: at('2026-12-28T00:00:00') }), { site_id: S2, type: 'booking', created_at: at('2026-12-22T09:00:00') }],
    hp_booking_events: [], hp_orders: [], heatmap_events: [act('act:tel:/', at('2026-12-26T09:00:00')), act('act:map:/', at('2026-12-28T09:00:00'))],
  });
  const yesterday = new Date(Date.parse(dayStart('2026-12-28')) - 1), days = lastDays(yesterday, 7);
  assert.deepEqual([days[0], days[6]], ['2026-12-21', '2026-12-27']);
  const m = (await loadMany(db, [SITE, S2], { days: 7, now: yesterday }))!, now = addUp([...m.values()].map((n) => n.now)), before = addUp([...m.values()].map((n) => n.before));
  assert.deepEqual(m.get(SITE)!.now, { views: 50, contacts: 1, bookings: 0, orders: 0, tel: 1, line: 0, map: 0 });
  assert.deepEqual([now.views, now.contacts, now.bookings, before.views], [110, 1, 1, 25]);
  const base = { app: 'https://laruvisona.jp', userName: '<b>齋藤</b>', days, now, before, unread: 2, hidden: 1, bySite: [{ id: S2, name: '<i>A 店</i>', now: m.get(S2)!.now }, { id: SITE, name: 'B 店', now: m.get(SITE)!.now }] };
  const r = weeklyReport(base);
  assert.equal(r.subject, '【LARU HP】今週のサイトレポート（訪問110回・問い合わせ1件・予約1件）');
  assert.match(r.html, /12月21日〜12月27日の数字です/); assert.match(r.html, /&lt;b&gt;齋藤/); assert.match(r.html, /&lt;i&gt;A 店/); assert.match(r.html, />60</); assert.match(r.html, /前の週 25/); assert.match(r.html, /2 件あります/); assert.match(r.html, /laruHP\/analytics/);
  assert.doesNotMatch(r.html, /注文|<b>齋藤|<i>A 店/, '注文の無い会社に、注文の欄は出さない');
  const one = weeklyReport({ ...base, bySite: base.bySite.slice(0, 1), unread: 0, hidden: 0 }).html;
  assert.doesNotMatch(one, /A 店|まだ読んでいない|まだ公開していない/); assert.match(one, new RegExp(`laruHP/analytics\\?siteId=${S2}"`), 'サイトが 1 つなら、そのサイトの数字を開く');
  assert.match(weeklyReport({ ...base, bySite: Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `店${i}`, now })) }).html, /ほか 2 サイト/);
});

test('LARU SEO の記事のページ：検索から直接来た人も、サイトの訪問に数える。サイトの名前が無い・見つからないページには置かない', () => {
  const site = { base: 'https://yuian.example', siteName: '結い庵', design: null, fontFamily: '', slug: 'yuian' };
  const list = (s2: typeof site | Omit<typeof site, 'slug'>) => listPageHtml({ site: s2, items: [], page: 1, hasNext: false, index: true });
  assert.match(list(site), /"slug":"yuian","token":"[0-9a-f]{64}","path":"\/articles"/);
  const article = { id: 1, slug: 'hiyake', title: '日焼けした髪', html: '<p>本文</p>', metaDescription: '', thumbnailUrl: null, leadImageUrl: null, publishedAt: null, updatedAt: null, author: null, indexable: true, isPrimaryTarget: true, canonicalUrl: null };
  assert.match(articlePageHtml({ site, article: article as never, canonical: null, index: true, related: [] }), /"path":"\/articles\/hiyake"/);
  const { slug: _slug, ...bare } = site; void _slug;
  assert.doesNotMatch(list(bare), /api\/pageview/);
});
