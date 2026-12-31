import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AB_CLEAR, abPairs, applyAbWinner, canVary, hasPartner, isB, withVariant } from '../lib/ab-test';
import type { Block } from '@/types/laruHP';

/**
 * B 案を、画面から作れること。2026-12-31
 * 前は、B 案の作り方がどの画面にも無かった（「ビルダーで HTML を設定」と書いてあった）。
 */

const b = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, data }) as unknown as Block;
const page = () => [b('h', 'hero', { heading: 'こんにちは', list: [{ t: 1 }] }), b('c', 'cta', { title: '予約' }), b('c2', 'cta', { title: 'もう 1 つ' })];

test('B 案は、A 案の写しが、すぐ下にできる。元の並びは変えない', () => {
  const from = page(), made = withVariant(from, 'h', 'h-b')!;
  assert.deepEqual(made.map((x) => [x.id, x.type, isB(x)]), [['h', 'hero', false], ['h-b', 'hero', true], ['c', 'cta', false], ['c2', 'cta', false]]);
  assert.equal(from.length, 3);
  (made[1].data as { list: { t: number }[] }).list[0].t = 9;
  assert.equal((from[0].data as { list: { t: number }[] }).list[0].t, 1, '写しを直すと、A 案まで変わる');
});

test('同じ種類の B 案は、ページに 1 つまで。B 案の B 案は作れない。無い節は作れない', () => {
  const once = withVariant(page(), 'c', 'c-b')!;
  assert.equal(canVary(once, once.find((x) => x.id === 'c2')!), false);
  assert.equal(withVariant(once, 'c2', 'x'), null);
  assert.equal(withVariant(once, 'c-b', 'x'), null);
  assert.equal(withVariant(page(), 'none', 'x'), null);
  assert.equal(canVary(once, once.find((x) => x.id === 'h')!), true, 'ほかの種類は、作れる');
});

test('A 案を消すと、組ではなくなる（全員に B 案の節が出る）と分かる', () => {
  const both = withVariant(page(), 'h', 'h-b')!, alone = both.filter((x) => x.id !== 'h');
  assert.equal(hasPartner(both, both[1]), true);
  assert.equal(hasPartner(alone, alone[0]), false);
  assert.deepEqual(abPairs({ v: 2, pages: [{ id: 'p', name: 'ホーム', blocks: alone }] }), []);
});

test('B に決めると、B 案がふつうの節になる（作る → 決めるで、元の数に戻る）', () => {
  const raw = { v: 2, theme: 'x', pages: [{ id: 'p', name: 'ホーム', blocks: withVariant(page(), 'h', 'h-b')! }] };
  const done = applyAbWinner(raw, 'b').blocks_json as { theme: string; pages: Array<{ blocks: Block[] }> };
  assert.deepEqual(done.pages[0].blocks.map((x) => [x.id, isB(x)]), [['h-b', false], ['c', false], ['c2', false]]);
  assert.equal(done.theme, 'x', 'ほかの設定を消している');
});

test('組をはじめて公開したときに、サーバーが数え始めの日を付ける。作った・決めたときは、数を 0 に戻す', () => {
  assert.deepEqual(AB_CLEAR, { abStats: null, abWinner: null, abTestStartedAt: null });
  const route = readFileSync(new URL('../app/api/sites/[id]/publish/route.ts', import.meta.url), 'utf8');
  assert.match(route, /if \(abPairs\(site\.blocks_json\)\.length && !counting\) await startCounting\(service, id\);/);
  assert.match(route, /const counting = !!\(.*\)\?\.abTestStartedAt && \/data-ab="b"\/\.test\(site\.published_html \?\? ''\);/, '前に公開した中身に B 案が無ければ、まだ数えていない');
  for (const p of ['app/laruHP/ab-test/page.tsx', 'lib/app-screens/hp/editor.ts']) assert.match(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'), /AB_CLEAR/, p);
});
