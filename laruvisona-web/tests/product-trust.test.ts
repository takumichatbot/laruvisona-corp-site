import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { findIn, findPages } from '../lib/laruhp-find';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('予約管理の主要ショートカットは担当者・設備対応の管理画面へ進む', () => {
  // 「さがす」（⌘K）の行き先は、メニューと同じ一覧（lib/laruhp-nav.ts・lib/laruhp-find.ts）
  const hit = findIn(findPages(false), '予約管理')[0];
  assert.deepEqual([hit.href, hit.sub], ['/laruHP/booking/schedule', '空き枠・担当者・設備']);
});

test('管理画面と登録導線に裏付けのない所要時間・改善倍率を表示しない', () => {
  const source = [
    read('../app/laruHP/dashboard/DashboardClient.tsx'),
    read('../components/OnboardingTour.tsx'),
    read('../app/laruHP/auth/signup/page.tsx'),
    read('../app/api/auth/callback/route.ts'),
  ].join('\n');
  assert.doesNotMatch(source, /2〜3倍|最短5分|5分で本格|5分で作り上げ/);
  assert.match(source, /完成像を確認/);
});
