/*
  見本のサイト（lib/samples）の絵を撮る：一覧（/demo）の額の中（pc-1600・pc-800・sp-780.webp）と、リンクを貼ったときのカード（og.jpg）。2026-12-28
  使い方：開発サーバーを動かして  node tools/samples/posters.mjs <slug> [http://127.0.0.1:3330] [@fontsource の置き場所] [記事]
  記事（例：hachi-15cm）を書くと、その記事をスマホの幅で上から撮った長い絵（post-780.webp。案内のページの額の中で動かす）も作る
  Google の書体を読めない所では、@fontsource（npm）の同じ書体を渡す（置き場所を書いたときだけ）
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { chromium } = (() => { try { return require('playwright'); } catch { return createRequire('/')('playwright'); } })();
const [slug, at = 'http://127.0.0.1:3330', fonts = '', post = ''] = process.argv.slice(2);
if (!/^[a-z0-9-]+$/.test(slug ?? '')) throw new Error('見本の名前（slug）を書いてください');
const out = fileURLToPath(new URL(`../../public/studio/samples/${slug}/`, import.meta.url));
// 札・言葉の案内・開発の印は、絵には入れない
const HIDE = '.sx-tag,[data-lhp-lang-hint],.lhp-lang-hint,nextjs-portal{display:none!important}';

const browser = await chromium.launch();
async function shot(width, height, scale, phone, page_ = '') {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, locale: 'ja-JP' });
  const page = await context.newPage();
  if (fonts) await page.route('https://fonts.googleapis.com/css2?**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('family') ?? '', [family, weights = 'wght@400'] = q.split(':');
    const dir = path.join(fonts, family.toLowerCase().replace(/ /g, '-')), css = weights.replace('wght@', '').split(';').flatMap((w) => [`japanese-${w}.css`, `latin-${w}.css`]).map((f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } }).join('\n'); // 1 つのファイルに全部の字が入った版（字の間を詰める情報が、字をまたいで効くように）
    return route.fulfill({ contentType: 'text/css', body: css.replace(/url\(\.\/files\/([^)]+)\)/g, `url(https://fonts.gstatic.com/laru/${path.basename(dir)}/$1)`), headers: { 'access-control-allow-origin': '*' } });
  });
  if (fonts) await page.route('https://fonts.gstatic.com/laru/**', (route) => { const [, , dir, file] = new URL(route.request().url()).pathname.split('/'); return route.fulfill({ path: path.join(fonts, dir, 'files', file), headers: { 'access-control-allow-origin': '*' } }); });
  await page.goto(`${at}/hp-sample/${slug}${page_}`, { waitUntil: 'load', timeout: 90_000 });
  await page.addStyleTag({ content: HIDE });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1500);
  const png = await page.screenshot();
  await context.close();
  return png;
}
const pc = await shot(1280, 800, 1.25, false);
await sharp(pc).resize(1600, 1000).webp({ quality: 80 }).toFile(`${out}pc-1600.webp`);
await sharp(pc).resize(800, 500).webp({ quality: 80 }).toFile(`${out}pc-800.webp`);
await sharp(await shot(390, 844, 2, true)).webp({ quality: 80 }).toFile(`${out}sp-780.webp`);
await sharp(await shot(1200, 630, 1, false)).jpeg({ quality: 84, mozjpeg: true }).toFile(`${out}og.jpg`);
if (post) await sharp(await shot(390, 1560, 2, true, `/post/${post}`)).webp({ quality: 78 }).toFile(`${out}post-780.webp`);
await browser.close();
for (const f of ['pc-1600.webp', 'pc-800.webp', 'sp-780.webp', 'og.jpg', ...(post ? ['post-780.webp'] : [])]) console.log(f, `${Math.round(fs.statSync(out + f).size / 1024)} KB`);
