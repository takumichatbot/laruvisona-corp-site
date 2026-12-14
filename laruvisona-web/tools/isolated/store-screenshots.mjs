// ストアの掲載用の画面を、隔離環境の同梱画面（ブラウザ）から撮る（2026-12-02）。
// 見本の会社・見本の受付だけを使う（実在の会社・人の情報は使わない）。撮り終えたら、使ったサイトと受付を元に戻す。
// 同梱画面は「接続先」の表示なし（VITE_ENV_LABEL を空）で debug-local にビルドし、vite preview で出しておくこと。
//   APP=http://127.0.0.1:5173 API=http://127.0.0.1:3320 GW=http://127.0.0.1:54321 SB_SERVICE_KEY=… SB_ANON_KEY=… OUTPUT_DIR=… node tools/isolated/store-screenshots.mjs
// 大きさ（ストアの決まり。2026-12 時点）：
//   iPhone 6.9 インチ 1320×2868（440×956 の 3 倍）・iPad 13 インチ 2064×2752（1032×1376 の 2 倍）・Android の電話 1080×1920（360×640 の 3 倍）
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require(process.cwd() + '/node_modules/sharp');
const APP = process.env.APP || 'http://127.0.0.1:5173', API = process.env.API || 'http://127.0.0.1:3320', GW = process.env.GW || 'http://127.0.0.1:54321';
for (const u of [APP, API, GW]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(u)) throw Error('local only');
const SERVICE = process.env.SB_SERVICE_KEY, ANON = process.env.SB_ANON_KEY;
const out = process.env.OUTPUT_DIR || '/tmp/store-screenshots'; fs.mkdirSync(out, { recursive: true });
const SITE_A = '11111111-1111-4111-8111-aaaaaaaaaaaa', SITE_A2 = '33333333-3333-4333-8333-aaaaaaaaaaa2';
const rest = async (path, init = {}) => (await fetch(`${GW}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers || {}) } })).json();
const tok = (await (await fetch(`${GW}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'user-a@local.test', password: 'Local-Pass-a-2026' }) })).json()).access_token;

// 見本の写真（家の絵。この場で作る）
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd3f5"/><stop offset="1" stop-color="#e8f5fd"/></linearGradient></defs>
  <rect width="1200" height="800" fill="url(#sky)"/><rect y="600" width="1200" height="200" fill="#9cc98a"/>
  <polygon points="330,380 600,190 870,380" fill="#8b5a3c"/><rect x="380" y="380" width="440" height="260" fill="#f3e9d8"/>
  <rect x="440" y="440" width="110" height="90" fill="#bfe0f2" stroke="#8b5a3c" stroke-width="8"/><rect x="650" y="440" width="110" height="90" fill="#bfe0f2" stroke="#8b5a3c" stroke-width="8"/>
  <rect x="560" y="520" width="80" height="120" fill="#8b5a3c"/>
  <circle cx="1000" cy="470" r="110" fill="#5f9e58"/><rect x="985" y="560" width="30" height="80" fill="#7a5233"/>
  <circle cx="190" cy="500" r="80" fill="#6aa862"/><rect x="178" y="560" width="24" height="70" fill="#7a5233"/></svg>`;
const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer();
const form = new FormData(); form.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'sample-house.jpg');
const uploaded = await (await fetch(`${API}/api/images/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: form })).json();
if (!uploaded.url) throw Error('見本の写真を上げられませんでした');

// 見本のサイト（撮り終えたら元に戻す）
const before = await rest(`sites?id=in.(${SITE_A},${SITE_A2})&select=id,name,blocks_json,published,published_html`);
const sample = (heading, sub, text, img) => ({ v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', seo: { title: '', description: '' }, blocks: [
  { id: 'b-hero', type: 'hero', data: { heading, subheading: sub, bgImage: img, bgImageAlt: img ? '木の家の外観（見本）' : '', ctaText: 'ご相談・見学の予約', ctaLink: '#booking' } },
  { id: 'b-about', type: 'paragraph', data: { text } }] }] });
await rest(`sites?id=eq.${SITE_A}`, { method: 'PATCH', body: JSON.stringify({ name: 'さくら工務店（見本）', published: true,
  blocks_json: sample('さくら工務店', '木の家の新築・リフォーム', '地域の気候に合わせた家づくりと、住まいの手入れのご相談を承っています。', uploaded.url) }) });
await rest(`sites?id=eq.${SITE_A2}`, { method: 'PATCH', body: JSON.stringify({ name: 'さくらリフォーム相談室（見本）', published: false,
  blocks_json: sample('さくらリフォーム相談室', '水まわり・外壁の小さな工事から', '現地を見てから、無理のない工事の進め方をご提案します。', '') }) });
const now = Date.now();
const contacts = await rest('contacts', { method: 'POST', body: JSON.stringify([
  { site_id: SITE_A, type: 'booking', name: '山田 太郎（見本）', email: 'sample1@example.invalid', message: '見学の予約', created_at: new Date(now - 2 * 3600e3).toISOString() },
  { site_id: SITE_A, type: 'contact', name: '佐藤 花子（見本）', email: 'sample2@example.invalid', message: '外壁の相談', created_at: new Date(now - 26 * 3600e3).toISOString() },
  { site_id: SITE_A, type: 'contact', name: '鈴木 一郎（見本）', email: 'sample3@example.invalid', message: '見積もりの依頼', created_at: new Date(now - 74 * 3600e3).toISOString() },
]) });

const PROFILES = [
  { name: 'iphone-6.9', viewport: { width: 440, height: 956 }, scale: 3 },
  { name: 'ipad-13', viewport: { width: 1032, height: 1376 }, scale: 2 },
  { name: 'android-phone', viewport: { width: 360, height: 640 }, scale: 3 },
];
const b = await chromium.launch();
const made = [];
try {
  for (const prof of PROFILES) {
    const ctx = await b.newContext({ viewport: prof.viewport, deviceScaleFactor: prof.scale, isMobile: prof.name !== 'ipad-13', hasTouch: true, locale: 'ja-JP' });
    const p = await ctx.newPage();
    const shot = async (n) => { const f = `${out}/${prof.name}-${n}.png`; await p.waitForTimeout(600); await p.screenshot({ path: f }); made.push(f); };
    await p.goto(`${APP}/`);
    await p.waitForSelector('#email');
    await p.fill('#email', 'user-a@local.test'); await p.fill('#password', 'Local-Pass-a-2026'); await p.click('button[type=submit]');
    await p.waitForSelector('[data-testid="home"]');   // ログインのあとはホーム（2026-12-14：LARU の形）
    await shot('1-home');
    await p.click(`[data-site="${SITE_A}"]`); await p.waitForSelector('[data-testid="save-status"]');
    await p.locator('[data-block="b-hero"] img').first().waitFor({ timeout: 10000 }).catch(() => {});
    await shot('2-edit');
    await p.click('[data-testid="preview"]'); await p.waitForSelector('[data-testid="preview-frame"]'); await p.waitForTimeout(1500);
    await shot('3-preview');
    await p.goto(`${APP}/?open=${encodeURIComponent(`/laruHP/contacts?site=${SITE_A}`)}`);
    await p.waitForSelector('[data-testid="contacts"]');
    await shot('4-contacts');
    // アカウントと契約の画面は撮らない（ブラウザでは「通知は使えません」の案内と、試験用のメールアドレスが出るため）
    await ctx.close();
  }
} finally {
  await b.close();
  for (const row of before) await rest(`sites?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ name: row.name, blocks_json: row.blocks_json, published: row.published, published_html: row.published_html }) });
  if (Array.isArray(contacts)) for (const c of contacts) await rest(`contacts?id=eq.${c.id}`, { method: 'DELETE' });
}
// ストアは透明のない画像（Google Play は 24 ビットの PNG か JPEG）。撮った画像を透明なしに揃え、大きさを確かめる
for (const f of made) {
  const buf = await sharp(f).flatten({ background: '#ffffff' }).removeAlpha().png().toBuffer();
  fs.writeFileSync(f, buf);
  const m = await sharp(f).metadata();
  console.log(`${f.split('/').pop()} ${m.width}×${m.height} channels=${m.channels}`);
}
