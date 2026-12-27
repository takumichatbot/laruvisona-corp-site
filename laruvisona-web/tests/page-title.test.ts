import test from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML, withPageTitle } from '../lib/html-export.ts';
import { defaultBlockData } from '../lib/studio-schema.ts';
import { DESIGN_PRESETS, designCss } from '../lib/site-design.ts';

/*
  ページの題（h1）。2026-12-23
  h1 を出すのは「最初の画面」の節だけだったので、その節の無いページ（会社案内・メニューなど、あとから足したページ）には題が無かった。
  公開のサイトは、ページごとに本物の URL を持つ。題の無いページでは、最初に出てくる節の見出しを h1 にする。見た目は変えない。
*/
type B = { id: string; type: string; data: Record<string, unknown> };
let n = 0;
const b = (type: string, data: Record<string, unknown> = {}): B => ({ id: `b-${type}-${n++}`, type, data: { ...defaultBlockData(type), ...data } });
const seo = { title: 't', description: 'd', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const site = (pages: B[][], settings: Record<string, unknown> = {}) => exportToHTML(
  pages.map((blocks, i) => ({ id: `p${i}`, name: i ? `ページ${i}` : 'トップ', path: i ? `/p${i}` : '/', blocks })) as never, seo as never, settings as never, '見本の店', { siteId: '11111111-1111-4111-8111-111111111111', slug: 'x' } as never);
const body = (html: string) => html.slice(html.indexOf('<body'));
const h1 = (html: string) => body(html).match(/<h1\b[^>]*>[\s\S]*?<\/h1>/g) ?? [];
const design = { design: DESIGN_PRESETS[0].design };
const info = () => b('info-table', { heading: '会社概要', items: [{ label: '所在地', value: '東京都板橋区' }] });
const steps = () => b('steps', { heading: 'ご依頼の流れ', items: [{ title: 'お問い合わせ', text: '' }] });

test('「最初の画面」のあるページ：題は、その節の h1 だけ。ほかの節の見出しは h2 のまま', () => {
  const out = site([[b('hero', { heading: 'さくら住まい工房' }), b('heading', { text: 'ごあいさつ' }), info()]], design);
  assert.equal(h1(out).length, 1);
  assert.match(h1(out)[0] ?? '', /さくら住まい工房/);
  assert.match(body(out), /<h2 class="lhp-section-title" style="text-align:center">ごあいさつ<\/h2>/);
  assert.match(body(out), /<h2 class="lhp-section-title" style="text-align:center">会社概要<\/h2>/);
});

test('「最初の画面」の無いページ：最初に出てくる節の見出しが h1 になる（class と style はそのまま＝見た目は同じ）。2 つ目からは h2', () => {
  const out = site([[b('heading', { text: '会社案内' }), b('paragraph', { text: '地域の住まいを直します。' }), info(), steps()]], design);
  assert.deepEqual(h1(out), ['<h1 class="lhp-section-title" style="text-align:center">会社案内</h1>']);
  assert.match(body(out), /<h2 class="lhp-section-title" style="text-align:center">会社概要<\/h2>/);
  assert.match(body(out), /<h2 class="lhp-section-title" style="text-align:center">ご依頼の流れ<\/h2>/);
  // 写真や文章から始まるページ：そのあとの、最初の節の見出し
  assert.deepEqual(h1(site([[b('paragraph', { text: 'はじめに' }), info(), steps()]], design)), ['<h1 class="lhp-section-title" style="text-align:center">会社概要</h1>']);
  // 大きさ・太さを選んだ見出し（style で見た目を決めている）
  const sized = h1(site([[b('heading', { text: 'メニュー', fontSize: '3xl', fontWeight: 'black' }), info()]], design));
  assert.equal(sized.length, 1);
  assert.match(sized[0] ?? '', /^<h1 style="color:[^";]+;font-size:1\.875rem;font-weight:900">メニュー<\/h1>$/);
});

test('ページがいくつもあるサイト：ページごとに題が 1 つ（公開では、ページごとに本物の URL を持つ）', () => {
  const out = site([[b('hero', { heading: 'さくら住まい工房' }), info()], [b('heading', { text: '会社案内' }), info()], [b('heading', { text: 'メニュー' }), steps()]], design);
  assert.deepEqual(h1(out).map((x) => x.replace(/<[^>]+>/g, '')), ['さくら住まい工房', '会社案内', 'メニュー']);
});

test('札で見た目を決めている見出し（ひと押し・カウントダウン）から始まるページは、そのまま（見た目を変えない方を取る）。見出しの無いページも、そのまま', () => {
  const cta = site([[b('cta', { heading: 'まずはご相談ください', text: '無料です', buttonText: '相談する', buttonLink: '#contact' }), info()]], design);
  assert.deepEqual(h1(cta), []);
  assert.match(body(cta), /<h2>まずはご相談ください<\/h2>/);
  assert.match(body(cta), /<h2 class="lhp-section-title" style="text-align:center">会社概要<\/h2>/, 'あとの節の見出しを、先に題にしない（題は、ページで最初の見出し）');
  assert.deepEqual(h1(site([[b('paragraph', { text: '文章だけのページ' })]], design)), []);
});

test('withPageTitle：もう題のあるものは変えない・2 回かけても同じ・見出しの中身と属性はそのまま', () => {
  const src = '<section class="lhp-section"><h2 class="lhp-section-title" style="text-align:center" data-x="1">会社<br>案内</h2><p>a</p></section><section><h2 class="lhp-section-title">二つ目</h2></section>';
  const once = withPageTitle(src);
  assert.equal(once, '<section class="lhp-section"><h1 class="lhp-section-title" style="text-align:center" data-x="1">会社<br>案内</h1><p>a</p></section><section><h2 class="lhp-section-title">二つ目</h2></section>');
  assert.equal(withPageTitle(once), once);
  assert.equal(withPageTitle('<p>見出しなし</p>'), '<p>見出しなし</p>');
  assert.equal(withPageTitle('<section><h2>札で決めた見出し</h2><h2 class="lhp-section-title">次</h2></section>'), '<section><h2>札で決めた見出し</h2><h2 class="lhp-section-title">次</h2></section>');
  assert.equal(withPageTitle('<h1>題</h1><h2 class="lhp-section-title">節</h2>'), '<h1>題</h1><h2 class="lhp-section-title">節</h2>');
});

test('見た目の決まり：見出しだけの節の余白は、h1 でも h2 でも同じに効く', () => {
  for (const preset of DESIGN_PRESETS) {
    const css = designCss(preset.design);
    assert.match(css, /\.lhp-section:has\(> :is\(h1,h2\):only-child\),\.lhp-section:has\(> :is\(h1,h2\) \+ \.lhp-section-sub:last-child\)\{padding-bottom:0\}/, preset.name);
    assert.match(css, /\.lhp-section:has\(> :is\(h1,h2\):only-child\) \+ \.lhp-section,\.lhp-section:has\(> :is\(h1,h2\) \+ \.lhp-section-sub:last-child\) \+ \.lhp-section\{padding-top:/, preset.name);
    assert.doesNotMatch(css, /h2:only-child/, preset.name);
  }
});
