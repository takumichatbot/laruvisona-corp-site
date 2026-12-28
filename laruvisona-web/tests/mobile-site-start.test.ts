import test from 'node:test';
import assert from 'node:assert/strict';
import type { Block, Page } from '../types/laruHP.ts';
import { makeStarterSite } from '../lib/studio-start.ts';
import { BLOCK_DEFS, blockLabel } from '../lib/studio-schema.ts';
import { parseAction, hpScope } from '../mobile/src/laru-screens.ts';
import { makeFromSample, sampleForIndustry } from '../lib/samples/start.ts';
import { examplePlaces, exampleText, FIRST_SITE_STEPS, isExampleField, listParts, lookNote, nextExamplePage, pageLabel, pageOfBlock, readStarts, sectionTitle, starterPreview, startSite } from '../mobile/src/site-start.ts';

// アプリ：サイトを作りはじめる所の決まり（mobile/src/site-start.ts）。2026-12-23

const intake = { industry: 'clinic', name: 'みなと整骨院', area: '横浜市中区', audience: '', goal: 'booking' as const, description: '' };
const pages = () => makeStarterSite(intake, 'refined').pages as Page[];
const block = (type: string) => pages()[0].blocks.find((b) => b.type === type) as Block;

test('節の中の並び：件数と、はじめの 3 つの名前。例文のままなら印。営業時間は、入っている曜日だけ', () => {
  assert.deepEqual(listParts(block('services')), [{ key: 'items', label: '商品・サービス', count: 3, summary: '全身矯正・肩こり・腰痛集中・初回体験', example: true }]);
  assert.deepEqual(listParts(block('tabs')).map((p) => [p.label, p.example]), [['中身', true]]);
  assert.deepEqual(listParts(block('hours')).map((p) => [p.label, p.summary, p.example]), [['曜日ごとの時間', 'まだ入っていません', true]]);
  const hours = { ...block('hours'), data: { schedule: [{ day: '月〜金', hours: '10:00〜19:00' }, { day: '日', closed: true }, { day: '祝', hours: '' }] } } as unknown as Block;
  assert.deepEqual(listParts(hours)[0], { key: 'schedule', label: '曜日ごとの時間', count: 2, summary: '月〜金 10:00〜19:00・日 休み', example: false });
  assert.deepEqual(listParts(block('gallery'))[0].summary, 'まだありません');
  const photos = { ...block('gallery'), data: { images: ['a', 'b'] } } as unknown as Block;
  assert.equal(listParts(photos)[0].summary, '2 枚');
  assert.deepEqual(listParts({ id: 'x', type: 'unknown', data: {} } as unknown as Block), []);
  // 問い合わせ：届け方と、入れてもらう項目（決めていなければ、いま出ている 4 つ）
  const contact = (data: Record<string, unknown>) => listParts({ id: 'x', type: 'contact', data } as unknown as Block)[0];
  assert.deepEqual(contact({}), { key: 'items', label: '届け方と、入れてもらう項目', count: 4, example: false, summary: 'メールで受け取る（お名前・メールアドレス・電話番号 ほか）' });
  assert.equal(contact({ via: 'larubot' }).summary, 'LARUbot とつなぐ'); assert.equal(contact({ items: [] }).summary, 'メールで受け取る（項目がありません）');
  // 並びのある節が増えても、名前か件数が必ず出る
  for (const [type, d] of Object.entries(BLOCK_DEFS)) if (d.fields.some((f) => f.type === 'list')) for (const p of listParts({ id: 'x', type, data: {} } as unknown as Block)) assert.ok(p.label && p.summary, type);
});

test('例文の印：文章の欄だけ（写真の説明の「見本の写真」の印は、写真の方で知らせる）。直すと外れる', () => {
  assert.equal(isExampleField('col1Title', '【例】肩・首のこり'), true);
  assert.equal(isExampleField('col1Title', '肩・首の重さ'), false);
  assert.equal(isExampleField('bgImageAlt', 'サンプル写真。公開前にご自身の写真へ差し替えてください。'), false);
  assert.deepEqual(examplePlaces(pages()), ['こんなお悩みありませんか？', '対応内容', 'ご相談からの流れ', '営業時間']);
});

test('節の名前：その節の見出し。種類の名前は、見出しとちがうときだけ添える', () => {
  const list = pages()[0].blocks as Block[];
  const names = list.map((b, i) => sectionTitle(list, i, blockLabel(b)));
  assert.deepEqual(names.slice(0, 4), [{ name: '最初の画面', kind: null }, { name: 'こんなお悩みありませんか？', kind: '見出し' }, { name: 'こんなお悩みありませんか？', kind: '3つの特徴' }, { name: '対応内容', kind: '商品・サービス' }]);
  assert.deepEqual(names.find((n) => n.name === '営業時間'), { name: '営業時間', kind: null });
});

test('できあがりの見本：いま書いてある分を使い、空の欄は業種の例で埋める（動きは止める）', () => {
  const html = starterPreview(intake, 'calm');
  assert.ok(html.includes('みなと整骨院') && html.includes('横浜市中区'));
  const blank = starterPreview({ ...intake, name: '', area: '' }, 'calm');
  assert.ok(blank.includes('のぞみ整体院') && blank.includes('千葉県船橋市'));
  assert.ok(!starterPreview({ ...intake, area: '' }, 'calm').includes('千葉県船橋市'), '名前を書いた人には、例の地域を混ぜない');
  assert.notEqual(starterPreview(intake, 'calm'), starterPreview(intake, 'strong'));
  assert.ok(lookNote('calm'));
  assert.equal(lookNote('x'), '');
  assert.equal(FIRST_SITE_STEPS.length, 4);
});

test('行き先：編集の画面は、開いたときに出す所（focus）を受け取る。変な値は捨てる', () => {
  const open = (o: unknown) => parseAction(hpScope(), { label: 'x', open: o })?.open;
  assert.deepEqual(open({ native: 'hp.editor', id: 's1', focus: 'photo' }), { kind: 'native', target: 'hp.editor', id: 's1', focus: 'photo' });
  assert.deepEqual(open({ native: 'hp.editor', id: 's1' }), { kind: 'native', target: 'hp.editor', id: 's1' });
  assert.deepEqual(open({ native: 'hp.editor', id: 's1', focus: '"]<x>' }), { kind: 'native', target: 'hp.editor', id: 's1' });
});

test('見本のサイトと同じ形：読めていれば、その形で作る。読めていない・見本が無いときは、いつもの作り方', async () => {
  const cafe = { ...intake, industry: 'restaurant', name: 'みさき珈琲' };
  assert.equal(startSite(cafe, 'sample:kissa').pages.length, 1, '読む前は、いつもの作り方');
  await readStarts();
  assert.deepEqual(startSite(cafe, 'sample:kissa').pages.map((p) => p.name), makeFromSample('kissa', cafe)!.pages.map((p) => p.name)); assert.equal(startSite(cafe, 'sample:nai').pages.length, 1); assert.equal(startSite(cafe, 'refined').pages.length, 1);
  assert.equal(sampleForIndustry('restaurant')?.slug, 'kissa'); assert.match(lookNote('sample:kissa'), /見本のサイトと同じ/);
  // できあがりの見本は、最初のページだけを見せる（枠の中ではスクリプトが動かないため）
  const html = starterPreview(cafe, 'sample:kissa'); assert.equal((html.match(/class="lhp-page">/g) ?? []).length, 1); assert.ok((html.match(/class="lhp-page" hidden>/g) ?? []).length >= 4);
});

test('ページがいくつもあるサイト：節のあるページ・次に例文が残っているページ・ページの呼び名', async () => {
  await readStarts();
  const made = startSite({ ...intake, industry: 'restaurant', name: 'みさき珈琲' }, 'sample:kissa').pages as Page[];
  assert.equal(pageOfBlock(made, made[3].blocks[0].id), 3); assert.equal(pageOfBlock(made, 'nai'), -1);
  const twin = [{ blocks: [{ id: 'a' }] }, { blocks: [{ id: 'a' }, { id: 'b' }] }]; assert.deepEqual([pageOfBlock(twin, 'a', 1), pageOfBlock(twin, 'a', 0), pageOfBlock(twin, 'b', 0), pageOfBlock(twin, 'a', 9)], [1, 0, 1, 0], '同じ番号の節があるときは、いま開いているページから');
  assert.equal(nextExamplePage(made, 0), 1); const clean = made.map((p, i) => (i === 0 || i === 3 ? p : { ...p, blocks: [] })); assert.deepEqual([nextExamplePage(clean, 0), nextExamplePage(clean, 3), nextExamplePage([clean[0]], 0)], [3, 0, -1]);
  assert.deepEqual([pageLabel({ name: ' メニュー ' }, 1), pageLabel({}, 1)], ['メニュー', 'ページ 2']);
  assert.match(exampleText(examplePlaces(made), made.map(pageLabel)), /^はじめに：「文章」[^\n]*\nメニュー：/); assert.doesNotMatch(exampleText(examplePlaces(pages()), ['トップページ']), /トップページ：/);
});
