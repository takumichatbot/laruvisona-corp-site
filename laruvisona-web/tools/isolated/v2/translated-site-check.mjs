#!/usr/bin/env node
/*
  隔離環境 v2：訳したページ（?lang=en・zh・ko）で、部品があとから出す言葉も、その言葉になるか。2026-12-27
  問い合わせ・予約（申し込み・カレンダー・担当者つき）・商品・メールの登録・会員限定・ポップアップ・Cookie のお知らせを 1 つのサイトに置いて公開し、
  偽物の Claude で訳す（訳は「[English] もとの文」）→ お客さまの目線（本物のブラウザ）で、開く・空で送る・送る・予約する。
  日本語が残っていれば、その文を出す。日本語のページは、何も変わらないことも見る。
    LARUHP_V2_FAKE_ANTHROPIC=1 で api-start → node tools/isolated/v2/translated-site-check.mjs
  本番には一切つながない。写真は OUT（既定：/tmp/laru-translated）
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { mintToken, subFor } from './fake-larubot.mjs';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const STATE = process.env.LARUHP_ISOLATED_V2_STATE, API = 'http://127.0.0.1:3330', PG = 'http://127.0.0.1:55443', OUT = process.env.OUT ?? '/tmp/laru-translated';
fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, method = 'GET', body) => { const r = await fetch(PG + p, { method, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation,resolution=merge-duplicates' }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const RUN = crypto.randomBytes(3).toString('hex'), CO = `cmp_tr_${RUN}`, UID = 700_000 + (parseInt(RUN, 16) % 90_000);   // 人も毎回替える（AI の 1 時間の回数に当たらないように）
const token = mintToken(STATE, { lbUid: UID, email: `u${UID}@example.com`, cid: CO, perm: 'admin' });
const api = async (p, method, body) => { const r = await fetch(API + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-laru-cid': CO }, body: JSON.stringify(body ?? {}) }); const j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${p} ${r.status} ${JSON.stringify(j)?.slice(0, 300)}`); return j; };
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : `　${extra}`)); if (!cond) fails.push(name); };

const X = 'https://laruvisona.jp/studio/placeholders/general.webp';
const blocks = [
  ['hero', { heading: '川沿いの小さな宿', subheading: '静かな朝をどうぞ', ctaText: '予約する', ctaLink: '#booking' }], ['gallery', { heading: '館内の写真', images: [{ url: X, alt: '客室' }, { url: X, alt: '庭' }], items: [{ url: X, alt: '客室' }] }],
  ['before-after', { heading: '改装の前と後', before: X, after: X, beforeImage: X, afterImage: X, beforeUrl: X, afterUrl: X }], ['news', { heading: 'お知らせ' }], ['shop-grid', { heading: 'おみやげ' }],
  ['newsletter', { heading: '季節のお便り', buttonText: '受け取る' }], ['member-gate', { heading: '会員の方へ', content: '朝食のレシピ' }],
  ['booking', { heading: 'ご予約', subtext: 'お日にちをお選びください', mode: 'simple', services: ['和室', '洋室'], buttonText: '宿泊を申し込む' }], ['contact', { heading: 'お問い合わせ', buttonText: '宿に聞く', showPhone: true, showCompany: true }],
].map(([type, data], i) => ({ id: `b${i}`, type, data }));
const settings = {
  gaTrackingId: 'G-TEST12345', popups: [{ id: 'pop1', enabled: true, title: '冬の割引', body: '平日は一割引きです', buttonText: '割引を見る', buttonUrl: '#booking', trigger: 'timer', triggerValue: 1, maxShows: 0, hideForDays: 0 }],
  products: [{ id: 'p1', name: '手ぬぐい', description: '宿の柄です', price: 1200, images: [], stock: 3, active: true, category: '雑貨', variantLabel: '色', variants: [{ id: 'v1', name: '藍色', priceDelta: 0, stock: 2 }, { id: 'v2', name: '朱色', priceDelta: 100, stock: 1 }] }],
};
await svc('/rpc/laruhp_ensure_profile', 'POST', { p_id: subFor(UID), p_larubot_user_id: UID, p_email: `u${UID}@example.com`, p_company_public_id: CO });
await svc('/laruhp_company_plans', 'POST', [{ cid: CO, plan: 'hp-bot-seo', subscription_status: 'active', billing_sub: subFor(UID) }]);
const { site } = await svc('/rpc/laruhp_create_site', 'POST', { p_company: CO, p_user: subFor(UID), p_limit: 5, p_name: '川沿いの宿', p_slug: `tr-${RUN}`, p_industry: 'hotel', p_seo: { title: '川沿いの小さな宿', description: '静かな朝' }, p_settings: settings,
  p_blocks: { v: 2, pages: [{ id: 'p1', name: 'トップ', path: '/', seo: { title: '川沿いの小さな宿', description: '静かな朝', keywords: '', ogImage: '' }, blocks }] } });
const week = Array.from({ length: 7 }, () => [{ start: 600, end: 1140 }]);
await svc('/hp_booking_calendars', 'POST', { site_id: site.id, config: { enabled: true, paymentMode: 'onsite', weekly: week, daysOff: [], staff: [{ id: 's1', name: '女将', weekly: week, daysOff: [] }], resources: [], services: [{ id: 'sv', name: '館内の見学', duration: 30, buffer: 0, price: 0, staffIds: ['s1'], resourceIds: [] }, { id: 'sw', name: '貸切風呂', duration: 60, buffer: 0, price: 3300, staffIds: ['s1'], resourceIds: [] }], step: 30, leadMinutes: 60, advanceDays: 60, cancelHours: 24 } });
await api(`/api/sites/${site.id}/publish`, 'POST');
await fetch('http://127.0.0.1:9840/__test', { method: 'POST', body: '{}' });   // 偽物の AI：前の確かめの「断る」などを戻す
for (const l of ['en', 'zh', 'ko']) console.log('   ', l, JSON.stringify(await api('/api/ai/translate', 'POST', { siteId: site.id, targetLocale: l })).slice(0, 80));

// まだ訳していない文の数：全部訳してあれば 0。商品を 1 つ足すと、その分だけ増える（訳していない言葉は出ない）
const leftNow = async () => { const r = await fetch(`${API}/api/ai/translate?siteId=${site.id}`, { headers: { authorization: `Bearer ${token}` } }); return (await r.json()).left; };
ok('全部訳してあるときは 0 件', JSON.stringify(await leftNow()) === JSON.stringify({ en: 0, zh: 0, ko: 0 }), JSON.stringify(await leftNow()));
{ const [now] = await svc(`/sites?id=eq.${site.id}&select=settings_json`); await svc(`/sites?id=eq.${site.id}`, 'PATCH', { settings_json: { ...now.settings_json, products: [...now.settings_json.products, { ...now.settings_json.products[0], id: 'p2', name: '湯呑み', variants: [] }] } });
  const l = await leftNow(); ok('商品を足すと、まだ訳していない文が 1 件', l.en === 1 && l.ko === 1, JSON.stringify(l)); await svc(`/sites?id=eq.${site.id}`, 'PATCH', { settings_json: now.settings_json }); }

const b = await chromium.launch();
const errs = [];
const HOST = `${API}/hp/tr-${RUN}`;   // 開発用のサーバーは、別のドメインでは部品の JS を渡さないので、パスの形で開く
/** 残っている日本語（かな・画面の文と属性）。偽物の訳「[English] …」は、訳してあるとみなす */
const left = (p) => p.evaluate(() => {
  // 中国語のページでは、漢字だけの文は見分けられないので、かなだけを見る
  const JP = document.documentElement.lang.startsWith('zh') ? /[ぁ-んァ-ヶ]/ : /[ぁ-んァ-ヶ一-龠]/, bad = (v) => v && JP.test(v) && !/\[(English|中文（简体）|한국어)\]/.test(v), out = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const e = w.currentNode.parentElement; if (e && !e.closest('[data-lhp-langs]') && !/^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/.test(e.tagName) && bad(w.currentNode.nodeValue)) out.add(`文「${w.currentNode.nodeValue.trim().slice(0, 70)}」`); }
  for (const e of document.body.querySelectorAll('*')) for (const a of ['placeholder', 'aria-label', 'title', 'alt']) if (bad(e.getAttribute(a))) out.add(`${a}「${e.getAttribute(a).slice(0, 60)}」`);
  if (bad(document.title)) out.add(`題「${document.title}」`);
  return [...out];
});
let visitor = 0;
const page = async (viewport = { width: 390, height: 844 }) => { const c = await b.newContext({ viewport, extraHTTPHeaders: { 'x-forwarded-for': `203.0.113.${++visitor}` }, locale: 'en-US', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true, reducedMotion: 'reduce' }); const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message)); return p; };
const nothing = async (p, name) => { const l = await left(p); ok(name, l.length === 0, l.join('・')); };

for (const lang of ['en', 'zh', 'ko']) {
  console.log(`— ${lang}`);
  const p = await page();
  await p.goto(`${HOST}?lang=${lang}`, { waitUntil: 'load' }); await p.waitForTimeout(2500);
  await nothing(p, '開いたとき：日本語が残らない（欄の見本・読み上げの名前・商品・お知らせ・ポップアップ・Cookie のお知らせも）');
  ok('ページの言葉の印（html の lang）', (await p.evaluate(() => document.documentElement.lang)).startsWith(lang));
  ok('ポップアップが、訳した文で出る', /\[/.test(await p.locator('#laruhp-popup-title').innerText().catch(() => ''))); await p.screenshot({ path: `${OUT}/${lang}-1-popup.png` });
  await p.locator('#laruhp-popup-overlay button').click();
  await p.locator('#lhp-cookie-accept').click();
  // 空で送る
  const contact = p.locator('section', { has: p.locator('textarea') }).last(); const send = contact.locator('button').last();
  await send.scrollIntoViewIfNeeded(); await send.click(); await p.waitForTimeout(700); await nothing(p, '問い合わせを空で送ったとき'); await p.screenshot({ path: `${OUT}/${lang}-2-empty.png` });
  const fill = async (scope) => { for (const i of await scope.locator('input:visible:not([name="_hp"]), textarea:visible').all()) { const t = await i.getAttribute('type'); if (t === 'email') await i.fill('guest@example.com'); else if (t === 'tel') await i.fill('0312345678'); else if (t === 'date') await i.fill(new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10)); else if (!t || t === 'text') await i.fill('Taro'); } };
  await fill(contact); await contact.locator('textarea').fill('Do you have parking?'); await send.click(); await p.waitForTimeout(2500); await nothing(p, '問い合わせを送ったとき'); ok('問い合わせが送れて、その言葉でお礼が出る', new RegExp({ en: 'has been sent', zh: '已发送', ko: '전송되었습니다' }[lang]).test(await p.locator('#lhp-form-contact').innerText()), (await p.locator('#lhp-form-contact').innerText()).slice(0, 200)); await p.screenshot({ path: `${OUT}/${lang}-3-sent.png` });
  // 予約の申し込み（サイトの中）
  const booking = p.locator('#booking'); await booking.scrollIntoViewIfNeeded(); await booking.locator('button').last().click(); await p.waitForTimeout(600); await nothing(p, '予約を空で送ったとき');
  for (const x of await booking.locator('select').all()) await x.selectOption({ index: 1 }).catch(() => {});
  await fill(booking); await booking.locator('button').last().click(); await p.waitForTimeout(2500); await nothing(p, '予約を申し込んだとき'); ok('予約の申し込みが送れて、その言葉でお礼が出る', new RegExp({ en: 'received your booking request', zh: '已收到您的预约申请', ko: '예약 요청을 접수' }[lang]).test(await booking.innerText()), (await booking.innerText()).slice(0, 300)); await p.screenshot({ path: `${OUT}/${lang}-3b-requested.png` });
  // メールの登録・商品
  const mail = p.locator('section', { has: p.locator('input[type="email"]') }).filter({ hasNot: p.locator('textarea') }).first(); await mail.locator('input[type="email"]').first().fill('guest@example.com'); await mail.locator('button').last().click(); await p.waitForTimeout(2000); await nothing(p, 'メールの登録・会員の欄を押したとき');
  const cart = p.locator('.lhp-shop-card button').last(); await cart.scrollIntoViewIfNeeded(); await cart.click(); await p.waitForTimeout(600); await nothing(p, '商品をかごに入れたとき'); await p.screenshot({ path: `${OUT}/${lang}-4-cart.png` });

  // 予約のページ（担当者と時間を選ぶ）
  await p.goto(`${HOST}/reserve?lang=${lang}`, { waitUntil: 'load' }); await p.locator('main button').first().waitFor(); await p.waitForTimeout(2500);
  await nothing(p, '予約のページ：開いたとき'); await p.screenshot({ path: `${OUT}/${lang}-5-reserve.png`, fullPage: true });
  await p.locator('main button[aria-pressed]').nth(1).click(); await p.waitForTimeout(2500);
  await p.locator('main input[type="date"]').fill(new Date(Date.now() + 9 * 3600e3 + 4 * 86400e3).toISOString().slice(0, 10)); await p.waitForTimeout(2500);   // キャンセルできる日（24 時間より先）
  const slot = p.locator('main button', { hasText: /^\d+:\d+$/ }).nth(['en', 'zh', 'ko'].indexOf(lang) * 3); await slot.click(); await p.waitForTimeout(400); await nothing(p, '予約のページ：時間を選んだとき');
  await p.locator('main input[autocomplete="name"]').fill('Taro Guest'); await p.locator('main input[type="email"]').fill('guest@example.com');
  await p.locator('aside button').first().click(); await p.locator('main h2').first().waitFor(); await p.waitForTimeout(3500); await nothing(p, '予約のページ：確定したとき'); await p.screenshot({ path: `${OUT}/${lang}-6-booked.png`, fullPage: true });
  ok('予約のあとの URL に、言葉が残る', p.url().includes(`lang=${lang}`), p.url());
  await p.locator('main button', { hasText: /cancel|取消|취소/i }).first().click(); await p.waitForTimeout(500); await nothing(p, '予約のページ：キャンセルの確かめ');
  await p.locator('main [role="group"] button').first().click(); await p.waitForTimeout(3500); await nothing(p, '予約のページ：キャンセルしたとき');
  // 言葉の無い URL に戻ってきたとき（支払いのあとなど）
  await p.goto(`${HOST}/reserve`, { waitUntil: 'load' }); await p.waitForTimeout(3000); ok('言葉の無い URL で戻ってきても、見ていた言葉に戻る', p.url().includes(`lang=${lang}`), p.url());
  await p.goto(`${HOST}/shop?lang=${lang}`, { waitUntil: 'load' }); await p.waitForTimeout(1500); await nothing(p, 'ショップのページ'); await p.screenshot({ path: `${OUT}/${lang}-7-shop.png`, fullPage: true });
  await p.context().close();
}
console.log('— 日本語のページ');
{
  const p = await page(); await p.goto(HOST, { waitUntil: 'load' }); await p.waitForTimeout(2500);
  const t = await p.locator('body').innerText();
  const pill = p.locator('[data-lhp-lang-offer]'); await p.locator('#laruhp-popup-overlay button').click(); await p.locator('#lhp-cookie-accept').click();
  ok('ブラウザの言葉が英語の人には、英語のページがあることを小さく出す', (await pill.innerText().catch(() => '')).includes('View this page in English')); await p.screenshot({ path: `${OUT}/ja-1-offer.png` });
  await pill.locator('a').click(); await p.waitForTimeout(2500); ok('押すと、英語のページへ', p.url().includes('?lang=en') && await pill.count() === 0, p.url());
  const nav = p.locator('[data-lhp-langs]'); await nav.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${OUT}/en-8-langs.png` });
  ok('いちばん下に、ほかの言葉へのリンク', (await nav.innerText()).replace(/\s+/g, '') === '日本語English中文한국어', await nav.innerText());
  await nav.locator('a', { hasText: '中文' }).click(); await p.waitForTimeout(2000); ok('中国語へ替えられる', p.url().includes('?lang=zh') && (await p.evaluate(() => document.documentElement.lang)) === 'zh-Hans', p.url());
  await p.locator('[data-lhp-langs] a', { hasText: '日本語' }).click(); await p.waitForTimeout(2500); ok('日本語へ戻れる（英語のページを、もう勧める）', !p.url().includes('lang=') && (await p.evaluate(() => document.documentElement.lang)) === 'ja', p.url());
  if (await pill.count()) { await pill.locator('button').click(); await p.reload({ waitUntil: 'load' }); await p.waitForTimeout(2500); } ok('閉じたら、もう出さない', await pill.count() === 0);
  const jc = await b.newContext({ locale: 'ja-JP', viewport: { width: 390, height: 844 } }); const jp = await jc.newPage(); await jp.goto(HOST, { waitUntil: 'load' }); await jp.waitForTimeout(2500);
  ok('日本語の人の画面には、何も足さない', await jp.locator('[data-lhp-lang-offer], [data-lhp-langs]').count() === 0); await jc.close();
  ok('日本語のページは、日本語のまま', /宿に聞く/.test(t) && !/\[English\]|Email address|Add to cart/.test(t) && (await p.evaluate(() => document.documentElement.lang)) === 'ja');
  await p.goto(`${HOST}/reserve`, { waitUntil: 'load' }); await p.waitForTimeout(2500); ok('日本語の予約のページも、そのまま', /メニューを選ぶ/.test(await p.locator('main').innerText()) && !p.url().includes('lang='));
}
ok('画面の中のエラーが無い', errs.length === 0, [...new Set(errs)].slice(0, 4).join('／'));
await b.close();
await svc(`/sites?id=eq.${site.id}`, 'DELETE'); await svc(`/laruhp_company_plans?cid=eq.${CO}`, 'DELETE');
console.log(fails.length ? `\n${fails.length} 件 NG：${fails.join('・')}` : '\nすべて OK');
process.exit(fails.length ? 1 : 0);
