#!/usr/bin/env node
/*
  アプリ：エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2 章・2026-12-27）
  ・ホーム → 預かっているサイト（HP のタブの最初の画面。2026-12-30 から、サイトの一覧が先）→ 会社を分ける → この会社を開く（電話・チャット・HP・SEO の全部が、その会社のものになる）
  ・いちばん上の「開いています」と「代理店に戻る」。会社の一覧は、代理店の会社の下にまとめる
  ・クライアントの会社では、買う・変えるの案内を出さない。担当者には、サイトを増やす口と、代理店の画面を出さない
  隔離環境 v2（start・api-start）と、アプリの debug-local のビルド（http://127.0.0.1:4180/）で動かす
    node tools/isolated/v2/app-clients-check.mjs
  本番には一切つながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810', PG = 'http://127.0.0.1:55443', STATE = process.env.LARUHP_ISOLATED_V2_STATE;
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'clients') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const svc = async (p, init = {}) => { const r = await fetch(PG + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } }); const t = await r.text(); if (!r.ok) throw new Error(`${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null; };
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json());
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + extra)); if (!cond) fails.push(name); };

await post('/__test/reset');
// 見本の会社の、ほかの確かめが使うサイトは消さない：終わるまで、別の会社の名前にして、よけておく（途中で止まった前の回の分は、先に戻す）
const move = (from, to) => svc(`/sites?company_public_id=eq.${from}`, { method: 'PATCH', body: JSON.stringify({ company_public_id: to }) });
await move('cmp_test_away', 'cmp_test'); await move('cmp_test', 'cmp_test_away');
for (const q of ['/sites?company_public_id=like.cl_*', '/laruhp_company_plans?features->>client_of=eq.cmp_test']) await svc(q, { method: 'DELETE' });
const seed = JSON.parse(execFileSync('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'seed-app.mjs'), '--state', STATE, '--pgrst', PG], { encoding: 'utf8' }));
await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'agency', subscription_status: 'active' }) });
await svc(`/sites?id=eq.${seed.siteA}`, { method: 'PATCH', body: JSON.stringify({ data: { clientName: '見本設備' } }) });
await post('/__test/hp/agency', { cid: 'cmp_test' });
await post('/__test/app-data', { reply: true, chatOps: true, sampleCompany: true, publish: true });

const b = await chromium.launch({ args: ['--disable-web-security'] });
const errs = [];
const open = async (email, password) => {
  const ctx = await b.newContext({ viewport: { width: 375, height: 667 }, locale: 'ja-JP', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
  await p.fill('#email', email); await p.fill('#password', password); await p.click('form.login-form button[type="submit"]');
  await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.click('[data-testid="ai-no"]');
  await p.waitForSelector('[data-testid="home"]', { timeout: 60000 });
  return p;
};
let n = 0, p = await open('owner@example.com', 'Passw0rd-101');
const look = async (name) => { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-${name}.png` }); };
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(400); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await look(`NG-${name}`).catch(() => {}); } };
const text = (id) => p.locator(`[data-testid="${id}"]`).first().innerText().catch(() => '');
const count = (id) => p.locator(`[data-testid="${id}"]`).count();
const tab = async (t) => { await p.click(`nav.tabbar button[data-tab="${t}"]`); await settle(); };
const h1 = () => p.locator('h1').first().innerText();

await step('預かっているサイト', async () => {
  await p.locator('[data-testid="home-agency"]').waitFor({ state: 'visible', timeout: 60000 });
  ok('代理店の会社では、「開いています」を出さない', await count('client-strip') === 0); await look('home-agency');
  await p.click('[data-testid="home-agency"]'); await settle();
  ok('HP のタブの最初は、サイトの一覧', (await h1()) === 'LARU HP' && await p.locator('nav.tabbar button[data-tab="hp"]').getAttribute('aria-current') === 'page', await h1());
  ok('サイトが先、クライアントの会社が下。追加のボタンが 2 つ', (await p.locator('main').innerText()).indexOf('見本設備') < (await p.locator('main').innerText()).indexOf('クライアントの会社') && (await Promise.all(['サイトを追加', 'クライアントを追加'].map((x) => p.getByRole('button', { name: x, exact: true }).count()))).every((x) => x === 1)); await look('agency-before');
  await p.locator('[data-list="clients"] button').filter({ hasText: '見本設備' }).first().click(); await settle(); await look('site-home');
  ok('サイトを押すと、そのサイトのホーム（一覧へ戻れる）', (await h1()).includes('Aの工務店') && await count('nav-back') === 1, await h1());
  await p.locator('main button', { hasText: 'クライアントの情報' }).first().click(); await settle(); await look('client-site');
  await p.getByRole('button', { name: '会社を分ける' }).click(); await p.waitForTimeout(500); await look('split-sheet');
  ok('会社の名前は、クライアントの名前から', await p.locator('[data-testid="input-sheet"] textarea').first().inputValue() === '見本設備');
  await p.click('[data-testid="sheet-submit"]'); await settle();
  await p.getByRole('button', { name: 'この会社を開く' }).waitFor({ timeout: 60000 }); await settle(); await look('company');
  ok('会社の画面に、開く・担当者の招待・やめるがある', (await Promise.all(['この会社を開く', '担当者を招待', 'この会社をやめる'].map((x) => p.getByRole('button', { name: x }).count()))).every((x) => x === 1));
});
const cid = (await svc(`/sites?id=eq.${seed.siteA}&select=company_public_id`))[0].company_public_id;
ok('サイトが、新しい会社へ移っている', /^cl_/.test(cid), cid);

await step('この会社を開く', async () => {
  await p.getByRole('button', { name: 'この会社を開く' }).click(); await p.waitForSelector('[data-testid="client-strip"]', { timeout: 60000 }); await settle();
  ok('いちばん上に、開いている会社', /見本設備\s*を開いています/.test(await text('client-strip')), await text('client-strip'));
  ok('ホームに、その会社のサイトだけ', (await text('home-sites')).includes('Aの工務店'));
  await p.waitForFunction(() => document.querySelector('[data-testid="home-plans-now"]')?.textContent.includes('代理店のご契約'), null, { timeout: 30000 });
  ok('クライアント管理の入口は、代理店の会社だけ', !(await p.locator('[data-testid="home-agency"]').isVisible())); await look('client-home');
  await tab('chat'); ok('チャットのタブも、その会社（代理店のご契約）', (await text('svc-plan-top')).includes('代理店のご契約'), await text('svc-plan-top')); ok('チャットのタブにも、開いている会社', await count('client-strip') === 1); await look('client-chat');
  await tab('call'); ok('電話：買う案内の代わりに、わけ', (await text('svc-client')).includes('代理店の会社だけ') && await count('svc-plans') === 0, await text('svc-client')); await look('client-call');
  await tab('hp'); ok('HP：契約は代理店のもの・代理店の画面は出さない', (await p.locator('main').innerText()).includes('ご契約：エージェンシー（代理店）') && !(await p.locator('main').innerText()).includes('クライアント管理')); await look('client-hp');
  await tab('chat'); await p.click('[data-testid="svc-plan-top"]'); await settle();
  ok('プランの画面：購入のボタンが無い', await p.locator('[data-testid^="buy-"]').count() === 0 && await count('plans-restore') === 0 && await count('client-plans') === 1);
  ok('この会社の分と、全部の会社の分の数', /この会社 120 回・代理店の全部の会社で 1,450 \/ 2,000 回/.test(await text('plans-current')), await text('plans-current')); await look('client-plans');
  await p.click('[data-testid="nav-back"]'); await settle();
});

await step('代理店に戻る・会社の一覧', async () => {
  await p.click('[data-testid="client-back"]'); await p.waitForFunction(() => document.querySelector('h1')?.textContent === 'LARU HP' && document.querySelector('[data-list="companies"]'), null, { timeout: 60000 }); await settle();
  ok('戻ると、預かっているサイトの一覧（会社も並ぶ）', (await p.locator('[data-list="companies"]').innerText()).includes('見本設備')); await look('agency-after');
  // 問い合わせを 1 件：その会社に切り替えて、その 1 件を開く
  await svc('/contacts', { method: 'POST', body: JSON.stringify({ site_id: seed.siteA, name: '見本 太郎', email: 'taro@example.com', message: '見積もりをお願いします', type: 'contact' }) });
  await tab('home'); await p.locator('[data-testid="home-agency"]').waitFor({ state: 'visible' });
  await p.waitForFunction(() => document.querySelector('[data-testid="home-agency-now"]')?.textContent === 'クライアントの未読 1 件（1 社）', null, { timeout: 30000 }); ok('ホームで、クライアントの未読が分かる', true); await look('home-unread');
  ok('代理店の会社のホームは、会社の名前', (await p.locator('.greet-name').innerText()) === '見本の会社', await p.locator('.greet-name').innerText());
  await p.click('[data-testid="home-agency"]'); await settle(); await look('agency-inbox');
  await p.locator('[data-list="inbox"] button').first().click(); await p.waitForFunction(() => document.querySelector('main')?.textContent.includes('見積もりをお願いします'), null, { timeout: 60000 }); await settle();
  ok('未読の行から、その会社の 1 件が開く', true); await look('contact');
  await p.click('[data-testid="nav-back"]'); await settle(); ok('戻ると、その会社の HP のタブ', await count('client-strip') === 1);
  await p.click('.avatar'); await settle(); await p.locator('[data-testid="company-list"]').scrollIntoViewIfNeeded(); await look('companies');
  const names = await p.locator('[data-testid="company-list"] .row').evaluateAll((els) => els.map((el) => [el.querySelector('.name')?.textContent, el.classList.contains('sub')]));
  ok('会社の一覧：代理店の会社の下に、クライアントの会社', JSON.stringify(names.slice(0, 2)) === JSON.stringify([['見本の会社', false], ['見本設備', true]]), JSON.stringify(names));
  await p.click('[data-testid="company-cmp_test"]'); await p.waitForSelector('[data-testid="home"]'); await settle(); ok('一覧からも切り替えられる', await count('client-strip') === 0);
});

await step('担当者', async () => {
  await post('/__test/member', { cid, lbUid: 502, perm: 'admin', email: 'staff2@example.com', password: 'Passw0rd-502', person: '見本 花子' });
  p = await open('staff2@example.com', 'Passw0rd-502'); await settle();
  ok('担当者：「代理店に戻る」は出さない', await count('client-strip') === 0); await look('staff-home');
  await tab('hp'); const t = await p.locator('main').innerText();
  ok('担当者：サイトを増やす・代理店の画面を出さない', !t.includes('新しいサイトを作る') && !t.includes('サイトを追加') && !t.includes('クライアント管理'), t.slice(0, 200)); await look('staff-hp');
  await tab('chat'); await p.click('[data-testid="svc-plan-top"]'); await settle(); ok('担当者：代理店の会社のプランへの入口は出さない', await count('client-agency-plans') === 0);
});

ok('画面の中のエラーが無い', errs.length === 0, errs.slice(0, 3).join('／'));
await b.close();
for (const q of [`/sites?id=in.(${seed.siteA},${seed.siteB})`, '/sites?company_public_id=like.cl_*', '/laruhp_company_plans?features->>client_of=eq.cmp_test']) await svc(q, { method: 'DELETE' });
await move('cmp_test_away', 'cmp_test');
await svc('/laruhp_company_plans?cid=eq.cmp_test', { method: 'PATCH', body: JSON.stringify({ plan: 'hp-bot-seo' }) });
console.log(fails.length ? `\n${fails.length} 件 NG：${fails.join('・')}` : '\nすべて OK');
process.exit(fails.length ? 1 : 0);
