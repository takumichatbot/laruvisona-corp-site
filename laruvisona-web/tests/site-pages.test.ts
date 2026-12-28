import test from 'node:test';
import assert from 'node:assert/strict';
import { linkChoices, telLink } from '../lib/link-choices';
import { addPage, editPage, movePage, PageError, removePage, suggestPath } from '../lib/site-pages';
import { showPage } from '../lib/page-switch';
import { exportToHTML } from '../lib/html-export';
import type { Page, SEOSettings } from '../types/laruHP';

/* ページの決まりと、ボタンの行き先（アプリと Web の制作スタジオで同じ）。2026-12-28 */
const seo = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' } as SEOSettings;
const top: Page = { id: 'top', name: 'トップ', path: '/', seo, blocks: [{ id: 'h', type: 'hero', data: { heading: 'ようこそ', ctaText: '見る', ctaLink: '#menu' } }, { id: 'a', type: 'two-col', data: { anchorId: 'start-access', col1Title: 'アクセス', col1Text: '駅前', col2Title: '時間', col2Text: '9 時から' } }] };
const menu: Page = { id: 'menu', name: 'メニュー', path: '/menu', seo, blocks: [{ id: 'm', type: 'contact', data: { heading: 'お問い合わせ' } }] };
const why = (run: () => unknown) => { try { run(); return null; } catch (e) { assert.ok(e instanceof PageError); return [e.field, e.message]; } };

test('ページを足す：名前の見出しだけのページができる。使えない URL・もうある URL・空の名前・21 枚めは断る', () => {
  const next = addPage([top], { name: ' メニュー ', path: '/Menu/', id: 'p1', blockId: 'b1' }); assert.deepEqual([next[1].name, next[1].path, next[1].blocks.map((b) => [b.type, b.data.text])], ['メニュー', '/menu', [['heading', 'メニュー']]]);
  const add = (name: string, path: string, pages = next) => why(() => addPage(pages, { name, path, id: 'x', blockId: 'y' }));
  assert.deepEqual(add('', 'a')?.[0], 'name'); assert.deepEqual(add('あ'.repeat(41), 'a')?.[0], 'name'); assert.match(add('予約', 'reserve')![1], /ショップや予約/); assert.match(add('2', 'menu')![1], /もうあります/); assert.match(add('2', 'めにゅー')![1], /英数字/);
  assert.match(why(() => addPage(Array.from({ length: 20 }, (_, i) => ({ ...menu, id: `p${i}`, path: `/p${i}` })), { name: 'x', path: 'x', id: 'x', blockId: 'y' }))![1], /20 枚/);
});
test('名前と URL を直す・並べ替える・消す。最初のページの URL は変わらず、消せない', () => {
  const pages = [top, menu]; assert.deepEqual(editPage(pages, 'menu', { name: 'お品書き', path: 'shinagaki' }).map((p) => [p.name, p.path]), [['トップ', '/'], ['お品書き', '/shinagaki']]); assert.equal(editPage(pages, 'menu', { path: 'menu' })[1].path, '/menu', '自分の今の URL は使える');
  assert.equal(editPage(pages, 'top', { name: '入口', path: 'abc' })[0].path, '/'); assert.deepEqual(movePage(pages, 'menu', -1).map((p) => p.id), ['menu', 'top']); assert.equal(movePage(pages, 'top', -1), pages); assert.deepEqual(removePage(pages, 'menu').map((p) => p.id), ['top']); assert.match(why(() => removePage(pages, 'top'))![1], /最初のページ/);
});
test('URL の案：よくある名前は英語に。使えない・もうあるときは番号を付ける。英語でない名前は page-2 の形', () => {
  const at = (name: string, pages: Page[] = [top]) => suggestPath(name, pages);
  assert.deepEqual(['メニュー', '料金', '会社概要', 'ご予約', 'お問い合わせ', 'よくある質問', '店のこと', 'Lunch Menu', 'ほげ'].map((n) => at(n)), ['menu', 'price', 'company', 'yoyaku', 'contact', 'faq', 'about', 'lunch-menu', 'page-2']); assert.equal(at('お品書き', [top, menu]), 'menu-2');
});
test('ボタンの行き先：いまのページは出さない。別のページにある問い合わせも選べる。名前の付いた節は、その名前で', () => {
  const a = linkChoices([top, menu], 'top', '#start-access'); assert.equal(a.to, '#start-access'); assert.deepEqual(a.options.map((o) => o.label), ['お問い合わせの欄へ動く', '「アクセス」の所へ動く', '「メニュー」のページを開く', '電話をかける', 'ほかのホームページを開く（URL）']);
  assert.deepEqual([linkChoices([top], 'top', '').to, linkChoices([top], 'top', 'tel:0312345678').to, linkChoices([top], 'top', 'https://a.example').to, linkChoices([top], 'top', '#nai').to], [null, 'tel', 'url', 'keep']); assert.match(linkChoices([top], 'top', '#booking').options[0].label, /まだありません/);
  assert.deepEqual([telLink('０３-1234-5678'), telLink('+81 90 1111 2222'), telLink('123')], ['tel:0312345678', 'tel:+819011112222', null]);
});
test('編集の画面の完成像：直しているページだけを見せる。ページが 1 つなら、そのまま', () => {
  const html = exportToHTML([top, menu], seo, { colorScheme: 'professional-blue', style: 'clean' } as never, '店', { name: '店', siteId: '' }), one = showPage(html, 'menu');
  assert.match(one, /data-lhp-block="m"/); assert.doesNotMatch(one, /data-lhp-block="h"/); assert.match(one, /data-page="top"/, 'メニューには、ほかのページも出る'); assert.match(showPage(html, 'nai'), /data-lhp-block="h"/, '無いページは、最初のページ');
  const single = exportToHTML([top], seo, { colorScheme: 'professional-blue', style: 'clean' } as never, '店', { name: '店', siteId: '' }); assert.equal(showPage(single, 'top'), single);
});
