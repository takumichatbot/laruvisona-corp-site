// アプリのアイコン・起動画面を作る（2026-12-02 作成・12-15 LARU のマークへ・12-15 デザイン「水と光」へ）。作り直す：node mobile/scripts/make-app-icons.mjs
//   アイコン … 深い水の青の地に、LaruVisona のマーク（点の L と、昇っていく 3 つの点）を光る粒として置く。
//              マークの粒・並び・色は、ロゴの決まり（app/brand）どおり変えない（#0EA5E9 → #BAE6FD）。光のにじみは、同じマークをぼかして重ねたもの。
//   起動画面 … 白地の真ん中にマーク（最初の画面が明るいので、明るいまま）。
//   iOS     … AppIcon（1024・透明なし。App Store の決まり）・起動画面（2732 四方）
//   Android … 従来のアイコン（四角・丸）・アダプティブアイコン（背景＝水の青の絵、前面＝マーク。108dp の中央の安全域に収める）・起動画面（縦・横）
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.resolve(mobile, '../package.json'))('sharp');   // Web 側（laruvisona-web）の sharp を使う
// マーク（src/ui.ts の mark）：viewBox 0 -40 1000 1040 の中の点。外形は x 218〜655・y -23〜912（高さ 935）
// 置く位置（2026-12-17・オーナーの指摘「もう少し上に、ちょうど中央に」）：外形の中心（436.5, 444.5）で合わせると、小さな 2 つの粒のぶん
//   L の本体が下に寄って見える（小さく出ると 2 つの粒はほぼ見えない）。L の本体と、いちばん大きい昇る粒までの四角
//   （x 218〜642・y 97.5〜912）の中心（430, 504.75）を、絵の中心に合わせる。L の左右の余白・上下の余白がそれぞれ同じになる
const ANCHOR = [430, 504.75];
const DOTS = [[280, 850, 62], [280, 700, 62], [280, 550, 62], [280, 400, 62], [280, 250, 62], [430, 850, 62], [580, 850, 62], [422.5, 137.5, 40], [542.5, 55, 26], [640, -8, 15]];
const GRAD = '<linearGradient id="m" gradientUnits="userSpaceOnUse" x1="0" y1="1000" x2="400" y2="0"><stop offset="0" stop-color="#0EA5E9"/><stop offset="1" stop-color="#BAE6FD"/></linearGradient>';
const DOT_SVG = DOTS.map(([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#m)"/>`).join('');
// 水の青の地（上から光が入る）と、右上の光
const WATER = '<linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0D3556"/><stop offset="0.52" stop-color="#071B30"/><stop offset="1" stop-color="#04080F"/></linearGradient>'
  + '<radialGradient id="l" cx="0.66" cy="0.16" r="0.62"><stop offset="0" stop-color="#7DD3FC" stop-opacity="0.42"/><stop offset="0.42" stop-color="#0EA5E9" stop-opacity="0.12"/><stop offset="1" stop-color="#0EA5E9" stop-opacity="0"/></radialGradient>';
const GLOW = '<filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="34"/></filter>';

// 1024 四方の絵。water：水の地を描く・markH：マークの高さ（0 なら描かない）・glow：光のにじみ・white：白地
function art({ water = true, markH = 640, glow = true, white = false }) {
  const s = markH / 935;
  const mark = markH ? `<g transform="translate(512 512) scale(${s.toFixed(5)}) translate(${-ANCHOR[0]} ${-ANCHOR[1]})">${glow ? `<g opacity="0.6" filter="url(#b)">${DOT_SVG}</g>` : ''}${DOT_SVG}</g>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>${GRAD}${WATER}${GLOW}</defs>`
    + (white ? '<rect width="1024" height="1024" fill="#ffffff"/>' : '')
    + (water ? '<rect width="1024" height="1024" fill="url(#w)"/><rect width="1024" height="1024" fill="url(#l)"/>' : '')
    + `${mark}</svg>`;
}
// 4 倍の細かさで描いてから縮める（縁がなめらかになる）
const render = (svg, alpha) => { const p = sharp(Buffer.from(svg), { density: 288 }).resize(1024, 1024); return (alpha ? p.ensureAlpha() : p.removeAlpha()).png().toBuffer(); };
const ICON = await render(art({}));                                       // iOS・Android の四角：マークの高さ 62.5%
const ROUND = await render(art({ markH: 580 }));                 // Android の丸：丸く切っても点が端に寄らない大きさ
const FRONT = await render(art({ water: false, markH: 500 }), true); // アダプティブの前面：108dp の中央 66dp の安全域に収まる高さ
const BACK = await render(art({ markH: 0 }));                             // アダプティブの背景：水の地と光だけ
const SPLASH = await render(art({ water: false, glow: false, white: true, markH: 563 })); // 起動画面のマーク（白地・高さ 55%）

const out = (p) => { const f = path.join(mobile, p); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
const at = (img, size, alpha) => { const p = sharp(img).resize(size, size, { kernel: 'lanczos3' }); return (alpha ? p : p.removeAlpha()).png().toBuffer(); };
async function onWhite(file, width, height, logoSize) {
  await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .composite([{ input: await at(SPLASH, logoSize), gravity: 'center' }]).removeAlpha().png().toFile(out(file));
}
async function round(file, size) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`);
  await sharp(await at(ROUND, size)).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toFile(out(file));
}

// iOS
await sharp(ICON).removeAlpha().png().toFile(out('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) await onWhite(`ios/App/App/Assets.xcassets/Splash.imageset/${f}`, 2732, 2732, 1366);

// Android（mdpi を 1 として hdpi 1.5・xhdpi 2・xxhdpi 3・xxxhdpi 4）
const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENSITY)) {
  await sharp(await at(ICON, 48 * k)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher.png`));
  await round(`android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`, 48 * k);
  await sharp(await at(FRONT, 108 * k, true)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`));
  await sharp(await at(BACK, 108 * k)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher_background.png`));
}
const SPLASH_SIZES = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
for (const [d, [w, h]] of Object.entries(SPLASH_SIZES)) {
  await onWhite(`android/app/src/main/res/drawable-port-${d}/splash.png`, w, h, Math.round(w * 0.8));
  await onWhite(`android/app/src/main/res/drawable-land-${d}/splash.png`, h, w, Math.round(w * 0.8));
}
await onWhite('android/app/src/main/res/drawable/splash.png', 480, 320, 256);
console.log('アイコン・起動画面を作りました（水と光）');
