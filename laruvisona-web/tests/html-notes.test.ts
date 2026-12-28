import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripNotes, withoutNotes } from '../lib/html-notes';
import { exportToHTML } from '../lib/html-export';
import { INDUSTRY_TEMPLATES } from '../lib/templates';
import type { Page, SEOSettings, SiteSettings } from '../types/laruHP';

/* 公開する HTML から、作る人のための注を外す（lib/html-notes.ts）。2026-12-28 */
test('注だけの行は、行ごと。文の途中の注は、前と後ろがくっつかない', () => {
  assert.equal(stripNotes('a{color:red}\n  /* 説明\n     2 行目 */\nb{x:y}/* 後ろ */c{z:w}', true), 'a{color:red}\nb{x:y}c{z:w}');
  assert.equal(stripNotes('var a=1;\n  /* 説明 */\nreturn/* x */a;', false), 'var a=1;\nreturn a;'); assert.equal(stripNotes('return a /* 2 行の\n注 */\nb', false), 'return a \n\nb', '改行のある注は、改行として残す（文の切れ目が変わらない）');
  assert.equal(stripNotes('/* はじめ */', true), ''); assert.equal(stripNotes('a /* 閉じていない', false), 'a /* 閉じていない');
});
test('お店の人が書いた文・正規表現・画像の住所の中は、触らない', () => {
  for (const js of [`var t="本日は /* 休業 */ です";`, `var t='a\\'/* b */';`, 'var t=`x /* y */`;', `x.replace(/\\/*$/,'').split("*/")`, `if(a)return /[/*]/.test(b)||c/2/d;`, `var u="https://example.com/*/a";// "閉じていない\nvar v=1;`]) assert.equal(stripNotes(js, false), js, js);
  for (const css of [`a::before{content:"/* */"}`, `a{background:url(https://example.com/*/a.png)}`, `a{background:url(data:image/svg+xml,%3Csvg/*x*/%3E)}`]) assert.equal(stripNotes(css, true), css, css);
  const html = '<style data-x>/* a */b{}</style><p>/* 本文は、そのまま */</p><script type="application/ld+json">{"a":"/* b */"}</script><script src="/x.js"></script><script>/* c */var d="/* e */";</script>';
  assert.equal(withoutNotes(html), '<style data-x>b{}</style><p>/* 本文は、そのまま */</p><script type="application/ld+json">{"a":"/* b */"}</script><script src="/x.js"></script><script> var d="/* e */";</script>');
});
test('書き出したページ：注が 1 つも残らず、スクリプトはどれも、読める形のまま', () => {
  const types = ['hero', 'features', 'services', 'testimonials', 'pricing', 'faq', 'contact', 'news', 'gallery', 'booking', 'shop', 'menu', 'hours', 'access', 'cta', 'stats', 'staff', 'process', 'video', 'slider', 'cards', 'steps', 'table', 'instagram', 'members', 'newsletter', 'before-after', 'countdown', 'popup', 'anbar'];
  const seo = { title: '見本', description: '', keywords: '', ogImage: '' } as SEOSettings, page = (blocks: unknown[]): Page[] => [{ id: 'p', name: 'トップ', path: '/', blocks, seo }] as unknown as Page[];
  const all = types.map((type, i) => ({ id: `b${i}`, type, data: { heading: '見出し /* ここは文 */', title: '題', subtitle: '説明', items: [{ q: 'しつもん', a: 'こたえ', name: '名前', title: '題', text: '文', price: '1000' }] } }));
  for (const [name, blocks, settings] of [['全部の部品', all, {}], ['動きを切ったサイト', all, { animLevel: 'none' }], ...Object.entries(INDUSTRY_TEMPLATES).map(([k, t]) => [k, (t as unknown as { blocks?: unknown[] }).blocks ?? [], {}] as const)] as Array<[string, unknown[], object]>) {
    const html = exportToHTML(page(blocks), seo, settings as SiteSettings, '見本の店', { name: '見本の店', siteId: 'x', slug: 'mihon' });
    for (const [, body] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) assert.ok(!body.includes('/*'), `${name}：${body.slice(Math.max(0, body.indexOf('/*') - 40), body.indexOf('/*') + 80)}`);
    let n = 0; for (const [, attr, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) if (!/src=|application\//.test(attr)) { n++; assert.doesNotThrow(() => new vm.Script(body), `${name}：${body.slice(0, 120)}`); assert.ok(!/\/\*(?!.*ここは文)/.test(body), `${name}：${body.slice(Math.max(0, body.indexOf('/*') - 40), body.indexOf('/*') + 80)}`); }
    assert.ok(n >= 3, name); assert.doesNotMatch(html.replace(/<!--lhp(?:meta|v):[^>]*-->/g, ''), /<!--/, name);
    if (name === '全部の部品') assert.ok(html.includes('見出し /* ここは文 */'), '見出しの文は、そのまま');
  }
});
