// 実機幅（390px）で測って見つかった問題の回帰テスト。
//
// 測って分かったこと:
//   - 管理画面の入力欄が 10px / 12px。iOS Safari は16px未満の入力欄に
//     フォーカスするとページ全体を自動拡大するため、打つたびに画面が飛ぶ。
//   - LPのショーケースにある「このテンプレで →」（主要導線）が高さ31pxしかない。
//   - 管理画面に高さ40px未満の操作が複数あった。

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../app/globals.css');
const dashboard = read('../app/laruHP/dashboard/DashboardClient.tsx');
const lp = read('../app/laruHP/page.tsx');

test('スマホで入力欄が16px未満にならない（iOSの自動拡大対策）', () => {
  const block = css.slice(css.indexOf('@media (max-width: 767px)'));
  assert.match(block, /input, select, textarea \{\s*font-size: 16px !important;/,
    '16px未満のままだと、入力のたびにページが勝手に拡大する');
});

test('管理画面のタップ領域を44px以上にする仕組みがある', () => {
  assert.match(css, /\.laru-touch a\[href\],/);
  assert.match(css, /min-height: 44px;/);
  // 2026-09-17: 骨組み（AppShell）の根に移した。
  // ダッシュボードだけに付いていたので、ほかの管理画面には規則が効いていなかった。
  const shell = read('../components/laruhp/AppShell.tsx');
  assert.match(shell, /className=\{`shell laru-touch\$\{fill \? ' is-fill' : ''\}`\}/,
    '骨組みの根に laru-touch が付いていない＝ルールが全画面に効かない');
  assert.match(dashboard, /className="laru-touch"/);
});

test('ボタンを横ならびにする決まりは、いちばん弱く書く（絵の下に名前を置くカードや、番号と文の 2 列の形を壊さない）', () => {
  // 強く書いていたので、アフィリエイトの 7 つの道しるべがスマホの幅からはみ出し、見た目を選ぶカードの名前が消えていた（2026-12-28）
  assert.match(css, /:where\(\.laru-touch a\[href\]:not\(\.hidden\)\) \{\s*display: inline-flex;/);
  assert.match(css, /:where\(\.laru-touch button\) \{ align-items: center; \}/, 'ボタンの形は変えない（幅いっぱいのボタンの文字が、左に寄らないように）');
  assert.ok(!/\n\s*\.laru-touch button:not\(\.hidden\) \{/.test(css));
});

test('管理画面の最小文字サイズを11pxまで引き上げる', () => {
  assert.match(css, /\.laru-touch \.text-\\\[10px\\\]/, '10pxの文字が実機で読めないまま');
});

test('公開サイトのプレビューやLPのモックには適用しない', () => {
  // laru-touch は管理画面だけ。LPに付けると、見せるための偽ボタンまで44pxに膨らむ。
  assert.ok(!/className="laru-touch/.test(lp), 'LPに laru-touch が付いている');
});

test('案内ページの主要導線が指で押せる大きさにある', () => {
  const company = readFileSync(new URL('../components/immersive/company.css', import.meta.url), 'utf8');
  // 大きいボタンは会社のトップと同じ（58px・スマホは 53px）。上の帯の「作りはじめる」「ログイン」は、スマホでも 44px
  assert.match(company, /\.lv-button\s*\{[^}]*min-height:\s*58px/);
  const shared = readFileSync(new URL('../components/laruhp/public.css', import.meta.url), 'utf8'), phone = shared.slice(shared.indexOf('@media (max-width: 760px)'));
  assert.match(phone, /\.hv-login \{[^}]*min-height: 44px/);
  assert.match(phone, /\.hv-header \.lv-header-estimate\.hv-start \{[^}]*min-height: 44px/);
});
