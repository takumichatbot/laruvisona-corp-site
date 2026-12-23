import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { enterMove } from '../mobile/src/enter-key.ts';
import { joinLines } from '../mobile/src/grow.ts';

// キーボードの return（改行）。画面での動きは tools/isolated/v2/app-keyboard-check.mjs で通す
test('return：入力の画面では送らない（次の欄へ・最後は閉じる）。ログインは最後の欄で送る', () => {
  const at = (o: Partial<Parameters<typeof enterMove>[0]>) => enterMove({ composing: false, many: false, next: false, last: 'close', ...o });
  assert.equal(at({ next: true }), 'next');
  assert.equal(at({}), 'close', '最後の欄・次が選ぶ欄やボタンのとき');
  assert.equal(at({ last: 'submit' }), 'submit');
  assert.equal(at({ next: true, last: 'submit' }), 'next', 'メールアドレスの欄では、まだ送らない');
  assert.equal(at({ many: true, next: true }), 'newline', '文章の欄は、改行のまま');
  for (const last of ['close', 'submit'] as const) assert.equal(at({ composing: true, next: true, last }), 'ignore', '日本語の変換の確定');
});

test('1 行の欄に入った改行は、空白にする', () => {
  assert.equal(joinLines('外壁の塗り替え\n屋根の修理'), '外壁の塗り替え 屋根の修理');
  assert.equal(joinLines('1 行目 \r\n\r\n 2 行目\n'), '1 行目 2 行目');
  assert.equal(joinLines('そのまま 打った 文'), 'そのまま 打った 文');
});

test('送るボタンのある入力は、どれも return の決まりを付けている（さがす・返信・欄が 1 つのログインは、いままでどおり）', () => {
  // 送るボタンのある form を足したとき、付け忘れると、return で途中のまま送られる
  const bare = /(?<!enterKeys\()h\('form', \{([^}]*)\}?/g;
  const ok = [/search-row/, /photo-ask/, /'reply'/, /class: 'sheet-form', novalidate: 'true' \}/];   // sheet-form は社内メモ（文章の欄だけ）
  const left: string[] = [];
  for (const f of ['main.ts', 'screens-view.ts', 'photo-source.ts', 'ai-sheet.ts', 'sheet.ts', 'screens-form.ts']) {
    const src = fs.readFileSync(new URL(`../mobile/src/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(bare)) if (!ok.some((r) => r.test(m[0]))) left.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
  }
  assert.equal(left.length, 3, `送り直しの画面・確認コードの 3 つだけのはず：${left.join(' ')}`);
});
