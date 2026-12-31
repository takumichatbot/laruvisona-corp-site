import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/*
  <label> の中に押すボタンがあると、見出しや説明の字を押しただけで、いちばん初めのボタンが押される
  （編集の画面の「雰囲気を選び直す」の字を押すと、サイト全体の見た目が「落ち着いた」に変わっていた。2026-12-31）
*/
const ROOT = path.join(import.meta.dirname, '..');
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name)] : []));

test('label の中の、いちばん初めの押せるものが、ボタンになっていない', () => {
  const bad: string[] = [];
  for (const f of [...files(path.join(ROOT, 'app')), ...files(path.join(ROOT, 'components'))]) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/<label\b/g)) {
      const end = s.indexOf('</label>', m.index), inside = end < 0 ? '' : s.slice(m.index, end);
      if (/<(button|input|select|textarea)\b/.exec(inside)?.[1] === 'button') bad.push(`${path.relative(ROOT, f)}:${s.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('編集の画面：ボタンを並べる行は、label ではなく、ひとまとまり（group）で包む', () => {
  const s = fs.readFileSync(path.join(ROOT, 'app/laruHP/studio/page.tsx'), 'utf8'), rows = [...s.matchAll(/<Row\b[^>]*>/g)].map((m) => ({ tag: m[0], inside: s.slice(m.index, s.indexOf('</Row>', m.index)) }));
  assert.ok(rows.length > 10);
  assert.deepEqual(rows.filter((r) => /<button\b/.test(r.inside) && !/<Row group\b/.test(r.tag)).map((r) => r.tag), []);
  assert.match(s, /const Box = group \? 'div' : 'label'/);
});
