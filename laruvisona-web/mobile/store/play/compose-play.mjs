// LARU アプリ（株式会社LaruVisona）：Google Play の掲載の絵を作る（2026-12-25）
//   使い方（mobile で）：node store/play/compose-play.mjs [出す場所]
//   出すもの（store/play/graphics）：
//     phone/01〜08.png … スマートフォンの写真（1080×1920・9:16・24 ビットの PNG・透明なし）
//     feature-graphic.png … フィーチャー グラフィック（1024×500・透明なし）
//     icon-512.png … アプリのアイコン（512×512・32 ビットの PNG）
//   決まり（Play Console ヘルプ「アプリを紹介するプレビュー アセットを追加する」。2026-12-25 に確かめた）：
//     写真は 2〜8 枚・各辺 320〜3840px・長い辺は短い辺の 2.3 倍まで。おすすめに出るには、1080px 以上を 4 枚以上（縦は 9:16・1080×1920 以上）
//     順位・値段・「無料」・「いますぐ入手」のような言葉を入れない。端末の絵を入れない。見出しは絵の 2 割まで
//   中の画面（store/play/screens/*.webp・1170×2280）は、見本の会社でアプリを動かして撮ったもの（実在の会社・人・電話番号は出さない）：
//     tools/isolated/native/store-sample.mjs（見本を整える）→ ブラウザで、縦 760 の画面で撮る（端末の枠・上の帯は入れない）
//   見出しは、App Store の写真（store/compose-screenshots.mjs）と同じ言葉。値段は書かない
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOBILE = path.join(HERE, '..', '..');
const require = createRequire(path.join(MOBILE, '..', 'package.json'));
const { chromium } = require('playwright');
const sharp = require('sharp');
const OUT = process.argv[2] || path.join(HERE, 'graphics');
const SCREENS = path.join(HERE, 'screens');

// ロゴ（src/ui.ts と同じ形・同じ色。形・向き・色は変えない）
const ui = fs.readFileSync(path.join(MOBILE, 'src/ui.ts'), 'utf8');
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
// App Store の写真と同じ並び・同じ見出し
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
const W = 1080, H = 1920;
const CARD_W = 760, CARD_H = Math.round((CARD_W * 2280) / 1170), CARD_TOP = 420, RADIUS = 44;
if (CARD_TOP + CARD_H > H - 12) throw new Error('中の画面が、下にはみ出します');
const FONT = '"Noto Sans CJK JP", "Noto Sans JP", sans-serif';
const light = `<div class="light"><i style="left:66px;width:172px"></i><i style="left:384px;width:78px"></i><i style="left:720px;width:246px"></i></div>`;
const lightCss = `.light { position: absolute; inset: 0; overflow: hidden; } .light i { position: absolute; top: -340px; height: 1700px; transform: rotate(24deg); background: linear-gradient(180deg, rgba(255,255,255,.85), rgba(255,255,255,0) 82%); }`;

const phone = (o, img) => {
  const s = SVC[o.svc];
  return `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; } html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
    body { position: relative; font-family: ${FONT}; color: #0B1220; background: linear-gradient(180deg, ${s.soft} 0%, #F7FBFE 58%, #FFFFFF 100%); font-feature-settings: "palt"; -webkit-font-smoothing: antialiased; }
    ${lightCss}
    .head { position: absolute; left: 76px; right: 48px; top: ${o.svc === 'home' ? 84 : 96}px; }
    .logo { display: block; height: 76px; width: auto; margin-bottom: 36px; }
    .svc { display: flex; align-items: center; gap: 14px; font-size: 31px; font-weight: 700; color: ${s.color}; letter-spacing: .02em; margin-bottom: 20px; line-height: 1.3; }
    .svc::before { content: ""; width: 16px; height: 16px; border-radius: 50%; background: ${s.color}; }
    h1 { font-size: 72px; line-height: 1.34; font-weight: 700; letter-spacing: .005em; white-space: nowrap; }
    /* 中の画面：端末の枠は付けない（角を丸めた 1 枚の画面として置く） */
    .screen { position: absolute; left: ${(W - CARD_W) / 2}px; top: ${CARD_TOP}px; width: ${CARD_W}px; height: ${CARD_H}px; border-radius: ${RADIUS}px; overflow: hidden; background: #fff;
      box-shadow: 0 0 0 2px rgba(11, 18, 32, .08), 0 30px 70px rgba(11, 18, 32, .16), 0 8px 20px rgba(11, 18, 32, .08); }
    .screen img { display: block; width: 100%; height: 100%; }
  </style>${light}
  <div class="head">${o.svc === 'home' ? logo : `<p class="svc">${s.name}</p>`}<h1>${o.title.join('<br>')}</h1></div>
  <div class="screen"><img src="data:image/webp;base64,${img}"></div>`;
};

// フィーチャー グラフィック：ロゴと、掲載の文のいちばん上の言葉だけ。端末の絵・値段・順位は入れない
const feature = () => `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; } html, body { width: 1024px; height: 500px; overflow: hidden; }
    body { position: relative; font-family: ${FONT}; color: #0B1220; background: linear-gradient(180deg, #DFF3FE 0%, #F7FBFE 62%, #FFFFFF 100%); font-feature-settings: "palt"; -webkit-font-smoothing: antialiased; }
    .light { position: absolute; inset: 0; overflow: hidden; } .light i { position: absolute; top: -260px; height: 900px; transform: rotate(24deg); background: linear-gradient(180deg, rgba(255,255,255,.9), rgba(255,255,255,0) 84%); }
    .box { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .logo { display: block; height: 128px; width: auto; }
    h1 { margin-top: 44px; font-size: 50px; line-height: 1.3; font-weight: 700; letter-spacing: .01em; white-space: nowrap; }
    ul { margin-top: 34px; display: flex; gap: 38px; list-style: none; padding: 0; }
    li { display: flex; align-items: center; gap: 11px; font-size: 27px; font-weight: 700; letter-spacing: .02em; }
    li::before { content: ""; width: 14px; height: 14px; border-radius: 50%; background: currentColor; }
  </style><div class="light"><i style="left:90px;width:150px"></i><i style="left:430px;width:70px"></i><i style="left:760px;width:210px"></i></div>
  <div class="box">${logo}<h1>電話・チャット・HP・SEO を、ひとつに。</h1>
  <ul>${['call', 'chat', 'hp', 'seo'].map((k) => `<li style="color:${SVC[k].color}">${SVC[k].name}</li>`).join('')}</ul></div>`;

const flat = async (buf, w, h) => {
  const out = await sharp(buf).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
  const meta = await sharp(out).metadata();
  if (meta.width !== w || meta.height !== h || meta.hasAlpha) throw new Error(`大きさ・透明が違います：${meta.width}×${meta.height}・透明 ${meta.hasAlpha}`);
  return out;
};

const b = await chromium.launch();
const dir = path.join(OUT, 'phone'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
let n = 0;
for (const o of SHOTS) {
  const img = fs.readFileSync(path.join(SCREENS, `${o.file}.webp`)).toString('base64');
  await p.setContent(phone(o, img), { waitUntil: 'load' }); await p.evaluate(async () => { await Promise.all([...document.images].map((i) => i.decode())); await document.fonts.ready; });
  const over = await p.evaluate(() => { const h = document.querySelector('h1'), r = h.getBoundingClientRect(), f = document.querySelector('.screen').getBoundingClientRect(); return { wide: h.scrollWidth > h.clientWidth + 1, right: Math.round(innerWidth - r.right), gap: Math.round(f.top - r.bottom), head: Math.round(r.bottom) }; });
  if (over.wide || over.right < 24 || over.gap < 24) throw new Error(`${o.file}：見出しが収まりません ${JSON.stringify(over)}`);
  const out = await flat(await p.screenshot({ type: 'png' }), W, H);
  const name = `${String(++n).padStart(2, '0')}-${o.file.slice(3)}.png`; fs.writeFileSync(path.join(dir, name), out);
  console.log(`phone ${name}（${Math.round(out.length / 1024)} KB・見出しと画面の間 ${over.gap}px）`);
}
await p.close();
const f = await b.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
await f.setContent(feature(), { waitUntil: 'load' }); await f.evaluate(async () => { await document.fonts.ready; });
const fit = await f.evaluate(() => ['h1', 'ul'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.round(Math.min(r.left, innerWidth - r.right)); }));
if (fit.some((x) => x < 40)) throw new Error(`フィーチャー グラフィック：文字が端に寄りすぎです ${fit}`);
fs.writeFileSync(path.join(OUT, 'feature-graphic.png'), await flat(await f.screenshot({ type: 'png' }), 1024, 500));
console.log(`feature-graphic.png（左右の空き ${fit.join('・')}px）`);
await b.close();
// アイコン：iOS と同じ絵（1024）から。Play が角を丸める（四角のまま渡す）
const icon = await sharp(path.join(MOBILE, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')).resize(512, 512).ensureAlpha().png({ compressionLevel: 9 }).toBuffer();
if (icon.length > 1024 * 1024) throw new Error('アイコンが 1024KB を超えます');
fs.writeFileSync(path.join(OUT, 'icon-512.png'), icon);
console.log(`icon-512.png（${Math.round(icon.length / 1024)} KB）`);
