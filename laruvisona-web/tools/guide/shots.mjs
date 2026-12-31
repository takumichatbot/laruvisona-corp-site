#!/usr/bin/env node
/*
  「使い方」（laruhp.com/help）の写真を撮る。隔離環境（127.0.0.1）だけ。2026-12-31
    node --import ./tests/_resolve-ts.mjs tools/guide/seed.mjs   （先に、見本を置く）
    node tools/guide/shots.mjs --out public/images/help [--only edit/]
  ・手順のとおりに本当に押してから撮る。押す所は、だいだい色の枠で囲む
  ・画面の言葉やボタンが変わると、ここで止まる＝使い方の文（lib/help/topics.ts）も直す合図
  ・1 つの所から 2 枚：全体（<名前>.webp）と、スマートフォンで見る人のための、押す所のまわりだけ（<名前>-s.webp）。大きさは lib/help/shots.json に書く（写真が出る前に、場所を空けておくため）
*/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mintInternalToken } from '../isolated/v2/token-bridge.mjs';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), req = createRequire(path.join(ROOT, 'package.json'));
const { chromium } = req('playwright'), sharp = req('sharp');
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), API = opt('api', 'http://127.0.0.1:3330'), PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const OUT = path.resolve(opt('out', path.join(ROOT, 'public/images/help'))), ONLY = opt('only', '');
const SIZES = path.join(opt('out', '') ? OUT : path.join(ROOT, 'lib/help'), 'shots.json'), sizes = fs.existsSync(SIZES) ? JSON.parse(fs.readFileSync(SIZES, 'utf8')) : {};
for (const u of [API, PGRST]) if (new URL(u).hostname !== '127.0.0.1') throw new Error('127.0.0.1 だけ');
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, init = {}) => { const r = await fetch(PGRST + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const site = (await svc('/sites?company_public_id=eq.cmp_test&slug=eq.kissa-yohaku&select=id,slug,blocks_json,settings_json'))[0];
if (!site) throw new Error('見本がありません（tools/guide/seed.mjs を先に）');

const W = 1240, H = 800, b = await chromium.launch({ args: ['--lang=ja'], env: { ...process.env, LANG: 'ja_JP.UTF-8', LANGUAGE: 'ja' } }), ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
await ctx.route((u) => !['127.0.0.1', 'localhost'].includes(u.hostname), (r) => r.abort());
// 会社の名前は、見本のお店の名前で出す（偽物の larubot の名前「見本の会社」のままだと、読む人が迷う）
await ctx.route((u) => u.hostname === '127.0.0.1' && u.pathname.startsWith('/api/') && (!u.pathname.startsWith('/api/laru/auth/') || u.pathname === '/api/laru/auth/companies'), async (r) => {
  if (r.request().method() !== 'GET') return r.continue();
  // つなぎ先の無い環境だけで出る「確認できませんでした」「まだ使えません」は、写真に入れない（ふだんのお客さまの画面に合わせる）
  const at = new URL(r.request().url()).pathname, usual = at.endsWith('/seo-status') ? { linked: false } : at.endsWith('/shop/payments') ? { available: true, connected: true, ready: true } : null;
  if (usual) return r.fulfill({ json: usual });
  const res = await r.fetch().catch(() => null); if (!res) return r.abort().catch(() => {});
  if (!(res.headers()['content-type'] || '').includes('json')) return r.fulfill({ response: res });
  const t = (await res.text()).replaceAll('見本の会社B', '余白の豆店').replaceAll('見本の会社C', '余白の菓子店').replaceAll('見本の会社', '喫茶 余白').replaceAll('http://127.0.0.1:3330', 'https://laruvisona.jp');
  return r.fulfill({ response: res, body: t });
});
await ctx.addInitScript(() => { try { localStorage.setItem('laruhp_tour_done', new Date().toISOString()); } catch {} });
const p = await ctx.newPage(); p.setDefaultTimeout(30000); p.on('dialog', (d) => d.accept());
await p.goto(`${API}/api/laru/auth/login?next=/laruHP/dashboard`); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101');
await Promise.all([p.waitForURL((u) => u.pathname.startsWith('/laruHP/'), { timeout: 90000 }), p.click('#submit')]);
await p.evaluate(async () => { await fetch('/api/laru/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: 'cmp_test' }) }); });

const settle = async (ms = 700) => { await p.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(ms); };
const go = async (to, wait) => { await p.goto(`${API}/laruHP/${to}`, { waitUntil: 'load' }); if (wait) await wait.waitFor(); await settle(); };
const btn = (name, o = {}) => p.getByRole('button', { name, exact: typeof name === 'string', ...o });
/** 押す所を囲んで撮る。at：囲む所（無ければ囲まない）。box：写す範囲（at を真ん中に w × h。または { x, y, w, h }） */
const save = async (name, clip) => {
  const png = await p.screenshot({ clip, animations: 'disabled', caret: 'hide' }), to = path.join(OUT, `${name}.webp`); fs.mkdirSync(path.dirname(to), { recursive: true });
  let q = 84, out; do { out = await sharp(png).resize({ width: Math.min(1440, clip.width * 2) }).webp({ quality: q, effort: 6 }).toBuffer({ resolveWithObject: true }); q -= 6; } while (out.data.length > 150_000 && q > 40);
  fs.writeFileSync(to, out.data); return [out.info.width, out.info.height, Math.round(out.data.length / 1024)];
};
const take = async (name, { at, pad = 7, w = 900, h = 560, x, y, dx = 0, dy = 0, sw = 560, sh = 400 } = {}) => {
  let clip = { x: x ?? 0, y: y ?? 0, width: w, height: h }, ring = null;
  // 画面に出る URL は、本番の形で写す
  await p.evaluate(() => { const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w2.nextNode(); n; n = w2.nextNode()) if (n.data.includes('127.0.0.1:3330')) n.data = n.data.replaceAll('127.0.0.1:3330', 'laruvisona.jp'); });
  if (at) {
    const r = ring = await at.boundingBox(); if (!r) throw new Error('囲む所が、画面に無い');
    await p.evaluate(([l, t, ww, hh]) => {
      const e = document.createElement('div'); e.id = 'guide-ring';
      e.style.cssText = `position:fixed;z-index:2147483647;left:${l}px;top:${t}px;width:${ww}px;height:${hh}px;border:3px solid #f0562b;border-radius:12px;box-shadow:0 0 0 2px #fff,0 0 0 7px rgba(240,86,43,.25);pointer-events:none`;
      document.body.append(e);
    }, [r.x - pad, r.y - pad, r.width + pad * 2, r.height + pad * 2]);
    if (x === undefined) clip.x = r.x + r.width / 2 - w / 2 + dx; if (y === undefined) clip.y = r.y + r.height / 2 - h / 2 + dy;
  }
  clip.x = Math.round(Math.max(0, Math.min(W - w, clip.x))); clip.y = Math.round(Math.max(0, Math.min(H - h, clip.y)));
  const [aw, ah, kb] = await save(name, clip); let small = null;
  if (ring) {
    // 押す所を真ん中に。はみ出すほど大きい所は、その大きさに合わせる
    const cw = Math.round(Math.min(w, Math.max(sw, ring.width + 60))), ch = Math.round(Math.min(h, Math.max(sh, Math.min(ring.height + 60, cw * 1.2))));
    small = await save(`${name}-s`, { x: Math.round(Math.max(clip.x, Math.min(clip.x + w - cw, ring.x + ring.width / 2 - cw / 2))), y: Math.round(Math.max(clip.y, Math.min(clip.y + h - ch, ring.y + ring.height / 2 - ch / 2))), width: cw, height: ch });
  }
  sizes[name] = [aw, ah, ...(small ? small.slice(0, 2) : [])]; await p.evaluate(() => document.getElementById('guide-ring')?.remove());
  return `${kb}KB${small ? `・スマホ ${small[2]}KB` : ''}`;
};
const studio = async () => { await go(`studio?siteId=${site.id}`, p.locator('.se-canvas iframe').first()); await p.waitForTimeout(1500); };
const face = () => p.frameLocator('.se-canvas iframe').first();
const reset = () => svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: site.blocks_json, settings_json: site.settings_json }) });

const SHOTS = {
  'start/start-1': async () => {
    await go('studio', p.locator('main[data-ready="true"]')); await p.getByRole('button', { name: /飲食/ }).first().click().catch(() => {});
    const name = p.getByLabel(/お店・会社の名前/); await name.fill('喫茶 余白'); await p.waitForTimeout(1500); return take('start/start-1', { at: name, w: W, h: 760, x: 0, y: 40 });
  },
  'start/start-2': async () => { await btn('雰囲気を選ぶ').click(); await p.waitForTimeout(1800); const o = p.locator('.ls-mood-options button').nth(2); await o.click(); await p.waitForTimeout(1500); return take('start/start-2', { at: o, w: W, h: 760, x: 0, y: 40 }); },
  'start/fill-1': async () => { await btn('この見せ方で編集する').click(); await p.locator('.se-canvas iframe').first().waitFor(); await settle(2500); return take('start/fill-1', { at: p.locator('[data-open-fill]'), w: 1000, h: 640, x: W - 1000, y: 0 }); },

  'edit/text-1': async () => { await studio(); await face().locator('h1').first().click(); await p.waitForTimeout(900); const f = p.locator('.se-settings-body [data-field-key="heading"]').first(); return take('edit/text-1', { at: f, w: 1000, h: 640, x: W - 1000, y: 56 }); },
  'edit/photo-1': async () => { await p.locator('.se-settings-body').getByText('写真を選んで差し替える').first().evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); return take('edit/photo-1', { at: p.locator('.se-settings-body').getByText('写真を選んで差し替える').first(), w: 1000, h: 640, x: W - 1000, dy: -60 }); },
  'edit/blocks-1': async () => { const add = btn('節を足す'); await add.scrollIntoViewIfNeeded(); await add.click(); await p.waitForTimeout(300); await add.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); return take('edit/blocks-1', { at: add, w: 860, h: 600, x: 0, y: 200 }); },
  'edit/pages-1': async () => { await studio(); await btn('ページを足す').click(); await p.waitForTimeout(300); const n = p.getByLabel('ページの名前'); await n.fill('貸し切り'); await p.waitForTimeout(400); await btn('足す').evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); return take('edit/pages-1', { at: btn('足す'), w: 860, h: 600, x: 0, dy: -60 }); },
  'edit/look-1': async () => { await studio(); await btn('サイト全体').click(); await p.waitForTimeout(700); const t = p.locator('.se-settings-body').getByText('雰囲気を選び直す').first(); await t.evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.waitForTimeout(500); return take('edit/look-1', { at: p.getByRole('group', { name: '雰囲気を選び直す' }), pad: 3, w: 1000, h: 640, x: W - 1000, y: 100 }); },

  'publish/publish-1': async () => { await studio(); const r = p.locator('.se-header-actions').getByRole('button', { name: '公開の準備' }); await r.click(); await p.waitForTimeout(900); return take('publish/publish-1', { at: r, w: 1000, h: 640, x: W - 1000, y: 0 }); },
  'publish/again-1': async () => { const s = JSON.parse(JSON.stringify(site.blocks_json).replace('席が九つの、喫茶店です。', '席が九つの、小さな喫茶店です。')); await svc(`/sites?id=eq.${site.id}`, { method: 'PATCH', body: JSON.stringify({ blocks_json: s }) }); await go('dashboard', p.getByTestId('home-changed')); const at = p.getByTestId('home-changed').getByRole('button', { name: '公開し直す' }); const r = await take('publish/again-1', { at, w: 1000, h: 620, x: W - 1000, y: 0 }); await reset(); return r; },
  'publish/url-1': async () => { await go('dashboard', p.getByTestId('site-home')); return take('publish/url-1', { at: btn(/URL を(決める|変える)/), w: 1000, h: 560, x: W - 1000, y: 60 }); },
  'publish/back-1': async () => { const h = p.getByRole('button', { name: /保存の履歴/ }); await h.click(); const one = btn('この内容に戻す').first(); await one.waitFor(); await one.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(500); return take('publish/back-1', { at: one, w: 1000, h: 560, x: W - 1000 }); },

  'domain/domain-1': async () => { await go('settings?tab=domain', p.getByPlaceholder('example.com')); const i = p.getByPlaceholder('example.com'); await i.fill('kissa-yohaku.example'); await i.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); return take('domain/domain-1', { at: btn('追加'), w: 1000, h: 600, x: W - 1000 }); },

  'contacts/reply-1': async () => { await go('contacts', p.locator('[data-contact-id]').first()); await p.locator('[data-contact-id]').first().locator('button').first().click(); await settle(400); const t = p.getByRole('textbox', { name: '返信の文' }); await t.fill('ご連絡ありがとうございます。\n土曜日の 14 時から、窓のそばのお席を 2 名さまでご用意しました。\nお気をつけてお越しください。'); await p.waitForTimeout(300); const send = p.getByRole('button', { name: /へ送る$/ }); await send.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); return take('contacts/reply-1', { at: send, w: 1000, h: 660, x: W - 1000, dy: -120 }); },
  'contacts/template-1': async () => { await btn('この文を定型文にする').click(); await p.waitForTimeout(200); await p.getByRole('textbox', { name: '定型文の名前' }).fill('窓のそばの席'); await p.waitForTimeout(300); return take('contacts/template-1', { at: p.getByRole('textbox', { name: '定型文の名前' }), w: 860, h: 520 }); },
  'contacts/fields-1': async () => { await go(`studio?siteId=${site.id}`, p.locator('.se-canvas iframe').first()); await p.waitForTimeout(1200); await p.locator('.se-blocks').getByRole('button', { name: /席と取り置き/ }).first().click(); await p.waitForTimeout(700); await p.locator('.se-blocks').getByText('お問い合わせ', { exact: true }).first().click(); await p.waitForTimeout(900); const f = p.locator('.se-settings-body [data-field-key="items"]').getByText('1件目', { exact: true }).first().locator('xpath=ancestor::div[2]'); await f.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); return take('contacts/fields-1', { at: f, w: 1000, h: 640, x: W - 1000, y: 100 }); },

  'booking/booking-1': async () => { await go(`booking/schedule?siteId=${site.id}`, btn('順番に設定する').or(p.getByRole('link', { name: '順番に設定する' }))); return take('booking/booking-1', { at: btn('順番に設定する').or(p.getByRole('link', { name: '順番に設定する' })).first(), w: 1000, h: 560, x: W - 1000, y: 0 }); },

  'blog/write-1': async () => { await go(`blog?siteId=${site.id}`, btn('記事を書く').first()); await btn('記事を書く').first().click(); await settle(500); await p.getByPlaceholder(/題|タイトル/).first().fill('雨の日は、窓のそばから埋まります'); await p.getByPlaceholder('ここに書く').or(p.locator('[data-placeholder="ここに書く"]')).or(p.locator('[contenteditable]')).first().click(); await p.keyboard.type('雨の日は、窓のそばの席から埋まっていきます。'); await p.keyboard.press('Enter'); await p.keyboard.type('傘の入る音だけがして、店の中は、いつもより静かです。'); await p.waitForTimeout(500); return take('blog/write-1', { at: btn('公開する').first(), w: 1000, h: 600, x: W - 1000, y: 0 }); },
  'blog/day-1': async () => { await go(`calendar?siteId=${site.id}`, p.locator('input[type="date"]').first()); const i = p.locator('input[type="date"]').first(); return take('blog/day-1', { at: i, w: 1000, h: 640, x: W - 1000 }); },

  // アフィリエイト：お店とは別のサイトを、画面のとおりに作る（終わりに消す。サイトが 2 つあると、ホームは一覧になるので、ここだけで使う）
  'blog/affiliate-1': async () => {
    await go('affiliate?make=1', p.getByRole('dialog')); await p.getByLabel('何の話を書きますか').fill('一人暮らしの台所道具'); await p.getByLabel('だれに向けて書きますか（省略可）').fill('はじめて一人暮らしをする人'); await p.getByLabel('サイトの名前').fill('ひとりの台所');
    await btn('この内容で作る').click(); await p.getByText('いま、ここ').first().waitFor(); await p.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {}); await p.waitForTimeout(7000);
    return take('blog/affiliate-1', { at: btn('使ってみた話を、記事にする').first(), w: 1000, h: 660, x: W - 1000, y: 60 });
  },
  'blog/auto-1': async () => { const a = btn('動き方を決める'); await a.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); const r = await take('blog/auto-1', { at: a, w: 1000, h: 520, x: W - 1000, dy: 90 }); await svc(`/sites?company_public_id=eq.cmp_test&id=neq.${site.id}`, { method: 'DELETE' }); return r; },

  'seo/info-1': async () => { await go(`seo?siteId=${site.id}`, p.getByText('項目のうち').first()); await p.waitForTimeout(500); return take('seo/info-1', { at: p.getByText('項目のうち').first().locator('xpath=ancestor::div[2]'), w: 1000, h: 660, x: W - 1000, y: 90 }); },

  'mail/collect-1': async () => { await go(`newsletter?siteId=${site.id}`, btn('メールを書く')); await p.getByRole('tab', { name: /登録者/ }).or(p.getByRole('button', { name: /^登録者/ })).first().click(); await p.waitForTimeout(300); return take('mail/collect-1', { at: btn('登録者を足す'), w: 1000, h: 580, x: W - 1000, y: 60 }); },
  'mail/send-1': async () => { await btn('メールを書く').click(); const w = p.getByRole('dialog'); await w.waitFor(); await w.locator('input[type="text"], input:not([type])').first().fill('1 月の一種類は、グアテマラです'); await w.locator('textarea').first().fill('1 月は、グアテマラの豆を中深煎りにしています。\n4 日から、お店でお出しします。'); await p.waitForTimeout(300); return take('mail/send-1', { at: btn('自分だけに 1 通送る'), w: 1000, h: 700, x: 120, y: 60 }); },
  'mail/auto-1': async () => { await go(`sequences?siteId=${site.id}`, p.getByText('よく使う形から作る').first()); const t = p.getByText('来店のお礼と、次のご案内').first().locator('xpath=ancestor::button[1]'); return take('mail/auto-1', { at: t, w: 1000, h: 620, x: W - 1000 }); },

  'improve/visits-1': async () => { await go(`analytics?siteId=${site.id}`, p.getByText('電話・LINE・地図が押された数')); await p.waitForTimeout(700); return take('improve/visits-1', { w: 1000, h: 740, x: W - 1000, y: 60 }); },
  'improve/heat-1': async () => { await go(`heatmap?siteId=${site.id}`, p.getByTestId('heat-parts').locator('ol li').first()); await p.waitForTimeout(1500); return take('improve/heat-1', { w: 1000, h: 740, x: W - 1000, y: 60 }); },
  'improve/ab-1': async () => { await go(`ab-test?site=${site.id}`, p.getByText('比べたい所を選ぶ')); return take('improve/ab-1', { at: btn('B 案を作る').first(), w: 1000, h: 640, x: W - 1000, y: 60 }); },

  'shop/sell-1': async () => { await go(`shop?siteId=${site.id}`, btn(/商品・サービスを足す/)); await p.waitForTimeout(500); const a = btn(/商品・サービスを足す/); await a.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); return take('shop/sell-1', { at: a, w: 1000, h: 660, x: W - 1000, dy: 150 }); },
  'plan/choose-1': async () => { await go('dashboard', p.getByTestId('site-home')); const c = btn(/プランを変える|初月無料で始める/).or(p.getByRole('link', { name: /プランを変える|初月無料で始める/ })).first(); await c.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); return take('plan/choose-1', { at: c, w: 1000, h: 520, x: W - 1000 }); },
  'team/switch-1': async () => { await go('settings', p.getByText('会社の切り替え').first()); const o = btn(/余白の豆店/).or(p.getByText('余白の豆店').first().locator('xpath=ancestor::*[self::button or self::li or self::div][2]')).first(); await o.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); return take('team/switch-1', { at: o, w: 860, h: 520 }); },
};

/** ヒートマップの分：本物のページを開いて押し、記録する */
async function pressPublicPage() {
  await svc(`/heatmap_events?site_id=eq.${site.id}&event_type=eq.click&path=not.like.act:*`, { method: 'DELETE' }); await svc(`/heatmap_events?site_id=eq.${site.id}&event_type=eq.scroll`, { method: 'DELETE' });
  for (const [w, h, times] of [[390, 844, 6], [1280, 800, 3]]) for (let i = 0; i < times; i++) {
    const q = await b.newContext({ viewport: { width: w, height: h }, locale: 'ja-JP' }), v = await q.newPage(); await q.route((u) => !['127.0.0.1', 'localhost'].includes(u.hostname), (r) => r.abort());
    await v.goto(`${API}/hp/${site.slug}`, { waitUntil: 'load' }); await v.waitForTimeout(700); await v.evaluate(() => window.addEventListener('click', (e) => e.preventDefault()));
    const links = v.locator('.lhp-hero a, section a[href], section button'), n = await links.count();
    for (const k of [0, 0, 0, 1, 2, i % Math.max(1, n), 3]) if (k < n) { const l = links.nth(k); await l.scrollIntoViewIfNeeded().catch(() => {}); await l.click({ timeout: 2500, force: true }).catch(() => {}); }
    await v.evaluate((f) => window.scrollTo(0, document.documentElement.scrollHeight * f), [0.3, 0.6, 1, 0.5, 1, 0.8][i]); await v.waitForTimeout(200); await v.goto('about:blank'); await v.waitForTimeout(300); await q.close();
  }
  console.log('押された記録', (await svc(`/heatmap_events?site_id=eq.${site.id}&select=event_type`)).length);
}

let ng = 0; const list = Object.entries(SHOTS).filter(([n]) => n.includes(ONLY));
if (list.some(([n]) => n === 'improve/heat-1')) await pressPublicPage();
for (const [name, run] of list) { try { console.log('撮った', name, await run()); } catch (e) { ng++; console.log('NG', name, String(e.message).split('\n').slice(0, 3).join(' ').slice(0, 260)); await p.screenshot({ path: `/tmp/guide-ng-${name.replace('/', '-')}.png` }).catch(() => {}); } }
await reset(); await svc(`/sites?company_public_id=eq.cmp_test&id=neq.${site.id}`, { method: 'DELETE' });
fs.writeFileSync(SIZES, `${JSON.stringify(Object.fromEntries(Object.keys(SHOTS).filter((k) => sizes[k]).map((k) => [k, sizes[k]])), null, 1).replace(/\[\s+/g, '[').replace(/,\s+(?=\d)/g, ', ').replace(/\s+\]/g, ']')}\n`);
await b.close(); console.log(ng ? `NG ${ng}` : `OK ${list.length}`); process.exit(ng ? 1 : 0);
