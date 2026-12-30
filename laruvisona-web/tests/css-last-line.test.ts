import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('最後の行に 1 文字だけ残さない指定：親の「折り返さない」（white-space: nowrap）を外さない書き方で、いちばん弱く書く', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8'), rule = /:where\(p, li[^{]*\{[^}]*\}/.exec(css)?.[0] ?? '';
  assert.match(rule, /text-wrap-style: pretty;/); assert.doesNotMatch(rule.replace(/\/\*[\s\S]*?\*\//g, ''), /text-wrap:|white-space/);
});
