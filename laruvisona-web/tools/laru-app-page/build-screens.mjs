#!/usr/bin/env node
/*
  tools/isolated/v2/app-page-shots.mjs で撮った画面を、紹介ページ（/app）で使う形にする。2026-12-26
    node tools/laru-app-page/build-screens.mjs <撮った置き場所>
  → public/laru-app/s/<名前>.webp（横 780）と lib/laru-app-screens.json（押せる所・目印・時計の帯の色）
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const sharp = createRequire(import.meta.url)('sharp');
const src = process.argv[2]; if (!src) throw new Error('撮った置き場所を渡してください');
const out = 'public/laru-app/s'; fs.mkdirSync(out, { recursive: true });
const map = JSON.parse(fs.readFileSync(path.join(src, 'map.json'), 'utf8'));
const hex = (r, g, b) => `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
let total = 0;
for (const name of Object.keys(map)) {
  const img = sharp(path.join(src, `${name}.png`)).removeAlpha();
  const { width } = await img.metadata();
  // 時計の帯：画面のいちばん上の 1 行の、左・まん中・右の色
  const row = await img.clone().extract({ left: 0, top: 0, width, height: 2 }).raw().toBuffer();
  const at = (f) => { const i = Math.min(width - 1, Math.round(width * f)) * 3; return hex(row[i], row[i + 1], row[i + 2]); };
  map[name].top = [at(0.02), at(0.5), at(0.98)];
  const buf = await img.clone().resize({ width: 780 }).webp({ quality: 82, effort: 6 }).toBuffer();
  fs.writeFileSync(path.join(out, `${name}.webp`), buf); total += buf.length;
}
for (const f of fs.readdirSync(out)) if (!map[f.replace(/\.webp$/, '')]) fs.rmSync(path.join(out, f));
fs.writeFileSync('lib/laru-app-screens.json', `${JSON.stringify(map, null, 1)}\n`);
console.log(`${Object.keys(map).length} 枚・${Math.round(total / 1024)} KB`);
