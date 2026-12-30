#!/usr/bin/env node
/*
  「写真を入れる場所」の絵（public/studio/placeholders/<業種>.webp）を作る。2026-12-30
  業種に合う自前の写真が無い業種で、はじめの下書きの最初の画面に置く、中立の見本（lib/studio-start.ts）。
  使い方：node tools/studio-placeholders.mjs            … まだ無い分だけ作る
          node tools/studio-placeholders.mjs --all      … 下の一覧を、全部作り直す
  絵の線は lucide（ISC ライセンス。node_modules/lucide-react）。Playwright と、画面に日本語の書体（Noto Sans CJK JP）が要る
*/
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..'), OUT = join(WEB, 'public/studio/placeholders');
/** 業種 → [絵の名前（lucide）, 入れる写真] */
const LIST = {
  bakery: ['croissant', '焼きたての品・店内'], bar: ['beer', 'お酒と料理・店内'], apparel: ['shirt', '商品・店内'], flower: ['flower-2', '花束・店内'],
  car: ['car', '整備の様子・お店'], recycle: ['armchair', '店内・入ってきた物'], travel: ['compass', '体験の様子・景色'],
  esthetic: ['sparkles', '仕上がり・店内'], medical: ['stethoscope', '院内・待合室'], care: ['heart-handshake', '日々の様子'],
  it: ['monitor', '制作したもの・仕事の様子'], design: ['pen-tool', '制作した物'], consulting: ['presentation', '研修・打ち合わせの様子'], money: ['piggy-bank', 'ご相談の場所'],
  staffing: ['users', '仕事の様子・事務所'], manufacturing: ['factory', '製品・工場の様子'], wholesale: ['package', '商品・倉庫の様子'], logistics: ['truck', '車両・仕事の様子'], farm: ['sprout', '畑や仕事の様子'],
  cleaning: ['spray-can', '掃除の様子'], repair: ['wrench', '仕事の様子'], event: ['party-popper', '会場・当日の様子'], funeral: ['flower', '式場・お花'],
  nursery: ['toy-brick', '園の様子'], npo: ['hand-heart', '活動の様子'], club: ['trophy', '活動の様子'], temple: ['landmark', '境内・行事の様子'],
  freelance: ['laptop', '仕事の様子'], artist: ['palette', '作品'], fortune: ['moon-star', '部屋の様子'],
};
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const svgOf = async (name) => {
  const { __iconNode } = await import(join(WEB, `node_modules/lucide-react/dist/esm/icons/${name}.js`));
  return __iconNode.map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}/>`).join('');
};
const page = (icon, label) => `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;width:1440px;height:960px;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:"Noto Sans CJK JP","Noto Sans JP",sans-serif;
    background:radial-gradient(circle at 1330px 1190px,rgba(228,206,188,.32) 0,rgba(228,206,188,.32) 455px,transparent 462px),linear-gradient(160deg,#f5f1ec 0%,#ece8e1 48%,#e2dfd6 100%)}
  svg{width:164px;height:164px;fill:none;stroke:#978f80;stroke-width:.72;stroke-linecap:round;stroke-linejoin:round}
  small{margin-top:66px;font-size:27px;letter-spacing:.12em;color:#8d8677} b{margin-top:14px;font-size:45px;font-weight:500;letter-spacing:.06em;color:#57524a}
</style><svg viewBox="0 0 24 24">${icon}</svg><small>写真を入れる場所</small><b>${esc(label)}</b>`;

const all = process.argv.includes('--all'), todo = Object.entries(LIST).filter(([id]) => all || !existsSync(join(OUT, `${id}.webp`)));
if (!todo.length) { console.log('足りない絵は、ありません'); process.exit(0); }
const require = createRequire(import.meta.url);
const { chromium } = require('playwright'), sharp = require('sharp');
const browser = await chromium.launch(), tab = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
for (const [id, [icon, label]] of todo) {
  await tab.setContent(page(await svgOf(icon), label));
  await tab.evaluate(() => document.fonts.ready);
  await sharp(await tab.screenshot({ type: 'png' })).webp({ quality: 78 }).toFile(join(OUT, `${id}.webp`));
  console.log(`作りました：${id}`);
}
await browser.close();
