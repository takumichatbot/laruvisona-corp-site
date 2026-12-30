import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { LARU_ENV, memDb, withEnv, type MemRow } from './_mem-db.ts';
import { keepServerOwnedSettings } from '../lib/laru-entitlement.ts';
import { LarubotApiError, createHpServerClient } from '../lib/laru-auth/hp-server-client.ts';
import { near, nextMarks, pending, priceDayWeb, readMarks, readPriceDays, sayPrice, type PriceMark } from '../lib/price-day.ts';
import { amountsIn, pageAmounts, priceDone, priceNoteOf, sweepPriceDays, syncPriceDays, tellPriceDays } from '../lib/price-day-sync.ts';
import { defaultSchedule } from '../lib/scheduling/config.ts';
import { siteContentVersion } from '../lib/site-version.ts';
import type { SiteNews } from '../lib/site-notify.ts';
import type { Page } from '../types/laruHP.ts';

/* LARUbot で決めた「料金を変える日」を、ホームページの側でも知らせる。2026-12-31（larubot の「Web の返事 24」の 4 章） */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', S3 = '33333333-3333-4333-8333-333333333333';
const page = (blocks: unknown[], o: Partial<Page> = {}): Page => ({ id: 'p1', name: 'トップページ', path: '/', seo: {} as never, blocks: blocks as Page['blocks'], ...o });
const table = (...prices: string[]) => ({ id: 'b-price', type: 'price-table', data: { heading: 'メニューと料金', plans: prices.map((price, i) => ({ name: `メニュー${i + 1}`, price, period: '円' })) } });
const v2 = (blocks: unknown[]) => ({ v: 2, pages: [page(blocks)] });
const at = (day: string, hour = 10) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+09:00`);
const larubot = (days: Array<{ day: string; count: number }> | 'down') => { const asked: string[] = []; return { asked, api: { priceChanges: async (cid: string) => { asked.push(cid); if (days === 'down') throw new LarubotApiError('temporarily_unavailable', 503); return days; } } }; };
const mode = (run: () => Promise<void>) => withEnv({ ...LARU_ENV, LARUHP_STORE_SANDBOX_CIDS: 'cmp_review' }, run);
/** S1：公開中（料金表 5,000 円）・S2：同じ会社の、非公開・S3：別の会社の、予約のページだけ */
function world(o: { price?: string; draft?: string; menu?: number; data?: unknown } = {}) {
  const calendar = (site_id: string, price: number) => ({ site_id, version: 1, config: { ...defaultSchedule(), enabled: true, services: defaultSchedule().services.map((s) => ({ ...s, price })) } });
  const t: Record<string, MemRow[]> = {
    sites: [
      { id: S1, name: '喫茶 余白', user_id: 'u1', company_public_id: 'cmp_a', published: true, settings_json: {}, seo_json: {}, data: o.data ?? {}, blocks_json: v2([table(o.draft ?? o.price ?? '5,000')]), updated_at: '1' },
      { id: S2, name: '下書き', user_id: 'u1', company_public_id: 'cmp_a', published: false, settings_json: {}, data: {}, blocks_json: v2([table('9,999')]), updated_at: '1' },
      { id: S3, name: '整体 みなも', user_id: 'u2', company_public_id: 'cmp_b', published: false, settings_json: { bookingOnly: true }, data: {}, blocks_json: v2([]), updated_at: '1' },
    ],
    site_versions: [{ site_id: S1, blocks_json: v2([table(o.price ?? '5,000')]), seo_json: {}, created_at: '2026-12-20T00:00:00Z' }],
    hp_booking_calendars: [...(o.menu ? [calendar(S1, o.menu)] : []), calendar(S3, 4000)],
  };
  const db = memDb(t), site = (id = S1) => t.sites.find((s) => s.id === id)! as never;
  return { t, db, site, marks: (id = S1) => readMarks((t.sites.find((s) => s.id === id) as { data: unknown }).data), publish: (price: string) => { t.site_versions.push({ site_id: S1, blocks_json: v2([table(price)]), seo_json: {}, created_at: '2027-01-10T00:00:00Z' }); (t.sites[0] as MemRow).blocks_json = v2([table(price)]); } };
}

test('larubot の答え：日と件数だけを読む。形の違うものは捨てる。並びは近い順', () => {
  assert.deepEqual(readPriceDays({ cid: 'x', items: [{ day: '2027-02-01', count: 1 }, { day: '2027-01-10', count: 3 }, { day: '1/10', count: 3 }, { day: '2027-01-11', count: 0 }, null] }), [{ day: '2027-01-10', count: 3 }, { day: '2027-02-01', count: 1 }]);
  assert.deepEqual(readPriceDays({ items: [] }), []); assert.equal(readPriceDays({}), null); assert.equal(readPriceDays(null), null);
});
test('口：/price-changes を、フォームと同じ札で読む。会社が無い（404）は、予定なし。ほかの失敗は投げる', async () => {
  const key = { kid: 'k1', privateKey: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey } as never, seen: string[] = []; let status = 200;
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key, fetchImpl: (async (u: string, i: { body?: string }) => { if (String(u).includes('/token')) { seen.push(new URLSearchParams(i.body).get('scope') ?? ''); return Response.json({ access_token: 't', expires_in: 300, token_type: 'Bearer' }); } seen.push(String(u)); return status === 200 ? Response.json({ cid: 'cmp a', items: [{ day: '2027-01-10', count: 3 }] }) : Response.json({ error: 'x' }, { status }); }) as never });
  assert.deepEqual(await client.priceChanges('cmp a'), [{ day: '2027-01-10', count: 3 }]); assert.deepEqual(seen, ['hp.forms.write', 'https://larubot.tokyo/api/hp/v1/companies/cmp%20a/price-changes']);
  status = 404; assert.deepEqual(await client.priceChanges('cmp a'), []); status = 503; await assert.rejects(client.priceChanges('cmp a'));
});
test('金額を拾う：料金の欄と、文の中の円。資本金・給与・0 円は数えない。LARUbot から出す質問の節も数えない', () => {
  assert.deepEqual(amountsIn({ plans: [{ name: 'A', price: '６，６００' }, { name: 'B', price: '0' }, { name: 'C', price: 'お問い合わせください' }] }), ['6,600']);
  assert.deepEqual(amountsIn({ text: 'カットは 5,500 円〜、¥3,300〜¥4,400。\n資本金は 1,000万円です。送料 0円' }), ['5,500 円', '¥3,300〜¥4,400']);
  assert.deepEqual(amountsIn({ rows: [{ label: '資本金', value: '1,000万円' }, { label: '月給', value: '25万円〜' }, { label: '宿泊', value: '1.5万円' }] }), ['1.5万円']);
  const pages = [page([table('5,000'), { id: 'b-faq', type: 'faq', data: { source: 'laru', items: [{ q: '料金は？', a: '5,000円です' }] } }]), page([{ id: 'b-h', type: 'heading', data: { text: 'お品書き' } }, { id: 'b-2', type: 'paragraph', data: { text: 'コーヒー 600円' } }], { id: 'p2', name: 'お店のこと' })];
  assert.deepEqual(pageAmounts(pages), { list: ['5,000', '600円'], places: [{ page: 'p1', block: 'b-price', name: 'メニューと料金（トップページ）' }, { page: 'p2', block: 'b-2', name: 'お品書き（お店のこと）' }] });
});
test('控え：先の日は、larubot の一覧にあるものだけ。7 日前までは、いまの金額に合わせ直し、そのあとは変えない。過ぎた日は、いちばん新しい 1 つを 30 日まで', () => {
  const live = { web: 'w1', menu: '' }, first = nextMarks([], [{ day: '2027-01-20', count: 2 }], '2027-01-05', live); assert.deepEqual(first, [{ day: '2027-01-20', count: 2, ...live }]);
  assert.equal(nextMarks(first, [{ day: '2027-01-20', count: 2 }], '2027-01-12', { web: 'w2', menu: '' })[0].web, 'w2', '8 日前：合わせ直す');
  assert.deepEqual(nextMarks(first, [{ day: '2027-01-20', count: 5 }], '2027-01-13', { web: 'w2', menu: '' }), [{ day: '2027-01-20', count: 5, ...live }], '7 日前から：金額はそのまま、件数だけ');
  assert.deepEqual(nextMarks(first, [], '2027-01-13', live), [], 'その日をやめた');
  assert.equal(nextMarks(first, [], '2027-01-20', live).length, 1, 'その日になると、一覧から消える'); assert.equal(nextMarks(first, [], '2027-02-19', live).length, 1); assert.equal(nextMarks(first, [], '2027-02-20', live).length, 0, '30 日を過ぎた');
  assert.deepEqual(nextMarks([...first, { day: '2027-01-25', count: 1, ...live }], [{ day: '2027-02-10', count: 1 }], '2027-01-26', live).map((m) => m.day), ['2027-01-25', '2027-02-10']);
});
test('知らせるのは、7 日前から。過ぎた日（まだ前の金額のまま）が先。金額が変わっていれば出さない。金額の無いサイトには出さない', () => {
  const m = (day: string, o: Partial<PriceMark> = {}): PriceMark => ({ day, count: 3, web: 'w', menu: '', ...o }), live = { web: 'w', menu: '' };
  assert.equal(pending([m('2027-01-10')], '2027-01-02', live), null); assert.equal(pending([m('2027-01-10')], '2027-01-03', live)?.when, 'before'); assert.equal(pending([m('2027-01-10')], '2027-01-10', live)?.when, 'after');
  assert.deepEqual([pending([m('2027-01-08'), m('2027-01-10')], '2027-01-09', live)?.mark.day, pending([m('2027-01-08', { ok: true }), m('2027-01-10')], '2027-01-09', live)?.mark.day], ['2027-01-08', '2027-01-10']);
  assert.equal(pending([m('2027-01-10')], '2027-01-10', { web: 'new', menu: '' }), null); assert.equal(pending([m('2027-01-10', { web: '', menu: '' })], '2027-01-10', { web: '', menu: '' }), null);
  const both = m('2027-01-10', { menu: 'k' }), only = pending([both], '2027-01-10', { web: 'new', menu: 'k' }); assert.deepEqual([only?.site, only?.menu], [false, true]);
  assert.equal(near([m('2027-01-10')], '2027-02-10').length, 0);
});
test('文：日と、直す所。保存してあって公開していないときは、「公開し直す」を案内する', () => {
  const p = (o: object = {}) => ({ mark: { day: '2027-01-10', count: 3, web: 'w', menu: '' }, when: 'before' as const, site: true, menu: false, ...o });
  const a = sayPrice(p(), '2027-01-05', { places: '「メニューと料金」' }); assert.equal(a.title, '1月10日に、料金が変わります'); assert.equal(a.text, 'この日から、AI（チャット・電話）の答えが、新しい金額になります（LARUbot で決めた 3 件）。ホームページの料金も直してください。先に保存だけしておいて、当日に公開し直すこともできます。\n金額のある所：「メニューと料金」');
  const b = sayPrice(p({ when: 'after' }), '2027-01-10'); assert.equal(b.title, 'きょうから、料金が変わりました'); assert.equal(b.text, 'AI（チャット・電話）の答えは、もう新しい金額です（3 件）。ホームページの料金も直して、公開し直してください。'); assert.equal(sayPrice(p({ when: 'after' }), '2027-01-12').title, '1月10日に、料金が変わりました');
  assert.match(sayPrice(p({ when: 'after' }), '2027-01-12', { saved: true, places: '「x」' }).text, /新しい料金は、保存してあります。「公開し直す」を押すと、サイトに出ます。$/);
  assert.match(sayPrice(p({ when: 'after', site: false, menu: true }), '2027-01-12').text, /予約のメニューの料金も、直してください。$/); assert.match(sayPrice(p({ menu: true }), '2027-01-05').text, /ホームページの料金と、予約のメニューの料金も/);
  assert.equal(priceDayWeb(), 'https://larubot.tokyo/qa/price'); assert.equal(priceDayWeb('cmp a'), 'https://larubot.tokyo/qa/price?laru_co=cmp+a');
});
test('通し：読んで控える → 7 日前から出る → 新しい金額で公開すると消える。公開していないサイトには、控えない', async () => {
  await mode(async () => {
    const w = world(), l = larubot([{ day: '2027-01-10', count: 3 }]);
    assert.deepEqual(await syncPriceDays(w.db, 'cmp_a', { larubot: l.api, now: at('2027-01-03') }), { days: 1, wrote: 1 }); assert.equal(w.marks().length, 1); assert.equal(w.marks(S2).length, 0);
    assert.deepEqual(await syncPriceDays(w.db, 'cmp_a', { larubot: l.api, now: at('2027-01-03') }), { days: 1, wrote: 0 }, '変わらなければ書かない');
    const n = await priceNoteOf(w.db, w.site(), at('2027-01-04')); assert.deepEqual([n?.when, n?.menuOnly, n?.saved, n?.places], ['before', false, false, [{ page: 'p1', block: 'b-price', name: 'メニューと料金' }]]); assert.match(n!.text, /金額のある所：「メニューと料金」$/);
    // 直して保存しただけ：公開し直すまで残る（案内は変わる）。公開すると消える
    (w.t.sites[0] as MemRow).blocks_json = v2([table('5,500')]); const s = await priceNoteOf(w.db, w.site(), at('2027-01-10')); assert.deepEqual([s?.when, s?.saved], ['after', true]);
    w.publish('5,500'); assert.equal(await priceNoteOf(w.db, w.site(), at('2027-01-10')), null);
    // larubot が答えない：控えは、そのまま
    assert.equal(await syncPriceDays(w.db, 'cmp_a', { larubot: larubot('down').api, now: at('2027-01-05') }), null); assert.equal(w.marks().length, 1);
  });
});
test('予約のメニュー：ホームページだけ直したときは、メニューだけを知らせる。予約のページだけのサイトも', async () => {
  await mode(async () => {
    const w = world({ menu: 6000 }), l = larubot([{ day: '2027-01-10', count: 2 }]); await syncPriceDays(w.db, 'cmp_a', { larubot: l.api, now: at('2027-01-05') }); w.publish('5,500');
    const n = await priceNoteOf(w.db, w.site(), at('2027-01-11')); assert.deepEqual([n?.menuOnly, n?.places], [true, []]); assert.match(n!.text, /予約のメニューの料金も、直してください。$/);
    await syncPriceDays(w.db, 'cmp_b', { larubot: l.api, now: at('2027-01-05') }); assert.equal((await priceNoteOf(w.db, w.site(S3), at('2027-01-10')))?.menuOnly, true);
  });
});
test('「もう直しました」：来ている日の分だけを消す。ほかの会社のサイトには、書けない', async () => {
  await mode(async () => {
    const w = world(); await syncPriceDays(w.db, 'cmp_a', { larubot: larubot([{ day: '2027-01-10', count: 3 }, { day: '2027-01-15', count: 1 }]).api, now: at('2027-01-09') });
    assert.equal((await priceDone(w.db, S1, { column: 'company_public_id', value: 'cmp_b' }, at('2027-01-10'))).ok, false); assert.equal((await priceNoteOf(w.db, w.site(), at('2027-01-10')))?.when, 'after');
    assert.equal((await priceDone(w.db, S1, { column: 'company_public_id', value: 'cmp_a' }, at('2027-01-10'))).ok, true); assert.deepEqual(w.marks().map((m) => !!m.ok), [true, false]); assert.equal((await priceNoteOf(w.db, w.site(), at('2027-01-10')))?.when, 'before', '次の日は、また知らせる');
  });
});
test('見回り：公開しているサイトのある会社を、1 回ずつ。審査用の会社は読まない。読めない会社があっても、ほかは進む', async () => {
  await mode(async () => {
    const w = world(); w.t.sites.push({ id: 'x', name: '見本', company_public_id: 'cmp_review', published: true, settings_json: {}, data: {}, updated_at: '1' }); const l = larubot([{ day: '2027-01-10', count: 3 }]);
    assert.deepEqual(await sweepPriceDays(w.db, { larubot: l.api, now: at('2027-01-05', 23), pause: 0 }), { companies: 2, days: 2, wrote: 2, failed: 0 }); assert.deepEqual(l.asked.sort(), ['cmp_a', 'cmp_b']);
    assert.deepEqual(await sweepPriceDays(w.db, { larubot: larubot('down').api, pause: 0 }), { companies: 2, days: 0, wrote: 0, failed: 2 });
  });
  const none = larubot([]); await withEnv({ LARUHP_ACCOUNTS: undefined }, async () => { assert.deepEqual(await syncPriceDays(world().db, 'cmp_a', { larubot: none.api }), { days: 0, wrote: 0 }); }); assert.equal(none.asked.length, 0, '以前の形では、何もしない');
});
test('その日の朝：まだ前の金額のままの会社へ 1 回だけ。直してあれば出さない。送れなかったときは、次にもう一度', async () => {
  await mode(async () => {
    const told: Array<{ site: string } & Omit<SiteNews, 'mail'>> = []; let broken = false;
    const tell = (async (_db: unknown, site: { id: string }, n: SiteNews) => { if (broken) throw new Error('x'); const { mail, ...rest } = n; told.push({ site: site.id, ...rest }); const m = mail(); assert.match(m.subject, /^【LARU HP】きょうから、料金が変わりました$/); assert.match(m.text, /もう直しました/); return true; }) as never;
    const w = world(); await sweepPriceDays(w.db, { larubot: larubot([{ day: '2027-01-10', count: 3 }]).api, now: at('2027-01-05', 23), pause: 0 });
    assert.deepEqual(await tellPriceDays(w.db, { now: at('2027-01-09'), tell }), { due: 0, told: 0 });
    broken = true; assert.deepEqual(await tellPriceDays(w.db, { now: at('2027-01-10'), tell }), { due: 2, told: 0 }); broken = false;
    assert.deepEqual(await tellPriceDays(w.db, { now: at('2027-01-10'), tell }), { due: 2, told: 2 }); assert.deepEqual(await tellPriceDays(w.db, { now: at('2027-01-10', 11), tell }), { due: 0, told: 0 }, '2 回目は出さない');
    assert.deepEqual(told.map((x) => [x.site, x.title, x.body, x.app, x.kind]), [[S1, 'きょうから、料金が変わりました', '「喫茶 余白」のホームページの料金も、直してください。', `/laruHP/studio?siteId=${S1}`, undefined], [S3, 'きょうから、料金が変わりました', '「整体 みなも」の予約のメニューの料金も、直してください。', `/laruHP/booking/schedule?siteId=${S3}`, undefined]]);
    // 前の晩に、もう新しい金額で公開してある
    const done = world(); await syncPriceDays(done.db, 'cmp_a', { larubot: larubot([{ day: '2027-01-10', count: 3 }]).api, now: at('2027-01-05') }); done.publish('5,500'); assert.deepEqual(await tellPriceDays(done.db, { now: at('2027-01-10'), tell }), { due: 0, told: 0 });
    // サイトが 2 つの会社：知らせは 1 つ
    const two = world(); (two.t.sites[1] as MemRow).published = true; two.t.site_versions.push({ site_id: S2, blocks_json: v2([table('9,999')]), created_at: '2026-12-20T00:00:00Z' }); await syncPriceDays(two.db, 'cmp_a', { larubot: larubot([{ day: '2027-01-10', count: 3 }]).api, now: at('2027-01-05') });
    told.length = 0; assert.deepEqual(await tellPriceDays(two.db, { now: at('2027-01-10'), tell }), { due: 1, told: 1 }); assert.equal(told[0].body, '「喫茶 余白」「下書き」のホームページの料金も、直してください。'); assert.ok(two.marks(S1)[0].told && two.marks(S2)[0].told);
  });
});
test('サーバーの控えは、制作スタジオの版にかかわらない：料金を変える日（data）・止めた方の控え（laruMailLeft）を書いても、開いている編集の画面を断らない。画面の保存でも消えない', () => {
  const site = { name: 'x', blocks_json: [], seo_json: {}, settings_json: { accentColor: '#fff' } };
  assert.equal(siteContentVersion({ ...site, settings_json: { ...site.settings_json, laruMailLeft: ['n1'] } }), siteContentVersion(site)); assert.equal(siteContentVersion({ ...site, data: { priceDay: [{ day: '2027-01-10', count: 1 }] } } as never), siteContentVersion(site));
  assert.deepEqual(keepServerOwnedSettings({ laruMailLeft: ['n1'] }, { accentColor: '#000' }), { accentColor: '#000', laruMailLeft: ['n1'] }); assert.deepEqual(keepServerOwnedSettings({}, { laruMailLeft: ['x'] }), {}, '画面から入れることはできない');
});
test('つなぎ：30 分ごとに呼ぶ・ADMIN_SECRET で守る・アプリの中の口の表にある・料金の節に入口', () => {
  const server = read('server.js'); assert.match(server, /\/api\/cron\/price-day/); assert.match(server, /setInterval\(triggerPriceDay, 30 \* 60 \* 1000\)/); assert.match(read('app/api/cron/price-day/route.ts'), /requireBearer\(req, process\.env\.ADMIN_SECRET\)/);
  assert.match(read('lib/app-screens/internal-api.ts'), /'\/api\/sites\/\[id\]\/price-day'/); assert.match(read('lib/app-screens/hp/editor.ts'), /PRICE_BLOCKS\.has\(block\.type\)/); assert.match(read('app/laruHP/studio/page.tsx'), /PRICE_BLOCKS\.has\(selected\.type\) && price\.use && !price\.note && <PriceDayHint \/>/);
});
