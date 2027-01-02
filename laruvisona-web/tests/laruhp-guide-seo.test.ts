import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { ARTICLES } from '../app/laruHP/articles/articles-data';
import { parseItem, type ContentItem } from '../lib/hp-seo-content';
import { GUIDE_ID, guideArticle, guideDate, guideIndex, guideItems, guideSlug, keeper, mixGuides, nearGuides, readingMinutes, tidyGuideHtml, tradesIn } from '../lib/laruhp-guide';
import { laruHpSitemapXml, publicPathFromLegacy } from '../lib/laruhp-public';
import { proxy } from '../proxy';
// 作成ガイドに、LARU SEO の記事を混ぜる（larubot の「Web の返事 27」）。2027-01-03

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const raw = (slug: string, o: Record<string, unknown> = {}) => ({ id: 1, slug, title: `題 ${slug}`, meta_description: '説明', thumbnail_url: null, published_at: '2027-01-02T16:30:00.000001', updated_at: '2027-01-03T01:02:03.456789', canonical_url: `https://laruhp.com/articles/${slug}`, ...o });
const item = (slug: string, o: Record<string, unknown> = {}): ContentItem => parseItem(raw(slug, o))!;
const req = (path: string, host = 'laruhp.com') => new NextRequest(`https://${host}${path}`, { headers: { host } });

test('一覧：25 本と混ぜて新しい順。同じ slug は 25 本の方。日付の無いものは出さない。口が読めなければ 25 本だけ', () => {
  const all = mixGuides(ARTICLES, [item('new-one'), item('between', { published_at: '2026-09-18T00:00:00' }), item(ARTICLES[0].slug), item('no-date', { published_at: null, updated_at: null })]);
  assert.equal(all.length, ARTICLES.length + 2); assert.equal(all[0].slug, 'new-one'); assert.equal(all[0].category, 'HP作成ガイド'); assert.equal(all[0].readingTime, 0);
  assert.equal(all.filter((a) => a.slug === ARTICLES[0].slug).length, 1); assert.equal(all.find((a) => a.slug === ARTICLES[0].slug)!.title, ARTICLES[0].title);
  const times = all.map((a) => Date.parse(a.publishedAt)); assert.deepEqual(times, [...times].sort((x, y) => y - x));
  const at = all.findIndex((a) => a.slug === 'between'); assert.ok(all[at - 1].publishedAt > '2026-09-18' && all[at + 1].publishedAt < '2026-09-18');
  // 同じ日の記事は、もとの順のまま
  const own = mixGuides(ARTICLES, []); assert.equal(own.length, 25); const day = own.filter((a) => a.publishedAt === '2026-09-19').map((a) => a.slug); assert.deepEqual(day, ARTICLES.filter((a) => a.publishedAt === '2026-09-19').map((a) => a.slug));
});

test('控え：5 分は読み直さない。届かないときは前のものを 1 日まで。1 分は、たずね直さない', async () => {
  let now = 0, reads = 0, answer: string | null = 'A'; const get = keeper(async () => { reads++; return answer; }, { now: () => now, wait: () => new Promise(() => {}) });
  assert.equal(await get(), 'A'); now = 4 * 60_000; answer = 'B'; assert.equal(await get(), 'A'); assert.equal(reads, 1);
  now = 6 * 60_000; assert.equal(await get(), 'B', '5 分を過ぎたら読み直す'); assert.equal(reads, 2);
  answer = null; now = 12 * 60_000; assert.equal(await get(), 'B', '届かないあいだは前のもの'); assert.equal(reads, 3);
  now += 30_000; assert.equal(await get(), 'B'); assert.equal(reads, 3, '1 分は、たずね直さない'); now += 40_000; await get(); assert.equal(reads, 4);
  now = 26 * 60 * 60_000; assert.equal(await get(), null, '1 日を過ぎたら、古いものは出さない');
  // 遅いとき：前のものがあれば、待たずに返す。届いた分は、次から使う
  let open: (v: string) => void = () => {}; let t = 0; const slow = keeper((k) => (t === 0 ? Promise.resolve(`${k}1`) : new Promise<string>((r) => { open = r; })), { now: () => t, wait: () => (t === 0 ? new Promise(() => {}) : Promise.resolve()) });
  assert.equal(await slow('x'), 'x1'); t = 6 * 60_000; assert.equal(await slow('x'), 'x1'); open('x2'); await new Promise((r) => setTimeout(r, 0)); assert.equal(await slow('x'), 'x2');
  // 投げても、止まらない
  assert.equal(await keeper(async () => { throw new Error('x'); })('k'), null);
});

test('住所の番号：ある記事は出す・名前が変われば 301・無ければ 404・消したら 410・読めなければ 503。25 本は、口にたずねない', async (t) => {
  const asked: string[] = [], real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const page = (slug: string, o: Record<string, unknown> = {}) => ({ ...raw(slug, o), content_html: '<p>本文</p>', indexable: true, is_primary_target: true });
  globalThis.fetch = (async (u: string | URL | Request) => {
    const url = new URL(String(u)); asked.push(url.pathname + url.search);
    const m = /^\/api\/seo\/content\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname); assert.equal(m?.[1], GUIDE_ID);
    if (!m![2]) return J({ items: [raw('live'), raw('elsewhere', { canonical_url: 'https://example.com/a' }), raw('hp-sakusei-cost')], has_next: false, total: 3, publication: {} });
    if (m![2] === 'live' || m![2] === 'renamed') return J(page(m![2]));
    if (m![2] === 'old') return J({ error: 'moved', slug: 'middle' }, 404); if (m![2] === 'middle') return J({ error: 'moved', slug: 'renamed' }, 404);
    if (m![2] === 'old-own') return J({ error: 'moved', slug: 'hp-sakusei-cost' }, 404);
    if (m![2] === 'gone') return J({ error: 'gone' }, 410); if (m![2] === 'broken') return J({}, 500);
    return J({ error: 'not_found' }, 404);
  }) as typeof fetch;
  const ok = await proxy(req('/articles/live?from=x')); assert.deepEqual([ok.status, ok.headers.get('x-middleware-rewrite')], [200, 'https://laruhp.com/laruHP/guide/article/live?from=x']); assert.match(ok.headers.get('cache-control')!, /s-maxage=300/);
  for (const [from, to] of [['old', 'renamed'], ['old-own', 'hp-sakusei-cost']]) { const r = await proxy(req(`/articles/${from}?a=1`)); assert.deepEqual([r.status, r.headers.get('location')], [301, `https://laruhp.com/articles/${to}?a=1`]); }
  const gone = await proxy(req('/articles/gone')); assert.deepEqual([gone.status, gone.headers.get('x-middleware-rewrite')], [410, 'https://laruhp.com/laruHP/guide/nowhere?why=gone']);
  const none = await proxy(req('/articles/none')); assert.deepEqual([none.status, none.headers.get('x-middleware-rewrite')], [404, 'https://laruhp.com/laruHP/guide/nowhere']);
  const busy = await proxy(req('/articles/broken')); assert.deepEqual([busy.status, busy.headers.get('retry-after'), busy.headers.get('cache-control')], [503, '300', 'no-store']);
  const before = asked.length; await proxy(req('/articles/hp-sakusei-cost')); await proxy(req('/articles/a/b')); await proxy(req('/articles/..%2Fx')); assert.equal(asked.length, before, '25 本と、形の違う住所は、たずねない');
  assert.ok(asked.some((x) => x.endsWith('/live?parts=1')), '部品の形（parts=1）でもらう');
  // サイトマップ：正規の住所がここのものだけを、更新の日時つきで足す
  const map = await (await proxy(req('/sitemap.xml'))).text();
  assert.match(map, /<url><loc>https:\/\/laruhp\.com\/articles\/live<\/loc><lastmod>2027-01-03T01:02:03Z<\/lastmod><priority>0\.7<\/priority><\/url><\/urlset>$/); assert.doesNotMatch(map, /example\.com/); assert.equal(map.split('/articles/hp-sakusei-cost<').length, 2, '同じ記事を 2 回のせない');
  assert.deepEqual((await guideItems()).map((x) => x.slug), ['live']); assert.equal((await guideArticle('hp-sakusei-cost'))?.kind, 'not_found');
  assert.ok(asked.some((x) => x.endsWith('?page=1&limit=100')));
});

test('中の住所は、公開の住所へ。地図は、足すものが無ければ今までどおり', () => {
  assert.equal(publicPathFromLegacy('/laruHP/guide/article/live'), '/articles/live'); assert.equal(publicPathFromLegacy('/laruHP/guide/article/a/b'), null);
  assert.equal(guideSlug('/articles/live'), 'live'); for (const p of ['/articles', '/articles/', '/articles/hp-sakusei-cost', '/articles/a/b', '/x/live', '/articles/%E3%81%82']) assert.equal(guideSlug(p), null, p);
  assert.equal(laruHpSitemapXml('2027-01-02', []), laruHpSitemapXml('2027-01-02')); assert.match(laruHpSitemapXml('2027-01-02', [{ loc: 'https://laruhp.com/articles/x', lastmod: '' }]), /articles\/x<\/loc><priority>/);
});

test('検索に出すのは、正規の公開先がここで、indexable のときだけ', () => {
  const a = { slug: 's', canonicalUrl: 'https://laruhp.com/articles/s', indexable: true, isPrimaryTarget: true };
  assert.equal(guideIndex(a), true); for (const o of [{ indexable: false }, { isPrimaryTarget: false }, { canonicalUrl: null }, { canonicalUrl: 'https://example.com/s' }]) assert.equal(guideIndex({ ...a, ...o }), false, JSON.stringify(o));
  const page = src('app/laruHP/guide/article/[slug]/page.tsx'); assert.match(page, /robots: \{ index: guideIndex\(a\)/); assert.match(page, /alternates: \{ canonical: url \}/); assert.match(page, /url = a\.canonicalUrl \?\? guideUrl/);
});

test('本文の手当て：絵は出さない・項目に入っていない文は項目に・見出し列だけの表に印。ほかは変えない', () => {
  assert.equal(tidyGuideHtml('<p><img alt="Clean modern office" src="https://x/a.jpg"></p>\n<p class="laru-lead">一</p><figure><a href="https://x"><img src="https://x/b.jpg" alt=""></a><figcaption>図</figcaption></figure><p>二<img src="https://x/c.jpg" alt="">三</p>'), '<p class="laru-lead">一</p><p>二三</p>');
  assert.equal(tidyGuideHtml('<ul class="laru-cards">\n<li><strong>一：</strong> あ。</li>母数を示しましょう。\n<li>い</li>\n</ul>'), '<ul class="laru-cards">\n<li><strong>一：</strong> あ。</li><li>母数を示しましょう。</li><li>い</li>\n</ul>');
  const fine = '<ol><li>あ</li><li>い<ul><li>う</li></ul></li></ol><p>文</p><table class="laru-table"><thead><tr><th>a</th></tr></thead></table>'; assert.equal(tidyGuideHtml(fine), fine);
  assert.equal(tidyGuideHtml('<table class="laru-table"><tbody><tr><th>会社名</th><td>〇〇</td></tr></tbody></table>'), '<table class="laru-table guide-pairs"><tbody><tr><th>会社名</th><td>〇〇</td></tr></tbody></table>');
});

test('終わりの案内：同じ言葉のある記事を近くに・業種は見出しから・読む時間・日本の日付', () => {
  const near = nearGuides('施工事例の書き方と記載例｜工務店が載せる 5 つ', ARTICLES); assert.equal(near.length, 3); assert.equal(near[0].slug, 'koumuten-sekou-jirei-kakikata'); assert.equal(new Set(near.map((a) => a.slug)).size, 3);
  assert.equal(nearGuides('まったく関係のない話', ARTICLES).length, 3, '近いものが無くても、はじめに読む 3 本');
  assert.deepEqual(tradesIn('会社概要の書き方', '<h3>1. 建設業・工務店</h3><p>歯科の話</p><h3>2. 税理士・会計士</h3>'), ['construction', 'accounting'], '本文ではなく、見出しだけを見る'); assert.deepEqual(tradesIn('歯科クリニックの予約', ''), ['dental']); assert.deepEqual(tradesIn('クリニックの予約', ''), ['clinic']);
  assert.equal(readingMinutes(`<p>${'あ'.repeat(5000)}</p>`), 10); assert.equal(readingMinutes('<p>あ</p>'), 1);
  assert.equal(guideDate('2027-01-02T16:30:00Z'), '2027年1月3日', '夜に出した記事が、前の日にならない'); assert.equal(guideDate('2026-09-17'), '2026年9月17日');
});

test('こちらの 25 本と、同じ枠・同じ終わりの案内。larubot の案内（invite）は使わない', () => {
  const own = src('app/laruHP/articles/[slug]/page.tsx'), seo = src('app/laruHP/guide/article/[slug]/page.tsx'); for (const p of [own, seo]) assert.match(p, /<GuideArticle/);
  assert.doesNotMatch(seo, /invite/); assert.match(src('app/laruHP/articles/page.tsx'), /mixGuides\(ARTICLES, await guideItems\(\)\)/);
});
