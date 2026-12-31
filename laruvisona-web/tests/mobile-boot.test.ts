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

test('起動の画面は、アプリのコードより先に描かれて、指を受けない。画面を出す所で、必ず消す', () => {
  assert.ok(html.indexOf('id="boot"') < html.indexOf('id="app"') && html.indexOf('id="app"') < html.indexOf('src/main.ts'));
  assert.match(css, /\.boot \{[^}]*pointer-events: none;/);
  // 画面を入れ替えるのは、fill とログインの画面だけ。どちらも、起動の画面を下げる
  assert.equal((main.match(/app\.replaceChildren\(/g) ?? []).length, 2);
  assert.match(main, /function fill\(nodes: Node\[\]\) \{\n  bootShown\(/);
  assert.match(main, /  bootShown\(false\);\n  app\.replaceChildren\(/);
  assert.match(main, /start\(\)\.catch\(rescueStuck\);/);
});
