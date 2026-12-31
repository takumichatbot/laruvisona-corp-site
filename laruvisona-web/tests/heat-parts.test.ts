import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heatParts, type HeatMapPage } from '../lib/heat-parts';
import { analyticsTrackingScript, normalizeHeatmapClicks } from '../lib/analytics-contract';
import { publishedPage, type ViewSite } from '../lib/page-view';

/**
 * ヒートマップ（/laruHP/heatmap）：押された所を、公開しているページの写しの上に重ねる。2026-12-31
 * 前は、黒い四角に色の点が出るだけで、何が押されたのかが分からなかった。
 */

const page: HeatMapPage = { width: 400, height: 4000,
  targets: [{ label: '「予約する」', box: { x: 100, y: 500, w: 200, h: 50 } }, { label: 'カード', box: { x: 20, y: 1000, w: 360, h: 300 } }, { label: '「くわしく」', box: { x: 40, y: 1240, w: 120, h: 40 } }],
  areas: [{ label: '最初の画面', box: { x: 0, y: 0, w: 400, h: 800 } }, { label: '「メニュー」の所', box: { x: 0, y: 900, w: 400, h: 600 } }] };
const at = (x: number, y: number) => ({ x: (x / 400) * 100, y: (y / 4000) * 100 });

test('押された所を、ボタンごとに数える。多い順。重なっているときは、小さい方', () => {
  const parts = heatParts([at(150, 520), at(290, 545), at(200, 505), at(60, 1250), at(300, 1100), at(200, 700)], page);
  assert.deepEqual(parts.map((p) => [p.label, p.where, p.count, p.link]), [
    ['「予約する」', '最初の画面', 3, true], ['「くわしく」', '「メニュー」の所', 1, true], ['カード', '「メニュー」の所', 1, true], ['文章や写真（押せない所）', '最初の画面', 1, false],
  ]);
});

test('ボタンのすぐ外（8px まで）は、そのボタン。どの節にも入らない所も、落とさない', () => {
  assert.equal(heatParts([at(150, 556)], page)[0].label, '「予約する」');
  assert.equal(heatParts([at(150, 570)], page)[0].label, '文章や写真（押せない所）');
  const out = heatParts([at(200, 3900)], page)[0];
  assert.deepEqual([out.where, out.count, out.link], ['ページの中', 1, false]);
  assert.deepEqual(heatParts([], page), []);
});

test('場所は小数 2 桁まで（長いページでも、どのボタンかが分かる）', () => {
  assert.deepEqual(normalizeHeatmapClicks([{ x: 195, y: 1234, scroll_depth: null, viewport_w: 390, viewport_h: 8000, session_id: null }]), [{ x: 50, y: 15.43 }]);
});

test('1 画面に収まるページは、開いたときに全部読めている（100%）', () => {
  const script = analyticsTrackingScript('mise', 'a'.repeat(64));
  assert.match(script, /scrollHeight\)<=innerHeight\+40&&!mx\)\{mx=100;Q\.push\(E\(\{type:'scroll',scrollDepth:100\}\)\)/);
  assert.match(script, /D\.readyState==='complete'\?short\(\):addEventListener\('load',short\)/, '写真が入る前の高さで決めない');
});

const site = (o: Partial<ViewSite> = {}): ViewSite => ({ id: 's', name: '喫茶 余白', slug: 'yohaku', custom_domain: null, published: true, settings_json: {},
  published_html: '<!doctype html><html><head><title>x</title></head><body><section class="lhp-hero"><h1>余白</h1><a href="#x">予約する</a></section><!--作る人への注--></body></html>', ...o });
const none = { from() { throw new Error('読まないはず'); } } as never;

test('写し：公開しているページだけ。動きを止め、B 案を出さない。記事やショップの画面は出さない', async () => {
  const html = await publishedPage(none, site(), '/', async () => []);
  assert.match(html ?? '', /<style>html\{scroll-behavior:auto!important\}[\s\S]*\[data-ab="b"\]\{display:none!important\}<\/style><\/head>/);
  assert.match(html ?? '', /pointer-events:none!important/, '押すと、よそへ行ってしまう');
  assert.equal(await publishedPage(none, site({ published: false }), '/', async () => []), null);
  assert.equal(await publishedPage(none, site({ published_html: null }), '/', async () => []), null);
  assert.equal(await publishedPage(none, site(), '/post/abc', async () => []), null);
  assert.equal(await publishedPage(none, site(), '/menu', async () => []), null, '無いページ');
});

test('写しは、会社の人だけが読める。中のスクリプトは動かさない（見ても、訪問の数を増やさない）', () => {
  const route = readFileSync(new URL('../app/api/sites/[id]/page-view/route.ts', import.meta.url), 'utf8');
  assert.match(route, /companyRefusal\(ctx\.scope\)/); assert.match(route, /\.eq\(owner\.column, owner\.value\)/);
  assert.match(route, /'Content-Security-Policy': "sandbox allow-same-origin; script-src 'none'"/);
  const view = readFileSync(new URL('../components/heatmap/PageHeat.tsx', import.meta.url), 'utf8');
  assert.match(view, /sandbox="allow-same-origin"/); assert.doesNotMatch(view, /allow-scripts/);
});
