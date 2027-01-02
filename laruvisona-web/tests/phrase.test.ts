import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { phrased, phraseHtml, ZWSP } from '../lib/phrase.ts';
import { SAMPLES, sampleHtml } from '../lib/samples/index.ts';
import { cleanIncomingText } from '../lib/safe-markup.ts';

// 見出しを、文節の切れ目でだけ折り返す（iPhone の Safari でも）。2026-12-28

const show = (t: string) => phrased(t).replaceAll(ZWSP, '／');
/** 入れたもの（印・属性・見た目の指定）を外すと、もとの HTML に戻る */
const undo = (h: string) => h.replaceAll(ZWSP, '').replace(/([0-9０-９])&nbsp;(?=[\u3040-\u30ff\u4e00-\u9fff々〆ー])/g, '$1 ').replace(/ data-ph(?=[\s>])/g, '').replace(/<style data-lhp-phrase>[^<]*<\/style>/, '');

test('切れ目：文節で分ける。言葉の中・閉じる記号の前・開く記号の後ろ・数字と単位の間では分けない', () => {
  for (const [t, want] of [
    ['技術と空気感が伝わる、指名につながる入口へ。', '技術と／空気感が／伝わる、／指名に／つながる／入口へ。'],
    ['家族みんなが笑顔になれる', '家族みんなが／笑顔に／なれる'],
    ['創業50年。大阪市西区の老舗和菓子店', '創業50年。／大阪市西区の／老舗和菓子店'],
    ['「今日やってますか」の電話が営業中に鳴る', '「今日やってますか」の／電話が／営業中に／鳴る'],
    ['2027年1月6日（水）より営業いたします', '2027年1月6日／（水）より／営業いたします'],
    ['美容室のホームページを自分で作る｜予約につながる5つの項目', '美容室の／ホームページを／自分で／作る｜／予約に／つながる／5つの／項目'],
    // 1 行に入らない長い言葉は、中の単語の区切りでも折ってよい（四字の言葉は、分けない）
    ['ホームページ作成サービスの比較', 'ホームページ／作成／サービスの／比較'],
    ['オーガニックコットンタオル', 'オーガニック／コットン／タオル'],
    ['外壁塗装・屋根リフォーム専門店', '外壁塗装・／屋根／リフォーム／専門店'],
    // 日本語の無い文・短い言葉は、そのまま
    ['Our Story', 'Our Story'], ['施工事例', '施工事例'], ['', ''],
  ] as const) assert.equal(show(t), want);
  assert.equal(phrased(phrased('あなたの名前で、公開を続けられるように。')), phrased('あなたの名前で、公開を続けられるように。'), '2 回入れても増えない');
});

test('数字と、その後ろの言葉の間の空白では折らない（「6 箱」「1 個」「90 円」）', () => {
  const nb = '\u00a0';
  assert.equal(show('お菓子 6 箱を、1 個あたりの値段で比べた'), `お菓子 6${nb}箱を、／1${nb}個あたりの／値段で／比べた`);
  assert.equal(phrased('90 円'), `90${nb}円`, '折る所が無い短い文でも'); assert.equal(phrased('LARU HP の 3 つ').includes(`3${nb}つ`), true); assert.equal(phrased('iPhone 17 Pro'), 'iPhone 17 Pro', '日本語の無い文は、そのまま');
  // 比べる表のマス（スマホのせまい列で「90／円」と割れないように）
  assert.equal(phraseHtml('<td class="aff-cell">90 円</td><td>90 円</td>').replace(/<style[^>]*>[^<]*<\/style>/, ''), '<td data-ph class="aff-cell">90&nbsp;円</td><td>90 円</td>');
});

test('公開ページの HTML：見出しと短い文だけ。本文・スクリプト・見た目・フォームには触らない', () => {
  const h = '<html><head><title>お店のホームページを自分の手で</title><style>h1::before{content:"お店のホームページ"}</style></head><body><h1 class="x">お店の<b>ホームページ</b>を、<br>自分の手で。</h1><p>本文は、そのままの形で出します。</p>'
    + '<div class="lhp-card"><h3>A&amp;Bの自家製パンと&nbsp;香り高いコーヒー</h3><p>毎朝、店の奥の窯で焼いています。</p></div><h2><button type="button">予約をする時間を選ぶ</button></h2><script>var a="<h1>見出しの文字です。続きます</h1>"</script><h2>ひとこと<!-- お店の人が書く --></h2></body></html>';
  const o = phraseHtml(h);
  assert.equal(undo(o), h);
  assert.match(o, new RegExp(`<h1 data-ph class="x">お店の<b>${ZWSP}ホームページ</b>を、<br>自分の${ZWSP}手で。</h1>`), '札をまたいでも 1 つの文として分ける');
  assert.match(o, new RegExp(`A&amp;Bの${ZWSP}自家製パンと&nbsp;`), '実体参照は切らない'); assert.match(o, /<div class="lhp-card"><h3 data-ph>[^<]+<\/h3><p data-ph>/);
  for (const s of ['<p>本文は、そのままの形で出します。</p>', '予約をする時間を選ぶ</button>', '見出しの文字です。続きます</h1>"', '<title>お店のホームページを自分の手で</title>']) assert.ok(o.includes(s), s);
  assert.match(o, /<style data-lhp-phrase>\[data-ph\]\{word-break:keep-all!important;overflow-wrap:anywhere\}<\/style><\/head>/); assert.equal(phraseHtml(o), o, '2 回通しても変わらない');
  assert.equal(phraseHtml('<h1>Welcome</h1>'), '<h1>Welcome</h1>', '日本語の見出しが無ければ、何も足さない'); assert.equal(phraseHtml(''), '');
  // 閉じ忘れ・途中で終わる HTML でも、文字は失わない
  for (const bad of ['<div><h2>閉じていない見出しの続きです', '<h2>前の見出しです<h2>次の見出しです</h2>', '<h1>お店の<span>名前と場所</h1><p>つづき</p>', '<h1>比べる a < b の話を書きます</h1>']) assert.equal(undo(phraseHtml(bad)), bad, bad);
});

test('見本のサイト 5 つの全部のページ：文字・リンク・スクリプトは 1 つも変わらない。どれも見出しに印が入る', () => {
  assert.ok(SAMPLES.length >= 5);
  for (const s of SAMPLES) { const h = sampleHtml(s), o = phraseHtml(h); assert.equal(undo(o), h, s.slug); assert.ok(o.includes(' data-ph'), s.slug); assert.ok(o.length - h.length < 6000, `${s.slug}：増えたのは ${o.length - h.length} 文字`); }
});

test('印を入れるのは、出すときだけ：公開した HTML（DB）には入れない・訳したページには入れない・表をブラウザへ送らない', () => {
  const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('app/api/sites/[id]/publish/route.ts'), /phrase/); assert.doesNotMatch(read('lib/html-export.ts'), /phraseHtml/);
  assert.match(read('app/hp/[slug]/page.tsx'), /translation \? withSlot : phraseHtml\(withSlot\)/); assert.match(read('app/hp-sample/[sample]/[[...page]]/page.tsx'), /view\.lang \? \(h: string\) => h : phraseHtml/);
  const walk = (d: string): string[] => fs.readdirSync(new URL(`../${d}/`, import.meta.url), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${d}/${f.name}`) : /\.tsx?$/.test(f.name) ? [`${d}/${f.name}`] : []));
  for (const f of [...walk('app'), ...walk('components')]) { const t = read(f); if (/from '@\/lib\/phrase'/.test(t)) assert.doesNotMatch(t.slice(0, 200), /^['"]use client['"]/m, `${f}：ブラウザ側では使わない`); }
});

test('公開ページから文字を写して入れたとき：印は外れる（お店の人が書いた文に残さない）', () => {
  assert.equal(cleanIncomingText(phrased('あなたの名前で、公開を続けられるように。')), 'あなたの名前で、公開を続けられるように。');
  assert.equal(cleanIncomingText('👨\u200d👩\u200d👧 家族'), '👨\u200d👩\u200d👧 家族', '絵文字のつなぎは残す');
});
