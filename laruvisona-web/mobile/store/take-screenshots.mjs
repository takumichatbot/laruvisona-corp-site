// LARU アプリ（株式会社LaruVisona）：App Store の写真を、隔離環境の見本で撮る（本番にはつながない・2026-12-18）
//   前もって：サーバーの隔離環境 v2（isolated-v2.sh start・api-start）を立て、アプリを debug-local で作って 127.0.0.1:4180 に出しておく
//     VITE_AUTH_MODE=laru VITE_LARUBOT_BASE=http://127.0.0.1:9810 VITE_API_BASE=http://127.0.0.1:3330 VITE_SUPABASE_URL=http://127.0.0.1:3330 \
//       VITE_SUPABASE_ANON_KEY=laru-shots VITE_STORE_SAMPLE=1 npx vite build --mode debug-local
//     python3 -m http.server 4180 --bind 127.0.0.1 --directory dist
//   使い方（mobile で）：node store/take-screenshots.mjs [出す場所]  → 67（6.9 インチ 1320×2868）・61（6.3 インチ 1206×2622）に 9 枚ずつ
//   写真は見本の会社・見本の人だけ（実在の会社・人・電話番号は出さない）。PNG（色の数を減らして小さくする）
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, '..', '..', 'package.json'));
const { chromium } = require('playwright');
const sharp = require('sharp');
const OUT = process.argv[2] || path.join(HERE, 'screenshots');
const APP = 'http://127.0.0.1:4180/', LARUBOT = 'http://127.0.0.1:9810';
for (const u of [APP, LARUBOT]) if (!u.startsWith('http://127.0.0.1:')) throw new Error('手元（127.0.0.1）だけ');
const SIZES = [{ dir: '67', width: 440, height: 956 }, { dir: '61', width: 402, height: 874 }];

const post = async (p, body) => {
  const r = await fetch(LARUBOT + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
};
await post('/__test/app-data', { reply: true, chatOps: true, publish: true, articleEdit: true, outbound: true, outboundScreen: true });
await post('/__test/app-screens', { enabled: true, examples: 'reply30' });

const b = await chromium.launch({ args: ['--disable-web-security'] });
for (const size of SIZES) {
  const dir = path.join(OUT, size.dir);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const ctx = await b.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'ja-JP', colorScheme: 'light', timezoneId: 'Asia/Tokyo' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  let n = 0;
  const shot = async (name) => {
    await p.evaluate(() => { document.activeElement?.blur?.(); });
    await p.waitForTimeout(900);
    const png = await p.screenshot({ type: 'png' });
    const out = await sharp(png).png({ palette: true, quality: 95, effort: 8, dither: 0.6 }).toBuffer();
    const meta = await sharp(out).metadata();
    if (meta.width !== size.width * 3 || meta.height !== size.height * 3) throw new Error(`大きさが違います：${meta.width}×${meta.height}`);
    n++;
    fs.writeFileSync(path.join(dir, `${String(n).padStart(2, '0')}-${name}.png`), out);
    console.log(`${size.dir} ${String(n).padStart(2, '0')}-${name}（${Math.round(out.length / 1024)} KB）`);
  };
  const tab = async (t) => { await p.click(`nav.tabbar button[data-tab="${t}"]`); await p.waitForTimeout(1200); await p.evaluate(() => window.scrollTo(0, 0)); };
  const back = async () => { await p.locator('[data-testid="back"]:visible, [data-testid="nav-back"]:visible').first().click(); await p.waitForTimeout(800); };

  await p.goto(APP, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#email', { timeout: 60000 });
  await p.fill('#email', 'owner@example.com');
  await p.fill('#password', 'Passw0rd-101');
  await p.click('form.login-form button[type="submit"]');
  await p.waitForSelector('[data-testid="home-summary"]', { timeout: 60000 });
  await p.waitForTimeout(1500);
  await shot('home');

  await tab('call');
  await p.waitForSelector('[data-testid="reception-row"]', { timeout: 30000 });
  await shot('call');
  await p.locator('[data-testid="reception-row"]').first().click();
  await p.waitForSelector('[data-testid="reception-summary"]', { timeout: 30000 });
  await shot('call-reception');
  await back();

  await tab('chat');
  await p.waitForSelector('[data-testid="conversation-row"]', { timeout: 30000 });
  await p.locator('[data-testid="conversation-row"]').first().click();
  await p.waitForSelector('[data-testid="chat-ops"]', { timeout: 30000 });
  await shot('chat-conversation');
  await back();
  await p.locator('[data-testid="svc-menu-top"]:visible, [data-testid="svc-menu"]:visible').first().click();
  await p.waitForSelector('[data-testid="menu-item"]', { timeout: 30000 });
  await shot('chat-menu');
  await back();

  await tab('hp');
  await p.getByRole('button', { name: '編集する' }).first().waitFor({ timeout: 30000 });
  await shot('hp');
  await p.getByRole('button', { name: '編集する' }).first().click();
  await p.waitForSelector('.photo img', { timeout: 30000 });
  await p.waitForTimeout(1200);
  await shot('hp-edit');
  await back();

  await tab('seo');
  await p.waitForSelector('[data-testid="article-row"]', { timeout: 30000 });
  await p.locator('[data-testid="article-row"]').first().click();
  await p.waitForSelector('[data-testid="article"]', { timeout: 30000 });
  await shot('seo-article');
  await back();

  await tab('home');
  await p.click('[data-testid="home-plans"]');
  await p.waitForFunction(() => /¥[\d,]+/.test(document.body.innerText), null, { timeout: 30000 });
  await p.evaluate(() => window.scrollTo(0, 0));
  await shot('plans');

  if (errors.length) throw new Error('画面の誤り：' + errors.join(' / '));
  await ctx.close();
}
await b.close();
console.log('撮りました：', OUT);
