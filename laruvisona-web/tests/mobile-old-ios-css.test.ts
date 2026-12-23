/** iOS 15.0〜16.1 には color-mix() が無い。地の色・枠の色に使った所は、代わりの色を必ず書く（mobile/src/style.css のいちばん下） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('color-mix() で色を付けた所には、無い端末のための代わりの色がある', () => {
  const css = readFileSync(new URL('../mobile/src/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const at = css.indexOf('@supports not (color: color-mix(');
  assert.ok(at > 0, '代わりの色のまとまりがある');
  const main = css.slice(0, at), spare = css.slice(at);
  const missing: string[] = [];
  for (const [, sel, body] of main.matchAll(/([^{}]+)\{([^{}]*color-mix\([^{}]*)\}/g)) {
    const name = sel.trim();
    if (/^(?:from|to|\d+%)/.test(name)) continue;                                                     // 動きの途中の色は、無ければ動かないだけ
    const used = body.split(';').filter((x) => x.includes('color-mix(')).map((x) => x.split(':')[0].trim());
    if (used.every((x) => x === 'box-shadow')) continue;                                              // 影は、無ければ付かないだけ
    for (const one of name.split(',').map((x) => x.trim())) if (!spare.includes(one)) missing.push(`${one}（${used.join('・')}）`);
  }
  assert.deepEqual(missing, []);
});
