import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HP_SCREENS_CLIENT, SCREENS_CLIENT, hpScope, parseScreen, withScheme } from '../mobile/src/laru-screens.ts';
import { photoPageOf, sourcesFor } from '../mobile/src/photo-source.ts';
import { findMenu, SEARCH_FROM } from '../mobile/src/menu-search.ts';
import { AI_NOTICE } from '../mobile/src/ai-consent.ts';

// 写真の「ほかの選び方」（mobile/src/photo-source.ts）・URL の欄・メニューの「さがす」（mobile/src/menu-search.ts）。2026-12-22

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const screenWith = (fields: unknown[]) => parseScreen(hpScope(), { screen: 'hp.edit.block', title: '最初の画面', blocks: [{ type: 'form', id: 'b', fields, submit: { method: 'PUT', path: '/api/app/do/edit.block.save' } }] });
const fieldOf = (f: unknown) => { const s = screenWith([f]); const b = s?.blocks[0]; return b?.type === 'form' ? b.fields[0] as unknown as Record<string, unknown> : null; };

test('写真の欄：記述の sources だけを出す（知らない名前・ファイルの欄・書いていない欄は出さない）', () => {
  assert.deepEqual(fieldOf({ key: 'bgImage', label: '写真', type: 'image', sources: ['site', 'stock', 'nazo', 'ai'], industry: 'beauty', aspect: '16:9' })?.sources, ['stock', 'ai', 'site']);
  assert.equal(fieldOf({ key: 'bgImage', label: '写真', type: 'image', sources: ['stock'], industry: 'beauty' })?.industry, 'beauty');
  assert.deepEqual(fieldOf({ key: 'bgImage', label: '写真', type: 'image' })?.sources, []);
  assert.deepEqual(fieldOf({ key: 'doc', label: '資料', type: 'file', sources: ['stock'] })?.sources, []);
  assert.deepEqual([SCREENS_CLIENT, HP_SCREENS_CLIENT], ['app; screens=2', 'app; screens=6'], 'larubot へ知らせる版は変えない（HP は 6：会社を切り替えて開く行き先と、会社の設定・チームへの行き先）');
  assert.match(read('mobile/src/api.ts'), /'X-LARUHP-Client', HP_SCREENS_CLIENT/);
});

test('アプリの編集の画面：人・施術の前後には、写真素材と AI を出さない', () => {
  assert.deepEqual(sourcesFor('hero'), ['stock', 'ai', 'site']);
  assert.deepEqual(sourcesFor('team'), ['site']);
  assert.deepEqual(sourcesFor('before-after'), ['site']);
  // 2026-12-23 に足した節：写真つきカード（メニュー・事例・商品）は本物の写真だけ。スライドは、写真素材と AI も使える
  assert.deepEqual([sourcesFor('cards'), sourcesFor('slides')], [['site'], ['stock', 'ai', 'site']]);
  assert.match(read('mobile/src/main.ts'), /aspect: block\.type === 'hero' \|\| block\.type === 'slides' \? '16:9' : '4:3'/);
});

test('写真の一覧の答え：URL でないもの・決まりに合わないリンクは使わない', () => {
  const p = photoPageOf({ query: 'カフェ', words: ['料理', 3, ' パン '], more: true, home: 'javascript:alert(1)', from: 'http://shop.example/', photos: [
    { id: 'a', url: 'https://images.unsplash.com/a?ixid=1', thumb: 'https://images.unsplash.com/a?w=400', credit: 'Annie', credit_url: 'https://unsplash.com/@a', track: 'https://api.unsplash.com/photos/a/download' },
    { id: 'b', url: 'javascript:alert(1)' }, { url: 'https://x.example/1.jpg' }, null, { id: 'c', url: 'http://shop.example/c.jpg', credit_url: 'http://unsplash.com/@c' }] });
  assert.deepEqual(p.items.map((x) => x.id), ['a', 'c']);
  assert.deepEqual([p.items[1].thumb, p.items[1].credit, p.items[1].creditUrl, p.items[1].track], ['http://shop.example/c.jpg', null, null, null]);
  assert.deepEqual([p.more, p.query, p.words, p.home, p.from], [true, 'カフェ', ['料理', 'パン'], null, 'http://shop.example/']);
  assert.deepEqual(photoPageOf({}), { items: [], more: false, words: [], query: '', home: null, from: null });
});

test('URL の欄：https:// を付け忘れたら付ける。URL に見えないもの・もう付いているものは、そのまま', () => {
  assert.equal(withScheme('example.com'), 'https://example.com');
  assert.equal(withScheme(' www.example.co.jp/a?b=1 '), 'https://www.example.co.jp/a?b=1');
  assert.equal(withScheme('http://example.com'), 'http://example.com');
  for (const v of ['', 'さくら', 'example', 'a b.com', 'mail@example.com', '03-1234-5678', '3.5']) assert.equal(withScheme(v), v, v);
});

test('AI に送る内容：HP の送り先に Google（写真を作る・ホームページを読む）も書く', () => {
  const hp = AI_NOTICE.find((n) => n.tab === 'hp')!;
  assert.equal(hp.to, 'Anthropic（Claude）、Google（Gemini）');
  assert.match(hp.data, /AI で写真を作るときの説明の文、取り込むホームページの URL と公開されている中身/);
  assert.match(read('mobile/src/main.ts'), /make: async \(prompt, aspect\) => \{\n\s+if \(!\(await ensureAi\(\)\)\)/, '写真を作る前に、同意を確かめる');
});

test('メニューの「さがす」：名前・説明・ふだんの言葉で見つかる（カタカナとひらがな・全角と半角・いくつかの言葉）', () => {
  const item = (screen: string, title: string, sub: string | null = null) => ({ screen, title, sub, badge: 0, locked: null });
  const groups = [
    { title: 'チャットボット', items: [item('bot.settings', 'チャットボット設定'), item('bot.qa', 'ナレッジ', 'Q&A を覚えさせる'), item('bot.integrations', '外部連携', 'つなぐ先の設定'), item('bot.booking_settings', '予約の設定')] },
    { title: '顧客', items: [item('bot.crm.contacts', '顧客'), item('bot.crm.deals', '案件')] },
  ] as unknown as Parameters<typeof findMenu>[0];
  const hit = (q: string) => findMenu(groups, q).flatMap((g) => g.items.map((i) => i.screen));
  assert.deepEqual(hit('インスタ'), ['bot.integrations']);
  assert.deepEqual(hit('ＬＩＮＥ'), ['bot.integrations']);
  assert.deepEqual(hit('らいん'), ['bot.integrations']);
  assert.deepEqual(hit('営業時間'), ['bot.settings', 'bot.booking_settings']);
  assert.deepEqual(hit('予約　定休日'), ['bot.booking_settings']);
  assert.deepEqual(hit('顧客'), ['bot.crm.contacts', 'bot.crm.deals'], 'まとまりの名前でも当たる');
  assert.deepEqual(hit('そんなものは無い'), []);
  assert.equal(findMenu(groups, '  '), groups);
  assert.equal(SEARCH_FROM, 12);
});
