/** アプリの起動の画面（mobile/index.html の #boot・mobile/src/boot.ts。2026-12-31）：はじめの画面が出るまで、LARU のマークを出しておく */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../mobile/${p}`, import.meta.url), 'utf8');
const html = read('index.html'), main = read('src/main.ts'), css = read('src/style.css'), ui = read('src/ui.ts');

test('起動の画面のマークは、アプリの中のマーク（ui.ts の markDots）と同じ粒・同じ色', () => {
  const boot = /<div id="boot"[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
  const here = [...boot.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)"/g)].map((m) => m.slice(1).map(Number));
  const there = [...(/function markDots[\s\S]*?\n}/.exec(ui)?.[0] ?? '').matchAll(/dot\(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/g)].map((m) => m.slice(1).map(Number));
  assert.equal(here.length, 10);
  assert.deepEqual(here, there);
  for (const c of ['#0EA5E9', '#BAE6FD']) assert.ok(boot.includes(c), c);
});

test('端末の起動の画面（iOS・Android）と、画面の側で、マークの大きさ・位置・色が同じ', () => {
  // もとの数（粒の並びと、絵の真ん中に合わせる所）は、make-app-icons.mjs。高さ 154・絵は 80×176
  const icons = read('scripts/make-app-icons.mjs'), anchor = /const ANCHOR = \[(\d+), ([\d.]+)\]/.exec(icons)!.slice(1).map(Number), s = 154 / 935;
  const box = /class="boot-mark" viewBox="([-\d. ]+)" width="80" height="176"/.exec(html)![1].split(' ').map(Number);
  assert.deepEqual(box, [anchor[0] - 40 / s, anchor[1] - 88 / s, 80 / s, 176 / s].map((n) => Number(n.toFixed(2))));
  assert.match(css, /\.boot-mark \{ position: absolute; left: calc\(50% - 40px\); top: calc\(50% - 88px\); width: 80px; height: 176px;/);
  // iOS：80×176 の絵を、白い画面の真ん中に
  const board = read('ios/App/App/Base.lproj/LaunchScreen.storyboard');
  for (const x of ['image="StartMark"', '<image name="StartMark" width="80" height="176"/>', 'firstAttribute="width" constant="80"', 'firstAttribute="height" constant="176"', 'firstAttribute="centerX" secondItem="lrU-bg-001"', 'firstAttribute="centerY" secondItem="lrU-bg-001"', 'red="1" green="1" blue="1"']) assert.ok(board.includes(x), x);
  // Android：288 の絵の真ん中（144）に合わせた、同じ大きさの粒。OS が出すのは、中央の直径 192 の円の中だけ
  const vector = read('android/app/src/main/res/drawable/laru_start_mark.xml'), dots = [...html.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)"/g)].map((m) => m.slice(1).map(Number));
  const drawn = [...vector.matchAll(/M([-\d.]+),([-\d.]+)a([\d.]+),/g)].map((m) => { const [x, y, r] = m.slice(1).map(Number); return [x + r, y, r]; });
  assert.equal(drawn.length, 10);
  drawn.forEach(([x, y, r], i) => {
    const want = [144 + (dots[i][0] - anchor[0]) * s, 144 + (dots[i][1] - anchor[1]) * s, dots[i][2] * s];
    [x, y, r].forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 0.03, `${i} ${v} ${want[k]}`));
    assert.ok(Math.hypot(x - 144, y - 144) + r < 96, `円の外：${i}`);
  });
  for (const c of ['#0EA5E9', '#BAE6FD']) assert.ok(vector.includes(c), c);
});

test('端末の側は、画面の側の合図（laruStart・LaruDevice.shown）で起動の画面を外す。届かなくても、6 秒で外す', () => {
  const swift = read('ios/App/App/SceneDelegate.swift'), java = read('android/app/src/main/java/jp/laruvisona/laru/MainActivity.java'), plugin = read('android/app/src/main/java/jp/laruvisona/laru/LaruDevicePlugin.java'), device = read('src/device.ts');
  assert.match(swift, /userContentController\.add\(self, name: "laruStart"\)/);
  assert.match(swift, /asyncAfter\(deadline: \.now\(\) \+ 6\)/);
  assert.match(device, /messageHandlers\?\.laruStart/);
  assert.match(java, /START_WAIT_MS = 6000/);
  assert.match(java, /postDelayed\(this::uncover, START_WAIT_MS\)/);
  assert.match(java, /R\.drawable\.laru_start_mark[\s\S]*Math\.round\(288 \* /);
  assert.match(plugin, /public void shown\(PluginCall call\) \{\n        if \(getActivity\(\) instanceof MainActivity\) getActivity\(\)\.runOnUiThread\(\(\(MainActivity\) getActivity\(\)\)::uncover\);/);
  assert.match(device, /LaruDevice\.shown\(\)/);
});

test('起動の画面は、アプリのコードより先に描かれて、指を受けない。画面を出す所で、必ず消す', () => {
  assert.ok(html.indexOf('id="boot"') < html.indexOf('id="app"') && html.indexOf('id="app"') < html.indexOf('src/main.ts'));
  assert.match(css, /\.boot \{[^}]*pointer-events: none;/);
  // 画面を入れ替えるのは、fill とログインの画面だけ。どちらも、起動の画面を下げる
  assert.equal((main.match(/app\.replaceChildren\(/g) ?? []).length, 2);
  assert.match(main, /function fill\(nodes: Node\[\]\) \{\n  bootShown\(/);
  assert.match(main, /  bootShown\(false\);\n  app\.replaceChildren\(/);
  assert.match(main, /start\(\)\.catch\(rescueStuck\);/);
});

test('画面のコードを読めない端末には、わけと直し方を出す（別のファイル・昔からある書き方だけ・画面のコードより先に読む）', () => {
  const js = read('public/start-check.js').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(js, /=>|\b(?:let|const|class|async)\b|`|\?\.|\?\?|\.\.\.|\(\?</);
  assert.ok(html.indexOf('<script src="/start-check.js">') > 0 && html.indexOf('<script src="/start-check.js">') < html.indexOf('<script type="module"'));
  assert.match(main, /laruStarted = true;[^\n]*\nstart\(\)\.catch\(rescueStuck\);/);
});
