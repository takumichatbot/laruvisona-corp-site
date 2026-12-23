import test from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
import { DESIGN_PRESETS } from '../lib/site-design';
import { STUDIO_PALETTES } from '../lib/studio-palettes';
import { defaultBlockData } from '../lib/studio-schema';
import { contrast, inksOn, readableTheme } from '../lib/readable';

/*
  公開のページで、文字が読めること・書きかけの節を出さないこと。2026-12-22
  アプリの「デザイン」では、文字・地・差し色・薄い面・線の色を 1 つずつ選べる。地だけ濃くした・差し色を薄い黄色にした、でも読める
*/
const base = DESIGN_PRESETS[0].design;
const page = (blocks: unknown[], settings: unknown = {}) => exportToHTML([{ id: 'p1', name: 'トップ', path: '/', blocks }] as never, { title: '見本' } as never, settings as never, '見本の店', { siteId: 'x', slug: 'x' } as never);
const block = (type: string, data: Record<string, unknown> = {}) => ({ id: `b-${type}`, type, data: { ...defaultBlockData(type), ...data } });
const body = (html: string) => html.slice(html.indexOf('<body'));

test('配色：どの色の組み合わせでも、文字・説明の文字・差し色の文字が、地と面の上で読める（4.5 以上）。ボタンの文字も', () => {
  const tones = ['#ffffff', '#fffdf9', '#f4f6f8', '#d1d5db', '#facc15', '#c98b4b', '#2f5d7c', '#8a1c1c', '#1e293b', '#111111'];
  let n = 0;
  for (const bg of tones) for (const ink of tones) for (const surface of tones) for (const accent of tones) {
    const t = readableTheme({ ...base, bg, ink, surface, accent, onAccent: '#ffffff' });
    for (const [ground, g] of [[t.bg, t.onBg], [t.surface, t.onSurface]] as const) {
      for (const c of [g.text, g.mute, g.accent, g.warn]) assert.ok(contrast(c, ground)! >= 4.5, `${ground} の上の ${c}：${contrast(c, ground)}（文字 ${ink}・差し色 ${accent}）`);
    }
    assert.ok(contrast(t.onAccent, t.accent)! >= 3, `ボタン ${t.accent} の上の ${t.onAccent}`);
    n += 1;
  }
  assert.equal(n, 10_000);
});

test('配色：用意した配色は、1 つも変えない（読める組み合わせは、選んだ色のまま）', () => {
  for (const d of [...DESIGN_PRESETS.map((p) => p.design), ...STUDIO_PALETTES.map((p) => ({ ...base, ...p }))]) {
    const t = readableTheme(d);
    assert.deepEqual([t.ink, t.onAccent, t.night, t.deep], [d.ink, d.onAccent, false, false]);
    assert.doesNotMatch(page([block('heading')], { design: d }), /濃い色の配色/, 'ふつうの配色のサイトに、濃い配色の CSS を出さない');
  }
  assert.equal(inksOn('#ffffff', { ink: '#20262e', accent: '#2f5d7c', line: '#e2e7ec' }).text, '#20262e');
});

test('配色：地を濃くすると、札・表・メニューの帯も、読める色になる。明るい節を自分で選んだら、その中だけ濃い文字', () => {
  const dark = { design: { ...base, bg: '#14161a', ink: '#f3f4f6', surface: '#1f232b', accent: '#fde68a' } };
  const html = page([block('services', { items: [{ title: '屋根', description: '葺き替え' }] }), block('contact', { bgColor: '#ffffff', colorRoles: undefined }), block('booking')], dark);
  assert.match(html, /--lhp-card:#1f232b/);
  assert.match(html, /\.lhp-card,\.lhp-price-card,\.lhp-testimonial\{background:#1f232b!important/);
  assert.match(html, /--lhp-d-on-accent:#111827/, '薄い黄色のボタンの文字は、白にしない');
  assert.match(html, /class="lhp-contact lhp-light" id="contact"/, '白い地を選んだ節');
  assert.match(html, /class="lhp-contact lhp-on-surface" id="booking"/);
  // 地だけを濃くした（ほかは明るい配色のまま）：地の上は明るい文字、明るい面の上は濃い文字
  const only = readableTheme({ ...base, bg: '#1e293b' });
  assert.ok(contrast(only.ink, '#1e293b')! >= 7);
  assert.equal(only.onSurface.text, base.ink);
});

test('見出し・本文の色を選んでいて、ページの地の上で読めないときは、読める色に', () => {
  const dark = { design: { ...base, bg: '#14161a', ink: '#f3f4f6' } };
  assert.match(page([block('heading', { text: '私たち', color: '#111827' })], dark), /<h1 class="lhp-section-title" style="text-align:center;color:#ffffff">/);   // 「最初の画面」の無いページでは、最初の見出しがページの題（h1）になる
  // サイト全体の設定がある作品：大きさを選んでいない見出しは、ほかの節の見出しと同じ見た目に。選んだら、その大きさ
  assert.match(page([block('heading', { text: '私たち' })], dark), /<h1 class="lhp-section-title" style="text-align:center">/);
  assert.match(page([block('heading', { text: '私たち', fontSize: '4xl' })], dark), /<h1 style="color:var\(--lhp-text,#111827\);font-size:2\.25rem;/);
  assert.match(page([block('heading', { text: '私たち', color: '#c2410c' })], {}), /<h1 style="color:#c2410c;/, '読める色は、選んだまま');
  assert.match(page([block('paragraph', { text: '本文' })], dark), /<p style="color:var\(--lhp-text,#374151\);/);
});

test('書きかけの節は出さない：足しただけの節・空の行・空の列・空の丸', () => {
  for (const type of ['heading', 'paragraph', 'services', 'testimonials', 'faq', 'tabs', 'price-table', 'team', 'hours', 'two-col', 'three-col', 'cta', 'gallery', 'image', 'map', 'video']) {
    const data = type === 'heading' ? { text: '' } : {};
    assert.doesNotMatch(body(page([block(type, data)])), /<section/, type);
  }
  const services = body(page([block('services', { items: [{ title: '屋根', description: '' }, { title: '', description: ' ', price: '' }] })]));
  assert.equal((services.match(/class="lhp-card"/g) ?? []).length, 1);
  const cols = body(page([block('three-col', { col1Title: '早い', col1Text: '翌日', col2Title: '', col2Text: '', col3Title: '近い', col3Text: '足立区' })]));
  assert.equal((cols.match(/lhp-col-card/g) ?? []).length, 2);
  assert.match(cols, /class="lhp-two-col"/, '2 つなら、2 列に並べる（空いた 1 列を残さない）');
  assert.match(body(page([block('two-col', { col1Title: 'アクセス', col1Text: '駅から 5 分' })])), /<div class="lhp-two-col" style="grid-template-columns:1fr">/);
  const hours = body(page([block('hours', { schedule: [{ day: '月', hours: '10:00〜19:00' }, { day: '火', hours: '', closed: false }, { day: '水', hours: '', closed: true }], note: '' })]));
  assert.deepEqual([...hours.matchAll(/<th>(.)<\/th>/g)].map((m) => m[1]), ['月', '水']);
  assert.match(body(page([block('hours', { schedule: [{ day: '月', hours: '' }], note: '祝日はお休みです' })])), /祝日はお休みです/);
  const team = body(page([block('team', { items: [{ name: '青葉 太郎', role: '代表', bio: '', photo: '' }, { name: '', role: '', bio: '', photo: '' }] })]));
  assert.equal((team.match(/lhp-team-member/g) ?? []).length, 1);
  assert.match(team, /<div class="lhp-team-photo lhp-team-initial" aria-hidden="true">青<\/div>/);
  assert.doesNotMatch(team, /lhp-team-bio/);
  const voices = body(page([block('testimonials', { items: [{ name: 'M 様', age: '', text: '丁寧でした。', rating: 99 }, { name: '', age: '', text: '早かった', rating: -1 }] })]));
  assert.match(voices, /★★★★★<\/div>/);
  assert.doesNotMatch(/<section[\s\S]*?<\/section>/.exec(voices)![0], /★{6}|\(\)/, '年代が無いときに「()」を出さない・星は 5 つまで');
});

test('予約の欄：選んでいない人の予約に、1 つ目のメニューや時間が付かない。時間の一覧が無ければ、希望の時間を書ける', () => {
  const with_ = body(page([block('booking', { serviceTypes: ['カット', ''], timeSlots: ['10:00', '11:00'] })]));
  assert.match(with_, /data-bk="service">\s*<option value="">選んでください<\/option>\s*<option>カット<\/option>\s*<\/select>/);
  assert.match(with_, /data-bk="time">\s*<option value="">選んでください<\/option>\s*<option>10:00/);
  const none = body(page([block('booking', { serviceTypes: [], timeSlots: [] })]));
  assert.doesNotMatch(none, /data-bk="service">/);
  assert.match(none, /<input id="lhp-bkf-time" name="time" data-bk="time" type="text" maxlength="40" placeholder="例：14時ごろ" \/>/);
  assert.match(none, /day\.min=/, '過ぎた日を選べない');
});

test('節ごとに「左に文字・右に写真」を選んだときも、左右に分ける CSS が入る（サイト全体の設定が別でも）', () => {
  const hero = (heroLayout: string) => page([block('hero', { heading: '見出し', bgImage: 'https://cdn.example.com/a.webp', heroLayout })], { heroLayout: 'center' });
  assert.match(hero('split'), /\.lhp-hero-split \.lhp-hero-inner\{display:flex/);
  assert.doesNotMatch(hero('center'), /\.lhp-hero-split \.lhp-hero-inner\{display:flex/);
});
