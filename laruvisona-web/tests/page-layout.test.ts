import test from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
import { contrast, veilOf } from '../lib/readable';
import { DEFAULT_DESIGN } from '../lib/site-design';
import type { Page, SEOSettings, SiteSettings } from '../types/laruHP';

/* 公開ページの組み方の直し（2026-12-28。見本の工務店を作っていて見つけた） */
const SEO = { title: '', description: '' } as unknown as SEOSettings;
const html = (blocks: Array<{ type: string; data: Record<string, unknown> }>, settings: Record<string, unknown> = {}) => exportToHTML([{ id: 'p', name: 'トップ', path: '/', seo: SEO, blocks: blocks.map((b, i) => ({ id: `b${i}`, ...b })) } as unknown as Page], SEO, settings as unknown as SiteSettings, '見本');
const P = 'https://img.example/a.w1200.webp';

test('左右に分けた最初の画面：文字は、写真の高さのまん中（上に寄せると、写真の横の下半分が空く）。左に文字・中央に文字は、いままでどおり', () => {
  const inner = (layout: string) => /<div class="lhp-hero-inner" style="([^"]*)"/.exec(html([{ type: 'hero', data: { heading: '見出し', bgImage: P, heroLayout: layout } }]))![1];
  assert.equal(inner('split'), 'text-align:left'); assert.match(html([{ type: 'hero', data: { heading: 'x', bgImage: P, heroLayout: 'split' } }]), /\.lhp-hero-split \.lhp-hero-inner\{display:flex;flex-direction:row;align-items:center/);
  assert.equal(inner('left'), 'text-align:left;align-items:flex-start'); assert.equal(inner('center'), 'text-align:center;align-items:center');
});
test('左・右に寄せた見出しの補足は、見出しと同じ端に（表示の動きが style を書き直して「text-align: left」になっても）', () => {
  const css = html([{ type: 'heading', data: { text: 'つくった家', subtext: '広さも費用も', align: 'left' } }], { design: DEFAULT_DESIGN });
  for (const side of ['left', 'right']) assert.ok(css.includes(`.lhp-section:is([style*="text-align:${side}"],[style*="text-align: ${side}"])>:is(h1,h2)+.lhp-section-sub{margin-${side}:0}`), side);
});
test('写真のすぐ下の、見出しの無い表は、その写真の説明として間を詰める。見出しのある表は、いままでどおり', () => {
  const table = (heading: string) => ({ type: 'info-table', data: { heading, items: [{ label: '広さ', value: '31 坪' }] } }), slides = { type: 'slides', data: { items: [{ photo: P, alt: '居間' }] } };
  const plain = html([slides, table('')]); assert.match(plain, /class="lhp-section lhp-info-plain"/); assert.match(plain, /\.lhp-section:has\(>\.lhp-slides,>\.lhp-img\):has\(\+\.lhp-info-plain\)\{padding-bottom:0\}/);
  assert.doesNotMatch(html([slides, table('会社のこと')]), /class="lhp-section lhp-info-plain"/);
});
test('見出しの無い表で、中身が値段だけのものは、お品書きの形（名前は左・値段は右）。長い中身が 1 つでもあれば、いままでの表', () => {
  const table = (values: string[], heading = '') => html([{ type: 'info-table', data: { heading, items: values.map((value, i) => ({ label: `品${i}`, value })) } }]), menu = /<table class="lhp-info lhp-info-menu">/;
  assert.match(table(['620 円', '600 円']), menu); assert.match(table(['620 円']), /\.lhp-info\.lhp-info-menu td\{[^}]*text-align:right/);
  assert.doesNotMatch(table(['620 円', '650 円。六月から九月まで']), menu); assert.doesNotMatch(table(['620 円'], '値段'), menu); assert.doesNotMatch(table(['a\nb']), menu);
});
test('写真に敷く膜は、サイトの配色の暗い方の色みで。もとの紺（9,20,32）より明るくしない＝白い文字が読める計算は、そのまま', () => {
  const light = (c: string) => { const [r, g, b] = c.split(',').map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const [ink, bg] of [['#efe6d8', '#1d1814'], ['#2b2622', '#fdfcf9'], ['#0b3d91', '#ffffff'], ['#ff0000', '#ffffff'], ['#000000', '#ffffff'], ['#777777', '#888888']]) {
    const c = veilOf(ink, bg); assert.match(c, /^\d{1,3},\d{1,3},\d{1,3}$/); assert.ok(light(c) <= light('9,20,32') + 0.6, `${ink}/${bg} → ${c}`);
    assert.ok(contrast('#ffffff', `#${c.split(',').map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`)! > 16, c);
  }
  assert.equal(veilOf('var(--x)', ''), '9,20,32'); const [r, , b] = veilOf('#efe6d8', '#1d1814').split(',').map(Number); assert.ok(r > b, '暖かい配色なら、膜も暖かい');
  const page = html([{ type: 'hero', data: { heading: 'x', bgImage: P, heroLayout: 'center' } }], { design: { ...DEFAULT_DESIGN, ink: '#efe6d8', bg: '#1d1814' } });
  assert.match(page, /--lhp-veil-c:22,18,15/); assert.ok(page.includes('rgba(var(--lhp-veil-c,9,20,32),var(--lhp-veil))')); assert.doesNotMatch(page, /rgba\(9,20,32/);
});
test('スマホ：スライドの文字は、配色を決めたサイトでは、サイトの地と文字の色で写真の下に。お知らせの題は、日付の下に 1 行で', () => {
  const page = html([{ type: 'slides', data: { items: [{ photo: P, alt: '居間', title: '居間' }] } }, { type: 'news', data: {} }], { design: DEFAULT_DESIGN });
  assert.match(page, /@media\(max-width:640px\)\{\s*\.lhp-slide-cap\{background:none/); assert.match(page, /\.lhp-news-title\{min-width:0;flex:1 1 100%/);
  assert.doesNotMatch(html([{ type: 'slides', data: { items: [{ photo: P, alt: '居間', title: '居間' }] } }]), /\.lhp-slide-cap\{background:none/, '配色を決めていないサイトは、いままでの濃い帯');
});
