/** アプリの「新しい版の知らせ」（mobile/src/app-update-core.ts）と、サーバーの版の表（lib/app-version.ts）。2026-12-26 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compareVersions, storeName, updateOf } from '../mobile/src/app-update-core.ts';
import { APP_VERSIONS } from '../lib/app-version.ts';

const IOS = 'https://apps.apple.com/jp/app/id6846971432', PLAY = 'https://play.google.com/store/apps/details?id=jp.laruvisona.laru';

test('版の番号の比べ方：けた数の違い・2 けたの番号', () => {
  assert.equal(compareVersions('1.0', '1.0.0'), 0); assert.ok(compareVersions('1.0', '1.0.1') < 0);
  assert.ok(compareVersions('1.0.10', '1.0.9') > 0); assert.ok(compareVersions('1.10', '1.9.9') > 0); assert.ok(compareVersions('2', '1.9.9') > 0);
});

test('知らせるか：同じ・新しい版（TestFlight）は何も出さない。古ければ知らせ、止めた版なら更新を求める', () => {
  const info = { latest: '1.0.2', min: '1.0.1', url: IOS };
  assert.deepEqual(updateOf('1.0.2', info).state, 'ok'); assert.equal(updateOf('1.1', info).state, 'ok');
  assert.deepEqual(updateOf('1.0.1', info), { state: 'newer', now: '1.0.1', latest: '1.0.2', url: IOS });
  assert.equal(updateOf('1.0', info).state, 'must');
  assert.deepEqual([storeName(updateOf('1.0', info)), storeName(updateOf('1.0', { ...info, url: PLAY }))], ['App Store', 'Google Play']);
});

test('形の違う答え・ほかのページの行き先では、何も出さない（知らせのために、アプリを止めない）', () => {
  const good = { latest: '9.0', min: '9.0', url: IOS };
  for (const bad of [null, undefined, 'x', [], {}, { ...good, latest: 'v9' }, { ...good, min: '' }, { ...good, url: 'https://example.com/' }, { ...good, url: `${IOS}?x=1` }, { ...good, url: 'javascript:alert(1)' }]) assert.equal(updateOf('1.0', bad).state, 'ok', JSON.stringify(bad));
  assert.equal(updateOf('', good).state, 'ok'); assert.equal(updateOf('1.0-beta', good).state, 'ok');
});

test('サーバーの表は、アプリが読める形で、いま作っている版より新しくない（まだストアに無い版へ、更新をすすめない）', () => {
  const pbx = fs.readFileSync(new URL('../mobile/ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8'), gradle = fs.readFileSync(new URL('../mobile/android/app/build.gradle', import.meta.url), 'utf8');
  const ios = /MARKETING_VERSION = ([\d.]+);/.exec(pbx)![1], android = /versionName\s+"([\d.]+)"/.exec(gradle)![1];
  assert.equal(updateOf(ios, APP_VERSIONS.ios).state, 'ok', `iOS ${ios}`); assert.equal(updateOf(android, APP_VERSIONS.android).state, 'ok', `Android ${android}`);
  assert.equal(updateOf('0.9', APP_VERSIONS.ios).state, 'must'); assert.equal(updateOf('0.9', APP_VERSIONS.android).state, 'must');
});
