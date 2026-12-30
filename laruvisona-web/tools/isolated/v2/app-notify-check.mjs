#!/usr/bin/env node
/*
  アプリ：「通知を受け取りませんか」の案内（ホーム・サイトの公開のあと）。1 回だけ聞く・断ったら出さない・オンにしたらその場で試せる。2026-12-23
  隔離環境 v2 と、アプリの debug-local のビルド（VITE_STORE_SAMPLE=1。mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。通知の許可は手元の見本（window.__laruPush）
    node tools/isolated/v2/app-notify-check.mjs
  本番にも、本物の通知のサーバーにもつながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'notify'); fs.mkdirSync(OUT, { recursive: true });
await fetch('http://127.0.0.1:9810/__test/reset', { method: 'POST' });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const b = await chromium.launch({ args: ['--disable-web-security'] });
const errs = [];
/** 新しい端末のつもり（控えは空）。push：通知の許可の見本 */
async function device(push) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript((v) => { if (v) window.__laruPush = { ...v }; }, push);
  const has = (id) => p.getByTestId(id).count().then((c) => c > 0);
  const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
  await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
  await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
  await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle();
  return { p, has, settle, home: async () => { await p.click('nav.tabbar button[data-tab="home"]'); await settle(); }, close: () => ctx.close() };
}
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); } };

await step('ブラウザ（通知を使えない所）', async () => { const d = await device(null); ok('通知を使えない所では、出さない', !(await d.has('push-offer'))); await d.close(); });
await step('もう受け取っている端末', async () => { const d = await device({ enabled: true }); ok('受け取っている端末には、出さない', !(await d.has('push-offer'))); await d.close(); });
await step('端末の設定で断ってある', async () => { const d = await device({ blocked: true }); ok('端末の設定で断ってあれば、出さない', !(await d.has('push-offer'))); await d.close(); });
await step('今はしない', async () => {
  const d = await device({ allow: true });
  ok('ホームに出る', await d.has('push-offer')); await d.p.screenshot({ path: `${OUT}/1-home.png` });
  await d.p.getByTestId('push-offer-later').click(); ok('しまう', !(await d.has('push-offer')));
  await d.home(); ok('次に開いても、もう出さない', !(await d.has('push-offer')));
  await d.p.reload(); await d.p.getByTestId('home-summary').waitFor(); await d.settle(); ok('アプリを開き直しても、出さない', !(await d.has('push-offer')));
  await d.p.getByTestId('account-top').click(); await d.settle(); ok('アカウントの画面からは、いつでも変えられる', await d.has('push-enable'));
  await d.close();
});
await step('オンにする', async () => {
  const d = await device({ allow: true });
  await d.p.getByTestId('push-offer-on').click(); await d.p.getByTestId('push-offer-done').waitFor();
  ok('受け取ることになった知らせと、試すボタン', /通知を受け取ります/.test(await d.p.getByTestId('push-offer').innerText()) && await d.has('push-test')); await d.p.screenshot({ path: `${OUT}/2-on.png` });
  await d.home(); ok('もう出さない', !(await d.has('push-offer'))); await d.close();
});
await step('許可の窓で断った', async () => {
  const d = await device({ allow: false });
  await d.p.getByTestId('push-offer-on').click(); await d.p.locator('.push-offer [data-testid="push-blocked"]').waitFor();
  ok('直し方が出る', /端末の「設定」/.test(await d.p.getByTestId('push-offer').innerText()));
  await d.home(); ok('くり返し聞かない', !(await d.has('push-offer'))); await d.close();
});
await step('サイトを公開したあと', async () => {
  const d = await device({ allow: true }); const { p } = d;
  await p.click('nav.tabbar button[data-tab="hp"]'); await d.settle();
  // サイトが 2 つ以上の会社は、一覧が先（2026-12-30）。いちばん新しく直したサイトを開く
  { const list = p.locator('[data-list="clients"] button').first(); if (await list.count()) { await list.click(); await d.settle(); } }
  await p.evaluate(() => { const x = Array.from(document.querySelectorAll('main button')).find((y) => /^(公開|公開の準備を見る)/.test(y.innerText.trim())); x.click(); }); await d.settle();
  ok('公開の画面', (await p.locator('h1').innerText()) === '公開', await p.locator('h1').innerText());
  await p.locator('main button', { hasText: /^(公開する|この内容で公開し直す)$/ }).first().click();
  const sure = p.getByTestId('confirm-ok'); await sure.waitFor({ timeout: 2500 }).then(() => sure.click(), () => {});
  await p.getByTestId('push-offer-sheet').waitFor({ timeout: 30000 }); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/3-publish.png` });
  ok('公開したあとに、下から聞く', /知らせますか/.test(await p.getByTestId('push-offer-sheet').innerText()) && (await p.locator('h1').innerText()) === '公開');
  await p.getByTestId('push-offer-later').click(); ok('閉じる', !(await d.has('push-offer-sheet')));
  await d.home(); ok('ホームでも、もう聞かない', !(await d.has('push-offer'))); await d.close();
});
await step('月の上限の知らせ（larubot の「Web の返事 07」の 1 章）', async () => {
  const flag = (v) => fetch('http://127.0.0.1:9810/__test/app-data', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) });
  await flag({ botLimit: 'reached' });
  const d = await device({ enabled: true }); const { p } = d;
  const text = (id) => p.getByTestId(id).first().innerText();
  const open = async (to) => { await p.goto(`http://127.0.0.1:4180/?open=${encodeURIComponent(to)}`, { waitUntil: 'domcontentloaded' }); await p.getByTestId('plans-current').waitFor(); await d.settle(); };
  await p.click('nav.tabbar button[data-tab="chat"]'); await p.getByTestId('chat-limit').waitFor(); await d.settle();
  ok('チャットのタブの上に、訳とすることが出る', /上限に達しました（来月1日にもどります）。.*「担当者待ち」.*すぐに再開します。/.test(await text('chat-limit')) && (await p.getByTestId('chat-limit').boundingBox()).y < 330, await text('chat-limit'));
  ok('同じことを、下でくり返さない', ((await p.locator('main').innerText()).match(/上限に達しました/g) ?? []).length === 1);
  await p.screenshot({ path: `${OUT}/4-chat-limit.png` });
  await open('/laru/chat?cid=cmp_test&open=plans');
  ok('知らせを押すと、チャットのプランの画面', (await text('plans-current')).includes('LARUbot') && (await text('plans-current')).includes('上限に達しました'), await text('plans-current'));
  await p.screenshot({ path: `${OUT}/5-plans.png` });
  await p.getByTestId('nav-back').click(); await d.settle();
  ok('戻ると、チャットのタブ', await p.locator('nav.tabbar button[aria-current="page"]').getAttribute('data-tab') === 'chat');
  await flag({ botLimit: 'ok', limit: 'reached', aiUsed: 132 });
  await open('/laru/call?cid=cmp_test&open=plans');
  ok('電話の知らせは、電話のプランの画面', (await text('plans-current')).includes('LARU CALL') && /留守番電話でお受けしています/.test(await p.locator('main').innerText()), await text('plans-current'));
  await p.getByTestId('nav-back').click(); await d.settle();
  ok('戻ると、電話のタブ', await p.locator('nav.tabbar button[aria-current="page"]').getAttribute('data-tab') === 'call');
  await flag({ botLimit: 'ok', limit: 'ok' });
  await p.click('nav.tabbar button[data-tab="chat"]'); await d.settle();
  ok('上限でなければ、チャットのタブに出さない', !(await d.has('chat-limit')) && !(await d.has('chat-limit-near')));
  ok('今月の AI の返事の数が、下のご契約の所に出る', /今月の AI の返事：132 \/ 500 回（来月1日に 0 にもどります）/.test(await text('plans-current')), await text('plans-current'));
  // 8 割から：上に、残りの回数を出す（larubot の「Web の返事 08」の 3 章の level: warn）
  await flag({ aiUsed: 412 });
  await open('/laru/chat?cid=cmp_test&open=plans');
  ok('プランの画面にも、使った回数', /今月の AI の返事：412 \/ 500 回/.test(await text('plans-current')), await text('plans-current'));
  await p.getByTestId('nav-back').click(); await p.getByTestId('chat-limit-near').waitFor(); await d.settle();
  ok('8 割を過ぎたら、チャットのタブの上に、残りの回数', await text('chat-limit-near') === '今月の AI の返事は、残り 88 回です（500 回のうち）。来月1日に、0 から数え直します。', await text('chat-limit-near'));
  await p.screenshot({ path: `${OUT}/6-chat-near.png` });
  // 上限の無い会社・数を読めないとき（null）は、何も出さない
  await flag({ aiUsed: null });
  await open('/laru/chat?cid=cmp_test&open=plans');
  ok('数が無いときは、何も出さない', !/今月の AI の返事：/.test(await text('plans-current')), await text('plans-current'));
  await p.getByTestId('nav-back').click(); await d.settle();
  await flag({ aiUsed: 12 });
  await p.getByTestId('account-top').click(); await d.settle();
  ok('通知の設定に、いつも届く知らせの断り', !(await d.has('push-prefs')) || /この設定に関係なく届きます/.test(await text('push-always')));
  await d.close();
});
await step('来店希望の知らせ（larubot の「Web の返事 08」の 4 章）', async () => {
  const d = await device({ enabled: true }); const { p } = d; let asked = '';
  await p.route(/\/app\/screens\/bot\.crm\.visit(\?|$)/, (r) => { asked = new URL(r.request().url()).search; return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ screen: 'bot.crm.visit', title: '来店希望', sample: false, blocks: [{ type: 'kv', rows: [{ label: 'お名前', value: '見本 太郎' }, { label: 'ご希望の日時', value: '12/28（月）14:00' }] }], actions: [] }) }); });
  await p.goto(`http://127.0.0.1:4180/?open=${encodeURIComponent('/laru/chat?cid=cmp_test&open=visit&id=41')}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => /12\/28（月）14:00/.test(document.querySelector('main')?.textContent || '')); await d.settle();
  ok('知らせを押すと、その来店希望の 1 件', asked === '?id=41' && (await p.locator('h1').innerText()) === '来店希望', `${asked} ${await p.locator('h1').innerText()}`);
  await p.screenshot({ path: `${OUT}/7-visit.png` });
  await p.getByTestId('nav-back').click(); await d.settle();
  ok('戻ると、チャットのタブ', await p.locator('nav.tabbar button[aria-current="page"]').getAttribute('data-tab') === 'chat');
  await d.close();
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
