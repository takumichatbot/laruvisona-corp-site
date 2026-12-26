/** 文字を打っているあいだに、下のタブを隠すか（mobile/src/keyboard.ts。Android はキーボードの分だけ画面が低くなる）。2026-12-26 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { keyboardUp } from '../mobile/src/keyboard.ts';

test('キーボードが出ているとみなすのは、入力中で、画面が 2 割以上低くなったときだけ', () => {
  assert.equal(keyboardUp(true, 470, 844), true, '入力中に、画面が低くなった（Android）');
  assert.equal(keyboardUp(true, 844, 844), false, '画面の高さが変わらない（iPhone・外付けのキーボード）');
  assert.equal(keyboardUp(true, 780, 844), false, '帯が出入りしただけ');
  assert.equal(keyboardUp(false, 470, 844), false, '入力中ではない（分割画面など）');
  assert.equal(keyboardUp(true, 0, 0), false);
});

test('入力中は、下のタブを出さない（CSS と、起動のときの呼び出し）', () => {
  const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '..', p), 'utf8');
  assert.match(read('mobile/src/style.css'), /\.typing \.tabbar, \.typing \.with-tabs::after \{ display: none; \}/);
  assert.match(read('mobile/src/main.ts'), /^ {2}hideTabsWhileTyping\(\);/m);
});
