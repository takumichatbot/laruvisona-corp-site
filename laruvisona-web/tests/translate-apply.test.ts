import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyTranslationToHtml, htmlTexts, translationFor, isTranslationLocale } from '../lib/translate-apply';
import { collectTexts } from '../lib/translate-site';

const code = (p: string) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('本文の文章だけを訳す', () => {
  const html = '<h1>結い庵</h1><p>予約制のヘアサロンです。</p>';
  const out = applyTranslationToHtml(html, { '結い庵': 'Yui-an', '予約制のヘアサロンです。': 'A hair salon by appointment.' });
  assert.equal(out, '<h1>Yui-an</h1><p>A hair salon by appointment.</p>');
});

test('アクセス解析のタグがあるサイトも訳す（スクリプトの中の「<」を、タグの始まりと取り違えない）', () => {
  const html = "<script data-lhp-analytics>(function(w){for(var i=0;i<w.length;i++){if(i>2)w[i]='結い庵'}})([])</script><style>a>b{}</style><h1>結い庵</h1><!-- <p>結い庵</p> --><textarea>結い庵</textarea><p>予約制<br>です</p>";
  const map = { '結い庵': 'Yui-an', '予約制\nです': 'By appointment' };
  assert.equal(applyTranslationToHtml(html, map), html.replace('<h1>結い庵</h1>', '<h1>Yui-an</h1>').replace('予約制<br>です', 'By appointment'));
  assert.deepEqual(htmlTexts(html), ['結い庵', '予約制\nです'], '訳すもとの文も、同じ読み方で集める');
});

test('タグの中（属性・スクリプト・スタイル）には触らない', () => {
  const html = '<img alt="結い庵" src="/a.jpg"><script>var s="結い庵";</script><style>.x{content:"結い庵"}</style><p>結い庵</p>';
  const out = applyTranslationToHtml(html, { '結い庵': 'Yui-an' });
  assert.ok(out.includes('alt="結い庵"'), '属性を書き換えると表示や動作が壊れる');
  assert.ok(out.includes('var s="結い庵"'), 'スクリプトの中身を訳してはいけない');
  assert.ok(out.includes('content:"結い庵"'));
  assert.ok(out.includes('<p>Yui-an</p>'));
});

test('前後の空白と改行を保つ', () => {
  const out = applyTranslationToHtml('<p>\n  こんにちは\n</p>', { 'こんにちは': 'Hello' });
  assert.equal(out, '<p>\n  Hello\n</p>');
});

test('対応表に無い文章はそのまま', () => {
  const html = '<p>訳していない文章</p>';
  assert.equal(applyTranslationToHtml(html, { 'ほか': 'other' }), html);
  assert.equal(applyTranslationToHtml(html, {}), html);
  assert.equal(applyTranslationToHtml(html, null), html);
});

test('訳文のタグは実体参照にして、HTMLを壊さない', () => {
  const out = applyTranslationToHtml('<p>あ</p>', { 'あ': '<b>x</b>' });
  assert.ok(!out.includes('<b>'), '訳文からタグを注入させない');
  assert.ok(out.includes('&lt;b&gt;'));
});

test('保存された翻訳の取り出しは、中身があるときだけ成功する', () => {
  const settings = { translations: { en: { map: { a: 'A' }, translatedAt: 'x' }, ko: { map: {} } } };
  assert.ok(translationFor(settings, 'en'));
  assert.equal(translationFor(settings, 'ko'), null, '中身が空なら「翻訳あり」と扱わない');
  assert.equal(translationFor(settings, 'fr'), null);
  assert.equal(translationFor(null, 'en'), null);
  assert.ok(isTranslationLocale('zh'));
  assert.ok(!isTranslationLocale('jp'));
});

test('公開ページが ?lang= を読んで翻訳をあてる', () => {
  const page = code('app/hp/[slug]/page.tsx');
  assert.match(page, /applyTranslationToHtml/, '翻訳しても公開ページに出ないなら、翻訳機能は無いのと同じ');
  assert.match(page, /searchParams/);
  assert.match(page, /languages/, '用意した言語を検索側に伝える');
});

test('翻訳のもとになる文章を、いまのブロック構造から集める', () => {
  // 集め方は lib/translate-site.ts（中身は translate-site.test.ts で、本物の形のデータで確かめる）
  assert.match(code('app/api/ai/translate/route.ts'), /collectTexts\(site, await extraTexts\(c\.ctx, site, siteId\)\)/);
  const v2 = { v: 2, pages: [{ blocks: [{ data: { items: [{ title: '料金のご案内' }] } }] }, { blocks: [{ data: { text: '日本語だけの文' } }] }] };
  assert.deepEqual(collectTexts({ blocks_json: v2 }), ['料金のご案内', '日本語だけの文'], '日本語だけの文が落ちると、翻訳しても公開ページが変わらない');
});
