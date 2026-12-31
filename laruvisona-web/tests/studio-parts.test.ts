import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { exportToHTML } from '../lib/html-export.ts';
import { linkifyInfo, PARTS_CSS, SLIDES_JS } from '../lib/html-parts.ts';
import { BLOCK_DEFS, defaultBlockData, orderForGoal } from '../lib/studio-schema.ts';
import { DESIGN_PRESETS, designCss } from '../lib/site-design.ts';
import { aiFields } from '../lib/studio-ai.ts';
import { checkPublishReadiness } from '../lib/publish-readiness.ts';
import { BLOCK_ICON_PATHS } from '../lib/laruhp-block-icons.ts';
import { escapeHtml } from '../lib/safe-markup.ts';

/*
  ひと通りの部品をそろえる（2026-12-23。オーナーの問い「LARU HP は、スライドやカードなどを、ひと通りそろえているのか」）。
  足したのは 4 つ：スライド・写真つきカード・ご利用の流れ・会社概要（店舗情報）の表。
  制作スタジオとアプリの「節を足す」から足せて、公開のページにそのまま出ること。
*/
const SID = '11111111-1111-4111-8111-111111111111';
type B = { id: string; type: string; data: Record<string, unknown> };
const b = (type: string, data: Record<string, unknown> = {}): B => ({ id: `b-${type}`, type, data: { ...defaultBlockData(type), ...data } });
const html = (blocks: B[], settings: Record<string, unknown> = {}) => exportToHTML([{ id: 'p', name: 'トップ', path: '/', blocks }] as never, { title: 't', description: 'd', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' } as never, settings as never, 'さくら住まい工房', { siteId: SID, slug: 'sakura' } as never);
/** 節の HTML だけ（<body> の中の、その節の section） */
const section = (out: string) => { const body = out.slice(out.indexOf('<body')); const i = body.indexOf('<section'); return i < 0 ? '' : body.slice(i, body.indexOf('</section>', i) + 10); };
const P = 'https://img.example/a.w1600.webp';
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('足せる節の一覧：4 つを、似た節のとなりに足した（名前と、何のための節か）', () => {
  const keys = Object.keys(BLOCK_DEFS);
  assert.equal(keys.length, 32);   // 2026-12-28：アフィリエイトの 2 つ（商品カード・比べる表）と、打ち合わせの予約（使えるようになるまで、画面の一覧には出さない）を足した
  const next = (a: string) => keys[keys.indexOf(a) + 1];
  assert.deepEqual([next('gallery'), next('hours'), next('services'), next('cards')], ['slides', 'info-table', 'cards', 'steps']);
  assert.deepEqual(['slides', 'cards', 'steps', 'info-table'].map((t) => [BLOCK_DEFS[t].label, BLOCK_DEFS[t].purpose]), [
    ['スライド', '写真を 1 枚ずつ大きく見せて、横に切り替える'],
    ['写真つきカード', 'メニュー・事例・商品を、写真と短い説明でならべる'],
    ['ご利用の流れ', '申し込みから終わりまでの順番を、番号を付けて見せる'],
    ['表（会社概要・メニュー）', '会社概要・お品書きなどを、2 列の表にまとめる'],
  ]);
  // 絵（旧ビルダーの一覧・制作スタジオの一覧）
  for (const t of ['slides', 'cards', 'steps', 'info-table']) assert.ok(BLOCK_ICON_PATHS[t], `${t}：絵が無い`);
  assert.match(read('components/studio/BlockList.tsx'), /slides: GalleryHorizontal,\n  cards: LayoutGrid,\n  steps: ListOrdered,\n  'info-table': Table2,/);
  // 目的に合わせた並び：カードはサービスの所・流れはその下・スライドは写真の所・会社概要は終わりの方
  const order = orderForGoal(['contact', 'info-table', 'slides', 'steps', 'cards', 'hero'].map((t) => b(t)) as never, 'contact').map((x) => x.type);
  assert.deepEqual(order, ['hero', 'contact', 'cards', 'steps', 'slides', 'info-table']);
});

test('足した直後：中身が無いあいだは、公開のページに出さない。会社概要は、項目の名前だけ先に置いてある', () => {
  for (const t of ['slides', 'cards', 'steps', 'info-table']) assert.equal(section(html([b(t)])), '', `${t}：空なのに出ている`);
  assert.deepEqual((defaultBlockData('info-table').items as Array<{ label: string; value: string }>).map((r) => `${r.label}=${r.value}`), ['会社名=', '所在地=', '電話番号=', '代表者=', '設立=', '事業内容=']);
  // 足しただけの節は、例文の扱いにならない（公開の確かめを止めない）
  const items = checkPublishReadiness({ name: 'さくら', pages: [{ id: 'p', name: 'トップ', path: '/', blocks: [b('slides'), b('cards'), b('steps'), b('info-table')] }] as never });
  assert.equal(items.find((i) => i.id === 'placeholder')?.ok, true);
});

test('スライド：写真のある行だけ出す。1 枚目はすぐ読み込み、2 枚目からは近づいてから。文字と行き先は、あるときだけ', () => {
  const out = html([b('heading', { text: '見出し' }), b('slides', { heading: '施工の様子', ratio: '4/3', items: [
    { photo: P, alt: '外壁', title: '外壁の<塗り替え>', text: '3 回塗り', link: '#contact' },
    { photo: 'https://img.example/b.jpg', alt: '', title: '', text: '', link: 'javascript:alert(1)' },
    { photo: '', title: '写真の無い行' }, { photo: 'javascript:alert(1)', title: '動くもの' }, null, 'x',
  ] })]);
  const sec = out.slice(out.indexOf('<section', out.indexOf('data-lhp-block="b-slides"') - 20), out.indexOf('</section>', out.indexOf('data-lhp-block="b-slides"')) + 10);
  assert.equal((sec.match(/class="lhp-slide"/g) ?? []).length, 2, '写真のある行だけ');
  assert.doesNotMatch(sec, /写真の無い行|動くもの|javascript:/);
  assert.match(sec, /<h2 class="lhp-section-title" style="text-align:center">施工の様子<\/h2>/);
  assert.match(sec, /data-lhp-slides data-auto="5" role="region" aria-roledescription="カルーセル" aria-label="施工の様子"/);
  assert.match(sec, /<div class="lhp-slide" role="group" aria-roledescription="スライド" aria-label="1 \/ 2"><a href="#contact"><img fetchpriority="high" decoding="async" src="https:\/\/img\.example\/a\.w1600\.webp" alt="外壁" srcset="[^"]+" sizes="\(max-width:1000px\) 100vw, 960px" style="aspect-ratio:4\/3"><div class="lhp-slide-cap"><p class="lhp-slide-title">外壁の&lt;塗り替え&gt;<\/p><p class="lhp-slide-text">3 回塗り<\/p><\/div><\/a><\/div>/);
  assert.match(sec, /aria-label="2 \/ 2"><img src="https:\/\/img\.example\/b\.jpg" alt="" loading="lazy" decoding="async" style="aspect-ratio:4\/3"><\/div>/, '2 枚目：あとから読み込む・文字と行き先は無い');
  assert.equal((sec.match(/data-lhp-dot/g) ?? []).length, 2);
  assert.match(sec, /data-lhp-prev aria-label="前の写真へ"[\s\S]*data-lhp-next aria-label="次の写真へ"[\s\S]*data-lhp-pause aria-label="自動の切り替えを止める" hidden>停止</);
  // 動かすための script は、スライドのあるページにだけ入れる
  assert.ok(out.includes(SLIDES_JS));
  assert.ok(!html([b('cards', { items: [{ title: 'a' }] })]).includes('data-lhp-track'));
});

test('スライド：1 枚だけ・自動で切り替えない・決めていない値', () => {
  const one = section(html([b('slides', { items: [{ photo: P }] })]));
  assert.doesNotMatch(one, /data-auto|data-lhp-dot|data-lhp-prev|tabindex/, '1 枚なら、送るボタンも点も出さない');
  assert.match(one, /aria-label="スライド"/, '見出しが無いときの呼び名');
  const off = section(html([b('slides', { autoplay: '0', items: [{ photo: P }, { photo: P }] })]));
  assert.doesNotMatch(off, /data-auto|data-lhp-pause/);
  assert.match(off, /data-lhp-dot/);
  const odd = section(html([b('slides', { autoplay: '999', ratio: '1/1;background:url(x)', items: [{ photo: P }, { photo: P }] })]));
  assert.match(odd, /data-auto="5"/);
  assert.match(odd, /style="aspect-ratio:16\/9"/, '決めた形だけ（style の外へ出られない）');
  assert.match(section(html([b('slides', { autoplay: '8', items: [{ photo: P }, { photo: P }] })])), /data-auto="8"/);
});

test('スライド：画面の幅いっぱいに出せる（ページのいちばん上に置いて、大きく見せる）。見出しが無ければ、上の余白を取らない', () => {
  const wide = section(html([b('slides', { wide: true, items: [{ photo: P, title: 'ようこそ' }, { photo: P }] })]));
  assert.match(wide, /^<section[^>]*class="lhp-section lhp-wide lhp-slides-wide lhp-slides-flush"/);
  assert.match(wide, /sizes="100vw"/, '写真は、画面の幅に合う大きさの版を選ぶ');
  assert.match(section(html([b('slides', { wide: true, heading: '施工の様子', items: [{ photo: P }] })])), /class="lhp-section lhp-wide lhp-slides-wide"/, '見出しがあるときは、ふつうの余白');
  assert.match(section(html([b('slides', { wide: 'true', items: [{ photo: P }] })])), /class="lhp-section"/, '切り替えは、入れたときだけ（文字の true では入れない）');
  assert.equal(defaultBlockData('slides').wide, false);
  assert.match(PARTS_CSS, /\.lhp-section\.lhp-slides-flush\{padding-top:0\}/);
  assert.match(PARTS_CSS, /\.lhp-slides-wide \.lhp-slide img\{max-height:min\(78vh,720px\)\}/, '大きい画面でも、高さは画面に収める');
});

test('ページの題（h1）：「最初の画面」の無いページで、いちばん上がスライドなら、スライドが題を持つ（1 ページに 1 つ）', () => {
  const h1 = (out: string) => (out.slice(out.indexOf('<body')).match(/<h1\b[^>]*>[\s\S]*?<\/h1>/g) ?? []);
  const slides = (data: Record<string, unknown> = {}) => b('slides', { items: [{ photo: P, title: '板橋区の外壁塗装' }, { photo: P, title: '屋根工事' }], ...data });
  // 1 枚目に重ねる見出しが、題になる。2 枚目からは、ふつうの文のまま
  const top = html([slides({ wide: true }), b('heading', { text: 'ごあいさつ' })]);
  assert.deepEqual(h1(top), ['<h1 class="lhp-slide-title">板橋区の外壁塗装</h1>']);
  assert.match(top, /<p class="lhp-slide-title">屋根工事<\/p>/);
  // 1 枚目に見出しが無ければ、節の見出しが題になる
  assert.deepEqual(h1(html([slides({ heading: '施工の様子', items: [{ photo: P }, { photo: P, title: '屋根工事' }] })])), ['<h1 class="lhp-section-title" style="text-align:center">施工の様子</h1>']);
  // どちらも無ければ、題は作らない（空の h1 を出さない）
  assert.deepEqual(h1(html([slides({ items: [{ photo: P }] })])), []);
  // 「最初の画面」があるページ・いちばん上でないスライドは、今までどおり
  const withHero = html([slides(), b('hero', { heading: 'さくら住まい工房' })]);
  assert.equal(h1(withHero).length, 1);
  assert.match(h1(withHero)[0] ?? '', /さくら住まい工房/);
  assert.match(withHero, /<p class="lhp-slide-title">板橋区の外壁塗装<\/p>/);
  // いちばん上でないスライドは題を持たない（そのページでは、最初に出てくる節の見出しが題になる：tests/page-title.test.ts）
  const second = html([b('heading', { text: 'ごあいさつ' }), slides()]);
  assert.equal(h1(second).length, 1);
  assert.match(h1(second)[0] ?? '', /ごあいさつ/);
  assert.match(second, /<p class="lhp-slide-title">板橋区の外壁塗装<\/p>/);
  // p でも h1 でも同じ見た目：字の間は、見出しと同じに決めてある（本文の字の間を、p だけが受けないように）
  assert.match(PARTS_CSS, /\.lhp-slide-cap \.lhp-slide-title\{[^}]*letter-spacing:var\(--lhp-ttl-ls,normal\);text-wrap:balance\}/);
  for (const preset of DESIGN_PRESETS) assert.ok(designCss(preset.design).includes(`.lhp-slide-cap .lhp-slide-title{letter-spacing:${preset.design.headingTracking}em}`), preset.name);
});

test('スライドの動き：止められる・動きを減らす設定と編集画面では動かさない・見えていないときは送らない', () => {
  for (const part of ["prefers-reduced-motion: reduce", "location.protocol==='about:'", 'IntersectionObserver', 'document.hidden', "'pointerenter','focusin','touchstart'", "e.key!=='ArrowRight'&&e.key!=='ArrowLeft'"]) assert.ok(SLIDES_JS.includes(part), part);
  assert.match(SLIDES_JS, /var auto=secs>0&&!reduce&&!preview;/);
  assert.match(SLIDES_JS, /var by=function\(fn\)\{return function\(\)\{if\(auto\)halt\(\);fn\(\);\};\};/, '自分で送ったら、自動の切り替えは止める');
  assert.ok(!/<\/script/i.test(SLIDES_JS));
  // JavaScript が無くても横に送れる・スマホでは文字を写真の下に
  assert.match(PARTS_CSS, /\.lhp-slides-track\{display:flex;overflow-x:auto;scroll-snap-type:x mandatory/);
  assert.match(PARTS_CSS, /@media\(prefers-reduced-motion:no-preference\)\{\.lhp-slides-track\{scroll-behavior:smooth\}\}/);
  assert.match(PARTS_CSS, /@media\(max-width:640px\)\{[\s\S]*\.lhp-slide-cap\{position:static;[\s\S]*\.lhp-slides-btn\{display:none\}/);
});

test('写真つきカード：何か入っている行だけ。行き先があるときだけリンク（文字が空なら「くわしく見る」）。列は 2・3・4', () => {
  const sec = section(html([b('cards', { heading: 'メニュー', subtext: '税込です', columns: '4', items: [
    { photo: P, title: '外壁<塗装>', text: '80 万円から\n足場を含む', linkText: '料金を見る', link: '/price' },
    { photo: '', title: '屋根工事', text: '', linkText: '', link: '#contact' },
    { photo: '', title: '点検', text: '', linkText: '押せない', link: '' },
    { photo: '', title: '', text: '', linkText: '文字だけ', link: '#x' },
    { photo: 'data:text/html,<script>1</script>', title: '', text: '' },
  ] })]));
  assert.equal((sec.match(/class="lhp-card lhp-pcard"/g) ?? []).length, 3);
  assert.match(sec, /<div class="lhp-grid lhp-grid-4 lhp-pcards">/);
  assert.match(sec, /<img fetchpriority="high" decoding="async" class="lhp-pcard-img" src="https:\/\/img\.example\/a\.w1600\.webp" alt="外壁&lt;塗装&gt;" srcset="[^"]+" sizes="\(max-width:900px\) 50vw, 260px">/, 'ページの最初の写真は優先。属性は 1 回ずつ');
  // ページの 2 枚目からの写真は、後回し（ページを組み立てる側の決まりに任せる）
  const later = html([b('cards', { items: [{ photo: P, title: 'a' }, { photo: P, title: 'b' }] })]);
  assert.match(later, /<img fetchpriority="high" decoding="async" class="lhp-pcard-img"[^>]*alt="a"[\s\S]*<img loading="lazy" decoding="async" class="lhp-pcard-img"[^>]*alt="b"/);
  assert.doesNotMatch(later + sec, /decoding="async"[^>]*decoding="async"/, '同じ属性を 2 回書かない');
  assert.match(sec, /<h3>外壁&lt;塗装&gt;<\/h3>\s*<p>80 万円から\n足場を含む<\/p>\s*<a class="lhp-pcard-link" href="\/price">料金を見る<span aria-hidden="true"> &#8594;<\/span><\/a>/);
  assert.match(sec, /<h3>屋根工事<\/h3>\s*<a class="lhp-pcard-link" href="#contact">くわしく見る</);
  assert.doesNotMatch(sec, /押せない|文字だけ|data:text/);
  assert.match(sec, /<p class="lhp-section-sub" style="text-align:center">税込です<\/p>/);
  assert.match(section(html([b('cards', { columns: '9', items: [{ title: 'a' }] })])), /lhp-grid-3 /, '決めていない列の数は 3');
  // 写真は、カードの端まで（.lhp-card の余白より強く）。4 列は、せまい画面で 2 列
  assert.match(PARTS_CSS, /\.lhp-card\.lhp-pcard\{display:flex;flex-direction:column;padding:0;/);
  assert.match(PARTS_CSS, /\.lhp-grid-4\{grid-template-columns:repeat\(4,1fr\)\}\n@media\(max-width:900px\)\{\.lhp-grid-4\{grid-template-columns:repeat\(2,1fr\)\}\}/);
});

test('ご利用の流れ：番号を付けて、順番のある並びとして出す', () => {
  const sec = section(html([b('steps', { subtext: '完成まで', items: [{ title: 'お問い合わせ', text: 'フォームかお電話で' }, { title: '', text: '説明だけ' }, { title: '', text: '' }, { title: '<b>工事</b>', text: '' }] })]));
  // この見本のページには「最初の画面」が無いので、最初の見出しがページの題（h1）になる（tests/page-title.test.ts）
  assert.match(sec, /<h1 class="lhp-section-title" style="text-align:center">ご利用の流れ<\/h1>\s*<p class="lhp-section-sub" style="text-align:center">完成まで<\/p>\s*<ol class="lhp-steps" role="list">/);
  assert.equal((sec.match(/<li class="lhp-step">/g) ?? []).length, 3);
  assert.match(sec, /<span class="lhp-step-n" aria-hidden="true">1<\/span>\s*<div class="lhp-step-body">\s*<h3><span class="lhp-sr">1\. <\/span>お問い合わせ<\/h3>\s*<p>フォームかお電話で<\/p>/);
  assert.match(sec, /aria-hidden="true">3<\/span>\s*<div class="lhp-step-body">\s*<h3><span class="lhp-sr">3\. <\/span>&lt;b&gt;工事&lt;\/b&gt;<\/h3>/, '空の行を飛ばして、番号を詰める');
  assert.match(PARTS_CSS, /\.lhp-step-n\{[^}]*background:var\(--lhp-accent,#2563eb\);color:var\(--lhp-on-accent,#fff\)/);
});

test('表（会社概要・メニュー）：内容のある項目だけ。電話番号・メール・URL は押せる形に', () => {
  const sec = section(html([b('info-table', { items: [
    { label: '会社名', value: 'さくら<住まい>工房' }, { label: '所在地', value: '〒174-0072\n東京都板橋区' }, { label: '電話番号', value: '03-1234-5678（平日）' },
    { label: '代表者', value: '  ' }, { label: '', value: '名前の無い項目' }, { label: 'メール', value: 'info@example.jp' },
  ] })]));
  assert.equal((sec.match(/<tr>/g) ?? []).length, 5, '内容の無い項目（代表者）は出さない');
  assert.match(sec, /<table class="lhp-info">\s*<tbody>\s*<tr><th scope="row">会社名<\/th><td>さくら&lt;住まい&gt;工房<\/td><\/tr>/);
  assert.match(sec, /<td>〒174-0072\n東京都板橋区<\/td>/);
  assert.match(sec, /<td><a href="tel:0312345678">03-1234-5678<\/a>（平日）<\/td>/);
  assert.match(sec, /<td><a href="mailto:info@example\.jp">info@example\.jp<\/a><\/td>/);
  assert.match(sec, /<th scope="row"><\/th><td>名前の無い項目<\/td>/);
  assert.doesNotMatch(sec, /代表者/);
});

test('押せる形にするもの：電話番号（市外局番から）・メール・https の URL だけ。日付・郵便番号・金額は、そのまま', () => {
  const link = (t: string) => linkifyInfo(escapeHtml(t));
  assert.equal(link('0120-000-000 / 090-1234-5678'), '<a href="tel:0120000000">0120-000-000</a> / <a href="tel:09012345678">090-1234-5678</a>');
  for (const same of ['設立 2020-04-01', '〒174-0072 東京都板橋区', '資本金 1,000万円', 'TEL:0312345678', '受付番号 100-200-3000', '受付番号 5-03-1234-5678', '1203-1234-5678', '03-1234-5678-9']) assert.equal(link(same), same);
  assert.equal(link('https://example.jp/a?b=1&c=2 を見てください。'), '<a href="https://example.jp/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://example.jp/a?b=1&amp;c=2</a> を見てください。');
  assert.equal(link('公式（https://example.jp/）です'), '公式（<a href="https://example.jp/" target="_blank" rel="noopener noreferrer">https://example.jp/</a>）です');
  assert.equal(link('"https://example.jp".'), '&quot;<a href="https://example.jp" target="_blank" rel="noopener noreferrer">https://example.jp</a>&quot;.');
  assert.equal(link('javascript:alert(1) <a href=x>'), 'javascript:alert(1) &lt;a href=x&gt;', '動くものは、文字のまま');
  assert.doesNotMatch(link('https://x.example/"onmouseover="alert(1)'), /onmouseover="/);
});

test('AI に相談：スライドの文・カードの名前と説明・流れは提案してよい。会社概要の表（事実）と、写真・行き先は送らない', () => {
  assert.deepEqual(Object.keys(aiFields(b('slides', { heading: 'a', items: [{ photo: P, alt: 'x', title: 't', text: 's', link: '#a' }] }) as never)), ['heading', 'items.0.title', 'items.0.text']);
  assert.deepEqual(Object.keys(aiFields(b('cards', { items: [{ photo: P, title: 't', text: 's', linkText: 'l', link: '#a' }] }) as never)), ['heading', 'subtext', 'items.0.title', 'items.0.text']);
  assert.deepEqual(Object.keys(aiFields(b('steps', { items: [{ title: 't', text: 's' }] }) as never)), ['heading', 'subtext', 'items.0.title', 'items.0.text']);
  assert.deepEqual(Object.keys(aiFields(b('info-table', { items: [{ label: '所在地', value: '東京都' }] }) as never)), ['heading'], '所在地・設立などは、AI に書かせない');
});

test('見た目：サイトの配色・濃い配色でも読める（カードは面の色・線と番号は配色の色）。旧ビルダーで開いても壊さない', () => {
  const css = designCss(DESIGN_PRESETS[0].design);
  assert.match(css, /\.lhp-info,\.lhp-info th,\.lhp-info td\{border-color:var\(--lhp-rule,var\(--lhp-d-line\)\)\}/);
  assert.match(css, /\.lhp-card p,\.lhp-info th,\.lhp-info td\{\n  font-size:/, '表の文字も、本文の大きさに合わせる');
  const out = html([b('cards', { items: [{ title: 'a' }] })], { design: { ...DESIGN_PRESETS[0].design, bg: '#0b1220', ink: '#f1f5f9', surface: '#1e293b', accent: '#38bdf8', onAccent: '#0b1220', line: '#334155' } });
  assert.match(out, /\.lhp-card,\.lhp-price-card,\.lhp-testimonial\{background:#1e293b!important/, '濃い配色：カードの地は、面の色');
  assert.ok(out.includes('.lhp-card.lhp-pcard{'));
  const builder = read('app/laruHP/builder/page.tsx');
  assert.match(builder, /\| 'slides' \| 'cards' \| 'steps' \| 'info-table'/);
  assert.match(builder, /slides: \{\}, cards: \{\}, steps: \{\}, 'info-table': \{\},/);
  assert.match(read('types/laruHP.ts'), /\| 'slides' \| 'cards' \| 'steps' \| 'info-table'/);
});

test('料金表：札の数に合わせて並べる・ボタンの文が無ければボタンを出さない・選んだものを、問い合わせの欄に渡す（2026-12-28）', async () => {
  const { exportToHTML } = await import('../lib/html-export.ts');
  const plan = (name: string, buttonText = '') => ({ name, price: '¥1,000', period: '税込', description: '一行目\n二行目', features: [''], highlighted: false, buttonText, buttonLink: '#contact' });
  const make = (plans: unknown[]) => exportToHTML([{ id: 'p', name: 'トップ', path: '/', seo: {}, blocks: [{ id: 't', type: 'price-table', data: { heading: '料金', plans } }, { id: 'c', type: 'contact', data: { heading: '相談', items: [{ label: 'コース', type: 'radio', required: true, choices: '梅\n竹', key: 'course' }, { label: 'メール', type: 'email', required: true, key: 'mail' }] } }] }] as never, {} as never, { design: {} } as never, '見本の店');
  const two = make([plan('梅', 'たのむ'), plan('竹')]);
  assert.match(two, /<div class="lhp-price-grid lhp-price-n2">/); assert.match(make([plan('梅')]), /lhp-price-n1/);
  assert.equal(two.match(/class="lhp-price-btn"/g)?.length, 1, '文の無いボタンは、空の四角になるので出さない'); assert.ok(!two.includes('<ul class="lhp-price-features">'), '中身の無い一覧も出さない');
  assert.match(two, /<div class="lhp-price-desc">一行目\n二行目<\/div>/); assert.match(two, /\.lhp-price-desc\{white-space:pre-line\}/, '改行は、改行で出る');
  assert.match(two, /sessionStorage\.setItem\('lhp-pick',t\.getAttribute\('data-lhp-menu'\)\)/); assert.match(two, /take\(sessionStorage\.getItem\('lhp-pick'\)\)/);
  assert.ok(!make([plan('梅')]).includes("setItem('lhp-pick'"), '押すものが無ければ、覚える仕掛けも要らない');
});

test('文の改行は、公開したページでも改行のまま（段落・よくある質問・カードなど。前は、つながって出ていた）', async () => {
  const { exportToHTML } = await import('../lib/html-export.ts');
  const html = exportToHTML([{ id: 'p', name: 'トップ', path: '/', seo: {}, blocks: [{ id: 'a', type: 'paragraph', data: { text: '一行目\n二行目' } }] }] as never, {} as never, { design: {} } as never, '見本の店');
  const rule = /([^{}]*)\{white-space:pre-line\}/.exec(html)![1];
  for (const c of ['.lhp-text-block p', '.lhp-section-sub', '.lhp-card p', '.lhp-testimonial p', '.lhp-faq-a', '.lhp-hours-note', '.lhp-hero-sub', '.lhp-price-desc']) assert.ok(rule.includes(c), c);
});
