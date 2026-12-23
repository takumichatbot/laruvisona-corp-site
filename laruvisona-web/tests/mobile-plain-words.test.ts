import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { failText, plainWords } from '../mobile/src/plain-words.ts';
import { LARGE, textScale } from '../mobile/src/text-size.ts';
import { scaleText } from '../mobile/vite.config.ts';
import { previewFrames, previewPage } from '../mobile/src/preview-html.ts';
import { createLaruScreens, hpScope, parseScreen } from '../mobile/src/laru-screens.ts';
import { exportToHTML } from '../lib/html-export.ts';
import { mapEmbedUrl } from '../lib/map-embed.ts';

// 画面に出る文の仕上げ（mobile/src/plain-words.ts・preview-html.ts）。2026-12-22

const CID = '78f93116-9871-4e09-acc1-91756164dbba';
const RAW = 'ON にできません: not_subscribed・voice_number・sip_live_ready・knowledge_qa';   // 2026-12-22 に本番の larubot が返した文

test('断りの文の機械の名前は、何をすればよいか分かる言葉にする', () => {
  assert.equal(plainWords(RAW), 'まだオンにできません。先に要るもの：LARU CALL のご契約・受付の電話番号（運営が用意します）・電話をつなぐ準備（運営が行います）・Q&A の登録（3 件以上）');
  assert.equal(plainWords('ON にできません: reception_settings'), 'まだオンにできません。先に要るもの：受付設定（会社名など）');
  assert.equal(plainWords('ON にできません: voice_number・nazo_no_junbi'), 'まだオンにできません。先に要るもの：受付の電話番号（運営が用意します）・ほかの準備');
  // ふつうの文は、そのまま
  for (const t of ['形式: jpg・png', '入力を確かめてください。', 'URL: https://example.com', '見本: abc', 'この曜日は選べません: 月・火', '']) assert.equal(plainWords(t), t);
});

test('画面の保存が断られたとき：文と項目の両方を直す', async () => {
  const api = createLaruScreens(async () => ({ status: 400, data: { error: 'invalid_request', error_description: RAW, fields: { on: RAW } }, retryAfter: null }) as never);
  const r = await api.run(CID, { method: 'PUT', path: `/api/v1/companies/${CID}/app/call/settings/service` }, { values: { on: true } });
  assert.equal(r.ok, false);
  const f = r as { message: string; fields?: Record<string, string> };
  assert.doesNotMatch(f.message + f.fields!.on, /[a-z]+_[a-z]+/);
  assert.match(f.fields!.on, /ご契約/);
});

test('プレビュー：地図と動画は、空の箱でなく、何が出る所かを書く（文字は逃がす）', () => {
  const page = (blocks: unknown[]) => exportToHTML([{ id: 'p1', name: 'トップ', path: '/', blocks }] as never, {} as never, {} as never, '見本');
  const html = previewFrames(page([
    { id: 'm', type: 'map', data: { heading: '地図', embedUrl: mapEmbedUrl('足立区千住 1-2 <b>'), height: 300 } },
    { id: 'v', type: 'video', data: { heading: '動画', url: 'https://youtu.be/abcdefghijk' } },
    { id: 'w', type: 'video', data: { heading: '工場の中', url: 'https://example.com/a.mp4' } },
    { id: 'g', type: 'map', data: { heading: '地図', embedUrl: 'https://www.google.com/maps/embed?pb=!1m18' } },
  ]));
  assert.doesNotMatch(html, /<iframe/i);
  assert.match(html, /<div class="lhp-map" style="[^"]*height:300px[^"]*"><span>公開したページでは、ここに地図が出ます。（印の場所：足立区千住 1-2 &lt;b&gt;）<\/span><\/div>/);
  assert.match(html, /<span>公開したページでは、ここに地図が出ます。<\/span>/);
  assert.equal(html.match(/<span>公開したページでは、ここに動画が出ます。<\/span>/g)?.length, 2, 'YouTube と、動画のファイル');
  assert.doesNotMatch(html, /<video/);
  // 背景で動く動画・ほかの枠
  assert.equal(previewFrames('<video src="a.mp4" autoplay muted loop></video>'), '<video src="a.mp4" autoplay muted loop></video>');
  assert.match(previewFrames('<iframe src="https://example.com/x"></iframe>'), /ほかのページの中身/);
  // スクリプトは枠の中で動かないので、外してから入れる。中身・見た目の決まり（style）は残す
  assert.equal(previewFrames('<head><style>p{color:red}</style><script type="application/ld+json">{"a":1}</script></head><p>本文</p><script>go()</script>').replace(/<style>noscript[\s\S]*?<\/style>/, ''), '<head><style>p{color:red}</style></head><p>本文</p>');
});

test('「AI で書き直す」は、見本の記事にも出す（larubot の出荷 381 から開ける）・無料プランの公開は、プランの画面へ進める', () => {
  const src = fs.readFileSync(new URL('../mobile/src/main.ts', import.meta.url), 'utf8');
  assert.match(src, /const rewriteButton = d\.canEdit && canRewrite \? h\(/);
  assert.match(src, /subscription_required'\) \{[\s\S]{0,700}plansScreen\('hp', null, '', \(\) => void openSite\(s\.id, \{ back: s\.back \}\)\)/);
});

test('「くわしい設定」にたたむ印（fine）：いちばん外の項目だけ・書いていない項目には付けない', () => {
  const s = parseScreen(hpScope(), { screen: 'hp.edit.block', title: '地図', blocks: [{ type: 'form', id: 'block', fields: [
    { key: 'heading', label: '見出し', type: 'text' }, { key: 'embedUrl', label: '地図の埋め込みURL', type: 'text', fine: true }, { key: 'height', label: '高さ', type: 'number', fine: 'yes' },
    { key: 'items', label: '一覧', type: 'repeat', fields: [{ key: 'icon', label: 'アイコン', type: 'text', fine: true }] },
  ], submit: { method: 'PUT', path: '/api/app/do/edit.block.save' } }] });
  const f = s!.blocks[0] as unknown as { fields: Array<{ key: string; fine?: true; fields?: Array<{ fine?: true }> }> };
  assert.deepEqual(f.fields.map((x) => [x.key, x.fine === true]), [['heading', false], ['embedUrl', true], ['height', false], ['items', false]]);
  assert.equal(f.fields[3].fields![0].fine, undefined);
  const src = fs.readFileSync(new URL('../mobile/src/screens-form.ts', import.meta.url), 'utf8');
  assert.match(src, /closest\('details'\)\?\.setAttribute\('open', ''\)/, 'たたんだ中の項目がだめなときは、開いて見せる');
});

test('プレビュー：ページがいくつもあるサイトは、選んだページだけを出す。枠の中で開けないリンクは押せない形に', () => {
  const html = exportToHTML([
    { id: 'p1', name: 'トップ', path: '/', blocks: [{ id: 'a', type: 'heading', data: { text: '表の顔' } }] },
    { id: 'p2', name: '会社案内', path: '/about', blocks: [{ id: 'b', type: 'heading', data: { text: '会社のこと' } }] },
  ] as never, { title: '見本' } as never, {} as never, '見本の店', { siteId: 'x', slug: 'x' } as never);
  const shown = (s: string) => [...s.matchAll(/<div id="([^"]+)" class="lhp-page">/g)].map((m) => m[1]);
  assert.deepEqual(shown(previewPage(html, 0)), ['p1']);
  assert.deepEqual(shown(previewPage(html, 1)), ['p2']);
  assert.match(previewPage(html, 1), /<a class="lhp-nav-link lhp-nav-active" data-page="p2"/);
  assert.equal(previewPage(html, 9), html, '無いページは、そのまま');
  assert.match(previewFrames(html), /a\[href\]:not\(\[href\^="#"\]\)\{pointer-events:none\}/);
});

test('送ったあとの文：欄に出した文と同じことを、下にもう一度は書かない', () => {
  const same = '文章は、100 字から 20,000 字までで入れてください。';
  assert.equal(failText(same, { text: same }, { first: {}, rest: [] }), '入力を確かめてください。');
  assert.equal(failText('確かめてください。', { text: same }, { first: {}, rest: [] }), '確かめてください。');
  assert.equal(failText('できませんでした。', undefined, { first: null, rest: [] }), 'できませんでした。');
  // 出し先の無い欄の文は、下に出す（同じ文なら 1 回だけ）
  assert.equal(failText(same, { hidden: same }, { first: null, rest: [same] }), same);
  assert.equal(failText(same, { text: same, other: '番号を入れてください。' }, { first: {}, rest: ['番号を入れてください。'] }), '入力を確かめてください。 番号を入れてください。');
});

test('文字の大きさ：iPhone の設定（本文の大きさ。標準 17px）に合わせて、0.9〜1.35 倍。読めない値は、そのまま', () => {
  // iOS の本文の大きさ：xS 14・S 15・M 16・L 17（標準）・xL 19・xxL 21・xxxL 23・アクセシビリティ 28〜53
  assert.deepEqual([14, 15, 16, 17, 19, 21, 23, 28, 53].map(textScale), [0.9, 0.9, 0.94, 1, 1.12, 1.24, 1.35, 1.35, 1.35]);
  assert.deepEqual([NaN, 0, -1].map(textScale), [1, 1, 1]);
  assert.ok(textScale(19) >= LARGE && textScale(17) < LARGE, '1 つ上の大きさから、並べ方も替える');
  const css = fs.readFileSync(new URL('../mobile/src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.bar, \.tabbar \{ --text-k: 1; \}/, '見出しの帯と下のタブは、大きくしない');
  // 組み立てのとき、px の文字の大きさの全部に、率が掛かる（書き忘れが無いように）
  const built = scaleText(css);
  assert.equal((built.match(/font-size: calc\([\d.]+px \* var\(--text-k, 1\)\)/g) ?? []).length, (css.match(/font-size:\s*[\d.]+px/g) ?? []).length);
  assert.deepEqual(built.split('\n').filter((l) => /font(?:-size)?:[^;{}]*\d+px/.test(l.replace(/calc\((?:[\d.]+px|var\(--stat-size, 26px\)) \* var\(--text-k, 1\)\)/g, ''))), [], '率の掛かっていない px の文字が残らない');
  assert.match(built, /font: calc\(16px \* var\(--text-k, 1\)\)\/1\.6 -apple-system/);
  assert.match(built, /\.article-body code \{ font-size: 0\.92em; \}/, 'em の文字は、親についてくる');
});

test('プレビュー：タブ・「☰」のメニュー・カウントダウンは、スクリプト無しでも動く形に。押したときの動きの書き込みは残さない', () => {
  const page = (blocks: unknown[]) => exportToHTML([{ id: 'p1', name: 'トップ', path: '/', blocks }, { id: 'p2', name: '会社案内', path: '/about', blocks: [] }] as never, {} as never, {} as never, '見本の店', { siteId: 'x', slug: 'x' } as never);
  const now = new Date('2026-12-23T00:00:00Z').getTime();
  const html = previewFrames(page([
    { id: 't1', type: 'tabs', data: { heading: 'ご案内', items: [{ label: 'はじめての方', body: '保険証をお持ちください' }, { label: '2 回目から', body: 'そのままどうぞ' }, { label: 'お子さま', body: '一緒にどうぞ' }] } },
    { id: 't2', type: 'tabs', data: { items: [{ label: '平日', body: '10 時から' }, { label: '土日', body: '9 時から' }] } },
    { id: 'c1', type: 'countdown', data: { heading: '開店まで', targetDate: '2026-12-25T03:04:05Z' } },
    { id: 'n1', type: 'nav', data: { logo: '見本', links: [{ label: '料金', href: '#price' }] } },
  ]), now);
  assert.doesNotMatch(html, /<script|\son[a-z]+="/i);
  assert.equal(html.match(/<input type="radio" name="pv-tab-0"/g)?.length, 3);
  assert.equal(html.match(/<input type="radio" name="pv-tab-1"/g)?.length, 2);
  assert.equal(html.match(/<input type="radio"[^>]* checked>/g)?.length, 2, '初めは、それぞれの 1 つ目');
  assert.match(html, /<label for="pv-tab-0-1" style="[^"]*">2 回目から<\/label>/);
  assert.match(html, /保険証をお持ちください/); assert.match(html, /そのままどうぞ/);
  assert.match(html, /input:nth-of-type\(3\):checked~\[data-tab-panel\]:nth-of-type\(4\)\{display:block!important\}/);
  assert.equal(html.match(/<input type="checkbox" class="pv-nav" id="pv-nav-\d"><label class="lhp-nav-toggle"/g)?.length, 2, 'ページのメニューと、メニューの節');
  assert.match(html, /id="cd-d-c1">02</); assert.match(html, /id="cd-h-c1">03</); assert.match(html, /id="cd-m-c1">04</); assert.match(html, /id="cd-s-c1">05</);
  // 日付が無い・過ぎたカウントダウンは 00 のまま
  assert.match(previewFrames(page([{ id: 'c2', type: 'countdown', data: { heading: '終わった催し', targetDate: '2020-01-01' } }]), now), /id="cd-d-c2">00</);
  assert.match(previewFrames(page([{ id: 'c3', type: 'countdown', data: { heading: '日付なし' } }]), now), /id="cd-d-c3">00</);
});
