#!/usr/bin/env node
/*
  アプリ：larubot の 38 回目の返事（2026-12-22）のとおりに動くか
  ・迷惑な相手を止める・もう一度受け付ける・一覧の「停止中」・止めている間は返信などを出さない
  ・AI へ送る操作の同意は、画面の記述の印（ai）で決める。オンにすると送り始める欄・マイクの画面も、先に聞く
  ・AI が答え終えた電話（対応不要）・回数の上限（Retry-After）・更新トークンの答えが届かなかったとき
  隔離環境 v2（start・api-start）と、アプリの debug-local のビルド（http://127.0.0.1:4180/）で動かす
    node tools/isolated/v2/app-larubot38-check.mjs
  本番には一切つながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810';
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'larubot38') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const get = (p) => fetch(L + p).then((r) => r.json());
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + extra)); if (!cond) fails.push(name); };
await post('/__test/reset', {});
await post('/__test/app-data', { reply: true, chatOps: true, sampleCompany: true, articleEdit: true, publish: true });
await post('/__test/app-screens', { enabled: true, examples: 'reply32' });
const b = await chromium.launch({ args: ['--disable-web-security'] });
const ctx = await b.newContext({ viewport: { width: 375, height: 667 }, locale: 'ja-JP', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(15000);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
let n = 0; const look = async (name) => p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-${name}.png` });
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(350); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await look(`NG-${name}`).catch(() => {}); } };
const text = (id) => p.locator(`[data-testid="${id}"]`).first().innerText().catch(() => '');
const count = (id) => p.locator(`[data-testid="${id}"]`).count();
// 送る・保存するの口に届いた頼み（聞く前に送っていないかを見る）
let posts = [];
p.on('request', (r) => { if (r.method() !== 'GET' && r.url().startsWith(L) && !r.url().includes('/oauth/')) posts.push(`${r.method()} ${new URL(r.url()).pathname.replace(/^.*\/companies\/[^/]+\//, '')} ${r.postData() ?? ''}`); });
await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'otp@example.com'); await p.fill('#password', 'Passw0rd-102'); await p.click('form.login-form button[type="submit"]');
await p.waitForSelector('#otp'); await p.fill('#otp', '123456'); await p.click('form.login-form button[type="submit"]');

await step('同意の画面', async () => {
  await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.waitForTimeout(700);
  const all = await text('ai-notice');
  for (const part of ['留守番電話の音声', 'お伝えすること', '商品', 'お客さま・案件の情報', '調べるサイトの URL', 'お客さまが書いた質問']) ok(`説明に「${part}」がある`, all.includes(part));
  await look('ai-first'); await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(400); await look('ai-first-end');
  await p.click('[data-testid="ai-no"]'); await p.waitForSelector('[data-testid="home-summary"], [data-testid="home"]', { timeout: 60000 }); await settle();
});

const openChat = async (id) => { await p.click('nav.tabbar button[data-tab="chat"]'); await settle(); await p.locator(`[data-testid="conversation-row"][data-id="${id}"]`).click(); await p.waitForSelector('[data-testid="conversation"]'); await settle(); };
await step('相手を止める', async () => {
  await openChat('sample-c1');
  ok('止める前は、返信の欄がある', await count('chat-reply') === 1);
  await look('conversation'); await p.click('[data-testid="chat-more"]'); await p.waitForSelector('[data-testid="chat-more-sheet"]'); await p.waitForTimeout(500); await look('more');
  ok('「…」に、止める・報告する', await count('chat-block') === 1 && await count('chat-report') === 1);
  await p.click('[data-testid="chat-block"]'); await p.waitForSelector('[data-testid="confirm-sheet"]'); await p.waitForTimeout(500);
  ok('どこまで止まるかの説明が、そのまま出る', (await text('confirm-sheet')).includes('これからの発言は AI に渡らず、保存もされず、お知らせも届きません'), await text('confirm-sheet')); await look('confirm');
  posts = []; await p.click('[data-testid="confirm-cancel"]'); await p.waitForTimeout(300); ok('やめると、何も送らない', posts.length === 0, posts.join('・'));
  await p.click('[data-testid="chat-more"]'); await p.click('[data-testid="chat-block"]'); await p.click('[data-testid="confirm-ok"]'); await p.waitForSelector('[data-testid="chat-blocked"]');
  ok('止める口を 1 回だけ呼ぶ', posts.filter((x) => x.includes('/block')).length === 1 && posts.some((x) => x.endsWith('/block {}')), posts.join('・'));
  ok('帯が出る', (await text('chat-blocked')).includes('この相手は止めています')); ok('会話は完了になる', await text('chat-status') === '完了');
  ok('返信・受け持つ・担当を変える・再開・AI に戻すは出ない', (await Promise.all(['chat-reply', 'chat-claim', 'chat-reassign', 'chat-reopen', 'chat-resolve', 'chat-release'].map(count))).every((x) => x === 0));
  ok('社内メモは書ける', await count('chat-memo') === 1); await p.waitForTimeout(2500); await look('blocked');
  await p.click('[data-testid="chat-memo"]'); await p.fill('[data-testid="chat-memo-text"]', '迷惑な書き込みが続いたため'); await p.click('[data-testid="chat-memo-save"]'); await p.waitForSelector('[data-testid="chat-memos"]'); ok('止めたまま、メモを残せる', (await text('chat-memos')).includes('迷惑な書き込み'));
  await post('/__test/app-data/message', { cid: 'cmp_b', id: 'sample-c1', text: '止めたあとの発言' });
  await p.click('[data-testid="nav-back"]'); await settle();
  ok('一覧に「停止中」', await p.locator('[data-testid="conversation-row"][data-id="sample-c1"] [data-testid="conversation-blocked"]').count() === 1); await look('list');
  await openChat('sample-c1'); ok('止めたあとの発言は、残らない', !(await text('talk')).includes('止めたあとの発言'));
  await p.click('[data-testid="chat-unblock"]'); await p.waitForFunction(() => !document.querySelector('[data-testid="chat-blocked"]')); ok('もう一度受け付けられる', true);
  await p.click('[data-testid="chat-more"]'); ok('「…」の中も、止めるに戻る', await count('chat-block') === 1); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.click('[data-testid="chat-reopen"]'); await p.waitForSelector('[data-testid="chat-reply"]'); ok('再開すると、返信の欄が戻る', true);
  await p.click('[data-testid="chat-more"]'); await p.click('[data-testid="chat-report"]'); await settle(); ok('「…」から報告の画面が開く', /お問い合わせ・報告/.test(await p.locator('h1').innerText())); await p.click('[data-testid="nav-back"]'); await settle();
});
await step('ほかの人が止めたとき', async () => {
  await fetch(`${L}/__test/app-data/message`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: 'cmp_b', id: 'sample-c1', text: 'こんにちは' }) });
  // 開いている間に、Web の担当者が止めた（409）：文を出して、読み直した会話に替える
  const tok = await p.evaluate(() => new Promise((r) => { const f = window.fetch; window.fetch = (...a) => { const h = a[1]?.headers; if (h?.Authorization) { window.fetch = f; r(h.Authorization); } return f(...a); }; }));
  const res = await fetch(`${L}/api/v1/companies/cmp_b/chat/conversations/sample-c1/block`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: tok }, body: '{}' });
  ok('（準備）別の画面で止めた', res.status === 200, String(res.status));
  await p.waitForSelector('[data-testid="chat-blocked"]', { timeout: 9000 }); ok('開いたままでも、帯が出て、返信の欄が消える', await count('chat-reply') === 0);
  await p.click('[data-testid="chat-unblock"]'); await p.waitForFunction(() => !document.querySelector('[data-testid="chat-blocked"]'));
});

await step('回数の上限', async () => {
  await post('/__test/app-data', { rate: 1 }); const seen = []; p.on('response', (r) => { if (/conversations\/sample-c1$/.test(r.url()) && r.request().method() === 'GET') seen.push([r.status(), Date.now()]); });
  for (let i = 0; i < 40 && !seen.some(([s]) => s === 429); i++) await p.waitForTimeout(500);
  const at = seen.find(([s]) => s === 429)?.[1]; ok('（準備）429 が返った', !!at); await p.waitForTimeout(15000);
  const next = seen.find(([s, t]) => s === 200 && t > at)?.[1]; ok('言われた秒数（9 秒）だけ待ってから、続ける', !!next && next - at >= 8500 && next - at <= 13500, `${next - at}ms`);
});

await step('AI の同意は、印のとおり', async () => {
  await p.click('nav.tabbar button[data-tab="chat"]'); await settle(); await p.click('[data-testid="svc-menu-top"]'); await settle();
  const rows = p.locator('[data-testid="menu-item"]'); const names = await rows.allInnerTexts();
  const at = names.findIndex((x) => /^Q&A|Q＆A/.test(x.trim())); ok('（準備）Q&A の画面がある', at >= 0, names.join('/').slice(0, 200)); await rows.nth(at).click(); await settle(); await look('qa');
  posts = []; await p.locator('[data-testid="screen-form"] textarea').first().fill('年末年始の受付は、いつですか'); await p.locator('[data-testid="form-submit"]').first().click(); await p.waitForTimeout(700); await look('qa-ask');
  const asked = await count('ai-sheet') === 1; ok('Q&A を保存する前に、同意を聞く（保存のときに Gemini を使う）', asked, await p.locator('.sheet').first().innerText().catch(() => '（出ない）'));
  if (asked) { await p.click('[data-testid="ai-sheet-no"]'); await p.waitForTimeout(300); }
  ok('やめると、何も送らない', posts.length === 0, posts.join('・'));
  ok('打った文は残る', (await p.locator('[data-testid="screen-form"] textarea').first().inputValue()).includes('いつですか'));
  // 同意してから保存する：聞いたあと、そのまま保存される
  await p.locator('[data-testid="form-submit"]').first().click(); await p.click('[data-testid="ai-sheet-yes"]'); await p.waitForTimeout(1200); ok('同意すると、そのまま保存される', posts.some((x) => /^PUT app\/bot\/qa\//.test(x)), posts.join('・'));
  await p.click('[data-testid="nav-back"]'); await p.waitForTimeout(400); if (await count('confirm-ok')) await p.click('[data-testid="confirm-ok"]'); await settle();
});
await step('マイクの画面', async () => {
  let opened = 0; ctx.on('page', (x) => { opened++; void x.close(); });
  const has = await p.evaluate(async () => { for (const s of ['call']) { document.querySelector(`nav.tabbar button[data-tab="${s}"]`)?.click(); } await new Promise((r) => setTimeout(r, 1500)); return !!document.querySelector('[data-testid="svc-menu-top"]'); });
  ok('（準備）電話のメニュー', has); await p.click('[data-testid="svc-menu-top"]'); await settle();
  const rows = p.locator('[data-testid="menu-item"]'); const names = await rows.allInnerTexts(); const at = names.findIndex((x) => /試す|話してみる/.test(x));
  if (at < 0) return console.log('--   電話のメニューに「AI と話して試す」の画面が無い（例に無い）');
  await rows.nth(at).click(); await settle(); const go = p.locator('[data-testid="screen-action"]').filter({ hasText: /試す|話す|開く/ }).first(); await go.click(); await p.waitForTimeout(500); await look('call-try');
  ok('AI と話して試す画面を開く前に、同意を聞く', await count('ai-sheet') === 1 && opened === 0); if (await count('ai-sheet')) await p.click('[data-testid="ai-sheet-no"]');
});

await step('AI が答え終えた電話', async () => {
  await p.click('nav.tabbar button[data-tab="call"]'); await settle();
  const row = p.locator('[data-testid="reception-row"][data-id="sample-2"]'); ok('一覧の札は「対応不要」', (await row.innerText()).includes('対応不要') || (await row.locator('.pill-quiet').count()) === 0, await row.innerText()); await row.click(); await p.waitForSelector('[data-testid="reception"]'); await settle(); await look('none');
  ok('受付票の札も「対応不要」', (await text('reception')).includes('対応不要'), await text('reception')); await p.click('[data-testid="nav-back"]'); await settle();
  await p.click('nav.tabbar button[data-tab="home"]'); await settle(); ok('ホームの「対応が必要」に並ばない', !(await text('home-todo')).includes('営業時間の確認'));
  await p.click('nav.tabbar button[data-tab="call"]'); await settle(); await p.locator('[data-testid="reception-row"][data-id="sample-2"]').click(); await p.waitForSelector('[data-testid="reception"]'); await settle();
  // 39 回目の 2 章：can_reopen のとき、未対応に戻せる
  const again = p.locator('[data-testid="reception-handle"]'); ok('対応不要の電話に「対応が要る（未対応にする）」', (await again.count()) === 1 && (await again.innerText()) === '対応が要る（未対応にする）', await again.innerText().catch(() => '（無い）'));
  await again.click(); await p.waitForSelector('[data-testid="reception-note"]:not([hidden])'); await settle(); await look('reopened');
  ok('押すと未対応になり、ふつうの「対応済みにする」に替わる', (await text('reception')).includes('未対応') && (await again.innerText()) === '対応済みにする', `${await text('reception')}／${await again.innerText()}`);
  await p.click('[data-testid="nav-back"]'); await settle();
  ok('戻った一覧でも、未対応', !(await p.locator('[data-testid="reception-row"][data-id="sample-2"]').innerText()).includes('対応不要'), await p.locator('[data-testid="reception-row"][data-id="sample-2"]').innerText());
});

await step('更新の答えが届かない', async () => {
  // いまのアクセストークンを切らす（次の読み込みが 401 になり、更新する）。更新の 1 本目の答えは、届かない
  await post('/__test/oauth/lose', { times: 1, expire: true });
  await p.click('nav.tabbar button[data-tab="chat"]'); await settle(); await p.waitForTimeout(800);
  const log = (await get('/__test/oauth/log')).calls; ok('すぐに、もう 1 回頼む', log.length === 2 && log.every((x) => x.grant === 'refresh_token' && x.status === 200), JSON.stringify(log));
  ok('ログインのまま、一覧が出る', await p.locator('[data-testid="conversation-row"]').count() > 0 && await p.locator('#email').count() === 0); await look('after-lost');
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
