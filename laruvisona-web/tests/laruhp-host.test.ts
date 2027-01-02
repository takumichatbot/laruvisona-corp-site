import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { proxy } from '../proxy';
import { isReservedHost } from '../lib/domain';
import { initialComposition } from '../lib/studio-composition';
import { compositionTransferUrl, parseCompositionTransfer } from '../lib/composition-transfer';
import { LARUHP_PUBLIC_PATHS } from '../lib/laruhp-public';
const req = (path: string, host = 'laruhp.com', method = 'GET') => new NextRequest(`https://${host}${path}`, { headers: { host }, method });
test('専用ドメインの入口とクエリをLPへ、wwwは同じパスで正規化', async () => {
  const res = await proxy(req('/?utm_source=domain'));
  assert.equal(res.headers.get('x-middleware-rewrite'), 'https://laruhp.com/laruHP?utm_source=domain');
  for (const path of ['/', '/laruHP']) assert.equal((await proxy(req(path, 'www.laruhp.com'))).headers.get('location'), 'https://laruhp.com/');
});
test('ログイン・制作は既存origin、APIへの書込みと顧客ページは配信しない', async () => {
  assert.equal((await proxy(req('/laruHP/studio?creation=a'))).headers.get('location'), 'https://laruvisona.jp/laruHP/studio?creation=a');
  assert.equal((await proxy(req('/laruHP/auth/login'))).headers.get('location'), 'https://laruvisona.jp/laruHP/auth/login');
  // API とファイルは、空の 404。ほかの無い住所は、行き先の分かる「見つかりませんでした」のページへ（番号は 404）
  for (const path of ['/api/contact', '/api', '/wp-login.php', '/old/photo.jpg']) { const r = await proxy(req(path)); assert.deepEqual([r.status, r.headers.get('x-middleware-rewrite')], [404, null], path); }
  for (const path of ['/hp/other', '/brand', '/missing', '/faq/nothing']) { const r = await proxy(req(`${path}?a=1`)); assert.deepEqual([r.status, r.headers.get('x-middleware-rewrite')], [404, 'https://laruhp.com/laruHP/guide/nowhere'], path); }
  assert.equal((await proxy(req('/api/contact', 'laruhp.com', 'POST'))).status, 405);
});
test('案内・業種・記事・料金・法的ページは専用ドメインで配信する', async () => {
  for (const [path, internal] of [
    ['/articles', '/laruHP/articles'],
    ['/articles/hp-sakusei-cost', '/laruHP/articles/hp-sakusei-cost'],
    ['/beauty', '/laruHP/beauty'],
    ['/plans', '/laruHP/plans'],
    ['/contact', '/laruHP/contact'],
    ['/privacy', '/laruHP/privacy'],
  ]) {
    const res = await proxy(req(`${path}?from=search`));
    assert.equal(res.headers.get('x-middleware-rewrite'), `https://laruhp.com${internal}?from=search`);
  }
});
test('紹介リンク（/r/…）は、登録とお申し込みをするドメインを通ってから案内へ。文字の形が違うものは 404', async () => {
  const r = await proxy(req('/r/Hanako-Blog?to=demo&x=1'));
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), 'https://laruvisona.jp/laruHP/r/hanako-blog?to=demo'); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await proxy(req('/r/mihon/'))).headers.get('location'), 'https://laruvisona.jp/laruHP/r/mihon');
  for (const path of ['/r/', '/r/ab', '/r/a_b_c', '/r/abc/def', '/r/%E3%81%82']) assert.equal((await proxy(req(path))).status, 404, path);
});
test('OGP画像も専用ドメインから配信する', async () => {
  const res = await proxy(req('/opengraph-image'));
  assert.equal(res.headers.get('x-middleware-rewrite'), 'https://laruhp.com/laruHP/opengraph-image');
});
test('素材は配信し、サイトマップはサービスのURLだけを載せる', async () => {
  for (const path of ['/lp/film/flow-mobile.mp4', '/studio/references/cafe-v1.webp', '/salon/hero-900.avif', '/partner/laru-hp-1200x630.png', '/indexnow-key.txt', '/_next/image']) assert.equal((await proxy(req(path))).headers.get('x-middleware-next'), '1');
  const sitemap = await (await proxy(req('/sitemap.xml'))).text();
  for (const path of LARUHP_PUBLIC_PATHS) assert.match(sitemap, new RegExp(`<loc>https://laruhp\\.com${path.replaceAll('/', '\\/')}</loc>`));
  assert.doesNotMatch(sitemap, /opengraph-image/);
  assert.doesNotMatch(sitemap, /laruvisona\.jp|\/laruHP\//);
  assert.match(await (await proxy(req('/robots.txt'))).text(), /https:\/\/laruhp.com\/sitemap.xml/);
  assert.equal(isReservedHost('laruhp.com'), true);
  assert.equal(isReservedHost('www.laruhp.com'), true);
});
test('デモの日本語・写真・見せ方を期限つきで引き継ぐ', () => {
  const value = {...initialComposition('restaurant'), name: '喫茶と本', heading: '今日の一杯。'};
  const url = new URL(compositionTransferUrl(value, 1000));
  assert.equal(url.origin, 'https://laruvisona.jp');
  assert.equal(url.search, '');
  assert.deepEqual(parseCompositionTransfer(url.hash, 1000), value);
  assert.equal(parseCompositionTransfer(url.hash, 7201001), null);
  assert.equal(parseCompositionTransfer('#creation=%ZZ'), null);
  assert.equal(parseCompositionTransfer('#creation=' + 'x'.repeat(12001)), null);
  assert.equal(parseCompositionTransfer('#creation='+encodeURIComponent(JSON.stringify({at:1000,choice:{...value,photo:'https://evil.test'}})),1000), null);
});

test('会社側に残る旧公開URLを専用ドメインへ308転送し、クエリを保持する', async () => {
  for (const host of ['laruvisona.jp', 'www.laruvisona.jp']) {
    for (const [path, target] of [
      ['/laruHP', '/'],
      ['/laruHP/', '/'],
      ['/laruHP/articles', '/articles'],
      ['/laruHP/articles/hp-sakusei-cost', '/articles/hp-sakusei-cost'],
      ['/laruHP/beauty', '/beauty'],
      ['/laruHP/plans', '/plans'],
    ]) {
      for (const method of ['GET', 'HEAD']) {
        const res = await proxy(req(path + '?utm_source=google', host, method));
        assert.equal(res.status, 308);
        assert.equal(res.headers.get('location'), `https://laruhp.com${target}?utm_source=google`);
        assert.equal(res.headers.get('x-middleware-rewrite'), null);
      }
    }
  }
});

test('料金ページは専用ドメインで配信し、会社側の旧URLだけを308転送する', async () => {
  const own = await proxy(req('/plans', 'laruhp.com'));
  assert.equal(own.headers.get('x-middleware-rewrite'), 'https://laruhp.com/laruHP/plans');
  const legacy = await proxy(req('/plans?from=old', 'laruvisona.jp'));
  assert.equal(legacy.status, 308);
  assert.equal(legacy.headers.get('location'), 'https://laruhp.com/plans?from=old');
});

test('無い住所のページ：検索に載せない・スクリプトが動かなくても読める・トップと主なページへの道がある', () => {
  const page = readFileSync(new URL('../app/laruHP/guide/nowhere/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /robots: \{ index: false/); assert.doesNotMatch(page, /from 'next\/navigation'/, 'notFound() で出すと、スクリプトが動くまで真っ白');
  for (const href of ['https://laruhp.com/', 'https://laruhp.com/demo', 'https://laruhp.com/plans', 'https://laruhp.com/faq', 'https://laruhp.com/contact']) assert.ok(page.includes(`'${href}'`) || page.includes(`"${href}"`), href);
  assert.ok(!LARUHP_PUBLIC_PATHS.includes('/nowhere' as never), 'サイトの地図に載せない');
});
