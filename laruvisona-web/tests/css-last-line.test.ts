import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('最後の行に 1 文字だけ残さない指定：親の「折り返さない」（white-space: nowrap）を外さない書き方で、いちばん弱く書く', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8'), rule = /:where\(p, li[^{]*\{[^}]*\}/.exec(css)?.[0] ?? '';
  assert.match(rule, /text-wrap-style: pretty;/); assert.doesNotMatch(rule.replace(/\/\*[\s\S]*?\*\//g, ''), /text-wrap:|white-space/);
});

test('LARUbot のチャット：スマホで開いた直後に黒い面が見えないように、落ち着くまで隠す。そのあとは、ふつうに出る', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
  assert.match(css, /@keyframes larubot-settle \{\s*from \{ visibility: hidden; \}\s*\}/, '終わりの形は書かない（隠したままにしない）');
  assert.match(css, /#larubot-shadow-host \{\s*animation: larubot-settle 1ms linear 1\.1s backwards;\s*\}/);
});
