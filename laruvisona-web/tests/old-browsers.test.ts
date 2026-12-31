import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 古い iPhone でも、画面のコードが読めること（2026-12-31）。
 *
 * 正規表現の「手前を見る書き方」は、iOS 16.4 からしか読めない。1 つでもあると、その 1 行だけでなく、
 * 画面のコード全体が読めずに、何も出なくなる。LARU アプリは iOS 15 から入れられるので、画面で動くコードには書かない。
 * サーバーだけで動くものは、下に名前を書いて外す。
 */
const ROOT = path.resolve(import.meta.dirname, '..');
const SERVER_ONLY = new Set(['lib/referral/link.ts']);   // 紹介リンクの口（app/laruHP/r/[code]・app/api/laru/v1/referrals）だけが読む
const LOOK_BEHIND = /\(\?<[=!]/;

function sources(dir: string): string[] {
  const at = path.join(ROOT, dir);
  if (!fs.existsSync(at)) return [];
  return fs.readdirSync(at, { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return ['node_modules', 'dist', 'android', 'ios'].includes(e.name) || rel === 'app/api' ? [] : sources(rel);
    return /\.(tsx?|mjs|js)$/.test(e.name) ? [rel] : [];
  });
}

test('画面で動くコードに、古い iPhone が読めない正規表現（手前を見る書き方）が無い', () => {
  const files = ['lib', 'components', 'app', 'public', 'mobile/src', 'mobile/plugins'].flatMap(sources);
  assert.ok(files.length > 200, `見たファイルが少なすぎます（${files.length}）`);
  const found = files.filter((f) => !SERVER_ONLY.has(f) && LOOK_BEHIND.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(found, []);
});

test('サーバーだけのものを、画面のコードが読み込んでいない', () => {
  const files = ['components', 'app', 'mobile/src'].flatMap(sources);
  const users = files.filter((f) => /from ['"][^'"]*referral\/link['"]/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(users.filter((f) => !f.endsWith('/route.ts')), []);
});
