import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';
import { SAMPLES, sampleHtml, samplePost, sampleSettings, sampleView } from '../lib/samples/index.ts';
import { SAMPLE_CARDS, SAMPLE_OF_INDUSTRY, SAMPLE_PAGES, SAMPLE_POSTS, samplePathInside, samplePathPublic } from '../lib/samples/paths.ts';
import { SAMPLE_STUB_JS } from '../lib/samples/stub.ts';
import { htmlTexts } from '../lib/translate-apply.ts';
import { siteWords, translateWord } from '../lib/site-words.ts';
import { photoVersions } from '../lib/photo-sizes.ts';
import { pagePaths } from '../lib/page-switch.ts';
import { internalLaruHpPath, LARUHP_INDUSTRIES, laruHpSitemapXml, publicPathFromLegacy } from '../lib/laruhp-public.ts';
import { isOwnPage } from '../lib/own-pages.ts';

/* 業種別の見本のサイト（laruhp.com/demo/<slug>。lib/samples）。2026-12-28 */
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const JP = /[ぁ-んァ-ヶ]/;
const pub = (url: string) => new URL(`../public${url}`, import.meta.url);

test('住所：laruhp.com/demo/<slug>/<page> から中へ。無い見本・無いページは 404。検索の地図には載せない', () => {
  assert.deepEqual(Object.keys(SAMPLE_PAGES), SAMPLES.map((s) => s.slug), '住所の表（proxy が読む）と、中身がそろっている');
  for (const s of SAMPLES) assert.deepEqual([...SAMPLE_PAGES[s.slug]], pagePaths(s.pages).map((p) => p.slice(1)), s.slug);
  assert.deepEqual(SAMPLE_CARDS.map((c) => [c.slug, c.name]), SAMPLES.map((x) => [x.slug, x.name]), '紹介ページにならべる見本の、順と名前');
  assert.deepEqual(SAMPLE_OF_INDUSTRY, Object.fromEntries(SAMPLES.filter((s) => (LARUHP_INDUSTRIES as readonly string[]).includes(s.industry)).map((s) => [s.industry, s.slug])), '業種の案内のページから、その業種の見本へ');
  assert.deepEqual(SAMPLE_POSTS, Object.fromEntries(SAMPLES.filter((s) => s.posts?.length).map((s) => [s.slug, s.posts!.map((p) => p.id)])), '記事の住所の表も、中身とそろっている');
  assert.deepEqual(['/demo/daidokoro/post/manaita', '/demo/daidokoro/post/nai', '/demo/ryokan/post/manaita', '/demo/daidokoro/post', '/demo/daidokoro/post/manaita/x'].map(samplePathInside), ['/hp-sample/daidokoro/post/manaita', null, null, null, null]);
  assert.equal(samplePathPublic('/hp-sample/daidokoro/post/manaita'), '/demo/daidokoro/post/manaita');
  assert.deepEqual(['/demo/ryokan', '/demo/ryokan/rooms', '/demo/ryokan/nai', '/demo/nai', '/demo', '/demo/ryokan/rooms/x', '/demo/constructor'].map(samplePathInside), ['/hp-sample/ryokan', '/hp-sample/ryokan/rooms', null, null, null, null, null]);
  assert.deepEqual(['/hp-sample/ryokan/bath', '/laruHP/demo/ryokan', '/hp-sample/nai', '/demo/ryokan', '/hp/ryokan'].map(samplePathPublic), ['/demo/ryokan/bath', '/demo/ryokan', null, null, null]);
  assert.equal(internalLaruHpPath('/demo/ryokan/stay'), '/hp-sample/ryokan/stay'); assert.equal(internalLaruHpPath('/demo'), '/laruHP/demo'); assert.equal(publicPathFromLegacy('/hp-sample/ryokan'), '/demo/ryokan');
  assert.ok(!laruHpSitemapXml().includes('/demo/ryokan'));
  const page = read('app/hp-sample/[sample]/[[...page]]/page.tsx');
  assert.match(page, /robots: \{ index: false, follow: true \}/, '実在のお店ではないので、検索に出さない'); assert.match(page, /LARU HP の見本サイト：/, 'リンクを貼ったときのカードで、見本だと分かる');
});

test('見本には、会社のチャット・計測・なめらかなスクロールを付けない（お客さまのサイトと同じ見え方）。一覧のページは会社のページのまま', () => {
  for (const p of ['/hp-sample/ryokan', '/demo/ryokan', '/demo/ryokan/rooms']) assert.equal(isOwnPage(p, 'laruhp.com'), false, p);
  assert.equal(isOwnPage('/demo', 'laruhp.com'), true);
});

test('写真は、置いてある。名前の幅は本当の幅・小さい版もある・説明の文がある', async () => {
  for (const s of SAMPLES) {
    const html = sampleHtml(s), used = [...new Set([...`${html}${JSON.stringify(s.posts ?? [])}${JSON.stringify((s.settings as { affiliate?: unknown }).affiliate ?? {})}`.matchAll(/\/studio\/samples\/[^"')\s]+?\.w\d+\.webp/g)].map((m) => m[0]))];
    assert.ok(used.length >= 5, `${s.slug}：写真が少ない`);
    for (const url of used) for (const v of photoVersions(url)) assert.equal((await sharp(fs.readFileSync(pub(v.url))).metadata()).width, v.w, v.url);
    for (const f of ['pc-1600.webp', 'pc-800.webp', 'sp-780.webp', 'og.jpg']) assert.ok(fs.existsSync(pub(`/studio/samples/${s.slug}/${f}`)), `${s.slug}/${f}：一覧・共有の絵`);
    for (const [, alt] of html.matchAll(/<img[^>]*?\salt="([^"]*)"/g)) assert.notEqual(alt, '画像', '写真の説明が、決まり文句のまま');
  }
});

test('訳：どの言葉のページにも、日本語が残らない（文・欄の見本・写真の説明・題）。リンクも、その言葉のまま', () => {
  for (const s of SAMPLES) for (const lang of Object.keys(s.words ?? {}) as Array<'en' | 'zh' | 'ko'>) for (const page of SAMPLE_PAGES[s.slug]) {
    const v = sampleView(s, { page, base: `/demo/${s.slug}`, lang })!, where = `${s.slug}/${page}?lang=${lang}`;
    assert.equal(v.lang, lang); assert.doesNotMatch(v.title + v.description + v.name, JP, where);
    assert.deepEqual(htmlTexts(v.html).filter((t) => JP.test(t)), [], `${where}：文`);
    const words = siteWords(lang, s.words![lang]!);
    const attrs = [...v.html.matchAll(/\s(?:placeholder|aria-label|title|alt|aria-roledescription)="([^"]*)"/g)].map((m) => m[1]).filter((t) => JP.test(t) && translateWord(words, t, true) === null);
    assert.deepEqual(attrs, [], `${where}：属性`);
    for (const [, href] of v.html.matchAll(/ href="(\/demo\/[^"]*)"/g)) assert.ok(href.includes(`?lang=${lang}`) || /^\/demo\/[a-z0-9-]+(?:\/[a-z0-9-]+)?(?:\?lang=(?:en|zh|ko))?$/.test(href), `${where}：${href}`);
    for (const t of [v.chat?.hello ?? '', ...(v.chat?.talks ?? []).flatMap((x) => [x.q, x.a, x.toText ?? ''])]) assert.doesNotMatch(t, JP, `${where}：チャット`);
  }
  assert.equal(sampleView(SAMPLES[0], { page: 'nai', base: '/demo/ryokan' }), null); assert.equal(sampleView(SAMPLES[0], { page: '', base: '/demo/ryokan', lang: 'fr' })!.lang, null, '訳していない言葉は、日本語で出す');
});

test('見本の対応表に、使っていない訳が残っていない（文を直したら、訳も直す）', () => {
  for (const s of SAMPLES) for (const [lang, map] of Object.entries(s.words ?? {})) {
    const html = sampleHtml(s), all = `${html}\n${JSON.stringify(s.chat ?? {})}`, norm = (t: string) => t.replace(/&amp;/g, '&').replace(/\\n|<br>|\s/g, '');
    const hay = norm(all);
    assert.deepEqual(Object.keys(map).filter((k) => !hay.includes(norm(k))), [], `${s.slug} ${lang}`);
  }
});

test('実在のお店ではないと書いてある・何も送らない・設定は公開サイトと同じ形', () => {
  for (const s of SAMPLES) {
    for (const page of SAMPLE_PAGES[s.slug]) assert.match(sampleView(s, { page, base: '/x' })!.html, /これは LARU HP の見本です。実在の(?:宿|お店|会社|人のブログ)ではありません。/, `${s.slug}/${page}`);
    assert.deepEqual(Object.keys((sampleSettings(s) as { translations: object }).translations), Object.keys(s.words ?? {}));
    for (const page of SAMPLE_PAGES[s.slug]) assert.deepEqual(htmlTexts(sampleView(s, { page, base: '/x' })!.html).filter((x) => /入力してください(?!。|<)|【例】|ここに/.test(x)), [], `${s.slug}/${page}：ひな形の文が残っている`);
  }
  // 送る所は、サーバーへ行かずに「できました」と返す（画面には「実際には送られていません」と出る）
  const calls: string[] = [], events: string[] = [];
  let click: (e: unknown) => void = () => {};
  const doc = { addEventListener: (_type: string, f: (e: unknown) => void) => { click = f; } };
  const win = { fetch: (u: string): Promise<unknown> => { calls.push(u); return Promise.resolve('real'); }, dispatchEvent: (e: Event) => events.push(e.type) };
  new Function('window', 'location', 'setTimeout', 'document', SAMPLE_STUB_JS)(win, new URL('https://laruhp.com/demo/ryokan'), (f: () => void) => f(), doc);
  return Promise.all([win.fetch('/api/contact'), (win.fetch as unknown as (u: string, o: object) => Promise<Response>)('/api/contact', { method: 'POST' }), win.fetch('https://example.com/x')]).then(async ([a, b, c]) => {
    assert.deepEqual(await (b as Response).json(), { ok: true, success: true }); assert.ok(a instanceof Response); assert.equal(c, 'real');
    assert.deepEqual(calls, ['https://example.com/x']); assert.deepEqual(events, ['laru-sample-sent'], '読むだけのときは、断りを出さない');
    // 広告のリンクを押したとき：どこへも行かずに、見本だと知らせる。ほかのリンクは、そのまま
    let stopped = 0;
    click({ target: { closest: (q: string) => (q === 'a[href="#laru-sample-ad"]' ? {} : null) }, preventDefault: () => { stopped++; } });
    click({ target: { closest: () => null }, preventDefault: () => { stopped++; } });
    assert.equal(stopped, 1); assert.deepEqual(events, ['laru-sample-sent', 'laru-sample-ad']);
  });
});

test('記事のある見本：記事・カード・比べる表・「PR」は、お客さまのサイトと同じ形。広告のリンクは、どこへも開かない', () => {
  for (const s of SAMPLES.filter((x) => x.posts?.length)) {
    const base = `/demo/${s.slug}`, outside = /href="https?:\/\/(?!laruhp\.com|fonts\.)/;
    for (const p of s.posts!) {
      const v = samplePost(s, { id: p.id, base })!;
      assert.ok(v.body.length > 200 && v.description.length > 40, p.id); assert.doesNotMatch(v.body, outside, `${p.id}：広告のリンクが、外を指している`); assert.doesNotMatch(v.body, /#card-|#table-|#ad-|\*\*|^#/m, `${p.id}：印が残っている`);
      assert.equal(v.hasAds, /aff-card|class="aff-in"/.test(v.body), p.id); assert.ok(!v.popular.some((x) => x.id === p.id));
      assert.deepEqual(v.menu.map((m) => m.href), pagePaths(s.pages).map((path) => (path === '/' ? base : `${base}${path}`)), 'メニューの行き先');
    }
    const ads = !!(s.settings as { affiliate?: unknown }).affiliate;
    assert.equal(s.posts!.some((p) => samplePost(s, { id: p.id, base })!.hasAds), ads, '広告は、アフィリエイトの見本だけ'); assert.equal(samplePost(s, { id: 'nai', base }), null);
    const top = sampleView(s, { page: '', base })!.html, all = SAMPLE_PAGES[s.slug].map((page) => sampleView(s, { page, base })!.html).join('\n');
    for (const p of s.posts!) assert.ok(top.includes(`href="${base}/post/${p.id}"`) && top.includes(p.title), `トップに、記事がならぶ：${p.id}`);
    if (!ads) { assert.doesNotMatch(all, /class="aff-|laru-sample-ad/); continue; }
    assert.match(all, /class="aff-card/); assert.match(all, /href="#laru-sample-ad"/); assert.doesNotMatch(all, /px\.a8\.net|hb\.afl\.rakuten|data-aff=|class="aff-px"/, '広告の会社の住所や、計測の画像を置かない'); assert.match(all, /このサイトは、広告のリンクから商品が売れると、報酬を受け取ることがあります。/);
  }
});

test('一覧のページ：見本のページと言葉は、本物とそろっている', () => {
  const list = read('app/laruHP/demo/demo-client.tsx');
  for (const s of SAMPLES) {
    assert.ok(list.includes(`slug: '${s.slug}', industry: '${s.industry}'`), s.slug);
    const paths = pagePaths(s.pages);
    s.pages.forEach((p, i) => assert.ok(list.includes(`['${paths[i] === '/' ? '' : paths[i]}', '${p.name}']`), `${s.slug}：${p.name}`));
    assert.ok(list.includes(`langs: [${['ja', ...Object.keys(s.words ?? {})].map((l) => `'${l}'`).join(', ')}]`));
  }
});
