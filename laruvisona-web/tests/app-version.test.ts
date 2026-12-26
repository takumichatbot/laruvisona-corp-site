/** アプリの版の知らせ（lib/app-version.ts・GET /api/app/version）。2026-12-26 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_VERSIONS } from '../lib/app-version';
import { GET } from '../app/api/app/version/route';

test('版：番号の形・「使えない版」は、いま手に入る版より新しくしない・ストアのページは LARU のもの', () => {
  const n = (v: string) => v.split('.').map(Number).reduce((a, x, i) => a + x * 1000 ** (2 - i), 0);
  for (const [os, v] of Object.entries(APP_VERSIONS)) {
    for (const x of [v.latest, v.min]) assert.match(x, /^\d{1,3}(\.\d{1,3}){1,2}$/, os);
    assert.ok(n(v.min) <= n(v.latest), `${os}：まだストアに無い版を求めない`);
  }
  assert.equal(APP_VERSIONS.ios.url, 'https://apps.apple.com/jp/app/id6846971432');
  assert.equal(APP_VERSIONS.android.url, 'https://play.google.com/store/apps/details?id=jp.laruvisona.laru');
});

test('口：ログインなしで読める・5 分は覚えてよい・版と行き先のほかは返さない', async () => {
  const r = await GET();
  assert.equal(r.status, 200); assert.equal(r.headers.get('Cache-Control'), 'public, max-age=300');
  assert.deepEqual(await r.json(), APP_VERSIONS);
});
