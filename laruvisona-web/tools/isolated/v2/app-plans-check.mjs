#!/usr/bin/env node
/*
  アプリ：プランとお支払い（アプリ内課金）を、画面から通しで。買う・上のプランへ・下のプランへ（次の更新から）・自動更新を止める・戻す・
  渡せなかった購入の反映・別の会社の購入・アカウントの画面の契約の一覧。ストアは手元の見本（mobile/src/store-sample.ts の「動く見本」）
  隔離環境 v2（isolated-v2.sh の start・api-start）と、アプリの debug-local のビルド（VITE_STORE_SAMPLE=1。mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。2026-12-22
    node tools/isolated/v2/app-plans-check.mjs
  本番にも本物のストアにもつながない。写真は OUT（既定：一時フォルダの laru-app-check）に置く。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const L = 'http://127.0.0.1:9810';
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'plans') + path.sep; fs.mkdirSync(OUT, { recursive: true });
const post = (p, b) => fetch(L + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const RUN = Date.now().toString(36);
const A = `cmp_pa_${RUN}`, B = `cmp_pb_${RUN}`;
await post('/__test/reset', {});
await post('/__test/member', { cid: A, name: '試しの会社A', lbUid: 101, perm: 'admin' });
await post('/__test/member', { cid: B, name: '試しの会社B', lbUid: 101, perm: 'admin' });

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
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); await look(`NG-${n}`).catch(() => {}); } };
const account = async () => { if (!await has('account-top')) await p.click('[data-testid="nav-back"]'); await settle(); await click('account-top'); };
const switchTo = async (cid) => { await account(); await click(`company-${cid}`); await p.waitForSelector('[data-testid="account-top"]'); await settle(); };
const day = (add = 30) => { const d = new Date(Date.now() + add * 86_400_000); const f = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d); const g = (t) => f.find((x) => x.type === t).value; return `${g('year')}年${g('month')}月${g('day')}日`; };

await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.waitForSelector('[data-testid="ai-first"]', { timeout: 60000 }); await p.click('[data-testid="ai-yes"]'); await p.waitForSelector('[data-testid="account-top"]', { timeout: 60000 }); await settle();

await step('アカウントの画面', async () => {
  await switchTo(A); await account(); await look('account-free');
  ok('契約の一覧は 4 つのサービス（タブと同じ順）', (await p.locator('[data-testid="contracts"] .name').allInnerTexts()).join('／') === 'LARU CALL／LARUbot／LARU HP／LARU SEO', await text('contracts'));
  ok('契約が無いとき', await text('contract-hp') === '無料（サイト 1 つ・プレビューまで）' && await text('contract-call') === 'ご契約なし', await text('contracts'));
  ok('いまの会社に印・ほかの会社は押せる', /試しの会社A[\s\S]*開いています/.test(await text(`company-${A}`)) && !/開いています/.test(await text(`company-${B}`)), await text('company-list'));
  await click('open-plans-seo'); ok('SEO の行は、LARU SEO のプランを開く', await p.locator('[data-testid="plans-seo"][aria-pressed="true"]').count() === 1);
  await click('nav-back'); ok('戻ると、アカウントの画面', await has('contracts'));
});
await step('LARU HP を買う', async () => {
  await click('open-plans'); await look('plans-free'); await click('buy-hp-hp'); await p.waitForSelector('[data-testid="plan-renew-hp"]'); await settle(); await look('plans-bought');
  ok('買った知らせ', /ご契約を受け付けました/.test(await text('plans-note')), await text('plans-note'));
  ok('次の更新日が出る', await text('plan-renew-hp') === `次の更新日 ${day()}`, `${await text('plan-renew-hp')} / ${day()}`);
  ok('この会社の契約', (await text('plans-current')).includes(`（App Store）。次の更新日 ${day()}`), await text('plans-current'));
  ok('次にすること：まだサイトが無いので、作る所から', await has('plans-next') && await has('next-site') && !await has('next-chat'), await text('plans-next'));
  await click('next-site'); ok('そのまま、サイトを作る画面へ', (await p.locator('h1').innerText()) === '新しいサイト', await p.locator('h1').innerText());
  await account(); ok('アカウントの一覧にも出る', (await text('contract-hp')).split('\n').join('|') === `HP単体（App Store）|次の更新日 ${day()}`, await text('contract-hp'));
});
await step('上のプランへ（すぐ替わる）', async () => {
  await click('open-plans'); await click('buy-hp-hp-bot'); await p.waitForSelector('[data-testid="plan-renew-hp-bot"]'); await settle();
  ok('チャットの付くプラン：次にすることに、チャットも出る', await has('next-chat') && !await has('next-seo'), await text('plans-next'));
  ok('上のプランに替わった', await text('plan-renew-hp-bot') === `次の更新日 ${day()}` && await text('buy-hp-hp-bot') === 'ご契約中', await text('plans-current'));
});
await step('下のプランへ（次の更新から）', async () => {
  await click('buy-hp-lite'); await p.waitForFunction(() => /更新から/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || '')); await settle(); await look('plans-downgrade');
  ok('次の更新から替わるときは、「次にすること」は出さない', !await has('plans-next'), await text('plans-next'));
  ok('いつから替わるかの知らせ', (await text('plans-note')).startsWith(`${day()}の更新から「`), await text('plans-note'));
  ok('いまのプランのカードにも出る', (await text('plan-renew-hp-bot')).startsWith(`${day()}の更新から「`), await text('plan-renew-hp-bot'));
  const emit = (on, next) => p.evaluate(([o, n]) => { const s = window.__laruStore; s.subs[0].willAutoRenew = o; s.subs[0].renewsTo = n ?? s.subs[0].productId; s.on.renewal(s.tx(s.subs[0])); }, [on, next]);
  const lite = await p.evaluate(() => window.__laruStore.subs[0].renewsTo);
  await emit(true, lite); await p.waitForTimeout(900); ok('同じ様子の知らせが届いても、出していた知らせは残る', /更新から「/.test(await text('plans-note')), await text('plans-note'));
  await emit(false); await p.waitForFunction(() => /で終わります/.test(document.querySelector('[data-testid="plan-renew-hp-bot"]')?.textContent || ''));
  ok('様子が変わったら、もう合わない知らせは消える', await text('plans-note') === '', await text('plans-note'));
  await emit(true, lite); await p.waitForFunction(() => /更新から「/.test(document.querySelector('[data-testid="plan-renew-hp-bot"]')?.textContent || ''));
  ok('次になるプランの札とボタン', /次の更新から/.test(await text('plan-hp-lite')) && await text('buy-hp-lite') === '次の更新から変わります', await text('plan-hp-lite'));
});
await step('自動更新を止める・戻す', async () => {
  await p.evaluate(() => { window.__laruStore.manage = (subs) => { subs[0].willAutoRenew = false; subs[0].renewsTo = subs[0].productId; }; });
  await click('plans-manage'); await p.waitForFunction(() => /で終わります/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || '')); await settle(); await look('plans-cancelled');
  ok('止めた知らせ', (await text('plans-note')).includes(`${day()}で終わります（自動更新はオフ）`), await text('plans-note'));
  ok('カードに、最後の日と戻し方', /で終わります（自動更新はオフ）。続けて使うときは/.test(await text('plan-renew-hp-bot')), await text('plan-renew-hp-bot'));
  await click('nav-back'); ok('アカウントの一覧にも出る', (await text('contract-hp')).endsWith(`${day()}で終わります`), await text('contract-hp')); await look('account-cancelled');
  await p.evaluate(() => { window.__laruStore.manage = (subs) => { subs[0].willAutoRenew = true; }; });
  await click('account-manage'); await p.waitForFunction(() => /次の更新日/.test(document.querySelector('[data-testid="contract-hp"]')?.textContent || '')); await settle();
  ok('アカウントの画面からも戻せる', (await text('contract-hp')).includes(`次の更新日 ${day()}`), await text('contract-hp'));
  await p.evaluate(() => { window.__laruStore.manage = null; });
});
await step('端末の「設定」で止めた（アプリの外での変化）', async () => {
  await click('open-plans');
  await p.evaluate(() => { const s = window.__laruStore; s.subs[0].willAutoRenew = false; s.on.renewal(s.tx(s.subs[0])); });
  await p.waitForFunction(() => /で終わります/.test(document.querySelector('[data-testid="plan-renew-hp-bot"]')?.textContent || ''));
  ok('開いている画面が、自分で変わる', (await text('plan-renew-hp-bot')).startsWith(`${day()}で終わります`), await text('plan-renew-hp-bot'));
  await p.evaluate(() => { const s = window.__laruStore; s.subs[0].willAutoRenew = true; s.on.renewal(s.tx(s.subs[0])); });
  await p.waitForFunction(() => /次の更新日/.test(document.querySelector('[data-testid="plan-renew-hp-bot"]')?.textContent || '')); await settle(); await click('nav-back');
  ok('戻したことも伝わる', (await text('contract-hp')).includes(`次の更新日 ${day()}`), await text('contract-hp'));
});
await step('larubot のサービス（LARUbot）：渡せなかった購入', async () => {
  await post('/__test/hp/agency', { cid: A, on: false });   // 上で買った「HP + Bot」に LARUbot が入っていると、LARUbot だけのプランは買えない（app-set-check.mjs で見る）。ここでは、入っていない会社として進める
  await click('open-plans-bot'); let down = true;
  await ctx.route('**/api/laru/store/apple', (r) => (down ? r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }) : r.continue()));
  await click('buy-bot-starter'); await p.waitForFunction(() => /購入は完了しています/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || ''));
  ok('届かなかったわけと、次にすること', /反映に時間がかかっています/.test(await text('plans-note')), await text('plans-note'));
  down = false; await click('nav-back'); await click('open-plans-bot'); await p.waitForFunction(() => /反映しました/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || ''));
  await settle(); await look('plans-bot-settled');
  ok('開き直すと、自分で反映する', /この端末の購入を、この会社に反映しました/.test(await text('plans-note')), await text('plans-note'));
  ok('LARUbot の今の契約', (await text('plans-current')).includes(`Starter（App Store）。次の更新日 ${day()}`), await text('plans-current'));
});
await step('TestFlight の試しの購入を、larubot が受けない会社：待たせずに、反映されないと言う', async () => {
  await click('nav-back'); await click('open-plans-seo'); let test = true;
  await ctx.route('**/api/laru/store/apple', (r) => (test ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ kind: 'subscription', state: 'active', period_end: null, sent: false, error: 'sandbox_not_allowed' }) }) : r.fallback()));
  await click('buy-seo-starter'); await p.waitForFunction(() => /試しの購入/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || ''));
  ok('反映されないことと、料金がかからないこと', /この会社には反映されません（料金はかかりません）/.test(await text('plans-note')), await text('plans-note'));
  ok('買ったあとの案内（使えるようになった）は出さない', !await has('plans-next'), '');
  test = false; await p.evaluate(() => { window.__laruStore.subs = window.__laruStore.subs.filter((x) => !x.productId.includes('.seo.')); }); await click('nav-back');
});
// 2026-12-26：Android のテスト購入で見つけた。下の方の商品で買えなかったとき、わけの文が見出しの帯の裏に隠れ、画面の上へ飛んでいた
await step('下の方の商品：買えなかったわけは、押したボタンのすぐ下に見える。やめたら、見ていた場所のまま', async () => {
  await click('open-plans-call'); await settle();
  const seen = () => p.evaluate(() => {
    const note = document.querySelector('[data-testid="plans-note"]'), btn = document.querySelector('[data-testid="buy-call-extra_10"]');
    const n = note.getBoundingClientRect(), bar = document.querySelector('header.bar').getBoundingClientRect(), tabs = document.querySelector('.tabbar')?.getBoundingClientRect();
    return { under: btn.nextElementSibling === note, shown: !note.hidden && n.top >= bar.bottom - 1 && n.bottom <= (tabs && tabs.height ? tabs.top : innerHeight) + 1, y: scrollY, text: note.textContent, off: btn.disabled };
  });
  const btn = p.locator('[data-testid="buy-call-extra_10"]'); await btn.scrollIntoViewIfNeeded(); await p.waitForTimeout(200);
  const y0 = await p.evaluate(() => scrollY); ok('下の方まで送ってある', y0 > 600, y0);
  // ストアの不調（Android のプラグインの断りと同じ形）
  await p.evaluate(() => { Object.assign(window.__laruStore, { fail: { message: '購入できませんでした', code: 'purchase_failed_12' }, delay: 700 }); });
  await btn.click(); await p.waitForFunction(() => /手続きをしています/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || ''));
  let v = await seen(); ok('手続き中の知らせも、ボタンのすぐ下', v.under && v.shown && v.off, JSON.stringify(v));
  await p.waitForFunction(() => /購入できませんでした/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || '')); await p.waitForTimeout(200);
  v = await seen(); await p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-plans-buy-failed.png` });
  ok('わけと、次にすること', v.text === '購入できませんでした。Google Play につながりませんでした。電波の良い所で、もう一度お試しください。', v.text);
  ok('押したボタンのすぐ下に見える・もう一度押せる', v.under && v.shown && !v.off, JSON.stringify(v));
  ok('画面の上へ飛ばない', Math.abs(v.y - y0) < 200, `${y0} → ${v.y}`);
  // 本人がやめた
  await p.evaluate(() => { Object.assign(window.__laruStore, { fail: null, cancel: true, delay: 300 }); });
  const y1 = (await seen()).y; await btn.click(); await p.waitForTimeout(900); v = await seen();
  ok('やめたら、知らせは出さない・場所もそのまま', v.text === '' && Math.abs(v.y - y1) < 80 && !v.off, `${y1} → ${JSON.stringify(v)}`);
  await p.evaluate(() => { Object.assign(window.__laruStore, { cancel: false, delay: 0 }); });
  // いちばん下の「購入を復元」：復元するものが無い・ストアとつながらない
  await p.locator('[data-testid="plans-restore"]').scrollIntoViewIfNeeded(); await ctx.route('**/api/laru/store/apple', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'company_mismatch' }) }));
  await p.locator('[data-testid="plans-restore"]').click(); await p.waitForFunction(() => /別の会社のものです/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || '')); await p.waitForTimeout(200);
  v = await p.evaluate(() => { const note = document.querySelector('[data-testid="plans-note"]').getBoundingClientRect(), bar = document.querySelector('header.bar').getBoundingClientRect(), tabs = document.querySelector('.tabbar')?.getBoundingClientRect();
    return { under: document.querySelector('.plan-actions').nextElementSibling?.dataset.testid === 'plans-note', shown: note.top >= bar.bottom - 1 && note.bottom <= (tabs && tabs.height ? tabs.top : innerHeight) + 1 }; });
  await p.screenshot({ path: `${OUT}${String(++n).padStart(2, '0')}-plans-restore-failed.png` });
  ok('復元できなかったわけも、ボタンのすぐ下に見える', v.under && v.shown, JSON.stringify(v));
  await ctx.unroute('**/api/laru/store/apple'); await click('nav-back');
});
// 2026-12-26：LARU CALL の番号の用意代（はじめの 1 回だけ）。申し込む前に知らせる → 基本プランを買う → 用意代を払う → 払ったあとの案内
await step('LARU CALL の番号の用意代', async () => {
  await fetch(L + '/__test/hp/number-fee', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: A, state: 'due' }) });
  await click('open-plans-call'); await p.waitForSelector('[data-testid="plans-number-fee-note"]'); await settle(); await look('plans-call-fee-before');
  ok('申し込む前に、用意代と、いつ払うかが分かる', /お申し込みのときに 1 回だけ、月額のほかに、番号の用意代 ¥1,100（税込）がかかります/.test(await text('plans-number-fee-note')) && /またかかります/.test(await text('plans-number-fee-note')) && /この画面でお支払いいただきます/.test(await text('plans-number-fee-note')), await text('plans-number-fee-note'));
  for (const k of ['entry', 'standard', 'pro']) ok(`${k} のカードにも、値段の下に出る`, await text(`plan-fee-${k}`) === '＋ はじめの 1 回だけ、番号の用意代 ¥1,100（税込）', await text(`plan-fee-${k}`));
  ok('用意代だけを先には買えない（一覧に並ばない）', !await has('buy-call-number_setup'));
  let asked = null; p.on('request', (r) => { if (r.url().endsWith('/api/laru/store/intent')) asked = JSON.parse(r.postData() || '{}'); });
  await click('buy-call-entry'); await p.waitForSelector('[data-testid="plans-number-fee"]'); await settle(); await look('plans-call-fee-due');
  ok('用意代を知らせてあることを、サーバーへ伝える', asked?.number_fee_shown === true, JSON.stringify(asked));
  ok('買ったあと：いちばん上に「あと 1 つ」', /あと 1 つ、番号の用意代のお支払い/.test(await text('plans-number-fee')) && /¥1,100\s*（税込・1 回のお支払い）/.test(await text('plans-number-fee')) && await text('buy-call-number_setup') === '支払う', await text('plans-number-fee'));
  ok('次にすることも、その下に出る', await has('plans-next'), '');
  ok('申し込み前の知らせは、もう出さない', !await has('plans-number-fee-note') && !await has('plan-fee-standard'));
  // 払わずに離れた：電話のタブに、受けられないわけと、払う入口
  await click('nav-back'); if (!await p.locator('nav.tabbar').count()) await click('nav-back');
  await p.click('nav.tabbar button[data-tab="call"]'); await p.waitForSelector('[data-testid="call-setup-note"]'); await settle(); await look('call-tab-fee-due');
  ok('電話のタブ：番号の用意が始まっていないことと、払う入口', /番号の用意が、まだ始まっていません/.test(await text('call-setup-note')) && await has('call-number-fee'), await text('call-setup-note'));
  await click('call-number-fee'); await p.waitForSelector('[data-testid="plans-number-fee"]'); await settle();
  // 払う前に、番号を選ぶ（任意。larubot の「Web の返事 09」の 1 章の call.number）：払うボタンより上に入口・選ばずに戻ると元の画面・選ぶと、その番号が出る
  const above = await p.evaluate(() => { const y = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? -1; return y('plans-pick-number') > 0 && y('plans-pick-number') < y('buy-call-number_setup'); });
  ok('番号を選ぶ入口が、払うボタンより上にある・選ばなくてもよいと分かる', above && /番号を選ぶ（任意）/.test(await text('plans-pick-number')) && /選ばなければ、自動で決まります/.test(await text('plans-pick-number')), await text('plans-pick-number'));
  await post('/__test/app-screens', { enabled: true, examples: 'reply30' });
  await click('plans-pick-number'); await p.waitForFunction(() => document.querySelector('h1')?.textContent === '受付の電話番号'); await settle(); await look('call-number');
  await click('nav-back'); ok('選ばずに戻る：用意代の画面のまま', await has('plans-number-fee') && await text('buy-call-number_setup') === '支払う' && /選ばなければ/.test(await text('plans-pick-number')), await text('plans-number-fee'));
  await click('plans-pick-number'); await p.waitForFunction(() => document.querySelector('h1')?.textContent === '受付の電話番号');
  await p.locator('form[data-form="find"] input').fill('1188'); await p.locator('form[data-form="find"] [data-testid="form-submit"]').click();
  await p.waitForFunction(() => /-1188/.test(document.querySelector('[data-testid="screen-row"]')?.textContent || '')); await settle(); await look('call-number-found');
  const wanted = (await p.locator('[data-testid="screen-row"] .item-title').first().innerText()).trim();
  await p.locator('[data-testid="screen-row"]').first().click(); await p.locator('[data-testid="row-action"]', { hasText: 'この番号にする' }).click(); await p.waitForSelector('[data-testid="plans-number-fee"]'); await settle(); await look('plans-call-fee-chosen');
  ok('選ぶと、用意代の画面に、その番号が出る', (await text('plans-pick-number')).includes(`選んだ番号：${wanted}`), `${wanted} / ${await text('plans-pick-number')}`);
  await post('/__test/app-screens', { enabled: false });
  await click('buy-call-number_setup'); await p.waitForFunction(() => /番号の用意を始めます/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || '')); await settle(); await look('plans-call-fee-paid');
  ok('払ったあとの知らせ', /番号の用意代のお支払いを受け付けました。番号の用意を始めます（ふつうは数分）。用意ができたら、メールと通知でお知らせします。/.test(await text('plans-note')), await text('plans-note'));
  ok('払えた知らせは、買えたときと同じ緑の枠', await p.locator('[data-testid="plans-note"].ok').count() === 1);
  ok('払ったら、用意代のカードは消える・買ったプランはそのまま', !await has('plans-number-fee') && await text('buy-call-entry') === 'ご契約中', await text('plans-current'));
  ok('受け取った購入は、終えてある（二重に払わない）', await p.evaluate(() => (window.__laruStore.goods ?? []).length) === 0);
  await click('nav-back'); await p.waitForSelector('[data-testid="call-setup-note"]').catch(() => {}); await settle(); await look('call-tab-fee-paid');
  ok('電話のタブ：番号を用意している', /受付の番号を用意しています（ふつうは数分）。用意ができたら、メールと通知でお知らせします。/.test(await text('call-setup-note')) && !await has('call-number-fee'), await text('call-setup-note'));
  await fetch(L + '/__test/hp/number-fee', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: A, state: null }) });
  await p.evaluate(() => { window.__laruStore.subs = window.__laruStore.subs.filter((x) => !x.productId.includes('.call.')); });
  await account();
});
await step('渡すときに 1 回だけつながらない：もう一度渡して、買えたと言う', async () => {
  await click('open-plans-seo'); let first = true, calls = 0;
  await ctx.route('**/api/laru/store/apple', (r) => { calls += 1; if (first) { first = false; return r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }); } return r.continue(); });
  await click('buy-seo-lite'); await p.waitForFunction(() => /ご契約を受け付けました/.test(document.querySelector('[data-testid="plans-note"]')?.textContent || ''));
  ok('2 回目で届く', calls === 2, calls); ok('LARU SEO の今の契約', /Lite SEO（App Store）/.test(await text('plans-current')), await text('plans-current'));
  await ctx.unroute('**/api/laru/store/apple'); await p.evaluate(() => { window.__laruStore.subs = window.__laruStore.subs.filter((x) => !x.productId.includes('.seo.')); }); await click('nav-back');
});
await step('別の会社：同じ Apple ID の購入', async () => {
  await switchTo(B); await account(); ok('会社 B には契約が無い', await text('contract-hp') === '無料（サイト 1 つ・プレビューまで）', await text('contract-hp'));
  await click('open-plans'); await p.waitForSelector('[data-testid="plans-other-company"]'); await settle(); await look('plans-other-company');
  ok('別の会社の契約だと出る', /別の会社で LARU HP をご契約中です/.test(await text('plans-other-company')), await text('plans-other-company'));
  ok('その会社のプランを替えてしまうボタンは押せない', await p.locator('[data-testid="plans-list-hp"] button.primary:not([disabled])').count() === 0 && /購入できません/.test(await text('buy-hp-lite')), await text('plans-list-hp'));
  ok('会社 A の購入は、そのまま', await p.evaluate(() => window.__laruStore.subs.filter((x) => x.productId.includes('.hp.')).length) === 1);
  // 画面を開いたあとに、番号の用意代がかかるようになった：売らずに、内容を出し直す。もう一度選ぶと買える
  await click('plans-call'); ok('用意代がかからない会社には、何も出さない', !await has('plans-number-fee-note') && !await has('plan-fee-entry'));
  await fetch(L + '/__test/hp/number-fee', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: B, state: 'due' }) });
  await click('buy-call-entry'); await p.waitForSelector('[data-testid="plans-number-fee-note"]'); await settle(); await look('plans-call-fee-changed');
  ok('買わずに、変わった内容を出す', /お支払いの内容が変わりました/.test(await text('plans-note')) && await text('plan-fee-entry') !== '' && await p.evaluate(() => window.__laruStore.subs.filter((x) => x.productId.includes('.call.')).length) === 0, await text('plans-note'));
  await click('buy-call-entry'); await p.waitForSelector('[data-testid="plans-number-fee"]'); ok('もう一度選ぶと、買える', await text('buy-call-entry') === 'ご契約中', await text('buy-call-entry'));
  await click('plans-seo'); ok('契約していないサービスは買える', await p.locator('[data-testid="plans-list-seo"] button.primary:not([disabled])').count() > 0, await text('plans-list-seo'));
});
await step('ほかの管理者の Apple ID で買ったプラン', async () => {
  await switchTo('cmp_test'); await account();
  await click('open-plans-seo'); await p.waitForSelector('[data-testid="plans-bought-elsewhere"]'); await settle(); await look('plans-bought-elsewhere');
  ok('契約中の札と、次の更新日が出る', await text('buy-seo-starter') === 'ご契約中' && /次の更新日/.test(await text('plan-renew-starter')), await text('plan-seo-starter'));
  ok('変えられないわけが出て、ほかのプランは押せない', /別の Apple ID/.test(await text('plans-bought-elsewhere')) && await p.locator('[data-testid="plans-list-seo"] button:not([disabled])').count() === 0, await text('plans-bought-elsewhere'));
  await click('nav-back');
});
await step('引いて更新（アカウント）', async () => {
  const cdp = await ctx.newCDPSession(p); const s = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 180, y }] });
  let reads = 0; p.on('request', (r) => { if (r.url().endsWith('/api/account/status')) reads++; });
  await p.evaluate(() => window.scrollTo(0, 0)); await s('touchStart', 200); for (let y = 210; y <= 420; y += 10) await s('touchMove', y); await s('touchEnd', 420); await p.waitForTimeout(1500); await cdp.detach();
  ok('読み直した・画面はそのまま', reads > 0 && await has('contracts'), `${reads}`);
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close();
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
