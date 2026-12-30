#!/usr/bin/env node
/*
  アプリ：法人向けのセットに入っている会社（2026-12-31）。電話のタブ → 番号の用意代を払う → 4 つのサービスのプランの画面 → アカウントの一覧 まで。
  つづけて、LARU HP の「HP + Bot + SEO」を Web で契約している会社（チャットと記事が含まれる・電話は別に買える）も見る。
  隔離環境 v2（isolated-v2.sh の start・api-start）と、アプリの debug-local のビルド（VITE_STORE_SAMPLE=1。http://127.0.0.1:4180/）で動かす
    node tools/isolated/v2/app-set-check.mjs --state <v2 の置き場所>
  本番にも本物のストアにもつながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mintInternalToken } from './token-bridge.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const STATE = opt('state', process.env.LARUHP_ISOLATED_V2_STATE), L = 'http://127.0.0.1:9810', PGRST = opt('pgrst', 'http://127.0.0.1:55443');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'set') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const SECRET = fs.readFileSync(path.join(STATE, 'internal-jwt-secret'), 'utf8').trim();
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const db = async (p, init = {}) => {
  const r = await fetch(PGRST + p, { ...init, headers: { Authorization: `Bearer ${mintInternalToken({ role: 'service_role' }, SECRET)}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } });
  const t = await r.text(); if (!r.ok) throw new Error(`PostgREST ${p} ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
};
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 400).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const RUN = Date.now().toString(36), S = `cmp_aset_${RUN}`, W = `cmp_aset_w_${RUN}`, U = `cmp_aset_u_${RUN}`;
const clean = () => db('/laruhp_company_plans?cid=like.cmp_aset*', { method: 'DELETE' });
await clean(); await post('/__test/reset', {});
for (const [cid, name, perm] of [[S, 'セットの会社', 'admin'], [W, 'HP の Web の会社', 'admin'], [U, 'セットの会社（担当者）', 'member']]) await post('/__test/member', { cid, name, lbUid: 101, perm });
const contract = (cid, set) => db('/laruhp_company_plans', { method: 'POST', body: JSON.stringify({ cid, plan: 'hp-bot-seo', subscription_status: 'active', billing_source: 'stripe', features: { ai: true, builder: true, publish: true, ...(set ? { set } : {}) } }) });
await contract(S, 'set-lite'); await contract(U, 'set-standard'); await contract(W, null);
await post('/__test/hp/agency', { cid: S, plan: 'set-lite' }); await post('/__test/hp/agency', { cid: U, plan: 'set-standard' }); await post('/__test/hp/agency', { cid: W, plan: 'hp-bot-seo' });
await post('/__test/hp/number-fee', { cid: S, state: 'due' }); await post('/__test/hp/number-fee', { cid: U, state: 'due' });

const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.addInitScript(() => { window.__laruStore = { subs: [] }; });
let n = 0; const look = async (name) => p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(350); };
const text = (id) => p.locator(`[data-testid="${id}"]`).innerText({ timeout: 4000 }).catch(() => '');
const has = (id) => p.locator(`[data-testid="${id}"]`).count().then((c) => c > 0);
const click = async (id) => { await p.locator(`[data-testid="${id}"]`).click(); await settle(); };
const main = () => p.locator('main').innerText();
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await look(`NG-${n}`).catch(() => {}); } };
const account = async () => { for (let i = 0; i < 4 && !await has('account-top'); i++) await p.click('[data-testid="nav-back"]'); await settle(); await click('account-top'); };
const switchTo = async (cid) => { await account(); await click(`company-${cid}`); await p.waitForSelector('[data-testid="account-top"]'); await settle(); };
const tab = async (name) => { for (let i = 0; i < 4 && !await p.locator('nav.tabbar').count(); i++) await p.click('[data-testid="nav-back"]'); await p.click(`nav.tabbar button[data-tab="${name}"]`); await settle(); };
/** 画面に出ている、買うボタン（押せるもの） */
const buyable = () => p.locator('button[data-testid^="buy-"]:not([disabled])').evaluateAll((els) => els.map((e) => e.dataset.testid));
const buttons = () => p.locator('button[data-testid^="buy-"]').evaluateAll((els) => els.map((e) => `${e.dataset.testid}:${e.textContent}`));

try {
  await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
  await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
  await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.click('[data-testid="ai-yes"]'); await p.waitForSelector('[data-testid="account-top"]', { timeout: 60000 }); await settle();

  await step('ホーム', async () => {
    await switchTo(S); await p.waitForSelector('[data-testid="start-number-fee"]'); await settle(); await look('home');
    ok('ホームの「はじめに」に、番号の用意が出る（いちばん上）', /^電話の番号を用意する/.test((await p.locator('[data-testid="home-start"] .item-title').first().innerText())) && /はじめの 1 回だけ/.test(await text('start-number-fee')), await text('home-start'));
    await click('start-number-fee'); await p.waitForSelector('[data-testid="plans-number-fee"]'); ok('押すと、払う画面', await text('buy-call-number_setup') === '支払う', await main());
    await click('nav-back'); ok('戻ると、ホーム', await has('home-start') || await has('home-summary'), await main());
  });
  await step('電話のタブ', async () => {
    await tab('call'); await p.waitForSelector('[data-testid="call-setup-note"]'); await look('call-tab-due');
    ok('番号の用意がまだだと分かり、払う入口がある', /番号の用意が、まだ始まっていません/.test(await text('call-setup-note')) && await has('call-number-fee'), await text('call-setup-note'));
    ok('いまのプランは、セットの名前で出る（途中で切れない）', /^プラン\s*法人向けセット（ライト）\s*くわしく$/.test(await text('svc-plan-top')) && await p.locator('.plan-line-name').evaluate((e) => e.scrollWidth <= e.clientWidth), await text('svc-plan-top'));
  });
  await step('番号の用意代を払う', async () => {
    await click('call-number-fee'); await p.waitForSelector('[data-testid="plans-number-fee"]'); await settle(); await look('plans-call-due');
    ok('払うカードが、いちばん上に出る・押せる', await text('buy-call-number_setup') === '支払う' && /¥1,100\s*（税込・1 回のお支払い）/.test(await text('plans-number-fee')), await text('plans-number-fee'));
    ok('番号を選ぶ入口がある（選ばなくてもよい）', /番号を選ぶ（任意）/.test(await text('plans-pick-number')) && /選ばなければ、自動で決まります/.test(await text('plans-pick-number')), await text('plans-pick-number'));
    ok('入っているプランは 1 枚だけ・名前で分かる', /LARU CALL\s*Entry\s*ご契約中/.test(await text('plans-inside')) && /法人向けセット（ライト）に入っているので、LARU CALL だけのお支払いはありません/.test(await text('plans-inside')), await text('plans-inside'));
    ok('押せるのは「支払う」だけ・ほかの段や、オプションは並ばない', JSON.stringify(await buttons()) === '["buy-call-number_setup:支払う"]', JSON.stringify(await buttons()));
    ok('「含まれています」の間違いが、どこにも無い', !/LARU HP のプランに含まれています/.test(await main()), await main());
    await click('buy-call-number_setup'); await p.waitForFunction(() => /番号の用意を始めます/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || '')); await settle(); await look('plans-call-paid');
    ok('払えた知らせ・払うカードは消える', /番号の用意代のお支払いを受け付けました/.test(await text('plans-note')) && !await has('plans-number-fee') && await has('plans-inside'), await text('plans-note'));
    ok('買えるものは、もう無い', (await buyable()).length === 0, JSON.stringify(await buttons()));
    ok('larubot に届いた', JSON.stringify((await fetch(`${L}/__test/hp/state`).then((r) => r.json())).store.filter((x) => x.kind === 'credits').map((x) => [x.cid, x.product])) === JSON.stringify([[S, 'call.number_setup']]), '');
    await click('nav-back'); await p.waitForSelector('[data-testid="call-setup-note"]'); await settle(); await look('call-tab-paid');
    ok('電話のタブ：番号を用意している', /受付の番号を用意しています（ふつうは数分）/.test(await text('call-setup-note')) && !await has('call-number-fee'), await text('call-setup-note'));
    ok('払ったあとも、プランはセットの名前のまま', /法人向けセット（ライト）/.test(await text('svc-plan-top')) && /法人向けセット（ライト）に入っています/.test(await text('svc-footer')), `${await text('svc-plan-top')} / ${await text('svc-footer')}`);
  });
  await step('チャット・記事・LARU HP のプランの画面', async () => {
    await tab('home'); await p.waitForTimeout(800); ok('払ったあとは、ホームの「番号を用意する」は消える', !await has('start-number-fee') && !await has('start-call-setup'), await text('home-start'));
    await account(); await look('account');
    ok('アカウントの一覧：4 つとも、セットの名前', (await text('contracts')).match(/法人向けセット（ライト）/g)?.length === 4, await text('contracts'));
    await click('open-plans-bot'); await look('plans-bot');
    ok('LARUbot：Starter が 1 枚・今月の AI の返事の数も出る', /LARUbot\s*Starter\s*ご契約中/.test(await text('plans-inside')) && /今月の AI の返事：12 \/ 500 回/.test(await text('plans-current')) && (await buttons()).length === 0, `${await text('plans-inside')} / ${await text('plans-current')} / ${await buttons()}`);
    await click('plans-seo'); await look('plans-seo');
    ok('LARU SEO：Lite が 1 枚', /LARU SEO\s*Lite SEO\s*ご契約中/.test(await text('plans-inside')) && (await buttons()).length === 0, `${await text('plans-inside')} / ${await buttons()}`);
    ok('上の知らせで、同じことを 2 回言わない', !await has('plans-current'), await text('plans-current'));
    await click('plans-hp'); await look('plans-hp');
    ok('LARU HP：セットの名前が 1 枚・アプリからは変えられないと分かる', /法人向けセット（ライト）\s*ご契約中/.test(await text('plans-inside')) && await text('plans-current') === 'Web でのご契約です。アプリからは変更できません。' && (await buttons()).length === 0, `${await text('plans-inside')} / ${await text('plans-current')} / ${await buttons()}`);
    ok('下の 2 つのボタンが、言葉の途中で折り返さない', await p.locator('.plan-actions > button').evaluateAll((els) => els.length === 2 && els.every((e) => e.clientHeight < 60)), await p.locator('.plan-actions > button').evaluateAll((els) => els.map((e) => e.clientHeight).join()));
    await click('plans-call'); ok('電話：払ったあとは、払うカードが無い', !await has('plans-number-fee') && await has('plans-inside'), await main());
  });
  await step('受付が、はじめの 30 件に達したとき', async () => {
    await post('/__test/app-data', { limit: 'reached' }); await account(); await click('open-plans-call'); await look('plans-call-reached');
    ok('買えない「追加の件数」をすすめない・いつ戻るかが分かる', /はじめの 30 日に含む件数に達した[\s\S]*30 日が終わると、また AI がお受けします/.test(await text('plans-call-limit')) && !/追加の件数」か/.test(await text('plans-call-limit')), await text('plans-call-limit'));
    ok('larubot が数を返さないうちは、件数を出さない', !await has('plans-call-left'), await text('plans-call-left'));
    await post('/__test/app-data', { limit: 'ok', setCalls: { included: 50, used: 12 } }); await click('nav-back'); await click('open-plans-call'); await look('plans-call-count');
    ok('受付の件数（larubot が返しはじめたら出る）', /^受付：12 \/ 50 件（\d+年\d+月\d+日まで）$/.test(await text('plans-call-left')), await text('plans-call-left'));
    await post('/__test/app-data', { setCalls: { included: 50, used: 63 } }); await click('nav-back'); await click('open-plans-call');
    ok('こえた分の件数と、払い方', /^受付：63 件（.*まで）。含む 50 件を 13 件こえました。こえた分は、次のお支払いに足されます。$/.test(await text('plans-call-left')), await text('plans-call-left'));
    await post('/__test/app-data', { setCalls: null });
  });
  await step('担当者（管理者ではない人）', async () => {
    await switchTo(U); await p.waitForTimeout(800); ok('担当者のホームには、払う入口を出さない', !await has('start-number-fee'), await text('home-start')); await tab('call'); await p.waitForSelector('[data-testid="call-setup-note"]'); await click('call-number-fee'); await p.waitForSelector('[data-testid="plans-inside"]'); await settle(); await look('plans-call-member');
    ok('払えない（押せない）・管理者だけだと分かる', (await buyable()).length === 0 && /管理者/.test(await main()), `${await buttons()} / ${await main()}`);
    ok('スタンダードの中身', /LARU CALL\s*Standard\s*ご契約中/.test(await text('plans-inside')) && /法人向けセット（スタンダード）/.test(await text('plans-inside')), await text('plans-inside'));
  });
  await step('LARU HP の「HP + Bot + SEO」を Web で契約している会社', async () => {
    await switchTo(W); await account(); await click('open-plans-hp').catch(async () => click('open-plans')); await look('web-plans-hp');
    ok('LARU HP：いまのプランだけに「Web でご契約中」・ほかは選べない', (await buyable()).length === 0 && /Web でご契約中/.test(await text('buy-hp-hp-bot-seo')) && await text('buy-hp-hp') === 'いまのご契約では選べません', JSON.stringify(await buttons()));
    await click('plans-bot'); await look('web-plans-bot');
    ok('LARUbot：LARU HP のプランに入っていると分かる・買う所は無い', await has('plans-inside') && /LARU HP の「/.test(await text('plans-inside')) && (await buttons()).length === 0, `${await text('plans-inside')} / ${await buttons()}`);
    await click('plans-call'); await look('web-plans-call');
    ok('LARU CALL：含まれていないので、買える', !await has('plans-inside') && (await buyable()).includes('buy-call-entry'), JSON.stringify(await buttons()));
  });
  ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
} finally { await b.close(); await clean().catch(() => {}); await post('/__test/reset', {}); }
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
