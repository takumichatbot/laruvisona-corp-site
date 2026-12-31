import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bareSource } from './helpers/bare-source';

/**
 * 「成功しました」と出すなら、成功したことを確かめてから出す。
 *
 * 2026-09-17時点で、画面側にこの形がいくつも残っていた。
 *
 *   await fetch(...);            ← 結果を見ない
 *   setXxx(新しい値);             ← 画面だけ書き換える
 *   showMsg('保存しました');       ← 嘘をつく
 *
 * 黙って失敗するより悪い。店主は保存されたと信じるので、
 * 次に開いて空でも「入力し忘れた」と解釈する。原因にたどり着けない。
 *
 * 押したあと固まる形も同じ根っこ。
 *
 *   setSending(true);
 *   const res = await fetch(...);   ← try の外
 *   const data = await res.json();  ← ここで例外が飛ぶと
 *   setSending(false);              ← ここに一生たどり着かない
 *
 * ボタンは「送信中...」のまま。お客様への返信が出たのかも分からない。
 */

const root = new URL('../', import.meta.url).pathname;
const read = (p: string) => bareSource(fs.readFileSync(path.join(root, p), 'utf8'));

/**
 * その関数の中身だけを切り出す。
 *
 * 「頭から1200文字」で切ると、**隣の関数まで入る。**
 * 片方から確認を外しても、隣のぶんが引っかかって見張りが通ってしまう。
 * 実際そうなっていて、わざと壊しても落ちなかった。
 * 落ちない見張りは、無いのと同じ。
 */
function fnBody(src: string, name: string): string {
  const at = src.indexOf(`const ${name} = async`);
  assert.ok(at > 0, `${name} が見つからない`);
  const rest = src.slice(at + 10);
  const next = rest.search(/\n  (?:const|function|export|\/\*) /);
  return next > 0 ? rest.slice(0, next) : rest;
}

test('お客様への返信は、固まらない', () => {
  // 問い合わせの画面と CRM の画面で、同じ部品を使う
  for (const page of ['app/laruHP/crm/page.tsx', 'app/laruHP/contacts/page.tsx']) assert.match(read(page), /<ContactReplies key=\{selected\.id\}/, page);
  const fn = fnBody(read('components/ContactReplies.tsx'), 'send');
  assert.match(fn, /\} finally \{\s*setBusy\(false\);\s*\}/, '固まる道が残っている');
  assert.match(fn, /res\.json\(\)\.catch\(/, 'JSON以外の応答で落ちる');
  // 送れていないときに、書いた文面まで消さないこと
  const catchAt = fn.indexOf('} catch {');
  assert.ok(catchAt > 0);
  assert.doesNotMatch(fn.slice(catchAt), /setText\(''\)/, '失敗したのに文面を消している');
});

test('連携の解除は、確かめてから「解除しました」と出す', () => {
  const st = read('app/laruHP/settings/page.tsx');
  const fn = fnBody(st, 'handleIgDisconnectConfirm');
  assert.match(fn, /ok = res\.ok;/, '結果を見ていない');
  assert.match(fn, /if \(!ok\) \{ setIgMsg\('やめられませんでした。[^']*'\); return; \}/, '失敗しても成功表示になる');
  assert.ok(fn.indexOf("setIgMsg('つなぐのをやめました')") > fn.indexOf('if (!ok)'), '確かめる前に「やめました」と出している');
});

test('AIの返信案は、作れなかったらそう言う', () => {
  const st = read('app/laruHP/settings/page.tsx');
  const fn = fnBody(st, 'handleReviewReply');
  assert.match(fn, /else setReviewReplyError\(/, '上限やサーバ落ちのときに何も出ない');
  assert.match(fn, /\} finally \{\s*setReviewReplyLoading\(null\);\s*\}/, '固まる道が残っている');
  assert.match(st, /\{reviewReplyError && \(/, '画面に出していない');
});

test('A/Bテストのメモは、保存できたときだけ「保存しました」', () => {
  const ab = read('app/laruHP/ab-test/page.tsx');
  // どの保存も save() の 1 本を通る。応答を見て、だめなら、わけを出して false（2026-12-31 作り直し）
  const save = ab.slice(ab.indexOf('const save = async'), ab.indexOf('const version ='));
  assert.match(save, /if \(res\.ok\) return true;\s*setNote\(\{ ok: false/, '結果を見ていない');
  assert.match(save, /catch \{ setNote\(\{ ok: false, text: `\$\{failed\}。通信を確かめて、もう一度お試しください` \}\); return false; \}/, '失敗を伝えていない');
  assert.equal((ab.match(/await fetch\(`\/api\/sites\/\$\{siteId\}`, \{ method/g) || []).length, 1, 'save() を通らない保存がある');
  assert.match(ab, /if \(await onNotes\(notes\)\) setKept\(notes\);/, '保存できていないのに「保存しました」と出る');
  assert.match(ab, /if \(await save\('restart',[\s\S]{0,260}setNote\(\{ ok: true, text: '今日から数え直します。' \}\)/);
});

test('運営の操作は、反映を確かめてから画面を変える', () => {
  const ad = read('app/laruHP/admin/page.tsx');
  assert.match(ad, /const patchUser = async \(userId: string, body: Record<string, unknown>\): Promise<boolean>/);
  // 4つの操作が、どれもその一本を通ること
  const calls = (ad.match(/await patchUser\(/g) || []).length;
  assert.ok(calls >= 3, `patchUser を通る操作が${calls}件しかない`);
  // 素の PATCH が残っていないこと（共通処理の中の1つだけが正しい）
  const raw = (ad.match(/await fetch\(`\/api\/admin\/users\/\$\{userId\}`/g) || []).length;
  assert.equal(raw, 1, `素の呼び出しが${raw}箇所ある（共通処理の中の1つだけにする）`);
  assert.match(ad, /\{opError && \(/, '失敗を画面に出していない');
});

test('履歴と文案も、失敗したらそう言う', () => {
  const b = read('app/laruHP/builder/page.tsx');
  // 履歴: res.ok を見ずに空で開くと「1件も無い」ように見える
  const hist = fnBody(b, 'handleOpenHistory');
  assert.match(hist, /if \(!res\.ok\) throw/, '応答を見ていない');
  assert.match(hist, /setBuilderToast\('履歴を読み込めませんでした/, '失敗を伝えていない');
  // AI文案: else が無いと、上限でもサーバ落ちでも何も出ない
  const copy = fnBody(b, 'handleAiCopy');
  assert.match(copy, /else setAiCopyError\(/, '失敗したときに何も出ない');
  assert.match(b, /\{aiCopyError && \(/, '画面に出していない');
});

test('押したあとの状態は、finally で必ず戻す', () => {
  // catch の中だけで戻すと、途中の return で抜けたときに固まる。
  for (const [file, setters] of [
    ['app/laruHP/admin/page.tsx', ['setSaving(null)', 'setPlanChanging(null)', 'setCanceling(null)']],
    ['components/ContactReplies.tsx', ['setBusy(false)']],
  ] as [string, string[]][]) {
    const src = read(file);
    for (const setter of setters) {
      const re = new RegExp(`\\} finally \\{\\s*${setter.replace(/[()]/g, '\\$&')};`);
      assert.match(src, re, `${file}: ${setter} が finally に無い`);
    }
  }
});
