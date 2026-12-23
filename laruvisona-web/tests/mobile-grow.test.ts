/** 文章を打つ欄の高さ：中身に合わせる（mobile/src/grow.ts） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { areaHeight } from '../mobile/src/grow';

test('中身の高さに合わせる。長すぎるときは、決めた行の数で止めて、欄の中で送る', () => {
  // 1 行 25.6px・上下の余白と枠 26px
  assert.deepEqual(areaHeight(26 + 25.6 * 3, 25.6, 26, 14), { height: 103, scrolls: false });
  assert.deepEqual(areaHeight(26 + 25.6 * 14, 25.6, 26, 14), { height: 385, scrolls: false });
  assert.deepEqual(areaHeight(26 + 25.6 * 40, 25.6, 26, 14), { height: 385, scrolls: true });
  assert.deepEqual(areaHeight(26 + 25.6 * 8, 25.6, 26, 7), { height: 206, scrolls: true });
});

test('アプリの、文章を打つ欄は、ぜんぶ中身に合わせて伸びる', () => {
  for (const f of ['main.ts', 'ai-sheet.ts', 'screens-form.ts']) {
    const src = readFileSync(new URL(`../mobile/src/${f}`, import.meta.url), 'utf8');
    const areas = src.match(/h\('textarea'/g)?.length ?? 0;
    const grown = (src.match(/(?:growing|oneLine)\(h\('textarea'/g)?.length ?? 0) + (src.match(/growing\(area\);/g)?.length ?? 0);
    assert.ok(areas > 0, `${f} に欄がある`);
    assert.equal(grown, areas, `${f}：伸びない欄が残っていないか`);
  }
});
