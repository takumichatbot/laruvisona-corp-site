#!/usr/bin/env node
/*
  アプリ：スマホの下に出すボタン（ページとデザイン → サイト全体）。決める → 断りは項目の下に → 保存 → プレビューに出る・新しいサイトは、はじめから出ている。2026-12-28
  隔離環境 v2 と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'quick-bar'); fs.mkdirSync(OUT, { recursive: true });
const STATE = process.env.LARUHP_ISOLATED_V2_STATE ?? '/tmp/laruhp-v2-proxycheck', SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim(), NAME = '下のボタンの確かめ';
const svc = async (q, init = {}) => { const r = await fetch('http://127.0.0.1:55443' + q, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role', sub: null }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }); const t = await r.text(); if (!r.ok) throw new Error(`${q} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 400).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await p.screenshot({ path: `${OUT}/ng-${fails.length}.png` }).catch(() => undefined); } };
await svc(`/sites?name=eq.${encodeURIComponent(NAME)}`, { method: 'DELETE' });
const owner = (await svc('/sites?select=user_id&company_public_id=eq.cmp_test&limit=1'))[0];
const pages = [{ id: 'p1', name: 'はじめに', path: '/', blocks: [{ id: 'h1', type: 'hero', data: { heading: '結い庵', subheading: '席が三つの美容室です。' } }] }, { id: 'p2', name: 'ご予約', path: '/yoyaku', blocks: [{ id: 'k1', type: 'booking', data: { mode: 'simple', heading: 'ご予約', timeSlots: ['10:00'], buttonText: '希望日時を送る', buttonColor: '#8a6a43', bgColor: '#f7f4ef' } }] }];
const site = (await svc('/sites', { method: 'POST', body: JSON.stringify({ name: NAME, slug: `bar-${Date.now()}`, user_id: owner.user_id, company_public_id: 'cmp_test', industry: 'beauty', published: false, blocks_json: { v: 2, pages }, settings_json: { businessInfo: { city: '国立市' } }, seo_json: {} }) }))[0];
const b = await chromium.launch({ args: ['--disable-web-security'] }); const errs = [];
const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true })).newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
const main = () => p.locator('main').innerText(), shot = (n) => p.screenshot({ path: `${OUT}/${n}.png` }), saved = async () => (await svc(`/sites?id=eq.${site.id}&select=settings_json`))[0].settings_json;
await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email'); await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]'); await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle();
await step('開く', async () => {
  await p.goto(`http://127.0.0.1:4180/?open=${encodeURIComponent(`/laruHP/studio?siteId=${site.id}`)}`, { waitUntil: 'domcontentloaded' }); await settle();
  if (await p.getByTestId('open-structure').count()) await p.getByTestId('open-structure').click(); else await p.getByRole('button', { name: /ページとデザイン/ }).first().click();
  await settle(); const row = p.getByRole('button', { name: /スマホの下に出すボタン/ }).first(); await row.scrollIntoViewIfNeeded(); await shot('1-list'); await row.click(); await settle(); await shot('2-form'); ok('「ページとデザイン」から開ける。はじめは、サイトにある予約が選んである', (await main()).includes('出すボタン（3 つまで）') && (await main()).includes('予約する'), await main());
});
const save = async () => { await p.locator('form button[type="submit"], [data-testid="save-bar"] button').last().click(); await settle(); await p.waitForTimeout(500); };
await step('決める', async () => {
  await p.getByRole('switch', { name: 'ボタンを出す' }).or(p.getByLabel('ボタンを出す')).first().click(); await p.getByRole('checkbox', { name: '電話する' }).or(p.getByRole('button', { name: '電話する', exact: true })).first().click(); await save(); await shot('3-error'); ok('番号が無いと、その項目の下に、わけが出る', (await main()).includes('「電話する」に使う番号を入れてください。'), await main());
  await p.getByLabel(/電話番号/).first().fill('042-555-1234'); await save(); await shot('4-saved'); const s = await saved(); ok('保存できる。店の情報の、ほかの項目は残る', s.quickBar?.on === true && s.quickBar.items.join() === 'tel,booking' && s.businessInfo?.phone === '042-555-1234' && s.businessInfo?.city === '国立市', JSON.stringify(s));
});
await step('一覧', async () => { await p.getByTestId('nav-back').click(); await settle(); ok('一覧に、出しているボタンが書いてある', (await main()).includes('出しています：電話する・予約する'), await main()); });
await svc(`/sites?id=eq.${site.id}`, { method: 'DELETE' }); ok('画面のエラーが出ていない', !errs.length, errs.join(' / ')); await b.close();
console.log(`\n== ${fails.length ? `NG ${fails.length}` : 'OK'}｜${OUT}`); process.exit(fails.length ? 1 : 0);
