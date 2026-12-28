import test from 'node:test';
import assert from 'node:assert/strict';
import { listPageHtml } from '../lib/hp-article-html.ts';
import { exportToHTML } from '../lib/html-export.ts';
import { servePage } from '../lib/page-switch.ts';
import { BAR_JS, BAR_KINDS, barHtml, barItems, barLinks, barMissing, firstBar, firstSettings, hasBar, lineUrl, readBar, siteBar } from '../lib/quick-bar.ts';
import { makeFromSample } from '../lib/samples/start.ts';
import { siteWords, translateWord } from '../lib/site-words.ts';
import { makeStarterSite } from '../lib/studio-start.ts';
import type { Block, Page } from '../types/laruHP.ts';

/* スマホの下に出すボタン（lib/quick-bar.ts）。2026-12-28 */
const b = (id: string, type: string, data: Record<string, unknown> = {}): Block => ({ id, type, data } as Block);
const page = (id: string, path: string, ...blocks: Block[]): Page => ({ id, name: id, path, blocks, seo: { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' } });
const hero = b('h', 'hero', { heading: '結い庵' }), ask = b('k', 'booking', { mode: 'simple', heading: 'ご予約', buttonColor: '#8a6a43', bgColor: '#ffffff' }), contact = b('c', 'contact', { heading: 'お問い合わせ', buttonColor: '#8a6a43', bgColor: '#ffffff' });
const pages = [page('top', '/', hero), page('yoyaku', '/yoyaku', ask, contact)];
const set = (items: string[], more: Record<string, unknown> = {}, info: Record<string, unknown> = { phone: '03-1234-5678', address: '東京都国立市東1-1' }) => ({ colorScheme: 'x', style: 'clean', larubot: false, laruseo: false, quickBar: { on: true, items, ...more }, businessInfo: info });
const kinds = (s: unknown, p: Page[] = pages) => barLinks(s, p).map((x) => `${x.kind}${x.main ? '*' : ''}`);

test('3 つまで。並びはいつも同じで、予約が右の端。4 つ以上入っていたら、大事な順に残す。色の付いたボタンは 1 つだけ', () => {
  assert.deepEqual(barItems(['booking', 'tel', 'line']), ['tel', 'line', 'booking']); assert.deepEqual(barItems([...BAR_KINDS]), ['tel', 'contact', 'booking']); assert.deepEqual(barItems(['x', 'tel', 'tel', null]), ['tel']); assert.deepEqual(barItems('tel'), []);
  assert.deepEqual(kinds(set(['booking', 'tel', 'map'])), ['tel', 'map', 'booking*']); assert.deepEqual(kinds(set(['tel', 'map'])), ['tel*', 'map']); assert.deepEqual(kinds(set(['contact', 'tel'])), ['tel', 'contact*']);
  assert.deepEqual(readBar({}), { on: false, items: [], line: '' }); assert.deepEqual(kinds({ ...set(['tel']), quickBar: { on: false, items: ['tel'] } }), [], '出さない設定');
});
test('行き先の無いボタンは出さない（番号・LINE・住所・節）。番号と住所は、店の情報 → サイトに書いてあるもの、の順', () => {
  assert.deepEqual(kinds(set(['tel', 'line', 'map'], {}, {})), []); assert.deepEqual(barMissing(set(['tel', 'line', 'booking'], {}, {}), pages), ['tel', 'line']); assert.deepEqual(kinds(set(['contact', 'booking']), [page('top', '/', hero)]), []);
  const own = [page('top', '/', hero, b('t', 'cta', { buttonText: '電話する', buttonLink: 'tel:0425551234' }))]; assert.equal(barLinks(set(['tel'], {}, {}), own)[0].href, 'tel:0425551234');
  assert.equal(barLinks(set(['tel'], {}, { phone: '０３−1234-5678' }), pages)[0].href, 'tel:0312345678'); assert.deepEqual(barLinks(set(['tel'], {}, { phone: 'お店まで' }), pages), []);
  assert.match(barLinks(set(['map']), pages)[0].href, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
});
test('予約：希望の日時の欄なら、その欄へ。空いている時間から選ぶ形なら、予約のページへ直接', () => {
  assert.equal(barLinks(set(['booking']), pages, 'https://x.example/book')[0].href, '#booking');
  assert.equal(barLinks(set(['booking']), [page('top', '/', hero, b('k', 'booking', { mode: 'schedule' }))], 'https://x.example/book')[0].href, 'https://x.example/book');
});
test('LINE：友だち追加の URL か ID だけを通す。ほかのサイト・別の形は通さない', () => {
  assert.equal(lineUrl('https://lin.ee/AbCd12'), 'https://lin.ee/AbCd12'); assert.equal(lineUrl('lin.ee/AbCd12'), 'https://lin.ee/AbCd12'); assert.equal(lineUrl(' https://line.me/R/ti/p/@abc '), 'https://line.me/R/ti/p/@abc'); assert.equal(lineUrl('@abc1234'), 'https://line.me/R/ti/p/%40abc1234'); assert.equal(lineUrl('＠ａｂｃ１２'), 'https://line.me/R/ti/p/%40abc12');
  for (const x of ['', 'abc1234', 'https://evil.example/line.me/x', 'https://line.me.evil.example/x', 'http://lin.ee/x', 'https://user@lin.ee/x', 'https://lin.ee', 'javascript:alert(1)', null, 5]) assert.equal(lineUrl(x), null, String(x));
});
test('公開した HTML：帯・見た目・動きが 1 つずつ入る。出していないサイトは、1 文字も増えない。前の「画面下の予約ボタン」とは、いっしょに出さない', () => {
  const html = (s: unknown, p = pages) => exportToHTML(p, p[0].seo!, s as never, '結い庵', { name: '結い庵', siteId: 's1', slug: '' });
  const on = html(set(['tel', 'booking'])), off = html({ ...set([]), quickBar: undefined });
  assert.equal(on.match(/<nav class="lhp-bar"/g)?.length, 1); assert.ok(on.includes(BAR_JS) && on.includes('.lhp-bar{display:none}')); assert.ok(hasBar(on)); assert.doesNotMatch(off, /lhp-bar/); assert.equal(hasBar(off), false); assert.ok(on.indexOf('<nav class="lhp-bar"') > on.lastIndexOf('<!--/lhp-page:'), 'ページの入れ物の外（どのページにも出る）');
  const old = [page('top', '/', hero, b('k', 'booking', { ...ask.data, stickyCta: true }))]; assert.match(html({ ...set([]), quickBar: undefined }, old), /class="lhp-sticky-cta" role/); assert.doesNotMatch(html(set(['tel', 'booking']), old), /class="lhp-sticky-cta" role/);
  // ほかのページの節へは、本物の URL で。文字の入れ替えはできない
  const served = servePage(on, { page: '', base: 'https://yuian.example' }); assert.ok(served && served !== 'none'); assert.match(served.html, /data-bar="booking" href="https:\/\/yuian\.example\/yoyaku#booking"/);
  const evil = barHtml([{ kind: 'line', label: '"><script>', href: 'https://lin.ee/"><script>', main: true }], { main: '"><script>', on: '#fff' }); assert.doesNotMatch(evil, /<script>/); assert.match(evil, /target="_blank" rel="noopener"/);
});
test('記事のページ（ブログ・LARU SEO）にも、同じ帯が出る。リンクはサイトの本物の URL。帯の無いサイトでは空', () => {
  const html = exportToHTML(pages, pages[0].seo!, set(['tel', 'contact', 'booking']) as never, '結い庵', { name: '結い庵', siteId: 's1', slug: '' }), bar = siteBar(html, 'https://yuian.example');
  assert.deepEqual([...bar.matchAll(/data-bar="([a-z]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]), [['tel', 'tel:0312345678'], ['contact', 'https://yuian.example/yoyaku#contact'], ['booking', 'https://yuian.example/yoyaku#booking']]);
  const one = exportToHTML([page('top', '/', hero, contact)], pages[0].seo!, set(['contact']) as never, 'x', { name: 'x', siteId: 's1', slug: '' }); assert.match(siteBar(one, 'https://laruvisona.jp/hp/a'), /href="https:\/\/laruvisona\.jp\/hp\/a#contact"/);
  const square = exportToHTML(pages, pages[0].seo!, { ...set(['booking']), design: { ink: '#2a2724', bg: '#ffffff', accent: '#8a6a43', onAccent: '#ffffff', surface: '#f7f4ef', line: '#e2dcd2', radius: 2, buttonShape: 'square' } } as never, 'x', { name: 'x', siteId: 's1', slug: '' }); assert.match(siteBar(square, 'https://x'), /style="--lhp-btn-r:\d+px;--lhp-bar-main:#8a6a43/, '角の丸みと色は、サイトと同じ');
  assert.deepEqual([siteBar('<html></html>', 'https://x'), siteBar(null, 'https://x')], ['', '']);
  const list = (b2: string) => listPageHtml({ site: { base: 'https://yuian.example', siteName: '結い庵', design: null, fontFamily: '', bar: b2 }, items: [], page: 1, hasNext: false, index: true });
  assert.match(list(bar), /<\/main><nav class="lhp-bar"[\s\S]*<script>\(function\(\)\{var b=document/); assert.doesNotMatch(list(''), /lhp-bar/);
});
test('新しいサイト：電話番号を入れた人は「電話」、予約か問い合わせのボタンが、はじめから出る。番号は店の情報にも入る', () => {
  assert.deepEqual(firstBar(pages, '042-555-1234'), { on: true, items: ['tel', 'booking'], line: '' }); assert.deepEqual(firstBar([page('top', '/', hero, contact)], ''), { on: true, items: ['contact'], line: '' }); assert.deepEqual(firstBar([page('top', '/', hero)], ''), { on: false, items: [], line: '' });
  assert.deepEqual(firstSettings([page('top', '/', hero)], '電話はありません'), {});
  const intake = { industry: 'beauty', name: 'みさき美容室', area: '', audience: '', goal: 'booking', description: '髪を切ります。', phone: '042-555-1234' } as never;
  for (const made of [makeStarterSite(intake, 'refined'), makeFromSample('yuian', intake)!]) { const s = made.settings as unknown as { quickBar?: { items: string[] }; businessInfo?: unknown }; assert.deepEqual(s.quickBar?.items, ['tel', 'booking']); assert.deepEqual(s.businessInfo, { phone: '042-555-1234' }); assert.deepEqual(barLinks(made.settings, made.pages).map((x) => x.kind), ['tel', 'booking']); }
});
test('訳したページ：電話・予約・地図のボタンは、決まった訳がある', () => {
  for (const [lang, want] of [['en', ['Call', 'Book', 'Map']], ['zh', ['致电', '预约', '地图']], ['ko', ['전화하기', '예약하기', '지도']]] as const) assert.deepEqual(['電話する', '予約する', '地図'].map((t) => translateWord(siteWords(lang, {}), t, false)), [...want]);
});
