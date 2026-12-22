import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStarterSite } from '../lib/studio-start';
import { DESIGN_PRESETS } from '../lib/site-design';
import { INDUSTRY_CHOICES } from '../lib/studio-schema';
import { exportToHTML } from '../lib/html-export';
import { editStudioBlock } from '../lib/studio-image';
import type { Block, Page } from '../types/laruHP';

/*
  はじめのサイトの色は、選んだデザインに合わせる。前は、お問い合わせのボタンが紺・予約の地が桃色など、
  ひな形に書いてある色のまま、茶色の店のサイトに混ざっていた。2026-12-22
*/
const GOALS = ['booking', 'contact', 'visit', 'buy'] as const;
type Made = { pages: Page[]; settings: { design: Record<string, string>; heroLayout: string } & Record<string, unknown> };
const make = (industry: string, preset: string, goal: (typeof GOALS)[number]) =>
  makeStarterSite({ industry, name: '見本の店', area: '東京都足立区', audience: '', goal, description: 'ていねいな仕事をお届けします。', phone: '03-1234-5678' } as never, preset) as unknown as Made;
const html = (m: Made) => exportToHTML(m.pages, { title: '見本' } as never, m.settings as never, '見本の店', { siteId: 'x', slug: 'x' } as never);
const block = (m: Made, type: string) => m.pages[0].blocks.find((b) => b.type === type)!;
const tag = (s: string, re: RegExp) => { const m = re.exec(s); assert.ok(m, String(re)); return m![0]; };

test('はじめのサイト：お問い合わせ・予約・ひと押し・最初の画面の色は、どの業種・どのデザインでも、サイト全体の配色に合わせてある', () => {
  let n = 0;
  for (const { value } of INDUSTRY_CHOICES) for (const p of DESIGN_PRESETS) {
    const m = make(value, p.id, GOALS[n++ % 4]);
    for (const b of m.pages[0].blocks as Block[]) {
      if (!['hero', 'contact', 'booking', 'cta'].includes(b.type)) continue;
      const roles = b.data.colorRoles as Record<string, string>;
      assert.ok(roles?.bgColor, `${value} ${p.id} ${b.type}`);
      for (const [key, role] of Object.entries(roles)) assert.equal(b.data[key], (p.design as unknown as Record<string, string>)[role], `数値の色も、選んだデザインの色：${value} ${p.id} ${b.type} ${key}`);
    }
  }
  assert.ok(n >= 50);
});

test('はじめのサイト：あとで配色を替えると、ボタンも地の色も付いてくる。自分で色を選んだ節だけは、その色のまま', () => {
  const m = make('beauty', 'refined', 'booking');
  const made = html(m);
  assert.match(tag(made, /<button type="submit" id="lhp-btn-booking"[^>]*>/), /background-color:var\(--lhp-d-accent\)/);
  assert.match(tag(made, /<section[^>]*id="booking"[^>]*>/), /background-color:var\(--lhp-d-surface\)/);
  m.settings.design = { ...m.settings.design, accent: '#3b7257' };
  assert.match(html(m), /--lhp-d-accent:#3b7257/);
  const at = m.pages[0].blocks.findIndex((b) => b.type === 'booking');
  // 残っている数値と同じ色を選んだときも、「この節だけの色」になる
  const same = editStudioBlock(m.pages[0].blocks[at], 'buttonColor', String(m.pages[0].blocks[at].data.buttonColor));
  assert.deepEqual(same.data.colorRoles, { bgColor: 'surface' });
  m.pages[0].blocks[at] = same;
  assert.match(tag(html(m), /<button type="submit" id="lhp-btn-booking"[^>]*>/), /background-color:#8a6a43/);
});

test('最初の画面を「写真の上に文字」の組み方に替えたら、文字は白・写真に膜。自分で選んだ暗い色なら、その色のまま明るい膜', () => {
  const photo = 'https://cdn.example.com/u/shop.webp';
  const hero = (layout: string, data: Record<string, unknown> = {}) => {
    const m = make('beauty', 'refined', 'booking');
    m.settings.heroLayout = layout;
    Object.assign(block(m, 'hero').data, { bgImage: photo, bgImageAlt: '店内' }, data);
    return tag(html(m), /<section[^>]*class="lhp-hero[^>]*>/);
  };
  for (const layout of ['center', 'left']) {
    const over = hero(layout);
    assert.match(over, / lhp-hero-over[" ]/);
    assert.doesNotMatch(over, /lhp-hero-over-pale|lhp-hero-over-sample/);
    assert.match(over, /;color:#ffffff"/, '左右に分ける組み方で作ったときの文字の色（濃い色）が、写真の上に残らない');
    // 役割の無い作品（以前に作ったもの）で、用意した配色の文字の色が残っているとき・色の無いとき
    assert.match(hero(layout, { colorRoles: undefined, textColor: '#2A2724' }), /;color:#ffffff"/);
    assert.match(hero(layout, { colorRoles: undefined, textColor: '#302b26' }), /;color:#ffffff"/, '前の配色の文字の色');
    assert.match(hero(layout, { colorRoles: undefined, textColor: '' }), /;color:#ffffff"/);
    // 自分で選んだ色は変えない
    const dark = hero(layout, { colorRoles: undefined, textColor: '#331a00' });
    assert.match(dark, /lhp-hero-over-pale/);
    assert.match(dark, /;color:#331a00"/);
    const light = hero(layout, { colorRoles: undefined, textColor: '#fff3d6' });
    assert.doesNotMatch(light, /lhp-hero-over-pale/);
    assert.match(light, /;color:#fff3d6"/);
  }
  // 見本の画像には「写真を入れる場所」と書いてあるので、濃い膜でかくす
  assert.match(hero('center', { bgImage: '/studio/placeholders/general.webp' }), /lhp-hero-over-sample/);
  // 左右に分ける組み方・写真の無い最初の画面には付けない
  const split = hero('split');
  assert.doesNotMatch(split, /lhp-hero-over/);
  assert.match(split, /;color:var\(--lhp-d-ink\)"/);
  assert.doesNotMatch(hero('center', { bgImage: '' }), /lhp-hero-over/);
});
