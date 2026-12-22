import test from 'node:test';
import assert from 'node:assert/strict';
import { abBaseRate, abPairs, abSampleNeeded, abVerdict, applyAbWinner } from '../lib/ab-test.ts';
import { parseContactSubmission } from '../lib/contact-contract.ts';

// サイトの A/B テスト（lib/ab-test.ts）。2026-12-17
const hero = (id: string, b = false, extra: Record<string, unknown> = {}) => ({ id, type: 'hero', data: { heading: id, ...(b ? { abVariant: 'b' } : {}), ...extra } });
const cta = (id: string, b = false) => ({ id, type: 'cta', data: { heading: id, ...(b ? { abVariant: 'b' } : {}) } });

test('組：同じページに同じ種類の A 案と B 案があるときだけ（B 案だけ・A 案だけは組にしない）', () => {
  const v2 = { v: 2, pages: [
    { id: 'p1', name: 'トップ', blocks: [hero('A'), hero('B', true), cta('C')] },
    { id: 'p2', name: '料金', blocks: [cta('X', true)] },
  ] };
  assert.deepEqual(abPairs(v2), [{ pageId: 'p1', pageName: 'トップ', type: 'hero' }]);
  assert.deepEqual(abPairs([hero('A'), hero('B', true)]), [{ pageId: 'page-main', pageName: 'トップページ', type: 'hero' }]);
  assert.deepEqual(abPairs([hero('A')]), []);
});

test('決める：A なら B 案を消す。B なら A 案を消して B 案をふつうの節に。組でない種類・ほかのページには触れない', () => {
  const v2 = { v: 2, theme: 't', pages: [
    { id: 'p1', name: 'トップ', blocks: [hero('A', false, { k: 1 }), hero('B', true, { k: 2 }), cta('C')] },
    { id: 'p2', name: '料金', blocks: [cta('X', true)] },
  ] };
  const a = applyAbWinner(v2, 'a');
  assert.equal(a.changed, 1);
  assert.deepEqual((a.blocks_json.pages as Array<{ blocks: Array<{ id: string }> }>).map((p) => p.blocks.map((b) => b.id)), [['A', 'C'], ['X']]);
  assert.equal(a.blocks_json.theme, 't');
  const b = applyAbWinner(v2, 'b');
  const p1 = (b.blocks_json.pages as Array<{ blocks: Array<{ id: string; data: Record<string, unknown> }> }>)[0].blocks;
  assert.deepEqual(p1.map((x) => x.id), ['B', 'C']);
  assert.deepEqual(p1[0].data, { heading: 'B', k: 2 }, 'B 案の印を外す（ほかの中身は残す）');
  assert.equal((b.blocks_json.pages as Array<{ blocks: Array<{ data: Record<string, unknown> }> }>)[1].blocks[0].data.abVariant, 'b', '組でない B 案（別のページ）はそのまま');
  assert.equal(applyAbWinner([hero('A')], 'b').changed, 0);
});

test('判断：見た人が両方 100 人以上・問い合わせが 10 件以上で、割合の差を検定する（見た数そのものでは比べない）', () => {
  const few = abVerdict({ a: 80, b: 120 }, { a: 3, b: 9 });
  assert.equal(few.decided, false);
  assert.match(few.text, /見た人が両方 100 人以上（いま A 80・B 120）/);
  const even = abVerdict({ a: 1000, b: 1000 }, { a: 50, b: 55 });
  assert.deepEqual([even.decided, even.rate.a, even.rate.b], [false, 5, 5.5]);
  assert.match(even.text, /偶然の範囲/);
  const bWins = abVerdict({ a: 1000, b: 1000 }, { a: 40, b: 80 });
  assert.deepEqual([bWins.decided, bWins.leader, bWins.confidence], [true, 'b', '99%']);
  assert.equal(bWins.text, 'B 案のほうが、問い合わせになりやすいです（99% の確かさ）。');
  // 見た数に大きな差があっても、割合が同じなら決めない（以前の画面は、見た数で「リード中」と出していた）
  const skew = abVerdict({ a: 2000, b: 1000 }, { a: 100, b: 50 });
  assert.equal(skew.decided, false);
  const aWins = abVerdict({ a: 500, b: 500 }, { a: 55, b: 35 });
  assert.deepEqual([aWins.decided, aWins.leader, aWins.confidence], [true, 'a', '95%']);
});

test('問い合わせの受け口：見せた案は a・b だけを受ける（ほかの値は無いものにする）', () => {
  const base = { siteId: '11111111-1111-4111-8111-111111111111', name: '見本', email: 'a@example.com' };
  assert.equal(parseContactSubmission({ ...base, abVariant: 'b' }).abVariant, 'b');
  assert.equal(parseContactSubmission({ ...base, abVariant: 'c' }).abVariant, null);
  assert.equal(parseContactSubmission(base).abVariant, null);
});

test('要る人数の目安：いまの問い合わせの割合と見分けたい差から（95% の確かさ・見落とし 2 割まで）', () => {
  assert.equal(abSampleNeeded(0.04, 0.2), 10317);
  assert.equal(abSampleNeeded(0.04, 0.5), 1863);
  assert.ok(abSampleNeeded(0.03, 0.2) > abSampleNeeded(0.03, 0.5), '差が小さいほど、多くの人が要る');
  assert.ok(abSampleNeeded(0.9, 0.5) > 0, '割合が高くても計算できる（上限で止める）');
  assert.deepEqual(abBaseRate({ a: 1000, b: 1000 }, { a: 40, b: 80 }), { rate: 0.06, assumed: false });
  assert.deepEqual(abBaseRate({ a: 10, b: 0 }, { a: 0, b: 0 }), { rate: 0.03, assumed: true });
});
