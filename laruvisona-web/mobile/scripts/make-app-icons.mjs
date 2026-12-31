// アプリのアイコン・起動画面を作る（2026-12-02 作成・12-15 LARU のマークへ・12-15 デザイン「水と光」へ）。作り直す：node mobile/scripts/make-app-icons.mjs
//   起動画面のマークだけを作り直す：node mobile/scripts/make-app-icons.mjs start
//   アイコン … 深い水の青の地に、LaruVisona のマーク（点の L と、昇っていく 3 つの点）を光る粒として置く。
//              マークの粒・並び・色は、ロゴの決まり（app/brand）どおり変えない（#0EA5E9 → #BAE6FD）。光のにじみは、同じマークをぼかして重ねたもの。
//   起動画面 … 白地の真ん中にマーク（最初の画面が明るいので、明るいまま）。3 か所で、同じ大きさ・同じ位置にする（2026-12-31）：
//              端末の起動の画面（iOS：LaunchScreen.storyboard の StartMark・Android：SplashScreen の laru_start_mark.xml）と、
//              アプリの画面の側（index.html の #boot・src/style.css の .boot-mark）。同じことを tests/mobile-boot.test.ts で確かめる
//   iOS     … AppIcon（1024・透明なし。App Store の決まり）
//   Android … 従来のアイコン（四角・丸）・アダプティブアイコン（背景＝水の青の絵、前面＝マーク。108dp の中央の安全域に収める）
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
const out = (p) => { const f = path.join(mobile, p); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
/* ── 起動の画面のマーク ──
   高さ 154（iOS の pt・Android の dp・画面の px）。合わせる所は、アイコンと同じ ANCHOR。絵は 80×176（まわりは透明）。
   Android の起動の画面は、288dp の絵のうち、中央の直径 192dp の円の中だけが出る（いちばん遠い粒まで 93.7dp。収まる） */
const START = { mark: 154, w: 80, h: 176 };
async function startMark() {
  const s = START.mark / 935, box = [ANCHOR[0] - START.w / 2 / s, ANCHOR[1] - START.h / 2 / s, START.w / s, START.h / s].map((n) => Number(n.toFixed(2)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${START.w}" height="${START.h}" viewBox="${box.join(' ')}"><defs>${GRAD}</defs>${DOT_SVG}</svg>`;
  const set = 'ios/App/App/Assets.xcassets/StartMark.imageset';   // 色の決まり（sRGB）を絵に入れる。無いと、iPhone では画面の側のマークより濃い色で出る
  for (const k of [1, 2, 3]) await sharp(Buffer.from(svg), { density: 72 * k * 4 }).resize(START.w * k, START.h * k, { kernel: 'lanczos3' }).withIccProfile('srgb').png().toFile(out(`${set}/StartMark${k === 1 ? '' : `@${k}x`}.png`));
  fs.writeFileSync(out(`${set}/Contents.json`), `${JSON.stringify({ images: [1, 2, 3].map((k) => ({ idiom: 'universal', filename: `StartMark${k === 1 ? '' : `@${k}x`}.png`, scale: `${k}x` })), info: { version: 1, author: 'xcode' } }, null, 2)}\n`);
  const n = (v) => String(Number(v.toFixed(2))), x = (v) => 144 + (v - ANCHOR[0]) * s, y = (v) => 144 + (v - ANCHOR[1]) * s;
  const dots = DOTS.map(([cx, cy, r]) => { const R = n(r * s), D = n(2 * r * s); return `M${n(x(cx) - r * s)},${n(y(cy))}a${R},${R} 0 1,0 ${D},0a${R},${R} 0 1,0 -${D},0z`; }).join(' ');
  fs.writeFileSync(out('android/app/src/main/res/drawable/laru_start_mark.xml'), `<?xml version="1.0" encoding="utf-8"?>
<!-- 起動の画面のマーク（mobile/scripts/make-app-icons.mjs start が作る。手で直さない）。粒の数・並び・色は、ロゴの決まりどおり -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="288dp"
    android:height="288dp"
    android:viewportWidth="288"
    android:viewportHeight="288">
    <path
        android:pathData="${dots}">
        <aapt:attr name="android:fillColor">
            <gradient
                android:type="linear"
                android:startX="${n(x(0))}"
                android:startY="${n(y(1000))}"
                android:endX="${n(x(400))}"
                android:endY="${n(y(0))}"
                android:startColor="#0EA5E9"
                android:endColor="#BAE6FD" />
        </aapt:attr>
    </path>
</vector>
`);
  console.log(`起動の画面のマークを作りました（index.html の viewBox は「${box.join(' ')}」・${START.w}×${START.h}）`);
}

await startMark();
if (process.argv[2] === 'start') process.exit(0);

// 4 倍の細かさで描いてから縮める（縁がなめらかになる）
const render = (svg, alpha) => { const p = sharp(Buffer.from(svg), { density: 288 }).resize(1024, 1024); return (alpha ? p.ensureAlpha() : p.removeAlpha()).png().toBuffer(); };
const ICON = await render(art({}));                                       // iOS・Android の四角：マークの高さ 62.5%
const ROUND = await render(art({ markH: 580 }));                 // Android の丸：丸く切っても点が端に寄らない大きさ
const FRONT = await render(art({ water: false, markH: 500 }), true); // アダプティブの前面：108dp の中央 66dp の安全域に収まる高さ
const BACK = await render(art({ markH: 0 }));                             // アダプティブの背景：水の地と光だけ

const at = (img, size, alpha) => { const p = sharp(img).resize(size, size, { kernel: 'lanczos3' }); return (alpha ? p : p.removeAlpha()).png().toBuffer(); };
async function round(file, size) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`);
  await sharp(await at(ROUND, size)).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toFile(out(file));
}

// iOS
await sharp(ICON).removeAlpha().png().toFile(out('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));

// Android（mdpi を 1 として hdpi 1.5・xhdpi 2・xxhdpi 3・xxxhdpi 4）
const DENSITY = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENSITY)) {
  await sharp(await at(ICON, 48 * k)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher.png`));
  await round(`android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`, 48 * k);
  await sharp(await at(FRONT, 108 * k, true)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`));
  await sharp(await at(BACK, 108 * k)).png().toFile(out(`android/app/src/main/res/mipmap-${d}/ic_launcher_background.png`));
}
console.log('アイコンを作りました（水と光）');
