// LARU アプリ（株式会社LaruVisona）：App Store の写真に、見出しと枠を付ける（2026-12-23）
//   中の画面（store/screens/*.webp・1206×2622）は、本物の iOS の部品で撮ったもの：
//     tools/isolated/native/store-sample.mjs（見本を整える）→ laru-store-shots.mjs（撮る。シミュレーター）
//   使い方（mobile で）：node store/compose-screenshots.mjs [出す場所]  → 67（6.9 インチ 1320×2868）・61（6.3 インチ 1206×2622）
//   見出しは、掲載の文（ja/description.txt）にある言葉か、画面で起きることをそのまま書いた文だけ。値段は書かない（審査の決まり 2.3.7）
//   写真は見本の会社・見本の人だけ（実在の会社・人・電話番号は出さない）
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, '..', '..', 'package.json'));
const { chromium } = require('playwright');
const sharp = require('sharp');
const OUT = process.argv[2] || path.join(HERE, 'screenshots');
const SCREENS = path.join(HERE, 'screens');

// ロゴ（src/ui.ts と同じ形・同じ色）
const ui = fs.readFileSync(path.join(HERE, '../src/ui.ts'), 'utf8');
const pick = (name) => { const m = new RegExp(`const ${name}[^=]*= (.+);`).exec(ui); if (!m) throw new Error(`${name} が src/ui.ts にありません`); return m[1]; };
const dots = [...JSON.parse(pick('LOGO_L')), ...JSON.parse(pick('LOGO_RISE'))];
const aru = /const LOGO_ARU = '([^']+)'/.exec(ui)[1];
const logo = `<svg class="logo" viewBox="0 0 2652.6 850.8" role="img" aria-label="LARU"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="850.8" x2="250.3" y2="0"><stop offset="0" stop-color="#0EA5E9"/><stop offset="1" stop-color="#BAE6FD"/></linearGradient></defs>${dots.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#g)"/>`).join('')}<path d="${aru}" fill="#0B1220"/></svg>`;

const SVC = {
  home: { name: '', color: '#0284C7', soft: '#DFF3FE' },
  call: { name: 'LARU CALL', color: '#0F766E', soft: '#D9F3EF' },
  chat: { name: 'LARUbot', color: '#1D4ED8', soft: '#DFE8FE' },
  hp: { name: 'LARU HP', color: '#0369A1', soft: '#DAF0FC' },
  seo: { name: 'LARU SEO', color: '#6D28D9', soft: '#EBE3FD' },
};
const SHOTS = [
  { file: '01-home', svc: 'home', title: ['電話・チャット・HP・SEO を、', 'ひとつに。'] },
  { file: '02-call', svc: 'call', title: ['出られない電話に、', 'AIが出て受け付けます。'] },
  { file: '03-call-reception', svc: 'call', title: ['ご用件もお名前も、', '受付票にまとまります。'] },
  { file: '04-chat', svc: 'chat', title: ['AI との会話を、', '途中から人が引き継げます。'] },
  { file: '07-hp-preview', svc: 'hp', title: ['その仕事に、ふさわしい', 'ホームページを。'] },
  { file: '06-hp-edit', svc: 'hp', title: ['写真を選ぶ。', '言葉を整える。'] },
  { file: '08-hp-booking', svc: 'hp', title: ['サイトの予約も、', 'アプリで確かめる。'] },
  { file: '10-seo-article', svc: 'seo', title: ['AIが書いた記事を、', '読んでから公開。'] },
];
const SIZES = [{ dir: '67', w: 1320, h: 2868 }, { dir: '61', w: 1206, h: 2622 }];

const page = (o, img, size) => {
  const s = SVC[o.svc]; const k = size.w / 1320; const px = (n) => `${(n * k).toFixed(2)}px`;
  const wide = 1036, tall = Math.round((wide * 2622) / 1206), r = Math.round((62 * 3 * wide) / 1206), bezel = 15;
  const top = Math.max(size.h / k - tall - bezel * 2 + 62, 560);   // 電話は、下をすこしだけ画面の外へ
  return `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; } html, body { width: ${size.w}px; height: ${size.h}px; overflow: hidden; }
    body { position: relative; font-family: "Noto Sans CJK JP", sans-serif; color: #0B1220; background: linear-gradient(180deg, ${s.soft} 0%, #F7FBFE 58%, #FFFFFF 100%); font-feature-settings: "palt"; -webkit-font-smoothing: antialiased; }
    /* 上から差す光 */
    .light { position: absolute; inset: 0; overflow: hidden; } .light i { position: absolute; top: ${px(-420)}; height: ${px(2100)}; transform: rotate(24deg); background: linear-gradient(180deg, rgba(255,255,255,.85), rgba(255,255,255,0) 82%); }
    .head { position: absolute; left: ${px(92)}; right: ${px(60)}; top: ${px(o.svc === 'home' ? 104 : 118)}; }
    .logo { display: block; height: ${px(92)}; width: auto; margin-bottom: ${px(46)}; }
    .svc { display: flex; align-items: center; gap: ${px(18)}; font-size: ${px(38)}; font-weight: 700; color: ${s.color}; letter-spacing: .02em; margin-bottom: ${px(26)}; line-height: 1.3; }
    .svc::before { content: ""; width: ${px(20)}; height: ${px(20)}; border-radius: 50%; background: ${s.color}; }
    h1 { font-size: ${px(94)}; line-height: 1.34; font-weight: 700; letter-spacing: .005em; white-space: nowrap; }
    .phone { position: absolute; left: 50%; top: ${px(top)}; width: ${px(wide + bezel * 2)}; height: ${px(tall + bezel * 2)}; margin-left: ${px(-(wide / 2 + bezel))}; padding: ${px(bezel)}; border-radius: ${px(r + bezel)}; background: #0B1220; box-shadow: 0 ${px(46)} ${px(110)} rgba(8, 47, 73, .22), 0 ${px(8)} ${px(26)} rgba(8, 47, 73, .14); }
    .phone img { display: block; width: 100%; height: 100%; border-radius: ${px(r)}; }
    .phone::after { content: ""; position: absolute; left: 50%; top: ${px(bezel + (11 * 3 * wide) / 1206)}; width: ${px((126 * 3 * wide) / 1206)}; height: ${px((37 * 3 * wide) / 1206)}; margin-left: ${px(-(63 * 3 * wide) / 1206)}; border-radius: 999px; background: #0B1220; }
  </style><div class="light"><i style="left:${px(80)};width:${px(210)}"></i><i style="left:${px(470)};width:${px(96)}"></i><i style="left:${px(880)};width:${px(300)}"></i></div>
  <div class="head">${o.svc === 'home' ? logo : `<p class="svc">${s.name}</p>`}<h1>${o.title.join('<br>')}</h1></div>
  <div class="phone"><img src="data:image/webp;base64,${img}"></div>`;
};

const b = await chromium.launch();
for (const size of SIZES) {
  const dir = path.join(OUT, size.dir); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const p = await b.newPage({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 1 });
  let n = 0;
  for (const o of SHOTS) {
    const img = fs.readFileSync(path.join(SCREENS, `${o.file}.webp`)).toString('base64');
    await p.setContent(page(o, img, size), { waitUntil: 'load' }); await p.evaluate(async () => { await Promise.all([...document.images].map((i) => i.decode())); await document.fonts.ready; });
    const over = await p.evaluate(() => { const h = document.querySelector('h1').getBoundingClientRect(), f = document.querySelector('.phone').getBoundingClientRect(); return { right: Math.round(innerWidth - h.right), wide: document.querySelector('h1').scrollWidth > document.querySelector('.head').clientWidth, gap: Math.round(f.top - h.bottom) }; });
    if (over.wide || over.gap < 30) throw new Error(`${o.file}：見出しが収まりません ${JSON.stringify(over)}`);
    const out = await sharp(await p.screenshot({ type: 'png' })).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
    const meta = await sharp(out).metadata(); if (meta.width !== size.w || meta.height !== size.h) throw new Error(`大きさが違います：${meta.width}×${meta.height}`);
    const name = `${String(++n).padStart(2, '0')}-${o.file.slice(3)}.png`; fs.writeFileSync(path.join(dir, name), out);
    console.log(`${size.dir} ${name}（${Math.round(out.length / 1024)} KB・見出しと電話の間 ${over.gap}px）`);
  }
  await p.close();
}
await b.close();
