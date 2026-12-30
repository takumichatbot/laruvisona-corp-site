import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BLOG_LOOKS, designOf, dressBlog, lookById, lookNow, toneOf, type Dressed } from '../lib/affiliate/looks';
import { starterSite } from '../lib/affiliate/starter';
import { exportToHTML } from '../lib/html-export';
import { HERO_LOOKS, heroLook } from '../lib/hero-looks';
import { NEWS_LOOKS, newsCss, postStyle } from '../lib/news-looks';
import { contrast } from '../lib/readable';
import { SITE_FONTS } from '../lib/site-design';
import type { Block, SiteSettings } from '../types/laruHP';

const start = (look: string, tone?: string): Dressed & { seo: never; name: string } => { const s = starterSite({ name: 'ひとりの台所', theme: '台所の道具', about: '台所の話です。', look, tone }); return { pages: s.blocks_json.pages, settings: s.settings_json, seo: s.seo_json as never, name: s.name }; };
const htmlOf = (d: Dressed, name = 'ひとりの台所') => exportToHTML(d.pages, d.pages[0].seo!, d.settings as unknown as SiteSettings, name, { name, siteId: '' });
const top = (d: Dressed, type: string) => d.pages[0].blocks.filter((b) => b.type === type);

test('見た目は 10 種類・色は 3 つずつ。名前も番号も重ならない。書体は、選べる書体の中から。見本の写真が全部ある', () => {
  assert.equal(BLOG_LOOKS.length, 10); assert.equal(new Set(BLOG_LOOKS.map((l) => l.id)).size, 10); assert.equal(new Set(BLOG_LOOKS.map((l) => l.name)).size, 10);
  for (const l of BLOG_LOOKS) {
    assert.equal(l.tones.length, 3, l.id); assert.equal(new Set(l.tones.map((t) => t.id)).size, 3, l.id); assert.ok(SITE_FONTS.some((f) => f.value === l.font), l.font);
    for (const f of [l.id, ...l.tones.map((t) => `${l.id}.${t.id}`)]) assert.ok(existsSync(`public/studio/blog-looks/${f}.webp`), f);
  }
  // 記事のならべ方・題の見せ方は、どれも、どこかの見た目で使っている（使わない形を増やさない。list はお店のお知らせの形）
  assert.deepEqual([...NEWS_LOOKS].filter((n) => !BLOG_LOOKS.some((l) => l.news === n || (n === 'rank' && l.rank))), ['list']); assert.deepEqual([...HERO_LOOKS].filter((h) => !BLOG_LOOKS.some((l) => l.hero === h)), []);
});
test('どの色でも、文字が読める（地・面の上の文字は 7 以上、ボタンの文字と、地の上の差し色は 4.5 以上）', () => {
  for (const l of BLOG_LOOKS) for (const t of l.tones) {
    const at = `${l.id}.${t.id}`;
    for (const [a, b, least] of [[t.ink, t.bg, 7], [t.ink, t.surface, 7], [t.onAccent, t.accent, 4.5], [t.accent, t.bg, 4.5]] as const) assert.ok((contrast(a, b) ?? 0) >= least, `${at} ${a} ${b} ${contrast(a, b)}`);
  }
});
test('作ったばかりのサイト：見た目ごとに、題と一覧の形・CSS・記事のページの形がそろう', () => {
  for (const l of BLOG_LOOKS) {
    const d = start(l.id), html = htmlOf(d);
    assert.ok(html.includes(`lhp-dress-${l.hero}`), l.id); assert.equal(postStyle(html), l.news, l.id); assert.equal((html.match(/data-lhp-news="/g) ?? []).length, l.rank ? 2 : 1, l.id);
    assert.equal(html.includes('.lhp-nsec-lead>') || html.includes('.lhp-news-lead{'), l.news === 'lead', `${l.id}：使っていない形の CSS は入れない`);
    assert.deepEqual(lookNow(d.settings), { look: l, tone: l.tones[0] });
  }
  // 名前が題になる見た目では、上のメニューの名前を出さない（2 つならばない）
  assert.match(htmlOf(start('magazine')), /class="lhp-dress lhp-dress-mast lhp-dress-name"/); assert.doesNotMatch(htmlOf(start('magazine'), 'べつの名前'), /class="lhp-dress lhp-dress-mast lhp-dress-name"/); assert.doesNotMatch(htmlOf(start('pop')), /class="lhp-dress[^"]*lhp-dress-name/);
});
test('着せ替え：文・記事・ほかのページは変わらない。元の見た目に戻すと、元と同じになる', () => {
  const texts = (d: Dressed) => d.pages.map((p) => [p.name, p.path, p.blocks.filter((b) => b.id !== 'blog-rank').map((b) => { const { look: _l, limit: _n, bgColor: _b, textColor: _t, buttonColor: _u, colorRoles: _r, heroLayout: _h, ...rest } = b.data; void _l; void _n; void _b; void _t; void _u; void _r; void _h; return [b.id, b.type, rest]; })]);
  const base = start('warm'), before = JSON.stringify(base);
  for (const l of BLOG_LOOKS) for (const t of l.tones) {
    const d = dressBlog(base, l, t); assert.deepEqual(texts(d), texts(base), l.id); assert.deepEqual(d.settings.design, designOf(l, t)); assert.equal(top(d, 'news').length, l.rank ? 2 : 1); assert.equal(d.settings.blogLook, `${l.id}/${t.id}`);
    assert.deepEqual(d, { pages: start(l.id, t.id).pages, settings: { ...base.settings, ...start(l.id, t.id).settings, accentColor: t.accent, designPreset: '' } }, `${l.id}：着せ替えても、はじめからその見た目で作っても、同じ`);
    assert.deepEqual(dressBlog(d, lookById('warm')).pages, base.pages, `${l.id} から戻す`);
  }
  assert.equal(JSON.stringify(base), before, 'もとの物は変えない');
});
test('着せ替え：自分で決めた色・ならべる数・写真の大きい題は、残す。配色に合わせている色と、もとの配色と同じ色は、新しい配色へ', () => {
  const base = start('warm'), old = lookById('warm').tones[0], home = base.pages[0];
  const mine: Dressed = { ...base, settings: { ...base.settings, globalFooter: { enabled: true, bgColor: old.ink, textColor: old.surface, logo: 'ひとりの台所' } }, pages: [{ ...home, blocks: [
    { ...home.blocks[0], data: { ...home.blocks[0].data, look: 'plain', heroLayout: 'split', bgImage: 'https://img.example/a.webp' } }, { ...home.blocks[1], data: { ...home.blocks[1].data, limit: '5' } },
    { id: 'c1', type: 'cta', data: { heading: 'x', bgColor: '#123456', textColor: '#ffffff' } } as Block, { id: 'c2', type: 'cta', data: { heading: 'y', bgColor: old.accent } } as Block,
  ] }, ...base.pages.slice(1)] };
  const t = toneOf(lookById('clear')), d = dressBlog(mine, lookById('clear')), [hero, news, c1, c2] = d.pages[0].blocks;
  assert.deepEqual([hero.data.look, hero.data.heroLayout, hero.data.bgImage], ['plain', 'split', 'https://img.example/a.webp']); assert.equal(news.data.limit, '5'); assert.deepEqual([c1.data.bgColor, c1.data.colorRoles], ['#123456', undefined]); assert.deepEqual([c2.data.bgColor, c2.data.colorRoles], [t.accent, { bgColor: 'accent' }]);
  assert.deepEqual([(d.settings.globalFooter as { bgColor: string }).bgColor, (d.settings.globalFooter as { textColor: string }).textColor], [t.ink, t.surface]);
  const dark = dressBlog(mine, lookById('night')), n = lookById('night').tones[0]; assert.equal(top(dark, 'hero')[0].data.look, 'small', '雑誌・日記・夜などは、題の形も替える'); assert.deepEqual([(dark.settings.globalFooter as { bgColor: string }).bgColor, (dark.settings.globalFooter as { textColor: string }).textColor], [n.surface, n.ink], '暗い配色では、帯は少し明るい面に');
});
test('お店のサイト（見た目を選んでいない）の書き出しは、1 文字も変わらない所：題の形も、一覧の CSS も入らない', () => {
  const page = { id: 'home', name: 'トップ', path: '/', seo: { title: '', description: '' }, blocks: [{ id: 'h', type: 'hero', data: { heading: '店', bgColor: '#fff', textColor: '#111' } }, { id: 'n', type: 'news', data: { heading: 'お知らせ', limit: '3' } }] };
  const html = exportToHTML([page] as never, page.seo as never, { colorScheme: 'x', style: 'clean' } as never, '店'); assert.doesNotMatch(html, /lhp-dress|lhp-nsec|lhp-nw-/); assert.match(html, /class="lhp-hero /);
  assert.equal(newsCss(['list', 'cards']), ''); assert.equal(heroLook('plain'), ''); assert.equal(heroLook('../x'), '');
});
test('記事のページの形：トップの一覧にそろえる（よく読まれている順の節は、のぞく）。一覧の無いサイトは、いつもの形', () => {
  assert.equal(postStyle('<div data-lhp-news="rank"></div><div data-lhp-news="paper"></div>'), 'paper'); assert.equal(postStyle(null), 'list'); assert.equal(postStyle('<div data-lhp-news="x"></div>'), 'list');
  const css = readFileSync('components/site-frame.module.css', 'utf8'), tsx = readFileSync('components/PostArticle.tsx', 'utf8');
  for (const [, as] of tsx.matchAll(/s\.(as[A-Z][a-z]+)/g)) assert.ok(css.includes(`.${as}`), as);
});
