import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 「初月無料で始める」——契約していない人が最初に押すボタン。
 * 2026-09-19まで、失敗をどこにも出していなかった。決済側が
 * 429（連打）・503（料金の確認中）・400 を返しても、押した人には何も起きない。
 */
const src = readFileSync('app/laruHP/dashboard/DashboardClient.tsx', 'utf8');
const fn = src.slice(src.indexOf('const handleCheckout = async () => {'), src.indexOf('};', src.indexOf('const handleCheckout = async () => {')) + 2);

test('失敗したら、押した人に見える形で知らせる', () => {
  assert.match(fn, /say\(data\.error \|\| '[^']+', 'warn'\);/, '決済側の理由を出していない');
  assert.match(fn, /catch \{\s*say\(NO_NET, 'warn'\);/, '通信失敗を出していない');
  assert.match(src, /const say = useCallback\([\s\S]{0,120}setPublishToast\(\{ message, type,/, '出した文が、画面に出ない');
});

test('成功のときだけ遷移する（res.ok を見る）', () => {
  // 決済画面へ移る直前に begin_checkout を送るが、条件（res.ok かつ URL あり）は変えない
  assert.match(fn, /if \(res\.ok && data\.url\) \{ (trackBeginCheckout\([^)]*\); )?window\.location\.href = data\.url; return; \}/);
});

test('連打で決済セッションを増やさない', () => {
  assert.match(fn, /if \(checkoutStarting\) return;/);
  assert.match(fn, /finally \{\s*setCheckoutStarting\(false\);/);
  // ボタンは、ご契約のカードの中（components/home/PlanCard.tsx）
  assert.match(src, /start=\{\{ busy: checkoutStarting, go: handleCheckout \}\}/);
  assert.match(readFileSync('components/home/PlanCard.tsx', 'utf8'), /disabled=\{start\.busy\} onClick=\{start\.go\}/, 'ボタンを押せないようにしていない');
});

test('応答が JSON でなくても落ちない', () => {
  assert.match(fn, /res\.json\(\)\.catch\(\(\) => \(\{\}\)\)/);
});
