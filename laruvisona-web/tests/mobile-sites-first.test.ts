import test from 'node:test';
import assert from 'node:assert/strict';
import { hpScope, parseScreen } from '../mobile/src/laru-screens.ts';
import { blogCard, UP } from '../lib/app-screens/hp/sites.ts';

// アプリ：入口のカード（card）と、ひとつ上の画面（up）の読み取り。HP のタブの最初がサイトの一覧の会社。2026-12-30
const HP = hpScope();
const screen = (o: Record<string, unknown>) => parseScreen(HP, { screen: 'hp.home', title: 'LARU HP', blocks: [], ...o });

test('入口のカード：サーバーの出す形を、そのまま読める。押せるものが無い・題が無いカードは出さない。http の絵・知らない先の絵は外す', () => {
  const card = blogCard(), sc = screen({ blocks: [card] })!, b = sc.blocks[0];
  assert.equal(b.type, 'card'); if (b.type !== 'card') return;
  assert.equal(b.id, 'aff'); assert.equal(b.eyebrow, 'お店や会社ではない方へ'); assert.equal(b.points.length, 3); assert.deepEqual(b.action.open, { kind: 'screen', screen: 'hp.aff.make', params: {} });
  const read = (o: Record<string, unknown>) => screen({ blocks: [{ ...card, ...o }] })!.blocks[0];
  assert.equal(read({ heading: '' }), undefined); assert.equal(read({ action: null }), undefined); assert.equal(read({ id: 'だめ' }), undefined);
  const pics = read({ images: ['http://evil.example/a.png', 'javascript:alert(1)', 'https://laruvisona.jp/a.webp', 'https://laruvisona.jp/b.webp', 'https://laruvisona.jp/c.webp', 'https://laruvisona.jp/d.webp'] });
  assert.deepEqual(pics.type === 'card' && pics.images, ['https://laruvisona.jp/a.webp', 'https://laruvisona.jp/b.webp', 'https://laruvisona.jp/c.webp']);
  // larubot の記述では、出さない
  assert.equal(parseScreen('cmp_a', { screen: 'x', title: 'x', blocks: [card] })!.blocks.length, 0);
});

test('ひとつ上の画面：行き先が読めるときだけ付く。larubot の記述では付かない', () => {
  assert.deepEqual(screen({ up: UP })!.up, { label: 'サイトの一覧', open: { kind: 'screen', screen: 'hp.home', params: {} } });
  assert.equal(screen({})!.up, undefined); assert.equal(screen({ up: { label: 'x', open: { native: 'しらない', id: '1' } } })!.up, undefined);
  assert.equal(parseScreen('cmp_a', { screen: 'x', title: 'x', blocks: [], up: UP })!.up, undefined);
});
