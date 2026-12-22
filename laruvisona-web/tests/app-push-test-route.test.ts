import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 通知を試す（POST /api/app-push/test。2026-12-18）：ログインした人の端末へ 1 通だけ。種類ごとの受け取りには関係なく送る。
// 動きの確かめは隔離環境（tools/isolated/v2/api-check.mjs：401・503・429・400）
const route = fs.readFileSync(new URL('../app/api/app-push/test/route.ts', import.meta.url), 'utf8');

test('通知を試す：ログインの確かめ・自分の端末だけ・種類を渡さない・押して開くのは、はじめの画面', () => {
  assert.match(route, /const c = await hpContext\(\);\n\s*if \(!c\.ok\) return c\.response;/);
  assert.match(route, /sendAppPushToUser\(ctx\.user\.id, \{ \.\.\.TEST_PUSH \}, ctx\.service\(\) as unknown as SupabaseClient\)/, '種類（kind）を渡さない＝止めた種類でも届く');
  assert.match(route, /url: '\/' \}/);
  assert.match(route, /const GAP_MS = 30_000;/);
  assert.ok(!/export const|export function (?!POST)/.test(route.replace(/export async function POST/, '')), 'route のほかに出すものを置かない');
});
