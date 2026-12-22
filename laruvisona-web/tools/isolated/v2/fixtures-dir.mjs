// larubot の見本の答え（tests/fixtures）の置き場所。
//   1) LARU_FIXTURES（シミュレーターの荷物のように、別の所へ写して使うとき）
//   2) この作業場所の tests/fixtures
//   3) 隣のアプリの作業場所（laru-app）の tests/fixtures（サーバーの作業場所には、見本の答えを置いていない）
// 前は、書き込んだ絶対の道（/home/claude/…）を読んでいて、Mac の上では larubot の画面が 1 つも出なかった（2026-12-23）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
  process.env.LARU_FIXTURES ? path.resolve(process.env.LARU_FIXTURES) : '',
  path.resolve(here, '../../../tests/fixtures'),
  path.resolve(here, '../../../../../laru-app/laruvisona-web/tests/fixtures'),
].filter(Boolean);
export const FIXTURES = candidates.find((d) => fs.existsSync(path.join(d, 'laru-screens-examples-hp-20261217.json'))) ?? candidates[0];
export const fixture = (name) => path.join(FIXTURES, name);
