// アプリのアイコン・起動画面を、ロゴ（リポジトリ直下の laruhp_logo.PNG：1024×1024・白地）から作る（2026-12-02）。
// 絵は変えない（縮小・白地への配置・丸の切り抜きだけ）。ロゴを差し替えたら作り直す：node mobile/scripts/make-app-icons.mjs
//   iOS     … AppIcon（1024・透明なし。App Store の決まり）・起動画面（2732 四方の白地の真ん中にロゴ）
//   Android … 従来のアイコン（四角・丸）・アダプティブアイコンの前面（108dp。ロゴの絵は中央の安全域に収まる）・起動画面（縦・横）
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.resolve(mobile, '../package.json'))('sharp');   // Web 側（laruvisona-web）の sharp を使う
const LOGO = path.resolve(mobile, '../../laruhp_logo.PNG');
const meta = await sharp(LOGO).metadata();
if (meta.width !== 1024 || meta.height !== 1024) throw new Error(`ロゴは 1024×1024 の想定です（今：${meta.width}×${meta.height}）`);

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
console.log('アイコン・起動画面を作りました（ロゴ：laruhp_logo.PNG）');
