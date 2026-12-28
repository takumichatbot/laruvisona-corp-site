// お客さまのサイトの記事・ショップ・予約のページの見た目と、サイトのアイコン（2026-12-27）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { exportToHTML } from '../lib/html-export.ts';
import { DESIGN_PRESETS, DEFAULT_DESIGN } from '../lib/site-design.ts';
import { lookVars, publicLook } from '../lib/public-look.ts';
import { contrast } from '../lib/readable.ts';
import { iconFacts, iconVersion, siteIcons, siteInitial } from '../lib/site-icon.ts';
import { isOwnPage } from '../lib/own-pages.ts';
import { readPublishedMeta } from '../lib/published-head.ts';
import type { SEOSettings, SiteSettings } from '../types/laruHP.ts';

const seo: SEOSettings = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const html = (settings: Record<string, unknown>, name = 'さくら美容室') => exportToHTML(
  [{ id: 'p', name: 'トップ', path: '/', seo, blocks: [{ id: 'h', type: 'hero', data: { heading: 'こんにちは' } }] }], seo,
  { larubot: false, laruseo: false, colorScheme: '', style: '', ...settings } as SiteSettings, name, { name });

test('公開した HTML から、そのサイトの色・書体・角の丸みを読む（見本の全部で、文字が読める）', () => {
  for (const p of DESIGN_PRESETS) {
    const look = publicLook(html({ design: p.design, fontFamily: p.fontFamily, designStyle: p.designStyle }));
    assert.deepEqual([look.bg, look.accent, look.radius], [p.design.bg, p.design.accent, p.design.radius], p.id);
    assert.ok((contrast(look.ink, look.bg) ?? 0) >= 4.5, `${p.id}: 文字と地`);
    assert.ok((contrast(look.accentPaper, '#ffffff') ?? 0) >= 4.5, `${p.id}: 白い札の上の差し色`);
    assert.match(look.fontHref, /^https:\/\/fonts\.googleapis\.com\/css2\?family=[A-Za-z0-9+]+:wght@[0-9;]+&display=swap$/, p.id);
    assert.match(look.fontFamily, /^'[^']+',/);
  }
});

test('濃い配色のサイトは、地に合う明るい文字を読む（白い札の中だけの色は使わない）。札をならべる画面は、濃い文字のまま', () => {
  const look = publicLook(html({ design: { ...DEFAULT_DESIGN, ink: '#f5f5f5', bg: '#101418', surface: '#1b2229', accent: '#d4a24c', onAccent: '#111111', line: '#333333' } }));
  assert.equal(look.bg, '#101418');
  assert.ok((contrast(look.ink, look.bg) ?? 0) >= 4.5, look.ink);
  assert.ok((contrast(look.accentInk, look.bg) ?? 0) >= 3, look.accentInk);
  const paper = lookVars(look, true);
  assert.ok((contrast(paper['--pl-ink'], '#ffffff') ?? 0) >= 7);
  assert.ok((contrast(paper['--pl-accent-ink'], '#ffffff') ?? 0) >= 4.5);
  // 白い札の上で読める濃い文字は、サイトの色のまま（予約・ショップの画面だけ、紺の文字にならない）
  assert.equal(lookVars(publicLook(html({ design: { ...DEFAULT_DESIGN, ink: '#2a2724', bg: '#ffffff' } })), true)['--pl-ink'], '#2a2724'); assert.equal(lookVars(publicLook(html({ design: { ...DEFAULT_DESIGN, ink: '#6b7280', bg: '#ffffff' } })), true)['--pl-ink'], '#1f2937');
});

test('記事・ショップ・予約のページの見出しも、サイトで選んだ書体で出す（会社のページの h1〜h4 の書体に、負けない）', () => {
  const css = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(css('app/globals.css'), /\nh1, h2, h3, h4 \{\n {2}font-family: var\(--font-noto-sans-jp\)/); assert.match(css('components/site-frame.module.css'), /\.frame :is\(h1, h2, h3, h4\) \{\n {2}font-family: inherit;/);
});

test('見た目の設定の無い以前のサイト・壊れた HTML でも、決まった色で出す。CSS に、ほかの宣言を混ぜられない', () => {
  assert.deepEqual([publicLook(html({})).bg, publicLook('').accent, publicLook(null).fontHref], ['#ffffff', '#0369a1', '']);
  const bad = publicLook('<style>:root{--lhp-d-bg:url(javascript:alert(1));--lhp-d-ink:red;--lhp-d-accent:#12345}</style><body>');
  assert.deepEqual([bad.bg, bad.ink, bad.accent], ['#ffffff', 'red', '#0369a1']);
});

test('アイコンの文字：会社の種類・かっこ・記号を飛ばした最初の文字。英字は大文字', () => {
  for (const [name, want] of [['さくら美容室', 'さ'], ['株式会社みどり', 'み'], ['（株）青空', '青'], ['医療法人 山田歯科', '山'], ['cafe Luna', 'C'], ['「森」のパン', '森'], ['', 'H'], [null, 'H']] as const) assert.equal(siteInitial(name), want, String(name));
});

test('アイコンの住所：独自ドメインでは、そのドメインの下。名前・色・画像が変わると、後ろの印が変わる', () => {
  const f = iconFacts({ siteName: 'さくら', publishedHtml: html({ design: DESIGN_PRESETS[0].design }), businessInfo: {} });
  assert.deepEqual([f.initial, f.bg, f.fg, f.image], ['さ', DESIGN_PRESETS[0].design.accent, '#ffffff', '']);
  const icons = siteIcons({ slug: 'a', custom_domain: 'salon.example' }, f) as { icon: Array<{ url: string }>; apple: Array<{ url: string }> };
  assert.match(icons.icon[0].url, /^https:\/\/salon\.example\/site-icon\.png\?v=[0-9a-f]{10}$/);
  assert.match((siteIcons({ slug: 'a', custom_domain: null }, f) as typeof icons).apple[0].url, /\/hp\/a\/site-icon\.png\?v=/);
  assert.notEqual(iconVersion(f), iconVersion({ ...f, initial: '森' }));
  assert.equal(iconFacts({ siteName: 'a', publishedHtml: '', businessInfo: { icon: 'javascript:alert(1)' } }).image, '', 'http(s) の画像だけ');
});

test('選んだアイコンは、公開したときに HTML の控えへ入る（保存しただけでは変わらない）', () => {
  const out = html({ businessInfo: { icon: 'https://img.example/i.webp', secret: 'x' } });
  assert.deepEqual(readPublishedMeta(out)?.businessInfo, { icon: 'https://img.example/i.webp' });
});

test('会社のもの（構造化データ・GA4・なめらかなスクロール・チャット・アイコン）は、お客さまのサイトに出さない', () => {
  for (const [path, host, want] of [
    ['/', 'laruvisona.jp', true], ['/laruHP/dashboard', 'laruvisona.jp', true], ['/hp/site-a', 'laruvisona.jp', false], ['/hp/site-a/post/1', null, false],
    ['/', 'salon.example', false], ['/menu', 'site-a.laruvisona.jp', false], ['/laruHP/dashboard', 'admin.agency.example', true], ['/hpx', 'laruvisona.jp', true], ['/', null, true],
  ] as const) assert.equal(isOwnPage(path, host), want, `${host} ${path}`);
  const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('app/layout.tsx'), /<CompanyLd \/>[\s\S]*<OwnPages>[\s\S]*<GoogleAnalytics \/>[\s\S]*<FunnelTracking \/>[\s\S]*<\/OwnPages>/);
  assert.match(read('components/CompanyLd.tsx'), /if \(!isOwnPage\([\s\S]*\) return null;[\s\S]*organizationLd\(\)/);
  assert.match(read('components/LarubotWidget.tsx'), /if \(!isOwnPage\(path, window\.location\.hostname\)\) return;/);
  // app/ に置くアイコンは、すべてのページに付いてしまう。会社の分は public/ に置き、app/layout.tsx で指定する
  for (const f of ['favicon.ico', 'icon.png', 'apple-icon.png']) { assert.ok(!fs.existsSync(new URL(`../app/${f}`, import.meta.url)), f); assert.ok(fs.existsSync(new URL(`../public/${f}`, import.meta.url)), f); }
  assert.match(read('app/layout.tsx'), /icons: \{\s*icon: \[\{ url: '\/favicon\.ico'/);
  // 独自ドメインの /favicon.ico は、そのサイトのアイコン
  const proxy = read('proxy.ts');
  assert.match(proxy, /pathname === '\/favicon\.ico' \? '\/site-icon\.png' : pathname/);
  assert.doesNotMatch(proxy, /matcher: \[[^\]]*favicon/);
});
