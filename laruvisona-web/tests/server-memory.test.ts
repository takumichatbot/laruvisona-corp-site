import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 本番のサーバーは、メモリ 512MB。写真を縮めて配る仕事（/_next/image）のメモリを返さず、470MB まで来ていた（2026-12-28）
test('本番の動かし方：使い終わったメモリを返す設定で動かす・写真は 1 枚ずつ縮めて、控えを持たない', () => {
  const start = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.start as string;
  for (const s of ['MALLOC_ARENA_MAX=2', 'MALLOC_MMAP_THRESHOLD_=131072', 'MALLOC_TRIM_THRESHOLD_=131072']) assert.ok(start.includes(`${s} `), s);
  assert.match(start, / node server\.js$/);
  assert.match(fs.readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8'), /imgOptOperationCache: false, imgOptConcurrency: 1/);
});
