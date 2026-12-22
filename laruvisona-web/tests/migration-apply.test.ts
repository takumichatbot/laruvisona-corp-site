import test from 'node:test';
import assert from 'node:assert/strict';
import { applyImport, splitAddress, splitHours, type ImportFacts } from '../lib/migration-apply.ts';
import { decodeHtml, readSitePages, siteStartUrl } from '../lib/migration-fetch.ts';
import { photosFromPages } from '../lib/migration-photos.ts';
import { inspectMigrationHtml } from '../lib/migration-scan.ts';
import { mapEmbedUrl, mapPlaceOf } from '../lib/map-embed.ts';
import { makeStarterSite } from '../lib/studio-start.ts';
import { INDUSTRY_CHOICES } from '../lib/studio-schema.ts';
import { exportToHTML } from '../lib/html-export.ts';
import { BlockedUrlError } from '../lib/safe-fetch.ts';
import type { Block } from '../types/laruHP.ts';

// いまのホームページからの取り込み（文章・写真）。lib/migration-apply.ts・migration-fetch.ts・migration-photos.ts。2026-12-22

const facts: ImportFacts = {
  catchphrase: '足立区の、まちの工務店。', description: '創業 40 年。屋根と外壁の工事をしています。', phone: '03-1234-5678', address: '東京都足立区千住1-2-3 青空ビル2F',
  services: [{ name: '屋根の点検', description: '写真つきで報告します', price: '5,500円（税込）' }, { name: '外壁塗装', description: '', price: '見積もり' }],
  hours: [{ day: '月〜金', hours: '9:00〜18:00' }, { day: '定休日', hours: '土日' }],
};
let n = 0;
const id = () => `new-${++n}`;

test('営業時間の 1 行を、曜日と時間に分ける（分けられなければ、書いてあるまま）', () => {
  assert.deepEqual(splitHours('月〜金 10:00〜19:00'), { day: '月〜金', hours: '10:00〜19:00' });
  assert.deepEqual(splitHours('月曜日：10時〜18時'), { day: '月曜日', hours: '10時〜18時' });
  assert.deepEqual(splitHours('平日 9:00-17:00（最終受付16:30）'), { day: '平日', hours: '9:00-17:00（最終受付16:30）' });
  assert.deepEqual(splitHours('土・日・祝　11:00〜20:00'), { day: '土・日・祝', hours: '11:00〜20:00' });
  assert.deepEqual(splitHours('定休日：水曜'), { day: '定休日', hours: '水曜' });
  assert.deepEqual(splitHours('ランチ：11:30〜14:00'), { day: 'ランチ', hours: '11:30〜14:00' });
  assert.deepEqual(splitHours('10:00〜19:00'), { day: '営業時間', hours: '10:00〜19:00' });
  assert.deepEqual(splitHours('24時間受付'), { day: '営業時間', hours: '24時間受付' });
});

test('住所：郵便番号・市区町村まで・そのあと', () => {
  assert.deepEqual(splitAddress('〒120-0034 東京都足立区千住1-2-3 青空ビル2F'), { postalCode: '120-0034', city: '東京都足立区', address: '千住1-2-3 青空ビル2F' });
  assert.deepEqual(splitAddress('愛知県名古屋市中区栄3-1'), { postalCode: '', city: '愛知県名古屋市中区', address: '栄3-1' });
  assert.deepEqual(splitAddress('東京都東村山市本町1-1'), { postalCode: '', city: '東京都東村山市', address: '本町1-1' });
  assert.deepEqual(splitAddress('沖縄県国頭郡恩納村字恩納1'), { postalCode: '', city: '沖縄県国頭郡恩納村', address: '字恩納1' });
  assert.deepEqual(splitAddress('千葉県市川市八幡1-1-1'), { postalCode: '', city: '千葉県市川市', address: '八幡1-1-1' });
  assert.deepEqual(splitAddress('駅前ビル2階'), { postalCode: '', city: '', address: '駅前ビル2階' });
});

test('どの業種の下書きに入れても、読み取った内容が公開のページに出て、同じ所の見本は残らない', () => {
  for (const { value: industry } of INDUSTRY_CHOICES) {
    const made = makeStarterSite({ industry, name: 'あおば工務店', area: '東京都', audience: '', goal: 'contact', description: '' } as never, 'refined');
    const { blocks, changed } = applyImport(made.pages[0].blocks, facts, id);
    assert.deepEqual(changed, ['最初の画面の文', '商品・サービス', '営業時間', '住所・地図', '電話番号'], industry);
    const html = exportToHTML([{ ...made.pages[0], blocks }] as never, made.pages[0].seo as never, made.settings as never, 'あおば工務店', { industry } as never);
    for (const t of ['足立区の、まちの工務店。', '創業 40 年', '屋根の点検', '外壁塗装', '9:00〜18:00', '千住1-2-3 青空ビル2F', 'tel:0312345678']) assert.ok(html.includes(t), `${industry}：${t}`);
    const listed = blocks.find((b) => b.type === 'services') ?? blocks.find((b) => b.type === 'price-table');
    assert.doesNotMatch(JSON.stringify(listed), /【例】/, industry);
    assert.equal(new Set(blocks.map((b) => b.id)).size, blocks.length, '同じ id の節を作らない');
  }
});

test('空の項目は、いまのサイトのまま。元の並びは書き換えない', () => {
  const before = [{ id: 'h', type: 'hero', data: { heading: 'いまの見出し', subheading: 'いまの説明' } }, { id: 'c', type: 'contact', data: {} }] as unknown as Block[];
  const kept = structuredClone(before);
  const none = applyImport(before, { catchphrase: '', description: '', phone: '', address: '', services: [], hours: [] }, id);
  assert.deepEqual(none, { blocks: before, changed: [] });
  const one = applyImport(before, { catchphrase: '', description: '新しい説明', phone: '', address: '', services: [], hours: [] }, id);
  assert.deepEqual((one.blocks[0].data as Record<string, unknown>), { heading: 'いまの見出し', subheading: '新しい説明' });
  assert.deepEqual(before, kept);
});

test('料金の節しか無いサイト：料金の欄に入れる（円は単位へ・数でないものは、書いてあるまま）', () => {
  const src = [{ id: 'p', type: 'price-table', data: { heading: '料金', plans: [{ name: '【例】カット', price: '5,000', period: '円', buttonText: 'このメニューで予約する', buttonLink: '#booking' }] } }] as unknown as Block[];
  const { blocks } = applyImport(src, { ...facts, catchphrase: '', description: '', phone: '', address: '', hours: [] }, id);
  const plans = (blocks[0].data as { plans: Array<Record<string, unknown>> }).plans;
  assert.deepEqual(plans.map((p) => [p.name, p.price, p.period, p.buttonText, p.buttonLink]), [['屋根の点検', '5,500', '円（税込）', 'このメニューで予約する', '#booking'], ['外壁塗装', '見積もり', '', 'このメニューで予約する', '#booking']]);
});

test('地図：住所から作る。自分で入れた埋め込みは、そのまま', () => {
  const own = 'https://www.google.com/maps/embed?pb=!1m18';
  const map = (embedUrl: string) => [{ id: 'm', type: 'map', data: { heading: '地図', embedUrl } }] as unknown as Block[];
  const only = { ...facts, catchphrase: '', description: '', phone: '', services: [], hours: [] };
  assert.equal((applyImport(map(''), only, id).blocks.find((b) => b.type === 'map')!.data as { embedUrl: string }).embedUrl, mapEmbedUrl(facts.address));
  assert.equal((applyImport(map(own), only, id).blocks.find((b) => b.type === 'map')!.data as { embedUrl: string }).embedUrl, own);
  assert.equal(mapPlaceOf(mapEmbedUrl('千住 1-2')), '千住 1-2');
  assert.equal(mapPlaceOf(own), null);
});

test('古いホームページの文字（Shift_JIS・EUC-JP）も読む', () => {
  const sjis = Uint8Array.from([...Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"><h1>', 'latin1'), 0x93, 0x8c, 0x8b, 0x9e, ...Buffer.from('</h1>', 'latin1')]);
  assert.match(decodeHtml(sjis), /<h1>東京<\/h1>/);
  assert.equal(decodeHtml(Uint8Array.from([0xc5, 0xec, 0xb5, 0xfe]), 'text/html; charset=EUC-JP'), '東京');
  assert.equal(decodeHtml(new TextEncoder().encode('東京'), 'text/html'), '東京');
  assert.equal(decodeHtml(new TextEncoder().encode('東京'), 'text/html; charset=nazo'), '東京');
});

test('読み始める URL・社内のアドレスは http でも試さない・https でつながらなければ http で読む', async () => {
  assert.equal(siteStartUrl('example.com/a#b'), 'https://example.com/a');
  assert.equal(siteStartUrl('  '), null);
  assert.equal(siteStartUrl(3), null);
  const tried: string[] = [];
  assert.deepEqual(await readSitePages('https://intra.example/', async (u) => { tried.push(u); throw new BlockedUrlError('private_address', 'x'); }), { ok: false, reason: 'blocked_url' });
  assert.deepEqual(tried, ['https://intra.example/']);
  const old = await readSitePages('https://old.example/', async (u) => { if (u.startsWith('https:')) throw new Error('ssl'); return { html: '<h1>古い店</h1>', url: u }; });
  assert.ok(old.ok && old.pages[0].heading === '古い店');
});

test('ページから、電話などが書いてある下の部分・検索向けのデータ・大きい写真・背景の写真を拾う', () => {
  const page = inspectMigrationHtml(`<html><head><script type="application/ld+json">{"@type":"LocalBusiness","telephone":"03-1111-2222"}</script></head><body><h1>店</h1>
    <img src="/s.jpg" srcset="/s-300x200.jpg 300w, /s-1200x800.jpg 1200w" alt="店内"><img src="data:image/gif;base64,R0" data-lazy-src="/lazy.jpg"><img src="/t.gif" width="1" height="1">
    <div style="background-image:url('/bg.jpg')"></div><footer>〒120-0034 足立区千住1-2-3 TEL 03-1111-2222</footer></body></html>`, 'https://example.com/');
  assert.match(page.footer, /TEL 03-1111-2222/);
  assert.match(page.ld, /03-1111-2222/);
  assert.doesNotMatch(page.text, /TEL/);
  assert.deepEqual(page.images.map((i) => i.url), ['https://example.com/s-1200x800.jpg', 'https://example.com/lazy.jpg', 'https://example.com/bg.jpg']);
});

test('写真の一覧：ロゴ・ボタン・飾りは出さない・大きさ違いは 1 枚に', () => {
  const images = ['/wp/shop-1200x800.jpg', '/wp/shop-300x200.jpg', '/img/logo.png', '/img/btn_tel.jpg', '/img/icon-map.png', '/a.svg', '/works/roof.jpg', '/works/logos-shop.jpg', '/img/%E5%BA%97.jpg'].map((p) => ({ url: `https://example.com${p}`, alt: '' }));
  const got = photosFromPages([{ images } as never, { images: [{ url: 'https://example.com/works/roof.jpg', alt: '' }] } as never]).map((p) => p.url.replace('https://example.com', ''));
  assert.deepEqual(got, ['/wp/shop-1200x800.jpg', '/works/roof.jpg', '/img/%E5%BA%97.jpg']);
  // 写真を作り直して配る口：道が同じでも、元の写真が違えば別の写真
  const made = ['/_next/image?url=%2Flp%2Fshop.jpg&w=3840&q=75', '/_next/image?url=%2Flp%2Fshop.jpg&w=640&q=75', '/_next/image?url=%2Flp%2Froof.webp&w=3840&q=75', '/_next/image?url=%2Flogo.png&w=96&q=75', '/photo?id=3&w=800', '/photo?id=4&w=800', '/photo?id=4&w=200'].map((p) => ({ url: `https://example.com${p}`, alt: '' }));
  assert.deepEqual(photosFromPages([{ images: made } as never]).map((p) => p.url.replace('https://example.com', '')), [made[0], made[2], made[4], made[5]].map((m) => m.url.replace('https://example.com', '')));
});
