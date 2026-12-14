// アプリのアイコン・起動画面を、LARU のマーク（src/ui.ts の mark と同じ形・同じ色）から作る（2026-12-02 作成・2026-12-15 LARU のマークへ）。
// マークは線で描いた絵（SVG）なので、どの大きさでもにじまない。白地の 1024 四方の真ん中に、高さ 55% で置いたものを元の絵にする
//   （55%：Android のアダプティブアイコンで、丸く切り抜かれても欠けない大きさ）。作り直す：node mobile/scripts/make-app-icons.mjs
//   iOS     … AppIcon（1024・透明なし。App Store の決まり）・起動画面（2732 四方の白地の真ん中にマーク）
//   Android … 従来のアイコン（四角・丸）・アダプティブアイコンの前面（108dp。マークは中央の安全域に収まる）・起動画面（縦・横）
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.resolve(mobile, '../package.json'))('sharp');   // Web 側（laruvisona-web）の sharp を使う
// マーク（src/ui.ts の mark）：viewBox 0 -40 1000 1040 の中の点。外形は x 218〜655・y -23〜912（中心 436.5, 444.5・高さ 935）
const DOTS = [[280, 850, 62], [280, 700, 62], [280, 550, 62], [280, 400, 62], [280, 250, 62], [430, 850, 62], [580, 850, 62], [422.5, 137.5, 40], [542.5, 55, 26], [640, -8, 15]];
const SCALE = (1024 * 0.55) / 935;
const MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<rect width="1024" height="1024" fill="#ffffff"/>
<g transform="translate(512 512) scale(${SCALE}) translate(-436.5 -444.5)">
<defs><linearGradient id="m" gradientUnits="userSpaceOnUse" x1="0" y1="1000" x2="400" y2="0"><stop offset="0" stop-color="#0EA5E9"/><stop offset="1" stop-color="#BAE6FD"/></linearGradient></defs>
${DOTS.map(([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#m)"/>`).join('')}
</g></svg>`;
const LOGO = await sharp(Buffer.from(MARK_SVG), { density: 288 }).resize(1024, 1024).removeAlpha().png().toBuffer();

const out = (p) => { const f = path.join(mobile, p); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
const logoAt = (size) => sharp(LOGO).resize(size, size, { kernel: 'lanczos3' }).removeAlpha().png().toBuffer();
async function onWhite(file, width, height, logoSize) {
  await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .composite([{ input: await logoAt(logoSize), gravity: 'center' }]).removeAlpha().png().toFile(out(file));
}
async function round(file, size) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`);
  await sharp(await logoAt(size)).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toFile(out(file));
}

// iOS
await sharp(LOGO).removeAlpha().png().toFile(out('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) await onWhite(`ios/App/App/Assets.xcassets/Splash.imageset/${f}`, 2732, 2732, 1366);

// Android（mdpi を 1 として hdpi 1.5・xhdpi 2・xxhdpi 3・xxxhdpi 4）
const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENSITY)) {
  await sharp(await logoAt(48 * k)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher.png`));
  await round(`android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`, 48 * k);
  await sharp(await logoAt(108 * k)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`));
}
const SPLASH = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
for (const [d, [w, h]] of Object.entries(SPLASH)) {
  await onWhite(`android/app/src/main/res/drawable-port-${d}/splash.png`, w, h, Math.round(w * 0.8));
  await onWhite(`android/app/src/main/res/drawable-land-${d}/splash.png`, h, w, Math.round(w * 0.8));
}
await onWhite('android/app/src/main/res/drawable/splash.png', 480, 320, 256);
console.log('アイコン・起動画面を作りました（LARU のマーク）');
