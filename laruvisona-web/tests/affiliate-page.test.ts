import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
import { renderMarkdown, plainExcerpt } from '../lib/markdown';
import { addAds, newAffiliate, putTable, type Affiliate } from '../lib/affiliate/data';
import { adMark, cardMark, tableMark } from '../lib/affiliate/article';
import { affiliatePage, markdownAds } from '../lib/affiliate/page';
import { parseAds } from '../lib/affiliate/parse';
import { siteMenu } from '../lib/site-menu';
import { siteContentVersion } from '../lib/site-version';
import { keepServerOwnedSettings } from '../lib/laru-entitlement';
import { servePage } from '../lib/page-switch';
import type { Page } from '../types/laruHP';

const NOW = new Date('2026-12-28T00:00:00Z');
function aff(): Affiliate {
  const a = addAds(newAffiliate(NOW), parseAds('<a href="https://px.a8.net/svt/ejp?a8mat=X*1*2&a8ejpredirect=https%3A%2F%2Fshop.example.com%2F1">粉引きの鉢 15cm</a><img width="1" height="1" src="https://www1.a8.net/0.gif?a8mat=X">').ads, NOW, { note: '3 年使って、\n欠けはありません。' }).next;
  const b = addAds(a, parseAds('https://amzn.to/3xyz').ads, NOW, { into: a.items[0].id }).next;
  return putTable(b, null, { title: '一人分の鉢', cols: ['大きさ'], rows: [{ item: b.items[0].id, cells: ['15cm'] }, { name: '前の鉢', cells: ['21cm'] }] }, NOW).next;
}
const settings = (a: Affiliate | null) => ({ colorScheme: 'x', style: 'clean', ...(a ? { affiliate: a } : {}) }) as never;
const seo = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
const page = (id: string, name: string, path: string, blocks: Array<{ id: string; type: string; data: Record<string, unknown> }>): Page => ({ id, name, path, blocks, seo } as unknown as Page);

test('記事：カード・表・文の中のリンク・PR・計測の画像', () => {
  const a = aff(), it = a.items[0], ads = markdownAds(a, { live: true });
  const html = renderMarkdown(`この${adMark(it, '鉢 <b>')}は軽い。\n\n${cardMark(it)}\n\n${tableMark(a.tables[0])}\n\n[楽天](https://a.r10.to/h) と [お店](https://example.com/)`, ads);
  assert.equal(ads.used(), true);
  assert.match(html, /<div class="aff-card aff-plain"><div class="aff-body"><p class="aff-name"><span class="aff-pr">PR<\/span><span>粉引きの鉢 15cm<\/span><\/p><p class="aff-note">3 年使って、\n欠けはありません。<\/p>/);
  assert.match(html, /<a class="aff-btn" href="https:\/\/px\.a8\.net\/svt\/ejp\?a8mat=X\*1\*2&amp;a8ejpredirect=[^"]+" target="_blank" rel="sponsored nofollow noopener" referrerpolicy="no-referrer-when-downgrade" data-aff="[a-z0-9]{8}\.0">お店で見る<\/a><a class="aff-btn aff-btn2" href="https:\/\/amzn\.to\/3xyz"/);
  assert.match(html, /<img class="aff-px" src="https:\/\/www1\.a8\.net\/0\.gif\?a8mat=X" width="1" height="1"/);
  assert.match(html, /この<a class="aff-in"[^>]*>鉢 &lt;b&gt;<\/a><span class="aff-pr aff-pr-in">PR<\/span>/);
  assert.match(html, /<figcaption>一人分の鉢<\/figcaption>[\s\S]*<th scope="row" class="aff-cell"><a class="aff-in"[^>]*>粉引きの鉢 15cm<\/a><\/th><td class="aff-cell">15cm<\/td>[\s\S]*<th scope="row" class="aff-cell"><span>前の鉢<\/span><\/th>/);
  assert.match(html, /<a class="aff-in" href="https:\/\/a\.r10\.to\/h"[^>]*rel="sponsored nofollow noopener"[^>]*>楽天<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.com\/" target="_blank" rel="noopener noreferrer"/);
});
test('記事：独自ドメインで公開していないサイトでは、広告を出さない', () => {
  const a = aff(), it = a.items[0], ads = markdownAds(a, { live: false });
  const html = renderMarkdown(`この${adMark(it, '鉢')}は軽い。\n\n${cardMark(it)}\n\n[楽天](https://a.r10.to/h)`, ads);
  assert.equal(ads.used(), false);
  assert.equal(/<a /.test(html), false);
  assert.match(html, /この鉢は軽い。/);
  assert.equal(renderMarkdown(cardMark(it)), '', '印だけの行は、渡していない所では出さない');
  assert.equal(plainExcerpt(`${cardMark(it)}\n\n軽い鉢です。`), '軽い鉢です。');
});
test('HP の節：書き出しに入る・配信のときに、いまの商品で替わる・PR と報酬の文', () => {
  const a = aff(), id = a.items[0].id;
  const pages = [page('home', 'トップ', '/', [{ id: 'h', type: 'hero', data: { heading: 'ひとりの台所' } }]), page('p2', '使っている物', '/tools', [{ id: 'c', type: 'aff-cards', data: { heading: '台所の道具', items: [id] } }, { id: 't', type: 'aff-table', data: { table: a.tables[0].id } }])];
  const html = exportToHTML(pages, seo, settings(a), 'ひとりの台所');
  assert.equal((html.match(/class="aff-notice"/g) ?? []).length, 1);
  assert.match(html, /台所の道具/);
  const served = servePage(html, { page: 'tools', base: 'https://hitori.example' });
  assert.ok(served && served !== 'none');
  const next = { ...a, items: a.items.map((x) => ({ ...x, name: '新しい鉢' })) };
  const live = affiliatePage(served.html, next, { live: true, siteName: 'ひとりの台所' });
  assert.equal(live.ads, true);
  assert.match(live.html, /新しい鉢/); assert.equal(live.html.includes('粉引きの鉢 15cm</span></p>'), false);
  assert.equal((live.html.match(/class="aff-notice"/g) ?? []).length, 1, '「PR」の文は 1 回だけ');
  assert.equal((live.html.match(/class="aff-foot"/g) ?? []).length, 2, "報酬の文と、Amazon の決まった文");
  assert.match(live.html, /Amazonのアソシエイトとして、ひとりの台所は適格販売により収入を得ています。/);
  assert.equal((live.html.match(/--aff-line:var/g) ?? []).length, 1, '見た目も 1 回だけ');
  // トップには広告が無い：はじめの文は出さず、いちばん下の文だけ
  const top = servePage(html, { page: '', base: 'https://hitori.example' }); assert.ok(top && top !== 'none');
  const home = affiliatePage(top.html, a, { live: true, siteName: 'x' });
  assert.deepEqual([home.ads, /class="aff-notice"/.test(home.html), /class="aff-foot"/.test(home.html)], [false, false, true]);
  // 独自ドメインで公開していない：節ごと出さない
  const off = affiliatePage(served.html, a, { live: false, siteName: 'x' });
  assert.deepEqual([off.ads, /台所の道具|aff-card"|aff-notice"|px\.a8\.net/.test(off.html)], [false, false]);
});
test('アフィリエイトをしていないサイトは、1 文字も変わらない', () => {
  const pages = [page('home', 'トップ', '/', [{ id: 'h', type: 'hero', data: { heading: 'お店', ctaText: '見る', ctaLink: 'https://example.com/' } }])];
  const html = exportToHTML(pages, seo, settings(null), 'お店');
  assert.equal(/aff-/.test(html), false);
  assert.equal(affiliatePage(html, null, { live: true, siteName: 'お店' }).html, html);
});
test('ふつうのボタンに広告の URL を書いたとき：rel と「PR」が付く・独自ドメインが無ければボタンごと出さない', () => {
  const pages = [page('home', 'トップ', '/', [{ id: 'c', type: 'cta', data: { heading: 'おすすめ', buttonText: '申し込む', buttonLink: 'https://h.accesstrade.net/sp/cc?rk=01' } }])];
  const html = exportToHTML(pages, seo, settings(null), 'x');
  const live = affiliatePage(html, null, { live: true, siteName: 'x' });
  assert.equal(live.ads, true);
  assert.match(live.html, /<a[^>]*href="https:\/\/h\.accesstrade\.net\/sp\/cc\?rk=01"[^>]*rel="sponsored nofollow noopener"[^>]*>申し込む<\/a>/);
  assert.match(live.html, /このページには、広告（PR）のリンクがあります。/);
  assert.equal(affiliatePage(html, null, { live: false, siteName: 'x' }).html.includes('申し込む</a>'), false);
});
test('商品の控えは、制作スタジオの保存で替わらない・「未公開の変更」にも数えない', () => {
  const a = aff(), saved = { primaryColor: '#111111', affiliate: a };
  assert.deepEqual(keepServerOwnedSettings(saved, { primaryColor: '#222222', affiliate: null }), { primaryColor: '#222222', affiliate: a });
  const v = (s: unknown) => siteContentVersion({ name: 'x', blocks_json: [], seo_json: {}, settings_json: s });
  assert.equal(v(saved), v({ primaryColor: '#111111' }));
});
test('記事のページの上に出す、サイトのメニュー', () => {
  const html = exportToHTML([page('home', 'トップ', '/', []), page('p2', '鍋 & フライパン', '/pans', []), page('p3', '書いている人', '/about', [])], seo, settings(null), 'ひとりの台所');
  assert.deepEqual(siteMenu(html, 'https://hitori.example'), [{ name: 'トップ', href: 'https://hitori.example' }, { name: '鍋 & フライパン', href: 'https://hitori.example/pans' }, { name: '書いている人', href: 'https://hitori.example/about' }]);
  assert.deepEqual(siteMenu(exportToHTML([page('home', 'トップ', '/', [])], seo, settings(null), 'x'), 'https://x.example'), []);
  assert.deepEqual(siteMenu('', 'https://x.example'), []);
});
test('訳したページ：「PR」の文・報酬の文・ボタンは、その言葉に（配信のときに足したものも）', async () => {
  const { bodyWords } = await import('../lib/site-words'), { applyTranslationToHtml } = await import('../lib/translate-apply');
  const a = aff(), html = exportToHTML([page('home', 'トップ', '/', [{ id: 'c', type: 'aff-cards', data: { items: [a.items[0].id] } }])], seo, settings(a), '台所');
  const en = applyTranslationToHtml(affiliatePage(html, a, { live: true, siteName: '台所' }).html, bodyWords('en', { '粉引きの鉢 15cm': 'Kohiki bowl 15cm' }));
  for (const t of ['This page contains advertising (affiliate) links.', 'This site may earn a commission when you buy through its advertising links.', 'View at the shop', 'View on Amazon', 'Kohiki bowl 15cm']) assert.ok(en.includes(t), t);
  assert.match(en, /href="https:\/\/px\.a8\.net\/svt\/ejp\?a8mat=X\*1\*2&amp;a8ejpredirect=/, 'リンクは変わらない');
});
