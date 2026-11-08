import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFromUrl } from '../mobile/src/routes';

// アプリの通知・リンクから開く先（2026-11-08・2 回目）：相対パスの決めた形だけ。独自のリンク（laruhp://）は受け付けない
const SITE = '11111111-1111-4111-8111-aaaaaaaaaaaa';

test('受付一覧・編集は、サイト ID 付きの相対パスだけ開く', () => {
  assert.deepEqual(routeFromUrl(`/laruHP/contacts?site=${SITE}`), { kind: 'contacts', siteId: SITE });
  assert.deepEqual(routeFromUrl(`/laruHP/studio?siteId=${SITE}`), { kind: 'site', siteId: SITE });
});

test('外部 URL・独自のリンク・形の違うものは開かない（ホームへ）', () => {
  for (const u of [`https://evil.example/laruHP/contacts?site=${SITE}`, `laruhp://open?path=${encodeURIComponent(`/laruHP/contacts?site=${SITE}`)}`,
    `//evil.example/laruHP/contacts?site=${SITE}`, '/laruHP/contacts?site=../../x', '/laruHP/plans', 'javascript:alert(1)', 42, null, 'x'.repeat(600)]) {
    assert.deepEqual(routeFromUrl(u), { kind: 'home' }, String(u));
  }
});
