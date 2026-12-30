import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/* Android の release：コードの縮小（R8）を外さない。Google Play の決まり（難読化 25% 以上・2027 年 2 月まで）。2026-12-30 */
const read = (p: string) => fs.readFileSync(new URL(`../mobile/${p}`, import.meta.url), 'utf8');

test('Android の release は、R8 で縮小して出す（使っていない絵や文も整理する・行の番号は残す）', () => {
  const g = read('android/app/build.gradle'), release = g.slice(g.indexOf('buildTypes {'), g.indexOf('repositories {'));
  assert.match(release, /minifyEnabled true/); assert.match(release, /shrinkResources true/);
  assert.match(release, /getDefaultProguardFile\('proguard-android-optimize\.txt'\), 'proguard-rules\.pro'/);
  assert.match(read('android/app/proguard-rules.pro'), /^-keepattributes SourceFile,LineNumberTable$/m);
});

test('アプリの部品は、Capacitor の「残す決まり」に当てはまる形（公開のクラス・@CapacitorPlugin・Plugin を継ぐ）。名前で探す仕組み（リフレクション）を使わない', () => {
  for (const f of ['android/app/src/main/java/jp/laruvisona/laru/LaruDevicePlugin.java', 'plugins/laru-store/android/src/main/java/jp/laruvisona/larustore/LaruStorePlugin.java', 'plugins/laru-keep/android/src/main/java/jp/laruvisona/larukeep/LaruKeepPlugin.java']) {
    const s = read(f);
    assert.match(s, /@CapacitorPlugin\(/, f); assert.match(s, /public class \w+ extends Plugin/, f);
    assert.doesNotMatch(s, /Class\.forName|getDeclaredMethod|java\.lang\.reflect/, f);
  }
});
