import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { analyticsJs, cookieNotice, hasAnalytics, privacyLinkOf, siteAnalytics, withoutCookieNotice } from '../lib/site-analytics.ts';
import { stripDuplicateHeadMeta } from '../lib/published-html.ts';
import { exportToHTML } from '../lib/html-export.ts';

const seo = { title: 'テスト院', description: '説明', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const page = (settings: Record<string, unknown>) => exportToHTML([{ id: 'home', name: 'ホーム', path: '/', blocks: [{ id: 'b1', type: 'hero', data: { heading: '見出し' } }] as never, seo }], seo, { colorScheme: 'blue', style: 'clean', designStyle: 'modern', larubot: false, laruseo: false, ...settings } as never, 'テスト院');

/** ブラウザの代わり：控え・Cookie・読み込んだスクリプトを見る */
function browser(stored: Record<string, string> = {}, cookies: string[] = []) {
  const jar = new Map(cookies.map((c) => [c.split('=')[0], c])); const loaded: string[] = [], els: Record<string, { style: Record<string, string>; offsetHeight: number; textContent: string; onclick?: () => void }> = {};
  const el = () => ({ style: {} as Record<string, string>, offsetHeight: 90, textContent: '' });
  for (const k of ['lhp-cookie-banner', 'lhp-cookie-accept', 'lhp-cookie-reject', 'lhp-cookie-h']) els[k] = el();
  const doc = {
    createElement: () => ({ src: '', async: false }), head: { appendChild: (s: { src: string }) => loaded.push(s.src) }, getElementById: (id: string) => els[id] ?? null,
    get cookie() { return [...jar.values()].join('; '); }, set cookie(v: string) { if (/Max-Age=0/.test(v)) jar.delete(v.split('=')[0]); },
  };
  const w: Record<string, unknown> = {}; const box = vm.createContext(Object.assign(w, { window: w, document: doc, location: { hostname: 'salon.example' }, localStorage: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } }, encodeURIComponent }));
  const run = (html: string) => { for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], box); };
  return { w, els, loaded, stored, jar, run };
}

test('計測を入れていないサイトには、Cookie のお知らせも計測も出さない', () => {
  assert.equal(hasAnalytics(siteAnalytics({})), false); assert.equal(cookieNotice(siteAnalytics({ gaTrackingId: '' }), null), ''); assert.equal(analyticsJs(siteAnalytics(null)), '');
  assert.doesNotMatch(page({}), /lhp-cookie-banner|googletagmanager|clarity\.ms/);
});

test('計測を入れたサイト：はじめての人に 1 度だけ聞く。「拒否」で本当に止まり、次からは読み込まない', () => {
  const a = siteAnalytics({ gaTrackingId: 'G-ABC123', clarityId: 'clar123' }), all = `<script>${analyticsJs(a)}</script>${cookieNotice(a, null)}`;
  const b = browser({}, ['_ga=1', '_ga_ABC123=2', '_clck=3', 'cart=keep']); b.run(all);
  assert.deepEqual(b.loaded, ['https://www.googletagmanager.com/gtag/js?id=G-ABC123', 'https://www.clarity.ms/tag/clar123']);
  assert.equal((b.w.dataLayer as Array<ArrayLike<unknown>>).filter((x) => x[0] === 'config').length, 1);
  assert.equal(b.els['lhp-cookie-banner'].style.display, 'block'); assert.equal(b.els['lhp-cookie-h'].textContent, ':root{--lhp-cookie-h:90px}', '下の固定のボタンを逃がす');
  b.els['lhp-cookie-reject'].onclick!();
  assert.equal(b.w['ga-disable-G-ABC123'], true); assert.deepEqual([...b.jar.keys()], ['cart'], '計測の Cookie だけを消す'); assert.equal(b.els['lhp-cookie-banner'].style.display, 'none'); assert.equal(b.els['lhp-cookie-h'].textContent, ':root{--lhp-cookie-h:0px}');

  const again = browser(b.stored); again.run(all); assert.deepEqual(again.loaded, [], '次の表示では、読み込まない'); assert.notEqual(again.els['lhp-cookie-banner'].style.display, 'block');
  const before = browser({ lhp_cookie_consent: 'rejected' }); before.run(all); assert.deepEqual(before.loaded, [], '前の帯で拒否した人も、拒否のまま');
  const other = siteAnalytics({ gaTrackingId: 'G-OTHER1' }), shop = browser(b.stored); shop.run(`<script>${analyticsJs(other)}</script>${cookieNotice(other, null)}`); assert.equal(shop.els['lhp-cookie-banner'].style.display, 'block', '別のお店のサイトでは、改めて聞く');
  assert.match(cookieNotice(a, null), /Google アナリティクス・Microsoft Clarity/); assert.doesNotMatch(cookieNotice(other, null), /Clarity/);
});

test('配信のときは、焼き込まれた帯と計測を落とす（前の形・いまの形）。書き出しには 1 つずつ入る', () => {
  const now = page({ gaTrackingId: 'G-ABC123' });
  assert.equal(now.match(/id="lhp-cookie-banner"/g)?.length, 1); assert.equal(now.match(/data-lhp-analytics/g)?.length, 1);
  const served = withoutCookieNotice(stripDuplicateHeadMeta(now)); assert.doesNotMatch(served, /lhp-cookie-banner|lhp_cookie_consent|data-lhp-analytics/); assert.match(served, /form_submit/, '出来事を送る方は残す');
  const old = `<body>前<div id="lhp-cookie-banner" style="display:none"><div><p>このサイトはCookieを…</p></div></div>\n<script>\n(function(){\n  var KEY='lhp_cookie_consent';\n  if(!localStorage.getItem(KEY)){}\n})();\n</script>\n<script>\n(function(){\n  /* Nav hamburger toggle */\n})();\n</script>後</body>`;
  assert.equal(withoutCookieNotice(old), `<body>前<script>\n(function(){\n  /* Nav hamburger toggle */\n})();\n</script>後</body>`);
  assert.equal(withoutCookieNotice('<p>帯の無いページ</p><script>(function(){a()})();</script>'), '<p>帯の無いページ</p><script>(function(){a()})();</script>');
});

test('プライバシーポリシーの行き先は、お店が置いたものだけ', () => {
  assert.equal(privacyLinkOf({}), null); assert.equal(privacyLinkOf({ globalFooter: { links: [{ label: '採用', href: '/r' }] } }), null);
  assert.deepEqual(privacyLinkOf({ globalFooter: { links: [{ label: 'プライバシーポリシー', href: 'https://shop.example/privacy' }] } }), { label: 'プライバシーポリシー', href: 'https://shop.example/privacy' });
  assert.doesNotMatch(cookieNotice({ ga: 'G-A', clarity: '' }, privacyLinkOf({ globalFooter: { links: [{ label: 'privacy', href: 'javascript:alert(1)' }] } })), /javascript:/);
});
