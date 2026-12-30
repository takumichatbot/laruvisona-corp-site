#!/usr/bin/env node
/*
  アプリ：フォームの受付（LARUbot の Web フォームから届いた問い合わせ）が、チャットの画面の上・ホーム・HP の「問い合わせ」から見つかること。
  HP のホームのメニューの「さがす」・ホームの「ほか N 件を見る」も、ここで見る。2026-12-23
  隔離環境 v2 と、アプリの debug-local のビルド（mobile/dist を http://127.0.0.1:4180/ に置く）で動かす。受付は偽物の larubot（fake-larubot-forms.mjs）
    node tools/isolated/v2/app-forms-check.mjs
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(process.env.OUT || path.join(os.tmpdir(), 'laru-app-check'), 'forms'); fs.mkdirSync(OUT, { recursive: true });
const LARUBOT = 'http://127.0.0.1:9810';
const post = (p, body) => fetch(LARUBOT + p, { method: 'POST', body: JSON.stringify(body ?? {}) });
const forms = (o) => post('/__test/forms', o);
execFileSync('node', ['--import', './tests/_resolve-ts.mjs', 'tools/isolated/v2/seed-sample-site.mjs'], { cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..') });   // サイト・問い合わせが足りなければ足す
await post('/__test/reset'); await post('/__test/app-screens', { enabled: true, examples: 'reply30' }); await forms({ on: true });
const fails = []; const ok = (name, cond, extra = '') => { console.log((cond ? 'OK  ' : 'NG  ') + name + (cond ? '' : '　' + String(extra).slice(0, 300).replace(/\n/g, ' '))); if (!cond) fails.push(name); };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.message).split('\n')[0]); } };
const b = await chromium.launch({ args: ['--disable-web-security'] });
const errs = [];
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', isMobile: true, hasTouch: true });
const p = await ctx.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message));
const settle = async () => { await p.waitForFunction(() => !document.querySelector('main')?.textContent.includes('読み込んでいます…'), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(700); };
const tab = async (id) => {
  await p.click(`nav.tabbar button[data-tab="${id}"]`); await settle();
  // サイトが 2 つ以上の会社は、一覧が先（2026-12-30）。いちばん新しく直したサイトを開く
  const list = p.locator('[data-list="clients"] button').first(); if (id === 'hp' && await list.count()) { await list.click(); await settle(); }
};
const has = (id) => p.getByTestId(id).count().then((c) => c > 0);
const text = (id) => p.getByTestId(id).first().innerText();
const title = () => p.locator('h1').first().innerText();
const back = async () => { await p.getByTestId('nav-back').click(); await settle(); };
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png` });
const tab2home = async () => { await p.getByTestId('nav-back').click(); await settle(); };
const open = async () => { await p.goto('http://127.0.0.1:4180/', { waitUntil: 'domcontentloaded' }); };
await open(); await p.waitForSelector('#email');
await p.fill('#email', 'owner@example.com'); await p.fill('#password', 'Passw0rd-101'); await p.click('form.login-form button[type="submit"]');
await p.getByTestId('ai-yes').click(); await p.getByTestId('home-summary').waitFor(); await settle();

console.log('— larubot に一覧の口がまだ無いとき（いまの本番）');
await step('チャットの画面から', async () => {
  await tab('chat'); await shot('1-chat');
  ok('チャットの画面に「フォームの受付」が出る', await has('forms-open'));
  ok('はじめて読んだときは、いまある分を「新着」と数えない', !(await p.getByTestId('forms-count').isVisible()));
  const above = await p.evaluate(() => document.querySelector('[data-testid="forms-open"]').getBoundingClientRect().bottom < document.querySelector('[data-testid="conversations"]').getBoundingClientRect().top);
  ok('会話の一覧より上にある（下に送らずに見える）', above && await p.getByTestId('forms-open').isVisible());
  await p.getByTestId('forms-open').click(); await settle(); await shot('2-receipts');
  const main = await p.locator('main').innerText();
  ok('フォームごとに、届いた受付が並ぶ', await title() === 'フォームの受付' && /お問い合わせ/.test(main) && /見積もりのご依頼/.test(main) && /見本 太郎/.test(main) && /見本 花子/.test(main), main);
  await p.locator('main [data-testid="screen-row"]').first().click(); await settle();
  ok('押すと、中身が見える', /外壁の塗り替えを考えています/.test(await p.locator('main').innerText()), await title());
  await back(); ok('戻ると、フォームの受付', await title() === 'フォームの受付');
  await p.getByTestId('forms-manage').click(); await settle(); ok('フォームを作る・直す へ行ける', await title() === 'Web フォーム'); await back();
  await p.getByTestId('forms-hp').click(); await settle(); ok('ホームページの問い合わせ へ行ける', await title() === '問い合わせ', await title()); await back(); await back();
  ok('戻ると、チャットの画面', await title() === 'LARUbot');
});
await step('新しい受付が届いた', async () => {
  await forms({ add: { form: '2', name: '見本 三郎', text: '屋根の修理の見積もりをお願いします。' } });
  await p.waitForTimeout(20500);   // 続けて開いたときの控え（20 秒）が切れてから
  await tab('home'); await p.getByTestId('forms-new').waitFor(); await shot('3-home-new');
  ok('ホームの「対応が必要」に出る', /新しい受付が 1 件/.test(await text('forms-new')) && /見本 三郎/.test(await text('forms-new')), await text('forms-new'));
  await tab('chat'); ok('チャットの画面の行に、数が出る', /新着 1/.test(await text('forms-open')), await text('forms-open')); await shot('4-chat-new');
  await tab('home'); await p.getByTestId('forms-new').click(); await settle(); await shot('5-receipts-new');
  const fresh = p.locator('main [data-testid="screen-row"]', { hasText: '新着' });
  ok('届いた受付に「新着」が付く（ほかには付かない）', await fresh.count() === 1 && /見本 三郎/.test(await fresh.innerText()));
  await back(); await p.waitForTimeout(600); ok('見たら、ホームから消える', !(await has('forms-new')));
  await tab('chat'); ok('チャットの画面の数も消える', !(await p.getByTestId('forms-count').isVisible()));
  await p.reload(); await p.getByTestId('home-summary').waitFor(); await settle(); ok('アプリを開き直しても、消えたまま', !(await has('forms-new')));
});

console.log('— larubot に一覧の口が出たとき');
await step('一覧の口', async () => {
  await forms({ list: true }); await p.reload(); await p.getByTestId('home-summary').waitFor(); await settle(); await shot('6-home-list');
  ok('ホームに、未対応の受付が 1 件ずつ出る', (await p.locator('[data-testid="home-todo"] [data-testid="form-receipt"]').count()) >= 1, await text('home-todo-section'));
  await tab('chat'); ok('チャットの画面の行に、未対応の数', /未対応 2/.test(await text('forms-open')), await text('forms-open'));
  await p.getByTestId('forms-open').click(); await settle(); await shot('7-list');
  ok('未対応と対応済みを分けて見られる', await has('stats') && await has('filter-open') && /屋根の修理/.test(await text('form-receipts')), await text('form-receipts'));
  await p.getByTestId('list-more').click(); await settle(); ok('続きを読み込める', await p.getByTestId('form-receipt').count() === 4, String(await p.getByTestId('form-receipt').count()));
  await p.getByTestId('form-receipt').first().click(); await settle();
  await p.locator('main button', { hasText: '対応済みにする' }).click(); await settle(); await shot('8-handled'); await back();
  ok('対応済みにして戻ると、数が減る', /1\s*未対応/.test((await text('stats')).replace(/\n/g, ' ')), await text('stats'));
  await p.getByTestId('filter-open').click(); await settle(); ok('未対応だけにしぼれる', await p.getByTestId('form-receipt').count() === 1);
});

console.log('— ホームの「ほか N 件を見る」');
await step('対応が必要なものを全部見る', async () => {
  await tab('home'); const rest = await text('home-todo-rest'); ok('残りの数を押せる', /ほか \d+ 件を見る/.test(rest), rest);
  const n = Number(/(\d+)/.exec(rest)[1]) + 5;
  await p.getByTestId('home-todo-rest').click(); await settle(); await shot('9-todo');
  const rows = await p.locator('[data-testid="todo-all"] > li').count(); ok('全部が並ぶ', await title() === '対応が必要' && rows === n, `${rows} / ${n}`);
  await p.locator('[data-testid="todo-all"] [data-testid="form-receipt"]').first().click(); await settle(); await p.locator('main button', { hasText: '対応済みにする' }).click(); await settle(); await back();
  ok('対応して戻ると、一覧から消える', await title() === '対応が必要' && await p.locator('[data-testid="todo-all"] > li').count() === n - 1); await back(); ok('戻ると、ホーム', await has('home-summary'));
});

console.log('— HP');
await step('HP の問い合わせから', async () => {
  await tab('hp'); await p.locator('main [data-testid="screen-row"][data-id="contacts"]').click(); await settle();
  const link = p.locator('main button', { hasText: 'フォームの受付を見る' }); await link.scrollIntoViewIfNeeded(); await shot('10-hp-contacts');
  await link.click(); await settle(); ok('LARUbot のフォームの受付へ行ける', await title() === 'フォームの受付'); await back(); ok('戻ると、HP の問い合わせ', await title() === '問い合わせ', await title()); await back();
});
await step('上の数を押すと、その分だけにしぼる', async () => {
  const stat = (label) => p.locator('main button.stat', { hasText: label }).first();
  await tab('chat'); await stat('担当者待ち').click(); await settle(); ok('チャット：担当者待ちだけ', await p.getByTestId('filter-open').getAttribute('aria-pressed') === 'true' && await p.getByTestId('conversation-row').count() === 1);
  await tab('call'); await stat('未対応').click(); await settle(); ok('電話：未対応だけ', await p.getByTestId('filter-open').getAttribute('aria-pressed') === 'true');
  await tab('seo'); await stat('下書き').click(); await settle(); ok('SEO：下書きだけ', await p.getByTestId('filter-draft').getAttribute('aria-pressed') === 'true');
  await tab('hp'); await stat('未読').click(); await settle(); ok('HP：未読から、問い合わせへ', await title() === '問い合わせ', await title());
  await stat('新規').click(); await settle(); ok('問い合わせ：新規だけ', await p.locator('main .chip[aria-pressed="true"]', { hasText: '新規' }).count() === 1); await shot('21-new'); await back();
  await stat('累計の訪問').click(); await settle(); ok('HP：訪問から、アクセスへ', await title() === 'アクセス', await title()); await back();
});
await step('HP のメニューの「さがす」', async () => {
  await p.getByTestId('hp-menu-top').click(); await p.waitForTimeout(900); const top = await p.getByTestId('menu-search').boundingBox();
  ok('見出しの「メニュー」で、下のメニューまで送られる', !!top && top.y > 60 && top.y < 200, JSON.stringify(top)); await shot('18-hp-menu');
  const box = p.getByTestId('menu-search'); ok('「さがす」が出る', await box.count() === 1);
  const visible = () => p.evaluate(() => Array.from(document.querySelectorAll('[data-testid="menu-lists"] [data-testid="screen-row"]')).filter((x) => x.offsetParent).map((x) => x.querySelector('.item-title').textContent));
  const all = (await visible()).length;
  await box.click(); await p.waitForTimeout(900); await box.fill('消したい'); await p.waitForTimeout(300); await shot('11-search');
  ok('「消したい」で、サイトの削除が見つかる', JSON.stringify(await visible()) === JSON.stringify(['サイトの複製・削除']), JSON.stringify(await visible()));
  await box.fill('営業時間'); const h = await visible(); ok('「営業時間」で、SEO 設定と予約管理', h.includes('SEO設定') && h.includes('予約管理'), JSON.stringify(h));
  await box.fill('ぬるぽ'); ok('見つからないときは、そう出す', (await visible()).length === 0 && await p.getByTestId('menu-none').isVisible());
  await box.fill(''); ok('消すと、元に戻る', (await visible()).length === all && !(await p.getByTestId('menu-none').isVisible()), `${(await visible()).length} / ${all}`);
  await box.fill('消したい'); await p.locator('[data-testid="menu-lists"] [data-testid="screen-row"]:visible').first().click(); await settle(); ok('そのまま開ける', await title() === 'サイトの複製・削除', await title()); await shot('12-manage');
});

await step('サイトが 2 つ以上ある会社：題を押して切り替える', async () => {
  await tab('hp'); const first = (await title()).trim(); ok('題に、切り替えの印', await has('title-pick')); await p.getByTestId('title-pick').click(); await p.getByTestId('site-sheet').waitFor(); await p.waitForTimeout(400); await shot('20-sites');
  const other = (await p.getByTestId('site-pick').first().locator('.name').innerText()).trim();
  ok('いまのサイトと、ほかのサイトが並ぶ', (await text('site-sheet')).includes(first) && /開いています/.test(await text('site-sheet')) && other !== first, await text('site-sheet'));
  await p.getByTestId('site-pick').first().click(); await settle(); ok('選んだサイトを開く', (await title()).trim() === other, await title());
  await tab('home'); await tab('hp'); ok('タブを替えて戻っても、選んだサイトのまま', (await title()).trim() === other);
  await p.getByTestId('title-pick').click(); await p.getByTestId('site-pick').filter({ hasText: first }).click(); await settle(); ok('同じ所から、元のサイトへ戻せる', (await title()).trim() === first, await title());
});

console.log('— ホームの「さがす」');
await step('全部の画面からさがす', async () => {
  await tab('home'); await p.getByTestId('find-open').click(); await settle(); await shot('14-find');
  const heads = await p.locator('[data-testid="find-found"] summary').allInnerTexts();
  ok('何も入れないと、サービスごとの目次', heads.length === 5 && ['電話', 'チャット', 'HP', 'SEO', '会社とアカウント'].every((x, i) => heads[i].includes(x)), JSON.stringify(heads));
  await p.locator('[data-testid="find-hp"] summary').click(); await p.waitForTimeout(300); await shot('15-find-hp'); ok('開くと、その中の画面が並ぶ', await p.locator('[data-testid="find-hp"] [data-testid="find-row"]:visible').count() > 25);
  const input = p.getByTestId('find-input'); const names = () => p.locator('[data-testid="find-found"] > ul [data-testid="find-row"] .name').allInnerTexts();
  await input.fill('削除'); let n = await names(); await shot('16-find-delete'); ok('「削除」で、サイトの削除とアカウントの削除', n.includes('サイトの複製・削除') && n.includes('アカウントの削除'), JSON.stringify(n));
  await input.fill('料金'); n = await names(); ok('「料金」で、4 つのプランの画面', ['LARU CALL', 'LARUbot', 'LARU HP', 'LARU SEO'].every((x) => n.some((y) => y.startsWith(x))), JSON.stringify(n));
  await input.fill('問い合わせ'); n = await names(); ok('「問い合わせ」で、HP の問い合わせとフォームの受付', n.includes('問い合わせ') && n.includes('フォームの受付'), JSON.stringify(n));
  await p.locator('[data-testid="find-row"]', { hasText: 'フォームの受付' }).first().click(); await settle(); ok('そのまま開ける', await title() === 'フォームの受付'); await back();
  ok('戻ると、さがした言葉と結果が残っている', await title() === 'さがす' && await input.inputValue() === '問い合わせ' && (await names()).length === n.length);
  await input.fill('祝日'); n = await names(); ok('larubot が足した言葉（words）でも見つかる', n.includes('受付設定'), JSON.stringify(n));
  await input.fill('ical'); n = await names(); ok('メニューに無い画面（search）も、さがすと出る', JSON.stringify(n) === JSON.stringify(['予定を足す']), JSON.stringify(n));
  await p.locator('[data-testid="find-row"]').first().click(); await settle(); ok('押すと開ける', await title() !== 'さがす' && await has('nav-back'), await title()); await back();
  await input.fill('アカウントの削除'); await p.locator('[data-testid="find-row"]').first().click(); await settle(); const y = await p.evaluate(() => Array.from(document.querySelectorAll('main h2')).find((h) => h.textContent === 'アカウントの削除')?.getBoundingClientRect().top ?? -1);
  ok('アカウントの画面は、その所まで送られる', await title() === 'アカウントと契約' && y > 0 && y < 844, String(y)); await shot('17-account');
  await tab2home(); await p.getByTestId('find-open').click(); await settle(); await input.fill('ぬるぽ'); ok('見つからないときは、問い合わせへの入口', await has('find-none') && await has('find-support')); await back();
});

console.log('— 一覧の口：まだ開いていない受付・中身を見られない受付・受付を見られない人（larubot の 42 回目の 2）');
await step('未読・権限', async () => {
  await forms({ list: true, add: { form: '1', name: '見本 四郎', text: '定休日を教えてください。' } });
  await forms({ add: { form: '1', name: '見本 五郎', text: 'この人には見せない受付です。', hidden: true } });
  await forms({ add: { form: '2', name: '見本 六郎', text: '半月より前の受付です。', unknown: true } });
  await p.reload(); await p.getByTestId('home-summary').waitFor(); await settle();
  await tab('chat'); await p.getByTestId('forms-open').click(); await settle();
  for (let i = 0; i < 4 && await has('list-more'); i++) { await p.getByTestId('list-more').click(); await settle(); }
  await shot('22-unread-locked');
  const row = (word) => p.locator('[data-testid="form-receipt"]', { hasText: word }).first();
  const old = row('半月より前の受付です');
  ok('対応したかが分からない受付（handled が null）には「未対応」を付けない', await old.count() === 1 && !/未対応/.test(await old.innerText()), await old.innerText().catch(() => 'なし'));
  ok('まだ開いていない受付には、題の前に点が付く', await old.getAttribute('data-unread') === '1' && await old.locator('.unread-dot').count() === 1);
  const locked = p.locator('[data-testid="form-receipt"][data-locked="1"]');
  const lockedText = await locked.first().innerText().catch(() => '');
  ok('中身を見られない受付：行は出るが、名前と中身は出さない', await locked.count() === 1 && /権限のある人だけが見られます/.test(lockedText) && !/見本 五郎|見せない受付/.test(await text('form-receipts')), lockedText);
  await locked.first().click({ force: true }).catch(() => undefined); await p.waitForTimeout(500);
  ok('押しても開かない', await title() === 'フォームの受付', await title());
  const fresh = row('定休日を教えてください');
  ok('新しく届いた受付は、未対応で、点が付く', /未対応/.test(await fresh.innerText()) && await fresh.getAttribute('data-unread') === '1', await fresh.innerText().catch(() => 'なし'));
  await fresh.click(); await settle(); ok('開くと、中身が見える', /定休日を教えてください/.test(await p.locator('main').innerText())); await back();
  for (let i = 0; i < 4 && await has('list-more'); i++) { await p.getByTestId('list-more').click(); await settle(); }
  ok('開いて戻ると、点が消える（未対応の印は残る）', await row('定休日を教えてください').getAttribute('data-unread') === null && /未対応/.test(await row('定休日を教えてください').innerText()));
  await back();
  // 受付を見られない人（403）：チャットの行・ホーム・さがす のどこにも出さない
  await forms({ denied: true }); await p.reload(); await p.getByTestId('home-summary').waitFor(); await settle();
  ok('見られない人：ホームに、フォームの受付を出さない', await p.locator('[data-testid="form-receipt"]').count() === 0 && !(await has('forms-new')));
  await tab('chat'); await p.waitForTimeout(800); await shot('23-denied');
  ok('見られない人：チャットの画面に「フォームの受付」の行を出さない', !(await has('forms-open')) && await has('conversations'));
  await tab('home'); await p.getByTestId('find-open').click(); await settle(); await p.getByTestId('find-input').fill('フォームの受付'); await p.waitForTimeout(300);
  ok('見られない人：さがしても「フォームの受付」は出ない', !(await p.locator('[data-testid="find-found"] > ul [data-testid="find-row"] .name').allInnerTexts()).includes('フォームの受付'));
  await back(); await forms({ denied: false });
});

console.log('— フォームがまだ無い会社');
await step('フォームが無い', async () => {
  await forms({ list: false, empty: true }); await p.reload(); await p.getByTestId('home-summary').waitFor(); await settle();
  await tab('chat'); await p.getByTestId('forms-open').click(); await settle(); await shot('13-none');
  ok('作り方への入口が出る', /まだありません/.test(await text('form-receipts-empty')) && await has('forms-first'));
});
console.log('— パスワードを変える');
await step('アカウントの画面から', async () => {
  await p.getByTestId('account-top').click(); await settle(); await p.getByTestId('password-change').click(); await p.getByTestId('confirm-ok').waitFor(); await shot('19-password');
  await p.getByTestId('confirm-ok').click(); await p.waitForSelector('#reset-email'); ok('決め直しの画面に、メールアドレスが入っている', await title() === 'パスワードの再設定' && await p.inputValue('#reset-email') === 'owner@example.com', await title());
});
ok('画面の誤りが無い', errs.length === 0, [...new Set(errs)].join(' / '));
await b.close(); await post('/__test/reset');
console.log(fails.length ? `${fails.length} 件 NG` : 'すべて OK');
process.exit(fails.length ? 1 : 0);
