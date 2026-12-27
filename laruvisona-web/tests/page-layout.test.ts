import test from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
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
