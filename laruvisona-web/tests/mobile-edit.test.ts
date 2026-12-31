// 前の「スマホ用の編集画面」（/laruHP/edit）は、制作スタジオに 1 つにまとめた（2026-12-31）。
//
// 文章の書き換えと並べ替えしかできず、中の項目の名前（compositionStyle・photo など）が、そのまま入力欄に出ていた。
// 前に残した住所から来た人を、同じサイトの制作スタジオへ連れて行くことだけを固定する。

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const edit = read('../app/laruHP/edit/page.tsx');
const builder = read('../app/laruHP/builder/page.tsx');
const studio = read('../app/laruHP/studio/page.tsx');

test('前の住所は、同じサイトの制作スタジオへ移す（?site= も ?siteId= も）', () => {
  assert.match(edit, /q\.siteId \?\? q\.site/);
  assert.match(edit, /redirect\(id \? `\/laruHP\/studio\?siteId=\$\{encodeURIComponent\(id\)\}` : '\/laruHP\/dashboard'\)/);
  assert.doesNotMatch(edit, /'use client'|fetch\(/, 'まだ編集の画面が残っている');
});

test('これまでの編集画面をスマートフォンで開いたら、同じサイトの制作スタジオを案内する', () => {
  assert.match(builder, /href=\{siteId \? `\/laruHP\/studio\?siteId=\$\{siteId\}` : '\/laruHP\/studio'\}/, '同じサイトの制作スタジオへ行けない');
  assert.doesNotMatch(builder, /laruHP\/edit/, '無くした画面へ案内している');
});

test('制作スタジオの「これまでの編集画面を開く」は、パソコンの幅だけ', () => {
  // スマートフォンで押すと、制作スタジオの案内に戻ってくるだけになる
  const at = studio.indexOf('これまでの編集画面を開く');
  assert.ok(at > 0);
  assert.match(studio.slice(at - 420, at), /className="hidden md:block /);
});
